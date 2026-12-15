// The flow runner's brain: one step at a time, no I/O. The server feeds it the run's saved
// state, what just happened (a reply, the timer, or nothing), and the conversation's facts;
// it answers with the messages and changes to make, the new state, and whether to stop.
// Keeping it pure lets the builder preview a flow and the tests walk every branch.

import { acceptAnswer, builtInVariables, interpolate, normalizeText } from './text.js';
import type { FlowCondition, FlowContext, FlowGraph, FlowInput, FlowNode, FlowRunState, FlowStep, FlowWaiting } from './types.js';

/** A flow stops after this many steps in one run: only a loop with no wait gets there. */
export const MAX_RUN_STEPS = 200;
/** A question or a menu asks at most this many times before giving up. */
export const MAX_TRIES = 3;

export function newRunState(graph: FlowGraph, vars: Record<string, string> = {}): FlowRunState {
  return { node: graph.start, waiting: null, vars: { ...vars }, steps: 0 };
}

function addMinutes(now: Date, minutes: number): string {
  return new Date(now.getTime() + minutes * 60_000).toISOString();
}

function due(until: string | null, now: Date): boolean {
  if (until === null) return false;
  const at = Date.parse(until);
  return Number.isFinite(at) && now.getTime() >= at;
}

function localParts(now: Date, timeZone: string): { minutes: number; weekday: number } {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const hour = Number(get('hour')) % 24;
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday'));
  return { minutes: hour * 60 + Number(get('minute')), weekday };
}

function clockMinutes(value: string): number | null {
  const m = /^([01][0-9]|2[0-3]):([0-5][0-9])$/.exec(value);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

export function conditionHolds(condition: FlowCondition, scope: Readonly<Record<string, string>>, ctx: FlowContext): boolean {
  switch (condition.subject) {
    case 'var': {
      const value = scope[condition.name] ?? '';
      if (condition.op === 'empty') return value.trim() === '';
      if (condition.op === 'filled') return value.trim() !== '';
      const wanted = normalizeText(condition.value ?? '');
      if (condition.op === 'equals') return normalizeText(value) === wanted;
      return wanted !== '' && normalizeText(value).includes(wanted);
    }
    case 'tag':
      return condition.op === 'has' ? ctx.tags.has(condition.tag) : !ctx.tags.has(condition.tag);
    case 'hours': {
      const from = clockMinutes(condition.from);
      const to = clockMinutes(condition.to);
      if (from === null || to === null || from === to) return false;
      const { minutes } = localParts(ctx.now, ctx.timeZone);
      return from < to ? minutes >= from && minutes < to : minutes >= from || minutes < to;
    }
    case 'weekday':
      return condition.days.includes(localParts(ctx.now, ctx.timeZone).weekday);
  }
}

function finish(state: FlowRunState, halt: FlowStep['halt'], extra: Partial<FlowStep> = {}): FlowStep {
  return { actions: [], state, halt, wakeAt: null, error: null, ...extra };
}

function moveTo(state: FlowRunState, next: string | null, vars: Record<string, string> = state.vars): FlowStep {
  const moved: FlowRunState = { ...state, node: next, waiting: null, vars };
  return finish(moved, next === null ? 'done' : 'continue');
}

/** Sends a menu or a question again, or gives up after MAX_TRIES. */
function askAgain(node: Extract<FlowNode, { type: 'buttons' | 'list' | 'question' }>, state: FlowRunState, waiting: Extract<FlowWaiting, { kind: 'reply' }>, scope: Record<string, string>): FlowStep {
  const tries = waiting.tries + 1;
  if (tries >= MAX_TRIES) return moveTo(state, node.timeout?.next ?? null);
  const again = { ...waiting, tries };
  const kept: FlowRunState = { ...state, waiting: again };
  const ask = node.type === 'question' ? [{ type: 'text' as const, node: node.id, text: interpolate(node.retry?.trim() ? node.retry : node.text, scope) }] : askActions(node, scope);
  return finish(kept, 'wait_reply', { actions: ask, wakeAt: again.until });
}

function askActions(node: Extract<FlowNode, { type: 'buttons' | 'list' | 'question' }>, scope: Record<string, string>): FlowStep['actions'] {
  const header = 'header' in node && node.header ? interpolate(node.header, scope) : null;
  const footer = 'footer' in node && node.footer ? interpolate(node.footer, scope) : null;
  if (node.type === 'buttons') {
    return [{ type: 'buttons', node: node.id, text: interpolate(node.text, scope), header, footer, buttons: node.buttons.map((b) => ({ id: b.id, title: b.title })) }];
  }
  if (node.type === 'list') {
    return [{
      type: 'list',
      node: node.id,
      text: interpolate(node.text, scope),
      header,
      footer,
      button: node.button,
      rows: node.rows.map((r) => ({ id: r.id, title: r.title, description: r.description?.trim() ? r.description : null })),
    }];
  }
  return [{ type: 'text', node: node.id, text: interpolate(node.text, scope) }];
}

/** Handles a reply, the timer or nothing while a question or menu waits. */
function stepWaitingReply(node: FlowNode, state: FlowRunState, waiting: Extract<FlowWaiting, { kind: 'reply' }>, ctx: FlowContext, input: FlowInput): FlowStep {
  if (node.type !== 'buttons' && node.type !== 'list' && node.type !== 'question') return finish(state, 'failed', { error: 'missing_node' });
  const scope = { ...builtInVariables(ctx.contact), ...state.vars };
  if (input.type === 'timer') {
    return due(waiting.until, ctx.now) ? moveTo(state, node.timeout?.next ?? null) : finish(state, 'wait_reply', { wakeAt: waiting.until });
  }
  if (input.type !== 'reply') return finish(state, 'wait_reply', { wakeAt: waiting.until });

  if (node.type === 'question') {
    const value = acceptAnswer(node.expect, input.text);
    if (value === null) return askAgain(node, state, waiting, scope);
    return moveTo(state, node.next, { ...state.vars, [node.saveAs]: value });
  }

  const choices = node.type === 'buttons' ? node.buttons : node.rows;
  const typed = input.text ? normalizeText(input.text) : '';
  const chosen = choices.find((c) => input.choiceId !== null && c.id === input.choiceId)
    ?? (typed !== '' ? choices.find((c) => normalizeText(c.title) === typed) : undefined);
  if (chosen) {
    const vars = node.saveAs ? { ...state.vars, [node.saveAs]: chosen.title } : state.vars;
    return moveTo(state, chosen.next, vars);
  }
  if (node.otherwise !== null) {
    const vars = node.saveAs && input.text ? { ...state.vars, [node.saveAs]: input.text.trim().slice(0, 1000) } : state.vars;
    return moveTo(state, node.otherwise, vars);
  }
  return askAgain(node, state, waiting, scope);
}

/**
 * Takes one step. Call again while `halt` is `continue`, with `{ type: 'none' }` after the
 * first call, so a reply or the timer is used once.
 */
export function stepFlow(graph: FlowGraph, state: FlowRunState, ctx: FlowContext, input: FlowInput): FlowStep {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const waiting = state.waiting;

  if (waiting?.kind === 'timer') {
    const node = byId.get(waiting.node);
    if (!node || node.type !== 'wait') return finish(state, 'failed', { error: 'missing_node' });
    if (input.type === 'timer' && due(waiting.until, ctx.now)) return moveTo(state, node.next);
    return finish(state, 'wait_timer', { wakeAt: waiting.until });
  }
  if (waiting?.kind === 'reply') {
    const node = byId.get(waiting.node);
    if (!node) return finish(state, 'failed', { error: 'missing_node' });
    return stepWaitingReply(node, state, waiting, ctx, input);
  }

  if (state.node === null) return finish(state, 'done');
  if (state.steps >= MAX_RUN_STEPS) return finish(state, 'failed', { error: 'too_many_steps' });
  const node = byId.get(state.node);
  if (!node) return finish(state, 'failed', { error: 'missing_node' });

  const counted: FlowRunState = { ...state, steps: state.steps + 1 };
  const scope = { ...builtInVariables(ctx.contact), ...state.vars };
  const freeForm = node.type === 'text' || node.type === 'media' || node.type === 'buttons' || node.type === 'list' || node.type === 'question';
  if (freeForm && !ctx.windowOpen) return finish(counted, 'failed', { error: 'window_closed' });

  const after = (next: string | null, actions: FlowStep['actions'], vars = counted.vars): FlowStep => {
    const step = moveTo(counted, next, vars);
    return { ...step, actions };
  };

  switch (node.type) {
    case 'text':
      return after(node.next, [{ type: 'text', node: node.id, text: interpolate(node.text, scope) }]);
    case 'media':
      return after(node.next, [{
        type: 'media',
        node: node.id,
        kind: node.kind,
        link: node.link,
        caption: node.caption?.trim() ? interpolate(node.caption, scope) : null,
        filename: node.filename?.trim() ? node.filename : null,
      }]);
    case 'buttons':
    case 'list':
    case 'question': {
      const until = node.timeout ? addMinutes(ctx.now, node.timeout.minutes) : null;
      const wait: FlowWaiting = { kind: 'reply', node: node.id, since: ctx.now.toISOString(), until, tries: 0 };
      return finish({ ...counted, waiting: wait }, 'wait_reply', { actions: askActions(node, scope), wakeAt: until });
    }
    case 'condition': {
      const rule = node.rules.find((r) => conditionHolds(r.when, scope, ctx));
      return after(rule ? rule.next : node.otherwise, []);
    }
    case 'tag':
      return after(node.next, [{ type: 'tag', node: node.id, add: [...node.add], remove: [...node.remove] }]);
    case 'assign':
      return after(node.next, [{ type: 'assign', node: node.id, userId: node.userId }]);
    case 'handoff':
      return finish({ ...counted, node: null }, 'handoff', { actions: [{ type: 'handoff', node: node.id, note: node.note?.trim() ? node.note : null }] });
    case 'wait': {
      const until = addMinutes(ctx.now, node.minutes);
      return finish({ ...counted, waiting: { kind: 'timer', node: node.id, until } }, 'wait_timer', { wakeAt: until });
    }
    case 'template':
      return after(node.next, [{ type: 'template', node: node.id, name: node.name, language: node.language, params: node.params.map((p) => interpolate(p, scope)), ...(node.shape ? { shape: node.shape } : {}) }]);
    case 'set':
      return after(node.next, [], { ...counted.vars, [node.name]: interpolate(node.value, scope) });
    case 'end':
      return finish({ ...counted, node: null }, 'done');
  }
}

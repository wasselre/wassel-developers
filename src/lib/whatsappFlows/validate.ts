// Checks a flow before it can be switched on. Errors block switching on; warnings are shown.
// Limits follow Meta's message rules for text, reply buttons and lists.

import { BUILT_IN_VARIABLES, VARIABLE_NAME, normalizeText, variablesIn } from './text.js';
import type { FlowGraph, FlowNode, FlowTrigger, NodeId } from './types.js';

export const FLOW_LIMITS = {
  nodes: 200,
  text: 4096,
  buttonsBody: 1024,
  header: 60,
  footer: 60,
  buttons: 3,
  buttonTitle: 20,
  rows: 10,
  rowTitle: 24,
  rowDescription: 72,
  listButton: 20,
  caption: 1024,
  choiceId: 200,
  waitMinutes: 30 * 24 * 60,
  timeoutMinutes: 7 * 24 * 60,
  keywords: 50,
  keyword: 100,
  cooldownHours: 720,
  templateParams: 20,
} as const;

export type FlowProblemCode =
  | 'no_start'
  | 'start_missing'
  | 'too_many_nodes'
  | 'duplicate_node'
  | 'missing_next'
  | 'empty_text'
  | 'text_too_long'
  | 'header_too_long'
  | 'footer_too_long'
  | 'no_choices'
  | 'too_many_choices'
  | 'choice_title'
  | 'choice_description'
  | 'choice_id'
  | 'duplicate_choice'
  | 'list_button'
  | 'bad_link'
  | 'caption_too_long'
  | 'bad_variable'
  | 'unknown_variable'
  | 'bad_minutes'
  | 'bad_template'
  | 'template_changed'
  | 'bad_hours'
  | 'bad_weekday'
  | 'no_rules'
  | 'no_user'
  | 'empty_tag_step'
  | 'loop_without_wait'
  | 'unreachable'
  | 'no_trigger'
  | 'bad_trigger';

export interface FlowProblem {
  node: NodeId | null;
  code: FlowProblemCode;
  detail?: string;
}

export interface FlowCheck {
  errors: FlowProblem[];
  warnings: FlowProblem[];
}

/** Where a step can lead: every branch, answer, fallback and timeout. */
export function nodeExits(node: FlowNode): Array<NodeId | null> {
  switch (node.type) {
    case 'buttons':
      return [...node.buttons.map((b) => b.next), node.otherwise, node.timeout?.next ?? null];
    case 'list':
      return [...node.rows.map((r) => r.next), node.otherwise, node.timeout?.next ?? null];
    case 'question':
      return [node.next, node.timeout?.next ?? null];
    case 'condition':
      return [...node.rules.map((r) => r.next), node.otherwise];
    case 'handoff':
    case 'end':
      return [];
    default:
      return [node.next];
  }
}

/** Steps that stop and wait, so a loop through one of them can't spin. */
function pauses(node: FlowNode): boolean {
  return node.type === 'buttons' || node.type === 'list' || node.type === 'question' || node.type === 'wait';
}

function isHttps(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch {
    // Not a URL at all; the caller reports it as a bad link.
    return false;
  }
}

function texts(node: FlowNode): string[] {
  switch (node.type) {
    case 'text':
      return [node.text];
    case 'media':
      return [node.caption ?? ''];
    case 'buttons':
      return [node.text, node.header ?? '', node.footer ?? ''];
    case 'list':
      return [node.text, node.header ?? '', node.footer ?? ''];
    case 'question':
      return [node.text, node.retry ?? ''];
    case 'template':
      return node.params;
    case 'set':
      return [node.value];
    default:
      return [];
  }
}

export function checkFlow(graph: FlowGraph): FlowCheck {
  const errors: FlowProblem[] = [];
  const warnings: FlowProblem[] = [];
  const error = (node: NodeId | null, code: FlowProblemCode, detail?: string) => errors.push(detail === undefined ? { node, code } : { node, code, detail });

  if (graph.nodes.length > FLOW_LIMITS.nodes) error(null, 'too_many_nodes');
  const byId = new Map<NodeId, FlowNode>();
  for (const node of graph.nodes) {
    if (byId.has(node.id)) error(node.id, 'duplicate_node');
    byId.set(node.id, node);
  }
  if (graph.start === null) error(null, 'no_start');
  else if (!byId.has(graph.start)) error(null, 'start_missing');

  const saved = new Set<string>(BUILT_IN_VARIABLES);
  for (const node of graph.nodes) {
    if ((node.type === 'question' || node.type === 'set') && VARIABLE_NAME.test(node.type === 'set' ? node.name : node.saveAs)) {
      saved.add(node.type === 'set' ? node.name : node.saveAs);
    }
    if ((node.type === 'buttons' || node.type === 'list') && node.saveAs && VARIABLE_NAME.test(node.saveAs)) saved.add(node.saveAs);
  }

  for (const node of graph.nodes) {
    for (const next of nodeExits(node)) if (next !== null && !byId.has(next)) error(node.id, 'missing_next', next);
    for (const text of texts(node)) {
      for (const name of variablesIn(text)) if (!saved.has(name)) warnings.push({ node: node.id, code: 'unknown_variable', detail: name });
    }
    switch (node.type) {
      case 'text':
        if (node.text.trim() === '') error(node.id, 'empty_text');
        if (node.text.length > FLOW_LIMITS.text) error(node.id, 'text_too_long');
        break;
      case 'media':
        if (!isHttps(node.link)) error(node.id, 'bad_link');
        if ((node.caption ?? '').length > FLOW_LIMITS.caption) error(node.id, 'caption_too_long');
        break;
      case 'buttons':
      case 'list': {
        const choices = node.type === 'buttons' ? node.buttons : node.rows;
        const max = node.type === 'buttons' ? FLOW_LIMITS.buttons : FLOW_LIMITS.rows;
        const titleMax = node.type === 'buttons' ? FLOW_LIMITS.buttonTitle : FLOW_LIMITS.rowTitle;
        if (node.text.trim() === '') error(node.id, 'empty_text');
        if (node.text.length > (node.type === 'buttons' ? FLOW_LIMITS.buttonsBody : FLOW_LIMITS.text)) error(node.id, 'text_too_long');
        if ((node.header ?? '').length > FLOW_LIMITS.header) error(node.id, 'header_too_long');
        if ((node.footer ?? '').length > FLOW_LIMITS.footer) error(node.id, 'footer_too_long');
        if (choices.length === 0) error(node.id, 'no_choices');
        if (choices.length > max) error(node.id, 'too_many_choices');
        const ids = new Set<string>();
        const titles = new Set<string>();
        for (const choice of choices) {
          if (choice.title.trim() === '' || choice.title.length > titleMax) error(node.id, 'choice_title', choice.id);
          if ((choice.description ?? '').length > FLOW_LIMITS.rowDescription) error(node.id, 'choice_description', choice.id);
          if (!/^[A-Za-z0-9_.:-]{1,200}$/.test(choice.id)) error(node.id, 'choice_id', choice.id);
          const title = normalizeText(choice.title);
          if (ids.has(choice.id) || titles.has(title)) error(node.id, 'duplicate_choice', choice.id);
          ids.add(choice.id);
          titles.add(title);
        }
        if (node.type === 'list' && (node.button.trim() === '' || node.button.length > FLOW_LIMITS.listButton)) error(node.id, 'list_button');
        if (node.saveAs !== undefined && !VARIABLE_NAME.test(node.saveAs)) error(node.id, 'bad_variable', node.saveAs);
        if (node.timeout && !(node.timeout.minutes >= 1 && node.timeout.minutes <= FLOW_LIMITS.timeoutMinutes)) error(node.id, 'bad_minutes');
        break;
      }
      case 'question':
        if (node.text.trim() === '') error(node.id, 'empty_text');
        if (node.text.length > FLOW_LIMITS.text || (node.retry ?? '').length > FLOW_LIMITS.text) error(node.id, 'text_too_long');
        if (!VARIABLE_NAME.test(node.saveAs)) error(node.id, 'bad_variable', node.saveAs);
        if (node.timeout && !(node.timeout.minutes >= 1 && node.timeout.minutes <= FLOW_LIMITS.timeoutMinutes)) error(node.id, 'bad_minutes');
        break;
      case 'condition':
        if (node.rules.length === 0) error(node.id, 'no_rules');
        for (const rule of node.rules) {
          const when = rule.when;
          if (when.subject === 'hours') {
            const ok = (v: string) => /^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(v);
            if (!ok(when.from) || !ok(when.to) || when.from === when.to) error(node.id, 'bad_hours');
          }
          if (when.subject === 'weekday' && (when.days.length === 0 || when.days.some((d) => !Number.isInteger(d) || d < 0 || d > 6))) error(node.id, 'bad_weekday');
          if (when.subject === 'var' && !VARIABLE_NAME.test(when.name)) error(node.id, 'bad_variable', when.name);
          if (when.subject === 'tag' && when.tag.trim() === '') error(node.id, 'empty_tag_step');
        }
        break;
      case 'tag':
        if (node.add.length === 0 && node.remove.length === 0) error(node.id, 'empty_tag_step');
        break;
      case 'assign':
        if (node.userId.trim() === '') error(node.id, 'no_user');
        break;
      case 'wait':
        if (!(Number.isInteger(node.minutes) && node.minutes >= 1 && node.minutes <= FLOW_LIMITS.waitMinutes)) error(node.id, 'bad_minutes');
        break;
      case 'template':
        if (!/^[a-z0-9_]{1,512}$/.test(node.name) || !/^[a-z]{2,3}(_[A-Z]{2})?$/.test(node.language) || node.params.length > FLOW_LIMITS.templateParams
          || (node.shape !== undefined && !/^(code|b[0-9]{1,3}h[01]u[0-9]c[01])$/.test(node.shape))) error(node.id, 'bad_template');
        break;
      case 'set':
        if (!VARIABLE_NAME.test(node.name)) error(node.id, 'bad_variable', node.name);
        break;
      default:
        break;
    }
  }

  // A loop made only of steps that never wait would send messages without end.
  const state = new Map<NodeId, 'open' | 'done'>();
  const visit = (id: NodeId): boolean => {
    const node = byId.get(id);
    if (!node || pauses(node)) return false;
    if (state.get(id) === 'open') return true;
    if (state.get(id) === 'done') return false;
    state.set(id, 'open');
    const looped = nodeExits(node).some((next) => next !== null && visit(next));
    state.set(id, 'done');
    return looped;
  };
  for (const node of graph.nodes) {
    if (!pauses(node) && visit(node.id)) {
      error(node.id, 'loop_without_wait');
      break;
    }
  }

  if (graph.start !== null && byId.has(graph.start)) {
    const reached = new Set<NodeId>([graph.start]);
    const queue = [graph.start];
    while (queue.length > 0) {
      const node = byId.get(queue.shift() as NodeId);
      if (!node) continue;
      for (const next of nodeExits(node)) {
        if (next !== null && byId.has(next) && !reached.has(next)) {
          reached.add(next);
          queue.push(next);
        }
      }
    }
    for (const node of graph.nodes) if (!reached.has(node.id)) warnings.push({ node: node.id, code: 'unreachable' });
  }

  return { errors, warnings };
}

export function checkTriggers(triggers: FlowTrigger[]): FlowProblem[] {
  const problems: FlowProblem[] = [];
  if (triggers.length === 0) problems.push({ node: null, code: 'no_trigger' });
  triggers.forEach((trigger, index) => {
    const bad = () => problems.push({ node: null, code: 'bad_trigger', detail: String(index) });
    switch (trigger.type) {
      case 'keyword':
        if (trigger.keywords.length === 0 || trigger.keywords.length > FLOW_LIMITS.keywords) bad();
        else if (trigger.keywords.some((k) => normalizeText(k) === '' || k.length > FLOW_LIMITS.keyword)) bad();
        break;
      case 'any_message':
        if (!(Number.isInteger(trigger.cooldownHours) && trigger.cooldownHours >= 1 && trigger.cooldownHours <= FLOW_LIMITS.cooldownHours)) bad();
        break;
      case 'ad':
        if (trigger.adIds.some((id) => !/^[0-9]{5,30}$/.test(id))) bad();
        break;
      case 'button':
        if (trigger.payloads.length === 0 || trigger.payloads.some((p) => p.trim() === '' || p.length > 256)) bad();
        break;
      default:
        break;
    }
  });
  return problems;
}

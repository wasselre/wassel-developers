import { describe, expect, it } from 'vitest';
import { MAX_RUN_STEPS, MAX_TRIES, newRunState, stepFlow } from './engine';
import { acceptAnswer, interpolate, normalizeText } from './text';
import { matchTrigger, type TriggerFlow } from './triggers';
import type { FlowContext, FlowGraph, FlowInput, FlowRunState, FlowStep } from './types';
import { checkFlow, checkTriggers } from './validate';

// Monday 2 November 2026, 09:00 in Riyadh.
const NOW = new Date('2026-11-02T06:00:00Z');

function ctx(overrides: Partial<FlowContext> = {}): FlowContext {
  return { now: NOW, timeZone: 'Asia/Riyadh', contact: { name: 'Sara Ali', phone: '+966500000000' }, tags: new Set(), windowOpen: true, ...overrides };
}

/** Runs steps until the flow stops, the way the server runner does. */
function run(graph: FlowGraph, state: FlowRunState, context: FlowContext, input: FlowInput): { steps: FlowStep[]; last: FlowStep } {
  const steps: FlowStep[] = [];
  let next: FlowInput = input;
  let current = state;
  for (let i = 0; i < 50; i += 1) {
    const step = stepFlow(graph, current, context, next);
    steps.push(step);
    current = step.state;
    next = { type: 'none' };
    if (step.halt !== 'continue') break;
  }
  return { steps, last: steps[steps.length - 1] as FlowStep };
}

const welcome: FlowGraph = {
  version: 1,
  start: 'hello',
  nodes: [
    { id: 'hello', type: 'text', text: 'Hello {{first_name|there}}', next: 'menu' },
    {
      id: 'menu',
      type: 'buttons',
      text: 'What do you need?',
      buttons: [
        { id: 'prices', title: 'الأسعار', next: 'prices' },
        { id: 'visit', title: 'Book a visit', next: 'ask_day' },
      ],
      otherwise: null,
      saveAs: 'choice',
      timeout: { minutes: 60, next: 'bye' },
    },
    { id: 'prices', type: 'text', text: 'Prices start at 900,000', next: null },
    { id: 'ask_day', type: 'question', text: 'How many bedrooms?', saveAs: 'bedrooms', expect: 'number', retry: 'A number, please', next: 'thanks' },
    { id: 'thanks', type: 'text', text: 'Noted: {{bedrooms}} bedrooms, {{choice}}', next: 'person' },
    { id: 'person', type: 'handoff', note: 'Wants a visit' },
    { id: 'bye', type: 'text', text: 'Write any time', next: null },
  ],
};

describe('stepFlow', () => {
  it('sends, waits for a tap and follows the tapped branch', () => {
    const first = run(welcome, newRunState(welcome), ctx(), { type: 'none' });
    expect(first.steps.flatMap((s) => s.actions).map((a) => a.type)).toEqual(['text', 'buttons']);
    expect(first.steps[0]?.actions[0]).toMatchObject({ text: 'Hello Sara' });
    expect(first.last.halt).toBe('wait_reply');
    expect(first.last.wakeAt).toBe('2026-11-02T07:00:00.000Z');

    const tapped = run(welcome, first.last.state, ctx(), { type: 'reply', text: 'الأسعار', choiceId: 'prices' });
    expect(tapped.steps.flatMap((s) => s.actions)).toMatchObject([{ type: 'text', text: 'Prices start at 900,000' }]);
    expect(tapped.last.halt).toBe('done');
    expect(tapped.last.state.vars.choice).toBe('الأسعار');
  });

  it('takes a typed title as the tap, folding Arabic spelling', () => {
    const waiting = run(welcome, newRunState(welcome), ctx(), { type: 'none' }).last.state;
    const typed = run(welcome, waiting, ctx(), { type: 'reply', text: 'الاسعار!', choiceId: null });
    expect(typed.steps.flatMap((s) => s.actions)).toMatchObject([{ type: 'text', text: 'Prices start at 900,000' }]);
  });

  it('asks again on an unknown answer, then gives up to the timeout branch', () => {
    let state = run(welcome, newRunState(welcome), ctx(), { type: 'none' }).last.state;
    for (let i = 1; i < MAX_TRIES; i += 1) {
      const again = run(welcome, state, ctx(), { type: 'reply', text: 'maybe', choiceId: null });
      expect(again.last.halt).toBe('wait_reply');
      expect(again.last.actions[0]?.type).toBe('buttons');
      state = again.last.state;
    }
    const gaveUp = run(welcome, state, ctx(), { type: 'reply', text: 'maybe', choiceId: null });
    expect(gaveUp.steps.flatMap((s) => s.actions)).toMatchObject([{ type: 'text', text: 'Write any time' }]);
  });

  it('keeps a valid answer, retries an invalid one, and hands over', () => {
    let state = run(welcome, newRunState(welcome), ctx(), { type: 'none' }).last.state;
    state = run(welcome, state, ctx(), { type: 'reply', text: 'Book a visit', choiceId: 'visit' }).last.state;
    const wrong = run(welcome, state, ctx(), { type: 'reply', text: 'three', choiceId: null });
    expect(wrong.last.actions).toMatchObject([{ type: 'text', text: 'A number, please' }]);
    const right = run(welcome, wrong.last.state, ctx(), { type: 'reply', text: '٣', choiceId: null });
    expect(right.steps.flatMap((s) => s.actions)).toMatchObject([
      { type: 'text', text: 'Noted: 3 bedrooms, Book a visit' },
      { type: 'handoff', note: 'Wants a visit' },
    ]);
    expect(right.last.halt).toBe('handoff');
  });

  it('times a question out only once its time has passed', () => {
    const state = run(welcome, newRunState(welcome), ctx(), { type: 'none' }).last.state;
    expect(run(welcome, state, ctx({ now: new Date('2026-11-02T06:30:00Z') }), { type: 'timer' }).last.halt).toBe('wait_reply');
    const late = run(welcome, state, ctx({ now: new Date('2026-11-02T07:00:01Z') }), { type: 'timer' });
    expect(late.steps.flatMap((s) => s.actions)).toMatchObject([{ type: 'text', text: 'Write any time' }]);
  });

  it('waits, ignores replies meanwhile, and goes on when the timer is due', () => {
    const graph: FlowGraph = { version: 1, start: 'w', nodes: [{ id: 'w', type: 'wait', minutes: 30, next: 't' }, { id: 't', type: 'text', text: 'Still interested?', next: null }] };
    const waiting = run(graph, newRunState(graph), ctx(), { type: 'none' }).last;
    expect(waiting.halt).toBe('wait_timer');
    expect(waiting.wakeAt).toBe('2026-11-02T06:30:00.000Z');
    expect(run(graph, waiting.state, ctx(), { type: 'reply', text: 'hi', choiceId: null }).last.halt).toBe('wait_timer');
    const due = run(graph, waiting.state, ctx({ now: new Date('2026-11-02T06:31:00Z') }), { type: 'timer' });
    expect(due.steps.flatMap((s) => s.actions)).toMatchObject([{ type: 'text', text: 'Still interested?' }]);
  });

  it('refuses free-form messages after the 24-hour window but still sends a template', () => {
    const graph: FlowGraph = {
      version: 1,
      start: 'tpl',
      nodes: [
        { id: 'tpl', type: 'template', name: 'visit_reminder', language: 'ar', params: ['{{name}}'], next: 'txt' },
        { id: 'txt', type: 'text', text: 'Hi', next: null },
      ],
    };
    const result = run(graph, newRunState(graph), ctx({ windowOpen: false }), { type: 'none' });
    expect(result.steps[0]?.actions).toMatchObject([{ type: 'template', name: 'visit_reminder', params: ['Sara Ali'] }]);
    expect(result.last).toMatchObject({ halt: 'failed', error: 'window_closed' });
  });

  it('branches on local hours, weekday, tags and variables', () => {
    const graph: FlowGraph = {
      version: 1,
      start: 'set',
      nodes: [
        { id: 'set', type: 'set', name: 'city', value: 'Riyadh', next: 'c' },
        {
          id: 'c',
          type: 'condition',
          rules: [
            { when: { subject: 'hours', from: '22:00', to: '06:00' }, next: 'night' },
            { when: { subject: 'tag', tag: 'vip', op: 'has' }, next: 'vip' },
            { when: { subject: 'weekday', days: [1] }, next: 'monday' },
          ],
          otherwise: 'other',
        },
        { id: 'night', type: 'text', text: 'night', next: null },
        { id: 'vip', type: 'text', text: 'vip in {{city}}', next: null },
        { id: 'monday', type: 'text', text: 'monday', next: null },
        { id: 'other', type: 'text', text: 'other', next: null },
      ],
    };
    const text = (c: FlowContext) => run(graph, newRunState(graph), c, { type: 'none' }).steps.flatMap((s) => s.actions).map((a) => (a.type === 'text' ? a.text : ''));
    expect(text(ctx())).toEqual(['monday']);
    expect(text(ctx({ tags: new Set(['vip']) }))).toEqual(['vip in Riyadh']);
    expect(text(ctx({ now: new Date('2026-11-02T20:00:00Z') }))).toEqual(['night']);
  });

  it('stops a run that has taken too many steps', () => {
    const graph: FlowGraph = { version: 1, start: 'a', nodes: [{ id: 'a', type: 'text', text: 'x', next: null }] };
    expect(stepFlow(graph, { ...newRunState(graph), steps: MAX_RUN_STEPS }, ctx(), { type: 'none' })).toMatchObject({ halt: 'failed', error: 'too_many_steps' });
  });
});

describe('text helpers', () => {
  it('folds Arabic, digits and punctuation', () => {
    expect(normalizeText('مرحباً!')).toBe(normalizeText('مرحبا'));
    expect(normalizeText('أسعار  ١٢')).toBe('اسعار 12');
    expect(normalizeText('Hello, World')).toBe('hello world');
  });

  it('fills variables with fallbacks and never leaves a placeholder', () => {
    expect(interpolate('Hi {{name|friend}}, {{missing}}!', { name: '' })).toBe('Hi friend, !');
  });

  it('checks answers by kind', () => {
    expect(acceptAnswer('number', '١٬٥٠٠')).toBe('1500');
    expect(acceptAnswer('email', 'A@B.co')).toBe('a@b.co');
    expect(acceptAnswer('phone', '+966 50 000 0000')).toBe('+966500000000');
    expect(acceptAnswer('phone', 'call me')).toBeNull();
  });
});

describe('checkFlow', () => {
  it('passes the welcome flow', () => {
    expect(checkFlow(welcome).errors).toEqual([]);
  });

  it('finds broken links, limits and loops that never wait', () => {
    const graph: FlowGraph = {
      version: 1,
      start: 'a',
      nodes: [
        { id: 'a', type: 'text', text: 'one {{nope}}', next: 'b' },
        { id: 'b', type: 'set', name: 'x', value: '1', next: 'a' },
        {
          id: 'menu',
          type: 'buttons',
          text: 'pick',
          buttons: [1, 2, 3, 4].map((n) => ({ id: `b${n}`, title: `Choice number ${n} is long`, next: 'gone' })),
          otherwise: null,
        },
      ],
    };
    const check = checkFlow(graph);
    const codes = check.errors.map((e) => e.code);
    expect(codes).toContain('loop_without_wait');
    expect(codes).toContain('too_many_choices');
    expect(codes).toContain('choice_title');
    expect(codes).toContain('missing_next');
    expect(check.warnings.map((w) => w.code)).toEqual(expect.arrayContaining(['unknown_variable', 'unreachable']));
  });

  it('allows a loop through a step that waits', () => {
    const graph: FlowGraph = {
      version: 1,
      start: 'q',
      nodes: [
        { id: 'q', type: 'question', text: 'Again?', saveAs: 'again', expect: 'text', next: 't' },
        { id: 't', type: 'text', text: 'ok', next: 'q' },
      ],
    };
    expect(checkFlow(graph).errors).toEqual([]);
  });

  it('checks triggers', () => {
    expect(checkTriggers([]).map((p) => p.code)).toEqual(['no_trigger']);
    expect(checkTriggers([{ type: 'keyword', keywords: ['!!'], match: 'exact' }]).map((p) => p.code)).toEqual(['bad_trigger']);
    expect(checkTriggers([{ type: 'ad', adIds: ['120200000000001'] }])).toEqual([]);
  });
});

describe('matchTrigger', () => {
  const flows: TriggerFlow[] = [
    { id: 'ad-1', triggers: [{ type: 'ad', adIds: ['111111'] }] },
    { id: 'any-ad', triggers: [{ type: 'ad', adIds: [] }] },
    { id: 'price', triggers: [{ type: 'keyword', keywords: ['سعر', 'price'], match: 'contains' }] },
    { id: 'hi', triggers: [{ type: 'keyword', keywords: ['hello'], match: 'exact' }] },
    { id: 'welcome', triggers: [{ type: 'first_message' }] },
    { id: 'default', triggers: [{ type: 'any_message', cooldownHours: 24 }] },
  ];
  const message = { text: null, buttonPayload: null, adId: null, fromAd: false, firstMessage: false };
  const idle = { now: NOW, running: false, lastDefaultReply: new Map<string, string>() };

  it('prefers the ad, then the specific ad', () => {
    expect(matchTrigger(flows, { ...message, fromAd: true, adId: '111111', text: 'price?' }, idle)?.flowId).toBe('ad-1');
    expect(matchTrigger(flows, { ...message, fromAd: true, adId: '999999' }, idle)?.flowId).toBe('any-ad');
  });

  it('matches keywords inside joined Arabic words and folds spelling', () => {
    expect(matchTrigger(flows, { ...message, text: 'كم السعر' }, idle)?.flowId).toBe('price');
    expect(matchTrigger(flows, { ...message, text: 'ابغى سعر الشقة' }, idle)?.flowId).toBe('price');
    expect(matchTrigger(flows, { ...message, text: 'Hello!' }, idle)?.flowId).toBe('hi');
    expect(matchTrigger(flows, { ...message, text: 'hello there' }, idle)?.flowId).toBe('default');
  });

  it('lets only an exact keyword take over a running flow', () => {
    const running = { ...idle, running: true };
    expect(matchTrigger(flows, { ...message, text: 'hello' }, running)).toMatchObject({ flowId: 'hi', interrupts: true });
    expect(matchTrigger(flows, { ...message, text: 'what price' }, running)).toBeNull();
    expect(matchTrigger(flows, { ...message, text: 'ok', firstMessage: true }, running)).toBeNull();
  });

  it('greets a first message and keeps the default reply to its cooldown', () => {
    expect(matchTrigger(flows, { ...message, text: 'hey', firstMessage: true }, idle)?.flowId).toBe('welcome');
    expect(matchTrigger(flows, { ...message, text: 'hey' }, idle)?.flowId).toBe('default');
    const recent = { ...idle, lastDefaultReply: new Map([['default', '2026-11-02T01:00:00Z']]) };
    expect(matchTrigger(flows, { ...message, text: 'hey' }, recent)).toBeNull();
  });
});

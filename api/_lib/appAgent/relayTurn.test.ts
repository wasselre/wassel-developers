/**
 * A colleague's answer to a question the assistant asked the team, passed on in its own turn
 * (wd-test, 7 Dec 2026: the answer was saved, the turn ran, and the model answered <no_reply>).
 */
import { describe, expect, it, vi } from 'vitest';
import type { AgentContext } from '../../../src/lib/whatsappAgent/types.js';
import { planAgentTurn, type Generate } from './brain.js';

const NOW = '2026-12-07T13:58:00+03:00';
const QUESTION = 'أرسل العميل صورة مع هذا النص: "هل هذا المخطط متوفر عندكم؟". راجعها لو سمحت.';
const ANSWER = 'هذا المخطط غير متوفر حالياً، والمتوفر في تلال السعادة 2 شقق بثلاث غرف.';
function ctx(messages: AgentContext['messages'], answers = [{ id: 'q1', question: QUESTION, answer: ANSWER, project_id: null }]): AgentContext {
  return {
    session: 'app_sales', chat_wid: 'synthetic@c.us', client_id: 'client', now: NOW, language: 'ar', messages,
    calls: [], profiles: [], main_project: null, original_attribution: {}, commitments: [], asked: [], sent_projects: [], pending_questions: [],
    colleague_answers: answers,
    projects: [{ id: 'p2', name: 'تلال السعادة 2', city: 'Riyadh', district: 'North', readiness: 'ready', handover: null, knowledge: {}, revision: '1:1' }], units: [],
  } as AgentContext;
}
const asked: AgentContext['messages'] = [
  { id: 'c1', role: 'customer', text: 'هل هذا المخطط متوفر عندكم؟', at: '2026-12-07T12:02:46+03:00', media: 'image' },
  { id: 'a1', role: 'agent', text: 'ما أقدر أشوف الصورة، سألت زميلي يراجعها وأرجع لك.', at: '2026-12-07T12:03:00+03:00' },
];
const says = (text: string): Generate => vi.fn(async () => ({ content: [{ type: 'text', text }], usage: { input_tokens: 1, output_tokens: 1 } }));

describe('a colleague\'s answer with no new customer message', () => {
  it('is passed on even when the model says there is nothing to send, as it did live', async () => {
    const generate = says('<no_reply>');
    const plan = await planAgentTurn(ctx(asked), generate);
    expect(plan.reply).toBe(ANSWER);
    expect(plan.relayed_question_ids).toEqual(['q1']);
    expect(plan.fallback).toBe(false);
    // Not a second question to the team about the same old image.
    expect(plan.actions).toEqual([]);
  });
  it('tells the model why this turn runs', async () => {
    const generate = says('بخصوص المخطط: غير متوفر حالياً، والمتوفر في تلال السعادة 2 شقق بثلاث غرف.');
    const plan = await planAgentTurn(ctx(asked), generate);
    const input = JSON.stringify((generate as ReturnType<typeof vi.fn>).mock.calls[0][0]);
    expect(input).toContain('\\"trigger\\":\\"colleague_answer\\"');
    expect(input).toContain('never answer <no_reply>');
    expect(plan.reply).toBe('بخصوص المخطط: غير متوفر حالياً، والمتوفر في تلال السعادة 2 شقق بثلاث غرف.');
    // Relayed even though the model did not call relay_rep_answer, so it is not sent twice.
    expect(plan.relayed_question_ids).toEqual(['q1']);
  });
  it('does not rerun the rules before the AI on the customer\'s old message', async () => {
    const generate = says('<no_reply>');
    const plan = await planAgentTurn(ctx([
      { id: 'c1', role: 'customer', text: 'السلام عليكم', at: '2026-12-07T12:02:46+03:00' },
      { id: 'a1', role: 'agent', text: 'وعليكم السلام، أتأكد لك من زميلي.', at: '2026-12-07T12:03:00+03:00' },
    ]), generate);
    expect(generate).toHaveBeenCalled();
    expect(plan.reply).toBe(ANSWER);
  });
});

describe('a customer message with an answer waiting', () => {
  it('is an ordinary turn: the model may still decide no message is needed', async () => {
    const plan = await planAgentTurn(ctx([...asked, { id: 'c2', role: 'customer', text: 'تمام شكراً', at: NOW }]), says('<no_reply>'));
    expect(plan.reply).toBeNull();
    expect(plan.relayed_question_ids).toEqual([]);
  });
  it('and a turn with no answer and no new message stays silent', async () => {
    const plan = await planAgentTurn(ctx(asked, []), says('<no_reply>'));
    expect(plan.reply).toBeNull();
  });
});

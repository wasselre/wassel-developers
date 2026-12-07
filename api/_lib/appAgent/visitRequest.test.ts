/**
 * A visit the customer agreed to becomes a visit request, as in the live chat of 7 Dec 2026:
 * the assistant asked "tomorrow or next Tuesday?", the customer answered with a day and a time only.
 */
import { describe, expect, it, vi } from 'vitest';
import type { AgentContext } from '../../../src/lib/whatsappAgent/types.js';
import { TurnTools, ToolHint } from './tools.js';
import { planAgentTurn, type Generate } from './brain.js';

const NOW = '2026-12-07T11:08:00+03:00';
const ASKED = 'أبغى أزور أطياف الدانة يوم الثلاثاء الجاي الساعة ٥ العصر';
const ANSWER = 'بكرة الثلاثاء الساعة ٥ العصر لو سمحت';
function ctx(messages: Array<[AgentContext['messages'][number]['role'], string]> = [['customer', ASKED], ['agent', 'تقصد بكرة الثلاثاء ولا الثلاثاء اللي بعده؟'], ['customer', ANSWER]]): AgentContext {
  return {
    session: 'app_sales', chat_wid: 'synthetic@c.us', client_id: 'client', now: NOW, language: 'ar',
    messages: messages.map(([role, text], i) => ({ id: `m${i}`, role, text, at: NOW })),
    calls: [], profiles: [], main_project: null, original_attribution: {}, commitments: [], asked: [], sent_projects: [], pending_questions: [], colleague_answers: [],
    projects: [{ id: 'p1', name: 'أطياف الدانة', city: 'Riyadh', district: 'North', readiness: 'ready', handover: null, knowledge: {}, revision: '1:1' }], units: [],
  } as AgentContext;
}
const visit = (tools: TurnTools, at: string, customer_evidence: string) => tools.execute('book_visit', { project_id: 'p1', at, customer_evidence });

describe('a visit the customer agreed to', () => {
  it('accepts the quote of two messages joined as the model joined them live', async () => {
    const tools = new TurnTools(ctx());
    await expect(visit(tools, '2026-12-08T17:00:00+03:00', `${ASKED} / ${ANSWER}`)).resolves.toMatchObject({ status: 'request_only', confirmed: false });
    expect(tools.actions).toEqual([{ kind: 'visit_request', project_id: 'p1', at: '2026-12-08T17:00:00+03:00', customer_evidence: `${ASKED} / ${ANSWER}` }]);
  });
  it('accepts the answer alone when the visit is what the conversation is about', async () => {
    const tools = new TurnTools(ctx());
    await expect(visit(tools, '2026-12-08T17:00:00+03:00', ANSWER)).resolves.toMatchObject({ status: 'request_only' });
  });
  it('still needs a visit somewhere in the latest messages', async () => {
    const tools = new TurnTools(ctx([['customer', 'كم سعر الشقة؟'], ['agent', 'تبدأ من ٧٥٠ ألف'], ['customer', ANSWER]]));
    await expect(visit(tools, '2026-12-08T17:00:00+03:00', ANSWER)).rejects.toThrow(/Visit intent required/);
  });
  it('still needs the customer\'s own words, each part of a joined quote included', async () => {
    const tools = new TurnTools(ctx());
    await expect(visit(tools, '2026-12-08T17:00:00+03:00', `${ANSWER} / أكد لي الموعد`)).rejects.toBeInstanceOf(ToolHint);
    await expect(visit(tools, '2026-12-08T17:00:00+03:00', 'تقصد بكرة الثلاثاء')).rejects.toThrow(/own words/);
  });
  it('refuses a UTC time and says how to write it, so the model can send it again', async () => {
    const tools = new TurnTools(ctx());
    await expect(visit(tools, '2026-12-08T14:00:00Z', ANSWER)).rejects.toThrow('YYYY-MM-DDTHH:MM:00+03:00');
    expect(tools.actions).toEqual([]);
  });
  it('passes the hint to the model, which then books it', async () => {
    const calls: unknown[] = [];
    const generate = vi.fn<Generate>(async (request) => {
      calls.push(request);
      const step = calls.length;
      if (step === 1) return { content: [{ type: 'tool_use', id: 't1', name: 'book_visit', input: { project_id: 'p1', at: '2026-12-08T14:00:00Z', customer_evidence: ANSWER } }], usage: { input_tokens: 1, output_tokens: 1 } };
      if (step === 2) return { content: [{ type: 'tool_use', id: 't2', name: 'book_visit', input: { project_id: 'p1', at: '2026-12-08T17:00:00+03:00', customer_evidence: ANSWER } }], usage: { input_tokens: 1, output_tokens: 1 } };
      return { content: [{ type: 'text', text: 'تمام، رفعت طلب الزيارة بكرة الساعة ٥ العصر للفريق يأكدونه لك.' }], usage: { input_tokens: 1, output_tokens: 1 } };
    });
    const plan = await planAgentTurn(ctx(), generate);
    const second = JSON.stringify(calls[1]);
    expect(second).toContain('written as YYYY-MM-DDTHH:MM:00+03:00');
    expect(plan.actions.filter((a) => a.kind === 'visit_request')).toHaveLength(1);
  });
});

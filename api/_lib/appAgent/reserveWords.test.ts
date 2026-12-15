/**
 * «ابي أحجز» and "I want to reserve" go the same way (scenario lab, 16 Dec 2026: E1). The fixed reservation hand-over
 * took the Arabic words before the model, so a customer reserving a unit the chat had just sent got a person and no
 * reservation request; the English "I would like to" was not in the list and reached the model. Now, in both languages:
 * with a project named or already sent, the model asks for the unit with reserve_request; with nothing to reserve, a
 * person answers. Synthetic data only.
 */
import { describe, expect, it, vi } from 'vitest';
import type { AgentContext } from '../../../src/lib/whatsappAgent/types.js';
import { DEFAULT_ASSISTANT_SETTINGS } from '../../../src/lib/whatsappAgent/settings.js';
import { planAgentTurn, reservationHasSubject, type Generate } from './brain.js';

const NOW = '2026-12-16T10:00:00+03:00';
const ctx = (text: string, over: Partial<AgentContext> = {}): AgentContext => ({
  session: 'app_sales', chat_wid: 'synthetic@c.us', client_id: 'client', now: NOW, language: 'ar',
  messages: [{ id: 'm1', role: 'customer', text, at: NOW }],
  calls: [], profiles: [], main_project: null, original_attribution: {}, commitments: [], asked: [], sent_projects: [], pending_questions: [], colleague_answers: [],
  projects: [{ id: 'p1', name: 'Synthetic Gardens', city: 'Riyadh', district: 'North', readiness: 'ready', handover: null, knowledge: {}, revision: '1:1', media: { photo_count: 0, video_links: [], brochure_link: null, brochure_file: true } }],
  units: [{ id: 'u1', project_id: 'p1', code: 'A-101', type: 'apartment', bedrooms: 3, area: 150, price: 900000, floor: '2', components: [], revision: '1' }],
  settings: DEFAULT_ASSISTANT_SETTINGS,
  ...over,
} as AgentContext);
const call = (name: string, input: Record<string, unknown>) => ({ type: 'tool_use' as const, name, input, id: `t-${name}` });
const text = (t: string) => ({ type: 'text' as const, text: t });
/** The model finds the unit and asks for it; any further round says nothing more. */
const reserving = (evidence: string): Generate => {
  const rounds = [[call('search', { project_id: 'p1', unit_code: 'A-101' })], [call('reserve_request', { project_id: 'p1', unit_id: 'u1', customer_evidence: evidence })], [text('وصّلت طلب حجز الشقة A-101 للفريق، وبيتواصلون معك.')]];
  return vi.fn(async () => ({ content: rounds.shift() ?? [text('<no_reply>')], usage: { input_tokens: 1, output_tokens: 1 } }));
};

describe('a reservation in the customer\'s words', () => {
  it.each([
    ['ابي احجز شقة من اللي ارسلتها، اول وحدة متاحة', { sent_projects: ['p1'] }],
    ['ابي احجز شقة في Synthetic Gardens', {}],
    ['I would like to reserve the first available unit you sent', { sent_projects: ['p1'], language: 'en' as const }],
  ])('with something to reserve, goes to the model and becomes a request: %s', async (said, over) => {
    const generate = reserving(said);
    const plan = await planAgentTurn(ctx(said, over), generate);
    expect(generate).toHaveBeenCalled();
    expect(plan.actions.map((a) => a.kind)).toContain('reserve_request');
  });

  it.each([['ابي احجز'], ['I would like to reserve'], ['I want to reserve']])('with nothing to reserve, a person answers and the model is not called: %s', async (said) => {
    const generate = vi.fn<Generate>();
    const plan = await planAgentTurn(ctx(said, { projects: [], units: [] }), generate);
    expect(generate).not.toHaveBeenCalled();
    expect(plan.actions).toEqual([expect.objectContaining({ kind: 'handoff', reason: 'reservation' })]);
  });

  it.each([['رقم الحساب عشان أحول العربون'], ['كيف ادفع العربون؟'], ['how do I pay the deposit'], ['can I pay the deposit now']])('a payment or deposit question goes to a person even after a project was sent (review F1): %s', async (said) => {
    const generate = vi.fn<Generate>();
    const plan = await planAgentTurn(ctx(said, { sent_projects: ['p1'] }), generate);
    expect(generate).not.toHaveBeenCalled();
    expect(plan.actions).toEqual([expect.objectContaining({ kind: 'handoff', reason: 'reservation' })]);
  });

  it('a model that answers a reservation without asking for it or handing over is handed over anyway (review F1)', async () => {
    for (const content of [[text('تمام، أبشر')], [text('<no_reply>')]]) {
      const generate = vi.fn<Generate>(async () => ({ content, usage: { input_tokens: 1, output_tokens: 1 } }));
      const plan = await planAgentTurn(ctx('ابي احجز شقة من اللي ارسلتها', { sent_projects: ['p1'] }), generate);
      expect(generate).toHaveBeenCalled();
      expect(plan.actions).toEqual([expect.objectContaining({ kind: 'handoff', reason: 'reservation' })]);
    }
  });

  it('a named unit code is still asked for before the hand-over, as before', async () => {
    const generate = vi.fn<Generate>();
    const plan = await planAgentTurn(ctx('ابي احجز A-101'), generate);
    expect(generate).not.toHaveBeenCalled();
    expect(plan.actions.map((a) => a.kind)).toEqual(['reserve_request', 'handoff']);
  });

  it('knows what there is to reserve', () => {
    expect(reservationHasSubject(ctx('x'), 'ابي احجز')).toBe(false);
    expect(reservationHasSubject(ctx('x', { sent_projects: ['p1'] }), 'ابي احجز')).toBe(true);
    expect(reservationHasSubject(ctx('x'), 'ابي احجز في synthetic gardens')).toBe(true);
  });
});

/**
 * Buy or rent? (shared unit, owner 15 Dec 2026, docs/whatsapp/workspace.md): in a company that also rents, a customer
 * looking for a home to rent is handed over with intent rent and gets the renting line. The save opens the renting
 * enquiry in Property Management (wa_agent_commit, 20261228500000): scripts/test-assistant-renting-database.mjs checks it
 * on every migration. Synthetic data only.
 */
import { describe, expect, it, vi } from 'vitest';
import type { AgentContext } from '../../../src/lib/whatsappAgent/types.js';
import { renterTalk, TurnTools } from './tools.js';
import { NOT_BUYING_LINE, RENTING_LINE, planAgentTurn, type Generate } from './brain.js';
import { companyPart, coreRules } from './prompt.js';
import { readAssistantSettings } from '../../../src/lib/whatsappAgent/settings.js';

const ctx = (text: string, renting = true): AgentContext => ({
  session: 's', chat_wid: '966500000001@c.us', client_id: 'client-1', now: '2026-12-15T10:00:00+03:00', language: 'ar',
  messages: [{ id: 'm1', role: 'customer', text, at: '2026-12-15T09:00:00+03:00' }],
  calls: [], profiles: [], main_project: null, original_attribution: {}, commitments: [], asked: [], sent_projects: [],
  pending_questions: [], colleague_answers: [], projects: [], units: [], renting,
});
const call = (name: string, input: Record<string, unknown>) => ({ type: 'tool_use' as const, name, input, id: 't1' });
const text = (t: string) => ({ type: 'text' as const, text: t });
const sequence = (...content: Array<Awaited<ReturnType<Generate>>['content']>): Generate =>
  vi.fn(async () => ({ content: content.shift() ?? [text('<no_reply>')], usage: { input_tokens: 1, output_tokens: 1 } }));
const rent = (said: string) => call('handoff_to_rep', { reason: 'not_buying', note: 'Wants to rent', customer_evidence: said, intent: 'rent' });

describe('buy or rent', () => {
  it('only a company that rents asks buy or rent', () => {
    const settings = readAssistantSettings({});
    const company = { name_ar: 'شركة', name_en: 'Co' } as never;
    expect(companyPart(settings, company, undefined, true)).toContain('When you cannot tell whether they want to buy or to rent');
    expect(companyPart(settings, company, undefined, false)).not.toContain('to rent');
    expect(coreRules()).not.toContain('buy or to rent');
  });

  it('a renter is handed over with intent rent and gets the renting line', async () => {
    const said = 'ابي استأجر شقة في الرياض';
    const plan = await planAgentTurn(ctx(said), sequence([rent(said)], [text('x')]));
    expect(plan.actions).toEqual([expect.objectContaining({ kind: 'handoff', reason: 'not_buying', intent: 'rent', customer_words: said })]);
    expect(plan.reply).toBe(RENTING_LINE.ar);
  });

  it('a company that does not rent keeps the non-buyer line and no intent', async () => {
    const said = 'ابي استأجر شقة';
    const plan = await planAgentTurn(ctx(said, false), sequence([rent(said)], [text('x')]));
    expect(plan.actions[0]).not.toHaveProperty('intent');
    expect(plan.reply).toBe(NOT_BUYING_LINE.ar);
  });

  it('without the model saying rent, nothing is routed', async () => {
    const tools = new TurnTools(ctx('ابي استأجر شقة'));
    await tools.execute('handoff_to_rep', { reason: 'not_buying', note: 'x', customer_evidence: 'ابي استأجر شقة' });
    expect(tools.actions[0]).not.toHaveProperty('intent');
  });

  it.each([
    ['عندكم شقق تأجير؟', true], ['ابي اأجر شقة', true], ['ابغى استئجار شقة', true], ['ابي استأجر شقة', true],
    ['looking to rent a flat', true],
    ['انا مستأجر عندكم والمكيف خربان', false], ['متى موعد سداد الإيجار', false], ['عندي عمارة للإيجار ابيكم تسوقونها', false],
    ['ابي أأجر شقتي', false], ['I want to rent out my flat', false], ['ما ابي ايجار ابي تمليك', false], ['ابي اشتري شقة وأأجرها', false],
    ['ابغى اقدم على وظيفة', false],
    ['ابي أبيع شقتي وعليها مستأجر', false], ['نقدم خدمات إدارة الأملاك والإيجار', false], ['ابي اجدد عقد الايجار', false],
  ])('renterTalk(%s) = %s', (said, expected) => {
    expect(renterTalk(said)).toBe(expected);
  });

  it('buying to rent out stays a buyer', async () => {
    const said = 'ابي اشتري شقة وأأجرها';
    await expect(new TurnTools(ctx(said)).execute('handoff_to_rep', { reason: 'not_buying', note: 'x', customer_evidence: said, intent: 'rent' })).rejects.toThrow(/buyer/);
  });
});

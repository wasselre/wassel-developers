/**
 * Buy or rent? (shared unit, owner 15 Dec 2026, docs/shared-unit.md Inquiries): a customer who wants to rent is handed
 * over with intent rent, gets the renting line, and the server opens a renting enquiry in Property Management on the
 * same person. Synthetic data only.
 */
import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AgentContext } from '../../../src/lib/whatsappAgent/types.js';
import { TurnTools } from './tools.js';
import { NOT_BUYING_LINE, RENTING_LINE, planAgentTurn, type Generate } from './brain.js';
import { routeRentInquiry } from './runtime.js';
import { coreRules } from './prompt.js';

const ctx = (text: string): AgentContext => ({
  session: 's', chat_wid: '966500000001@c.us', client_id: 'client-1', now: '2026-12-15T10:00:00+03:00', language: 'ar',
  messages: [{ id: 'm1', role: 'customer', text, at: '2026-12-15T09:00:00+03:00' }],
  calls: [], profiles: [], main_project: null, original_attribution: {}, commitments: [], asked: [], sent_projects: [],
  pending_questions: [], colleague_answers: [], projects: [], units: [],
});
const call = (name: string, input: Record<string, unknown>) => ({ type: 'tool_use' as const, name, input, id: 't1' });
const text = (t: string) => ({ type: 'text' as const, text: t });
const sequence = (...content: Array<Awaited<ReturnType<Generate>>['content']>): Generate =>
  vi.fn(async () => ({ content: content.shift() ?? [text('<no_reply>')], usage: { input_tokens: 1, output_tokens: 1 } }));
const svc = {} as SupabaseClient;

describe('buy or rent', () => {
  it('asks when it cannot tell', () => {
    expect(coreRules()).toContain('When you cannot tell whether they want to buy or to rent, ask in one short question');
  });

  it('a renter is handed over with intent rent and gets the renting line', async () => {
    const said = 'ابي استأجر شقة في الرياض';
    const plan = await planAgentTurn(ctx(said), sequence([call('handoff_to_rep', { reason: 'not_buying', note: 'Wants to rent', customer_evidence: said })], [text('x')]));
    expect(plan.actions).toEqual([expect.objectContaining({ kind: 'handoff', reason: 'not_buying', intent: 'rent' })]);
    expect(plan.reply).toBe(RENTING_LINE.ar);
  });

  it('a job seeker is not a renter', async () => {
    const tools = new TurnTools(ctx('ابغى اقدم على وظيفة'));
    await tools.execute('handoff_to_rep', { reason: 'not_buying', note: 'Job', customer_evidence: 'ابغى اقدم على وظيفة' });
    expect(tools.actions[0]).not.toHaveProperty('intent');
    const plan = await planAgentTurn(ctx('ابغى اقدم على وظيفة'), sequence([call('handoff_to_rep', { reason: 'not_buying', note: 'Job', customer_evidence: 'ابغى اقدم على وظيفة' })], [text('x')]));
    expect(plan.reply).toBe(NOT_BUYING_LINE.ar);
  });

  it('buying to rent out stays a buyer', async () => {
    const said = 'ابي اشتري شقة وأأجرها';
    const tools = new TurnTools(ctx(said));
    await expect(tools.execute('handoff_to_rep', { reason: 'not_buying', note: 'x', customer_evidence: said })).rejects.toThrow(/buyer/);
  });

  it('the server routes the renter on the same person, and a refusal keeps the handover alone', async () => {
    const plan = { actions: [{ kind: 'handoff' as const, reason: 'not_buying', note: 'Wants to rent', intent: 'rent' as const }] };
    const route = vi.fn(async () => ({ route: 'property' as const, enquiry_id: 'e', party_id: 'p', client_id: 'client-1', person_id: null }));
    await routeRentInquiry(svc, { client_id: 'client-1', chat_wid: '966500000001@c.us' }, plan, route);
    expect(route).toHaveBeenCalledWith(svc, { intent: 'rent', person: { clientId: 'client-1', phone: '966500000001' }, source: 'whatsapp', note: 'Wants to rent' });
    const refused = vi.fn(async () => { throw new Error('no_property_workspace: Renting needs the Property Management workspace'); });
    await expect(routeRentInquiry(svc, { client_id: 'client-1', chat_wid: '966500000001@c.us' }, plan, refused)).resolves.toBeUndefined();
    const none = vi.fn();
    await routeRentInquiry(svc, { client_id: 'client-1', chat_wid: 'x@c.us' }, { actions: [{ kind: 'handoff', reason: 'not_buying', note: 'Job' }] }, none);
    expect(none).not.toHaveBeenCalled();
  });
});

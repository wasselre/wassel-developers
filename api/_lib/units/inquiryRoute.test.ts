import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { RENT_WORDS, routeInquiry } from './inquiryRoute';

describe('routeInquiry', () => {
  it('sends the intent, the person and the source to app_inquiry_route_agent', async () => {
    const calls: Array<[string, unknown]> = [];
    const svc = { rpc: async (name: string, args: unknown) => { calls.push([name, args]); return { data: { route: 'property', enquiry_id: 'e', party_id: 'p', client_id: null, person_id: 'x' }, error: null }; } } as unknown as SupabaseClient;
    const result = await routeInquiry(svc, { intent: 'rent', person: { name: 'سارة', phone: '0501234567' }, note: 'شقة غرفتين' });
    expect(result.route).toBe('property');
    expect(calls).toEqual([['app_inquiry_route_agent', { p_intent: 'rent', p_person: { client_id: null, name: 'سارة', phone: '0501234567' }, p_unit: null, p_source: 'whatsapp', p_note: 'شقة غرفتين' }]]);
  });

  it('passes the database refusal on', async () => {
    const svc = { rpc: async () => ({ data: null, error: { message: 'no_property_workspace: Renting needs the Property Management workspace' } }) } as unknown as SupabaseClient;
    await expect(routeInquiry(svc, { intent: 'rent', person: { name: 'x' } })).rejects.toThrow(/^no_property_workspace:/);
  });

  it('knows renting words', () => {
    for (const said of ['ابي شقة للإيجار', 'ودي استأجر', 'looking to rent', 'I need a lease']) expect(RENT_WORDS.test(said)).toBe(true);
    for (const said of ['ابي اشتري شقة', 'كم السعر', 'I want to buy']) expect(RENT_WORDS.test(said)).toBe(false);
  });
});

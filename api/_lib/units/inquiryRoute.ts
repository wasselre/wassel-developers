/**
 * The shared door for "buy or rent?" (docs/shared-unit.md, Inquiries). A buying inquiry stays with Sales; a renting
 * one becomes an enquiry in Property Management «التأجير والعقود», on the same person (the Sales client when there is
 * one, else the phone). The WhatsApp agent calls this with the service-role client once the customer has said which;
 * the database decides everything (app_inquiry_route_agent, migration 20261218300000).
 */
import type { SupabaseClient } from '@supabase/supabase-js';

export type InquiryIntent = 'buy' | 'rent';
export type InquirySource = 'whatsapp' | 'website' | 'phone' | 'walk_in' | 'referral' | 'sales' | 'other';

export interface InquiryPerson { clientId?: string | null; name?: string | null; phone?: string | null }

export type InquiryRoute =
  | { route: 'sales'; client_id: string | null; person_id: string | null }
  | { route: 'property'; enquiry_id: string; party_id: string; client_id: string | null; person_id: string | null };

/** Words of someone who wants to rent (folded Arabic or English). Buying to rent out is buying: see buyerTalk. */
export const RENT_WORDS = /(ايجار|إيجار|للايجار|للإيجار|استاجر|استأجر|نستاجر|نستأجر|ابي استاجر|مستاجر|مستأجر|اجار|أجار|\brent(?:ing|al)?\b|\blease\b|\btenant\b)/i;

export async function routeInquiry(svc: SupabaseClient, o: {
  intent: InquiryIntent;
  person: InquiryPerson;
  unitId?: string | null;
  source?: InquirySource;
  note?: string | null;
}): Promise<InquiryRoute> {
  const { data, error } = await svc.rpc('app_inquiry_route_agent', {
    p_intent: o.intent,
    p_person: { client_id: o.person.clientId ?? null, name: o.person.name ?? null, phone: o.person.phone ?? null },
    p_unit: o.unitId ?? null,
    p_source: o.source ?? 'whatsapp',
    p_note: o.note ?? null,
  });
  if (error) throw new Error(error.message);
  return data as InquiryRoute;
}

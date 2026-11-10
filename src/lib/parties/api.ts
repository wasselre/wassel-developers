/**
 * The shared list of outside parties (docs/shared-groundwork.md, migration
 * *_shared_groundwork.sql): one record per commercial registration or VAT number, used by
 * Procurement (suppliers and their trade details), Finance (payees and bank details) and
 * Property Management (contractors). The database checks every permission and keeps every
 * change; this module is the typed door to its functions.
 */
import { supabase } from '@/lib/supabase';

export type PartyKind = 'company' | 'person';
export type PartyStatus = 'active' | 'archived';
export type BankStatus = 'pending' | 'verified' | 'retired';

export interface PersonRef { id: string; name: string | null; name_en: string | null }

export interface BankAccount {
  id: string;
  bank_name: string;
  account_name: string;
  /** Masked (first four and last four) unless the reader holds finance.payees.bank. */
  iban: string;
  iban_masked: boolean;
  status: BankStatus;
  entered_by: PersonRef | null;
  entered_at: string;
  verified_by: PersonRef | null;
  verified_at: string | null;
  evidence_file_id: string | null;
  retired_at: string | null;
  retire_reason: string | null;
  /** Other parties with the same account number still in use: one account behind two payees. */
  also_on_parties: Array<{ id: string; name_ar: string | null; name_en: string | null }>;
}

export interface Party {
  id: string;
  kind: PartyKind;
  name_ar: string | null;
  name_en: string | null;
  cr_number: string | null;
  vat_number: string | null;
  email: string | null;
  phone: string | null;
  city: string | null;
  address: string | null;
  /** Procurement's trade details; Procurement decides their shape. */
  trade: Record<string, unknown>;
  status: PartyStatus;
  version: number;
  has_verified_bank: boolean;
  updated_at: string;
}

export interface PartyHistoryEntry {
  at: string;
  entity: 'party' | 'bank';
  action: string;
  details: Record<string, unknown>;
  reason: string | null;
  by: PersonRef | null;
}

export interface PartyDetail extends Party {
  notes: string | null;
  created_by: PersonRef | null;
  created_at: string;
  updated_by: PersonRef | null;
  bank: BankAccount[];
  history?: PartyHistoryEntry[];
  can: { edit: boolean; trade: boolean; bank: boolean };
}

export interface SimilarParty {
  id: string;
  name_ar: string | null;
  name_en: string | null;
  cr_number: string | null;
  vat_number: string | null;
  status: PartyStatus;
  /** cr and vat are refused on save; name only warns. */
  reason: 'cr' | 'vat' | 'name';
}

export type PartyFields = Partial<Pick<PartyDetail,
  'kind' | 'name_ar' | 'name_en' | 'cr_number' | 'vat_number' | 'email' | 'phone' | 'city' | 'address' | 'notes' | 'trade' | 'status'>>;

const client = () => { if (!supabase) throw new Error('Supabase is not configured'); return supabase; };
async function call<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await client().rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

/** A request key for an add that a dropped connection may repeat. */
export function partyRequestKey(): string {
  return `party-${crypto.randomUUID()}`;
}

/**
 * Digits as the database checks them: Arabic keyboards type ٠-٩ (and Persian ۰-۹), which
 * would otherwise be refused as "10 digits" for a registration typed correctly.
 */
export function asciiDigits(value: string): string {
  return value.replace(/[٠-٩۰-۹]/g, (d) => String((d.charCodeAt(0) & 0x0f) % 10));
}

const NUMBER_FIELDS = ['cr_number', 'vat_number', 'phone'] as const;
function withAsciiNumbers<T extends Record<string, unknown>>(fields: T): T {
  const out: Record<string, unknown> = { ...fields };
  for (const key of NUMBER_FIELDS) if (typeof out[key] === 'string') out[key] = asciiDigits(out[key] as string);
  return out as T;
}

export const partiesApi = {
  list: (search: string | null = null, includeArchived = false, limit = 200) =>
    call<{ parties: Party[]; can: { create: boolean; trade: boolean; bank: boolean } }>('app_parties_list',
      { p_search: search === null ? null : asciiDigits(search), p_include_archived: includeArchived, p_limit: limit }),
  get: (id: string) => call<PartyDetail>('app_party_get', { p_id: id }),
  similar: (q: { name_ar?: string | null; name_en?: string | null; cr?: string | null; vat?: string | null; exclude?: string | null }) =>
    call<SimilarParty[]>('app_party_similar', { p_name_ar: q.name_ar ?? null, p_name_en: q.name_en ?? null,
      p_cr: q.cr ? asciiDigits(q.cr) : null, p_vat: q.vat ? asciiDigits(q.vat) : null, p_exclude: q.exclude ?? null }),
  /**
   * Add (id null) or change (id and the version it was read at). An add always carries a
   * request key, so a double click or a dropped answer never makes two parties: pass the same
   * key again when retrying the same add.
   */
  save: (id: string | null, version: number | null, fields: PartyFields, requestKey: string | null = null) =>
    call<PartyDetail & { repeated: boolean; similar: SimilarParty[] }>('app_party_save',
      { p_id: id, p_version: version, p_fields: withAsciiNumbers(fields),
        p_request_key: id === null ? requestKey ?? partyRequestKey() : requestKey }),
  addBank: (partyId: string, fields: { bank_name: string; iban: string; account_name: string }) =>
    call<BankAccount & { repeated: boolean }>('app_party_bank_save',
      { p_party: partyId, p_fields: { ...fields, iban: asciiDigits(fields.iban) } }),
  verifyBank: (bankId: string, evidenceFileId: string | null = null) =>
    call<BankAccount & { repeated: boolean }>('app_party_bank_verify', { p_id: bankId, p_evidence_file_id: evidenceFileId }),
  retireBank: (bankId: string, reason: string) =>
    call<BankAccount & { repeated: boolean }>('app_party_bank_retire', { p_id: bankId, p_reason: reason }),
};

/** The name to show in the person's language, falling back to the other one. */
export function partyName(p: Pick<Party, 'name_ar' | 'name_en'>, isAr: boolean): string {
  return (isAr ? p.name_ar || p.name_en : p.name_en || p.name_ar) ?? '—';
}

/**
 * An IBAN as it should sit inside Arabic or English text: isolated left-to-right, so a masked
 * "SA03 •••• 7519" or a full number never reorders around the sentence.
 */
export function ibanForDisplay(iban: string): string {
  // A full number is grouped in fours, as on a bank statement, so a second person can compare it.
  const shown = /^SA[0-9]{22}$/.test(iban) ? iban.replace(/(.{4})(?=.)/g, '$1 ') : iban;
  return `⁦${shown}⁩`;
}

/** Words for each kind of change in a party's history (app_party_get().history[].action). */
export const PARTY_ACTION_WORDS: Record<string, [ar: string, en: string]> = {
  created: ['أُضيف الطرف', 'Party added'],
  updated: ['عُدّلت البيانات', 'Details changed'],
  status_archived: ['أُرشف الطرف', 'Party archived'],
  status_active: ['أُعيد تفعيل الطرف', 'Party made active again'],
  bank_added: ['أُضيف حساب بنكي', 'Bank account added'],
  bank_verified: ['تم التحقق من الحساب البنكي', 'Bank account verified'],
  bank_retired: ['أُوقف استخدام الحساب البنكي', 'Bank account no longer in use'],
  bank_unverified: ['تغيّرت بيانات الطرف، فعاد حسابه البنكي إلى انتظار التحقق', 'The party details changed, so its bank account awaits verification again'],
  bank_party_changed: ['تغيّرت بيانات الطرف قبل التحقق من حسابه البنكي، فيتحقق منه شخص آخر', 'The party details changed before its bank account was verified, so someone else verifies it'],
};

/** The warning beside an account number that is also in use on another party. */
export const ALSO_ON_PARTIES_WORDS: [ar: string, en: string] = [
  'رقم الحساب نفسه مسجّل لطرف آخر. تأكّد قبل التحقق أو الدفع.',
  'The same account number is on another party. Check before verifying or paying.',
];

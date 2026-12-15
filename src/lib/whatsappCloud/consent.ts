// A customer's agreement to WhatsApp marketing (migration 20261222100000, docs/whatsapp/workspace.md "Consent"):
// recorded with how and in what words, by whom and when. Marketing broadcasts and flow steps reach only customers who
// agreed. Every read runs under the person's own row security; every change goes through a database function that
// checks the WhatsApp consent keys and the conversation.
import { cloudDatabase } from './client';

export type ConsentHow = 'chat' | 'call' | 'in_person' | 'written' | 'keyword' | 'declined';
export const RECORDABLE_HOWS: ConsentHow[] = ['chat', 'call', 'in_person', 'written'];

export interface OptIn {
  chat_wid: string;
  chat_record_id: string | null;
  how: ConsentHow;
  wording: string | null;
  recorded_by: string | null;
  opted_in_at: string;
  withdrawn_at: string | null;
  withdrawn_how: 'person' | 'stop' | null;
  withdrawn_by: string | null;
}

export interface ConsentState {
  /** Agreed now: recorded, not withdrawn, no stop, marketing not turned off at WhatsApp. */
  agreed: boolean;
  opt_in: OptIn | null;
  /** The company setting «اشتراط موافقة مسجلة للرسائل التسويقية»: off, marketing needs no recorded agreement. */
  required: boolean;
}

export interface ConsentMode {
  require_opt_in: boolean;
  /** Conversations the person may open with no agreement on record and no stop. */
  without_record: number;
  version: number;
}

/** `none` (migration 20261224500000): conversations with no agreement, no stop and marketing not off at WhatsApp. */
export type ConsentView = 'agreed' | 'none' | 'withdrawn' | 'stopped' | 'marketing_off';
export const CONSENT_VIEWS: ConsentView[] = ['agreed', 'none', 'withdrawn', 'stopped', 'marketing_off'];

export interface ConsentRow {
  chat_wid: string;
  chat_record_id: string | null;
  at: string;
  /** agreed: how they agreed; withdrawn: person | stop; stopped: keyword | person; marketing_off: meta; none: none. */
  how: string;
  /** What they agreed to (agreed, withdrawn), or the note on a stop. */
  wording: string | null;
  done_by: string | null;
  phone: string | null;
  name: string | null;
}

export interface ConsentList {
  rows: ConsentRow[];
  counts: Record<ConsentView, number>;
}

export interface StopWords {
  opt_out_phrases: string[];
  opt_out_exact: string[];
  version: number;
}

function db() {
  const client = cloudDatabase();
  if (!client) throw new TypeError('Failed to fetch');
  return client;
}

async function rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await db().rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export function loadConsent(chatWid: string): Promise<ConsentState> {
  return rpc('app_whatsapp_consent_of', { p_chat_wid: chatWid });
}

export function recordConsent(chatWid: string, how: ConsentHow, wording: string): Promise<OptIn> {
  return rpc('app_whatsapp_consent_record', { p_chat_wid: chatWid, p_how: how, p_wording: wording });
}

export function withdrawConsent(chatWid: string): Promise<OptIn> {
  return rpc('app_whatsapp_consent_withdraw', { p_chat_wid: chatWid });
}

export async function loadConsentList(view: ConsentView, search: string, offset: number, limit = 50): Promise<ConsentList> {
  const answer = await rpc<ConsentList>('app_whatsapp_consent_list', { p_view: view, p_search: search.trim() || null, p_limit: limit, p_offset: offset });
  return { rows: answer.rows ?? [], counts: { ...{ agreed: 0, withdrawn: 0, stopped: 0, marketing_off: 0 }, ...answer.counts } };
}

export function loadConsentMode(): Promise<ConsentMode> {
  return rpc('app_whatsapp_consent_mode');
}

export function saveConsentMode(require: boolean, version: number): Promise<{ require_opt_in: boolean; version: number }> {
  return rpc('app_whatsapp_consent_mode_save', { p_require: require, p_version: version });
}

export function loadStopWords(): Promise<StopWords> {
  return rpc('app_whatsapp_consent_words');
}

export function saveStopWords(phrases: string[], exact: string[], version: number): Promise<StopWords> {
  return rpc('app_whatsapp_consent_words_save', { p_phrases: phrases, p_exact: exact, p_version: version });
}

/** How they agreed (or stopped, or withdrew), in the person's language. */
export function howLabel(how: string, ar: boolean, view: ConsentView = 'agreed'): string {
  if (view === 'stopped') return how === 'person' ? (ar ? 'أوقفها أحد الفريق' : 'Stopped by a team member') : (ar ? 'أرسل كلمة الإيقاف' : 'Sent a stop word');
  const words: Record<string, [string, string]> = {
    chat: ['In the chat', 'في المحادثة'],
    call: ['On a call', 'في مكالمة'],
    in_person: ['In person', 'حضوريًا'],
    written: ['In writing', 'كتابيًا'],
    keyword: ['Sent the start word', 'أرسل كلمة البدء'],
    declined: ['Does not want marketing', 'لا يرغب في التسويق'],
    person: ['By a team member', 'من أحد الفريق'],
    stop: ['Asked to stop', 'طلب الإيقاف'],
    meta: ['Turned off in WhatsApp', 'أوقفها من واتساب'],
    none: ['No record', 'لا يوجد سجل'],
  };
  const pair = words[how];
  return pair ? pair[ar ? 1 : 0] : how;
}

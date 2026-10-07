import { supabase } from '@/lib/supabase';

export const MANYCHAT_ACCOUNT = '1569714';
export interface MirrorContact {
  account_id: string; contact_id: string; display_name: string; phone: string | null; whatsapp_id: string | null;
  profile: { tags?: { name?: string; title?: string; tag_name?: string }[]; fields?: { caption?: string; title?: string; name?: string; field?: { caption?: string }; value?: unknown; field_value?: unknown }[] };
  last_activity_at: string | null; history_complete: boolean;
}
export interface MirrorItem {
  contact_id: string; channel: string; source_key: string; item_kind: 'message' | 'system';
  direction: 'in' | 'out' | null; sort_id: number; part_index: number; occurred_at: string;
  text_content: string; payload: { kind?: string; sourceEventId?: string; sourceEventType?: string; authorLabel?: string; model?: Record<string, unknown> };
}
export interface MirrorSync {
  state: 'idle' | 'syncing' | 'ready' | 'incomplete' | 'error'; last_successful_at: string | null;
  conversations_discovered: number; conversations_completed: number; unique_messages: number;
}
export interface MirrorCursor { sortId: number; partIndex: number; sourceKey: string }
const contactId = (value: string) => { if (!/^\d+$/.test(value)) throw new Error('Invalid contact'); return value; };
const database = () => { if (!supabase) throw new Error('ManyChat feed unavailable'); return supabase; };
export function contactSearchFilter(value: string): string | undefined {
  // PostgREST's OR grammar has delimiters; accept ordinary names/phones while
  // excluding those delimiters and wildcard syntax from the interpolated value.
  const term = value.normalize('NFKC').replace(/[^\p{L}\p{N} +@.-]/gu, ' ').trim().slice(0, 100);
  return term ? `display_name.ilike.%${term}%,phone.ilike.%${term}%,whatsapp_id.ilike.%${term}%` : undefined;
}
export async function listMirrorContacts(offset = 0, search = ''): Promise<MirrorContact[]> {
  let query = database().from('alkhoyool_manychat_contacts').select('*')
    .eq('account_id', MANYCHAT_ACCOUNT).order('last_activity_at', { ascending: false, nullsFirst: false }).order('contact_id').range(offset, offset + 59);
  const filter = contactSearchFilter(search);
  if (filter) query = query.or(filter);
  const { data, error } = await query;
  if (error) throw new Error('ManyChat feed unavailable'); return data as MirrorContact[];
}
export async function readMirrorSync(): Promise<MirrorSync | null> {
  const { data, error } = await database().from('alkhoyool_manychat_sync').select('*').eq('account_id', MANYCHAT_ACCOUNT).maybeSingle();
  if (error) throw new Error('ManyChat feed unavailable'); return data as MirrorSync | null;
}
export function cursorFilter(cursor: MirrorCursor): string {
  if (!Number.isSafeInteger(cursor.sortId) || cursor.sortId < 0 || !Number.isSafeInteger(cursor.partIndex) || cursor.partIndex < 0 || !/^[a-f0-9]{64}$/.test(cursor.sourceKey)) throw new Error('Invalid history cursor');
  return `sort_id.lt.${cursor.sortId},and(sort_id.eq.${cursor.sortId},part_index.lt.${cursor.partIndex}),and(sort_id.eq.${cursor.sortId},part_index.eq.${cursor.partIndex},source_key.lt.${cursor.sourceKey})`;
}
export async function readMirrorItems(id: string, cursor?: MirrorCursor): Promise<{ items: MirrorItem[]; next?: MirrorCursor }> {
  let query = database().from('alkhoyool_manychat_items').select('*').eq('account_id', MANYCHAT_ACCOUNT).eq('contact_id', contactId(id))
    .order('sort_id', { ascending: false }).order('part_index', { ascending: false }).order('source_key', { ascending: false }).limit(61);
  if (cursor) query = query.or(cursorFilter(cursor));
  const { data, error } = await query;
  if (error) throw new Error('ManyChat history unavailable');
  const items = (data as MirrorItem[]).slice(0, 60), last = items[items.length - 1];
  return { items, next: data.length > 60 && last ? { sortId: last.sort_id, partIndex: last.part_index, sourceKey: last.source_key } : undefined };
}
export function mergeMirrorItems(previous: MirrorItem[], latest: MirrorItem[]): MirrorItem[] {
  const rows = new Map(previous.map(item => [JSON.stringify([item.channel, item.source_key]), item]));
  for (const item of latest) rows.set(JSON.stringify([item.channel, item.source_key]), item);
  return [...rows.values()].sort((a, b) => a.sort_id - b.sort_id || a.part_index - b.part_index || a.source_key.localeCompare(b.source_key));
}

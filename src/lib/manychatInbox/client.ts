import { supabase } from '@/lib/supabase';
import type { MirrorContact } from '@/lib/manychatMirror/client';
export type InboxState = 'open' | 'closed';
export type InboxFilter = 'all' | InboxState;
export type InboxKind = 'all' | 'clients' | 'other';
export interface InboxContact extends MirrorContact { inbox_state: InboxState; client_id: string | null; client_name: string | null }
export interface InboxContext { contactId: string; state: InboxState; revision: number; client: { id: string; model_id: string; data: Record<string, unknown> } | null }
export interface InboxApi {
  list: (offset: number, search: string, state: InboxFilter, kind: InboxKind) => Promise<InboxContact[]>;
  context: (contact: string) => Promise<InboxContext>;
  setState: (contact: string, state: InboxState, revision: number) => Promise<InboxContext>;
  link: (contact: string, client: string | null, expected: string | null) => Promise<InboxContext>;
}
async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error('inbox_unavailable');
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message.includes('conflict') ? 'inbox_conflict' : 'inbox_unavailable');
  return data as T;
}
export const inboxApi: InboxApi = {
  list: (offset, search, state, kind) => rpc('alkhoyool_manychat_inbox_list', { p_offset: offset, p_search: search, p_state: state, p_kind: kind }),
  context: contact => rpc('alkhoyool_manychat_inbox_context', { p_contact: contact }),
  setState: (contact, state, revision) => rpc('alkhoyool_manychat_inbox_state', { p_contact: contact, p_state: state, p_revision: revision }),
  link: (contact, client, expected) => rpc('alkhoyool_manychat_inbox_link', { p_contact: contact, p_client: client, p_expected: expected }),
};

import { supabase } from '@/lib/supabase';
import type { MirrorContact } from '@/lib/manychatMirror/client';
export type InboxState = 'open' | 'closed';
export type InboxFilter = 'all' | InboxState;
export type InboxKind = 'all' | 'clients' | 'other';
export interface InboxLastMessage { text: string; at: string; direction: 'in' | 'out' | null; kind: string | null }
export interface InboxContact extends MirrorContact { inbox_state: InboxState; client_id: string | null; client_name: string | null; last_message?: InboxLastMessage | null; unread_count?: number }
export interface InboxContext { contactId: string; state: InboxState; revision: number; client: { id: string; model_id: string; data: Record<string, unknown> } | null }
export interface InboxApi {
  list: (offset: number, search: string, state: InboxFilter, kind: InboxKind) => Promise<InboxContact[]>;
  context: (contact: string) => Promise<InboxContext>;
  setState: (contact: string, state: InboxState, revision: number) => Promise<InboxContext>;
  contact?: (contact: string) => Promise<InboxContact>;
  markRead?: (contact: string, keys: string[]) => Promise<{ contactId: string; unread_count: number }>;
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
  contact: async contact => {
    if (!supabase || !/^\d+$/.test(contact)) throw new Error('inbox_unavailable');
    const [{ data, error }, context] = await Promise.all([
      supabase.from('alkhoyool_manychat_contacts').select('*').eq('account_id','1569714').eq('contact_id',contact).single(),
      rpc<InboxContext>('alkhoyool_manychat_inbox_context', { p_contact: contact }),
    ]);
    if (error) throw new Error('inbox_unavailable');
    return { ...data, inbox_state: context.state, client_id: context.client?.id ?? null,
      client_name: context.client?.data.client_name as string ?? null };
  },
  markRead: async (contact, keys) => {
    const result = await rpc<{ contactId: string; unread_count: number }>('alkhoyool_manychat_mark_read', { p_contact: contact, p_keys: keys });
    return result;
  },
};

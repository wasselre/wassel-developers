import { supabase } from '@/lib/supabase';
import { clientRecordId } from '@/lib/manychatClientLinks/client';
import type { MirrorCursor, MirrorItem } from '@/lib/manychatMirror/client';

export interface ClientConversation {
  account_id: string; contact_id: string; display_name: string; phone: string | null; whatsapp_id: string | null;
  last_activity_at: string | null; history_complete: boolean;
}
const database = () => { if (!supabase) throw new Error('Client history unavailable'); return supabase; };
const contactId = (value: string) => { if (!/^\d+$/.test(value)) throw new Error('Invalid contact'); return value; };
function cursorArgs(cursor?: MirrorCursor) {
  if (!cursor) return {};
  if (!Number.isSafeInteger(cursor.sortId) || cursor.sortId < 0 || !Number.isSafeInteger(cursor.partIndex) || cursor.partIndex < 0 || !/^[a-f0-9]{64}$/.test(cursor.sourceKey)) throw new Error('Invalid history cursor');
  return { p_sort: cursor.sortId, p_part: cursor.partIndex, p_key: cursor.sourceKey };
}

/** Read-only ManyChat history for one client. The database checks once per call
 *  that the viewer may see this client's conversations, so reps can use it too. */
export const clientHistory = {
  contacts: async (client: string): Promise<ClientConversation[]> => {
    const { data, error } = await database().rpc('alkhoyool_manychat_client_contacts', { p_client: clientRecordId(client) });
    if (error) throw new Error('Client history unavailable');
    return (data ?? []) as ClientConversation[];
  },
  items: async (client: string, contact: string, cursor?: MirrorCursor): Promise<{ items: MirrorItem[]; next?: MirrorCursor }> => {
    const { data, error } = await database().rpc('alkhoyool_manychat_client_items', { p_client: clientRecordId(client), p_contact: contactId(contact), ...cursorArgs(cursor) });
    if (error) throw new Error('Client history unavailable');
    const rows = (data ?? []) as MirrorItem[], items = rows.slice(0, 60), last = items[items.length - 1];
    return { items, next: rows.length > 60 && last ? { sortId: last.sort_id, partIndex: last.part_index, sourceKey: last.source_key } : undefined };
  },
};
export type ClientHistoryApi = typeof clientHistory;

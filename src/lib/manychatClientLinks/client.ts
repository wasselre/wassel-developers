import { supabase } from '@/lib/supabase';
import { MANYCHAT_ACCOUNT, contactSearchFilter, readMirrorItems, readMirrorSync } from '@/lib/manychatMirror/client';
import type { MirrorContact, MirrorCursor } from '@/lib/manychatMirror/client';

export function clientRecordId(value: string): string {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) throw new Error('Invalid client record');
  return value;
}
const database = () => { if (!supabase) throw new Error('Client history unavailable'); return supabase; };

/** Each request is scoped by the durable CRM link, never by a display name. */
export function clientHistoryApi(id: string) {
  const clientId = clientRecordId(id);
  return {
    listMirrorContacts: async (offset = 0, search = ''): Promise<MirrorContact[]> => {
      let query = database().from('alkhoyool_manychat_client_links')
        .select('contact:alkhoyool_manychat_contacts!inner(*)').eq('account_id', MANYCHAT_ACCOUNT).eq('client_id', clientId)
        .order('contact_id').range(offset, offset + 59);
      const filter = contactSearchFilter(search);
      if (filter) query = query.or(filter, { referencedTable: 'contact' });
      const { data, error } = await query;
      if (error) throw new Error('Client history unavailable');
      return (data as unknown as { contact: MirrorContact }[]).map(row => row.contact);
    },
    readMirrorSync: async () => {
      const [state, links] = await Promise.all([
        readMirrorSync(), database().from('alkhoyool_manychat_client_links').select('contact_id', { count: 'exact', head: true })
          .eq('account_id', MANYCHAT_ACCOUNT).eq('client_id', clientId),
      ]);
      if (links.error) throw new Error('Client history unavailable');
      // The header counts this client's linked contacts, not the whole inventory.
      return state ? { ...state, conversations_discovered: links.count ?? 0, conversations_completed: links.count ?? 0 } : null;
    },
    readMirrorItems: async (contactId: string, cursor?: MirrorCursor) => {
      const { data, error } = await database().from('alkhoyool_manychat_client_links').select('contact_id')
        .eq('account_id', MANYCHAT_ACCOUNT).eq('client_id', clientId).eq('contact_id', contactId).maybeSingle();
      if (error || !data) throw new Error('Conversation is not linked to this client');
      return readMirrorItems(contactId, cursor);
    },
  };
}

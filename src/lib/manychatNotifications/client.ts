import { supabase } from '@/lib/supabase';
import type { MirrorItem } from '@/lib/manychatMirror/client';
import type { NotificationsApi, NotificationSnapshot } from './feed';
export const notificationsApi: NotificationsApi = {
  async snapshot(cursor, offset = 0) {
    if (!supabase) throw new Error('notifications_unavailable');
    const { data, error } = await supabase.rpc('alkhoyool_manychat_notifications', { p_cursor: cursor, p_offset: offset });
    if (error) throw new Error('notifications_unavailable');
    return data as NotificationSnapshot;
  },
};
export function loadedIncomingKeys(items: MirrorItem[]): string[] {
  return [...new Set(items.filter(i => i.channel === 'whatsapp' && i.item_kind === 'message' && i.direction === 'in')
    .slice(-200).map(i => i.source_key))];
}
export async function markUnifiedRead(contact: string, keys: string[]): Promise<{ contactId: string; unread_count: number }> {
  if (!supabase) throw new Error('notifications_unavailable');
  const { data, error } = await supabase.rpc('alkhoyool_manychat_mark_read', { p_contact: contact, p_keys: keys });
  if (error) throw new Error('notifications_unavailable');
  return data;
}

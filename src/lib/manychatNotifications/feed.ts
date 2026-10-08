export interface IncomingAlert { id: string; contact_id: string; name: string; preview: string; occurred_at: string }
export interface WaitingChat { contact_id: string; name: string; preview: string; kind: string | null; occurred_at: string; unread_count: number }
export interface NotificationSnapshot {
  cursor: string; events: IncomingAlert[]; count: number; rows: WaitingChat[]; device_push_enabled: boolean;
}
export interface NotificationsApi {
  snapshot(cursor: string | null, offset?: number): Promise<NotificationSnapshot>;
}
export const emptyNotifications: NotificationSnapshot = { cursor: '0', events: [], count: 0, rows: [], device_push_enabled: false };
/** Seed silently once, then page through every committed event. A transient
 * failure keeps the cursor, so a retry neither loses nor repeats an alert. */
export function createNotificationFeed(api: NotificationsApi, onState: (value: NotificationSnapshot) => void,
  onAlerts: (events: IncomingAlert[], devicePush: boolean) => void) {
  let cursor: string | null = null, active = true, busy = false;
  return {
    async refresh() {
      if (!active || busy) return;
      busy = true;
      try {
        const value = await api.snapshot(cursor);
        if (!active) return;
        const seeded = cursor !== null;
        cursor = value.cursor;
        onState(value);
        if (seeded && value.events.length) onAlerts(value.events, value.device_push_enabled);
      } finally { busy = false; }
    },
    dispose() { active = false; },
  };
}
export function unifiedChatUrl(contact: string): string {
  if (!/^\d+$/.test(contact)) throw new Error('invalid_contact');
  return `/sales-workspace/whatsapp?source=unified&contact=${encodeURIComponent(contact)}`;
}

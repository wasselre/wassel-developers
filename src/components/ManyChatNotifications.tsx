import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useIsAdmin } from '@/hooks/usePermission';
import { useAppStore } from '@/stores/appStore';
import { isDeviceSubscribed } from '@/lib/push/client';
import { createNotificationFeed, emptyNotifications, unifiedChatUrl, type IncomingAlert } from '@/lib/manychatNotifications/feed';
import { notificationsApi } from '@/lib/manychatNotifications/client';
import { onNotificationsRefresh, publishNotifications } from '@/lib/manychatNotifications/store';
import { startPoll } from '@/lib/poll';
export default function ManyChatNotifications() {
  const user = useAppStore(s => s.currentUserId), language = useAppStore(s => s.language);
  const addToast = useAppStore(s => s.addToast), navigate = useNavigate(), allowed = useIsAdmin();
  const alert = useRef<(events: IncomingAlert[], push: boolean) => void>(() => {});
  const subscribed = useRef(false);
  useEffect(() => { void isDeviceSubscribed().then(value => { subscribed.current = value; }).catch(() => {}); }, [user]);
  alert.current = (events, push) => {
    for (const event of events) {
      const title = language === 'ar' ? '💬 رسالة واتساب جديدة — الرقم الموحد' : '💬 New WhatsApp message — Unified number';
      const body = `${event.name} — ${event.preview}`;
      addToast(`${title} — ${body}`, 'info');
      if (push && subscribed.current) continue;
      // The existing explicit push-permission prompt owns permission requests.
      try {
        if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          const notification = new Notification(title, { body, tag: `manychat-${event.contact_id}` });
          notification.onclick = () => { window.focus(); navigate(unifiedChatUrl(event.contact_id)); notification.close(); };
        }
      } catch { /* Toast delivery remains available on unsupported devices. */ }
    }
  };
  useEffect(() => {
    publishNotifications(emptyNotifications);
    if (!user || !allowed) return;
    const feed = createNotificationFeed(notificationsApi, publishNotifications, (events, push) => alert.current(events, push));
    // No realtime channel carries these events, so the 5 s cadence stays; it
    // stops while the tab is hidden and refreshes on return and on focus.
    const poll = startPoll(() => feed.refresh(), { intervalMs: 5000, refreshOn: ['focus'] });
    const refresh = () => { if (!document.hidden) poll.refresh(); };
    refresh();
    const off = onNotificationsRefresh(refresh);
    return () => {
      feed.dispose(); off(); poll.stop();
      publishNotifications(emptyNotifications);
    };
  }, [user, allowed]);
  return null;
}

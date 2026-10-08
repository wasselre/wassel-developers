import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useIsAdmin } from '@/hooks/usePermission';
import { useAppStore } from '@/stores/appStore';
import { isDeviceSubscribed } from '@/lib/push/client';
import { createNotificationFeed, emptyNotifications, unifiedChatUrl, type IncomingAlert } from '@/lib/manychatNotifications/feed';
import { notificationsApi } from '@/lib/manychatNotifications/client';
import { onNotificationsRefresh, publishNotifications } from '@/lib/manychatNotifications/store';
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
    const refresh = () => { if (!document.hidden) void feed.refresh().catch(() => {}); };
    refresh();
    const timer = window.setInterval(refresh, 5000);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    const off = onNotificationsRefresh(refresh);
    return () => {
      feed.dispose(); off(); window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh); window.removeEventListener('focus', refresh);
      publishNotifications(emptyNotifications);
    };
  }, [user, allowed]);
  return null;
}

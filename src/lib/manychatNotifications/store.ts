import { useSyncExternalStore } from 'react';
import { emptyNotifications, type NotificationSnapshot } from './feed';
let state = emptyNotifications;
const listeners = new Set<() => void>();
export function publishNotifications(value: NotificationSnapshot) {
  state = value;
  listeners.forEach(listener => listener());
}
export function useManyChatNotifications() {
  return useSyncExternalStore(callback => { listeners.add(callback); return () => { listeners.delete(callback); }; }, () => state);
}
const refreshListeners = new Set<() => void>();
export function onNotificationsRefresh(callback: () => void) {
  refreshListeners.add(callback);
  return () => { refreshListeners.delete(callback); };
}
export function refreshNotifications() { refreshListeners.forEach(callback => callback()); }

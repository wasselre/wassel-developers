// Phone notifications for HQ added to the Home Screen. iOS (16.4+) allows them only there, and only after a tap; the
// person's devices are kept by the database (`device.save`), and each opening renews them, because browsers change them.
import { pr } from './products';
import type { HqSource } from './hq';

/** Where this device stands: it cannot, needs the Home Screen first, was refused, can be asked, or is on. */
export type PushState = 'unsupported' | 'install' | 'denied' | 'off' | 'on';
const WANTED = 'wassel-hq:push';
const wanted = () => { try { return window.localStorage.getItem(WANTED) === '1'; } catch { return false; } };
const setWanted = (on: boolean) => { try { if (on) window.localStorage.setItem(WANTED, '1'); else window.localStorage.removeItem(WANTED); } catch { /* private mode: asked again next time */ } };

const isApple = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (/macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
export const onHomeScreen = () => window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;

export function pushState(): PushState {
  if (typeof navigator === 'undefined' || typeof window === 'undefined') return 'unsupported';
  if (isApple() && !onHomeScreen()) return 'install';
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  return Notification.permission === 'granted' && wanted() ? 'on' : 'off';
}

function keyBytes(key: string): Uint8Array<ArrayBuffer> {
  const raw = atob((key + '='.repeat((4 - (key.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

const deviceLabel = () => {
  const agent = navigator.userAgent;
  const device = /iphone/i.test(agent) ? 'iPhone' : isApple() ? 'iPad' : /android/i.test(agent) ? 'Android' : /mac/i.test(agent) ? 'Mac' : /windows/i.test(agent) ? 'Windows' : '';
  const browser = /edg\//i.test(agent) ? 'Edge' : /chrome|crios/i.test(agent) ? 'Chrome' : /firefox|fxios/i.test(agent) ? 'Firefox' : /safari/i.test(agent) ? 'Safari' : '';
  return [device, browser].filter(Boolean).join(' · ');
};

async function register(source: HqSource, publicKey: string): Promise<void> {
  await navigator.serviceWorker.register('/hq-sw.js', { scope: '/', updateViaCache: 'none' });
  const worker = await navigator.serviceWorker.ready;
  const found = await worker.pushManager.getSubscription();
  // A subscription made with an older key would never receive anything: made again.
  const old = found?.options.applicationServerKey;
  const key = keyBytes(publicKey);
  const same = Boolean(old) && new Uint8Array(old!).length === key.length && new Uint8Array(old!).every((byte, i) => byte === key[i]);
  if (found && !same) await found.unsubscribe();
  const subscription = found && same ? found : await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  const json = subscription.toJSON();
  await pr(source, 'device.save', { endpoint: json.endpoint, p256dh: json.keys?.p256dh, auth: json.keys?.auth, label: deviceLabel() });
}

/** From a tap only: asks the phone, then keeps this device. Answers where it ended. */
export async function turnOnPush(source: HqSource, publicKey: string): Promise<PushState> {
  if (await Notification.requestPermission() !== 'granted') return pushState();
  await register(source, publicKey);
  setWanted(true);
  return 'on';
}

export async function turnOffPush(source: HqSource): Promise<void> {
  const subscription = await (await navigator.serviceWorker.getRegistration('/'))?.pushManager.getSubscription();
  if (subscription) { await pr(source, 'device.delete', { endpoint: subscription.endpoint }); await subscription.unsubscribe(); }
  setWanted(false);
}

/** On each opening, quietly: a device that wants notices keeps receiving them. */
export async function renewPush(source: HqSource): Promise<void> {
  if (pushState() !== 'on') return;
  const { publicKey } = await pr<{ publicKey: string | null }>(source, 'prefs');
  if (publicKey) await register(source, publicKey);
}

/** Before signing out: a shared device must not keep showing this person's notices. */
export async function forgetDevice(source: HqSource): Promise<void> {
  if (pushState() === 'on') await turnOffPush(source);
}

/** The number on HQ's icon: how many things wait for this person. */
export function showBadge(count: number): void {
  const n = typeof navigator === 'undefined' ? undefined : (navigator as Navigator & { setAppBadge?: (n: number) => Promise<void> });
  void n?.setAppBadge?.(count).catch(() => undefined);
}

/** Opens a notice's place with My turn behind it, so going back always lands there. */
export function openPlace(place: string): void {
  if (!/^#\/[A-Za-z0-9/?=&_.-]*$/.test(place)) return;
  window.history.replaceState(null, '', `${window.location.pathname}#/turn`);
  if (place !== '#/turn') window.location.hash = place.slice(1); else window.dispatchEvent(new HashChangeEvent('hashchange'));
}

/** Listens for taps on notices and for news while HQ is open; answers how to stop. */
export function listenForNotices(refresh: () => void): () => void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return () => undefined;
  const listener = (event: MessageEvent) => {
    if (event.data?.type === 'hq-open') openPlace(String(event.data.place));
    if (event.data?.type === 'hq-open' || event.data?.type === 'hq-turn') refresh();
  };
  navigator.serviceWorker.addEventListener('message', listener);
  return () => navigator.serviceWorker.removeEventListener('message', listener);
}

/* Wassel HQ's service worker: phone notifications only. It has no `fetch` handler and caches nothing, on purpose: a
 * worker that serves pages outlives a release and leaves people on a broken one (see public/sw.js). An iPhone shows a
 * notification only through a worker, for HQ added to the Home Screen. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

// Only an address inside HQ is ever opened.
const safePlace = (place) => (typeof place === 'string' && /^#\/[A-Za-z0-9/?=&_.-]*$/.test(place) ? place : '#/turn');

self.addEventListener('push', (event) => {
  // iOS takes the permission back from a page that receives a push and shows nothing, so every path shows one.
  let notice = {};
  try { notice = event.data ? event.data.json() : {}; } catch { notice = {}; }
  const arabic = notice.language !== 'en';
  event.waitUntil((async () => {
    await self.registration.showNotification(notice.title || (arabic ? 'مقر وصل' : 'Wassel HQ'), {
      body: notice.body || '', icon: '/hq/icon-192.png', badge: '/hq/icon-192.png', tag: notice.tag || undefined,
      data: { place: safePlace(notice.place), id: notice.tag }, dir: arabic ? 'rtl' : 'ltr', lang: arabic ? 'ar' : 'en',
    });
    if ('setAppBadge' in self.navigator && Number.isFinite(notice.badge)) await self.navigator.setAppBadge(notice.badge).catch(() => {});
    for (const page of await self.clients.matchAll({ type: 'window', includeUncontrolled: true })) page.postMessage({ type: 'hq-turn' });
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const place = safePlace(event.notification.data && event.notification.data.place);
  event.waitUntil((async () => {
    for (const page of await self.clients.matchAll({ type: 'window', includeUncontrolled: true })) {
      if ('focus' in page) { await page.focus(); page.postMessage({ type: 'hq-open', place }); return; }
    }
    // `open` tells the page it came from a notice, so its way back is My turn.
    if (self.clients.openWindow) await self.clients.openWindow(`/?open=1${place}`);
  })());
});

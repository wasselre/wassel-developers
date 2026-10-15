import { ACCOUNT_ID } from './collector.mjs';
import { validatePage } from './transport.mjs';

export const NORMAL_REPLY_PATH = `/fb${ACCOUNT_ID}/im/sendWhatsAppMessage`;
const ORIGIN = 'https://app.manychat.com';
const INTENT_KEYS = ['accountId', 'contactId', 'requestId', 'text'];
const BODY_KEYS = ['type', 'user_id', 'timestamp', 'pause_automation', 'text'];
const REHEARSAL_PAGES = new WeakMap();

/** One explicitly authored text reply to one existing contact. App ID is local only. */
export function normalReplyIntent(value) {
  if (!value || Array.isArray(value) || typeof value !== 'object'
    || Object.keys(value).some(key => !INTENT_KEYS.includes(key))
    || value.accountId !== ACCOUNT_ID
    || typeof value.contactId !== 'string' || !/^\d{1,24}$/.test(value.contactId)
    || typeof value.requestId !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value.requestId)
    || typeof value.text !== 'string' || !value.text.trim() || value.text.length > 4096 || value.text.includes('\0')) {
    throw new Error('Invalid single-contact reply intent.');
  }
  return Object.freeze({ accountId: ACCOUNT_ID, contactId: value.contactId, requestId: value.requestId, text: value.text });
}

export function assertNormalReplyWindow(intent, details, now = Date.now()) {
  normalReplyIntent(intent);
  validatePage('details', details, intent.contactId);
  const expires = details.user.ts_wa_customer_service_window_until;
  if (!Number.isFinite(now) || !Number.isFinite(expires) || expires * 1000 <= now
    || typeof details.user.wa_id !== 'string' || !details.user.wa_id) {
    throw new Error('Normal WhatsApp reply window is closed or unavailable.');
  }
}

/** Mirrors the body observed in the native Inbox. Does not send or add API tokens. */
export function normalReplyBody(intent, details, now = Date.now()) {
  assertNormalReplyWindow(intent, details, now);
  return { type: 'text', user_id: intent.contactId, timestamp: now / 1000,
    pause_automation: true, text: intent.text };
}

export function assertReplyPage(url, intent) {
  normalReplyIntent(intent);
  const value = new URL(url);
  if (value.origin !== ORIGIN || value.username || value.password || value.port || value.search || value.hash
    || value.pathname !== `/fb${ACCOUNT_ID}/chat/${intent.contactId}`) {
    throw new Error('ManyChat reply page does not match the selected account/contact.');
  }
}

/** Validate the native UI's captured request before considering a send adapter. */
export function validateNativeReply(intent, details, candidate, now = Date.now()) {
  assertNormalReplyWindow(intent, details, now);
  const url = new URL(candidate.url), body = candidate.body;
  if (candidate.method !== 'POST' || url.origin !== ORIGIN || url.pathname !== NORMAL_REPLY_PATH
    || url.username || url.password || url.port || url.hash
    || [...url.searchParams.keys()].some(key => key !== 'clear_question_context')
    || url.searchParams.getAll('clear_question_context').length !== 1
    || url.searchParams.get('clear_question_context') !== 'true'
    || !body || Array.isArray(body) || typeof body !== 'object'
    || Object.keys(body).length !== BODY_KEYS.length || Object.keys(body).some(key => !BODY_KEYS.includes(key))
    || body.type !== 'text' || body.user_id !== intent.contactId || body.text !== intent.text
    || body.pause_automation !== true || !Number.isFinite(body.timestamp) || Math.abs(body.timestamp * 1000 - now) > 60000) {
    throw new Error('Native reply request differs from the reviewed single-contact text flow.');
  }
  // requestId belongs to the future app outbox, never the provider payload.
  return Object.freeze({ requestId: intent.requestId, method: 'POST', url: url.href, body: { ...body } });
}

/** Install before navigation: block WebSockets, service workers and write requests. */
export async function installReplyRehearsalBarrier(page) {
  if (page.url() !== 'about:blank') throw new Error('Reply rehearsal requires a fresh blank page.');
  await page.routeWebSocket('**/*', socket => socket.close());
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.setBypassServiceWorker', { bypass: true });
  const blocked = [];
  let sealed = false;
  await page.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    // The only POSTs allowed are the two reads: the Inbox thread list and the contacts search.
    const readPost = request.method() === 'POST' && url.origin === ORIGIN
      && [`/fb${ACCOUNT_ID}/im/loadThreads`, `/fb${ACCOUNT_ID}/subscribers/search`].includes(url.pathname);
    if (sealed || (!['GET', 'HEAD', 'OPTIONS'].includes(request.method()) && !readPost)) {
      blocked.push({ method: request.method(), origin: url.origin, path: url.pathname });
      await route.abort('blockedbyclient'); return;
    }
    await route.continue();
  });
  const barrier = Object.freeze({ blocked, seal: async () => {
    sealed = true;
    // This is deliberately irreversible inside a rehearsal. Use a fresh session
    // for a later live send; do not reuse the offline rehearsal as a live adapter.
    await page.context().setOffline(true);
  } });
  REHEARSAL_PAGES.set(barrier, page);
  return barrier;
}

/** Exercises the normal Inbox control with all network traffic sealed first. */
export async function rehearseNormalReply(page, barrier, intent, details, now = Date.now()) {
  if (REHEARSAL_PAGES.get(barrier) !== page) throw new Error('Reply rehearsal lacks its fresh-page network barrier.');
  assertNormalReplyWindow(intent, details, now); assertReplyPage(page.url(), intent);
  const channel = page.getByRole('tab', { name: 'WhatsApp', exact: true });
  const reply = page.getByRole('tab', { name: 'Reply', exact: true });
  if (await channel.count() !== 1 || await reply.count() !== 1
    || await channel.getAttribute('aria-selected') !== 'true' || await reply.getAttribute('aria-selected') !== 'true') {
    throw new Error('ManyChat composer must be the selected WhatsApp Reply tab.');
  }
  const editor = page.getByPlaceholder('Type here or send a template message', { exact: true });
  const button = page.getByRole('button', { name: 'Send WhatsApp', exact: true });
  if (await editor.count() !== 1 || await button.count() !== 1) throw new Error('ManyChat reply controls changed.');
  if (await editor.inputValue()) throw new Error('ManyChat composer already contains a draft.');
  try {
    await editor.fill(intent.text);
    if (!await button.isEnabled()) throw new Error('ManyChat disabled this reply.');
    assertReplyPage(page.url(), intent);
    if (await editor.inputValue() !== intent.text) throw new Error('ManyChat draft differs from the operator text.');
    await barrier.seal();
    const pending = page.waitForRequest(request => {
      const url = new URL(request.url()); return url.origin === ORIGIN && url.pathname === NORMAL_REPLY_PATH;
    }, { timeout: 10000 });
    // Always observe the waiter even if the control click fails.
    const outcomes = await Promise.allSettled([pending, button.click()]);
    const failed = outcomes.find(result => result.status === 'rejected');
    if (failed) throw new Error('ManyChat reply rehearsal did not reach its blocked request.');
    const request = outcomes[0].value;
    const capture = validateNativeReply(intent, details, { method: request.method(), url: request.url(), body: JSON.parse(request.postData()) }, now);
    return { status: 'rehearsed_unsent', requestId: capture.requestId, accountId: ACCOUNT_ID,
      contactId: intent.contactId, nativePath: NORMAL_REPLY_PATH, query: Object.fromEntries(new URL(capture.url).searchParams),
      bodyKeys: Object.keys(capture.body), pauseAutomation: capture.body.pause_automation, customerMessagesSent: 0 };
  } finally { await editor.fill('').catch(() => {}); }
}

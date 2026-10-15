import { ACCOUNT_ID, assertSourceUrl, selectAllChats } from './collector.mjs';

// These three reads were observed in this account's Inbox on 7 Oct 2026; the
// broadcast history and the contacts search behind a broadcast's Sent /
// Delivered / Read / Clicked lists on 15 Oct 2026 (Broadcasts > History).
// This is an internal UI transport, not a supported ManyChat public API.
const ROOT = `/fb${ACCOUNT_ID}/`;
const READS = {
  messages: { path: `${ROOT}im/loadMessages`, method: 'GET', keys: ['user_id', 'limit', 'type', 'limiter', 'limiter_type'] },
  threads: { path: `${ROOT}im/loadThreads`, method: 'POST', keys: ['limiter', 'limiter_type'] },
  details: { path: `${ROOT}subscribers/details`, method: 'GET', keys: ['user_id'] },
  history: { path: `${ROOT}broadcasting/loadHistory`, method: 'GET', keys: ['limiter'] },
  search: { path: `${ROOT}subscribers/search`, method: 'POST', keys: ['state', 'content_id', 'holder', 'limiter'] },
};
export const STATUS_LISTS = ['sent', 'delivered', 'read', 'clicked'];
/** The exact request a read makes: query string for GETs, the fixed JSON body for the two POSTs. */
export function readRequest(kind, params = {}) {
  const spec = readSpec(kind, params);
  if (kind === 'threads') return { path: spec.path, method: spec.method, query: params, body: ALL_THREADS };
  if (kind === 'search') {
    const item = `content:${params.state}_${params.content_id}|${params.holder}`;
    return { path: spec.path, method: spec.method, query: {}, body: { filter: { operator: 'OR', groups: [{ operator: 'OR', items: [{ item }] }] },
      ...(params.limiter != null ? { limiter: Number(params.limiter) } : {}) } };
  }
  return { path: spec.path, method: spec.method, query: params, body: undefined };
}
const CHANNELS = ['facebook', 'whatsapp', 'sms', 'instagram', 'telegram', 'tiktok'];
export const ALL_THREADS = { limit: 100, sorting: 'newest', filter: { operator: 'AND', groups: [
  { operator: 'OR', items: [{ type: 'thread:status', field: 'thread:status', operator: 'IS', value: 'all' }] },
] } };

export function readSpec(kind, params = {}) {
  const spec = READS[kind];
  if (!spec || Object.keys(params).some(k => !spec.keys.includes(k))) throw new Error('Unapproved ManyChat read.');
  if (kind === 'history') {
    if (params.limiter != null && !/^\d{1,12}:\d{1,12}$/.test(String(params.limiter))) throw new Error('Invalid ManyChat cursor.');
    return spec;
  }
  if (kind === 'search') {
    if (!STATUS_LISTS.includes(params.state) || !/^\d{1,15}$/.test(String(params.content_id)) || !/^[a-z]+\d{14}_\d{1,12}$/.test(String(params.holder))
      || (params.limiter != null && !/^\d{1,20}$/.test(String(params.limiter)))) throw new Error('Invalid ManyChat status list.');
    return spec;
  }
  if (kind !== 'threads' && !/^\d+$/.test(String(params.user_id))) throw new Error('Invalid ManyChat contact.');
  if (kind === 'messages' && (!CHANNELS.includes(params.type) || Number(params.limit) !== 50)) throw new Error('Invalid ManyChat history parameters.');
  if (params.limiter != null && (!/^\d+$/.test(String(params.limiter)) || params.limiter_type !== 'early')) throw new Error('Invalid ManyChat cursor.');
  return spec;
}

export function validatePage(kind, data, contactId) {
  if (data?.state !== true) throw new Error('ManyChat read rejected or login expired.');
  if (kind === 'history') {
    if (!Array.isArray(data.posts) || !Object.hasOwn(data, 'limiter')) throw new Error('ManyChat read schema changed.');
    for (const post of data.posts) {
      if (!Number.isSafeInteger(post?.post_id) || !Number.isSafeInteger(post?.timestamp) || (post.flow?.page_id != null && String(post.flow.page_id) !== ACCOUNT_ID))
        throw new Error('ManyChat broadcast identity missing.');
    }
    if (data.limiter !== null && !/^\d{1,12}:\d{1,12}$/.test(String(data.limiter))) throw new Error('ManyChat pagination cursor changed.');
    return;
  }
  if (kind === 'search') {
    if (!Array.isArray(data.users) || !Object.hasOwn(data, 'limiter')) throw new Error('ManyChat read schema changed.');
    if (data.users.some(user => !/^\d{1,20}$/.test(String(user?.user_id)))) throw new Error('ManyChat contact identity missing.');
    if (data.limiter !== null && !Number.isSafeInteger(data.limiter)) throw new Error('ManyChat pagination cursor changed.');
    return;
  }
  if (kind === 'details') {
    if (String(data.user?.user_id) !== String(contactId)) throw new Error('ManyChat contact response mismatch.');
    return;
  }
  const rows = data[kind === 'threads' ? 'threads' : 'messages'];
  if (!Array.isArray(rows) || !Object.hasOwn(data, 'limiter')) throw new Error('ManyChat read schema changed.');
  for (const row of rows) {
    if (String(row.page_id) !== ACCOUNT_ID || !/^\d+$/.test(String(row.user_id)) ||
      (contactId != null && String(row.user_id) !== String(contactId))) throw new Error('ManyChat account/contact response mismatch.');
    if (kind === 'messages' && (!row.message_id || !Number.isFinite(row.timestamp) || !Number.isSafeInteger(row.sort_id) || row.sort_id < 0 || typeof row.type !== 'string')) throw new Error('ManyChat event identity/timestamp missing.');
  }
  if (data.limiter !== null && (!Number.isSafeInteger(data.limiter) || data.limiter <= 0)) throw new Error('ManyChat pagination cursor changed.');
}

export function advanceCursor(previous, next) {
  if (next === null) return { complete: true, cursor: null };
  if (!Number.isSafeInteger(next) || next <= 0 || (previous != null && next >= previous)) throw new Error('ManyChat cursor did not move backwards.');
  return { complete: false, cursor: next };
}

export function threadChanged(previous, current) {
  const channels = thread => thread?.channels?.filter(c => c.enabled).map(c => c.type).sort().join(',') || '';
  return !previous || previous.last_lc_event?.message_id !== current.last_lc_event?.message_id || previous.timestamp !== current.timestamp || channels(previous) !== channels(current);
}

export class InboxTransport {
  constructor(page, { intervalMs = 200, timeoutMs = 30000, maxAttempts = 4 } = {}) {
    this.page = page; this.intervalMs = intervalMs; this.timeoutMs = timeoutMs;
    this.maxAttempts = maxAttempts; this.nextRequestAt = 0;
  }
  async initialize() {
    const native = this.page.waitForRequest(r => {
      const u = new URL(r.url());
      return u.origin === 'https://app.manychat.com' && u.pathname === READS.messages.path && u.searchParams.get('user_id') === '395533224';
    }, { timeout: 20000 });
    await this.page.goto(`https://app.manychat.com/fb${ACCOUNT_ID}/chat/395533224`, { waitUntil: 'domcontentloaded' });
    const request = await native;
    assertSourceUrl(this.page.url(), '395533224');
    const original = await request.allHeaders();
    // Opaque session-bound CSRF/client headers remain in memory only. Browser
    // cookies are attached by same-origin fetch; no Cookie header is exported.
    this.headers = Object.fromEntries(['x-csrf-token', 'x-frontend-bundle', 'x-requested-with', 'use-new-error-format']
      .filter(k => original[k]).map(k => [k, original[k]]));
    if (!this.headers['x-csrf-token']) throw new Error('ManyChat native authentication header missing.');
    await this.page.getByRole('combobox', { name: 'Status', exact: true }).waitFor({ timeout: 20000 });
    await selectAllChats(this.page);
  }
  async read(kind, params = {}) {
    const request = readRequest(kind, params);
    assertSourceUrl(this.page.url(), '395533224');
    for (let attempt = 0; attempt < this.maxAttempts; attempt++) {
      // Reserve slots synchronously before awaiting, including concurrent callers.
      const slot = Math.max(Date.now(), this.nextRequestAt);
      this.nextRequestAt = slot + this.intervalMs;
      await new Promise(resolve => setTimeout(resolve, Math.max(0, slot - Date.now())));
      let result;
      try {
        result = await this.page.evaluate(async ({ request, headers, timeoutMs }) => {
          if (location.origin !== 'https://app.manychat.com' || !location.pathname.startsWith('/fb1569714/chat/')) throw new Error('Source changed');
          const { path, method, query, body } = request;
          const response = await fetch(path + (Object.keys(query).length ? '?' + new URLSearchParams(query) : ''), {
            method, credentials: 'same-origin', redirect: 'error',
            headers: { ...headers, ...(body ? { 'Content-Type': 'application/json' } : {}) },
            body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeoutMs),
          });
          return { status: response.status, data: response.ok ? await response.json() : null };
        }, { request, headers: this.headers, timeoutMs: this.timeoutMs });
      } catch (error) {
        const reason = /closed|disconnected/i.test(error.message) ? 'browser disconnected' : /context.*destroyed/i.test(error.message) ? 'source page reloaded' :
          /abort|timeout/i.test(error.message) ? 'read timed out' : /json|unexpected token/i.test(error.message) ? 'response was not JSON' : 'browser evaluation failed';
        if (attempt === this.maxAttempts - 1) throw new Error(`ManyChat transport failed (${reason}); checkpoint retained.`);
        await new Promise(resolve => setTimeout(resolve, 1500 * (attempt + 1))); continue;
      }
      if (result.status === 429 || result.status >= 500) {
        if (attempt === this.maxAttempts - 1) throw new Error(`ManyChat temporary read failure (HTTP ${result.status}).`);
        await new Promise(resolve => setTimeout(resolve, 3000 * (attempt + 1))); continue;
      }
      if (result.status !== 200) throw new Error(`ManyChat read failure (HTTP ${result.status}); refresh authentication.`);
      validatePage(kind, result.data, params.user_id);
      return result.data;
    }
  }
}

export function normalizeEvents(events, channel) {
  const messages = [], system = [];
  for (const event of events) {
    if (String(event.page_id) !== ACCOUNT_ID || !/^\d+$/.test(String(event.user_id)) || !event.message_id) throw new Error('ManyChat event scope/identity missing.');
    const direction = event.type.startsWith('msgin_') ? 'in' : event.type.startsWith('msgout_') ? 'out' : null;
    const base = { accountId: ACCOUNT_ID, conversationId: String(event.user_id), channel,
      sourceEventId: String(event.message_id), sourceEventType: event.type, sortId: event.sort_id,
      timestampSourceSeconds: event.timestamp, timestampUtc: new Date(event.timestamp * 1000).toISOString(),
      timestampPrecision: 'source_epoch_seconds', modelSource: event.source, sourceDb: event.source_db };
    if (event.model?.sender) base.senderSource = event.model.sender;
    if (!direction) { system.push({ ...base, key: JSON.stringify([ACCOUNT_ID, base.conversationId, channel, base.sourceEventId]), model: event.model }); continue; }
    const parts = direction === 'in' ? [event.model] : event.model?.messages;
    if (!Array.isArray(parts)) throw new Error('ManyChat message model changed.');
    parts.forEach((part, index) => {
      const sourceId = (typeof part?._mid === 'string' && part._mid) || (Number.isSafeInteger(part?._mid) ? String(part._mid) : null);
      messages.push({ ...base, direction, sourceId, partIndex: index, identityBasis: sourceId ? 'channel_message_id' : 'source_event_part_index',
        key: JSON.stringify([ACCOUNT_ID, base.conversationId, channel, sourceId || `event:${base.sourceEventId}:${index}`]),
        kind: part?.type || 'unknown', text: [part?.text, part?.content?.text, part?.content?.body, part?.caption].find(value => typeof value === 'string' && value.length) || '',
        bot: event.type.startsWith('msgout_lc_') ? false : null, authorLabel: event.model?.sender?.user_name || null, model: part, mediaBytesArchived: false });
    });
  }
  return { messages, system };
}

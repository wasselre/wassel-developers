/**
 * Marketing Engagement's platform adapters (docs/marketing/engagement.md "Platforms"). Built to each platform's
 * published API and not observed live; every request is behind its own switch in src/lib/isolation/marketingEngagement.ts
 * (all off) and the environment switch, checked here before anything leaves and again by the network guard.
 *
 * The functions are pure where they can be (parsing and request building), so the published shapes are tested without
 * a network: api/_lib/engagement/platforms.test.ts.
 */
import { metaAds } from '../../../src/lib/isolation/deployment.js';
import {
  engagementPlatformOn, marketingEngagementCapability, permitsMarketingEngagementPlatform, type EngagementAction, type EngagementCapability,
} from '../../../src/lib/isolation/marketingEngagement.js';

export interface IngestItem {
  external_id: string;
  parent_external_id?: string | null;
  direction: 'in' | 'out';
  body?: string;
  author_name?: string | null;
  /** Who wrote it, by the platform's own id: the phone hint takes only the thread's person's own words. */
  author_external_id?: string | null;
  sent_at?: string | null;
  removed?: boolean;
  hidden?: boolean;
}
export interface IngestThread {
  platform: 'facebook' | 'instagram' | 'linkedin' | 'x' | 'tiktok';
  kind: 'comment' | 'message';
  connection_id?: string | null;
  external_thread_id: string;
  post_external_id?: string | null;
  post_url?: string | null;
  post_excerpt?: string | null;
  person_external_id?: string | null;
  person_name?: string | null;
  person_handle?: string | null;
  items: IngestItem[];
}

/** What a send or hide became. `unclear`: no clear answer, so it may have happened; never sent again by itself. */
export interface Outcome { state: 'sent' | 'failed' | 'unclear'; externalId?: string | null; error?: string }

export class EngagementOff extends Error {
  constructor(readonly platform: string, readonly action: EngagementAction) {
    super(`${platform} ${action} is not switched on for this company`);
    this.name = 'EngagementOff';
  }
}

const rec = (v: unknown): Record<string, unknown> => (v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : typeof v === 'number' ? String(v) : null);
const iso = (v: unknown): string | null => {
  if (typeof v === 'number') return new Date(v > 1e12 ? v : v * 1000).toISOString();
  if (typeof v === 'string' && v) { const d = new Date(/^\d+$/.test(v) ? Number(v) * (v.length > 12 ? 1 : 1000) : v); return Number.isNaN(d.getTime()) ? null : d.toISOString(); }
  return null;
};

// ---------------------------------------------------------------- Meta webhooks (Pages feed, Instagram comments, messaging)
/**
 * Meta's webhook body for the `page` and `instagram` objects. `account` maps the receiving account (Page id or
 * Instagram account id) to Wassel's connection; an account Wassel does not hold is skipped.
 *   page / feed:          value { item: 'comment', verb: add|edited|remove|hide|unhide, comment_id, post_id, parent_id, from{id,name}, message, created_time }
 *   instagram / comments: value { id, text, from{id,username}, media{id}, parent_id? }
 *   page|instagram / messaging[]: { sender{id}, recipient{id}, timestamp, message{ mid, text, is_echo } }
 */
export function parseMetaWebhook(body: unknown, account: (platform: 'facebook' | 'instagram', id: string) => string | null): IngestThread[] {
  const b = rec(body);
  const platform = b.object === 'page' ? 'facebook' : b.object === 'instagram' ? 'instagram' : null;
  if (!platform) return [];
  const out: IngestThread[] = [];
  for (const entry of arr(b.entry).map(rec)) {
    const accountId = str(entry.id);
    if (!accountId) continue;
    const connection = account(platform, accountId);
    if (!connection) continue;
    for (const change of arr(entry.changes).map(rec)) {
      const v = rec(change.value);
      if (platform === 'facebook' && change.field === 'feed' && v.item === 'comment') {
        const id = str(v.comment_id); const post = str(v.post_id);
        if (!id || !post) continue;
        const parent = str(v.parent_id);
        const top = parent && parent !== post ? parent : id;
        const from = rec(v.from);
        const ours = str(from.id) === accountId;
        const verb = str(v.verb);
        out.push({
          platform, kind: 'comment', connection_id: connection, external_thread_id: top, post_external_id: post,
          // Only the thread's first comment names its person: a reply under it may be someone else.
          person_external_id: ours || id !== top ? null : str(from.id), person_name: ours || id !== top ? null : str(from.name),
          items: [{
            external_id: id, parent_external_id: parent && parent !== post ? parent : null, direction: ours ? 'out' : 'in',
            ...(verb === 'remove' ? { removed: true } : verb === 'hide' ? { hidden: true } : verb === 'unhide' ? { hidden: false } : { body: str(v.message) ?? '' }),
            author_name: str(from.name), author_external_id: str(from.id), sent_at: iso(v.created_time),
          }],
        });
      }
      if (platform === 'instagram' && change.field === 'comments') {
        const id = str(v.id);
        if (!id) continue;
        const from = rec(v.from);
        const ours = str(from.id) === accountId;
        const parent = str(v.parent_id);
        out.push({
          platform, kind: 'comment', connection_id: connection, external_thread_id: parent ?? id, post_external_id: str(rec(v.media).id),
          person_external_id: ours || parent ? null : str(from.id), person_handle: ours || parent ? null : str(from.username),
          person_name: ours || parent ? null : str(from.username),
          items: [{ external_id: id, parent_external_id: parent, direction: ours ? 'out' : 'in', body: str(v.text) ?? '', author_name: str(from.username),
            author_external_id: str(from.id), sent_at: iso(entry.time) }],
        });
      }
    }
    for (const m of arr(entry.messaging).map(rec)) {
      const msg = rec(m.message);
      const mid = str(msg.mid);
      if (!mid) continue;
      const sender = str(rec(m.sender).id); const recipient = str(rec(m.recipient).id);
      const ours = msg.is_echo === true || sender === accountId;
      const person = ours ? recipient : sender;
      if (!person) continue;
      out.push({
        platform, kind: 'message', connection_id: connection, external_thread_id: `${accountId}:${person}`, person_external_id: person,
        items: [{ external_id: mid, direction: ours ? 'out' : 'in', author_external_id: ours ? accountId : person, body: str(msg.text) ?? (arr(msg.attachments).length ? '📎' : ''), sent_at: iso(m.timestamp),
          ...(msg.is_deleted === true ? { removed: true } : {}) }],
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------- requests
export interface PlatformRequest { platform: IngestThread['platform']; action: EngagementAction; method: 'GET' | 'POST' | 'PUT'; url: URL; headers: Record<string, string>; body?: string }

const graphUrl = (path: string) => new URL(`https://graph.facebook.com/${metaAds.graphVersion}/${path}`);
const linkedinHeaders = (token: string) => ({ Authorization: `Bearer ${token}`, 'LinkedIn-Version': '202610', 'X-Restli-Protocol-Version': '2.0.0', 'Content-Type': 'application/json' });
const bearerJson = (token: string) => ({ Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' });
const form = (token: string) => ({ Authorization: `Bearer ${token}`, 'Content-Type': 'application/x-www-form-urlencoded' });

export interface ReplyTarget {
  platform: IngestThread['platform'];
  kind: 'comment' | 'message';
  /** The comment answered (comments), or null for a message. */
  replyTo: string | null;
  threadExternalId: string;
  postExternalId: string | null;
  personExternalId: string | null;
  /** The account's own id at the platform (Page, Instagram account, organization, TikTok business). */
  accountExternalId: string;
  text: string;
}

/** The request that replies. Throws when the platform has no published way to do it. */
export function replyRequest(t: ReplyTarget, token: string): PlatformRequest {
  const text = t.text;
  if (t.kind === 'message') {
    if (t.platform === 'facebook' || t.platform === 'instagram') {
      // Messenger: the Page's own id. Instagram (Facebook Login): the linked Page answers, as /me with the Page's token.
      const path = t.platform === 'instagram' ? 'me/messages' : `${t.accountExternalId}/messages`;
      return { platform: t.platform, action: 'messages', method: 'POST', url: graphUrl(path), headers: bearerJson(token),
        body: JSON.stringify({ recipient: { id: t.personExternalId }, messaging_type: 'RESPONSE', message: { text } }) };
    }
    if (t.platform === 'x') {
      const conversation = t.threadExternalId.split(':').pop()!;
      return { platform: 'x', action: 'messages', method: 'POST', url: new URL(`https://api.x.com/2/dm_conversations/${conversation}/messages`), headers: bearerJson(token),
        body: JSON.stringify({ text }) };
    }
    throw new Error(`${t.platform} has no published way to answer messages`);
  }
  const target = t.replyTo ?? t.threadExternalId;
  switch (t.platform) {
    case 'facebook':
      return { platform: 'facebook', action: 'reply', method: 'POST', url: graphUrl(`${target}/comments`), headers: form(token), body: new URLSearchParams({ message: text }).toString() };
    case 'instagram':
      return { platform: 'instagram', action: 'reply', method: 'POST', url: graphUrl(`${target}/replies`), headers: form(token), body: new URLSearchParams({ message: text }).toString() };
    case 'linkedin': {
      const post = t.postExternalId ?? '';
      return { platform: 'linkedin', action: 'reply', method: 'POST', url: new URL(`https://api.linkedin.com/rest/socialActions/${encodeURIComponent(post)}/comments`),
        headers: linkedinHeaders(token),
        body: JSON.stringify({ actor: t.accountExternalId.startsWith('urn:') ? t.accountExternalId : `urn:li:organization:${t.accountExternalId}`, object: post,
          message: { text }, ...(target.startsWith('urn:li:comment:') ? { parentComment: target } : {}) }) };
    }
    case 'x':
      return { platform: 'x', action: 'reply', method: 'POST', url: new URL('https://api.x.com/2/tweets'), headers: bearerJson(token),
        body: JSON.stringify({ text, reply: { in_reply_to_tweet_id: target } }) };
    case 'tiktok':
      return { platform: 'tiktok', action: 'reply', method: 'POST', url: new URL('https://business-api.tiktok.com/open_api/v1.3/business/comment/reply/create/'),
        headers: { 'Access-Token': token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ business_id: t.accountExternalId, video_id: t.postExternalId, comment_id: target, text }) };
  }
}

export function hideRequest(platform: IngestThread['platform'], comment: string, hide: boolean, accountExternalId: string, postExternalId: string | null, token: string): PlatformRequest {
  switch (platform) {
    case 'facebook':
      return { platform, action: 'hide', method: 'POST', url: graphUrl(comment), headers: form(token), body: new URLSearchParams({ is_hidden: String(hide) }).toString() };
    case 'instagram':
      return { platform, action: 'hide', method: 'POST', url: graphUrl(comment), headers: form(token), body: new URLSearchParams({ hide: String(hide) }).toString() };
    case 'x':
      return { platform, action: 'hide', method: 'PUT', url: new URL(`https://api.x.com/2/tweets/${comment}/hidden`), headers: bearerJson(token), body: JSON.stringify({ hidden: hide }) };
    case 'tiktok':
      return { platform, action: 'hide', method: 'POST', url: new URL('https://business-api.tiktok.com/open_api/v1.3/business/comment/hide/'),
        headers: { 'Access-Token': token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ business_id: accountExternalId, video_id: postExternalId, comment_id: comment, action: hide ? 'HIDE' : 'UNHIDE' }) };
    case 'linkedin':
      throw new Error('LinkedIn has no published way to hide a comment');
  }
}

/** The request that reads one post's comments (a sync where there is no webhook, or a backfill). */
export function commentsRequest(platform: IngestThread['platform'], post: string, accountExternalId: string, token: string): PlatformRequest {
  switch (platform) {
    case 'facebook': {
      const url = graphUrl(`${post}/comments`);
      url.searchParams.set('fields', 'id,message,from{id,name},created_time,parent{id},is_hidden');
      url.searchParams.set('filter', 'stream'); url.searchParams.set('limit', '100');
      return { platform, action: 'comments', method: 'GET', url, headers: { Authorization: `Bearer ${token}` } };
    }
    case 'instagram': {
      const url = graphUrl(`${post}/comments`);
      url.searchParams.set('fields', 'id,text,username,from{id,username},timestamp,hidden,replies{id,text,username,from{id,username},timestamp,hidden}');
      url.searchParams.set('limit', '50');
      return { platform, action: 'comments', method: 'GET', url, headers: { Authorization: `Bearer ${token}` } };
    }
    case 'linkedin': {
      const url = new URL(`https://api.linkedin.com/rest/socialActions/${encodeURIComponent(post)}/comments`);
      url.searchParams.set('start', '0'); url.searchParams.set('count', '50');
      return { platform, action: 'comments', method: 'GET', url, headers: linkedinHeaders(token) };
    }
    case 'x': {
      const url = new URL('https://api.x.com/2/tweets/search/recent');
      url.searchParams.set('query', `conversation_id:${post}`);
      url.searchParams.set('tweet.fields', 'created_at,author_id,conversation_id,in_reply_to_user_id,referenced_tweets');
      url.searchParams.set('expansions', 'author_id'); url.searchParams.set('user.fields', 'name,username'); url.searchParams.set('max_results', '100');
      return { platform, action: 'comments', method: 'GET', url, headers: { Authorization: `Bearer ${token}` } };
    }
    case 'tiktok': {
      const url = new URL('https://business-api.tiktok.com/open_api/v1.3/business/comment/list/');
      url.searchParams.set('business_id', accountExternalId); url.searchParams.set('video_id', post); url.searchParams.set('max_count', '50');
      return { platform, action: 'comments', method: 'GET', url, headers: { 'Access-Token': token } };
    }
  }
}

/** One post's comments, from each platform's published response, as threads (one per top comment). */
export function parseComments(platform: IngestThread['platform'], body: unknown, ctx: { connectionId: string; accountExternalId: string; post: string }): IngestThread[] {
  const threads = new Map<string, IngestThread>();
  const add = (top: string, person: { id: string | null; name: string | null; handle?: string | null }, item: IngestItem) => {
    const t = threads.get(top) ?? { platform, kind: 'comment' as const, connection_id: ctx.connectionId, external_thread_id: top, post_external_id: ctx.post, items: [] };
    if (item.direction === 'in' && item.external_id === top) { t.person_external_id = person.id; t.person_name = person.name; t.person_handle = person.handle ?? null; }
    t.items.push({ ...item, author_external_id: person.id });
    threads.set(top, t);
  };
  const b = rec(body);
  if (platform === 'facebook') {
    for (const c of arr(b.data).map(rec)) {
      const id = str(c.id); if (!id) continue;
      const from = rec(c.from); const parent = str(rec(c.parent).id);
      const ours = str(from.id) === ctx.accountExternalId;
      add(parent ?? id, { id: str(from.id), name: str(from.name) }, { external_id: id, parent_external_id: parent, direction: ours ? 'out' : 'in',
        body: str(c.message) ?? '', author_name: str(from.name), sent_at: iso(c.created_time), hidden: c.is_hidden === true });
    }
  } else if (platform === 'instagram') {
    for (const c of arr(b.data).map(rec)) {
      const id = str(c.id); if (!id) continue;
      const one = (x: Record<string, unknown>, parent: string | null) => {
        const xid = str(x.id); if (!xid) return;
        const from = rec(x.from); const handle = str(x.username) ?? str(from.username);
        const ours = str(from.id) === ctx.accountExternalId;
        add(id, { id: str(from.id), name: handle, handle }, { external_id: xid, parent_external_id: parent, direction: ours ? 'out' : 'in', body: str(x.text) ?? '',
          author_name: handle, sent_at: iso(x.timestamp), hidden: x.hidden === true });
      };
      one(c, null);
      for (const r of arr(rec(c.replies).data).map(rec)) one(r, id);
    }
  } else if (platform === 'linkedin') {
    const org = ctx.accountExternalId.startsWith('urn:') ? ctx.accountExternalId : `urn:li:organization:${ctx.accountExternalId}`;
    for (const c of arr(b.elements).map(rec)) {
      const urn = str(c.$URN) ?? str(c.commentUrn); if (!urn) continue;
      const parent = str(c.parentComment);
      const actor = str(c.actor);
      add(parent ?? urn, { id: actor, name: null }, { external_id: urn, parent_external_id: parent, direction: actor === org ? 'out' : 'in',
        body: str(rec(c.message).text) ?? '', sent_at: iso(rec(c.created).time) });
    }
  } else if (platform === 'x') {
    const users = new Map(arr(rec(b.includes).users).map(rec).map((u) => [str(u.id), u]));
    for (const c of arr(b.data).map(rec)) {
      const id = str(c.id); if (!id) continue;
      const author = str(c.author_id); const u = rec(users.get(author));
      const parent = str(arr(c.referenced_tweets).map(rec).find((r) => r.type === 'replied_to')?.id);
      const ours = author === ctx.accountExternalId;
      // On X every reply is its own conversation with us: a person's reply to our post starts a thread; our answer joins it.
      const top = ours && parent && parent !== ctx.post ? parent : id;
      add(top, { id: author, name: str(u.name), handle: str(u.username) ? `@${str(u.username)}` : null },
        { external_id: id, parent_external_id: parent, direction: ours ? 'out' : 'in', body: str(c.text) ?? '', author_name: str(u.name), sent_at: iso(c.created_at) });
    }
  } else if (platform === 'tiktok') {
    for (const c of arr(rec(b.data).comments).map(rec)) {
      const id = str(c.comment_id); if (!id) continue;
      const parent = str(c.parent_comment_id);
      const ours = c.owner === true || str(c.user_id) === ctx.accountExternalId;
      add(parent && parent !== '0' ? parent : id, { id: str(c.user_id), name: str(c.display_name) ?? str(c.username), handle: str(c.username) },
        { external_id: id, parent_external_id: parent && parent !== '0' ? parent : null, direction: ours ? 'out' : 'in', body: str(c.text) ?? '',
          author_name: str(c.display_name) ?? str(c.username), sent_at: iso(c.create_time), hidden: c.status === 'HIDDEN' });
    }
  }
  // A thread whose first item is our own reply (its person's comment older than the page read) is dropped: nothing to answer.
  return [...threads.values()].filter((t) => t.items.some((i) => i.direction === 'in'));
}

/** The id a platform gave the reply it accepted. */
export function sentId(platform: IngestThread['platform'], action: EngagementAction, body: unknown, headers?: Headers): string | null {
  const b = rec(body);
  if (platform === 'facebook' || platform === 'instagram') return str(b.id) ?? str(b.message_id);
  if (platform === 'linkedin') return headers?.get('x-restli-id') ?? str(b.id) ?? str(b.$URN);
  if (platform === 'x') return action === 'messages' ? str(rec(b.data).dm_event_id) : str(rec(b.data).id);
  if (platform === 'tiktok') return str(rec(b.data).comment_id);
  return null;
}

/** A short, plain reason from a platform's error body. */
export function platformError(body: unknown, status: number): string {
  const b = rec(body);
  const e = rec(b.error);
  const msg = str(e.message) ?? str(b.message) ?? str(b.detail) ?? str(arr(b.errors).map(rec)[0]?.message) ?? str(b.title);
  return `${status}${msg ? `: ${msg}` : ''}`.slice(0, 300);
}

type Fetch = typeof fetch;

/** Sends a built request when its switch is on. 4xx: failed (nothing happened); anything else uncertain: unclear. */
export async function send(request: PlatformRequest, doFetch: Fetch = fetch, env?: Record<string, string | undefined>,
  config: EngagementCapability = marketingEngagementCapability): Promise<{ outcome: Outcome; body: unknown }> {
  if (!engagementPlatformOn(request.platform, request.action, env, config) || !permitsMarketingEngagementPlatform(request.url, request.method, request.platform, env, config)) {
    throw new EngagementOff(request.platform, request.action);
  }
  let response: Response;
  try {
    response = await doFetch(request.url, { method: request.method, headers: request.headers, body: request.body, signal: AbortSignal.timeout(20_000) });
  } catch (err) {
    return { outcome: { state: 'unclear', error: err instanceof Error ? err.message.slice(0, 200) : 'no answer' }, body: null };
  }
  const body = await response.json().catch(() => null);
  if (response.ok) {
    // TikTok answers 200 with its own code.
    if (request.platform === 'tiktok' && rec(body).code !== 0) {
      return { outcome: { state: 'failed', error: `TikTok ${String(rec(body).code)}: ${str(rec(body).message) ?? ''}`.slice(0, 300) }, body };
    }
    return { outcome: { state: 'sent', externalId: sentId(request.platform, request.action, body, response.headers) }, body };
  }
  if (response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429) {
    return { outcome: { state: 'failed', error: platformError(body, response.status) }, body };
  }
  return { outcome: { state: 'unclear', error: platformError(body, response.status) }, body };
}

/** Meta's 24-hour standard messaging window: a reply outside it is refused before anything is sent. */
export function insideMessagingWindow(lastInAt: string | null, now = Date.now()): boolean {
  if (!lastInAt) return false;
  return now - new Date(lastInAt).getTime() < 24 * 3600_000;
}

export type SyncAccount = { id: string; external_id: string; account_kind: string; client_id: string | null; identity_id: string | null };
export type SyncPost = { external_id: string; client_id: string | null; identity_id: string | null };

/**
 * The account a post's comments are read with: one of the post's own identity, else of its client, and of the kind
 * the platform reads with (a Page on Facebook, the Instagram account on Instagram). Never another client's account:
 * a post with none is skipped.
 */
export function accountForPost(platform: string, accounts: SyncAccount[], post: SyncPost): SyncAccount | undefined {
  const usable = accounts.filter((a) => (platform === 'instagram' ? a.account_kind === 'ig_account' : platform === 'facebook' ? a.account_kind === 'page' : true));
  return usable.find((a) => post.identity_id !== null && a.identity_id === post.identity_id)
    ?? usable.find((a) => post.client_id !== null && a.client_id === post.client_id);
}

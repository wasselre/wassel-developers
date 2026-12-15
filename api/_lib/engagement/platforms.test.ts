import { AnsweredUnusable, countsAsTry, DIGEST_SYSTEM, digestPrompt, scrub } from './analysis.js';
import { describe, expect, it, vi } from 'vitest';
import {
  accountForPost, commentsRequest, EngagementOff, hideRequest, insideMessagingWindow, parseComments, parseMetaWebhook, replyRequest, send,
} from './platforms.js';
import {
  ENGAGEMENT_PLATFORMS_ENV, engagementPlatformOn, marketingEngagementCapability, marketingEngagementPathEnabled, permitsMarketingEngagement,
  permitsMarketingEngagementPlatform, type EngagementCapability, engagementTickOn, tickNote, tiktokEngagementOn,
} from '../../../src/lib/isolation/marketingEngagement.js';
import { metaAds } from '../../../src/lib/isolation/deployment.js';

const V = metaAds.graphVersion;
const allOn: EngagementCapability = {
  ...marketingEngagementCapability,
  metaWebhookEnabled: true,
  platforms: {
    facebook: { comments: true, messages: true, reply: true, hide: true },
    instagram: { comments: true, messages: true, reply: true, hide: true },
    linkedin: { comments: true, reply: true },
    x: { comments: true, messages: true, reply: true, hide: true },
    tiktok: { comments: true, reply: true, hide: true },
  },
};
const envOn = { [ENGAGEMENT_PLATFORMS_ENV]: 'true' };

describe('switches', () => {
  it('ship with every platform off; the route is served, the webhook is not', () => {
    for (const p of Object.values(marketingEngagementCapability.platforms)) expect(Object.values(p).every((v) => v === false)).toBe(true);
    expect(marketingEngagementCapability.metaWebhookEnabled).toBe(false);
    expect(marketingEngagementPathEnabled('/api/marketing-engagement')).toBe(true);
    expect(marketingEngagementPathEnabled('/api/webhook/marketing-engagement')).toBe(false);
    expect(engagementPlatformOn('facebook', 'reply', envOn)).toBe(false);
  });

  it('a platform request needs the code switch and the environment switch', () => {
    const url = new URL(`https://graph.facebook.com/${V}/123_456/comments`);
    expect(permitsMarketingEngagementPlatform(url, 'POST', 'facebook', envOn, allOn)).toBe(true);
    expect(permitsMarketingEngagementPlatform(url, 'POST', 'facebook', {}, allOn)).toBe(false);
    expect(permitsMarketingEngagementPlatform(url, 'POST', 'facebook', envOn, marketingEngagementCapability)).toBe(false);
  });

  it('refuses other hosts, query keys, methods and credentials in the URL', () => {
    expect(permitsMarketingEngagementPlatform(new URL(`https://graph.facebook.com.evil.test/${V}/1/comments`), 'POST', 'facebook', envOn, allOn)).toBe(false);
    expect(permitsMarketingEngagementPlatform(new URL(`https://graph.facebook.com/${V}/1/comments?access_token=x`), 'POST', 'facebook', envOn, allOn)).toBe(false);
    expect(permitsMarketingEngagementPlatform(new URL(`https://graph.facebook.com/${V}/1/comments`), 'DELETE', 'facebook', envOn, allOn)).toBe(false);
    expect(permitsMarketingEngagementPlatform(new URL(`https://u:p@api.x.com/2/tweets`), 'POST', 'x', envOn, allOn)).toBe(false);
    expect(permitsMarketingEngagementPlatform(new URL(`https://graph.facebook.com/v1.0/1/comments`), 'POST', 'facebook', envOn, allOn)).toBe(false);
  });

  it('the Messages API is permitted for the AI reading while the route is on', () => {
    expect(permitsMarketingEngagement(new URL('https://api.anthropic.com/v1/messages'), 'POST', {}, marketingEngagementCapability)).toBe(true);
    expect(permitsMarketingEngagement(new URL('https://api.anthropic.com/v1/messages?x=1'), 'POST', {}, marketingEngagementCapability)).toBe(false);
    expect(permitsMarketingEngagement(new URL('https://api.anthropic.com/v1/messages'), 'POST', {}, { ...marketingEngagementCapability, enabled: false })).toBe(false);
  });

  it('a built request is never sent while its switch is off', async () => {
    const doFetch = vi.fn();
    const req = replyRequest({ platform: 'x', kind: 'comment', replyTo: '99', threadExternalId: '99', postExternalId: '1', personExternalId: '7', accountExternalId: '5', text: 'hi' }, 't');
    await expect(send(req, doFetch as unknown as typeof fetch, envOn)).rejects.toBeInstanceOf(EngagementOff);
    expect(doFetch).not.toHaveBeenCalled();
  });
});

describe('Meta webhook', () => {
  const held = (platform: string, id: string) => (id === 'PAGE' || id === 'IG' ? `conn-${platform}` : null);

  it('files a Page comment under its top comment, and our own reply as outgoing', () => {
    const threads = parseMetaWebhook({ object: 'page', entry: [{ id: 'PAGE', changes: [
      { field: 'feed', value: { item: 'comment', verb: 'add', comment_id: 'C1', post_id: 'PAGE_P1', parent_id: 'PAGE_P1', from: { id: 'U1', name: 'Fahad' }, message: 'كم السعر؟', created_time: 1765790000 } },
      { field: 'feed', value: { item: 'comment', verb: 'add', comment_id: 'C2', post_id: 'PAGE_P1', parent_id: 'C1', from: { id: 'PAGE', name: 'Co' }, message: 'أرسلنا لك', created_time: 1765790100 } },
      { field: 'feed', value: { item: 'like', verb: 'add' } },
    ] }] }, held);
    expect(threads).toHaveLength(2);
    expect(threads[0]).toMatchObject({ platform: 'facebook', kind: 'comment', connection_id: 'conn-facebook', external_thread_id: 'C1', post_external_id: 'PAGE_P1', person_name: 'Fahad' });
    expect(threads[0].items[0]).toMatchObject({ external_id: 'C1', direction: 'in', body: 'كم السعر؟' });
    expect(threads[1].external_thread_id).toBe('C1');
    expect(threads[1].items[0]).toMatchObject({ direction: 'out', parent_external_id: 'C1' });
  });

  it('marks a removed or hidden comment without new words', () => {
    const [t] = parseMetaWebhook({ object: 'page', entry: [{ id: 'PAGE', changes: [
      { field: 'feed', value: { item: 'comment', verb: 'remove', comment_id: 'C1', post_id: 'P', parent_id: 'P', from: { id: 'U1' } } }] }] }, held);
    expect(t.items[0]).toEqual(expect.objectContaining({ removed: true }));
    expect(t.items[0]).not.toHaveProperty('body');
  });

  it('files Instagram comments and messages; skips accounts Wassel does not hold', () => {
    const threads = parseMetaWebhook({ object: 'instagram', entry: [
      { id: 'IG', time: 1765790000, changes: [{ field: 'comments', value: { id: 'IC1', text: 'رائع', from: { id: 'IU', username: 'sara' }, media: { id: 'M1' } } }],
        messaging: [{ sender: { id: 'IU' }, recipient: { id: 'IG' }, timestamp: 1765790000000, message: { mid: 'MID1', text: 'متى التسليم؟' } }] },
      { id: 'OTHER', changes: [{ field: 'comments', value: { id: 'X', text: 'x', from: { id: 'Y' }, media: { id: 'M' } } }] },
    ] }, held);
    expect(threads.map((t) => [t.kind, t.external_thread_id])).toEqual([['comment', 'IC1'], ['message', 'IG:IU']]);
    expect(threads[0].person_handle).toBe('sara');
    expect(threads[1].items[0]).toMatchObject({ external_id: 'MID1', direction: 'in', sent_at: new Date(1765790000000).toISOString() });
  });

  it('an echo of our own message is outgoing on the person\'s conversation', () => {
    const [t] = parseMetaWebhook({ object: 'page', entry: [{ id: 'PAGE', messaging: [
      { sender: { id: 'PAGE' }, recipient: { id: 'U9' }, timestamp: 1, message: { mid: 'M2', text: 'أهلا', is_echo: true } }] }] }, held);
    expect(t).toMatchObject({ external_thread_id: 'PAGE:U9', person_external_id: 'U9' });
    expect(t.items[0].direction).toBe('out');
  });
});

describe('which account reads a post', () => {
  const acct = (id: string, kind: string, client: string, identity: string) => ({ id, external_id: `e${id}`, account_kind: kind, client_id: client, identity_id: identity });
  it('uses the post\'s own identity, then its client, never another client\'s account', () => {
    const accounts = [acct('a', 'page', 'A', 'A1'), acct('b', 'page', 'B', 'B1'), acct('b2', 'page', 'B', 'B2'), acct('ig', 'ig_account', 'B', 'B1')];
    expect(accountForPost('facebook', accounts, { external_id: 'p', client_id: 'B', identity_id: 'B2' })?.id).toBe('b2');
    expect(accountForPost('facebook', accounts, { external_id: 'p', client_id: 'B', identity_id: 'B9' })?.id).toBe('b');
    expect(accountForPost('instagram', accounts, { external_id: 'p', client_id: 'B', identity_id: 'B1' })?.id).toBe('ig');
    expect(accountForPost('facebook', accounts, { external_id: 'p', client_id: 'C', identity_id: 'C1' })).toBeUndefined();
    expect(accountForPost('x', [acct('x', 'profile', 'A', 'A1')], { external_id: 'p', client_id: null, identity_id: null })).toBeUndefined();
  });
});

describe('requests to the published APIs', () => {
  const base = { threadExternalId: 'C1', postExternalId: 'P1', personExternalId: 'U1', accountExternalId: 'ACC', text: 'شكرًا' };

  it('replies on each platform', () => {
    const fb = replyRequest({ ...base, platform: 'facebook', kind: 'comment', replyTo: 'C1' }, 't');
    expect([fb.method, fb.url.pathname, fb.body]).toEqual(['POST', `/${V}/C1/comments`, 'message=%D8%B4%D9%83%D8%B1%D9%8B%D8%A7']);
    expect(replyRequest({ ...base, platform: 'instagram', kind: 'comment', replyTo: 'C1' }, 't').url.pathname).toBe(`/${V}/C1/replies`);
    const dm = replyRequest({ ...base, platform: 'instagram', kind: 'message', replyTo: null }, 't');
    expect(dm.url.pathname).toBe(`/${V}/me/messages`);
    expect(permitsMarketingEngagementPlatform(dm.url, 'POST', 'instagram', envOn, allOn)).toBe(true);
    expect(replyRequest({ ...base, platform: 'facebook', kind: 'message', replyTo: null }, 't').url.pathname).toBe(`/${V}/ACC/messages`);
    expect(JSON.parse(dm.body!)).toEqual({ recipient: { id: 'U1' }, messaging_type: 'RESPONSE', message: { text: 'شكرًا' } });
    const li = replyRequest({ ...base, platform: 'linkedin', kind: 'comment', replyTo: 'urn:li:comment:(urn:li:share:1,2)', postExternalId: 'urn:li:share:1', accountExternalId: '42' }, 't');
    expect(li.url.pathname).toBe('/rest/socialActions/urn%3Ali%3Ashare%3A1/comments');
    expect(JSON.parse(li.body!)).toMatchObject({ actor: 'urn:li:organization:42', object: 'urn:li:share:1', parentComment: 'urn:li:comment:(urn:li:share:1,2)' });
    expect(permitsMarketingEngagementPlatform(li.url, 'POST', 'linkedin', envOn, allOn)).toBe(true);
    const x = replyRequest({ ...base, platform: 'x', kind: 'comment', replyTo: '1700' }, 't');
    expect(JSON.parse(x.body!)).toEqual({ text: 'شكرًا', reply: { in_reply_to_tweet_id: '1700' } });
    const tt = replyRequest({ ...base, platform: 'tiktok', kind: 'comment', replyTo: 'C1' }, 't');
    expect(JSON.parse(tt.body!)).toEqual({ business_id: 'ACC', video_id: 'P1', comment_id: 'C1', text: 'شكرًا' });
    expect(() => replyRequest({ ...base, platform: 'tiktok', kind: 'message', replyTo: null }, 't')).toThrow();
  });

  it('every built request passes its own allowlist rule when switched on', () => {
    const requests = [
      hideRequest('facebook', 'C1', true, 'ACC', 'P1', 't'), hideRequest('instagram', 'C1', false, 'ACC', 'P1', 't'),
      hideRequest('x', '1700', true, 'ACC', null, 't'), hideRequest('tiktok', 'C1', true, 'ACC', 'P1', 't'),
      commentsRequest('facebook', 'P1', 'ACC', 't'), commentsRequest('instagram', 'M1', 'ACC', 't'), commentsRequest('linkedin', 'urn:li:share:1', 'ACC', 't'),
      commentsRequest('x', '1700', 'ACC', 't'), commentsRequest('tiktok', 'V1', 'ACC', 't'),
    ];
    for (const r of requests) expect(permitsMarketingEngagementPlatform(r.url, r.method, r.platform, envOn, allOn), `${r.platform} ${r.action}`).toBe(true);
    expect(() => hideRequest('linkedin', 'C', true, 'A', null, 't')).toThrow();
  });

  it('a 4xx is failed, a 5xx or no answer is unclear, TikTok reads its own code', async () => {
    const req = replyRequest({ ...base, platform: 'x', kind: 'comment', replyTo: '1' }, 't');
    const answer = (r: Response | Error) => (r instanceof Error ? vi.fn().mockRejectedValue(r) : vi.fn().mockResolvedValue(r)) as unknown as typeof fetch;
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    expect((await send(req, answer(json({ data: { id: '55' } }, 201)), envOn, allOn)).outcome).toEqual({ state: 'sent', externalId: '55' });
    expect((await send(req, answer(json({ detail: 'duplicate' }, 403)), envOn, allOn)).outcome.state).toBe('failed');
    expect((await send(req, answer(json({}, 429)), envOn, allOn)).outcome.state).toBe('unclear');
    expect((await send(req, answer(json({}, 502)), envOn, allOn)).outcome.state).toBe('unclear');
    expect((await send(req, answer(new Error('reset')), envOn, allOn)).outcome.state).toBe('unclear');
    const tt = replyRequest({ ...base, platform: 'tiktok', kind: 'comment', replyTo: 'C1' }, 't');
    expect((await send(tt, answer(json({ code: 40001, message: 'no' })), envOn, allOn)).outcome.state).toBe('failed');
    await expect(send(req, answer(json({})), {}, allOn)).rejects.toBeInstanceOf(EngagementOff);
  });
});

describe('reading a post\'s comments', () => {
  it('Facebook: threads by top comment, our replies outgoing', () => {
    const t = parseComments('facebook', { data: [
      { id: 'C1', message: 'جميل', from: { id: 'U1', name: 'A' }, created_time: '2026-12-14T10:00:00+0000' },
      { id: 'C2', message: 'شكرًا', from: { id: 'ACC', name: 'Co' }, parent: { id: 'C1' }, created_time: '2026-12-14T11:00:00+0000' },
      { id: 'C3', message: 'رد على تعليق قديم', from: { id: 'ACC' }, parent: { id: 'OLD' } },
    ] }, { connectionId: 'c', accountExternalId: 'ACC', post: 'P1' });
    expect(t).toHaveLength(1);
    expect(t[0].items.map((i) => i.direction)).toEqual(['in', 'out']);
    expect(t[0].person_name).toBe('A');
  });

  it('Instagram, LinkedIn, X and TikTok shapes', () => {
    expect(parseComments('instagram', { data: [{ id: 'I1', text: 'hi', username: 'sara', from: { id: 'S' }, timestamp: '2026-12-14T10:00:00+0000',
      replies: { data: [{ id: 'I2', text: 'أهلا', from: { id: 'ACC', username: 'co' } }] } }] }, { connectionId: 'c', accountExternalId: 'ACC', post: 'M' })[0].items.length).toBe(2);
    const li = parseComments('linkedin', { elements: [{ $URN: 'urn:li:comment:(urn:li:share:1,5)', actor: 'urn:li:person:9', message: { text: 'Nice' }, created: { time: 1765790000000 } }] },
      { connectionId: 'c', accountExternalId: '42', post: 'urn:li:share:1' });
    expect(li[0]).toMatchObject({ external_thread_id: 'urn:li:comment:(urn:li:share:1,5)', person_external_id: 'urn:li:person:9' });
    const x = parseComments('x', { data: [{ id: '2', text: '@co كم؟', author_id: '9', created_at: '2026-12-14T10:00:00.000Z', referenced_tweets: [{ type: 'replied_to', id: '1' }] }],
      includes: { users: [{ id: '9', name: 'Ali', username: 'ali' }] } }, { connectionId: 'c', accountExternalId: 'ACC', post: '1' });
    expect(x[0]).toMatchObject({ external_thread_id: '2', person_handle: '@ali' });
    const tt = parseComments('tiktok', { code: 0, data: { comments: [{ comment_id: 'T1', text: 'حلو', user_id: 'U', username: 'u', create_time: 1765790000, parent_comment_id: '0' }] } },
      { connectionId: 'c', accountExternalId: 'ACC', post: 'V' });
    expect(tt[0].items[0]).toMatchObject({ external_id: 'T1', parent_external_id: null, direction: 'in' });
  });

  it('the 24-hour window', () => {
    const now = Date.UTC(2026, 11, 15, 12);
    expect(insideMessagingWindow(new Date(now - 23 * 3600_000).toISOString(), now)).toBe(true);
    expect(insideMessagingWindow(new Date(now - 25 * 3600_000).toISOString(), now)).toBe(false);
    expect(insideMessagingWindow(null, now)).toBe(false);
  });
});

describe('the timer (app-mkt-eng-tick)', () => {
  it('is off in the code, and needs its switch and the bearer', () => {
    expect(marketingEngagementCapability.tickEnabled).toBe(false);
    expect(engagementTickOn({ APP_MKT_ENGAGEMENT_TICK_SECRET: 's' })).toBe(false);
    const on = { ...marketingEngagementCapability, tickEnabled: true };
    expect(engagementTickOn({ APP_MKT_ENGAGEMENT_TICK_SECRET: 's' }, on)).toBe(true);
    expect(engagementTickOn({}, on)).toBe(false);
    expect(engagementTickOn({ APP_MKT_ENGAGEMENT_TICK_SECRET: 's' }, { ...on, enabled: false })).toBe(false);
  });

  it('tells the timer when to call again', () => {
    expect(tickNote({ switchOn: false, polled: false, pollingOn: true, read: 'more' })).toEqual({ switch_on: false, synced: false, sync_on_seconds: 0, read_rest_seconds: 3600 });
    expect(tickNote({ switchOn: true, polled: true, pollingOn: true, read: 'more' })).toEqual({ switch_on: true, synced: true, sync_on_seconds: 3600, read_rest_seconds: 0 });
    expect(tickNote({ switchOn: true, polled: false, pollingOn: false, read: 'budget' }).read_rest_seconds).toBe(900);
    expect(tickNote({ switchOn: true, polled: false, pollingOn: false, read: 'failed' }).read_rest_seconds).toBe(300);
    expect(tickNote({ switchOn: true, polled: false, pollingOn: false, read: 'done' })).toEqual({ switch_on: true, synced: false, sync_on_seconds: 0, read_rest_seconds: 0 });
  });

  it('TikTok engagement is on only with a TikTok action and the environment flag', () => {
    expect(tiktokEngagementOn({ [ENGAGEMENT_PLATFORMS_ENV]: 'true' })).toBe(false);
    const on = { ...marketingEngagementCapability, platforms: { ...marketingEngagementCapability.platforms, tiktok: { reply: true } } };
    expect(tiktokEngagementOn({ [ENGAGEMENT_PLATFORMS_ENV]: 'true' }, on)).toBe(true);
    expect(tiktokEngagementOn({}, on)).toBe(false);
  });
});

describe('what counts as one of the timer\'s tries', () => {
  it('an answer counts, a paid but unusable answer counts, no answer only delays, a person never counts', () => {
    expect(countsAsTry(true, null)).toBe(true);
    expect(countsAsTry(true, new AnsweredUnusable('cut_off'))).toBe(true);
    expect(countsAsTry(true, new Error('ECONNRESET'))).toBe(false);
    expect(countsAsTry(false, null)).toBe(false);
    expect(countsAsTry(false, new AnsweredUnusable('refused'))).toBe(false);
  });
});

describe('the digest speaks of people only in general', () => {
  it('takes emails, handles and numbers out of the sample and tells the model not to quote or name anyone', () => {
    expect(scrub('كلموني على 0551234567 أو ٠٥٥١٢٣٤٥٦٧ أو a.b@x.com وتابعوا @reem.d')).toBe('كلموني على [number] أو [number] أو [email] وتابعوا [handle]');
    expect(scrub('السعر 950 ألف للدور الثاني')).toBe('السعر 950 ألف للدور الثاني');
    expect(scrub('السعر 12000000 ريال والتسليم 2026-12-15 وقطعة 1204')).toBe('السعر 12000000 ريال والتسليم 2026-12-15 وقطعة 1204');
    expect(scrub('جوالي ۰۵۵۱۲۳۴۵۶۷')).toBe('جوالي [number]');
    expect(scrub('الوحدات 1204 1205 1206 والتسليم 2026-12-15 2027-01-10')).toBe('الوحدات 1204 1205 1206 والتسليم 2026-12-15 2027-01-10');
    // A bare 9-digit amount starting with 5 is written exactly like a mobile without its 0: privacy first.
    expect(scrub('السعر 550000000 ريال')).toBe('السعر [number] ريال');
    // Never the tail of a longer number: the whole run goes, not a leftover prefix.
    expect(scrub('الصك 19551234567')).toBe('الصك [number]');
    expect(scrub('كلمني +966 55 123 4567 أو 0551234567')).toBe('كلمني [number] أو [number]');
    expect(scrub('رقم الطلب 12345678901')).toBe('رقم الطلب [number]');
    expect(scrub('الكويت 00965 9876 5432 والمكتب 011 456 7890')).toBe('الكويت [number] والمكتب [number]');
    expect(scrub('دبي +971 50 123 4567')).toBe('دبي [number]');
    expect(DIGEST_SYSTEM).toMatch(/Never quote anyone word for word/);
    const prompt = digestPrompt({ from: '2026-12-01', to: '2026-12-15', total: 1, read: 1, unread: 0, sentiment: { positive: 0, neutral: 1, negative: 0 }, topics: [],
      questions: 0, buying: 0, sample: [{ platform: 'instagram', sentiment: 'neutral', topics: [], body: 'رقمي +966 55 123 4567' }] } as never);
    expect(prompt).not.toMatch(/123/);
  });
});

describe('a webhook reply never names the thread\'s person', () => {
  it('only the top comment carries the person', () => {
    const body = { object: 'page', entry: [{ id: 'page-1', changes: [
      { field: 'feed', value: { item: 'comment', verb: 'add', comment_id: 'c2', parent_id: 'c1', post_id: 'post-1', message: 'وأنا كذلك', from: { id: 'b', name: 'B' }, created_time: 1 } },
      { field: 'feed', value: { item: 'comment', verb: 'add', comment_id: 'c1', post_id: 'post-1', message: 'كم السعر', from: { id: 'a', name: 'A' }, created_time: 1 } },
    ] }] };
    const out = parseMetaWebhook(body, () => 'conn-1');
    const reply = out.find((t) => t.items[0].external_id === 'c2')!;
    const top = out.find((t) => t.items[0].external_id === 'c1')!;
    expect([reply.person_external_id, reply.person_name, reply.items[0].author_external_id]).toEqual([null, null, 'b']);
    expect([top.person_external_id, top.person_name]).toEqual(['a', 'A']);
  });
});

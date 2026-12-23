// The hq-notify function's own logic: words, what a phone and an email get, answers by email, and who is believed.
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import {
  answerText, automatic, bareAddress, emailFor, htmlText, noticeWords, provenSender, pushPayload, receiveAnswer, REPLY_LINE, replyToken, safePlace, sendDue, signedByResend, summaryWords,
} from '../supabase/functions/hq-notify/core.mjs';
import { noticeText } from '../app/src/pages/hq/products/words.ts';

const TOKEN = 'a1'.repeat(24);
const settings = { from: 'HQ <hq@example.test>', origin: 'https://hq.example.test/', replyDomain: 'reply.example.test' };
const row = (extra = {}) => ({ id: 'n1', channel: 'email', kind: 'reply', place: '#/discussion/d1?m=m1', language: 'en', badge: 3, email: 'person@example.test', replyToken: TOKEN, data: { by: 'Sample', title: 'Maps', text: 'Which source?' }, ...extra });

describe('words', () => {
  it('are the same on the phone, in the email and in HQ', () => {
    const data = { by: 'Sample', title: 'Maps', line: 'A pin shows', lines: 3 };
    for (const kind of ['mention', 'reply', 'decide', 'agree', 'check', 'unblocked', 'postponed']) for (const language of ['ar', 'en']) for (const again of [false, true]) {
      const t = (ar, en) => (language === 'ar' ? ar : en);
      expect(noticeWords(kind, { ...data, again }, language), `${kind} ${language}`).toBe(noticeText({ kind, data: { ...data, again } }, t, language));
    }
  });
  it('count Arabic lines properly and name only what waits in the morning', () => {
    const said = (lines) => noticeWords('check', { title: 'x', lines }, 'ar');
    expect(said(1)).toContain('بند واحد'); expect(said(2)).toContain('بندان'); expect(said(5)).toContain('5 بنود'); expect(said(11)).toContain('11 بنداً');
    expect(summaryWords({ reply: 2, do: 0, check: 1, news: 0 }, 'en')).toBe('To answer: 2 · To check: 1');
  });
});

describe('what is sent', () => {
  it('opens only addresses inside HQ', () => {
    expect(safePlace('#/goal/1?tab=relations')).toBe('#/goal/1?tab=relations');
    for (const bad of ['https://evil.example', '//evil.example', '#/x"onclick', 'javascript:alert(1)', null]) expect(safePlace(bad)).toBe('#/turn');
    expect(pushPayload(row({ place: 'https://evil.example' }))).toMatchObject({ place: '#/turn', badge: 3, tag: 'n1' });
  });
  it('writes an email that can be answered, and escapes what people wrote', () => {
    const mail = emailFor(row({ data: { by: 'Sample', title: 'Maps\r\nBcc: x@evil.example', text: '<img src=x>' } }), settings);
    expect(mail.subject).not.toMatch(/[\r\n]/);
    expect(mail.reply_to).toBe(`reply-${TOKEN}@reply.example.test`);
    expect(mail.reply_to.split('@')[0].length).toBeLessThanOrEqual(64);
    expect(mail.html).toContain('&lt;img src=x&gt;'); expect(mail.html).not.toContain('<img');
    expect(mail.text).toContain('https://hq.example.test/#/discussion/d1?m=m1');
    expect(emailFor(row({ replyToken: null }), settings)).not.toHaveProperty('reply_to');
    expect(emailFor(row(), { ...settings, replyDomain: undefined }).text).not.toContain(REPLY_LINE);
  });
  it('records every result, forgets dead devices, and one failure never stops the rest', async () => {
    const done = vi.fn(async () => undefined);
    const devices = [{ endpoint: 'https://a.push' }, { endpoint: 'https://b.push' }, { endpoint: 'https://c.push' }];
    const push = async (device) => { if (device.endpoint.includes('//a')) return 'ok'; if (device.endpoint.includes('//b')) return 'gone'; throw new Error('down'); };
    const result = await sendDue({ settings, done, push, email: async () => { throw new Error('down'); }, claim: async () => [row(), row({ id: 'n2', channel: 'push', devices })] });
    expect(result).toEqual({ due: 2, sent: 1 });
    expect(done.mock.calls).toEqual([['n1', 'email', false, []], ['n2', 'push', true, ['https://b.push']]]);
  });
});

describe('answers by email', () => {
  it('keep only the person’s own words', () => {
    expect(answerText(`We agree.\n\nStart now.\n\nOn Tue, 22 Dec 2026 at 10:00, HQ <hq@example.test>\nwrote:\n> ${REPLY_LINE}\n> old`)).toBe('We agree.\n\nStart now.');
    expect(answerText(`موافقون\n\nفي الثلاثاء، 22 ديسمبر 2026 كتب HQ <hq@example.test>:\n> قديم`)).toBe('موافقون');
    expect(answerText(`Yes\n\nSent from my iPhone\n\n> ${REPLY_LINE}\n> old`)).toBe('Yes');
    expect(answerText('في المشروع ثلاث وحدات فقط.\nنبدأ بها.')).toBe('في المشروع ثلاث وحدات فقط.\nنبدأ بها.');
    expect(answerText('On the map we agree.\nThe rest later.')).toBe('On the map we agree.\nThe rest later.');
    expect(answerText(htmlText(`<style>p{}</style><p>Yes &amp; no</p><div>${REPLY_LINE}</div><p>old</p>`))).toBe('Yes & no');
  });
  it('find the mark only at our own domain', () => {
    expect(replyToken(['x@y.test', `reply-${TOKEN.toUpperCase()}@Reply.example.test`], 'reply.example.test')).toBe(TOKEN);
    expect(replyToken([`reply-${TOKEN}@other.test`], 'reply.example.test')).toBe(null);
    expect(replyToken([`reply-${TOKEN}@undefined`], undefined)).toBe(null);
    expect(bareAddress('Sample <Person@Example.test>')).toBe('person@example.test');
  });
  it('believe only a signed webhook, within five minutes', async () => {
    const secret = `whsec_${Buffer.from('a synthetic signing key').toString('base64')}`;
    const now = 1_800_000_000_000; const at = String(now / 1000);
    const sign = (body) => `v1,${createHmac('sha256', 'a synthetic signing key').update(`m1.${at}.${body}`).digest('base64')}`;
    const headers = (signature, time = at) => new Headers({ 'svix-id': 'm1', 'svix-timestamp': time, 'svix-signature': signature });
    expect(await signedByResend('{}', headers(`v1,AAAA ${sign('{}')}`), secret, now)).toBe(true);
    expect(await signedByResend('{"x":1}', headers(sign('{}')), secret, now)).toBe(false);
    expect(await signedByResend('{}', headers(sign('{}')), secret, now + 301_000)).toBe(false);
    expect(await signedByResend('{}', headers(sign('{}')), undefined, now)).toBe(false);
    expect(await signedByResend('{}', new Headers(), secret, now)).toBe(false);
  });
  it('are posted for a proven sender, refused quietly for anyone else, and explained when the text is refused', async () => {
    const event = { type: 'email.received', data: { email_id: 'e1', to: [`reply-${TOKEN}@reply.example.test`] } };
    const mail = { from: 'Sample <person@example.test>', text: 'We agree', headers: {}, authentication: { spf: 'pass', dkim: 'pass', dmarc: 'pass' } };
    const run = async (change = {}, code = null) => {
      const post = vi.fn(async () => code); const tell = vi.fn(async () => undefined);
      const result = await receiveAnswer(event, { replyDomain: 'reply.example.test', fetchEmail: async () => ({ ...mail, ...change }), post, tell });
      return { result, post, tell };
    };
    const good = await run();
    expect(good.result).toEqual({ posted: true });
    expect(good.post).toHaveBeenCalledWith(TOKEN, 'person@example.test', 'We agree', 'e1');
    for (const [change, why] of [[{ authentication: { spf: 'pass', dkim: 'pass', dmarc: 'fail' } }, 'sender_not_proven'], [{ authentication: null }, 'sender_not_proven'], [{ headers: { 'Auto-Submitted': 'auto-replied' } }, 'automatic'], [{ text: '> old' }, 'empty']]) {
      const refused = await run(change); expect(refused.result).toEqual({ ignored: why }); expect(refused.post).not.toHaveBeenCalled();
    }
    expect((await run({}, 'invalid_token')).tell).not.toHaveBeenCalled();
    expect((await run({}, 'looks_like_secret')).tell.mock.calls[0]).toEqual(['person@example.test', expect.stringContaining('a key or a password')]);
    expect(automatic({ 'auto-submitted': 'no' })).toBe(false); expect(provenSender({ dmarc: 'pass' })).toBe(true);
  });
});

describe('the phone’s side', () => {
  const source = readFileSync(new URL('../app/public/hq-sw.js', import.meta.url), 'utf8');
  function worker(pages = []) {
    const on = {}; const shown = []; const opened = []; const badges = [];
    const self = { addEventListener: (name, fn) => { on[name] = fn; }, skipWaiting() {}, navigator: { setAppBadge: async (n) => { badges.push(n); } },
      clients: { claim() {}, matchAll: async () => pages, openWindow: async (url) => { opened.push(url); } }, registration: { showNotification: async (title, options) => { shown.push({ title, ...options }); } } };
    vm.runInNewContext(source, { self, Number });
    const fire = async (name, event) => { let work; on[name]({ ...event, waitUntil: (p) => { work = p; } }); await work; };
    return { on, shown, opened, badges, fire };
  }
  it('always shows a notice, sets the number, and never touches page loading', async () => {
    const w = worker();
    expect(w.on.fetch).toBeUndefined();
    await w.fire('push', { data: { json: () => ({ title: 'T', body: 'B', place: 'https://evil.example', badge: 2, tag: 'n1', language: 'en' }) } });
    await w.fire('push', { data: { json: () => { throw new Error('bad'); } } });
    expect(w.shown).toHaveLength(2);
    expect(w.shown[0]).toMatchObject({ title: 'T', dir: 'ltr', data: { place: '#/turn' } });
    expect(w.badges).toEqual([2]);
  });
  it('opens the exact place, in the page already open when there is one', async () => {
    const notification = { close() {}, data: { place: '#/goal/g1' } };
    const cold = worker(); await cold.fire('notificationclick', { notification });
    expect(cold.opened).toEqual(['/?open=1#/goal/g1']);
    const page = { focus: vi.fn(async () => undefined), postMessage: vi.fn() };
    const warm = worker([page]); await warm.fire('notificationclick', { notification });
    expect(warm.opened).toEqual([]); expect(page.postMessage).toHaveBeenCalledWith({ type: 'hq-open', place: '#/goal/g1' });
  });
});

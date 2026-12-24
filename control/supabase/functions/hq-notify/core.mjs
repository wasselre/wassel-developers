// What Wassel HQ sends to phones and by email, and what it accepts back (docs/hq/products.md). Pure: no network, no
// database, so it is tested as it runs. The database decides who is told, when, and over which way (hq_notify_claim).

/** A number of lines: one, two, 3 to 10, more. */
function lines(n, language) {
  if (language === 'en') return `${n} ${n === 1 ? 'line' : 'lines'}`;
  if (n === 1) return 'بند واحد';
  if (n === 2) return 'بندان';
  return `${n} ${n % 100 >= 3 && n % 100 <= 10 ? 'بنود' : 'بنداً'}`;
}

/** One line that says what happened; the same words as the notices list in HQ (words.ts), held together by a test. */
export function noticeWords(kind, data = {}, language = 'ar') {
  const t = (ar, en) => (language === 'en' ? en : ar);
  const by = data.by ?? '';
  const name = data.title ?? '';
  const title = `«${language === 'en' ? name.replace(/^خطة العمل: /, 'Business plan: ').replace(/^الخطة التقنية: /, 'Technical plan: ') : name}»`;
  switch (kind) {
    case 'mention': return t(`${by} ذكرك في ${title}`, `${by} mentioned you in ${title}`);
    case 'reply': return t(`${by} ينتظر ردك في ${title}`, `${by} needs your answer in ${title}`);
    case 'decide': return t(`قرار ينتظرك: ${title}`, `A decision waits for you: ${title}`);
    case 'agree': return t(`خطة تنتظر موافقتك: ${title}`, `A plan waits for your agreement: ${title}`);
    case 'check': return data.again
      ? t(`تذكير: ${title} ما زال ينتظر فحصك`, `Reminder: ${title} still waits for your check`)
      : t(`${title} جاهز لتجربه: ${lines(data.lines ?? 1, 'ar')}`, `${title} is ready for you to try: ${lines(data.lines ?? 1, 'en')}`);
    case 'returned': return t(`لم يعمل بند في ${title}: ${data.line ?? ''}`, `A line does not work in ${title}: ${data.line ?? ''}`);
    case 'ready': return t(`جميع بنود ${title} تعمل، ويمكن إطلاقه`, `Every line of ${title} works; it can go live`);
    case 'unblocked': return t(`انتهى ما كنت تنتظره: ${title}`, `What you waited for is done: ${title}`);
    case 'postponed': return t(`تأجل ما تنتظره: ${title}`, `What you wait for is postponed: ${title}`);
    case 'summary': return t('ما ينتظرك اليوم', 'What waits for you today');
    default: return title;
  }
}

/** The morning summary's counts, only those with something in them. */
export function summaryWords(data = {}, language = 'ar') {
  const t = (ar, en) => (language === 'en' ? en : ar);
  return [
    data.reply > 0 && t(`للرد: ${data.reply}`, `To answer: ${data.reply}`),
    data.do > 0 && t(`للإنجاز: ${data.do}`, `To do: ${data.do}`),
    data.check > 0 && t(`للفحص: ${data.check}`, `To check: ${data.check}`),
    data.news > 0 && t(`جديد: ${data.news}`, `New: ${data.news}`),
  ].filter(Boolean).join(' · ');
}

const secondLine = (row) => (row.kind === 'summary' ? summaryWords(row.data, row.language) : row.data?.text || row.data?.goal || '');

/** What the phone gets. `place` is an address inside HQ only; the service worker checks it again. */
export function pushPayload(row) {
  return {
    title: noticeWords(row.kind, row.data, row.language),
    body: secondLine(row).slice(0, 300),
    place: safePlace(row.place), tag: row.id, badge: Math.max(0, Number(row.badge) || 0), language: row.language === 'en' ? 'en' : 'ar',
  };
}

export const safePlace = (place) => (/^#\/[A-Za-z0-9/?=&_.-]*$/.test(place ?? '') ? place : '#/turn');

const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const oneLine = (text) => String(text).replace(/[\r\n]+/g, ' ').trim();

/** The line an answer is written above. Everything from it down is ours, not the person's. */
export const REPLY_LINE = '-- ↑ wassel-hq ↑ --';
const TOKEN = /^[0-9a-f]{48}$/;

/** The email for one notice; it can be answered when it came from a discussion and a receiving domain is set. */
export function emailFor(row, { from, origin, replyDomain } = {}) {
  const ar = row.language !== 'en';
  const subject = oneLine(noticeWords(row.kind, row.data, row.language)).slice(0, 200);
  const body = secondLine(row);
  const link = `${origin.replace(/\/+$/, '')}/${safePlace(row.place)}`;
  const answer = Boolean(replyDomain && TOKEN.test(row.replyToken ?? ''));
  const how = answer ? (ar ? 'رد على هذه الرسالة ليُنشر ردك في النقاش باسمك. المرفقات تُضاف من المقر.' : 'Answer this email and your answer is posted in the discussion under your name. Add attachments in HQ.') : '';
  const open = ar ? 'افتحه في مقر وصل' : 'Open it in Wassel HQ';
  const text = [answer ? REPLY_LINE : '', subject, body, `${open}: ${link}`, how].filter(Boolean).join('\n\n');
  const html = `<div dir="${ar ? 'rtl' : 'ltr'}" lang="${ar ? 'ar' : 'en'}" style="font-family:Tajawal,Tahoma,Arial,sans-serif;font-size:16px;line-height:1.7;color:#2b2118;text-align:${ar ? 'right' : 'left'}">`
    + (answer ? `<p style="color:#8a7a6a;font-size:12px" dir="ltr">${REPLY_LINE}</p>` : '')
    + `<p style="font-weight:700">${escapeHtml(subject)}</p>${body ? `<p style="white-space:pre-line">${escapeHtml(body)}</p>` : ''}`
    + `<p><a href="${escapeHtml(link)}" style="display:inline-block;padding:10px 18px;border-radius:10px;background:#6B4226;color:#ffffff;text-decoration:none">${open}</a></p>`
    + (how ? `<p style="color:#6b5d50;font-size:14px">${how}</p>` : '') + '</div>';
  return { from, to: [row.email], subject, text, html, ...(answer ? { reply_to: `reply-${row.replyToken}@${replyDomain}` } : {}) };
}

/** The one-time mark in the address an answer was sent to. */
export function replyToken(addresses, replyDomain) {
  for (const address of Array.isArray(addresses) ? addresses : []) {
    const m = /^<?reply-([0-9a-f]{48})@([^>\s]+)>?$/i.exec(String(address).trim());
    if (m && m[2].toLowerCase() === String(replyDomain ?? '').toLowerCase()) return m[1].toLowerCase();
  }
  return null;
}

export const bareAddress = (from) => (/<([^<>\s]+@[^<>\s]+)>\s*$/.exec(from ?? '')?.[1] ?? String(from ?? '')).trim().toLowerCase();

// "On … wrote:" and its Arabic forms, Outlook's header block, and a line of our own.
const QUOTE_STARTS = [
  /^-- ↑ wassel-hq ↑ --$/, /^On .{5,200} wrote:$/i, /^(?:في|بتاريخ|يوم) .{5,200}(?:كتب|كتبت)[^\n]{0,120}[:：]$/, /^-{2,}\s*(?:Original Message|Forwarded message|الرسالة الأصلية)/i,
  /^_{10,}$/, /^(?:From|من): .+@.+/i,
];
const clean = (line) => line.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim();

/** The person's own words: what stands above the quoted email, without a phone's signature. */
export function answerText(text) {
  const all = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  let end = all.length;
  for (let i = 0; i < all.length; i += 1) {
    const line = clean(all[i]).replace(/^(?:>\s?)+/, '');
    // Mail programs wrap "On … wrote:" over two lines.
    const two = `${line} ${clean(all[i + 1] ?? '').replace(/^(?:>\s?)+/, '')}`.trim();
    if (QUOTE_STARTS.some((p) => p.test(line)) || (/^(?:On|في|بتاريخ|يوم) /i.test(line) && QUOTE_STARTS.slice(1, 3).some((p) => p.test(two)))) { end = i; break; }
  }
  const mine = all.slice(0, end);
  while (mine.length && (clean(mine.at(-1)) === '' || /^>/.test(clean(mine.at(-1))))) mine.pop();
  if (mine.length && /^(?:Sent from my .{2,40}|أُ?رسلت من .{2,40})$/i.test(clean(mine.at(-1)))) mine.pop();
  if (mine.length && clean(mine.at(-1)) === '--') mine.pop();
  return mine.join('\n').trim().slice(0, 20_000);
}

/** Plain words of an email that came as HTML only. */
export function htmlText(html) {
  return String(html ?? '').replace(/<(style|script|head)\b[\s\S]*?<\/\1>/gi, '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|tr|h[1-6]|blockquote)>/gi, '\n').replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/\n{3,}/g, '\n\n');
}

/** An out-of-office or list answer is never posted. */
export function automatic(headers = {}) {
  const h = Object.fromEntries(Object.entries(headers ?? {}).map(([k, v]) => [k.toLowerCase(), String(v).toLowerCase()]));
  return (h['auto-submitted'] !== undefined && h['auto-submitted'] !== 'no') || /bulk|auto_reply|junk|list/.test(h.precedence ?? '') || h['x-autoreply'] !== undefined;
}

/** The mail server's own finding that the address was not forged: only DMARC ties the signature to the From address. */
export const provenSender = (authentication) => authentication?.dmarc === 'pass';

/** Resend signs its webhooks the Svix way: HMAC-SHA256 of "id.timestamp.body", within five minutes. */
export async function signedByResend(body, headers, secret, now = Date.now()) {
  const id = headers.get('svix-id'); const at = headers.get('svix-timestamp'); const given = headers.get('svix-signature');
  if (!secret || !id || !at || !given || !/^\d{1,12}$/.test(at) || Math.abs(now / 1000 - Number(at)) > 300) return false;
  let raw;
  try { raw = Uint8Array.from(atob(secret.replace(/^whsec_/, '')), (c) => c.charCodeAt(0)); } catch { return false; }
  const key = await crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  for (const part of given.split(' ')) {
    const [kind, value] = part.split(',', 2);
    if (kind !== 'v1' || !value) continue;
    let signature;
    try { signature = Uint8Array.from(atob(value), (c) => c.charCodeAt(0)); } catch { continue; }
    if (await crypto.subtle.verify('HMAC', key, signature, new TextEncoder().encode(`${id}.${at}.${body}`))) return true;
  }
  return false;
}

/**
 * Send what is due. `claim()` answers the database's rows, `push(device, payload)` answers 'ok', 'gone' or 'failed',
 * `email(message)` answers true or false, `done(id, channel, ok, gone)` records it. One failed send never stops the rest.
 */
export async function sendDue({ claim, push, email, done, settings }) {
  const rows = (await claim()) ?? [];
  let sent = 0;
  for (const row of rows) {
    let ok = false; const gone = [];
    try {
      if (row.channel === 'push') {
        const payload = pushPayload(row);
        const results = await Promise.all((row.devices ?? []).map(async (device) => [device, await push(device, payload).catch(() => 'failed')]));
        for (const [device, result] of results) { if (result === 'ok') ok = true; if (result === 'gone') gone.push(device.endpoint); }
      } else if (row.email && settings.from && settings.origin) {
        ok = await email(emailFor(row, settings)).catch(() => false);
      }
    } catch { ok = false; }
    await done(row.id, row.channel, ok, gone);
    if (ok) sent += 1;
  }
  return { due: rows.length, sent };
}

/** Why an answer by email was not posted, told to its writer. */
export const REFUSED = {
  looks_like_secret: 'لم يُنشر ردك لأن فيه مفتاحاً أو كلمة مرور. احذفها ثم أرسل من جديد.\n\nYour answer was not posted: it holds a key or a password. Remove it and send again.',
  other: 'لم يُنشر ردك. افتح النقاش في مقر وصل واكتبه هناك.\n\nYour answer was not posted. Open the discussion in Wassel HQ and write it there.',
};

/**
 * An answer by email: only to an address we made, from a proven sender, never an automatic one, and the database checks
 * that the mark belongs to that person. `fetchEmail(id)` reads the email itself (the webhook carries only its envelope).
 */
export async function receiveAnswer(event, { fetchEmail, post, tell, replyDomain }) {
  if (event?.type !== 'email.received' || typeof event.data?.email_id !== 'string') return { ignored: 'not_an_email' };
  const token = replyToken([...(event.data.received_for ?? []), ...(event.data.to ?? [])], replyDomain);
  if (!token) return { ignored: 'no_mark' };
  const mail = await fetchEmail(event.data.email_id);
  if (automatic(mail.headers)) return { ignored: 'automatic' };
  if (!provenSender(mail.authentication)) return { ignored: 'sender_not_proven' };
  const from = bareAddress(mail.from);
  const text = answerText(mail.text || htmlText(mail.html));
  if (!text) return { ignored: 'empty' };
  const code = await post(token, from, text, event.data.email_id);
  if (!code) return { posted: true };
  // Nothing is said to someone whose mark or address does not match.
  if (code !== 'invalid_token') await tell(from, REFUSED[code] ?? REFUSED.other);
  return { ignored: code };
}

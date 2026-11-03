/**
 * The owners' area on the company's site (20261102900300_website_owners.sql): sign-in by
 * a one-time code to the owner's mobile, then their homes, payments, documents,
 * construction updates and requests. Codes and sessions are kept only as keyed hashes;
 * the session is an HttpOnly cookie on the company's own domain. Pages are never cached.
 */
import { dayDate, labelOf, price } from './format.js';
import { esc } from './html.js';
import { leadError, t, type StringKey } from './i18n.js';
import { icon } from './icons.js';
import { companyName, contactButtons, img, link, pick, pickAny, renderDocument, type PageContext } from './layout.js';
import type { OwnerSection } from './routes.js';
import { progressBar, unitTitle } from './sections.js';
import type { Bilingual, Label, Place, Unit } from './types.js';

export const OWNER_COOKIE = 'site_owner';
const encoder = new TextEncoder();

async function sha(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}
export const codeHash = (secret: string, code: string) => sha(`site-owner-code:v1:${secret}:${code}`);
export const tokenHash = (secret: string, token: string) => sha(`site-owner-session:v1:${secret}:${token}`);

/** Six random digits. */
export function newOwnerCode(): string {
  const n = crypto.getRandomValues(new Uint32Array(1))[0]! % 1_000_000;
  return String(n).padStart(6, '0');
}
/** 32 random bytes as hex: the session cookie. */
export function newOwnerToken(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function ownerCookie(token: string | null): string {
  return token
    ? `${OWNER_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${30 * 24 * 3600}`
    : `${OWNER_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

export function codeText(company: string, code: string): string {
  return `رمز الدخول إلى منطقة الملاك${company ? ` في ${company}` : ''}: ${code}\nصالح لمدة 10 دقائق. لا تشاركه مع أحد.`;
}

// ---------------------------------------------------------------- what the database answers
export interface OwnerPayment { id: string; label: Bilingual; kind: string; due: string; amount: number; paid: number; state: 'paid' | 'due' | 'overdue' | 'upcoming' | 'waived' }
export interface OwnerHome {
  reservation_id: string;
  status: 'reserved' | 'sold';
  unit?: Omit<Unit, 'state'>;
  project: { id?: string; name: Bilingual; slug?: string; cover?: string; place?: Place; progress?: number; construction?: Label; handover?: string };
  handover?: { planned?: string; done?: string };
  deal_value?: number;
  payments?: OwnerPayment[];
}
export interface OwnerData {
  name: string;
  homes: OwnerHome[];
  documents: Array<{ id: string; name: string; kind: 'reservation' | 'handover' | 'receipt'; mime: string; bytes?: number; at?: string }>;
  updates: Array<{ project_id: string; items: Array<{ date?: string; title?: Bilingual; text?: Bilingual; images?: string[] }> }>;
  requests: Array<{ id: string; category: string; message: string; status: string; reply?: string; created_at: string }>;
  parts: { payments: boolean; documents: boolean; progress: boolean; requests: boolean };
  welcome: Bilingual;
}

// ---------------------------------------------------------------- pages
function frame(ctx: PageContext, inner: string, section: OwnerSection, data: OwnerData | null): string {
  const { lang } = ctx;
  const tabs = data ? `<nav class="otabs" aria-label="${esc(t(lang, 'ownersTitle'))}">${([
    ['home', 'ownersHomes'], ...(data.parts.payments ? [['unit', 'ownersPayments']] : []), ...(data.parts.documents ? [['documents', 'ownersDocuments']] : []),
    ...(data.parts.requests ? [['requests', 'ownersRequests']] : []),
  ] as Array<[OwnerSection, StringKey]>).map(([s, k]) => `<a href="${esc(link(ctx, { kind: 'owners', section: s }))}"${s === section ? ' aria-current="page"' : ''}>${esc(t(lang, k))}</a>`).join('')}
<form method="post" action="/api/site" data-owner-signout><input type="hidden" name="action" value="owner_signout"><button type="submit" class="btn btn-secondary">${esc(t(lang, 'ownersSignOut'))}</button></form></nav>` : '';
  ctx.h1 = true;
  return renderDocument(ctx, {
    title: `${t(lang, 'ownersTitle')} | ${companyName(ctx)}`, description: t(lang, 'ownersIntro'), target: { kind: 'owners', section }, noindex: true,
    body: `<div class="wrap sec owners"><h1>${esc(data ? t(lang, 'ownersWelcome', { name: data.name || '' }) : t(lang, 'ownersTitle'))}</h1>${tabs}${inner}</div>`, meta: { page: 'owners' },
  });
}

export function ownersSignIn(ctx: PageContext, error?: string): string {
  const { lang } = ctx;
  const inner = `<p class="lead">${esc(t(lang, 'ownersIntro'))}</p><div class="panel narrow">
<form class="ownerf" data-owner-start method="post" action="/api/site"><input type="hidden" name="action" value="owner_start">
<label class="field">${esc(t(lang, 'ownersPhone'))}<input name="phone" type="tel" inputmode="tel" autocomplete="tel" dir="ltr" required maxlength="20" placeholder="05XXXXXXXX"></label>
<button class="btn btn-primary btn-wide" type="submit">${esc(t(lang, 'ownersSendCode'))}</button></form>
<form class="ownerf" data-owner-verify method="post" action="/api/site" hidden><input type="hidden" name="action" value="owner_verify"><input type="hidden" name="phone" value="">
<p class="msg msg-ok" role="status">${esc(t(lang, 'ownersCodeSent'))}</p>
<label class="field">${esc(t(lang, 'ownersCode'))}<input name="code" inputmode="numeric" autocomplete="one-time-code" dir="ltr" required pattern="[0-9]{6}" maxlength="6"></label>
<button class="btn btn-primary btn-wide" type="submit">${esc(t(lang, 'ownersVerify'))}</button></form>
<p class="msg msg-err" role="alert"${error ? '' : ' hidden'} data-owner-error>${error ? esc(leadError(lang, error)) : ''}</p>
</div>${contactButtons(ctx, t(lang, 'ownersTitle'))}`;
  return frame(ctx, inner, 'home', null);
}

const PAY_STATE: Record<OwnerPayment['state'], StringKey> = { paid: 'payPaid', due: 'payDue', overdue: 'payOverdue', upcoming: 'payUpcoming', waived: 'payWaived' };
const REQ_STATE: Record<string, StringKey> = { open: 'reqOpen', in_progress: 'reqInProgress', done: 'reqDone', cancelled: 'reqCancelled' };
const CATEGORY: Record<string, StringKey> = { maintenance: 'catMaintenance', snag: 'catSnag', question: 'catQuestion', documents: 'catDocuments', other: 'catOther' };
const DOC_KIND: Record<string, StringKey> = { reservation: 'docReservation', handover: 'docHandover', receipt: 'docReceipt' };

function homeCard(ctx: PageContext, h: OwnerHome): string {
  const { lang } = ctx;
  const unit = h.unit ? unitTitle(ctx, { ...h.unit, state: 'reserved' } as Unit) : '';
  const name = pickAny(ctx, h.project.name);
  const next = (h.payments ?? []).find((p) => p.state === 'overdue' || p.state === 'due' || p.state === 'upcoming');
  return `<article class="panel ohome">${img(ctx, h.project.cover, { alt: name, small: true, sizes: '(max-width: 700px) 100vw, 480px' })}
<div class="row"><h2>${esc(unit || name)}</h2><span class="badge ${h.status === 'sold' ? 's-sold' : 's-reserved'}">${esc(t(lang, h.status === 'sold' ? 'ownersSold' : 'ownersReserved'))}</span></div>
<p class="muted">${esc(name)}${h.project.slug ? ` · <a href="${esc(link(ctx, { kind: 'project', slug: h.project.slug }))}">${esc(t(lang, 'viewProject'))}</a>` : ''}</p>
${h.project.progress != null ? progressBar(ctx, h.project.progress) : ''}
<dl class="dl">${h.handover?.done ? `<div><dt>${esc(t(lang, 'ownersHandedOver'))}</dt><dd>${esc(dayDate(lang, h.handover.done))}</dd></div>` : h.handover?.planned || h.project.handover ? `<div><dt>${esc(t(lang, 'ownersPlanned'))}</dt><dd>${esc(dayDate(lang, (h.handover?.planned ?? h.project.handover)!))}</dd></div>` : ''}
${h.project.construction ? `<div><dt>${esc(t(lang, 'construction'))}</dt><dd>${esc(labelOf(lang, h.project.construction))}</dd></div>` : ''}
${next ? `<div><dt>${esc(t(lang, 'dueOn'))} ${esc(dayDate(lang, next.due))}</dt><dd>${esc(price(lang, Math.max(0, next.amount - next.paid)))} <span class="badge s-${next.state === 'overdue' ? 'sold' : 'on_hold'}">${esc(t(lang, PAY_STATE[next.state]))}</span></dd></div>` : ''}</dl></article>`;
}

function paymentsTable(ctx: PageContext, h: OwnerHome): string {
  const { lang } = ctx;
  const list = h.payments ?? [];
  if (!list.length) return '';
  const paid = list.reduce((s, p) => s + Number(p.paid || 0), 0);
  const total = Number(h.deal_value ?? list.reduce((s, p) => s + Number(p.amount), 0));
  return `<section class="panel"><h2>${esc(pickAny(ctx, h.project.name))}${h.unit ? ` — ${esc(unitTitle(ctx, { ...h.unit, state: 'reserved' } as Unit))}` : ''}</h2>
<div class="keyfacts"><div class="kf"><b>${esc(price(lang, total))}</b><span>${esc(t(lang, 'ownersDealValue'))}</span></div><div class="kf"><b>${esc(price(lang, paid))}</b><span>${esc(t(lang, 'ownersPaidTotal'))}</span></div><div class="kf"><b>${esc(price(lang, Math.max(0, total - paid)))}</b><span>${esc(t(lang, 'ownersLeft'))}</span></div></div>
<div class="tscroll"><table class="utable"><thead><tr><th>${esc(t(lang, 'payStage'))}</th><th>${esc(t(lang, 'dueOn'))}</th><th>${esc(t(lang, 'payAmount'))}</th><th>${esc(t(lang, 'ownersPaidTotal'))}</th><th>${esc(t(lang, 'status'))}</th></tr></thead>
<tbody>${list.map((p) => `<tr><td>${esc(pickAny(ctx, p.label))}</td><td>${esc(dayDate(lang, p.due))}</td><td>${esc(price(lang, Number(p.amount)))}</td><td>${esc(price(lang, Number(p.paid)))}</td><td><span class="badge s-${p.state === 'paid' || p.state === 'waived' ? 'available' : p.state === 'overdue' ? 'sold' : 'on_hold'}">${esc(t(lang, PAY_STATE[p.state]))}</span></td></tr>`).join('')}</tbody></table></div></section>`;
}

export function ownersHome(ctx: PageContext, data: OwnerData, section: OwnerSection, notice?: string): string {
  const { lang } = ctx;
  let inner = '';
  if (!data.homes.length) inner = `<p class="empty">${esc(t(lang, 'ownersNoHomes'))}</p>${contactButtons(ctx, t(lang, 'ownersTitle'))}`;
  else if (section === 'unit' && data.parts.payments) inner = data.homes.map((h) => paymentsTable(ctx, h)).join('') || `<p class="empty">${esc(t(lang, 'ownersNoDocuments'))}</p>`;
  else if (section === 'documents' && data.parts.documents) {
    inner = data.documents.length
      ? `<ul class="docs">${data.documents.map((d) => `<li><a class="doc" href="${esc(`${link(ctx, { kind: 'owners', section: 'documents' })}?file=${d.id}`)}" target="_blank" rel="noopener">${icon('download', 20)}<span>${esc(t(lang, DOC_KIND[d.kind] ?? 'download'))}</span><small>${esc(d.at ? dayDate(lang, d.at.slice(0, 10)) : d.name)}</small></a></li>`).join('')}</ul>`
      : `<p class="empty">${esc(t(lang, 'ownersNoDocuments'))}</p>`;
  } else if (section === 'requests' && data.parts.requests) {
    const form = `<form class="ownerf panel" data-owner-request method="post" action="/api/site"><input type="hidden" name="action" value="owner_request"><h2>${esc(t(lang, 'ownersNewRequest'))}</h2>
${data.homes.length > 1 ? `<label class="field">${esc(t(lang, 'unit'))}<select name="reservation_id">${data.homes.map((h) => `<option value="${esc(h.reservation_id)}">${esc(`${pickAny(ctx, h.project.name)}${h.unit ? ` — ${unitTitle(ctx, { ...h.unit, state: 'reserved' } as Unit)}` : ''}`)}</option>`).join('')}</select></label>` : `<input type="hidden" name="reservation_id" value="${esc(data.homes[0]!.reservation_id)}">`}
<fieldset class="kinds"><legend class="sr">${esc(t(lang, 'type'))}</legend>${Object.entries(CATEGORY).map(([k, key], i) => `<label><input type="radio" name="category" value="${k}"${i === 0 ? ' checked' : ''}><span>${esc(t(lang, key))}</span></label>`).join('')}</fieldset>
<label class="field">${esc(t(lang, 'ownersRequestText'))}<textarea name="message" required minlength="5" maxlength="2000" rows="4"></textarea></label>
<p class="msg msg-ok" role="status"${notice === 'sent' ? '' : ' hidden'}>${esc(t(lang, 'ownersRequestSent'))}</p><p class="msg msg-err" role="alert" hidden></p>
<button class="btn btn-primary" type="submit">${esc(t(lang, 'send'))}</button></form>`;
    const list = data.requests.map((r) => `<li class="panel oreq"><div class="row"><b>${esc(t(lang, CATEGORY[r.category] ?? 'catOther'))}</b><span class="badge">${esc(t(lang, REQ_STATE[r.status] ?? 'reqOpen'))}</span></div><p>${esc(r.message)}</p>
<small class="muted">${esc(dayDate(lang, r.created_at.slice(0, 10)))}</small>${r.reply ? `<div class="reply"><b>${esc(t(lang, 'ownersReply'))}</b><p>${esc(r.reply)}</p></div>` : ''}</li>`).join('');
    inner = `${form}${list ? `<ul class="oreqs">${list}</ul>` : ''}`;
  } else {
    const welcome = pick(ctx, data.welcome);
    const updates = data.parts.progress ? data.updates.flatMap((u) => u.items).filter((it) => pick(ctx, it.title) || pick(ctx, it.text)).slice(0, 6) : [];
    inner = `${welcome ? `<p class="lead">${esc(welcome)}</p>` : ''}<div class="grid ohomes">${data.homes.map((h) => homeCard(ctx, h)).join('')}</div>
${updates.length ? `<section class="panel"><h2>${esc(t(lang, 'ownersUpdates'))}</h2><ol class="tl">${updates.map((it) => `<li><span class="tl-dot"></span>${it.date ? `<time>${esc(dayDate(lang, it.date))}</time>` : ''}${pick(ctx, it.title) ? `<h3>${esc(pick(ctx, it.title))}</h3>` : ''}${pick(ctx, it.text) ? `<p>${esc(pick(ctx, it.text))}</p>` : ''}${(it.images ?? []).slice(0, 3).map((x) => img(ctx, x, { alt: '', small: true, sizes: '320px' })).join('')}</li>`).join('')}</ol></section>` : ''}`;
  }
  return frame(ctx, inner, section, data);
}

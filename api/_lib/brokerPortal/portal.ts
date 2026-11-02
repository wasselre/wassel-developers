/**
 * The broker portal's server side (docs/sales/broker-portal.md): the two public routes
 * api/broker-portal.ts and api/broker-portal-send.ts call into here.
 *
 * The secret link is the only credential. It is hashed here and every step goes through
 * app_broker_portal_public (service role only), which checks the link, the broker and the
 * mandates and decides what leaves. This module only reshapes those answers for the page
 * (src/pages/BrokerPortal/lib/api.ts) and swaps each file for an address on our own route,
 * so files open one at a time (api/_lib/publicFiles.ts). Anything that does not open answers
 * the same 404.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { jsonError, jsonOk } from '../auth.js';
import { loadCompanyProfile } from '../companyProfile.js';
import { companyDisplayName, EMPTY_COMPANY_PROFILE, type PublicCompanyProfile } from '../../../src/lib/companyProfile/format.js';
import { BROKER_TOKEN_RE, brokerPortalCapability } from '../../../src/lib/isolation/brokerPortal.js';
import { newTrackedToken } from '../../../src/lib/isolation/trackedLink.js';
import { linksBlock, type LinkSection } from '../../../src/lib/trackedLinks/text.js';
import { fileAddress, fileNotAvailable, openStoredFile, sha256Hex, UUID_RE, variantOf, type FileVariant } from '../publicFiles.js';

export type PortalDb = Pick<SupabaseClient, 'rpc' | 'storage'>;
type Json = Record<string, unknown>;

export const NOT_AVAILABLE = 'link not available';
/** The page reads again after this; its file addresses never expire. */
const STALE_SECONDS = 5 * 60 * 60;
const ROUTE = '/api/broker-portal';

/** A refusal from the database ("code: words", SQLSTATE WS4xx) as the broker should see it. */
export class PortalRefusal extends Error {
  constructor(public status: number, message: string, public code: string) { super(message); }
}

export async function portalCall(db: PortalDb, token: string, action: string, p: Json = {}): Promise<Json> {
  const { data, error } = await db.rpc('app_broker_portal_public', { p_action: action, p: { token_hash: await sha256Hex(token), ...p } });
  if (error) {
    const code = (error as { code?: string }).code ?? '';
    const reason = /^([a-z_]+):/.exec(error.message)?.[1] ?? 'refused';
    const words = error.message.replace(/^[a-z_]+:\s*/, '');
    if (code === 'WS422') throw new PortalRefusal(422, words, reason);
    if (code === 'WS429') throw new PortalRefusal(429, words, reason);
    throw new Error(`portal step failed: ${error.message}`);
  }
  return (data ?? {}) as Json;
}

const gone = (out: Json) => out.state === 'gone';
const expiresAt = () => new Date(Date.now() + STALE_SECONDS * 1000).toISOString();
const address = (token: string, id: unknown, variant: FileVariant) => (typeof id === 'string' ? fileAddress(ROUTE, token, id, variant) : null);

/** The company's name on the page; the page still opens when the profile cannot be read. */
async function company(db: PortalDb): Promise<PublicCompanyProfile> {
  try {
    return await loadCompanyProfile(db);
  } catch (e) {
    console.error('[broker-portal] company profile unavailable, the page shows no name:', (e as Error).message);
    return EMPTY_COMPANY_PROFILE;
  }
}

function card(token: string, c: Json): Json {
  const cover = c.cover as { id?: string } | null;
  return { ...c, cover: address(token, cover?.id, 'cover') };
}

function file(token: string, f: Json): Json {
  return { ...f, url: address(token, f.id, 'full'), thumb: f.kind === 'image' ? address(token, f.id, 'thumb') : null, download: address(token, f.id, 'download') };
}

async function overview(db: PortalDb, token: string): Promise<Response> {
  const out = await portalCall(db, token, 'overview');
  if (gone(out)) return jsonError(404, NOT_AVAILABLE);
  const profile = await company(db);
  return jsonOk({
    portal: { title_ar: companyDisplayName(profile, 'ar') || null, title_en: companyDisplayName(profile, 'en') || null },
    developer: { name: companyDisplayName(profile, 'ar'), phone: profile.support_phone || null, website: profile.website || null },
    broker: out.broker,
    link: out.link,
    projects: ((out.projects as Json[] | undefined) ?? []).map((c) => card(token, c)),
    can_send: brokerPortalCapability.sending,
    expires_at: expiresAt(),
  });
}

async function project(db: PortalDb, token: string, projectId: string): Promise<Response> {
  const out = await portalCall(db, token, 'project', { project_id: projectId });
  if (gone(out)) return jsonError(404, NOT_AVAILABLE);
  return jsonOk({
    project: card(token, out.project as Json),
    units: out.units ?? [],
    files: ((out.files as Json[] | undefined) ?? []).map((f) => file(token, f)),
    hosted_videos: [],
    expires_at: expiresAt(),
  });
}

async function library(db: PortalDb, token: string): Promise<Response> {
  const out = await portalCall(db, token, 'library');
  if (gone(out)) return jsonError(404, NOT_AVAILABLE);
  return jsonOk({ projects: out.projects ?? [], files: out.files ?? [], hosted_videos: [] });
}

/** Addresses for up to 60 library files; only those the broker may open come back. */
async function sign(db: PortalDb, token: string, raw: unknown): Promise<Response> {
  if (!Array.isArray(raw)) return jsonError(400, 'fileIds (array) is required');
  const ids = [...new Set(raw.filter((x): x is string => typeof x === 'string' && UUID_RE.test(x)))].slice(0, 60);
  if (!ids.length) return jsonOk({ urls: {} });
  const out = await portalCall(db, token, 'allowed', { file_ids: ids });
  if (gone(out)) return jsonError(404, NOT_AVAILABLE);
  const allowed = (out.file_ids as string[] | undefined) ?? [];
  return jsonOk({
    urls: Object.fromEntries(allowed.map((id) => [id, { url: address(token, id, 'full'), thumb: address(token, id, 'thumb'), download: address(token, id, 'download') }])),
    expires_at: expiresAt(),
  });
}

/** GET ?t=<token>&f=<file id>&v=<variant>: one file, asked of the database at this moment. */
export async function openFile(db: PortalDb, url: URL): Promise<Response> {
  const token = url.searchParams.get('t') ?? '';
  const id = url.searchParams.get('f') ?? '';
  if (!BROKER_TOKEN_RE.test(token) || !UUID_RE.test(id)) return fileNotAvailable();
  const variant = variantOf(url.searchParams.get('v'));
  const out = await portalCall(db, token, 'file', { file_id: id, variant });
  if (gone(out) || typeof out.bucket !== 'string' || typeof out.path !== 'string') return fileNotAvailable();
  return openStoredFile(db.storage, { bucket: out.bucket, path: out.path, name: out.name as string | null, kind: out.kind as string | null }, variant);
}

/** POST {token, action, projectId?, fileIds?}: the page's reads. */
export async function portalRead(db: PortalDb, body: Json): Promise<Response> {
  const token = typeof body.token === 'string' ? body.token.trim() : '';
  if (!BROKER_TOKEN_RE.test(token)) return jsonError(404, NOT_AVAILABLE);
  if (body.action === 'library') return library(db, token);
  if (body.action === 'sign') return sign(db, token, body.fileIds);
  if (body.action === 'project') {
    const id = typeof body.projectId === 'string' ? body.projectId : '';
    if (!UUID_RE.test(id)) return jsonError(400, 'projectId is required');
    return project(db, token, id);
  }
  return overview(db, token);
}

// ── What the broker sends themselves ───────────────────────────────────────

interface Bi { ar: string; en: string }
const bi = (v: unknown, lang: 'ar' | 'en'): string | null => {
  const o = v && typeof v === 'object' ? (v as Partial<Bi>) : null;
  return (o?.[lang] ?? o?.ar ?? null) || null;
};
const money = (n: unknown, lang: 'ar' | 'en'): string | null => {
  const v = typeof n === 'number' ? n : Number(n);
  if (!Number.isFinite(v) || v <= 0) return null;
  return `${new Intl.NumberFormat(lang === 'ar' ? 'ar-SA' : 'en-US', { maximumFractionDigits: 0 }).format(v)} ${lang === 'ar' ? 'ريال' : 'SAR'}`;
};

/** The broker's own project message: the project's facts the mandate allows, then its tracked links. */
export function brokerMessage(p: Json, urls: Partial<Record<LinkSection, string>>, lang: 'ar' | 'en'): string {
  const loc = (p.location ?? {}) as Json;
  const place = [bi(loc.district, lang), bi(loc.city, lang)].filter(Boolean).join(lang === 'ar' ? '، ' : ', ');
  const types = ((p.unit_types as unknown[] | undefined) ?? []).map((t) => bi(t, lang)).filter(Boolean).join(lang === 'ar' ? '، ' : ', ');
  const range = (p.available_price_range ?? null) as { min?: unknown } | null;
  const from = money(range?.min, lang);
  const lines = [
    String(p.name ?? ''),
    place ? `📍 ${place}` : null,
    types ? `🏠 ${types}` : null,
    from ? (lang === 'ar' ? `💰 تبدأ الأسعار من ${from}` : `💰 Prices from ${from}`) : null,
    typeof p.handover_date === 'string' ? (lang === 'ar' ? `🗓️ التسليم: ${p.handover_date}` : `🗓️ Handover: ${p.handover_date}`) : null,
  ].filter((x): x is string => !!x);
  const block = linksBlock(urls, lang);
  return block ? `${lines.join('\n')}\n\n${block}` : lines.join('\n');
}

/** POST {token, action: message | unit-link | send | register, …}: what the broker does. */
export async function portalSend(db: PortalDb, body: Json, origin: string): Promise<Response> {
  const token = typeof body.token === 'string' ? body.token.trim() : '';
  if (!BROKER_TOKEN_RE.test(token)) return jsonError(404, NOT_AVAILABLE);
  const projectId = typeof body.projectId === 'string' ? body.projectId : '';
  if (!UUID_RE.test(projectId)) return jsonError(400, 'projectId is required');

  if (body.action === 'message') {
    const link = newTrackedToken();
    const out = await portalCall(db, token, 'message', { project_id: projectId, token: link });
    if (gone(out)) return jsonError(404, NOT_AVAILABLE);
    if (out.ok !== true) return jsonOk({ message: null, tracked: false, can_send: brokerPortalCapability.sending, reason: out.reason ?? null });
    const urls: Partial<Record<LinkSection, string>> = {};
    for (const s of (out.sections as LinkSection[] | undefined) ?? []) urls[s] = `${origin}/v/${link}/${s}`;
    const p = (out.project ?? {}) as Json;
    return jsonOk({ message: { ar: brokerMessage(p, urls, 'ar'), en: brokerMessage(p, urls, 'en') }, tracked: true, can_send: brokerPortalCapability.sending });
  }

  if (body.action === 'unit-link') {
    const unitId = typeof body.unitId === 'string' ? body.unitId : '';
    if (!UUID_RE.test(unitId)) return jsonError(400, 'unitId is required');
    const link = newTrackedToken();
    const out = await portalCall(db, token, 'unit_link', { project_id: projectId, unit_id: unitId, token: link });
    if (gone(out)) return jsonError(404, NOT_AVAILABLE);
    return jsonOk(out.ok === true ? { ok: true, url: `${origin}/v/${link}` } : { ok: false, reason: out.reason ?? 'unavailable' });
  }

  if (body.action === 'send') {
    // Sending from the company's line for a broker is not switched on (brokerPortalCapability.sending).
    const out = await portalCall(db, token, 'event', { event: 'send_refused', project_id: projectId });
    if (gone(out)) return jsonError(404, NOT_AVAILABLE);
    return jsonOk({ ok: false, reason: 'sending_off' });
  }

  if (body.action === 'register') {
    const out = await portalCall(db, token, 'register', {
      project_id: projectId,
      client_name: typeof body.clientName === 'string' ? body.clientName : '',
      client_phone: typeof body.clientPhone === 'string' ? body.clientPhone : '',
      note: typeof body.note === 'string' ? body.note : '',
    });
    if (gone(out)) return jsonError(404, NOT_AVAILABLE);
    return jsonOk({ ok: true, status: 'pending' });
  }
  return jsonError(400, 'unknown action');
}

/** Turns a refusal into the answer the broker sees; anything else is a 500 that names no detail. */
export function portalFailure(e: unknown, label: string): Response {
  if (e instanceof PortalRefusal) return jsonOk({ error: e.message, code: e.code }, e.status);
  console.error(`[${label}] failed:`, (e as Error).message);
  return jsonError(500, 'temporarily unavailable');
}

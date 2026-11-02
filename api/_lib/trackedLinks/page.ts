/**
 * Tracked links' server side (docs/sales/broker-portal.md): the public /v/<token> pages
 * (api/tracked-link.ts) and the link a person makes for a conversation
 * (api/tracked-links/create.ts).
 *
 * app_tracked_link_public (service role only) decides what a customer may see and records what
 * they open; this module reshapes its answers for the page (src/pages/TrackedLink/lib/api.ts)
 * and swaps each file for an address on our own route, so files open one at a time
 * (api/_lib/publicFiles.ts). Anything that does not open answers the same 404.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { jsonError, jsonOk } from '../auth.js';
import { linksBlock, type LinkSection } from '../../../src/lib/trackedLinks/text.js';
import { fileAddress, fileNotAvailable, openStoredFile, UUID_RE, variantOf, type FileVariant } from '../publicFiles.js';

export type LinkDb = Pick<SupabaseClient, 'rpc' | 'storage'>;
type Json = Record<string, unknown>;

export const NOT_AVAILABLE = 'link not available';
export const TOKEN_RE = /^[A-Za-z0-9]{8,32}$/;
const ROUTE = '/api/tracked-link';

export async function linkCall(db: LinkDb, action: string, p: Json): Promise<Json> {
  const { data, error } = await db.rpc('app_tracked_link_public', { p_action: action, p });
  if (error) throw new Error(`tracked link step failed: ${error.message}`);
  return (data ?? {}) as Json;
}

const gone = (out: Json) => out.state === 'gone';
const address = (token: string, f: unknown, variant: FileVariant) => {
  const id = f && typeof f === 'object' ? (f as Json).id : null;
  return typeof id === 'string' ? fileAddress(ROUTE, token, id, variant) : null;
};

function unitOut(token: string, unit: Json): Json {
  const { plan, ...rest } = unit;
  return { ...rest, plan_url: address(token, plan, 'full') };
}

/** POST {token, action: 'page', section?, lang?}: one section of a project link, or a unit's page. */
async function page(db: LinkDb, token: string, body: Json): Promise<Response> {
  const lang = body.lang === 'en' ? 'en' : 'ar';
  const out = await linkCall(db, 'page', { token, section: typeof body.section === 'string' ? body.section : '', lang });
  if (gone(out)) return jsonError(404, NOT_AVAILABLE);
  const { cover, ...project } = (out.project ?? {}) as Json;
  const head = { ...project, cover_url: address(token, cover, 'cover') };
  if (out.kind === 'unit') return jsonOk({ kind: 'unit', project: head, unit: unitOut(token, out.unit as Json) });
  const result: Json = { kind: 'project', project: head, sections: out.sections ?? [], section: out.section ?? null };
  if (Array.isArray(out.photos)) result.photos = out.photos.map((f) => ({ id: (f as Json).id, thumb: address(token, f, 'thumb'), url: address(token, f, 'full') }));
  if (Array.isArray(out.videos)) {
    result.videos = out.videos.map((f) => ({ id: (f as Json).id, url: address(token, f, 'full'), duration: (f as Json).duration ?? null, title: (f as Json).title ?? null }));
  }
  if (out.brochure && typeof out.brochure === 'object') {
    const b = out.brochure as Json;
    result.brochure = { id: b.id, url: address(token, b, 'full'), name: b.name ?? null };
  }
  if (Array.isArray(out.units)) result.units = out.units;
  if (out.location && typeof out.location === 'object') result.location = out.location;
  return jsonOk(result);
}

/** POST {token, action: 'unit', unitId, lang?}: one unit opened from the units page. */
async function unit(db: LinkDb, token: string, body: Json): Promise<Response> {
  const unitId = typeof body.unitId === 'string' ? body.unitId : '';
  if (!UUID_RE.test(unitId)) return jsonError(400, 'unitId is required');
  const out = await linkCall(db, 'unit', { token, unit_id: unitId, lang: body.lang === 'en' ? 'en' : 'ar' });
  if (gone(out)) return jsonError(404, 'unit not available');
  return jsonOk({ unit: unitOut(token, out.unit as Json) });
}

/** POST {token, action: 'track', session, events}: what the customer did; the database validates and bounds it. */
async function track(db: LinkDb, token: string, body: Json): Promise<Response> {
  const out = await linkCall(db, 'track', { token, session: typeof body.session === 'string' ? body.session : '', events: Array.isArray(body.events) ? body.events.slice(0, 40) : [] });
  if (gone(out)) return jsonError(404, NOT_AVAILABLE);
  return jsonOk({ recorded: typeof out.recorded === 'number' ? out.recorded : 0 });
}

export async function linkRead(db: LinkDb, body: Json): Promise<Response> {
  const token = typeof body.token === 'string' ? body.token.trim() : '';
  if (!TOKEN_RE.test(token)) return jsonError(404, NOT_AVAILABLE);
  if (body.action === 'track') return track(db, token, body);
  if (body.action === 'unit') return unit(db, token, body);
  return page(db, token, body);
}

/** GET ?t=<token>&f=<file id>&v=<variant>: one file, asked of the database at this moment. */
export async function openLinkFile(db: LinkDb, url: URL): Promise<Response> {
  const token = url.searchParams.get('t') ?? '';
  const id = url.searchParams.get('f') ?? '';
  if (!TOKEN_RE.test(token) || !UUID_RE.test(id)) return fileNotAvailable();
  const variant = variantOf(url.searchParams.get('v'));
  const out = await linkCall(db, 'file', { token, file_id: id });
  if (gone(out) || typeof out.bucket !== 'string' || typeof out.path !== 'string') return fileNotAvailable();
  return openStoredFile(db.storage, { bucket: out.bucket, path: out.path, kind: variant === 'thumb' || variant === 'cover' ? 'image' : null }, variant);
}

export interface MintInput {
  token: string;
  projectId: string;
  unitId: string | null;
  unitIds: string[];
  focus: 'project' | 'units';
  chatWid: string;
  conversationRecordId: string;
  sentVia: 'rep' | 'bulk';
  userId: string | null;
  lang: 'ar' | 'en';
}

/** Makes the link (after the route has checked the person) and builds what the composer pastes. */
export async function mintLink(db: LinkDb, input: MintInput, origin: string): Promise<Response> {
  const out = await linkCall(db, 'mint', {
    token: input.token, project_id: input.projectId, unit_id: input.unitId, unit_ids: input.unitId ? [] : input.unitIds, focus: input.focus,
    chat_wid: input.chatWid, conversation_record_id: input.conversationRecordId, sent_via: input.sentVia, user_id: input.userId,
  });
  if (typeof out.error === 'string') return jsonError(400, out.error);
  const base = `${origin}/v/${String(out.token)}`;
  const sections = (out.sections as LinkSection[] | undefined) ?? [];
  const urls: Partial<Record<LinkSection, string>> = {};
  for (const s of sections) urls[s] = `${base}/${s}`;
  return jsonOk({
    token: out.token,
    sections,
    urls,
    unitUrl: input.unitId ? base : null,
    block: input.unitId ? null : linksBlock(urls, input.lang),
    coverFileId: out.cover_file_id ?? null,
  });
}

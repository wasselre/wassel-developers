/** Meta's message templates for this company's official accounts. */
import { getServiceSupabase } from '../supabaseServer.js';
import { HaberchatError } from '../whatsappTypes.js';
import {
  classifyGraphError, createTemplateRequest, deleteTemplateRequest, editTemplateRequest, GraphInputError, uploadBytesRequest, uploadStartRequest, uploadStatusRequest,
  listTemplatesRequest, type GraphRequest, type TemplateCategory, type TemplateDraft,
} from './graph.js';
import { cloudLines, type CloudLineRecord } from './lines.js';
import { refusalFor } from './send.js';
import { tokenForLine } from './token.js';
import { cloudAppId } from '../../../src/lib/isolation/whatsappCloud.js';
import { HEADER_FILE_TYPES, shapeOf, templateLayout, type HeaderMedia } from '../../../src/lib/whatsappCloud/templateParts.js';
import { dropHeaderFiles, keepHeaderFile, readHeaderFile, type HeaderFile } from './templateMedia.js';
import { templateShapeChanged, type ShapeChangeResult } from './templateShapeChange.js';

interface MetaTemplate {
  id?: unknown;
  name?: unknown;
  language?: unknown;
  status?: unknown;
  category?: unknown;
  components?: unknown;
  quality_score?: { score?: unknown } | null;
  rejected_reason?: unknown;
}

async function token(line: CloudLineRecord, given?: string): Promise<string> {
  const value = await tokenForLine(line, given);
  if (!value) throw new HaberchatError(503, 'This official line has no token.');
  return value;
}

async function call(build: () => GraphRequest): Promise<unknown> {
  let request: GraphRequest;
  try { request = build(); } catch (err) {
    if (err instanceof GraphInputError) throw new HaberchatError(400, err.message);
    throw err;
  }
  const response = await fetch(request.url, request.init);
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const refusal = refusalFor(classifyGraphError(response.status, body));
    throw new HaberchatError(refusal.status, refusal.message, { code: refusal.code });
  }
  return body;
}

export function templateRow(wabaId: string, t: MetaTemplate): Record<string, unknown> | null {
  if (typeof t.id !== 'string' || typeof t.name !== 'string' || typeof t.language !== 'string') return null;
  return {
    template_id: t.id, waba_id: wabaId, name: t.name, language: t.language,
    category: typeof t.category === 'string' ? t.category : 'UNKNOWN',
    status: typeof t.status === 'string' ? t.status : 'UNKNOWN',
    components: Array.isArray(t.components) ? t.components : [],
    // What it asks a sender to fill: a saved broadcast or flow step must have been filled for the same.
    parts_shape: shapeOf(t.components),
    quality_score: typeof t.quality_score?.score === 'string' ? t.quality_score.score : null,
    rejected_reason: typeof t.rejected_reason === 'string' && t.rejected_reason !== 'NONE' ? t.rejected_reason.slice(0, 400) : null,
    synced_at: new Date().toISOString(),
  };
}

async function openLines(account?: string): Promise<CloudLineRecord[]> {
  return (await cloudLines()).filter((line) => line.open && (!account || line.wabaId === account));
}

async function accountLine(wabaId: string): Promise<CloudLineRecord> {
  const line = (await openLines(wabaId))[0];
  if (!line) throw new HaberchatError(404, 'No open official line uses this WhatsApp account.');
  return line;
}

export async function syncTemplates(wabaId?: string, given?: string): Promise<number> {
  const db = getServiceSupabase();
  let count = 0;
  for (const line of await openLines(wabaId)) {
    const account = line.wabaId;
    const auth = { token: await token(line, given) };
    const seen: string[] = [];
    let after: string | null = null;
    for (let page = 0; page < 20; page += 1) {
      const body = (await call(() => listTemplatesRequest(auth, account, after))) as { data?: MetaTemplate[]; paging?: { cursors?: { after?: string }; next?: string } } | null;
      const rows = (body?.data ?? []).map((t) => templateRow(account, t)).filter((r): r is Record<string, unknown> => r !== null);
      if (rows.length > 0) {
        // A template edited at Meta may ask for other values than before: what was filled for the old ones stops
        // first, and only then is the new form stored, so a failure here is met again at the next refresh.
        const { data: before, error: beforeError } = await db.from('app_whatsapp_templates').select('template_id, status, components')
          .in('template_id', rows.map((r) => r.template_id as string));
        if (beforeError) throw new Error(`Templates: ${beforeError.message}`);
        const stored = new Map(((before ?? []) as Array<{ template_id: string; status: string; components: unknown }>).map((r) => [r.template_id, r]));
        const inReview = (status: unknown) => status === 'PENDING' || status === 'IN_APPEAL';
        for (const r of rows) {
          const was = stored.get(r.template_id as string);
          if (!was) continue;
          // An edit made here, still in review: Meta's list may give the old form until it answers, so the edit's
          // own form stays (it already counted when it was made).
          if (inReview(was.status) && inReview(r.status)) { r.components = was.components; r.parts_shape = shapeOf(was.components); continue; }
          const old = shapeOf(was.components);
          if (old !== r.parts_shape) await templateShapeChanged(account, r.name as string, r.language as string, old, r.parts_shape as string);
        }
        const { error } = await db.from('app_whatsapp_templates').upsert(rows, { onConflict: 'template_id' });
        if (error) throw new Error(`Templates: ${error.message}`);
      }
      seen.push(...rows.map((r) => r.template_id as string));
      count += rows.length;
      after = body?.paging?.next ? body.paging.cursors?.after ?? null : null;
      if (!after) break;
    }
    const { data: known, error: knownError } = await db.from('app_whatsapp_templates').select('template_id').eq('waba_id', account);
    if (knownError) throw new Error(`Templates: ${knownError.message}`);
    const gone = (known as Array<{ template_id: string }>).map((r) => r.template_id).filter((id) => !seen.includes(id));
    if (gone.length > 0) {
      const { data: dropped, error } = await db.from('app_whatsapp_templates').delete().in('template_id', gone).select('header_file');
      if (error) throw new Error(`Templates: ${error.message}`);
      await dropHeaderFiles(((dropped ?? []) as Array<{ header_file: string | null }>).flatMap((r) => (r.header_file ? [r.header_file] : [])));
    }
  }
  return count;
}

/**
 * The timer's template reads (Meta alerts, migration 20261223200000): each account the database says is due (in use by
 * a scheduled broadcast or an active flow, about to send, in review, or six hours old) is read on its own, so one failing
 * account neither stops the others nor is called again for an hour.
 */
export async function syncDueTemplates(): Promise<{ read: number; failed: number }> {
  const db = getServiceSupabase();
  const { data, error } = await db.rpc('app_whatsapp_templates_due_accounts');
  if (error) throw new Error(`Templates: ${error.message}`);
  const accounts = ((data ?? []) as unknown[]).map((row) => (typeof row === 'string' ? row : String(Object.values(row as object)[0] ?? '')))
    .filter((account) => account.length > 0);
  let read = 0;
  let failed = 0;
  for (const account of accounts) {
    let ok = true;
    try {
      read += await syncTemplates(account);
    } catch (cause) {
      ok = false;
      failed += 1;
      console.warn('[whatsapp-cloud] template read failed', account, cause instanceof Error ? cause.message : cause);
    }
    // Marked once more if the first try fails: an unmarked failure is read again on the next minute's timer instead of
    // waiting its hour, and an unmarked success is read again too soon. Either costs a read, not a wrong answer.
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const { error: markError } = await db.rpc('app_whatsapp_templates_read', { p_waba: account, p_ok: ok });
      if (!markError) break;
      console.warn('[whatsapp-cloud] template read not marked', account, `attempt ${attempt}`, markError.message);
    }
  }
  return { read, failed };
}

/** Meta reviews a media header from a sample it holds: the file goes up through Resumable Upload for a handle. */
async function sampleHandle(lineToken: string, file: HeaderFile): Promise<string> {
  const app = cloudAppId();
  if (!app) throw new HaberchatError(503, 'The header file cannot be uploaded: this deployment has no Meta app id', { code: 'NO_APP_ID' });
  const auth = { token: lineToken };
  const started = (await call(() => uploadStartRequest(auth, app, file.bytes.byteLength, file.type, 'sample'))) as { id?: unknown } | null;
  const session = typeof started?.id === 'string' ? started.id : '';
  // A large file (up to 100 MB) may be cut off on the way: ask Meta where it stopped and send the rest from there,
  // twice at most (Resumable Upload API, https://developers.facebook.com/docs/graph-api/guides/upload).
  let offset = 0;
  for (let attempt = 0; ; attempt += 1) {
    try {
      const uploaded = (await call(() => uploadBytesRequest(auth, session, file.bytes.subarray(offset), offset))) as { h?: unknown } | null;
      if (typeof uploaded?.h !== 'string' || !uploaded.h) throw new HaberchatError(502, 'Meta did not accept the header file', { code: 'TEMPLATE_FILE_REFUSED' });
      return uploaded.h;
    } catch (err) {
      const cutOff = err instanceof TypeError || (err instanceof HaberchatError && err.status >= 500 && (err.body as { code?: string } | undefined)?.code !== 'TEMPLATE_FILE_REFUSED');
      if (!cutOff || attempt >= 2) throw err;
    }
    const status = (await call(() => uploadStatusRequest(auth, session))) as { file_offset?: unknown } | null;
    const at = Number(status?.file_offset);
    offset = Number.isInteger(at) && at >= 0 && at <= file.bytes.byteLength ? at : 0;
  }
}

/** A picture header takes a JPEG or PNG, a video an MP4, a document a PDF (review BW-5). */
function fileFits(kind: HeaderMedia, file: HeaderFile): void {
  if (!HEADER_FILE_TYPES[kind].includes(file.type)) {
    throw new HaberchatError(400, kind === 'IMAGE' ? 'The header picture must be JPEG or PNG' : kind === 'VIDEO' ? 'The header video must be MP4' : 'The header document must be a PDF', { code: 'TEMPLATE_FILE_KIND' });
  }
}

/** Keeps the file; a storage failure leaves the template recorded without one, to be added later (review BW-6). */
async function tryKeep(templateId: string, file: HeaderFile): Promise<string | null> {
  try { return await keepHeaderFile(templateId, file); } catch (err) {
    console.error(`[whatsapp-cloud] template ${templateId}: header file not kept:`, err instanceof Error ? err.message : String(err));
    return null;
  }
}

/** The parts with the header's sample handle in place, when the header is a file. */
async function withSample(components: unknown[], lineToken: string, file: HeaderFile | null): Promise<unknown[]> {
  const kind = templateLayout(components as never).headerMedia;
  if (!kind) return components;
  if (!file) throw new HaberchatError(400, 'A header picture, video or document needs its file', { code: 'TEMPLATE_FILE_NEEDED' });
  fileFits(kind, file);
  const handle = await sampleHandle(lineToken, file);
  return components.map((part) => {
    const p = part as { type?: string };
    return (p.type ?? '').toUpperCase() === 'HEADER' ? { ...p, example: { header_handle: [handle] } } : part;
  });
}

/** The kept file of another template of this company, for a copy (review BW-4). */
async function keptFileOf(templateId: string): Promise<HeaderFile | null> {
  const { data, error } = await getServiceSupabase().from('app_whatsapp_templates').select('header_file').eq('template_id', templateId).maybeSingle();
  if (error) throw new Error(`Templates: ${error.message}`);
  const path = (data as { header_file: string | null } | null)?.header_file;
  return path ? readHeaderFile(path) : null;
}

export async function createTemplate(wabaId: string, draft: TemplateDraft, userId: string | null, given?: string, given_file: HeaderFile | null = null, copyFrom: string | null = null): Promise<Record<string, unknown>> {
  const file = given_file ?? (copyFrom && templateLayout(draft.components as never).headerMedia ? await keptFileOf(copyFrom) : null);
  const line = await accountLine(wabaId);
  const lineToken = await token(line, given);
  const components = await withSample(draft.components, lineToken, file);
  const body = (await call(() => createTemplateRequest({ token: lineToken }, wabaId, { ...draft, components }))) as { id?: unknown; status?: unknown; category?: unknown } | null;
  const row = templateRow(wabaId, { ...draft, components, id: body?.id, status: body?.status ?? 'PENDING', category: body?.category ?? draft.category });
  if (!row) throw new HaberchatError(502, 'Meta accepted the template but returned no id.');
  const headerFile = file && templateLayout(components as never).headerMedia ? await tryKeep(String(row.template_id), file) : null;
  const { error } = await getServiceSupabase().from('app_whatsapp_templates').upsert({ ...row, created_by: userId, header_file: headerFile }, { onConflict: 'template_id' });
  if (error) throw new Error(`Templates: ${error.message}`);
  return { ...row, header_file: headerFile };
}

/** Meta takes edits only for these; an approved one at most once a day and 10 times a month (Meta answers a refusal). */
const EDITABLE = new Set(['APPROVED', 'REJECTED', 'PAUSED']);

/**
 * Edits a template and sends it back to Meta's review. Its name and language stay; an approved template's category
 * cannot change. The row goes to «in review» at once, so nothing sends the old wording while Meta looks again.
 */
export async function editTemplate(templateId: string, edit: { category?: TemplateCategory; components: unknown[] }, given?: string, file: HeaderFile | null = null): Promise<Record<string, unknown>> {
  const db = getServiceSupabase();
  const { data, error } = await db.from('app_whatsapp_templates').select('template_id, waba_id, name, language, category, status, header_file, components').eq('template_id', templateId).maybeSingle();
  if (error) throw new Error(`Templates: ${error.message}`);
  const row = data as { waba_id: string; name: string; language: string; category: string; status: string; header_file: string | null; components: unknown } | null;
  if (!row) throw new HaberchatError(404, 'This template is not in the list; refresh from Meta.');
  if (!EDITABLE.has(row.status)) throw new HaberchatError(409, 'Meta is still reviewing this template; edit it once Meta answers.', { code: 'TEMPLATE_IN_REVIEW' });
  const category = row.status === 'APPROVED' ? undefined : edit.category;
  const line = await accountLine(row.waba_id);
  const lineToken = await token(line, given);
  // Meta reviews the header file again: the new one, else the one kept for this template.
  const media = templateLayout(edit.components as never).headerMedia;
  const sample = media ? file ?? (row.header_file ? await readHeaderFile(row.header_file) : null) : null;
  if (media && sample) fileFits(media, sample);
  const components = await withSample(edit.components, lineToken, sample);
  await call(() => editTemplateRequest({ token: lineToken }, templateId, { category, components }));
  const next = templateRow(row.waba_id, { id: templateId, name: row.name, language: row.language, category: category ?? row.category, status: 'PENDING', components });
  if (!next) throw new HaberchatError(502, 'The template could not be recorded.');
  // What was filled for the old values stops before the new form is stored: should this fail, the next refresh
  // still finds the old form here and Meta's new one, and does it then.
  const changed: ShapeChangeResult = await templateShapeChanged(row.waba_id, row.name, row.language, shapeOf(row.components), next.parts_shape as string);
  const headerFile = !media ? null : file ? (await tryKeep(templateId, file)) ?? row.header_file : row.header_file;
  const { error: saveError } = await db.from('app_whatsapp_templates').upsert({ ...next, header_file: headerFile }, { onConflict: 'template_id' });
  if (saveError) throw new Error(`Templates: ${saveError.message}`);
  // Only once the row points elsewhere (review mn-3).
  if (row.header_file && row.header_file !== headerFile) await dropHeaderFiles([row.header_file]);
  return { ...next, header_file: headerFile, changed };
}

/**
 * Keeps a header file for a template made at Meta, which has none here: no review, since a send only carries a link
 * to the file (review BW-1). The file must fit the header's kind.
 */
export async function keepTemplateFile(templateId: string, file: HeaderFile): Promise<Record<string, unknown>> {
  const db = getServiceSupabase();
  const { data, error } = await db.from('app_whatsapp_templates').select('template_id, components, header_file').eq('template_id', templateId).maybeSingle();
  if (error) throw new Error(`Templates: ${error.message}`);
  const row = data as { components: unknown; header_file: string | null } | null;
  if (!row) throw new HaberchatError(404, 'This template is not in the list; refresh from Meta.');
  const kind = templateLayout(Array.isArray(row.components) ? row.components : []).headerMedia;
  if (!kind) throw new HaberchatError(409, 'This template has no file header.', { code: 'TEMPLATE_NO_FILE_HEADER' });
  fileFits(kind, file);
  const path = await keepHeaderFile(templateId, file);
  if (row.header_file && row.header_file !== path) await dropHeaderFiles([row.header_file]);
  const { error: saveError } = await db.from('app_whatsapp_templates').update({ header_file: path }).eq('template_id', templateId);
  if (saveError) throw new Error(`Templates: ${saveError.message}`);
  return { template_id: templateId, header_file: path };
}

export async function deleteTemplate(wabaId: string, name: string, templateId: string | null, given?: string): Promise<void> {
  const line = await accountLine(wabaId);
  const lineToken = await token(line, given);
  await call(() => deleteTemplateRequest({ token: lineToken }, wabaId, name, templateId));
  const db = getServiceSupabase().from('app_whatsapp_templates').delete().eq('waba_id', wabaId).eq('name', name);
  const { data, error } = await (templateId ? db.eq('template_id', templateId) : db).select('header_file');
  if (error) throw new Error(`Templates: ${error.message}`);
  await dropHeaderFiles(((data ?? []) as Array<{ header_file: string | null }>).flatMap((r) => (r.header_file ? [r.header_file] : [])));
}

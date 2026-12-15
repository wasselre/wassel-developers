/** Meta's message templates for this company's official accounts. */
import { getServiceSupabase } from '../supabaseServer.js';
import { HaberchatError } from '../whatsappTypes.js';
import {
  classifyGraphError, createTemplateRequest, deleteTemplateRequest, editTemplateRequest, GraphInputError, uploadBytesRequest, uploadStartRequest,
  listTemplatesRequest, type GraphRequest, type TemplateCategory, type TemplateDraft,
} from './graph.js';
import { cloudLines, type CloudLineRecord } from './lines.js';
import { refusalFor } from './send.js';
import { tokenForLine } from './token.js';
import { cloudAppId } from '../../../src/lib/isolation/whatsappCloud.js';
import { templateLayout } from '../../../src/lib/whatsappCloud/templateParts.js';
import { dropHeaderFiles, keepHeaderFile, readHeaderFile, type HeaderFile } from './templateMedia.js';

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

export async function templatesPending(): Promise<boolean> {
  const { data, error } = await getServiceSupabase().from('app_whatsapp_templates').select('template_id')
    .in('status', ['PENDING', 'IN_APPEAL']).lt('synced_at', new Date(Date.now() - 10 * 60_000).toISOString()).limit(1);
  if (error) throw new Error(`Templates: ${error.message}`);
  return (data ?? []).length > 0;
}

/** Meta reviews a media header from a sample it holds: the file goes up through Resumable Upload for a handle. */
async function sampleHandle(lineToken: string, file: HeaderFile): Promise<string> {
  const app = cloudAppId();
  if (!app) throw new HaberchatError(503, 'The header file cannot be uploaded: this deployment has no Meta app id', { code: 'NO_APP_ID' });
  const started = (await call(() => uploadStartRequest({ token: lineToken }, app, file.bytes.byteLength, file.type, 'sample'))) as { id?: unknown } | null;
  const uploaded = (await call(() => uploadBytesRequest({ token: lineToken }, typeof started?.id === 'string' ? started.id : '', file.bytes))) as { h?: unknown } | null;
  if (typeof uploaded?.h !== 'string' || !uploaded.h) throw new HaberchatError(502, 'Meta did not accept the header file', { code: 'TEMPLATE_FILE_REFUSED' });
  return uploaded.h;
}

/** The parts with the header's sample handle in place, when the header is a file. */
async function withSample(components: unknown[], lineToken: string, file: HeaderFile | null): Promise<unknown[]> {
  if (!templateLayout(components as never).headerMedia) return components;
  if (!file) throw new HaberchatError(400, 'A header picture, video or document needs its file', { code: 'TEMPLATE_FILE_NEEDED' });
  const handle = await sampleHandle(lineToken, file);
  return components.map((part) => {
    const p = part as { type?: string };
    return (p.type ?? '').toUpperCase() === 'HEADER' ? { ...p, example: { header_handle: [handle] } } : part;
  });
}

export async function createTemplate(wabaId: string, draft: TemplateDraft, userId: string | null, given?: string, file: HeaderFile | null = null): Promise<Record<string, unknown>> {
  const line = await accountLine(wabaId);
  const lineToken = await token(line, given);
  const components = await withSample(draft.components, lineToken, file);
  const body = (await call(() => createTemplateRequest({ token: lineToken }, wabaId, { ...draft, components }))) as { id?: unknown; status?: unknown; category?: unknown } | null;
  const row = templateRow(wabaId, { ...draft, components, id: body?.id, status: body?.status ?? 'PENDING', category: body?.category ?? draft.category });
  if (!row) throw new HaberchatError(502, 'Meta accepted the template but returned no id.');
  const headerFile = file && templateLayout(components as never).headerMedia ? await keepHeaderFile(String(row.template_id), file) : null;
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
  const { data, error } = await db.from('app_whatsapp_templates').select('template_id, waba_id, name, language, category, status, header_file').eq('template_id', templateId).maybeSingle();
  if (error) throw new Error(`Templates: ${error.message}`);
  const row = data as { waba_id: string; name: string; language: string; category: string; status: string; header_file: string | null } | null;
  if (!row) throw new HaberchatError(404, 'This template is not in the list; refresh from Meta.');
  if (!EDITABLE.has(row.status)) throw new HaberchatError(409, 'Meta is still reviewing this template; edit it once Meta answers.', { code: 'TEMPLATE_IN_REVIEW' });
  const category = row.status === 'APPROVED' ? undefined : edit.category;
  const line = await accountLine(row.waba_id);
  const lineToken = await token(line, given);
  // Meta reviews the header file again: the new one, else the one kept for this template.
  const media = templateLayout(edit.components as never).headerMedia;
  const sample = media ? file ?? (row.header_file ? await readHeaderFile(row.header_file) : null) : null;
  const components = await withSample(edit.components, lineToken, sample);
  await call(() => editTemplateRequest({ token: lineToken }, templateId, { category, components }));
  const next = templateRow(row.waba_id, { id: templateId, name: row.name, language: row.language, category: category ?? row.category, status: 'PENDING', components });
  if (!next) throw new HaberchatError(502, 'The template could not be recorded.');
  const headerFile = !media ? null : file ? await keepHeaderFile(templateId, file) : row.header_file;
  if (row.header_file && row.header_file !== headerFile) await dropHeaderFiles([row.header_file]);
  const { error: saveError } = await db.from('app_whatsapp_templates').upsert({ ...next, header_file: headerFile }, { onConflict: 'template_id' });
  if (saveError) throw new Error(`Templates: ${saveError.message}`);
  return { ...next, header_file: headerFile };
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

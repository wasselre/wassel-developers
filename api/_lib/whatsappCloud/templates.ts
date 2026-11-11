/** Meta's message templates for this company's official accounts. */
import { getServiceSupabase } from '../supabaseServer.js';
import { HaberchatError } from '../whatsappTypes.js';
import {
  classifyGraphError, createTemplateRequest, deleteTemplateRequest, GraphInputError,
  listTemplatesRequest, type GraphRequest, type TemplateDraft,
} from './graph.js';
import { cloudLines, type CloudLineRecord } from './lines.js';
import { refusalFor } from './send.js';
import { tokenForLine } from './token.js';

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
      const { error } = await db.from('app_whatsapp_templates').delete().in('template_id', gone);
      if (error) throw new Error(`Templates: ${error.message}`);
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

export async function createTemplate(wabaId: string, draft: TemplateDraft, userId: string | null, given?: string): Promise<Record<string, unknown>> {
  const line = await accountLine(wabaId);
  const lineToken = await token(line, given);
  const body = (await call(() => createTemplateRequest({ token: lineToken }, wabaId, draft))) as { id?: unknown; status?: unknown; category?: unknown } | null;
  const row = templateRow(wabaId, { ...draft, id: body?.id, status: body?.status ?? 'PENDING', category: body?.category ?? draft.category });
  if (!row) throw new HaberchatError(502, 'Meta accepted the template but returned no id.');
  const { error } = await getServiceSupabase().from('app_whatsapp_templates').upsert({ ...row, created_by: userId }, { onConflict: 'template_id' });
  if (error) throw new Error(`Templates: ${error.message}`);
  return row;
}

export async function deleteTemplate(wabaId: string, name: string, templateId: string | null, given?: string): Promise<void> {
  const line = await accountLine(wabaId);
  const lineToken = await token(line, given);
  await call(() => deleteTemplateRequest({ token: lineToken }, wabaId, name, templateId));
  const db = getServiceSupabase().from('app_whatsapp_templates').delete().eq('waba_id', wabaId).eq('name', name);
  const { error } = await (templateId ? db.eq('template_id', templateId) : db);
  if (error) throw new Error(`Templates: ${error.message}`);
}

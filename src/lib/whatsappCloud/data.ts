// Templates, tags, flows and broadcasts for official WhatsApp lines: the browser's reads go
// through each table's row security, and changes through the database functions and routes
// that check the person's permission (migrations 20261103210100 and 20261103210200).

import type { FlowGraph, FlowTrigger } from '@/lib/whatsappFlows/types';
import { cloudDatabase, cloudPreview, cloudFetch } from './client';
import type { BroadcastRecipient, BroadcastReport, ResultGroup } from './broadcastResults';
import { fieldLabel, templateFields, templateLayout } from './templateParts';

function db() {
  const client = cloudDatabase();
  if (!client) throw new Error('The database is not configured.');
  return client;
}

async function rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await db().rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}

// ---------------------------------------------------------------- templates

export interface CloudTemplate {
  template_id: string;
  waba_id: string;
  name: string;
  language: string;
  category: string;
  status: string;
  components: Array<{ type?: string; text?: string; format?: string; buttons?: Array<{ type?: string; text?: string; url?: string; phone_number?: string; example?: unknown; otp_type?: string }>; example?: { body_text?: string[][]; header_text?: string[] } }>;
  quality_score: string | null;
  /** The kept file a media header sends with (migration 20261219100000); absent before it. */
  header_file?: string | null;
  rejected_reason: string | null;
  synced_at: string;
}

export async function loadTemplates(): Promise<CloudTemplate[]> {
  const { data, error } = await db().from('app_whatsapp_templates').select('*').order('name').order('language');
  if (error) throw new Error(error.message);
  return data as CloudTemplate[];
}

export function refreshTemplates(): Promise<{ count: number }> {
  return cloudFetch('/api/whatsapp/cloud-templates', { body: { action: 'sync' } });
}

/** A media header's file, read in the browser: `{ type, data (base64), name }`. */
/** A header file the browser put in the company's private bucket (a one-use signed upload), named to the server. */
export interface TemplateHeaderFile { path: string; name?: string }

/** Meta's own limits for what a message carries (Cloud API media reference, "Supported media types"). */
export const HEADER_FILE_LIMITS = { IMAGE: 5 * 1024 * 1024, VIDEO: 16 * 1024 * 1024, DOCUMENT: 100 * 1024 * 1024 } as const;

/** The upload did not reach the bucket; the person may try again with the same file. */
export class HeaderUploadFailed extends Error {}

/**
 * Puts a header file in the company's bucket without passing through the server, so a 100 MB PDF fits. It goes to a
 * one-use signed upload (Supabase Storage `PUT /object/upload/sign/...`) with progress, as src/lib/files/client.ts does.
 */
export async function uploadHeaderFile(file: File, onProgress: (fraction: number) => void = () => undefined): Promise<TemplateHeaderFile> {
  const slot = await cloudFetch<{ path: string; token: string }>('/api/whatsapp/cloud-templates', { body: { action: 'upload_slot', type: file.type, size: file.size } });
  if (cloudPreview()) {
    const { error } = await cloudDatabase()!.storage.from('whatsapp-templates').uploadToSignedUrl(slot.path, slot.token, file, { contentType: file.type });
    if (error) throw new HeaderUploadFailed(error.message);
    onProgress(1);
    return { path: slot.path, name: file.name };
  }
  const baseUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined) ?? '';
  const anonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) ?? '';
  if (!baseUrl || !anonKey) throw new HeaderUploadFailed('storage is not configured');
  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', `${baseUrl}/storage/v1/object/upload/sign/whatsapp-templates/${slot.path}?token=${encodeURIComponent(slot.token)}`);
    xhr.setRequestHeader('apikey', anonKey);
    xhr.setRequestHeader('Authorization', `Bearer ${anonKey}`);
    xhr.setRequestHeader('x-upsert', 'false');
    xhr.setRequestHeader('Content-Type', file.type);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable && e.total > 0) onProgress(e.loaded / e.total); };
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new HeaderUploadFailed(`upload failed (${xhr.status})`)));
    xhr.onerror = () => reject(new HeaderUploadFailed('network error during upload'));
    xhr.send(file);
  });
  onProgress(1);
  return { path: slot.path, name: file.name };
}

/** `copyFrom` names the template a copy takes its kept header file from when no new file is chosen. */
export function createTemplate(wabaId: string, draft: { name: string; language: string; category: string; components: unknown[] }, headerFile: TemplateHeaderFile | null = null, copyFrom: string | null = null): Promise<CloudTemplate> {
  return cloudFetch('/api/whatsapp/cloud-templates', { body: { action: 'create', waba_id: wabaId, draft, ...(headerFile ? { header_upload: headerFile } : copyFrom ? { copy_from: copyFrom } : {}) } });
}

/** The unfinished broadcasts and the flows that send a template (names, states and times only). */
export interface TemplateUses {
  broadcasts: Array<{ id: string; name: string | null; status: string; scheduled_at: string | null }>;
  flows: Array<{ id: string; name_ar: string | null; name_en: string | null; status: string; steps: number; live: boolean }>;
}

export function loadTemplateUses(templateId: string): Promise<TemplateUses> {
  return cloudFetch('/api/whatsapp/cloud-templates', { body: { action: 'uses', template_id: templateId } });
}

/** Keeps the header file of a template made at Meta; no review, since a send only carries a link to it. */
export function keepTemplateFile(templateId: string, headerFile: TemplateHeaderFile): Promise<{ template_id: string; header_file: string }> {
  return cloudFetch('/api/whatsapp/cloud-templates', { body: { action: 'keep_file', template_id: templateId, header_upload: headerFile } });
}

/** A file header whose file is not kept here: it cannot be sent until the file is added in Templates. */
export const templateFileMissing = (tpl: CloudTemplate) => templateLayout(tpl.components).headerMedia !== null && !tpl.header_file;

/** A template send refused for a reason the person can fix, in their language; anything else keeps the server's text. */
export function templateSendError(err: unknown, ar: boolean): string {
  const code = (err as { code?: string | null } | null)?.code;
  if (code === 'TEMPLATE_FILE_MISSING') return ar ? 'ملف عنوان هذا القالب غير محفوظ هنا. أضفه من مساحة واتساب ← القوالب.' : "This template's header file is not kept here. Add it in WhatsApp workspace → Templates.";
  if (code === 'TEMPLATE_VALUES_CHANGED') return ar ? 'تغيّرت القيم التي يحتاجها القالب بعد تعبئة هذه القيم. راجعها على القالب الجديد واحفظها من جديد.' : 'The template now asks for different values than the ones filled in. Check them against it and save them again.';
  return err instanceof Error ? err.message : String(err);
}

/** Sends a template's new wording back to Meta's review; its name and language stay. */
/** What an edit that asks for other values did: scheduled broadcasts back to drafts, sending ones stopped, flows waiting. */
export interface TemplateChangeResult { returned: number; stopped: number; flows: number; paused: number }

export function editTemplate(templateId: string, draft: { category?: string; components: unknown[] }, headerFile: TemplateHeaderFile | null = null): Promise<CloudTemplate & { changed?: TemplateChangeResult }> {
  return cloudFetch('/api/whatsapp/cloud-templates', { body: { action: 'edit', template_id: templateId, draft, ...(headerFile ? { header_upload: headerFile } : {}) } });
}

export function deleteTemplate(template: CloudTemplate): Promise<{ deleted: boolean }> {
  return cloudFetch('/api/whatsapp/cloud-templates', { body: { action: 'delete', waba_id: template.waba_id, name: template.name, template_id: template.template_id } });
}

/**
 * The body's text, and how many values a sender fills: the body's {{n}}, then the header's, each link's ending and the
 * offer code (src/lib/whatsappCloud/templateParts.ts). `label(i, ar)` names each one for the person filling it.
 */
export function templateBody(template: CloudTemplate): { text: string; params: number; label: (index: number, ar: boolean) => string } {
  const body = template.components.find((c) => (c.type ?? '').toUpperCase() === 'BODY')?.text ?? '';
  const layout = templateLayout(template.components);
  const fields = templateFields(layout);
  const authText = layout.otp !== null && !body ? '{{1}} is your verification code.' : body;
  return { text: authText, params: fields.length, label: (index, ar) => (fields[index] ? fieldLabel(fields[index]!, ar, layout) : `{{${index + 1}}}`) };
}

export function sendTemplate(args: { session: string; phone: string; name: string; language: string; params: string[]; reference: string }) {
  return cloudFetch<{ wid: string }>('/api/whatsapp/cloud-send', {
    body: { session: args.session, phone: args.phone, reference: args.reference, template: { name: args.name, language: args.language, params: args.params } },
  });
}

export function markRead(session: string, phone: string) {
  return cloudFetch<{ read: boolean }>('/api/whatsapp/cloud-read', { body: { session, phone } });
}

// ---------------------------------------------------------------- tags

export interface CloudTag {
  id: string;
  key: string;
  label_ar: string;
  label_en: string;
  color: string;
  version: number;
}

export async function loadTags(): Promise<CloudTag[]> {
  const { data, error } = await db().from('app_whatsapp_tags').select('id, key, label_ar, label_en, color, version').order('label_en');
  if (error) throw new Error(error.message);
  return data as CloudTag[];
}

export function saveTag(tag: Partial<CloudTag> & Pick<CloudTag, 'label_ar' | 'label_en' | 'color'>): Promise<CloudTag> {
  return rpc('app_whatsapp_tag_save', { p_tag: tag });
}

export function deleteTag(id: string): Promise<void> {
  return rpc('app_whatsapp_tag_delete', { p_id: id });
}

/** Tags on the conversations this person can open, by conversation record. */
export async function loadChatTags(): Promise<Map<string, string[]>> {
  const { data, error } = await db().from('app_whatsapp_chat_tags').select('chat_record_id, tag_id');
  if (error) throw new Error(error.message);
  const byChat = new Map<string, string[]>();
  for (const row of data as Array<{ chat_record_id: string; tag_id: string }>) byChat.set(row.chat_record_id, [...(byChat.get(row.chat_record_id) ?? []), row.tag_id]);
  return byChat;
}

export function setChatTag(chatRecordId: string, tagId: string, on: boolean): Promise<string[]> {
  return rpc('app_whatsapp_chat_tag_set', { p_chat: chatRecordId, p_tag: tagId, p_on: on });
}

// ---------------------------------------------------------------- flows

export interface CloudFlow {
  id: string;
  name_ar: string;
  name_en: string;
  status: 'draft' | 'active' | 'paused';
  sessions: string[];
  triggers: FlowTrigger[];
  graph: FlowGraph;
  published_version: number | null;
  published_at: string | null;
  position: number;
  version: number;
  updated_at: string;
}

export interface FlowStats {
  started: number;
  live: number;
  done: number;
  handed_off: number;
  failed: number;
  last_error: string | null;
  /** Marketing steps not sent, for either reason (migration 20261221800000). */
  marketing_skipped?: number;
  /** The part of `marketing_skipped` that was for no recorded consent (migration 20261224500000); the rest were
   *  customers who turned marketing off in WhatsApp. */
  consent_skipped?: number;
  /** The part of `marketing_skipped` for marketing turned off in WhatsApp (migration 20261224500000). */
  off_skipped?: number;
  /** The part of `marketing_skipped` for a customer who asked to stop (migration 20261225300000). */
  stop_skipped?: number;
}

export interface FlowRun {
  id: string;
  flow_id: string;
  session_name: string;
  status: string;
  trigger: string;
  started_at: string;
  last_error: string | null;
}

export async function loadFlows(): Promise<CloudFlow[]> {
  const { data, error } = await db().from('app_whatsapp_flows').select('*').order('position').order('created_at');
  if (error) throw new Error(error.message);
  return data as CloudFlow[];
}

export function saveFlow(flow: Partial<CloudFlow>): Promise<CloudFlow> {
  const { id, name_ar, name_en, sessions, triggers, graph, position, version } = flow;
  return rpc('app_whatsapp_flow_save', { p_flow: { id, name_ar, name_en, sessions, triggers, graph, position, version } });
}

export function publishFlow(id: string, version: number): Promise<CloudFlow> {
  return cloudFetch('/api/whatsapp/cloud-flow', { body: { action: 'publish', id, version } });
}

export function setFlowStatus(id: string, status: 'active' | 'paused'): Promise<CloudFlow> {
  return rpc('app_whatsapp_flow_set_status', { p_id: id, p_status: status });
}

export function deleteFlow(id: string): Promise<void> {
  return rpc('app_whatsapp_flow_delete', { p_id: id });
}

export function loadFlowStats(): Promise<Record<string, FlowStats>> {
  return rpc('app_whatsapp_flow_stats');
}

/** The session the customer's newest message came in on, over all our lines; null when they never wrote. Throws when it cannot be read. */
export async function newestCustomerSession(chatWid: string): Promise<string | null> {
  const { data, error } = await db().from('chat_messages').select('device_id').eq('chat_wid', chatWid).eq('flow', 'in')
    .order('date', { ascending: false }).limit(1);
  if (error) throw new Error(error.message);
  return (data as Array<{ device_id: string | null }>)[0]?.device_id ?? null;
}

/** When the customer last wrote on one of our lines; null when they never did. Throws when it cannot be read. */
export async function lastCustomerMessageAt(chatWid: string, deviceId: string): Promise<string | null> {
  const { data, error } = await db().from('chat_messages').select('date').eq('chat_wid', chatWid).eq('device_id', deviceId).eq('flow', 'in')
    .order('date', { ascending: false }).limit(1);
  if (error) throw new Error(error.message);
  return (data as Array<{ date: string }>)[0]?.date ?? null;
}

/** The flow running in one conversation, if any. */
export async function liveFlowRun(chatRecordId: string): Promise<FlowRun | null> {
  const { data, error } = await db().from('app_whatsapp_flow_runs')
    .select('id, flow_id, session_name, status, trigger, started_at, last_error')
    .eq('chat_record_id', chatRecordId).in('status', ['running', 'waiting_reply', 'waiting_timer'])
    .order('started_at', { ascending: false }).limit(1);
  if (error) throw new Error(error.message);
  return (data as FlowRun[])[0] ?? null;
}

export function stopFlowRun(runId: string): Promise<void> {
  return rpc('app_whatsapp_flow_run_stop', { p_run: runId });
}

export function startFlow(flowId: string, session: string, phone: string) {
  return cloudFetch<{ run_id: string }>('/api/whatsapp/cloud-flow', { body: { action: 'start', flow_id: flowId, session, phone } });
}

// ---------------------------------------------------------------- broadcasts

export interface Audience {
  include_tags: string[];
  exclude_tags: string[];
  wrote_within_days: number | null;
  /** Sent again: those an earlier broadcast did not reach for a reason that can pass (tags and days are not used). */
  resend_of?: string;
}

export interface CloudBroadcast {
  id: string;
  name: string;
  session_name: string;
  template_name: string;
  template_language: string;
  params: string[];
  audience: Audience;
  status: 'draft' | 'scheduled' | 'sending' | 'done' | 'cancelled';
  scheduled_at: string | null;
  total: number;
  version: number;
  created_at: string;
  finished_at: string | null;
  last_error: string | null;
}

export async function loadBroadcasts(): Promise<CloudBroadcast[]> {
  const { data, error } = await db().from('app_whatsapp_broadcasts').select('*').order('created_at', { ascending: false }).limit(200);
  if (error) throw new Error(error.message);
  return data as CloudBroadcast[];
}

/** A broadcast's results in the page's groups, for the recipients this person can see. */
export async function broadcastReport(id: string): Promise<BroadcastReport> {
  const data = await rpc<Partial<BroadcastReport> | null>('app_whatsapp_broadcast_report', { p_broadcast: id });
  const value = (key: keyof BroadcastReport) => Number(data?.[key] ?? 0) || 0;
  return {
    total: value('total'), waiting: value('waiting'), reached: value('reached'), delivered: value('delivered'), read: value('read'),
    replied: value('replied'), failed: value('failed'), retryable: value('retryable'), skipped: value('skipped'),
  };
}

/** One page of a broadcast's recipients, newest change first, with how many match the filter and search. */
export async function broadcastRecipients(id: string, filter: ResultGroup, search: string, offset: number, limit = 50): Promise<{ rows: BroadcastRecipient[]; total: number }> {
  const data = await rpc<Array<BroadcastRecipient & { total: number | string }> | null>('app_whatsapp_broadcast_recipient_list', {
    p_broadcast: id, p_filter: filter, p_search: search.trim() || null, p_limit: limit, p_offset: offset,
  });
  const rows = data ?? [];
  return { rows: rows.map(({ total: _total, ...row }) => row), total: rows.length ? Number(rows[0]?.total ?? 0) : 0 };
}

/** A scheduled broadcast that has not started goes back to drafts, to be edited before it is sent. */
export async function unscheduleBroadcast(id: string, version: number): Promise<CloudBroadcast> {
  const answer = await cloudFetch<{ broadcast: CloudBroadcast }>('/api/whatsapp/cloud-broadcast', { body: { action: 'unschedule', id, version } });
  return answer.broadcast;
}

export function saveBroadcast(b: Partial<CloudBroadcast>): Promise<CloudBroadcast> {
  const { id, name, session_name, template_name, template_language, params, audience, version } = b;
  return rpc('app_whatsapp_broadcast_save', { p_broadcast: { id, name, session_name, template_name, template_language, params, audience, version } });
}

export interface AudienceReach {
  /** Who would receive it. With a marketing template, only those who agreed to marketing. */
  count: number;
  opted_out: number;
  /** With a template: everyone the audience matches, and how many a marketing template leaves out for no agreement. */
  matched?: number;
  without_consent?: number;
  /** Whether the company requires a recorded agreement; off, without_consent counts only those who turned marketing off. */
  consent_required?: boolean;
  marketing?: boolean;
}

/** The audience's count; with the draft's line and template, the database also applies marketing consent. */
export function audienceCount(audience: Audience, template?: { session: string; name: string; language: string }): Promise<AudienceReach> {
  if (template?.session && template.name && template.language) {
    return rpc('app_whatsapp_broadcast_reach', { p_audience: audience, p_session: template.session, p_template: template.name, p_language: template.language });
  }
  return rpc('app_whatsapp_broadcast_audience', { p_audience: audience });
}

export interface CloudBroadcastEstimate {
  count: number;
  /** meta_list: Meta's list rate, no Wassel margin (route 3). wallet: Wassel's wallet price (route 1). */
  basis?: 'meta_list' | 'wallet';
  price_usd?: number | null;
  price_sar: number | null;
  total_sar: number | null;
  currency: 'SAR';
}

export async function estimateBroadcast(id: string): Promise<CloudBroadcastEstimate> {
  const answer = await cloudFetch<{ estimate: CloudBroadcastEstimate }>('/api/whatsapp/cloud-broadcast', { body: { action: 'estimate', id } });
  return answer.estimate;
}

export async function scheduleBroadcast(id: string, at: string | null, version: number): Promise<CloudBroadcast> {
  const answer = await cloudFetch<{ broadcast: CloudBroadcast }>('/api/whatsapp/cloud-broadcast', { body: { action: 'schedule', id, scheduled_at: at, version } });
  return answer.broadcast;
}

export function cancelBroadcast(id: string): Promise<CloudBroadcast> {
  return rpc('app_whatsapp_broadcast_cancel', { p_id: id });
}

// ---------------------------------------------------------------- official lines, as senders see them

export interface OfficialLine {
  session_name: string;
  waba_id: string;
  verified_name: string | null;
  /** Meta's review of that name; 'APPROVED' when customers may see it. */
  name_status: string | null;
}

/** The official lines paused or not yet checked: their broadcasts wait and go once the line is active again. */
export async function loadHeldLines(): Promise<string[]> {
  const { data, error } = await db().rpc('app_whatsapp_held_lines');
  if (error) throw new Error(error.message);
  return (data ?? []) as string[];
}

export async function loadOfficialLines(): Promise<OfficialLine[]> {
  const { data, error } = await db().from('app_whatsapp_cloud_lines').select('session_name, waba_id, verified_name, name_status').order('session_name');
  if (error) throw new Error(error.message);
  return data as OfficialLine[];
}

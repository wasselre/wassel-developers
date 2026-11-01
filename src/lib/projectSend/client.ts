/**
 * Send a project from a follow-up task on the salesperson's own WhatsApp line
 * (docs/whatsapp/sales-lines.md). The project messages are
 * edited in Settings → Sales → Project messages; the files are the project's
 * own sendable files. The server (/api/whatsapp/send-project) sends the text
 * then each file, paced, and records everything.
 */
import { supabase } from '@/lib/supabase';

export interface ProjectFile { id: string; name: string | null; mime: string | null; category: string | null; size_bytes: number | null }
export interface ProjectMessage {
  project_id: string; name: string | null; body_ar: string; body_en: string; file_ids: string[]; source: 'imported' | 'manual' | null;
  updated_at: string | null; files: ProjectFile[];
}
export interface SendLine { session: string; phone: string | null; label_ar: string; label_en: string; ready: boolean }
export interface ProjectSendRow {
  id: string; project_id: string; project_name: string | null; lang: 'ar' | 'en'; status: 'sending' | 'sent' | 'partial' | 'failed';
  files: number; created_at: string; sent_by: string; error: string | null;
}
export interface SendContext {
  line: SendLine | null;
  /** id is null for a missed call from a number that is not a client yet (the task carries the phone). */
  client: { id: string | null; name: string | null; phone: string | null; main_project_id: string | null; interest_project_id: string | null };
  projects: ProjectMessage[];
  sends: ProjectSendRow[];
}
export interface SendResult { send?: { id: string; status: ProjectSendRow['status'] }; replayed?: boolean; results?: Array<{ part: 'text' | 'file'; outcome: 'accepted' | 'failed'; error?: string }> }

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error('Sales backend is not configured.');
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export const projectSendApi = {
  context: (clientId: string) => rpc<SendContext>('app_project_send_context', { p_client: clientId }),
  /** A missed-call task whose number is not a client yet (or its client, once it has one). */
  contextForTask: (taskId: string) => rpc<SendContext>('app_project_send_context_task', { p_task: taskId }),
  messages: () => rpc<ProjectMessage[]>('app_project_messages_settings', {}),
  saveMessage: (projectId: string, payload: { body_ar: string; body_en: string; file_ids: string[] }) =>
    rpc<ProjectMessage[]>('app_project_message_save', { p_project: projectId, p_payload: payload }),
  async send(input: { clientId: string | null; taskId: string | null; projectId: string; lang: 'ar' | 'en'; body: string; fileIds: string[]; reference: string }): Promise<SendResult> {
    if (!supabase) throw new Error('Sales backend is not configured.');
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    // keepalive: the request still goes out if the page is closed right after the press.
    const res = await fetch('/api/whatsapp/send-project', {
      method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(input),
    });
    const json = (await res.json().catch(() => ({}))) as SendResult & { error?: string; code?: string; line?: unknown };
    if (!res.ok) throw Object.assign(new Error(json.error ?? `Send failed (${res.status})`), { result: json, code: json.code, line: json.line });
    return json;
  },
};
export type ProjectSendApi = typeof projectSendApi;

/** One reference per send attempt; a retry of the same attempt reuses it (the server never sends it twice). */
export function newSendReference(): string {
  return `ps_${crypto.randomUUID().replace(/-/g, '')}`;
}

/** The project to suggest first: the task's project, else the client's main project. */
export function suggestedProject(ctx: SendContext, taskProjectId?: string | null): string | null {
  const withMessage = new Set(ctx.projects.filter((p) => p.body_ar || p.body_en).map((p) => p.project_id));
  for (const id of [taskProjectId, ctx.client.main_project_id, ctx.client.interest_project_id]) if (id && withMessage.has(id)) return id;
  return ctx.projects.find((p) => p.body_ar || p.body_en)?.project_id ?? null;
}

export const isPdf = (f: ProjectFile) => f.mime === 'application/pdf';
export const fileSize = (bytes: number | null) => (bytes == null ? '' : bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

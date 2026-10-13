/**
 * Broadcast audiences chosen in the app (docs/manychat-broadcasts.md): create a
 * broadcast from filtered clients, add its tag in ManyChat, read its results.
 */
import { supabase } from '@/lib/supabase';

export interface BroadcastProgress { status: BroadcastStatus; total: number; tagged: number; failed: number; remaining: number; last_error?: string | null }
export type BroadcastStatus = 'ready' | 'tagging' | 'tagged';
export interface BroadcastTotals {
  recipients: number; tagged: number; failed: number; seen_sent: number; reacted: number; tapped: number; typed: number;
  sales_requests: number; interest: number; called: number; appointments: number; nothing: number;
  buttons: { caption: string; count: number; typed?: number; bot?: number; sales_requests?: number; interest?: number; called?: number; appointments?: number }[];
  /** Every button of the broadcast's template, in its order (untapped ones too). */
  button_options?: string[];
  templates: string[];
}
export interface Broadcast {
  id: string; tag_name: string; label: string; project_id: string | null; project_name: string | null; note: string | null; status: BroadcastStatus;
  client_count: number; recipient_count: number; unreachable_count: number; skipped_recent: number; skip_recent_days: number; cap_limit?: number | null; capped_out?: number;
  created_at: string; tagged_at: string | null; created_by_name: string | null; last_error: string | null; progress: BroadcastProgress;
  series_id?: string | null; series_index?: number | null; series_count?: number | null;
  /** The Sales client filters the audience came from. */
  filter?: unknown;
  /** Matched clients with no ManyChat WhatsApp contact, and their creation. */
  missing?: { recorded: number; pending: number; created: number; failed: number; no_phone: number; last_error: string | null } | null;
  totals?: BroadcastTotals | null; totals_at?: string | null;
}
export interface BroadcastRecipient {
  contact_id: string; client_id: string | null; name: string | null; phone: string | null; tag_status: 'pending' | 'tagging' | 'tagged' | 'failed';
  sent_at: string | null; tapped: string | null; tapped_at: string | null; bot_replies: number; typed: number; first_reply_at: string | null;
  sales_request: boolean; interest: boolean; called: boolean; appointment: boolean;
}
export interface BroadcastReport extends Broadcast { totals: BroadcastTotals; recipients: BroadcastRecipient[] }
/** What a recipient did in the bot after the broadcast, and their call / reply tasks (alk_broadcast_followup). */
export interface FollowUpTask {
  id: string; type: string; status: string; scheduled_at: string | null; result: string | null; reason: string | null; created_at: string; rep: string | null;
}
export interface FollowUpRow {
  contact_id: string; client_id: string | null; name: string | null; phone: string | null;
  events: { event: 'location' | 'register_interest' | 'visit_request' | 'sales_request' | 'call_request'; at: string }[];
  location: boolean; tasks: FollowUpTask[];
}
export interface BroadcastFollowUp { id: string; rows: FollowUpRow[] }
export interface MissingClient { client_id: string; name: string | null; phone: string | null; status: 'pending' | 'creating' | 'failed' | 'no_phone'; attempts: number; reason: string | null }
export interface NewBroadcast { id: string; label: string; projectId: string | null; note: string; clientIds: string[]; filter: unknown; skipRecentDays: number; maxRecipients?: number | null }

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error('Sales backend is not configured.');
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}

async function tagsRoute<T>(body: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error('Sales backend is not configured.');
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  const res = await fetch('/api/broadcast-tags', {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as T & { error?: string; code?: string };
  if (!res.ok) throw Object.assign(new Error(json.error ?? `Request failed (${res.status})`), { code: json.code ?? (res.status === 404 ? 'CAPABILITY_DISABLED' : undefined) });
  return json;
}

export const broadcastsApi = {
  list: () => rpc<Broadcast[]>('alk_broadcasts_list', {}),
  report: (id: string) => rpc<BroadcastReport>('alk_broadcast_report', { p_id: id }),
  /** Per recipient: bot actions after the broadcast and the call / reply tasks they led to. */
  followup: (id: string) => rpc<BroadcastFollowUp>('alk_broadcast_followup', { p_id: id }),
  create: (b: NewBroadcast) => rpc<Broadcast>('alk_broadcast_create', {
    p_id: b.id, p_label: b.label, p_project: b.projectId, p_note: b.note || null, p_clients: b.clientIds, p_filter: b.filter, p_skip_days: b.skipRecentDays, p_max: b.maxRecipients ?? null,
  }),
  /** Splits a prepared audience into groups of this size, each with its own tag. */
  split: (id: string, groupSize: number) => rpc<Broadcast[]>('alk_broadcast_split', { p_id: id, p_group_size: groupSize }),
  remove: (id: string) => rpc<void>('alk_broadcast_delete', { p_id: id }),
  /** Records which of these clients no ManyChat WhatsApp contact reaches. */
  recordMissing: (id: string, clientIds: string[]) => rpc<Broadcast>('alk_broadcast_missing_record', { p_id: id, p_clients: clientIds }),
  /** Clients not added to ManyChat yet, with the reason. */
  missingList: (id: string) => rpc<MissingClient[]>('alk_broadcast_missing_list', { p_id: id }),
  /** Re-reads the failed clients' numbers (after they are fixed) and queues them again. */
  retryMissing: (id: string) => rpc<Broadcast>('alk_broadcast_missing_retry', { p_id: id }),
  /** One server run (≈45 s) creating ManyChat contacts; repeat until none are pending. */
  createContacts: (id: string) => tagsRoute<{ created: number; failed: number; stopped: string | null; broadcast: Broadcast }>({ action: 'create_contacts', id }),
  /** One server run (≈45 s); repeat until `remaining` is 0. */
  tag: (id: string) => tagsRoute<BroadcastProgress>({ action: 'run', id }),
};
export type BroadcastsApi = typeof broadcastsApi;

/** The tag the database will give a broadcast created today (Riyadh date). */
export function previewTagName(label: string, now = new Date()): string {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  return `BC-${day}-${label.trim().replace(/\s+/g, ' ')}`;
}

export const BROADCAST_ERRORS: Record<string, [string, string]> = {
  tag_exists: ['A broadcast with this name already exists today. Change the group name.', 'يوجد بث بهذا الاسم اليوم. غيّر اسم المجموعة.'],
  invalid_label: ['Use a group name of 1–60 characters, without commas.', 'اكتب اسم مجموعة من 1 إلى 60 حرفاً بدون فواصل.'],
  audience_empty: ['None of these clients can be reached on WhatsApp through ManyChat.', 'لا يمكن الوصول لأي من هؤلاء العملاء عبر واتساب في ManyChat.'],
  audience_too_large: ['At most 20,000 recipients per broadcast.', 'الحد الأقصى 20,000 مستلم لكل بث.'],
  invalid_audience: ['Choose clients with the filters first.', 'اختر العملاء بالفلاتر أولاً.'],
  not_splittable: ['Tags were already added; this audience can no longer be split.', 'أضيفت الوسوم؛ لا يمكن تقسيم هذا الجمهور.'],
  invalid_max: ['Max recipients must be between 1 and 20,000.', 'الحد الأقصى للمستلمين بين 1 و20,000.'],
  invalid_group_size: ['Group size must be between 1 and 20,000.', 'حجم المجموعة بين 1 و20,000.'],
  too_many_groups: ['At most 200 groups. Choose a bigger group size.', 'الحد الأقصى 200 مجموعة. اختر حجماً أكبر.'],
  not_deletable: ['Tags were already added in ManyChat; this broadcast stays.', 'أضيفت الوسوم في ManyChat؛ لا يمكن حذف هذا البث.'],
  CAPABILITY_DISABLED: ['Adding tags in ManyChat is not switched on yet.', 'إضافة الوسوم في ManyChat غير مفعّلة بعد.'],
};
/** A reason from the database or ManyChat, in the reader's language. */
export function missingReason(reason: string | null, isAr: boolean): string {
  if (!reason) return '';
  if (/^No phone number/.test(reason)) return isAr ? 'لا يوجد رقم جوال للعميل.' : reason;
  if (/^Wrong phone number/.test(reason)) return isAr ? 'رقم غير صحيح: رقم الجوال السعودي 12 رقماً (9665XXXXXXXX).' : reason;
  if (/validation error/i.test(reason)) return isAr ? 'رفض ManyChat الرقم (غير صالح لواتساب).' : 'ManyChat rejected the number (not valid for WhatsApp).';
  if (/another client/.test(reason)) return isAr ? 'جهة الاتصال في ManyChat مرتبطة بعميل آخر بنفس الرقم.' : reason;
  return reason;
}

export function broadcastError(e: unknown, isAr: boolean): string {
  const message = e instanceof Error ? e.message : String(e);
  const code = (e as { code?: string })?.code;
  const key = Object.keys(BROADCAST_ERRORS).find((k) => k === code || message.includes(k));
  if (key) return BROADCAST_ERRORS[key]![isAr ? 1 : 0];
  if (/Permission required/.test(message)) return isAr ? 'هذه الصفحة لمدير المبيعات.' : 'Sales managers only.';
  return message;
}

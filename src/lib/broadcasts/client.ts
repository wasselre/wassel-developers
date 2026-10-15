/**
 * Broadcast audiences chosen in the app (docs/manychat-broadcasts.md): create a
 * broadcast from filtered clients, add its tag in ManyChat, read its results.
 */
import { supabase } from '@/lib/supabase';

export interface BroadcastProgress { status: BroadcastStatus; total: number; tagged: number; failed: number; remaining: number; last_error?: string | null }
export type BroadcastStatus = 'ready' | 'tagging' | 'tagged';
/** Stored and reported totals. Counts are clients (unique recipients of the app list) unless named "…_events". */
export interface BroadcastTotals {
  window_days?: number;
  recipients: number; tagged: number; failed: number;
  /** ManyChat's per-contact status lists have been read for every ManyChat broadcast of this one. */
  status_known?: boolean; manychat_extra?: number;
  sent?: number; delivered?: number; read?: number; clicked?: number;
  not_sent?: number; not_delivered?: number; not_read?: number; no_reply?: number; failed_reported?: number; seen_in_chat?: number;
  /** ManyChat's totals for this broadcast: from its broadcast history, or typed in by a manager. */
  manychat_totals?: { sent: number | null; delivered: number | null; read: number | null; clicked?: number | null; source: 'manychat' | 'manual'; at: string | null; by?: string | null } | null;
  responded?: number; no_response?: number; pending?: number; unknown?: number;
  tapped: number; tap_events?: number; multi_button?: number; typed: number; typed_events?: number; bot?: number;
  sales_requests: number; interest: number; linked_requests?: number;
  called_in?: number; called_in_connected?: number; call_attempted?: number; call_connected?: number; reached?: number;
  booked?: number; booked_linked?: number; visited?: number; reserved?: number;
  prior_open_appointment?: number; prior_visit?: number; prior_reservation?: number;
  anchors?: Partial<Record<AnchorSource, number>>;
  groups?: Partial<Record<FollowUpGroup, number>>;
  buttons: { caption: string; clients?: number; taps?: number; count?: number }[];
  /** Every button of the broadcast's template, in its order (untapped ones too). */
  button_options?: string[];
  templates: string[];
  /** Earlier names, kept for stored totals. */
  seen_sent: number; reacted: number; called: number; appointments: number; nothing: number;
}
export type AnchorSource = 'recipient_message' | 'manychat_send' | 'group_message' | 'tagging_estimate';
export type Response = 'responded' | 'pending' | 'not_tagged' | 'not_sent' | 'not_delivered' | 'no_response' | 'failed_reported' | 'unknown';
export type FollowUpGroup = 'requested_no_attempt' | 'tapped_not_contacted' | 'attempted_not_reached' | 'wrote_no_staff_reply' | 'booked_outcome_missing' | 'data_pending';
export interface ManyChatPost { post_id: number; name: string | null; sent_at: string | null; stats: { sent?: number; delivered?: number; read?: number; clicked?: number } | null; synced_at: string | null; syncing: string | null; last_error: string | null }
export interface Broadcast {
  id: string; tag_name: string; label: string; project_id: string | null; project_name: string | null; note: string | null; status: BroadcastStatus;
  client_count: number; recipient_count: number; unreachable_count: number; skipped_recent: number; skip_recent_days: number; cap_limit?: number | null; capped_out?: number;
  created_at: string; tagged_at: string | null; created_by_name: string | null; last_error: string | null; progress: BroadcastProgress;
  series_id?: string | null; series_index?: number | null; series_count?: number | null;
  /** The Sales client filters the audience came from. */
  filter?: unknown;
  /** Matched clients with no ManyChat WhatsApp contact, and their creation. */
  missing?: { recorded: number; pending: number; created: number; failed: number; no_phone: number; last_error: string | null } | null;
  window_days?: number;
  /** The ManyChat broadcast(s) that targeted this one's tag, found by the collector. */
  manychat?: { checked_at: string | null; refresh_requested_at?: string | null; auto_until?: string | null; posts: ManyChatPost[] } | null;
  totals?: BroadcastTotals | null; totals_at?: string | null;
}
export interface BroadcastRecipient {
  contact_id: string; client_id: string | null; in_app_list: boolean; name: string | null; phone: string | null; tag_status: 'pending' | 'tagging' | 'tagged' | 'failed' | null;
  response: Response; groups: FollowUpGroup[];
  mc: { known: boolean; sent: boolean; delivered: boolean; read: boolean; clicked: boolean; last_interaction_at: string | null };
  message_at: string | null; message_error: number | null; anchor_at: string; anchor_source: AnchorSource; window_end: string;
  taps: { caption: string; at: string }[]; tap_count: number; first_tap_at: string | null; typed: number; bot_replies: number;
  first_reply_at: string | null; staff_reply_after_typed: boolean;
  bot_events: { event: string; at: string }[]; linked_requests: { event: string; at: string; task_id: string | null }[]; first_request_at: string | null;
  sales_request: boolean; interest: boolean;
  calls: { inbound: number; inbound_connected: number; outbound: number; outbound_connected: number; after_request: number; last_at: string | null };
  booked: { id: string; created_at: string; date: string | null; status: string | null; linked: boolean }[];
  visits: { id: string; at: string; result: string | null }[]; reservations: { id: string; at: string; status: string | null }[];
  prior: { open_appointment: boolean; visit: boolean; reservation: boolean };
  linked_tasks: { id: string; type: string | null; status: string; result: string | null; created_at: string; scheduled_at: string | null }[]; open_tasks: number;
  checked_at: string | null; pending_check: boolean;
  client: { stage: string | null; status: string | null; owner: string | null; last_activity_at: string | null; next_action_due_at: string | null;
    next: { id: string; type: string | null; at: string | null; status: string; rep: string | null } | null } | null;
}
export interface CollectorHealth { state: 'ok' | 'stale' | 'degraded' | 'off'; heartbeat_at: string | null; last_cycle_at: string | null; last_source_read_at: string | null; error_code: string | null; backlog: number; scanning: boolean }
export interface BroadcastCoverage { recipients: number; checked_since_send: number; never_checked: number; pending: number; oldest_check: string | null; newest_check: string | null }
export interface BroadcastReport extends Broadcast { totals: BroadcastTotals; recipients: BroadcastRecipient[]; collector: CollectorHealth | null; coverage: BroadcastCoverage | null; generated_at: string }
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
  /** The report over a window of days after each recipient's send time (default: the broadcast's own window). */
  report: (id: string, days?: number | null) => rpc<BroadcastReport>('alk_broadcast_report', { p_id: id, p_days: days ?? null }),
  /** Saves the broadcast's default window (days). */
  setWindow: (id: string, days: number) => rpc<Broadcast>('alk_broadcast_set_window', { p_id: id, p_days: days }),
  /** Asks the collector to read this broadcast's ManyChat totals on its next run. */
  requestRefresh: (id: string) => rpc<Broadcast>('alk_broadcast_request_refresh', { p_id: id }),
  /** ManyChat's Sent / Delivered / Read typed in by a manager; null goes back to the numbers read from ManyChat. */
  setStats: (id: string, stats: { sent: number; delivered: number; read: number } | null) => rpc<Broadcast>('alk_broadcast_set_stats',
    { p_id: id, p_sent: stats?.sent ?? null, p_delivered: stats?.delivered ?? null, p_read: stats?.read ?? null }),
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
  invalid_stats: ['Check the numbers: delivered cannot exceed sent, and read cannot exceed delivered.', 'راجع الأرقام: المُسلَّم لا يتجاوز المُرسل، والمقروء لا يتجاوز المُسلَّم.'],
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

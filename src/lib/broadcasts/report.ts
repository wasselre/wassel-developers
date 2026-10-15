/**
 * Broadcast report logic (docs/manychat-broadcasts.md): what each recipient did
 * after the broadcast, grouped by the button(s) they tapped. A client who tapped
 * two buttons is in both branches. Activity under a branch is what the same
 * clients did later — client-level, not proof the button caused it — except
 * items marked linked (a bot request or task that carries this broadcast's id).
 */
import type { BroadcastRecipient, BroadcastReport, FollowUpGroup, Response } from './client';

export type ActivityKey = 'typed' | 'bot_location' | 'bot_interest' | 'bot_visit' | 'asked_sales' | 'linked_request'
  | 'called_in' | 'call_attempted' | 'reached' | 'booked' | 'visited' | 'reserved';

const has = (r: BroadcastRecipient, event: string) => r.bot_events.some((e) => e.event === event) || r.linked_requests.some((e) => e.event === event);

export const ACTIVITIES: { key: ActivityKey; en: string; ar: string; test: (r: BroadcastRecipient) => boolean; linked?: (r: BroadcastRecipient) => boolean }[] = [
  { key: 'typed', en: 'Wrote a message', ar: 'كتب رسالة', test: (r) => r.typed > 0 },
  { key: 'bot_location', en: 'Opened the location', ar: 'فتح الموقع', test: (r) => has(r, 'location') },
  { key: 'bot_interest', en: 'Registered interest', ar: 'سجّل اهتمامه', test: (r) => has(r, 'register_interest') || r.interest },
  { key: 'bot_visit', en: 'Asked to book a visit', ar: 'طلب حجز زيارة', test: (r) => has(r, 'visit_request') },
  { key: 'asked_sales', en: 'Asked for Sales', ar: 'طلب المبيعات', test: (r) => r.sales_request || has(r, 'sales_request') || has(r, 'call_request') },
  { key: 'linked_request', en: 'Call task from this broadcast', ar: 'مهمة اتصال من هذا البث', test: (r) => r.linked_requests.length > 0 || r.linked_tasks.length > 0 },
  { key: 'called_in', en: 'Called us', ar: 'اتصل بنا', test: (r) => r.calls.inbound > 0 },
  { key: 'call_attempted', en: 'We called', ar: 'اتصلنا به', test: (r) => r.calls.outbound > 0 },
  { key: 'reached', en: 'Call connected', ar: 'تم الوصول', test: (r) => r.calls.outbound_connected > 0 || r.calls.inbound_connected > 0 },
  { key: 'booked', en: 'Booked an appointment', ar: 'حجز موعداً', test: (r) => r.booked.length > 0, linked: (r) => r.booked.some((b) => b.linked) },
  { key: 'visited', en: 'Visit recorded', ar: 'زيارة مسجّلة', test: (r) => r.visits.length > 0 },
  { key: 'reserved', en: 'Reservation recorded', ar: 'حجز وحدة مسجّل', test: (r) => r.reservations.length > 0 },
];

export const NO_BUTTON = '__no_button__';

export interface Branch { key: string; caption: string | null; clients: number; taps: number; later: Record<ActivityKey, number>; linked: Partial<Record<ActivityKey, number>> }

/** Recipients of the app list only: ManyChat contacts outside it are counted apart. */
export const listed = (report: Pick<BroadcastReport, 'recipients'>) => report.recipients.filter((r) => r.in_app_list);

const tappedCaptions = (r: BroadcastRecipient) => new Set(r.taps.map((t) => t.caption));

function branch(key: string, caption: string | null, rs: BroadcastRecipient[], taps: number): Branch {
  const later = {} as Record<ActivityKey, number>, linked: Partial<Record<ActivityKey, number>> = {};
  for (const a of ACTIVITIES) {
    later[a.key] = rs.filter(a.test).length;
    if (a.linked) linked[a.key] = rs.filter(a.linked).length;
  }
  return { key, caption, clients: rs.length, taps, later, linked };
}

/** One branch per button of the template (untapped ones too), then the clients who tapped none. */
export function branches(report: Pick<BroadcastReport, 'recipients' | 'totals'>): Branch[] {
  const rs = listed(report);
  const captions = [...(report.totals.button_options ?? [])];
  rs.forEach((r) => r.taps.forEach((t) => { if (!captions.includes(t.caption)) captions.push(t.caption); }));
  const out = captions.map((c) => {
    const who = rs.filter((r) => tappedCaptions(r).has(c));
    return branch(c, c, who, rs.reduce((n, r) => n + r.taps.filter((t) => t.caption === c).length, 0));
  });
  out.push(branch(NO_BUTTON, null, rs.filter((r) => r.tap_count === 0 && r.tag_status === 'tagged'), 0));
  return out;
}

export interface Selection { button?: string | null; activity?: ActivityKey | null; response?: Response | null; group?: FollowUpGroup | null; outside?: boolean }

export function select(report: Pick<BroadcastReport, 'recipients'>, sel: Selection): BroadcastRecipient[] {
  const activity = sel.activity ? ACTIVITIES.find((a) => a.key === sel.activity) : null;
  return report.recipients.filter((r) => {
    if (sel.outside ? r.in_app_list : !r.in_app_list) return false;
    if (sel.button === NO_BUTTON && (r.tap_count > 0 || r.tag_status !== 'tagged')) return false;
    if (sel.button && sel.button !== NO_BUTTON && !tappedCaptions(r).has(sel.button)) return false;
    if (activity && !activity.test(r)) return false;
    if (sel.response && r.response !== sel.response) return false;
    if (sel.group && !r.groups.includes(sel.group)) return false;
    return true;
  });
}

export const RESPONSES: { key: Response; en: string; ar: string; hint: [string, string] }[] = [
  { key: 'responded', en: 'Responded', ar: 'تفاعل', hint: ['Tapped, wrote or used the bot after the broadcast.', 'ضغط أو كتب أو تابع مع البوت بعد البث.'] },
  { key: 'no_response', en: 'No response', ar: 'لم يتفاعل', hint: ['ManyChat delivered it and shows no activity from them since.', 'سلّمه ManyChat ولا يظهر أي نشاط منه بعده.'] },
  { key: 'pending', en: 'Being checked', ar: 'قيد التحقق', hint: ['ManyChat shows activity we have not collected yet.', 'يظهر في ManyChat نشاط لم نجمعه بعد.'] },
  { key: 'not_delivered', en: 'Not delivered', ar: 'لم يُسلَّم', hint: ['Sent by ManyChat but never delivered to WhatsApp.', 'أرسله ManyChat ولم يُسلَّم في واتساب.'] },
  { key: 'not_sent', en: 'Not sent', ar: 'لم يُرسل', hint: ['ManyChat did not send it to them (not opted in, excluded, …).', 'لم يرسله ManyChat (غير مشترك، مستبعد، …).'] },
  { key: 'failed_reported', en: 'Failed (reported)', ar: 'فشل (حسب ManyChat)', hint: ['The message in their chat carries a ManyChat failure code.', 'الرسالة في محادثته عليها رمز فشل من ManyChat.'] },
  { key: 'unknown', en: 'Unknown', ar: 'غير معروف', hint: ['No delivery evidence yet: never counted as no response.', 'لا يوجد دليل تسليم بعد، ولا يُحسب «لم يتفاعل».'] },
  { key: 'not_tagged', en: 'Tag failed', ar: 'تعذّر الوسم', hint: ['The ManyChat tag could not be added.', 'تعذّرت إضافة الوسم في ManyChat.'] },
];

export const GROUPS: { key: FollowUpGroup; en: string; ar: string; hint: [string, string] }[] = [
  { key: 'requested_no_attempt', en: 'Asked for a call — no call attempt since', ar: 'طلب اتصالاً — لم نتصل بعده',
    hint: ['Asked for Sales, a call or a visit; no outbound call after the request, no connected call, no booking, no task result.', 'طلب المبيعات أو اتصالاً أو زيارة؛ لا اتصال منّا بعد الطلب ولا مكالمة متصلة ولا حجز ولا نتيجة مهمة.'] },
  { key: 'tapped_not_contacted', en: 'Tapped — not contacted, no open task', ar: 'ضغط زراً — لم يُتواصل معه ولا مهمة مفتوحة',
    hint: ['Tapped a button; no call either way connected or attempted, no booking, and no open follow-up task.', 'ضغط زراً؛ لا اتصال منّا ولا مكالمة متصلة ولا حجز ولا مهمة متابعة مفتوحة.'] },
  { key: 'attempted_not_reached', en: 'We called — not reached', ar: 'اتصلنا — لم نصل إليه',
    hint: ['Outbound calls, none connected, and no booking.', 'اتصالات منّا لم يتصل أي منها، ولا حجز.'] },
  { key: 'wrote_no_staff_reply', en: 'Wrote — no staff reply', ar: 'كتب — لم يرد عليه موظف',
    hint: ['Typed a message; no Live Chat reply from the team after it.', 'كتب رسالة؛ لا رد من الفريق في المحادثة بعدها.'] },
  { key: 'booked_outcome_missing', en: 'Appointment passed — outcome not recorded', ar: 'مر الموعد — لم تُسجَّل النتيجة',
    hint: ['The appointment date passed, its status is still open and no visit is recorded. Not assumed attended.', 'مر موعده وحالته ما زالت مفتوحة ولا زيارة مسجّلة. لا يُفترض أنه حضر.'] },
  { key: 'data_pending', en: 'Data still being collected', ar: 'البيانات قيد الجمع',
    hint: ['ManyChat shows activity after the broadcast that the app has not read yet.', 'يظهر في ManyChat نشاط بعد البث لم يقرأه النظام بعد.'] },
];

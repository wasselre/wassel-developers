/**
 * The browser's side of /api/ejar (src/lib/ejar/routeActions.ts): one action per call, with every
 * refusal in plain Arabic and English. Screens show these controls only while `serviceOn(EJAR_SERVICE)`
 * (product rule 10), so a company without the Ejar service sees the honest "not switched on yet".
 */
import { supabase } from '@/lib/supabase';
import { ACTIVATION_ERRORS } from './errors';

export const EJAR_SERVICE = '/api/ejar';

export interface EjarRouteAnswer {
  ok?: boolean;
  activation_status?: string;
  request_number?: string;
  ejar_status?: string;
  status_date?: string | null;
  /** A send's progress (send_lease): never Ejar's ids or anyone's identity number. */
  journey?: EjarSendView;
  warnings?: Array<{ code: string; archiveBy?: string }>;
}

export interface EjarSendView {
  status: 'running' | 'unknown' | 'refused' | 'failed' | 'awaiting_parties' | 'registered' | 'archived';
  step: string;
  contract_number: string | null;
  pdf_saved: boolean;
  archive_by: string | null;
  refusal: { code: string; step: string | null; owners: string[] } | null;
}

/** Words for every code /api/ejar can answer with, [Arabic, English]. */
export const EJAR_ROUTE_WORDS: Record<string, [string, string]> = {
  unknown_action: ['هذا الطلب غير معروف.', 'This request is not known.'],
  operation_required: ['اختر خطوة إيجار أولاً.', 'Choose an Ejar step first.'],
  ejar_not_configured: ['الربط مع إيجار غير مُعدّ في هذه الشركة بعد. يتواصل الدعم الفني مع وصل.', 'The Ejar connection is not set up for this company yet. Technical support contacts Wassel.'],
  ejar_link_open: ['يوجد طلب ربط مفتوح أو المكتب مرتبط بالفعل.', 'A link request is already open, or the office is already linked.'],
  ejar_office_incomplete: ['أكمل بيانات المكتب قبل إرسال الطلب.', 'Complete the office details before sending the request.'],
  ejar_office_missing: ['احفظ السجل التجاري وترخيص فال أولاً.', 'Save the CR and FAL licence first.'],
  ejar_activation_refused: ['رفض إيجار طلب الربط.', 'Ejar refused the link request.'],
  ejar_no_request: ['لا يوجد طلب ربط بانتظار الموافقة.', 'There is no link request waiting for approval.'],
  ejar_not_linked: ['المكتب غير مرتبط بإيجار بعد، فلا يمكن قراءة حالة العقد.', 'The office is not linked to Ejar yet, so the contract\'s status cannot be read.'],
  ejar_status_not_registered: ['تُقرأ الحالة فقط لعقد موثّق في إيجار ومعه رقمه.', 'Only a contract registered on Ejar, with its number, can be checked.'],
  ejar_operation_not_found: ['خطوة إيجار هذه غير متاحة.', 'This Ejar step is not available.'],
  ejar_unavailable: ['إيجار لا يستجيب الآن. لم يتغير شيء. حاول بعد قليل.', 'Ejar is not answering right now. Nothing changed. Try again shortly.'],
  ejar_credentials: ['رفض إيجار بيانات دخول وصل. يتواصل الدعم الفني مع وصل.', 'Ejar refused Wassel\'s sign-in. Technical support contacts Wassel.'],
  ejar_refused: ['رفض إيجار الطلب.', 'Ejar refused the request.'],
  ejar_service_unreachable: ['تعذّر الوصول إلى خدمة إيجار في وصل. لم يتغير شيء. حاول مرة أخرى.', 'Wassel\'s Ejar service could not be reached. Nothing changed. Try again.'],
  ejar_refused_locally: ['لم يُرسل الطلب لأن بياناته غير مكتملة.', 'The request was not sent because its details are incomplete.'],
  permission_required: ['ليست لديك صلاحية لهذا الإجراء.', 'You do not have permission for this.'],
  sign_in_required: ['سجّل الدخول أولاً.', 'Sign in first.'],
  database_error: ['تعذّر الحفظ. لم يتغير شيء. حاول مرة أخرى.', 'Could not save. Nothing changed. Try again.'],
  // Sending a lease (send_lease).
  lease_required: ['اختر عقداً أولاً.', 'Choose a lease first.'],
  lease_not_found: ['هذا العقد غير متاح.', 'This lease is not available.'],
  ejar_fees_payer: ['اختر من يدفع رسوم إيجار.', 'Choose who pays Ejar\'s fee.'],
  ejar_brokerage_missing: ['لا توجد اتفاقية وساطة سارية في إيجار بين المكتب والمالك. أنشئها في موقع إيجار ثم أرسل مرة أخرى. لم يُرسل شيء.', 'There is no active brokerage agreement on Ejar between the office and the owner. Create it on Ejar\'s website, then send again. Nothing was sent.'],
  ejar_not_ready: ['ينقص العقد بيانات يطلبها إيجار. أكملها ثم أرسل.', 'The lease still lacks details Ejar needs. Complete them, then send.'],
  ejar_property_not_on_ejar: ['المبنى أو الوحدة غير مسجلين في إيجار بعد.', 'The building or unit is not registered on Ejar yet.'],
  ejar_registered_by_hand: ['هذا العقد مسجّل، أو قيد التسجيل، يدوياً في سجل إيجار؛ لا يُرسل مرة ثانية.', 'This lease is registered, or being registered, by hand in the Ejar log; it is not sent a second time.'],
  ejar_already_on_ejar: ['لهذا العقد رقم إيجار بالفعل.', 'This lease already has its Ejar number.'],
  ejar_send_running: ['يُرسل هذا العقد إلى إيجار الآن. انتظر قليلاً ثم أعد المحاولة.', 'This lease is being sent to Ejar now. Wait a moment, then try again.'],
  ejar_draft_archived: ['أرشف إيجار المسودة لأنها لم تُحدَّث 7 أيام. أرسل مرة أخرى لبدء مسودة جديدة.', 'Ejar archived the draft after 7 days without an update. Send again to start a new draft.'],
  ejar_unknown_draft: ['لا نعرف إن أنشأ إيجار المسودة: توجد أكثر من مسودة مطابقة. راجعها في موقع إيجار قبل الإرسال.', 'We cannot tell whether Ejar made the draft: more than one draft matches. Check them on Ejar\'s website before sending.'],
  ejar_property_acknowledgement: ['ينتظر إيجار موافقة المالك على العقار. أرسل مرة أخرى بعد موافقته.', 'Ejar is waiting for the owner to acknowledge the property. Send again once they have.'],
  ejar_contract_rejected: ['رفض أحد الأطراف العقد في إيجار.', 'A party rejected the contract on Ejar.'],
  ejar_contract_archived: ['أرشف إيجار العقد قبل موافقة الأطراف.', 'Ejar archived the contract before the parties approved it.'],
  ejar_journey_not_found: ['هذا الإرسال إلى إيجار غير متاح.', 'This send to Ejar is not available.'],
  // Warnings with a send.
  draft_archive_soon: ['يؤرشف إيجار المسودة بعد 7 أيام بلا تحديث؛ أكمل الإرسال قبل ذلك.', 'Ejar archives a draft after 7 days without an update; finish the send before then.'],
  pdf_not_offered: ['وثّق إيجار العقد لكنه لم يتح ملفه بعد. أعد المحاولة لاحقاً.', 'Ejar registered the contract but has not offered its file yet. Try again later.'],
};

/** What a send's progress says, [Arabic, English]; an unknown answer is never called sent or failed. */
export const EJAR_SEND_STATUS: Record<EjarSendView['status'], [string, string]> = {
  running: ['قيد الإرسال', 'Sending'],
  unknown: ['لا نعرف بعد إن وصلت آخر خطوة؛ الإرسال التالي يتحقق من إيجار أولاً ولا يكررها.', 'Not yet known whether the last step reached Ejar; the next send checks Ejar first and never repeats it.'],
  refused: ['أوقف إيجار الإرسال', 'Ejar stopped the send'],
  failed: ['تعذّر الوصول إلى إيجار؛ لم يتغير شيء', 'Ejar could not be reached; nothing changed'],
  awaiting_parties: ['أُرسل؛ ينتظر موافقة الأطراف برسالة من إيجار', 'Sent; waiting for the parties to approve by Ejar\'s SMS'],
  registered: ['وثّقه إيجار', 'Registered on Ejar'],
  archived: ['أرشف إيجار المسودة', 'Ejar archived the draft'],
};

/** Ejar's contract states (UAT-22) in words. An unknown state is shown as Ejar sent it. */
export const EJAR_CONTRACT_STATUS: Record<string, [string, string]> = {
  draft: ['مسودة', 'Draft'],
  submitted: ['مُقدَّم بانتظار الأطراف', 'Submitted, waiting for the parties'],
  active: ['ساري', 'Active'],
  rejected: ['مرفوض', 'Rejected'],
  terminated: ['منتهٍ بالفسخ', 'Terminated'],
  archived: ['مؤرشف', 'Archived'],
  expired: ['منتهي المدة', 'Expired'],
};

export function contractStatusText(status: string, ar: boolean): string {
  const w = EJAR_CONTRACT_STATUS[status];
  return w ? w[ar ? 0 : 1] : status;
}

export class EjarRouteError extends Error {
  constructor(message: string, readonly code: string, readonly status: number) {
    super(message);
    this.name = 'EjarRouteError';
  }
}

interface ErrorBody { error?: string; ejar?: { ar?: string | null; en?: string | null; code?: string | null }; missing?: string[]; owners?: string[] }

/** The plain sentence for a refusal: Ejar's own words when it sent them, then ours, never a code. */
export function ejarRouteMessage(body: ErrorBody, ar: boolean): string {
  const ours = EJAR_ROUTE_WORDS[body.error ?? ''] ?? EJAR_ROUTE_WORDS.ejar_refused!;
  const code = body.ejar?.code ?? '';
  const theirs = (ar ? body.ejar?.ar : body.ejar?.en) ?? (ACTIVATION_ERRORS[code]?.[ar ? 'ar' : 'en'] ?? null);
  // A missing brokerage agreement names the owner (A11).
  const owners = body.owners?.filter(Boolean).join(ar ? '، ' : ', ');
  const ourText = owners ? `${ours[ar ? 0 : 1]} ${ar ? 'المالك' : 'Owner'}: ${owners}.` : ours[ar ? 0 : 1];
  return theirs ? `${ourText} ${theirs}` : ourText;
}

async function authHeaders(): Promise<Record<string, string>> {
  if (!supabase) return {};
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export async function ejarRoute(action: 'activate' | 'check_link' | 'contract_status' | 'send_lease', body: Record<string, unknown>, ar: boolean): Promise<EjarRouteAnswer> {
  let res: Response;
  try {
    res = await fetch(EJAR_SERVICE, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(await authHeaders()) }, body: JSON.stringify({ ...body, action }) });
  } catch {
    throw new EjarRouteError(ar ? 'انقطع الاتصال. تحقق من الشبكة وحاول مرة أخرى.' : 'The connection dropped. Check the network and try again.', 'network', 0);
  }
  const json = (await res.json().catch(() => ({}))) as EjarRouteAnswer & ErrorBody;
  if (!res.ok || json.error) {
    // No code means the answer did not come from /api/ejar (a gateway page, a missing route): never say Ejar refused.
    const known = json.error ? json : { error: 'ejar_service_unreachable' };
    throw new EjarRouteError(ejarRouteMessage(known, ar), known.error!, res.status);
  }
  return json;
}

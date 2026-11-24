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

interface ErrorBody { error?: string; ejar?: { ar?: string | null; en?: string | null; code?: string | null }; missing?: string[] }

/** The plain sentence for a refusal: Ejar's own words when it sent them, then ours, never a code. */
export function ejarRouteMessage(body: ErrorBody, ar: boolean): string {
  const ours = EJAR_ROUTE_WORDS[body.error ?? ''] ?? EJAR_ROUTE_WORDS.ejar_refused!;
  const code = body.ejar?.code ?? '';
  const theirs = (ar ? body.ejar?.ar : body.ejar?.en) ?? (ACTIVATION_ERRORS[code]?.[ar ? 'ar' : 'en'] ?? null);
  return theirs ? `${ours[ar ? 0 : 1]} ${theirs}` : ours[ar ? 0 : 1];
}

async function authHeaders(): Promise<Record<string, string>> {
  if (!supabase) return {};
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export async function ejarRoute(action: 'activate' | 'check_link' | 'contract_status', body: Record<string, unknown>, ar: boolean): Promise<EjarRouteAnswer> {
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

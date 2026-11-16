// The automatic Hatif onboarding screen's model (Sales V1 S6): which step is where, and every failure in plain words.
// Pure: the screen (HatifOnboarding.tsx) and its tests read this; the server state comes from
// app_telephony_onboarding_status through /api/telephony/connection?flow=onboarding.

export type OnboardingStep = 'details' | 'mobile_code' | 'email_code' | 'plan' | 'number' | 'payment' | 'contract' | 'webhook' | 'cancelled' | 'manual' | 'finished';

export interface OnboardingView {
  id: string;
  step: OnboardingStep;
  company_name_ar: string;
  company_name_en: string;
  cr_number: string | null;
  business_size: number | null;
  owner_name: string;
  email: string;
  mobile: string | null;
  terms_accepted: boolean;
  registration_started: boolean;
  mobile_code_sent_at: string | null;
  mobile_verified: boolean;
  email_required: boolean | null;
  email_code_sent_at: string | null;
  email_verified: boolean;
  key_saved: boolean;
  connection_id: string | null;
  plan_id: string | null;
  plan_name_ar: string;
  plan_name_en: string;
  plan_price: number | null;
  plan_setup_fee: number | null;
  billing_cycle: string;
  number_type: string | null;
  number_region: string | null;
  phone_number_id: string | null;
  phone_number: string | null;
  quote_status: string | null;
  quote_amount: number | null;
  quote_vat: number | null;
  quote_total: number | null;
  payment_url: string | null;
  quote_expires_at: string | null;
  earlier_quotes?: EarlierQuote[];
  registration_expires_at?: string | null;
  paid: boolean;
  activation_url: string | null;
  number_status: number | null;
  contract_signed: boolean;
  number_active: boolean;
  last_error: string | null;
  last_error_at: string | null;
  consecutive_failures: number;
  needs_help: boolean;
  updated_at: string;
}

export interface EarlierQuote { plan_name_ar: string; plan_name_en: string; phone_number: string | null; quote_total: number | null; payment_url: string | null; quote_expires_at: string | null }
export interface OnboardingPrefill { company_name_ar?: string; company_name_en?: string; cr_number?: string; owner_name?: string; email?: string }
export interface OnboardingState { onboarding: OnboardingView | null; other_connection: boolean; prefill?: OnboardingPrefill; partner_ready?: boolean }
export interface HatifPlanOption { id: string; nameAr: string; nameEn: string; price: number; setupFee: number; billingCycleType: string; includedNumberChoices: string[] }
export interface HatifNumberOption { id: string; number: string; type: string; region: string }

export type StepKey = 'details' | 'mobile_code' | 'email_code' | 'key' | 'plan' | 'number' | 'payment' | 'contract' | 'webhook';
export type StepState = 'done' | 'current' | 'waiting_hatif' | 'needs_help' | 'later';
export const STEP_ORDER: StepKey[] = ['details', 'mobile_code', 'email_code', 'key', 'plan', 'number', 'payment', 'contract', 'webhook'];

const TITLES: Record<StepKey, [string, string]> = {
  details: ['بيانات الشركة', 'Company details'],
  mobile_code: ['رمز الجوال', 'Mobile code'],
  email_code: ['رمز البريد', 'Email code'],
  key: ['مفتاح الربط', 'Connection key'],
  plan: ['الباقة', 'Plan'],
  number: ['الرقم', 'Number'],
  payment: ['الدفع', 'Payment'],
  contract: ['العقد', 'Contract'],
  webhook: ['ربط المكالمات', 'Connect calls'],
};
export const stepTitle = (step: StepKey, isAr: boolean) => TITLES[step][isAr ? 0 : 1];

/** Failures that wait on Hatif rather than on the person. */
const WAITING_FOR_HATIF = new Set(['not_configured', 'no_agreement', 'access_not_granted']);

function currentKey(view: OnboardingView | null): StepKey {
  if (!view) return 'details';
  if (view.step === 'email_code' && view.email_verified && !view.key_saved) return 'key';
  if (view.step === 'cancelled' || view.step === 'manual' || view.step === 'finished') return 'details';
  return view.step;
}

export function stepStates(view: OnboardingView | null): Array<{ key: StepKey; state: StepState }> {
  const current = currentKey(view);
  const index = STEP_ORDER.indexOf(current);
  const here: StepState = view?.needs_help ? 'needs_help' : waitingForHatif(view?.last_error) ? 'waiting_hatif' : 'current';
  return STEP_ORDER.map((key, i) => ({ key, state: i < index ? 'done' : i > index ? 'later' : here }));
}

export function currentStep(view: OnboardingView | null): StepKey { return currentKey(view); }

const FAILURES: Record<string, [string, string]> = {
  not_configured: [
    'بانتظار هاتف: الربط التلقائي مع هاتف لم يُفعَّل لشركتك بعد. لم يُرسَل شيء، وبياناتك محفوظة هنا. سنكمل من هذه الخطوة حين يُفعَّل.',
    'Waiting for Hatif: automatic set-up with Hatif is not switched on for your company yet. Nothing was sent and your details are kept here. You will continue from this step once it is on.'],
  wrong_code: ['الرمز غير صحيح أو انتهت صلاحيته. اكتب الرمز الأحدث، أو اطلب رمزاً جديداً.', 'That code is wrong or has expired. Type the latest code, or ask for a new one.'],
  too_many_codes: ['طُلبت رموز كثيرة في دقيقة واحدة. انتظر دقيقة ثم اطلب رمزاً جديداً. الرمز السابق ما زال صالحاً إن لم تنتهِ مدته.', 'Too many codes were asked for in one minute. Wait a minute, then ask again. The last code still works if it has not expired.'],
  mobile_elsewhere: ['هذا الجوال في تسجيل مفتوح مع جهة أخرى لدى هاتف. استخدم جوالاً آخر، أو تواصل مع دعم وصّل ليحلّها مع هاتف.', 'This mobile is in an open registration with someone else at Hatif. Use another mobile, or contact Wassel support to sort it out with Hatif.'],
  detail_refused: ['رفض هاتف أحد البيانات: غالباً السجل التجاري أو البريد مستخدم في حساب آخر. صحّحه ثم أعد الإرسال.', 'Hatif refused a detail, usually a CR number or email already used by another account. Correct it, then send again.'],
  not_verified: ['لم يُؤكَّد أحد الرمزين بعد. أكّد رمز الجوال ثم رمز البريد.', 'A code is not confirmed yet. Confirm the mobile code, then the email code.'],
  no_agreement: ['بانتظار هاتف: اتفاقية الشراكة بين وصّل وهاتف لم تُفعَّل بعد، فلا يمكن إنشاء الحساب الآن. رمزاك مؤكَّدان ومحفوظان؛ أعد المحاولة لاحقاً.', 'Waiting for Hatif: the Wassel–Hatif partner agreement is not active yet, so the account cannot be created now. Both codes are confirmed and kept; try again later.'],
  not_found: ['لم يجد هاتف هذا التسجيل. يحتاج مساعدة من دعم وصّل.', 'Hatif could not find this registration. Wassel support needs to help.'],
  plan_not_eligible: ['هذه الباقة غير متاحة لحسابك. اختر باقة أخرى.', 'This plan is not available for your account. Choose another plan.'],
  number_unavailable: ['هذا الرقم لم يعد متاحاً. اعرض الأرقام مرة أخرى واختر غيره.', 'This number is no longer available. Show the numbers again and choose another.'],
  access_not_granted: ['بانتظار هاتف: لم يُفعَّل وصول وصّل إلى حسابك في هاتف بعد. افتح تطبيق هاتف ووافق على وصول وصّل إن طُلب منك، ثم أعد المحاولة.', 'Waiting for Hatif: Wassel’s access to your Hatif account is not active yet. Open Hatif and allow Wassel if you are asked, then try again.'],
  trial_no_contract: ['العقد يظهر بعد الدفع. أكمل الدفع أولاً، ثم افتح العقد.', 'The contract appears after payment. Finish paying first, then open the contract.'],
  link_revoked: ['أُلغي رابط العقد من حساب هاتف. يستطيع مالك حساب هاتف وحده إصدار رابط جديد من تطبيق هاتف. يحتاج مساعدة.', 'The contract link was cancelled in Hatif. Only the Hatif account owner can issue a new one in Hatif. Needs help.'],
  wrong_credentials: ['رفض هاتف مفتاح الربط. يحتاج مساعدة من دعم وصّل؛ لم يُحذف شيء.', 'Hatif rejected the connection key. Wassel support needs to help; nothing was deleted.'],
  unavailable: ['هاتف لا يجيب الآن. لم يضع شيء مما أدخلته؛ أعد المحاولة بعد قليل.', 'Hatif is not answering right now. Nothing you entered is lost; try again shortly.'],
  invalid_response: ['وصلت من هاتف إجابة غير مفهومة. يحتاج مساعدة من دعم وصّل.', 'Hatif sent an answer Wassel could not read. Wassel support needs to help.'],
  request_failed: ['لم تكتمل الخطوة. تحقق من الاتصال ثم أعد المحاولة؛ ما أدخلته ما زال هنا.', 'The step did not finish. Check your connection and try again; what you entered is still here.'],
};
export function failureText(code: string | null | undefined, isAr: boolean): string {
  const entry = FAILURES[code ?? ''] ?? FAILURES.request_failed!;
  return entry[isAr ? 0 : 1];
}
export const waitingForHatif = (code: string | null | undefined) => !!code && WAITING_FOR_HATIF.has(code);

export const NEEDS_HELP_TEXT: [string, string] = [
  'يحتاج مساعدة: توقفت هذه الخطوة بعد عدة محاولات. ما أدخلته محفوظ، ولم يُدفع شيء. تواصل مع دعم وصّل، أو أعد المحاولة.',
  'Needs help: this step stopped after several tries. What you entered is kept and nothing was paid. Contact Wassel support, or try again.',
];

export const BUSINESS_SIZE_OPTIONS: Array<{ value: string; ar: string; en: string }> = [
  { value: '5', ar: 'شخص واحد', en: 'Just me' },
  { value: '1', ar: '2 إلى 5', en: '2 to 5' },
  { value: '2', ar: '6 إلى 9', en: '6 to 9' },
  { value: '3', ar: '10 إلى 50', en: '10 to 50' },
  { value: '4', ar: 'أكثر من 50', en: 'More than 50' },
];
export const NUMBER_TYPE_OPTIONS: Array<{ value: string; ar: string; en: string }> = [
  { value: 'FixedNumber', ar: 'رقم ثابت', en: 'Landline' },
  { value: 'MobileNumber', ar: 'رقم جوال', en: 'Mobile' },
  { value: 'UnifiedNumber', ar: 'رقم موحّد 9200', en: 'Unified 9200' },
  { value: 'TollFreeNumber', ar: 'رقم مجاني 800', en: 'Toll-free 800' },
];
export const REGION_OPTIONS: Array<{ value: string; ar: string; en: string }> = [
  { value: 'Riyadh', ar: 'الرياض', en: 'Riyadh' },
  { value: 'Western', ar: 'الغربية', en: 'Western' },
  { value: 'Eastern', ar: 'الشرقية', en: 'Eastern' },
  { value: 'Northern', ar: 'الشمالية', en: 'Northern' },
  { value: 'Qassim', ar: 'القصيم', en: 'Qassim' },
  { value: 'Southern', ar: 'الجنوبية', en: 'Southern' },
];

/** Hatif's amounts are milli-SAR (1 SAR = 1000). */
export const riyals = (milli: number | null) => milli === null ? null : Math.round(milli) / 1000;

export function billingCycleText(cycle: string, isAr: boolean): string {
  if (/month/i.test(cycle)) return isAr ? 'شهرياً' : 'a month';
  if (/year|annual/i.test(cycle)) return isAr ? 'سنوياً' : 'a year';
  return '';
}

/** Which permission each step needs, for the disabled reason (W7). */
export const STEP_PERMISSION: Record<StepKey, 'calls.connection_manage.hatif_register' | 'calls.connection_manage.hatif_plan' | 'calls.connection_manage.hatif_number' | 'calls.connection_manage.hatif_contract' | 'calls.connection_manage'> = {
  details: 'calls.connection_manage.hatif_register', mobile_code: 'calls.connection_manage.hatif_register', email_code: 'calls.connection_manage.hatif_register', key: 'calls.connection_manage.hatif_register',
  plan: 'calls.connection_manage.hatif_plan', number: 'calls.connection_manage.hatif_number', payment: 'calls.connection_manage.hatif_plan', contract: 'calls.connection_manage.hatif_contract', webhook: 'calls.connection_manage',
};
const PERMISSION_NAMES: Record<string, [string, string]> = {
  'calls.connection_manage.hatif_register': ['فتح حساب هاتف', 'Open a Hatif account'],
  'calls.connection_manage.hatif_plan': ['اختيار باقة هاتف وفتح رابط الدفع', 'Choose the Hatif plan and open its payment link'],
  'calls.connection_manage.hatif_number': ['اختيار رقم هاتف', 'Choose the Hatif phone number'],
  'calls.connection_manage.hatif_contract': ['فتح عقد هاتف ومتابعته', 'Open and follow the Hatif contract'],
  'calls.connection_manage': ['إدارة ربط الاتصال', 'Manage the phone connection'],
};
export function missingPermissionText(key: string, isAr: boolean): string {
  const name = PERMISSION_NAMES[key]?.[isAr ? 0 : 1] ?? key;
  return isAr ? `تحتاج صلاحية «${name}». اطلبها من مالك مساحة العمل التقنية.` : `You need the “${name}” permission. Ask the Technical workspace owner.`;
}

/** Numbers as people read them (B6.7): mobiles through the standard formatter, Saudi landlines as "011 000 0001". */
export function numberText(value: string | null, formatMobile: (value: string) => string): string {
  if (!value) return '';
  if (/^\+9661\d{8}$/.test(value)) { const local = `0${value.slice(4)}`; return `${local.slice(0, 3)} ${local.slice(3, 6)} ${local.slice(6)}`; }
  return formatMobile(value);
}

/** True once a time Hatif gave has passed (the registration or a payment link). */
export function hasExpired(at: string | null | undefined, now = Date.now()): boolean {
  const value = at ? Date.parse(at) : NaN;
  return Number.isFinite(value) && value <= now;
}

/** What a person gives support when a step needs help: a short id, no personal data. The server logs the error
 *  code against the same reference (api/_lib/telephony/onboarding.ts), so support can look it up (UI-S6-10). */
export function supportReference(view: Pick<OnboardingView, 'id'>): string {
  return `HATIF-${view.id.slice(0, 8).toUpperCase()}`;
}

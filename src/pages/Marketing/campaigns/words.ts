/**
 * The Campaigns section's words (Arabic first, written as Arabic; English beside it) and the small rules its screens
 * share: what a status, a platform or a waiting reason is called, how a database refusal reads, and the period.
 */
import { addDays, toDateValue } from '@/components/ui/standard/dates';
import { CampaignError, type ActionKind, type ActionStatus, type ApprovalStatus, type CampaignCost, type CampaignRow, type GoalKind, type OfflineMedium, type Platform, type WaitingFor } from '@/lib/marketingCampaigns/api';

export type Pair = readonly [ar: string, en: string];
export const say = (ar: boolean, pair: Pair | undefined, fallback = '') => (pair ? pair[ar ? 0 : 1] : fallback);

export const PLATFORM_WORDS: Record<Platform | 'offline' | 'reserve', Pair> = {
  meta: ['ميتا', 'Meta'], google_ads: ['جوجل', 'Google Ads'], tiktok: ['تيك توك', 'TikTok'], snapchat: ['سناب شات', 'Snapchat'],
  linkedin: ['لينكدإن', 'LinkedIn'], x: ['إكس', 'X'], offline: ['تكاليف مسجّلة', 'Recorded costs'], reserve: ['احتياطي للتجربة', 'Test reserve'],
};
export const platformWord = (ar: boolean, key: string) => say(ar, PLATFORM_WORDS[key as Platform], key);

export const MEDIUM_WORDS: Record<OfflineMedium, Pair> = {
  billboard: ['لوحة طرق', 'Billboard'], exhibition: ['معرض', 'Exhibition'], brochure: ['بروشور', 'Brochure'], sms: ['رسائل نصية', 'SMS'],
  print: ['إعلان مطبوع', 'Print'], radio: ['إذاعة', 'Radio'], event: ['فعالية', 'Event'], other: ['وسيلة أخرى', 'Other'],
};

export const STATUS_WORDS: Record<CampaignRow['status'], Pair> = {
  planning: ['قيد التجهيز', 'Planning'], active: ['نشطة', 'Running'], paused: ['متوقفة مؤقتاً', 'Paused'], done: ['انتهت', 'Ended'], cancelled: ['أُلغيت', 'Cancelled'],
};
export type StatusTone = 'success' | 'sand' | 'quiet' | 'danger';
/** A campaign's status as a chip: a proposal waiting for approval says so before anything else. */
export function campaignStatus(c: Pick<CampaignRow, 'status' | 'proposal' | 'archived'>, ar: boolean): { label: string; tone: StatusTone } {
  if (c.archived) return { label: ar ? 'مؤرشفة' : 'Archived', tone: 'quiet' };
  if (c.proposal?.status === 'proposed') return { label: ar ? 'بانتظار الاعتماد' : 'Waiting for approval', tone: 'sand' };
  const tone: StatusTone = c.status === 'active' ? 'success' : c.status === 'paused' ? 'sand' : 'quiet';
  return { label: say(ar, STATUS_WORDS[c.status], c.status), tone };
}

export const LIST_STATUS: { value: 'running' | 'approval' | 'planning' | 'ended' | 'all'; words: Pair }[] = [
  { value: 'running', words: ['النشطة', 'Running'] }, { value: 'approval', words: ['بانتظار الاعتماد', 'Waiting for approval'] },
  { value: 'planning', words: ['قيد التجهيز', 'Planning'] }, { value: 'ended', words: ['المنتهية', 'Ended'] }, { value: 'all', words: ['كل الحالات', 'Every status'] },
];

export const GOAL_WORDS: Record<GoalKind, Pair> = {
  sell_units: ['بيع وحدات', 'Sell units'], visits: ['زيارات للموقع', 'Site visits'], waitlist: ['قائمة اهتمام', 'Waiting list'], awareness: ['حضور وثقة', 'Awareness'],
};
export const GOALS = Object.keys(GOAL_WORDS) as GoalKind[];

export const COST_WORDS: Record<CampaignCost['kind'], Pair> = {
  media: ['مساحة إعلانية', 'Media space'], print: ['طباعة', 'Printing'], production: ['إنتاج', 'Production'], event: ['فعالية', 'Event'], sms: ['رسائل نصية', 'SMS'], other: ['تكلفة أخرى', 'Other'],
};
export const COST_KINDS = Object.keys(COST_WORDS) as CampaignCost['kind'][];

export const ACTION_WORDS: Record<ActionKind, Pair> = {
  pause: ['إيقاف إعلان', 'Pause an ad'], resume: ['إعادة تشغيل', 'Turn back on'], shift_budget: ['نقل ميزانية', 'Move budget'], raise_budget: ['زيادة الميزانية', 'Raise the budget'],
  stop_campaign: ['إيقاف الحملة', 'Stop the campaign'], launch: ['إطلاق الحملة', 'Launch the campaign'], note: ['ملاحظة', 'Note'],
};
/** An action's heading: a launch says where it launches, any other change names its platform. */
export function actionTitle(ar: boolean, kind: ActionKind, platform: string | null): string {
  const what = say(ar, ACTION_WORDS[kind], kind);
  if (!platform || platform === 'offline') return what;
  const where = platformWord(ar, platform);
  if (kind === 'launch') return ar ? `إطلاق الحملة على ${where}` : `Launch the campaign on ${where}`;
  return `${what} · ${where}`;
}
export const ACTION_STATUS_WORDS: Record<ActionStatus, [string, string, StatusTone]> = {
  proposed: ['يحتاج قرارك', 'Needs your decision', 'sand'], approved: ['اعتُمد', 'Approved', 'quiet'], waiting: ['ينتظر', 'Waiting', 'sand'],
  done: ['نُفّذ', 'Done', 'success'], failed: ['تعذّر', 'Failed', 'danger'], refused: ['رُفض', 'Refused', 'quiet'], cancelled: ['أُلغي', 'Cancelled', 'quiet'],
};
export const SOURCE_WORDS: Record<'agent' | 'rule' | 'person', Pair> = { agent: ['الوكيل', 'The agent'], rule: ['قاعدة', 'A rule'], person: ['شخص من الفريق', 'A team member'] };
export const MODE_WORDS: Record<'act' | 'suggest' | 'log', Pair> = { act: ['ينفّذ بنفسه', 'Acts'], suggest: ['يقترح', 'Suggests'], log: ['يسجّل فقط', 'Records only'] };
export const WAITING_WORDS: Record<WaitingFor, Pair> = {
  platform_changes_off: ['تغيير الإعلانات لدى المنصة غير مفعّل لهذه الشركة', 'Changing ads at the platform is not switched on for this company'],
  spending_off: ['الصرف الإعلاني غير مفعّل لهذه الشركة', 'Ad spending is not switched on for this company'],
  launch_by_person: ['يطلقها شخص من صفحة المنصة', 'A person launches it from the platform page'],
  not_supported_on_platform: ['المنصة لا تتيح هذا التغيير', 'The platform does not allow this change'],
  budget_approval: ['ينتظر اعتماد الميزانية', 'Waiting for the budget to be approved'],
  no_platform_object: ['لم تُنشأ الحملة لدى المنصة بعد', 'The campaign is not at the platform yet'],
};

/** What a database refusal means for the person, with what to do (W4, W5): never its code. */
const DETAIL: Record<string, Pair> = {
  name: ['اكتب اسماً للحملة لا يزيد على 160 حرفاً.', 'Give the campaign a name of up to 160 characters.'],
  platforms: ['اختر من المنصات المعروضة فقط.', 'Choose from the platforms shown.'],
  platform: ['اختر من المنصات المعروضة فقط.', 'Choose from the platforms shown.'],
  offline_medium: ['اختر الوسيلة: لوحة، معرض، بروشور أو غيرها.', 'Choose the medium: a billboard, an exhibition, a brochure or another.'],
  budget: ['اكتب ميزانية أكبر من صفر.', 'Enter a budget above zero.'],
  amount: ['اكتب مبلغاً أكبر من صفر.', 'Enter an amount above zero.'],
  kind: ['اختر نوع التكلفة.', 'Choose the kind of cost.'],
  status: ['اختر حالة من الحالات المعروضة.', 'Choose one of the statuses shown.'],
  goal: ['اختر هدف الحملة.', 'Choose the campaign goal.'],
  project: ['اختر مشروعاً تراه في التسويق.', 'Choose a project you can see in Marketing.'],
  destination: ['اختر أين يذهب الرابط.', 'Choose where the link goes.'],
  limits: ['راجع حدود الوكيل: النقل من 0 إلى 50%، والإيقاف بعد 1 إلى 100 زيارة.', 'Check the agent limits: moving 0 to 50%, pausing after 1 to 100 visits.'],
  state: ['اختر تشغيل الوكيل أو إيقافه.', 'Choose to turn the agent on or off.'],
};
const CODE: Record<string, Pair> = {
  access_denied: ['لا تملك صلاحية هذا الإجراء. يمنحها مدير التسويق من إعدادات الأدوار.', 'Your role does not allow this. A marketing manager can grant it in Roles settings.'],
  campaign_not_found: ['الحملة غير موجودة أو لم تعد متاحة لك.', 'The campaign does not exist or is no longer available to you.'],
  budget_request_open: ['للحملة طلب ميزانية ينتظر القرار. يُقرَّر أولاً، ثم اطلب غيره.', 'The campaign already has a budget request waiting. Once it is decided, you can ask again.'],
  budget_request_decided: ['قرّر أحد غيرك في هذا الطلب قبلك. حدّثنا الصفحة.', 'Someone else already decided this request. The page is up to date now.'],
  budget_request_missing: ['هذا الطلب لم يعد موجوداً.', 'This request no longer exists.'],
  approval_path_open: ['لم يكتمل اعتماد العميل للإنفاق بعد، ولا يُعتمد شيء قبل اكتماله.', "The client's spend approval is not complete yet; nothing can be approved before it is."],
  approval_unopened: ['تعذّر فتح طلب موافقة العميل على الصرف. اسحب الطلب واطلبه من جديد.', "The client's spend approval could not be opened. Withdraw the request and ask again."],
  proposal_open: ['مقترح الوكيل ينتظر الاعتماد، فلا يُفتح طلب ميزانية قبل البتّ فيه. اعتمد المقترح أو ضعه جانباً أولاً.', "The agent's proposal is waiting for approval, so a budget request cannot be opened yet. Approve the proposal or set it aside first."],
  proposal_missing: ['لا يوجد مقترح ينتظر القرار. ربما اعتمده أحد غيرك.', 'There is no proposal waiting. Someone may have decided it already.'],
  action_missing: ['هذا الإجراء لم يعد موجوداً.', 'This action no longer exists.'],
  action_decided: ['قرّر أحد غيرك في هذا الإجراء قبلك. حدّثنا الصفحة.', 'Someone else already decided this action. The page is up to date now.'],
  action_invalid: ['لا يمكن هذا القرار لهذا الإجراء.', 'This decision is not possible for this action.'],
  link_missing: ['هذا الرابط لم يعد موجوداً.', 'This link no longer exists.'],
  link_code_exhausted: ['تعذّر إنشاء رمز جديد الآن. أعد المحاولة.', 'A new code could not be made just now. Try again.'],
  mkt_client_denied: ['لست مكلّفاً بهذا العميل، فلا ترى حملاته.', 'You are not assigned to this client, so its campaigns are not yours to see.'],
  mkt_identity_other_client: ['الهوية المختارة لعميل آخر.', 'The chosen identity belongs to another client.'],
  report_period: ['اختر فترة لا تزيد على سنتين.', 'Choose a period of up to two years.'],
  backend_unavailable: ['لا اتصال بالخادم الآن. بياناتك ما زالت هنا.', 'The server cannot be reached now. What you entered is still here.'],
};

export function errorText(e: unknown, ar: boolean, fallback: Pair = ['تعذّر ذلك. بياناتك ما زالت هنا، فأعد المحاولة.', 'That did not work. What you entered is still here; try again.']): string {
  if (e instanceof CampaignError) {
    if (e.code === 'proposal_invalid' && /add up/i.test(e.message)) return say(ar, ['مبالغ المنصات معاً أكبر من الميزانية. خفّضها أو ارفع الميزانية.', 'The platform amounts add up to more than the budget. Lower them or raise the budget.']);
    if (e.code === 'agent_invalid' && /approved budget/i.test(e.message)) return say(ar, ['يعمل الوكيل بعد اعتماد ميزانية الحملة فقط.', 'The agent can only work once the campaign has an approved budget.']);
    if (e.code === 'proposal_invalid' && /Only a campaign/i.test(e.message)) return say(ar, ['لا مقترح إلا لحملة جهّزها الوكيل.', 'Only a campaign the agent prepares has a proposal.']);
    if (CODE[e.code]) return say(ar, CODE[e.code]);
    const detail = DETAIL[e.message.trim()];
    if (detail) return say(ar, detail);
  }
  return say(ar, fallback);
}
/** Refusals that mean someone else changed the record first: the page reloads so it shows what is true now. */
export const isStale = (e: unknown) => e instanceof CampaignError && (e.code === 'budget_request_decided' || e.code === 'action_decided');

/**
 * Why an approval must wait for the client (P1.5, W7): their spend approval is still open, or it could not be opened at
 * all and the request has to be asked again. Undefined when nothing stops it (path_done true, or no client approval).
 */
export function clientApprovalWait(ar: boolean, item: { path_done?: boolean | null; approval_status?: ApprovalStatus | null }, kind: 'request' | 'proposal' = 'request'): string | undefined {
  if (item.approval_status === 'unopened') {
    return kind === 'proposal'
      ? say(ar, ['تعذّر فتح طلب موافقة العميل على الصرف، فلا يُعتمد هذا المقترح حتى يوضع جانباً ويُطلب مقترح جديد.', 'The client’s spend approval could not be opened, so this proposal cannot be approved until it is set aside and a new one is asked for.'])
      : say(ar, ['تعذّر فتح طلب موافقة العميل على الصرف، فلا يُعتمد هذا الطلب. ارفضه أو اسحبه، ثم اطلبه من جديد.', 'The client’s spend approval could not be opened, so this request cannot be approved. Refuse or withdraw it, then ask again.']);
  }
  if (item.approval_status === 'changes') return say(ar, ['طلب العميل تعديلات، فلا يُعتمد قبل تعديله وإرساله إليه من جديد.', 'The client asked for changes, so it cannot be approved until it is changed and sent again.']);
  if (item.approval_status === 'rejected') return say(ar, ['رفض العميل الصرف عليه، فلا يُعتمد.', 'The client turned down this spend, so it cannot be approved.']);
  if (item.approval_status === 'withdrawn') return say(ar, ['سُحب طلب موافقة العميل، فلا يُعتمد قبل أن يُطلب من جديد.', 'The client’s approval was withdrawn, so it cannot be approved until it is asked for again.']);
  if (item.path_done === false) return say(ar, ['بانتظار موافقة العميل على الصرف', 'Waiting for the client’s spend approval']);
  return undefined;
}

/**
 * A counted noun as Arabic says it, by the number's last two digits: 1 and 2 have their own words (يوم واحد، يومان),
 * 3 to 10 take the plural (7 أيام), 11 to 99 the singular (30 يوماً), and 0 or a round hundred the bare singular (100 يوم).
 * Each caller gives the forms its sentence needs (a dual after «بعد» is «زيارتين», not «زيارتان»).
 */
export interface ArabicCount { one: string; two: string; few: string; many: string; bare: string }
export function arabicCount(n: number, forms: ArabicCount, show: (n: number) => string = String): string {
  if (n === 1) return forms.one;
  if (n === 2) return forms.two;
  const tail = Math.abs(Math.trunc(n)) % 100;
  if (n > 2 && tail >= 3 && tail <= 10) return `${show(n)} ${forms.few}`;
  if (tail >= 11) return `${show(n)} ${forms.many}`;
  return `${show(n)} ${forms.bare}`;
}
export const DAYS: ArabicCount = { one: 'يوم واحد', two: 'يومان', few: 'أيام', many: 'يوماً', bare: 'يوم' };
/** «آخر 7 أيام»، «آخر 30 يوماً»: the quick periods. */
export const lastDays = (ar: boolean, days: number) => (ar ? `آخر ${arabicCount(days, { ...DAYS, two: 'يومين' })}` : `Last ${days} days`);

/** What approving a budget does (P3.2): it sets the ceiling, and launching stays with a person. */
export const approveBudgetConsequence = (ar: boolean, amount: string, campaign: string) => (ar
  ? `تُضاف ${amount} إلى ميزانية «${campaign}» المعتمدة، فيرتفع الحد الأعلى الذي يصرف الوكيل والفريق ضمنه. لا تتغير بهذا القرار أي ميزانية لدى المنصة، ولا تنطلق حملة إلا حين يطلقها أحد من الفريق.`
  : `${amount} is added to the approved budget of “${campaign}”, raising the ceiling the agent and the team may spend within. No budget changes at the platform by this decision, and nothing launches until a person launches it.`);

/** Trying a change again that could not run yet (status waiting): it goes back in line and runs once it can. */
export const retryWords = (ar: boolean, campaign: string) => ({
  title: ar ? 'إعادة محاولة الإجراء' : 'Try the change again',
  actionLabel: ar ? 'أعد المحاولة الآن' : 'Try again now',
  consequence: ar ? `يعود الإجراء على «${campaign}» إلى الدور، ويُنفَّذ حين يتاح ما ينتظره.` : `The change to “${campaign}” goes back in line and runs once what it waits for is in place.`,
});

export const isAccessDenied = (e: unknown) => e instanceof CampaignError && (e.code === 'access_denied' || e.code === 'mkt_client_denied');
export const isNotFound = (e: unknown) => e instanceof CampaignError && e.code === 'campaign_not_found';

/** The period the list reads: the last n days up to today in Riyadh, or the custom days chosen. */
export interface Period { days: 7 | 30 | 90 | 'custom'; from?: string; to?: string }
export function periodRange(p: Period, now = new Date()): { from: string; to: string } {
  const today = toDateValue(now);
  if (p.days === 'custom' && p.from && p.to) return { from: p.from, to: p.to };
  const days = p.days === 'custom' ? 30 : p.days;
  return { from: addDays(today, -(days - 1)), to: today };
}

/** A whole-number text or null: what a limit or count box holds. */
export const numberOrNull = (text: string): number | null => {
  const t = text.trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};
export const isHttps = (text: string) => {
  try { return new URL(text.trim()).protocol === 'https:'; } catch { return false; }
};

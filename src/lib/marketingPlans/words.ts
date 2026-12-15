/**
 * The words of plans, approvals and the agent's log, in Arabic and English. Codes stay in the database; nothing here
 * shows one on screen (W5).
 */
import { money } from '@/components/ui/standard/format';
import type { ItemKind, ItemStatus, PlanChange, PlanKind, PlanStatus, PlanSummary, PlanWarning, RequestStatus, RequestSubject, AgentArea, AgentOutcome } from './api';

type Pair = [string, string];
const pick = (pair: Pair, ar: boolean) => (ar ? pair[0] : pair[1]);

export const KIND: Record<PlanKind, Pair> = {
  annual: ['سنوية', 'Annual'],
  launch: ['إطلاق', 'Project launch'],
  seasonal: ['موسمية', 'Seasonal'],
  monthly: ['شهرية', 'Monthly'],
};
/** «خطة سنوية»: the kind as a noun, for titles and lines. */
export const KIND_PLAN: Record<PlanKind, Pair> = {
  annual: ['خطة سنوية', 'Annual plan'],
  launch: ['خطة إطلاق', 'Launch plan'],
  seasonal: ['خطة موسمية', 'Seasonal plan'],
  monthly: ['خطة شهرية', 'Monthly plan'],
};
export const KIND_HELP: Record<PlanKind, Pair> = {
  annual: ['أهداف السنة وميزانيتها وتوزيعها على المشاريع والأرباع.', 'The year’s goals and budget, shared between projects and quarters.'],
  launch: ['إطلاق مشروع على مراحل: التشويق والافتتاح والبيع المستمر وآخر الوحدات.', 'A project’s launch in stages: teaser, opening, steady sales and last units.'],
  seasonal: ['فكرة واحدة لموسم أو مناسبة، وما يخص كل مشروع منها.', 'One idea for a season or an occasion, and each project’s part in it.'],
  monthly: ['عمل الشهر كله في مكان واحد: ما يأتي من الخطط الأخرى والمحتوى الدوري.', 'The month’s work in one place: what comes from the other plans and the regular content.'],
};

export const STATUS: Record<PlanStatus, [string, string, 'quiet' | 'sand' | 'success' | 'danger']> = {
  draft: ['مسودة', 'Draft', 'quiet'],
  pending: ['تنتظر الاعتماد', 'Waiting for approval', 'sand'],
  approved: ['معتمدة', 'Approved', 'success'],
  changes: ['مطلوب تعديلها', 'Changes asked', 'danger'],
  archived: ['مؤرشفة', 'Archived', 'quiet'],
};

export const ITEM_KIND: Record<ItemKind, Pair> = {
  post: ['منشور', 'Post'], campaign: ['حملة', 'Campaign'], event: ['فعالية', 'Event'], shoot: ['تصوير', 'Shoot'],
  series: ['سلسلة', 'Series'], other: ['عمل آخر', 'Other work'],
};
export const ITEM_STATUS: Record<ItemStatus, [string, string, 'quiet' | 'sand' | 'success' | 'danger']> = {
  idea: ['فكرة', 'Idea', 'quiet'], planned: ['مخطط', 'Planned', 'sand'], doing: ['قيد التنفيذ', 'In progress', 'sand'],
  done: ['تم', 'Done', 'success'], cancelled: ['ملغى', 'Cancelled', 'quiet'],
};

export const SUBJECT: Record<RequestSubject, Pair> = {
  plan: ['خطة', 'Plan'], content: ['محتوى', 'Content'], publishing: ['نشر', 'Publishing'], spend: ['إنفاق', 'Spend'], report: ['تقرير', 'Report'],
};
export const REQUEST_STATUS: Record<RequestStatus, [string, string, 'quiet' | 'sand' | 'success' | 'danger']> = {
  waiting: ['ينتظر', 'Waiting', 'sand'], approved: ['اعتُمد', 'Approved', 'success'], changes: ['طُلب تعديله', 'Changes asked', 'danger'],
  rejected: ['رُفض', 'Turned down', 'danger'], withdrawn: ['سُحب', 'Withdrawn', 'quiet'],
  returned: ['أُعيد للتعديل', 'Returned for changes', 'danger'],
};

export const AREA: Record<AgentArea, Pair> = {
  plans: ['الخطط', 'Plans'], presence: ['الحسابات والمنصات', 'Presence'], studio: ['المحتوى', 'Content'], market: ['السوق', 'Market'],
  campaigns: ['الحملات', 'Campaigns'], engagement: ['التفاعل', 'Engagement'], results: ['النتائج', 'Results'],
};
export const OUTCOME: Record<AgentOutcome, [string, string, 'quiet' | 'sand' | 'success' | 'danger']> = {
  done: ['تمّ', 'Done', 'success'], proposed: ['مقترح', 'Proposed', 'sand'], held: ['متوقف', 'Held back', 'quiet'], failed: ['تعذّر', 'Failed', 'danger'],
};

export const PLATFORM: Record<string, Pair> = {
  instagram: ['إنستغرام', 'Instagram'], tiktok: ['تيك توك', 'TikTok'], snapchat: ['سناب شات', 'Snapchat'], x: ['إكس', 'X'],
  facebook: ['فيسبوك', 'Facebook'], linkedin: ['لينكدإن', 'LinkedIn'], youtube: ['يوتيوب', 'YouTube'], whatsapp: ['واتساب', 'WhatsApp'],
};
export const platformWord = (key: string, ar: boolean) => (PLATFORM[key] ? pick(PLATFORM[key]!, ar) : key);

const AR_DATE = 'ar-u-nu-latn-ca-gregory';
const EN_DATE = 'en-GB-u-ca-gregory';
const thisYear = () => new Date().getUTCFullYear();

/** «16 نوفمبر», with the year only when it is not this year (B6.4). */
export function dayText(value: string | null | undefined, ar: boolean): string {
  if (!value) return '';
  const d = new Date(`${value.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat(ar ? AR_DATE : EN_DATE, {
    day: 'numeric', month: 'long', timeZone: 'UTC', year: d.getUTCFullYear() === thisYear() ? undefined : 'numeric',
  }).format(d).replace(/ /g, '\u00a0'); // a date never breaks across lines
}
/** «مارس 2027» / «مارس» this year. */
export function monthText(value: string | null | undefined, ar: boolean, withYear = false): string {
  if (!value) return '';
  const d = new Date(`${value.slice(0, 7)}-01T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat(ar ? AR_DATE : EN_DATE, {
    month: 'long', timeZone: 'UTC', year: withYear || d.getUTCFullYear() !== thisYear() ? 'numeric' : undefined,
  }).format(d);
}
/** «1 مارس – 30 أبريل». */
export function rangeText(from: string | null | undefined, to: string | null | undefined, ar: boolean): string {
  if (!from && !to) return '';
  if (!to || from === to) return dayText(from ?? to, ar);
  if (!from) return dayText(to, ar);
  return `${dayText(from, ar)} – ${dayText(to, ar)}`;
}

/** A plan's name: a monthly plan is named by its month. */
export function planName(plan: Pick<PlanSummary, 'kind' | 'name' | 'month'> | { kind?: PlanKind | null; name?: string | null; month?: string | null }, ar: boolean): string {
  if (plan.name) return plan.name;
  if (plan.kind === 'monthly' && plan.month) return ar ? `خطة ${monthText(plan.month, true, true)}` : `${monthText(plan.month, false, true)} plan`;
  return ar ? 'خطة بلا اسم' : 'Untitled plan';
}

export const amount = (value: number | null | undefined, ar: boolean) => (value == null ? '' : money(Number(value), ar ? 'ar' : 'en'));

/** A warning in plain words, with the agent's advice (W4: what is wrong and what to do). */
export function warningText(w: PlanWarning, ar: boolean): { title: string; advice: string } {
  const name = planName({ name: w.plan_name, month: w.month ?? null, kind: w.month ? 'monthly' : null }, ar);
  const other = w.other_name ?? '';
  switch (w.kind) {
    case 'date_clash':
      return {
        title: ar ? `إطلاق «${name}» يبدأ في ${dayText(w.date, true)} داخل موسم «${other}»` : `“${name}” launches on ${dayText(w.date, false)}, inside the “${other}” season`,
        advice: ar ? `يتنافس الاثنان على نفس المشترين والفريق. يقترح الوكيل البدء في ${dayText(w.suggested, true)}، قبل الموسم بأسبوعين.`
          : `Both compete for the same buyers and team. The agent suggests starting on ${dayText(w.suggested, false)}, two weeks before the season.`,
      };
    case 'launch_overlap':
      return {
        title: ar ? `خطتا إطلاق لنفس المشروع في وقت واحد: «${name}» و«${other}»` : `Two launch plans for one project at once: “${name}” and “${other}”`,
        advice: ar ? 'ادمجهما في خطة واحدة أو أرشف إحداهما، حتى لا تُحسب أعمال المشروع مرتين.' : 'Merge them into one plan or archive one, so the project’s work is not counted twice.',
      };
    case 'over_parent':
      return {
        title: ar ? `«${name}» تصرف أكثر من ميزانيتها` : `“${name}” uses more than its budget`,
        advice: ar ? `الميزانية ${amount(w.budget, true)}، وأعمالها مع ما أخذته الخطط التابعة لها ${amount(w.used, true)}. خفّض إحدى الخطط التابعة أو ارفع الميزانية السنوية.`
          : `The budget is ${amount(w.budget, false)}; its own work and what the plans under it take come to ${amount(w.used, false)}. Lower a plan under it or raise the annual budget.`,
      };
    case 'over_plan':
      return {
        title: ar ? `أعمال «${name}» تتجاوز ميزانيتها` : `“${name}” costs more than its budget`,
        advice: ar ? `الميزانية ${amount(w.budget, true)} والملتزم به ${amount(w.used, true)}. خفّض ميزانية حملة أو تكلفة أحد الأعمال، أو ارفع الميزانية.`
          : `The budget is ${amount(w.budget, false)} and ${amount(w.used, false)} is committed. Lower a campaign or a line, or raise the budget.`,
      };
    case 'shares_over':
      return {
        title: ar ? `حصص المشاريع في «${name}» أكثر من ميزانيتها` : `The project shares of “${name}” add up to more than its budget`,
        advice: ar ? `الميزانية ${amount(w.budget, true)} ومجموع الحصص ${amount(w.used, true)}. عدّل الحصص.`
          : `The budget is ${amount(w.budget, false)} and the shares add up to ${amount(w.used, false)}. Adjust the shares.`,
      };
    case 'item_outside':
      return {
        title: ar ? `«${w.item_title ?? ''}» خارج فترة «${name}»` : `“${w.item_title ?? ''}” falls outside “${name}”`,
        advice: ar ? `موعده ${rangeText(w.from, w.to, true)}. انقله إلى فترة الخطة أو إلى خطة أخرى.` : `It is dated ${rangeText(w.from, w.to, false)}. Move it into the plan’s period or to another plan.`,
      };
    case 'posts_outside':
      return {
        title: ar ? `${postCount(w.count ?? 0)} من «${name}» خارج فترتها` : `${w.count ?? 0} ${w.count === 1 ? 'post' : 'posts'} of “${name}” fall outside it`,
        advice: ar ? 'غيّر مواعيدها أو انقلها إلى الخطة التي يقع فيها موعدها.' : 'Change their dates or move them to the plan their dates fall in.',
      };
    case 'outside_parent':
      return {
        title: ar ? `«${name}» تمتد خارج السنة التي تأخذ منها ميزانيتها` : `“${name}” runs outside the annual plan it takes its budget from`,
        advice: ar ? `غيّر تواريخها أو اربطها بخطة السنة الصحيحة (هي الآن مرتبطة بـ«${other}»).` : `Change its dates or link it to the right annual plan (“${other}” now).`,
      };
    default:
      return { title: name, advice: '' };
  }
}

const EDITED: Record<string, Pair> = {
  dates: ['التواريخ', 'the dates'], budget: ['الميزانية', 'the budget'], goal: ['الهدف', 'the goal'], name: ['الاسم', 'the name'],
  content: ['المحتوى والوتيرة', 'the content and pace'], parent: ['الخطة السنوية', 'the annual plan'], projects: ['المشاريع', 'the projects'],
};

/** A change in one line: «عدّل التواريخ والميزانية»، «نقلها 14 يومًا»، «ضمّ 6 منشورات». */
export function changeText(c: Pick<PlanChange, 'kind' | 'summary'>, ar: boolean): string {
  const [code, n] = (c.summary ?? '').split(':');
  switch (c.kind) {
    case 'created': return c.summary === 'from_batches'
      ? (ar ? 'أُنشئت من منشورات الدفعات القديمة' : 'Made from the old batches’ posts')
      : (ar ? 'أُنشئت' : 'Created');
    case 'edited': {
      const parts = (c.summary ?? '').split(',').filter((x) => EDITED[x]).map((x) => pick(EDITED[x]!, ar));
      if (!parts.length) return ar ? 'عُدّلت' : 'Edited';
      return ar ? `عُدّل ${joinAr(parts)}` : `Changed ${joinEn(parts)}`;
    }
    case 'moved': {
      const days = Number(n);
      if (!Number.isFinite(days) || code !== 'dates') return ar ? 'نُقلت' : 'Moved';
      const abs = Math.abs(days);
      return ar ? `${days > 0 ? 'أُخّرت' : 'قُدّمت'} ${dayCount(abs)}` : `Moved ${abs} ${abs === 1 ? 'day' : 'days'} ${days > 0 ? 'later' : 'earlier'}`;
    }
    case 'gathered': {
      const posts = Number(n);
      return ar ? `ضُمّ إليها ${postCount(posts)}` : `${posts} ${posts === 1 ? 'post' : 'posts'} joined it`;
    }
    case 'sent': return ar ? 'أُرسلت للاعتماد' : 'Sent for approval';
    case 'approved': return ar ? 'اعتُمدت' : 'Approved';
    case 'changes': return ar ? 'طُلب تعديلها' : 'Changes asked';
    case 'rejected': return ar ? 'رُفضت' : 'Turned down';
    case 'archived': return ar ? 'أُرشفت' : 'Archived';
    case 'suggested': return ar ? 'جهّز الوكيل مسودتها' : 'The agent drafted it';
    case 'market_suggestion': return ar ? `اقتراح من السوق: ${c.summary}` : `Suggested from Market: ${c.summary}`;
    default: return '';
  }
}

export function joinAr(parts: string[]): string {
  if (parts.length <= 1) return parts[0] ?? '';
  return `${parts.slice(0, -1).join('، ')} و${parts[parts.length - 1]}`;
}
function joinEn(parts: string[]): string {
  if (parts.length <= 1) return parts[0] ?? '';
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

type Forms = [one: string, two: string, few: string, many: string, hundred: string];
/** Arabic counting: 1, 2, 3–10 (plural), 11–99 (accusative singular), and 100, 200… (genitive singular). */
function counted(n: number, [one, two, few, many, hundred]: Forms): string {
  if (n === 1) return one;
  if (n === 2) return two;
  const r = n % 100;
  if (r >= 3 && r <= 10) return `${n} ${few}`;
  if (r >= 11) return `${n} ${many}`;
  return n >= 100 ? `${n} ${hundred}` : `${n} ${many}`;
}
/** «يومًا واحدًا»، «يومين»، «3 أيام»، «14 يومًا»، «100 يوم». */
export const dayCount = (n: number) => counted(n, ['يومًا واحدًا', 'يومين', 'أيام', 'يومًا', 'يوم']);
/** «منشور واحد»، «منشوران»، «3 منشورات»، «12 منشورًا». */
export const postCount = (n: number) => counted(n, ['منشور واحد', 'منشوران', 'منشورات', 'منشورًا', 'منشور']);
/** «خطة واحدة»، «خطتان»، «3 خطط»، «12 خطة». */
export const planCount = (n: number) => counted(n, ['خطة واحدة', 'خطتان', 'خطط', 'خطة', 'خطة']);
/** «حملة واحدة»، «حملتان»، «3 حملات»، «12 حملة». */
export const campaignCount = (n: number) => counted(n, ['حملة واحدة', 'حملتان', 'حملات', 'حملة', 'حملة']);
/** «عمل واحد»، «عملان»، «3 أعمال»، «12 عملًا». */
export const itemCount = (n: number) => counted(n, ['عمل واحد', 'عملان', 'أعمال', 'عملًا', 'عمل']);

/** A refused call in the person's language. Codes are the database's («code: …»). */
const REFUSALS: Record<string, Pair> = {
  plan_not_found: ['لم تعد هذه الخطة موجودة.', 'This plan no longer exists.'],
  plan_archived: ['هذه الخطة مؤرشفة، فلا تُعدّل.', 'This plan is archived, so it cannot be changed.'],
  plan_month_taken: ['توجد خطة لهذا الشهر. افتحها وأضف إليها.', 'This month already has its plan. Open it and add to it.'],
  plan_already: ['هذا العمل في خطة أخرى. انقله منها إن أردت.', 'This work is in another plan. Move it from there if you want.'],
  plan_use_send: ['تُرسل الخطة للاعتماد من صفحتها.', 'A plan is sent for approval from its own page.'],
  plan_budget_twice: ['ميزانية الحملة تُحدَّد في الحملة نفسها، فلا تُكتب مرة أخرى هنا.', 'A campaign’s budget is set on the campaign, so it is not entered again here.'],
  plan_sent: ['هذه النسخة مرسلة للاعتماد أو معتمدة من قبل.', 'This version is already sent or approved.'],
  period_invalid: ['اختر فترة لا تزيد على سنتين.', 'Choose a period of two years at most.'],
  mkt_client_mixed: ['هذا يخص عميلًا آخر، فلا يدخل في خطة هذا العميل.', 'This belongs to another client and cannot go into this client’s plan.'],
  mkt_client_denied: ['لست من فريق هذا العميل.', 'You are not assigned to this client.'],
  mkt_approval_done: ['لم يعد هناك ما ينتظر الاعتماد هنا.', 'Nothing is waiting for approval here any more.'],
  mkt_approval_not_yours: ['هذه الخطوة لغيرك في مسار الاعتماد.', 'This step of the approval path is someone else’s.'],
  mkt_approval_taken: ['أجاب أحدهم على هذه الخطوة قبل لحظات. حدّث القائمة.', 'Someone answered this step a moment ago. Refresh the list.'],
  mkt_approval_note: ['اكتب سبب طلب التعديل أو الرفض.', 'Say why you ask for changes or turn it down.'],
  mkt_approval_missing: ['لم يعد هذا الطلب موجودًا.', 'This request no longer exists.'],
  content_not_found: ['لم يعد هذا المنشور موجودًا.', 'This post no longer exists.'],
  campaign_not_found: ['لم تعد هذه الحملة موجودة.', 'This campaign no longer exists.'],
  access_denied: ['ليست لديك صلاحية لهذا.', 'You do not have permission for this.'],
  permission_required: ['ليست لديك صلاحية لهذا.', 'You do not have permission for this.'],
  backend_unavailable: ['لا اتصال بالخادم الآن. بياناتك ما زالت هنا؛ حاول بعد قليل.', 'The server cannot be reached now. Your data is still here; try again shortly.'],
};
const INVALID: Record<string, Pair> = {
  name: ['اكتب اسم الخطة.', 'Enter the plan’s name.'],
  dates: ['اختر تاريخي البداية والنهاية.', 'Choose the start and end dates.'],
  ends_before_start: ['تاريخ النهاية قبل البداية.', 'The end date is before the start.'],
  too_long: ['الخطة لا تزيد على 400 يوم. قسّمها إلى خطتين.', 'A plan runs 400 days at most. Split it into two.'],
  project_id: ['اختر المشروع الذي تطلقه الخطة.', 'Choose the project the plan launches.'],
  parent_id: ['اختر خطة سنوية قائمة، والخطة السنوية لا تتبع خطة أخرى.', 'Choose an annual plan in use; an annual plan follows no other plan.'],
};

export function refusalCode(reason: unknown): string | null {
  const message = reason && typeof reason === 'object' && 'message' in reason ? String((reason as { message: unknown }).message) : String(reason ?? '');
  const match = /^([a-z_]+):/.exec(message.trim());
  return match?.[1] ?? (message === 'backend_unavailable' ? 'backend_unavailable' : null);
}

export function plansRefusal(reason: unknown, ar: boolean, fallback: Pair): string {
  const code = refusalCode(reason);
  if (code === 'plan_invalid') {
    const message = reason && typeof reason === 'object' && 'message' in reason ? String((reason as { message: unknown }).message) : '';
    const detail = message.replace(/^plan_invalid:\s*/, '').trim();
    return pick(INVALID[detail] ?? ['راجع ما كتبته: بعض القيم غير صحيحة.', 'Check what you entered: some values are not valid.'], ar);
  }
  return pick(REFUSALS[code ?? ''] ?? fallback, ar);
}

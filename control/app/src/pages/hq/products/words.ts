// The products area's words in both languages: steps, health, needs, kinds, events, notices and refusals.
import { plansOf } from '../../../data/products';
import type { Doc, DocType, Glance, GoalDetail, Health, Label, Need, NoticeRow, Person, PlanLabel, PlanState, Step, TalkKind, Via } from '../../../data/products';
import { HqAccessError, HqRefusal } from '../../../data/hq';
import { refusalMessage } from '../ui';

export type T = (ar: string, en: string) => string;
type Words = [ar: string, en: string];

export const stepWords: Record<Step, Words> = {
  wanted: ['مطلوب', 'Wanted'], planning: ['تخطيط', 'Planning'], building: ['بناء', 'Building'], on_test: ['قيد الاختبار', 'On TEST'], live: ['أُطلق', 'Live'],
};
export const healthWords: Record<Health, Words> = {
  on_track: ['يسير كما خُطط له', 'On track'], at_risk: ['قد يتأخر', 'At risk'], stuck: ['متوقف', 'Stuck'], paused: ['مؤجَّل', 'Postponed'], ready_to_check: ['جاهز للفحص', 'Ready to check'], done: ['منجز', 'Done'], dropped: ['أُلغي', 'Dropped'],
};
export const needWords: Record<Need, Words> = {
  business: ['حاجة العمل', 'Business need'], technical: ['تقني أو أمني', 'Technical or safety'], owner: ['سعر أو صلاحية أو بيانات عميل', 'Price, permission or client data'],
};
export const talkWords: Record<TalkKind, Words> = { discussion: ['نقاش', 'Discussion'], idea: ['فكرة', 'Idea'], problem: ['مشكلة', 'Problem'] };
export const docWords: Record<DocType, Words> = {
  plan: ['الخطة', 'Plan'], business: ['خطة العمل', 'Business plan'], technical: ['الخطة التقنية', 'Technical plan'], spec: ['مواصفات', 'Specification'], research: ['بحث', 'Research'], notes: ['ملاحظات', 'Notes'], guide: ['دليل', 'Guide'], design: ['تصميم', 'Design'], other: ['مستند', 'Document'],
};

export const planStateWords: Record<PlanState, Words> = {
  agreed: ['معتمدة', 'Agreed'], waiting: ['لم تُعتمد بعد', 'Not agreed'], changing: ['تعديل لم يُعتمد', 'Change waiting'], again: ['تحتاج مراجعة', 'Check again'],
};
export const changeWords: Record<NonNullable<Glance['last']>['what'], Words> = {
  details: ['تعديل', 'Edited'], goal: ['تحديث هدف', 'Goal updated'], now: ['تحديث الوضع', '“Now” updated'], plan: ['تعديل خطة', 'Plan edited'], document: ['تعديل مستند', 'Document edited'], discussion: ['رسالة', 'Message'], decision: ['قرار', 'Decision'],
};

export const nameOf = (label: Pick<Label, 'nameAr' | 'nameEn'>, language: 'ar' | 'en') => (language === 'ar' ? label.nameAr : label.nameEn);
/** «التسويق ‹ المنشورات والإعلانات» for a part, the name alone for a product. */
export const fullName = (label: Label | null | undefined, language: 'ar' | 'en'): string => {
  if (!label) return '';
  const parent = language === 'ar' ? label.parentAr : label.parentEn;
  return parent ? `${parent} › ${nameOf(label, language)}` : nameOf(label, language);
};
/** A plan's stored name starts with its kind in Arabic; the other language says the kind in its own words. */
export const docName = (title: string, language: 'ar' | 'en') => (language === 'ar' ? title : title.replace(/^خطة العمل: /, 'Business plan: ').replace(/^الخطة التقنية: /, 'Technical plan: '));
/** The same for a whole document, where a product's own name in this language is known. */
export const docTitle = (doc: Doc, language: 'ar' | 'en') => (doc.kind === 'plan' ? `${docWords[doc.type][language === 'ar' ? 0 : 1]}: ${doc.goalTitle ?? fullName(doc.product, language)}` : doc.title);
/** «خطة العمل للمنتج الفرعي»: which plan, and which level it belongs to. The place beside it already gives the names. */
export const planLevel = (plan: PlanLabel, t: T) => `${t(...docWords[plan.type])} ${plan.goalId ? t('للهدف', 'of the goal') : plan.product?.parentId ? t('للمنتج الفرعي', 'of the subproduct') : t('للمنتج', 'of the product')}`;
/** The same with the name, where a plan stands alone, as in a list to choose from. */
export const planName = (plan: PlanLabel, t: T, language: 'ar' | 'en') => `${planLevel(plan, t)} «${plan.goalId ? plan.goalTitle ?? '' : plan.product ? nameOf(plan.product, language) : ''}»`;
export const personName = (person: Person | null | undefined, t: T) => person?.name ?? t('غير محدد', 'Not set');
export const viaWords = (via: Via | string | null | undefined, t: T) => (via === 'connector' ? t('عبر Claude', 'via Claude') : via === 'email' ? t('بالبريد', 'by email') : '');

/** Arabic counting: one and two have their own words, 3 to 10 the plural, 11 and more the singular. */
export function count(n: number, language: 'ar' | 'en', ar: [one: string, two: string, few: string, many: string], en: [one: string, many: string]): string {
  if (language === 'en') return `${n.toLocaleString('en-US')} ${n === 1 ? en[0] : en[1]}`;
  if (n === 1) return ar[0];
  if (n === 2) return ar[1];
  const rest = n % 100;
  return `${n.toLocaleString('en-US')} ${rest >= 3 && rest <= 10 ? ar[2] : ar[3]}`;
}
export const daysWords = (n: number, language: 'ar' | 'en') => (n <= 0 ? (language === 'ar' ? 'اليوم' : 'today') : count(n, language, ['يوم', 'يومان', 'أيام', 'يوماً'], ['day', 'days']));
/** «متأخر 3 أيام»; the count drives the Arabic form. */
export const lateWords = (daysLeft: number | null | undefined, language: 'ar' | 'en') => { const n = Math.max(1, Math.abs(daysLeft ?? 1)); return language === 'ar' ? `متأخر ${n === 1 ? 'يوماً' : n === 2 ? 'يومين' : daysWords(n, 'ar')}` : `${daysWords(n, 'en')} late`; };
/** «منذ يومين»: the count after a preposition. */
export const sinceWords = (n: number, language: 'ar' | 'en') => (language === 'ar' ? (n <= 0 ? 'منذ اليوم' : `منذ ${n === 1 ? 'يوم' : n === 2 ? 'يومين' : daysWords(n, 'ar')}`) : n <= 0 ? 'since today' : `for ${daysWords(n, 'en')}`);
/** «يعطّل هدفين»: how many goals something holds up. */
export const holdsWords = (n: number, language: 'ar' | 'en') => (language === 'ar' ? `يعطّل ${n === 1 ? 'هدفاً واحداً' : n === 2 ? 'هدفين' : goalsWords(n, 'ar')}` : `holds up ${goalsWords(n, 'en')}`);
export const goalsWords = (n: number, language: 'ar' | 'en') => (n === 0 ? (language === 'ar' ? 'لا أهداف' : 'No goals') : count(n, language, ['هدف واحد', 'هدفان', 'أهداف', 'هدفاً'], ['goal', 'goals']));
export const lateGoalsWords = (n: number, language: 'ar' | 'en') => (language === 'en' ? `${n} late ${n === 1 ? 'goal' : 'goals'}` : n === 1 ? 'هدف متأخر' : n === 2 ? 'هدفان متأخران' : `${goalsWords(n, 'ar')} ${n % 100 >= 3 && n % 100 <= 10 ? 'متأخرة' : 'متأخراً'}`);
export const linesWords = (n: number, language: 'ar' | 'en') => count(n, language, ['بند واحد', 'بندان', 'بنود', 'بنداً'], ['line', 'lines']);
export const commentsWords = (n: number, language: 'ar' | 'en') => count(n, language, ['تعليق واحد', 'تعليقان', 'تعليقات', 'تعليقاً'], ['comment', 'comments']);
export const messagesWords = (n: number, language: 'ar' | 'en') => count(n, language, ['رسالة واحدة', 'رسالتان', 'رسائل', 'رسالة'], ['message', 'messages']);
export const newMessagesWords = (n: number, language: 'ar' | 'en') => count(n, language, ['رسالة جديدة', 'رسالتان جديدتان', 'رسائل جديدة', 'رسالة جديدة'], ['new message', 'new messages']);

/** Why a goal cannot start building yet, or '' when it can. The database checks the same. */
export function buildBlock(goal: GoalDetail, t: T): string {
  if (!goal.product) return t('ضع الهدف تحت منتج أولاً.', 'Put the goal under a product first.');
  if (!goal.owner) return t('حدد المسؤول عن الهدف أولاً.', 'Choose the responsible person first.');
  if (goal.lines.length === 0) return t('اكتب بنود «متى يُعد منجزاً» أولاً.', 'Write the “done when” lines first.');
  const { business, technical } = plansOf(goal);
  if (business?.proposed && !business.current) return t('خطة العمل تنتظر الموافقة.', 'The business plan is waiting to be agreed.');
  if (!technical?.current) return technical?.proposed ? t('الخطة التقنية تنتظر الموافقة.', 'The technical plan is waiting to be agreed.') : t('اكتب الخطة التقنية واعتمدوها أولاً.', 'Write the technical plan and agree it first.');
  if (technical.again) return t('تغيّرت خطة العمل. راجع الخطة التقنية أولاً.', 'The business plan changed. Check the technical plan first.');
  return '';
}

const EVENTS: [RegExp, (m: RegExpExecArray, t: T) => string][] = [
  [/^goal_created$/, (_m, t) => t('أُنشئ الهدف', 'Goal created')],
  [/^from_map$/, (_m, t) => t('جاء من ملاحظة على خريطة العمل', 'Came from a note on the map')],
  [/^end_goal_changed$/, (_m, t) => t('تغيّر «ماذا نريد»', '“What we want” changed')],
  [/^status_changed$/, (_m, t) => t('تغيّرت حالة الهدف', 'The goal’s state changed')],
  [/^step: (\w+) (\w+) ?([\s\S]*)$/, (m, t) => `${t('انتقل إلى', 'Moved to')} «${t(...(stepWords[m[2] as Step] ?? [m[2]!, m[2]!]))}»${m[3] ? `: ${m[3]}` : ''}`],
  [/^line_added: ([\s\S]*)$/, (m, t) => `${t('أُضيف بند', 'Line added')}: ${m[1]}`],
  [/^line_changed: ([\s\S]*)$/, (m, t) => `${t('تغيّر بند', 'Line changed')}: ${m[1]}`],
  [/^line_removed: ([\s\S]*)$/, (m, t) => `${t('حُذف بند', 'Line removed')}: ${m[1]}`],
  [/^check_(?:done|added): ?([\s\S]*)$/, (m, t) => `${t('يعمل', 'Works')}: ${m[1]}`],
  [/^check_failed: ?([\s\S]*)$/, (m, t) => `${t('لا يعمل', 'Does not work')}: ${m[1]}`],
  [/^decided: ([\s\S]*)$/, (m, t) => `${t('قرار', 'Decision')}: ${m[1]}`],
  [/^target_moved: \S+ (\S+)$/, (m, t) => (m[1] === 'none' ? t('أُزيل تاريخ الإنجاز', 'Target date removed') : `${t('تاريخ الإنجاز صار', 'Target date is now')} ${m[1]}`)],
  [/^start_moved: \S+ (\S+)$/, (m, t) => `${t('تاريخ البداية صار', 'Start date is now')} ${m[1]}`],
  [/^owner_changed: /, (_m, t) => t('تغيّر المسؤول', 'Responsible person changed')],
];
export function eventText(text: string, t: T): string {
  for (const [pattern, words] of EVENTS) { const m = pattern.exec(text); if (m) return words(m, t); }
  return text;
}

export function noticeText(n: NoticeRow, t: T, language: 'ar' | 'en'): string {
  const by = n.data.by ?? ''; const title = `«${docName(n.data.title ?? '', language)}»`;
  switch (n.kind) {
    case 'mention': return t(`${by} ذكرك في ${title}`, `${by} mentioned you in ${title}`);
    case 'reply': return t(`${by} ينتظر ردك في ${title}`, `${by} needs your answer in ${title}`);
    case 'decide': return t(`قرار ينتظرك: ${title}`, `A decision waits for you: ${title}`);
    case 'agree': return t(`خطة تنتظر موافقتك: ${title}`, `A plan waits for your agreement: ${title}`);
    case 'check': return n.data.again ? t(`تذكير: ${title} ما زال ينتظر فحصك`, `Reminder: ${title} still waits for your check`) : t(`${title} جاهز لتجربه: ${linesWords(n.data.lines ?? 1, language)}`, `${title} is ready for you to try: ${linesWords(n.data.lines ?? 1, language)}`);
    case 'ready': return t(`جميع بنود ${title} تعمل، ويمكن إطلاقه`, `Every line of ${title} works; it can go live`);
    case 'returned': return t(`لم يعمل بند في ${title}: ${n.data.line ?? ''}`, `A line does not work in ${title}: ${n.data.line ?? ''}`);
    case 'unblocked': return t(`انتهى ما كنت تنتظره: ${title}`, `What you waited for is done: ${title}`);
    case 'postponed': return t(`تأجل ما تنتظره: ${title}`, `What you wait for is postponed: ${title}`);
    default: {
      const what: Record<string, Words> = {
        plan_write: [`اعتُمدت ${title}، ويمكنك كتابة الخطة التقنية`, `${title} is agreed; you can write the technical plan`], plan_again: [`تغيّرت ${title}، فراجع الخطة التقنية`, `${title} changed; check the technical plan`],
        plan_agreed: [`تمت الموافقة على ${title}`, `${title} is agreed`], plan_refused: [`لم يُوافَق على تعديل ${title}`, `The change to ${title} was not agreed`],
        decided: [`قرار: ${title}`, `Decided: ${title}`], given: [`أُسند إليك الهدف ${title}`, `You are responsible for the goal ${title}`], live: [`أُطلق ${title}`, `${title} is live`],
        waited_on: [`هدف آخر ينتظر ${title}`, `Another goal waits on ${title}`],
      };
      return t(...(what[n.data.what ?? ''] ?? [title, title]));
    }
  }
}

const REFUSALS: Record<string, Words> = {
  lead_required: ['هذا الإجراء لمدير المنتج أو المسؤول التقني.', 'This is for the product manager or the technical lead.'],
  builder_required: ['هذا الإجراء للمسؤول عن الهدف أو من يساعده.', 'This is for the goal’s responsible person or a helper.'],
  checker_built_it: ['من بنى الهدف لا يفحصه. اختر شخصاً آخر.', 'Whoever built the goal cannot check it. Choose someone else.'],
  not_your_check: ['هذا البند ينتظر شخصاً آخر ليفحصه.', 'This line waits for someone else to check it.'],
  not_your_answer: ['هذه الخطة لا تنتظر ردك.', 'This plan does not wait for your answer.'],
  not_your_message: ['يمكنك تعديل رسائلك فقط.', 'You can edit only your own messages.'],
  looks_like_secret: ['في النص مفتاح أو كلمة مرور. احذفها ثم أرسل: ما يُكتب هنا يقرؤه الجميع.', 'The text holds a key or a password. Remove it, then send: everyone reads what is written here.'],
  version_conflict: ['تغيّر هذا بعد أن فتحته. انسخ نصك، ثم حدّث الصفحة واكتب على النسخة الجديدة.', 'This changed after you opened it. Copy your text, reload, and write on the new version.'],
  proposal_waiting: ['هناك تعديل آخر ينتظر الموافقة. يجب البت فيه أولاً.', 'Another change is waiting to be agreed. Answer it first.'],
  plan_not_here: ['هذه الخطة ليست لهذا المنتج أو الهدف. اختر خطة أخرى.', 'This plan does not belong to this product or goal. Choose another.'],
  place_required: ['اختر المنتج أو الهدف أولاً.', 'Choose the product or goal first.'],
  goal_needs_checks: ['لا يُطلق الهدف قبل أن تنجح جميع بنوده.', 'A goal goes live only when all its lines work.'],
  goal_needs_done_when: ['اكتب بنود «متى يُعد منجزاً» أولاً.', 'Write the “done when” lines first.'],
  goal_needs_owner: ['حدد المسؤول عن الهدف أولاً.', 'Choose the responsible person first.'],
  goal_needs_plan: ['يجب أن تُعتمد الخطة التقنية أولاً.', 'Agree the technical plan first.'],
  goal_needs_business_plan: ['خطة العمل تنتظر الموافقة. يجب البت فيها أولاً.', 'The business plan is waiting to be agreed. Answer it first.'],
  plan_check_again: ['تغيّرت خطة العمل. راجع الخطة التقنية أولاً.', 'The business plan changed. Check the technical plan first.'],
  technical_lead_required: ['هذا الإجراء للمسؤول التقني.', 'This is for the technical lead.'],
  goal_needs_product: ['ضع الهدف تحت منتج أولاً.', 'Put the goal under a product first.'],
  goal_not_building: ['الهدف ليس قيد البناء.', 'The goal is not being built.'],
  goal_finished: ['انتهى هذا الهدف، فلا يتغير.', 'This goal is finished and cannot change.'],
  nothing_to_check: ['جميع البنود تعمل، فلا شيء للفحص.', 'Every line works, so there is nothing to check.'],
  step_needs_reason: ['اكتب السبب.', 'Write the reason.'],
  result_needs_note: ['اكتب ما الذي لم يعمل.', 'Write what did not work.'],
  now_too_long: ['«الآن» ثمانية أسطر على الأكثر.', '“Now” is eight lines at most.'],
  already_waiting: ['هذا الانتظار مسجل من قبل.', 'This wait is already recorded.'],
  already_live: ['أُطلق هذا الهدف، فلا حاجة إلى انتظاره.', 'That goal is live, so there is nothing to wait for.'],
  waits_in_a_circle: ['لا يصح: الطرف الآخر ينتظر هذا أيضاً.', 'Not possible: the other one already waits for this.'],
  no_checker: ['بند لا يوجد من يفحصه، لأن من يفترض أن يفحصه شارك في البناء. اختر لكل بند شخصاً لم يشارك فيه.', 'A line has nobody to check it: whoever would check it helped build this. Name someone who did not.'],
  product_has_goals: ['انقل أهداف المنتج المفتوحة أولاً.', 'Move the product’s open goals first.'],
  too_many_checks: ['عشرون بنداً على الأكثر.', 'Twenty lines at most.'],
  invalid_testUrl: ['اكتب رابط التجربة كاملاً، يبدأ بـ https://', 'Write the full test link, starting with https://'],
  invalid_targetOn: ['تاريخ الإنجاز قبل تاريخ البداية.', 'The target date is before the start date.'],
  invalid_want: ['اكتب ماذا نريد في 10 أحرف على الأقل.', 'Write what we want, 10 characters at least.'],
  invalid_change: ['اكتب ما الذي تغيّر ولماذا.', 'Write what changed and why.'],
  invalid_lines: ['هذه السطور لم تعد موجودة. اخترها من جديد.', 'Those lines are no longer there. Choose them again.'],
  invalid_person: ['لم تعد لهذا الشخص صلاحية على المنتجات. اختر غيره.', 'That person no longer uses products. Choose someone else.'],
  already_answered: ['سبق الرد على هذا. حدّث الصفحة.', 'This was already answered. Reload the page.'],
  upload_failed: ['لم يُرفع الملف. جرّب مرة أخرى.', 'The file was not uploaded. Try again.'],
  file_too_large: ['الملف أكبر من 50 ميجابايت.', 'The file is larger than 50 MB.'],
};
export function refusalText(error: unknown, t: T, language: 'ar' | 'en'): string {
  if (error instanceof HqRefusal && REFUSALS[error.code]) return t(...REFUSALS[error.code]!);
  if (error instanceof HqAccessError) return t('ليست لديك صلاحية لهذا. اطلبها ممن يدير مستخدمي المقر.', 'You do not have permission for this. Ask whoever manages HQ’s users.');
  return refusalMessage(error, language);
}

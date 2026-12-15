/**
 * The Market section's words in both languages, the sentence each opportunity says from its facts, and the reader of
 * pasted district figures. Kept apart from the screens so they can be checked on their own.
 */
import { moneyRounded, number } from '@/components/ui/standard/format';
import { fromDateValue, toDateValue } from '@/components/ui/standard/dates';
import type { StandardLanguage } from '@/components/ui/standard/language';
import type {
  Channel, CompetitorKind, IndicatorInput, Measure, ObservationKind, Opportunity, OpportunityAction, OpportunityBrief,
  OpportunityKind, ProjectStage,
} from './api';

export type Words = readonly [ar: string, en: string];
export const say = (w: Words, ar: boolean) => (ar ? w[0] : w[1]);

export const COMPETITOR_KINDS: Record<CompetitorKind, Words> = {
  developer: ['مطوّر', 'Developer'],
  marketer: ['مسوّق عقاري', 'Property marketer'],
  broker: ['وسيط', 'Broker'],
  other: ['أخرى', 'Other'],
};

export const STAGES: Record<ProjectStage, Words> = {
  off_plan: ['على الخارطة', 'Off-plan'],
  building: ['تحت الإنشاء', 'Under construction'],
  ready: ['جاهز', 'Ready'],
  sold_out: ['مباع بالكامل', 'Sold out'],
};

export const OBSERVATION_KINDS: Record<ObservationKind, Words> = {
  price: ['سعر', 'Price'],
  ad: ['إعلان', 'Ad'],
  offer: ['عرض', 'Offer'],
  message: ['رسالة', 'Message'],
  launch: ['إطلاق مشروع', 'Launch'],
  other: ['أخرى', 'Other'],
};

export const CHANNELS: Record<Channel, Words> = {
  meta: ['فيسبوك وإنستغرام', 'Facebook and Instagram'],
  google: ['جوجل', 'Google'],
  tiktok: ['تيك توك', 'TikTok'],
  snapchat: ['سناب شات', 'Snapchat'],
  x: ['X', 'X'],
  linkedin: ['لينكدإن', 'LinkedIn'],
  youtube: ['يوتيوب', 'YouTube'],
  website: ['موقع المنافس', 'Their website'],
  listing: ['منصة إعلانات عقارية', 'Listing portal'],
  billboard: ['لوحة إعلانية', 'Billboard'],
  exhibition: ['معرض', 'Exhibition'],
  sales_office: ['مكتب المبيعات', 'Sales office'],
  sms: ['رسالة نصية', 'Text message'],
  other: ['أخرى', 'Other'],
};

export const ACTIONS: Record<OpportunityAction, Words> = {
  content: ['طلب محتوى', 'Content request'],
  campaign: ['مسودة حملة', 'Draft campaign'],
  plan: ['تعديل في الخطة', 'Plan change'],
};

export const OPPORTUNITY_KINDS: Record<OpportunityKind, Words> = {
  competitor_cheaper: ['منافس أرخص', 'Competitor cheaper'],
  we_are_cheaper: ['سعرنا أقل', 'We are cheaper'],
  price_change: ['تغيّر سعر', 'Price changed'],
  competitor_launch: ['إطلاق منافس', 'Competitor launch'],
  competitor_offer: ['عرض منافس', 'Competitor offer'],
  competitor_quiet: ['منافس توقف عن الإعلان', 'Competitor went quiet'],
  manual: ['أضافها أحد الفريق', 'Added by the team'],
};

export const MEASURES: Record<Measure, Words> = {
  sale_price_per_metre: ['متوسط سعر المتر', 'Average price per m²'],
  deals_count: ['عدد الصفقات', 'Deals'],
  deals_value: ['قيمة الصفقات', 'Deals value'],
  rent_average: ['متوسط الإيجار السنوي', 'Average yearly rent'],
  price_index: ['الرقم القياسي للأسعار', 'Price index'],
};
const MONEY_MEASURES = new Set<Measure>(['sale_price_per_metre', 'deals_value', 'rent_average']);
export const MEASURE_KEYS = Object.keys(MEASURES) as Measure[];

/** A measure's value as it is shown: riyals rounded, a count or an index as a number. */
export function measureValue(measure: Measure, value: number, language: StandardLanguage) {
  return MONEY_MEASURES.has(measure) ? moneyRounded(value, language) : number(value, 2);
}

/** A day («12 نوفمبر», the year when it is not this year). */
export function day(value: string | null | undefined, language: StandardLanguage, now = new Date()): string {
  if (!value) return '';
  const date = fromDateValue(value.slice(0, 10));
  const sameYear = value.slice(0, 4) === toDateValue(now).slice(0, 4);
  return new Intl.DateTimeFormat(`${language === 'ar' ? 'ar-SA' : 'en-GB'}-u-ca-gregory-nu-latn`, {
    timeZone: 'Asia/Riyadh', day: 'numeric', month: 'long', year: sameYear ? undefined : 'numeric',
  }).format(date);
}

/** Whole days from a day to today. */
export function daysSince(value: string | null | undefined, now = new Date()): number | null {
  if (!value) return null;
  return Math.round((fromDateValue(toDateValue(now)).getTime() - fromDateValue(value.slice(0, 10)).getTime()) / 86_400_000);
}

export function competitorName(c: { name_ar: string | null; name_en: string | null } | null | undefined, ar: boolean): string {
  if (!c) return '';
  return (ar ? c.name_ar || c.name_en : c.name_en || c.name_ar) ?? '';
}

/** A price seen, «من 850,000.00 ر.س إلى 1,200,000.00 ر.س» or a price per metre. */
export function priceText(p: { price_from: number | null; price_to: number | null; price_per_metre?: number | null }, language: StandardLanguage): string {
  const ar = language === 'ar';
  const parts: string[] = [];
  if (p.price_from != null && p.price_to != null && p.price_to !== p.price_from) {
    parts.push(ar ? `من ${moneyRounded(p.price_from, language)} إلى ${moneyRounded(p.price_to, language)}` : `${moneyRounded(p.price_from, language)} to ${moneyRounded(p.price_to, language)}`);
  } else if (p.price_from != null) {
    parts.push(ar ? `يبدأ من ${moneyRounded(p.price_from, language)}` : `From ${moneyRounded(p.price_from, language)}`);
  } else if (p.price_to != null) {
    parts.push(ar ? `حتى ${moneyRounded(p.price_to, language)}` : `Up to ${moneyRounded(p.price_to, language)}`);
  }
  if (p.price_per_metre != null) parts.push(ar ? `${moneyRounded(p.price_per_metre, language)} للمتر` : `${moneyRounded(p.price_per_metre, language)} per m²`);
  return parts.join(ar ? '، ' : ', ');
}

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : null);
const pct = (v: unknown) => { const n = num(v); return n == null ? '' : `${number(Math.abs(n), 1)}%`; };

/**
 * What an opportunity found, in one sentence in the reader's language. A person's own opportunity says its title.
 * Names and figures sit in their own isolates (U+2068 … U+2069), so a Latin name, a percent or an amount keeps its
 * order inside an Arabic sentence («(4.9%)», never «(%4.9)»). Pass `{ isolate: false }` for text that is searched,
 * not shown.
 */
export function opportunityHeadline(
  o: Pick<OpportunityBrief, 'kind' | 'facts' | 'title'>,
  language: StandardLanguage,
  { isolate = true }: { isolate?: boolean } = {},
): string {
  const text = headline(o, language);
  return isolate ? text : text.replace(/[\u2066-\u2069]/g, '');
}

function headline(o: Pick<OpportunityBrief, 'kind' | 'facts' | 'title'>, language: StandardLanguage): string {
  const ar = language === 'ar';
  const f = o.facts ?? {};
  const w = (v: string | null) => (v == null || v === '' ? v : `\u2068${v}\u2069`);
  const competitor = w(str(f.competitor)) ?? (ar ? 'منافس' : 'A competitor');
  const theirs = w(str(f.competitor_project));
  const ours = w(str(f.our_project));
  // moneyRounded already isolates the amount with its currency.
  const amount = (v: unknown) => { const n = num(v); return n == null ? '' : moneyRounded(n, language); };
  const percent = (v: unknown) => w(pct(v))!;
  switch (o.kind) {
    case 'competitor_cheaper':
      return ar
        ? `${theirs ? `مشروع ${theirs}` : 'مشروع'} لشركة ${competitor} يبدأ من ${amount(f.their_from)}، أقل من ${ours ?? 'مشروعنا'} بنسبة ${percent(f.gap_pct)}`
        : `${theirs ?? 'A project'} by ${competitor} starts at ${amount(f.their_from)}, ${percent(f.gap_pct)} below ${ours ?? 'ours'}`;
    case 'we_are_cheaper':
      return ar
        ? `${ours ?? 'مشروعنا'} يبدأ من ${amount(f.our_from)}، أقل من ${theirs ? `مشروع ${theirs}` : 'مشروع'} لشركة ${competitor} بنسبة ${percent(f.gap_pct)}`
        : `${ours ?? 'Our project'} starts at ${amount(f.our_from)}, ${percent(f.gap_pct)} below ${theirs ?? 'a project'} by ${competitor}`;
    case 'price_change': {
      const up = (num(f.change_pct) ?? 0) > 0;
      return ar
        ? `${up ? 'رفعت' : 'خفّضت'} شركة ${competitor} سعر ${theirs ? `مشروع ${theirs}` : 'مشروعها'} من ${amount(f.old_from)} إلى ${amount(f.new_from)} (${percent(f.change_pct)})`
        : `${competitor} ${up ? 'raised' : 'cut'} the price of ${theirs ?? 'a project'} from ${amount(f.old_from)} to ${amount(f.new_from)} (${percent(f.change_pct)})`;
    }
    case 'competitor_launch': {
      const place = w(str(f.district) ?? str(f.city));
      return ar
        ? `أطلقت شركة ${competitor} ${theirs ? `مشروع ${theirs}` : 'مشروعًا جديدًا'}${place ? ` في ${place}` : ''}`
        : `${competitor} launched ${theirs ?? 'a new project'}${place ? ` in ${place}` : ''}`;
    }
    case 'competitor_offer':
      return ar
        ? `عرض من شركة ${competitor}${theirs ? ` في مشروع ${theirs}` : ''}: ${w(str(f.offer)) ?? ''}`
        : `An offer by ${competitor}${theirs ? ` on ${theirs}` : ''}: ${w(str(f.offer)) ?? ''}`;
    case 'competitor_quiet': {
      const days = num(f.days);
      const shown = days == null ? '' : w(number(days, 0))!;
      return ar
        ? `لم نرَ إعلانًا لشركة ${competitor} منذ ${shown} ${days != null && days >= 3 && days <= 10 ? 'أيام' : 'يومًا'}`
        : `No ad from ${competitor} seen for ${shown} days`;
    }
    default:
      return o.title ?? '';
  }
}

/**
 * Free text written by the market agent (a proposal's «التعديل المقترح», stored on the row) puts signed percents,
 * amounts and Latin names inside Arabic sentences. Each such run gets its own isolate so «(-4.9%)» never shows as
 * «(%4.9-)». Isolates already in the text are dropped first, so the result is the same however often it runs.
 */
export function isolateRuns(text: string): string {
  return text
    .replace(/[\u2066-\u2069]/g, '')
    .replace(/[-+]?\d[\d,]*(?:\.\d+)?%?|[A-Za-z](?:[A-Za-z0-9&'’. -]*[A-Za-z0-9])?/g, (run) => `\u2068${run}\u2069`);
}

/** What approving makes, with the permission it also needs. */
export function approvalNeeds(o: Pick<Opportunity, 'action'>, can: { make_content: boolean; make_campaign: boolean; change_plan: boolean; plans_ready?: boolean }, ar: boolean): string | undefined {
  if (o.action === 'content' && !can.make_content) return ar ? 'طلب المحتوى يحتاج صلاحية «إنشاء المحتوى».' : 'A content request needs the Make content permission.';
  if (o.action === 'campaign' && !can.make_campaign) return ar ? 'الحملة تحتاج صلاحية «إدارة الحملات».' : 'A campaign needs the Manage campaigns permission.';
  if (o.action === 'plan' && can.plans_ready === false) return ar ? 'الخطط غير متاحة بعد في هذه الشركة.' : 'Plans are not available in this company yet.';
  if (o.action === 'plan' && !can.change_plan) return ar ? 'تعديل الخطة يحتاج صلاحية «إدارة خطط التسويق».' : 'A plan change needs the Manage marketing plans permission.';
  return undefined;
}

/** A refused save in the person's language. Codes are the database's («code: …»). */
const REFUSALS: Record<string, Words> = {
  market_name: ['اكتب اسم المنافس.', 'Write the competitor’s name.'],
  market_kind: ['اختر نوع الشركة.', 'Choose what kind of company it is.'],
  market_link: ['اكتب رابطًا كاملًا، مثل https://example.com', 'Write a full web address, such as https://example.com'],
  market_competitor_exists: ['هذا المنافس مضاف من قبل لهذا العميل.', 'This client already watches a competitor by that name.'],
  market_competitor_missing: ['لم يعد هذا المنافس موجودًا.', 'This competitor no longer exists.'],
  market_project_name: ['اكتب اسم المشروع.', 'Write the project’s name.'],
  market_stage: ['اختر مرحلة المشروع.', 'Choose the project’s stage.'],
  market_project_missing: ['لم يعد هذا المشروع موجودًا.', 'This project no longer exists.'],
  market_project_other: ['هذا المشروع لمنافس آخر.', 'That project is another competitor’s.'],
  market_archived: ['أعد المنافس من الأرشيف قبل أن تسجّل عنه.', 'Bring the competitor back before recording.'],
  market_observation_kind: ['اختر نوع ما رأيته.', 'Choose what you saw.'],
  market_observation_incomplete: ['أكمل الحقول: السعر، أو نص الرسالة أو الإعلان، أو تفاصيل العرض.', 'Fill in what you saw: a price for a price, the words for a message or an ad, the offer for an offer.'],
  market_observation_value: ['تحقّق من كتابة الأرقام والتواريخ.', 'A number or a date is not written right.'],
  market_observation_missing: ['لم يعد هذا الرصد موجودًا.', 'This record no longer exists.'],
  market_source: ['اختر المصدر الذي رأيته فيه.', 'Choose where you saw it.'],
  market_source_link: ['أضف رابط المكان الذي رأيته فيه.', 'Add the link to where you saw it.'],
  market_future: ['اختر يومًا لا يتجاوز اليوم.', 'The day seen cannot be in the future.'],
  market_title: ['صِف الفرصة.', 'Say what the opportunity is.'],
  market_action: ['اختر ما تتحول إليه الفرصة.', 'Choose what it should become.'],
  market_opportunity_missing: ['لم تعد هذه الفرصة موجودة.', 'This opportunity no longer exists.'],
  market_opportunity_closed: ['هذه الفرصة أُغلقت من قبل.', 'This opportunity is already closed.'],
  market_opportunity_not_dismissed: ['لا يُعاد فتح إلا فرصة مستبعدة.', 'Only a dismissed opportunity opens again.'],
  market_project_needed: ['اختر المشروع الذي يُكتب له المحتوى.', 'Choose the project the content is for.'],
  market_focus: ['اكتب عمّ يدور المحتوى.', 'Say what the content is about.'],
  market_campaign_name: ['اكتب اسم الحملة.', 'Name the campaign.'],
  market_plan_needed: ['اختر الخطة التي يُقترح عليها التعديل.', 'Choose the plan the change is for.'],
  market_plans_missing: ['الخطط غير متاحة بعد في هذه الشركة.', 'Plans are not available in this company yet.'],
  market_change: ['اكتب التعديل المطلوب في الخطة.', 'Say what should change in the plan.'],
  market_settings_range: ['النسب من 1 إلى 90، والأيام من 7 إلى 180.', 'Percentages are 1 to 90 and days 7 to 180.'],
  market_settings_value: ['اكتب رقمًا.', 'Write a number.'],
  market_status: ['اختر المفتوحة أو المعتمدة أو المستبعدة.', 'Choose open, done or dismissed.'],
  market_indicator_rows: ['أضف مؤشرًا واحدًا على الأقل.', 'Add at least one figure.'],
  market_indicator_many: ['ألفا صف على الأكثر في المرة الواحدة.', 'Bring in at most 2,000 rows at a time.'],
  market_indicator_incomplete: ['كل صف يحتاج مدينة ومقياسًا وقيمة وفترة.', 'Each row needs a city, a measure, a value and its period.'],
  market_indicator_missing: ['لم يعد هذا المؤشر موجودًا.', 'This figure no longer exists.'],
  mkt_client_mixed: ['هذا لعميل آخر، فلا يُستعمل هنا.', 'This belongs to another client and cannot be used for this one.'],
  mkt_client_denied: ['هذا العميل غير مسند إليك.', 'You are not assigned to this client.'],
  mkt_client_missing: ['لم يعد هذا العميل موجودًا.', 'This client no longer exists.'],
  access_denied: ['ليست لديك صلاحية لهذا.', 'You do not have permission for this.'],
};

export function refusalCode(reason: unknown): string | null {
  const message = reason && typeof reason === 'object' && 'message' in reason ? String((reason as { message: unknown }).message) : String(reason ?? '');
  const match = /^([a-z_]+):/.exec(message.trim());
  return match?.[1] ?? null;
}

export function refusal(reason: unknown, ar: boolean, fallback: Words): string {
  return say(REFUSALS[refusalCode(reason) ?? ''] ?? fallback, ar);
}

const MEASURE_NAMES: Record<string, Measure> = {
  sale_price_per_metre: 'sale_price_per_metre', 'سعر المتر': 'sale_price_per_metre', 'متوسط سعر المتر': 'sale_price_per_metre', 'price per metre': 'sale_price_per_metre', 'price per m2': 'sale_price_per_metre',
  deals_count: 'deals_count', 'عدد الصفقات': 'deals_count', deals: 'deals_count', 'deal count': 'deals_count',
  deals_value: 'deals_value', 'قيمة الصفقات': 'deals_value', 'deal value': 'deals_value',
  rent_average: 'rent_average', 'متوسط الإيجار': 'rent_average', 'متوسط الإيجار السنوي': 'rent_average', rent: 'rent_average',
  price_index: 'price_index', 'الرقم القياسي': 'price_index', index: 'price_index',
};

export interface PastedRows { rows: IndicatorInput[]; problems: { line: number; text: string }[] }

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const arabicDigits = (s: string) => s.replace(/[٠-٩۰-۹]/g, (d) => String(d.charCodeAt(0) & 15));

/**
 * Pasted rows of a government file, one per line, as columns: city, district, property type, measure, value,
 * period start, period end. Columns are split by a tab (a spreadsheet's copy) or a comma; a first line naming the
 * columns is skipped. Each value is kept as it was written: nothing is rounded or changed. A row that cannot be read is
 * named with its line, and nothing is saved until every row reads.
 */
export function readPastedRows(text: string, ar: boolean): PastedRows {
  const rows: IndicatorInput[] = [];
  const problems: PastedRows['problems'] = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((raw, index) => {
    const line = raw.trim();
    if (!line) return;
    const cells = (line.includes('\t') ? line.split('\t') : line.split(',')).map((c) => arabicDigits(c.trim().replace(/^"|"$/g, '')));
    if (index === 0 && /city|المدينة/i.test(cells[0] ?? '')) return;
    const [city = '', district = '', propertyType = '', measureText = '', valueText = '', start = '', end = ''] = cells;
    const measure = MEASURE_NAMES[measureText.toLowerCase()] ?? MEASURE_NAMES[measureText];
    const value = valueText.replace(/[,\s]/g, '');
    const wrong = !city ? say(['المدينة ناقصة', 'the city is missing'], ar)
      : !measure ? say(['المقياس غير معروف', 'the measure is not one we know'], ar)
      : !/^\d+(\.\d+)?$/.test(value) ? say(['القيمة ليست رقمًا', 'the value is not a number'], ar)
      : !DATE.test(start) ? say(['بداية الفترة ليست تاريخًا بصيغة 2026-01-31', 'the period start is not a date like 2026-01-31'], ar)
      : end && !DATE.test(end) ? say(['نهاية الفترة ليست تاريخًا بصيغة 2026-03-31', 'the period end is not a date like 2026-03-31'], ar)
      : end && end < start ? say(['نهاية الفترة قبل بدايتها', 'the period ends before it starts'], ar)
      : null;
    if (wrong) { problems.push({ line: index + 1, text: wrong }); return; }
    rows.push({ city, district: district || null, property_type: propertyType || null, measure: measure!, value, period_start: start, period_end: end || start });
  });
  return { rows, problems };
}

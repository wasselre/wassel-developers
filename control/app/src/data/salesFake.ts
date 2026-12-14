// Sample sales companies, brokers and referrals for HQ's sample-data mode (devFake.ts): the real hq_sales rules of the
// control chain on the in-page PGlite, so every refusal (a missing key, a lost stage without its reason, deleting a paid
// referral) and every automatic change (commissions due once a company signs) is the database's own.
// Synthetic only: every company, person and broker is an example marked «(مثال)»; phone numbers are 050 000 …

type Db = {
  query: <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<{ rows: T[] }>;
};

type Stage = 'lead' | 'contacted' | 'meeting' | 'demo' | 'trial' | 'won' | 'lost';
type Owner = 'me' | 'colleague' | null;

/** One sample company: [name, city, verification, stage, owner, source, next step, its day from today, last contact (days ago)]. */
type Company = [string, string, string, Stage, Owner, string | null, string | null, number | null, number | null];

const COMPANIES: Company[] = [
  ['دار الأفق للتطوير (مثال)', 'الرياض', 'confirmed', 'lead', 'me', 'linkedin', 'الاتصال بالمدير التنفيذي للتعريف بوصل', 2, null],
  ['مطورو الواحة الخضراء (مثال)', 'الرياض', 'wafi', 'lead', 'me', null, null, null, null],
  ['شركة النخبة العمرانية (مثال)', 'جدة', 'confirmed_web', 'lead', 'colleague', 'event', 'إرسال تعريف قصير بوصل على واتساب', 1, null],
  ['بيوت الرمال الذهبية (مثال)', 'الدمام', 'unverified', 'lead', null, null, null, null, null],
  ['مساكن الريادة (مثال)', 'الرياض', 'wafi', 'lead', null, null, null, null, null],
  ['أبراج المرسى (مثال)', 'جدة', 'maybe_not_residential', 'lead', null, null, null, null, null],
  ['عمران الشمال (مثال)', 'الرياض', 'wafi', 'lead', 'colleague', 'cold_call', 'معرفة من يقرر في المبيعات', 4, null],
  ['شركة الديار المتحدة (مثال)', 'الدمام', 'confirmed', 'lead', null, null, null, null, null],
  ['روابي نجد للتطوير (مثال)', 'الرياض', 'wafi', 'lead', 'me', 'personal', 'طلب موعد عبر صديق مشترك', 6, null],
  ['مجموعة السنابل العقارية (مثال)', 'الرياض', 'unverified', 'lead', null, null, null, null, null],
  ['أركان الساحل (مثال)', 'جدة', 'wafi', 'lead', null, 'website', null, null, null],
  ['منازل الضاحية (مثال)', 'الرياض', 'confirmed', 'lead', null, null, null, null, null],
  ['شركة البيان للتطوير (مثال)', 'الرياض', 'confirmed', 'contacted', 'me', 'linkedin', 'الاتصال لتحديد موعد اجتماع', -3, 9],
  ['تلال الشرقية (مثال)', 'الدمام', 'wafi', 'lead', 'colleague', 'referral', 'التعريف بوصل بعد ترشيح الوسيط', 3, null],
  ['إعمار الحي النموذجي (مثال)', 'الرياض', 'confirmed_web', 'contacted', 'colleague', 'cold_call', 'إرسال ملف التعريف بالبريد', -2, 5],
  ['قمم البناء (مثال)', 'جدة', 'wafi', 'contacted', 'me', 'whatsapp', 'متابعة الرد على رسالة واتساب', 5, 2],
  ['شركة المدار السكني (مثال)', 'الرياض', 'confirmed', 'contacted', 'me', 'event', null, null, 21],
  ['فلل الياسمين (مثال)', 'الرياض', 'wafi', 'contacted', 'colleague', 'personal', 'الاتصال بمدير التسويق', 7, 1],
  ['بوابة الخليج للتطوير (مثال)', 'الدمام', 'confirmed', 'contacted', null, 'linkedin', null, null, 18],
  ['أساس المستقبل (مثال)', 'الرياض', 'wafi', 'contacted', 'me', 'cold_call', 'إرسال عرض مختصر للأسعار', 2, 3],
  ['شركة الركائز (مثال)', 'الرياض', 'confirmed', 'meeting', 'me', 'event', 'إرسال ملخص الاجتماع وموعد العرض', -1, 4],
  ['مدن الواحة (مثال)', 'جدة', 'confirmed', 'meeting', 'colleague', 'referral', 'تأكيد موعد العرض مع فريق المبيعات', 3, 0],
  ['دار المروج (مثال)', 'الرياض', 'wafi', 'meeting', 'me', 'linkedin', 'تحضير عرض مخصص لمشروعهم الجديد', 4, 0],
  ['نماء العقارية (مثال)', 'الدمام', 'confirmed_web', 'meeting', 'colleague', 'personal', 'الاتصال بالمدير المالي', 8, 6],
  ['شركة الأصالة للتطوير (مثال)', 'الرياض', 'confirmed', 'meeting', 'me', 'website', 'إرسال دراسة حالة مشابهة', 2, 2],
  ['حدائق الصفا (مثال)', 'جدة', 'wafi', 'meeting', null, 'cold_call', null, null, 16],
  ['المنارة للمشاريع السكنية (مثال)', 'الرياض', 'confirmed', 'demo', 'me', 'event', 'متابعة رأيهم في العرض', -6, 8],
  ['لؤلؤة البحر (مثال)', 'جدة', 'confirmed', 'demo', 'colleague', 'referral', 'إرسال عرض السعر الرسمي', 1, 3],
  ['شركة سما الرياض (مثال)', 'الرياض', 'wafi', 'demo', 'me', 'linkedin', 'تجهيز حساب تجربة لفريق المبيعات', 3, 1],
  ['جسور التطوير (مثال)', 'الدمام', 'confirmed', 'demo', 'colleague', 'personal', 'الإجابة عن أسئلة الربط مع نظامهم', 5, 4],
  ['أفق جدة السكني (مثال)', 'جدة', 'confirmed_web', 'demo', 'me', 'whatsapp', 'عرض ثانٍ للإدارة العليا', 9, 2],
  ['مشارف الدمام (مثال)', 'الدمام', 'confirmed', 'trial', 'colleague', 'event', 'جمع ملاحظات فريق المبيعات على التجربة', -10, 12],
  ['شركة الوفاق العمراني (مثال)', 'الرياض', 'confirmed', 'trial', 'me', 'linkedin', 'تدريب فريق المبيعات على العملاء والمواعيد', 2, 1],
  ['ربوع المملكة (مثال)', 'الرياض', 'wafi', 'trial', 'me', 'personal', 'مراجعة نتائج الأسبوع الأول من التجربة', 4, 3],
  ['درة الشرق (مثال)', 'الدمام', 'confirmed', 'won', 'me', 'referral', 'تجهيز حساب الشركة وتدريب الفريق', 7, 2],
  ['الفنار للتطوير (مثال)', 'الرياض', 'confirmed', 'won', 'colleague', 'referral', null, null, 10],
  ['شركة البنيان المتين (مثال)', 'جدة', 'confirmed', 'won', 'me', 'referral', 'اجتماع المتابعة بعد الشهر الأول', 20, 5],
  ['سدرة السكنية (مثال)', 'الرياض', 'confirmed_web', 'won', 'colleague', 'event', null, null, 30],
  ['واجهة الكورنيش (مثال)', 'جدة', 'wafi', 'lost', 'me', 'referral', null, null, 25],
  ['شركة العمران الحديث (مثال)', 'الرياض', 'unverified', 'lost', 'colleague', 'cold_call', null, null, 40],
];

const LOST_REASONS: Record<number, string> = { 38: 'other_system', 39: 'not_developer' };
const PIPELINE: Stage[] = ['lead', 'contacted', 'meeting', 'demo', 'trial', 'won'];
/** How many contacts each stage has logged, and their kinds from the first. */
const KINDS: Record<Stage, string[]> = {
  lead: [],
  contacted: ['call', 'whatsapp'],
  meeting: ['call', 'whatsapp', 'meeting'],
  demo: ['call', 'meeting', 'demo'],
  trial: ['call', 'meeting', 'demo', 'email'],
  won: ['call', 'meeting', 'demo', 'visit', 'email'],
  lost: ['call', 'email'],
};
const OUTCOMES: Record<string, string> = {
  call: 'تحدثنا مع مدير المبيعات، وطلب معلومات عن إدارة العملاء والمواعيد.',
  whatsapp: 'أرسلنا ملف التعريف بوصل، وردّوا بأنهم سيطّلعون عليه هذا الأسبوع.',
  meeting: 'اجتمعنا بالمدير التنفيذي ومدير المبيعات، واهتمّوا بمتابعة العملاء المحتملين.',
  demo: 'عرضنا لهم وصل ببياناتهم، وسألوا عن ربط واتساب والتقارير.',
  email: 'أرسلنا عرض السعر وشروط الاشتراك بالبريد.',
  visit: 'زرناهم في المكتب واتفقنا على موعد بدء الحساب.',
  other: 'ملاحظة عامة عن الشركة.',
};
const PEOPLE: [string, string][] = [
  ['خالد المثال', 'المدير التنفيذي'],
  ['نورة التجريبية', 'مديرة المبيعات'],
  ['سعد النموذج', 'مدير التسويق'],
  ['ريم الافتراضية', 'مديرة المشاريع'],
];

/** A second salesperson of the sample, with a name, so the owner filter has more than one person. */
export const SALES_COLLEAGUE = '00000000-0000-4000-8000-000000000997';

export async function seedSales(db: Db, owner: string) {
  const colleague = SALES_COLLEAGUE;
  // Sample operators read as people: the signed-in operator gets a name if it has none, and the colleague has one.
  await db.query(`UPDATE public.fleet_operators SET full_name = coalesce(full_name, 'نورة الشمري') WHERE user_id = $1`, [owner]);
  await db.query(`INSERT INTO auth.users VALUES ($1) ON CONFLICT DO NOTHING`, [colleague]);
  await db.query(`INSERT INTO public.fleet_operators(user_id, email, full_name) VALUES ($1, 'sales@example.test', 'خالد الدوسري')
    ON CONFLICT DO NOTHING`, [colleague]);
  await db.query(`INSERT INTO public.fleet_operator_permissions(user_id, key) VALUES ($1, 'hq.sales.manage') ON CONFLICT DO NOTHING`, [colleague]);
  const ids: string[] = [];
  for (const [index, [name, city, checked, stage, who, source, nextStep, nextOn, lastContact]] of COMPANIES.entries()) {
    const ownerId = who === 'me' ? owner : who === 'colleague' ? colleague : null;
    const days = 60 - index;
    const row = (await db.query<{ id: string }>(
      `INSERT INTO public.hq_sales_prospects(name, city, checked, stage, owner_id, lead_source, next_step, next_step_on, lost_reason,
         data_source, projects, units, project_types, website, phone, stage_changed_at, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, CASE WHEN $8::integer IS NULL THEN NULL ELSE control_private.hq_today() + $8::integer END, $9,
         'قائمة وصل (مثال)', $10, $11, $12, $13, $14, now() - make_interval(days => $15::integer), now() - make_interval(days => $16::integer), now())
       RETURNING id`,
      [name, city, checked, stage, ownerId, source, nextStep, nextOn, LOST_REASONS[index] ?? null,
        (index % 6) + 1, index % 3 === 0 ? `${(index + 2) * 40}` : null, index % 2 === 0 ? 'فلل، شقق' : 'شقق',
        index % 4 === 0 ? `https://example.com/sample-${index + 1}` : null, `050 000 ${String(1000 + index).padStart(4, '0')}`,
        Math.max(lastContact ?? 0, 1), days],
    )).rows[0]!;
    ids.push(row.id);

    // The stage history walks the pipeline up to the company's stage (or to where it was lost).
    const reached = stage === 'lost' ? ['lead', 'contacted', 'lost'] : PIPELINE.slice(0, PIPELINE.indexOf(stage) + 1);
    for (const [step, to] of reached.entries()) {
      await db.query(`INSERT INTO public.hq_sales_stage_history(prospect_id, from_stage, to_stage, at, by_user)
        VALUES ($1, $2, $3, now() - make_interval(days => $4::integer), $5)`,
      [row.id, step === 0 ? null : reached[step - 1], to, Math.max(days - step * 7, (lastContact ?? 0) + reached.length - step), step === 0 ? null : ownerId]);
    }

    // The contacts log: the newest is `lastContact` days ago; the very newest meetings fall this week.
    const kinds = KINDS[stage];
    for (const [step, kind] of kinds.entries()) {
      const back = kinds.length - 1 - step;
      const thisWeek = lastContact === 0 && back === 0;
      const ago = thisWeek ? '3 hours' : `${(lastContact ?? 0) + back * 6} days`;
      const what = thisWeek ? 'meeting' : kind;
      const person = PEOPLE[(index + step) % PEOPLE.length]![0];
      await db.query(`INSERT INTO public.hq_sales_activities(prospect_id, happened_at, kind, with_whom, outcome, by_user)
        VALUES ($1, now() - $2::interval, $3, $4, $5, $6)`, [row.id, ago, what, person, OUTCOMES[what], ownerId]);
    }

    // One or two people at every company that has been contacted, the first of them the main one.
    if (stage !== 'lead' || index % 3 === 0) {
      const people = index % 2 === 0 ? 2 : 1;
      for (let n = 0; n < people; n += 1) {
        const [person, role] = PEOPLE[(index + n) % PEOPLE.length]!;
        await db.query(`INSERT INTO public.hq_sales_contacts(prospect_id, name, role, phone, email, main) VALUES ($1, $2, $3, $4, $5, $6)`,
          [row.id, person, role, `050 000 ${String(2000 + index * 2 + n).padStart(4, '0')}`, n === 0 ? `sample${index + 1}@example.com` : null, n === 0]);
      }
    }
  }

  // Three brokers: two on a percentage of the first-year subscription, one on a fixed amount.
  const broker = async (name: string, kind: string, ckind: string, percent: number | null, sar: number | null, phone: string) =>
    (await db.query<{ id: string }>(`INSERT INTO public.hq_sales_brokers(name, kind, phone, commission_kind, commission_percent, commission_sar, note)
      VALUES ($1, $2, $3, $4, $5, $6, 'وسيط تجريبي لعرض الإحالات') RETURNING id`, [name, kind, phone, ckind, percent, sar])).rows[0]!.id;
  const fahad = await broker('فهد الوسيط (مثال)', 'person', 'percent', 10, null, '050 000 0201');
  const office = await broker('مكتب الدليل العقاري (مثال)', 'company', 'fixed', null, 5000, '050 000 0202');
  const salma = await broker('سلمى المحيلة (مثال)', 'person', 'percent', 7.5, null, '050 000 0203');

  const refer = (company: number, brokerId: string, ago: number, kind: string, percent: number | null, sar: number | null, status: string, paidAgo: number | null, paidSar: number | null = null) =>
    db.query(`INSERT INTO public.hq_sales_referrals(prospect_id, broker_id, referred_on, commission_kind, commission_percent, commission_sar, status, paid_on, paid_sar, paid_by)
      VALUES ($1, $2, control_private.hq_today() - $3::integer, $4, $5, $6, $7, CASE WHEN $8::integer IS NULL THEN NULL ELSE control_private.hq_today() - $8::integer END,
        $9, CASE WHEN $9::numeric IS NULL THEN NULL ELSE $10::uuid END)`,
    [ids[company], brokerId, ago, kind, percent, sar, status, paidAgo, paidSar, owner]);
  await refer(34, fahad, 70, 'percent', 10, null, 'paid', 5, 4800);
  await refer(35, fahad, 55, 'percent', 10, null, 'due', null);
  await refer(21, fahad, 20, 'percent', 10, null, 'pending', null);
  await refer(36, office, 50, 'fixed', null, 7500, 'due', null);
  await refer(13, office, 6, 'fixed', null, 5000, 'pending', null);
  await refer(27, salma, 30, 'percent', 7.5, null, 'pending', null);
  await refer(38, salma, 45, 'percent', 7.5, null, 'cancelled', null);
}

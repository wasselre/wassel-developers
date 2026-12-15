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
  ['أبراج المرسى (مثال)', 'ينبع', 'maybe_not_residential', 'lead', null, null, null, null, null],
  ['عمران الشمال (مثال)', 'الرياض', 'wafi', 'lead', 'colleague', 'cold_call', 'معرفة من يقرر في المبيعات', 4, null],
  ['شركة الديار المتحدة (مثال)', 'الدمام', 'confirmed', 'lead', null, null, null, null, null],
  ['روابي نجد للتطوير (مثال)', 'الرياض', 'wafi', 'lead', 'me', 'personal', 'طلب موعد عبر صديق مشترك', 6, null],
  ['مجموعة السنابل العقارية (مثال)', 'بريدة', 'unverified', 'lead', null, null, null, null, null],
  ['أركان الساحل (مثال)', 'الخبر', 'wafi', 'lead', null, 'website', null, null, null],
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

// A small part of the reference geography (data/geography, the same ids), so the location picker, the list's place
// filters and the map work in sample mode: Saudi Arabia, three regions, their main cities and a few districts each.
const SA = 'd15a0003-0000-4000-8000-000000000001';
const REGIONS: [string, string, string][] = [
  ['9c0c7a82-738d-6456-2101-b7226cc84e20', 'منطقة الرياض', 'Riyadh'],
  ['a8f6d15d-e5a5-3c10-b7ae-1af268f90a5e', 'منطقة مكة المكرمة', 'Makkah'],
  ['f1ce9938-931a-f6c8-fd04-008109503e1f', 'المنطقة الشرقية', 'Eastern Province'],
];
/** [id, region, Arabic, English, centre]. */
const CITIES: [string, string, string, string, number, number][] = [
  ['44254a38-ce40-938f-17b7-55814a44e45c', REGIONS[0]![0], 'الرياض', 'Riyadh', 24.7525, 46.6656],
  ['f298d2d4-12e1-2a5d-dd0f-38ff2d9588aa', REGIONS[1]![0], 'جدة', 'Jeddah', 21.5713, 39.1473],
  ['91083293-8407-9b10-5aaa-6183ab79aa8b', REGIONS[2]![0], 'الدمام', 'Dammam', 26.4103, 50.0880],
];
/** [id, city index, Arabic, English, lat, lng]. */
const DISTRICTS: [string, number, string, string, number, number][] = [
  ['7d7e900c-91ef-d05b-b365-4fdff4466806', 0, 'حي الملقا', 'Al Malqa Dist.', 24.798971, 46.597549],
  ['5d788587-4219-7ad2-a6b6-e0bbfebde16d', 0, 'حي النرجس', 'Al Narjis Dist.', 24.886842, 46.645244],
  ['787da596-c873-5124-0fef-b08e4857d90f', 0, 'حي الياسمين', 'Al Yasmeen Dist.', 24.82287, 46.643784],
  ['930a35df-cad7-d1f0-fdad-7df124aff0cc', 0, 'حي العليا', 'Al Olaya Dist.', 24.693102, 46.684468],
  ['a61d434a-4d4c-2c1b-6def-fcecc45a233c', 0, 'حي حطين', 'Hiteen Dist.', 24.762135, 46.600674],
  ['933ffe22-1a62-71b0-abd4-4903ac5713f9', 0, 'حي الصحافة', 'Al Sahafah Dist.', 24.799951, 46.639006],
  ['f91827f0-78f0-9c94-3800-131cb1953a9a', 1, 'حي الشاطئ', 'Ash Shati Dist.', 21.599602, 39.113555],
  ['21a36308-2308-4e52-ed01-1045c7888513', 1, 'حي الزهراء', 'Az Zahra Dist.', 21.591794, 39.133728],
  ['d9a54e13-3cfe-c75d-1d37-e864d3b82b8b', 1, 'حي الحمراء', 'Al Hamra Dist.', 21.527384, 39.164121],
  ['5c932b31-ed00-d109-7a55-929b315118fd', 1, 'حي الروضة', 'Ar Rawdah Dist.', 21.564022, 39.156418],
  ['a4f36fa5-7446-caf4-697d-b239af57b0dd', 2, 'حي الشاطئ الغربي', 'Ash Shati Al Gharbi Dist.', 26.475805, 50.121223],
  ['c917f426-9ed3-eed1-7c7b-dd1848b61b03', 2, 'حي الفيصلية', 'Al Faisaliyah Dist.', 26.392941, 50.063123],
  ['9edf9331-da96-fab5-58f9-6849eab851d1', 2, 'حي الريان', 'Ar Rayyan Dist.', 26.405004, 50.092856],
  ['898cd395-236f-f0f3-5528-4ee49412eda6', 2, 'حي الجلوية', 'Al Jalawiyah Dist.', 26.435673, 50.074453],
];

async function seedGeography(db: Db) {
  await db.query(`INSERT INTO public.hq_geo_countries(id, iso_code, name_ar, name_en) VALUES ($1, 'SA', 'السعودية', 'Saudi Arabia')
    ON CONFLICT DO NOTHING`, [SA]);
  for (const [id, ar, en] of REGIONS) {
    await db.query(`INSERT INTO public.hq_geo_regions(id, country_id, name_ar, name_en) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`, [id, SA, ar, en]);
  }
  for (const [id, region, ar, en, lat, lng] of CITIES) {
    await db.query(`INSERT INTO public.hq_geo_cities(id, region_id, name_ar, name_en, center_lat, center_lng) VALUES ($1, $2, $3, $4, $5, $6)
      ON CONFLICT DO NOTHING`, [id, region, ar, en, lat, lng]);
  }
  for (const [id, city, ar, en, lat, lng] of DISTRICTS) {
    await db.query(`INSERT INTO public.hq_geo_districts(id, city_id, name_ar, name_en, center_lat, center_lng) VALUES ($1, $2, $3, $4, $5, $6)
      ON CONFLICT DO NOTHING`, [id, CITIES[city]![0], ar, en, lat, lng]);
  }
}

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
  await seedGeography(db);
  const cityIndex: Record<string, number> = { 'الرياض': 0, 'جدة': 1, 'الدمام': 2 };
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

    // Where they are and what they are worth, for most companies past the first contact: the city from the picker,
    // a district for some, the office's exact point for some; the others keep only the imported city text, so the map
    // shows exact, approximate and missing places (a city outside the sample geography has no centre: no place).
    if (cityIndex[city] !== undefined && (stage !== 'lead' || index % 4 === 0)) {
      const place = CITIES[cityIndex[city]!]!;
      const districts = DISTRICTS.filter(([, c]) => CITIES[c]![0] === place[0]);
      const district = index % 3 === 2 ? null : districts[index % districts.length]!;
      const exact = district && index % 2 === 0;
      await db.query(`UPDATE public.hq_sales_prospects SET country_id = $2, region_id = $3, city_id = $4, district_id = $5,
          office_lat = $6, office_lng = $7, projects_value_sar = $8, deal_value_sar = $9 WHERE id = $1`,
        [row.id, SA, place[1], place[0], district?.[0] ?? null,
          exact ? Math.round((district[4] + 0.0031 * ((index % 5) - 2)) * 1e6) / 1e6 : null,
          exact ? Math.round((district[5] + 0.0027 * ((index % 7) - 3)) * 1e6) / 1e6 : null,
          stage === 'lead' ? null : (index % 6 + 1) * 85_000_000, stage === 'lead' ? null : 18_000 + (index % 5) * 6_000]);
    }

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

  // Sizes: the research file's class for some; the rest follow the estimate from their projects, or have none.
  const CLASSES = ['كبير جدًا', 'كبير', 'متوسط', 'صغير', 'صغير جدًا', 'غير محدد'];
  for (const [index, id] of ids.entries()) {
    if (index % 3 === 0) await db.query(`UPDATE public.hq_sales_prospects SET size_class = $2 WHERE id = $1`, [id, CLASSES[(index / 3) % CLASSES.length]]);
    else if (index % 5 === 4) await db.query(`UPDATE public.hq_sales_prospects SET projects = NULL WHERE id = $1`, [id]);
  }

  // «زيارات اليوم»: the signed-in person's plan for today and tomorrow, one company visited yesterday and one not
  // reached, and the colleague's own plan for today.
  const visit = async (user: string, day: number, company: number, position: number, status = 'planned') =>
    (await db.query<{ id: string }>(`INSERT INTO public.hq_sales_visits(user_id, day, prospect_id, position, status)
      VALUES ($1, control_private.hq_today() + $2::integer, $3, $4, $5) RETURNING id`, [user, day, ids[company], position, status])).rows[0]!.id;
  await db.query(`INSERT INTO public.fleet_operator_permissions(user_id, key) VALUES ($1, 'hq.sales.visits') ON CONFLICT DO NOTHING`, [colleague]);
  for (const [position, company] of [20, 22, 24, 12].entries()) await visit(owner, 0, company, position + 1);
  const done = await visit(owner, -1, 0, 1, 'visited');
  const met = (await db.query<{ id: string }>(`INSERT INTO public.hq_sales_activities(prospect_id, happened_at, kind, with_whom, outcome, by_user)
    VALUES ($1, now() - interval '20 hours', 'visit', 'مدير المبيعات', 'زرت المكتب وتركت ملف التعريف، وطلبوا عرضًا الأسبوع القادم', $2) RETURNING id`,
  [ids[0], owner])).rows[0]!.id;
  await db.query(`UPDATE public.hq_sales_visits SET activity_id = $2 WHERE id = $1`, [done, met]);
  await visit(owner, -1, 14, 2);
  await visit(owner, 1, 29, 1);
  await visit(owner, 1, 25, 2);
  await visit(colleague, 0, 21, 1);
  await visit(colleague, 0, 27, 2);
}

/**
 * Marketing workspace («التسويق») fake data for the TEST company.
 *
 * Only what the served Marketing screens show and the served write paths make
 * (docs/marketing-sections.md, docs/marketing-workspace.md):
 *   - campaigns through app_marketing('campaign_create'): paused plans with the app's own
 *     blocked Meta structure step ('meta_not_configured'); nothing reaches Meta;
 *   - content items through app_marketing_content_create (sized placements), then the workflow as
 *     people work it: writing saved (content_save) and submitted (task_complete), owners changed,
 *     unassigned or blocked (task_assign), comments (comment_add), planned dates moved
 *     (app_marketing_act 'plan_date'), reference PDFs attached (asset_attach 'reference');
 *   - one channel-only item (app_marketing 'content_create', no placements, so no size rule) that
 *     goes the whole way: TEST's existing sample image attached as the final design (asset_attach
 *     'final', owner decision 2026-11-26, no new file), design submitted, changes requested at
 *     design approval and at final approval, approved at both, approved for execution (paid: the
 *     app's blocked Meta ad step). A file can back only one library asset (mos_assets_file_id_uidx),
 *     so the one sample image gives one such item; the PDFs are references, one item each;
 *   - weekly content batches through app_marketing_batch('create'), a few undone;
 *   - calendar notes through app_marketing_act('note_add'), a few removed ('note_archive');
 *   - notify-only rules through app_marketing_act ('rule_save', a second version, trial
 *     'rule_check', 'rule_enable', 'rule_archive'). Their versions, runs and results can never be
 *     deleted, so rules stay after `remove` and are counted under kept_*;
 *   - Results: about 60% of this run's Sales visits and reservations credited to this run's campaigns
 *     of their project through the Results correction (app_attribution_correct), last and first
 *     touch. Corrections are append-only and stay after `remove` (kept_*). Arrivals are not seeded:
 *     only Meta's lead import, an ad's WhatsApp greeting or the website form write them.
 *
 * Not seeded: scheduling (it needs a connected account and queues a publishing job), publications,
 * fact approvals (immutable and nothing can carry the marker), presets and settings, writer/
 * designer/brochure work (AI jobs or the server-only /api/marketing-studio), the older Marketing
 * OS screens (/api/marketing-os is not served and their pages have no route) and the archived
 * record models.
 *
 * Markers: a campaign's audience, a content item's brief, a batch's plan brief, a note's body and
 * a rule's name end with seed_note_ar(), "(بيانات تجريبية seed-<run>)". Everything else is found
 * through those rows; the attached files themselves are never touched.
 */
import { text, json } from './sql.mjs';

const AR_MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];

const CAMPAIGN_NAMES = [
  'إطلاق {p}', 'حملة عملاء محتملين — {p}', 'عروض {m} — {p}', 'زيارات الشقة النموذجية — {p}',
  'إعادة استهداف زوار الموقع — {p}', 'الوعي بالمرحلة الثانية — {p}', 'خطط الدفع الميسرة — {p}',
  'معرض العقار — {p}', 'الوحدات الأخيرة — {p}', 'حملة {m} للعائلات — {p}',
];
const AUDIENCES = [
  'عائلات سعودية ٢٨–٤٥ سنة في الرياض', 'مستثمرون أفراد مهتمون بالعقار', 'موظفون يبحثون عن السكن الأول',
  'زوار الموقع خلال ٣٠ يومًا', 'جمهور مشابه لعملاء الحجوزات', 'سكان شمال الرياض ٢٥–٥٥ سنة',
  'المهتمون بالتمويل العقاري المدعوم', 'متابعو الحساب وتفاعلهم خلال ٦٠ يومًا',
];
const CONTENT_TITLES = [
  'جولة في الشقة النموذجية — {p}', 'مزايا الموقع — {p}', 'خطة الدفع الميسرة — {p}', 'آراء الملاك — {p}',
  'تقدم أعمال البناء — {p}', 'الوحدات المتبقية — {p}', 'التشطيبات والمطبخ — {p}', 'المرافق والخدمات — {p}',
  'عرض نهاية الأسبوع — {p}', 'كيف تحجز وحدتك — {p}', 'إطلالة الواجهة ليلًا — {p}', 'المخطط والمساحات — {p}',
];
const GENERAL_TITLES = [
  'نصائح لشراء منزلك الأول', 'دليل التمويل العقاري', 'تهنئة اليوم الوطني', 'أسئلة شائعة عن البيع على الخارطة',
  'تهنئة عيد الفطر', 'لماذا تختار شقة جاهزة؟',
];
const BRIEFS = [
  'منشور يبرز أهم ثلاث مزايا ويدعو للتواصل عبر واتساب.', 'تصميم بسيط يوضح السعر الابتدائي وخطة الدفع.',
  'فيديو قصير ١٥ ثانية يبدأ بمشهد الواجهة ثم جولة داخلية.', 'محتوى تعريفي بالموقع والخدمات القريبة.',
  'دعوة لزيارة الشقة النموذجية نهاية الأسبوع.', 'إبراز تقدم أعمال البناء بالصور الأحدث.',
];
const MESSAGES = [
  'سكن عائلي متكامل بسعر مناسب.', 'مقدم ميسر ودفعات مريحة.', 'موقع قريب من الخدمات والطرق الرئيسية.',
  'تشطيبات راقية وتسليم قريب.', 'وحدات محدودة متبقية.',
];
const HEADLINES = [
  'سكن عائلي متكامل\nمقدم ٥٪ فقط\nاحجز زيارتك اليوم', 'إطلالة مفتوحة\nتشطيبات فاخرة\nتواصل معنا',
  'وحدات جاهزة للسكن\nتمويل ميسر', 'موقعك المثالي\nقريب من كل شيء',
];
const CAPTIONS = [
  'اكتشف {p}: وحدات سكنية بتشطيبات راقية ومساحات تناسب عائلتك. تواصل معنا لحجز زيارة.',
  'في {p} تجد الراحة والخصوصية في موقع مميز. اسأل عن خطة الدفع الميسرة.',
  'زر الشقة النموذجية في {p} هذا الأسبوع وتعرف على المساحات والتشطيبات.',
  'وحدات محدودة متبقية في {p}. احجز موعدك اليوم.',
];
const DESIGN_BRIEFS = [
  'صورة الواجهة مع نص قصير أعلى التصميم بألوان الهوية.', 'ثلاث أيقونات للمزايا مع السعر الابتدائي أسفل التصميم.',
  'صورة داخلية للصالة مع شريط سفلي لرقم التواصل.', 'مخطط الوحدة مع المساحة وعدد الغرف.',
];
const IDEAS = ['جولة سريعة من المدخل إلى الشرفة.', 'يوم في حياة عائلة في المشروع.', 'قبل وبعد: من المخطط إلى الواقع.'];
const HOOKS = ['هل تبحث عن بيت يجمع عائلتك؟', 'ثلاث دقائق فقط من الطريق الرئيسي.', 'هذا ما ستراه كل صباح.'];
const SCRIPTS = [
  'مشهد ١: الواجهة. مشهد ٢: المدخل والاستقبال. مشهد ٣: الصالة والمطبخ. مشهد ٤: الشرفة مع النص الختامي.',
  'افتتاحية بالسؤال، ثم ثلاث لقطات للمزايا، ثم دعوة للتواصل.',
];
const PRODUCTION = ['تصوير عمودي ٩:١٦ بإضاءة النهار.', 'موسيقى هادئة دون تعليق صوتي.', 'لقطات ثابتة مع نصوص قصيرة.'];
const REFERENCES = ['صور الواجهة من آخر تصوير.', 'نفس أسلوب منشورات الإطلاق السابقة.', 'ألوان الهوية والخط الرسمي.'];
const COMMENTS = [
  'يرجى استخدام صورة الواجهة الجديدة.', 'تم التأكد من السعر مع فريق المبيعات.', 'هل يمكن تقصير النص على التصميم؟',
  'أضفنا رقم ترخيص الإعلان.', 'بانتظار صور الموقع من التصوير.', 'ممتاز، جاهز للتصميم.', 'نحتاج نسخة عمودية للقصص.',
  'راجعوا الأرقام مع آخر قائمة أسعار.',
];
const BLOCK_REASONS = [
  'بانتظار صور التصوير الجديدة', 'بانتظار اعتماد السعر من المبيعات', 'بانتظار رقم ترخيص الإعلان', 'بانتظار ملاحظات المدير',
];
const NOTES = [
  'اجتماع خطة الشهر مع المبيعات', 'إجازة رسمية — لا نشر', 'موعد تصوير الشقة النموذجية', 'إطلاق المرحلة الثانية',
  'معرض عقاري — حضور الفريق', 'مراجعة نتائج الحملات', 'تسليم محتوى الموسم', 'زيارة الموقع مع المصور',
  'عرض خاص لنهاية الأسبوع', 'موعد تسليم التصاميم', 'اجتماع مع المطور حول الأسعار الجديدة', 'بدء التسجيل في الفعالية',
];
const BATCH_NAMES = ['دفعة {m} — {p}', 'خطة الأسبوع — {p}', 'محتوى الموسم — {p}', 'دفعة الإطلاق — {p}', 'منشورات {m} — {p}'];

const REVIEW_NOTES = [
  'يرجى تكبير الشعار وتوضيح السعر.', 'الصورة لا تناسب المشروع، استخدموا صورة الواجهة.', 'النص على التصميم طويل، اختصروه.',
  'أضيفوا رقم ترخيص الإعلان أسفل التصميم.', 'الألوان بعيدة عن الهوية، راجعوها.',
];
/** Rule metrics: [metric, op, low, high, step, Arabic label]. */
const RULE_METRICS = [
  ['spend', '>', 500, 5000, 100, 'إنفاق أعلى من'], ['ctr', '<', 0.4, 1.5, 0.1, 'نسبة نقر أقل من'],
  ['cost_per_conversation', '>', 20, 90, 5, 'تكلفة المحادثة أعلى من'], ['cost_per_lead', '>', 50, 300, 10, 'تكلفة العميل المحتمل أعلى من'],
  ['conversations', '<', 1, 5, 1, 'محادثات أقل من'], ['leads', '<', 1, 4, 1, 'عملاء محتملون أقل من'],
  ['impressions', '<', 1000, 6000, 500, 'ظهور أقل من'], ['link_clicks', '<', 10, 60, 5, 'نقرات أقل من'],
];
/** Files that already exist on TEST (owner decision 2026-11-26): linked, never created or changed. */
const FINAL_IMAGE = '0d756288-c098-42fa-8a52-46d7785d7314';
const REFERENCE_PDFS = ['10ab72b1-bb59-4ce7-b842-ace4680158c6', '0304d5cf-b6b8-434c-9d43-ed8075185f23', '452c3e07-cdd4-45f3-b136-7f4e4d354d6a', 'ec2a3b0c-fe64-4e0e-ab21-dd2a016655f1'];
const SAMPLE_FILES = [FINAL_IMAGE, ...REFERENCE_PDFS];

const FORMAT_PLACEMENTS = {
  image: ['instagram_feed', 'facebook_feed', 'instagram_story', 'facebook_story', 'linkedin_post', 'x_post', 'tiktok_feed', 'snapchat_story'],
  carousel: ['instagram_feed', 'facebook_feed', 'linkedin_post', 'tiktok_feed', 'x_post'],
  video: ['instagram_reels', 'facebook_reels', 'youtube_shorts', 'instagram_feed', 'tiktok_feed', 'instagram_story', 'facebook_story'],
};

const arr = (list) => `ARRAY[${list.map(text).join(',')}]::text[]`;
/** LIKE pattern for the run's marker; ')' stops seed-ab matching seed-abc. */
const like = (ctx) => {
  if (!/^seed-[a-z0-9]{1,12}$/.test(ctx.tag)) throw new Error('Bad tag.');
  return `'%${ctx.tag})%'`;
};

/** [first index, count] chunks of at most `size`. */
function chunks(total, size = 100) {
  const out = [];
  const each = Math.ceil(total / Math.max(1, Math.ceil(total / size)));
  for (let start = 0; start < total; start += each) out.push([start, Math.min(each, total - start)]);
  return out;
}

const uuids = (list) => `ARRAY[${list.map(text).join(',')}]::uuid[]`;

// Rules are permanent (their history can never be deleted), so their heavy count stays modest.
const counts = (ctx) => ({ campaigns: ctx.n(150), content: ctx.n(300), batches: ctx.n(20), notes: ctx.n(150), rules: ctx.n(50) });

/**
 * Session-only lookups for this module, created by the connection's role (as the prelude's
 * are), then back to the acting account. `marketing_as` continues as another existing Review
 * account inside a loop; `marketing_home` returns to the part's own acting account.
 */
function helpers({ content = false, placed = false, corrections = false } = {}) {
  return `RESET ROLE;
SELECT set_config('seed.marketing_home', coalesce((SELECT id::text FROM public.users WHERE auth_uid = auth.uid() AND is_active), ''), true);
CREATE OR REPLACE FUNCTION pg_temp.marketing_as(p_user uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $f$
DECLARE a uuid;
BEGIN
  SELECT u.auth_uid INTO a FROM public.users u WHERE u.id = p_user AND u.is_active AND u.auth_uid IS NOT NULL;
  IF a IS NULL THEN RAISE EXCEPTION 'seed-test marketing: account % is missing or inactive', p_user; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
END $f$;
CREATE OR REPLACE FUNCTION pg_temp.marketing_home() RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE h uuid := nullif(current_setting('seed.marketing_home', true), '')::uuid;
BEGIN
  IF h IS NULL THEN RAISE EXCEPTION 'seed-test marketing: no acting account'; END IF;
  PERFORM pg_temp.marketing_as(h);
  RETURN h;
END $f$;
-- Review accounts only: fake work never lands in a real person's queue.
CREATE OR REPLACE FUNCTION pg_temp.marketing_people() RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER AS $f$
  SELECT coalesce(array_agg(u.id ORDER BY u.name_en), '{}') FROM public.users u
   WHERE u.is_active AND u.auth_uid IS NOT NULL AND u.name_en LIKE 'Review · %' AND u.id = ANY(pg_temp.seed_members('marketing')) $f$;
-- Review accounts whose marketing role holds a permission.
CREATE OR REPLACE FUNCTION pg_temp.marketing_holders(p_key text) RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER AS $f$
  SELECT coalesce(array_agg(DISTINCT u.id), '{}') FROM public.users u
    JOIN public.app_workspace_members m ON m.user_id = u.id AND m.status = 'active'
    JOIN public.app_workspaces w ON w.id = m.workspace_id AND w.kind = 'marketing'
    JOIN public.app_workspace_member_roles mr ON mr.member_id = m.id
    JOIN public.app_workspace_role_permissions rp ON rp.role_id = mr.role_id AND rp.permission_key = p_key AND rp.scope <> 'none'
   WHERE u.is_active AND u.auth_uid IS NOT NULL AND u.name_en LIKE 'Review · %' $f$;
-- Projects to market: this run's own when the inventory module made some, otherwise TEST's.
CREATE OR REPLACE FUNCTION pg_temp.marketing_projects() RETURNS jsonb LANGUAGE sql STABLE AS $f$
  WITH p AS (SELECT v.id, v.project_name AS name, to_jsonb(v)::text LIKE '%' || current_setting('seed.tag') || ')%' AS mine
               FROM public.v_all_projects v WHERE nullif(btrim(v.project_name), '') IS NOT NULL)
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name) ORDER BY id), '[]'::jsonb) FROM p
   WHERE mine OR (SELECT count(*) FROM p WHERE mine) < 3 $f$;
${placed ? `-- This run's live campaigns (none when a part is tried on its own: its content is then organic).
CREATE OR REPLACE FUNCTION pg_temp.marketing_campaigns() RETURNS jsonb LANGUAGE sql STABLE AS $f$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'project_id', c.project_id, 'placements', c.requirements->'execution_settings'->'placements',
           'name', (SELECT v.project_name FROM public.v_all_projects v WHERE v.id = c.project_id)) ORDER BY c.id), '[]'::jsonb)
    FROM public.mos_campaigns c WHERE c.archived_at IS NULL AND c.project_id IS NOT NULL AND c.audience LIKE '%' || current_setting('seed.tag') || ')%' $f$;
-- Placements for a format: a random 1-3 of those it allows (inside the campaign's when given).
CREATE OR REPLACE FUNCTION pg_temp.marketing_placements(p_format text, p_allowed jsonb) RETURNS text[] LANGUAGE plpgsql VOLATILE AS $f$
DECLARE cand text[] := CASE p_format WHEN 'image' THEN ${arr(FORMAT_PLACEMENTS.image)}
  WHEN 'carousel' THEN ${arr(FORMAT_PLACEMENTS.carousel)} ELSE ${arr(FORMAT_PLACEMENTS.video)} END;
BEGIN
  IF jsonb_typeof(p_allowed) = 'array' AND jsonb_array_length(p_allowed) > 0 THEN
    cand := ARRAY(SELECT x FROM unnest(cand) x WHERE p_allowed ? x);
  END IF;
  IF cardinality(cand) = 0 THEN RETURN ARRAY['instagram_feed']; END IF;
  RETURN ARRAY(SELECT x FROM unnest(cand) x ORDER BY random() LIMIT pg_temp.seed_int(1, least(3, cardinality(cand))));
END $f$;
` : ''}${content ? `-- Completes a content item's open step as its owner (a Review account) or the acting account.
CREATE OR REPLACE FUNCTION pg_temp.marketing_step(p_content uuid, p_result text, p_note text DEFAULT NULL) RETURNS text LANGUAGE plpgsql AS $f$
DECLARE t record;
BEGIN
  SELECT wt.id, wt.step_key, wt.assignee_user_id INTO t FROM public.workflow_role_tasks wt
   WHERE wt.subject_table = 'mos_content' AND wt.subject_id = p_content AND wt.status = 'open' ORDER BY wt.created_at DESC LIMIT 1;
  IF t.id IS NULL THEN RETURN NULL; END IF;
  PERFORM pg_temp.marketing_as(CASE WHEN t.assignee_user_id = ANY(pg_temp.marketing_people()) THEN t.assignee_user_id ELSE nullif(current_setting('seed.marketing_home', true), '')::uuid END);
  PERFORM public.app_marketing('task_complete', jsonb_build_object('task_id', t.id, 'event_id', gen_random_uuid(), 'result', p_result)
    || CASE WHEN p_note IS NOT NULL THEN jsonb_build_object('note', p_note) ELSE '{}'::jsonb END);
  RETURN t.step_key;
END $f$;
-- TEST's sample files that are still there and not in the library yet: a file backs at most one
-- asset (mos_assets_file_id_uidx), so a missing or already used file is simply not used.
CREATE OR REPLACE FUNCTION pg_temp.marketing_files(p_ids uuid[], p_kind text) RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER AS $f$
  SELECT coalesce(array_agg(f.id ORDER BY f.id), '{}') FROM public.files f WHERE f.id = ANY(p_ids) AND f.archived_at IS NULL AND f.kind = p_kind
     AND NOT EXISTS (SELECT 1 FROM public.mos_assets a WHERE a.file_id = f.id) $f$;
` : ''}${corrections ? `-- Whether a record already carries an attribution correction (people cannot read that table).
CREATE OR REPLACE FUNCTION pg_temp.marketing_corrected(p_record uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $f$
  SELECT EXISTS (SELECT 1 FROM public.app_attribution_overrides o WHERE o.record_id = p_record) $f$;
` : ''}SET LOCAL ROLE authenticated;`;
}

function campaignsPart(ctx, [, count], index, total) {
  return {
    label: `campaigns ${index + 1}/${total}`,
    body: `${helpers()}
DO $seed_marketing$
DECLARE
  home uuid := pg_temp.marketing_home();
  planners uuid[] := pg_temp.marketing_holders('campaigns.manage') || ARRAY[pg_temp.marketing_home()];
  projects jsonb := pg_temp.marketing_projects();
  presets jsonb; pr jsonb; p jsonb; i int; r float8; sd date; ed date; places text[]; settings jsonb;
  months text[] := ${arr(AR_MONTHS)};
BEGIN
  IF jsonb_array_length(projects) = 0 THEN RAISE EXCEPTION 'seed-test marketing: no projects to advertise'; END IF;
  SELECT jsonb_agg(jsonb_build_object('id', mp.id, 'settings', mp.settings) ORDER BY mp.key) INTO presets FROM public.app_marketing_presets mp;
  IF presets IS NULL THEN RAISE EXCEPTION 'seed-test marketing: no campaign presets'; END IF;
  FOR i IN 1..${count} LOOP
    p := projects -> floor(random() * jsonb_array_length(projects))::int;
    pr := presets -> floor(random() * jsonb_array_length(presets))::int;
    r := random();
    sd := pg_temp.seed_day(CASE WHEN r < 0.35 THEN pg_temp.seed_int(-365, -91) WHEN r < 0.75 THEN pg_temp.seed_int(-90, 0) ELSE pg_temp.seed_int(1, 75) END);
    ed := CASE WHEN pg_temp.seed_chance(0.85) THEN sd + pg_temp.seed_int(14, 90) END;
    places := ARRAY['facebook_feed', 'instagram_feed'] || ARRAY(SELECT x FROM unnest(ARRAY['instagram_story', 'facebook_story', 'instagram_reels', 'facebook_reels']) x WHERE random() < 0.45);
    settings := (pr->'settings') || jsonb_build_object('audience', pg_temp.seed_note_ar(pg_temp.seed_pick(${arr(AUDIENCES)})),
      'daily_budget', pg_temp.seed_amount(100, 2500, 50), 'placements', to_jsonb(places))
      || CASE WHEN pr->'settings'->>'destination' = 'website' THEN jsonb_build_object('destination_url', 'https://example.com/projects/' || (p->>'id')) ELSE '{}'::jsonb END
      || CASE WHEN pg_temp.seed_chance(0.25) THEN jsonb_build_object('lifetime_budget', pg_temp.seed_amount(5000, 60000, 500)) ELSE '{}'::jsonb END;
    PERFORM pg_temp.marketing_as(pg_temp.seed_pick(planners));
    PERFORM public.app_marketing('campaign_create', jsonb_build_object(
      'id', gen_random_uuid(),
      'name', replace(replace(pg_temp.seed_pick(${arr(CAMPAIGN_NAMES)}), '{p}', p->>'name'), '{m}', months[extract(month FROM sd)::int]),
      'project_id', p->>'id', 'preset_id', pr->>'id', 'settings', settings, 'starts_on', sd, 'ends_on', ed, 'confirmed', true));
  END LOOP;
  PERFORM pg_temp.marketing_home();
END
$seed_marketing$;`,
    summary: `SELECT jsonb_build_object('campaigns', (SELECT count(*) FROM public.mos_campaigns WHERE audience LIKE ${like(ctx)}),
  'blocked_meta_steps', (SELECT count(*) FROM public.app_marketing_execution e JOIN public.mos_campaigns c ON c.id = e.campaign_id WHERE c.audience LIKE ${like(ctx)}))`,
  };
}

function contentPart(ctx, [, count], index, total) {
  return {
    label: `content ${index + 1}/${total}`,
    body: `${helpers({ content: true, placed: true })}
DO $seed_marketing$
DECLARE
  home uuid := pg_temp.marketing_home();
  people uuid[] := pg_temp.marketing_people();
  planners uuid[] := pg_temp.marketing_holders('content.plan') || ARRAY[pg_temp.marketing_home()];
  approvers uuid[] := pg_temp.marketing_holders('content.plan');
  projects jsonb := pg_temp.marketing_projects();
  camps jsonb := pg_temp.marketing_campaigns();
  final_file uuid := (pg_temp.marketing_files(${uuids([FINAL_IMAGE])}, 'image'))[1];
  pdfs uuid[] := pg_temp.marketing_files(${uuids(REFERENCE_PDFS)}, 'pdf');
  types jsonb := (SELECT jsonb_object_agg(ct.key, ct.id) FROM public.mos_content_types ct WHERE ct.is_active);
  i int; k int; r float8; off int; purpose text; fmt text; slides int; places text[]; cm jsonb; pj jsonb;
  pid text; pname text; cmid text; target timestamptz; moved timestamptz; title text; res jsonb; cid uuid;
  tid uuid; owner uuid; upd timestamptz; writer uuid; assignees jsonb; data jsonb; submit boolean; progress float8;
  whole boolean; brief text; message text;
BEGIN
  IF cardinality(people) = 0 THEN people := ARRAY[home]; END IF;
  IF cardinality(approvers) = 0 THEN approvers := people; END IF;
  FOR i IN 1..${count} LOOP
    r := random();
    purpose := CASE WHEN jsonb_array_length(camps) = 0 OR r < 0.45 THEN 'organic' WHEN r < 0.8 THEN 'paid' ELSE 'both' END;
    r := random();
    fmt := CASE WHEN r < 0.5 THEN 'image' WHEN r < 0.75 THEN 'carousel' ELSE 'video' END;
    -- A channel-only item (no placements, so no size rule) goes the whole way with TEST's sample
    -- image. The image can back one asset only, so one item per run reaches review and approval.
    whole := final_file IS NOT NULL AND fmt <> 'video';
    IF purpose = 'organic' THEN
      cm := NULL; cmid := NULL;
      pj := CASE WHEN pg_temp.seed_chance(0.9) AND jsonb_array_length(projects) > 0 THEN projects -> floor(random() * jsonb_array_length(projects))::int END;
      pid := pj->>'id'; pname := pj->>'name';
      places := pg_temp.marketing_placements(fmt, NULL);
    ELSE
      cm := camps -> floor(random() * jsonb_array_length(camps))::int;
      cmid := cm->>'id'; pid := cm->>'project_id'; pname := cm->>'name';
      places := pg_temp.marketing_placements(fmt, cm->'placements');
    END IF;
    slides := CASE WHEN fmt = 'carousel' THEN CASE WHEN 'x_post' = ANY(places) THEN pg_temp.seed_int(2, 4) ELSE pg_temp.seed_int(3, 8) END END;
    r := random();
    off := CASE WHEN r < 0.15 THEN pg_temp.seed_int(-365, -91) WHEN r < 0.5 THEN pg_temp.seed_int(-90, -1) ELSE pg_temp.seed_int(0, 90) END;
    target := pg_temp.seed_at(off, pg_temp.seed_pick(ARRAY[10, 13, 17, 19, 21]));
    title := CASE WHEN pname IS NULL THEN pg_temp.seed_pick(${arr(GENERAL_TITLES)}) ELSE replace(pg_temp.seed_pick(${arr(CONTENT_TITLES)}), '{p}', pname) END;
    brief := pg_temp.seed_note_ar(pg_temp.seed_pick(${arr(BRIEFS)}));
    message := pg_temp.seed_pick(${arr(MESSAGES)});
    writer := pg_temp.seed_pick(people);
    -- Writing goes to a writer; design stays in the designers' pool unless someone is named.
    assignees := jsonb_build_object('writing', writer, 'design_approval', pg_temp.seed_pick(approvers), 'final_approval', pg_temp.seed_pick(approvers))
      || CASE WHEN pg_temp.seed_chance(0.5) THEN jsonb_build_object('design', pg_temp.seed_pick(people)) ELSE '{}'::jsonb END;
    PERFORM pg_temp.marketing_as(pg_temp.seed_pick(planners));
    IF whole THEN
      res := public.app_marketing('content_create', jsonb_build_object(
        'id', gen_random_uuid(), 'title', title, 'project_id', pid, 'campaign_id', cmid, 'purpose', purpose, 'brief', brief, 'message', message,
        'content_type_id', types->>(CASE WHEN fmt = 'carousel' THEN 'carousel' WHEN pg_temp.seed_chance(0.25) THEN 'story' ELSE 'post' END),
        'target_publish_at', target, 'assignees', assignees,
        'channels', CASE WHEN purpose = 'paid' THEN '[]'::jsonb ELSE to_jsonb(ARRAY(SELECT x FROM unnest(ARRAY['instagram', 'facebook', 'tiktok', 'snapchat', 'linkedin', 'x']) x ORDER BY random() LIMIT pg_temp.seed_int(1, 3))) END));
    ELSE
      res := public.app_marketing_content_create(jsonb_build_object(
        'id', gen_random_uuid(), 'title', title, 'project_id', pid, 'campaign_id', cmid, 'purpose', purpose, 'brief', brief, 'message', message,
        'target_publish_at', target, 'channels', '[]'::jsonb, 'assignees', assignees, 'placements', to_jsonb(places), 'format', fmt)
        || CASE WHEN slides IS NOT NULL THEN jsonb_build_object('slides', slides) ELSE '{}'::jsonb END);
    END IF;
    cid := (res->>'id')::uuid;

    -- The writer's turn: older work is further along.
    progress := CASE WHEN whole THEN 1 WHEN off < -30 THEN 0.65 ELSE 0.4 END;
    r := random();
    IF r < progress + 0.15 THEN
      submit := r < progress;
      data := CASE WHEN fmt = 'video' THEN jsonb_build_object('idea', pg_temp.seed_pick(${arr(IDEAS)}), 'hook', pg_temp.seed_pick(${arr(HOOKS)}),
          'core_message', pg_temp.seed_pick(${arr(MESSAGES)}), 'script', pg_temp.seed_pick(${arr(SCRIPTS)}), 'production_instructions', pg_temp.seed_pick(${arr(PRODUCTION)}))
        ELSE jsonb_build_object('headlines', pg_temp.seed_pick(${arr(HEADLINES)}), 'design_brief', pg_temp.seed_pick(${arr(DESIGN_BRIEFS)}),
          'visual_references', pg_temp.seed_pick(${arr(REFERENCES)})) END;
      IF submit OR pg_temp.seed_chance(0.5) THEN
        data := data || jsonb_build_object('caption', replace(pg_temp.seed_pick(${arr(CAPTIONS)}), '{p}', coalesce(pname, 'مشاريعنا')));
      END IF;
      SELECT t.assignee_user_id INTO owner FROM public.workflow_role_tasks t
       WHERE t.subject_table = 'mos_content' AND t.subject_id = cid AND t.status = 'open' ORDER BY t.created_at DESC LIMIT 1;
      PERFORM pg_temp.marketing_as(CASE WHEN owner = ANY(people) THEN owner ELSE home END);
      SELECT mc.updated_at INTO upd FROM public.mos_content mc WHERE mc.id = cid;
      PERFORM public.app_marketing('content_save', jsonb_build_object('id', cid, 'expected_updated_at', upd, 'data', data, 'confirm_caption', submit));
      IF submit THEN PERFORM pg_temp.marketing_step(cid, 'submitted'); END IF;
    END IF;

    -- A few items carry a reference PDF from TEST's existing files (each file once).
    IF cardinality(pdfs) > 0 AND pg_temp.seed_chance(0.3) THEN
      PERFORM pg_temp.marketing_as(home);
      PERFORM public.app_marketing('asset_attach', jsonb_build_object('id', cid, 'file_id', pdfs[1], 'role', 'reference'));
      pdfs := pdfs[2:];
    END IF;

    -- Design and review: sent back once at design approval and once at final approval, done
    -- again, approved at both, and left approved for execution (paid: the blocked Meta ad step).
    IF whole THEN
      PERFORM pg_temp.marketing_as(home);
      PERFORM public.app_marketing('asset_attach', jsonb_build_object('id', cid, 'file_id', final_file, 'role', 'final'));
      final_file := NULL;
      PERFORM pg_temp.marketing_step(cid, 'submitted');
      PERFORM pg_temp.marketing_step(cid, 'changes_requested', pg_temp.seed_pick(${arr(REVIEW_NOTES)}));
      PERFORM pg_temp.marketing_step(cid, 'submitted');
      PERFORM pg_temp.marketing_step(cid, 'approved');
      PERFORM pg_temp.marketing_step(cid, 'changes_requested', pg_temp.seed_pick(${arr(REVIEW_NOTES)}));
      PERFORM pg_temp.marketing_step(cid, 'submitted');
      PERFORM pg_temp.marketing_step(cid, 'approved');
      PERFORM pg_temp.marketing_step(cid, 'approved');
    END IF;

    -- Who holds the open step now: some unassigned, some blocked, some handed to someone else.
    tid := NULL; owner := NULL;
    SELECT t.id, t.assignee_user_id INTO tid, owner FROM public.workflow_role_tasks t
     WHERE t.subject_table = 'mos_content' AND t.subject_id = cid AND t.status = 'open' ORDER BY t.created_at DESC LIMIT 1;
    PERFORM pg_temp.marketing_as(home);
    r := random();
    IF tid IS NOT NULL AND r < 0.1 THEN
      PERFORM public.app_marketing('task_assign', jsonb_build_object('id', tid, 'user_id', NULL, 'blocked', false, 'blocked_reason', NULL));
    ELSIF tid IS NOT NULL AND r < 0.18 THEN
      PERFORM public.app_marketing('task_assign', jsonb_build_object('id', tid, 'user_id', owner, 'blocked', true, 'blocked_reason', pg_temp.seed_pick(${arr(BLOCK_REASONS)})));
    ELSIF tid IS NOT NULL AND r < 0.26 THEN
      PERFORM public.app_marketing('task_assign', jsonb_build_object('id', tid, 'user_id', pg_temp.seed_pick(people), 'blocked', false, 'blocked_reason', NULL));
    END IF;

    r := random();
    FOR k IN 1..(CASE WHEN r < 0.45 THEN 0 WHEN r < 0.75 THEN 1 WHEN r < 0.92 THEN 2 ELSE 3 END) LOOP
      PERFORM pg_temp.marketing_as(pg_temp.seed_pick(people || home));
      PERFORM public.app_marketing('comment_add', jsonb_build_object('content_id', cid, 'body', pg_temp.seed_pick(${arr(COMMENTS)})));
    END LOOP;

    -- A planner moves the planned date of some items (open steps follow it).
    moved := target + make_interval(days => pg_temp.seed_int(3, 21));
    IF pg_temp.seed_chance(0.08) AND moved > now() - interval '360 days' AND moved < now() + interval '3 years' THEN
      PERFORM pg_temp.marketing_as(pg_temp.seed_pick(planners));
      PERFORM public.app_marketing_act('plan_date', jsonb_build_object('content_id', cid,
        'target_publish_at', to_char(moved AT TIME ZONE 'Asia/Riyadh', 'YYYY-MM-DD"T"HH24:MI:SS') || '+03:00'));
    END IF;
  END LOOP;
  PERFORM pg_temp.marketing_home();
END
$seed_marketing$;`,
    summary: `SELECT jsonb_build_object('content', (SELECT count(*) FROM public.mos_content WHERE data->>'brief' LIKE ${like(ctx)}),
  'approved', (SELECT count(*) FROM public.mos_content WHERE data ? 'app_approval' AND data->>'brief' LIKE ${like(ctx)}),
  'final_files', (SELECT count(*) FROM public.mos_asset_links l JOIN public.mos_content c ON c.id = l.content_id WHERE l.role = 'final' AND c.data->>'brief' LIKE ${like(ctx)}),
  'sample_image_found', EXISTS (SELECT 1 FROM public.files WHERE id = ${text(FINAL_IMAGE)}::uuid AND archived_at IS NULL),
  'open_steps', (SELECT jsonb_object_agg(step_key, n) FROM (SELECT t.step_key, count(*) n FROM public.workflow_role_tasks t JOIN public.mos_content c ON c.id = t.subject_id
     WHERE t.subject_table = 'mos_content' AND t.status = 'open' AND c.data->>'brief' LIKE ${like(ctx)} GROUP BY 1) s))`,
  };
}

function batchesPart(ctx, count) {
  return {
    label: 'content batches',
    body: `${helpers({ placed: true })}
DO $seed_marketing$
DECLARE
  home uuid := pg_temp.marketing_home();
  planners uuid[] := pg_temp.marketing_holders('content.plan') || ARRAY[pg_temp.marketing_home()];
  projects jsonb := pg_temp.marketing_projects();
  camps jsonb := pg_temp.marketing_campaigns();
  months text[] := ${arr(AR_MONTHS)};
  i int; d int; purpose text; cm jsonb; pj jsonb; pid text; pname text; cmid text; allowed jsonb;
  sd date; week jsonb; fmt text; places text[]; post jsonb; res jsonb; r float8;
BEGIN
  FOR i IN 1..${count} LOOP
    IF jsonb_array_length(camps) > 0 AND pg_temp.seed_chance(0.3) THEN
      purpose := 'paid'; cm := camps -> floor(random() * jsonb_array_length(camps))::int;
      cmid := cm->>'id'; pid := cm->>'project_id'; pname := cm->>'name'; allowed := cm->'placements';
    ELSE
      purpose := 'organic'; cmid := NULL; allowed := NULL;
      pj := CASE WHEN pg_temp.seed_chance(0.85) AND jsonb_array_length(projects) > 0 THEN projects -> floor(random() * jsonb_array_length(projects))::int END;
      pid := pj->>'id'; pname := pj->>'name';
    END IF;
    sd := pg_temp.seed_day(pg_temp.seed_int(-75, 60));
    week := '{}'::jsonb;
    FOR d IN SELECT x FROM generate_series(0, 6) x ORDER BY random() LIMIT pg_temp.seed_int(1, 3) LOOP
      r := random();
      fmt := CASE WHEN r < 0.6 THEN 'image' WHEN r < 0.8 THEN 'carousel' ELSE 'video' END;
      places := pg_temp.marketing_placements(fmt, allowed);
      post := jsonb_build_object('placements', to_jsonb(places), 'format', fmt)
        || CASE WHEN fmt = 'carousel' THEN jsonb_build_object('slides', CASE WHEN 'x_post' = ANY(places) THEN 3 ELSE 5 END) ELSE '{}'::jsonb END;
      week := week || jsonb_build_object(d::text, jsonb_build_array(post));
    END LOOP;
    PERFORM pg_temp.marketing_as(pg_temp.seed_pick(planners));
    res := public.app_marketing_batch('create', jsonb_build_object(
      'id', gen_random_uuid(),
      'name', replace(replace(pg_temp.seed_pick(${arr(BATCH_NAMES)}), '{p}', coalesce(pname, 'الحساب العام')), '{m}', months[extract(month FROM sd)::int]),
      'starts_on', sd, 'ends_on', sd + pg_temp.seed_int(6, 27), 'time', pg_temp.seed_pick(ARRAY['10:00', '13:00', '19:30']),
      'purpose', purpose, 'project_id', pid, 'campaign_id', cmid,
      'brief', pg_temp.seed_note_ar(pg_temp.seed_pick(${arr(BRIEFS)})), 'week', week, 'overrides', '{}'::jsonb));
    -- A planner takes a few batches back out again; their untouched items are archived.
    IF pg_temp.seed_chance(0.15) THEN PERFORM public.app_marketing_batch_undo((res->>'batch_id')::uuid); END IF;
  END LOOP;
  PERFORM pg_temp.marketing_home();
END
$seed_marketing$;`,
    summary: `SELECT jsonb_build_object('batches', (SELECT count(*) FROM public.app_content_batches WHERE plan->>'brief' LIKE ${like(ctx)}),
  'undone', (SELECT count(*) FROM public.app_content_batches WHERE plan->>'brief' LIKE ${like(ctx)} AND undone_at IS NOT NULL),
  'items', (SELECT count(*) FROM public.mos_content c JOIN public.app_content_batches b ON b.id = c.batch_id WHERE b.plan->>'brief' LIKE ${like(ctx)}))`,
  };
}

function notesPart(ctx, [, count], index, total) {
  return {
    label: `calendar notes ${index + 1}/${total}`,
    body: `${helpers()}
DO $seed_marketing$
DECLARE
  home uuid := pg_temp.marketing_home();
  planners uuid[] := pg_temp.marketing_holders('content.plan') || ARRAY[pg_temp.marketing_home()];
  projects jsonb := pg_temp.marketing_projects();
  i int; res jsonb;
BEGIN
  FOR i IN 1..${count} LOOP
    PERFORM pg_temp.marketing_as(pg_temp.seed_pick(planners));
    res := public.app_marketing_act('note_add', jsonb_build_object('day', pg_temp.seed_day(pg_temp.seed_int(-365, 90)),
      'body', pg_temp.seed_note_ar(pg_temp.seed_pick(${arr(NOTES)})),
      'project_id', CASE WHEN pg_temp.seed_chance(0.7) AND jsonb_array_length(projects) > 0 THEN projects -> floor(random() * jsonb_array_length(projects))::int ->> 'id' END));
    IF pg_temp.seed_chance(0.1) THEN PERFORM public.app_marketing_act('note_archive', jsonb_build_object('id', res->>'id')); END IF;
  END LOOP;
  PERFORM pg_temp.marketing_home();
END
$seed_marketing$;`,
    summary: `SELECT jsonb_build_object('notes', (SELECT count(*) FROM public.app_marketing_notes WHERE body LIKE ${like(ctx)}),
  'removed', (SELECT count(*) FROM public.app_marketing_notes WHERE body LIKE ${like(ctx)} AND archived_at IS NOT NULL))`,
  };
}

/**
 * Notify-only rules. Meta numbers have never been imported on TEST, so a check is recorded as
 * skipped and tells nobody; checks run while a rule is still off (a trial), before it is switched on.
 */
function rulesPart(ctx, count) {
  return {
    label: 'rules (kept)',
    body: `${helpers()}
DO $seed_marketing$
DECLARE
  home uuid := pg_temp.marketing_home();
  managers uuid[] := pg_temp.marketing_holders('rules.manage') || ARRAY[pg_temp.marketing_home()];
  tellable uuid[] := pg_temp.marketing_holders('rules.view');
  metrics jsonb := ${json(RULE_METRICS)};
  levels jsonb := '{"campaign": "الحملات", "adset": "المجموعات", "ad": "الإعلانات"}'::jsonb;
  i int; k int; m jsonb; conds jsonb; def jsonb; res jsonb; rid uuid; ver int; nm text; lvl text; recips jsonb; val numeric; r float8;
BEGIN
  FOR i IN 1..${count} LOOP
    lvl := pg_temp.seed_pick(ARRAY['campaign', 'campaign', 'adset', 'ad']);
    conds := '[]'::jsonb; nm := NULL;
    FOR k IN 1..pg_temp.seed_int(1, 2) LOOP
      m := metrics -> floor(random() * jsonb_array_length(metrics))::int;
      val := round(((m->>2)::numeric + random() * ((m->>3)::numeric - (m->>2)::numeric)) / (m->>4)::numeric) * (m->>4)::numeric;
      conds := conds || jsonb_build_array(jsonb_build_object('metric', m->>0, 'op', m->>1, 'value', val));
      nm := coalesce(nm || ' و', '') || (m->>5) || ' ' || val::text;
    END LOOP;
    recips := to_jsonb(ARRAY(SELECT x FROM unnest(tellable) x ORDER BY random() LIMIT pg_temp.seed_int(CASE WHEN pg_temp.seed_chance(0.2) THEN 0 ELSE 1 END, cardinality(tellable))));
    def := jsonb_build_object('level', lvl, 'window_days', pg_temp.seed_pick(ARRAY[3, 7, 14, 30]), 'conditions', conds,
      'cooldown_hours', pg_temp.seed_pick(ARRAY[6, 12, 24, 48, 72]), 'max_notices_per_day', pg_temp.seed_int(1, 5),
      'cadence_minutes', pg_temp.seed_pick(ARRAY[60, 180, 360, 1440]), 'include_paused', pg_temp.seed_chance(0.2), 'recipients', recips)
      || CASE WHEN pg_temp.seed_chance(0.4) THEN jsonb_build_object('min_spend', pg_temp.seed_amount(50, 1000, 50)) ELSE '{}'::jsonb END;
    nm := pg_temp.seed_note_ar(left(nm || ' — ' || (levels->>lvl), 80));
    PERFORM pg_temp.marketing_as(pg_temp.seed_pick(managers));
    res := public.app_marketing_act('rule_save', jsonb_build_object('name', nm, 'definition', def));
    rid := (res->>'id')::uuid; ver := (res->>'version')::int;
    -- A later edit is a new version.
    IF pg_temp.seed_chance(0.3) THEN
      res := public.app_marketing_act('rule_save', jsonb_build_object('id', rid, 'expected_version', ver, 'name', nm,
        'definition', def || jsonb_build_object('window_days', pg_temp.seed_pick(ARRAY[7, 14, 30]), 'cooldown_hours', 24)));
      ver := (res->>'version')::int;
    END IF;
    IF pg_temp.seed_chance(0.5) THEN PERFORM public.app_marketing_act('rule_check', jsonb_build_object('id', rid)); END IF;
    r := random();
    IF r < 0.4 AND jsonb_array_length(recips) > 0 THEN
      PERFORM public.app_marketing_act('rule_enable', jsonb_build_object('id', rid, 'expected_version', ver));
    ELSIF r < 0.5 THEN
      PERFORM public.app_marketing_act('rule_archive', jsonb_build_object('id', rid, 'expected_version', ver));
    END IF;
  END LOOP;
  PERFORM pg_temp.marketing_home();
END
$seed_marketing$;`,
    summary: `SELECT jsonb_build_object('rules', (SELECT count(*) FROM public.app_marketing_rules WHERE name LIKE ${like(ctx)}),
  'on', (SELECT count(*) FROM public.app_marketing_rules WHERE enabled AND archived_at IS NULL AND name LIKE ${like(ctx)}),
  'archived', (SELECT count(*) FROM public.app_marketing_rules WHERE archived_at IS NOT NULL AND name LIKE ${like(ctx)}),
  'runs', (SELECT count(*) FROM public.app_marketing_rule_runs x JOIN public.app_marketing_rules r ON r.id = x.rule_id WHERE r.name LIKE ${like(ctx)}),
  'notices', (SELECT coalesce(sum(x.notices), 0) FROM public.app_marketing_rule_runs x JOIN public.app_marketing_rules r ON r.id = x.rule_id WHERE r.name LIKE ${like(ctx)}))`,
  };
}

const ATTRIBUTION_REASONS = [
  'العميل ذكر الإعلان عند الحجز', 'وصل عبر رابط الحملة حسب فريق المبيعات', 'تصحيح المصدر بعد مراجعة المحادثة',
  'ذكر العميل الحملة في الزيارة', 'مطابقة رقم العميل مع نموذج الحملة',
];

/**
 * Results: this run's Sales visits and reservations credited to this run's campaigns of the same
 * project, through the correction a marketing manager makes on Results (app_attribution_correct,
 * Marketing `attribution.override`), for the last-touch and first-touch views. A Sales record has
 * its attribution stamped once (from the client's ad touches, which only Meta's lead import, an
 * ad's WhatsApp greeting or the website form write), so a correction is the app's own way to credit
 * one. Corrections and stamps can never be deleted: they stay after `remove` (kept_*). Arrivals
 * (app_ad_leads) come only from those outside sources and are not seeded.
 */
function attributionPart(ctx) {
  return {
    label: 'results attribution (kept)',
    body: `${helpers({ corrections: true })}
DO $seed_marketing$
DECLARE
  home uuid := pg_temp.marketing_home();
  fixers uuid[] := pg_temp.marketing_holders('attribution.override') || ARRAY[pg_temp.marketing_home()];
  -- Read up front, as the acting account: the loop continues as other people.
  recs jsonb := (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'pid', coalesce(r.data->>'project_master_id', r.data->>'project_id')) ORDER BY r.id), '[]'::jsonb)
    FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name IN ('reservations', 'visits')
   WHERE r.data::text LIKE '%' || pg_temp.seed_tag() || ')%'
     AND NOT pg_temp.marketing_corrected(r.id));
  rec record; camp uuid; other uuid;
BEGIN
  FOR rec IN SELECT * FROM jsonb_to_recordset(recs) AS x(id uuid, pid text) LOOP
    CONTINUE WHEN NOT pg_temp.seed_chance(0.6);
    PERFORM pg_temp.marketing_as(home);
    SELECT c.id INTO camp FROM public.mos_campaigns c
     WHERE c.archived_at IS NULL AND c.project_id::text = rec.pid AND c.audience LIKE '%' || pg_temp.seed_tag() || ')%' ORDER BY random() LIMIT 1;
    CONTINUE WHEN camp IS NULL;
    SELECT c.id INTO other FROM public.mos_campaigns c
     WHERE c.archived_at IS NULL AND c.project_id::text = rec.pid AND c.id <> camp AND c.audience LIKE '%' || pg_temp.seed_tag() || ')%' ORDER BY random() LIMIT 1;
    PERFORM pg_temp.marketing_as(pg_temp.seed_pick(fixers));
    PERFORM public.app_attribution_correct(rec.id, 'last', jsonb_build_object('campaign_id', camp, 'reason', pg_temp.seed_note_ar(pg_temp.seed_pick(${arr(ATTRIBUTION_REASONS)}))));
    -- First touch: usually the same campaign, sometimes an earlier one of the same project.
    PERFORM public.app_attribution_correct(rec.id, 'first', jsonb_build_object('campaign_id', CASE WHEN other IS NOT NULL AND pg_temp.seed_chance(0.3) THEN other ELSE camp END,
      'reason', pg_temp.seed_note_ar(pg_temp.seed_pick(${arr(ATTRIBUTION_REASONS)}))));
  END LOOP;
  PERFORM pg_temp.marketing_home();
END
$seed_marketing$;`,
    summary: `SELECT jsonb_build_object('corrections', (SELECT count(*) FROM public.app_attribution_overrides WHERE reason LIKE ${like(ctx)}),
  'records', (SELECT count(DISTINCT record_id) FROM public.app_attribution_overrides WHERE reason LIKE ${like(ctx)}),
  'sales_records_found', (SELECT count(*) FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name IN ('reservations', 'visits') WHERE r.data::text LIKE ${like(ctx)}))`,
  };
}

/** The run's rows as subqueries, with the literal marker (remove and count run without helpers). */
const seeded = (ctx) => ({
  campaigns: `SELECT c.id FROM public.mos_campaigns c WHERE c.audience LIKE ${like(ctx)}`,
  content: `SELECT c.id FROM public.mos_content c WHERE c.data->>'brief' LIKE ${like(ctx)}`,
  tasks: `SELECT t.id FROM public.workflow_role_tasks t WHERE t.subject_table = 'mos_content' AND t.subject_id IN (SELECT c.id FROM public.mos_content c WHERE c.data->>'brief' LIKE ${like(ctx)})`,
  rules: `SELECT r.id FROM public.app_marketing_rules r WHERE r.name LIKE ${like(ctx)}`,
});

/** Asset ids `remove` noted before deleting their content (transaction-local, so only a selftest sees them). */
const NOTED_ASSETS = `string_to_array(nullif(current_setting('seed.marketing_assets', true), ''), ',')::uuid[]`;

export default {
  name: 'marketing',
  workspace: 'marketing',
  order: 40,
  phoneBase: 1600,
  plan: (ctx) => {
    const n = counts(ctx);
    return `${n.campaigns} paused campaigns (blocked Meta step), ${n.content} content items from writing to approved `
      + `(sample image as the final design), ${n.batches} weekly batches (some undone), ${n.notes} calendar notes, ${n.rules} rules (kept), Results credit for about 60% of this run's Sales visits and reservations (kept)`;
  },
  parts: (ctx) => {
    const n = counts(ctx);
    const camp = chunks(n.campaigns);
    const cont = chunks(n.content);
    const notes = chunks(n.notes);
    return [
      ...camp.map((c, i) => campaignsPart(ctx, c, i, camp.length)),
      ...cont.map((c, i) => contentPart(ctx, c, i, cont.length)),
      batchesPart(ctx, n.batches),
      ...notes.map((c, i) => notesPart(ctx, c, i, notes.length)),
      rulesPart(ctx, n.rules),
      attributionPart(ctx),
    ];
  },
  // Approval rows first (they lock final files), then the content, then the design assets it used
  // (an approved item's snapshot protects them while it exists). The linked files are not touched.
  // Rules and attribution corrections stay: history the app never lets anyone delete.
  remove: (ctx) => {
    const s = seeded(ctx);
    return `DELETE FROM public.mos_xp_ledger x WHERE x.source = 'on_time' AND x.ref_id IN (${s.tasks});
DELETE FROM public.mos_completion_events e WHERE e.subject_table = 'mos_content' AND e.subject_id IN (${s.content});
DELETE FROM public.workflow_role_tasks t WHERE t.subject_table = 'mos_content' AND t.subject_id IN (${s.content});
DELETE FROM public.app_marketing_execution e WHERE e.campaign_id IN (${s.campaigns}) OR e.content_id IN (${s.content});
DELETE FROM public.mos_content_approvals a WHERE a.content_id IN (${s.content});
SELECT set_config('seed.marketing_assets', coalesce((SELECT string_agg(DISTINCT l.asset_id::text, ',') FROM public.mos_asset_links l WHERE l.content_id IN (${s.content})), ''), true);
DELETE FROM public.mos_content c WHERE c.data->>'brief' LIKE ${like(ctx)};
DELETE FROM public.mos_assets a WHERE a.id = ANY(${NOTED_ASSETS}) AND NOT EXISTS (SELECT 1 FROM public.mos_asset_links l WHERE l.asset_id = a.id);
DELETE FROM public.app_content_batches b WHERE b.plan->>'brief' LIKE ${like(ctx)};
DELETE FROM public.mos_campaigns c WHERE c.audience LIKE ${like(ctx)};
DELETE FROM public.app_marketing_notes n WHERE n.body LIKE ${like(ctx)};`;
  },
  count: (ctx) => {
    const s = seeded(ctx);
    const open = (where) => `(SELECT count(*) FROM public.workflow_role_tasks t WHERE t.subject_table = 'mos_content' AND t.status = 'open' AND ${where} AND t.subject_id IN (${s.content}))`;
    return `SELECT jsonb_build_object(
  'campaigns', (SELECT count(*) FROM public.mos_campaigns c WHERE c.audience LIKE ${like(ctx)}),
  'executions', (SELECT count(*) FROM public.app_marketing_execution e WHERE e.campaign_id IN (${s.campaigns}) OR e.content_id IN (${s.content})),
  'content', (SELECT count(*) FROM public.mos_content c WHERE c.data->>'brief' LIKE ${like(ctx)}),
  'approved', (SELECT count(*) FROM public.mos_content c WHERE c.data ? 'app_approval' AND c.data->>'brief' LIKE ${like(ctx)}),
  'archived_content', (SELECT count(*) FROM public.mos_content c WHERE c.archived_at IS NOT NULL AND c.data->>'brief' LIKE ${like(ctx)}),
  'tasks', (SELECT count(*) FROM public.workflow_role_tasks t WHERE t.subject_table = 'mos_content' AND t.subject_id IN (${s.content})),
  'open_writing', ${open("t.step_key = 'writing'")},
  'open_design', ${open("t.step_key = 'design'")},
  'open_design_approval', ${open("t.step_key = 'design_approval'")},
  'open_final_approval', ${open("t.step_key = 'final_approval'")},
  'open_revision_rounds', ${open('t.round > 1')},
  'open_unassigned', ${open('t.assignee_user_id IS NULL')},
  'open_blocked', ${open('t.blocked')},
  'open_overdue', ${open('t.due_at < now()')},
  'changes_requested', (SELECT count(*) FROM public.workflow_role_tasks t WHERE t.subject_table = 'mos_content' AND t.result = 'changes_requested' AND t.subject_id IN (${s.content})),
  'approvals', (SELECT count(*) FROM public.mos_content_approvals a WHERE a.content_id IN (${s.content})),
  'asset_links', (SELECT count(*) FROM public.mos_asset_links l WHERE l.content_id IN (${s.content})),
  'assets', (SELECT count(DISTINCT l.asset_id) FROM public.mos_asset_links l WHERE l.content_id IN (${s.content})),
  'assets_left_by_remove', (SELECT count(*) FROM public.mos_assets a WHERE a.id = ANY(${NOTED_ASSETS})),
  'completion_events', (SELECT count(*) FROM public.mos_completion_events e WHERE e.subject_table = 'mos_content' AND e.subject_id IN (${s.content})),
  'versions', (SELECT count(*) FROM public.mos_content_versions v WHERE v.content_id IN (${s.content})),
  'events', (SELECT count(*) FROM public.mos_content_events v WHERE v.content_id IN (${s.content})),
  'comments', (SELECT count(*) FROM public.mos_comments m WHERE m.content_id IN (${s.content}) OR m.campaign_id IN (${s.campaigns})),
  'batches', (SELECT count(*) FROM public.app_content_batches b WHERE b.plan->>'brief' LIKE ${like(ctx)}),
  'notes', (SELECT count(*) FROM public.app_marketing_notes n WHERE n.body LIKE ${like(ctx)}),
  'xp', (SELECT count(*) FROM public.mos_xp_ledger x WHERE x.source = 'on_time' AND x.ref_id IN (${s.tasks})),
  'kept_rules', (SELECT count(*) FROM public.app_marketing_rules r WHERE r.name LIKE ${like(ctx)}),
  'kept_rules_on', (SELECT count(*) FROM public.app_marketing_rules r WHERE r.enabled AND r.archived_at IS NULL AND r.name LIKE ${like(ctx)}),
  'kept_rules_archived', (SELECT count(*) FROM public.app_marketing_rules r WHERE r.archived_at IS NOT NULL AND r.name LIKE ${like(ctx)}),
  'kept_rule_versions', (SELECT count(*) FROM public.app_marketing_rule_versions v WHERE v.name LIKE ${like(ctx)}),
  'kept_rule_runs', (SELECT count(*) FROM public.app_marketing_rule_runs x WHERE x.rule_id IN (${s.rules})),
  'kept_rule_results', (SELECT count(*) FROM public.app_marketing_rule_results x WHERE x.rule_id IN (${s.rules})),
  'kept_attribution_corrections', (SELECT count(*) FROM public.app_attribution_overrides o WHERE o.reason LIKE ${like(ctx)}),
  'kept_attribution_stamps', (SELECT count(*) FROM public.app_attribution_stamps st WHERE st.record_id IN (SELECT o.record_id FROM public.app_attribution_overrides o WHERE o.reason LIKE ${like(ctx)})))`;
  },
};

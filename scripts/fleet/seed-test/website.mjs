/**
 * The Website workspace («الموقع الإلكتروني», docs/website.md). Drafts only: nothing here
 * publishes, schedules or rolls back a release, puts the site online, or changes its
 * settings, design draft, domains, tags, visit hours or owners' area.
 *
 * Staff rows go through app_site_admin as the browser calls it (src/lib/website/client.ts):
 * project_save, page_save (own pages, campaign pages, news), link_save, redirects_save, as
 * "Review · website Manager" (most) and the acting account.
 *
 * Requests from the site: the public path (app_site_public 'lead') refuses every request
 * while the site is offline, and TEST's site is offline. Putting it online is a publishing
 * change, so the requests are written as that path stores them (app_site_leads, service
 * part), without its hand-off to Sales: no Sales client, task, alert or attribution is made.
 * "In Sales" requests point at an existing client of this run (Sales module) or one whose
 * phone is reserved for fiction, with that client's name and phone. A request waits for review
 * only with the hand-off's one reason, a phone shared by two Sales clients, and only when such
 * clients exist; otherwise it is in Sales. Pages, news and requests are about this run's
 * projects only, by the names and districts Projects & Inventory shows.
 *
 * Markers: page and project-page addresses start with `<tag>-`, short-link codes with
 * `<tag>-`, old addresses with `/<tag>/`, and every request's e-mail ends `.<tag>@example.com`.
 * Phones: seed_phone(1800 + i).
 *
 * Not seeded: fixed pages (home, about, contact, privacy, terms: one each, so a seeded one
 * would take the company's own), media (needs uploads), downloads after a form (needs an
 * uploaded PDF; TEST has none), visit counts (the beacon records only while the site is
 * online), owners' requests (the owners' area is off and sign-in sends a code), releases,
 * the design draft and settings. The workspace has no careers or job applications.
 */
import { json, switchActor, text } from './sql.mjs';

const OWNER = 'Review · System owner';
const EDITOR = 'Review · website Manager';
const PHONE_BASE = 1800;
const FICTION = "'^(447700900[0-9]{3}|1[0-9]{3}5550[0-9]{3})$'";

const arr = (list) => `ARRAY[${list.map(text).join(', ')}]`;
const actAs = (name) => `RESET ROLE;\n${switchActor(name)}\nSET LOCAL ROLE authenticated;`;

export const NEWS = [
  { key: 'launch', ar: 'إطلاق مشروع {p} في حي {d}', en: '{p} launches in {d}', body_ar: 'أعلنت الشركة إطلاق مشروع {p} في حي {d} بوحدات سكنية متنوعة وخطط دفع مرنة.', body_en: 'The company has launched {p} in {d}, with a range of homes and flexible payment plans.' },
  { key: 'progress', ar: 'نسبة الإنجاز في {p} تتجاوز {n}٪', en: '{p} passes {n}% complete', body_ar: 'تواصل أعمال البناء في {p} وفق الجدول، وتجاوزت نسبة الإنجاز {n}٪.', body_en: 'Construction at {p} is on schedule and has passed {n}% complete.' },
  { key: 'handover', ar: 'بدء تسليم وحدات {p}', en: 'Handover begins at {p}', body_ar: 'بدأ فريق خدمة العملاء تسليم الوحدات للملاك في {p} حسب المواعيد المحددة.', body_en: 'Customer service has started handing over homes at {p} on the agreed dates.' },
  { key: 'phase', ar: 'طرح المرحلة {n} من {p}', en: 'Phase {n} of {p} released', body_ar: 'طُرحت وحدات المرحلة الجديدة من {p} للحجز، مع أولوية لمن سجّل اهتمامه.', body_en: 'Homes in the new phase of {p} are open for reservation, with priority for those who registered.' },
  { key: 'community', ar: 'فعالية مجتمعية لسكان {p}', en: 'Community day for {p} residents', body_ar: 'نظّمت الشركة يوماً مجتمعياً لسكان {p} بمشاركة العائلات.', body_en: 'The company held a community day for {p} residents and their families.' },
  { key: 'financing', ar: 'شراكة تمويلية جديدة لعملاء {p}', en: 'New financing partner for {p} buyers', body_ar: 'يستفيد عملاء {p} من عروض تمويل جديدة بالتعاون مع جهات تمويل معتمدة.', body_en: '{p} buyers can now use new financing offers from approved lenders.' },
  { key: 'expo', ar: 'زورونا في معرض العقار', en: 'Visit us at the property expo', body_ar: 'نسعد بزيارتكم في جناحنا بمعرض العقار للتعرف على مشروع {p} وعروضه.', body_en: 'Visit our stand at the property expo to see {p} and its offers.' },
  { key: 'tips', ar: 'نصائح قبل شراء منزلك الأول', en: 'Tips before buying your first home', body_ar: 'حدد ميزانيتك، وقارن خطط الدفع، وزر الموقع قبل الحجز.', body_en: 'Set your budget, compare payment plans and visit the site before you reserve.' },
  { key: 'market', ar: 'قراءة في السوق العقاري بحي {d}', en: 'A look at the {d} property market', body_ar: 'يشهد حي {d} طلباً متزايداً على الوحدات السكنية الجاهزة.', body_en: 'Demand for ready homes in {d} keeps growing.' },
  { key: 'award', ar: 'الشركة تحصد جائزة التميز العقاري', en: 'Company wins a real estate award', body_ar: 'حصلت الشركة على جائزة التميز عن مشروع {p}.', body_en: 'The company received an excellence award for {p}.' },
];
const CUSTOM = [
  { key: 'communities', ar: 'مجتمعاتنا السكنية', en: 'Our communities' },
  { key: 'financing', ar: 'التمويل العقاري', en: 'Home financing' },
  { key: 'partners', ar: 'شركاؤنا', en: 'Our partners' },
  { key: 'quality', ar: 'معايير الجودة', en: 'Quality standards' },
  { key: 'warranty', ar: 'الضمانات وخدمات ما بعد البيع', en: 'Warranties and after-sales' },
  { key: 'handover', ar: 'دليل الاستلام', en: 'Handover guide' },
  { key: 'brokers', ar: 'للوسطاء العقاريين', en: 'For brokers' },
  { key: 'investors', ar: 'للمستثمرين', en: 'For investors' },
  { key: 'offers', ar: 'العروض الحالية', en: 'Current offers' },
  { key: 'sustainability', ar: 'الاستدامة', en: 'Sustainability' },
];
export const LANDING = [
  { key: 'launch', ar: 'إطلاق {p}', en: '{p} launch' },
  { key: 'last-units', ar: 'آخر الوحدات في {p}', en: 'Last homes at {p}' },
  { key: 'villas', ar: 'فلل حي {d}', en: 'Villas in {d}' },
  { key: 'first-home', ar: 'بيتك الأول في {p}', en: 'Your first home at {p}' },
  { key: 'investment', ar: 'فرصة استثمارية في {d}', en: 'An investment in {d}' },
  { key: 'expo', ar: 'عرض المعرض على {p}', en: 'Expo offer on {p}' },
  { key: 'ready', ar: 'وحدات جاهزة للسكن في {p}', en: 'Ready homes at {p}' },
];
const LINK_KINDS = ['board', 'flyer', 'expo', 'qr', 'sms', 'bio', 'brochure'];
const OLD_SECTIONS = ['projects', 'offers', 'news', 'villas', 'apartments', 'contact-us', 'about-us', 'blog', 'ar/old'];
const MESSAGES = {
  ar: ['أرغب في معرفة الأسعار المتاحة', 'هل توجد وحدات بثلاث غرف؟', 'أريد زيارة المشروع نهاية الأسبوع', 'ما هي خطط الدفع؟', 'هل المشروع مؤهل للتمويل؟', 'أرجو التواصل مساءً'],
  en: ['What prices are available?', 'Do you have three-bedroom homes?', 'I would like to visit at the weekend', 'What payment plans do you offer?', 'Can I finance this home?', 'Please call me in the evening'],
};
const SPAM = ['عرض خدمات تسويق ومتابعين', 'Get more followers today', 'خصم على تصميم المواقع', 'SEO services for your site'];
const AGENTS = [
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  'Mozilla/5.0 (Linux; Android 15; SM-S928B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_6) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
];

/**
 * Read-only lookups (as the connection's role, like the prelude's seed_members) and small
 * builders for the builder's block shape (src/lib/site/blocks.ts). Writes still go through
 * app_site_admin as the acting account.
 */
function readers(T, names) {
  const mine = `(r.data::text ~ '${T}([^a-z0-9]|$)')`;
  const fn = (name, returns, body, how = 'sql STABLE SECURITY DEFINER') => `CREATE OR REPLACE FUNCTION pg_temp.${name} RETURNS ${returns} LANGUAGE ${how} AS $f$ ${body} $f$;`;
  const all = {
    // This run's projects (inventory module) as the inventory shows them: the project's full name,
    // its district, and how far construction is. The English name is the name's first word from
    // the shared word list plus the district's English name, only when the name is exactly those
    // two (and a phase number); otherwise the Arabic name, which the site shows when no English
    // name is set.
    run: fn('web_run_projects()', 'TABLE(id uuid, name_ar text, name_en text, district_ar text, district_en text, progress int)', `SELECT x.id, x.name_ar,
    coalesce(CASE WHEN w.en IS NOT NULL AND x.rest = x.district_ar AND x.district_en IS NOT NULL THEN w.en || ' ' || x.district_en || coalesce(' ' || x.num, '') END, x.name_ar),
    x.district_ar, x.district_en, x.progress
  FROM (SELECT r.id, r.created_at, btrim(r.data->>'project_name') AS name_ar, split_part(btrim(r.data->>'project_name'), ' ', 1) AS w1,
      btrim(regexp_replace(regexp_replace(btrim(r.data->>'project_name'), '^\\S+\\s*', ''), '\\s*[0-9]+$', '')) AS rest,
      substring(btrim(r.data->>'project_name') from '\\s([0-9]+)$') AS num,
      nullif(btrim(regexp_replace(coalesce(d.name_ar, ''), '^حي\\s+', '')), '') AS district_ar,
      nullif(btrim(regexp_replace(coalesce(d.name_en, ''), '\\s*Dist\\.?$', '')), '') AS district_en,
      CASE WHEN r.data->>'construction_progress' ~ '^[0-9]+(\\.[0-9]+)?$' THEN floor((r.data->>'construction_progress')::numeric)::int END AS progress
    FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'all_projects'
    LEFT JOIN public.districts d ON d.id::text = r.data->'location'->>'district'
   WHERE ${mine} AND nullif(btrim(r.data->>'project_name'), '') IS NOT NULL) x
  LEFT JOIN LATERAL (SELECT en FROM pg_temp.seed_pool WHERE kind = 'project' AND ar = x.w1 LIMIT 1) w ON true
  ORDER BY x.created_at, x.id`),
    // This run's projects without a project page yet (never another run's or a reviewer's).
    free: fn('web_free_projects(lim int)', 'TABLE(id uuid, name_ar text, name_en text, district_ar text, district_en text, progress int)', `SELECT p.* FROM pg_temp.web_run_projects() p
  WHERE NOT EXISTS (SELECT 1 FROM public.app_site_projects s WHERE s.project_id = p.id) LIMIT lim`),
    projects: fn('web_projects()', 'uuid[]', `SELECT coalesce(array_agg(s.project_id ORDER BY s.slug), '{}') FROM public.app_site_projects s JOIN public.records r ON r.id = s.project_id
  WHERE s.slug LIKE '${T}-%' AND ${mine}`),
    any: fn('web_any_projects()', 'uuid[]', `SELECT coalesce(array_agg(r.id ORDER BY r.created_at, r.id), '{}') FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'all_projects' WHERE ${mine}`),
    // This run's news so far: titles (never repeated) and how often each template was used.
    posts: fn('web_posts()', 'TABLE(title_ar text, key text)', `SELECT title_ar, substring(slug from '-news[0-9]+-([a-z]+)$') FROM public.app_site_pages WHERE kind = 'post' AND slug LIKE '${T}-%'`),
    projectSlugs: fn('web_project_slugs()', 'text[]', `SELECT coalesce(array_agg(slug ORDER BY slug), '{}') FROM public.app_site_projects WHERE slug LIKE '${T}-%'`),
    pages: fn('web_pages(k text)', 'uuid[]', `SELECT coalesce(array_agg(id ORDER BY slug), '{}') FROM public.app_site_pages WHERE kind = k AND slug LIKE '${T}-%'`),
    pageSlugs: fn('web_page_slugs(k text)', 'text[]', `SELECT coalesce(array_agg(slug ORDER BY slug), '{}') FROM public.app_site_pages WHERE kind = k AND slug LIKE '${T}-%'`),
    // The builder's block shape (src/lib/site/blocks.ts); the renderer cleans every value again.
    bi: fn('web_bi(a text, e text)', 'jsonb', `SELECT jsonb_build_object('ar', coalesce(a, ''), 'en', coalesce(e, ''))`, 'sql IMMUTABLE'),
    block: fn('web_block(t text, props jsonb)', 'jsonb', `SELECT jsonb_build_object('id', 'b' || substr(md5(random()::text), 1, 9), 'type', t, 'props', props)`, 'sql VOLATILE'),
    fill: fn('web_fill(tpl text, pw jsonb, dw jsonb, n int, lang text)', 'text', `SELECT replace(replace(replace(tpl, '{p}', pw->>lang), '{d}', dw->>lang), '{n}', n::text)`, 'sql IMMUTABLE'),
  };
  return `RESET ROLE;\n${names.map((n) => all[n]).join('\n')}\nSET LOCAL ROLE authenticated;`;
}

function projectPagesPart(T, count) {
  return `${readers(T, ['run', 'free', 'bi', 'block'])}
${actAs(EDITOR)}
DO $proj$
DECLARE q record; i int := 0; blocks jsonb; about_ar text; about_en text; title_ar text; title_en text;
BEGIN
  -- The project's own name and district, as Projects & Inventory shows them.
  FOR q IN SELECT * FROM pg_temp.web_free_projects(${count}) LOOP
    i := i + 1;
    title_ar := q.name_ar || coalesce(' في حي ' || q.district_ar, '');
    title_en := q.name_en || coalesce(' in ' || q.district_en, '');
    about_ar := 'مشروع ' || title_ar || ' يضم وحدات سكنية بتصاميم عصرية وخدمات متكاملة. ' || pg_temp.seed_note_ar(NULL);
    about_en := title_en || ': homes with modern design and full services. ' || pg_temp.seed_note_en(NULL);
    -- Most keep the default project page; some were arranged by hand.
    blocks := CASE WHEN pg_temp.seed_chance(0.3) THEN jsonb_build_array(
      pg_temp.web_block('p_hero', jsonb_build_object('style', pg_temp.seed_pick(ARRAY['cover', 'split']), 'buttons', jsonb_build_array(
        jsonb_build_object('label', pg_temp.web_bi('احجز زيارة', 'Book a visit'), 'link', jsonb_build_object('type', 'section', 'id', 'lead'), 'style', 'primary'),
        jsonb_build_object('label', pg_temp.web_bi('واتساب', 'WhatsApp'), 'link', jsonb_build_object('type', 'whatsapp'), 'style', 'whatsapp')))),
      pg_temp.web_block('p_facts', '{}'),
      pg_temp.web_block('p_about', jsonb_build_object('extra', pg_temp.web_bi(about_ar, about_en))),
      pg_temp.web_block('p_units', jsonb_build_object('view', pg_temp.seed_pick(ARRAY['list', 'cards', 'table', 'stack']))),
      pg_temp.web_block('p_payment', jsonb_build_object('calculator', true, 'text', pg_temp.web_bi('', ''))),
      pg_temp.web_block('p_location', jsonb_build_object('map', true)),
      pg_temp.web_block('p_form', jsonb_build_object('title', pg_temp.web_bi('سجّل اهتمامك', 'Register your interest'), 'booking', pg_temp.seed_chance(0.5)))) END;
    PERFORM public.app_site_admin('project_save', jsonb_build_object('project_id', q.id, 'version', NULL, 'site', jsonb_build_object(
      'slug', '${T}-p' || i || '-' || coalesce(nullif(btrim(left(lower(regexp_replace(q.name_en, '[^A-Za-z0-9]+', '-', 'g')), 40), '-'), ''), 'project'),
      'enabled', pg_temp.seed_chance(0.7), 'sort', i * 10,
      'name_ar', '', 'name_en', CASE WHEN q.name_en <> q.name_ar THEN q.name_en ELSE '' END, 'summary_ar', about_ar, 'summary_en', about_en,
      'seo_title_ar', left('مشروع ' || title_ar, 70), 'seo_title_en', left(title_en, 70),
      'seo_description_ar', left(about_ar, 300), 'seo_description_en', left(about_en, 300),
      'cover_image', NULL, 'gallery', '[]'::jsonb, 'price_display', pg_temp.seed_pick(ARRAY['default', 'default', 'unit', 'range', 'hidden']),
      'blocks', blocks)));
  END LOOP;
END $proj$;
${actAs(OWNER)}`;
}

function pagesPart(T, custom, landing) {
  return `${readers(T, ['run', 'projects', 'any', 'bi', 'block', 'fill'])}
${actAs(EDITOR)}
DO $pages$
DECLARE topics jsonb := ${json(CUSTOM)}; offers jsonb := ${json(LANDING)}; t jsonb; i int; pw jsonb; dw jsonb; blocks jsonb; extra jsonb;
  projects uuid[] := pg_temp.web_projects(); pid uuid; q record; title_ar text; title_en text; kind text;
BEGIN
  IF cardinality(projects) = 0 THEN projects := pg_temp.web_any_projects(); END IF;
  FOR i IN 1..${custom} LOOP
    t := topics -> ((i - 1) % jsonb_array_length(topics));
    extra := pg_temp.seed_pick(ARRAY[
      pg_temp.web_block('features', jsonb_build_object('title', pg_temp.web_bi('لماذا نحن', 'Why us'), 'columns', '3', 'items', jsonb_build_array(
        jsonb_build_object('icon', 'shield', 'title', pg_temp.web_bi('ضمانات معتمدة', 'Approved guarantees'), 'text', pg_temp.web_bi('', '')),
        jsonb_build_object('icon', 'pin', 'title', pg_temp.web_bi('مواقع مختارة', 'Chosen locations'), 'text', pg_temp.web_bi('', '')),
        jsonb_build_object('icon', 'percent', 'title', pg_temp.web_bi('خطط دفع مرنة', 'Flexible payment plans'), 'text', pg_temp.web_bi('', ''))))),
      pg_temp.web_block('cta', jsonb_build_object('title', pg_temp.web_bi('جاهز للخطوة التالية؟', 'Ready for the next step?'), 'text', pg_temp.web_bi('فريقنا يرد عليك اليوم.', 'Our team will answer you today.'),
        'tone', 'brand', 'buttons', jsonb_build_array(jsonb_build_object('label', pg_temp.web_bi('تواصل معنا', 'Contact us'), 'link', jsonb_build_object('type', 'system', 'page', 'contact'), 'style', 'light')))),
      pg_temp.web_block('faq', jsonb_build_object('title', pg_temp.web_bi('أسئلة شائعة', 'Questions'), 'items', jsonb_build_array(
        jsonb_build_object('q', pg_temp.web_bi('هل يوجد تمويل؟', 'Is financing available?'), 'a', pg_temp.web_bi('نعم، مع جهات التمويل المعتمدة.', 'Yes, with approved lenders.'))))),
      pg_temp.web_block('stats', jsonb_build_object('title', pg_temp.web_bi('', ''), 'items', jsonb_build_array(
        jsonb_build_object('auto', 'projects', 'value', '', 'label', pg_temp.web_bi('مشروع', 'Projects')),
        jsonb_build_object('auto', 'available', 'value', '', 'label', pg_temp.web_bi('متاحة الآن', 'Available now')))))]);
    blocks := jsonb_build_array(
      pg_temp.web_block('hero', jsonb_build_object('title', pg_temp.web_bi(t->>'ar', t->>'en'), 'text', pg_temp.web_bi('', ''), 'height', 'sm', 'overlay', 45, 'align', 'start', 'buttons', '[]'::jsonb)),
      pg_temp.web_block('text', jsonb_build_object('title', pg_temp.web_bi(t->>'ar', t->>'en'), 'align', 'start', 'body', pg_temp.web_bi(
        'نعمل مع عملائنا في كل خطوة، من اختيار الوحدة إلى الاستلام. ' || pg_temp.seed_note_ar(NULL),
        'We work with our customers at every step, from choosing a home to handover. ' || pg_temp.seed_note_en(NULL)))),
      extra);
    PERFORM public.app_site_admin('page_save', jsonb_build_object('version', NULL, 'page', jsonb_build_object('kind', 'custom',
      'slug', '${T}-page' || i || '-' || (t->>'key'), 'enabled', pg_temp.seed_chance(0.85), 'sort', i * 10,
      'title_ar', t->>'ar', 'title_en', CASE WHEN pg_temp.seed_chance(0.85) THEN t->>'en' ELSE '' END,
      'seo', jsonb_build_object('title_ar', t->>'ar', 'title_en', t->>'en', 'description_ar', '', 'description_en', ''),
      'settings', '{}'::jsonb, 'blocks', blocks)));
  END LOOP;
  -- Campaign pages: no menus, one project, the campaign name their requests carry.
  FOR i IN 1..${landing} LOOP
    t := offers -> ((i - 1) % jsonb_array_length(offers));
    pid := pg_temp.seed_pick(projects);
    -- The campaign is about its project: that project's name and district (none: no page).
    SELECT * INTO q FROM pg_temp.web_run_projects() p WHERE p.id = pid;
    CONTINUE WHEN q.id IS NULL;
    IF q.district_ar IS NULL AND (t->>'ar') LIKE '%{d}%' THEN t := offers -> 0; END IF;
    pw := jsonb_build_object('ar', q.name_ar, 'en', q.name_en);
    dw := jsonb_build_object('ar', coalesce(q.district_ar, ''), 'en', coalesce(q.district_en, q.district_ar, ''));
    title_ar := pg_temp.web_fill(t->>'ar', pw, dw, i, 'ar'); title_en := pg_temp.web_fill(t->>'en', pw, dw, i, 'en');
    kind := pg_temp.seed_pick(ARRAY['interest', 'interest', 'visit', 'callback']);
    blocks := jsonb_build_array(
      pg_temp.web_block('hero', jsonb_build_object('title', pg_temp.web_bi(title_ar, title_en), 'text', pg_temp.web_bi('عرض لفترة محدودة. ' || pg_temp.seed_note_ar(NULL), 'For a limited time. ' || pg_temp.seed_note_en(NULL)),
        'height', 'md', 'overlay', 45, 'align', 'start', 'buttons', jsonb_build_array(
          jsonb_build_object('label', pg_temp.web_bi('سجّل الآن', 'Register now'), 'link', jsonb_build_object('type', 'section', 'id', 'form'), 'style', 'primary')))),
      pg_temp.web_block('features', jsonb_build_object('title', pg_temp.web_bi('مميزات العرض', 'What you get'), 'columns', '3', 'items', jsonb_build_array(
        jsonb_build_object('icon', 'percent', 'title', pg_temp.web_bi('دفعة أولى مخفضة', 'Lower down payment'), 'text', pg_temp.web_bi('', '')),
        jsonb_build_object('icon', 'key', 'title', pg_temp.web_bi('تسليم قريب', 'Early handover'), 'text', pg_temp.web_bi('', '')),
        jsonb_build_object('icon', 'gift', 'title', pg_temp.web_bi('هدية عند الحجز', 'A gift on reservation'), 'text', pg_temp.web_bi('', ''))))),
      pg_temp.web_block('units', jsonb_build_object('title', pg_temp.web_bi('وحدات متاحة الآن', 'Available now'), 'text', pg_temp.web_bi('', ''), 'project', coalesce(pid::text, ''),
        'types', '[]'::jsonb, 'bedrooms', '[]'::jsonb, 'sort', 'price_asc', 'limit', 6)),
      pg_temp.web_block('form', jsonb_build_object('title', pg_temp.web_bi('سجّل اهتمامك', 'Register your interest'), 'text', pg_temp.web_bi('اترك رقمك ويتواصل معك مستشارنا.', 'Leave your number and an adviser will call you.'),
        'kind', kind, 'fields', jsonb_build_array('email', 'time', 'budget'), 'project', coalesce(pid::text, ''), 'button', pg_temp.web_bi('', ''), 'success', pg_temp.web_bi('', ''))),
      pg_temp.web_block('faq', jsonb_build_object('title', pg_temp.web_bi('أسئلة شائعة', 'Questions'), 'items', jsonb_build_array(
        jsonb_build_object('q', pg_temp.web_bi('متى ينتهي العرض؟', 'When does the offer end?'), 'a', pg_temp.web_bi('حتى نفاد الوحدات المشمولة.', 'Until the included homes are taken.'))))));
    PERFORM public.app_site_admin('page_save', jsonb_build_object('version', NULL, 'page', jsonb_build_object('kind', 'landing',
      'slug', '${T}-offer' || i || '-' || (t->>'key'), 'enabled', pg_temp.seed_chance(0.8), 'sort', i * 10,
      'title_ar', title_ar, 'title_en', title_en,
      'seo', jsonb_build_object('title_ar', left(title_ar, 70), 'title_en', left(title_en, 70), 'description_ar', '', 'description_en', ''),
      'settings', jsonb_strip_nulls(jsonb_build_object('hide_nav', true, 'project', pid, 'campaign', (t->>'key') || '-' || i)), 'blocks', blocks)));
  END LOOP;
END $pages$;
${actAs(OWNER)}`;
}

/**
 * News about this run's projects, by their full names and districts. Every title differs: a
 * template without a project in its title is used once, and the templates take turns, so none
 * is used much more than the others. Construction news follows the project's progress (handover
 * only when it is complete), and a released phase is phase 2 to 4.
 */
function postsPart(T, from, to) {
  return `${readers(T, ['run', 'posts', 'bi', 'block', 'fill'])}
${actAs(EDITOR)}
DO $post$
DECLARE tpl jsonb := ${json(NEWS)}; c record; i int := ${from - 1}; d date; title_ar text; title_en text; body_ar text; body_en text; blocks jsonb;
BEGIN
  FOR c IN
    WITH cand AS (
      SELECT t->>'key' AS key, t, jsonb_build_object('ar', p.name_ar, 'en', p.name_en) AS pw,
             jsonb_build_object('ar', coalesce(p.district_ar, ''), 'en', coalesce(p.district_en, p.district_ar, '')) AS dw,
             CASE WHEN t->>'key' = 'progress' THEN (p.progress / 10) * 10 ELSE g END AS n
        FROM jsonb_array_elements(tpl) t CROSS JOIN pg_temp.web_run_projects() p
        CROSS JOIN LATERAL generate_series(2, CASE WHEN t->>'key' = 'phase' THEN 4 ELSE 2 END) g
       WHERE (t->>'key' <> 'progress' OR p.progress BETWEEN 10 AND 95)
         AND (t->>'key' NOT IN ('handover', 'community') OR p.progress >= 100)
         AND (p.district_ar IS NOT NULL OR (t->>'ar') NOT LIKE '%{d}%')),
    titled AS (
      SELECT DISTINCT ON (x.title) x.* FROM (SELECT cand.*, pg_temp.web_fill(t->>'ar', pw, dw, n, 'ar') AS title FROM cand) x
       WHERE NOT EXISTS (SELECT 1 FROM pg_temp.web_posts() e WHERE e.title_ar = x.title) ORDER BY x.title, random()),
    ranked AS (
      SELECT titled.*, row_number() OVER (PARTITION BY key ORDER BY random()) + (SELECT count(*) FROM pg_temp.web_posts() e WHERE e.key = titled.key) AS k FROM titled)
    SELECT * FROM ranked ORDER BY k, random() LIMIT ${to - from + 1}
  LOOP
    i := i + 1;
    title_ar := c.title; title_en := pg_temp.web_fill(c.t->>'en', c.pw, c.dw, c.n, 'en');
    body_ar := pg_temp.web_fill(c.t->>'body_ar', c.pw, c.dw, c.n, 'ar'); body_en := pg_temp.web_fill(c.t->>'body_en', c.pw, c.dw, c.n, 'en');
    -- A few are dated ahead (an announcement written in advance).
    d := pg_temp.seed_day(CASE WHEN pg_temp.seed_chance(0.05) THEN pg_temp.seed_int(1, 30) ELSE -pg_temp.seed_int(0, 365) END);
    blocks := jsonb_build_array(pg_temp.web_block('text', jsonb_build_object('title', pg_temp.web_bi('', ''), 'align', 'start',
      'body', pg_temp.web_bi(body_ar || E'\\n\\n' || pg_temp.seed_note_ar(NULL), body_en || E'\\n\\n' || pg_temp.seed_note_en(NULL)))));
    IF pg_temp.seed_chance(0.4) THEN
      blocks := blocks || jsonb_build_array(pg_temp.web_block('cta', jsonb_build_object('title', pg_temp.web_bi('تعرّف على المشروع', 'See the project'),
        'text', pg_temp.web_bi('', ''), 'tone', pg_temp.seed_pick(ARRAY['brand', 'dark', 'light']), 'buttons', jsonb_build_array(
          jsonb_build_object('label', pg_temp.web_bi('المشاريع', 'Projects'), 'link', jsonb_build_object('type', 'system', 'page', 'projects'), 'style', 'primary')))));
    END IF;
    PERFORM public.app_site_admin('page_save', jsonb_build_object('version', NULL, 'page', jsonb_build_object('kind', 'post',
      'slug', '${T}-news' || i || '-' || c.key, 'enabled', pg_temp.seed_chance(0.9), 'sort', 100,
      'title_ar', title_ar, 'title_en', CASE WHEN pg_temp.seed_chance(0.85) THEN title_en ELSE '' END,
      'seo', jsonb_build_object('title_ar', left(title_ar, 70), 'title_en', left(title_en, 70), 'description_ar', left(body_ar, 300), 'description_en', left(body_en, 300)),
      'settings', jsonb_build_object('date', to_char(d, 'YYYY-MM-DD'), 'summary', pg_temp.web_bi(left(body_ar, 300), left(body_en, 300))),
      'blocks', blocks)));
  END LOOP;
END $post$;
${actAs(OWNER)}`;
}

function linksPart(T, count) {
  return `${readers(T, ['projects', 'pages'])}
${actAs(EDITOR)}
DO $links$
DECLARE i int; pw jsonb; target jsonb; roll float8; kind text; src text;
  projects uuid[] := pg_temp.web_projects(); landings uuid[] := pg_temp.web_pages('landing'); posts uuid[] := pg_temp.web_pages('post');
BEGIN
  FOR i IN 1..${count} LOOP
    pw := pg_temp.seed_pool('project');
    kind := pg_temp.seed_pick(${arr(LINK_KINDS)});
    roll := random();
    target := CASE
      WHEN roll < 0.45 AND cardinality(projects) > 0 THEN jsonb_build_object('type', 'project', 'id', pg_temp.seed_pick(projects))
      WHEN roll < 0.75 AND cardinality(landings) > 0 THEN jsonb_build_object('type', 'page', 'id', pg_temp.seed_pick(landings))
      WHEN roll < 0.85 AND cardinality(posts) > 0 THEN jsonb_build_object('type', 'post', 'id', pg_temp.seed_pick(posts))
      ELSE jsonb_build_object('type', 'system', 'page', pg_temp.seed_pick(ARRAY['projects', 'book', 'contact', 'home'])) END;
    src := CASE kind WHEN 'board' THEN 'billboard' WHEN 'flyer' THEN 'print' WHEN 'expo' THEN 'expo' WHEN 'qr' THEN 'site-hoarding'
      WHEN 'sms' THEN 'sms' WHEN 'bio' THEN pg_temp.seed_pick(ARRAY['instagram', 'snapchat', 'tiktok', 'x']) ELSE 'brochure' END;
    PERFORM public.app_site_admin('link_save', jsonb_build_object('old_code', NULL, 'link', jsonb_build_object(
      'code', '${T}-' || kind || '-' || i,
      'label', CASE kind WHEN 'board' THEN 'لوحة طريق - ' WHEN 'flyer' THEN 'مطوية - ' WHEN 'expo' THEN 'جناح المعرض - ' WHEN 'qr' THEN 'رمز على سور الموقع - '
        WHEN 'sms' THEN 'رسالة نصية - ' WHEN 'bio' THEN 'رابط الحساب - ' ELSE 'البروشور - ' END || (pw->>'ar'),
      'target', target,
      'utm', jsonb_build_object('utm_source', src, 'utm_medium', CASE WHEN kind IN ('board', 'qr', 'flyer', 'brochure') THEN 'offline' WHEN kind = 'bio' THEN 'social' ELSE kind END,
        'utm_campaign', lower(pw->>'en') || '-' || to_char(pg_temp.seed_day(-pg_temp.seed_int(0, 300)), 'YYYY-MM')),
      'active', pg_temp.seed_chance(0.85))));
  END LOOP;
END $links$;
${actAs(OWNER)}`;
}

function redirectsPart(T, count) {
  return `${readers(T, ['projectSlugs', 'pageSlugs'])}
${actAs(EDITOR)}
DO $redir$
DECLARE i int; ups jsonb := '[]'::jsonb;
  tos text[] := ARRAY(SELECT '/ar/projects/' || s FROM unnest(pg_temp.web_project_slugs()) s)
    || ARRAY(SELECT '/ar/news/' || s FROM unnest(pg_temp.web_page_slugs('post')) s)
    || ARRAY(SELECT '/ar/' || s FROM unnest(pg_temp.web_page_slugs('custom')) s)
    || ARRAY['/ar', '/en', '/ar/projects', '/ar/contact', '/ar/about', '/ar/news'];
BEGIN
  -- The previous site's addresses, pasted in Settings → Website → Old addresses.
  FOR i IN 1..${count} LOOP
    ups := ups || jsonb_build_array(jsonb_build_object(
      'from', '/${T}/' || pg_temp.seed_pick(${arr(OLD_SECTIONS)}) || '/' || lower(pg_temp.seed_pool('project')->>'en') || '-' || i,
      'to', pg_temp.seed_pick(tos)));
  END LOOP;
  PERFORM public.app_site_admin('redirects_save', jsonb_build_object('upsert', ups, 'delete', '[]'::jsonb));
END $redir$;
${actAs(OWNER)}`;
}

/**
 * Service part: requests as app_site_public('lead') stores them (the site is offline, see the
 * top). Phones are stored as that path stores them, the digits of ksa_phone_canon without "+";
 * the table's check refuses anything else.
 */
function leadsPart(T, from, to) {
  return `DO $lead$
DECLARE i int; p jsonb; k text; st text; roll float8; lang text; at timestamptz; proj uuid; unit uuid; uref text; page uuid; camp text; path text; pick jsonb;
  -- This run's project pages and campaign pages, on this run's projects only.
  run_projects uuid[] := ARRAY(SELECT r.id FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'all_projects' WHERE r.data::text ~ '${T}([^a-z0-9]|$)');
  projects jsonb := coalesce((SELECT jsonb_agg(jsonb_build_object('id', project_id, 'slug', slug) ORDER BY slug) FROM public.app_site_projects
    WHERE slug LIKE '${T}-%' AND project_id = ANY (run_projects)), '[]');
  landings jsonb := coalesce((SELECT jsonb_agg(jsonb_build_object('id', id, 'slug', slug, 'campaign', settings->>'campaign', 'project', settings->>'project') ORDER BY slug)
    FROM public.app_site_pages WHERE kind = 'landing' AND slug LIKE '${T}-%' AND (nullif(settings->>'project', '') IS NULL OR settings->>'project' = ANY (run_projects::text[]))), '[]');
  -- "In Sales": this run's clients first, else clients whose phone is reserved for fiction.
  clients jsonb := coalesce((SELECT jsonb_agg(jsonb_build_object('id', z.id, 'name', z.name, 'phone', z.ph, 'mine', z.mine) ORDER BY z.mine DESC, z.created_at, z.id) FROM (
    SELECT r.id, r.created_at, coalesce(r.data->>'client_name', r.data->>'name') AS name, (r.data::text ~ '${T}([^a-z0-9]|$)') AS mine,
      public.ksa_phone_canon(coalesce(r.data->>'phone_number', r.data->>'client_phone', r.data->>'phone', r.data->>'mobile')) AS ph
      FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'clients' WHERE coalesce(r.data->>'is_retired', 'false') <> 'true') z
    WHERE z.ph ~ ${FICTION} AND char_length(coalesce(z.name, '')) BETWEEN 2 AND 120), '[]');
  -- A request waits for review only for the reason the hand-off gives: its phone matches two or
  -- more Sales clients (sales_intake, which matches on phone_number). Such phones, if any.
  dups jsonb := coalesce((SELECT jsonb_agg(z.ph ORDER BY z.ph) FROM (
    SELECT public.ksa_phone_canon(r.data->>'phone_number') AS ph FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'clients'
     GROUP BY 1 HAVING count(*) > 1) z WHERE z.ph ~ ${FICTION}), '[]');
  dup text; c jsonb; src text; ref text; attr jsonb; fields jsonb; msg text; pref text; visit timestamptz; err text; by_ uuid; by_at timestamptz;
  editor uuid := pg_temp.seed_user(${text(EDITOR)});
BEGIN
  IF (clients->0->>'mine')::boolean THEN
    clients := (SELECT jsonb_agg(x) FROM jsonb_array_elements(clients) x WHERE (x->>'mine')::boolean);
  END IF;
  FOR i IN ${from}..${to} LOOP
    p := pg_temp.seed_person(${PHONE_BASE} + i);
    lang := CASE WHEN pg_temp.seed_chance(0.15) THEN 'en' ELSE 'ar' END;
    k := pg_temp.seed_pick(ARRAY['interest', 'interest', 'interest', 'visit', 'visit', 'callback', 'callback', 'contact', 'reservation']);
    at := least(now() - interval '10 minutes', pg_temp.seed_at(-pg_temp.seed_int(0, 365), pg_temp.seed_int(7, 23)));
    page := NULL; camp := NULL; proj := NULL; unit := NULL;
    IF k <> 'contact' AND jsonb_array_length(landings) > 0 AND pg_temp.seed_chance(0.25) THEN
      pick := landings -> floor(random() * jsonb_array_length(landings))::int;
      page := (pick->>'id')::uuid; camp := pick->>'campaign'; proj := nullif(pick->>'project', '')::uuid; path := '/' || lang || '/' || (pick->>'slug');
    ELSIF k <> 'contact' AND jsonb_array_length(projects) > 0 AND pg_temp.seed_chance(0.8) THEN
      pick := projects -> floor(random() * jsonb_array_length(projects))::int;
      proj := (pick->>'id')::uuid; path := '/' || lang || '/projects/' || (pick->>'slug');
    ELSE
      path := '/' || lang || CASE WHEN k = 'contact' THEN '/contact' WHEN k = 'visit' THEN '/book' ELSE '' END;
    END IF;
    IF proj IS NOT NULL AND (k = 'reservation' OR pg_temp.seed_chance(0.25)) THEN
      SELECT u.id, app_private.site_unit_ref(u.id, u.data) INTO unit, uref FROM public.records u JOIN public.models m ON m.id = u.model_id AND m.name = 'units'
       WHERE u.data->>'project_id' = proj::text ORDER BY random() LIMIT 1;
      IF unit IS NOT NULL THEN path := path || '/' || uref; END IF;
    END IF;
    IF k = 'reservation' AND unit IS NULL THEN k := 'interest'; END IF;
    -- Where the visitor came from: ad tags, a referring site, or nothing (direct).
    src := pg_temp.seed_pick(ARRAY['google', 'google', 'instagram', 'snapchat', 'tiktok', 'direct', 'direct', 'x', 'whatsapp', 'email']);
    attr := '{}'::jsonb; ref := NULL;
    CASE src
      WHEN 'google' THEN
        IF pg_temp.seed_chance(0.5) THEN attr := jsonb_build_object('utm_source', 'google', 'utm_medium', 'cpc', 'utm_campaign', coalesce(camp, 'brand-search'), 'gclid', md5(random()::text));
        ELSE ref := 'https://www.google.com/'; END IF;
      WHEN 'instagram' THEN attr := jsonb_build_object('utm_source', 'instagram', 'utm_medium', pg_temp.seed_pick(ARRAY['paid_social', 'social']), 'utm_campaign', coalesce(camp, 'launch'),
        'fbclid', md5(random()::text)); ref := 'https://l.instagram.com/';
      WHEN 'snapchat' THEN attr := jsonb_build_object('utm_source', 'snapchat', 'utm_medium', 'paid_social', 'sccid', md5(random()::text));
      WHEN 'tiktok' THEN attr := jsonb_build_object('utm_source', 'tiktok', 'utm_medium', 'paid_social', 'ttclid', md5(random()::text));
      WHEN 'x' THEN ref := 'https://t.co/';
      WHEN 'whatsapp' THEN ref := 'https://wa.me/';
      WHEN 'email' THEN attr := jsonb_build_object('utm_source', 'newsletter', 'utm_medium', 'email', 'utm_campaign', coalesce(camp, 'monthly'));
      ELSE NULL;
    END CASE;
    IF camp IS NOT NULL AND NOT attr ? 'utm_campaign' THEN attr := attr || jsonb_build_object('utm_campaign', camp); END IF;
    fields := CASE WHEN k IN ('interest', 'visit', 'reservation') AND pg_temp.seed_chance(0.6) THEN jsonb_strip_nulls(jsonb_build_object(
      'budget', CASE WHEN pg_temp.seed_chance(0.7) THEN pg_temp.seed_pick(ARRAY['أقل من مليون', '1 - 1.5 مليون', '1.5 - 2 مليون', 'أكثر من 2 مليون']) END,
      'unit_type', CASE WHEN pg_temp.seed_chance(0.6) THEN pg_temp.seed_pick(ARRAY['فيلا', 'شقة', 'تاون هاوس', 'دور']) END,
      'bedrooms', CASE WHEN pg_temp.seed_chance(0.5) THEN pg_temp.seed_pick(ARRAY['2', '3', '4', '5']) END,
      'financing', CASE WHEN pg_temp.seed_chance(0.5) THEN pg_temp.seed_pick(ARRAY['كاش', 'تمويل بنكي']) END,
      'city', CASE WHEN pg_temp.seed_chance(0.3) THEN pg_temp.seed_pick(ARRAY['الرياض', 'جدة', 'الدمام']) END)) ELSE '{}'::jsonb END;
    msg := CASE WHEN pg_temp.seed_chance(0.5) THEN pg_temp.seed_pick(CASE WHEN lang = 'en' THEN ${arr(MESSAGES.en)} ELSE ${arr(MESSAGES.ar)} END) END;
    pref := CASE WHEN k IN ('callback', 'interest') AND pg_temp.seed_chance(0.5) THEN pg_temp.seed_pick(ARRAY['morning', 'afternoon', 'evening']) END;
    visit := CASE WHEN k = 'visit' AND pg_temp.seed_chance(0.6)
      THEN ((((at AT TIME ZONE 'Asia/Riyadh')::date + pg_temp.seed_int(1, 10))::timestamp + make_interval(hours => pg_temp.seed_int(10, 19))) AT TIME ZONE 'Asia/Riyadh') END;
    -- What happened to it: in Sales, waiting for review, marked as spam, or just received.
    roll := random(); c := NULL; dup := NULL; err := NULL; by_ := NULL; by_at := NULL;
    st := CASE WHEN roll < 0.05 THEN 'received' WHEN roll < 0.6 THEN 'in_sales' WHEN roll < 0.82 THEN 'needs_review' ELSE 'spam' END;
    IF st = 'in_sales' AND jsonb_array_length(clients) = 0 THEN st := 'needs_review'; END IF;
    IF st = 'needs_review' AND jsonb_array_length(dups) = 0 THEN st := CASE WHEN jsonb_array_length(clients) > 0 THEN 'in_sales' ELSE 'received' END; END IF;
    IF st = 'in_sales' THEN c := clients -> (i % jsonb_array_length(clients)); END IF;
    IF st = 'received' THEN at := now() - make_interval(mins => pg_temp.seed_int(10, 600)); END IF;
    -- The hand-off's own words (it stores the database message as is, in English).
    IF st = 'needs_review' THEN dup := dups ->> (i % jsonb_array_length(dups)); err := 'Multiple clients match this phone; manager review required'; END IF;
    IF st = 'spam' THEN
      msg := pg_temp.seed_pick(${arr(SPAM)}); fields := '{}'::jsonb; visit := NULL;
      by_ := editor; by_at := least(now() - interval '5 minutes', at + make_interval(hours => pg_temp.seed_int(1, 48)));
    END IF;
    INSERT INTO public.app_site_leads(created_at, kind, name, phone, email, message, preferred_time, visit_at, fields, project_id, unit_id, page_id, campaign,
      lang, page_path, landing_path, referrer, attribution, consent_contact, consent_marketing, ip_hash, user_agent, status, client_id, error, handled_by, handled_at)
    VALUES (at, k, left(coalesce(c->>'name', CASE WHEN lang = 'en' THEN p->>'name_en' ELSE p->>'name_ar' END), 120), coalesce(c->>'phone', dup, p->>'phone'), p->>'email',
      msg, pref, CASE WHEN k = 'visit' THEN visit END, fields, proj, unit, page, camp, lang, path,
      path || CASE WHEN attr ? 'utm_source' THEN '?utm_source=' || (attr->>'utm_source') || '&utm_medium=' || coalesce(attr->>'utm_medium', '') ELSE '' END,
      ref, attr, true, pg_temp.seed_chance(0.4), encode(sha256(convert_to(i::text || ':' || random()::text, 'UTF8')), 'hex'), pg_temp.seed_pick(${arr(AGENTS)}),
      st, (c->>'id')::uuid, err, by_, by_at);
  END LOOP;
END $lead$;`;
}

/** Service part: when the staff rows were made, and how often the short links and old addresses were opened. */
function historyPart(T) {
  const recent = "created_at > now() - interval '12 hours'";
  return `DO $hist$
BEGIN
  UPDATE public.app_site_pages p SET created_at = x.at, updated_at = x.at + (now() - x.at) * random() * 0.5
    FROM (SELECT id, CASE WHEN kind = 'post' AND settings ? 'date'
                 THEN least(now() - interval '1 hour', ((settings->>'date')::date::timestamp + make_interval(hours => pg_temp.seed_int(9, 18))) AT TIME ZONE 'Asia/Riyadh')
                 ELSE pg_temp.seed_at(-pg_temp.seed_int(5, 400), pg_temp.seed_int(9, 18)) END AS at
            FROM public.app_site_pages WHERE slug LIKE '${T}-%' AND ${recent}) x
   WHERE p.id = x.id;
  UPDATE public.app_site_projects p SET created_at = x.at, updated_at = x.at + (now() - x.at) * random() * 0.6
    FROM (SELECT project_id, pg_temp.seed_at(-pg_temp.seed_int(30, 400), pg_temp.seed_int(9, 18)) AS at FROM public.app_site_projects WHERE slug LIKE '${T}-%' AND ${recent}) x
   WHERE p.project_id = x.project_id;
  UPDATE public.app_site_links l SET created_at = x.at, updated_at = x.at,
    hits = x.hits, last_hit_at = CASE WHEN x.hits > 0 THEN x.at + (now() - x.at) * (0.6 + random() * 0.4) END
    FROM (SELECT code, pg_temp.seed_at(-pg_temp.seed_int(3, 300), pg_temp.seed_int(9, 18)) AS at,
                 CASE WHEN active THEN pg_temp.seed_int(0, 900) ELSE pg_temp.seed_int(0, 120) END AS hits
            FROM public.app_site_links WHERE code LIKE '${T}-%' AND ${recent}) x
   WHERE l.code = x.code;
  UPDATE public.app_site_redirects r SET created_at = x.at, hits = x.hits, last_hit_at = CASE WHEN x.hits > 0 THEN x.at + (now() - x.at) * (0.5 + random() * 0.5) END
    FROM (SELECT from_path, pg_temp.seed_at(-pg_temp.seed_int(10, 300), pg_temp.seed_int(9, 18)) AS at, (pg_temp.seed_int(0, 300) * random())::int AS hits
            FROM public.app_site_redirects WHERE from_path LIKE '/${T}/%' AND ${recent}) x
   WHERE r.from_path = x.from_path;
END $hist$;`;
}

function counts(T) {
  return `jsonb_build_object(
  'pages', (SELECT count(*) FROM public.app_site_pages WHERE kind = 'custom' AND slug LIKE '${T}-%'),
  'campaign_pages', (SELECT count(*) FROM public.app_site_pages WHERE kind = 'landing' AND slug LIKE '${T}-%'),
  'news', (SELECT count(*) FROM public.app_site_pages WHERE kind = 'post' AND slug LIKE '${T}-%'),
  'other_pages', (SELECT count(*) FROM public.app_site_pages WHERE kind NOT IN ('custom', 'landing', 'post') AND slug LIKE '${T}-%'),
  'project_pages', (SELECT count(*) FROM public.app_site_projects WHERE slug LIKE '${T}-%'),
  'short_links', (SELECT count(*) FROM public.app_site_links WHERE code LIKE '${T}-%'),
  'old_addresses', (SELECT count(*) FROM public.app_site_redirects WHERE from_path LIKE '/${T}/%' OR from_path LIKE '%/${T}-%'),
  'requests', (SELECT count(*) FROM public.app_site_leads WHERE email LIKE '%.${T}@example.com'))`;
}

function summary(T) {
  const group = (sql) => `(SELECT coalesce(jsonb_object_agg(st, n), '{}') FROM (${sql}) s)`;
  return `SELECT ${counts(T)} || jsonb_build_object(
  'request_status', ${group(`SELECT status AS st, count(*) n FROM public.app_site_leads WHERE email LIKE '%.${T}@example.com' GROUP BY 1`)},
  'request_kind', ${group(`SELECT kind AS st, count(*) n FROM public.app_site_leads WHERE email LIKE '%.${T}@example.com' GROUP BY 1`)},
  'links_active', (SELECT count(*) FROM public.app_site_links WHERE code LIKE '${T}-%' AND active),
  'pages_off', (SELECT count(*) FROM public.app_site_pages WHERE slug LIKE '${T}-%' AND NOT enabled),
  'project_pages_on', (SELECT count(*) FROM public.app_site_projects WHERE slug LIKE '${T}-%' AND enabled),
  -- Should stay 0: pages or requests on a project that is not this run's, and repeated news titles.
  'project_pages_other_projects', (SELECT count(*) FROM public.app_site_projects s JOIN public.records r ON r.id = s.project_id
     WHERE s.slug LIKE '${T}-%' AND NOT (r.data::text ~ '${T}([^a-z0-9]|$)')),
  'requests_other_projects', (SELECT count(*) FROM public.app_site_leads l JOIN public.records r ON r.id = l.project_id
     WHERE l.email LIKE '%.${T}@example.com' AND NOT (r.data::text ~ '${T}([^a-z0-9]|$)')),
  'news_repeated_titles', (SELECT count(*) - count(DISTINCT title_ar) FROM public.app_site_pages WHERE kind = 'post' AND slug LIKE '${T}-%'),
  'releases', (SELECT count(*) FROM public.app_site_releases),
  'site_online', (SELECT published FROM public.app_site_settings WHERE id))`;
}

export default {
  name: 'website',
  workspace: 'website',
  order: 45,
  phoneBase: PHONE_BASE,
  plan: (ctx) => `up to ${ctx.n(60)} project pages (one per project), ${ctx.n(40)} own pages, ${ctx.n(60)} campaign pages, ${ctx.n(160)} news articles, `
    + `${ctx.n(150)} short links, ${ctx.n(250)} old addresses, ${ctx.n(240)} requests from the site (in Sales, spam, received; needs review only `
    + 'when two Sales clients share a phone). News and pages are about this run\'s projects. '
    + 'Drafts only; nothing published; no media, settings, visit counts or owners\' requests.',
  parts: (ctx) => {
    const T = ctx.tag;
    const posts = ctx.n(160);
    const half = Math.ceil(posts / 2);
    const leads = Math.min(ctx.n(240), 599);
    const half2 = Math.ceil(leads / 2);
    return [
      { label: 'project pages', body: projectPagesPart(T, ctx.n(60)), summary: summary(T) },
      { label: 'own and campaign pages', body: pagesPart(T, ctx.n(40), ctx.n(60)), summary: summary(T) },
      { label: 'news 1', body: postsPart(T, 1, half), summary: summary(T) },
      { label: 'news 2', body: postsPart(T, half + 1, posts), summary: summary(T) },
      { label: 'short links', body: linksPart(T, ctx.n(150)), summary: summary(T) },
      { label: 'old addresses', body: redirectsPart(T, ctx.n(250)), summary: summary(T) },
      { label: 'requests 1', asService: true, body: leadsPart(T, 1, half2), summary: summary(T) },
      { label: 'requests 2', asService: true, body: leadsPart(T, half2 + 1, leads), summary: summary(T) },
      { label: 'history', asService: true, body: historyPart(T), summary: summary(T) },
    ];
  },
  remove: (ctx) => {
    const T = ctx.tag;
    return `DELETE FROM public.app_site_leads WHERE email LIKE '%.${T}@example.com';
DELETE FROM public.app_site_links WHERE code LIKE '${T}-%';
DELETE FROM public.app_site_redirects WHERE from_path LIKE '/${T}/%' OR from_path LIKE '%/${T}-%';
DELETE FROM public.app_site_pages WHERE slug LIKE '${T}-%';
DELETE FROM public.app_site_projects WHERE slug LIKE '${T}-%';`;
  },
  count: (ctx) => `SELECT ${counts(ctx.tag)}`,
};

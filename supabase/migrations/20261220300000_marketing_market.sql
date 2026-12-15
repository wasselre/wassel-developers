-- Marketing «السوق» (owner, 15 Dec 2026: research/marketing-product/APPROVED-STRUCTURE.md; docs/marketing/market.md):
-- competitors, each competitor's file over time (prices, messages, ads) and opportunities the agent turns into a
-- ready content request, a draft campaign or a plan change, for a person to approve.
--
--   app_mkt_market_sources         the lawful sources an observation may cite (product reference list, no client)
--   app_mkt_competitors            the competitors a client watches                          (root: a client's row)
--   app_mkt_competitor_projects    a competitor's projects, and which of ours each competes with   (child)
--   app_mkt_market_observations    the competitor's file: a price, message, ad, offer or launch seen on a day (child)
--   app_mkt_opportunities          what the agent or a person found, and what was done with it  (root)
--   app_mkt_market_settings        per client: whether the agent looks, and its thresholds
--
-- Lawful data only (research/marketing-product/market-data-sources-2026-12-15.md): a person records what they saw in
-- a public place (an ad library page, a competitor's site or post, an exhibition, a licensed-projects list) with the
-- source and its link. Nothing is scraped, no outside service is called, and no person's details are stored: a
-- competitor is a company, an observation has no name or phone field.
--
-- Clients (docs/marketing/clients.md): competitors and opportunities belong to a client and an identity, with the
-- write guard aa_mkt_owner, the restrictive policy app_mkt_client_boundary and the link check ab_mkt_links. Projects
-- and observations belong to their competitor's client. Every reader is a SECURITY DEFINER function that filters by
-- app_private.mkt_visible_clients() and by the chosen client when one is passed. The tables are not readable directly.
--
-- The agent (app_private.mkt_market_scan) acts on monitoring and analysis only: it reads the file and writes
-- opportunities with a ready proposal. Turning one into a writer's request, a draft campaign or a plan change needs a
-- person with market_watch.opportunities_decide and the permission of the thing made. It never changes a price,
-- spends, publishes or promises anything. It runs when an observation is recorded and when the opportunities are read
-- (at most hourly per client), so there is no new scheduled job.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------- permissions
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort, module) VALUES
  ('market_watch.competitors_view', 'marketing', false, false,
   'See competitors and each competitor''s file', 'عرض المنافسين وملف كل منافس', 70, 'marketing'),
  ('market_watch.competitors_manage', 'marketing', false, false,
   'Add, edit and archive competitors and their projects', 'إضافة المنافسين ومشاريعهم وتعديلها وأرشفتها', 71, 'marketing'),
  ('market_watch.observations_add', 'marketing', false, false,
   'Record what competitors do: prices, messages, ads, offers and launches', 'تسجيل ما يفعله المنافسون: الأسعار والرسائل والإعلانات والعروض والإطلاقات', 72, 'marketing'),
  ('market_watch.opportunities_view', 'marketing', false, false,
   'See market opportunities', 'عرض فرص السوق', 73, 'marketing'),
  ('market_watch.opportunities_add', 'marketing', false, false,
   'Add an opportunity, close one, and ask the agent to look again', 'إضافة فرصة وإغلاقها وطلب فحص جديد من الوكيل', 74, 'marketing'),
  ('market_watch.opportunities_decide', 'marketing', false, false,
   'Approve an opportunity into a content request, a draft campaign or a plan change',
   'اعتماد الفرصة وتحويلها إلى طلب محتوى أو مسودة حملة أو تعديل في الخطة', 75, 'marketing'),
  ('market_watch.settings', 'marketing', false, false,
   'Set what the market agent looks for', 'ضبط ما يبحث عنه وكيل السوق', 76, 'marketing'),
  ('market_watch.indicators_view', 'marketing', false, false,
   'See district figures from government data: price per metre, deals and rents', 'عرض مؤشرات الأحياء من البيانات الحكومية: سعر المتر والصفقات والإيجارات', 77, 'marketing'),
  ('market_watch.indicators_add', 'marketing', false, false,
   'Enter and import district figures from government data', 'إدخال مؤشرات الأحياء واستيرادها من البيانات الحكومية', 78, 'marketing')
ON CONFLICT (key) DO NOTHING;

-- Seeded to the roles that did the nearest work (coordinator decision, owner may reverse): whoever opens «السوق» sees
-- its competitors and opportunities; whoever plans content or runs campaigns keeps the file and adds opportunities;
-- whoever may override content or run campaigns approves them; the External agency role records what it sees.
WITH follows(held, added) AS (VALUES
  ('market_watch.view', 'market_watch.competitors_view'),
  ('market_watch.view', 'market_watch.opportunities_view'),
  ('market_watch.view', 'market_watch.indicators_view'),
  ('content.plan', 'market_watch.indicators_add'), ('campaigns.manage', 'market_watch.indicators_add'),
  ('content.plan', 'market_watch.competitors_manage'), ('campaigns.manage', 'market_watch.competitors_manage'),
  ('content.plan', 'market_watch.observations_add'), ('campaigns.manage', 'market_watch.observations_add'),
  ('content.plan', 'market_watch.opportunities_add'), ('campaigns.manage', 'market_watch.opportunities_add'),
  ('content.override', 'market_watch.opportunities_decide'), ('campaigns.manage', 'market_watch.opportunities_decide'),
  ('content.override', 'market_watch.settings'), ('campaigns.manage', 'market_watch.settings'))
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT DISTINCT rp.role_id, f.added, 'all'
  FROM public.app_workspace_role_permissions rp
  JOIN public.app_workspace_roles r ON r.id = rp.role_id
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'marketing'
  JOIN follows f ON f.held = rp.permission_key
 WHERE rp.scope IS DISTINCT FROM 'none'
   -- An outside agency records and drafts; it does not keep the competitor list or the company-wide district figures.
   AND NOT (r.key = 'external_agency' AND f.added IN ('market_watch.competitors_manage', 'market_watch.indicators_add',
                                                      'market_watch.opportunities_add', 'market_watch.opportunities_decide',
                                                      'market_watch.settings'))
ON CONFLICT (role_id, permission_key) DO NOTHING;
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT r.id, g.key, 'all'
  FROM (VALUES ('market_watch.view'), ('market_watch.competitors_view'), ('market_watch.observations_add'),
               ('market_watch.opportunities_view'), ('market_watch.indicators_view')) g(key)
  JOIN public.app_workspace_roles r ON r.key = 'external_agency'
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'marketing'
ON CONFLICT (role_id, permission_key) DO NOTHING;

-- A plan change from an opportunity needs the key of «الخطط», plans.manage (docs/marketing/plans.md). The Plans section's own
-- migration adds the same row and the same seeding, also without overwriting; whichever runs first makes it.
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort, module) VALUES
  ('plans.manage', 'marketing', false, false, 'Manage marketing plans', 'إدارة خطط التسويق', 15, 'marketing')
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT DISTINCT rp.role_id, 'plans.manage', 'all'
  FROM public.app_workspace_role_permissions rp
  JOIN public.app_workspace_roles r ON r.id = rp.role_id
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'marketing'
 WHERE rp.permission_key IN ('content.plan', 'campaigns.manage') AND rp.scope IS DISTINCT FROM 'none'
ON CONFLICT (role_id, permission_key) DO NOTHING;

-- ---------------------------------------------------------------- the lawful sources
CREATE TABLE public.app_mkt_market_sources (
  key text PRIMARY KEY CHECK (key ~ '^[a-z][a-z0-9_]{1,40}$'),
  name_ar text NOT NULL,
  name_en text NOT NULL,
  -- manual: a person looks and records; open_data: a government open-data file a person brings in;
  -- official_api: an official interface, built to its published terms and off until switched on.
  access text NOT NULL CHECK (access IN ('manual', 'open_data', 'official_api')),
  covers text[] NOT NULL DEFAULT '{}',
  url text CHECK (url IS NULL OR url ~ '^https://'),
  how_ar text NOT NULL,
  how_en text NOT NULL,
  in_use boolean NOT NULL DEFAULT true,
  sort integer NOT NULL DEFAULT 100
);
INSERT INTO public.app_mkt_market_sources(key, name_ar, name_en, access, covers, url, how_ar, how_en, in_use, sort) VALUES
  ('competitor_website', 'موقع المنافس وحساباته العامة', 'The competitor''s website and public accounts', 'manual',
   ARRAY['price', 'message', 'offer', 'launch', 'ad'], NULL,
   'تزور الموقع أو المنشور العام بنفسك، وتسجّل ما رأيته مع رابط الصفحة. لا تدخل ما يحتاج تسجيل دخول، ولا تنسخ صفحات كاملة، ولا تحفظ بيانات أشخاص.',
   'Visit the site or public post yourself and record what you saw with the page link. Nothing behind a sign-in, no whole pages copied, no one''s personal details kept.', true, 10),
  ('meta_ad_library', 'مكتبة إعلانات ميتا', 'Meta Ad Library', 'manual', ARRAY['ad', 'message', 'offer', 'price'],
   'https://www.facebook.com/ads/library/',
   'تفتح صفحة المنافس في المكتبة، وتسجّل الإعلان النشط الذي تراه مع رابطه وتاريخ بدايته. شروط ميتا تمنع الجمع الآلي.',
   'Open the competitor''s page in the library and record the active ad you see with its link and start date. Meta''s terms forbid automated collection, so nothing is collected automatically.', true, 20),
  ('google_ads_transparency', 'مركز شفافية إعلانات جوجل', 'Google Ads Transparency Center', 'manual', ARRAY['ad', 'message', 'offer'],
   'https://adstransparency.google.com/?region=SA',
   'تبحث باسم المعلن مع اختيار السعودية، وتسجّل الإعلان الذي تراه مع رابطه.', 'Search by advertiser with Saudi Arabia chosen and record the ad you see with its link.', true, 30),
  ('linkedin_ad_library', 'مكتبة إعلانات لينكدإن', 'LinkedIn Ad Library', 'manual', ARRAY['ad', 'message'],
   'https://www.linkedin.com/ad-library/',
   'تبحث باسم المعلن، وتسجّل ما تراه مع رابطه. لا يُجمع شيء آليًا.', 'Search by advertiser and record what you see with its link. Nothing is collected automatically.', true, 40),
  ('listing_portal', 'منصات الإعلانات العقارية', 'Property listing portals', 'manual', ARRAY['price', 'offer', 'message'], NULL,
   'تسجّل السعر أو العرض المعلن مع رابط الإعلان ورقم ترخيصه إن ظهر.',
   'Record the advertised price or offer with the listing''s link and its licence number where shown.', true, 50),
  ('field_visit', 'زيارة أو معرض', 'A visit or an exhibition', 'manual', ARRAY['price', 'offer', 'message', 'launch', 'ad'], NULL,
   'ما رآه أحد الفريق بنفسه في مكتب مبيعات أو معرض أو لوحة إعلانية، مع التاريخ والمكان.',
   'What someone on the team saw in person at a sales office, an exhibition or a billboard, with the date and place.', true, 60),
  ('rega_ad_licence', 'الاستعلام عن ترخيص الإعلان العقاري', 'Real-estate ad licence inquiry (REGA)', 'manual',
   ARRAY['ad', 'licence'], 'https://rega.gov.sa/rega-services/real-estate-inquiries/',
   'كل إعلان عقاري يحمل رقم ترخيص. تتحقق منه في خدمة الهيئة العامة للعقار وتسجّله مع الإعلان، وتسجّل الحقيقة فقط دون حكم على المنافس.',
   'Every real-estate ad carries a licence number. Check it in REGA''s service and record it with the ad: the fact only, no judgement of the competitor.', true, 70),
  ('wafi_projects', 'مشاريع البيع على الخارطة المرخّصة (وافي)', 'Licensed off-plan projects (Wafi)', 'manual',
   ARRAY['launch', 'project', 'licence'], 'https://rega.gov.sa/rega-services/platforms/wafi-off-plan-sales-and-lease/',
   'تتأكد من ترخيص مشروع المنافس على الخارطة وحالته، وتسجّل رقم ترخيصه. لا تُنسخ القائمة.',
   'Check the competitor''s off-plan project licence and status and record its number. The list is not copied.', true, 80),
  ('rega_indicators', 'منصة المؤشرات العقارية', 'Real Estate Indicators platform (REGA)', 'manual',
   ARRAY['indicator'], 'https://rei.rega.gov.sa/',
   'متوسط سعر المتر وعدد الصفقات والإيجارات في الحي. تكتب الرقم كما ظهر مع الفترة والرابط.',
   'Average price per metre, deal counts and rents in a district. Type the figure as shown, with its period and link.', true, 90),
  ('rega_open_data', 'البيانات المفتوحة للهيئة العامة للعقار', 'REGA open data', 'open_data',
   ARRAY['indicator'], 'https://rega.gov.sa/en/open-data-kpis/about-open-data',
   'ملفات مؤشرات الصفقات الربعية. تُلصق صفوف الملف كما هي، ويُذكر المصدر والرخصة مع كل ما يُلصق.',
   'Quarterly deal-indicator files. The file''s rows are pasted as they are, with the source and licence named on each batch.', true, 100),
  ('moj_open_data', 'البيانات المفتوحة لوزارة العدل', 'Ministry of Justice open data', 'open_data',
   ARRAY['indicator'], 'https://moj.gov.sa/English/opendata/Pages/OpenDataPolicy.aspx',
   'إحصاءات الصكوك والصفقات. تُستورد دون أي تعديل، ويُنسب كل رقم إلى وزارة العدل كما تشترط سياستها.',
   'Deed and deal statistics. Imported with no change at all, each figure credited to the Ministry of Justice as its policy requires.', true, 110),
  ('moj_exchange', 'البورصة العقارية (وزارة العدل)', 'Real Estate Exchange (Ministry of Justice)', 'manual',
   ARRAY['indicator', 'price'], 'https://srem.moj.gov.sa/',
   'صفقات قريبة يطّلع عليها أحد الفريق بنفسه، ويسجّل ما رآه مع التاريخ. ولا يُسحب شيء آليًا بحساب أي شخص.',
   'Nearby deals someone on the team looks up themselves and records with the date. No automated pulls through anyone''s sign-in.', true, 120),
  ('gastat_price_index', 'الرقم القياسي لأسعار العقارات (الهيئة العامة للإحصاء)', 'Real Estate Price Index (GASTAT)', 'open_data',
   ARRAY['indicator'], 'https://www.stats.gov.sa/',
   'المؤشر الربعي على مستوى المنطقة، خلفية للسوق لا لمنافس بعينه.', 'The quarterly index by region: background for the market, not for one competitor.', true, 130),
  ('meta_ad_library_api', 'واجهة مكتبة إعلانات ميتا البرمجية', 'Meta Ad Library API', 'official_api', ARRAY['ad'],
   'https://developers.facebook.com/docs/graph-api/reference/ads_archive/',
   'لا تُستعمل: لا تعطي الإعلانات التجارية في السعودية، بل إعلانات الاتحاد الأوروبي والإعلانات السياسية فقط.',
   'Not used: it does not return commercial ads in Saudi Arabia, only EU and political ads.', false, 200),
  ('tiktok_ad_library', 'مكتبة إعلانات تيك توك', 'TikTok Ad Library', 'manual', ARRAY['ad'], 'https://library.tiktok.com/ads',
   'لا تُستعمل: لا تعرض إلا إعلانات دول الاتحاد الأوروبي. تابع حساب المنافس العام بدلًا منها.',
   'Not used: it shows EU ads only. Follow the competitor''s public account instead.', false, 210),
  ('snapchat_ads_gallery', 'معرض إعلانات سناب شات', 'Snapchat Ads Gallery', 'manual', ARRAY['ad'], 'https://adsgallery.snap.com/',
   'لا يُستعمل: لا يعرض إلا الإعلانات التي ظهرت في الاتحاد الأوروبي.', 'Not used: it shows ads shown in the EU only.', false, 220),
  ('paseetah', 'بسيطة', 'Paseetah', 'manual', ARRAY['indicator'], NULL,
   'لا تُستعمل: شروطها تقصر بياناتها على الاستعمال الشخصي الداخلي وتمنع مشاركتها.',
   'Not used: its terms limit its data to personal internal use and forbid sharing it.', false, 230);

-- District and city figures from government data: the market around a competitor's project. Company-wide reference
-- data (public figures, nobody's client), entered unchanged with their source, period and link.
CREATE TABLE public.app_mkt_market_indicators (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  city text NOT NULL CHECK (char_length(btrim(city)) BETWEEN 1 AND 80),
  district text CHECK (district IS NULL OR char_length(btrim(district)) BETWEEN 1 AND 80),
  property_type text CHECK (property_type IS NULL OR char_length(property_type) <= 60),
  measure text NOT NULL CHECK (measure IN ('sale_price_per_metre', 'deals_count', 'deals_value', 'rent_average', 'price_index')),
  value numeric NOT NULL CHECK (value >= 0),
  period_start date NOT NULL,
  period_end date NOT NULL CHECK (period_end >= period_start),
  source_key text NOT NULL REFERENCES public.app_mkt_market_sources(key),
  source_url text CHECK (source_url IS NULL OR source_url ~ '^https?://'),
  batch_id uuid,
  recorded_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz
);
CREATE INDEX app_mkt_market_indicators_place ON public.app_mkt_market_indicators(lower(city), lower(coalesce(district, '')), measure, period_end DESC)
  WHERE removed_at IS NULL;

-- ---------------------------------------------------------------- competitors and their file
CREATE TABLE public.app_mkt_competitors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name_ar text CHECK (name_ar IS NULL OR char_length(btrim(name_ar)) BETWEEN 1 AND 120),
  name_en text CHECK (name_en IS NULL OR char_length(btrim(name_en)) BETWEEN 1 AND 120),
  kind text NOT NULL DEFAULT 'developer' CHECK (kind IN ('developer', 'marketer', 'broker', 'other')),
  website text CHECK (website IS NULL OR website ~ '^https?://'),
  -- Public account links: [{"platform": "instagram", "url": "https://…"}].
  accounts jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(accounts) = 'array'),
  cities text[] NOT NULL DEFAULT '{}',
  -- The company's own licence number (FAL) where it shows one: a company's, never a person's.
  licence text CHECK (licence IS NULL OR char_length(licence) <= 40),
  note text CHECK (note IS NULL OR char_length(note) <= 2000),
  archived_at timestamptz,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (name_ar IS NOT NULL OR name_en IS NOT NULL)
);

CREATE TABLE public.app_mkt_competitor_projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  competitor_id uuid NOT NULL REFERENCES public.app_mkt_competitors(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  city text CHECK (city IS NULL OR char_length(city) <= 80),
  district text CHECK (district IS NULL OR char_length(district) <= 80),
  unit_types text[] NOT NULL DEFAULT '{}',
  stage text CHECK (stage IS NULL OR stage IN ('off_plan', 'building', 'ready', 'sold_out')),
  -- The off-plan sale licence (Wafi) where it shows one.
  licence text CHECK (licence IS NULL OR char_length(licence) <= 40),
  url text CHECK (url IS NULL OR url ~ '^https?://'),
  -- Our projects it competes with (all_projects records of the same client).
  our_project_ids uuid[] NOT NULL DEFAULT '{}',
  note text CHECK (note IS NULL OR char_length(note) <= 2000),
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX app_mkt_competitor_projects_competitor ON public.app_mkt_competitor_projects(competitor_id);

CREATE TABLE public.app_mkt_market_observations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  competitor_id uuid NOT NULL REFERENCES public.app_mkt_competitors(id) ON DELETE CASCADE,
  project_id uuid REFERENCES public.app_mkt_competitor_projects(id) ON DELETE SET NULL,
  kind text NOT NULL CHECK (kind IN ('price', 'message', 'ad', 'offer', 'launch', 'other')),
  observed_on date NOT NULL,
  -- Where it was seen: a platform for an ad, else the place.
  channel text CHECK (channel IS NULL OR channel IN ('meta', 'google', 'tiktok', 'snapchat', 'x', 'linkedin', 'youtube',
                                                     'website', 'listing', 'billboard', 'exhibition', 'sales_office', 'sms', 'other')),
  -- Riyals; NULL is "not seen", never zero.
  price_from numeric CHECK (price_from IS NULL OR price_from > 0),
  price_to numeric CHECK (price_to IS NULL OR price_to > 0),
  price_per_metre numeric CHECK (price_per_metre IS NULL OR price_per_metre > 0),
  unit_type text CHECK (unit_type IS NULL OR char_length(unit_type) <= 60),
  message text CHECK (message IS NULL OR char_length(message) <= 2000),
  offer text CHECK (offer IS NULL OR char_length(offer) <= 1000),
  ad_licence text CHECK (ad_licence IS NULL OR char_length(ad_licence) <= 40),
  ad_last_seen date,
  source_key text NOT NULL REFERENCES public.app_mkt_market_sources(key),
  source_url text CHECK (source_url IS NULL OR source_url ~ '^https?://'),
  note text CHECK (note IS NULL OR char_length(note) <= 2000),
  recorded_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz,
  CHECK (price_to IS NULL OR price_from IS NULL OR price_to >= price_from),
  CHECK (ad_last_seen IS NULL OR ad_last_seen >= observed_on),
  CHECK (kind <> 'price' OR price_from IS NOT NULL OR price_to IS NOT NULL OR price_per_metre IS NOT NULL),
  CHECK (kind NOT IN ('message', 'ad') OR message IS NOT NULL),
  CHECK (kind <> 'offer' OR offer IS NOT NULL)
);
CREATE INDEX app_mkt_market_observations_competitor ON public.app_mkt_market_observations(competitor_id, observed_on DESC);
CREATE INDEX app_mkt_market_observations_project ON public.app_mkt_market_observations(project_id, observed_on DESC) WHERE project_id IS NOT NULL;

CREATE TABLE public.app_mkt_opportunities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('competitor_cheaper', 'we_are_cheaper', 'price_change', 'competitor_launch',
                                     'competitor_offer', 'competitor_quiet', 'manual')),
  action text NOT NULL CHECK (action IN ('content', 'campaign', 'plan')),
  -- What the agent saw, for the screen to say in either language: names, prices, dates, percentages.
  facts jsonb NOT NULL DEFAULT '{}'::jsonb,
  -- A person's own words (kind manual).
  title text CHECK (title IS NULL OR char_length(btrim(title)) BETWEEN 1 AND 160),
  why text CHECK (why IS NULL OR char_length(why) <= 2000),
  -- Our project it is about (all_projects record of the same client).
  project_id uuid,
  competitor_id uuid REFERENCES public.app_mkt_competitors(id) ON DELETE SET NULL,
  observation_ids uuid[] NOT NULL DEFAULT '{}',
  -- The ready proposal, editable before approval: a request's focus and notes, a campaign's outline, a plan change.
  proposal jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(proposal) = 'object'),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'dismissed')),
  origin text NOT NULL DEFAULT 'agent' CHECK (origin IN ('agent', 'person')),
  dedupe_key text,
  -- What the finding is about (a pair of projects and a direction, an offer, a competitor's silence): while a card on the
  -- same topic is open, or was decided within the client's recent days, the agent adds no other (app_private.mkt_market_new).
  topic text,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  decided_at timestamptz,
  decision_note text CHECK (decision_note IS NULL OR char_length(decision_note) <= 1000),
  -- What approval made: a writer's request (mos_writing_cards), a draft campaign (mos_campaigns) or a plan change.
  result_subject text CHECK (result_subject IS NULL OR result_subject IN ('writing_card', 'campaign', 'plan')),
  result_id uuid,
  CHECK (kind <> 'manual' OR title IS NOT NULL),
  CHECK ((status = 'open') = (decided_at IS NULL))
);

CREATE TABLE public.app_mkt_market_settings (
  client_id uuid PRIMARY KEY REFERENCES public.app_mkt_clients(id) ON DELETE CASCADE,
  agent_on boolean NOT NULL DEFAULT true,
  price_gap_pct numeric NOT NULL DEFAULT 10 CHECK (price_gap_pct BETWEEN 1 AND 90),
  price_change_pct numeric NOT NULL DEFAULT 5 CHECK (price_change_pct BETWEEN 1 AND 90),
  quiet_days integer NOT NULL DEFAULT 30 CHECK (quiet_days BETWEEN 7 AND 180),
  recent_days integer NOT NULL DEFAULT 30 CHECK (recent_days BETWEEN 7 AND 180),
  scanned_at timestamptz,
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Client ownership, as every root Marketing table (docs/marketing/clients.md).
DO $$
DECLARE tbl text;
  links jsonb := jsonb_build_object(
    'app_mkt_competitors', ARRAY[]::text[],
    'app_mkt_opportunities', ARRAY['project_id=project', 'competitor_id=app_mkt_competitors']);
BEGIN
  FOREACH tbl IN ARRAY ARRAY['app_mkt_competitors', 'app_mkt_opportunities'] LOOP
    EXECUTE format('ALTER TABLE public.%I
        ADD COLUMN mkt_client_id uuid NOT NULL DEFAULT %L REFERENCES public.app_mkt_clients(id) ON DELETE RESTRICT,
        ADD COLUMN mkt_identity_id uuid NOT NULL DEFAULT %L',
      tbl, app_private.mkt_default_client(), app_private.mkt_default_identity());
    EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (mkt_identity_id, mkt_client_id)
        REFERENCES public.app_mkt_identities(id, client_id)', tbl, tbl || '_mkt_identity');
    EXECUTE format('CREATE INDEX %I ON public.%I(mkt_client_id)', tbl || '_mkt_client', tbl);
    EXECUTE format('CREATE TRIGGER aa_mkt_owner BEFORE INSERT OR UPDATE OR DELETE ON public.%I
        FOR EACH ROW EXECUTE FUNCTION app_private.mkt_owner_row()', tbl);
    EXECUTE format('CREATE POLICY app_mkt_client_boundary ON public.%I AS RESTRICTIVE FOR ALL TO authenticated
        USING (mkt_client_id = ANY ((SELECT app_private.mkt_visible_clients())::uuid[]))
        WITH CHECK (mkt_client_id = ANY ((SELECT app_private.mkt_visible_clients())::uuid[]))', tbl);
    IF jsonb_array_length(links->tbl) > 0 THEN
      EXECUTE format('CREATE TRIGGER ab_mkt_links BEFORE INSERT OR UPDATE ON public.%I
          FOR EACH ROW EXECUTE FUNCTION app_private.mkt_links_check(%s)', tbl,
        (SELECT string_agg(quote_literal(x), ', ') FROM jsonb_array_elements_text(links->tbl) x));
    END IF;
  END LOOP;
END $$;
CREATE UNIQUE INDEX app_mkt_opportunities_once ON public.app_mkt_opportunities(mkt_client_id, dedupe_key) WHERE dedupe_key IS NOT NULL;
CREATE INDEX app_mkt_opportunities_topic ON public.app_mkt_opportunities(mkt_client_id, topic) WHERE topic IS NOT NULL;
CREATE INDEX app_mkt_opportunities_open ON public.app_mkt_opportunities(mkt_client_id, created_at DESC) WHERE status = 'open';
CREATE UNIQUE INDEX app_mkt_competitors_name ON public.app_mkt_competitors(mkt_client_id, lower(btrim(coalesce(name_ar, name_en))))
  WHERE archived_at IS NULL;

-- Only the functions below read and write these tables.
ALTER TABLE public.app_mkt_market_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_mkt_competitors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_mkt_competitor_projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_mkt_market_observations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_mkt_opportunities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_mkt_market_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_mkt_market_indicators ENABLE ROW LEVEL SECURITY;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['app_mkt_market_sources', 'app_mkt_competitors', 'app_mkt_competitor_projects',
                           'app_mkt_market_observations', 'app_mkt_opportunities', 'app_mkt_market_settings',
                           'app_mkt_market_indicators'] LOOP
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
  END LOOP;
END $$;

-- ---------------------------------------------------------------- helpers
-- Which clients a reader covers: the chosen one (refused if not visible), or every client the person sees.
CREATE FUNCTION app_private.mkt_market_clients(p_client uuid) RETURNS uuid[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF p_client IS NULL THEN RETURN app_private.mkt_visible_clients(); END IF;
  PERFORM app_private.mkt_require_client(p_client);
  RETURN ARRAY[p_client];
END $$;

-- A competitor the caller may touch, or a refusal.
CREATE FUNCTION app_private.mkt_market_competitor(p_id uuid) RETURNS public.app_mkt_competitors
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE c public.app_mkt_competitors;
BEGIN
  SELECT * INTO c FROM public.app_mkt_competitors WHERE id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'market_competitor_missing: No such competitor' USING ERRCODE = 'WS404'; END IF;
  PERFORM app_private.mkt_require_client(c.mkt_client_id);
  RETURN c;
END $$;

-- A number from a project record's text ("1,200,000", "1200000.50"); NULL when there is none.
CREATE FUNCTION app_private.mkt_market_number(p text) RETURNS numeric
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE WHEN v ~ '^[0-9]+(\.[0-9]+)?$' AND v::numeric > 0 THEN v::numeric END
    FROM (SELECT regexp_replace(coalesce(p, ''), '[^0-9.]', '', 'g') AS v) x
$$;

-- Our projects a client may compare with: all_projects records whose client is this one.
CREATE FUNCTION app_private.mkt_market_our_projects(p_clients uuid[]) RETURNS TABLE(id uuid, client_id uuid, name text, city text, district text, min_price numeric, max_price numeric, types text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT r.id, coalesce(p.client_id, app_private.mkt_default_client()), coalesce(nullif(btrim(r.data->>'project_name'), ''), '—'),
         nullif(btrim(r.data->>'city'), ''), nullif(btrim(r.data->>'district'), ''),
         app_private.mkt_market_number(r.data->>'min_price'), app_private.mkt_market_number(r.data->>'max_price'),
         nullif(btrim(concat_ws(' ', r.data->>'unit_types', r.data->>'unit_type', r.data->>'project_type')), '')
    FROM public.records r
    JOIN public.models m ON m.id = r.model_id AND m.name = 'all_projects'
    LEFT JOIN public.app_mkt_projects p ON p.project_id = r.id
   WHERE coalesce(p.client_id, app_private.mkt_default_client()) = ANY (p_clients)
$$;

CREATE FUNCTION app_private.mkt_market_settings_of(p_client uuid) RETURNS public.app_mkt_market_settings
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT s FROM public.app_mkt_market_settings s WHERE s.client_id = p_client),
                  ROW(p_client, true, 10, 5, 30, 30, NULL, NULL, now())::public.app_mkt_market_settings)
$$;

CREATE FUNCTION app_private.mkt_market_money(p numeric) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE WHEN p IS NULL THEN NULL ELSE to_char(round(p, 2), 'FM999,999,999,990.00') || ' ر.س' END
$$;

-- ---------------------------------------------------------------- the agent
-- Whether a finding on this topic is new: no card on it is open, and none was decided within the recent days.
CREATE FUNCTION app_private.mkt_market_new(p_client uuid, p_topic text, p_days integer) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT NOT EXISTS (SELECT 1 FROM public.app_mkt_opportunities x WHERE x.mkt_client_id = p_client AND x.topic = p_topic
                       AND (x.status = 'open' OR x.decided_at >= now() - make_interval(days => p_days)))
$$;

-- Whether two descriptions of unit types can be compared: unknown on either side, or one of the competitor's types is
-- named in ours («فلل» against a project of apartments is no comparison).
CREATE FUNCTION app_private.mkt_market_types_meet(p_theirs text[], p_ours text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT p_ours IS NULL OR cardinality(coalesce(p_theirs, '{}')) = 0
      OR EXISTS (SELECT 1 FROM unnest(p_theirs) t WHERE btrim(t) <> '' AND strpos(lower(p_ours), lower(btrim(t))) > 0)
$$;

-- Looks over the clients' files and writes an opportunity for each new thing worth acting on. Each finding has a
-- dedupe key, so a finding is written once, however often it looks. Proposals are written in Arabic (the content's
-- language); the screen says the finding itself in the reader's language from facts.
CREATE FUNCTION app_private.mkt_market_scan(p_clients uuid[]) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE cid uuid; s public.app_mkt_market_settings; made integer := 0; n integer; r record;
BEGIN
  FOREACH cid IN ARRAY coalesce(p_clients, '{}'::uuid[]) LOOP
    s := app_private.mkt_market_settings_of(cid);
    CONTINUE WHEN NOT s.agent_on;

    -- Price gaps: a competitor project's latest asking price against one of our projects it competes with (linked,
    -- else in the same city and district).
    FOR r IN
      WITH latest AS (
        SELECT DISTINCT ON (o.project_id) o.id, o.project_id, o.competitor_id, o.price_from, o.observed_on, o.unit_type
          FROM public.app_mkt_market_observations o
          JOIN public.app_mkt_competitors c ON c.id = o.competitor_id AND c.mkt_client_id = cid AND c.archived_at IS NULL
         WHERE o.removed_at IS NULL AND o.project_id IS NOT NULL AND o.price_from IS NOT NULL
           AND o.observed_on >= current_date - 180
         ORDER BY o.project_id, o.observed_on DESC, o.created_at DESC)
      SELECT l.*, cp.name AS cp_name, c.mkt_identity_id, coalesce(c.name_ar, c.name_en) AS c_name,
             ours.id AS our_id, ours.name AS our_name, ours.min_price AS our_from,
             round((l.price_from - ours.min_price) / ours.min_price * 100, 1) AS gap
        FROM latest l
        JOIN public.app_mkt_competitor_projects cp ON cp.id = l.project_id AND cp.archived_at IS NULL
        JOIN public.app_mkt_competitors c ON c.id = l.competitor_id
        JOIN app_private.mkt_market_our_projects(ARRAY[cid]) ours
          ON ours.min_price IS NOT NULL
         AND (ours.id = ANY (cp.our_project_ids)
              OR (cardinality(cp.our_project_ids) = 0 AND ours.district IS NOT NULL AND cp.district IS NOT NULL
                  AND lower(ours.district) = lower(btrim(cp.district))
                  AND (ours.city IS NULL OR cp.city IS NULL OR lower(ours.city) = lower(btrim(cp.city)))))
       WHERE abs(l.price_from - ours.min_price) / ours.min_price * 100 >= s.price_gap_pct
         -- Like with like: a price seen for one unit type, or a project of other types, is not compared with ours.
         AND app_private.mkt_market_types_meet(CASE WHEN l.unit_type IS NOT NULL THEN ARRAY[l.unit_type] ELSE cp.unit_types END, ours.types)
         AND app_private.mkt_market_new(cid, format('gap:%s:%s:%s', l.project_id, ours.id,
                                                    CASE WHEN l.price_from < ours.min_price THEN 'below' ELSE 'above' END), s.recent_days)
    LOOP
      INSERT INTO public.app_mkt_opportunities(mkt_client_id, kind, action, facts, project_id, competitor_id, observation_ids, proposal, dedupe_key, topic)
      VALUES (cid,
        CASE WHEN r.gap < 0 THEN 'competitor_cheaper' ELSE 'we_are_cheaper' END,
        CASE WHEN r.gap < 0 THEN 'content' ELSE 'campaign' END,
        jsonb_build_object('competitor', r.c_name, 'competitor_project', r.cp_name, 'our_project', r.our_name,
                           'their_from', r.price_from, 'our_from', r.our_from, 'gap_pct', abs(r.gap), 'seen_on', r.observed_on),
        r.our_id, r.competitor_id, ARRAY[r.id],
        CASE WHEN r.gap < 0 THEN jsonb_build_object(
            'purpose', 'organic',
            'focus', format('ما يحصل عليه المشتري في %s مقابل سعره، أمام مشاريع قريبة تبدأ بسعر أقل: الموقع والمساحات والتشطيب وما يشمله السعر.', r.our_name),
            'writer_note', format('رصدنا مشروع %s لشركة %s يبدأ من %s، ومشروعنا يبدأ من %s. لا نذكر المنافس بالاسم ولا نعد بخصم أو سعر لم يُعتمد.',
                                  r.cp_name, r.c_name, app_private.mkt_market_money(r.price_from), app_private.mkt_market_money(r.our_from)))
          ELSE jsonb_build_object(
            'name', format('ميزة السعر: %s', r.our_name),
            'objective', 'leads',
            'audience', 'المهتمون بالحي والأحياء المجاورة',
            'note', format('سعر %s يبدأ من %s، وأقرب مشروع منافس (%s لشركة %s) يبدأ من %s. حملة تعرض السعر كما هو معتمد، دون مقارنة بالاسم.',
                           r.our_name, app_private.mkt_market_money(r.our_from), r.cp_name, r.c_name, app_private.mkt_market_money(r.price_from)))
        END,
        format('gap:%s:%s:%s', r.id, r.our_id, CASE WHEN r.gap < 0 THEN 'below' ELSE 'above' END),
        format('gap:%s:%s:%s', r.project_id, r.our_id, CASE WHEN r.gap < 0 THEN 'below' ELSE 'above' END))
      ON CONFLICT (mkt_client_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;
      GET DIAGNOSTICS n = ROW_COUNT; made := made + n;
    END LOOP;

    -- A competitor changed a project's price.
    FOR r IN
      WITH ranked AS (
        SELECT o.*, row_number() OVER (PARTITION BY o.project_id ORDER BY o.observed_on DESC, o.created_at DESC) AS rn
          FROM public.app_mkt_market_observations o
          JOIN public.app_mkt_competitors c ON c.id = o.competitor_id AND c.mkt_client_id = cid AND c.archived_at IS NULL
         WHERE o.removed_at IS NULL AND o.project_id IS NOT NULL AND o.price_from IS NOT NULL)
      SELECT a.id, a.competitor_id, a.project_id, a.price_from AS new_from, b.price_from AS old_from, a.observed_on,
             b.observed_on AS old_on, cp.name AS cp_name, coalesce(c.name_ar, c.name_en) AS c_name,
             cp.our_project_ids[1] AS our_id,
             round((a.price_from - b.price_from) / b.price_from * 100, 1) AS pct
        FROM ranked a
        JOIN ranked b ON b.project_id = a.project_id AND b.rn = 2
        JOIN public.app_mkt_competitor_projects cp ON cp.id = a.project_id AND cp.archived_at IS NULL
        JOIN public.app_mkt_competitors c ON c.id = a.competitor_id
       WHERE a.rn = 1 AND a.observed_on >= current_date - s.recent_days
         AND abs(a.price_from - b.price_from) / b.price_from * 100 >= s.price_change_pct
         -- The same price seen again is no change; a new price is, once the last card on this project is settled.
         AND a.price_from <> b.price_from
         AND app_private.mkt_market_new(cid, format('change:%s:%s', a.project_id, a.price_from), s.recent_days)
    LOOP
      INSERT INTO public.app_mkt_opportunities(mkt_client_id, kind, action, facts, project_id, competitor_id, observation_ids, proposal, dedupe_key, topic)
      VALUES (cid, 'price_change', 'plan',
        jsonb_build_object('competitor', r.c_name, 'competitor_project', r.cp_name, 'old_from', r.old_from, 'new_from', r.new_from,
                           'change_pct', r.pct, 'old_on', r.old_on, 'seen_on', r.observed_on),
        r.our_id, r.competitor_id, ARRAY[r.id],
        jsonb_build_object('change', format('غيّرت شركة %s سعر مشروع %s من %s إلى %s (%s%%). راجع رسائل الخطة وميزانيتها للمشاريع التي تنافسه، ولا تُغيَّر أسعارنا إلا بقرار من الإدارة.',
                                            r.c_name, r.cp_name, app_private.mkt_market_money(r.old_from), app_private.mkt_market_money(r.new_from),
                                            to_char(r.pct, 'FMS990.0'))),
        format('change:%s', r.id), format('change:%s:%s', r.project_id, r.new_from))
      ON CONFLICT (mkt_client_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;
      GET DIAGNOSTICS n = ROW_COUNT; made := made + n;
    END LOOP;

    -- A launch or an offer seen lately.
    FOR r IN
      SELECT o.id, o.kind, o.competitor_id, o.project_id, o.offer, o.observed_on, cp.name AS cp_name, coalesce(c.name_ar, c.name_en) AS c_name,
             coalesce(cp.our_project_ids[1], (SELECT ours.id FROM app_private.mkt_market_our_projects(ARRAY[cid]) ours
                                               WHERE cp.district IS NOT NULL AND lower(ours.district) = lower(btrim(cp.district))
                                               ORDER BY ours.name LIMIT 1)) AS our_id,
             cp.district, cp.city
        FROM public.app_mkt_market_observations o
        JOIN public.app_mkt_competitors c ON c.id = o.competitor_id AND c.mkt_client_id = cid AND c.archived_at IS NULL
        LEFT JOIN public.app_mkt_competitor_projects cp ON cp.id = o.project_id
       WHERE o.removed_at IS NULL AND o.kind IN ('launch', 'offer') AND o.observed_on >= current_date - s.recent_days
         -- Two people recording the same launch or offer make one card.
         AND app_private.mkt_market_new(cid, format('%s:%s:%s:%s', o.kind, o.competitor_id, coalesce(o.project_id::text, '-'),
                                                    md5(lower(btrim(coalesce(o.offer, ''))))), s.recent_days)
    LOOP
      INSERT INTO public.app_mkt_opportunities(mkt_client_id, kind, action, facts, project_id, competitor_id, observation_ids, proposal, dedupe_key, topic)
      VALUES (cid,
        CASE r.kind WHEN 'launch' THEN 'competitor_launch' ELSE 'competitor_offer' END,
        CASE r.kind WHEN 'launch' THEN 'campaign' ELSE 'content' END,
        jsonb_build_object('competitor', r.c_name, 'competitor_project', r.cp_name, 'offer', r.offer, 'district', r.district,
                           'city', r.city, 'seen_on', r.observed_on),
        r.our_id, r.competitor_id, ARRAY[r.id],
        CASE r.kind WHEN 'launch' THEN jsonb_build_object(
            'name', format('حملة تزامنًا مع إطلاق %s', coalesce(r.cp_name, r.c_name)),
            'objective', 'leads',
            'audience', coalesce(format('المهتمون بحي %s', r.district), 'المهتمون بالمنطقة نفسها'),
            'note', format('أطلقت شركة %s %s في %s. حملة قصيرة تذكّر المهتمين بمشروعنا في الفترة نفسها، بلا مقارنة بالاسم.',
                           r.c_name, coalesce('مشروع ' || r.cp_name, 'مشروعًا جديدًا'), coalesce(r.district, r.city, 'المنطقة')))
          ELSE jsonb_build_object(
            'purpose', 'organic',
            'focus', 'محتوى يرد على عرض منافس قريب بما يميز مشروعنا فعلًا، من غير أن نعد بعرض لم تعتمده الإدارة.',
            'writer_note', format('عرض شركة %s%s: %s', r.c_name, coalesce(' في مشروع ' || r.cp_name, ''), r.offer))
        END,
        format('%s:%s', r.kind, r.id),
        format('%s:%s:%s:%s', r.kind, r.competitor_id, coalesce(r.project_id::text, '-'), md5(lower(btrim(coalesce(r.offer, ''))))))
      ON CONFLICT (mkt_client_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;
      GET DIAGNOSTICS n = ROW_COUNT; made := made + n;
    END LOOP;

    -- A competitor that advertised and went quiet: none of its ads seen for quiet_days, after one within 120 days.
    FOR r IN
      SELECT c.id AS competitor_id, coalesce(c.name_ar, c.name_en) AS c_name,
             max(coalesce(o.ad_last_seen, o.observed_on)) AS last_ad, (array_agg(o.id ORDER BY coalesce(o.ad_last_seen, o.observed_on) DESC))[1] AS last_id
        FROM public.app_mkt_competitors c
        JOIN public.app_mkt_market_observations o ON o.competitor_id = c.id AND o.removed_at IS NULL AND o.kind = 'ad'
       WHERE c.mkt_client_id = cid AND c.archived_at IS NULL
       GROUP BY c.id
      HAVING max(coalesce(o.ad_last_seen, o.observed_on)) < current_date - s.quiet_days
         AND max(coalesce(o.ad_last_seen, o.observed_on)) >= current_date - 120
         AND app_private.mkt_market_new(cid, format('quiet:%s', c.id), s.recent_days)
    LOOP
      INSERT INTO public.app_mkt_opportunities(mkt_client_id, kind, action, facts, competitor_id, observation_ids, proposal, dedupe_key, topic)
      VALUES (cid, 'competitor_quiet', 'campaign',
        jsonb_build_object('competitor', r.c_name, 'last_ad_on', r.last_ad, 'days', current_date - r.last_ad),
        r.competitor_id, ARRAY[r.last_id],
        jsonb_build_object('name', format('زيادة الظهور بعد توقف إعلانات %s', r.c_name), 'objective', 'leads',
          'audience', 'المهتمون الذين كانوا يرون إعلانات المنافس',
          'note', format('لم نرَ إعلانًا لشركة %s منذ %s %s. قد تكون المنافسة على الإعلان أخف الآن، وتُعتمد ميزانية الحملة كالمعتاد.',
                         r.c_name, current_date - r.last_ad,
                         CASE WHEN current_date - r.last_ad BETWEEN 3 AND 10 THEN 'أيام' ELSE 'يومًا' END)),
        format('quiet:%s:%s', r.competitor_id, r.last_ad), format('quiet:%s', r.competitor_id))
      ON CONFLICT (mkt_client_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;
      GET DIAGNOSTICS n = ROW_COUNT; made := made + n;
    END LOOP;

    -- Each new card goes to the agent's log on «الرئيسية» (app_mkt_agent_log, docs/marketing/home.md) once that log exists.
    IF to_regclass('public.app_mkt_agent_log') IS NOT NULL THEN
      FOR r IN SELECT x.id, x.kind, x.project_id, x.facts FROM public.app_mkt_opportunities x
                WHERE x.mkt_client_id = cid AND x.origin = 'agent' AND x.created_at = now() LOOP
        -- The log is a record of the card, never a reason to lose it or the observation that led to it.
        BEGIN
        PERFORM public.app_mkt_agent_note(jsonb_build_object('client_id', cid, 'area', 'market', 'outcome', 'proposed',
          'summary_ar', left(format('فرصة من السوق: %s', coalesce(r.facts->>'competitor', 'منافس')), 300),
          'summary_en', left(format('Market opportunity: %s', coalesce(r.facts->>'competitor', 'a competitor')), 300),
          'reason_ar', CASE r.kind WHEN 'competitor_cheaper' THEN 'مشروع منافس يبدأ بسعر أقل من مشروعنا.'
                                   WHEN 'we_are_cheaper' THEN 'مشروعنا يبدأ بسعر أقل من مشروع منافس.'
                                   WHEN 'price_change' THEN 'غيّر أحد المنافسين سعر مشروعه.'
                                   WHEN 'competitor_launch' THEN 'أطلق أحد المنافسين مشروعًا جديدًا.'
                                   WHEN 'competitor_offer' THEN 'أعلن أحد المنافسين عن عرض.'
                                   ELSE 'توقفت إعلانات أحد المنافسين.' END,
          'reason_en', CASE r.kind WHEN 'competitor_cheaper' THEN 'A competing project starts below ours.'
                                   WHEN 'we_are_cheaper' THEN 'Our project starts below a competing one.'
                                   WHEN 'price_change' THEN 'A competitor changed a project''s price.'
                                   WHEN 'competitor_launch' THEN 'A competitor launched a project.'
                                   WHEN 'competitor_offer' THEN 'A competitor announced an offer.'
                                   ELSE 'A competitor stopped advertising.' END,
          'subject', 'market_opportunity', 'subject_id', r.id, 'project_id', r.project_id,
          'link', '/m/market/opportunities#' || r.id));
        EXCEPTION WHEN OTHERS THEN
          RAISE WARNING 'market agent log skipped for %: %', r.id, SQLERRM;
        END;
      END LOOP;
    END IF;

    INSERT INTO public.app_mkt_market_settings(client_id, scanned_at) VALUES (cid, now())
    ON CONFLICT (client_id) DO UPDATE SET scanned_at = now();
  END LOOP;
  RETURN made;
END $$;

-- An observation's competitor's client is looked at again as soon as it is recorded.
CREATE FUNCTION app_private.mkt_market_observation_scan() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.mkt_market_scan(ARRAY(SELECT DISTINCT c.mkt_client_id FROM new_rows n JOIN public.app_mkt_competitors c ON c.id = n.competitor_id));
  RETURN NULL;
END $$;
CREATE TRIGGER zz_market_scan AFTER INSERT ON public.app_mkt_market_observations
  REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION app_private.mkt_market_observation_scan();

-- ---------------------------------------------------------------- reading
-- The plans a plan change may land on: current and coming plans of «الخطط» (app_mkt_plans), once that section exists.
-- A monthly plan has no name of its own: its month names it.
CREATE FUNCTION app_private.mkt_market_plan_options(p_clients uuid[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE out jsonb;
BEGIN
  IF to_regclass('public.app_mkt_plans') IS NULL THEN RETURN '[]'::jsonb; END IF;
  EXECUTE $q$SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', coalesce(p.name, to_char(p.month, 'YYYY-MM')), 'kind', p.kind,
                                 'starts_on', p.starts_on, 'ends_on', p.ends_on, 'client_id', p.mkt_client_id) ORDER BY p.starts_on DESC), '[]'::jsonb)
               FROM public.app_mkt_plans p
              WHERE p.mkt_client_id = ANY ($1) AND p.archived_at IS NULL AND p.ends_on >= current_date - 31$q$
    INTO out USING p_clients;
  RETURN out;
END $$;

CREATE FUNCTION app_private.mkt_market_can() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object(
    'competitors_view', app_private.has('marketing', 'market_watch.competitors_view'),
    'competitors_manage', app_private.has('marketing', 'market_watch.competitors_manage'),
    'observations_add', app_private.has('marketing', 'market_watch.observations_add'),
    'opportunities_view', app_private.has('marketing', 'market_watch.opportunities_view'),
    'opportunities_add', app_private.has('marketing', 'market_watch.opportunities_add'),
    'opportunities_decide', app_private.has('marketing', 'market_watch.opportunities_decide'),
    'settings', app_private.has('marketing', 'market_watch.settings'),
    'indicators_view', app_private.has('marketing', 'market_watch.indicators_view'),
    'indicators_add', app_private.has('marketing', 'market_watch.indicators_add'),
    'make_content', app_private.has('marketing', 'studio.make'),
    'make_campaign', app_private.has('marketing', 'campaigns.manage'),
    -- A plan change lands on a plan of «الخطط» (app_mkt_plans, with its key plans.manage, docs/marketing/plans.md).
    'change_plan', app_private.has('marketing', 'plans.manage'),
    'plans_ready', to_regclass('public.app_mkt_plans') IS NOT NULL)
$$;

CREATE FUNCTION app_private.mkt_market_competitor_json(c public.app_mkt_competitors) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', c.id, 'client_id', c.mkt_client_id, 'name_ar', c.name_ar, 'name_en', c.name_en, 'kind', c.kind,
    'website', c.website, 'accounts', c.accounts, 'cities', to_jsonb(c.cities), 'licence', c.licence, 'note', c.note,
    'archived_at', c.archived_at, 'created_at', c.created_at,
    'projects', (SELECT count(*) FROM public.app_mkt_competitor_projects p WHERE p.competitor_id = c.id AND p.archived_at IS NULL),
    'observations_30', (SELECT count(*) FROM public.app_mkt_market_observations o WHERE o.competitor_id = c.id AND o.removed_at IS NULL
                          AND o.observed_on >= current_date - 30),
    'last_seen_on', (SELECT max(o.observed_on) FROM public.app_mkt_market_observations o WHERE o.competitor_id = c.id AND o.removed_at IS NULL),
    'price_from', (SELECT min(x.price_from) FROM (SELECT DISTINCT ON (o.project_id) o.price_from FROM public.app_mkt_market_observations o
                     WHERE o.competitor_id = c.id AND o.removed_at IS NULL AND o.price_from IS NOT NULL AND o.project_id IS NOT NULL
                     ORDER BY o.project_id, o.observed_on DESC, o.created_at DESC) x),
    'ads_30', (SELECT count(*) FROM public.app_mkt_market_observations o WHERE o.competitor_id = c.id AND o.removed_at IS NULL AND o.kind = 'ad'
                 AND coalesce(o.ad_last_seen, o.observed_on) >= current_date - 30),
    'open_opportunities', CASE WHEN app_private.has('marketing', 'market_watch.opportunities_view') THEN
        (SELECT count(*) FROM public.app_mkt_opportunities x WHERE x.competitor_id = c.id AND x.status = 'open') END,
    -- Our projects it competes with, as the agent pairs them: linked, else in the same city and district.
    'competes_with', coalesce((SELECT jsonb_agg(DISTINCT ours.id)
        FROM public.app_mkt_competitor_projects p
        JOIN app_private.mkt_market_our_projects(ARRAY[c.mkt_client_id]) ours
          ON ours.id = ANY (p.our_project_ids)
          OR (cardinality(p.our_project_ids) = 0 AND ours.district IS NOT NULL AND p.district IS NOT NULL
              AND lower(ours.district) = lower(btrim(p.district))
              AND (ours.city IS NULL OR p.city IS NULL OR lower(ours.city) = lower(btrim(p.city))))
       WHERE p.competitor_id = c.id AND p.archived_at IS NULL), '[]'::jsonb))
$$;

-- «المنافسون»: the competitors of the chosen client (or every client the person sees) and the section's figures.
CREATE FUNCTION public.app_mkt_market_competitors(p_client uuid DEFAULT NULL, p_archived boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE cl uuid[];
BEGIN
  PERFORM app_private.mkt_require('market_watch.competitors_view');
  cl := app_private.mkt_market_clients(p_client);
  RETURN jsonb_build_object(
    'can', app_private.mkt_market_can(),
    'figures', jsonb_build_object(
      'competitors', (SELECT count(*) FROM public.app_mkt_competitors c WHERE c.mkt_client_id = ANY (cl) AND c.archived_at IS NULL),
      'observations_30', (SELECT count(*) FROM public.app_mkt_market_observations o JOIN public.app_mkt_competitors c ON c.id = o.competitor_id
                           WHERE c.mkt_client_id = ANY (cl) AND c.archived_at IS NULL AND o.removed_at IS NULL AND o.observed_on >= current_date - 30),
      'ads_30', (SELECT count(*) FROM public.app_mkt_market_observations o JOIN public.app_mkt_competitors c ON c.id = o.competitor_id
                  WHERE c.mkt_client_id = ANY (cl) AND c.archived_at IS NULL AND o.removed_at IS NULL AND o.kind = 'ad'
                    AND coalesce(o.ad_last_seen, o.observed_on) >= current_date - 30),
      'open_opportunities', CASE WHEN app_private.has('marketing', 'market_watch.opportunities_view') THEN
                     (SELECT count(*) FROM public.app_mkt_opportunities x WHERE x.mkt_client_id = ANY (cl) AND x.status = 'open') END,
      'archived', (SELECT count(*) FROM public.app_mkt_competitors c WHERE c.mkt_client_id = ANY (cl) AND c.archived_at IS NOT NULL)),
    'competitors', coalesce((SELECT jsonb_agg(app_private.mkt_market_competitor_json(c)
                               ORDER BY (SELECT max(o.observed_on) FROM public.app_mkt_market_observations o WHERE o.competitor_id = c.id AND o.removed_at IS NULL) DESC NULLS LAST,
                                        lower(coalesce(c.name_ar, c.name_en)))
                              FROM public.app_mkt_competitors c
                             WHERE c.mkt_client_id = ANY (cl) AND (c.archived_at IS NOT NULL) = coalesce(p_archived, false)), '[]'::jsonb),
    'our_project_options', coalesce((SELECT jsonb_agg(jsonb_build_object('id', ours.id, 'name', ours.name, 'client_id', ours.client_id) ORDER BY ours.name)
                                       FROM app_private.mkt_market_our_projects(cl) ours), '[]'::jsonb));
END $$;

-- One competitor's file: its projects with their latest price and our projects they compete with, everything seen
-- over time (newest first), and the open opportunities about it.
CREATE FUNCTION public.app_mkt_market_competitor_file(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE c public.app_mkt_competitors;
BEGIN
  PERFORM app_private.mkt_require('market_watch.competitors_view');
  c := app_private.mkt_market_competitor(p_id);
  RETURN app_private.mkt_market_competitor_json(c) || jsonb_build_object(
    'can', app_private.mkt_market_can(),
    'project_list', coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'city', p.city, 'district', p.district,
          'unit_types', to_jsonb(p.unit_types), 'stage', p.stage, 'licence', p.licence, 'url', p.url, 'note', p.note,
          'archived_at', p.archived_at,
          'our_projects', coalesce((SELECT jsonb_agg(jsonb_build_object('id', ours.id, 'name', ours.name) ORDER BY ours.name)
                                      FROM app_private.mkt_market_our_projects(ARRAY[c.mkt_client_id]) ours WHERE ours.id = ANY (p.our_project_ids)), '[]'::jsonb),
          'latest_price', (SELECT jsonb_build_object('price_from', o.price_from, 'price_to', o.price_to, 'price_per_metre', o.price_per_metre, 'observed_on', o.observed_on)
                             FROM public.app_mkt_market_observations o WHERE o.project_id = p.id AND o.removed_at IS NULL
                              AND (o.price_from IS NOT NULL OR o.price_to IS NOT NULL OR o.price_per_metre IS NOT NULL)
                            ORDER BY o.observed_on DESC, o.created_at DESC LIMIT 1),
          'district_price_per_metre', CASE WHEN app_private.has('marketing', 'market_watch.indicators_view') THEN
              (SELECT jsonb_build_object('value', i.value, 'period_end', i.period_end, 'source_key', i.source_key)
                 FROM public.app_mkt_market_indicators i
                WHERE i.removed_at IS NULL AND i.measure = 'sale_price_per_metre' AND p.district IS NOT NULL
                  AND lower(btrim(i.district)) = lower(btrim(p.district)) AND (p.city IS NULL OR lower(btrim(i.city)) = lower(btrim(p.city)))
                ORDER BY i.period_end DESC, i.created_at DESC LIMIT 1) END,
          'prices', coalesce((SELECT jsonb_agg(jsonb_build_object('observed_on', o.observed_on, 'price_from', o.price_from) ORDER BY o.observed_on, o.created_at)
                                FROM public.app_mkt_market_observations o WHERE o.project_id = p.id AND o.removed_at IS NULL AND o.price_from IS NOT NULL), '[]'::jsonb))
        ORDER BY p.archived_at IS NOT NULL, p.name)
      FROM public.app_mkt_competitor_projects p WHERE p.competitor_id = c.id), '[]'::jsonb),
    'observation_list', coalesce((SELECT jsonb_agg(jsonb_build_object('id', o.id, 'kind', o.kind, 'observed_on', o.observed_on, 'channel', o.channel,
          'project_id', o.project_id, 'project_name', p.name, 'price_from', o.price_from, 'price_to', o.price_to,
          'price_per_metre', o.price_per_metre, 'unit_type', o.unit_type, 'message', o.message, 'offer', o.offer,
          'ad_licence', o.ad_licence, 'ad_last_seen', o.ad_last_seen, 'source_key', o.source_key, 'source_url', o.source_url,
          'note', o.note, 'recorded_by', o.recorded_by, 'recorded_by_name_ar', u.name_ar, 'recorded_by_name_en', u.name_en,
          'created_at', o.created_at, 'mine', o.recorded_by = app_private.app_user_id())
        ORDER BY o.observed_on DESC, o.created_at DESC)
      FROM (SELECT * FROM public.app_mkt_market_observations x WHERE x.competitor_id = c.id AND x.removed_at IS NULL
             ORDER BY x.observed_on DESC, x.created_at DESC LIMIT 500) o
      LEFT JOIN public.app_mkt_competitor_projects p ON p.id = o.project_id
      LEFT JOIN public.users u ON u.id = o.recorded_by), '[]'::jsonb),
    'our_project_options', coalesce((SELECT jsonb_agg(jsonb_build_object('id', ours.id, 'name', ours.name, 'city', ours.city, 'district', ours.district) ORDER BY ours.name)
                                       FROM app_private.mkt_market_our_projects(ARRAY[c.mkt_client_id]) ours), '[]'::jsonb),
    'opportunities', CASE WHEN app_private.has('marketing', 'market_watch.opportunities_view') THEN
        coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind, 'action', x.action, 'facts', x.facts, 'title', x.title,
                    'created_at', x.created_at) ORDER BY x.created_at DESC)
                    FROM public.app_mkt_opportunities x WHERE x.competitor_id = c.id AND x.status = 'open'), '[]'::jsonb) END);
END $$;

-- «الفرص»: opportunities of the chosen client (or all the person sees), by status, with what each would make.
CREATE FUNCTION public.app_mkt_market_opportunities(p_client uuid DEFAULT NULL, p_status text DEFAULT 'open') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE cl uuid[];
BEGIN
  PERFORM app_private.mkt_require('market_watch.opportunities_view');
  cl := app_private.mkt_market_clients(p_client);
  IF p_status NOT IN ('open', 'done', 'dismissed') THEN
    RAISE EXCEPTION 'market_status: Choose open, done or dismissed' USING ERRCODE = 'WS422';
  END IF;
  RETURN jsonb_build_object(
    'can', app_private.mkt_market_can(),
    'counts', jsonb_build_object(
      'open', (SELECT count(*) FROM public.app_mkt_opportunities x WHERE x.mkt_client_id = ANY (cl) AND x.status = 'open'),
      'content', (SELECT count(*) FROM public.app_mkt_opportunities x WHERE x.mkt_client_id = ANY (cl) AND x.status = 'open' AND x.action = 'content'),
      'campaign', (SELECT count(*) FROM public.app_mkt_opportunities x WHERE x.mkt_client_id = ANY (cl) AND x.status = 'open' AND x.action = 'campaign'),
      'plan', (SELECT count(*) FROM public.app_mkt_opportunities x WHERE x.mkt_client_id = ANY (cl) AND x.status = 'open' AND x.action = 'plan'),
      'done', (SELECT count(*) FROM public.app_mkt_opportunities x WHERE x.mkt_client_id = ANY (cl) AND x.status = 'done'),
      'dismissed', (SELECT count(*) FROM public.app_mkt_opportunities x WHERE x.mkt_client_id = ANY (cl) AND x.status = 'dismissed')),
    'settings', CASE WHEN p_client IS NOT NULL OR cardinality(cl) = 1 THEN
        (SELECT jsonb_build_object('client_id', s.client_id, 'agent_on', s.agent_on, 'price_gap_pct', s.price_gap_pct,
                                   'price_change_pct', s.price_change_pct, 'quiet_days', s.quiet_days, 'recent_days', s.recent_days,
                                   'scanned_at', s.scanned_at)
           FROM (SELECT (app_private.mkt_market_settings_of(cl[1])).*) s) END,
    'opportunities', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'client_id', x.mkt_client_id, 'kind', x.kind, 'action', x.action,
          'facts', x.facts, 'title', x.title, 'why', x.why, 'project_id', x.project_id, 'project_name', ours.name,
          'competitor_id', x.competitor_id, 'competitor_name', coalesce(c.name_ar, c.name_en), 'proposal', x.proposal,
          'status', x.status, 'origin', x.origin, 'created_at', x.created_at, 'decided_at', x.decided_at,
          'decided_by_name_ar', u.name_ar, 'decided_by_name_en', u.name_en, 'decision_note', x.decision_note,
          'result_subject', x.result_subject, 'result_id', x.result_id)
        ORDER BY x.created_at DESC)
      FROM (SELECT * FROM public.app_mkt_opportunities y WHERE y.mkt_client_id = ANY (cl) AND y.status = p_status
             ORDER BY y.created_at DESC LIMIT 300) x
      LEFT JOIN public.app_mkt_competitors c ON c.id = x.competitor_id
      LEFT JOIN LATERAL (SELECT o.name FROM app_private.mkt_market_our_projects(ARRAY[x.mkt_client_id]) o WHERE o.id = x.project_id) ours ON true
      LEFT JOIN public.users u ON u.id = x.decided_by), '[]'::jsonb),
    'our_project_options', coalesce((SELECT jsonb_agg(jsonb_build_object('id', ours.id, 'name', ours.name, 'client_id', ours.client_id) ORDER BY ours.name)
                                       FROM app_private.mkt_market_our_projects(cl) ours), '[]'::jsonb),
    'competitor_options', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'name', coalesce(c.name_ar, c.name_en), 'client_id', c.mkt_client_id)
                                       ORDER BY lower(coalesce(c.name_ar, c.name_en)))
                                      FROM public.app_mkt_competitors c WHERE c.mkt_client_id = ANY (cl) AND c.archived_at IS NULL), '[]'::jsonb),
    'plan_options', app_private.mkt_market_plan_options(cl));
END $$;

CREATE FUNCTION public.app_mkt_market_sources() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  -- Whoever keeps a competitor's file or the district figures needs the list of sources to record anything.
  PERFORM app_private.mkt_require(NULL);
  IF NOT (app_private.has('marketing', 'market_watch.competitors_view') OR app_private.has('marketing', 'market_watch.indicators_view')) THEN
    RAISE EXCEPTION 'access_denied: market_watch.competitors_view or market_watch.indicators_view is needed' USING ERRCODE = 'WS403';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.sort) FROM public.app_mkt_market_sources s), '[]'::jsonb);
END $$;

-- ---------------------------------------------------------------- writing
CREATE FUNCTION app_private.mkt_market_text(p jsonb, p_key text, p_max integer) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE WHEN char_length(btrim(coalesce(p->>p_key, ''))) = 0 THEN NULL ELSE left(btrim(p->>p_key), p_max) END
$$;

CREATE FUNCTION app_private.mkt_market_texts(p jsonb, p_key text) RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT coalesce(array_agg(DISTINCT left(btrim(x), 80)) FILTER (WHERE btrim(x) <> ''), '{}')
    FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(p->p_key) = 'array' THEN p->p_key ELSE '[]'::jsonb END) x
$$;

CREATE FUNCTION app_private.mkt_market_link(p text) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog AS $$
DECLARE v text := btrim(coalesce(p, ''));
BEGIN
  IF v = '' THEN RETURN NULL; END IF;
  IF v !~* '^https?://' THEN v := 'https://' || v; END IF;
  IF v !~* '^https?://[^\s/]+\.[^\s]+$' OR char_length(v) > 500 THEN
    RAISE EXCEPTION 'market_link: Write a full web address, such as https://example.com' USING ERRCODE = 'WS422';
  END IF;
  RETURN v;
END $$;

-- Add a competitor (p.client_id, else the company itself) or change one.
CREATE FUNCTION public.app_mkt_market_competitor_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.mkt_require('market_watch.competitors_manage'); c public.app_mkt_competitors; cid uuid; v_accounts jsonb;
BEGIN
  IF app_private.mkt_market_text(p, 'name_ar', 120) IS NULL AND app_private.mkt_market_text(p, 'name_en', 120) IS NULL THEN
    RAISE EXCEPTION 'market_name: Write the competitor''s name' USING ERRCODE = 'WS422';
  END IF;
  IF coalesce(p->>'kind', 'developer') NOT IN ('developer', 'marketer', 'broker', 'other') THEN
    RAISE EXCEPTION 'market_kind: Choose what kind of company it is' USING ERRCODE = 'WS422';
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('platform', left(btrim(a->>'platform'), 30), 'url', app_private.mkt_market_link(a->>'url'))), '[]'::jsonb)
    INTO v_accounts
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p->'accounts') = 'array' THEN p->'accounts' ELSE '[]'::jsonb END) a
   WHERE coalesce(btrim(a->>'url'), '') <> '';
  IF p ? 'id' AND p->>'id' IS NOT NULL THEN
    c := app_private.mkt_market_competitor((p->>'id')::uuid);
    UPDATE public.app_mkt_competitors SET
      name_ar = app_private.mkt_market_text(p, 'name_ar', 120), name_en = app_private.mkt_market_text(p, 'name_en', 120),
      kind = coalesce(p->>'kind', 'developer'), website = app_private.mkt_market_link(p->>'website'), accounts = v_accounts,
      cities = app_private.mkt_market_texts(p, 'cities'), licence = app_private.mkt_market_text(p, 'licence', 40),
      note = app_private.mkt_market_text(p, 'note', 2000), updated_at = now()
    WHERE id = c.id RETURNING * INTO c;
  ELSE
    cid := coalesce((p->>'client_id')::uuid, app_private.mkt_default_client());
    PERFORM app_private.mkt_require_client(cid);
    INSERT INTO public.app_mkt_competitors(mkt_client_id, name_ar, name_en, kind, website, accounts, cities, licence, note, created_by)
    VALUES (cid, app_private.mkt_market_text(p, 'name_ar', 120), app_private.mkt_market_text(p, 'name_en', 120),
            coalesce(p->>'kind', 'developer'), app_private.mkt_market_link(p->>'website'), v_accounts,
            app_private.mkt_market_texts(p, 'cities'), app_private.mkt_market_text(p, 'licence', 40),
            app_private.mkt_market_text(p, 'note', 2000), me)
    RETURNING * INTO c;
  END IF;
  RETURN app_private.mkt_market_competitor_json(c);
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'market_competitor_exists: This client already watches a competitor by that name' USING ERRCODE = 'WS409';
END $$;

-- Archive or bring back a competitor (undoable: nothing is deleted).
CREATE FUNCTION public.app_mkt_market_competitor_archive(p_id uuid, p_archived boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE c public.app_mkt_competitors;
BEGIN
  PERFORM app_private.mkt_require('market_watch.competitors_manage');
  c := app_private.mkt_market_competitor(p_id);
  UPDATE public.app_mkt_competitors SET archived_at = CASE WHEN p_archived THEN coalesce(archived_at, now()) END, updated_at = now()
   WHERE id = c.id RETURNING * INTO c;
  RETURN app_private.mkt_market_competitor_json(c);
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'market_competitor_exists: This client already watches a competitor by that name' USING ERRCODE = 'WS409';
END $$;

-- Add or change a competitor's project; our projects it competes with must be the competitor's client's.
CREATE FUNCTION public.app_mkt_market_project_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE c public.app_mkt_competitors; pr public.app_mkt_competitor_projects; ours uuid[]; v_stage text := nullif(p->>'stage', '');
BEGIN
  PERFORM app_private.mkt_require('market_watch.competitors_manage');
  IF app_private.mkt_market_text(p, 'name', 120) IS NULL THEN
    RAISE EXCEPTION 'market_project_name: Write the project''s name' USING ERRCODE = 'WS422';
  END IF;
  IF v_stage IS NOT NULL AND v_stage NOT IN ('off_plan', 'building', 'ready', 'sold_out') THEN
    RAISE EXCEPTION 'market_stage: Choose the project''s stage' USING ERRCODE = 'WS422';
  END IF;
  IF p ? 'id' AND p->>'id' IS NOT NULL THEN
    SELECT * INTO pr FROM public.app_mkt_competitor_projects WHERE id = (p->>'id')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'market_project_missing: No such project' USING ERRCODE = 'WS404'; END IF;
    c := app_private.mkt_market_competitor(pr.competitor_id);
  ELSE
    c := app_private.mkt_market_competitor((p->>'competitor_id')::uuid);
  END IF;
  SELECT coalesce(array_agg(DISTINCT x::uuid), '{}') INTO ours
    FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(p->'our_project_ids') = 'array' THEN p->'our_project_ids' ELSE '[]'::jsonb END) x;
  IF EXISTS (SELECT 1 FROM unnest(ours) o WHERE NOT EXISTS (SELECT 1 FROM app_private.mkt_market_our_projects(ARRAY[c.mkt_client_id]) q WHERE q.id = o)) THEN
    RAISE EXCEPTION 'mkt_client_mixed: Compare only with this client''s own projects' USING ERRCODE = 'WS409';
  END IF;
  IF pr.id IS NULL THEN
    INSERT INTO public.app_mkt_competitor_projects(competitor_id, name, city, district, unit_types, stage, licence, url, our_project_ids, note)
    VALUES (c.id, app_private.mkt_market_text(p, 'name', 120), app_private.mkt_market_text(p, 'city', 80), app_private.mkt_market_text(p, 'district', 80),
            app_private.mkt_market_texts(p, 'unit_types'), v_stage, app_private.mkt_market_text(p, 'licence', 40),
            app_private.mkt_market_link(p->>'url'), ours, app_private.mkt_market_text(p, 'note', 2000))
    RETURNING * INTO pr;
  ELSE
    UPDATE public.app_mkt_competitor_projects SET name = app_private.mkt_market_text(p, 'name', 120),
      city = app_private.mkt_market_text(p, 'city', 80), district = app_private.mkt_market_text(p, 'district', 80),
      unit_types = app_private.mkt_market_texts(p, 'unit_types'), stage = v_stage, licence = app_private.mkt_market_text(p, 'licence', 40),
      url = app_private.mkt_market_link(p->>'url'), our_project_ids = ours, note = app_private.mkt_market_text(p, 'note', 2000),
      archived_at = CASE WHEN (p->>'archived')::boolean IS TRUE THEN coalesce(archived_at, now())
                         WHEN (p->>'archived')::boolean IS FALSE THEN NULL ELSE archived_at END,
      updated_at = now()
    WHERE id = pr.id RETURNING * INTO pr;
  END IF;
  UPDATE public.app_mkt_competitors SET updated_at = now() WHERE id = c.id;
  RETURN to_jsonb(pr);
END $$;

-- Record what was seen. Every observation names its source; one that came from a web page carries its link.
CREATE FUNCTION public.app_mkt_market_observation_add(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.mkt_require('market_watch.observations_add'); c public.app_mkt_competitors; o public.app_mkt_market_observations;
  src public.app_mkt_market_sources; kind text := p->>'kind'; seen date; pid uuid := nullif(p->>'project_id', '')::uuid;
BEGIN
  c := app_private.mkt_market_competitor((p->>'competitor_id')::uuid);
  IF c.archived_at IS NOT NULL THEN RAISE EXCEPTION 'market_archived: Bring the competitor back before recording' USING ERRCODE = 'WS409'; END IF;
  IF kind IS NULL OR kind NOT IN ('price', 'message', 'ad', 'offer', 'launch', 'other') THEN
    RAISE EXCEPTION 'market_observation_kind: Choose what you saw' USING ERRCODE = 'WS422';
  END IF;
  SELECT * INTO src FROM public.app_mkt_market_sources WHERE key = p->>'source_key';
  IF NOT FOUND OR NOT src.in_use THEN RAISE EXCEPTION 'market_source: Choose where you saw it' USING ERRCODE = 'WS422'; END IF;
  seen := coalesce(nullif(p->>'observed_on', '')::date, current_date);
  IF seen > current_date THEN RAISE EXCEPTION 'market_future: The day seen cannot be in the future' USING ERRCODE = 'WS422'; END IF;
  IF src.key NOT IN ('field_visit') AND app_private.mkt_market_link(p->>'source_url') IS NULL THEN
    RAISE EXCEPTION 'market_source_link: Add the link to where you saw it' USING ERRCODE = 'WS422';
  END IF;
  IF pid IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.app_mkt_competitor_projects x WHERE x.id = pid AND x.competitor_id = c.id) THEN
    RAISE EXCEPTION 'market_project_other: That project is another competitor''s' USING ERRCODE = 'WS409';
  END IF;
  INSERT INTO public.app_mkt_market_observations(competitor_id, project_id, kind, observed_on, channel, price_from, price_to, price_per_metre,
      unit_type, message, offer, ad_licence, ad_last_seen, source_key, source_url, note, recorded_by)
  VALUES (c.id, pid, kind, seen, nullif(p->>'channel', ''),
      nullif(p->>'price_from', '')::numeric, nullif(p->>'price_to', '')::numeric, nullif(p->>'price_per_metre', '')::numeric,
      app_private.mkt_market_text(p, 'unit_type', 60), app_private.mkt_market_text(p, 'message', 2000), app_private.mkt_market_text(p, 'offer', 1000),
      app_private.mkt_market_text(p, 'ad_licence', 40), nullif(p->>'ad_last_seen', '')::date, src.key, app_private.mkt_market_link(p->>'source_url'),
      app_private.mkt_market_text(p, 'note', 2000), me)
  RETURNING * INTO o;
  UPDATE public.app_mkt_competitors SET updated_at = now() WHERE id = c.id;
  RETURN to_jsonb(o);
EXCEPTION
  WHEN check_violation THEN
    RAISE EXCEPTION 'market_observation_incomplete: Fill in what you saw: a price for a price, the words for a message or an ad, the offer for an offer' USING ERRCODE = 'WS422';
  WHEN invalid_text_representation OR datetime_field_overflow OR invalid_datetime_format THEN
    RAISE EXCEPTION 'market_observation_value: A number or a date is not written right' USING ERRCODE = 'WS422';
END $$;

-- Remove an observation or bring it back (undoable). Whoever recorded it may; otherwise competitors_manage.
CREATE FUNCTION public.app_mkt_market_observation_remove(p_id uuid, p_removed boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.mkt_require(NULL); o public.app_mkt_market_observations;
BEGIN
  SELECT * INTO o FROM public.app_mkt_market_observations WHERE id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'market_observation_missing: No such observation' USING ERRCODE = 'WS404'; END IF;
  PERFORM app_private.mkt_market_competitor(o.competitor_id);
  IF NOT (app_private.has('marketing', 'market_watch.competitors_manage')
          OR (o.recorded_by = me AND app_private.has('marketing', 'market_watch.observations_add'))) THEN
    RAISE EXCEPTION 'access_denied: market_watch.competitors_manage is needed' USING ERRCODE = 'WS403';
  END IF;
  UPDATE public.app_mkt_market_observations SET removed_at = CASE WHEN p_removed THEN coalesce(removed_at, now()) END
   WHERE id = o.id RETURNING * INTO o;
  RETURN to_jsonb(o);
END $$;

-- An opportunity a person saw.
CREATE FUNCTION public.app_mkt_market_opportunity_add(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.mkt_require('market_watch.opportunities_add'); x public.app_mkt_opportunities; cid uuid;
  act text := p->>'action'; comp public.app_mkt_competitors; proposal jsonb;
BEGIN
  IF app_private.mkt_market_text(p, 'title', 160) IS NULL THEN
    RAISE EXCEPTION 'market_title: Say what the opportunity is' USING ERRCODE = 'WS422';
  END IF;
  IF act IS NULL OR act NOT IN ('content', 'campaign', 'plan') THEN
    RAISE EXCEPTION 'market_action: Choose what it should become' USING ERRCODE = 'WS422';
  END IF;
  cid := coalesce((p->>'client_id')::uuid, app_private.mkt_default_client());
  IF nullif(p->>'competitor_id', '') IS NOT NULL THEN
    comp := app_private.mkt_market_competitor((p->>'competitor_id')::uuid);
    cid := comp.mkt_client_id;
  END IF;
  PERFORM app_private.mkt_require_client(cid);
  proposal := CASE act
    WHEN 'content' THEN jsonb_build_object('purpose', 'organic', 'focus', app_private.mkt_market_text(p, 'title', 160), 'writer_note', app_private.mkt_market_text(p, 'why', 600))
    WHEN 'campaign' THEN jsonb_build_object('name', app_private.mkt_market_text(p, 'title', 120), 'objective', 'leads', 'note', app_private.mkt_market_text(p, 'why', 2000))
    ELSE jsonb_build_object('change', coalesce(app_private.mkt_market_text(p, 'why', 2000), app_private.mkt_market_text(p, 'title', 160))) END;
  INSERT INTO public.app_mkt_opportunities(mkt_client_id, kind, action, title, why, project_id, competitor_id, proposal, origin, created_by)
  VALUES (cid, 'manual', act, app_private.mkt_market_text(p, 'title', 160), app_private.mkt_market_text(p, 'why', 2000),
          nullif(p->>'project_id', '')::uuid, comp.id, jsonb_strip_nulls(proposal), 'person', me)
  RETURNING * INTO x;
  RETURN to_jsonb(x);
END $$;

-- Close an opportunity without acting on it, or open it again.
CREATE FUNCTION public.app_mkt_market_opportunity_dismiss(p_id uuid, p_dismissed boolean, p_note text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.mkt_require(NULL); x public.app_mkt_opportunities;
BEGIN
  IF NOT (app_private.has('marketing', 'market_watch.opportunities_add') OR app_private.has('marketing', 'market_watch.opportunities_decide')) THEN
    RAISE EXCEPTION 'access_denied: market_watch.opportunities_add is needed' USING ERRCODE = 'WS403';
  END IF;
  SELECT * INTO x FROM public.app_mkt_opportunities WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'market_opportunity_missing: No such opportunity' USING ERRCODE = 'WS404'; END IF;
  PERFORM app_private.mkt_require_client(x.mkt_client_id);
  IF p_dismissed AND x.status <> 'open' THEN RAISE EXCEPTION 'market_opportunity_closed: This opportunity is already closed' USING ERRCODE = 'WS409'; END IF;
  IF NOT p_dismissed AND x.status <> 'dismissed' THEN RAISE EXCEPTION 'market_opportunity_not_dismissed: Only a closed opportunity opens again' USING ERRCODE = 'WS409'; END IF;
  UPDATE public.app_mkt_opportunities SET status = CASE WHEN p_dismissed THEN 'dismissed' ELSE 'open' END,
    decided_by = CASE WHEN p_dismissed THEN me END, decided_at = CASE WHEN p_dismissed THEN now() END,
    decision_note = CASE WHEN p_dismissed THEN left(nullif(btrim(p_note), ''), 1000) END
   WHERE id = x.id RETURNING * INTO x;
  PERFORM app_private.mkt_audit('market_opportunity_' || CASE WHEN p_dismissed THEN 'dismissed' ELSE 'reopened' END, jsonb_build_object('id', x.id));
  RETURN to_jsonb(x);
END $$;

-- Approve an opportunity: it becomes a writer's request (in the writer, at its brief, for the person to finish and
-- send to writing), a draft campaign (status planning, no budget, nothing launched) or a plan change recorded against
-- a plan. The approver needs the permission of the thing made as well. p may carry an edited proposal, the project
-- (a writer's request needs one) and the plan.
CREATE FUNCTION public.app_mkt_market_opportunity_approve(p_id uuid, p jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.mkt_require('market_watch.opportunities_decide'); x public.app_mkt_opportunities;
  pr jsonb; project uuid; made uuid; plan_ref uuid; subject text;
BEGIN
  SELECT * INTO x FROM public.app_mkt_opportunities WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'market_opportunity_missing: No such opportunity' USING ERRCODE = 'WS404'; END IF;
  PERFORM app_private.mkt_require_client(x.mkt_client_id);
  IF x.status <> 'open' THEN RAISE EXCEPTION 'market_opportunity_closed: This opportunity is already closed' USING ERRCODE = 'WS409'; END IF;
  pr := x.proposal || CASE WHEN jsonb_typeof(p->'proposal') = 'object' THEN jsonb_strip_nulls(p->'proposal') ELSE '{}'::jsonb END;
  project := coalesce(nullif(p->>'project_id', '')::uuid, x.project_id);
  IF project IS NOT NULL AND NOT EXISTS (SELECT 1 FROM app_private.mkt_market_our_projects(ARRAY[x.mkt_client_id]) q WHERE q.id = project) THEN
    RAISE EXCEPTION 'mkt_client_mixed: Choose one of this client''s own projects' USING ERRCODE = 'WS409';
  END IF;

  IF x.action = 'content' THEN
    IF NOT app_private.has('marketing', 'studio.make') THEN
      RAISE EXCEPTION 'access_denied: studio.make is needed to make a content request' USING ERRCODE = 'WS403';
    END IF;
    IF project IS NULL THEN RAISE EXCEPTION 'market_project_needed: Choose the project the content is for' USING ERRCODE = 'WS422'; END IF;
    IF app_private.mkt_market_text(pr, 'focus', 600) IS NULL THEN RAISE EXCEPTION 'market_focus: Say what the content is about' USING ERRCODE = 'WS422'; END IF;
    INSERT INTO public.mos_writing_cards(mkt_client_id, project_id, purpose, brief, created_by_user_id)
    VALUES (x.mkt_client_id, project, CASE WHEN pr->>'purpose' = 'paid' THEN 'paid' ELSE 'organic' END,
            jsonb_build_object('goals', '[]'::jsonb, 'focus', app_private.mkt_market_text(pr, 'focus', 600), 'cta', app_private.mkt_market_text(pr, 'cta', 30),
                               'writer_note', app_private.mkt_market_text(pr, 'writer_note', 600),
                               'writing_profile_id', app_private.mkt_client_style(x.mkt_client_id, 'writing')),
            me)
    RETURNING id INTO made;
    subject := 'writing_card';
  ELSIF x.action = 'campaign' THEN
    IF NOT app_private.has('marketing', 'campaigns.manage') THEN
      RAISE EXCEPTION 'access_denied: campaigns.manage is needed to make a campaign' USING ERRCODE = 'WS403';
    END IF;
    IF app_private.mkt_market_text(pr, 'name', 120) IS NULL THEN RAISE EXCEPTION 'market_campaign_name: Name the campaign' USING ERRCODE = 'WS422'; END IF;
    INSERT INTO public.mos_campaigns(mkt_client_id, name, project_id, objective, status, kind, goal, audience, offer, note, created_by_user_id, workspace_id)
    VALUES (x.mkt_client_id, app_private.mkt_market_text(pr, 'name', 120), project, coalesce(app_private.mkt_market_text(pr, 'objective', 40), 'leads'),
            'planning', 'paid', app_private.mkt_market_text(pr, 'goal', 400), app_private.mkt_market_text(pr, 'audience', 400),
            app_private.mkt_market_text(pr, 'offer', 400), app_private.mkt_market_text(pr, 'note', 2000), me, app_private.workspace_of_kind('marketing'))
    RETURNING id INTO made;
    subject := 'campaign';
  ELSE
    -- The change is written on the chosen plan's history as a market suggestion, for whoever prepares the plan to act on
    -- (app_mkt_plan_changes, docs/marketing/plans.md); the plan itself and its budget are not changed here.
    IF to_regclass('public.app_mkt_plans') IS NULL THEN
      RAISE EXCEPTION 'market_plans_missing: Plans are not available yet' USING ERRCODE = 'WS409';
    END IF;
    IF NOT app_private.has('marketing', 'plans.manage') THEN
      RAISE EXCEPTION 'access_denied: plans.manage is needed to change a plan' USING ERRCODE = 'WS403';
    END IF;
    plan_ref := nullif(p->>'plan_id', '')::uuid;
    IF plan_ref IS NULL THEN RAISE EXCEPTION 'market_plan_needed: Choose the plan to change' USING ERRCODE = 'WS422'; END IF;
    IF app_private.mkt_market_text(pr, 'change', 2000) IS NULL THEN RAISE EXCEPTION 'market_change: Say what should change in the plan' USING ERRCODE = 'WS422'; END IF;
    BEGIN
    EXECUTE $q$INSERT INTO public.app_mkt_plan_changes(plan_id, version, kind, summary, reason, by_agent, by_user)
               SELECT p.id, p.version, 'market_suggestion', $2, $3, false, $4 FROM public.app_mkt_plans p
                WHERE p.id = $1 AND p.mkt_client_id = $5 AND p.archived_at IS NULL
               RETURNING plan_id$q$
      INTO made USING plan_ref, left(app_private.mkt_market_text(pr, 'change', 2000), 500),
                      left(coalesce(nullif(btrim(p->>'note'), ''), 'من فرصة رصدها قسم السوق'), 1000), me, x.mkt_client_id;
    EXCEPTION WHEN check_violation THEN
      -- A plans section that does not yet take suggestions from the market.
      RAISE EXCEPTION 'market_plans_missing: Plans do not take market suggestions yet' USING ERRCODE = 'WS409';
    END;
    IF made IS NULL THEN RAISE EXCEPTION 'mkt_client_mixed: Choose one of this client''s own plans' USING ERRCODE = 'WS409'; END IF;
    subject := 'plan';
  END IF;

  UPDATE public.app_mkt_opportunities SET status = 'done', proposal = pr, project_id = project, decided_by = me, decided_at = now(),
    decision_note = left(nullif(btrim(p->>'note'), ''), 1000), result_subject = subject, result_id = made
   WHERE id = x.id RETURNING * INTO x;
  PERFORM app_private.mkt_audit('market_opportunity_approved', jsonb_build_object('id', x.id, 'made', subject, 'made_id', made));
  RETURN to_jsonb(x);
END $$;

-- Ask the agent to look now. Reading the opportunities asks it too, at most hourly per client (p_force false).
CREATE FUNCTION public.app_mkt_market_scan(p_client uuid DEFAULT NULL, p_force boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE cl uuid[]; due uuid[];
BEGIN
  PERFORM app_private.mkt_require(CASE WHEN p_force THEN 'market_watch.opportunities_add' ELSE 'market_watch.opportunities_view' END);
  cl := app_private.mkt_market_clients(p_client);
  due := ARRAY(SELECT c FROM unnest(cl) c
                WHERE p_force OR coalesce((app_private.mkt_market_settings_of(c)).scanned_at, '-infinity') < now() - interval '1 hour');
  RETURN jsonb_build_object('looked', cardinality(due), 'found', app_private.mkt_market_scan(due));
END $$;

CREATE FUNCTION public.app_mkt_market_settings_save(p_client uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.mkt_require('market_watch.settings'); s public.app_mkt_market_settings;
BEGIN
  PERFORM app_private.mkt_require_client(p_client);
  s := app_private.mkt_market_settings_of(p_client);
  INSERT INTO public.app_mkt_market_settings(client_id, agent_on, price_gap_pct, price_change_pct, quiet_days, recent_days, scanned_at, updated_by, updated_at)
  VALUES (p_client, coalesce((p->>'agent_on')::boolean, s.agent_on), coalesce((p->>'price_gap_pct')::numeric, s.price_gap_pct),
          coalesce((p->>'price_change_pct')::numeric, s.price_change_pct), coalesce((p->>'quiet_days')::integer, s.quiet_days),
          coalesce((p->>'recent_days')::integer, s.recent_days), s.scanned_at, me, now())
  ON CONFLICT (client_id) DO UPDATE SET agent_on = EXCLUDED.agent_on, price_gap_pct = EXCLUDED.price_gap_pct,
    price_change_pct = EXCLUDED.price_change_pct, quiet_days = EXCLUDED.quiet_days, recent_days = EXCLUDED.recent_days,
    updated_by = me, updated_at = now()
  RETURNING * INTO s;
  PERFORM app_private.mkt_audit('market_settings', jsonb_build_object('client_id', p_client));
  RETURN to_jsonb(s);
EXCEPTION
  WHEN check_violation THEN
    RAISE EXCEPTION 'market_settings_range: Percentages are 1 to 90 and days 7 to 180' USING ERRCODE = 'WS422';
  WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'market_settings_value: Write a number' USING ERRCODE = 'WS422';
END $$;

-- ---------------------------------------------------------------- district figures
-- «مؤشرات الأحياء»: the latest figure of each measure per place, and every row of the chosen place.
CREATE FUNCTION public.app_mkt_market_indicators(p_city text DEFAULT NULL, p_district text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.mkt_require('market_watch.indicators_view');
  RETURN jsonb_build_object(
    'can', app_private.mkt_market_can(),
    'places', coalesce((SELECT jsonb_agg(x ORDER BY x->>'city', x->>'district' NULLS FIRST) FROM (
        SELECT jsonb_build_object('city', min(i.city), 'district', min(i.district),
          'latest', jsonb_object_agg(i.measure, jsonb_build_object('value', i.value, 'period_start', i.period_start, 'period_end', i.period_end,
                                                                     'property_type', i.property_type, 'source_key', i.source_key))) x
          FROM (SELECT DISTINCT ON (lower(btrim(city)), lower(btrim(coalesce(district, ''))), measure) *
                  FROM public.app_mkt_market_indicators WHERE removed_at IS NULL
                 ORDER BY lower(btrim(city)), lower(btrim(coalesce(district, ''))), measure, period_end DESC, created_at DESC) i
         GROUP BY lower(btrim(i.city)), lower(btrim(coalesce(i.district, '')))) q), '[]'::jsonb),
    'rows', CASE WHEN p_city IS NULL THEN '[]'::jsonb ELSE coalesce((SELECT jsonb_agg(jsonb_build_object('id', i.id, 'city', i.city, 'district', i.district,
          'property_type', i.property_type, 'measure', i.measure, 'value', i.value, 'period_start', i.period_start, 'period_end', i.period_end,
          'source_key', i.source_key, 'source_url', i.source_url, 'batch_id', i.batch_id, 'created_at', i.created_at,
          'mine', i.recorded_by = app_private.app_user_id()) ORDER BY i.period_end DESC, i.measure)
        FROM public.app_mkt_market_indicators i
       WHERE i.removed_at IS NULL AND lower(btrim(i.city)) = lower(btrim(p_city))
         AND lower(btrim(coalesce(i.district, ''))) = lower(btrim(coalesce(p_district, '')))), '[]'::jsonb) END);
END $$;

-- Enter one figure or a pasted file's rows, as they are: p_rows is [{city, district, property_type, measure, value,
-- period_start, period_end}]. All rows or none; the whole batch carries one source and one link.
CREATE FUNCTION public.app_mkt_market_indicators_add(p_rows jsonb, p_source_key text, p_source_url text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.mkt_require('market_watch.indicators_add'); src public.app_mkt_market_sources; batch uuid := gen_random_uuid(); n integer;
BEGIN
  SELECT * INTO src FROM public.app_mkt_market_sources WHERE key = p_source_key;
  IF NOT FOUND OR NOT src.in_use OR NOT ('indicator' = ANY (src.covers)) THEN
    RAISE EXCEPTION 'market_source: Choose where the figures come from' USING ERRCODE = 'WS422';
  END IF;
  IF jsonb_typeof(p_rows) IS DISTINCT FROM 'array' OR jsonb_array_length(p_rows) = 0 THEN
    RAISE EXCEPTION 'market_indicator_rows: Add at least one figure' USING ERRCODE = 'WS422';
  END IF;
  IF jsonb_array_length(p_rows) > 2000 THEN
    RAISE EXCEPTION 'market_indicator_many: Bring in at most 2,000 rows at a time' USING ERRCODE = 'WS422';
  END IF;
  IF src.access = 'manual' AND app_private.mkt_market_link(p_source_url) IS NULL THEN
    RAISE EXCEPTION 'market_source_link: Add the link to where you saw it' USING ERRCODE = 'WS422';
  END IF;
  INSERT INTO public.app_mkt_market_indicators(city, district, property_type, measure, value, period_start, period_end, source_key, source_url, batch_id, recorded_by)
  SELECT btrim(r->>'city'), nullif(btrim(r->>'district'), ''), nullif(btrim(r->>'property_type'), ''), r->>'measure',
         (r->>'value')::numeric, (r->>'period_start')::date, coalesce(nullif(r->>'period_end', '')::date, (r->>'period_start')::date),
         src.key, app_private.mkt_market_link(p_source_url), batch, me
    FROM jsonb_array_elements(p_rows) r;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN jsonb_build_object('batch_id', batch, 'added', n);
EXCEPTION
  WHEN check_violation OR not_null_violation THEN
    RAISE EXCEPTION 'market_indicator_incomplete: Each row needs a city, a measure, a value and its period' USING ERRCODE = 'WS422';
  WHEN invalid_text_representation OR datetime_field_overflow OR invalid_datetime_format THEN
    RAISE EXCEPTION 'market_observation_value: A number or a date is not written right' USING ERRCODE = 'WS422';
END $$;

-- Remove a figure, or a whole batch, or bring it back (undoable).
CREATE FUNCTION public.app_mkt_market_indicators_remove(p_id uuid, p_batch boolean, p_removed boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE n integer; b uuid;
BEGIN
  PERFORM app_private.mkt_require('market_watch.indicators_add');
  SELECT batch_id INTO b FROM public.app_mkt_market_indicators WHERE id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'market_indicator_missing: No such figure' USING ERRCODE = 'WS404'; END IF;
  UPDATE public.app_mkt_market_indicators SET removed_at = CASE WHEN p_removed THEN coalesce(removed_at, now()) END
   WHERE CASE WHEN p_batch AND b IS NOT NULL THEN batch_id = b ELSE id = p_id END;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN jsonb_build_object('changed', n);
END $$;

-- ---------------------------------------------------------------- grants
REVOKE ALL ON FUNCTION app_private.mkt_market_clients(uuid), app_private.mkt_market_competitor(uuid), app_private.mkt_market_number(text),
  app_private.mkt_market_our_projects(uuid[]), app_private.mkt_market_settings_of(uuid), app_private.mkt_market_money(numeric),
  app_private.mkt_market_scan(uuid[]), app_private.mkt_market_observation_scan(), app_private.mkt_market_can(),
  app_private.mkt_market_competitor_json(public.app_mkt_competitors), app_private.mkt_market_text(jsonb, text, integer),
  app_private.mkt_market_texts(jsonb, text), app_private.mkt_market_link(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_mkt_market_competitors(uuid, boolean), public.app_mkt_market_competitor_file(uuid),
  public.app_mkt_market_opportunities(uuid, text), public.app_mkt_market_sources(), public.app_mkt_market_competitor_save(jsonb),
  public.app_mkt_market_competitor_archive(uuid, boolean), public.app_mkt_market_project_save(jsonb), public.app_mkt_market_observation_add(jsonb),
  public.app_mkt_market_observation_remove(uuid, boolean), public.app_mkt_market_opportunity_add(jsonb),
  public.app_mkt_market_opportunity_dismiss(uuid, boolean, text), public.app_mkt_market_opportunity_approve(uuid, jsonb),
  public.app_mkt_market_scan(uuid, boolean), public.app_mkt_market_settings_save(uuid, jsonb),
  public.app_mkt_market_indicators(text, text), public.app_mkt_market_indicators_add(jsonb, text, text),
  public.app_mkt_market_indicators_remove(uuid, boolean, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_mkt_market_competitors(uuid, boolean), public.app_mkt_market_competitor_file(uuid),
  public.app_mkt_market_opportunities(uuid, text), public.app_mkt_market_sources(), public.app_mkt_market_competitor_save(jsonb),
  public.app_mkt_market_competitor_archive(uuid, boolean), public.app_mkt_market_project_save(jsonb), public.app_mkt_market_observation_add(jsonb),
  public.app_mkt_market_observation_remove(uuid, boolean), public.app_mkt_market_opportunity_add(jsonb),
  public.app_mkt_market_opportunity_dismiss(uuid, boolean, text), public.app_mkt_market_opportunity_approve(uuid, jsonb),
  public.app_mkt_market_scan(uuid, boolean), public.app_mkt_market_settings_save(uuid, jsonb),
  public.app_mkt_market_indicators(text, text), public.app_mkt_market_indicators_add(jsonb, text, text),
  public.app_mkt_market_indicators_remove(uuid, boolean, boolean) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

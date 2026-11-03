-- The company website (owner, 2026-11-02, after the Reterra study:
-- https://claude.ai/artifact/5watffLYmcQBf6RQBoLdq9). The owner asked for the whole plan
-- and for developers to run their own site from the app: this is that site's foundation.
--
-- Each company publishes its own public site from its own inventory, on its own domain.
-- Staff build it in the app (pages made of blocks, a design, menus, news, landing
-- pages), preview it, and publish it as a release; the site reads the published release
-- and the live units. Every request sent from the site lands in Sales.
--
-- This file: the workspace and its thirteen permissions, the site's public file bucket,
-- and the tables. 20261102900100 reads inventory and serves the site, 20261102900200 is
-- the Website workspace, 20261102900300 the owners' area.
--
-- * Workspace kind «الموقع الإلكتروني / Website». Its manager role holds every key and
--   its default role none. People who held the Technical website.manage through a role
--   become managers, so no one loses access.
-- * No grants on any table: reads and writes go through app_site_admin (signed in,
--   checked per permission) and app_site_public (service role only, called by /api/site).
-- * Files for the site live in the public bucket company-site under site/: photos (with
--   a small copy), PDFs and MP4 videos. company-public stays the company profile's.
--
-- Backward compatible: only additions, plus sales_intake accepting one more source
-- (20261102900100). Docs: docs/website.md. Checks: scripts/test-website-database.mjs.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- the workspace and its permissions
INSERT INTO public.app_workspace_kinds(kind, is_workspace, name_en, name_ar, icon, sort)
VALUES ('website', true, 'Website', 'الموقع الإلكتروني', 'globe', 35)
ON CONFLICT (kind) DO NOTHING;

INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
 ('website.view', 'website', false, false, 'Open the Website workspace and preview the site', 'فتح مساحة الموقع الإلكتروني ومعاينة الموقع', 1),
 ('website.content.edit', 'website', false, false, 'Edit the pages, project pages and photos of the site', 'تعديل صفحات الموقع وصفحات المشاريع والصور', 2),
 ('website.design.edit', 'website', false, false, 'Change the design and menus of the site', 'تغيير تصميم الموقع وقوائمه', 3),
 ('website.news.edit', 'website', false, false, 'Write and edit news articles', 'كتابة الأخبار وتعديلها', 4),
 ('website.campaigns.manage', 'website', false, false, 'Landing pages, QR codes and short links for campaigns', 'صفحات الحملات ورموز QR والروابط المختصرة', 5),
 ('website.publish', 'website', false, false, 'Publish, schedule and roll back changes, and put the site online or offline', 'نشر التعديلات وجدولتها والرجوع عنها، وتشغيل الموقع أو إيقافه', 6),
 ('website.settings.manage', 'website', false, false, 'Domain, tracking tags, consent notice, languages and old addresses', 'النطاق ووسوم التتبع وتنبيه الموافقة واللغات والعناوين القديمة', 7),
 ('website.booking.manage', 'website', false, false, 'Visit hours and reservation requests on the site', 'مواعيد الزيارات وطلبات الحجز في الموقع', 8),
 ('website.leads.view', 'website', true, false, 'See the requests sent from the site', 'عرض الطلبات المرسلة من الموقع', 9),
 ('website.leads.manage', 'website', false, false, 'Send a site request to Sales again or mark it as spam', 'إعادة إرسال طلب الموقع إلى المبيعات أو تعليمه كرسالة مزعجة', 10),
 ('website.analytics.view', 'website', false, false, 'See the site''s visitors and results', 'عرض زوار الموقع ونتائجه', 11),
 ('website.owners.manage', 'website', false, false, 'Switch the owners'' area on or off and choose what it shows', 'تشغيل منطقة الملاك واختيار ما تعرضه', 12),
 ('website.owners.requests', 'website', true, false, 'See and answer owners'' requests', 'عرض طلبات الملاك والرد عليها', 13)
ON CONFLICT (key) DO NOTHING;

-- The manager role was made with the kind, before these keys existed.
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT r.id, c.key, 'all' FROM public.app_workspace_roles r
  JOIN public.app_permission_catalog c ON c.workspace_kind = 'website'
 WHERE r.workspace_id = app_private.workspace_of_kind('website') AND r.key = 'manager'
ON CONFLICT DO NOTHING;

-- No one loses access: whoever managed the old website settings through a role
-- (Technical website.manage) manages the new workspace.
WITH holders AS (
  SELECT DISTINCT m.user_id FROM public.app_workspace_members m
    JOIN public.app_workspace_member_roles mr ON mr.member_id = m.id
    JOIN public.app_workspace_role_permissions rp ON rp.role_id = mr.role_id AND rp.permission_key = 'website.manage'
    JOIN public.users u ON u.id = m.user_id AND u.is_active
   WHERE m.status = 'active'
), added AS (
  INSERT INTO public.app_workspace_members(workspace_id, user_id, status)
  SELECT app_private.workspace_of_kind('website'), h.user_id, 'active' FROM holders h
  ON CONFLICT (workspace_id, user_id) DO UPDATE SET status = public.app_workspace_members.status
  RETURNING id
)
INSERT INTO public.app_workspace_member_roles(member_id, role_id)
SELECT a.id, r.id FROM added a
  JOIN public.app_workspace_roles r ON r.workspace_id = app_private.workspace_of_kind('website') AND r.key = 'manager'
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------- what a stored value may be
-- The same rules as src/lib/site/settings.ts and blocks.ts; the browser checks first,
-- these decide, and the public renderer cleans again before printing.
CREATE FUNCTION app_private.site_tags_valid(p jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_typeof(p) = 'object' AND NOT EXISTS (
    SELECT 1 FROM jsonb_each(p) e(k, v)
     WHERE jsonb_typeof(v) <> 'string' OR NOT ((v #>> '{}') = '' OR CASE k
       WHEN 'gtm' THEN (v #>> '{}') ~ '^GTM-[A-Z0-9]{4,12}$'
       WHEN 'ga4' THEN (v #>> '{}') ~ '^G-[A-Z0-9]{4,15}$'
       WHEN 'google_ads' THEN (v #>> '{}') ~ '^AW-[0-9]{6,15}$'
       WHEN 'google_ads_lead_label' THEN (v #>> '{}') ~ '^[A-Za-z0-9_-]{4,40}$'
       WHEN 'meta_pixel' THEN (v #>> '{}') ~ '^[0-9]{10,20}$'
       WHEN 'snap_pixel' THEN (v #>> '{}') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       WHEN 'tiktok_pixel' THEN (v #>> '{}') ~ '^[A-Z0-9]{10,30}$'
       WHEN 'x_pixel' THEN (v #>> '{}') ~ '^[a-z0-9]{4,12}$'
       WHEN 'x_lead_event' THEN (v #>> '{}') ~ '^tw-[a-z0-9]{4,12}-[a-z0-9]{4,12}$'
       WHEN 'clarity' THEN (v #>> '{}') ~ '^[a-z0-9]{6,15}$'
       ELSE false END))
$$;

CREATE FUNCTION app_private.site_domains_valid(p text[]) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT cardinality(p) <= 5
     AND cardinality(p) = (SELECT count(DISTINCT x) FROM unnest(p) x)
     AND NOT EXISTS (SELECT 1 FROM unnest(p) d
       WHERE char_length(d) NOT BETWEEN 4 AND 253 OR d !~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$')
$$;

-- A file of the site: a photo (and its small copy), a PDF or an MP4, under site/ in company-site.
CREATE FUNCTION app_private.site_file_valid(p text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT p ~ '^site/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|webp)$'
      OR p ~ '^site/doc/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.pdf$'
      OR p ~ '^site/vid/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.mp4$'
$$;

CREATE FUNCTION app_private.site_images_valid(p text[]) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT cardinality(p) <= 40 AND NOT EXISTS (SELECT 1 FROM unnest(p) x
    WHERE x !~ '^site/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|webp)$')
$$;

-- "HH:MM" from 00:00 to 24:00.
CREATE FUNCTION app_private.site_hhmm(p jsonb) RETURNS integer
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN jsonb_typeof(p) = 'string' AND (p #>> '{}') ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$|^24:00$'
    THEN split_part(p #>> '{}', ':', 1)::int * 60 + split_part(p #>> '{}', ':', 2)::int END
$$;

-- Visits: {enabled, days: {"0".."6": [["HH:MM","HH:MM"], …]}, slot_minutes, capacity,
-- notice_hours, horizon_days, closed: ["YYYY-MM-DD"], place: {ar, en}}. Day 0 is Sunday.
CREATE FUNCTION app_private.site_booking_valid(p jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, app_private, pg_temp AS $$
  SELECT jsonb_typeof(p) = 'object'
     AND jsonb_typeof(p->'enabled') = 'boolean'
     AND (p->>'slot_minutes') IN ('15', '20', '30', '45', '60', '90', '120')
     AND (p->>'capacity') ~ '^[0-9]{1,2}$' AND (p->>'capacity')::int BETWEEN 1 AND 50
     AND (p->>'notice_hours') ~ '^[0-9]{1,3}$' AND (p->>'notice_hours')::int BETWEEN 0 AND 168
     AND (p->>'horizon_days') ~ '^[0-9]{1,2}$' AND (p->>'horizon_days')::int BETWEEN 1 AND 60
     AND jsonb_typeof(p->'days') = 'object'
     AND NOT EXISTS (SELECT 1 FROM jsonb_each(p->'days') d(k, v)
       WHERE k !~ '^[0-6]$' OR jsonb_typeof(v) <> 'array' OR jsonb_array_length(v) > 4 OR EXISTS (
         SELECT 1 FROM jsonb_array_elements(v) r
          WHERE jsonb_typeof(r) <> 'array' OR jsonb_array_length(r) <> 2
             OR app_private.site_hhmm(r->0) IS NULL OR app_private.site_hhmm(r->1) IS NULL
             OR app_private.site_hhmm(r->0) >= app_private.site_hhmm(r->1)))
     AND jsonb_typeof(coalesce(p->'closed', '[]')) = 'array' AND jsonb_array_length(coalesce(p->'closed', '[]')) <= 120
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(p->'closed', '[]')) c WHERE (c #>> '{}') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
     AND jsonb_typeof(coalesce(p->'place', '{}')) = 'object'
     AND char_length(coalesce(p->'place'->>'ar', '')) <= 200 AND char_length(coalesce(p->'place'->>'en', '')) <= 200
$$;

-- The owners' area: on or off and its parts.
CREATE FUNCTION app_private.site_owners_valid(p jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_typeof(p) = 'object' AND jsonb_typeof(p->'enabled') = 'boolean'
     AND NOT EXISTS (SELECT 1 FROM jsonb_each(p) e(k, v) WHERE CASE
       WHEN k IN ('enabled', 'payments', 'documents', 'progress', 'requests') THEN jsonb_typeof(v) <> 'boolean'
       WHEN k = 'welcome' THEN jsonb_typeof(v) <> 'object' OR char_length(coalesce(v->>'ar', '')) > 600 OR char_length(coalesce(v->>'en', '')) > 600
       ELSE true END)
$$;

-- Campaign tags a short link adds: utm_source, utm_medium, utm_campaign, utm_content, utm_term.
CREATE FUNCTION app_private.site_utm_valid(p jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_typeof(p) = 'object' AND NOT EXISTS (SELECT 1 FROM jsonb_each(p) e(k, v)
    WHERE k NOT IN ('utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term')
       OR jsonb_typeof(v) <> 'string' OR (v #>> '{}') !~ '^[A-Za-z0-9._~-]{1,80}$')
$$;

-- A page's address: the fixed pages keep their name; the company's own pages and landing
-- pages share /ar/<address>, so they may not take an address the site already uses.
CREATE FUNCTION app_private.site_page_slug_valid(p_kind text, p_slug text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE
    WHEN p_kind IN ('home', 'about', 'contact', 'privacy', 'terms') THEN p_slug = p_kind
    ELSE char_length(p_slug) BETWEEN 2 AND 80 AND p_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
      AND (p_kind = 'post' OR p_slug <> ALL (ARRAY['projects', 'news', 'about', 'contact', 'privacy', 'terms', 'favorites', 'owners', 'book',
        'lp', 'go', 'api', 'site', 'assets', 'brand', 'search', 'sitemap', 'robots']))
  END
$$;

-- ---------------------------------------------------------------- the rows
CREATE TABLE public.app_site_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  -- Online: the configured domains serve the published release. Offline: a holding page.
  published boolean NOT NULL DEFAULT false,
  published_at timestamptz,
  -- Hosts pointed at this company's deployment, lower case, without scheme or path.
  domains text[] NOT NULL DEFAULT '{}' CHECK (app_private.site_domains_valid(domains)),
  -- The address every page names as its own (canonical links, the sitemap).
  primary_domain text NOT NULL DEFAULT '',
  tags jsonb NOT NULL DEFAULT '{}' CHECK (app_private.site_tags_valid(tags)),
  -- The site-wide draft: design, menus, texts and display choices (SiteDraft in
  -- src/lib/site/blocks.ts). It reaches the site when a release is published.
  draft jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(draft) = 'object' AND pg_column_size(draft) <= 200000),
  draft_version integer NOT NULL DEFAULT 1,
  draft_updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  draft_updated_at timestamptz NOT NULL DEFAULT now(),
  booking jsonb NOT NULL DEFAULT jsonb_build_object(
    'enabled', false, 'slot_minutes', 60, 'capacity', 2, 'notice_hours', 3, 'horizon_days', 21, 'closed', '[]'::jsonb,
    'place', jsonb_build_object('ar', '', 'en', ''),
    'days', jsonb_build_object('0', '[["10:00","20:00"]]'::jsonb, '1', '[["10:00","20:00"]]'::jsonb, '2', '[["10:00","20:00"]]'::jsonb,
      '3', '[["10:00","20:00"]]'::jsonb, '4', '[["10:00","20:00"]]'::jsonb, '5', '[]'::jsonb, '6', '[["16:00","21:00"]]'::jsonb))
    CHECK (app_private.site_booking_valid(booking)),
  -- Reservation requests from unit pages: off, or a request into Sales (an agent then
  -- drafts the reservation and sends the reservation link).
  reservations text NOT NULL DEFAULT 'request' CHECK (reservations IN ('off', 'request')),
  owners jsonb NOT NULL DEFAULT '{"enabled": false, "payments": true, "documents": true, "progress": true, "requests": true}'
    CHECK (app_private.site_owners_valid(owners)),
  -- The site's own visit counts (no cookies, no addresses kept).
  analytics boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1,
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT app_site_primary_domain CHECK (primary_domain = '' OR primary_domain = ANY (domains))
);
INSERT INTO public.app_site_settings(id) VALUES (true) ON CONFLICT DO NOTHING;

-- The site's pages as staff edit them: home, about, contact, privacy and terms (one each),
-- the company's own pages, landing pages and news articles. A fixed page with no row
-- shows its starter layout.
CREATE TABLE public.app_site_pages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('home', 'about', 'contact', 'privacy', 'terms', 'custom', 'landing', 'post')),
  slug text NOT NULL,
  -- Off: the next release leaves the page out (a fixed page then shows its starter layout).
  enabled boolean NOT NULL DEFAULT true,
  sort integer NOT NULL DEFAULT 100 CHECK (sort BETWEEN 0 AND 100000),
  title_ar text NOT NULL DEFAULT '' CHECK (char_length(title_ar) <= 160),
  title_en text NOT NULL DEFAULT '' CHECK (char_length(title_en) <= 160),
  seo jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(seo) = 'object' AND pg_column_size(seo) <= 4000),
  blocks jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(blocks) = 'array' AND jsonb_array_length(blocks) <= 60 AND pg_column_size(blocks) <= 400000),
  settings jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(settings) = 'object' AND pg_column_size(settings) <= 4000),
  version integer NOT NULL DEFAULT 1,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (app_private.site_page_slug_valid(kind, slug))
);
CREATE UNIQUE INDEX app_site_pages_fixed ON public.app_site_pages(kind) WHERE kind IN ('home', 'about', 'contact', 'privacy', 'terms');
CREATE UNIQUE INDEX app_site_pages_own ON public.app_site_pages(slug) WHERE kind IN ('custom', 'landing');
CREATE UNIQUE INDEX app_site_pages_posts ON public.app_site_pages(slug) WHERE kind = 'post';

-- One row per project page: its address, names, texts, photos, price choice and, once
-- arranged by hand, its blocks (NULL: the default project page).
CREATE TABLE public.app_site_projects (
  project_id uuid PRIMARY KEY REFERENCES public.records(id) ON DELETE CASCADE,
  slug text NOT NULL UNIQUE CHECK (char_length(slug) BETWEEN 2 AND 80 AND slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  -- In the next release or not.
  enabled boolean NOT NULL DEFAULT false,
  sort integer NOT NULL DEFAULT 100 CHECK (sort BETWEEN 0 AND 100000),
  name_ar text NOT NULL DEFAULT '' CHECK (char_length(name_ar) <= 120),
  name_en text NOT NULL DEFAULT '' CHECK (char_length(name_en) <= 120),
  summary_ar text NOT NULL DEFAULT '' CHECK (char_length(summary_ar) <= 3000),
  summary_en text NOT NULL DEFAULT '' CHECK (char_length(summary_en) <= 3000),
  seo_title_ar text NOT NULL DEFAULT '' CHECK (char_length(seo_title_ar) <= 70),
  seo_title_en text NOT NULL DEFAULT '' CHECK (char_length(seo_title_en) <= 70),
  seo_description_ar text NOT NULL DEFAULT '' CHECK (char_length(seo_description_ar) <= 300),
  seo_description_en text NOT NULL DEFAULT '' CHECK (char_length(seo_description_en) <= 300),
  cover_image text CHECK (cover_image IS NULL OR cover_image ~ '^site/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|webp)$'),
  gallery text[] NOT NULL DEFAULT '{}' CHECK (app_private.site_images_valid(gallery)),
  -- default: the site's choice.
  price_display text NOT NULL DEFAULT 'default' CHECK (price_display IN ('default', 'unit', 'range', 'hidden')),
  blocks jsonb CHECK (blocks IS NULL OR (jsonb_typeof(blocks) = 'array' AND jsonb_array_length(blocks) <= 60 AND pg_column_size(blocks) <= 400000)),
  version integer NOT NULL DEFAULT 1,
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- What the site shows: each publish freezes the drafts here. The live release is the
-- newest one due (publish_at in the past) and not cancelled, so a release can wait for
-- its hour, and rolling back is a new release made from an old one.
CREATE TABLE public.app_site_releases (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot) = 'object'),
  -- What changed against the release before it, for the history list.
  changes jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(changes) = 'array'),
  note text CHECK (note IS NULL OR char_length(note) <= 300),
  publish_at timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  cancelled_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  restored_from integer REFERENCES public.app_site_releases(id),
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX app_site_releases_due ON public.app_site_releases(publish_at DESC, id DESC) WHERE cancelled_at IS NULL;

-- The photos, files and videos uploaded for the site, with their descriptions.
CREATE TABLE public.app_site_media (
  path text PRIMARY KEY CHECK (app_private.site_file_valid(path)),
  kind text NOT NULL CHECK (kind IN ('image', 'doc', 'video')),
  name text NOT NULL DEFAULT '' CHECK (char_length(name) <= 200),
  alt_ar text NOT NULL DEFAULT '' CHECK (char_length(alt_ar) <= 300),
  alt_en text NOT NULL DEFAULT '' CHECK (char_length(alt_en) <= 300),
  bytes integer CHECK (bytes IS NULL OR bytes >= 0),
  width integer CHECK (width IS NULL OR width > 0),
  height integer CHECK (height IS NULL OR height > 0),
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (kind = CASE WHEN path LIKE 'site/doc/%' THEN 'doc' WHEN path LIKE 'site/vid/%' THEN 'video' ELSE 'image' END)
);
CREATE INDEX app_site_media_recent ON public.app_site_media(created_at DESC, path);

-- Old addresses (a previous site's pages, a renamed page) and where they now live.
CREATE TABLE public.app_site_redirects (
  from_path text PRIMARY KEY CHECK (char_length(from_path) BETWEEN 2 AND 500 AND from_path ~ '^/[^\s?#]*[^/\s?#]$'),
  to_path text NOT NULL CHECK (char_length(to_path) BETWEEN 1 AND 500 AND to_path ~ '^/[^\s#]*$'),
  hits integer NOT NULL DEFAULT 0,
  last_hit_at timestamptz,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (from_path <> to_path)
);

-- Short links for print, boards and QR codes: /go/<code> opens a page of the site with
-- the campaign's tags, and counts each opening. The page can change after printing.
CREATE TABLE public.app_site_links (
  code text PRIMARY KEY CHECK (char_length(code) BETWEEN 2 AND 40 AND code ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  label text NOT NULL CHECK (char_length(btrim(label)) BETWEEN 1 AND 120),
  -- A link of the builder (LinkRef in src/lib/site/blocks.ts), resolved when opened.
  target jsonb NOT NULL CHECK (jsonb_typeof(target) = 'object' AND pg_column_size(target) <= 1000),
  utm jsonb NOT NULL DEFAULT '{}' CHECK (app_private.site_utm_valid(utm)),
  active boolean NOT NULL DEFAULT true,
  hits integer NOT NULL DEFAULT 0,
  last_hit_at timestamptz,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Every request sent from the site, as the customer sent it.
CREATE TABLE public.app_site_leads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  kind text NOT NULL CHECK (kind IN ('interest', 'visit', 'callback', 'contact', 'brochure', 'reservation')),
  name text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 120),
  phone text NOT NULL CHECK (phone ~ '^[0-9]{8,15}$'),
  email text CHECK (email IS NULL OR (char_length(email) <= 200 AND email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  message text CHECK (message IS NULL OR char_length(message) <= 1000),
  preferred_time text CHECK (preferred_time IS NULL OR preferred_time IN ('morning', 'afternoon', 'evening')),
  -- A visit request: the time the customer chose from the open slots, when visit hours are on.
  visit_at timestamptz,
  -- Extra answers the form asked for: budget, unit type, bedrooms, cash or finance, city.
  fields jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(fields) = 'object' AND pg_column_size(fields) <= 2000),
  project_id uuid,
  unit_id uuid,
  page_id uuid,
  -- The landing page's campaign name, when the request came from one.
  campaign text CHECK (campaign IS NULL OR char_length(campaign) <= 60),
  -- The file a "download after a form" request unlocked.
  document text CHECK (document IS NULL OR app_private.site_file_valid(document)),
  lang text NOT NULL DEFAULT 'ar' CHECK (lang IN ('ar', 'en')),
  page_path text CHECK (page_path IS NULL OR char_length(page_path) <= 500),
  landing_path text CHECK (landing_path IS NULL OR char_length(landing_path) <= 500),
  referrer text CHECK (referrer IS NULL OR char_length(referrer) <= 500),
  -- utm_* tags, click ids and ad ids from the address the customer arrived on.
  attribution jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(attribution) = 'object'),
  -- Contact about this request (required to send) and offers (separate, optional).
  consent_contact boolean NOT NULL CHECK (consent_contact),
  consent_marketing boolean NOT NULL DEFAULT false,
  -- SHA-256 of the address and a server secret: limits without keeping the address.
  ip_hash text CHECK (ip_hash IS NULL OR ip_hash ~ '^[0-9a-f]{64}$'),
  user_agent text CHECK (user_agent IS NULL OR char_length(user_agent) <= 300),
  status text NOT NULL DEFAULT 'received' CHECK (status IN ('received', 'in_sales', 'needs_review', 'spam')),
  client_id uuid,
  task_id uuid,
  error text CHECK (error IS NULL OR char_length(error) <= 500),
  handled_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  handled_at timestamptz,
  -- Only a visit request has a time; without one the agent arranges it on the call.
  CHECK (kind = 'visit' OR visit_at IS NULL)
);
CREATE INDEX app_site_leads_recent ON public.app_site_leads(created_at DESC, id DESC);
CREATE INDEX app_site_leads_ip ON public.app_site_leads(ip_hash, created_at DESC) WHERE ip_hash IS NOT NULL;
CREATE INDEX app_site_leads_phone ON public.app_site_leads(phone, created_at DESC);
CREATE INDEX app_site_leads_visits ON public.app_site_leads(visit_at) WHERE visit_at IS NOT NULL AND status <> 'spam';

-- The site's own visit counts: one row per page view or action, no cookies and no
-- addresses. A visitor is a hash of the day, the address and the browser with a server
-- secret, so the same person is a new visitor tomorrow and nobody can be traced back.
CREATE TABLE public.app_site_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  kind text NOT NULL CHECK (kind IN ('view', 'whatsapp', 'call', 'download', 'share', 'favorite', 'link', 'tour', 'video')),
  visitor text NOT NULL CHECK (visitor ~ '^[0-9a-f]{16}$'),
  -- The first page of a visit, which carries where the visitor came from.
  entry boolean NOT NULL DEFAULT false,
  path text CHECK (path IS NULL OR char_length(path) <= 300),
  page text CHECK (page IS NULL OR page IN ('home', 'projects', 'project', 'unit', 'news', 'post', 'page', 'custom', 'landing', 'favorites', 'book', 'owners', 'other')),
  project_id uuid,
  unit_id uuid,
  source text CHECK (source IS NULL OR char_length(source) <= 60),
  medium text CHECK (medium IS NULL OR char_length(medium) <= 60),
  campaign text CHECK (campaign IS NULL OR char_length(campaign) <= 120),
  device text CHECK (device IS NULL OR device IN ('phone', 'tablet', 'desktop')),
  country text CHECK (country IS NULL OR country ~ '^[A-Z]{2}$'),
  lang text CHECK (lang IS NULL OR lang IN ('ar', 'en'))
);
CREATE INDEX app_site_events_at ON public.app_site_events(at);
CREATE INDEX app_site_events_visitor ON public.app_site_events(visitor, at);

DO $rls$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['app_site_settings', 'app_site_pages', 'app_site_projects', 'app_site_releases', 'app_site_media',
                           'app_site_redirects', 'app_site_links', 'app_site_leads', 'app_site_events'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('CREATE POLICY app_account_boundary ON public.%I AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT app_private.is_authorized_actor())) WITH CHECK ((SELECT app_private.is_authorized_actor()))', t);
  END LOOP;
END $rls$;

-- ---------------------------------------------------------------- the site's files
-- A public bucket: anyone may read a file whose name they know (each name is a fresh
-- uuid); only builders of the site may add or remove one.
CREATE FUNCTION app_private.site_can_upload() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.app_user_id() IS NOT NULL AND (app_private.has('website', 'website.content.edit') OR app_private.has('website', 'website.design.edit')
    OR app_private.has('website', 'website.news.edit') OR app_private.has('website', 'website.campaigns.manage'))
$$;
REVOKE ALL ON FUNCTION app_private.site_can_upload() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.site_can_upload() TO authenticated;

DO $storage$
BEGIN
  IF to_regclass('storage.objects') IS NULL THEN RETURN; END IF;
  IF to_regclass('storage.buckets') IS NOT NULL THEN
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types) VALUES
      ('company-site', 'company-site', true, 52428800, ARRAY['image/png', 'image/jpeg', 'image/webp', 'application/pdf', 'video/mp4'])
    ON CONFLICT (id) DO NOTHING;
  END IF;
  CREATE POLICY app_site_files_read ON storage.objects FOR SELECT TO authenticated
    USING (bucket_id = 'company-site' AND (SELECT app_private.app_user_id()) IS NOT NULL);
  CREATE POLICY app_site_files_insert ON storage.objects FOR INSERT TO authenticated
    WITH CHECK (bucket_id = 'company-site' AND name LIKE 'site/%' AND (SELECT app_private.site_can_upload()));
  CREATE POLICY app_site_files_delete ON storage.objects FOR DELETE TO authenticated
    USING (bucket_id = 'company-site' AND name LIKE 'site/%' AND (SELECT app_private.site_can_upload()));
END $storage$;

NOTIFY pgrst, 'reload schema';
COMMIT;

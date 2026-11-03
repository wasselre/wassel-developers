-- The company website, part 3 (20261102900000): the Website workspace.
--
-- app_site_admin(action, p) is the workspace's one entry point; each action checks its
-- own permission here, whatever the browser shows:
--   website.view            the workspace, previews, history, media, links, old addresses
--   website.content.edit    pages, project pages, the site's texts, media
--   website.design.edit     the design and menus (theme, menus in the site draft)
--   website.news.edit       news articles
--   website.campaigns.manage landing pages, short links
--   website.publish         publish, schedule, roll back, cancel, online/offline
--   website.settings.manage domains, tags, analytics on/off, old addresses
--   website.booking.manage  visit hours, reservation requests
--   website.leads.view      requests (scoped by the owner of the request's client)
--   website.leads.manage    send again, spam
--   website.analytics.view  visitors and results
-- The owners' actions are in 20261102900300.
--
-- Editing changes drafts only. Publishing freezes them into a release (with what changed);
-- a renamed page keeps its old address through a redirect. Rolling back publishes an old
-- release again as a new one; "restore" brings one item's draft back to what is live.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

CREATE FUNCTION app_private.site_require(p_key text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF app_private.app_user_id() IS NULL THEN RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501'; END IF;
  IF NOT app_private.has('website', p_key) THEN RAISE EXCEPTION 'permission_required: %', p_key USING ERRCODE = 'WS403'; END IF;
END $$;

-- Who a request belongs to for own and team scope: the owner of its client.
CREATE FUNCTION app_private.site_lead_owner(p_client uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.site_uuid(app_private.sales_id(r.data->'client_owner')) FROM public.records r WHERE r.id = p_client
$$;

-- The permission a page kind needs: news to news writers, landing pages to campaigns.
CREATE FUNCTION app_private.site_page_key(p_kind text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE p_kind WHEN 'post' THEN 'website.news.edit' WHEN 'landing' THEN 'website.campaigns.manage' ELSE 'website.content.edit' END
$$;

-- What changed between two snapshots, item by item, ignoring save times.
CREATE FUNCTION app_private.site_changes(p_old jsonb, p_new jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH o AS (SELECT coalesce(p_old, '{}'::jsonb) AS j), n AS (SELECT coalesce(p_new, '{}'::jsonb) AS j),
  site AS (
    SELECT jsonb_build_object('item', 'site', 'change', 'changed') AS c FROM o, n
     WHERE coalesce(o.j->'site', '{}'::jsonb) IS DISTINCT FROM coalesce(n.j->'site', '{}'::jsonb)
  ),
  op AS (SELECT x->>'id' AS id, x - 'updated_at' AS x FROM o, jsonb_array_elements(coalesce(o.j->'pages', '[]'::jsonb)) x),
  np AS (SELECT x->>'id' AS id, x - 'updated_at' AS x FROM n, jsonb_array_elements(coalesce(n.j->'pages', '[]'::jsonb)) x),
  pages AS (
    SELECT jsonb_build_object('item', 'page', 'id', coalesce(np.id, op.id), 'kind', coalesce(np.x->>'kind', op.x->>'kind'),
        'title', coalesce(np.x->'title', op.x->'title'), 'slug', coalesce(np.x->>'slug', op.x->>'slug'),
        'change', CASE WHEN op.id IS NULL THEN 'added' WHEN np.id IS NULL THEN 'removed' ELSE 'changed' END) AS c
      FROM op FULL JOIN np ON np.id = op.id WHERE op.x IS DISTINCT FROM np.x
  ),
  oq AS (SELECT x->>'project_id' AS id, x - 'updated_at' AS x FROM o, jsonb_array_elements(coalesce(o.j->'projects', '[]'::jsonb)) x),
  nq AS (SELECT x->>'project_id' AS id, x - 'updated_at' AS x FROM n, jsonb_array_elements(coalesce(n.j->'projects', '[]'::jsonb)) x),
  projects AS (
    SELECT jsonb_build_object('item', 'project', 'id', coalesce(nq.id, oq.id), 'title', coalesce(nq.x->'name', oq.x->'name'),
        'slug', coalesce(nq.x->>'slug', oq.x->>'slug'),
        'change', CASE WHEN oq.id IS NULL THEN 'added' WHEN nq.id IS NULL THEN 'removed' ELSE 'changed' END) AS c
      FROM oq FULL JOIN nq ON nq.id = oq.id WHERE oq.x IS DISTINCT FROM nq.x
  )
  SELECT coalesce(jsonb_agg(c), '[]'::jsonb) FROM (SELECT c FROM site UNION ALL SELECT c FROM pages UNION ALL SELECT c FROM projects) z
$$;

-- A renamed page keeps its old address: old path → new path, in both languages.
CREATE FUNCTION app_private.site_rename_redirects(p_old jsonb, p_new jsonb, p_user uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE r record; n integer := 0; lang text;
BEGIN
  FOR r IN
    SELECT '/projects/' || (ox->>'slug') AS old_path, '/projects/' || (nx->>'slug') AS new_path
      FROM jsonb_array_elements(coalesce(p_old->'projects', '[]'::jsonb)) ox
      JOIN jsonb_array_elements(coalesce(p_new->'projects', '[]'::jsonb)) nx ON nx->>'project_id' = ox->>'project_id'
     WHERE ox->>'slug' <> nx->>'slug'
    UNION ALL
    SELECT CASE WHEN ox->>'kind' = 'post' THEN '/news/' ELSE '/' END || (ox->>'slug'), CASE WHEN nx->>'kind' = 'post' THEN '/news/' ELSE '/' END || (nx->>'slug')
      FROM jsonb_array_elements(coalesce(p_old->'pages', '[]'::jsonb)) ox
      JOIN jsonb_array_elements(coalesce(p_new->'pages', '[]'::jsonb)) nx ON nx->>'id' = ox->>'id'
     WHERE ox->>'kind' IN ('custom', 'landing', 'post') AND ox->>'slug' <> nx->>'slug'
  LOOP
    FOREACH lang IN ARRAY ARRAY['ar', 'en'] LOOP
      -- The new address is a page now, so nothing sends it elsewhere.
      DELETE FROM public.app_site_redirects WHERE from_path = '/' || lang || r.new_path;
      INSERT INTO public.app_site_redirects(from_path, to_path, created_by) VALUES ('/' || lang || r.old_path, '/' || lang || r.new_path, p_user)
      ON CONFLICT (from_path) DO UPDATE SET to_path = excluded.to_path;
      -- Older addresses of the same page now point straight to the new one.
      UPDATE public.app_site_redirects SET to_path = '/' || lang || r.new_path WHERE to_path = '/' || lang || r.old_path;
      n := n + 1;
    END LOOP;
  END LOOP;
  RETURN n;
END $$;

CREATE FUNCTION app_private.site_can_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object(
    'content', app_private.has('website', 'website.content.edit'),
    'design', app_private.has('website', 'website.design.edit'),
    'news', app_private.has('website', 'website.news.edit'),
    'campaigns', app_private.has('website', 'website.campaigns.manage'),
    'publish', app_private.has('website', 'website.publish'),
    'settings', app_private.has('website', 'website.settings.manage'),
    'booking', app_private.has('website', 'website.booking.manage'),
    'leads', app_private.can('website', 'website.leads.view'),
    'leads_manage', app_private.has('website', 'website.leads.manage'),
    'analytics', app_private.has('website', 'website.analytics.view'),
    'owners', app_private.has('website', 'website.owners.manage'),
    'owner_requests', app_private.can('website', 'website.owners.requests'),
    'upload', app_private.site_can_upload())
$$;

-- The source a visitor or a request came from, in a few plain words.
CREATE FUNCTION app_private.site_source(p_attr jsonb, p_referrer text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(
    nullif(left(lower(btrim(p_attr->>'utm_source')), 60), ''),
    CASE WHEN p_attr ? 'gclid' OR p_attr ? 'gbraid' OR p_attr ? 'wbraid' THEN 'google_ads'
         WHEN p_attr ? 'fbclid' OR p_attr ? 'campaign_id' THEN 'meta'
         WHEN p_attr ? 'ttclid' THEN 'tiktok' WHEN p_attr ? 'sccid' THEN 'snapchat'
         WHEN p_attr ? 'twclid' THEN 'x' WHEN p_attr ? 'msclkid' THEN 'bing' END,
    CASE WHEN p_referrer ~* '^https?://([a-z0-9-]+\.)*google\.' THEN 'google'
         WHEN p_referrer ~* '^https?://([a-z0-9-]+\.)*(facebook\.com|fb\.com|instagram\.com|l\.instagram\.com)' THEN 'meta'
         WHEN p_referrer ~* '^https?://([a-z0-9-]+\.)*(snapchat\.com)' THEN 'snapchat'
         WHEN p_referrer ~* '^https?://([a-z0-9-]+\.)*(tiktok\.com)' THEN 'tiktok'
         WHEN p_referrer ~* '^https?://([a-z0-9-]+\.)*(t\.co|x\.com|twitter\.com)' THEN 'x'
         WHEN p_referrer ~* '^https?://([a-z0-9-]+\.)*(bing\.com)' THEN 'bing'
         WHEN p_referrer ~* '^https?://([a-z0-9-]+\.)*(wa\.me|whatsapp\.com)' THEN 'whatsapp'
         WHEN nullif(p_referrer, '') IS NOT NULL THEN left(lower(substring(p_referrer FROM '^https?://([^/:?#]+)')), 60) END,
    'direct')
$$;

-- ---------------------------------------------------------------- reading the workspace
CREATE FUNCTION app_private.site_admin_get() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE s public.app_site_settings; live record;
BEGIN
  PERFORM app_private.site_require('website.view');
  SELECT * INTO s FROM public.app_site_settings WHERE id;
  SELECT * INTO live FROM app_private.site_live_release();
  RETURN jsonb_build_object(
    'settings', jsonb_build_object('published', s.published, 'published_at', s.published_at, 'domains', to_jsonb(s.domains),
      'primary_domain', s.primary_domain, 'tags', s.tags, 'booking', s.booking, 'reservations', s.reservations, 'owners', s.owners,
      'analytics', s.analytics, 'version', s.version, 'updated_at', s.updated_at),
    'draft', jsonb_build_object('data', s.draft, 'version', s.draft_version, 'updated_at', s.draft_updated_at),
    'company', (SELECT jsonb_build_object('name_ar', display_name_ar, 'name_en', display_name_en, 'logo_path', logo_path,
                'primary_color', primary_color, 'phone', support_phone, 'email', support_email, 'registration', commercial_registration,
                'address_ar', address_ar, 'address_en', address_en)
                FROM public.app_company_profile WHERE id),
    'pages', coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'kind', p.kind, 'slug', p.slug, 'title_ar', p.title_ar, 'title_en', p.title_en,
        'enabled', p.enabled, 'sort', p.sort, 'version', p.version, 'updated_at', p.updated_at, 'settings', p.settings,
        'blocks', jsonb_array_length(p.blocks)) ORDER BY p.kind, p.sort, p.created_at)
      FROM public.app_site_pages p), '[]'::jsonb),
    'projects', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'project_id', r.id, 'project_name', coalesce(r.data->>'project_name', ''),
        'units', (SELECT count(*) FROM app_private.site_units_of(ARRAY[r.id]) u WHERE u.state IS NOT NULL),
        'available', (SELECT count(*) FROM app_private.site_units_of(ARRAY[r.id]) u WHERE u.state = 'available'),
        'has_location', app_private.site_num(r.data->'latitude') IS NOT NULL,
        'site', CASE WHEN q.project_id IS NOT NULL THEN to_jsonb(q) - 'blocks' || jsonb_build_object('arranged', q.blocks IS NOT NULL) END)
        ORDER BY q.project_id IS NULL, q.sort, r.data->>'project_name', r.id)
      FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'all_projects'
      LEFT JOIN public.app_site_projects q ON q.project_id = r.id), '[]'::jsonb),
    'live', CASE WHEN live.id IS NOT NULL THEN (SELECT jsonb_build_object('id', r.id, 'publish_at', r.publish_at, 'note', r.note,
        'by', (SELECT coalesce(nullif(u.name_ar, ''), nullif(u.name_en, ''), u.email) FROM public.users u WHERE u.id = r.created_by))
      FROM public.app_site_releases r WHERE r.id = live.id) END,
    'scheduled', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'publish_at', r.publish_at, 'note', r.note) ORDER BY r.publish_at)
      FROM public.app_site_releases r WHERE r.cancelled_at IS NULL AND r.publish_at > now()), '[]'::jsonb),
    'changes', app_private.site_changes(live.snapshot, app_private.site_draft_snapshot()),
    'redirects', (SELECT count(*) FROM public.app_site_redirects),
    'review', CASE WHEN app_private.has('website', 'website.leads.view')
      THEN (SELECT count(*) FROM public.app_site_leads l2 WHERE l2.status = 'needs_review'
             AND app_private.sees('website', 'website.leads.view', app_private.site_lead_owner(l2.client_id))) END,
    'can', app_private.site_can_json());
END $$;

-- ---------------------------------------------------------------- pages
CREATE FUNCTION app_private.site_admin_page_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.app_user_id(); row_in jsonb := p->'page'; pg public.app_site_pages; v_kind text; v_slug text; pid uuid;
BEGIN
  IF jsonb_typeof(row_in) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'page_required' USING ERRCODE = 'WS422'; END IF;
  pid := app_private.site_uuid(row_in->>'id');
  IF pid IS NOT NULL THEN
    SELECT * INTO pg FROM public.app_site_pages WHERE id = pid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'page_not_found' USING ERRCODE = 'WS422'; END IF;
    PERFORM app_private.site_require(app_private.site_page_key(pg.kind));
    IF (p->>'version')::int IS DISTINCT FROM pg.version THEN RAISE EXCEPTION 'version_mismatch' USING ERRCODE = 'WS409'; END IF;
    v_kind := pg.kind;
  ELSE
    v_kind := row_in->>'kind';
    IF v_kind IS NULL OR v_kind NOT IN ('home', 'about', 'contact', 'privacy', 'terms', 'custom', 'landing', 'post') THEN
      RAISE EXCEPTION 'invalid_kind' USING ERRCODE = 'WS422';
    END IF;
    PERFORM app_private.site_require(app_private.site_page_key(v_kind));
  END IF;
  -- An edit that leaves the address out keeps it.
  v_slug := CASE WHEN v_kind IN ('home', 'about', 'contact', 'privacy', 'terms') THEN v_kind
    ELSE coalesce(nullif(lower(btrim(coalesce(row_in->>'slug', ''))), ''), pg.slug, '') END;
  -- The home page is always on.
  IF v_kind = 'home' AND coalesce((row_in->>'enabled')::boolean, true) = false THEN RAISE EXCEPTION 'home_always_on' USING ERRCODE = 'WS422'; END IF;
  BEGIN
    IF pid IS NULL THEN
      INSERT INTO public.app_site_pages(kind, slug, enabled, sort, title_ar, title_en, seo, blocks, settings, created_by, updated_by)
      VALUES (v_kind, v_slug, coalesce((row_in->>'enabled')::boolean, true), coalesce((row_in->>'sort')::int, 100),
        btrim(coalesce(row_in->>'title_ar', '')), btrim(coalesce(row_in->>'title_en', '')),
        coalesce(row_in->'seo', '{}'::jsonb), coalesce(row_in->'blocks', '[]'::jsonb), coalesce(row_in->'settings', '{}'::jsonb), me, me)
      RETURNING * INTO pg;
    ELSE
      UPDATE public.app_site_pages SET slug = v_slug, enabled = coalesce((row_in->>'enabled')::boolean, enabled), sort = coalesce((row_in->>'sort')::int, sort),
        title_ar = btrim(coalesce(row_in->>'title_ar', title_ar)), title_en = btrim(coalesce(row_in->>'title_en', title_en)),
        seo = coalesce(row_in->'seo', seo), blocks = coalesce(row_in->'blocks', blocks), settings = coalesce(row_in->'settings', settings),
        version = version + 1, updated_by = me, updated_at = now()
      WHERE id = pid RETURNING * INTO pg;
    END IF;
  EXCEPTION
    WHEN unique_violation THEN RAISE EXCEPTION 'slug_taken' USING ERRCODE = 'WS409';
    WHEN check_violation OR invalid_text_representation OR not_null_violation THEN RAISE EXCEPTION 'invalid_page: %', SQLERRM USING ERRCODE = 'WS422';
  END;
  RETURN jsonb_build_object('page', to_jsonb(pg));
END $$;

CREATE FUNCTION app_private.site_admin_page_delete(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE pg public.app_site_pages;
BEGIN
  SELECT * INTO pg FROM public.app_site_pages WHERE id = app_private.site_uuid(p->>'id') FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'page_not_found' USING ERRCODE = 'WS422'; END IF;
  PERFORM app_private.site_require(app_private.site_page_key(pg.kind));
  IF (p->>'version')::int IS DISTINCT FROM pg.version THEN RAISE EXCEPTION 'version_mismatch' USING ERRCODE = 'WS409'; END IF;
  -- A fixed page goes back to its starter layout; the others go.
  DELETE FROM public.app_site_pages WHERE id = pg.id;
  RETURN jsonb_build_object('deleted', pg.id);
END $$;

-- ---------------------------------------------------------------- the site-wide draft
-- Design and menus are the designer's; every other part is content.
CREATE FUNCTION app_private.site_admin_site_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.app_user_id(); s public.app_site_settings; nd jsonb := p->'draft';
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501'; END IF;
  IF jsonb_typeof(nd) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'draft_required' USING ERRCODE = 'WS422'; END IF;
  SELECT * INTO s FROM public.app_site_settings WHERE id FOR UPDATE;
  IF (p->>'version')::int IS DISTINCT FROM s.draft_version THEN RAISE EXCEPTION 'version_mismatch' USING ERRCODE = 'WS409'; END IF;
  IF (s.draft->'theme') IS DISTINCT FROM (nd->'theme') OR (s.draft->'menus') IS DISTINCT FROM (nd->'menus') THEN
    PERFORM app_private.site_require('website.design.edit');
  END IF;
  IF (s.draft - 'theme' - 'menus') IS DISTINCT FROM (nd - 'theme' - 'menus') THEN
    PERFORM app_private.site_require('website.content.edit');
  END IF;
  BEGIN
    UPDATE public.app_site_settings SET draft = nd, draft_version = draft_version + 1, draft_updated_by = me, draft_updated_at = now()
     WHERE id RETURNING * INTO s;
  EXCEPTION WHEN check_violation THEN RAISE EXCEPTION 'invalid_draft: %', SQLERRM USING ERRCODE = 'WS422';
  END;
  RETURN jsonb_build_object('draft', jsonb_build_object('data', s.draft, 'version', s.draft_version, 'updated_at', s.draft_updated_at));
END $$;

-- ---------------------------------------------------------------- project pages
CREATE FUNCTION app_private.site_admin_project_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.app_user_id(); pid uuid := app_private.site_uuid(p->>'project_id'); row_in jsonb := p->'site'; sp public.app_site_projects;
BEGIN
  PERFORM app_private.site_require('website.content.edit');
  IF pid IS NULL OR jsonb_typeof(row_in) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'project_required' USING ERRCODE = 'WS422'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.records r JOIN public.models m ON m.id = r.model_id WHERE r.id = pid AND m.name = 'all_projects') THEN
    RAISE EXCEPTION 'not_a_project' USING ERRCODE = 'WS422';
  END IF;
  SELECT * INTO sp FROM public.app_site_projects WHERE project_id = pid FOR UPDATE;
  IF sp.project_id IS NOT NULL AND (p->>'version')::int IS DISTINCT FROM sp.version THEN RAISE EXCEPTION 'version_mismatch' USING ERRCODE = 'WS409'; END IF;
  BEGIN
    INSERT INTO public.app_site_projects AS t(project_id, slug, enabled, sort, name_ar, name_en, summary_ar, summary_en,
      seo_title_ar, seo_title_en, seo_description_ar, seo_description_en, cover_image, gallery, price_display, blocks, updated_by, updated_at)
    VALUES (pid, lower(btrim(coalesce(row_in->>'slug', ''))), coalesce((row_in->>'enabled')::boolean, false), coalesce((row_in->>'sort')::int, 100),
      btrim(coalesce(row_in->>'name_ar', '')), btrim(coalesce(row_in->>'name_en', '')),
      btrim(coalesce(row_in->>'summary_ar', '')), btrim(coalesce(row_in->>'summary_en', '')),
      btrim(coalesce(row_in->>'seo_title_ar', '')), btrim(coalesce(row_in->>'seo_title_en', '')),
      btrim(coalesce(row_in->>'seo_description_ar', '')), btrim(coalesce(row_in->>'seo_description_en', '')),
      nullif(row_in->>'cover_image', ''),
      ARRAY(SELECT x FROM jsonb_array_elements_text(coalesce(row_in->'gallery', '[]'::jsonb)) x),
      coalesce(nullif(row_in->>'price_display', ''), 'default'),
      CASE WHEN jsonb_typeof(row_in->'blocks') = 'array' THEN row_in->'blocks' END, me, now())
    ON CONFLICT (project_id) DO UPDATE SET slug = excluded.slug, enabled = excluded.enabled, sort = excluded.sort,
      name_ar = excluded.name_ar, name_en = excluded.name_en, summary_ar = excluded.summary_ar, summary_en = excluded.summary_en,
      seo_title_ar = excluded.seo_title_ar, seo_title_en = excluded.seo_title_en,
      seo_description_ar = excluded.seo_description_ar, seo_description_en = excluded.seo_description_en,
      cover_image = excluded.cover_image, gallery = excluded.gallery, price_display = excluded.price_display, blocks = excluded.blocks,
      version = t.version + 1, updated_by = me, updated_at = now()
    RETURNING * INTO sp;
  EXCEPTION
    WHEN unique_violation THEN RAISE EXCEPTION 'slug_taken' USING ERRCODE = 'WS409';
    WHEN check_violation OR invalid_text_representation THEN RAISE EXCEPTION 'invalid_page: %', SQLERRM USING ERRCODE = 'WS422';
  END;
  RETURN jsonb_build_object('site', to_jsonb(sp));
END $$;

-- ---------------------------------------------------------------- publishing
CREATE FUNCTION app_private.site_admin_publish(p_action text, p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE
  me uuid := app_private.app_user_id(); live record; snap jsonb; old public.app_site_releases; rel public.app_site_releases;
  v_at timestamptz; s public.app_site_settings; item jsonb; x jsonb;
BEGIN
  PERFORM app_private.site_require('website.publish');
  SELECT * INTO live FROM app_private.site_live_release();
  CASE p_action
  WHEN 'publish' THEN
    snap := app_private.site_draft_snapshot();
    v_at := greatest(now(), coalesce(nullif(p->>'publish_at', '')::timestamptz, now()));
    IF v_at > now() + interval '90 days' THEN RAISE EXCEPTION 'too_far: at most 90 days ahead' USING ERRCODE = 'WS422'; END IF;
    INSERT INTO public.app_site_releases(snapshot, changes, note, publish_at, created_by)
    VALUES (snap, app_private.site_changes(live.snapshot, snap), nullif(left(btrim(coalesce(p->>'note', '')), 300), ''), v_at, me)
    RETURNING * INTO rel;
    PERFORM app_private.site_rename_redirects(live.snapshot, snap, me);

  WHEN 'rollback' THEN
    SELECT * INTO old FROM public.app_site_releases WHERE id = (p->>'release_id')::int;
    IF NOT FOUND THEN RAISE EXCEPTION 'release_not_found' USING ERRCODE = 'WS422'; END IF;
    INSERT INTO public.app_site_releases(snapshot, changes, note, publish_at, restored_from, created_by)
    VALUES (old.snapshot, app_private.site_changes(live.snapshot, old.snapshot),
            coalesce(nullif(left(btrim(coalesce(p->>'note', '')), 300), ''), 'Rolled back to release ' || old.id), now(), old.id, me)
    RETURNING * INTO rel;
    PERFORM app_private.site_rename_redirects(live.snapshot, old.snapshot, me);

  WHEN 'cancel_release' THEN
    UPDATE public.app_site_releases SET cancelled_at = now(), cancelled_by = me
     WHERE id = (p->>'release_id')::int AND cancelled_at IS NULL AND publish_at > now() RETURNING * INTO rel;
    IF rel.id IS NULL THEN RAISE EXCEPTION 'not_scheduled' USING ERRCODE = 'WS409'; END IF;

  WHEN 'set_online' THEN
    SELECT * INTO s FROM public.app_site_settings WHERE id FOR UPDATE;
    IF (p->>'version')::int IS DISTINCT FROM s.version THEN RAISE EXCEPTION 'version_mismatch' USING ERRCODE = 'WS409'; END IF;
    IF coalesce((p->>'published')::boolean, false) AND live.id IS NULL THEN RAISE EXCEPTION 'publish_first' USING ERRCODE = 'WS409'; END IF;
    UPDATE public.app_site_settings SET published = coalesce((p->>'published')::boolean, false),
      published_at = CASE WHEN coalesce((p->>'published')::boolean, false) THEN now() ELSE published_at END,
      version = version + 1, updated_by = me, updated_at = now()
    WHERE id RETURNING * INTO s;
    RETURN jsonb_build_object('published', s.published, 'version', s.version);

  WHEN 'restore' THEN
    -- One item's draft back to what is live: the site draft, a page, or a project page.
    item := p->'item';
    IF live.id IS NULL THEN RAISE EXCEPTION 'nothing_published' USING ERRCODE = 'WS409'; END IF;
    CASE item->>'item'
    WHEN 'site' THEN
      UPDATE public.app_site_settings SET draft = coalesce(live.snapshot->'site', '{}'::jsonb), draft_version = draft_version + 1,
        draft_updated_by = me, draft_updated_at = now() WHERE id;
    WHEN 'page' THEN
      SELECT x2 INTO x FROM jsonb_array_elements(coalesce(live.snapshot->'pages', '[]'::jsonb)) x2 WHERE x2->>'id' = item->>'id';
      IF x IS NULL THEN
        DELETE FROM public.app_site_pages WHERE id = app_private.site_uuid(item->>'id');
      ELSE
        INSERT INTO public.app_site_pages AS t(id, kind, slug, enabled, sort, title_ar, title_en, seo, blocks, settings, created_by, updated_by)
        VALUES ((x->>'id')::uuid, x->>'kind', x->>'slug', true, coalesce((x->>'sort')::int, 100), x->'title'->>'ar', x->'title'->>'en',
                x->'seo', x->'blocks', x->'settings', me, me)
        ON CONFLICT (id) DO UPDATE SET slug = excluded.slug, enabled = true, sort = excluded.sort, title_ar = excluded.title_ar, title_en = excluded.title_en,
          seo = excluded.seo, blocks = excluded.blocks, settings = excluded.settings, version = t.version + 1, updated_by = me, updated_at = now();
      END IF;
    WHEN 'project' THEN
      SELECT x2 INTO x FROM jsonb_array_elements(coalesce(live.snapshot->'projects', '[]'::jsonb)) x2 WHERE x2->>'project_id' = item->>'id';
      IF x IS NULL THEN
        UPDATE public.app_site_projects SET enabled = false, version = version + 1, updated_by = me, updated_at = now()
         WHERE project_id = app_private.site_uuid(item->>'id');
      ELSE
        UPDATE public.app_site_projects SET slug = x->>'slug', enabled = true, sort = coalesce((x->>'sort')::int, 100),
          name_ar = coalesce(x->'name'->>'ar', ''), name_en = coalesce(x->'name'->>'en', ''),
          summary_ar = coalesce(x->'summary'->>'ar', ''), summary_en = coalesce(x->'summary'->>'en', ''),
          seo_title_ar = coalesce(x->'seo'->>'title_ar', ''), seo_title_en = coalesce(x->'seo'->>'title_en', ''),
          seo_description_ar = coalesce(x->'seo'->>'description_ar', ''), seo_description_en = coalesce(x->'seo'->>'description_en', ''),
          cover_image = x->>'cover', gallery = ARRAY(SELECT g FROM jsonb_array_elements_text(coalesce(x->'gallery', '[]'::jsonb)) g),
          price_display = coalesce(x->>'price_display', 'default'), blocks = CASE WHEN jsonb_typeof(x->'blocks') = 'array' THEN x->'blocks' END,
          version = version + 1, updated_by = me, updated_at = now()
        WHERE project_id = app_private.site_uuid(item->>'id');
      END IF;
    ELSE RAISE EXCEPTION 'invalid_item' USING ERRCODE = 'WS422';
    END CASE;
    RETURN jsonb_build_object('restored', item);
  END CASE;
  RETURN jsonb_build_object('release', jsonb_build_object('id', rel.id, 'publish_at', rel.publish_at, 'note', rel.note, 'changes', rel.changes,
    'cancelled_at', rel.cancelled_at, 'restored_from', rel.restored_from));
END $$;

-- ---------------------------------------------------------------- operational settings
CREATE FUNCTION app_private.site_admin_settings_save(p_action text, p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.app_user_id(); s public.app_site_settings; patch jsonb := coalesce(p->'settings', '{}'::jsonb); k text;
BEGIN
  IF jsonb_typeof(patch) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'settings_required' USING ERRCODE = 'WS422'; END IF;
  FOR k IN SELECT jsonb_object_keys(patch) LOOP
    IF NOT (CASE p_action
      WHEN 'settings_save' THEN k IN ('domains', 'primary_domain', 'tags', 'analytics')
      WHEN 'booking_save' THEN k IN ('booking', 'reservations')
      WHEN 'owners_save' THEN k IN ('owners') ELSE false END) THEN
      RAISE EXCEPTION 'unknown_setting: %', k USING ERRCODE = 'WS422';
    END IF;
  END LOOP;
  PERFORM app_private.site_require(CASE p_action WHEN 'settings_save' THEN 'website.settings.manage' WHEN 'booking_save' THEN 'website.booking.manage' ELSE 'website.owners.manage' END);
  SELECT * INTO s FROM public.app_site_settings WHERE id FOR UPDATE;
  IF (p->>'version')::int IS DISTINCT FROM s.version THEN RAISE EXCEPTION 'version_mismatch' USING ERRCODE = 'WS409'; END IF;
  BEGIN
    UPDATE public.app_site_settings SET
      domains = CASE WHEN patch ? 'domains' THEN ARRAY(SELECT y.x FROM (SELECT lower(btrim(e.x)) AS x, min(e.o) AS o
          FROM jsonb_array_elements_text(patch->'domains') WITH ORDINALITY e(x, o) WHERE btrim(e.x) <> '' GROUP BY 1) y ORDER BY y.o) ELSE domains END,
      primary_domain = CASE WHEN patch ? 'primary_domain' THEN lower(btrim(coalesce(patch->>'primary_domain', ''))) ELSE primary_domain END,
      tags = CASE WHEN patch ? 'tags' THEN patch->'tags' ELSE tags END,
      analytics = CASE WHEN patch ? 'analytics' THEN (patch->>'analytics')::boolean ELSE analytics END,
      booking = CASE WHEN patch ? 'booking' THEN patch->'booking' ELSE booking END,
      reservations = CASE WHEN patch ? 'reservations' THEN patch->>'reservations' ELSE reservations END,
      owners = CASE WHEN patch ? 'owners' THEN patch->'owners' ELSE owners END,
      version = version + 1, updated_by = me, updated_at = now()
    WHERE id RETURNING * INTO s;
  EXCEPTION WHEN check_violation OR invalid_text_representation OR not_null_violation OR invalid_parameter_value THEN
    RAISE EXCEPTION 'invalid_setting: %', SQLERRM USING ERRCODE = 'WS422';
  END;
  RETURN jsonb_build_object('settings', jsonb_build_object('published', s.published, 'published_at', s.published_at, 'domains', to_jsonb(s.domains),
    'primary_domain', s.primary_domain, 'tags', s.tags, 'booking', s.booking, 'reservations', s.reservations, 'owners', s.owners,
    'analytics', s.analytics, 'version', s.version, 'updated_at', s.updated_at));
END $$;

-- ---------------------------------------------------------------- visitors and results
CREATE FUNCTION app_private.site_admin_analytics(p jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_days int := least(greatest(coalesce((p->>'days')::int, 30), 1), 365); since timestamptz; tz text := app_private.site_tz();
  clients uuid[]; appts int; resv int;
BEGIN
  PERFORM app_private.site_require('website.analytics.view');
  since := date_trunc('day', now() AT TIME ZONE tz) AT TIME ZONE tz - make_interval(days => v_days - 1);
  SELECT array_agg(DISTINCT l.client_id) INTO clients FROM public.app_site_leads l WHERE l.created_at >= since AND l.client_id IS NOT NULL AND l.status <> 'spam';
  -- What happened next in Sales to the people who wrote from the site.
  SELECT count(DISTINCT app_private.sales_id(a.data->'client_id')) INTO appts FROM public.records a JOIN public.models m ON m.id = a.model_id
   WHERE m.name = 'appointments' AND a.created_at >= since AND app_private.sales_id(a.data->'client_id') = ANY (clients::text[]);
  SELECT count(DISTINCT app_private.sales_id(a.data->'client_id')) INTO resv FROM public.records a JOIN public.models m ON m.id = a.model_id
   WHERE m.name = 'reservations' AND a.created_at >= since AND app_private.sales_id(a.data->'client_id') = ANY (clients::text[]);
  RETURN jsonb_build_object(
    'days', v_days, 'since', since,
    'totals', (SELECT jsonb_build_object(
        'views', count(*) FILTER (WHERE kind = 'view'),
        'visits', count(DISTINCT (visitor, (at AT TIME ZONE tz)::date)) FILTER (WHERE kind = 'view'),
        'whatsapp', count(*) FILTER (WHERE kind = 'whatsapp'), 'calls', count(*) FILTER (WHERE kind = 'call'),
        'downloads', count(*) FILTER (WHERE kind = 'download'), 'shares', count(*) FILTER (WHERE kind = 'share'),
        'favorites', count(*) FILTER (WHERE kind = 'favorite'), 'tours', count(*) FILTER (WHERE kind IN ('tour', 'video')))
      FROM public.app_site_events WHERE at >= since),
    'requests', (SELECT jsonb_build_object('total', count(*), 'visit', count(*) FILTER (WHERE kind = 'visit'),
        'reservation', count(*) FILTER (WHERE kind = 'reservation'), 'brochure', count(*) FILTER (WHERE kind = 'brochure'),
        'clients', count(DISTINCT client_id))
      FROM public.app_site_leads WHERE created_at >= since AND status <> 'spam'),
    'funnel', jsonb_build_object('appointments', coalesce(appts, 0), 'reservations', coalesce(resv, 0)),
    'daily', coalesce((SELECT jsonb_agg(jsonb_build_object('date', to_char(d, 'YYYY-MM-DD'), 'views', coalesce(v.views, 0), 'visits', coalesce(v.visits, 0), 'requests', coalesce(r.n, 0)) ORDER BY d)
      FROM generate_series((since AT TIME ZONE tz)::date, (now() AT TIME ZONE tz)::date, interval '1 day') g(d)
      LEFT JOIN (SELECT (at AT TIME ZONE tz)::date AS day, count(*) FILTER (WHERE kind = 'view') AS views,
                        count(DISTINCT visitor) FILTER (WHERE kind = 'view') AS visits
                   FROM public.app_site_events WHERE at >= since GROUP BY 1) v ON v.day = g.d::date
      LEFT JOIN (SELECT (created_at AT TIME ZONE tz)::date AS day, count(*) AS n FROM public.app_site_leads
                  WHERE created_at >= since AND status <> 'spam' GROUP BY 1) r ON r.day = g.d::date), '[]'::jsonb),
    'sources', coalesce((SELECT jsonb_agg(jsonb_build_object('source', v.source, 'visits', v.visits, 'requests', coalesce(r.n, 0)) ORDER BY v.visits DESC, v.source) FROM (
        SELECT coalesce(e.source, 'direct') AS source, count(DISTINCT (e.visitor, (e.at AT TIME ZONE tz)::date)) AS visits
          FROM public.app_site_events e WHERE e.at >= since AND e.entry GROUP BY 1 ORDER BY 2 DESC LIMIT 12) v
      LEFT JOIN (SELECT app_private.site_source(l.attribution, l.referrer) AS source, count(*) AS n FROM public.app_site_leads l
                  WHERE l.created_at >= since AND l.status <> 'spam' GROUP BY 1) r ON r.source = v.source), '[]'::jsonb),
    'campaigns', coalesce((SELECT jsonb_agg(jsonb_build_object('campaign', v.campaign, 'visits', v.visits, 'requests', coalesce(r.n, 0)) ORDER BY v.visits DESC, v.campaign) FROM (
        SELECT e.campaign, count(DISTINCT (e.visitor, (e.at AT TIME ZONE tz)::date)) AS visits
          FROM public.app_site_events e WHERE e.at >= since AND e.entry AND e.campaign IS NOT NULL GROUP BY 1 ORDER BY 2 DESC LIMIT 12) v
      LEFT JOIN (SELECT coalesce(l.attribution->>'utm_campaign', l.campaign) AS campaign, count(*) AS n FROM public.app_site_leads l
                  WHERE l.created_at >= since AND l.status <> 'spam' GROUP BY 1) r ON r.campaign = v.campaign), '[]'::jsonb),
    'pages', coalesce((SELECT jsonb_agg(jsonb_build_object('path', path, 'views', n) ORDER BY n DESC, path) FROM (
        SELECT path, count(*) AS n FROM public.app_site_events WHERE at >= since AND kind = 'view' AND path IS NOT NULL GROUP BY path ORDER BY count(*) DESC LIMIT 12) z), '[]'::jsonb),
    'projects', coalesce((SELECT jsonb_agg(jsonb_build_object('project_id', z.project_id, 'name', coalesce(r.data->>'project_name', ''), 'views', z.n,
          'requests', (SELECT count(*) FROM public.app_site_leads l WHERE l.created_at >= since AND l.project_id = z.project_id AND l.status <> 'spam')) ORDER BY z.n DESC) FROM (
        SELECT project_id, count(*) AS n FROM public.app_site_events WHERE at >= since AND kind = 'view' AND project_id IS NOT NULL GROUP BY project_id ORDER BY count(*) DESC LIMIT 10) z
        LEFT JOIN public.records r ON r.id = z.project_id), '[]'::jsonb),
    'units', coalesce((SELECT jsonb_agg(jsonb_build_object('unit_id', z.unit_id, 'code', coalesce(r.data->>'unit_code', ''), 'views', z.n) ORDER BY z.n DESC) FROM (
        SELECT unit_id, count(*) AS n FROM public.app_site_events WHERE at >= since AND kind = 'view' AND unit_id IS NOT NULL GROUP BY unit_id ORDER BY count(*) DESC LIMIT 10) z
        LEFT JOIN public.records r ON r.id = z.unit_id), '[]'::jsonb),
    'devices', coalesce((SELECT jsonb_object_agg(coalesce(device, 'unknown'), n) FROM (
        SELECT device, count(DISTINCT (visitor, (at AT TIME ZONE tz)::date)) AS n FROM public.app_site_events WHERE at >= since AND kind = 'view' GROUP BY device) z), '{}'::jsonb),
    'countries', coalesce((SELECT jsonb_agg(jsonb_build_object('country', country, 'visits', n) ORDER BY n DESC) FROM (
        SELECT country, count(DISTINCT (visitor, (at AT TIME ZONE tz)::date)) AS n FROM public.app_site_events WHERE at >= since AND kind = 'view' AND country IS NOT NULL
         GROUP BY country ORDER BY 2 DESC LIMIT 8) z), '[]'::jsonb),
    'languages', coalesce((SELECT jsonb_object_agg(coalesce(lang, 'ar'), n) FROM (
        SELECT lang, count(*) AS n FROM public.app_site_events WHERE at >= since AND kind = 'view' GROUP BY lang) z), '{}'::jsonb));
END $$;

-- ---------------------------------------------------------------- the one entry point
CREATE FUNCTION public.app_site_admin(p_action text, p jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE
  me uuid := app_private.app_user_id(); lim int; n int := 0; item jsonb; l public.app_site_leads; result text; snap jsonb; pg jsonb; cfg jsonb;
  sp public.app_site_projects; m public.app_site_media; lk public.app_site_links; v_code text;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501'; END IF;
  CASE p_action
  WHEN 'get' THEN RETURN app_private.site_admin_get();

  WHEN 'page_get' THEN
    PERFORM app_private.site_require('website.view');
    RETURN jsonb_build_object('page', (SELECT to_jsonb(x) FROM public.app_site_pages x
      WHERE (p ? 'id' AND x.id = app_private.site_uuid(p->>'id')) OR (NOT p ? 'id' AND x.kind = p->>'kind' AND x.kind IN ('home', 'about', 'contact', 'privacy', 'terms'))));
  WHEN 'page_save' THEN RETURN app_private.site_admin_page_save(p);
  WHEN 'page_delete' THEN RETURN app_private.site_admin_page_delete(p);
  WHEN 'site_save' THEN RETURN app_private.site_admin_site_save(p);

  WHEN 'project_get' THEN
    PERFORM app_private.site_require('website.view');
    RETURN jsonb_build_object('site', (SELECT to_jsonb(q) FROM public.app_site_projects q WHERE q.project_id = app_private.site_uuid(p->>'project_id')));
  WHEN 'project_save' THEN RETURN app_private.site_admin_project_save(p);

  WHEN 'publish', 'rollback', 'cancel_release', 'set_online', 'restore' THEN RETURN app_private.site_admin_publish(p_action, p);
  WHEN 'settings_save', 'booking_save', 'owners_save' THEN RETURN app_private.site_admin_settings_save(p_action, p);
  WHEN 'analytics' THEN RETURN app_private.site_admin_analytics(p);

  WHEN 'releases' THEN
    PERFORM app_private.site_require('website.view');
    lim := least(greatest(coalesce((p->>'limit')::int, 30), 1), 100);
    RETURN jsonb_build_object('releases', coalesce((SELECT jsonb_agg(x.j ORDER BY x.id DESC) FROM (
      SELECT r.id, jsonb_build_object('id', r.id, 'publish_at', r.publish_at, 'created_at', r.created_at, 'note', r.note, 'changes', r.changes,
          'cancelled_at', r.cancelled_at, 'restored_from', r.restored_from,
          'by', (SELECT coalesce(nullif(u.name_ar, ''), nullif(u.name_en, ''), u.email) FROM public.users u WHERE u.id = r.created_by)) AS j
        FROM public.app_site_releases r WHERE nullif(p->>'before', '') IS NULL OR r.id < (p->>'before')::int
       ORDER BY r.id DESC LIMIT lim) x), '[]'::jsonb), 'live', (SELECT id FROM app_private.site_live_release()));

  WHEN 'preview_data' THEN
    -- What the builder draws with: the drafts, and an unsaved page in place of its saved copy.
    PERFORM app_private.site_require('website.view');
    snap := app_private.site_draft_snapshot();
    IF jsonb_typeof(p->'page') = 'object' AND pg_column_size(p->'page') <= 400000 THEN
      pg := app_private.site_page_payload(snap, p->'page');
    END IF;
    IF app_private.site_uuid(p->>'project_id') IS NOT NULL THEN
      SELECT x INTO cfg FROM jsonb_array_elements(coalesce(snap->'projects', '[]'::jsonb)) x WHERE x->>'project_id' = p->>'project_id';
      IF cfg IS NULL THEN
        -- A project page not in the next release yet is previewed from its draft row.
        SELECT jsonb_build_object('project_id', q.project_id, 'slug', q.slug, 'sort', q.sort, 'name', jsonb_build_object('ar', q.name_ar, 'en', q.name_en),
            'summary', jsonb_build_object('ar', q.summary_ar, 'en', q.summary_en),
            'seo', jsonb_build_object('title_ar', q.seo_title_ar, 'title_en', q.seo_title_en, 'description_ar', q.seo_description_ar, 'description_en', q.seo_description_en),
            'cover', q.cover_image, 'gallery', to_jsonb(q.gallery), 'price_display', q.price_display, 'blocks', q.blocks)
          INTO cfg FROM public.app_site_projects q WHERE q.project_id = app_private.site_uuid(p->>'project_id');
        cfg := coalesce(cfg, jsonb_build_object('project_id', p->>'project_id', 'slug', 'preview', 'sort', 100, 'name', jsonb_build_object('ar', '', 'en', ''),
          'gallery', '[]'::jsonb, 'price_display', 'default'));
      END IF;
    END IF;
    RETURN jsonb_build_object('site', app_private.site_payload(true), 'page', pg,
      'project', CASE WHEN cfg IS NOT NULL THEN app_private.site_project_detail(cfg, coalesce(snap->'site', '{}'::jsonb)) END);

  -- -------------------------------------------------------------- media
  WHEN 'media_list' THEN
    PERFORM app_private.site_require('website.view');
    lim := least(greatest(coalesce((p->>'limit')::int, 60), 1), 200);
    RETURN jsonb_build_object('media', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC, x.path) FROM (
      SELECT * FROM public.app_site_media WHERE (nullif(p->>'kind', '') IS NULL OR kind = p->>'kind')
         AND (nullif(p->>'before_at', '') IS NULL OR (created_at, path) < ((p->>'before_at')::timestamptz, p->>'before_path'))
       ORDER BY created_at DESC, path LIMIT lim) x), '[]'::jsonb));
  WHEN 'media_add' THEN
    IF NOT app_private.site_can_upload() THEN RAISE EXCEPTION 'permission_required: website.content.edit' USING ERRCODE = 'WS403'; END IF;
    BEGIN
      INSERT INTO public.app_site_media(path, kind, name, alt_ar, alt_en, bytes, width, height, created_by)
      VALUES (p->>'path', p->>'kind', left(btrim(coalesce(p->>'name', '')), 200), left(btrim(coalesce(p->>'alt_ar', '')), 300), left(btrim(coalesce(p->>'alt_en', '')), 300),
              (p->>'bytes')::int, (p->>'width')::int, (p->>'height')::int, me)
      ON CONFLICT (path) DO NOTHING RETURNING * INTO m;
    EXCEPTION WHEN check_violation OR not_null_violation OR invalid_text_representation THEN RAISE EXCEPTION 'invalid_file: %', SQLERRM USING ERRCODE = 'WS422';
    END;
    RETURN jsonb_build_object('media', to_jsonb(m));
  WHEN 'media_update' THEN
    IF NOT app_private.site_can_upload() THEN RAISE EXCEPTION 'permission_required: website.content.edit' USING ERRCODE = 'WS403'; END IF;
    UPDATE public.app_site_media SET name = left(btrim(coalesce(p->>'name', name)), 200), alt_ar = left(btrim(coalesce(p->>'alt_ar', alt_ar)), 300),
      alt_en = left(btrim(coalesce(p->>'alt_en', alt_en)), 300) WHERE path = p->>'path' RETURNING * INTO m;
    RETURN jsonb_build_object('media', to_jsonb(m));
  WHEN 'media_delete' THEN
    -- The browser removes the file through the storage API first; this forgets it.
    IF NOT app_private.site_can_upload() THEN RAISE EXCEPTION 'permission_required: website.content.edit' USING ERRCODE = 'WS403'; END IF;
    DELETE FROM public.app_site_media WHERE path = p->>'path';
    RETURN jsonb_build_object('deleted', p->>'path');

  -- -------------------------------------------------------------- old addresses
  WHEN 'redirects' THEN
    PERFORM app_private.site_require('website.view');
    lim := least(greatest(coalesce((p->>'limit')::int, 200), 1), 1000);
    RETURN jsonb_build_object('redirects', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.from_path) FROM (
      SELECT from_path, to_path, hits, last_hit_at, created_at FROM public.app_site_redirects
       WHERE from_path > coalesce(p->>'after', '') ORDER BY from_path LIMIT lim) x), '[]'::jsonb));
  WHEN 'redirects_save' THEN
    PERFORM app_private.site_require('website.settings.manage');
    IF jsonb_array_length(coalesce(p->'upsert', '[]'::jsonb)) + jsonb_array_length(coalesce(p->'delete', '[]'::jsonb)) > 2000 THEN
      RAISE EXCEPTION 'too_many: at most 2000 addresses at once' USING ERRCODE = 'WS422';
    END IF;
    BEGIN
      DELETE FROM public.app_site_redirects WHERE from_path IN (SELECT jsonb_array_elements_text(coalesce(p->'delete', '[]'::jsonb)));
      FOR item IN SELECT * FROM jsonb_array_elements(coalesce(p->'upsert', '[]'::jsonb)) LOOP
        INSERT INTO public.app_site_redirects(from_path, to_path, created_by) VALUES (item->>'from', item->>'to', me)
        ON CONFLICT (from_path) DO UPDATE SET to_path = excluded.to_path;
        n := n + 1;
      END LOOP;
    EXCEPTION WHEN check_violation OR not_null_violation THEN
      RAISE EXCEPTION 'invalid_address: %', SQLERRM USING ERRCODE = 'WS422';
    END;
    RETURN jsonb_build_object('saved', n, 'total', (SELECT count(*) FROM public.app_site_redirects));

  -- -------------------------------------------------------------- short links
  WHEN 'links' THEN
    PERFORM app_private.site_require('website.view');
    RETURN jsonb_build_object('links', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC) FROM public.app_site_links x), '[]'::jsonb));
  WHEN 'link_save' THEN
    PERFORM app_private.site_require('website.campaigns.manage');
    item := p->'link';
    v_code := lower(btrim(coalesce(item->>'code', '')));
    BEGIN
      IF nullif(p->>'old_code', '') IS NOT NULL AND p->>'old_code' <> v_code THEN
        -- A printed code must keep working: codes are never renamed.
        RAISE EXCEPTION 'code_fixed' USING ERRCODE = 'WS409';
      END IF;
      INSERT INTO public.app_site_links AS t(code, label, target, utm, active, created_by)
      VALUES (v_code, btrim(coalesce(item->>'label', '')), coalesce(item->'target', '{}'::jsonb), coalesce(item->'utm', '{}'::jsonb),
              coalesce((item->>'active')::boolean, true), me)
      ON CONFLICT (code) DO UPDATE SET label = excluded.label, target = excluded.target, utm = excluded.utm, active = excluded.active, updated_at = now()
        WHERE nullif(p->>'old_code', '') IS NOT NULL
      RETURNING * INTO lk;
      IF lk.code IS NULL THEN RAISE EXCEPTION 'code_taken' USING ERRCODE = 'WS409'; END IF;
    EXCEPTION WHEN check_violation OR not_null_violation THEN RAISE EXCEPTION 'invalid_link: %', SQLERRM USING ERRCODE = 'WS422';
    END;
    RETURN jsonb_build_object('link', to_jsonb(lk));
  WHEN 'link_delete' THEN
    PERFORM app_private.site_require('website.campaigns.manage');
    DELETE FROM public.app_site_links WHERE code = lower(p->>'code');
    RETURN jsonb_build_object('deleted', lower(p->>'code'));

  -- -------------------------------------------------------------- requests
  WHEN 'leads' THEN
    PERFORM app_private.site_require('website.leads.view');
    lim := least(greatest(coalesce((p->>'limit')::int, 50), 1), 200);
    RETURN jsonb_build_object('leads', coalesce((SELECT jsonb_agg(x.j ORDER BY x.created_at DESC, x.id DESC) FROM (
      SELECT l2.created_at, l2.id, jsonb_strip_nulls(jsonb_build_object(
          'id', l2.id, 'created_at', l2.created_at, 'kind', l2.kind, 'name', l2.name, 'phone', l2.phone, 'email', l2.email,
          'message', l2.message, 'preferred_time', l2.preferred_time, 'visit_at', l2.visit_at, 'fields', l2.fields, 'lang', l2.lang,
          'page_path', l2.page_path, 'landing_path', l2.landing_path, 'referrer', l2.referrer, 'attribution', l2.attribution,
          'source', app_private.site_source(l2.attribution, l2.referrer), 'campaign', l2.campaign, 'document', l2.document,
          'consent_marketing', l2.consent_marketing, 'status', l2.status, 'error', l2.error, 'client_id', l2.client_id, 'task_id', l2.task_id,
          'client_name', (SELECT cr.data->>'client_name' FROM public.records cr WHERE cr.id = l2.client_id),
          'project_id', l2.project_id, 'project_name', (SELECT pr.data->>'project_name' FROM public.records pr WHERE pr.id = l2.project_id),
          'unit_id', l2.unit_id, 'unit_code', (SELECT ur.data->>'unit_code' FROM public.records ur WHERE ur.id = l2.unit_id),
          'handled_at', l2.handled_at)) AS j
        FROM public.app_site_leads l2
       WHERE (nullif(p->>'status', '') IS NULL OR l2.status = p->>'status')
         AND (nullif(p->>'kind', '') IS NULL OR l2.kind = p->>'kind')
         AND (nullif(p->>'before_at', '') IS NULL OR (l2.created_at, l2.id) < ((p->>'before_at')::timestamptz, (p->>'before_id')::uuid))
         AND app_private.sees('website', 'website.leads.view', app_private.site_lead_owner(l2.client_id))
       ORDER BY l2.created_at DESC, l2.id DESC LIMIT lim) x), '[]'::jsonb));

  WHEN 'lead_retry', 'lead_spam' THEN
    PERFORM app_private.site_require('website.leads.manage');
    SELECT * INTO l FROM public.app_site_leads WHERE id = app_private.site_uuid(p->>'id') FOR UPDATE;
    IF NOT FOUND OR NOT app_private.sees('website', 'website.leads.view', app_private.site_lead_owner(l.client_id)) THEN
      RAISE EXCEPTION 'request_not_found' USING ERRCODE = 'WS403';
    END IF;
    IF p_action = 'lead_spam' THEN
      UPDATE public.app_site_leads SET status = CASE WHEN coalesce((p->>'spam')::boolean, true) THEN 'spam'
          WHEN client_id IS NOT NULL THEN 'in_sales' ELSE 'needs_review' END, handled_by = me, handled_at = now()
       WHERE id = l.id;
      result := (SELECT status FROM public.app_site_leads WHERE id = l.id);
    ELSE
      IF l.status = 'in_sales' THEN RAISE EXCEPTION 'already_in_sales' USING ERRCODE = 'WS409'; END IF;
      result := app_private.site_lead_to_sales(l.id);
      UPDATE public.app_site_leads SET handled_by = me, handled_at = now() WHERE id = l.id;
    END IF;
    RETURN jsonb_build_object('status', result);

  ELSE
    IF p_action LIKE 'owner\_%' THEN RETURN app_private.site_owner_admin(p_action, p); END IF;
    RAISE EXCEPTION 'unknown_action: %', p_action USING ERRCODE = 'WS400';
  END CASE;
END $$;

REVOKE ALL ON FUNCTION public.app_site_admin(text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_site_admin(text, jsonb) TO authenticated, service_role;
DO $revoke$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['site_require(text)', 'site_lead_owner(uuid)', 'site_rename_redirects(jsonb,jsonb,uuid)', 'site_can_json()',
    'site_admin_get()', 'site_admin_page_save(jsonb)', 'site_admin_page_delete(jsonb)', 'site_admin_site_save(jsonb)', 'site_admin_project_save(jsonb)',
    'site_admin_publish(text,jsonb)', 'site_admin_settings_save(text,jsonb)', 'site_admin_analytics(jsonb)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION app_private.%s FROM PUBLIC, anon, authenticated', f);
  END LOOP;
END $revoke$;

NOTIFY pgrst, 'reload schema';
COMMIT;

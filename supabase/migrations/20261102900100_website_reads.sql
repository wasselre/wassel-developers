-- The company website, part 2 (20261102900000): what the public site reads and sends.
--
-- * Content comes from the live release (app_site_releases: the newest one due and not
--   cancelled), or from the drafts in a staff preview. Facts are always live: names,
--   place, status, counts, ranges, units and payment plans from the rows the sales team
--   keeps. Notes, costs, people, client data and private files never leave.
-- * A blocked unit never shows (a management hold is blocked too); a unit that is not
--   available never shows a price; a project with nothing available shows no range.
-- * Visit slots come from the site's visit hours, less what is already booked: visit
--   requests from the site and appointments in Sales at the same time.
-- * A request is stored first, then handed to Sales the way an ad lead is
--   (20261019180000_ad_leads.sql): sales_intake with source 'website', then the client's
--   open call task is brought forward and labelled «الموقع: …», or one is opened, timed
--   by the new-lead rule, and its holder is told to call. When Sales refuses (two
--   clients share the number) the request waits as needs_review with the reason.
-- * Visit counts: one row per page view or action, rate-limited, pruned after 400 days.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- small readers
CREATE FUNCTION app_private.site_text(p jsonb, p_max integer) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN jsonb_typeof(p) IN ('string', 'number') THEN nullif(left(btrim(p #>> '{}'), p_max), '') END
$$;

CREATE FUNCTION app_private.site_num(p jsonb) RETURNS numeric
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN jsonb_typeof(p) = 'number' THEN (p #>> '{}')::numeric
              WHEN jsonb_typeof(p) = 'string' AND (p #>> '{}') ~ '^\s*-?[0-9]+(\.[0-9]+)?\s*$' THEN btrim(p #>> '{}')::numeric END
$$;

CREATE FUNCTION app_private.site_uuid(p text) RETURNS uuid
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN p ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN p::uuid END
$$;

-- A dropdown value with its two labels; the value itself when the field has no such option.
CREATE FUNCTION app_private.site_label(p_map jsonb, p_value text) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN nullif(btrim(coalesce(p_value, '')), '') IS NULL THEN NULL
    ELSE jsonb_build_object('value', p_value, 'ar', coalesce(p_map->p_value->>'ar', p_value), 'en', coalesce(p_map->p_value->>'en', p_value)) END
$$;

-- {value: {ar, en, i}} for one field's options; i is the option's place in the list.
CREATE FUNCTION app_private.site_options(p_model text, p_field text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(jsonb_object_agg(x.v, x.j), '{}'::jsonb) FROM (
    SELECT DISTINCT ON (o->>'value') o->>'value' AS v, jsonb_build_object(
        'ar', coalesce(nullif(o->>'label_ar', ''), o->>'value'),
        'en', coalesce(nullif(o->>'label_en', ''), nullif(o->>'label_ar', ''), o->>'value'),
        'i', n) AS j
      FROM public.models m,
           jsonb_array_elements(coalesce(m.schema->'sections', '[]'::jsonb)) s,
           jsonb_array_elements(coalesce(s->'fields', '[]'::jsonb)) f,
           jsonb_array_elements(CASE WHEN jsonb_typeof(f->'options') = 'array' THEN f->'options' ELSE '[]'::jsonb END) WITH ORDINALITY opt(o, n)
     WHERE m.name = p_model AND f->>'name' = p_field AND nullif(o->>'value', '') IS NOT NULL
     ORDER BY o->>'value', n) x
$$;

-- City and district names in both languages (frozen tables; absent on a blank database).
CREATE FUNCTION app_private.site_place(p_location jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE city jsonb; district jsonb; cid text; did text;
BEGIN
  IF jsonb_typeof(p_location) IS DISTINCT FROM 'object' THEN RETURN NULL; END IF;
  cid := nullif(btrim(p_location->>'city'), ''); did := nullif(btrim(p_location->>'district'), '');
  IF cid ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    IF to_regclass('public.cities') IS NOT NULL THEN
      EXECUTE 'SELECT jsonb_build_object(''ar'', name_ar, ''en'', coalesce(nullif(name_en, ''''), name_ar)) FROM public.cities WHERE id = $1::uuid'
        INTO city USING cid;
    END IF;
  ELSIF cid IS NOT NULL THEN city := jsonb_build_object('ar', left(cid, 80), 'en', left(cid, 80));
  END IF;
  IF did ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    IF to_regclass('public.districts') IS NOT NULL THEN
      EXECUTE 'SELECT jsonb_build_object(''ar'', name_ar, ''en'', coalesce(nullif(name_en, ''''), name_ar)) FROM public.districts WHERE id = $1::uuid'
        INTO district USING did;
    END IF;
  ELSIF did IS NOT NULL THEN district := jsonb_build_object('ar', left(did, 80), 'en', left(did, 80));
  END IF;
  RETURN jsonb_strip_nulls(jsonb_build_object('city', city, 'district', district));
END $$;

-- What a customer is told about a unit. Blocked units (a management hold included) are
-- not for sale: no state, never shown.
CREATE FUNCTION app_private.site_unit_state(p text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE p WHEN 'available' THEN 'available' WHEN 'under_offer' THEN 'on_hold' WHEN 'requested_reservation' THEN 'on_hold'
    WHEN 'reserved' THEN 'reserved' WHEN 'sold' THEN 'sold' WHEN 'blocked' THEN NULL ELSE 'unknown' END
$$;

-- The rows of a table field (features, services, landmarks…): a short text, its group,
-- and a second detail when the row has one (a landmark's distance, a guarantee's years).
CREATE FUNCTION app_private.site_rows(p jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('text', t.txt, 'group', t.grp, 'detail', t.det)) ORDER BY t.ord), '[]'::jsonb)
    FROM (
      SELECT a.ord,
        (SELECT left(btrim(e.v), 300) FROM jsonb_each_text(a.x) e(k, v)
          WHERE e.k NOT LIKE '\_%' AND e.k NOT IN ('keywords', 'category', 'group') AND nullif(btrim(e.v), '') IS NOT NULL
          ORDER BY CASE WHEN e.k IN ('feature', 'service', 'guarantee', 'name', 'title', 'label', 'landmark') THEN 0 ELSE 1 END, e.k LIMIT 1) AS txt,
        (SELECT left(btrim(e.v), 80) FROM jsonb_each_text(a.x) e(k, v)
          WHERE e.k IN ('distance', 'duration', 'time', 'years', 'period', 'value') AND nullif(btrim(e.v), '') IS NOT NULL
          ORDER BY e.k LIMIT 1) AS det,
        left(nullif(btrim(coalesce(a.x->>'keywords', a.x->>'category', a.x->>'group')), ''), 120) AS grp
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p) = 'array' THEN p ELSE '[]'::jsonb END) WITH ORDINALITY a(x, ord)
      WHERE jsonb_typeof(a.x) = 'object' AND a.ord <= 80
    ) t
   WHERE t.txt IS NOT NULL
$$;

-- The address of a unit page: its unit code, else the start of its id.
CREATE FUNCTION app_private.site_unit_ref(p_id uuid, p_data jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT lower(coalesce(nullif(btrim(regexp_replace(coalesce(p_data->>'unit_code', ''), '[^A-Za-z0-9]+', '-', 'g'), '-'), ''), 'u-' || left(p_id::text, 8)))
$$;

CREATE FUNCTION app_private.site_unit_json(p_id uuid, p_data jsonb, p_updated timestamptz, p_maps jsonb, p_show_price boolean) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_strip_nulls(jsonb_build_object(
    'id', p_id,
    'ref', app_private.site_unit_ref(p_id, p_data),
    'code', app_private.site_text(p_data->'unit_code', 40),
    'number', app_private.site_text(p_data->'unit_number', 20),
    'model', app_private.site_text(p_data->'unit_model', 40),
    'building', app_private.site_text(p_data->'building_number', 40),
    'block', app_private.site_text(p_data->'block', 40),
    'type', app_private.site_label(p_maps->'unit_type', p_data->>'unit_type'),
    'floor', app_private.site_label(p_maps->'floor', p_data->>'floor'),
    'floor_no', (p_maps->'floor'->(p_data->>'floor')->>'i')::int,
    'bedrooms', app_private.site_num(p_data->'bedrooms'),
    'bathrooms', app_private.site_num(p_data->'bathrooms'),
    'area', coalesce(app_private.site_num(p_data->'unit_area'), app_private.site_num(p_data->'total_area')),
    'total_area', app_private.site_num(p_data->'total_area'),
    'private_area', app_private.site_num(p_data->'private_area'),
    'yard_area', app_private.site_num(p_data->'yard_area'),
    'balcony_area', app_private.site_num(p_data->'balcony_area'),
    'terrace_area', app_private.site_num(p_data->'terrace_area'),
    'view', app_private.site_text(p_data->'view', 120),
    'components', (SELECT jsonb_agg(app_private.site_label(p_maps->'unit_components', c))
      FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(p_data->'unit_components') = 'array' THEN p_data->'unit_components' ELSE '[]'::jsonb END) c),
    'facade', (SELECT jsonb_agg(app_private.site_label(p_maps->'facade', c))
      FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(p_data->'facade') = 'array' THEN p_data->'facade' ELSE '[]'::jsonb END) c),
    'state', app_private.site_unit_state(p_data->>'unit_status'),
    'price', CASE WHEN p_show_price AND p_data->>'unit_status' = 'available' AND app_private.site_num(p_data->'total_price') > 0
      THEN app_private.site_num(p_data->'total_price') END,
    'updated_at', p_updated))
$$;

-- Every option list the site's units and projects use, read once per answer.
CREATE FUNCTION app_private.site_maps() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object(
    'unit_type', app_private.site_options('units', 'unit_type'),
    'floor', app_private.site_options('units', 'floor'),
    'unit_components', app_private.site_options('units', 'unit_components'),
    'facade', app_private.site_options('units', 'facade'),
    'project_status', app_private.site_options('all_projects', 'project_status'),
    'construction_status', app_private.site_options('all_projects', 'construction_status'),
    'unit_types', app_private.site_options('all_projects', 'unit_types'))
$$;

-- The units of some projects, with what the site may say about each.
CREATE FUNCTION app_private.site_units_of(p_projects uuid[]) RETURNS TABLE(project_id uuid, id uuid, data jsonb, updated_at timestamptz, created_at timestamptz, state text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.site_uuid(app_private.sales_id(u.data->'project_id')), u.id, u.data, u.updated_at, u.created_at, app_private.site_unit_state(u.data->>'unit_status')
    FROM public.records u JOIN public.models um ON um.id = u.model_id
   WHERE um.name = 'units' AND app_private.sales_id(u.data->'project_id') = ANY (p_projects::text[])
$$;

-- A project page's price choice: its own, else the site's.
CREATE FUNCTION app_private.site_price_policy(p_cfg jsonb, p_site jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN p_cfg->>'price_display' IN ('unit', 'range', 'hidden') THEN p_cfg->>'price_display'
              WHEN p_site->>'price_display' IN ('unit', 'range', 'hidden') THEN p_site->>'price_display' ELSE 'unit' END
$$;

-- ---------------------------------------------------------------- the content on show
-- The drafts as one snapshot, in the shape a release freezes.
CREATE FUNCTION app_private.site_draft_snapshot() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object(
    'v', 2,
    'site', (SELECT draft FROM public.app_site_settings WHERE id),
    'pages', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', p.id, 'kind', p.kind, 'slug', p.slug, 'sort', p.sort,
        'title', jsonb_build_object('ar', p.title_ar, 'en', p.title_en),
        'seo', p.seo, 'blocks', p.blocks, 'settings', p.settings, 'updated_at', p.updated_at) ORDER BY p.sort, p.created_at, p.id)
      FROM public.app_site_pages p WHERE p.enabled), '[]'::jsonb),
    'projects', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'project_id', q.project_id, 'slug', q.slug, 'sort', q.sort,
        'name', jsonb_build_object('ar', q.name_ar, 'en', q.name_en),
        'summary', jsonb_build_object('ar', q.summary_ar, 'en', q.summary_en),
        'seo', jsonb_build_object('title_ar', q.seo_title_ar, 'title_en', q.seo_title_en, 'description_ar', q.seo_description_ar, 'description_en', q.seo_description_en),
        'cover', q.cover_image, 'gallery', to_jsonb(q.gallery), 'price_display', q.price_display, 'blocks', q.blocks,
        'updated_at', q.updated_at) ORDER BY q.sort, q.created_at, q.project_id)
      FROM public.app_site_projects q
      JOIN public.records r ON r.id = q.project_id
      JOIN public.models m ON m.id = r.model_id AND m.name = 'all_projects'
     WHERE q.enabled), '[]'::jsonb))
$$;

-- The release on show now: the newest one due and not cancelled.
CREATE FUNCTION app_private.site_live_release(OUT id integer, OUT snapshot jsonb, OUT publish_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT r.id, r.snapshot, r.publish_at FROM public.app_site_releases r
   WHERE r.cancelled_at IS NULL AND r.publish_at <= now()
   ORDER BY r.publish_at DESC, r.id DESC LIMIT 1
$$;

-- What a preview or the site shows: {release, snapshot}.
CREATE FUNCTION app_private.site_content(p_preview boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE live record;
BEGIN
  IF p_preview THEN RETURN jsonb_build_object('release', NULL, 'snapshot', app_private.site_draft_snapshot()); END IF;
  SELECT * INTO live FROM app_private.site_live_release();
  RETURN jsonb_build_object('release', live.id, 'snapshot', coalesce(live.snapshot, jsonb_build_object('v', 2, 'site', '{}'::jsonb, 'pages', '[]'::jsonb, 'projects', '[]'::jsonb)));
END $$;

-- ---------------------------------------------------------------- projects as the site shows them
-- Cards for the projects of a snapshot, in one pass over their units.
CREATE FUNCTION app_private.site_cards(p_cfgs jsonb, p_site jsonb) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH maps AS (SELECT app_private.site_maps() AS m),
  cfg AS (
    SELECT app_private.site_uuid(c->>'project_id') AS id, c, x.ord FROM jsonb_array_elements(coalesce(p_cfgs, '[]'::jsonb)) WITH ORDINALITY x(c, ord)
  ),
  rec AS (
    SELECT cfg.id, cfg.c, cfg.ord, r.data AS d, r.updated_at FROM cfg
      JOIN public.records r ON r.id = cfg.id JOIN public.models m ON m.id = r.model_id AND m.name = 'all_projects'
  ),
  u AS (SELECT * FROM app_private.site_units_of(ARRAY(SELECT id FROM rec))),
  st AS (
    SELECT u.project_id,
      count(*) FILTER (WHERE state IS NOT NULL) AS total,
      count(*) FILTER (WHERE state = 'available') AS available,
      count(*) FILTER (WHERE state IN ('on_hold', 'reserved')) AS reserved,
      count(*) FILTER (WHERE state = 'sold') AS sold,
      min(app_private.site_num(data->'total_price')) FILTER (WHERE state = 'available' AND app_private.site_num(data->'total_price') > 0) AS price_min,
      max(app_private.site_num(data->'total_price')) FILTER (WHERE state = 'available' AND app_private.site_num(data->'total_price') > 0) AS price_max,
      min(coalesce(app_private.site_num(data->'unit_area'), app_private.site_num(data->'total_area')))
        FILTER (WHERE state IS NOT NULL AND coalesce(app_private.site_num(data->'unit_area'), app_private.site_num(data->'total_area')) > 0) AS area_min,
      max(coalesce(app_private.site_num(data->'unit_area'), app_private.site_num(data->'total_area')))
        FILTER (WHERE state IS NOT NULL AND coalesce(app_private.site_num(data->'unit_area'), app_private.site_num(data->'total_area')) > 0) AS area_max,
      min(app_private.site_num(data->'bedrooms')) FILTER (WHERE state IS NOT NULL AND app_private.site_num(data->'bedrooms') >= 0) AS bed_min,
      max(app_private.site_num(data->'bedrooms')) FILTER (WHERE state IS NOT NULL AND app_private.site_num(data->'bedrooms') >= 0) AS bed_max,
      max(updated_at) AS units_updated
    FROM u GROUP BY u.project_id
  )
  SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'id', rec.id, 'slug', rec.c->>'slug', 'sort', coalesce((rec.c->>'sort')::int, 100), 'published', true,
      'name', jsonb_build_object(
        'ar', coalesce(nullif(btrim(rec.c->'name'->>'ar'), ''), nullif(btrim(rec.d->>'project_name'), ''), rec.c->>'slug'),
        'en', coalesce(nullif(btrim(rec.c->'name'->>'en'), ''),
          CASE WHEN coalesce(rec.d->>'project_name', '') !~ '[ء-ي]' THEN nullif(btrim(rec.d->>'project_name'), '') END,
          nullif(btrim(rec.c->'name'->>'ar'), ''), nullif(btrim(rec.d->>'project_name'), ''), rec.c->>'slug')),
      'summary', rec.c->'summary', 'seo', rec.c->'seo',
      'cover', coalesce(rec.c->>'cover', rec.c->'gallery'->>0),
      'place', app_private.site_place(rec.d->'location'),
      'status', app_private.site_label(maps.m->'project_status', rec.d->>'project_status'),
      'construction', app_private.site_label(maps.m->'construction_status', rec.d->>'construction_status'),
      'unit_types', (SELECT jsonb_agg(app_private.site_label(maps.m->'unit_types', t))
        FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(rec.d->'unit_types') = 'array' THEN rec.d->'unit_types' ELSE '[]'::jsonb END) t),
      'counts', jsonb_build_object('total', coalesce(st.total, 0), 'available', coalesce(st.available, 0), 'reserved', coalesce(st.reserved, 0), 'sold', coalesce(st.sold, 0)),
      'price', CASE WHEN app_private.site_price_policy(rec.c, p_site) IN ('unit', 'range') AND st.price_min IS NOT NULL
        THEN jsonb_build_object('min', st.price_min, 'max', st.price_max) END,
      'area', CASE WHEN st.area_min IS NOT NULL THEN jsonb_build_object('min', st.area_min, 'max', st.area_max) END,
      'bedrooms', CASE WHEN st.bed_min IS NOT NULL THEN jsonb_build_object('min', st.bed_min, 'max', st.bed_max) END,
      'price_display', app_private.site_price_policy(rec.c, p_site),
      'handover', CASE WHEN rec.d->>'handover_date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(rec.d->>'handover_date', 10)
                       WHEN rec.d->>'planned_delivery_date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(rec.d->>'planned_delivery_date', 10) END,
      'progress', CASE WHEN app_private.site_num(rec.d->'construction_progress') BETWEEN 0 AND 100 THEN app_private.site_num(rec.d->'construction_progress') END,
      'updated_at', greatest(nullif(rec.c->>'updated_at', '')::timestamptz, rec.updated_at, st.units_updated)))
    ORDER BY coalesce((rec.c->>'sort')::int, 100), rec.ord), '[]'::jsonb)
  FROM rec CROSS JOIN maps LEFT JOIN st ON st.project_id = rec.id
$$;

-- One project page: its card, the page's own words and blocks, and the live details.
CREATE FUNCTION app_private.site_project_detail(p_cfg jsonb, p_site jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE pid uuid := app_private.site_uuid(p_cfg->>'project_id'); d jsonb; card jsonb; maps jsonb; policy text; units jsonb; plans jsonb;
BEGIN
  SELECT r.data INTO d FROM public.records r JOIN public.models m ON m.id = r.model_id WHERE r.id = pid AND m.name = 'all_projects';
  IF d IS NULL THEN RETURN NULL; END IF;
  card := app_private.site_cards(jsonb_build_array(p_cfg), p_site)->0;
  maps := app_private.site_maps();
  policy := app_private.site_price_policy(p_cfg, p_site);
  SELECT coalesce(jsonb_agg(app_private.site_unit_json(u.id, u.data, u.updated_at, maps, policy = 'unit')
           ORDER BY CASE u.state WHEN 'available' THEN 0 WHEN 'on_hold' THEN 1 WHEN 'reserved' THEN 2 WHEN 'unknown' THEN 3 ELSE 4 END,
                    app_private.site_num(u.data->'unit_number') NULLS LAST, u.data->>'unit_code', u.id), '[]'::jsonb)
    INTO units FROM app_private.site_units_of(ARRAY[pid]) u
   WHERE u.state IS NOT NULL AND (coalesce(p_site->>'show_sold_units', 'true') <> 'false' OR u.state <> 'sold');
  -- The project's payment plans: their stages as percentages and the schedule's words.
  SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'name', app_private.site_text(x->'plan', 120),
      'down', app_private.site_num(x->'down'), 'during', app_private.site_num(x->'during_construction'),
      'on_handover', app_private.site_num(x->'on_handover'), 'after', app_private.site_num(x->'post_handover'),
      'schedule', app_private.site_text(x->'schedule', 300))) ORDER BY n)
    INTO plans
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(d->'payment_plan_schedule') = 'array' THEN d->'payment_plan_schedule' ELSE '[]'::jsonb END) WITH ORDINALITY y(x, n)
   WHERE jsonb_typeof(x) = 'object' AND n <= 12
     AND (app_private.site_num(x->'down') IS NOT NULL OR app_private.site_text(x->'plan', 120) IS NOT NULL);
  RETURN card || jsonb_strip_nulls(jsonb_build_object(
    'gallery', p_cfg->'gallery',
    'blocks', CASE WHEN jsonb_typeof(p_cfg->'blocks') = 'array' THEN p_cfg->'blocks' END,
    'location', CASE WHEN app_private.site_num(d->'latitude') BETWEEN -90 AND 90 AND app_private.site_num(d->'longitude') BETWEEN -180 AND 180
      AND app_private.site_num(d->'latitude') <> 0 THEN jsonb_build_object('lat', app_private.site_num(d->'latitude'), 'lng', app_private.site_num(d->'longitude')) END,
    'map_url', CASE WHEN char_length(d->>'project_location') <= 500
      AND d->>'project_location' ~ '^https://((www\.)?google\.[a-z.]+/maps|maps\.google\.[a-z.]+|maps\.app\.goo\.gl|goo\.gl/maps)[^\s"<>]*$'
      THEN d->>'project_location' END,
    'features', app_private.site_rows(d->'features'),
    'services', app_private.site_rows(d->'services'),
    'guarantees', app_private.site_rows(d->'guarantees'),
    'landmarks', app_private.site_rows(d->'nearby_landmarks'),
    'payment', jsonb_strip_nulls(jsonb_build_object(
      'summary', app_private.site_text(d->'payment_plan_summary', 300),
      'down_payment', app_private.site_num(d->'down_payment_percent'),
      'during_construction', app_private.site_num(d->'during_construction_percent'),
      'on_handover', app_private.site_num(d->'on_handover_percent'),
      'post_handover_months', app_private.site_num(d->'post_handover_months'),
      'plans', plans)),
    'licenses', jsonb_strip_nulls(jsonb_build_object(
      'offplan', app_private.site_text(d->'offplan_license_number', 60),
      'ad', app_private.site_text(d->'ad_license_number', 60),
      'fal', app_private.site_text(d->'fal_license_number', 60))),
    'brochure', CASE WHEN char_length(d->>'brochure_link') <= 500 AND d->>'brochure_link' ~ '^https://[^\s"<>]{4,}$' THEN d->>'brochure_link' END,
    'units', units));
END $$;

-- Available units for an "available units" block: from one project or all of the
-- snapshot's, filtered by type and bedrooms, in the block's order.
CREATE FUNCTION app_private.site_units_feed(p_cfgs jsonb, p_site jsonb, p_props jsonb) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH maps AS (SELECT app_private.site_maps() AS m),
  cfg AS (
    SELECT app_private.site_uuid(c->>'project_id') AS id, c FROM jsonb_array_elements(coalesce(p_cfgs, '[]'::jsonb)) c
     WHERE nullif(p_props->>'project', '') IS NULL OR c->>'project_id' = p_props->>'project'
  ),
  proj AS (
    SELECT cfg.id, cfg.c, r.data AS d FROM cfg JOIN public.records r ON r.id = cfg.id
      JOIN public.models m ON m.id = r.model_id AND m.name = 'all_projects'
  ),
  types AS (SELECT array_agg(t) AS a FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(p_props->'types') = 'array' THEN p_props->'types' ELSE '[]' END) t),
  beds AS (SELECT array_agg(app_private.site_num(to_jsonb(b))) AS a FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(p_props->'bedrooms') = 'array' THEN p_props->'bedrooms' ELSE '[]' END) b),
  ranked AS (
    SELECT u.*, proj.c, proj.d, row_number() OVER (ORDER BY
       CASE WHEN p_props->>'sort' = 'price_desc' THEN -app_private.site_num(u.data->'total_price') END NULLS LAST,
       CASE WHEN p_props->>'sort' = 'area_desc' THEN -coalesce(app_private.site_num(u.data->'unit_area'), app_private.site_num(u.data->'total_area')) END NULLS LAST,
       CASE WHEN p_props->>'sort' = 'newest' THEN extract(epoch FROM u.created_at) * -1 END NULLS LAST,
       app_private.site_num(u.data->'total_price') NULLS LAST, u.id) AS rn
      FROM app_private.site_units_of(ARRAY(SELECT id FROM proj)) u JOIN proj ON proj.id = u.project_id, types, beds
     WHERE u.state = 'available'
       AND (types.a IS NULL OR u.data->>'unit_type' = ANY (types.a))
       AND (beds.a IS NULL OR app_private.site_num(u.data->'bedrooms') = ANY (beds.a))
  ),
  picked AS (SELECT * FROM ranked WHERE rn <= least(greatest(coalesce(app_private.site_num(p_props->'limit')::int, 6), 1), 24))
  SELECT coalesce(jsonb_agg(app_private.site_unit_json(picked.id, picked.data, picked.updated_at, maps.m, app_private.site_price_policy(picked.c, p_site) = 'unit')
      || jsonb_build_object('project', jsonb_strip_nulls(jsonb_build_object(
           'slug', picked.c->>'slug',
           'name', jsonb_build_object('ar', coalesce(nullif(btrim(picked.c->'name'->>'ar'), ''), nullif(btrim(picked.d->>'project_name'), ''), picked.c->>'slug'),
                                      'en', coalesce(nullif(btrim(picked.c->'name'->>'en'), ''), nullif(btrim(picked.c->'name'->>'ar'), ''), nullif(btrim(picked.d->>'project_name'), ''), picked.c->>'slug')),
           'cover', coalesce(picked.c->>'cover', picked.c->'gallery'->>0),
           'place', app_private.site_place(picked.d->'location')))) ORDER BY picked.rn), '[]'::jsonb)
  FROM picked CROSS JOIN maps
$$;

-- Counts for "numbers" blocks, from the projects on show.
CREATE FUNCTION app_private.site_stats(p_cards jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object(
    'projects', jsonb_array_length(coalesce(p_cards, '[]'::jsonb)),
    'units', coalesce(sum((c->'counts'->>'total')::int), 0),
    'available', coalesce(sum((c->'counts'->>'available')::int), 0),
    'sold', coalesce(sum((c->'counts'->>'sold')::int), 0),
    'delivered', count(*) FILTER (WHERE (c->>'progress')::numeric >= 100
      OR c->'construction'->>'value' IN ('completed', 'delivered', 'handed_over', 'ready')))
  FROM jsonb_array_elements(coalesce(p_cards, '[]'::jsonb)) c
$$;

-- ---------------------------------------------------------------- visit slots
-- The open times to visit, from the site's visit hours (Riyadh time), less what is
-- already booked at each: the site's own visit requests and Sales appointments.
CREATE FUNCTION app_private.site_tz() RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE tz text;
BEGIN
  BEGIN
    tz := app_private.ws_tz(app_private.workspace_of_kind('sales'));
  EXCEPTION WHEN undefined_function OR invalid_parameter_value THEN
    tz := NULL; -- A database without the Sales schedules falls back to Riyadh.
  END;
  RETURN coalesce(nullif(tz, ''), 'Asia/Riyadh');
END $$;

-- Every visit already booked in a window: the site's visit requests, and Sales
-- appointments that are not one of those requests booked by the agent.
CREATE FUNCTION app_private.site_booked(p_from timestamptz, p_to timestamptz) RETURNS timestamptz[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT coalesce(array_agg(x.at), '{}') FROM (
    SELECT l.visit_at AS at FROM public.app_site_leads l
     WHERE l.visit_at >= p_from AND l.visit_at < p_to AND l.status <> 'spam'
    UNION ALL
    SELECT (a.data->>'appointment_date')::timestamptz FROM public.records a JOIN public.models am ON am.id = a.model_id
     WHERE am.name = 'appointments'
       AND coalesce(a.data->>'appointment_status', 'scheduled') IN ('scheduled', 'confirmed', 'rescheduled')
       AND a.data->>'appointment_date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}'
       AND (a.data->>'appointment_date')::timestamptz >= p_from AND (a.data->>'appointment_date')::timestamptz < p_to
       AND NOT EXISTS (SELECT 1 FROM public.app_site_leads l
         WHERE l.visit_at IS NOT NULL AND l.status <> 'spam' AND l.client_id::text = app_private.sales_id(a.data->'client_id')
           AND abs(extract(epoch FROM l.visit_at - (a.data->>'appointment_date')::timestamptz)) < 7200)) x
$$;

CREATE FUNCTION app_private.site_slots(p_now timestamptz DEFAULT now()) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE
  b jsonb; tz text; day date; today date; dow int; rng jsonb; t int; t_end int; slot_at timestamptz; len int; cap int;
  slots jsonb; days jsonb := '[]'::jsonb; taken int; notice interval; booked timestamptz[];
BEGIN
  SELECT booking INTO b FROM public.app_site_settings WHERE id;
  IF b IS NULL OR NOT coalesce((b->>'enabled')::boolean, false) THEN RETURN '[]'::jsonb; END IF;
  tz := app_private.site_tz();
  len := (b->>'slot_minutes')::int; cap := (b->>'capacity')::int; notice := make_interval(hours => (b->>'notice_hours')::int);
  today := (p_now AT TIME ZONE tz)::date;
  booked := app_private.site_booked(p_now, p_now + make_interval(days => (b->>'horizon_days')::int + 1));
  FOR i IN 0 .. (b->>'horizon_days')::int - 1 LOOP
    day := today + i;
    CONTINUE WHEN coalesce(b->'closed', '[]'::jsonb) ? to_char(day, 'YYYY-MM-DD');
    dow := extract(dow FROM day)::int;
    slots := '[]'::jsonb;
    FOR rng IN SELECT * FROM jsonb_array_elements(coalesce(b->'days'->(dow::text), '[]'::jsonb)) LOOP
      t := app_private.site_hhmm(rng->0); t_end := app_private.site_hhmm(rng->1);
      WHILE t + len <= t_end LOOP
        slot_at := (day + make_interval(mins => t)) AT TIME ZONE tz;
        IF slot_at >= p_now + notice THEN
          SELECT count(*)::int INTO taken FROM unnest(booked) x WHERE x >= slot_at AND x < slot_at + make_interval(mins => len);
          IF taken < cap THEN
            slots := slots || jsonb_build_object('at', to_char(slot_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
              'date', to_char(day, 'YYYY-MM-DD'), 'time', lpad((t / 60)::text, 2, '0') || ':' || lpad((t % 60)::text, 2, '0'), 'left', cap - taken);
          END IF;
        END IF;
        t := t + len;
      END LOOP;
    END LOOP;
    IF jsonb_array_length(slots) > 0 THEN days := days || jsonb_build_object('date', to_char(day, 'YYYY-MM-DD'), 'slots', slots); END IF;
  END LOOP;
  RETURN days;
END $$;

-- A chosen time is one of the open slots.
CREATE FUNCTION app_private.site_slot_open(p_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM jsonb_array_elements(app_private.site_slots()) d, jsonb_array_elements(d->'slots') s
                  WHERE (s->>'at')::timestamptz = p_at)
$$;

-- ---------------------------------------------------------------- a request into Sales
CREATE FUNCTION app_private.site_kind_label(p_kind text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE p_kind WHEN 'visit' THEN 'طلب زيارة' WHEN 'reservation' THEN 'طلب حجز' WHEN 'callback' THEN 'طلب اتصال'
    WHEN 'brochure' THEN 'تنزيل ملف' WHEN 'contact' THEN 'رسالة تواصل' ELSE 'تسجيل اهتمام' END
$$;

-- The client's open call task brought forward and labelled, or a new one, like an ad
-- lead (app_private.ad_lead_apply as 20261101100000_remove_manychat.sql left it). Returns the task.
CREATE FUNCTION app_private.site_lead_task(p_lead public.app_site_leads, p_client uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE
  ws uuid := app_private.workspace_of_kind('sales'); t record; rule jsonb; v_sched timestamptz; v_due timestamptz; v_inside boolean;
  task uuid; badge text; pname text; uref text; extra jsonb; svc jsonb := '{}'::jsonb; measured boolean; rep text; who text; tz text;
  urgent boolean := p_lead.kind IN ('visit', 'reservation', 'callback');
BEGIN
  SELECT coalesce(nullif(r.data->>'project_name', ''), '') INTO pname FROM public.records r WHERE r.id = p_lead.project_id;
  SELECT coalesce(nullif(u.data->>'unit_code', ''), nullif(u.data->>'unit_number', ''), '') INTO uref FROM public.records u WHERE u.id = p_lead.unit_id;
  tz := app_private.site_tz();
  badge := 'الموقع: ' || app_private.site_kind_label(p_lead.kind)
    || CASE WHEN p_lead.visit_at IS NOT NULL THEN ' ' || to_char(p_lead.visit_at AT TIME ZONE tz, 'YYYY-MM-DD HH24:MI') ELSE '' END
    || coalesce(' · ' || nullif(pname, ''), '') || coalesce(' · ' || nullif(uref, ''), '');
  extra := jsonb_strip_nulls(jsonb_build_object('priority', CASE WHEN urgent THEN 'high' ELSE 'normal' END, 'call_list_badge', left(badge, 200),
      'website_request_id', p_lead.id, 'website_request_kind', p_lead.kind, 'website_visit_at', p_lead.visit_at,
      'website_unit_id', p_lead.unit_id, 'call_list_project_id', p_lead.project_id));

  SELECT x.id, x.data INTO t FROM public.records x JOIN public.models mm ON mm.id = x.model_id
   WHERE mm.name = 'followups' AND app_private.sales_id(x.data->'client_id') = p_client::text
     AND app_private.sales_id(x.data->'followup_type') = ANY (app_private.call_task_types())
     AND coalesce(x.data->>'followup_status', 'open') IN ('open', 'in_progress', 'scheduled')
   ORDER BY nullif(x.data->>'scheduled_datetime', '')::timestamptz NULLS LAST, x.created_at, x.id LIMIT 1 FOR UPDATE OF x;
  rule := app_private.sr_rule(ws, 'new_lead_first_call');
  IF rule IS NOT NULL THEN
    SELECT s.scheduled_at, s.due_at, s.inside INTO v_sched, v_due, v_inside FROM app_private.sr_due(ws, rule, p_lead.created_at) s;
    svc := jsonb_build_object('due_explicit', true, 'service_rule', rule->>'key', 'service_what', 'new_lead_first_call', 'service_arrived_at', p_lead.created_at,
      'service_due_at', v_due, 'service_inside_hours', v_inside, 'service_responsible', rule->>'responsible',
      'service_duty', app_private.sr_duty(rule), 'service_lead_kind', 'website');
  END IF;
  IF t.id IS NULL THEN
    task := app_private.sales_task(p_client, 'appointment_booking_call', coalesce(v_sched, p_lead.created_at), 'website:' || p_lead.id, extra || svc);
  ELSE
    measured := rule IS NOT NULL AND coalesce(t.data->>'service_what', '') = '' AND app_private.sales_id(t.data->'followup_type') = 'appointment_booking_call';
    UPDATE public.records SET data = data || extra || CASE WHEN measured THEN svc ELSE '{}'::jsonb END
        || jsonb_build_object('original_due_at', coalesce(data->'original_due_at', data->'scheduled_datetime'),
             'scheduled_datetime', least(coalesce(nullif(data->>'scheduled_datetime', '')::timestamptz, 'infinity'::timestamptz), coalesce(v_sched, p_lead.created_at)))
     WHERE id = t.id;
    IF measured THEN PERFORM app_private.duty_assign_task(t.id, 'website_lead', NULL); END IF;
    task := t.id;
  END IF;
  -- "Call now" to whoever holds it.
  SELECT app_private.sales_id(x.data->'sales_rep'), coalesce(nullif(x.data->>'client_name', ''), x.data->>'client_phone', '')
    INTO rep, who FROM public.records x WHERE x.id = task;
  IF nullif(rep, '') IS NOT NULL AND app_private.site_uuid(rep) IS NOT NULL THEN
    PERFORM app_private.lz_notify(rep::uuid, 'level_zero_duty_call',
      'Website request (' || p_lead.kind || ') — call now: ' || who,
      'طلب من الموقع (' || app_private.site_kind_label(p_lead.kind) || ') — اتصل الآن: ' || who,
      CASE WHEN v_due IS NULL THEN 'Open the task and tap Call.' ELSE 'Tap Call on the task by ' || to_char(v_due AT TIME ZONE tz, 'HH24:MI') || '.' END,
      CASE WHEN v_due IS NULL THEN 'افتح المهمة واضغط اتصال.' ELSE 'اضغط اتصال في المهمة قبل ' || to_char(v_due AT TIME ZONE tz, 'HH24:MI') || '.' END,
      '/sales-workspace/work-queue', 'website:' || task || ':' || p_lead.id, now());
  END IF;
  RETURN task;
END $$;

-- Sends one stored request to Sales. A refusal keeps the request for review with its
-- reason, and never fails the caller: the customer's request is already safe.
CREATE FUNCTION app_private.site_lead_to_sales(p_id uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE l public.app_site_leads; cid uuid; task uuid;
BEGIN
  SELECT * INTO l FROM public.app_site_leads WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'missing'; END IF;
  BEGIN
    cid := app_private.sales_intake('website:' || l.id::text, 'website', jsonb_strip_nulls(jsonb_build_object(
      'phone', l.phone, 'name', l.name, 'email', l.email, 'message', l.message, 'kind', l.kind,
      'project_id', l.project_id, 'main_project_id', l.project_id, 'unit_id', l.unit_id, 'visit_at', l.visit_at, 'fields', l.fields,
      'campaign_id', l.attribution->>'campaign_id', 'ad_id', l.attribution->>'ad_id', 'campaign', l.campaign,
      'page', l.page_path, 'landing', l.landing_path, 'referrer', l.referrer, 'attribution', l.attribution,
      'preferred_time', l.preferred_time, 'consent_marketing', l.consent_marketing, 'lang', l.lang,
      'website_request_id', l.id, 'at', l.created_at)));
    task := app_private.site_lead_task(l, cid);
    UPDATE public.app_site_leads SET status = 'in_sales', client_id = cid, task_id = task, error = NULL WHERE id = l.id;
    RETURN 'in_sales';
  EXCEPTION WHEN OTHERS THEN
    UPDATE public.app_site_leads SET status = 'needs_review', error = left(SQLERRM, 500) WHERE id = l.id;
    RAISE WARNING 'Website request % kept for review: %', l.id, SQLERRM;
    RETURN 'needs_review';
  END;
END $$;

-- ---------------------------------------------------------------- what /api/site reads and writes
CREATE FUNCTION app_private.site_company(p_site jsonb) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'name_ar', coalesce(c.display_name_ar, ''), 'name_en', coalesce(c.display_name_en, ''),
    'legal_name_ar', coalesce(c.legal_name_ar, ''), 'legal_name_en', coalesce(c.legal_name_en, ''),
    'logo_path', c.logo_path, 'primary_color', coalesce(c.primary_color, ''),
    'phone', coalesce(c.support_phone, ''), 'email', coalesce(c.support_email, ''),
    'address_ar', coalesce(c.address_ar, ''), 'address_en', coalesce(c.address_en, ''),
    'registration', CASE WHEN coalesce(p_site->>'show_registration', 'true') <> 'false' THEN coalesce(c.commercial_registration, '') ELSE '' END,
    'updated_at', c.updated_at)
  FROM public.app_company_profile c WHERE c.id
$$;

-- The whole site's frame: settings, content of the release (or drafts), projects, pages.
CREATE FUNCTION app_private.site_payload(p_preview boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE s public.app_site_settings; content jsonb := app_private.site_content(p_preview); snap jsonb; site jsonb; cards jsonb;
BEGIN
  SELECT * INTO s FROM public.app_site_settings WHERE id;
  snap := content->'snapshot';
  site := coalesce(snap->'site', '{}'::jsonb);
  cards := app_private.site_cards(snap->'projects', site);
  RETURN jsonb_build_object(
    'published', s.published, 'release', content->'release', 'domains', to_jsonb(s.domains), 'primary_domain', s.primary_domain,
    'tags', s.tags, 'draft', site,
    'features', jsonb_build_object(
      'booking', jsonb_build_object('enabled', coalesce((s.booking->>'enabled')::boolean, false), 'slot_minutes', (s.booking->>'slot_minutes')::int,
                                    'place', coalesce(s.booking->'place', jsonb_build_object('ar', '', 'en', ''))),
      'reservations', s.reservations, 'owners', coalesce((s.owners->>'enabled')::boolean, false), 'analytics', s.analytics),
    'company', app_private.site_company(site),
    'projects', cards,
    'pages', coalesce((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', p->'id', 'kind', p->'kind', 'slug', p->'slug', 'title', p->'title',
        'settings', CASE WHEN p->>'kind' = 'landing' THEN jsonb_build_object('hide_nav', p->'settings'->'hide_nav') END)) ORDER BY (p->>'sort')::int)
      FROM jsonb_array_elements(coalesce(snap->'pages', '[]'::jsonb)) p WHERE p->>'kind' <> 'post'), '[]'::jsonb),
    'posts', coalesce((SELECT jsonb_agg(jsonb_build_object('id', p->'id', 'kind', 'post', 'slug', p->'slug', 'title', p->'title',
        'settings', jsonb_strip_nulls(jsonb_build_object('date', p->'settings'->'date', 'cover', p->'settings'->'cover', 'summary', p->'settings'->'summary')))
        ORDER BY coalesce(p->'settings'->>'date', left(p->>'updated_at', 10)) DESC, p->>'id')
      FROM jsonb_array_elements(coalesce(snap->'pages', '[]'::jsonb)) p WHERE p->>'kind' = 'post'), '[]'::jsonb),
    'stats', app_private.site_stats(cards),
    'updated_at', greatest(s.updated_at, (SELECT max(r.created_at) FROM public.app_site_releases r)));
END $$;

-- One page of a snapshot with the live units its blocks ask for.
CREATE FUNCTION app_private.site_page_payload(p_snap jsonb, p_page jsonb) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT p_page || jsonb_build_object('units', coalesce((SELECT jsonb_object_agg(b->>'id',
      app_private.site_units_feed(p_snap->'projects', coalesce(p_snap->'site', '{}'::jsonb), coalesce(b->'props', '{}'::jsonb)))
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_page->'blocks') = 'array' THEN p_page->'blocks' ELSE '[]'::jsonb END) b
   WHERE b->>'type' = 'units' AND coalesce((b->>'hidden')::boolean, false) = false AND b->>'id' IS NOT NULL), '{}'::jsonb))
$$;

CREATE FUNCTION public.app_site_public(p_action text, p jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE
  s public.app_site_settings; preview boolean := coalesce((p->>'preview')::boolean, false); snap jsonb; site jsonb; cfg jsonb; pg jsonb;
  target text; attr jsonb; v_kind text; nm text; ph text; em text; msg text; pref text; pid uuid; uid uuid; ip text; dup uuid; lid uuid;
  result text; visit timestamptz; fields jsonb; doc text; camp text; page_id uuid; lk public.app_site_links; vis text;
BEGIN
  SELECT * INTO s FROM public.app_site_settings WHERE id;
  CASE p_action
  WHEN 'site' THEN
    RETURN app_private.site_payload(preview);

  WHEN 'page' THEN
    snap := app_private.site_content(preview)->'snapshot';
    -- By id, by fixed kind, or by address: 'own' is a page of the company's own or a landing page.
    SELECT x INTO pg FROM jsonb_array_elements(coalesce(snap->'pages', '[]'::jsonb)) x
     WHERE CASE
       WHEN p ? 'id' THEN x->>'id' = p->>'id'
       WHEN p->>'kind' IN ('home', 'about', 'contact', 'privacy', 'terms') THEN x->>'kind' = p->>'kind'
       WHEN p->>'kind' = 'own' THEN x->>'kind' IN ('custom', 'landing') AND x->>'slug' = p->>'slug'
       WHEN p->>'kind' = 'post' THEN x->>'kind' = 'post' AND x->>'slug' = p->>'slug'
       ELSE false END
     LIMIT 1;
    RETURN jsonb_build_object('page', CASE WHEN pg IS NOT NULL THEN app_private.site_page_payload(snap, pg) END);

  WHEN 'project' THEN
    snap := app_private.site_content(preview)->'snapshot';
    SELECT x INTO cfg FROM jsonb_array_elements(coalesce(snap->'projects', '[]'::jsonb)) x WHERE x->>'slug' = p->>'slug' LIMIT 1;
    IF cfg IS NULL THEN RETURN jsonb_build_object('project', NULL); END IF;
    RETURN jsonb_build_object('project', app_private.site_project_detail(cfg, coalesce(snap->'site', '{}'::jsonb)));

  WHEN 'sitemap' THEN
    snap := app_private.site_content(false)->'snapshot';
    site := coalesce(snap->'site', '{}'::jsonb);
    RETURN jsonb_build_object(
      'pages', coalesce((SELECT jsonb_agg(jsonb_build_object('kind', x->'kind', 'slug', x->'slug', 'updated_at', x->'updated_at'))
        FROM jsonb_array_elements(coalesce(snap->'pages', '[]'::jsonb)) x WHERE x->>'kind' <> 'landing'), '[]'::jsonb),
      'projects', coalesce((SELECT jsonb_agg(jsonb_build_object(
          'slug', x->>'slug', 'updated_at', greatest(nullif(x->>'updated_at', '')::timestamptz, r.updated_at),
          'units', coalesce((SELECT jsonb_agg(jsonb_build_object('ref', app_private.site_unit_ref(u.id, u.data), 'updated_at', u.updated_at) ORDER BY u.id)
            FROM app_private.site_units_of(ARRAY[r.id]) u
           WHERE u.state IS NOT NULL AND (coalesce(site->>'show_sold_units', 'true') <> 'false' OR u.state <> 'sold')), '[]'::jsonb)) ORDER BY n)
        FROM jsonb_array_elements(coalesce(snap->'projects', '[]'::jsonb)) WITH ORDINALITY y(x, n)
        JOIN public.records r ON r.id = app_private.site_uuid(x->>'project_id')), '[]'::jsonb));

  WHEN 'redirect' THEN
    UPDATE public.app_site_redirects SET hits = hits + 1, last_hit_at = now()
     WHERE from_path = p->>'path' RETURNING to_path INTO target;
    RETURN jsonb_build_object('to', target);

  WHEN 'link' THEN
    UPDATE public.app_site_links SET hits = hits + 1, last_hit_at = now()
     WHERE code = lower(p->>'code') AND active RETURNING * INTO lk;
    IF lk.code IS NULL THEN RETURN jsonb_build_object('link', NULL); END IF;
    RETURN jsonb_build_object('link', jsonb_build_object('code', lk.code, 'target', lk.target, 'utm', lk.utm));

  WHEN 'slots' THEN
    RETURN jsonb_build_object('ok', true, 'days', app_private.site_slots());

  WHEN 'event' THEN
    IF NOT s.analytics OR NOT s.published THEN RETURN jsonb_build_object('ok', false); END IF;
    vis := CASE WHEN p->>'visitor' ~ '^[0-9a-f]{16}$' THEN p->>'visitor' END;
    IF vis IS NULL OR coalesce(p->>'kind', '') NOT IN ('view', 'whatsapp', 'call', 'download', 'share', 'favorite', 'link', 'tour', 'video') THEN
      RETURN jsonb_build_object('ok', false);
    END IF;
    -- A visitor sends at most 60 in a minute; anything more is a robot.
    IF (SELECT count(*) FROM public.app_site_events WHERE visitor = vis AND at > now() - interval '1 minute') >= 60 THEN
      RETURN jsonb_build_object('ok', false);
    END IF;
    INSERT INTO public.app_site_events(kind, visitor, entry, path, page, project_id, unit_id, source, medium, campaign, device, country, lang)
    VALUES (p->>'kind', vis, coalesce((p->>'entry')::boolean, false), nullif(left(p->>'path', 300), ''),
      CASE WHEN p->>'page' IN ('home', 'projects', 'project', 'unit', 'news', 'post', 'page', 'custom', 'landing', 'favorites', 'book', 'owners') THEN p->>'page' ELSE 'other' END,
      app_private.site_uuid(p->>'project_id'), app_private.site_uuid(p->>'unit_id'),
      nullif(left(lower(btrim(p->>'source')), 60), ''), nullif(left(lower(btrim(p->>'medium')), 60), ''), nullif(left(btrim(p->>'campaign'), 120), ''),
      CASE WHEN p->>'device' IN ('phone', 'tablet', 'desktop') THEN p->>'device' END,
      CASE WHEN p->>'country' ~ '^[A-Z]{2}$' THEN p->>'country' END,
      CASE WHEN p->>'lang' IN ('ar', 'en') THEN p->>'lang' END);
    -- Counts are kept 400 days; old rows go a few at a time.
    IF random() < 0.01 THEN
      DELETE FROM public.app_site_events WHERE id IN (SELECT id FROM public.app_site_events WHERE at < now() - interval '400 days' ORDER BY id LIMIT 500);
    END IF;
    RETURN jsonb_build_object('ok', true);

  WHEN 'lead' THEN
    IF NOT coalesce(s.published, false) THEN RETURN jsonb_build_object('ok', false, 'error', 'offline'); END IF;
    v_kind := coalesce(nullif(p->>'kind', ''), 'interest');
    IF v_kind NOT IN ('interest', 'visit', 'callback', 'contact', 'brochure', 'reservation') THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid_kind'); END IF;
    IF v_kind = 'reservation' AND s.reservations = 'off' THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid_kind'); END IF;
    nm := btrim(regexp_replace(coalesce(p->>'name', ''), '\s+', ' ', 'g'));
    IF char_length(nm) NOT BETWEEN 2 AND 120 THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid_name'); END IF;
    ph := public.ksa_phone_canon(left(coalesce(p->>'phone', ''), 40));
    IF ph IS NULL OR ph !~ '^[0-9]{8,15}$' THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid_phone'); END IF;
    em := nullif(lower(btrim(coalesce(p->>'email', ''))), '');
    IF em IS NOT NULL AND (char_length(em) > 200 OR em !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid_email'); END IF;
    msg := nullif(left(btrim(coalesce(p->>'message', '')), 1000), '');
    pref := CASE WHEN p->>'preferred_time' IN ('morning', 'afternoon', 'evening') THEN p->>'preferred_time' END;
    IF coalesce(p->>'consent_contact', '') <> 'true' THEN RETURN jsonb_build_object('ok', false, 'error', 'consent_required'); END IF;

    snap := app_private.site_content(false)->'snapshot';
    SELECT app_private.site_uuid(x->>'project_id') INTO pid FROM jsonb_array_elements(coalesce(snap->'projects', '[]'::jsonb)) x WHERE x->>'slug' = p->>'project' LIMIT 1;
    IF pid IS NOT NULL AND nullif(p->>'unit', '') IS NOT NULL THEN
      SELECT u.id INTO uid FROM app_private.site_units_of(ARRAY[pid]) u
       WHERE app_private.site_unit_ref(u.id, u.data) = lower(p->>'unit') AND u.state IS NOT NULL
       ORDER BY u.created_at, u.id LIMIT 1;
    END IF;
    IF v_kind = 'reservation' AND uid IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'unit_required'); END IF;
    -- A chosen time must still be open; a visit asked for without one is arranged on the call.
    IF v_kind = 'visit' AND nullif(p->>'visit_at', '') IS NOT NULL THEN
      visit := CASE WHEN p->>'visit_at' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:]{5,8}(\.[0-9]+)?(Z|[+-][0-9]{2}:[0-9]{2})$' THEN (p->>'visit_at')::timestamptz END;
      IF visit IS NULL OR NOT app_private.site_slot_open(visit) THEN RETURN jsonb_build_object('ok', false, 'error', 'slot_taken'); END IF;
    END IF;
    IF v_kind = 'brochure' THEN
      doc := CASE WHEN app_private.site_file_valid(coalesce(p->>'document', '')) AND p->>'document' LIKE 'site/doc/%'
        AND EXISTS (SELECT 1 FROM public.app_site_media m WHERE m.path = p->>'document') THEN p->>'document' END;
      IF doc IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid_document'); END IF;
    END IF;
    -- Extra answers: short words or numbers for the known questions only.
    fields := coalesce((SELECT jsonb_object_agg(e.k, left(btrim(e.v #>> '{}'), 120)) FROM jsonb_each(
        CASE WHEN jsonb_typeof(p->'fields') = 'object' THEN p->'fields' ELSE '{}'::jsonb END) e(k, v)
       WHERE e.k IN ('budget', 'unit_type', 'bedrooms', 'financing', 'city') AND jsonb_typeof(e.v) IN ('string', 'number')
         AND nullif(btrim(e.v #>> '{}'), '') IS NOT NULL), '{}'::jsonb);
    page_id := app_private.site_uuid(p->>'page_id');
    SELECT nullif(x->'settings'->>'campaign', '') INTO camp FROM jsonb_array_elements(coalesce(snap->'pages', '[]'::jsonb)) x
     WHERE x->>'id' = page_id::text LIMIT 1;
    attr := coalesce((SELECT jsonb_object_agg(e.k, left(e.v #>> '{}', 200)) FROM jsonb_each(
        CASE WHEN jsonb_typeof(p->'attribution') = 'object' THEN p->'attribution' ELSE '{}'::jsonb END) e(k, v)
       WHERE e.k IN ('utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'utm_id', 'campaign_id', 'adset_id', 'ad_id',
                     'fbclid', 'gclid', 'gbraid', 'wbraid', 'ttclid', 'sccid', 'twclid', 'msclkid')
         AND jsonb_typeof(e.v) = 'string' AND nullif(btrim(e.v #>> '{}'), '') IS NOT NULL), '{}'::jsonb);
    -- Ad ids are digits; anything else is not an ad id.
    IF attr->>'campaign_id' !~ '^[0-9]{5,25}$' THEN attr := attr - 'campaign_id'; END IF;
    IF attr->>'adset_id' !~ '^[0-9]{5,25}$' THEN attr := attr - 'adset_id'; END IF;
    IF attr->>'ad_id' !~ '^[0-9]{5,25}$' THEN attr := attr - 'ad_id'; END IF;
    -- A landing page names its campaign when the address carried none.
    IF camp IS NOT NULL AND NOT attr ? 'utm_campaign' THEN attr := attr || jsonb_build_object('utm_campaign', camp); END IF;
    ip := CASE WHEN p->>'ip_hash' ~ '^[0-9a-f]{64}$' THEN p->>'ip_hash' END;

    -- Limits: one address may send five requests in ten minutes, and the whole site 300.
    IF ip IS NOT NULL AND (SELECT count(*) FROM public.app_site_leads WHERE ip_hash = ip AND created_at > now() - interval '10 minutes') >= 5 THEN
      RETURN jsonb_build_object('ok', false, 'error', 'rate_limited');
    END IF;
    IF (SELECT count(*) FROM public.app_site_leads WHERE created_at > now() - interval '10 minutes') >= 300 THEN
      RETURN jsonb_build_object('ok', false, 'error', 'rate_limited');
    END IF;
    -- The same person about the same thing within ten minutes: the first request is enough.
    SELECT id INTO dup FROM public.app_site_leads
     WHERE phone = ph AND created_at > now() - interval '10 minutes' AND kind = v_kind
       AND project_id IS NOT DISTINCT FROM pid AND unit_id IS NOT DISTINCT FROM uid AND visit_at IS NOT DISTINCT FROM visit
     ORDER BY created_at DESC LIMIT 1;
    IF dup IS NOT NULL THEN
      RETURN jsonb_build_object('ok', true, 'id', dup, 'duplicate', true, 'document', (SELECT document FROM public.app_site_leads WHERE id = dup));
    END IF;

    INSERT INTO public.app_site_leads(kind, name, phone, email, message, preferred_time, visit_at, fields, project_id, unit_id, page_id, campaign,
                                      document, lang, page_path, landing_path, referrer, attribution, consent_contact, consent_marketing, ip_hash, user_agent)
    VALUES (v_kind, nm, ph, em, msg, pref, visit, fields, pid, uid, page_id, camp, doc, CASE WHEN p->>'lang' = 'en' THEN 'en' ELSE 'ar' END,
            nullif(left(p->>'page_path', 500), ''), nullif(left(p->>'landing_path', 500), ''), nullif(left(p->>'referrer', 500), ''),
            attr, true, coalesce(p->>'consent_marketing', '') = 'true', ip, nullif(left(p->>'user_agent', 300), ''))
    RETURNING id INTO lid;
    result := app_private.site_lead_to_sales(lid);
    RETURN jsonb_strip_nulls(jsonb_build_object('ok', true, 'id', lid, 'status', result, 'document', doc));

  ELSE
    IF p_action LIKE 'owner\_%' THEN RETURN app_private.site_owner_public(p_action, p); END IF;
    RAISE EXCEPTION 'unknown_action: %', p_action USING ERRCODE = 'WS400';
  END CASE;
END $$;

REVOKE ALL ON FUNCTION public.app_site_public(text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_site_public(text, jsonb) TO service_role;
DO $revoke$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['site_options(text,text)', 'site_place(jsonb)', 'site_maps()', 'site_units_of(uuid[])', 'site_draft_snapshot()',
    'site_live_release()', 'site_content(boolean)', 'site_cards(jsonb,jsonb)', 'site_project_detail(jsonb,jsonb)', 'site_units_feed(jsonb,jsonb,jsonb)',
    'site_tz()', 'site_booked(timestamptz,timestamptz)', 'site_slots(timestamptz)', 'site_slot_open(timestamptz)', 'site_lead_task(public.app_site_leads,uuid)',
    'site_lead_to_sales(uuid)', 'site_company(jsonb)', 'site_payload(boolean)', 'site_page_payload(jsonb,jsonb)',
    'site_unit_json(uuid,jsonb,timestamptz,jsonb,boolean)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION app_private.%s FROM PUBLIC, anon, authenticated', f);
  END LOOP;
END $revoke$;

-- ---------------------------------------------------------------- Sales takes requests from the site
-- One change: 'website' joins the accepted sources. Everything else in sales_intake stays.
DO $intake$
DECLARE
  def text := pg_get_functiondef('app_private.sales_intake(text,text,jsonb)'::regprocedure);
  old_check text := $t$IF p_source NOT IN ('lead_form','campaign','whatsapp','whatsapp_ad','inbound_call','missed_call') OR length(trim(p_event))=0 THEN$t$;
  new_check text := $t$IF p_source NOT IN ('lead_form','campaign','whatsapp','whatsapp_ad','inbound_call','missed_call','website') OR length(trim(p_event))=0 THEN$t$;
BEGIN
  IF position(new_check IN def) = 0 THEN
    IF position(old_check IN def) = 0 THEN RAISE EXCEPTION 'sales_intake: the source check was not found'; END IF;
    EXECUTE replace(def, old_check, new_check);
  END IF;
  IF position(new_check IN pg_get_functiondef('app_private.sales_intake(text,text,jsonb)'::regprocedure)) = 0 THEN
    RAISE EXCEPTION 'sales_intake does not accept website requests';
  END IF;
END $intake$;

NOTIFY pgrst, 'reload schema';
COMMIT;

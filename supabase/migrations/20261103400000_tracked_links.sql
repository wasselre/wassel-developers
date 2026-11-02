-- Tracked links, rebuilt (owner, 2026-11-02; build plan wave 5; docs/sales/broker-portal.md).
--
-- A project message carries per-customer links to our own light pages (/v/<token>/photos,
-- /videos, /brochure, /units, /location) and a unit link (/v/<token>). The pages and the
-- staff endpoint that makes a link both go through one service-role function,
-- app_tracked_link_public, so what may leave is decided here and tested here:
--   - the project's name, place, readiness and handover date; the price range of its
--     AVAILABLE units only;
--   - AVAILABLE units only (a link made for chosen units shows those still available);
--   - customer-safe files only: active, not archived, not restricted, usage rights that allow
--     sending, no collected posters and no marketing designs (the WhatsApp send rules in
--     src/pages/Chats/lib/projectFilePicker.ts);
--   - the map.
-- What the customer does is recorded in tracked_link_events, validated and bounded.
--
-- Additive: tracked_links gains an expiry, a revocation and the broker who made it. A link
-- a broker made follows that broker's access (app_private.broker_project_terms, completed
-- by the next migration): it closes when the broker is suspended or their mandate for the
-- project ends, and it shows prices only while the mandate shares them.

BEGIN;
SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------- the link
ALTER TABLE public.tracked_links
  ADD COLUMN IF NOT EXISTS broker_id uuid REFERENCES public.app_brokers(id),
  ADD COLUMN IF NOT EXISTS expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS revoked_at timestamptz,
  ADD COLUMN IF NOT EXISTS revoked_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS revoke_reason text CHECK (char_length(revoke_reason) <= 300);
CREATE INDEX IF NOT EXISTS tracked_links_broker ON public.tracked_links(broker_id, created_at DESC) WHERE broker_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS tracked_link_events_link_at ON public.tracked_link_events(link_id, created_at DESC);

-- ---------------------------------------------------------------- what may leave
-- A file any outsider may receive: active, not archived, not restricted, and its usage rights
-- allow sending (projectFilePicker.isSendable).
CREATE FUNCTION app_private.share_file_ok(f public.files) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT f.id IS NOT NULL AND f.status = 'active' AND f.archived_at IS NULL AND f.confidentiality <> 'restricted'
     AND coalesce(f.usage_rights, '') NOT IN ('internal_only', 'do_not_use', 'restricted') $$;

-- A file a customer may see on a tracked page: the above, and never a collected poster
-- (isOfferableSocialItem) or one of our marketing designs (isSendableCategory).
CREATE FUNCTION app_private.customer_file_ok(f public.files) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.share_file_ok(f) AND (coalesce(f.origin, '') <> 'social_intake' OR f.kind = 'video')
     AND coalesce(f.primary_category, '') <> 'design' $$;

-- A field's option label in both languages, from the model's schema; the value itself when
-- the schema has no label for it.
CREATE FUNCTION app_private.option_label(p_model text, p_field text, p_value text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN nullif(btrim(coalesce(p_value, '')), '') IS NULL THEN NULL ELSE coalesce(
    (SELECT jsonb_build_object('ar', coalesce(nullif(o->>'label_ar', ''), p_value), 'en', coalesce(nullif(o->>'label_en', ''), nullif(o->>'label_ar', ''), p_value))
       FROM public.models m, jsonb_array_elements(coalesce(m.schema->'sections', '[]')) s, jsonb_array_elements(coalesce(s->'fields', '[]')) f,
            jsonb_array_elements(CASE WHEN jsonb_typeof(f->'options') = 'array' THEN f->'options' ELSE '[]' END) o
      WHERE m.name = p_model AND f->>'name' = p_field AND o->>'value' = p_value LIMIT 1),
    jsonb_build_object('ar', replace(p_value, '-', ' '), 'en', replace(replace(p_value, '-', ' '), '_', ' '))) END $$;

-- A number from a record field, or NULL when it is not one.
CREATE FUNCTION app_private.record_num(p jsonb) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE v numeric;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) NOT IN ('number', 'string') THEN RETURN NULL; END IF;
  v := nullif(replace(btrim(p #>> '{}'), ',', ''), '')::numeric;
  IF v = 'NaN'::numeric THEN RETURN NULL; END IF;
  RETURN v;
EXCEPTION WHEN OTHERS THEN RETURN NULL;
END $$;

-- A unit a customer or a broker may be shown: open for sale and not held by management.
CREATE FUNCTION app_private.unit_offered(d jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(d->>'unit_status', '') = 'available' AND coalesce(d->>'management_hold', 'false') <> 'true' $$;

-- What a broker may do with a project today: NULL when nothing (completed by
-- 20261103400100_broker_portal_access.sql, which holds the mandates).
CREATE FUNCTION app_private.broker_project_terms(p_broker uuid, p_project uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$ SELECT NULL::jsonb $$;

-- Whether a file is approved for brokers on a project: never, until
-- 20261103400100_broker_portal_access.sql (which holds the approvals) completes it.
CREATE FUNCTION app_private.broker_file_ok(p_project uuid, p_file uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$ SELECT false $$;

-- The district and city names of a project.
CREATE FUNCTION app_private.project_place(d jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE did text := CASE WHEN jsonb_typeof(d->'location') = 'object' THEN d->'location'->>'district' END; r record;
BEGIN
  IF did ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    SELECT x.name_ar, x.name_en, x.display_name, x.city_name_ar, x.city_name_en INTO r FROM public.districts x WHERE x.id = did::uuid;
    IF FOUND THEN
      RETURN jsonb_build_object(
        'district', CASE WHEN coalesce(r.name_ar, r.display_name, r.name_en) IS NULL THEN NULL ELSE jsonb_build_object('ar', coalesce(r.name_ar, r.display_name, r.name_en), 'en', coalesce(r.name_en, r.display_name, r.name_ar)) END,
        'city', CASE WHEN coalesce(r.city_name_ar, r.city_name_en) IS NULL THEN NULL ELSE jsonb_build_object('ar', coalesce(r.city_name_ar, r.city_name_en), 'en', coalesce(r.city_name_en, r.city_name_ar)) END);
    END IF;
  END IF;
  RETURN jsonb_build_object('district', NULL, 'city', CASE WHEN nullif(d->>'city_name', '') IS NULL THEN NULL ELSE jsonb_build_object('ar', d->>'city_name', 'en', d->>'city_name') END);
END $$;

CREATE FUNCTION app_private.project_maps_url(d jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, app_private, pg_temp AS $$
  SELECT CASE WHEN coalesce(d->>'project_location', '') ~* '^https?://' THEN btrim(d->>'project_location')
    WHEN app_private.record_num(d->'latitude') IS NOT NULL AND app_private.record_num(d->'longitude') IS NOT NULL
      THEN 'https://www.google.com/maps/search/?api=1&query=' || app_private.record_num(d->'latitude') || ',' || app_private.record_num(d->'longitude') END $$;

-- The customer-safe files of a project, as the page shows them: photos (real images, no plans,
-- price lists or icons, the main image first, the same bytes once), videos (ours first, longest
-- first) and the brochure (named as one, never a price list, newest first). On a link a broker
-- made, only files approved for brokers on the project.
CREATE FUNCTION app_private.tl_media(p_project uuid, p_broker uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE d jsonb; main text; photos jsonb; videos jsonb; brochure jsonb;
BEGIN
  SELECT r.data INTO d FROM public.records r WHERE r.id = p_project;
  main := d->>'main_image';
  WITH linked AS (
    SELECT DISTINCT ON (f.id) f.*, l.role FROM public.file_links l JOIN public.files f ON f.id = l.file_id
     WHERE l.record_id = p_project AND app_private.customer_file_ok(f) AND (p_broker IS NULL OR app_private.broker_file_ok(p_project, f.id))
     ORDER BY f.id, (l.role = 'main_image') DESC),
  pics AS (
    SELECT DISTINCT ON (coalesce(x.checksum_sha256, x.content_etag, x.id::text)) x.*,
      CASE WHEN x.id::text = main OR x.role = 'main_image' THEN 0 WHEN x.primary_category = 'hero_image' THEN 1 ELSE 2 END AS rank_,
      coalesce(x.width_px, 0)::bigint * coalesce(x.height_px, 0) AS area
      FROM linked x
     WHERE x.kind = 'image' AND lower(coalesce(x.mime_type, '')) LIKE 'image/%'
       AND coalesce(x.document_type, '') <> 'floor_plan' AND coalesce(x.primary_category, '') <> 'unit_plan'
       AND (coalesce(x.title, '') || ' ' || coalesce(x.original_name, '')) !~* '(سعر|أسعار|اسعار|قائمة الأسعار|price)'
       AND CASE WHEN x.width_px IS NOT NULL AND x.height_px IS NOT NULL THEN least(x.width_px, x.height_px) >= 300 ELSE coalesce(x.size_bytes, 0) >= 40000 END
     ORDER BY coalesce(x.checksum_sha256, x.content_etag, x.id::text),
       CASE WHEN x.id::text = main OR x.role = 'main_image' THEN 0 WHEN x.primary_category = 'hero_image' THEN 1 ELSE 2 END)
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'bucket', p.storage_bucket, 'path', p.storage_path) ORDER BY p.rank_, p.area DESC, p.id), '[]')
    INTO photos FROM (SELECT * FROM pics ORDER BY rank_, area DESC, id LIMIT 40) p;

  SELECT coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'bucket', v.storage_bucket, 'path', v.storage_path, 'duration', v.duration_seconds,
      'title', coalesce(nullif(v.title, ''), v.original_name)) ORDER BY v.theirs, v.duration_seconds DESC NULLS LAST, v.id), '[]')
    INTO videos FROM (
      SELECT * FROM (
        SELECT DISTINCT ON (coalesce(f.checksum_sha256, f.content_etag, f.id::text)) f.*, (coalesce(f.origin, '') = 'social_intake') AS theirs
          FROM public.file_links l JOIN public.files f ON f.id = l.file_id
         WHERE l.record_id = p_project AND f.kind = 'video' AND app_private.customer_file_ok(f) AND (p_broker IS NULL OR app_private.broker_file_ok(p_project, f.id))
         ORDER BY coalesce(f.checksum_sha256, f.content_etag, f.id::text), f.created_at DESC) once
       ORDER BY once.theirs, once.duration_seconds DESC NULLS LAST, once.id LIMIT 12) v;

  SELECT jsonb_build_object('id', b.id, 'bucket', b.storage_bucket, 'path', b.storage_path, 'name', coalesce(nullif(b.title, ''), b.original_name))
    INTO brochure FROM public.file_links l JOIN public.files b ON b.id = l.file_id
   WHERE l.record_id = p_project AND app_private.customer_file_ok(b) AND (p_broker IS NULL OR app_private.broker_file_ok(p_project, b.id))
     AND (b.kind = 'pdf' OR lower(coalesce(b.mime_type, '')) = 'application/pdf')
     AND (b.primary_category = 'brochure' OR (coalesce(b.title, '') || ' ' || coalesce(b.original_name, '')) ~* '(بروشور|كتي(ّ)?ب|brochure)')
     AND (coalesce(b.title, '') || ' ' || coalesce(b.original_name, '')) !~* '(سعر|أسعار|اسعار|قائمة الأسعار|price)'
   ORDER BY ((coalesce(b.title, '') || ' ' || coalesce(b.original_name, '')) ~* '(بروشور|كتي(ّ)?ب|brochure)') DESC, b.created_at DESC, b.id LIMIT 1;

  RETURN jsonb_build_object('photos', photos, 'videos', videos, 'brochure', brochure);
END $$;

-- The available units of a project (optionally only the chosen ones), as the units page lists them.
CREATE FUNCTION app_private.tl_units(p_project uuid, p_chosen uuid[], p_lang text, p_prices boolean) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT coalesce(jsonb_agg(u.row ORDER BY u.price NULLS LAST, u.id), '[]') FROM (
    SELECT r.id, app_private.record_num(r.data->'total_price') AS price, jsonb_build_object(
      'id', r.id,
      'code', coalesce(nullif(r.data->>'unit_code', ''), nullif(r.data->>'unit_number', '')),
      'type', app_private.option_label('units', 'unit_type', r.data->>'unit_type')->>(CASE WHEN p_lang = 'en' THEN 'en' ELSE 'ar' END),
      'bedrooms', app_private.record_num(r.data->'bedrooms'),
      'bathrooms', app_private.record_num(r.data->'bathrooms'),
      'area', coalesce(app_private.record_num(r.data->'unit_area'), app_private.record_num(r.data->'total_area')),
      'price', CASE WHEN p_prices THEN app_private.record_num(r.data->'total_price') END,
      'floor', app_private.option_label('units', 'floor', r.data->>'floor')->>(CASE WHEN p_lang = 'en' THEN 'en' ELSE 'ar' END)) AS row
      FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'units'
     WHERE r.data->>'project_id' = p_project::text AND app_private.unit_offered(r.data)
       AND (p_chosen IS NULL OR cardinality(p_chosen) = 0 OR r.id = ANY(p_chosen))) u $$;

-- One unit's page: the unit's own facts and its plan when the plan may leave (on a broker's link,
-- when it is approved for brokers).
CREATE FUNCTION app_private.tl_unit(p_unit uuid, p_project uuid, p_lang text, p_prices boolean, p_broker uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE u public.records; plan public.files; lang text := CASE WHEN p_lang = 'en' THEN 'en' ELSE 'ar' END;
BEGIN
  SELECT r.* INTO u FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'units' WHERE r.id = p_unit;
  IF u.id IS NULL OR u.data->>'project_id' IS DISTINCT FROM p_project::text OR NOT app_private.unit_offered(u.data) THEN RETURN NULL; END IF;
  IF coalesce(u.data->>'unit_plan', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    SELECT f.* INTO plan FROM public.files f WHERE f.id = (u.data->>'unit_plan')::uuid AND app_private.share_file_ok(f)
       AND (p_broker IS NULL OR app_private.broker_file_ok(p_project, f.id));
  END IF;
  RETURN jsonb_build_object(
    'id', u.id,
    'code', coalesce(nullif(u.data->>'unit_code', ''), nullif(u.data->>'unit_number', '')),
    'type', app_private.option_label('units', 'unit_type', u.data->>'unit_type')->>lang,
    'bedrooms', app_private.record_num(u.data->'bedrooms'),
    'bathrooms', app_private.record_num(u.data->'bathrooms'),
    'area', coalesce(app_private.record_num(u.data->'unit_area'), app_private.record_num(u.data->'total_area')),
    'price', CASE WHEN p_prices THEN app_private.record_num(u.data->'total_price') END,
    'floor', app_private.option_label('units', 'floor', u.data->>'floor')->>lang,
    'total_area', app_private.record_num(u.data->'total_area'),
    'private_area', app_private.record_num(u.data->'private_area'),
    'facade', app_private.option_label('units', 'facade', u.data->>'facade')->>lang,
    'parking', nullif(u.data->>'parking_space', ''),
    'model', nullif(u.data->>'unit_model', ''),
    'components', coalesce((SELECT jsonb_agg(app_private.option_label('units', 'unit_components', c)->>lang)
       FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(u.data->'unit_components') = 'array' THEN u.data->'unit_components' ELSE '[]' END) c), '[]'),
    'plan', CASE WHEN plan.id IS NULL THEN NULL ELSE jsonb_build_object('id', plan.id, 'bucket', plan.storage_bucket, 'path', plan.storage_path) END);
END $$;

-- The live link for a token, or NULL: unknown, revoked, past its expiry (a year when none was
-- set), or a broker's link whose broker may no longer offer the project.
CREATE FUNCTION app_private.tracked_link_live(p_token text) RETURNS public.tracked_links
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE l public.tracked_links;
BEGIN
  IF coalesce(p_token, '') !~ '^[A-Za-z0-9]{8,32}$' THEN RETURN NULL; END IF;
  SELECT * INTO l FROM public.tracked_links WHERE token = p_token;
  IF l.id IS NULL OR l.revoked_at IS NOT NULL OR coalesce(l.expires_at, l.created_at + interval '365 days') <= now() THEN RETURN NULL; END IF;
  IF l.broker_id IS NOT NULL AND app_private.broker_project_terms(l.broker_id, l.project_id) IS NULL THEN RETURN NULL; END IF;
  RETURN l;
END $$;

-- Which sections this project can offer right now.
CREATE FUNCTION app_private.tl_sections(p_project uuid, p_broker uuid DEFAULT NULL) RETURNS text[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE m jsonb := app_private.tl_media(p_project, p_broker); d jsonb; out text[] := '{}';
BEGIN
  SELECT r.data INTO d FROM public.records r WHERE r.id = p_project;
  IF jsonb_array_length(m->'photos') > 0 THEN out := array_append(out, 'photos'); END IF;
  IF jsonb_array_length(m->'videos') > 0 THEN out := array_append(out, 'videos'); END IF;
  IF m->'brochure' IS NOT NULL AND m->'brochure' <> 'null'::jsonb THEN out := array_append(out, 'brochure'); END IF;
  IF EXISTS (SELECT 1 FROM public.records r JOIN public.models x ON x.id = r.model_id AND x.name = 'units'
      WHERE r.data->>'project_id' = p_project::text AND app_private.unit_offered(r.data)) THEN out := array_append(out, 'units'); END IF;
  IF app_private.project_maps_url(d) IS NOT NULL THEN out := array_append(out, 'location'); END IF;
  RETURN out;
END $$;

-- ---------------------------------------------------------------- the one door (service role)
-- p carries the token for every action but 'mint'.
--   page  {token, section, lang}   → {kind:'project'|'unit', …} or {state:'gone'}
--   unit  {token, unit_id, lang}   → {unit} (a unit of the link's project, still available)
--   file  {token, file_id}         → {bucket, path} for a file this link shows, else gone
--   track {token, session, events} → {recorded}
--   mint  {token, project_id, unit_id?, unit_ids?, focus?, chat_wid?, conversation_record_id?, client_id?, sent_via, user_id?}
--         (the staff endpoint, after it has checked the person) → {token, sections, cover_file_id}
CREATE FUNCTION public.app_tracked_link_public(p_action text, p jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p_ jsonb := coalesce(p, '{}'::jsonb); l public.tracked_links; d jsonb; media jsonb; unit jsonb; prices boolean := true; terms jsonb;
  lang text := CASE WHEN p_->>'lang' = 'en' THEN 'en' ELSE 'ar' END; sections text[]; section text; out jsonb; place jsonb;
  price_from numeric; price_to numeric; fid uuid; ev jsonb; n int := 0; recent int; kind_ text; sec text; val numeric;
  project uuid; unit_id uuid; chosen uuid[]; pm uuid; um uuid; chat_client uuid; made public.tracked_links;
BEGIN
  IF p_action = 'mint' THEN
    pm := (SELECT id FROM public.models WHERE name = 'all_projects');
    um := (SELECT id FROM public.models WHERE name = 'units');
    project := app_private.lz_uuid(p_->>'project_id');
    IF project IS NULL OR NOT EXISTS (SELECT 1 FROM public.records WHERE id = project AND model_id = pm) THEN
      RETURN jsonb_build_object('error', 'project_not_found');
    END IF;
    IF coalesce(p_->>'token', '') !~ '^[A-Za-z0-9]{8,32}$' THEN RETURN jsonb_build_object('error', 'bad_token'); END IF;
    IF coalesce(p_->>'sent_via', '') NOT IN ('rep', 'bulk', 'agent', 'bot') THEN RETURN jsonb_build_object('error', 'bad_sender'); END IF;
    unit_id := app_private.lz_uuid(p_->>'unit_id');
    IF unit_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.records WHERE id = unit_id AND model_id = um AND data->>'project_id' = project::text) THEN
      RETURN jsonb_build_object('error', 'unit_not_in_project');
    END IF;
    IF jsonb_typeof(p_->'unit_ids') = 'array' AND jsonb_array_length(p_->'unit_ids') > 0 THEN
      SELECT array_agg(DISTINCT app_private.lz_uuid(x)) INTO chosen FROM jsonb_array_elements_text(p_->'unit_ids') x;
      IF array_position(chosen, NULL) IS NOT NULL OR cardinality(chosen) > 2000
         OR (SELECT count(*) FROM public.records WHERE id = ANY(chosen) AND model_id = um AND data->>'project_id' = project::text) <> cardinality(chosen) THEN
        RETURN jsonb_build_object('error', 'units_not_in_project');
      END IF;
    END IF;
    -- The chat's linked client, so the interest shows on the client too.
    chat_client := app_private.lz_uuid(p_->>'client_id');
    IF chat_client IS NULL AND app_private.lz_uuid(p_->>'conversation_record_id') IS NOT NULL THEN
      SELECT app_private.lz_uuid(CASE WHEN jsonb_typeof(r.data->'client_link') = 'array' THEN r.data->'client_link'->>0 ELSE r.data->>'client_link' END)
        INTO chat_client FROM public.records r WHERE r.id = app_private.lz_uuid(p_->>'conversation_record_id');
    END IF;
    sections := CASE WHEN unit_id IS NULL THEN app_private.tl_sections(project) ELSE '{}' END;
    INSERT INTO public.tracked_links(token, project_id, unit_id, unit_ids, focus, chat_wid, conversation_record_id, client_id, sent_via, sections,
      created_by_user_id, expires_at)
    VALUES (p_->>'token', project, unit_id, CASE WHEN unit_id IS NULL THEN chosen END,
      CASE WHEN unit_id IS NOT NULL THEN 'unit' WHEN p_->>'focus' = 'units' OR cardinality(chosen) > 0 THEN 'units' ELSE 'project' END,
      nullif(left(p_->>'chat_wid', 120), ''), app_private.lz_uuid(p_->>'conversation_record_id'), chat_client, p_->>'sent_via', sections,
      app_private.lz_uuid(p_->>'user_id'), now() + interval '365 days')
    RETURNING * INTO made;
    media := CASE WHEN unit_id IS NULL THEN app_private.tl_media(project) END;
    RETURN jsonb_build_object('token', made.token, 'sections', to_jsonb(made.sections), 'cover_file_id', media->'photos'->0->>'id');
  END IF;

  l := app_private.tracked_link_live(p_->>'token');
  IF l.id IS NULL THEN RETURN jsonb_build_object('state', 'gone'); END IF;
  IF l.broker_id IS NOT NULL THEN
    terms := app_private.broker_project_terms(l.broker_id, l.project_id);
    prices := coalesce((terms->>'prices')::boolean, false);
  END IF;
  SELECT r.data INTO d FROM public.records r WHERE r.id = l.project_id;
  IF d IS NULL THEN RETURN jsonb_build_object('state', 'gone'); END IF;

  IF p_action = 'track' THEN
    IF coalesce(p_->>'session', '') !~ '^[A-Za-z0-9_-]{6,64}$' OR jsonb_typeof(p_->'events') IS DISTINCT FROM 'array' THEN RETURN jsonb_build_object('recorded', 0); END IF;
    -- A noisy page cannot flood the table: at most 2,000 events per link per hour.
    SELECT count(*) INTO recent FROM public.tracked_link_events WHERE link_id = l.id AND created_at > now() - interval '1 hour';
    IF recent >= 2000 THEN RETURN jsonb_build_object('recorded', 0, 'reason', 'rate'); END IF;
    FOR ev IN SELECT e FROM jsonb_array_elements(p_->'events') WITH ORDINALITY AS t(e, i) WHERE i <= 40 LOOP
      kind_ := ev->>'kind';
      IF kind_ IS NULL OR kind_ NOT IN ('view', 'photo_open', 'video_play', 'video_progress', 'time', 'brochure_page', 'map_open', 'unit_open', 'units_filter') THEN CONTINUE; END IF;
      sec := CASE WHEN ev->>'section' IN ('photos', 'videos', 'brochure', 'location', 'units', 'unit') THEN ev->>'section' END;
      val := CASE WHEN jsonb_typeof(ev->'value') = 'number' THEN (ev->>'value')::numeric END;
      IF kind_ = 'time' THEN val := least(greatest(val, 0), 120); IF coalesce(val, 0) = 0 THEN CONTINUE; END IF; END IF;
      IF kind_ = 'video_progress' THEN val := least(greatest(round(val), 0), 100); END IF;
      INSERT INTO public.tracked_link_events(link_id, session_id, kind, section, item, value)
      VALUES (l.id, p_->>'session', kind_, sec, left(ev->>'item', 200), val);
      n := n + 1;
    END LOOP;
    RETURN jsonb_build_object('recorded', n);
  END IF;

  IF p_action = 'file' THEN
    fid := app_private.lz_uuid(p_->>'file_id');
    IF fid IS NULL THEN RETURN jsonb_build_object('state', 'gone'); END IF;
    media := app_private.tl_media(l.project_id, l.broker_id);
    -- The cover heads every page of the link, a unit's page included.
    IF media->'photos'->0->>'id' = fid::text THEN
      RETURN jsonb_build_object('bucket', media->'photos'->0->>'bucket', 'path', media->'photos'->0->>'path');
    END IF;
    IF l.unit_id IS NOT NULL THEN
      unit := app_private.tl_unit(l.unit_id, l.project_id, lang, prices, l.broker_id);
      IF unit->'plan'->>'id' = fid::text THEN RETURN jsonb_build_object('bucket', unit->'plan'->>'bucket', 'path', unit->'plan'->>'path'); END IF;
      RETURN jsonb_build_object('state', 'gone');
    END IF;
    SELECT x INTO out FROM (
      SELECT e AS x FROM jsonb_array_elements(media->'photos') e WHERE 'photos' = ANY(l.sections)
      UNION ALL SELECT e FROM jsonb_array_elements(media->'videos') e WHERE 'videos' = ANY(l.sections)
      UNION ALL SELECT media->'brochure' WHERE 'brochure' = ANY(l.sections) AND media->'brochure' IS NOT NULL) z
     WHERE x->>'id' = fid::text LIMIT 1;
    IF out IS NULL AND 'units' = ANY(l.sections) THEN
      -- A unit's plan, opened from the units page.
      SELECT jsonb_build_object('bucket', f.storage_bucket, 'path', f.storage_path) INTO out
        FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'units'
        JOIN public.files f ON f.id::text = r.data->>'unit_plan'
       WHERE r.data->>'project_id' = l.project_id::text AND app_private.unit_offered(r.data) AND f.id = fid AND app_private.share_file_ok(f)
         AND (l.broker_id IS NULL OR app_private.broker_file_ok(l.project_id, f.id))
         AND (l.unit_ids IS NULL OR cardinality(l.unit_ids) = 0 OR r.id = ANY(l.unit_ids)) LIMIT 1;
      RETURN coalesce(out, jsonb_build_object('state', 'gone'));
    END IF;
    RETURN CASE WHEN out IS NULL THEN jsonb_build_object('state', 'gone') ELSE jsonb_build_object('bucket', out->>'bucket', 'path', out->>'path') END;
  END IF;

  IF p_action = 'unit' THEN
    unit_id := app_private.lz_uuid(p_->>'unit_id');
    IF l.unit_ids IS NOT NULL AND cardinality(l.unit_ids) > 0 AND NOT unit_id = ANY(l.unit_ids) THEN RETURN jsonb_build_object('state', 'gone'); END IF;
    unit := app_private.tl_unit(unit_id, l.project_id, lang, prices, l.broker_id);
    RETURN CASE WHEN unit IS NULL THEN jsonb_build_object('state', 'gone') ELSE jsonb_build_object('unit', unit) END;
  END IF;

  IF p_action <> 'page' THEN RAISE EXCEPTION 'unknown_action: Unknown action' USING ERRCODE = 'WS422'; END IF;
  place := app_private.project_place(d);
  SELECT min(app_private.record_num(r.data->'total_price')), max(app_private.record_num(r.data->'total_price')) INTO price_from, price_to
    FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'units'
   WHERE r.data->>'project_id' = l.project_id::text AND app_private.unit_offered(r.data);
  media := app_private.tl_media(l.project_id, l.broker_id);
  out := jsonb_build_object('project', jsonb_build_object(
      'name', coalesce(d->>'project_name', ''),
      'district', place->'district'->>lang,
      'city', place->'city'->>lang,
      'readiness', CASE WHEN lower(coalesce(d->>'construction_status', '')) IN ('ready', 'جاهز', 'completed') OR lower(coalesce(d->>'project_status', '')) IN ('ready', 'available') THEN 'ready'
                        WHEN coalesce(d->>'construction_status', d->>'project_status', '') <> '' THEN 'off_plan' END,
      'handover_date', left(nullif(d->>'handover_date', ''), 10),
      'price_from', CASE WHEN prices THEN price_from END,
      'price_to', CASE WHEN prices THEN price_to END,
      'cover', media->'photos'->0));
  IF l.unit_id IS NOT NULL THEN
    unit := app_private.tl_unit(l.unit_id, l.project_id, lang, prices, l.broker_id);
    IF unit IS NULL THEN RETURN jsonb_build_object('state', 'gone'); END IF;
    RETURN out || jsonb_build_object('kind', 'unit', 'unit', unit);
  END IF;
  sections := ARRAY(SELECT s FROM unnest(ARRAY['photos', 'videos', 'brochure', 'units', 'location']) s WHERE s = ANY(l.sections));
  section := CASE WHEN p_->>'section' = ANY(sections) THEN p_->>'section' ELSE sections[1] END;
  out := out || jsonb_build_object('kind', 'project', 'sections', to_jsonb(sections), 'section', section);
  IF section = 'photos' THEN out := out || jsonb_build_object('photos', media->'photos'); END IF;
  IF section = 'videos' THEN out := out || jsonb_build_object('videos', media->'videos'); END IF;
  IF section = 'brochure' THEN out := out || jsonb_build_object('brochure', media->'brochure'); END IF;
  IF section = 'units' THEN out := out || jsonb_build_object('units', app_private.tl_units(l.project_id, l.unit_ids, lang, prices)); END IF;
  IF section = 'location' THEN
    out := out || jsonb_build_object('location', jsonb_build_object('maps_url', app_private.project_maps_url(d),
      'district', place->'district'->>lang, 'city', place->'city'->>lang));
  END IF;
  RETURN out;
END $$;

REVOKE ALL ON FUNCTION app_private.share_file_ok(public.files), app_private.customer_file_ok(public.files),
  app_private.option_label(text, text, text), app_private.record_num(jsonb), app_private.unit_offered(jsonb),
  app_private.broker_project_terms(uuid, uuid), app_private.project_place(jsonb), app_private.project_maps_url(jsonb),
  app_private.broker_file_ok(uuid, uuid), app_private.tl_media(uuid, uuid), app_private.tl_units(uuid, uuid[], text, boolean),
  app_private.tl_unit(uuid, uuid, text, boolean, uuid), app_private.tracked_link_live(text), app_private.tl_sections(uuid, uuid), public.app_tracked_link_public(text, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_tracked_link_public(text, jsonb) TO service_role;

COMMIT;

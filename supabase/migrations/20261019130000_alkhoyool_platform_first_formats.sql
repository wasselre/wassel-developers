-- Platform first: a post's placements decide its format.
-- Content type (post, carousel, story, video) and placements used to be picked
-- separately and contradicted each other: a story on a feed placement, an image
-- post on Reels (video only), a carousel on stories. The type chose the
-- workflow, the placements chose the files, and publishing used neither: one
-- publication per platform with the first approved file, so feed + story became
-- one Instagram post and a carousel lost its slides. Stories also needed a
-- caption to be approved, though no story shows one.
-- Now:
--   * alk_placements says which formats a placement accepts (image, carousel,
--     video), whether it shows a caption, and a carousel's slide limit.
--   * Content stores its format (and slides for a carousel), allowed only when
--     every placement accepts it. The content type, and so the workflow and the
--     writing fields, follows the format: image -> post, carousel -> carousel,
--     video -> video. A client that still sends a type gets the matching format,
--     checked the same way, so contradictions are refused either way.
--   * A caption is required only when one of the placements shows it.
--   * Final files are of the format's media: one per shape, or the slide count
--     per shape for a carousel (up to the placement limit).
--   * Publishing is per placement: each gets its own publication with the files
--     of its shape and no caption where it shows none, and the Instagram queue
--     sends only that placement's files.
-- Content made before this keeps its type and the earlier checks (format NULL).
-- Shared functions (alkhoyool_marketing, alkhoyool_instagram_service) are
-- patched from their live definitions: each edit must match exactly once.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------- placements
ALTER TABLE public.alk_placements
  ADD COLUMN IF NOT EXISTS formats text[],
  ADD COLUMN IF NOT EXISTS shows_caption boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS max_slides int;
-- Carousel limits are what the publisher carries (Instagram via bundle: 10).
UPDATE public.alk_placements p SET formats = v.formats, shows_caption = v.shows_caption, max_slides = v.max_slides
FROM (VALUES
  ('instagram_feed',  ARRAY['image','carousel','video'], true,  10),
  ('instagram_story', ARRAY['image','video'],            false, NULL),
  ('instagram_reels', ARRAY['video'],                    true,  NULL),
  ('facebook_feed',   ARRAY['image','carousel','video'], true,  10),
  ('facebook_story',  ARRAY['image','video'],            false, NULL),
  ('facebook_reels',  ARRAY['video'],                    true,  NULL),
  ('tiktok_feed',     ARRAY['image','carousel','video'], true,  35),
  ('snapchat_story',  ARRAY['image','video'],            false, NULL),
  ('youtube_shorts',  ARRAY['video'],                    true,  NULL),
  ('linkedin_post',   ARRAY['image','carousel','video'], true,  20),
  ('x_post',          ARRAY['image','carousel','video'], true,  4)
) AS v(key, formats, shows_caption, max_slides)
WHERE p.key = v.key;
UPDATE public.alk_placements SET formats = media WHERE formats IS NULL;
ALTER TABLE public.alk_placements
  ALTER COLUMN formats SET NOT NULL,
  ADD CONSTRAINT alk_placements_formats_known CHECK (cardinality(formats) > 0 AND formats <@ ARRAY['image','carousel','video']),
  ADD CONSTRAINT alk_placements_carousel_slides CHECK (CASE WHEN 'carousel' = ANY(formats) THEN max_slides BETWEEN 2 AND 35 ELSE max_slides IS NULL END);

ALTER TABLE public.mos_content
  ADD COLUMN IF NOT EXISTS format text,
  ADD COLUMN IF NOT EXISTS slides int;
ALTER TABLE public.mos_content
  ADD CONSTRAINT mos_content_format_known CHECK (format IS NULL OR format IN ('image','carousel','video')),
  ADD CONSTRAINT mos_content_carousel_slides CHECK (CASE WHEN format = 'carousel' THEN slides BETWEEN 2 AND 35 ELSE slides IS NULL END);

ALTER TABLE public.mos_publications ADD COLUMN IF NOT EXISTS placement text REFERENCES public.alk_placements(key);

-- ---------------------------------------------------------------- formats
-- Formats every one of the placements accepts, in a fixed order.
CREATE OR REPLACE FUNCTION alkhoyool_private.mk_formats(p_placements text[]) RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM public.alk_placements p WHERE p.key = ANY(p_placements)) THEN '{}'::text[]
  ELSE ARRAY(SELECT u.f FROM unnest(ARRAY['image','carousel','video']) WITH ORDINALITY AS u(f, o)
    WHERE NOT EXISTS (SELECT 1 FROM public.alk_placements p WHERE p.key = ANY(p_placements) AND NOT u.f = ANY(p.formats)) ORDER BY u.o) END $$;

CREATE OR REPLACE FUNCTION alkhoyool_private.mk_max_slides(p_placements text[]) RETURNS int
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT min(p.max_slides) FROM public.alk_placements p WHERE p.key = ANY(p_placements) $$;

-- No placements (older content) keeps the caption rule as it was.
CREATE OR REPLACE FUNCTION alkhoyool_private.mk_needs_caption(p_placements text[]) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT cardinality(coalesce(p_placements, '{}')) = 0
  OR EXISTS (SELECT 1 FROM public.alk_placements p WHERE p.key = ANY(p_placements) AND p.shows_caption) $$;

CREATE OR REPLACE FUNCTION alkhoyool_private.mk_format_of_type(p_type_key text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT CASE p_type_key WHEN 'post' THEN 'image' WHEN 'story' THEN 'image' WHEN 'carousel' THEN 'carousel' WHEN 'video' THEN 'video' END $$;

CREATE OR REPLACE FUNCTION alkhoyool_private.mk_type_of_format(p_format text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT CASE p_format WHEN 'image' THEN 'post' WHEN 'carousel' THEN 'carousel' WHEN 'video' THEN 'video' END $$;

-- Why a format does not fit the placements ("CODE detail"), or NULL when it does.
CREATE OR REPLACE FUNCTION alkhoyool_private.mk_format_problem(p_placements text[], p_format text, p_slides int) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE allowed text[] := alkhoyool_private.mk_formats(p_placements); most int := alkhoyool_private.mk_max_slides(p_placements);
BEGIN
  IF cardinality(allowed) = 0 THEN RETURN 'NO_COMMON_FORMAT ' || array_to_string(p_placements, ', '); END IF;
  IF p_format IS NULL THEN RETURN 'FORMAT_REQUIRED ' || array_to_string(allowed, '/'); END IF;
  IF NOT p_format = ANY(allowed) THEN RETURN 'FORMAT_NOT_ALLOWED ' || p_format || ' (' || array_to_string(allowed, '/') || ')'; END IF;
  IF p_format = 'carousel' AND (p_slides IS NULL OR p_slides < 2 OR p_slides > most) THEN RETURN 'SLIDES_REQUIRED 2-' || most; END IF;
  RETURN NULL;
END $$;

-- The final files a format needs: per shape, its media and how many.
CREATE OR REPLACE FUNCTION alkhoyool_private.mk_required_files(p_placements text[], p_format text, p_slides int) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT coalesce(jsonb_agg(x.r || jsonb_build_object('media', jsonb_build_array(CASE p_format WHEN 'video' THEN 'video' ELSE 'image' END),
    'count', CASE WHEN p_format = 'carousel' THEN p_slides ELSE 1 END) ORDER BY x.o), '[]'::jsonb)
  FROM jsonb_array_elements(alkhoyool_private.mk_required_sizes(p_placements)) WITH ORDINALITY AS x(r, o) $$;

-- The workflow snapshot without caption requirements (placements that show none).
CREATE OR REPLACE FUNCTION alkhoyool_private.mk_strip_caption(p_steps jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT CASE WHEN jsonb_typeof(p_steps) = 'array' THEN coalesce(jsonb_agg(CASE WHEN x.s ? 'required_fields'
    THEN jsonb_set(x.s, '{required_fields}', coalesce((SELECT jsonb_agg(f) FROM jsonb_array_elements(x.s->'required_fields') f WHERE f <> '"caption"'::jsonb), '[]'::jsonb))
    ELSE x.s END ORDER BY x.o), '[]'::jsonb) ELSE p_steps END
  FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_steps) = 'array' THEN p_steps ELSE '[]'::jsonb END) WITH ORDINALITY AS x(s, o) $$;

-- ---------------------------------------------------------------- final files
CREATE OR REPLACE FUNCTION alkhoyool_private.mk_check_sizes(p_content uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE c public.mos_content; req jsonb; missing text; extra text; over text; wrong text; media text; most int; finals jsonb;
BEGIN
  SELECT * INTO c FROM public.mos_content WHERE id = p_content;
  IF c.id IS NULL OR cardinality(c.placements) = 0 THEN RETURN; END IF;
  IF c.format IS NULL THEN
    -- Content from before formats: one fitting file per shape, any media.
    req := alkhoyool_private.mk_required_sizes(c.placements);
    SELECT string_agg((r->>'aspect') || ' (≥' || (r->>'min_width') || 'px wide)', ', ') INTO missing FROM jsonb_array_elements(req) r
     WHERE NOT EXISTS (SELECT 1 FROM alkhoyool_private.mk_final_sizes(c.id) s
       WHERE alkhoyool_private.mk_fits(s.width, s.height, (r->>'ratio')::numeric, (r->>'tolerance')::numeric, (r->>'min_width')::int));
    SELECT string_agg(coalesce(s.width::text, '?') || 'x' || coalesce(s.height::text, '?'), ', ') INTO extra FROM alkhoyool_private.mk_final_sizes(c.id) s
     WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(req) r
       WHERE alkhoyool_private.mk_fits(s.width, s.height, (r->>'ratio')::numeric, (r->>'tolerance')::numeric, (r->>'min_width')::int));
    IF missing IS NOT NULL THEN RAISE EXCEPTION 'MARKETING:SIZES_MISSING %', missing; END IF;
    IF extra IS NOT NULL THEN RAISE EXCEPTION 'MARKETING:SIZES_NOT_REQUIRED %', extra; END IF;
    RETURN;
  END IF;
  req := alkhoyool_private.mk_required_files(c.placements, c.format, c.slides);
  media := CASE c.format WHEN 'video' THEN 'video' ELSE 'image' END;
  most := CASE WHEN c.format = 'carousel' THEN alkhoyool_private.mk_max_slides(c.placements) ELSE 1 END;
  SELECT coalesce(jsonb_agg(jsonb_build_object('w', f.width_px, 'h', f.height_px, 'k', f.kind)), '[]'::jsonb) INTO finals
    FROM public.mos_asset_links al JOIN public.mos_assets a ON a.id = al.asset_id
    JOIN public.files f ON f.id = a.file_id AND f.archived_at IS NULL
    WHERE al.content_id = c.id AND al.role LIKE 'final%' AND al.superseded_at IS NULL;
  SELECT string_agg(DISTINCT coalesce(m->>'k', '?'), ', ') INTO wrong FROM jsonb_array_elements(finals) m WHERE m->>'k' IS DISTINCT FROM media;
  IF wrong IS NOT NULL THEN RAISE EXCEPTION 'MARKETING:FILE_KIND_NOT_FORMAT % (needed: %)', wrong, media; END IF;
  SELECT string_agg(CASE WHEN s.n < s.need THEN (s.r->>'aspect') || ' (≥' || (s.r->>'min_width') || 'px wide) ' || s.n || '/' || s.need END, ', '),
         string_agg(CASE WHEN s.n > most THEN (s.r->>'aspect') || ' ' || s.n || '/' || most END, ', ')
    INTO missing, over
    FROM (SELECT r, (r->>'count')::int AS need,
      (SELECT count(*)::int FROM jsonb_array_elements(finals) m
        WHERE alkhoyool_private.mk_fits((m->>'w')::int, (m->>'h')::int, (r->>'ratio')::numeric, (r->>'tolerance')::numeric, (r->>'min_width')::int)) AS n
      FROM jsonb_array_elements(req) r) s;
  SELECT string_agg(coalesce(m->>'w', '?') || 'x' || coalesce(m->>'h', '?'), ', ') INTO extra FROM jsonb_array_elements(finals) m
   WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(req) r
     WHERE alkhoyool_private.mk_fits((m->>'w')::int, (m->>'h')::int, (r->>'ratio')::numeric, (r->>'tolerance')::numeric, (r->>'min_width')::int));
  IF missing IS NOT NULL THEN RAISE EXCEPTION 'MARKETING:SIZES_MISSING %', missing; END IF;
  IF over IS NOT NULL THEN RAISE EXCEPTION 'MARKETING:TOO_MANY_FILES %', over; END IF;
  IF extra IS NOT NULL THEN RAISE EXCEPTION 'MARKETING:SIZES_NOT_REQUIRED %', extra; END IF;
END $$;

-- Final uploads are refused early when they fit no shape or are the wrong media.
CREATE OR REPLACE FUNCTION alkhoyool_private.mk_size_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE c public.mos_content; w int; h int; k text; req jsonb; media text;
BEGIN
  IF NEW.role NOT LIKE 'final%' THEN RETURN NEW; END IF;
  SELECT * INTO c FROM public.mos_content WHERE id = NEW.content_id;
  IF c.id IS NULL OR cardinality(c.placements) = 0 THEN RETURN NEW; END IF;
  SELECT f.width_px, f.height_px, f.kind INTO w, h, k FROM public.mos_assets a JOIN public.files f ON f.id = a.file_id WHERE a.id = NEW.asset_id;
  IF c.format IS NOT NULL THEN
    media := CASE c.format WHEN 'video' THEN 'video' ELSE 'image' END;
    IF k IS DISTINCT FROM media THEN RAISE EXCEPTION 'MARKETING:FILE_KIND_NOT_FORMAT % (needed: %)', coalesce(k, '?'), media; END IF;
  END IF;
  IF w IS NULL OR h IS NULL THEN RAISE EXCEPTION 'MARKETING:SIZE_UNKNOWN Upload a file whose dimensions can be read'; END IF;
  req := alkhoyool_private.mk_required_sizes(c.placements);
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(req) r
      WHERE alkhoyool_private.mk_fits(w, h, (r->>'ratio')::numeric, (r->>'tolerance')::numeric, (r->>'min_width')::int)) THEN
    RAISE EXCEPTION 'MARKETING:SIZE_NOT_REQUIRED %x% (needed: %)', w, h,
      (SELECT string_agg((r->>'aspect') || ' ≥' || (r->>'min_width') || 'px wide, e.g. ' || (r->>'width') || 'x' || (r->>'height'), '; ') FROM jsonb_array_elements(req) r);
  END IF;
  RETURN NEW;
END $$;

-- ---------------------------------------------------------------- creating content
CREATE OR REPLACE FUNCTION public.alk_marketing_content_create(p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE v_placements text[] := ARRAY(SELECT DISTINCT jsonb_array_elements_text(coalesce(p_payload->'placements','[]'::jsonb)));
  v_channels jsonb; v_out jsonb; v_format text; v_slides int; v_problem text; v_type uuid; v_files jsonb;
BEGIN
  PERFORM alkhoyool_private.mk_validate_placements(v_placements, nullif(p_payload->>'campaign_id','')::uuid);
  IF cardinality(v_placements) > 0 THEN
    -- The format decides the content type; a client that still sends a type gets that type's format.
    v_format := coalesce(nullif(p_payload->>'format',''), alkhoyool_private.mk_format_of_type(
      (SELECT ct.key FROM public.mos_content_types ct WHERE ct.id = nullif(p_payload->>'content_type_id','')::uuid)));
    v_slides := CASE WHEN v_format = 'carousel' THEN nullif(p_payload->>'slides','')::int END;
    v_problem := alkhoyool_private.mk_format_problem(v_placements, v_format, v_slides);
    IF v_problem IS NOT NULL THEN RAISE EXCEPTION 'MARKETING:%', v_problem; END IF;
    SELECT ct.id INTO v_type FROM public.mos_content_types ct WHERE ct.key = alkhoyool_private.mk_type_of_format(v_format) AND ct.is_active;
    IF v_type IS NULL THEN RAISE EXCEPTION 'MARKETING:UNKNOWN_CONTENT_TYPE %', alkhoyool_private.mk_type_of_format(v_format); END IF;
    p_payload := p_payload || jsonb_build_object('content_type_id', v_type);
  END IF;
  SELECT coalesce(jsonb_agg(DISTINCT p.platform), '[]'::jsonb) INTO v_channels FROM public.alk_placements p WHERE p.key = ANY(v_placements);
  IF cardinality(v_placements) > 0 AND coalesce(p_payload->>'purpose','organic') <> 'paid' THEN p_payload := p_payload || jsonb_build_object('channels', v_channels); END IF;
  v_out := public.alkhoyool_marketing('content_create', p_payload);
  v_files := CASE WHEN v_format IS NULL THEN alkhoyool_private.mk_required_sizes(v_placements) ELSE alkhoyool_private.mk_required_files(v_placements, v_format, v_slides) END;
  UPDATE public.mos_content mc SET placements = v_placements, batch_id = nullif(p_payload->>'batch_id','')::uuid, format = v_format, slides = v_slides,
    data = mc.data || jsonb_build_object('required_sizes', v_files)
      || CASE WHEN alkhoyool_private.mk_needs_caption(v_placements) THEN '{}'::jsonb ELSE jsonb_build_object('alk_steps', alkhoyool_private.mk_strip_caption(mc.data->'alk_steps')) END
  WHERE mc.id = (v_out->>'id')::uuid;
  RETURN v_out || jsonb_build_object('required_sizes', v_files, 'format', v_format, 'slides', v_slides);
END $$;

-- A planned post may name its format (and slides); its content type follows it.
CREATE OR REPLACE FUNCTION alkhoyool_private.mk_item_payload(p_plan jsonb, p_day date, p_n int, p_item jsonb) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT jsonb_build_object(
  'title', btrim(p_plan->>'name') || ' · ' || to_char(p_day, 'YYYY-MM-DD') || ' · ' || p_n,
  'content_type_id', (SELECT ct.id FROM public.mos_content_types ct WHERE ct.key = coalesce(alkhoyool_private.mk_type_of_format(p_item->>'format'),
    p_item->>'content_type_key', p_plan->>'content_type_key', 'post') AND ct.is_active),
  'project_id', p_plan->>'project_id', 'campaign_id', p_plan->>'campaign_id', 'purpose', coalesce(p_plan->>'purpose', 'organic'),
  'brief', coalesce(p_item->>'brief', p_plan->>'brief', ''),
  'target_publish_at', ((p_day::text || ' ' || coalesce(p_item->>'time', p_plan->>'time', '10:00'))::timestamp AT TIME ZONE 'Asia/Riyadh'),
  'placements', coalesce(p_item->'placements', '[]'::jsonb))
  || CASE WHEN p_item ? 'format' THEN jsonb_build_object('format', p_item->>'format', 'slides', p_item->'slides') ELSE '{}'::jsonb END $$;

CREATE OR REPLACE FUNCTION public.alk_marketing_batch(p_action text, p_plan jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE r record; payload jsonb; items jsonb := '[]'::jsonb; planned jsonb := '[]'::jsonb; steps jsonb; type_key text;
  batch uuid := nullif(p_plan->>'id', '')::uuid; made uuid; created jsonb := '[]'::jsonb; total int; labels jsonb := '{}'::jsonb;
  allowed jsonb; bad text; at text; v_places text[]; v_format text; v_slides int; v_problem text;
BEGIN
  PERFORM alkhoyool_private.mk_require('content.plan');
  IF p_action IS DISTINCT FROM 'preview' AND p_action IS DISTINCT FROM 'create' THEN RAISE EXCEPTION 'MARKETING:UNKNOWN_ACTION'; END IF;
  IF p_action = 'create' AND batch IS NOT NULL AND EXISTS (SELECT 1 FROM public.alk_content_batches b WHERE b.id = batch) THEN
    RETURN alkhoyool_private.mk_batch_result(batch);
  END IF;
  PERFORM alkhoyool_private.mk_batch_check(p_plan);
  SELECT count(*) INTO total FROM alkhoyool_private.mk_expand(p_plan);
  IF total = 0 THEN RAISE EXCEPTION 'MARKETING:EMPTY_PLAN'; END IF;
  IF total > 300 THEN RAISE EXCEPTION 'MARKETING:PLAN_TOO_LARGE %', total; END IF;
  SELECT cm.requirements->'execution_settings'->'placements' INTO allowed FROM public.mos_campaigns cm WHERE cm.id = nullif(p_plan->>'campaign_id', '')::uuid;
  IF jsonb_typeof(allowed) IS DISTINCT FROM 'array' THEN allowed := NULL;
  ELSIF jsonb_array_length(allowed) = 0 THEN allowed := NULL;
  END IF;

  FOR r IN SELECT * FROM alkhoyool_private.mk_expand(p_plan) LOOP
    -- Appended to per-post errors so the planner can point at the post.
    at := ' · ' || r.day::text || ' #' || r.n::text;
    IF r.item ? 'time' AND coalesce(r.item->>'time', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN RAISE EXCEPTION 'MARKETING:TIME_REQUIRED%', at; END IF;
    payload := alkhoyool_private.mk_item_payload(p_plan, r.day, r.n, r.item);
    IF payload->>'content_type_id' IS NULL THEN
      RAISE EXCEPTION 'MARKETING:UNKNOWN_CONTENT_TYPE %', coalesce(r.item->>'content_type_key', p_plan->>'content_type_key', 'post') || at;
    END IF;
    IF jsonb_typeof(payload->'placements') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'MARKETING:PLACEMENTS_REQUIRED%', at;
    ELSIF jsonb_array_length(payload->'placements') = 0 THEN RAISE EXCEPTION 'MARKETING:PLACEMENTS_REQUIRED%', at;
    END IF;
    v_places := ARRAY(SELECT jsonb_array_elements_text(payload->'placements'));
    SELECT string_agg(x, ', ') INTO bad FROM unnest(v_places) x WHERE NOT EXISTS (SELECT 1 FROM public.alk_placements p WHERE p.key = x);
    IF bad IS NOT NULL THEN RAISE EXCEPTION 'MARKETING:UNKNOWN_PLACEMENT %', bad || at; END IF;
    IF allowed IS NOT NULL THEN
      SELECT string_agg(x, ', ') INTO bad FROM unnest(v_places) x WHERE NOT allowed ? x;
      IF bad IS NOT NULL THEN RAISE EXCEPTION 'MARKETING:PLACEMENT_NOT_IN_CAMPAIGN %', bad || at; END IF;
    END IF;
    -- Older plans name a content type instead of a format; it is checked the same way.
    v_format := coalesce(nullif(r.item->>'format', ''), alkhoyool_private.mk_format_of_type(coalesce(r.item->>'content_type_key', p_plan->>'content_type_key', 'post')));
    v_slides := CASE WHEN v_format = 'carousel' THEN nullif(r.item->>'slides', '')::int END;
    v_problem := alkhoyool_private.mk_format_problem(v_places, v_format, v_slides);
    IF v_problem IS NOT NULL THEN RAISE EXCEPTION 'MARKETING:%', v_problem || at; END IF;
    IF p_action = 'preview' THEN
      steps := alkhoyool_private.mk_plan(alkhoyool_private.mk_steps(alkhoyool_private.mk_type_of_format(v_format)), (payload->>'target_publish_at')::timestamptz);
      planned := planned || coalesce(steps, '[]'::jsonb);
      labels := labels || coalesce((SELECT jsonb_object_agg(s->>'key', jsonb_build_object('en', s->>'label_en', 'ar', s->>'label_ar'))
        FROM jsonb_array_elements(coalesce(steps, '[]'::jsonb)) s WHERE s->>'key' IS NOT NULL), '{}'::jsonb);
      items := items || jsonb_build_array(jsonb_build_object('day', r.day, 'n', r.n, 'title', payload->>'title', 'publish_at', payload->>'target_publish_at',
        'placements', payload->'placements', 'format', v_format, 'slides', v_slides, 'sizes', alkhoyool_private.mk_required_files(v_places, v_format, v_slides),
        'starts_at', steps->0->>'start_at', 'late', (steps->0->>'start_at')::timestamptz < now()));
    END IF;
  END LOOP;

  IF p_action = 'preview' THEN
    RETURN jsonb_build_object('items', items, 'total', total, 'step_labels', labels,
      'demand', alkhoyool_private.mk_demand((p_plan->>'starts_on')::date - 21, (p_plan->>'ends_on')::date, planned));
  END IF;

  -- A concurrent create of the same plan waits here, then finds the first one's batch.
  INSERT INTO public.alk_content_batches(id, workspace_id, name, starts_on, ends_on, plan, project_id, campaign_id, created_by_user_id)
  VALUES (coalesce(batch, gen_random_uuid()), alkhoyool_private.workspace_of_kind('marketing'), btrim(p_plan->>'name'), (p_plan->>'starts_on')::date,
    (p_plan->>'ends_on')::date, p_plan, nullif(p_plan->>'project_id', '')::uuid, nullif(p_plan->>'campaign_id', '')::uuid, alkhoyool_private.app_user_id())
  ON CONFLICT (id) DO NOTHING RETURNING id INTO made;
  IF made IS NULL THEN RETURN alkhoyool_private.mk_batch_result(batch); END IF;
  FOR r IN SELECT * FROM alkhoyool_private.mk_expand(p_plan) LOOP
    payload := alkhoyool_private.mk_item_payload(p_plan, r.day, r.n, r.item) || jsonb_build_object('batch_id', made);
    created := created || jsonb_build_array(public.alk_marketing_content_create(payload)->'id');
  END LOOP;
  RETURN jsonb_build_object('batch_id', made, 'content_ids', created);
END $$;

-- ---------------------------------------------------------------- publishing per placement
-- The placement a publication is for: the one asked for, the one an existing
-- publication already has, or the content's only placement on that platform.
CREATE OR REPLACE FUNCTION alkhoyool_private.mk_publication_placement(c public.mos_content, p_channel text, p_requested text, p_publication uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE candidates text[]; existing text;
BEGIN
  IF c.id IS NULL OR cardinality(coalesce(c.placements, '{}')) = 0 THEN RETURN NULL; END IF;
  candidates := ARRAY(SELECT p.key FROM public.alk_placements p WHERE p.key = ANY(c.placements) AND p.platform = p_channel ORDER BY p.sort);
  IF cardinality(candidates) = 0 THEN RAISE EXCEPTION 'MARKETING:PLATFORM_NOT_PLANNED %', p_channel; END IF;
  IF nullif(p_requested, '') IS NOT NULL THEN
    IF NOT p_requested = ANY(candidates) THEN RAISE EXCEPTION 'MARKETING:PLACEMENT_NOT_PLANNED %', p_requested; END IF;
    RETURN p_requested;
  END IF;
  SELECT mp.placement INTO existing FROM public.mos_publications mp WHERE mp.id = p_publication;
  IF existing IS NOT NULL THEN RETURN existing; END IF;
  IF cardinality(candidates) = 1 THEN RETURN candidates[1]; END IF;
  RAISE EXCEPTION 'MARKETING:PLACEMENT_REQUIRED %', array_to_string(candidates, ', ');
END $$;

-- The approved files that fit a placement's shape and media, in approval order.
CREATE OR REPLACE FUNCTION alkhoyool_private.mk_placement_files(p_snapshot jsonb, p_placement text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT coalesce(jsonb_agg(x.f ORDER BY x.o), '[]'::jsonb)
  FROM jsonb_array_elements(coalesce(p_snapshot->'files', '[]'::jsonb)) WITH ORDINALITY AS x(f, o)
  JOIN public.files fl ON fl.id = (x.f->>'file_id')::uuid
  JOIN public.alk_placements p ON p.key = p_placement
  WHERE fl.kind = ANY(p.media) AND alkhoyool_private.mk_fits(fl.width_px, fl.height_px, p.ratio, p.tolerance, p.min_width) $$;

-- What is sent for a placement: its files only, and no caption where it shows none.
CREATE OR REPLACE FUNCTION alkhoyool_private.mk_placement_snapshot(p_snapshot jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE place text := p_snapshot->>'placement'; matched jsonb; shows boolean;
BEGIN
  IF place IS NULL THEN RETURN p_snapshot; END IF;
  matched := alkhoyool_private.mk_placement_files(p_snapshot, place);
  IF jsonb_array_length(matched) = 0 THEN RAISE EXCEPTION 'MARKETING:NO_FILE_FOR_PLACEMENT %', place; END IF;
  SELECT p.shows_caption INTO shows FROM public.alk_placements p WHERE p.key = place;
  RETURN p_snapshot || jsonb_build_object('files', matched) || CASE WHEN shows THEN '{}'::jsonb ELSE jsonb_build_object('caption', NULL) END;
END $$;

-- Records the placement on a scheduled publication and its execution.
CREATE OR REPLACE FUNCTION alkhoyool_private.mk_publication_place(p_publication uuid, c public.mos_content, p_placement text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE matched jsonb; shows boolean;
BEGIN
  IF p_placement IS NULL OR p_publication IS NULL THEN RETURN; END IF;
  matched := alkhoyool_private.mk_placement_files(c.data->'alk_approval', p_placement);
  IF jsonb_array_length(matched) = 0 THEN RAISE EXCEPTION 'MARKETING:NO_FILE_FOR_PLACEMENT %', p_placement; END IF;
  SELECT p.shows_caption INTO shows FROM public.alk_placements p WHERE p.key = p_placement;
  UPDATE public.mos_publications mp SET placement = p_placement,
    placement_variant = CASE WHEN p_placement LIKE '%\_story' THEN 'story' ELSE 'feed' END,
    caption = CASE WHEN shows THEN mp.caption END,
    file_id = (matched->0->>'file_id')::uuid,
    asset_ids = ARRAY(SELECT (m->>'asset_id')::uuid FROM jsonb_array_elements(matched) m)
  WHERE mp.id = p_publication;
  UPDATE public.alkhoyool_marketing_execution e SET snapshot = e.snapshot || jsonb_build_object('placement', p_placement)
  WHERE e.publication_id = p_publication AND e.kind = 'organic';
END $$;

-- ---------------------------------------------------------------- shared functions, patched in place
CREATE FUNCTION pg_temp.mk_patch(p_fn regprocedure, p_edits jsonb) RETURNS void LANGUAGE plpgsql AS $patch$
DECLARE def text := pg_get_functiondef(p_fn); e jsonb; n int;
BEGIN
  FOR e IN SELECT * FROM jsonb_array_elements(p_edits) LOOP
    n := (length(def) - length(replace(def, e->>0, ''))) / length(e->>0);
    IF n <> 1 THEN RAISE EXCEPTION 'patch of % expected the text once, found % times: %', p_fn, n, left(e->>0, 90); END IF;
    def := replace(def, e->>0, e->>1);
  END LOOP;
  EXECUTE def;
END $patch$;

-- Captions only where a placement shows one; publications per placement.
SELECT pg_temp.mk_patch('public.alkhoyool_marketing(text,jsonb)'::regprocedure, jsonb_build_array(
  jsonb_build_array(
    $o$IF (step->'required_fields' @> '["caption"]'::jsonb OR final_step) AND (NULLIF(btrim(member.data->>'caption'),'') IS NULL$o$,
    $n$IF (step->'required_fields' @> '["caption"]'::jsonb OR (final_step AND alkhoyool_private.mk_needs_caption(member.placements))) AND (NULLIF(btrim(member.data->>'caption'),'') IS NULL$n$),
  jsonb_build_array(
    $o$destination_key := channel||':'||COALESCE(account_uuid::text,'unconfigured');$o$,
    $n$destination_key := channel||':'||COALESCE(account_uuid::text,'unconfigured')||COALESCE(':'||alkhoyool_private.mk_publication_placement(c, channel, p_payload->>'placement', NULLIF(p_payload->>'publication_id','')::uuid),'');$n$),
  jsonb_build_array(
    $o$RETURN jsonb_build_object('id',pub);$o$,
    $n$PERFORM alkhoyool_private.mk_publication_place(pub, c, alkhoyool_private.mk_publication_placement(c, channel, p_payload->>'placement', pub));
    RETURN jsonb_build_object('id',pub);$n$)));

-- The Instagram queue: the placement is not part of the approval, and the job
-- carries only that placement's files (and caption).
DO $ig$
BEGIN
  IF to_regprocedure('public.alkhoyool_instagram_service(text,jsonb)') IS NOT NULL THEN
    PERFORM pg_temp.mk_patch('public.alkhoyool_instagram_service(text,jsonb)'::regprocedure, jsonb_build_array(
      jsonb_build_array(
        $o$(e.snapshot-'scheduled_at'-'platform'-'account_id') IS DISTINCT FROM$o$,
        $n$(e.snapshot-'scheduled_at'-'platform'-'account_id'-'placement') IS DISTINCT FROM$n$),
      jsonb_build_array(
        $o$VALUES(e.id,e.content_id,e.publication_id,e.snapshot) RETURNING * INTO j;$o$,
        $n$VALUES(e.id,e.content_id,e.publication_id,alkhoyool_private.mk_placement_snapshot(e.snapshot)) RETURNING * INTO j;$n$)));
  END IF;
END $ig$;

DO $grants$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['alkhoyool_private.mk_formats(text[])', 'alkhoyool_private.mk_max_slides(text[])', 'alkhoyool_private.mk_needs_caption(text[])',
    'alkhoyool_private.mk_format_of_type(text)', 'alkhoyool_private.mk_type_of_format(text)', 'alkhoyool_private.mk_format_problem(text[],text,int)',
    'alkhoyool_private.mk_required_files(text[],text,int)', 'alkhoyool_private.mk_strip_caption(jsonb)',
    'alkhoyool_private.mk_publication_placement(public.mos_content,text,text,uuid)', 'alkhoyool_private.mk_placement_files(jsonb,text)',
    'alkhoyool_private.mk_publication_place(uuid,public.mos_content,text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
  END LOOP;
  -- The Instagram queue runs as the service role (SECURITY INVOKER).
  REVOKE ALL ON FUNCTION alkhoyool_private.mk_placement_snapshot(jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION alkhoyool_private.mk_placement_snapshot(jsonb) TO service_role;
END $grants$;

NOTIFY pgrst, 'reload schema';
COMMIT;

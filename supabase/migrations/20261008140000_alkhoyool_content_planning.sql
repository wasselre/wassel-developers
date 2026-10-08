-- Content planning (phase 3).
-- * Placements: each content item names its platforms' placements, and the
--   required file sizes follow from them. Final files must cover exactly those
--   sizes — nothing more, nothing less — checked from the uploaded files'
--   recorded pixel dimensions.
-- * Batches: a date range plus a weekly pattern (and per-day overrides)
--   expands into content items, each scheduled backward and assigned like any
--   other item. A preview reports team demand against capacity per day.
-- Paid content may only use placements its campaign preset allows.
BEGIN;

CREATE TABLE public.alk_placements (
  key text PRIMARY KEY CHECK (key ~ '^[a-z0-9_]{1,60}$'),
  platform text NOT NULL CHECK (platform IN ('instagram','facebook','tiktok','snapchat','youtube','linkedin','x')),
  name_en text NOT NULL,
  name_ar text NOT NULL,
  width int NOT NULL CHECK (width BETWEEN 100 AND 8000),
  height int NOT NULL CHECK (height BETWEEN 100 AND 8000),
  aspect text NOT NULL,
  media text[] NOT NULL DEFAULT ARRAY['image','video'],
  sort int NOT NULL DEFAULT 0
);
INSERT INTO public.alk_placements(key,platform,name_en,name_ar,width,height,aspect,media,sort) VALUES
 ('instagram_feed','instagram','Instagram feed','موجز إنستغرام',1080,1350,'4:5',ARRAY['image','video'],1),
 ('instagram_story','instagram','Instagram story','ستوري إنستغرام',1080,1920,'9:16',ARRAY['image','video'],2),
 ('instagram_reels','instagram','Instagram reels','ريلز إنستغرام',1080,1920,'9:16',ARRAY['video'],3),
 ('facebook_feed','facebook','Facebook feed','موجز فيسبوك',1080,1350,'4:5',ARRAY['image','video'],4),
 ('facebook_story','facebook','Facebook story','ستوري فيسبوك',1080,1920,'9:16',ARRAY['image','video'],5),
 ('facebook_reels','facebook','Facebook reels','ريلز فيسبوك',1080,1920,'9:16',ARRAY['video'],6),
 ('tiktok_feed','tiktok','TikTok','تيك توك',1080,1920,'9:16',ARRAY['video'],7),
 ('snapchat_story','snapchat','Snapchat','سناب شات',1080,1920,'9:16',ARRAY['image','video'],8),
 ('youtube_shorts','youtube','YouTube Shorts','يوتيوب شورتس',1080,1920,'9:16',ARRAY['video'],9),
 ('linkedin_post','linkedin','LinkedIn post','منشور لينكدإن',1200,1200,'1:1',ARRAY['image','video'],10),
 ('x_post','x','X post','منشور إكس',1600,900,'16:9',ARRAY['image','video'],11);

CREATE TABLE public.alk_content_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.alk_workspaces(id) ON DELETE RESTRICT,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  starts_on date NOT NULL,
  ends_on date NOT NULL CHECK (ends_on >= starts_on AND ends_on - starts_on <= 92),
  plan jsonb NOT NULL,
  project_id uuid,
  campaign_id uuid REFERENCES public.mos_campaigns(id) ON DELETE SET NULL,
  created_by_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.mos_content
  ADD COLUMN IF NOT EXISTS placements text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS batch_id uuid REFERENCES public.alk_content_batches(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS mos_content_batch ON public.mos_content(batch_id) WHERE batch_id IS NOT NULL;

DO $rls$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['alk_placements','alk_content_batches'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
    EXECUTE format('CREATE POLICY alkhoyool_account_boundary ON public.%I AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()))', t);
  END LOOP;
END $rls$;
CREATE POLICY alk_access_read ON public.alk_placements FOR SELECT TO authenticated USING (true);
CREATE POLICY alk_access_read ON public.alk_content_batches FOR SELECT TO authenticated USING ((SELECT alkhoyool_private.has('marketing','content.view')));

-- ---------------------------------------------------------------- sizes
-- Distinct required sizes for a set of placements.
CREATE FUNCTION alkhoyool_private.mk_required_sizes(p_placements text[]) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT coalesce(jsonb_agg(jsonb_build_object('width', width, 'height', height, 'aspect', aspect, 'placements', keys) ORDER BY width, height), '[]'::jsonb)
  FROM (SELECT width, height, min(aspect) AS aspect, jsonb_agg(key ORDER BY sort) AS keys FROM public.alk_placements WHERE key = ANY(p_placements) GROUP BY width, height) s $$;

-- Final files on a content item, by pixel size.
CREATE FUNCTION alkhoyool_private.mk_final_sizes(p_content uuid) RETURNS TABLE(width int, height int, files int)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT f.width_px, f.height_px, count(*)::int FROM public.mos_asset_links al JOIN public.mos_assets a ON a.id = al.asset_id
  JOIN public.files f ON f.id = a.file_id AND f.archived_at IS NULL
  WHERE al.content_id = p_content AND al.role LIKE 'final%' AND al.superseded_at IS NULL GROUP BY 1, 2 $$;

-- Raise unless the final files cover exactly the required sizes.
CREATE FUNCTION alkhoyool_private.mk_check_sizes(p_content uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE c public.mos_content; missing text; extra text;
BEGIN
  SELECT * INTO c FROM public.mos_content WHERE id = p_content;
  IF c.id IS NULL OR cardinality(c.placements) = 0 THEN RETURN; END IF;
  SELECT string_agg(r->>'width' || 'x' || (r->>'height'), ', ') INTO missing FROM jsonb_array_elements(alkhoyool_private.mk_required_sizes(c.placements)) r
   WHERE NOT EXISTS (SELECT 1 FROM alkhoyool_private.mk_final_sizes(c.id) s WHERE s.width = (r->>'width')::int AND s.height = (r->>'height')::int);
  SELECT string_agg(coalesce(s.width::text, '?') || 'x' || coalesce(s.height::text, '?'), ', ') INTO extra FROM alkhoyool_private.mk_final_sizes(c.id) s
   WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(alkhoyool_private.mk_required_sizes(c.placements)) r WHERE s.width = (r->>'width')::int AND s.height = (r->>'height')::int);
  IF missing IS NOT NULL THEN RAISE EXCEPTION 'MARKETING:SIZES_MISSING %', missing; END IF;
  IF extra IS NOT NULL THEN RAISE EXCEPTION 'MARKETING:SIZES_NOT_REQUIRED %', extra; END IF;
END $$;

-- Final uploads are refused early when their size is not one the placements need.
CREATE FUNCTION alkhoyool_private.mk_size_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE c public.mos_content; w int; h int;
BEGIN
  IF NEW.role NOT LIKE 'final%' THEN RETURN NEW; END IF;
  SELECT * INTO c FROM public.mos_content WHERE id = NEW.content_id;
  IF c.id IS NULL OR cardinality(c.placements) = 0 THEN RETURN NEW; END IF;
  SELECT f.width_px, f.height_px INTO w, h FROM public.mos_assets a JOIN public.files f ON f.id = a.file_id WHERE a.id = NEW.asset_id;
  IF w IS NULL OR h IS NULL THEN RAISE EXCEPTION 'MARKETING:SIZE_UNKNOWN Upload a file whose dimensions can be read'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.alk_placements p WHERE p.key = ANY(c.placements) AND p.width = w AND p.height = h) THEN
    RAISE EXCEPTION 'MARKETING:SIZE_NOT_REQUIRED %x% (needed: %)', w, h,
      (SELECT string_agg(r->>'width' || 'x' || (r->>'height'), ', ') FROM jsonb_array_elements(alkhoyool_private.mk_required_sizes(c.placements)) r);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER alk_marketing_size_guard BEFORE INSERT OR UPDATE OF role, asset_id ON public.mos_asset_links
  FOR EACH ROW EXECUTE FUNCTION alkhoyool_private.mk_size_guard();

-- Size check before a step that requires final files can be submitted or approved.
CREATE FUNCTION alkhoyool_private.mk_size_step_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE step jsonb; c public.mos_content;
BEGIN
  IF NEW.status <> 'done' OR OLD.status = 'done' OR NEW.result NOT IN ('submitted','approved') THEN RETURN NEW; END IF;
  FOR c IN SELECT * FROM public.mos_content mc WHERE (NEW.subject_table = 'mos_content' AND mc.id = NEW.subject_id) OR (NEW.subject_table = 'mos_content_rows' AND mc.row_id = NEW.subject_id) LOOP
    SELECT e INTO step FROM jsonb_array_elements(coalesce(c.data->'alk_steps', '[]'::jsonb)) e WHERE e->>'key' = NEW.step_key LIMIT 1;
    IF step IS NOT NULL AND step->'required_files' @> '["final"]'::jsonb THEN PERFORM alkhoyool_private.mk_check_sizes(c.id); END IF;
  END LOOP;
  RETURN NEW;
END $$;
CREATE TRIGGER alk_marketing_size_step_guard BEFORE UPDATE OF status ON public.workflow_role_tasks
  FOR EACH ROW EXECUTE FUNCTION alkhoyool_private.mk_size_step_guard();

-- Placements must exist; paid content stays within its campaign's placements.
CREATE FUNCTION alkhoyool_private.mk_validate_placements(p_placements text[], p_campaign uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE bad text; allowed jsonb;
BEGIN
  SELECT string_agg(x, ', ') INTO bad FROM unnest(p_placements) x WHERE NOT EXISTS (SELECT 1 FROM public.alk_placements p WHERE p.key = x);
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'MARKETING:UNKNOWN_PLACEMENT %', bad; END IF;
  IF p_campaign IS NOT NULL THEN
    SELECT requirements->'execution_settings'->'placements' INTO allowed FROM public.mos_campaigns WHERE id = p_campaign;
    IF jsonb_typeof(allowed) = 'array' AND jsonb_array_length(allowed) > 0 THEN
      SELECT string_agg(x, ', ') INTO bad FROM unnest(p_placements) x WHERE NOT allowed ? x;
      IF bad IS NOT NULL THEN RAISE EXCEPTION 'MARKETING:PLACEMENT_NOT_IN_CAMPAIGN %', bad; END IF;
    END IF;
  END IF;
END $$;

-- Content creation stores placements on the row and derives publishing
-- channels from them. Implemented as a thin wrapper so the content engine
-- stays in one place: create through alkhoyool_marketing, then record the
-- placements (the size guards above read them).
CREATE FUNCTION public.alk_marketing_content_create(p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE v_placements text[] := ARRAY(SELECT DISTINCT jsonb_array_elements_text(coalesce(p_payload->'placements','[]'::jsonb)));
  v_channels jsonb; v_out jsonb;
BEGIN
  PERFORM alkhoyool_private.mk_validate_placements(v_placements, nullif(p_payload->>'campaign_id','')::uuid);
  SELECT coalesce(jsonb_agg(DISTINCT p.platform), '[]'::jsonb) INTO v_channels FROM public.alk_placements p WHERE p.key = ANY(v_placements);
  IF cardinality(v_placements) > 0 AND coalesce(p_payload->>'purpose','organic') <> 'paid' THEN p_payload := p_payload || jsonb_build_object('channels', v_channels); END IF;
  v_out := public.alkhoyool_marketing('content_create', p_payload);
  UPDATE public.mos_content mc SET placements = v_placements, batch_id = nullif(p_payload->>'batch_id','')::uuid,
    data = mc.data || jsonb_build_object('required_sizes', alkhoyool_private.mk_required_sizes(v_placements))
  WHERE mc.id = (v_out->>'id')::uuid;
  RETURN v_out || jsonb_build_object('required_sizes', alkhoyool_private.mk_required_sizes(v_placements));
END $$;

-- ---------------------------------------------------------------- batches
-- Expand a plan into dated items. Plan shape:
--   { name, starts_on, ends_on, time: "10:00", content_type_key, purpose, project_id, campaign_id, brief,
--     week: { "0": [ {placements:[...], time?, content_type_key?} ], ... "6": [...] },   -- 0 = Sunday
--     overrides: { "2026-10-20": [ ... ] } }                                             -- [] = nothing that day
CREATE FUNCTION alkhoyool_private.mk_expand(p_plan jsonb) RETURNS TABLE(day date, n int, item jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE d date; s date := (p_plan->>'starts_on')::date; e date := (p_plan->>'ends_on')::date; items jsonb; i int;
BEGIN
  IF s IS NULL OR e IS NULL OR e < s THEN RAISE EXCEPTION 'MARKETING:DATE_RANGE_REQUIRED'; END IF;
  IF e - s > 92 THEN RAISE EXCEPTION 'MARKETING:RANGE_TOO_LONG'; END IF;
  d := s;
  WHILE d <= e LOOP
    items := coalesce(p_plan->'overrides'->(d::text), p_plan->'week'->(extract(dow FROM d)::int::text), '[]'::jsonb);
    FOR i IN 0..jsonb_array_length(items) - 1 LOOP
      day := d; n := i + 1; item := items->i;
      RETURN NEXT;
    END LOOP;
    d := d + 1;
  END LOOP;
END $$;

CREATE FUNCTION alkhoyool_private.mk_item_payload(p_plan jsonb, p_day date, p_n int, p_item jsonb) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT jsonb_build_object(
  'title', btrim(p_plan->>'name') || ' · ' || to_char(p_day, 'YYYY-MM-DD') || ' · ' || p_n,
  'content_type_id', (SELECT ct.id FROM public.mos_content_types ct WHERE ct.key = coalesce(p_item->>'content_type_key', p_plan->>'content_type_key', 'post') AND ct.is_active),
  'project_id', p_plan->>'project_id', 'campaign_id', p_plan->>'campaign_id', 'purpose', coalesce(p_plan->>'purpose', 'organic'),
  'brief', coalesce(p_item->>'brief', p_plan->>'brief', ''),
  'target_publish_at', ((p_day::text || ' ' || coalesce(p_item->>'time', p_plan->>'time', '10:00'))::timestamp AT TIME ZONE 'Asia/Riyadh'),
  'placements', coalesce(p_item->'placements', '[]'::jsonb)) $$;

-- Team demand per day, role and task type against the role's combined
-- capacity: open tasks, the not-yet-opened steps of content in progress, and
-- (optionally) the steps of planned items that do not exist yet.
CREATE FUNCTION alkhoyool_private.mk_demand(p_from date, p_to date, p_planned jsonb) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  WITH ws AS (SELECT alkhoyool_private.workspace_of_kind('marketing') AS id),
  open_tasks AS (
    SELECT (t.due_at AT TIME ZONE 'Asia/Riyadh')::date AS day, coalesce(t.workspace_role_id, alkhoyool_private.mk_role_for_key(t.role_key)) AS role_id, t.task_type_id, t.step_key, false AS planned
    FROM public.workflow_role_tasks t WHERE t.status = 'open' AND t.subject_table IN ('mos_content','mos_content_rows')),
  future_steps AS (
    SELECT (st->>'due_at')::timestamptz AT TIME ZONE 'Asia/Riyadh' AS ts, st, c.id
    FROM public.mos_content c, jsonb_array_elements(coalesce(c.data->'alk_steps','[]'::jsonb)) WITH ORDINALITY AS x(st, pos)
    WHERE c.archived_at IS NULL AND NOT (c.data ? 'alk_approval')
      AND x.pos - 1 > coalesce((SELECT max(y.pos - 1) FROM jsonb_array_elements(c.data->'alk_steps') WITH ORDINALITY y(s2, pos)
        WHERE EXISTS (SELECT 1 FROM public.workflow_role_tasks t WHERE t.subject_table = 'mos_content' AND t.subject_id = c.id AND t.step_key = y.s2->>'key')), -1)),
  planned AS (SELECT (st->>'due_at')::timestamptz AT TIME ZONE 'Asia/Riyadh' AS ts, st FROM jsonb_array_elements(coalesce(p_planned,'[]'::jsonb)) st),
  demand AS (
    SELECT day, role_id, task_type_id, step_key, planned FROM open_tasks
    UNION ALL SELECT ts::date, nullif(st->>'role_id','')::uuid, nullif(st->>'task_type_id','')::uuid, st->>'key', false FROM future_steps
    UNION ALL SELECT ts::date, nullif(st->>'role_id','')::uuid, nullif(st->>'task_type_id','')::uuid, st->>'key', true FROM planned),
  agg AS (
    SELECT day, role_id, step_key, max(task_type_id::text)::uuid AS task_type_id, count(*)::int AS demand, count(*) FILTER (WHERE planned)::int AS planned
    FROM demand WHERE day BETWEEN p_from AND p_to AND role_id IS NOT NULL GROUP BY 1, 2, 3),
  cap AS (
    SELECT a.*, (SELECT CASE WHEN bool_or(x.c IS NULL) THEN NULL ELSE sum(x.c) END FROM (
        SELECT alkhoyool_private.mk_capacity(m.user_id, a.task_type_id) AS c FROM public.alk_workspace_members m
        JOIN public.alk_workspace_member_roles mr ON mr.member_id = m.id AND mr.role_id = a.role_id
        JOIN public.users u ON u.id = m.user_id AND u.is_active, ws WHERE m.workspace_id = ws.id AND m.status = 'active') x) AS capacity,
      (SELECT count(*) FROM public.alk_workspace_members m JOIN public.alk_workspace_member_roles mr ON mr.member_id = m.id AND mr.role_id = a.role_id, ws WHERE m.workspace_id = ws.id AND m.status = 'active')::int AS people
    FROM agg a)
  SELECT coalesce(jsonb_agg(jsonb_build_object('day', day, 'role_id', role_id, 'step_key', step_key, 'task_type_id', task_type_id,
    'demand', demand, 'planned', planned, 'capacity', CASE WHEN people = 0 THEN 0 ELSE capacity END, 'people', people,
    'over', people = 0 OR (capacity IS NOT NULL AND demand > capacity)) ORDER BY day, step_key), '[]'::jsonb) FROM cap
$$;

CREATE FUNCTION public.alk_marketing_batch(p_action text, p_plan jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE r record; payload jsonb; items jsonb := '[]'::jsonb; planned jsonb := '[]'::jsonb; steps jsonb; type_key text;
  batch uuid; created jsonb := '[]'::jsonb; total int;
BEGIN
  PERFORM alkhoyool_private.mk_require('content.plan');
  IF nullif(btrim(p_plan->>'name'), '') IS NULL THEN RAISE EXCEPTION 'MARKETING:NAME_REQUIRED'; END IF;
  SELECT count(*) INTO total FROM alkhoyool_private.mk_expand(p_plan);
  IF total = 0 THEN RAISE EXCEPTION 'MARKETING:EMPTY_PLAN'; END IF;
  IF total > 300 THEN RAISE EXCEPTION 'MARKETING:PLAN_TOO_LARGE %', total; END IF;
  FOR r IN SELECT * FROM alkhoyool_private.mk_expand(p_plan) LOOP
    payload := alkhoyool_private.mk_item_payload(p_plan, r.day, r.n, r.item);
    IF payload->>'content_type_id' IS NULL THEN RAISE EXCEPTION 'MARKETING:UNKNOWN_CONTENT_TYPE'; END IF;
    IF jsonb_array_length(payload->'placements') = 0 THEN RAISE EXCEPTION 'MARKETING:PLACEMENTS_REQUIRED %', r.day; END IF;
    PERFORM alkhoyool_private.mk_validate_placements(ARRAY(SELECT jsonb_array_elements_text(payload->'placements')), nullif(p_plan->>'campaign_id','')::uuid);
    IF p_action = 'preview' THEN
      SELECT key INTO type_key FROM public.mos_content_types WHERE id = (payload->>'content_type_id')::uuid;
      steps := alkhoyool_private.mk_plan(alkhoyool_private.mk_steps(type_key), (payload->>'target_publish_at')::timestamptz);
      planned := planned || coalesce(steps, '[]'::jsonb);
      items := items || jsonb_build_array(jsonb_build_object('day', r.day, 'n', r.n, 'title', payload->>'title', 'publish_at', payload->>'target_publish_at',
        'placements', payload->'placements', 'sizes', alkhoyool_private.mk_required_sizes(ARRAY(SELECT jsonb_array_elements_text(payload->'placements'))),
        'starts_at', steps->0->>'start_at', 'late', (steps->0->>'start_at')::timestamptz < now()));
    END IF;
  END LOOP;
  IF p_action = 'preview' THEN
    RETURN jsonb_build_object('items', items, 'total', total,
      'demand', alkhoyool_private.mk_demand((p_plan->>'starts_on')::date - 21, (p_plan->>'ends_on')::date, planned));
  ELSIF p_action = 'create' THEN
    INSERT INTO public.alk_content_batches(workspace_id, name, starts_on, ends_on, plan, project_id, campaign_id, created_by_user_id)
    VALUES (alkhoyool_private.workspace_of_kind('marketing'), btrim(p_plan->>'name'), (p_plan->>'starts_on')::date, (p_plan->>'ends_on')::date, p_plan,
      nullif(p_plan->>'project_id','')::uuid, nullif(p_plan->>'campaign_id','')::uuid, alkhoyool_private.app_user_id()) RETURNING id INTO batch;
    FOR r IN SELECT * FROM alkhoyool_private.mk_expand(p_plan) LOOP
      payload := alkhoyool_private.mk_item_payload(p_plan, r.day, r.n, r.item) || jsonb_build_object('batch_id', batch);
      created := created || jsonb_build_array(public.alk_marketing_content_create(payload)->'id');
    END LOOP;
    RETURN jsonb_build_object('batch_id', batch, 'content_ids', created);
  END IF;
  RAISE EXCEPTION 'MARKETING:UNKNOWN_ACTION';
END $$;

CREATE FUNCTION public.alk_marketing_demand(p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ BEGIN
  IF NOT (alkhoyool_private.has('marketing','content.plan') OR alkhoyool_private.has('marketing','content.assign') OR alkhoyool_private.has('marketing','workspace.capacity.manage')) THEN
    RAISE EXCEPTION 'MARKETING:ACCESS_DENIED' USING ERRCODE = '42501';
  END IF;
  IF p_to < p_from OR p_to - p_from > 92 THEN RAISE EXCEPTION 'MARKETING:RANGE_TOO_LONG'; END IF;
  RETURN alkhoyool_private.mk_demand(p_from, p_to, NULL);
END $$;

DO $grants$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['alkhoyool_private.mk_required_sizes(text[])','alkhoyool_private.mk_final_sizes(uuid)','alkhoyool_private.mk_check_sizes(uuid)',
    'alkhoyool_private.mk_validate_placements(text[],uuid)','alkhoyool_private.mk_expand(jsonb)','alkhoyool_private.mk_item_payload(jsonb,date,int,jsonb)',
    'alkhoyool_private.mk_demand(date,date,jsonb)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['alkhoyool_private.mk_size_guard()','alkhoyool_private.mk_size_step_guard()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['public.alk_marketing_content_create(jsonb)','public.alk_marketing_batch(text,jsonb)','public.alk_marketing_demand(date,date)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f);
  END LOOP;
END $grants$;

NOTIFY pgrst, 'reload schema';
COMMIT;

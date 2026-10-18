-- Batch planner: preview checks what create checks, create runs once, and a
-- batch can be undone.
-- * Preview accepted plans that create then refused: paid/both without a
--   campaign, a campaign from another project, an unknown project. Both now run
--   the same checks first, and per-post errors name the day and post
--   ("· 2026-11-03 #2") instead of only the placement.
-- * Times must be HH:MM. A blank default time used to schedule every post at
--   midnight.
-- * Create takes the plan's own id. Sending the same plan twice (a retry after
--   a lost response, a double submit) returns the batch already made instead
--   of a second copy of every post.
-- * Preview also returns each step's name, so the capacity list can show
--   "Writing" instead of "writing" when no content exists yet.
-- * alk_marketing_batch_undo archives the batch's posts that nobody has started
--   (archiving closes their open tasks) and keeps any post with work on it: a
--   finished or skipped task, attached files, a publication, an ad, or
--   anything written. The batch row stays, stamped undone_at.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.alk_content_batches
  ADD COLUMN IF NOT EXISTS undone_at timestamptz,
  ADD COLUMN IF NOT EXISTS undone_by_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL;

-- Plan-level checks shared by preview and create.
CREATE OR REPLACE FUNCTION alkhoyool_private.mk_batch_check(p_plan jsonb) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE purpose text := coalesce(p_plan->>'purpose', 'organic');
  project uuid := nullif(p_plan->>'project_id', '')::uuid;
  campaign uuid := nullif(p_plan->>'campaign_id', '')::uuid;
BEGIN
  IF nullif(btrim(p_plan->>'name'), '') IS NULL THEN RAISE EXCEPTION 'MARKETING:NAME_REQUIRED'; END IF;
  IF purpose NOT IN ('organic', 'paid', 'both') THEN RAISE EXCEPTION 'MARKETING:PURPOSE_INVALID %', purpose; END IF;
  IF coalesce(p_plan->>'time', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN RAISE EXCEPTION 'MARKETING:TIME_REQUIRED'; END IF;
  IF purpose IN ('paid', 'both') AND NOT EXISTS (SELECT 1 FROM public.mos_campaigns cm WHERE cm.id = campaign AND cm.archived_at IS NULL) THEN
    RAISE EXCEPTION 'MARKETING:CAMPAIGN_REQUIRED';
  END IF;
  IF project IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.v_all_projects p WHERE p.id = project) THEN RAISE EXCEPTION 'MARKETING:PROJECT_NOT_FOUND'; END IF;
  IF EXISTS (SELECT 1 FROM public.mos_campaigns cm WHERE cm.id = campaign AND cm.project_id IS DISTINCT FROM project) THEN
    RAISE EXCEPTION 'MARKETING:PROJECT_CAMPAIGN_MISMATCH';
  END IF;
END $$;

-- What a create returns for a batch that already exists.
CREATE OR REPLACE FUNCTION alkhoyool_private.mk_batch_result(p_batch uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT jsonb_build_object('batch_id', p_batch, 'replayed', true,
  'content_ids', coalesce((SELECT jsonb_agg(c.id ORDER BY c.target_publish_at, c.created_at, c.id) FROM public.mos_content c WHERE c.batch_id = p_batch), '[]'::jsonb)) $$;

CREATE OR REPLACE FUNCTION public.alk_marketing_batch(p_action text, p_plan jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE r record; payload jsonb; items jsonb := '[]'::jsonb; planned jsonb := '[]'::jsonb; steps jsonb; type_key text;
  batch uuid := nullif(p_plan->>'id', '')::uuid; made uuid; created jsonb := '[]'::jsonb; total int; labels jsonb := '{}'::jsonb;
  allowed jsonb; bad text; at text;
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
    SELECT string_agg(x, ', ') INTO bad FROM jsonb_array_elements_text(payload->'placements') x WHERE NOT EXISTS (SELECT 1 FROM public.alk_placements p WHERE p.key = x);
    IF bad IS NOT NULL THEN RAISE EXCEPTION 'MARKETING:UNKNOWN_PLACEMENT %', bad || at; END IF;
    IF allowed IS NOT NULL THEN
      SELECT string_agg(x, ', ') INTO bad FROM jsonb_array_elements_text(payload->'placements') x WHERE NOT allowed ? x;
      IF bad IS NOT NULL THEN RAISE EXCEPTION 'MARKETING:PLACEMENT_NOT_IN_CAMPAIGN %', bad || at; END IF;
    END IF;
    IF p_action = 'preview' THEN
      SELECT key INTO type_key FROM public.mos_content_types WHERE id = (payload->>'content_type_id')::uuid;
      steps := alkhoyool_private.mk_plan(alkhoyool_private.mk_steps(type_key), (payload->>'target_publish_at')::timestamptz);
      planned := planned || coalesce(steps, '[]'::jsonb);
      labels := labels || coalesce((SELECT jsonb_object_agg(s->>'key', jsonb_build_object('en', s->>'label_en', 'ar', s->>'label_ar'))
        FROM jsonb_array_elements(coalesce(steps, '[]'::jsonb)) s WHERE s->>'key' IS NOT NULL), '{}'::jsonb);
      items := items || jsonb_build_array(jsonb_build_object('day', r.day, 'n', r.n, 'title', payload->>'title', 'publish_at', payload->>'target_publish_at',
        'placements', payload->'placements', 'sizes', alkhoyool_private.mk_required_sizes(ARRAY(SELECT jsonb_array_elements_text(payload->'placements'))),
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

-- Archive the batch's untouched posts; keep and list the ones with work on them.
CREATE OR REPLACE FUNCTION public.alk_marketing_batch_undo(p_batch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE c record; removed int := 0; kept jsonb := '[]'::jsonb;
BEGIN
  PERFORM alkhoyool_private.mk_require('content.plan');
  PERFORM 1 FROM public.alk_content_batches b WHERE b.id = p_batch FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'MARKETING:BATCH_NOT_FOUND'; END IF;
  FOR c IN SELECT mc.* FROM public.mos_content mc WHERE mc.batch_id = p_batch AND mc.archived_at IS NULL ORDER BY mc.target_publish_at, mc.id FOR UPDATE LOOP
    IF EXISTS (SELECT 1 FROM public.workflow_role_tasks t WHERE t.subject_table = 'mos_content' AND t.subject_id = c.id AND t.status <> 'open')
      OR EXISTS (SELECT 1 FROM public.mos_asset_links al WHERE al.content_id = c.id)
      OR EXISTS (SELECT 1 FROM public.mos_publications mp WHERE mp.content_id = c.id)
      OR EXISTS (SELECT 1 FROM public.alkhoyool_marketing_execution e WHERE e.content_id = c.id)
      OR EXISTS (SELECT 1 FROM jsonb_each(c.data) d
        WHERE d.key IN ('headlines', 'caption', 'design_brief', 'visual_references', 'idea', 'hook', 'core_message', 'script', 'production_instructions', 'notes')
          AND d.value NOT IN ('null'::jsonb, '""'::jsonb, '[]'::jsonb, '{}'::jsonb))
    THEN
      kept := kept || jsonb_build_array(jsonb_build_object('id', c.id, 'title', c.title));
      CONTINUE;
    END IF;
    UPDATE public.workflow_role_tasks t SET status = 'skipped', late_flag = false, closed_at = now(), updated_at = now(),
      note = coalesce(t.note || ' ', '') || 'batch undone'
    WHERE t.subject_table = 'mos_content' AND t.subject_id = c.id AND t.status = 'open';
    UPDATE public.mos_content mc SET archived_at = now() WHERE mc.id = c.id;
    removed := removed + 1;
  END LOOP;
  UPDATE public.alk_content_batches b SET undone_at = coalesce(b.undone_at, now()), undone_by_user_id = coalesce(b.undone_by_user_id, alkhoyool_private.app_user_id())
  WHERE b.id = p_batch;
  RETURN jsonb_build_object('batch_id', p_batch, 'removed', removed, 'kept', kept);
END $$;

DO $grants$
DECLARE f text;
BEGIN
  -- Internal helpers: only the batch function (their owner) calls them.
  FOREACH f IN ARRAY ARRAY['alkhoyool_private.mk_batch_check(jsonb)', 'alkhoyool_private.mk_batch_result(uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['public.alk_marketing_batch(text,jsonb)', 'public.alk_marketing_batch_undo(uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f);
  END LOOP;
END $grants$;

NOTIFY pgrst, 'reload schema';
COMMIT;

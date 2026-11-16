-- Sales V1 S5: File AI productised (docs/file-ai-configuration.md).
-- Additive and backward compatible: the review functions, files.ai_review and every earlier column stay,
-- so the app already deployed keeps working until the new one arrives.
-- * Settings: which file types are read, which fields are filled, which record types are linked and how
--   sure a match must be, the tags list, the output language (new columns on file_enrichment_settings).
-- * Two new Technical permissions, seeded to every role that holds files.ai_review today (which was
--   seeded from files.manage), so no one's access changes: files.ai_settings_view (see the settings,
--   queue and usage) and files.ai_settings_manage (change them, edit the lists, read failed files again).
-- * No AI review: results are applied directly and marked as the AI's; a person edits any field.
-- * Faults fixed: a full queue no longer turns a file away silently (every allowed upload is queued and
--   the settings page shows the queue); a guessed category is marked (file_metadata_provenance.guessed);
--   the AI title reaches the upload dialog; links follow the settings for any record type, with a
--   confidence threshold, through the service-only file_ai_link_candidates.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ── Permissions ────────────────────────────────────────────────────────────────
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('files.ai_settings_view', 'technical', false, false, 'See file AI settings, queue and usage', 'عرض إعدادات قراءة الملفات بالذكاء الاصطناعي وطابورها واستهلاكها', 103),
  ('files.ai_settings_manage', 'technical', false, false, 'Change file AI settings and lists', 'تعديل إعدادات قراءة الملفات بالذكاء الاصطناعي وقوائمها', 104)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT DISTINCT rp.role_id, k.key, 'all'
  FROM public.app_workspace_role_permissions rp
  JOIN public.app_workspace_roles r ON r.id = rp.role_id
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'technical'
  CROSS JOIN (VALUES ('files.ai_settings_view'), ('files.ai_settings_manage')) k(key)
 WHERE rp.permission_key = 'files.ai_review'
ON CONFLICT (role_id, permission_key) DO NOTHING;

-- ── Settings ───────────────────────────────────────────────────────────────────
ALTER TABLE public.file_enrichment_settings
  ADD COLUMN IF NOT EXISTS read_kinds text[] NOT NULL DEFAULT ARRAY['image','pdf','document','video','audio']::text[],
  ADD COLUMN IF NOT EXISTS fill_fields text[] NOT NULL DEFAULT ARRAY['description','title','primary_category','subjects','asset_nature',
    'acquisition_source','usage_rights','production_state','tags']::text[],
  ADD COLUMN IF NOT EXISTS link_targets jsonb NOT NULL DEFAULT '[{"model":"all_projects","min_confidence":0.9}]'::jsonb,
  ADD COLUMN IF NOT EXISTS output_language text NOT NULL DEFAULT 'ar',
  ADD COLUMN IF NOT EXISTS tag_list text[] NOT NULL DEFAULT '{}'::text[],
  ADD COLUMN IF NOT EXISTS tags_from_list_only boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS settings_version integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz,
  ADD COLUMN IF NOT EXISTS updated_by uuid;

-- A guessed value (the model gave none from the list; code chose the closest) is marked as such.
ALTER TABLE public.file_metadata_provenance ADD COLUMN IF NOT EXISTS guessed boolean NOT NULL DEFAULT false;
ALTER TABLE public.file_metadata_provenance ADD COLUMN IF NOT EXISTS confidence numeric;

INSERT INTO public.file_enrichment_settings(id) VALUES (true) ON CONFLICT (id) DO NOTHING;

CREATE OR REPLACE FUNCTION app_private.file_ai_settings_problems(p jsonb) RETURNS text[]
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE out text[] := '{}'; x jsonb; v text;
BEGIN
  IF p ? 'read_kinds' THEN
    IF jsonb_typeof(p->'read_kinds') <> 'array' THEN out := out || 'read_kinds'; ELSE
      FOR v IN SELECT jsonb_array_elements_text(p->'read_kinds') LOOP
        IF v NOT IN ('image','pdf','document','video','audio') THEN out := out || ('read_kinds:' || v); END IF;
      END LOOP;
    END IF;
  END IF;
  IF p ? 'fill_fields' THEN
    IF jsonb_typeof(p->'fill_fields') <> 'array' THEN out := out || 'fill_fields'; ELSE
      FOR v IN SELECT jsonb_array_elements_text(p->'fill_fields') LOOP
        IF v NOT IN ('description','title','primary_category','subjects','asset_nature','acquisition_source','usage_rights',
                     'production_state','tags') THEN out := out || ('fill_fields:' || v); END IF;
      END LOOP;
    END IF;
  END IF;
  IF p ? 'link_targets' THEN
    IF jsonb_typeof(p->'link_targets') <> 'array' THEN out := out || 'link_targets'; ELSE
      FOR x IN SELECT jsonb_array_elements(p->'link_targets') LOOP
        IF jsonb_typeof(x) <> 'object' OR coalesce(x->>'model', '') = ''
           OR jsonb_typeof(x->'min_confidence') <> 'number'
           OR (x->>'min_confidence')::numeric < 0.5 OR (x->>'min_confidence')::numeric > 1 THEN
          out := out || ('link_targets:' || coalesce(x->>'model', '?'));
        END IF;
      END LOOP;
    END IF;
  END IF;
  IF p ? 'output_language' AND coalesce(p->>'output_language', '') NOT IN ('ar','en') THEN out := out || 'output_language'; END IF;
  IF p ? 'tag_list' AND (jsonb_typeof(p->'tag_list') <> 'array' OR jsonb_array_length(p->'tag_list') > 300) THEN out := out || 'tag_list'; END IF;
  RETURN out;
END $$;
REVOKE ALL ON FUNCTION app_private.file_ai_settings_problems(jsonb) FROM PUBLIC, anon, authenticated;

-- The data key that names a record of a model: the card's title field, else a usual name key.
CREATE OR REPLACE FUNCTION app_private.file_ai_name_key(p_model uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH fields AS (
    SELECT f->>'id' AS id, f->>'name' AS name
      FROM public.models m,
           jsonb_array_elements(coalesce(m.schema->'sections', '[]'::jsonb)) s,
           jsonb_array_elements(coalesce(s->'fields', '[]'::jsonb)) f
     WHERE m.id = p_model)
  SELECT coalesce(
    (SELECT fields.name FROM fields, public.models m WHERE m.id = p_model AND fields.id = m.card_config->>'title_field_id' LIMIT 1),
    (SELECT k.key FROM unnest(ARRAY['project_name','name','title','full_name','building_name','unit_number','deal_name']) WITH ORDINALITY k(key, n)
      WHERE EXISTS (SELECT 1 FROM fields WHERE fields.name = k.key) ORDER BY k.n LIMIT 1),
    CASE (SELECT name FROM public.models WHERE id = p_model) WHEN 'all_projects' THEN 'project_name' ELSE 'name' END);
$$;
REVOKE ALL ON FUNCTION app_private.file_ai_name_key(uuid) FROM PUBLIC, anon, authenticated;

-- Records of the given models whose name the file shows, with how sure the match is (1 = the same name).
-- Service role only: the worker sends the names the model read, nothing about the file itself.
CREATE OR REPLACE FUNCTION public.file_ai_link_candidates(p_names text[], p_models text[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
  WITH q AS (
    SELECT DISTINCT btrim(n) AS raw, public.wassell_search_norm(btrim(n)) AS norm
      FROM unnest(coalesce(p_names, '{}'::text[])) n
     WHERE length(public.wassell_search_norm(btrim(n))) >= 2
  ),
  target AS (
    SELECT m.id, m.name, app_private.file_ai_name_key(m.id) AS name_key
      FROM public.models m WHERE m.name = ANY(coalesce(p_models, '{}'::text[]))
  ),
  cand AS (
    SELECT t.id AS model_id, t.name AS model_name, r.id AS record_id, r.data->>t.name_key AS label,
           public.wassell_search_norm(r.data->>t.name_key) AS nlabel
      FROM target t JOIN public.records r ON r.model_id = t.id
     WHERE coalesce(r.data->>t.name_key, '') <> ''
  ),
  matched AS (
    SELECT c.model_id, c.model_name, c.record_id, c.label, q.raw AS matched_name,
           CASE WHEN c.nlabel = q.norm THEN 1.00
                ELSE round(least(length(c.nlabel), length(q.norm))::numeric
                           / nullif(greatest(length(c.nlabel), length(q.norm)), 0), 2) END AS confidence
      FROM cand c
      JOIN q ON length(c.nlabel) >= 2
            AND (c.nlabel = q.norm OR c.nlabel LIKE q.norm || '%' OR q.norm LIKE c.nlabel || '%')
  ),
  best AS (
    SELECT DISTINCT ON (record_id) * FROM matched ORDER BY record_id, confidence DESC
  ),
  ranked AS (
    SELECT best.*, row_number() OVER (PARTITION BY model_id ORDER BY confidence DESC, label) AS n FROM best
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'model_id', model_id, 'model_name', model_name, 'record_id', record_id, 'label', label,
           'matched_name', matched_name, 'confidence', confidence) ORDER BY confidence DESC, model_name, label), '[]'::jsonb)
    FROM ranked WHERE n <= 10;
$function$;
REVOKE ALL ON FUNCTION public.file_ai_link_candidates(text[], text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.file_ai_link_candidates(text[], text[]) TO service_role;

-- ── Queue: every allowed upload is queued; the depth no longer turns a file away ──
CREATE OR REPLACE FUNCTION public.file_enrichment_enqueue(p_file_id uuid, p_reason text DEFAULT 'manual'::text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_enabled boolean;
  v_kinds   text[];
  v_kind    text;
BEGIN
  SELECT is_enabled, read_kinds INTO v_enabled, v_kinds FROM public.file_enrichment_settings WHERE id;
  IF NOT coalesce(v_enabled, false) THEN RETURN false; END IF;
  -- Not in the plan: nothing is queued that no worker would take (the upload itself goes on).
  IF NOT app_private.file_ai_in_plan() THEN RETURN false; END IF;

  SELECT kind INTO v_kind FROM public.files WHERE id = p_file_id;
  IF v_kind IS NULL OR v_kind NOT IN ('image','pdf','document','video','audio') THEN RETURN false; END IF;
  -- The company chose not to read this type (Settings → File AI).
  IF NOT (v_kind = ANY(coalesce(v_kinds, ARRAY['image','pdf','document','video','audio']::text[]))) THEN RETURN false; END IF;

  -- No depth limit any more: a long queue is shown on the settings page and in the upload dialog,
  -- and the AI budget still caps the spending. Before S5 a file past max_queue_depth was skipped
  -- silently and never read.
  INSERT INTO public.file_enrichment_jobs (file_id, reason)
  VALUES (p_file_id, coalesce(p_reason, 'manual'))
  ON CONFLICT (file_id) WHERE status IN ('queued','running') DO NOTHING;
  RETURN true;
END $function$;

-- ── Completion: results applied directly, by the settings ─────────────────────
CREATE OR REPLACE FUNCTION app_private.file_ai_set_provenance(p_file uuid, p_field text, p_model text, p_guessed boolean, p_confidence numeric DEFAULT NULL)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  INSERT INTO public.file_metadata_provenance(file_id, field_path, state, model, decided_at, guessed, confidence)
  VALUES (p_file, p_field, 'ai_suggested', p_model, now(), coalesce(p_guessed, false), p_confidence)
  ON CONFLICT (file_id, field_path) DO UPDATE
    SET state = 'ai_suggested', model = EXCLUDED.model, decided_at = now(), guessed = EXCLUDED.guessed, confidence = EXCLUDED.confidence
    WHERE public.file_metadata_provenance.state NOT IN ('human_modified','human_approved');
$$;
REVOKE ALL ON FUNCTION app_private.file_ai_set_provenance(uuid, text, text, boolean, numeric) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.file_enrichment_complete(p_job_id uuid, p_result jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_file   uuid;
  v_reason text;
  v_reread boolean;
  st       public.file_enrichment_settings;
  v_fill   text[];
  v_model  text := p_result->>'model';
  v_guess  text[] := CASE WHEN jsonb_typeof(p_result->'guessed') = 'array'
                          THEN ARRAY(SELECT jsonb_array_elements_text(p_result->'guessed')) ELSE '{}'::text[] END;
  v_desc   text := nullif(btrim(coalesce(p_result->>'description','')), '');
  v_title  text := nullif(btrim(coalesce(p_result->>'title','')), '');
  v_tags   text[] := CASE WHEN jsonb_typeof(p_result->'tags') = 'array' THEN ARRAY(SELECT jsonb_array_elements_text(p_result->'tags')) END;
  v_subs   text[] := CASE WHEN jsonb_typeof(p_result->'subjects') = 'array' THEN ARRAY(SELECT jsonb_array_elements_text(p_result->'subjects')) END;
  v_links  jsonb := CASE WHEN jsonb_typeof(p_result->'links') = 'array' THEN p_result->'links'
                         WHEN jsonb_typeof(p_result->'link_suggestions') = 'array' THEN p_result->'link_suggestions' END;
  v_edited boolean;
  v_owner  uuid;
  v_value  text;
  dim      text;
  t        record;
  hit      record;
  s        text;
BEGIN
  UPDATE public.file_enrichment_jobs
     SET status='completed', finished_at=now(), error=NULL
   WHERE id=p_job_id AND status='running'
  RETURNING file_id, reason INTO v_file, v_reason;
  IF v_file IS NULL THEN RETURN false; END IF;
  v_reread := coalesce(v_reason, '') LIKE 'reread%';
  SELECT * INTO st FROM public.file_enrichment_settings WHERE id;
  v_fill := coalesce(st.fill_fields, ARRAY['description','title','primary_category','subjects','asset_nature',
    'acquisition_source','usage_rights','production_state','tags']::text[]);
  -- Serialize with human file edits and recheck links inside this transaction.
  PERFORM 1 FROM public.files WHERE id=v_file FOR UPDATE;

  -- ai_description: refreshed on a re-read, never when a person edited it.
  IF v_desc IS NOT NULL AND 'description' = ANY(v_fill) THEN
    SELECT state IN ('human_modified','human_approved') INTO v_edited FROM public.file_metadata_provenance
      WHERE file_id=v_file AND field_path='ai_description';
    IF v_edited IS NOT TRUE THEN
      UPDATE public.files SET ai_description=v_desc WHERE id=v_file;
      PERFORM app_private.file_ai_set_provenance(v_file, 'ai_description', v_model, false);
    END IF;
  END IF;

  -- The five classifications, each only from its list and only where the settings fill it.
  FOREACH dim IN ARRAY ARRAY['primary_category','asset_nature','acquisition_source','usage_rights','production_state'] LOOP
    v_value := nullif(p_result->>dim, '');
    CONTINUE WHEN v_value IS NULL OR NOT (dim = ANY(v_fill));
    CONTINUE WHEN NOT EXISTS (SELECT 1 FROM public.file_vocabularies WHERE dimension=dim AND value=v_value);
    EXECUTE format('SELECT public.file_enrichment_may_apply($1, $2, (SELECT %I FROM public.files WHERE id=$1), $3)', dim)
      INTO v_edited USING v_file, dim, v_reread;
    CONTINUE WHEN v_edited IS NOT TRUE;
    EXECUTE format('UPDATE public.files SET %I = $1 WHERE id = $2', dim) USING v_value, v_file;
    PERFORM app_private.file_ai_set_provenance(v_file, dim, v_model,
      dim = ANY(v_guess) OR (dim = 'primary_category' AND coalesce((p_result->>'primary_category_fallback')::boolean, false)));
  END LOOP;

  -- title: only fills a blank or technical title, never revised on a re-read. Also kept in
  -- ai_suggestions so the upload dialog can show it (it read only ai_suggestions.title before S5).
  IF v_title IS NOT NULL AND 'title' = ANY(v_fill) THEN
    SELECT state IN ('human_modified','human_approved') INTO v_edited FROM public.file_metadata_provenance
      WHERE file_id=v_file AND field_path='title';
    IF v_edited IS NOT TRUE AND (SELECT title IS NULL OR btrim(title)='' FROM public.files WHERE id=v_file) THEN
      UPDATE public.files SET title=v_title,
        ai_suggestions = coalesce(ai_suggestions, '{}'::jsonb) || jsonb_build_object('title', v_title, 'title_model', v_model)
       WHERE id=v_file;
      PERFORM app_private.file_ai_set_provenance(v_file, 'title', v_model, false);
    END IF;
  END IF;

  -- tags: additive, never removes what a person added; only from the list when the company says so.
  IF v_tags IS NOT NULL AND array_length(v_tags,1) > 0 AND 'tags' = ANY(v_fill) THEN
    IF st.tags_from_list_only AND array_length(st.tag_list, 1) > 0 THEN
      v_tags := ARRAY(SELECT x FROM unnest(v_tags) x WHERE x = ANY(st.tag_list));
    END IF;
    IF array_length(v_tags,1) > 0 THEN
      UPDATE public.files f SET tags = ARRAY(SELECT DISTINCT unnest(coalesce(f.tags, '{}'::text[]) || v_tags)) WHERE f.id=v_file;
    END IF;
  END IF;

  -- secondary subjects: additive
  IF v_subs IS NOT NULL AND 'subjects' = ANY(v_fill) THEN
    FOREACH s IN ARRAY v_subs LOOP
      IF EXISTS (SELECT 1 FROM public.file_document_types WHERE value=s) THEN
        INSERT INTO public.file_subjects(file_id, subject) VALUES (v_file, s) ON CONFLICT DO NOTHING;
        IF FOUND THEN PERFORM app_private.file_ai_set_provenance(v_file, 'subject:'||s, v_model, false); END IF;
      END IF;
    END LOOP;
  END IF;

  -- Links: candidates the service-only matcher found; kept for display, and applied per record type
  -- the settings allow, when exactly one record of that type passes its threshold and the file has no
  -- link of that type yet (an existing link always wins).
  IF v_links IS NOT NULL AND jsonb_array_length(v_links) > 0 THEN
    UPDATE public.files SET ai_suggestions=coalesce(ai_suggestions,'{}'::jsonb)
      || jsonb_build_object('links',v_links,'links_model',v_model,'links_at',now())
      WHERE id=v_file;
    SELECT uploaded_by_user_id INTO v_owner FROM public.files WHERE id=v_file;
    IF coalesce(st.auto_link_enabled, false) AND v_owner IS NOT NULL THEN
      FOR t IN SELECT x->>'model' AS model, coalesce((x->>'min_confidence')::numeric, 0.9) AS minc
                 FROM jsonb_array_elements(coalesce(st.link_targets, '[]'::jsonb)) x
                WHERE jsonb_typeof(x) = 'object' LOOP
        CONTINUE WHEN EXISTS (SELECT 1 FROM public.file_links fl JOIN public.models m ON m.id = fl.model_id
                               WHERE fl.file_id = v_file AND m.name = t.model);
        SELECT count(*) AS n, (array_agg(model_id))[1] AS model_id, (array_agg(record_id))[1] AS record_id, max(conf) AS conf
          INTO hit
          FROM (SELECT DISTINCT r.model_id, r.id AS record_id, (x->>'confidence')::numeric AS conf
                  FROM jsonb_array_elements(v_links) x
                  JOIN public.records r ON r.id = (x->>'record_id')::uuid
                  JOIN public.models m ON m.id = r.model_id AND m.name = t.model
                 WHERE jsonb_typeof(x->'confidence') = 'number' AND (x->>'confidence')::numeric >= t.minc) c;
        IF hit.n = 1 THEN
          INSERT INTO public.document_links(file_id,model_id,record_id,created_by_user_id,role)
            VALUES(v_file,hit.model_id,hit.record_id,v_owner,NULL)
            ON CONFLICT(file_id,model_id,record_id) DO NOTHING;
          PERFORM app_private.file_ai_set_provenance(v_file, 'link:'||hit.record_id::text, v_model, false, hit.conf);
        END IF;
      END LOOP;
    END IF;
  END IF;

  RETURN true;
END;
$function$;

REVOKE ALL ON FUNCTION public.file_enrichment_complete(uuid,jsonb), public.file_enrichment_enqueue(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.file_enrichment_complete(uuid,jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.file_enrichment_enqueue(uuid,text) TO service_role;

-- ── The upload dialog's progress and pre-fill ──────────────────────────────────
-- Same people as 20261112500007 (the uploader, or someone with files.ai_review), plus the File AI
-- settings keys. Adds the title the AI wrote, which fields were guessed and the place in the queue.
CREATE OR REPLACE FUNCTION public.file_enrichment_peek(p_file_ids uuid[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
  WITH plan AS (SELECT app_private.file_ai_in_plan() AS in_plan)
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'file_id', f.id,
    'status', CASE
      WHEN last_job.status = 'failed' AND last_job.error_kind = 'feature_not_offered' THEN 'not_in_plan'
      WHEN last_job.status IS NULL AND NOT plan.in_plan THEN 'not_in_plan'
      ELSE coalesce(last_job.status, 'none') END,
    'queue_position', CASE WHEN last_job.status = 'queued' THEN
      (SELECT count(*) FROM public.file_enrichment_jobs q WHERE q.status = 'queued' AND q.created_at <= last_job.created_at) END,
    'waiting_for', last_job.waiting_for,
    'ai_description', f.ai_description,
    'asset_nature', f.asset_nature,
    'acquisition_source', f.acquisition_source,
    'usage_rights', f.usage_rights,
    'production_state', f.production_state,
    'primary_category', f.primary_category,
    'ai_title', coalesce(f.ai_suggestions->>'title',
      CASE WHEN EXISTS (SELECT 1 FROM public.file_metadata_provenance p
                         WHERE p.file_id = f.id AND p.field_path = 'title' AND p.state = 'ai_suggested') THEN f.title END),
    'tags', to_jsonb(coalesce(f.tags, '{}'::text[])),
    'ai_subjects', coalesce((
      SELECT jsonb_agg(substr(p.field_path, 9))
        FROM public.file_metadata_provenance p
       WHERE p.file_id = f.id AND p.state = 'ai_suggested' AND p.field_path LIKE 'subject:%'), '[]'::jsonb),
    'guessed', coalesce((
      SELECT jsonb_agg(p.field_path ORDER BY p.field_path)
        FROM public.file_metadata_provenance p
       WHERE p.file_id = f.id AND p.state = 'ai_suggested' AND p.guessed), '[]'::jsonb),
    'has_link_suggestions', (f.ai_suggestions ? 'links'),
    'link_suggestion', CASE
      WHEN jsonb_typeof(f.ai_suggestions->'links') = 'array'
       AND jsonb_array_length(f.ai_suggestions->'links') > 0
       AND NOT EXISTS (SELECT 1 FROM public.file_links WHERE file_id = f.id)
      THEN f.ai_suggestions->'links'->0 ELSE NULL END
  )), '[]'::jsonb)
    FROM public.files f
    CROSS JOIN plan
    LEFT JOIN LATERAL (
      SELECT j.status, j.created_at, j.waiting_for, to_jsonb(j)->>'error_kind' AS error_kind FROM public.file_enrichment_jobs j
       WHERE j.file_id = f.id ORDER BY j.created_at DESC LIMIT 1) last_job ON true
   WHERE f.id = ANY(p_file_ids)
     AND public.wassell_can_access_file(f.id, 'view')
     AND ((SELECT app_private.has('technical', 'files.ai_review'))
          OR (SELECT app_private.has('technical', 'files.ai_settings_view'))
          OR (SELECT app_private.has('technical', 'files.ai_settings_manage'))
          OR f.uploaded_by_user_id = (SELECT public.wassell_app_user_id(auth.uid())));
$function$;

-- ── The settings page ──────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.file_ai_settings_read()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  manage boolean := app_private.has('technical', 'files.ai_settings_manage');
  st public.file_enrichment_settings;
  usage jsonb := NULL;
  mon date := date_trunc('month', now())::date;
BEGIN
  IF NOT (manage OR app_private.has('technical', 'files.ai_settings_view')) THEN
    RAISE EXCEPTION 'Permission required: file AI settings' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO st FROM public.file_enrichment_settings WHERE id;
  -- Use in riyals for the file reading feature only: features, never suppliers, models or cost.
  IF to_regclass('public.ai_usage') IS NOT NULL THEN
    IF to_regprocedure('app_private.ai_month_of(timestamp with time zone)') IS NOT NULL THEN
      EXECUTE 'SELECT app_private.ai_month_of(now())' INTO mon;
    END IF;
    EXECUTE $q$
      SELECT jsonb_build_object(
        'month', $1,
        'calls', count(*) FILTER (WHERE a.bill_month = $1),
        'failed_calls', count(*) FILTER (WHERE a.bill_month = $1 AND a.bill_class = 'failed'),
        'sar', round(coalesce(sum(a.billed_sar) FILTER (WHERE a.bill_month = $1), 0), 2),
        'months', coalesce((SELECT jsonb_agg(jsonb_build_object('month', x.bill_month, 'calls', x.calls, 'sar', round(x.sar, 2)) ORDER BY x.bill_month DESC)
          FROM (SELECT b.bill_month, count(*) AS calls, coalesce(sum(b.billed_sar), 0) AS sar FROM public.ai_usage b
                 WHERE b.feature = 'file_tagging' AND b.bill_month >= ($1 - interval '5 months')::date
                 GROUP BY b.bill_month) x), '[]'::jsonb))
        FROM public.ai_usage a WHERE a.feature = 'file_tagging' AND a.bill_month = $1$q$
      INTO usage USING mon;
  END IF;
  IF to_regclass('public.app_ai_features') IS NOT NULL THEN
    EXECUTE $q$SELECT coalesce($1, '{}'::jsonb) || jsonb_build_object('state', f.state, 'paused_reason', f.paused_reason)
                 FROM public.app_ai_features f WHERE f.key = 'file_tagging'$q$ INTO usage USING usage;
  END IF;
  RETURN jsonb_build_object(
    'can_manage', manage,
    'in_plan', app_private.file_ai_in_plan(),
    'settings', jsonb_build_object(
      'is_enabled', coalesce(st.is_enabled, false), 'auto_link_enabled', coalesce(st.auto_link_enabled, false),
      'read_kinds', to_jsonb(st.read_kinds), 'fill_fields', to_jsonb(st.fill_fields), 'link_targets', st.link_targets,
      'output_language', st.output_language, 'tag_list', to_jsonb(st.tag_list), 'tags_from_list_only', st.tags_from_list_only,
      'version', st.settings_version, 'updated_at', st.updated_at),
    'models', (SELECT coalesce(jsonb_agg(jsonb_build_object('name', m.name, 'label_ar', m.label_ar, 'label_en', m.label_en) ORDER BY m.label_ar), '[]'::jsonb)
                 FROM public.models m WHERE EXISTS (SELECT 1 FROM public.records r WHERE r.model_id = m.id)),
    'categories', (SELECT coalesce(jsonb_agg(jsonb_build_object('value', v.value, 'label_ar', v.label_ar, 'label_en', v.label_en,
                     'active', v.active, 'kinds', to_jsonb(coalesce(v.applies_to_kinds, '{}'::text[]))) ORDER BY v.sort, v.value), '[]'::jsonb)
                     FROM public.file_vocabularies v WHERE v.dimension = 'primary_category'),
    'subjects', (SELECT coalesce(jsonb_agg(jsonb_build_object('value', d.value, 'label_ar', d.label_ar, 'label_en', d.label_en,
                   'active', d.active) ORDER BY d.sort, d.value), '[]'::jsonb) FROM public.file_document_types d),
    'queue', (SELECT jsonb_build_object(
        'queued', count(*) FILTER (WHERE j.status = 'queued'),
        'waiting', count(*) FILTER (WHERE j.status = 'queued' AND j.waiting_for IS NOT NULL),
        'running', count(*) FILTER (WHERE j.status = 'running'),
        'oldest_queued_at', min(j.created_at) FILTER (WHERE j.status = 'queued'),
        'completed_30d', count(*) FILTER (WHERE j.status = 'completed' AND j.finished_at > now() - interval '30 days'),
        'failed_30d', count(*) FILTER (WHERE j.status = 'failed' AND j.finished_at > now() - interval '30 days'
                                       AND coalesce(to_jsonb(j)->>'error_kind', '') <> 'feature_not_offered'))
        FROM public.file_enrichment_jobs j),
    'failures', (SELECT coalesce(jsonb_agg(jsonb_build_object('file_id', x.file_id, 'name', x.name, 'error', x.error, 'at', x.finished_at)
                   ORDER BY x.finished_at DESC), '[]'::jsonb)
                   FROM (SELECT j.file_id, coalesce(f.title, f.original_name) AS name, left(j.error, 300) AS error, j.finished_at
                           FROM public.file_enrichment_jobs j JOIN public.files f ON f.id = j.file_id
                          WHERE j.status = 'failed' AND j.finished_at > now() - interval '30 days'
                            AND coalesce(to_jsonb(j)->>'error_kind', '') <> 'feature_not_offered'
                            AND public.wassell_can_access_file(f.id, 'view')
                            AND NOT EXISTS (SELECT 1 FROM public.file_enrichment_jobs k WHERE k.file_id = j.file_id AND k.created_at > j.created_at)
                          ORDER BY j.finished_at DESC LIMIT 10) x),
    'usage', usage);
END $function$;

CREATE OR REPLACE FUNCTION public.file_ai_settings_save(p_settings jsonb, p_version integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE problems text[]; v integer;
BEGIN
  IF NOT app_private.has('technical', 'files.ai_settings_manage') THEN
    RAISE EXCEPTION 'Permission required: change file AI settings' USING ERRCODE = '42501';
  END IF;
  IF p_settings IS NULL OR jsonb_typeof(p_settings) <> 'object' THEN RAISE EXCEPTION 'settings must be an object' USING ERRCODE = '22023'; END IF;
  problems := app_private.file_ai_settings_problems(p_settings);
  IF array_length(problems, 1) > 0 THEN
    RAISE EXCEPTION 'invalid file AI settings: %', array_to_string(problems, ', ') USING ERRCODE = '22023';
  END IF;
  UPDATE public.file_enrichment_settings SET
    is_enabled = coalesce((p_settings->>'is_enabled')::boolean, is_enabled),
    auto_link_enabled = coalesce((p_settings->>'auto_link_enabled')::boolean, auto_link_enabled),
    read_kinds = CASE WHEN p_settings ? 'read_kinds' THEN ARRAY(SELECT DISTINCT jsonb_array_elements_text(p_settings->'read_kinds')) ELSE read_kinds END,
    fill_fields = CASE WHEN p_settings ? 'fill_fields' THEN ARRAY(SELECT DISTINCT jsonb_array_elements_text(p_settings->'fill_fields')) ELSE fill_fields END,
    link_targets = CASE WHEN p_settings ? 'link_targets' THEN (
      SELECT coalesce(jsonb_agg(jsonb_build_object('model', x->>'model', 'min_confidence', round((x->>'min_confidence')::numeric, 2))), '[]'::jsonb)
        FROM jsonb_array_elements(p_settings->'link_targets') x
       WHERE EXISTS (SELECT 1 FROM public.models m WHERE m.name = x->>'model')) ELSE link_targets END,
    output_language = coalesce(p_settings->>'output_language', output_language),
    tag_list = CASE WHEN p_settings ? 'tag_list' THEN ARRAY(
      SELECT DISTINCT left(btrim(t), 60) FROM jsonb_array_elements_text(p_settings->'tag_list') t WHERE btrim(t) <> '') ELSE tag_list END,
    tags_from_list_only = coalesce((p_settings->>'tags_from_list_only')::boolean, tags_from_list_only),
    settings_version = settings_version + 1,
    updated_at = now(),
    updated_by = public.wassell_app_user_id(auth.uid())
  WHERE id AND settings_version = p_version
  RETURNING settings_version INTO v;
  IF v IS NULL THEN RAISE EXCEPTION 'file AI settings changed meanwhile; reload' USING ERRCODE = '40001'; END IF;
  RETURN jsonb_build_object('version', v);
END $function$;

-- Add, rename, switch on or off one entry of the categories list (primary_category) or the subjects list.
CREATE OR REPLACE FUNCTION public.file_ai_list_save(p_list text, p_value text, p_label_ar text, p_label_en text, p_active boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE v text := nullif(btrim(coalesce(p_value, '')), ''); ar text := nullif(btrim(coalesce(p_label_ar, '')), '');
  en text := nullif(btrim(coalesce(p_label_en, '')), '');
BEGIN
  IF NOT app_private.has('technical', 'files.ai_settings_manage') THEN
    RAISE EXCEPTION 'Permission required: change file AI settings' USING ERRCODE = '42501';
  END IF;
  IF p_list NOT IN ('category', 'subject') THEN RAISE EXCEPTION 'unknown list' USING ERRCODE = '22023'; END IF;
  IF v IS NULL THEN
    IF ar IS NULL THEN RAISE EXCEPTION 'an Arabic name is required' USING ERRCODE = '22023'; END IF;
    v := 'c_' || substr(md5(ar || clock_timestamp()::text), 1, 10);
  ELSIF v !~ '^[a-z][a-z0-9_]{1,40}$' THEN
    RAISE EXCEPTION 'invalid value' USING ERRCODE = '22023';
  END IF;
  IF length(coalesce(ar, '')) > 80 OR length(coalesce(en, '')) > 80 THEN RAISE EXCEPTION 'name too long' USING ERRCODE = '22023'; END IF;
  IF p_list = 'category' THEN
    INSERT INTO public.file_vocabularies(dimension, value, label_ar, label_en, applies_to_kinds, sort, active)
    VALUES ('primary_category', v, coalesce(ar, v), coalesce(en, ar, v), ARRAY[]::text[],
            coalesce((SELECT max(sort) + 1 FROM public.file_vocabularies WHERE dimension = 'primary_category'), 100), coalesce(p_active, true))
    ON CONFLICT (dimension, value) DO UPDATE SET
      label_ar = coalesce(ar, public.file_vocabularies.label_ar), label_en = coalesce(en, public.file_vocabularies.label_en),
      active = coalesce(p_active, public.file_vocabularies.active);
  ELSE
    INSERT INTO public.file_document_types(value, label_ar, label_en, applies_to_kinds, default_confidentiality, sort, active)
    VALUES (v, coalesce(ar, v), coalesce(en, ar, v), ARRAY['image','pdf','document','video','audio']::text[], 'internal',
            coalesce((SELECT max(sort) + 1 FROM public.file_document_types), 100), coalesce(p_active, true))
    ON CONFLICT (value) DO UPDATE SET
      label_ar = coalesce(ar, public.file_document_types.label_ar), label_en = coalesce(en, public.file_document_types.label_en),
      active = coalesce(p_active, public.file_document_types.active);
  END IF;
  RETURN jsonb_build_object('value', v);
END $function$;

-- Read again the files that failed in the last 30 days (not those outside the plan). Returns how many.
CREATE OR REPLACE FUNCTION public.file_ai_retry_failed()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE n integer := 0; f uuid;
BEGIN
  IF NOT app_private.has('technical', 'files.ai_settings_manage') THEN
    RAISE EXCEPTION 'Permission required: change file AI settings' USING ERRCODE = '42501';
  END IF;
  FOR f IN SELECT DISTINCT j.file_id FROM public.file_enrichment_jobs j
            WHERE j.status = 'failed' AND j.finished_at > now() - interval '30 days'
              AND coalesce(to_jsonb(j)->>'error_kind', '') <> 'feature_not_offered'
              AND public.wassell_can_access_file(j.file_id, 'edit')
              AND NOT EXISTS (SELECT 1 FROM public.file_enrichment_jobs k WHERE k.file_id = j.file_id AND k.created_at > j.created_at) LOOP
    IF public.file_enrichment_enqueue(f, 'retry') THEN n := n + 1; END IF;
  END LOOP;
  RETURN n;
END $function$;

REVOKE ALL ON FUNCTION public.file_ai_settings_read(), public.file_ai_settings_save(jsonb, integer),
  public.file_ai_list_save(text, text, text, text, boolean), public.file_ai_retry_failed(), public.file_enrichment_peek(uuid[])
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.file_ai_settings_read(), public.file_ai_settings_save(jsonb, integer),
  public.file_ai_list_save(text, text, text, text, boolean), public.file_ai_retry_failed(), public.file_enrichment_peek(uuid[])
  TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

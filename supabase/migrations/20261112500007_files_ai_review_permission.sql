-- AI-21: file AI review gets its own permission (AGENTS.md "Access comes from workspace roles").
-- The five review functions (the queue, its count, the post-upload peek, approve and dismiss) were
-- opened by the inherited administrator check, which 20261102100300_feature_permissions.sql turned
-- into the Technical files.manage key. They now check files.ai_review, «مراجعة اقتراحات الذكاء
-- الاصطناعي للملفات», seeded to every role that holds files.manage, so the release changes no one's
-- access; the owner switches it per role in Technical → Roles afterwards. System owners pass, as
-- app_private.has always lets them. The bodies are those of 20261006071240_file_ai_autolink.sql with
-- only the check changed (approve and dismiss now say "Permission required", SQLSTATE 42501).
-- The Files «مراجعة الذكاء الاصطناعي» tab follows the same key (PAGE_GRANTS files_ai_review).
-- r1 (review BW-1, BW-2, UI-2, decision D-r6-1):
-- * file_enrichment_enqueue queues nothing while file AI (file_tagging) is outside the company's
--   plan, so no job waits for a worker that will never take it; otherwise its body is that of
--   20261005161532_security_boundaries.sql. Jobs already queued are closed by the AI worker's
--   timer (app_private.ai_worker_close_not_offered, 20261112500006).
-- * file_enrichment_peek: a person sees the AI's progress and pre-fill for a file they may view
--   and either uploaded themselves or review (files.ai_review). It says 'not_in_plan' when the
--   plan does not offer file AI. Approve, dismiss, the list and its count stay files.ai_review's.
-- * files.manage is relabelled to what it still controls.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('files.ai_review', 'technical', false, false, 'Review file AI suggestions', 'مراجعة اقتراحات الذكاء الاصطناعي للملفات', 102)
ON CONFLICT (key) DO NOTHING;

UPDATE public.app_permission_catalog
   SET label_en = 'Look after files: duplicates and bulk changes', label_ar = 'العناية بالملفات: المكررات والتغييرات المجمعة'
 WHERE key = 'files.manage';

INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT DISTINCT rp.role_id, 'files.ai_review', 'all'
  FROM public.app_workspace_role_permissions rp
  JOIN public.app_workspace_roles r ON r.id = rp.role_id
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'technical'
 WHERE rp.permission_key = 'files.manage'
ON CONFLICT (role_id, permission_key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.file_ai_review_queue(p_limit integer DEFAULT 200, p_offset integer DEFAULT 0)
 RETURNS TABLE(id uuid, original_name text, kind text, mime_type text, document_type text, asset_nature text, ai_description text, tags text[], ai_suggestions jsonb, ai_fields text[], ai_subjects text[], created_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
  WITH pend AS (
    SELECT p.file_id,
           array_agg(p.field_path ORDER BY p.field_path) AS ai_fields,
           array_remove(array_agg(
             CASE WHEN p.field_path LIKE 'subject:%' THEN substr(p.field_path, 9) END
             ORDER BY p.field_path), NULL) AS ai_subjects
      FROM public.file_metadata_provenance p
     WHERE p.state = 'ai_suggested'
     GROUP BY p.file_id
  ),
  newest AS (
    SELECT f.id, f.original_name, f.kind, f.mime_type, f.document_type,
           f.asset_nature, f.ai_description, f.tags, f.ai_suggestions,
           pend.ai_fields, coalesce(pend.ai_subjects, '{}'::text[]) AS ai_subjects, f.created_at
      FROM pend
      JOIN public.files f ON f.id = pend.file_id
     ORDER BY f.created_at DESC
     LIMIT greatest(1, least(p_limit, 500)) OFFSET greatest(0, p_offset)
  )
  SELECT id, original_name, kind, mime_type, document_type, asset_nature,
         ai_description, tags, ai_suggestions, ai_fields, ai_subjects, created_at
    FROM newest
   WHERE (SELECT app_private.has('technical', 'files.ai_review')) AND public.wassell_can_access_file(id, 'edit')
   ORDER BY created_at DESC;
$function$;

-- The plan's answer for file AI. Before 20261112500002 reaches a database every feature is offered.
CREATE OR REPLACE FUNCTION app_private.file_ai_in_plan() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ok boolean;
BEGIN
  IF to_regprocedure('app_private.ai_feature_in_plan(text)') IS NULL THEN RETURN true; END IF;
  EXECUTE 'SELECT app_private.ai_feature_in_plan($1)' INTO ok USING 'file_tagging';
  RETURN coalesce(ok, false);
END $$;
REVOKE ALL ON FUNCTION app_private.file_ai_in_plan() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.file_enrichment_enqueue(p_file_id uuid, p_reason text DEFAULT 'manual'::text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_enabled boolean;
  v_max     int;
  v_depth   int;
  v_kind    text;
BEGIN
  SELECT is_enabled, max_queue_depth INTO v_enabled, v_max FROM public.file_enrichment_settings WHERE id;
  IF NOT coalesce(v_enabled, false) THEN RETURN false; END IF;
  -- Not in the plan: nothing is queued that no worker would take (the upload itself goes on).
  IF NOT app_private.file_ai_in_plan() THEN RETURN false; END IF;

  SELECT kind INTO v_kind FROM public.files WHERE id = p_file_id;
  IF v_kind IS NULL OR v_kind NOT IN ('image','pdf','document','video','audio') THEN RETURN false; END IF;

  -- Turning a file away costs nothing: the backlog lives in the DATA (unenriched
  -- files), picked up by the next backfill run — same posture as the listing mirror.
  SELECT count(*) INTO v_depth FROM public.file_enrichment_jobs WHERE status IN ('queued','running');
  IF v_depth >= v_max THEN RETURN false; END IF;

  INSERT INTO public.file_enrichment_jobs (file_id, reason)
  VALUES (p_file_id, coalesce(p_reason, 'manual'))
  ON CONFLICT (file_id) WHERE status IN ('queued','running') DO NOTHING;
  RETURN true;
END $function$;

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
    'ai_description', f.ai_description,
    'asset_nature', f.asset_nature,
    'acquisition_source', f.acquisition_source,
    'usage_rights', f.usage_rights,
    'production_state', f.production_state,
    'primary_category', f.primary_category,
    'ai_title', f.ai_suggestions->>'title',
    'tags', to_jsonb(coalesce(f.tags, '{}'::text[])),
    'ai_subjects', coalesce((
      SELECT jsonb_agg(substr(p.field_path, 9))
        FROM public.file_metadata_provenance p
       WHERE p.file_id = f.id AND p.state = 'ai_suggested' AND p.field_path LIKE 'subject:%'), '[]'::jsonb),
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
      SELECT j.status, to_jsonb(j)->>'error_kind' AS error_kind FROM public.file_enrichment_jobs j
       WHERE j.file_id = f.id ORDER BY j.created_at DESC LIMIT 1) last_job ON true
   WHERE f.id = ANY(p_file_ids)
     AND public.wassell_can_access_file(f.id, 'view')
     AND ((SELECT app_private.has('technical', 'files.ai_review'))
          OR f.uploaded_by_user_id = (SELECT public.wassell_app_user_id(auth.uid())));
$function$;

CREATE OR REPLACE FUNCTION public.file_suggestions_approve(p_file_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE v_n integer;
BEGIN
  IF NOT app_private.has('technical', 'files.ai_review') THEN RAISE EXCEPTION 'Permission required: review file AI suggestions' USING ERRCODE = '42501'; END IF;
  IF NOT public.wassell_can_access_file(p_file_id, 'edit') THEN
    RAISE EXCEPTION 'not allowed to edit this file';
  END IF;
  UPDATE public.file_metadata_provenance
     SET state = 'human_approved', decided_by = auth.uid(), decided_at = now()
   WHERE file_id = p_file_id AND state = 'ai_suggested';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END $function$;

CREATE OR REPLACE FUNCTION public.file_suggestions_dismiss(p_file_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE v_n integer; v_primary text;
BEGIN
  IF NOT app_private.has('technical', 'files.ai_review') THEN RAISE EXCEPTION 'Permission required: review file AI suggestions' USING ERRCODE = '42501'; END IF;
  IF NOT public.wassell_can_access_file(p_file_id, 'edit') THEN
    RAISE EXCEPTION 'not allowed to edit this file';
  END IF;
  SELECT document_type INTO v_primary FROM public.files WHERE id = p_file_id;

  UPDATE public.files SET ai_description = NULL
   WHERE id = p_file_id
     AND EXISTS (SELECT 1 FROM public.file_metadata_provenance
                  WHERE file_id = p_file_id AND field_path = 'ai_description' AND state = 'ai_suggested');
  UPDATE public.files SET asset_nature = NULL
   WHERE id = p_file_id
     AND EXISTS (SELECT 1 FROM public.file_metadata_provenance
                  WHERE file_id = p_file_id AND field_path = 'asset_nature' AND state = 'ai_suggested');
  UPDATE public.files SET acquisition_source = NULL
   WHERE id = p_file_id
     AND EXISTS (SELECT 1 FROM public.file_metadata_provenance
                  WHERE file_id = p_file_id AND field_path = 'acquisition_source' AND state = 'ai_suggested');
  UPDATE public.files SET usage_rights = NULL
   WHERE id = p_file_id
     AND EXISTS (SELECT 1 FROM public.file_metadata_provenance
                  WHERE file_id = p_file_id AND field_path = 'usage_rights' AND state = 'ai_suggested');
  UPDATE public.files SET production_state = NULL
   WHERE id = p_file_id
     AND EXISTS (SELECT 1 FROM public.file_metadata_provenance
                  WHERE file_id = p_file_id AND field_path = 'production_state' AND state = 'ai_suggested');
  UPDATE public.files SET primary_category = NULL
   WHERE id = p_file_id
     AND EXISTS (SELECT 1 FROM public.file_metadata_provenance
                  WHERE file_id = p_file_id AND field_path = 'primary_category' AND state = 'ai_suggested');

  UPDATE public.files
     SET ai_suggestions = (ai_suggestions - 'title' - 'title_model')
   WHERE id = p_file_id AND ai_suggestions ? 'title';

  DELETE FROM public.file_subjects fs
   WHERE fs.file_id = p_file_id
     AND fs.subject <> coalesce(v_primary, '')
     AND EXISTS (SELECT 1 FROM public.file_metadata_provenance p
                  WHERE p.file_id = p_file_id AND p.field_path = 'subject:' || fs.subject AND p.state = 'ai_suggested');

  DELETE FROM public.file_metadata_provenance
   WHERE file_id = p_file_id AND state = 'ai_suggested';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END $function$;

CREATE OR REPLACE FUNCTION public.file_ai_review_count() RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,extensions,pg_temp AS $$
 SELECT count(*)::int FROM (SELECT DISTINCT file_id FROM public.file_metadata_provenance WHERE state='ai_suggested') p
 WHERE (SELECT app_private.has('technical', 'files.ai_review'));
$$;

REVOKE ALL ON FUNCTION public.file_ai_review_queue(integer,integer), public.file_ai_review_count(),
  public.file_enrichment_peek(uuid[]), public.file_suggestions_approve(uuid), public.file_suggestions_dismiss(uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.file_ai_review_queue(integer,integer), public.file_ai_review_count(),
  public.file_enrichment_peek(uuid[]), public.file_suggestions_approve(uuid), public.file_suggestions_dismiss(uuid)
  TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

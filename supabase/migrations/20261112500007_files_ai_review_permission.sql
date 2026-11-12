-- AI-21: file AI review gets its own permission (AGENTS.md "Access comes from workspace roles").
-- The five review functions (the queue, its count, the post-upload peek, approve and dismiss) were
-- opened by the inherited administrator check, which 20261102100300_feature_permissions.sql turned
-- into the Technical files.manage key. They now check files.ai_review, «مراجعة اقتراحات الذكاء
-- الاصطناعي للملفات», seeded to every role that holds files.manage, so the release changes no one's
-- access; the owner switches it per role in Technical → Roles afterwards. System owners pass, as
-- app_private.has always lets them. The bodies are those of 20261006071240_file_ai_autolink.sql with
-- only the check changed (approve and dismiss now say "Permission required", SQLSTATE 42501).
-- The Files «مراجعة الذكاء الاصطناعي» tab follows the same key (PAGE_GRANTS files_ai_review).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('files.ai_review', 'technical', false, false, 'Review file AI suggestions', 'مراجعة اقتراحات الذكاء الاصطناعي للملفات', 102)
ON CONFLICT (key) DO NOTHING;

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

CREATE OR REPLACE FUNCTION public.file_enrichment_peek(p_file_ids uuid[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'file_id', f.id,
    'status', coalesce(
      (SELECT j.status FROM public.file_enrichment_jobs j
        WHERE j.file_id = f.id ORDER BY j.created_at DESC LIMIT 1), 'none'),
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
   WHERE (SELECT app_private.has('technical', 'files.ai_review')) AND f.id = ANY(p_file_ids)
     AND public.wassell_can_access_file(f.id, 'view');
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

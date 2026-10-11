-- Sendable project files, corrected against production data (2026-10-11).
-- Confidentiality has two values: 'restricted' (permits, approvals, unit
-- plans — never sent) and 'internal' (the deliberately uploaded marketing
-- files: brochures, renders, hero image). Usage rights decide the rest, as in
-- the Chats project file picker (internal_only, do_not_use and restricted are
-- never sent).
BEGIN;

CREATE OR REPLACE FUNCTION alkhoyool_private.project_sendable_files(p_project uuid) RETURNS TABLE (id uuid, name text, mime text, category text, size_bytes bigint, bucket text, path text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT DISTINCT ON (f.id) f.id, coalesce(nullif(f.title,''), f.original_name), f.mime_type, coalesce(f.primary_category, f.document_type), f.size_bytes::bigint,
         f.storage_bucket, f.storage_path
    FROM public.files f
   WHERE (f.record_id = p_project OR EXISTS (SELECT 1 FROM public.file_links l WHERE l.file_id = f.id AND l.record_id = p_project))
     AND f.archived_at IS NULL AND f.storage_path IS NOT NULL
     AND (f.mime_type = 'application/pdf' OR f.mime_type LIKE 'image/%')
     AND coalesce(f.primary_category,'') NOT IN ('floor_plan','social_media','design_template')
     AND coalesce(f.confidentiality,'') <> 'restricted'
     AND coalesce(f.usage_rights,'') NOT IN ('internal_only','do_not_use','restricted')
     AND coalesce(f.size_bytes, 0) <= 16 * 1024 * 1024
   ORDER BY f.id $$;

-- Default files for the ManyChat-seeded messages that got none under the
-- first filter: brochures, then the hero image (at most 3). Price lists stay
-- selectable but are not sent by default.
UPDATE public.alk_project_messages pm
   SET file_ids = coalesce(ARRAY(SELECT f.id FROM alkhoyool_private.project_sendable_files(pm.project_id) f
                         WHERE f.category IN ('brochure','hero_image') AND f.name !~* '(أسعار|price)'
                         ORDER BY CASE f.category WHEN 'brochure' THEN 0 ELSE 1 END, f.name LIMIT 3), '{}')
 WHERE pm.source = 'manychat' AND cardinality(pm.file_ids) = 0;

COMMIT;

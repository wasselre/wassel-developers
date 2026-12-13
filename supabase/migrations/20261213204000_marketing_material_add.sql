-- Files uploaded on Marketing material appear there.
--
-- The page (/m/library) lists a file only when it has a marketing record (mos_assets), and nothing made one for a
-- plain upload: the browser may not write that table, 'asset_attach' makes one only while attaching a file to a post,
-- and the automatic one covers images and PDFs saved on a project record. So an upload was kept, and stayed hidden.
--
--   assets.add                       "Add marketing material": a permission of its own, for the roles that browse
--                                    the page today (assets.library), so nobody loses what they could start there
--   app_marketing_material_add(...)  the page calls it right after an upload
--
-- It only adds records. No file, older upload or existing record is changed.
BEGIN;
SET LOCAL lock_timeout = '5s';

INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('assets.add', 'marketing', false, false, 'Add marketing material', 'إضافة مواد تسويقية', 25)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT DISTINCT p.role_id, 'assets.add', 'all'
  FROM public.app_workspace_role_permissions p
  JOIN public.app_workspace_roles r ON r.id = p.role_id
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'marketing'
 WHERE p.permission_key = 'assets.library'
ON CONFLICT DO NOTHING;

-- Puts files on the Marketing material page, under a project when one is given. Everyone who may browse that page can
-- then open them, so a person adds only files they uploaded, and never one kept for named people. Each file gets one
-- answer: added; already (it is on the page); elsewhere (on the page, but not under this project); refused. One
-- refused file never holds back the others, and asking twice adds nothing.
CREATE FUNCTION public.app_marketing_material_add(p_files uuid[], p_project uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE
  v_actor uuid := app_private.app_user_id();
  v_ids uuid[] := ARRAY(SELECT DISTINCT i FROM unnest(p_files) i WHERE i IS NOT NULL ORDER BY i);
  v_id uuid; f public.files; a public.mos_assets; v_new uuid;
  v_added uuid[] := '{}'; v_already uuid[] := '{}'; v_elsewhere uuid[] := '{}'; v_refused uuid[] := '{}';
BEGIN
  IF v_actor IS NULL OR NOT app_private.has('marketing', 'assets.add') THEN
    RAISE EXCEPTION 'MARKETING:ACCESS_DENIED assets.add' USING ERRCODE = '42501';
  END IF;
  IF cardinality(v_ids) NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'MARKETING:MATERIAL_FILES_1_TO_200'; END IF;
  IF p_project IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.v_all_projects p WHERE p.id = p_project) THEN
    RAISE EXCEPTION 'MARKETING:PROJECT_NOT_FOUND';
  END IF;

  FOREACH v_id IN ARRAY v_ids LOOP
    v_new := NULL;
    SELECT * INTO f FROM public.files x WHERE x.id = v_id FOR SHARE;
    IF FOUND AND f.uploaded_by_user_id = v_actor AND f.archived_at IS NULL AND f.confidentiality IS DISTINCT FROM 'restricted' THEN
      INSERT INTO public.mos_assets(title, kind, source, file_id, project_id, mime_type, size_bytes, original_name, created_by_user_id)
      VALUES (coalesce(nullif(btrim(f.title), ''), f.original_name),
              CASE f.kind WHEN 'image' THEN 'photo' WHEN 'video' THEN 'video' WHEN 'audio' THEN 'audio' ELSE 'document' END,
              'design', f.id, p_project, f.mime_type, f.size_bytes, f.original_name, v_actor)
      ON CONFLICT (file_id) WHERE file_id IS NOT NULL DO NOTHING
      RETURNING id INTO v_new;
    END IF;
    IF v_new IS NOT NULL THEN v_added := v_added || v_id; CONTINUE; END IF;

    -- Not added: either it already has its record, or it is not this person's to add.
    SELECT * INTO a FROM public.mos_assets x WHERE x.file_id = v_id AND x.archived_at IS NULL;
    IF NOT FOUND OR NOT (f.uploaded_by_user_id = v_actor OR app_private.has('marketing', 'assets.library')) THEN
      v_refused := v_refused || v_id;
    ELSIF p_project IS NULL OR a.project_id = p_project THEN v_already := v_already || v_id;
    ELSE v_elsewhere := v_elsewhere || v_id;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('added', to_jsonb(v_added), 'already', to_jsonb(v_already),
                            'elsewhere', to_jsonb(v_elsewhere), 'refused', to_jsonb(v_refused));
END $$;
REVOKE ALL ON FUNCTION public.app_marketing_material_add(uuid[], uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_marketing_material_add(uuid[], uuid) TO authenticated, service_role;

COMMIT;

-- Property management: papers on a unit, a lease or a person (docs/ejar-details-forms.md).
--
-- Ejar needs some papers that staff keep on these rows: a scan of the title deed on a unit, and a
-- proxy document (وكالة) on a person who signs for an owner or a tenant. app_pm_files already
-- holds attachments for all three, and units and leases already had a «file_link» action, but a
-- person had none, and nothing said which paper is the deed or the proxy document.
--
-- * app_pm_record_paper_link attaches one uploaded file to a unit, lease or person, optionally
--   marked with its role: 'title_deed' on a unit, 'proxy_document' on a person (kept in
--   app_pm_files.item_key, so the Ejar journey can find them). Attaching uses the key that already
--   edits that row (pm.properties.manage, pm.leasing.manage, pm.parties.manage), as the existing
--   unit and lease «file_link» actions do, so no new permission and no change to anyone's access.
--   The row must be one the person sees, and the existing guard (pm_file_attach_guard) still
--   refuses a file they did not upload.
-- * app_pm_record_papers lists the papers on one of those rows, for whoever sees that row.
--
-- Who may open a paper does not change: a file on a property row opens to whoever sees that row
-- (app_private.pm_entity_visible, docs/files-access.md), and Papers (app_pm_papers) lists it by the
-- same rule. Additive: two new functions, no table or existing function changes.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

CREATE FUNCTION public.app_pm_record_paper_link(p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); ws uuid := app_private.pm_ws(); actor uuid := app_private.pm_actor();
  kind_ text := p->>'entity'; rid uuid := app_private.lz_uuid(p->>'entity_id'); f uuid := app_private.lz_uuid(p->>'file_id');
  role_ text := nullif(btrim(coalesce(p->>'role', '')), ''); unit_ uuid; link uuid;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF kind_ = 'unit' THEN
    PERFORM app_private.pm_require('pm.properties.manage');
    IF role_ IS NOT NULL AND role_ <> 'title_deed' THEN RAISE EXCEPTION 'ejar_field: role cannot be set here' USING ERRCODE = 'WS422'; END IF;
    SELECT u.id INTO unit_ FROM public.app_pm_units u WHERE u.id = rid AND u.workspace_id = ws;
    IF unit_ IS NULL OR NOT app_private.pm_entity_visible('unit', rid) THEN
      RAISE EXCEPTION 'unit_not_found: This unit is not available' USING ERRCODE = 'WS404';
    END IF;
  ELSIF kind_ = 'lease' THEN
    PERFORM app_private.pm_require('pm.leasing.manage');
    IF role_ IS NOT NULL THEN RAISE EXCEPTION 'ejar_field: role cannot be set here' USING ERRCODE = 'WS422'; END IF;
    SELECT l.pm_unit_id INTO unit_ FROM public.app_pm_leases l WHERE l.id = rid AND l.workspace_id = ws;
    IF NOT FOUND OR NOT app_private.pm_entity_visible('lease', rid) THEN
      RAISE EXCEPTION 'lease_not_found: This lease is not available' USING ERRCODE = 'WS404';
    END IF;
  ELSIF kind_ = 'party' THEN
    PERFORM app_private.pm_require('pm.parties.manage');
    IF role_ IS NOT NULL AND role_ <> 'proxy_document' THEN RAISE EXCEPTION 'ejar_field: role cannot be set here' USING ERRCODE = 'WS422'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.app_pm_parties x WHERE x.id = rid AND x.workspace_id = ws AND x.status = 'active')
       OR NOT app_private.pm_entity_visible('party', rid) THEN
      RAISE EXCEPTION 'party_not_found: This person is not available' USING ERRCODE = 'WS404';
    END IF;
  ELSE
    RAISE EXCEPTION 'ejar_entity: Papers attach to a unit, a lease or a person' USING ERRCODE = 'WS422';
  END IF;
  IF f IS NULL OR NOT EXISTS (SELECT 1 FROM public.files x WHERE x.id = f AND coalesce(x.status, 'active') = 'active') THEN
    RAISE EXCEPTION 'file_not_found: Upload the file again' USING ERRCODE = 'WS404';
  END IF;
  -- The attach guard (pm_file_attach_guard) refuses a file this person did not upload.
  INSERT INTO public.app_pm_files(workspace_id, entity, entity_id, file_id, kind, item_key, added_by)
  VALUES (ws, kind_, rid, f, 'document', role_, actor)
  ON CONFLICT DO NOTHING
  RETURNING id INTO link;
  IF link IS NULL THEN
    RETURN jsonb_build_object('ok', true, 'repeated', true);
  END IF;
  PERFORM app_private.pm_log(kind_, rid, 'file_linked', unit_, jsonb_build_object('file_id', f, 'role', role_));
  RETURN jsonb_build_object('ok', true, 'id', link);
END $$;

-- The papers on one unit, lease or person, newest first, for whoever sees that row.
CREATE FUNCTION public.app_pm_record_papers(p_entity text, p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE key_ text;
BEGIN
  IF app_private.pm_actor() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  key_ := CASE p_entity WHEN 'unit' THEN 'pm.properties.manage' WHEN 'lease' THEN 'pm.leasing.manage' WHEN 'party' THEN 'pm.parties.manage' END;
  IF key_ IS NULL THEN RAISE EXCEPTION 'ejar_entity: Papers attach to a unit, a lease or a person' USING ERRCODE = 'WS422'; END IF;
  IF p_entity = 'unit' AND (NOT app_private.pm_entity_visible('unit', p_id)
     OR NOT EXISTS (SELECT 1 FROM public.app_pm_units u WHERE u.id = p_id AND u.workspace_id = app_private.pm_ws())) THEN
    RAISE EXCEPTION 'unit_not_found: This unit is not available' USING ERRCODE = 'WS404';
  ELSIF p_entity = 'lease' AND (NOT app_private.pm_entity_visible('lease', p_id)
     OR NOT EXISTS (SELECT 1 FROM public.app_pm_leases l WHERE l.id = p_id AND l.workspace_id = app_private.pm_ws())) THEN
    RAISE EXCEPTION 'lease_not_found: This lease is not available' USING ERRCODE = 'WS404';
  ELSIF p_entity = 'party' AND (NOT app_private.pm_entity_visible('party', p_id)
     OR NOT EXISTS (SELECT 1 FROM public.app_pm_parties x WHERE x.id = p_id AND x.workspace_id = app_private.pm_ws())) THEN
    RAISE EXCEPTION 'party_not_found: This person is not available' USING ERRCODE = 'WS404';
  END IF;
  RETURN jsonb_build_object(
    'papers', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'file_id', x.file_id,
        'name', coalesce(nullif(f.title, ''), f.original_name), 'mime_type', f.mime_type, 'role', x.item_key,
        'added_at', x.added_at, 'added_by', app_private.pm_user_name(x.added_by)) ORDER BY x.added_at DESC, x.id), '[]'::jsonb)
      FROM public.app_pm_files x JOIN public.files f ON f.id = x.file_id
      WHERE x.entity = p_entity AND x.entity_id = p_id AND x.removed_at IS NULL AND coalesce(f.status, 'active') = 'active'),
    'can', jsonb_build_object('attach', app_private.pm_holds(key_)));
END $$;

REVOKE ALL ON FUNCTION public.app_pm_record_paper_link(jsonb), public.app_pm_record_papers(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_pm_record_paper_link(jsonb), public.app_pm_record_papers(text, uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

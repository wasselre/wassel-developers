-- Property management places (owner decision 2026-12-06; docs/property-management.md «Places»).
--
-- Agreements and Papers left the section bar, so what they held moves onto the records that own it:
-- * app_pm_building gains `agreements`: the draft and active management agreements covering the building's units, each
--   with its owner, dates, units here, current fee and terms waiting for approval. Only for a holder of
--   pm.agreements.view, and only the agreements that key lets them see (app_private.pm_agreement_visible, the rule of
--   app_pm_agreements); null otherwise. `can` gains `agreements`, `agreements_manage` and `attach`.
-- * app_pm_record_paper_link / app_pm_record_papers accept a building, under the key that already edits a building's
--   units (pm.properties.manage), for a building the person sees. A building's papers are listed only to the holders of
--   the two keys that already list them on the building page (pm.properties.files_view and pm.papers.view, its `files`),
--   so nobody sees more than before. The attach guard (pm_file_attach_guard) still refuses a file the person did not
--   upload, and who may open a paper is unchanged (app_private.pm_entity_visible).
--
-- No new permission, no table change, nobody's access changes. Backward compatible: the functions keep their
-- signatures and every key they returned.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- one building
CREATE OR REPLACE FUNCTION public.app_pm_building(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE b public.app_pm_buildings; ws uuid := app_private.pm_ws(); money boolean; tenancy boolean; repairs boolean; files boolean;
  agreements boolean; unit_ids uuid[]; month_from date; month_to date;
BEGIN
  PERFORM app_private.pm_require('pm.properties.view');
  PERFORM app_private.pm_require('pm.properties.buildings_view');
  -- No id: the units with no building, as one page (the buildings view's last row), so none goes missing.
  IF p_id IS NOT NULL THEN
    SELECT * INTO b FROM public.app_pm_buildings WHERE id = p_id AND workspace_id = ws AND status = 'active';
    IF b.id IS NULL OR NOT app_private.pm_entity_visible('building', b.id) THEN
      RAISE EXCEPTION 'building_not_found: This building is not available' USING ERRCODE = 'WS404';
    END IF;
  END IF;
  money := app_private.pm_bf_money(); tenancy := app_private.pm_bf_tenancy(); repairs := app_private.pm_bf_repairs();
  files := app_private.pm_holds('pm.properties.files_view') AND app_private.pm_holds('pm.papers.view');
  agreements := app_private.pm_holds('pm.agreements.view');
  unit_ids := ARRAY(SELECT u.id FROM public.app_pm_units u WHERE u.workspace_id = ws AND u.building_id IS NOT DISTINCT FROM b.id
    AND u.status = 'active' AND app_private.pm_sees('pm.properties.view', NULL, u.id));
  month_from := date_trunc('month', app_private.pm_today())::date;
  month_to := (month_from + interval '1 month')::date;
  RETURN jsonb_build_object(
    'id', b.id, 'name_ar', b.name_ar, 'name_en', b.name_en, 'name', coalesce(nullif(b.name_ar, ''), b.name_en),
    'number', b.building_number, 'city', b.city, 'district', b.district, 'address', b.address, 'common_areas', b.common_areas,
    'manager', app_private.pm_user_name(b.manager_user_id), 'manager_id', b.manager_user_id, 'version', b.version, 'updated_at', b.updated_at,
    'units', (SELECT coalesce(jsonb_agg(app_private.pm_unit_facts(u) || jsonb_build_object('id', u.id, 'occupancy', u.occupancy,
        'lease_state', u.lease_state, 'readiness', u.readiness, 'marketing', u.marketing, 'alerts', to_jsonb(app_private.pm_unit_alerts(u)),
        'lease', app_private.pm_bf_lease_json(app_private.pm_bf_current_lease(u.id)),
        'late', CASE WHEN money THEN app_private.pm_bf_late(ARRAY[u.id]) END)
        ORDER BY app_private.pm_unit_facts(u)->>'label', u.id), '[]'::jsonb)
      FROM public.app_pm_units u WHERE u.id = ANY(unit_ids)),
    'collection', CASE WHEN money THEN (
      SELECT jsonb_build_object('month', month_from, 'due', coalesce(sum(d.amount), 0), 'collected', coalesce(sum(d.allocated), 0),
          'late', app_private.pm_bf_late(unit_ids))
        FROM public.app_pm_dues d JOIN public.app_pm_leases l ON l.id = d.lease_id
       WHERE l.pm_unit_id = ANY(unit_ids) AND l.status IN ('approved', 'active', 'ended', 'terminated') AND d.cancelled_at IS NULL
         AND d.due_on >= month_from AND d.due_on < month_to AND app_private.pm_sees('pm.rent.view', l.created_by, l.pm_unit_id)) END,
    'repairs', CASE WHEN repairs THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'title', r.title, 'urgency', r.urgency,
        'status', r.status, 'created_at', r.created_at, 'pm_unit_id', r.pm_unit_id,
        'unit', (SELECT app_private.pm_unit_facts(u)->>'label' FROM public.app_pm_units u WHERE u.id = r.pm_unit_id))
        ORDER BY CASE r.urgency WHEN 'emergency' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END, r.created_at), '[]'::jsonb)
      FROM public.app_pm_requests r
     WHERE r.workspace_id = ws AND r.status NOT IN ('completed', 'closed', 'cancelled')
       AND (r.pm_unit_id = ANY(unit_ids) OR (b.id IS NOT NULL AND r.pm_unit_id IS NULL AND r.building_id = b.id)) AND app_private.pm_request_visible(r)) END,
    'owners', (SELECT coalesce(jsonb_agg(jsonb_build_object('party_id', x.party_id, 'name', x.name, 'units', x.units, 'labels', x.labels)
        ORDER BY x.units DESC, x.name), '[]'::jsonb)
      FROM (SELECT (o->>'party_id')::uuid AS party_id, o->>'name' AS name, count(*) AS units,
              jsonb_agg(jsonb_build_object('id', u.id, 'label', app_private.pm_unit_facts(u)->>'label', 'share', (o->>'share')::numeric)
                ORDER BY app_private.pm_unit_facts(u)->>'label') AS labels
              FROM public.app_pm_units u CROSS JOIN LATERAL jsonb_array_elements(app_private.pm_unit_owners(u.id)) o
             WHERE u.id = ANY(unit_ids) GROUP BY 1, 2) x),
    'files', CASE WHEN files AND b.id IS NOT NULL THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'file_id', f.file_id, 'kind', f.kind,
        'name', fi.original_name, 'added_at', f.added_at) ORDER BY f.added_at DESC), '[]'::jsonb)
      FROM public.app_pm_files f JOIN public.files fi ON fi.id = f.file_id
     WHERE f.entity = 'building' AND f.entity_id = b.id AND f.removed_at IS NULL AND fi.status = 'active') END,
    -- Places (2026-12-06): the draft and active management agreements covering this building's units, for a holder of
    -- pm.agreements.view, within what that key lets them see (pm_agreement_visible). Null without the key.
    'agreements', CASE WHEN agreements THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'number', a.number, 'status', a.status,
        'starts_on', a.starts_on, 'ends_on', a.ends_on, 'owner', jsonb_build_object('id', p.id, 'name', app_private.pm_party_name(p)),
        'units', (SELECT count(*) FROM public.app_pm_agreement_units au WHERE au.agreement_id = a.id AND au.pm_unit_id = ANY(unit_ids)),
        'fee', (SELECT jsonb_build_object('basis', t.fee_basis, 'percent', t.fee_percent, 'fixed', t.fee_fixed)
          FROM public.app_pm_agreement_terms t WHERE t.agreement_id = a.id AND t.status = 'approved' AND t.effective_from <= app_private.pm_today()
          ORDER BY t.effective_from DESC LIMIT 1),
        'pending_terms', (SELECT count(*) FROM public.app_pm_agreement_terms t WHERE t.agreement_id = a.id AND t.status = 'draft'))
        ORDER BY CASE a.status WHEN 'active' THEN 0 ELSE 1 END, a.starts_on DESC, a.number), '[]'::jsonb)
      FROM public.app_pm_agreements a JOIN public.app_pm_parties p ON p.id = a.owner_party_id
     WHERE a.workspace_id = ws AND a.status IN ('draft', 'active') AND app_private.pm_agreement_visible(a.id)
       AND EXISTS (SELECT 1 FROM public.app_pm_agreement_units au WHERE au.agreement_id = a.id AND au.pm_unit_id = ANY(unit_ids))) END,
    'ejar', CASE WHEN tenancy THEN (SELECT jsonb_build_object('leases', count(*), 'with_number', count(*) FILTER (WHERE l.ejar_number IS NOT NULL))
      FROM public.app_pm_leases l WHERE l.pm_unit_id = ANY(unit_ids) AND l.status IN ('approved', 'active') AND app_private.pm_lease_visible(l)) END,
    'can', jsonb_build_object('edit', b.id IS NOT NULL AND app_private.pm_holds('pm.properties.building_edit'), 'add_unit', app_private.pm_holds('pm.properties.manage'),
      'history', b.id IS NOT NULL AND app_private.pm_holds('pm.history.view'), 'money', money, 'tenancy', tenancy, 'repairs', repairs, 'files', files,
      'agreements', agreements, 'agreements_manage', app_private.pm_holds('pm.agreements.manage'),
      'attach', b.id IS NOT NULL AND files AND app_private.pm_holds('pm.properties.manage'),
      'money_hidden_reason', app_private.pm_bf_money_reason()));
END $$;

-- ---------------------------------------------------------------- papers on a building
CREATE OR REPLACE FUNCTION public.app_pm_record_paper_link(p_payload jsonb) RETURNS jsonb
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
  ELSIF kind_ = 'building' THEN
    PERFORM app_private.pm_require('pm.properties.manage');
    IF role_ IS NOT NULL THEN RAISE EXCEPTION 'ejar_field: role cannot be set here' USING ERRCODE = 'WS422'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.app_pm_buildings x WHERE x.id = rid AND x.workspace_id = ws AND x.status = 'active')
       OR NOT app_private.pm_entity_visible('building', rid) THEN
      RAISE EXCEPTION 'building_not_found: This building is not available' USING ERRCODE = 'WS404';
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
    RAISE EXCEPTION 'ejar_entity: Papers attach to a unit, a building, a lease or a person' USING ERRCODE = 'WS422';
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

CREATE OR REPLACE FUNCTION public.app_pm_record_papers(p_entity text, p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE key_ text;
BEGIN
  IF app_private.pm_actor() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  key_ := CASE p_entity WHEN 'unit' THEN 'pm.properties.manage' WHEN 'building' THEN 'pm.properties.manage' WHEN 'lease' THEN 'pm.leasing.manage' WHEN 'party' THEN 'pm.parties.manage' END;
  IF key_ IS NULL THEN RAISE EXCEPTION 'ejar_entity: Papers attach to a unit, a building, a lease or a person' USING ERRCODE = 'WS422'; END IF;
  IF p_entity = 'unit' AND (NOT app_private.pm_entity_visible('unit', p_id)
     OR NOT EXISTS (SELECT 1 FROM public.app_pm_units u WHERE u.id = p_id AND u.workspace_id = app_private.pm_ws())) THEN
    RAISE EXCEPTION 'unit_not_found: This unit is not available' USING ERRCODE = 'WS404';
  ELSIF p_entity = 'building' AND NOT (app_private.pm_holds('pm.properties.files_view') AND app_private.pm_holds('pm.papers.view')) THEN
    -- The building page's own rule for listing its papers (app_pm_building `files`), unchanged.
    RAISE EXCEPTION 'permission_required: Seeing a building''s papers needs the papers permissions' USING ERRCODE = 'WS403';
  ELSIF p_entity = 'building' AND (NOT app_private.pm_entity_visible('building', p_id)
     OR NOT EXISTS (SELECT 1 FROM public.app_pm_buildings b WHERE b.id = p_id AND b.workspace_id = app_private.pm_ws() AND b.status = 'active')) THEN
    RAISE EXCEPTION 'building_not_found: This building is not available' USING ERRCODE = 'WS404';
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

REVOKE ALL ON FUNCTION public.app_pm_building(uuid), public.app_pm_record_paper_link(jsonb), public.app_pm_record_papers(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_pm_building(uuid), public.app_pm_record_paper_link(jsonb), public.app_pm_record_papers(text, uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

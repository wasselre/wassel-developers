-- Papers and the portfolio without the slowness (pm-papers-paging, 8 Dec 2026).
--
-- On TEST at 08:15Z, during one load spike, app_pm_papers and app_pm_portfolio each ran the full 8 s
-- statement limit and answered 500, so Settings' «الأوراق» card said it could not be loaded.
--
-- 1. Papers page by page. app_pm_papers() sends every paper the person sees (1,239 rows, 409 KB on TEST)
--    on each Settings open, while the card shows 10; each record's papers card reads the same list and
--    keeps that record's few. app_pm_papers_page answers only what is asked: one page, filtered on the
--    server, with the total and the count per kind. Its gate is app_pm_papers' (pm.papers.view) and its
--    rows are exactly app_pm_papers' rows: the same files, the same visibility rule
--    (app_private.pm_entity_visible), the same fields, newest first. The visibility rule is asked once
--    per record instead of once per paper; its answer depends only on the record. app_pm_papers() stays
--    as it is for a browser still running the previous build.
--
-- 2. The unit rows faster. app_pm_portfolio already pages (200 units), but each unit row
--    (app_private.pm_unit_row) costs about 5 ms, of which about 3 ms is planning: a SECURITY DEFINER
--    LANGUAGE sql function with SET search_path is never inlined, and Postgres plans it again on every
--    call. The same holds for the helpers it calls once or more per unit. They become PL/pgSQL with the
--    same bodies, so their plans are kept for the session, as 20261206210000_access_speed.sql did for
--    the access helpers. A one-value SQL body becomes RETURN (<the same query>); a body that may have
--    several rows keeps the SQL function's first row with SELECT ... INTO and returns NULL when there
--    is none. Nothing a function answers changes.
--
-- No permission, scope, row security, catalog key or stored row changes. Additive and replayable on a
-- blank database: the helpers are replaced in place (same signatures, defaults and grants).
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- the unit row and its helpers
CREATE OR REPLACE FUNCTION app_private.pm_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  RETURN '{"rent_enabled": false, "rent_rules_note": "", "portals": {"owner": false, "tenant": false, "contractor": false},
           "ejar_mode": "manual", "reminder_days": [3, 0], "lease_notice_days": 60, "agreement_notice_days": 60,
           "next_tenant_days": 90}'::jsonb
      || coalesce((SELECT w.settings->'property' FROM public.app_workspaces w WHERE w.id = app_private.pm_ws()), '{}'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION app_private.pm_today() RETURNS date
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  RETURN (now() AT TIME ZONE coalesce(app_private.ws_tz(app_private.workspace_of_kind('sales')), 'Asia/Riyadh'))::date;
END $$;

CREATE OR REPLACE FUNCTION app_private.pm_user_name(p_user uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RETURN CASE WHEN p_user IS NULL THEN NULL ELSE (SELECT jsonb_build_object('id', u.id, 'name', coalesce(nullif(u.name_ar, ''), u.name_en),
    'name_en', coalesce(nullif(u.name_en, ''), u.name_ar)) FROM public.users u WHERE u.id = p_user) END;
END $$;

CREATE OR REPLACE FUNCTION app_private.pm_unit_owners(p_unit uuid, p_day date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('ownership_id', o.id, 'party_id', p.id, 'name', app_private.pm_party_name(p),
      'share', o.share, 'since', o.effective_from, 'until', o.effective_to) ORDER BY o.share DESC, o.effective_from, p.id), '[]'::jsonb)
    FROM public.app_pm_ownership o JOIN public.app_pm_parties p ON p.id = o.party_id
   WHERE o.pm_unit_id = p_unit AND o.effective_from <= coalesce(p_day, app_private.pm_today())
     AND (o.effective_to IS NULL OR o.effective_to >= coalesce(p_day, app_private.pm_today())));
END $$;

CREATE OR REPLACE FUNCTION app_private.pm_unit_agreement(p_unit uuid, p_day date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT jsonb_build_object('id', a.id, 'number', a.number, 'status', a.status, 'starts_on', a.starts_on, 'ends_on', a.ends_on,
      'terms', (SELECT to_jsonb(t) - 'agreement_id' FROM public.app_pm_agreement_terms t
        WHERE t.agreement_id = a.id AND t.status = 'approved' AND t.effective_from <= coalesce(p_day, app_private.pm_today())
        ORDER BY t.effective_from DESC LIMIT 1))
    INTO v
    FROM public.app_pm_agreements a JOIN public.app_pm_agreement_units au ON au.agreement_id = a.id AND au.pm_unit_id = p_unit
   WHERE a.status = 'active' AND a.starts_on <= coalesce(p_day, app_private.pm_today())
     AND (a.ends_on IS NULL OR a.ends_on >= coalesce(p_day, app_private.pm_today()))
   ORDER BY a.starts_on DESC LIMIT 1;
  RETURN v;
END $$;

CREATE OR REPLACE FUNCTION app_private.pm_open_move_out(p_unit uuid) RETURNS public.app_pm_leases
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v public.app_pm_leases;
BEGIN
  SELECT l.* INTO v FROM public.app_pm_leases l
   WHERE l.pm_unit_id = p_unit AND l.status IN ('ended', 'terminated') AND l.moved_in_at IS NOT NULL
     AND (l.moved_out_at IS NULL OR NOT EXISTS (SELECT 1 FROM public.app_pm_inspections i
           WHERE i.lease_id = l.id AND i.kind = 'move_out' AND i.status = 'completed'))
   ORDER BY coalesce(l.ended_on, l.ends_on) DESC LIMIT 1;
  -- As the SQL function did: no such lease is NULL, not a row of NULLs.
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN v;
END $$;

CREATE OR REPLACE FUNCTION app_private.pm_unit_row(p_unit public.app_pm_units) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  RETURN app_private.pm_unit_facts(p_unit) || jsonb_build_object(
    'id', p_unit.id, 'inventory_unit_id', p_unit.inventory_unit_id, 'building_id', p_unit.building_id,
    'occupancy', p_unit.occupancy, 'lease_state', p_unit.lease_state, 'readiness', p_unit.readiness,
    'marketing', p_unit.marketing, 'keys_with', p_unit.keys_with, 'status', p_unit.status,
    'manager', app_private.pm_user_name(app_private.pm_unit_manager(p_unit.id)),
    'own_manager_id', p_unit.manager_user_id,
    'owners', app_private.pm_unit_owners(p_unit.id),
    'agreement', app_private.pm_unit_agreement(p_unit.id),
    'alerts', to_jsonb(app_private.pm_unit_alerts(p_unit)),
    'version', p_unit.version, 'updated_at', p_unit.updated_at);
END $$;

-- ---------------------------------------------------------------- papers, a page at a time
-- p_filters (all optional):
--   entity     one kind of record ('unit', 'inspection', ...): the rows and total only, not `kinds`
--   entity_id  one record: everything, `kinds` included (a record's own papers card)
--   file_id    one file: with entity and entity_id, one paper (the preview's fresh check)
--   q          the words of a search, in the paper's name or what it is attached to («يخص»)
--   order      'oldest' for oldest first; otherwise newest first, as app_pm_papers
-- p_limit is 1 to 500 (default 50), p_offset 0 or more. The answer:
--   rows   app_pm_papers' rows for this page, in its fields
--   total  how many papers match, over every page
--   kinds  per kind of record, how many papers the person sees (before entity, q and paging)
CREATE FUNCTION public.app_pm_papers_page(p_filters jsonb DEFAULT '{}', p_limit integer DEFAULT 50, p_offset integer DEFAULT 0)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE
  f jsonb := coalesce(p_filters, '{}'::jsonb);
  v_entity text := nullif(f->>'entity', '');
  v_record uuid;
  v_file uuid;
  needle text := lower(btrim(coalesce(f->>'q', '')));
  oldest boolean := coalesce(f->>'order', '') = 'oldest';
  lim integer := least(greatest(coalesce(p_limit, 50), 1), 500);
  skip integer := greatest(coalesce(p_offset, 0), 0);
  answer jsonb;
BEGIN
  IF app_private.app_user_id() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF NOT app_private.has('property', 'pm.papers.view') THEN
    RAISE EXCEPTION 'not_allowed: Property papers need their permission' USING ERRCODE = 'WS403';
  END IF;
  -- The ids are read after the two refusals, so a caller without the key is refused before a malformed id is noticed.
  v_record := nullif(f->>'entity_id', '')::uuid;
  v_file := nullif(f->>'file_id', '')::uuid;
  WITH live AS (
    SELECT x.entity, x.entity_id, x.file_id, x.kind AS role, x.added_at, coalesce(nullif(fi.title, ''), fi.original_name) AS name,
           fi.mime_type, fi.kind, fi.document_type, fi.reach
      FROM public.app_pm_files x JOIN public.files fi ON fi.id = x.file_id
     WHERE x.removed_at IS NULL AND fi.status = 'active'
       AND (v_record IS NULL OR x.entity_id = v_record) AND (v_file IS NULL OR x.file_id = v_file)),
  seen AS (
    SELECT r.entity, r.entity_id FROM (SELECT DISTINCT l.entity, l.entity_id FROM live l) r
     WHERE app_private.pm_entity_visible(r.entity, r.entity_id)),
  visible AS (SELECT l.* FROM live l JOIN seen s ON s.entity = l.entity AND s.entity_id = l.entity_id),
  labelled AS (
    SELECT v.*, CASE v.entity
        WHEN 'unit' THEN (SELECT coalesce(nullif(u.label, ''), u.unit_number) FROM public.app_pm_units u WHERE u.id = v.entity_id)
        WHEN 'building' THEN (SELECT coalesce(nullif(b.name_ar, ''), b.name_en) FROM public.app_pm_buildings b WHERE b.id = v.entity_id)
        WHEN 'lease' THEN (SELECT l.number FROM public.app_pm_leases l WHERE l.id = v.entity_id)
        WHEN 'party' THEN (SELECT coalesce(nullif(p.name_ar, ''), p.name_en) FROM public.app_pm_parties p WHERE p.id = v.entity_id)
        WHEN 'request' THEN (SELECT r.title FROM public.app_pm_requests r WHERE r.id = v.entity_id)
      END AS label
      FROM visible v WHERE v_entity IS NULL OR v.entity = v_entity),
  matched AS (
    SELECT * FROM labelled m
     WHERE CASE WHEN needle = '' THEN true
       ELSE position(needle IN lower(coalesce(m.name, '') || ' ' || coalesce(m.label, ''))) > 0 END),
  page AS (
    SELECT * FROM matched m
     ORDER BY CASE WHEN oldest THEN m.added_at END ASC, CASE WHEN NOT oldest THEN m.added_at END DESC, m.entity, m.entity_id, m.file_id
     LIMIT lim OFFSET skip)
  SELECT jsonb_build_object(
    'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('file_id', p.file_id, 'name', p.name, 'mime_type', p.mime_type, 'kind', p.kind,
        'document_type', p.document_type, 'reach', p.reach, 'entity', p.entity, 'entity_id', p.entity_id, 'role', p.role,
        'added_at', p.added_at, 'label', p.label)
      ORDER BY CASE WHEN oldest THEN p.added_at END ASC, CASE WHEN NOT oldest THEN p.added_at END DESC, p.entity, p.entity_id, p.file_id)
      FROM page p), '[]'::jsonb),
    'total', (SELECT count(*) FROM matched),
    'kinds', (SELECT coalesce(jsonb_object_agg(k.entity, k.n), '{}'::jsonb) FROM (SELECT v.entity, count(*) AS n FROM visible v GROUP BY v.entity) k))
    INTO answer;
  RETURN answer;
END $$;

REVOKE ALL ON FUNCTION public.app_pm_papers_page(jsonb, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_pm_papers_page(jsonb, integer, integer) TO authenticated;

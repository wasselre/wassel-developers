-- Access checks without the slowness (TEST, 6 Dec 2026). No access decision changes: every function
-- keeps its name, arguments, result, SECURITY DEFINER, STABLE and search_path, and answers exactly as
-- before; scripts/test-access-speed-database.mjs compares every answer with the old functions.
--
-- Why it was slow. Every access helper was a LANGUAGE sql function with SECURITY DEFINER and a SET
-- search_path. Postgres never inlines such a function, and on Postgres 17 a SQL function called from
-- inside another SQL function is parsed and planned again on every call. One can() is a chain of seven
-- of them (can -> can_in -> is_system_owner, user_scope -> user_role_ids, scope_rank, app_user_id,
-- workspace_of_kind), so a check that runs in 0.05 ms as one query cost 3-30 ms on TEST, and the
-- property pages, which check per row, ran into the 8 s statement timeout (500s).
--
-- What changes.
-- 1. The helpers become PL/pgSQL with the same body, line for line. PL/pgSQL keeps each statement's
--    plan for the session, so nothing is planned again per call.
-- 2. app_access_me reads each workspace's roles once and takes the widest scope per key in one pass,
--    instead of calling user_scope() twice for each of the catalogue's keys in every workspace.
-- 3. can() remembers its answers while the snapshot stays the same, so a statement asks each key once
--    (the property helpers ask the same key for every row), under four conditions that together make a remembered answer the same answer by
--    construction:
--      * the database is the primary, not a read replica (pg_is_in_recovery()). On a replica a
--        snapshot's text leaves out the transactions still running, so two snapshots that see
--        different rows can read the same; a replica computes every answer;
--      * this transaction has written nothing (pg_current_xact_id_if_assigned() is NULL). From the
--        first write on (a role, a grant, anything), nothing is read from or written to the memo, so a
--        function that changes access and then checks it always computes afresh;
--      * the signed-in person (auth.uid()) is the same;
--      * the snapshot is the same (pg_current_snapshot()). A transaction that has written nothing
--        sees exactly what its snapshot shows; the same snapshot shows the same rows, so the same
--        tables give the same answer. When anyone commits, the next statement's snapshot differs
--        and the memo is dropped.
--    The memo lives in the transaction-local setting app.access_memo (set_config(..., true)), gone at
--    the end of the transaction. Whoever could write that setting could already write
--    request.jwt.claims, which auth.uid() trusts, so it opens nothing new.
--    The functions can() reaches (can_in, user_scope, is_system_owner, app_user_id, workspace_of_kind)
--    must read nothing but table rows and auth.uid(): a setting, the clock or the session user would
--    have to join the memo's stamp first. scripts/test-access-speed-database.mjs (A07) fails otherwise.
BEGIN;

-- ---------------------------------------------------------------- who is asking
-- can() remembers answers per (auth.uid(), snapshot): these helpers read only table rows and auth.uid().
CREATE OR REPLACE FUNCTION app_private.app_user_id() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RETURN (SELECT id FROM public.users WHERE auth_uid = auth.uid() AND is_active LIMIT 1);
END $$;

CREATE OR REPLACE FUNCTION app_private.is_system_owner() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RETURN EXISTS (SELECT 1 FROM public.app_system_owners o JOIN public.users u ON u.id = o.user_id
    WHERE u.auth_uid = auth.uid() AND u.is_active);
END $$;

CREATE OR REPLACE FUNCTION app_private.is_foundation_administrator() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RETURN app_private.is_system_owner();
END $$;

CREATE OR REPLACE FUNCTION app_private.workspace_of_kind(p_kind text) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RETURN (SELECT id FROM public.app_workspaces WHERE kind = p_kind ORDER BY created_at LIMIT 1);
END $$;

-- ---------------------------------------------------------------- roles and scopes
-- can() remembers answers per (auth.uid(), snapshot): these helpers read only table rows and auth.uid().
-- Roles a user holds in a workspace: explicit roles of an active membership, plus the workspace's
-- default role for every active person who has not been removed from it.
CREATE OR REPLACE FUNCTION app_private.user_role_ids(p_workspace uuid, p_user uuid) RETURNS SETOF uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RETURN QUERY
  SELECT mr.role_id FROM public.app_workspace_members m
    JOIN public.app_workspace_member_roles mr ON mr.member_id = m.id
    JOIN public.users u ON u.id = m.user_id AND u.is_active
   WHERE m.workspace_id = p_workspace AND m.user_id = p_user AND m.status = 'active'
  UNION
  SELECT w.default_role_id FROM public.app_workspaces w JOIN public.users u ON u.id = p_user AND u.is_active
   WHERE w.id = p_workspace AND w.default_role_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.app_workspace_members m WHERE m.workspace_id = w.id AND m.user_id = p_user AND m.status <> 'active');
END $$;

-- The widest scope any of the user's roles in the workspace gives the key; system owners hold all.
-- The roles are user_role_ids' two queries, written into this one query so no function is called per check.
CREATE OR REPLACE FUNCTION app_private.user_scope(p_workspace uuid, p_user uuid, p_key text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.app_system_owners o JOIN public.users u ON u.id = o.user_id WHERE o.user_id = p_user AND u.is_active) THEN
    RETURN 'all';
  END IF;
  RETURN coalesce((SELECT rp.scope FROM public.app_workspace_role_permissions rp
     WHERE rp.permission_key = p_key AND rp.role_id IN (
       SELECT mr.role_id FROM public.app_workspace_members m
         JOIN public.app_workspace_member_roles mr ON mr.member_id = m.id
         JOIN public.users u ON u.id = m.user_id AND u.is_active
        WHERE m.workspace_id = p_workspace AND m.user_id = p_user AND m.status = 'active'
       UNION
       SELECT w.default_role_id FROM public.app_workspaces w JOIN public.users u ON u.id = p_user AND u.is_active
        WHERE w.id = p_workspace AND w.default_role_id IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM public.app_workspace_members m WHERE m.workspace_id = w.id AND m.user_id = p_user AND m.status <> 'active'))
     ORDER BY CASE rp.scope WHEN 'all' THEN 3 WHEN 'team' THEN 2 WHEN 'own' THEN 1 ELSE 0 END DESC LIMIT 1), 'none');
END $$;

-- The one access check: none / own / team / all.
CREATE OR REPLACE FUNCTION app_private.can_in(p_workspace uuid, p_key text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF app_private.is_system_owner() THEN RETURN 'all'; END IF;
  RETURN coalesce(app_private.user_scope(p_workspace, app_private.app_user_id(), p_key), 'none');
END $$;

-- A key that moved to another workspace (app_private.permission_moves) answers from its new place.
CREATE OR REPLACE FUNCTION app_private.can(p_kind text, p_key text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_stamp text; v_memo jsonb; v_entry text; v_scope text; v_to_kind text; v_to_key text;
BEGIN
  -- The memo (see the head of this file): only on the primary, only while the transaction has written
  -- nothing, and only for the same person and the same snapshot.
  IF pg_current_xact_id_if_assigned() IS NULL AND NOT pg_is_in_recovery() THEN
    v_stamp := coalesce(auth.uid()::text, '-') || ' ' || pg_current_snapshot()::text;
    v_entry := jsonb_build_array(p_kind, p_key)::text;
    v_memo := nullif(current_setting('app.access_memo', true), '')::jsonb;
    IF v_memo->>'stamp' IS DISTINCT FROM v_stamp THEN
      v_memo := jsonb_build_object('stamp', v_stamp, 'can', '{}'::jsonb);
    ELSE
      v_scope := v_memo->'can'->>v_entry;
      IF v_scope IS NOT NULL THEN RETURN v_scope; END IF;
    END IF;
  END IF;

  SELECT m.to_kind, m.to_key INTO v_to_kind, v_to_key
    FROM app_private.permission_moves m WHERE m.from_kind = p_kind AND m.from_key = p_key;
  IF v_to_key IS NULL THEN
    v_scope := app_private.can_in(app_private.workspace_of_kind(p_kind), p_key);
  ELSE
    v_scope := app_private.can_in(app_private.workspace_of_kind(v_to_kind), v_to_key);
  END IF;

  IF v_stamp IS NOT NULL AND pg_current_xact_id_if_assigned() IS NULL THEN
    PERFORM set_config('app.access_memo', jsonb_set(v_memo, ARRAY['can', v_entry], to_jsonb(v_scope))::text, true);
  END IF;
  RETURN v_scope;
END $$;

CREATE OR REPLACE FUNCTION app_private.has(p_kind text, p_key text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RETURN app_private.can(p_kind, p_key) <> 'none';
END $$;

-- Users visible under "team" scope: everyone in the caller's team and in any team the caller leads,
-- including the caller.
CREATE OR REPLACE FUNCTION app_private.team_user_ids(p_workspace uuid) RETURNS SETOF uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_me uuid := app_private.app_user_id();
BEGIN
  RETURN QUERY
  WITH teams AS (
    SELECT m.team_id AS id FROM public.app_workspace_members m WHERE m.workspace_id = p_workspace AND m.user_id = v_me AND m.status = 'active' AND m.team_id IS NOT NULL
    UNION SELECT t.id FROM public.app_workspace_teams t WHERE t.workspace_id = p_workspace AND t.leader_user_id = v_me
  )
  SELECT m.user_id FROM public.app_workspace_members m WHERE m.workspace_id = p_workspace AND m.status = 'active' AND m.team_id IN (SELECT id FROM teams)
  UNION SELECT v_me WHERE v_me IS NOT NULL;
END $$;

-- ---------------------------------------------------------------- what the app reads at sign-in
-- As before, with the permissions of a workspace read in one pass: system owners hold every key of
-- the workspace (and the 'any' keys) at 'all'; everyone else holds each key at the widest scope any of
-- their roles in that workspace gives it, and keys they do not hold are left out.
CREATE OR REPLACE FUNCTION public.app_access_me() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := app_private.app_user_id(); owner boolean := app_private.is_system_owner();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'Active account required' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object(
    'user_id', me,
    'is_owner', owner,
    'kinds', coalesce((SELECT jsonb_agg(jsonb_build_object('kind', k.kind, 'name_en', k.name_en, 'name_ar', k.name_ar, 'icon', k.icon, 'sort', k.sort) ORDER BY k.sort)
      FROM public.app_workspace_kinds k WHERE k.is_workspace), '[]'::jsonb),
    'model_grants', coalesce((SELECT jsonb_agg(jsonb_build_object('model', g.model_name, 'kind', g.workspace_kind, 'view', g.view_key, 'edit', g.edit_key,
        'delete', g.delete_key, 'hidden', g.nav_hidden, 'guarded', g.guarded_fields) ORDER BY g.model_name)
      FROM public.app_model_grants g), '[]'::jsonb),
    'workspaces', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', w.id, 'kind', w.kind, 'name_en', w.name_en, 'name_ar', w.name_ar,
        'member', owner OR EXISTS (SELECT 1 FROM app_private.user_role_ids(w.id, me)),
        'can_configure', app_private.can_configure(w.id),
        'permissions', coalesce((
          SELECT jsonb_object_agg(c.key, CASE WHEN owner THEN 'all' ELSE held.scope END)
            FROM public.app_permission_catalog c
            LEFT JOIN (SELECT rp.permission_key,
                              (array_agg(rp.scope ORDER BY CASE rp.scope WHEN 'all' THEN 3 WHEN 'team' THEN 2 WHEN 'own' THEN 1 ELSE 0 END DESC))[1] AS scope
                         FROM public.app_workspace_role_permissions rp
                        WHERE rp.role_id IN (SELECT app_private.user_role_ids(w.id, me))
                        GROUP BY rp.permission_key) held ON held.permission_key = c.key
           WHERE c.workspace_kind IN ('any', w.kind) AND (owner OR held.scope IS NOT NULL)), '{}'::jsonb)
      ) ORDER BY (SELECT k.sort FROM public.app_workspace_kinds k WHERE k.kind = w.kind)) FROM public.app_workspaces w), '[]'::jsonb)
  );
END $$;

-- ---------------------------------------------------------------- property management's helpers
CREATE OR REPLACE FUNCTION app_private.pm_ws() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  RETURN app_private.workspace_of_kind('property');
END $$;

-- The signed-in person, or NULL.
CREATE OR REPLACE FUNCTION app_private.pm_actor() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  RETURN app_private.app_user_id();
END $$;

-- none / own / team / all for a property key; system owners see everything.
CREATE OR REPLACE FUNCTION app_private.pm_scope(p_key text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF app_private.is_foundation_administrator() THEN RETURN 'all'; END IF;
  RETURN app_private.can('property', p_key);
END $$;

CREATE OR REPLACE FUNCTION app_private.pm_holds(p_key text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  RETURN app_private.pm_scope(p_key) <> 'none';
END $$;

-- Whoever runs a unit: its own manager, else its building's.
CREATE OR REPLACE FUNCTION app_private.pm_unit_manager(p_unit uuid) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  RETURN (SELECT coalesce(u.manager_user_id, b.manager_user_id) FROM public.app_pm_units u
    LEFT JOIN public.app_pm_buildings b ON b.id = u.building_id WHERE u.id = p_unit);
END $$;

CREATE OR REPLACE FUNCTION app_private.pm_lease_visible(p_lease public.app_pm_leases) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  RETURN app_private.pm_sees('pm.leasing.view', p_lease.created_by, p_lease.pm_unit_id);
END $$;

CREATE OR REPLACE FUNCTION app_private.pm_request_visible(r public.app_pm_requests) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  -- The person it is assigned to, whatever their scope (rule 2: an assignee works their step),
  -- while they still work in property management.
  RETURN (r.assigned_to IS NOT NULL AND r.assigned_to = app_private.pm_actor() AND app_private.pm_is_staff(r.assigned_to))
      OR app_private.pm_sees('pm.maintenance.view', coalesce(r.assigned_to, r.created_by), r.pm_unit_id)
      OR (r.pm_unit_id IS NULL AND app_private.pm_scope('pm.maintenance.view') = 'all')
      OR (r.pm_unit_id IS NULL AND app_private.pm_scope('pm.maintenance.view') <> 'none'
          AND (SELECT b.manager_user_id FROM public.app_pm_buildings b WHERE b.id = r.building_id) = app_private.pm_actor());
END $$;

CREATE OR REPLACE FUNCTION app_private.pm_agreement_visible(p_id uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  RETURN app_private.pm_scope('pm.agreements.view') = 'all'
      OR EXISTS (SELECT 1 FROM public.app_pm_agreements a WHERE a.id = p_id AND a.created_by = app_private.pm_actor())
      OR EXISTS (SELECT 1 FROM public.app_pm_agreement_units au WHERE au.agreement_id = p_id AND app_private.pm_sees('pm.agreements.view', NULL, au.pm_unit_id));
END $$;

CREATE OR REPLACE FUNCTION app_private.pm_contract_request_visible(r public.app_pm_contract_requests) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  RETURN r.id IS NOT NULL AND r.workspace_id = app_private.pm_ws() AND app_private.pm_actor() IS NOT NULL AND (
    r.responsible_user_id = app_private.pm_actor()
    OR CASE app_private.pm_scope('pm.requests.view')
         WHEN 'all' THEN true
         WHEN 'own' THEN app_private.pm_actor() IN (r.created_by, r.responsible_user_id)
         WHEN 'team' THEN app_private.pm_actor() IN (r.created_by, r.responsible_user_id)
           OR r.created_by IN (SELECT app_private.team_user_ids(app_private.pm_ws()))
           OR r.responsible_user_id IN (SELECT app_private.team_user_ids(app_private.pm_ws()))
         ELSE false END);
END $$;

COMMIT;

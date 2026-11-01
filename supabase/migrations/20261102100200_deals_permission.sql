-- Deals get their own permission (owner rule 2026-10-29; a known gap in docs/workspaces-access.md).
-- The Sales «الصفقات» tab opened with clients.view, and app_deals() had a fixed rule: everything to
-- holders of reservations.manage, the deals of one's own clients to everyone else, whatever scope
-- the role had. deals.view decides now, and the role picks own, team or all.
--   all   every deal
--   team  deals of clients owned by the caller's team
--   own   deals of the caller's own clients
-- Seeded so nobody's access changes: all to roles with reservations.manage, own to the other
-- roles that opened the tab. A role without the key sees no deals and no Deals tab.
-- Changing a deal keeps its own rule (reservation_actor_can) and also needs the deal in scope.
BEGIN;
SET LOCAL lock_timeout = '5s';

INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort)
VALUES ('deals.view', 'sales', true, false, 'See deals, from reservation to keys', 'عرض الصفقات من الحجز إلى تسليم المفاتيح', 49)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT DISTINCT ON (rp.role_id) rp.role_id, 'deals.view',
  CASE WHEN EXISTS (SELECT 1 FROM public.app_workspace_role_permissions x WHERE x.role_id = rp.role_id AND x.permission_key = 'reservations.manage')
       THEN 'all' ELSE 'own' END
FROM public.app_workspace_role_permissions rp
JOIN public.app_workspace_roles r ON r.id = rp.role_id
WHERE r.workspace_id = app_private.workspace_of_kind('sales') AND rp.permission_key IN ('clients.view', 'reservations.manage')
ON CONFLICT DO NOTHING;

-- Is this deal's client in the caller's deals scope? Own means the client's owner, as before.
CREATE FUNCTION app_private.deal_in_scope(p_client uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$
DECLARE s text := app_private.can('sales', 'deals.view'); owner_id text;
BEGIN
  IF s = 'all' THEN RETURN true; END IF;
  IF s = 'none' OR p_client IS NULL OR NOT app_private.sales_member() THEN RETURN false; END IF;
  SELECT app_private.sales_id(c.data->'client_owner') INTO owner_id
    FROM public.records c JOIN public.models m ON m.id = c.model_id WHERE c.id = p_client AND m.name = 'clients';
  IF owner_id IS NULL THEN RETURN false; END IF;
  IF s = 'team' THEN
    RETURN owner_id::uuid IN (SELECT app_private.team_user_ids(app_private.workspace_of_kind('sales')));
  END IF;
  RETURN owner_id = app_private.sales_actor()::text;
END $$;
REVOKE ALL ON FUNCTION app_private.deal_in_scope(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.deal_in_scope(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION pg_temp.fn_patch(p_sig text, VARIADIC p_pairs text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE def text; i int;
BEGIN
  def := pg_get_functiondef(p_sig::regprocedure);
  FOR i IN 1 .. array_length(p_pairs, 1) BY 2 LOOP
    IF position(p_pairs[i] IN def) = 0 THEN RAISE EXCEPTION '%: text not found: %', p_sig, left(p_pairs[i], 140); END IF;
    def := replace(def, p_pairs[i], p_pairs[i + 1]);
  END LOOP;
  EXECUTE def;
END $$;

SELECT pg_temp.fn_patch('public.app_deals()',
  'AND (mgr OR app_private.inventory_own_client(app_private.inventory_id(r.data->''client_id'')))',
  'AND app_private.deal_in_scope(app_private.inventory_id(r.data->''client_id''))',
  'IF NOT app_private.is_authorized_actor() THEN RAISE EXCEPTION ''Sign in to see deals'' USING ERRCODE = ''42501''; END IF;',
  'IF NOT app_private.is_authorized_actor() THEN RAISE EXCEPTION ''Sign in to see deals'' USING ERRCODE = ''42501''; END IF;
  IF NOT app_private.has(''sales'', ''deals.view'') THEN RAISE EXCEPTION ''Permission required: deals.view'' USING ERRCODE = ''42501''; END IF;');

SELECT pg_temp.fn_patch('public.app_deal_action(text,uuid,jsonb)',
  'IF tx.id IS NULL OR NOT app_private.reservation_actor_can(tx, p_action <> ''state'') THEN',
  'IF tx.id IS NULL OR NOT app_private.deal_in_scope(app_private.inventory_id(tx.data->''client_id''))
     OR NOT (p_action = ''state'' OR app_private.reservation_actor_can(tx, true)) THEN');

NOTIFY pgrst, 'reload schema';
COMMIT;

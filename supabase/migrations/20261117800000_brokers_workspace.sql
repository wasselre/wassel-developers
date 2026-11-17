-- The Brokers workspace (owner, 2026-11-17: "brokers management should be in its own workspace";
-- docs/sales/brokers-and-collections.md, docs/sales/broker-portal.md).
--
-- Broker management (the directory, registrations and their requests, the portal with mandates, links and
-- approved files, the rules and commissions) leaves the Sales workspace for its own workspace kind,
-- `brokers`, with its own roles. Collections (the buyer's instalments) stay in Sales: they belong to the
-- reservation and the deal, not to the broker.
--
-- Access before = access after:
--   * Sixteen new keys under the `brokers` kind (`brokerage.*`) replace the sixteen Sales keys `brokers.*` and
--     `commissions.*`, with the same labels, the same scoped flags and the same module (sales_developer).
--   * Every Sales role that held one of the old keys gets a twin role in the Brokers workspace (same key,
--     names and order) holding the matching new keys at the same scope, plus the workspace administration
--     keys that Sales role held, so whoever could change broker access before still can. Every Sales member
--     of such a role is a member of the twin, and a person not active in Sales (invited or removed) is not
--     active in Brokers either. When the Sales default role held an old key, its twin is the Brokers default.
--   * The old keys leave the catalogue and the Sales roles. Every database function, row rule and service
--     check that still asks for an old key under `sales` (app_private.can / has / sees, commerce_require,
--     sales_client_scope, sales_scope_client_ids, public.app_user_holds) is answered from the new key in the
--     Brokers workspace by app_private.permission_moves. A role's `team` scope on these keys still means the
--     person's Sales team, because those functions look at Sales teams as before.
--
-- Backward compatible and replayable: every step is idempotent (ON CONFLICT, NOT EXISTS), the old functions
-- keep their signatures, and on a blank chain the seeded Sales roles are mirrored the same way. The broker
-- and commission rules stay where the functions read them (app_workspaces.settings of the Sales workspace).
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------- the kind
-- One row: the workspace, a manager role and a default role follow (app_private.workspace_kind_created).
INSERT INTO public.app_workspace_kinds(kind, is_workspace, name_en, name_ar, icon, sort) VALUES
  ('brokers', true, 'Brokers', 'الوسطاء', 'handshake', 21)
ON CONFLICT (kind) DO NOTHING;

-- ---------------------------------------------------------------- the new keys
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('brokerage.directory.view', 'brokers', false, false, 'See the broker directory', 'عرض دليل الوسطاء', 10),
  ('brokerage.directory.manage', 'brokers', false, false, 'Add and edit brokers', 'إضافة الوسطاء وتعديلهم', 11),
  ('brokerage.registrations.view', 'brokers', true, false, 'See broker registrations', 'عرض تسجيلات الوسطاء', 20),
  ('brokerage.registrations.manage', 'brokers', false, false, 'Register clients for brokers and end registrations', 'تسجيل العملاء للوسطاء وإنهاء التسجيل', 21),
  ('brokerage.registrations.review', 'brokers', false, false, 'Review broker registration requests and conflicts', 'مراجعة طلبات تسجيل الوسطاء وتعارضاتها', 22),
  ('brokerage.portal.view', 'brokers', false, false, 'See brokers'' portal links, projects and what they opened', 'عرض روابط بوابة الوسطاء ومشاريعهم وما فتحوه', 30),
  ('brokerage.portal.manage', 'brokers', false, false, 'Give a broker a portal link and withdraw it', 'منح الوسيط رابط البوابة وسحبه', 31),
  ('brokerage.mandates.manage', 'brokers', false, false, 'Choose the projects each broker may market, and whether prices show', 'تحديد المشاريع التي يسوّقها كل وسيط وإظهار الأسعار', 32),
  ('brokerage.files.manage', 'brokers', false, false, 'Approve the files brokers may see', 'اعتماد الملفات التي يراها الوسطاء', 33),
  ('brokerage.commissions.view', 'brokers', true, false, 'See broker commissions', 'عرض عمولات الوسطاء', 40),
  ('brokerage.commissions.review', 'brokers', false, false, 'Review a commission''s basis before it is approved', 'مراجعة أساس العمولة قبل اعتمادها', 41),
  ('brokerage.commissions.approve', 'brokers', false, false, 'Approve commissions', 'اعتماد العمولات', 42),
  ('brokerage.commissions.pay', 'brokers', false, false, 'Mark commissions as paid', 'تسجيل صرف العمولات', 43),
  ('brokerage.commissions.cancel', 'brokers', false, false, 'Cancel an unpaid commission', 'إلغاء عمولة لم تُصرف', 44),
  ('brokerage.commissions.recovery', 'brokers', false, false, 'Decide on a paid commission whose deal was cancelled', 'البتّ في عمولة مصروفة أُلغيت صفقتها', 45),
  ('brokerage.settings', 'brokers', false, false, 'Change the broker and commission rules', 'تعديل قواعد الوسطاء والعمولات', 50)
ON CONFLICT (key) DO NOTHING;

-- The module column exists once the module chain has run (20261112050000); a harness without it skips this.
DO $module$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'app_permission_catalog' AND column_name = 'module') THEN
    EXECUTE $sql$UPDATE public.app_permission_catalog SET module = 'sales_developer'
      WHERE key LIKE 'brokerage.%' AND module IS DISTINCT FROM 'sales_developer'
        AND EXISTS (SELECT 1 FROM public.app_modules WHERE key = 'sales_developer')$sql$;
  END IF;
END $module$;

-- ---------------------------------------------------------------- old key -> new key
CREATE TABLE IF NOT EXISTS app_private.permission_moves (
  from_kind text NOT NULL,
  from_key text NOT NULL,
  to_kind text NOT NULL REFERENCES public.app_workspace_kinds(kind),
  to_key text NOT NULL REFERENCES public.app_permission_catalog(key),
  moved_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (from_kind, from_key)
);
REVOKE ALL ON app_private.permission_moves FROM PUBLIC, anon, authenticated;
COMMENT ON TABLE app_private.permission_moves IS
  'A permission that moved to another workspace: asking for from_key under from_kind answers from to_key in to_kind (app_private.can, public.app_user_holds).';

INSERT INTO app_private.permission_moves(from_kind, from_key, to_kind, to_key) VALUES
  ('sales', 'brokers.view', 'brokers', 'brokerage.directory.view'),
  ('sales', 'brokers.manage', 'brokers', 'brokerage.directory.manage'),
  ('sales', 'brokers.registrations.view', 'brokers', 'brokerage.registrations.view'),
  ('sales', 'brokers.registrations.manage', 'brokers', 'brokerage.registrations.manage'),
  ('sales', 'brokers.registrations.review', 'brokers', 'brokerage.registrations.review'),
  ('sales', 'brokers.portal.view', 'brokers', 'brokerage.portal.view'),
  ('sales', 'brokers.portal.manage', 'brokers', 'brokerage.portal.manage'),
  ('sales', 'brokers.mandates.manage', 'brokers', 'brokerage.mandates.manage'),
  ('sales', 'brokers.files.manage', 'brokers', 'brokerage.files.manage'),
  ('sales', 'brokers.settings', 'brokers', 'brokerage.settings'),
  ('sales', 'commissions.view', 'brokers', 'brokerage.commissions.view'),
  ('sales', 'commissions.review', 'brokers', 'brokerage.commissions.review'),
  ('sales', 'commissions.approve', 'brokers', 'brokerage.commissions.approve'),
  ('sales', 'commissions.pay', 'brokers', 'brokerage.commissions.pay'),
  ('sales', 'commissions.cancel', 'brokers', 'brokerage.commissions.cancel'),
  ('sales', 'commissions.recovery', 'brokers', 'brokerage.commissions.recovery')
ON CONFLICT (from_kind, from_key) DO NOTHING;

-- ---------------------------------------------------------------- the twin roles and members
-- Access settings, not business rows: they copy who held the old keys, so the release changes no one's access.
DO $mirror$
DECLARE
  sales_ws uuid := (SELECT id FROM public.app_workspaces WHERE kind = 'sales' ORDER BY created_at LIMIT 1);
  brokers_ws uuid := (SELECT id FROM public.app_workspaces WHERE kind = 'brokers' ORDER BY created_at LIMIT 1);
  admin_keys text[] := ARRAY['workspace.members.manage', 'workspace.roles.manage', 'workspace.teams.manage',
                             'workspace.settings.manage', 'workspace.settings.view'];
  r record; twin uuid; sales_default uuid; moved_roles int := 0; moved_grants int := 0; moved_members int := 0;
BEGIN
  IF sales_ws IS NULL OR brokers_ws IS NULL THEN RETURN; END IF;
  -- Already mirrored (a replay after the old grants were removed): nothing left to copy.
  IF NOT EXISTS (SELECT 1 FROM public.app_workspace_role_permissions rp JOIN public.app_workspace_roles sr ON sr.id = rp.role_id
                  WHERE sr.workspace_id = sales_ws AND rp.permission_key IN (SELECT from_key FROM app_private.permission_moves WHERE from_kind = 'sales')) THEN
    RETURN;
  END IF;
  sales_default := (SELECT default_role_id FROM public.app_workspaces WHERE id = sales_ws);

  FOR r IN
    SELECT sr.* FROM public.app_workspace_roles sr
     WHERE sr.workspace_id = sales_ws
       AND EXISTS (SELECT 1 FROM public.app_workspace_role_permissions rp JOIN app_private.permission_moves m ON m.from_kind = 'sales' AND m.from_key = rp.permission_key
                    WHERE rp.role_id = sr.id)
     ORDER BY sr.sort, sr.created_at
  LOOP
    -- The twin: the Brokers role with the same key (the automatic manager for `manager`), else a new one.
    twin := NULL;
    IF r.key IS NOT NULL THEN
      SELECT id INTO twin FROM public.app_workspace_roles WHERE workspace_id = brokers_ws AND key = r.key;
    END IF;
    IF twin IS NULL THEN
      INSERT INTO public.app_workspace_roles(workspace_id, key, name_en, name_ar, description, sort)
      VALUES (brokers_ws, r.key, r.name_en, r.name_ar, r.description, r.sort) RETURNING id INTO twin;
      moved_roles := moved_roles + 1;
    END IF;
    -- Workspace administration: exactly what the Sales role held, nothing more.
    DELETE FROM public.app_workspace_role_permissions rp
     USING public.app_permission_catalog c
     WHERE rp.role_id = twin AND c.key = rp.permission_key AND c.workspace_kind = 'any'
       AND NOT EXISTS (SELECT 1 FROM public.app_workspace_role_permissions s WHERE s.role_id = r.id AND s.permission_key = rp.permission_key AND rp.permission_key = ANY(admin_keys));
    INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
    SELECT twin, s.permission_key, s.scope FROM public.app_workspace_role_permissions s
     WHERE s.role_id = r.id AND s.permission_key = ANY(admin_keys)
    ON CONFLICT (role_id, permission_key) DO UPDATE SET scope = EXCLUDED.scope;
    -- The broker keys, at the same scope.
    INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
    SELECT twin, m.to_key, s.scope FROM public.app_workspace_role_permissions s
      JOIN app_private.permission_moves m ON m.from_kind = 'sales' AND m.from_key = s.permission_key
     WHERE s.role_id = r.id
    ON CONFLICT (role_id, permission_key) DO UPDATE SET scope = EXCLUDED.scope;
    GET DIAGNOSTICS moved_grants = ROW_COUNT;
    -- Its members, with their Sales status.
    INSERT INTO public.app_workspace_members(workspace_id, user_id, status)
    SELECT brokers_ws, sm.user_id, sm.status FROM public.app_workspace_members sm
      JOIN public.app_workspace_member_roles smr ON smr.member_id = sm.id AND smr.role_id = r.id
     WHERE sm.workspace_id = sales_ws
    ON CONFLICT (workspace_id, user_id) DO NOTHING;
    INSERT INTO public.app_workspace_member_roles(member_id, role_id)
    SELECT bm.id, twin FROM public.app_workspace_members sm
      JOIN public.app_workspace_member_roles smr ON smr.member_id = sm.id AND smr.role_id = r.id
      JOIN public.app_workspace_members bm ON bm.workspace_id = brokers_ws AND bm.user_id = sm.user_id
     WHERE sm.workspace_id = sales_ws
    ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS moved_members = ROW_COUNT;
    IF r.id = sales_default THEN
      UPDATE public.app_workspaces SET default_role_id = twin WHERE id = brokers_ws;
    END IF;
  END LOOP;

  -- Whoever is invited to or removed from Sales is not active in Brokers either, so the default role
  -- reaches the same people in both.
  INSERT INTO public.app_workspace_members(workspace_id, user_id, status)
  SELECT brokers_ws, sm.user_id, sm.status FROM public.app_workspace_members sm
   WHERE sm.workspace_id = sales_ws AND sm.status <> 'active'
  ON CONFLICT (workspace_id, user_id) DO NOTHING;

  INSERT INTO public.app_access_audit(actor_user_id, workspace_id, action, payload)
  SELECT NULL, brokers_ws, 'workspace_split', jsonb_build_object(
    'from', 'sales', 'note', 'Broker management moved from Sales (migration 20261117800000)',
    'grants', coalesce((SELECT jsonb_agg(jsonb_build_object('role', sr.key, 'role_name', sr.name_en, 'key', rp.permission_key, 'scope', rp.scope) ORDER BY sr.sort, rp.permission_key)
       FROM public.app_workspace_role_permissions rp JOIN public.app_workspace_roles sr ON sr.id = rp.role_id
      WHERE sr.workspace_id = sales_ws AND rp.permission_key IN (SELECT from_key FROM app_private.permission_moves WHERE from_kind = 'sales')), '[]'::jsonb));

  -- The old keys leave the Sales roles and the catalogue; permission_moves answers for them from now on.
  DELETE FROM public.app_workspace_role_permissions rp USING public.app_workspace_roles sr
   WHERE sr.id = rp.role_id AND sr.workspace_id = sales_ws
     AND rp.permission_key IN (SELECT from_key FROM app_private.permission_moves WHERE from_kind = 'sales');
END $mirror$;

-- A replay on a database whose Sales roles were already emptied leaves nothing behind either.
DELETE FROM public.app_workspace_role_permissions
 WHERE permission_key IN (SELECT from_key FROM app_private.permission_moves WHERE from_kind = 'sales');
DELETE FROM public.app_permission_catalog
 WHERE key IN (SELECT from_key FROM app_private.permission_moves WHERE from_kind = 'sales');

-- ---------------------------------------------------------------- the checks follow the move
CREATE OR REPLACE FUNCTION app_private.can(p_kind text, p_key text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT CASE WHEN m.to_key IS NULL THEN app_private.can_in(app_private.workspace_of_kind(p_kind), p_key)
              ELSE app_private.can_in(app_private.workspace_of_kind(m.to_kind), m.to_key) END
    FROM (VALUES (1)) one(x)
    LEFT JOIN app_private.permission_moves m ON m.from_kind = p_kind AND m.from_key = p_key
$$;

CREATE OR REPLACE FUNCTION public.app_user_holds(p_user uuid, p_kind text, p_key text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT app_private.user_scope(app_private.workspace_of_kind(coalesce(m.to_kind, p_kind)), p_user, coalesce(m.to_key, p_key)) <> 'none'
    FROM (VALUES (1)) one(x)
    LEFT JOIN app_private.permission_moves m ON m.from_kind = p_kind AND m.from_key = p_key
$$;
REVOKE ALL ON FUNCTION public.app_user_holds(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_user_holds(uuid, text, text) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

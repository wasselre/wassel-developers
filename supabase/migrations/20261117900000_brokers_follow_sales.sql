-- Brokers roles follow their Sales roles (post-deploy review, 2026-11-17, BW-1 and BW-2).
--
-- 20261117800000 gave each Sales role that held a broker key a twin in the Brokers workspace, with the
-- same members on that day. A salesperson added later got no broker rights unless someone also added them
-- in Brokers. From now on a twin follows its Sales role (app_workspace_roles.follows_role_id):
--   * given the Sales role -> given the twin (and made a member of Brokers, with their Sales status);
--   * the Sales role taken away -> the twin taken away;
--   * removed from, invited to or restored in Sales -> the same status in Brokers.
-- Triggers on the membership tables do it, whichever function changes them, and each change is written to
-- app_access_audit. Only roles linked here follow; a role made in Brokers by hand follows nothing.
-- A twin follows the Sales role with the same key (or, for a role without a key, the same names); the default
-- roles (member) are virtual and are not linked.
-- Also: the twins no longer carry workspace.teams.manage, because a Brokers role's "team" scope means the
-- person's Sales team, and Brokers has no teams of its own.
-- Backward compatible and replayable: a new nullable column, CREATE OR REPLACE, DROP TRIGGER IF EXISTS, and
-- every write guarded by NOT EXISTS or IS NULL.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.app_workspace_roles ADD COLUMN IF NOT EXISTS follows_role_id uuid
  REFERENCES public.app_workspace_roles(id) ON DELETE SET NULL;
COMMENT ON COLUMN public.app_workspace_roles.follows_role_id IS
  'This role''s members are the members of that role (in another workspace): added and removed with it (app_private.role_follow_*).';

-- ---------------------------------------------------------------- follow one way, keep it in step
CREATE OR REPLACE FUNCTION app_private.role_follow_roles() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE src public.app_workspace_members; f record; fm uuid;
BEGIN
  IF pg_trigger_depth() > 2 THEN RETURN NULL; END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT * INTO src FROM public.app_workspace_members WHERE id = NEW.member_id;
    FOR f IN SELECT r.id, r.workspace_id FROM public.app_workspace_roles r WHERE r.follows_role_id = NEW.role_id LOOP
      INSERT INTO public.app_workspace_members(workspace_id, user_id, status)
      VALUES (f.workspace_id, src.user_id, src.status)
      ON CONFLICT (workspace_id, user_id) DO UPDATE SET status = EXCLUDED.status, updated_at = now()
      RETURNING id INTO fm;
      INSERT INTO public.app_workspace_member_roles(member_id, role_id) VALUES (fm, f.id) ON CONFLICT DO NOTHING;
      INSERT INTO public.app_access_audit(actor_user_id, workspace_id, action, payload)
      VALUES (app_private.app_user_id(), f.workspace_id, 'role_follow_add',
        jsonb_build_object('user_id', src.user_id, 'role_id', f.id, 'follows_role_id', NEW.role_id));
    END LOOP;
    RETURN NULL;
  END IF;
  SELECT * INTO src FROM public.app_workspace_members WHERE id = OLD.member_id;
  IF src.id IS NULL THEN
    -- The member row itself is being deleted: its user comes from nowhere else, so look it up through the role.
    RETURN NULL;
  END IF;
  FOR f IN SELECT r.id, r.workspace_id FROM public.app_workspace_roles r WHERE r.follows_role_id = OLD.role_id LOOP
    DELETE FROM public.app_workspace_member_roles mr USING public.app_workspace_members m
     WHERE mr.member_id = m.id AND m.workspace_id = f.workspace_id AND m.user_id = src.user_id AND mr.role_id = f.id;
    IF FOUND THEN
      INSERT INTO public.app_access_audit(actor_user_id, workspace_id, action, payload)
      VALUES (app_private.app_user_id(), f.workspace_id, 'role_follow_remove',
        jsonb_build_object('user_id', src.user_id, 'role_id', f.id, 'follows_role_id', OLD.role_id));
    END IF;
  END LOOP;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION app_private.role_follow_roles() FROM PUBLIC, anon, authenticated;

-- A member row leaving a workspace takes its followed roles with it (the role rows cascade first and
-- cannot see the member any more).
CREATE OR REPLACE FUNCTION app_private.role_follow_members() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE ws uuid;
BEGIN
  IF pg_trigger_depth() > 2 THEN RETURN NULL; END IF;
  FOR ws IN SELECT DISTINCT r.workspace_id FROM public.app_workspace_roles r JOIN public.app_workspace_roles s ON s.id = r.follows_role_id
             WHERE s.workspace_id = coalesce(NEW.workspace_id, OLD.workspace_id) LOOP
    IF TG_OP = 'DELETE' THEN
      DELETE FROM public.app_workspace_member_roles mr USING public.app_workspace_members m, public.app_workspace_roles r
       WHERE mr.member_id = m.id AND m.workspace_id = ws AND m.user_id = OLD.user_id AND r.id = mr.role_id AND r.follows_role_id IS NOT NULL;
    ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
      UPDATE public.app_workspace_members SET status = NEW.status, updated_at = now()
       WHERE workspace_id = ws AND user_id = NEW.user_id AND status IS DISTINCT FROM NEW.status;
      IF FOUND THEN
        INSERT INTO public.app_access_audit(actor_user_id, workspace_id, action, payload)
        VALUES (app_private.app_user_id(), ws, 'role_follow_status', jsonb_build_object('user_id', NEW.user_id, 'status', NEW.status));
      END IF;
    END IF;
  END LOOP;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION app_private.role_follow_members() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS app_role_follow_roles ON public.app_workspace_member_roles;
CREATE TRIGGER app_role_follow_roles AFTER INSERT OR DELETE ON public.app_workspace_member_roles
  FOR EACH ROW EXECUTE FUNCTION app_private.role_follow_roles();
DROP TRIGGER IF EXISTS app_role_follow_members ON public.app_workspace_members;
CREATE TRIGGER app_role_follow_members AFTER UPDATE OF status OR DELETE ON public.app_workspace_members
  FOR EACH ROW EXECUTE FUNCTION app_private.role_follow_members();

-- ---------------------------------------------------------------- link the twins, catch up, drop teams
DO $link$
DECLARE
  sales_ws uuid := (SELECT id FROM public.app_workspaces WHERE kind = 'sales' ORDER BY created_at LIMIT 1);
  brokers_ws uuid := (SELECT id FROM public.app_workspaces WHERE kind = 'brokers' ORDER BY created_at LIMIT 1);
BEGIN
  IF sales_ws IS NULL OR brokers_ws IS NULL THEN RETURN; END IF;
  UPDATE public.app_workspace_roles b SET follows_role_id = s.id
    FROM public.app_workspace_roles s
   WHERE b.workspace_id = brokers_ws AND s.workspace_id = sales_ws AND b.key = s.key
     AND b.key IS NOT NULL AND b.key <> 'member'
     AND b.id IS DISTINCT FROM (SELECT default_role_id FROM public.app_workspaces WHERE id = brokers_ws)
     AND b.follows_role_id IS NULL;
  -- A twin of a Sales role without a key (one a person made) carries that role's names (20261117800000).
  UPDATE public.app_workspace_roles b SET follows_role_id = s.id
    FROM public.app_workspace_roles s
   WHERE b.workspace_id = brokers_ws AND s.workspace_id = sales_ws AND b.key IS NULL AND s.key IS NULL
     AND b.name_en = s.name_en AND b.name_ar = s.name_ar AND b.follows_role_id IS NULL
     AND (SELECT count(*) FROM public.app_workspace_roles s2 WHERE s2.workspace_id = sales_ws AND s2.key IS NULL
           AND s2.name_en = s.name_en AND s2.name_ar = s.name_ar) = 1;
  -- Anyone who gained the Sales role since the split gets the twin now (nobody loses one here).
  INSERT INTO public.app_workspace_members(workspace_id, user_id, status)
  SELECT DISTINCT brokers_ws, sm.user_id, sm.status
    FROM public.app_workspace_roles b
    JOIN public.app_workspace_member_roles smr ON smr.role_id = b.follows_role_id
    JOIN public.app_workspace_members sm ON sm.id = smr.member_id
   WHERE b.workspace_id = brokers_ws
  ON CONFLICT (workspace_id, user_id) DO NOTHING;
  INSERT INTO public.app_workspace_member_roles(member_id, role_id)
  SELECT bm.id, b.id
    FROM public.app_workspace_roles b
    JOIN public.app_workspace_member_roles smr ON smr.role_id = b.follows_role_id
    JOIN public.app_workspace_members sm ON sm.id = smr.member_id
    JOIN public.app_workspace_members bm ON bm.workspace_id = brokers_ws AND bm.user_id = sm.user_id
   WHERE b.workspace_id = brokers_ws
  ON CONFLICT DO NOTHING;
  -- BW-2: Brokers has no teams of its own.
  DELETE FROM public.app_workspace_role_permissions rp USING public.app_workspace_roles b
   WHERE rp.role_id = b.id AND b.workspace_id = brokers_ws AND rp.permission_key = 'workspace.teams.manage';
  -- What the agent's twin is for, when it still carries the Sales description.
  UPDATE public.app_workspace_roles b SET description = 'يسجّل عملاءه لدى الوسطاء'
    FROM public.app_workspace_roles s
   WHERE b.workspace_id = brokers_ws AND b.key = 'agent' AND s.id = b.follows_role_id
     AND b.description IS NOT DISTINCT FROM s.description;
END $link$;

-- ---------------------------------------------------------------- what the settings screens show
-- For a workspace the caller configures: which of its roles another workspace's role follows, and which
-- role in another workspace each of its roles follows.
CREATE OR REPLACE FUNCTION public.app_access_role_links(p_workspace uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NOT app_private.can_configure(p_workspace) THEN RAISE EXCEPTION 'Workspace settings access required' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object(
    'followed_by', coalesce((SELECT jsonb_agg(jsonb_build_object('role_id', s.id, 'follower_id', f.id, 'kind', w.kind,
        'workspace_en', w.name_en, 'workspace_ar', w.name_ar, 'name_en', f.name_en, 'name_ar', f.name_ar) ORDER BY s.sort, f.sort)
      FROM public.app_workspace_roles s JOIN public.app_workspace_roles f ON f.follows_role_id = s.id
      JOIN public.app_workspaces w ON w.id = f.workspace_id WHERE s.workspace_id = p_workspace), '[]'::jsonb),
    'follows', coalesce((SELECT jsonb_agg(jsonb_build_object('role_id', f.id, 'source_id', s.id, 'kind', w.kind,
        'workspace_en', w.name_en, 'workspace_ar', w.name_ar, 'name_en', s.name_en, 'name_ar', s.name_ar) ORDER BY f.sort)
      FROM public.app_workspace_roles f JOIN public.app_workspace_roles s ON s.id = f.follows_role_id
      JOIN public.app_workspaces w ON w.id = s.workspace_id WHERE f.workspace_id = p_workspace), '[]'::jsonb));
END $$;
REVOKE ALL ON FUNCTION public.app_access_role_links(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_access_role_links(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

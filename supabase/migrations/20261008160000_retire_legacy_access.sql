-- Retire the legacy access paths for the areas now on workspaces (phase 5).
-- * System owners are the only administrators: the hard-coded approved profile
--   no longer grants access by itself. Everyone who holds that profile today
--   is recorded as an owner first, and the migration stops if no active owner
--   would remain.
-- * Sales roles are managed in the Sales workspace only. The legacy settings
--   page keeps routing details (availability, projects, daily limit); its role
--   column no longer changes workspace roles.
-- * Sales manager/member checks rely on workspace roles alone.
BEGIN;

INSERT INTO public.app_system_owners(user_id)
SELECT id FROM public.users WHERE profile_id = 'ed8349bc-e083-46cb-9bcb-34727fb7fb78'::uuid AND is_active
ON CONFLICT DO NOTHING;
DO $guard$
BEGIN
  IF EXISTS (SELECT 1 FROM public.users) AND NOT EXISTS (SELECT 1 FROM public.app_system_owners o JOIN public.users u ON u.id = o.user_id WHERE u.is_active) THEN
    RAISE EXCEPTION 'No active system owner: refusing to retire the administrator profile check';
  END IF;
END $guard$;

CREATE OR REPLACE FUNCTION app_private.is_foundation_administrator()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO pg_catalog, public, pg_temp
AS $fn$ SELECT app_private.is_system_owner() $fn$;

-- New legacy rows still start as Agents; existing workspace roles are never
-- rewritten from the legacy column.
CREATE OR REPLACE FUNCTION app_private.sales_agent_sync() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE ws uuid := app_private.workspace_of_kind('sales'); mid uuid; uid uuid;
BEGIN
  uid := CASE WHEN TG_OP = 'DELETE' THEN OLD.user_id ELSE NEW.user_id END;
  IF TG_OP = 'DELETE' THEN
    UPDATE public.app_workspace_members SET status = 'removed', updated_at = now() WHERE workspace_id = ws AND user_id = uid RETURNING id INTO mid;
    DELETE FROM public.app_workspace_member_roles WHERE member_id = mid;
    DELETE FROM public.app_capacity WHERE workspace_id = ws AND user_id = uid AND task_type_id IS NULL;
    RETURN OLD;
  END IF;
  INSERT INTO public.app_workspace_members(workspace_id, user_id, status) VALUES (ws, uid, 'active')
  ON CONFLICT (workspace_id, user_id) DO UPDATE SET status = 'active', updated_at = now() RETURNING id INTO mid;
  IF NOT EXISTS (SELECT 1 FROM public.app_workspace_member_roles WHERE member_id = mid) THEN
    INSERT INTO public.app_workspace_member_roles(member_id, role_id)
    SELECT mid, id FROM public.app_workspace_roles WHERE workspace_id = ws AND key = 'agent';
  END IF;
  DELETE FROM public.app_capacity WHERE workspace_id = ws AND user_id = uid AND task_type_id IS NULL;
  INSERT INTO public.app_capacity(workspace_id, user_id, task_type_id, per_day) VALUES (ws, uid, NULL, NEW.daily_limit);
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION app_private.sales_manager() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,app_private,pg_temp AS $$
 SELECT app_private.is_foundation_administrator() OR app_private.has('sales','workspace.settings.manage') $$;

CREATE OR REPLACE FUNCTION app_private.sales_member() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,app_private,pg_temp AS $$
 SELECT app_private.is_foundation_administrator()
  OR app_private.is_workspace_participant(app_private.workspace_of_kind('sales')) $$;

NOTIFY pgrst, 'reload schema';
COMMIT;

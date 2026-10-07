-- Active, administrator-provisioned members can resolve their own identity
-- and configuration. This grants no business-record, storage, or write access.
BEGIN;
CREATE FUNCTION alkhoyool_private.team_member() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT EXISTS (
  SELECT 1 FROM public.users u JOIN public.profiles p ON p.id=u.profile_id
  WHERE u.auth_uid=auth.uid() AND u.is_active
) $$;
REVOKE ALL ON FUNCTION alkhoyool_private.team_member() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION alkhoyool_private.team_member() TO authenticated, service_role;

CREATE POLICY alk_team_identity ON public.users FOR SELECT TO authenticated
USING (auth_uid=auth.uid() AND is_active);
CREATE POLICY alk_team_own_profile ON public.profiles FOR SELECT TO authenticated
USING (EXISTS (SELECT 1 FROM public.users u WHERE u.auth_uid=auth.uid() AND u.is_active AND u.profile_id=profiles.id));
CREATE POLICY alk_team_roles ON public.roles FOR SELECT TO authenticated USING ((SELECT alkhoyool_private.team_member()));
CREATE POLICY alk_team_models ON public.models FOR SELECT TO authenticated USING ((SELECT alkhoyool_private.team_member()));
CREATE POLICY alk_team_groups ON public.model_groups FOR SELECT TO authenticated USING ((SELECT alkhoyool_private.team_member()));
COMMIT;

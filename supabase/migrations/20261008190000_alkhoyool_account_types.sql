-- Access levels become account types (workspace access model, step 2/3).
-- * Two account types remain: System administrator (the approved profile) and
--   Team member. Pages, record types and WhatsApp visibility follow workspace
--   roles; the retired levels are archived (copies kept) and their people move
--   to Team member.
-- * System administrator and system owners stay in sync both ways: choosing
--   the account type adds or removes the owner, and adding or removing an
--   owner sets the account type. The last active owner can never be removed,
--   deactivated or deleted.
BEGIN;

CREATE SCHEMA IF NOT EXISTS alkhoyool_archive;
REVOKE ALL ON SCHEMA alkhoyool_archive FROM PUBLIC, anon, authenticated;

INSERT INTO public.profiles(id, label_ar, label_en, is_admin, is_system, model_permissions, page_access)
VALUES ('5c0f2a8e-3b1d-4e6a-9f27-1d8c4b7a2e90', 'عضو الفريق', 'Team member', false, true, '[]', '{}')
ON CONFLICT (id) DO UPDATE SET is_admin = false, is_system = true;
UPDATE public.profiles SET label_ar = 'مدير النظام', label_en = 'System administrator', is_system = true
 WHERE id = 'ed8349bc-e083-46cb-9bcb-34727fb7fb78';

CREATE TABLE alkhoyool_archive.retired_profiles AS
  SELECT p.*, now() AS archived_at FROM public.profiles p
   WHERE p.id NOT IN ('ed8349bc-e083-46cb-9bcb-34727fb7fb78', '5c0f2a8e-3b1d-4e6a-9f27-1d8c4b7a2e90');
CREATE TABLE alkhoyool_archive.retired_profile_assignments AS
  SELECT u.id AS user_id, u.profile_id, now() AS archived_at FROM public.users u
   WHERE u.profile_id IS NULL OR u.profile_id NOT IN ('ed8349bc-e083-46cb-9bcb-34727fb7fb78', '5c0f2a8e-3b1d-4e6a-9f27-1d8c4b7a2e90');
UPDATE public.users SET profile_id = '5c0f2a8e-3b1d-4e6a-9f27-1d8c4b7a2e90'
 WHERE profile_id IS NULL OR profile_id NOT IN ('ed8349bc-e083-46cb-9bcb-34727fb7fb78', '5c0f2a8e-3b1d-4e6a-9f27-1d8c4b7a2e90');
DELETE FROM public.profiles WHERE id NOT IN ('ed8349bc-e083-46cb-9bcb-34727fb7fb78', '5c0f2a8e-3b1d-4e6a-9f27-1d8c4b7a2e90');

-- Owners and the System administrator account type agree before syncing.
INSERT INTO public.alk_system_owners(user_id)
SELECT id FROM public.users WHERE profile_id = 'ed8349bc-e083-46cb-9bcb-34727fb7fb78' AND is_active ON CONFLICT DO NOTHING;
UPDATE public.users SET profile_id = 'ed8349bc-e083-46cb-9bcb-34727fb7fb78'
 WHERE id IN (SELECT user_id FROM public.alk_system_owners) AND profile_id IS DISTINCT FROM 'ed8349bc-e083-46cb-9bcb-34727fb7fb78';

CREATE FUNCTION alkhoyool_private.require_active_owner() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.alk_system_owners o JOIN public.users u ON u.id = o.user_id WHERE u.is_active) THEN
    RAISE EXCEPTION 'The last system owner cannot be removed' USING ERRCODE = '42501';
  END IF;
END $$;

-- Account type → owners.
CREATE FUNCTION alkhoyool_private.users_owner_sync() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN PERFORM alkhoyool_private.require_active_owner(); RETURN OLD; END IF;
  IF pg_trigger_depth() > 1 THEN RETURN NEW; END IF;
  IF NEW.profile_id = 'ed8349bc-e083-46cb-9bcb-34727fb7fb78' AND NEW.is_active THEN
    INSERT INTO public.alk_system_owners(user_id) VALUES (NEW.id) ON CONFLICT DO NOTHING;
  ELSE
    DELETE FROM public.alk_system_owners WHERE user_id = NEW.id;
  END IF;
  PERFORM alkhoyool_private.require_active_owner();
  RETURN NEW;
END $$;
CREATE TRIGGER alk_users_owner_sync AFTER INSERT OR UPDATE OF profile_id, is_active ON public.users
  FOR EACH ROW EXECUTE FUNCTION alkhoyool_private.users_owner_sync();
CREATE TRIGGER alk_users_owner_guard AFTER DELETE ON public.users
  FOR EACH ROW EXECUTE FUNCTION alkhoyool_private.users_owner_sync();

-- Owners → account type (alk_access_save owner_add / owner_remove).
CREATE FUNCTION alkhoyool_private.owners_profile_sync() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF pg_trigger_depth() > 1 THEN RETURN NULL; END IF;
  IF TG_OP = 'INSERT' THEN
    UPDATE public.users SET profile_id = 'ed8349bc-e083-46cb-9bcb-34727fb7fb78'
     WHERE id = NEW.user_id AND profile_id IS DISTINCT FROM 'ed8349bc-e083-46cb-9bcb-34727fb7fb78';
  ELSE
    UPDATE public.users SET profile_id = '5c0f2a8e-3b1d-4e6a-9f27-1d8c4b7a2e90'
     WHERE id = OLD.user_id AND profile_id = 'ed8349bc-e083-46cb-9bcb-34727fb7fb78';
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER alk_owners_profile_sync AFTER INSERT OR DELETE ON public.alk_system_owners
  FOR EACH ROW EXECUTE FUNCTION alkhoyool_private.owners_profile_sync();

REVOKE ALL ON FUNCTION alkhoyool_private.users_owner_sync(), alkhoyool_private.owners_profile_sync() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION alkhoyool_private.require_active_owner() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION alkhoyool_private.require_active_owner() TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

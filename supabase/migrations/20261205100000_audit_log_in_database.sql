-- The audit log is written by the database, not by the browser (head's decision A, W3-AUDIT-LOG-PROPOSAL.md).
--
-- Until now the browser wrote its own audit row after each team change (writeAuditLog in src/stores/appStore.ts).
-- Since 20261005163030_administrator_access.sql parked audit_log_admin_insert on service_role, only system owners
-- could insert, so changes by people holding technical / users.manage were never recorded (403, ignored). The row's
-- actor, before and after were also whatever the browser sent, and owners could change or delete rows.
--
-- Now:
-- * AFTER INSERT/UPDATE/DELETE triggers on public.users, public.profiles and public.roles write one row each, from
--   the database's own OLD and NEW. They are named zz_ so they fire after every other AFTER trigger, and AFTER
--   triggers fire only once the BEFORE guards (aa_app_users_write_guard) have let the change through. A refused
--   change records nothing: its row goes with the failed statement.
-- * The actor is auth.uid(), its email read from auth.users. A change without a signed-in person (a script, a job,
--   a service_role call such as the invite function binding a sign-in) is recorded with actor "system".
-- * An update that changes nothing but updated_at writes no row. is_active going true -> false or false -> true on a
--   user is recorded as deactivated / activated, as the browser did.
-- * audit_log is append-only: UPDATE, DELETE and TRUNCATE are refused by trigger for everyone, owners included, and
--   the client roles lose their write privileges, so the triggers are the only way in. Reading is unchanged.
-- * Existing rows are not touched.
BEGIN;

CREATE FUNCTION app_private.audit_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  kind constant text := TG_ARGV[0];
  before_row jsonb := CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) END;
  after_row jsonb := CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) END;
  subject jsonb := coalesce(after_row, before_row);
  actor uuid := auth.uid();
  verb text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    verb := 'created';
  ELSIF TG_OP = 'DELETE' THEN
    verb := 'deleted';
  ELSE
    IF (before_row - 'updated_at') = (after_row - 'updated_at') THEN RETURN NULL; END IF;
    verb := CASE
      WHEN kind = 'user' AND before_row->'is_active' = 'true'::jsonb AND after_row->'is_active' = 'false'::jsonb THEN 'deactivated'
      WHEN kind = 'user' AND before_row->'is_active' = 'false'::jsonb AND after_row->'is_active' = 'true'::jsonb THEN 'activated'
      ELSE 'updated' END;
  END IF;
  INSERT INTO public.audit_log(actor_auth_uid, actor_email, entity_type, entity_id, entity_label, action, before, after)
  VALUES (actor,
          CASE WHEN actor IS NULL THEN 'system' ELSE (SELECT u.email FROM auth.users u WHERE u.id = actor) END,
          kind, subject->>'id',
          CASE WHEN kind = 'user' THEN subject->>'email' ELSE coalesce(nullif(subject->>'label_en', ''), subject->>'label_ar') END,
          verb, before_row, after_row);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION app_private.audit_write() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER zz_app_audit AFTER INSERT OR UPDATE OR DELETE ON public.users
  FOR EACH ROW EXECUTE FUNCTION app_private.audit_write('user');
CREATE TRIGGER zz_app_audit AFTER INSERT OR UPDATE OR DELETE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION app_private.audit_write('profile');
CREATE TRIGGER zz_app_audit AFTER INSERT OR UPDATE OR DELETE ON public.roles
  FOR EACH ROW EXECUTE FUNCTION app_private.audit_write('role');

CREATE FUNCTION app_private.audit_log_append_only() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'audit_log_append_only: an audit row cannot be changed or removed' USING ERRCODE = '42501';
END $$;
REVOKE ALL ON FUNCTION app_private.audit_log_append_only() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER audit_log_append_only BEFORE UPDATE OR DELETE ON public.audit_log
  FOR EACH ROW EXECUTE FUNCTION app_private.audit_log_append_only();
CREATE TRIGGER audit_log_append_only_truncate BEFORE TRUNCATE ON public.audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION app_private.audit_log_append_only();

-- No client write path: the triggers above write as the function's owner.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.audit_log FROM PUBLIC, anon, authenticated, service_role;

COMMIT;

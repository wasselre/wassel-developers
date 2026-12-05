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
-- * A row keeps as little personal data as it can. An update keeps the id and only the columns that changed
--   (updated_at left out); an update that changes nothing but updated_at writes no row. Created and deleted keep the
--   opaque ids and flags (id, profile_id, is_active, auth_uid); the label (a user's email, a profile's or role's
--   name) says which. is_active going
--   true -> false or false -> true on a user is recorded as deactivated / activated, as the browser did.
-- * audit_log is append-only for every role that uses it. Its trigger refuses UPDATE, DELETE and TRUNCATE whoever
--   runs them, owners and the table owner included, with one exception: app_private.audit_redact(), below. The client
--   roles keep only SELECT, so the triggers are the only way in.
--   This guards against the app, keys and mistakes, not against the database's own administrators: the table owner
--   (postgres) or a superuser can still switch the trigger off (ALTER TABLE ... DISABLE TRIGGER) or skip it with
--   session_replication_role = replica. Doing that is maintenance and needs the head's yes; see "Maintenance on
--   audit_log" in docs/fleet/releases.md.
-- * Redaction (a person's right to have their data removed, PDPL): app_private.audit_redact(entity_type, entity_id),
--   run last (after the person and their login are deleted) by the table owner or a fleet script only, blanks the
--   label, before and after of that entity's rows, and the actor email on rows where that person was the actor. It
--   can only blank (set to null), never write new content, and it records one 'redacted' row.
-- * Defence in depth: the old insert policy goes, the owners' policy reads only, and the client roles lose every
--   privilege on the table and its sequence except SELECT for signed-in people (row security still decides which).
-- * Existing rows are not touched.
BEGIN;

CREATE FUNCTION app_private.audit_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  kind constant text := TG_ARGV[0];
  old_row jsonb := CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) END;
  new_row jsonb := CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) END;
  subject jsonb := coalesce(new_row, old_row);
  changed text[];
  before_row jsonb;
  after_row jsonb;
  actor uuid := auth.uid();
  verb text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    SELECT coalesce(array_agg(n.key), '{}') INTO changed
      FROM jsonb_each(new_row) n
     WHERE n.key <> 'updated_at' AND n.value IS DISTINCT FROM old_row -> n.key;
    IF cardinality(changed) = 0 THEN RETURN NULL; END IF;
    changed := array_append(changed, 'id');
    SELECT jsonb_object_agg(k, old_row -> k), jsonb_object_agg(k, new_row -> k) INTO before_row, after_row
      FROM unnest(changed) k;
    verb := CASE
      WHEN kind = 'user' AND old_row -> 'is_active' = 'true'::jsonb AND new_row -> 'is_active' = 'false'::jsonb THEN 'deactivated'
      WHEN kind = 'user' AND old_row -> 'is_active' = 'false'::jsonb AND new_row -> 'is_active' = 'true'::jsonb THEN 'activated'
      ELSE 'updated' END;
  ELSE
    SELECT jsonb_object_agg(k, subject -> k) INTO before_row
      FROM unnest(ARRAY['id', 'profile_id', 'is_active', 'auth_uid']) k WHERE subject ? k;
    IF TG_OP = 'INSERT' THEN
      after_row := before_row; before_row := NULL; verb := 'created';
    ELSE
      verb := 'deleted';
    END IF;
  END IF;
  INSERT INTO public.audit_log(actor_auth_uid, actor_email, entity_type, entity_id, entity_label, action, before, after)
  VALUES (actor,
          CASE WHEN actor IS NULL THEN 'system' ELSE (SELECT u.email FROM auth.users u WHERE u.id = actor) END,
          kind, subject ->> 'id',
          CASE WHEN kind = 'user' THEN subject ->> 'email' ELSE coalesce(nullif(subject ->> 'label_en', ''), subject ->> 'label_ar') END,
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

-- Refuses every UPDATE, DELETE and TRUNCATE, except an UPDATE made while audit_redact() has its transaction-local
-- flag on ('<entity_type>:<entity_id>'), and then only one that keeps id, actor_auth_uid, entity_type, entity_id,
-- action and at, and only sets to null:
--   * on that entity's rows: entity_label, actor_email, and values inside before and after (every key stays, with its
--     value or null; no new keys or values), or before / after as a whole;
--   * on any other row: actor_email.
CREATE FUNCTION app_private.audit_log_append_only() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  target constant text := coalesce(current_setting('app.audit_redact', true), '');
  that_entity boolean;
  ok boolean := false;
BEGIN
  IF TG_OP = 'UPDATE' AND target <> ''
     AND NEW.id = OLD.id AND NEW.actor_auth_uid IS NOT DISTINCT FROM OLD.actor_auth_uid
     AND NEW.entity_type = OLD.entity_type AND NEW.entity_id = OLD.entity_id
     AND NEW.action = OLD.action AND NEW.at = OLD.at
     AND (NEW.actor_email IS NULL OR NEW.actor_email = OLD.actor_email) THEN
    that_entity := OLD.entity_type || ':' || OLD.entity_id = target;
    IF NOT that_entity THEN
      -- Another entity's row: only the actor email may go.
      ok := NEW.entity_label IS NOT DISTINCT FROM OLD.entity_label
            AND NEW.before IS NOT DISTINCT FROM OLD.before AND NEW.after IS NOT DISTINCT FROM OLD.after;
    ELSE
      -- That entity's row: the label may go, and values inside before and after may become null; nothing new.
      ok := (NEW.entity_label IS NULL OR NEW.entity_label = OLD.entity_label)
        AND (NEW.before IS NULL OR NEW.before = OLD.before
             OR (jsonb_typeof(NEW.before) = 'object' AND jsonb_typeof(OLD.before) = 'object'
                 AND NOT EXISTS (SELECT 1 FROM jsonb_each(NEW.before) e
                                  WHERE NOT (OLD.before ? e.key) OR (e.value <> 'null'::jsonb AND e.value <> (OLD.before -> e.key)))
                 AND NOT EXISTS (SELECT 1 FROM jsonb_object_keys(OLD.before) k WHERE NOT (NEW.before ? k))))
        AND (NEW.after IS NULL OR NEW.after = OLD.after
             OR (jsonb_typeof(NEW.after) = 'object' AND jsonb_typeof(OLD.after) = 'object'
                 AND NOT EXISTS (SELECT 1 FROM jsonb_each(NEW.after) e
                                  WHERE NOT (OLD.after ? e.key) OR (e.value <> 'null'::jsonb AND e.value <> (OLD.after -> e.key)))
                 AND NOT EXISTS (SELECT 1 FROM jsonb_object_keys(OLD.after) k WHERE NOT (NEW.after ? k))));
    END IF;
  END IF;
  IF ok THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'audit_log_append_only: an audit row cannot be changed or removed' USING ERRCODE = '42501';
END $$;
REVOKE ALL ON FUNCTION app_private.audit_log_append_only() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER audit_log_append_only BEFORE UPDATE OR DELETE ON public.audit_log
  FOR EACH ROW EXECUTE FUNCTION app_private.audit_log_append_only();
CREATE TRIGGER audit_log_append_only_truncate BEFORE TRUNCATE ON public.audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION app_private.audit_log_append_only();

-- Redaction for a person's (or a profile's or role's) data, PDPL. Run LAST, by the table owner or a fleet script
-- (node scripts/db.mjs --write --step ...), never by the app: EXECUTE is closed to every client role.
--   1. delete the person (public.users) and their login; 2. SELECT app_private.audit_redact('user', '<users.id>');
-- It refuses while the users (or profiles, roles) row still exists, because the delete or any later change would
-- write the data back; it refuses an id that is not a uuid, and an id the log knows nothing about.
-- On that entity's rows it sets entity_label to null and every value in before and after to null, except the opaque
-- ids and flags (id, profile_id, is_active, auth_uid). For a user it also sets actor_email to null on the rows where
-- that person was the actor, found by the auth ids and emails the log holds for them (emails compared without case).
-- It returns the number of rows changed and records one 'redacted' row. DELETE and TRUNCATE stay refused.
CREATE FUNCTION app_private.audit_redact(p_entity_type text, p_entity_id text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  kept constant text[] := ARRAY['id', 'profile_id', 'is_active', 'auth_uid'];
  target_id text;
  still_there boolean;
  auth_ids uuid[];
  emails text[];
  entity_rows integer;
  actor_rows integer := 0;
BEGIN
  IF p_entity_type IS NULL OR p_entity_type NOT IN ('user', 'profile', 'role') OR p_entity_id IS NULL
     OR p_entity_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'audit_redact: give an entity type (user, profile or role) and its id (a uuid)' USING ERRCODE = '22023';
  END IF;
  target_id := lower(p_entity_id);
  still_there := CASE p_entity_type
    WHEN 'user' THEN EXISTS (SELECT 1 FROM public.users u WHERE u.id::text = target_id)
    WHEN 'profile' THEN EXISTS (SELECT 1 FROM public.profiles p WHERE p.id::text = target_id)
    ELSE EXISTS (SELECT 1 FROM public.roles r WHERE r.id::text = target_id) END;
  IF still_there THEN
    RAISE EXCEPTION 'audit_redact: the % still exists; delete it (and a person''s login) first, then redact', p_entity_type
      USING ERRCODE = '55000';
  END IF;
  IF p_entity_type = 'user' THEN
    SELECT array_agg(DISTINCT lower(x)) FILTER (WHERE x IS NOT NULL AND x <> '') INTO emails FROM (
      SELECT a.entity_label AS x FROM public.audit_log a WHERE a.entity_type = 'user' AND a.entity_id = target_id
      UNION SELECT a.before ->> 'email' FROM public.audit_log a WHERE a.entity_type = 'user' AND a.entity_id = target_id AND jsonb_typeof(a.before) = 'object'
      UNION SELECT a.after ->> 'email' FROM public.audit_log a WHERE a.entity_type = 'user' AND a.entity_id = target_id AND jsonb_typeof(a.after) = 'object') s;
    SELECT array_agg(DISTINCT x::uuid) FILTER (WHERE x ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') INTO auth_ids FROM (
      SELECT a.before ->> 'auth_uid' AS x FROM public.audit_log a WHERE a.entity_type = 'user' AND a.entity_id = target_id AND jsonb_typeof(a.before) = 'object'
      UNION SELECT a.after ->> 'auth_uid' FROM public.audit_log a WHERE a.entity_type = 'user' AND a.entity_id = target_id AND jsonb_typeof(a.after) = 'object') s;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.audit_log a WHERE a.entity_type = p_entity_type AND a.entity_id = target_id)
     AND NOT EXISTS (SELECT 1 FROM public.audit_log a WHERE a.actor_auth_uid = ANY (coalesce(auth_ids, '{}'))
                       OR lower(a.actor_email) = ANY (coalesce(emails, '{}'))) THEN
    RAISE EXCEPTION 'audit_redact: the log has nothing for this %', p_entity_type USING ERRCODE = 'P0002';
  END IF;

  PERFORM set_config('app.audit_redact', p_entity_type || ':' || target_id, true);
  UPDATE public.audit_log a SET
    entity_label = NULL,
    before = CASE WHEN jsonb_typeof(a.before) = 'object' THEN (SELECT coalesce(jsonb_object_agg(e.key,
               CASE WHEN e.key = ANY (kept) THEN e.value ELSE 'null'::jsonb END), '{}'::jsonb) FROM jsonb_each(a.before) e) END,
    after = CASE WHEN jsonb_typeof(a.after) = 'object' THEN (SELECT coalesce(jsonb_object_agg(e.key,
               CASE WHEN e.key = ANY (kept) THEN e.value ELSE 'null'::jsonb END), '{}'::jsonb) FROM jsonb_each(a.after) e) END
  WHERE a.entity_type = p_entity_type AND a.entity_id = target_id AND a.action <> 'redacted';
  GET DIAGNOSTICS entity_rows = ROW_COUNT;
  IF p_entity_type = 'user' AND (auth_ids IS NOT NULL OR emails IS NOT NULL) THEN
    UPDATE public.audit_log a SET actor_email = NULL
     WHERE a.actor_email IS NOT NULL AND a.actor_email <> 'system'
       AND (a.actor_auth_uid = ANY (coalesce(auth_ids, '{}')) OR lower(a.actor_email) = ANY (coalesce(emails, '{}')));
    GET DIAGNOSTICS actor_rows = ROW_COUNT;
  END IF;
  PERFORM set_config('app.audit_redact', '', true);

  INSERT INTO public.audit_log(actor_auth_uid, actor_email, entity_type, entity_id, entity_label, action, before, after)
  VALUES (actor,
          CASE WHEN actor IS NULL THEN 'system' ELSE (SELECT u.email FROM auth.users u WHERE u.id = actor) END,
          p_entity_type, target_id, NULL, 'redacted', NULL,
          jsonb_build_object('rows', entity_rows, 'actor_rows', actor_rows));
  RETURN entity_rows + actor_rows;
END $$;
REVOKE ALL ON FUNCTION app_private.audit_redact(text, text) FROM PUBLIC, anon, authenticated, service_role;

-- Defence in depth: nothing but the triggers and audit_redact() writes; signed-in people only read, as row security
-- allows (owners, and technical / audit.view holders).
DROP POLICY audit_log_admin_insert ON public.audit_log;
DROP POLICY app_foundation_administrator ON public.audit_log;
CREATE POLICY app_foundation_administrator ON public.audit_log FOR SELECT TO authenticated
  USING ((SELECT app_private.is_foundation_administrator()));
REVOKE ALL ON public.audit_log FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.audit_log TO authenticated;
REVOKE ALL ON SEQUENCE public.audit_log_id_seq FROM PUBLIC, anon, authenticated, service_role;

COMMIT;

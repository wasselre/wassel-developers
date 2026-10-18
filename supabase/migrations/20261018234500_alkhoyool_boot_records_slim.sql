-- Lighter login reads (owner, 2026-10-18: "super slow on phone").
--
-- Every login downloads every record the person may see. Three keys inside
-- record data are written and read only by the server, and were almost a
-- third of that download: source_import (import provenance on clients, tasks,
-- visits and appointments, 6.9 MB), source_import_hash (client options,
-- 0.8 MB) and maqsam_payload (the raw Maqsam call, 2.6 MB). No browser code
-- reads them, and none of them is a field of any model, so no screen shows
-- them. (maqsam_segments, also large, is a phone_calls field and stays.)
--
-- records_boot is records with those three keys left out. The app's login and
-- bulk loads read it; opening one record, realtime and the catch-up sweep
-- still return full rows. security_invoker: the caller's own row security
-- applies, exactly as for records and unified_records. Frozen models live in
-- their own tables and keep loading full rows from unified_records.
--
-- A browser save sends the whole data object, so a record loaded from
-- records_boot comes back without those keys. The trigger keeps the stored
-- value whenever an update leaves one of them out; the dashboards and the
-- client timeline depend on source_import being there. It runs before every
-- other BEFORE UPDATE trigger on records (they fire in name order), so they
-- all see the kept keys. A value that is sent, including null, is written as
-- sent. A deliberate server cleanup can remove the keys after
-- SET LOCAL alkhoyool.drop_server_keys = 'on'.
--
-- Tests: scripts/test-boot-records-database.mjs (local),
-- scripts/verify-boot-records.sql (live, rolled back).
BEGIN;
-- Creating the trigger briefly locks records against writes; give up rather
-- than queue every save behind a long transaction.
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION alkhoyool_private.keep_server_keys() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  k text;
  kept jsonb := '{}';
BEGIN
  IF current_setting('alkhoyool.drop_server_keys', true) = 'on'
     OR jsonb_typeof(OLD.data) IS DISTINCT FROM 'object'
     OR jsonb_typeof(NEW.data) IS DISTINCT FROM 'object' THEN
    RETURN NEW;
  END IF;
  FOREACH k IN ARRAY ARRAY['source_import', 'source_import_hash', 'maqsam_payload'] LOOP
    IF OLD.data ? k AND NOT NEW.data ? k THEN
      kept := kept || jsonb_build_object(k, OLD.data -> k);
    END IF;
  END LOOP;
  IF kept <> '{}' THEN
    NEW.data := NEW.data || kept;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION alkhoyool_private.keep_server_keys() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER a0_alk_keep_server_keys BEFORE UPDATE OF data ON public.records
FOR EACH ROW EXECUTE FUNCTION alkhoyool_private.keep_server_keys();

CREATE VIEW public.records_boot WITH (security_invoker = true) AS
SELECT r.id, r.model_id,
       r.data - '{source_import,source_import_hash,maqsam_payload}'::text[] AS data,
       r.created_by_user_id, r.created_at, r.updated_at, r.version
  FROM public.records r;
REVOKE ALL ON public.records_boot FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.records_boot TO authenticated, service_role;
COMMENT ON VIEW public.records_boot IS
  'records without the server-only keys source_import, source_import_hash and maqsam_payload, for the app''s login and bulk loads. Saves keep those keys (trigger a0_alk_keep_server_keys).';

COMMIT;

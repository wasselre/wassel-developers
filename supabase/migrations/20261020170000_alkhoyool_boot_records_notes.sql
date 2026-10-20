-- Lighter first opens (owner, 2026-10-20: "fix" — the first open on a device
-- with no copy of the records took 4.7–6.1 s, the owner's link carrying about
-- 1 MB/s of compressed JSON).
--
-- records_boot (migration 20261018234500) also leaves out three display-only
-- keys that were a third of the compressed login read:
--   clients.notes                    9.1 MB of 18.5 (1.1 of 1.9 MB compressed)
--   phone_calls.maqsam_segments      1.2 MB } 2.2 of 4.3 MB
--   phone_calls.transcription_text   1.0 MB } (0.4 of 0.7 MB compressed)
-- Unlike the server-only keys the app shows them, so the browser reads them
-- from `records` when they are needed (src/lib/recordHydration.ts): one row
-- when a client or a call opens, a whole model before a search, sort or
-- export that needs them. The device record cache keeps the same slim rows
-- (record_cache_* read records_boot).
--
-- A save sends the whole data object, so a row loaded from records_boot comes
-- back without those keys. The carry-forward trigger keeps the stored value of
-- each of them when an update leaves it out, as it does for the server-only
-- keys. Clients' notes also only ever gain entries now: an update that sends
-- notes keeps every stored entry (by entry id, the written copy of an entry
-- with the same id winning) and adds the written entries the stored list does
-- not have. No screen removes a note (NotesField only appends), so a writer
-- whose copy of the client was slim or stale — a tab still running an older
-- app version among them — can add a note but can never drop one. A
-- deliberate server cleanup still can, after
-- SET LOCAL alkhoyool.drop_server_keys = 'on'.
--
-- The trigger function becomes SECURITY DEFINER so it always sees the model
-- (models has row security); it only reads models and rewrites NEW.
--
-- Tests: scripts/test-boot-records-database.mjs (local),
-- scripts/verify-boot-records.sql (live, rolled back).
BEGIN;
-- Replacing the trigger function and the view briefly locks records against
-- writes; give up rather than queue every save behind a long transaction.
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION alkhoyool_private.notes_union(p_stored jsonb, p_written jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$
  SELECT CASE
    WHEN jsonb_typeof(p_stored) IS DISTINCT FROM 'array' THEN p_written
    WHEN jsonb_typeof(p_written) IS DISTINCT FROM 'array' THEN p_stored
    ELSE (
      SELECT coalesce(jsonb_agg(u.e ORDER BY u.ord), '[]'::jsonb)
        FROM (
          -- Every stored entry, in its order; the written copy of the same id wins.
          SELECT coalesce((
                   SELECT w.e FROM jsonb_array_elements(p_written) WITH ORDINALITY w(e, i)
                    WHERE jsonb_typeof(s.e) = 'object' AND s.e ? 'id'
                      AND jsonb_typeof(w.e) = 'object' AND w.e ->> 'id' = s.e ->> 'id'
                    ORDER BY w.i LIMIT 1), s.e) AS e,
                 s.i AS ord
            FROM jsonb_array_elements(p_stored) WITH ORDINALITY s(e, i)
          UNION ALL
          -- Then the written entries the stored list does not have.
          SELECT w.e, jsonb_array_length(p_stored) + w.i
            FROM jsonb_array_elements(p_written) WITH ORDINALITY w(e, i)
           WHERE NOT EXISTS (
             SELECT 1 FROM jsonb_array_elements(p_stored) s(e)
              WHERE s.e = w.e
                 OR (jsonb_typeof(w.e) = 'object' AND w.e ? 'id'
                     AND jsonb_typeof(s.e) = 'object' AND s.e ->> 'id' = w.e ->> 'id'))
        ) u)
  END
$$;
REVOKE ALL ON FUNCTION alkhoyool_private.notes_union(jsonb, jsonb) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION alkhoyool_private.keep_server_keys() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  k text;
  kept jsonb := '{}';
  keys text[] := ARRAY['source_import', 'source_import_hash', 'maqsam_payload'];
  model_name text;
BEGIN
  IF current_setting('alkhoyool.drop_server_keys', true) = 'on'
     OR jsonb_typeof(OLD.data) IS DISTINCT FROM 'object'
     OR jsonb_typeof(NEW.data) IS DISTINCT FROM 'object' THEN
    RETURN NEW;
  END IF;
  SELECT m.name INTO model_name FROM public.models m WHERE m.id = NEW.model_id;
  -- The keys records_boot leaves out for this model (keep in sync with the view).
  IF model_name = 'clients' THEN
    keys := keys || ARRAY['notes'];
  ELSIF model_name = 'phone_calls' THEN
    keys := keys || ARRAY['maqsam_segments', 'transcription_text'];
  END IF;
  FOREACH k IN ARRAY keys LOOP
    IF OLD.data ? k AND NOT NEW.data ? k THEN
      kept := kept || jsonb_build_object(k, OLD.data -> k);
    END IF;
  END LOOP;
  IF kept <> '{}' THEN
    NEW.data := NEW.data || kept;
  END IF;
  -- Clients' notes only gain entries.
  IF model_name = 'clients' AND NEW.data ? 'notes'
     AND jsonb_typeof(OLD.data -> 'notes') = 'array'
     AND NEW.data -> 'notes' IS DISTINCT FROM OLD.data -> 'notes' THEN
    NEW.data := jsonb_set(NEW.data, '{notes}', alkhoyool_private.notes_union(OLD.data -> 'notes', NEW.data -> 'notes'));
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION alkhoyool_private.keep_server_keys() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE VIEW public.records_boot WITH (security_invoker = true) AS
SELECT r.id, r.model_id,
       r.data - CASE r.model_id
                  WHEN (SELECT m.id FROM public.models m WHERE m.name = 'clients')
                    THEN '{source_import,source_import_hash,maqsam_payload,notes}'::text[]
                  WHEN (SELECT m.id FROM public.models m WHERE m.name = 'phone_calls')
                    THEN '{source_import,source_import_hash,maqsam_payload,maqsam_segments,transcription_text}'::text[]
                  ELSE '{source_import,source_import_hash,maqsam_payload}'::text[]
                END AS data,
       r.created_by_user_id, r.created_at, r.updated_at, r.version
  FROM public.records r;
REVOKE ALL ON public.records_boot FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.records_boot TO authenticated, service_role;
COMMENT ON VIEW public.records_boot IS
  'records for the app''s login and bulk loads, without the server-only keys source_import, source_import_hash and maqsam_payload and the display-only keys clients.notes, phone_calls.maqsam_segments and phone_calls.transcription_text (read per record from records). Saves keep those keys; clients'' notes only gain entries (trigger a0_alk_keep_server_keys).';

-- Proof it landed as intended (counts only).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.records'::regclass
                  AND tgname = 'a0_alk_keep_server_keys' AND tgenabled = 'O') THEN
    RAISE EXCEPTION 'a0_alk_keep_server_keys is missing or disabled';
  END IF;
  IF NOT (SELECT p.prosecdef FROM pg_proc p WHERE p.oid = 'alkhoyool_private.keep_server_keys()'::regprocedure) THEN
    RAISE EXCEPTION 'keep_server_keys must be SECURITY DEFINER';
  END IF;
  IF EXISTS (SELECT 1 FROM public.records_boot b JOIN public.models m ON m.id = b.model_id
              WHERE (m.name = 'clients' AND b.data ? 'notes')
                 OR (m.name = 'phone_calls' AND b.data ?| ARRAY['maqsam_segments', 'transcription_text'])
                 OR b.data ?| ARRAY['source_import', 'source_import_hash', 'maqsam_payload']) THEN
    RAISE EXCEPTION 'records_boot still returns a key it should leave out';
  END IF;
  IF alkhoyool_private.notes_union('[{"id":"a","text":"1"}]', '[{"id":"b","text":"2"}]')
       <> '[{"id":"a","text":"1"},{"id":"b","text":"2"}]'::jsonb
     OR alkhoyool_private.notes_union('[{"id":"a","text":"1"}]', '[]') <> '[{"id":"a","text":"1"}]'::jsonb
     OR alkhoyool_private.notes_union('[{"id":"a","text":"1"}]', 'null') <> '[{"id":"a","text":"1"}]'::jsonb
     OR alkhoyool_private.notes_union('[{"id":"a","text":"1"},{"id":"b","text":"2"}]', '[{"id":"b","text":"2"},{"id":"a","text":"1"}]')
       <> '[{"id":"a","text":"1"},{"id":"b","text":"2"}]'::jsonb THEN
    RAISE EXCEPTION 'notes_union does not keep every stored entry';
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';

COMMIT;

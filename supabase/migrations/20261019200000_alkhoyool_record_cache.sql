-- Device record cache (owner, 2026-10-19: "both apps are slow on phones").
--
-- Every login and reload downloads every record the person may see again:
-- about 29k rows / 30 MB of JSON for an administrator, ~28k rows for a sales
-- participant. The browser now keeps those rows in IndexedDB
-- (src/lib/recordCache/), paints from them, and asks the server only for what
-- changed. These functions are that conversation:
--
--   record_cache_clock()
--       The database's own now(): a full load is complete as of the moment
--       it started, in the database's clock (a phone's clock can be off).
--   record_cache_delta(model_ids, after_ts, after_id, limit)
--       One keyset page (at most 1,000) of the caller's visible rows whose
--       (updated_at, id) is after the cursor, oldest first.
--   record_cache_digest(model_ids)
--       Per model: visible row count and sum(version). Every UPDATE moves
--       `version` (records_bump_version / frozen_bump_version, or the writer's
--       own version = version + 1) and `updated_at` (update_updated_at_column),
--       so equal (count, sum) after a delta means the device holds exactly the
--       rows the caller may see, at their current versions. A mismatch is how
--       the browser notices deleted records, records that left the caller's
--       scope (a client handed to another rep) and anything a cursor missed.
--   record_cache_ids(model_id)
--       [[id, version], ...] of the caller's visible rows of ONE model, as one
--       jsonb value. Called only for a model whose digest disagreed.
--   record_cache_rows(model_id, ids)
--       Up to 1,000 visible rows by id (POST body: no URL-length limit).
--
-- Rows come exactly as the login read returns them: ordinary models from
-- records_boot (records without the server-only keys source_import,
-- source_import_hash and maqsam_payload, migration 20261018234500), frozen
-- models from unified_records. All five functions are SECURITY INVOKER, so
-- the caller's own row security decides every row, as for the login read;
-- nothing here can return a row the caller could not already read. The
-- browser calls them on the primary database, never the Frankfurt replica
-- (src/lib/supabaseReadRouting.ts, PRIMARY_READ_RPCS): a replica about half
-- a second behind would report false mismatches and repair rows backwards.
--
-- Measured as real users before writing this (2026-10-19, rolled back): the
-- digest over every visible row takes 19 ms for the system owner (29,694 rows)
-- and 244 ms for a sales participant (28,378 rows, the per-row scope check the
-- login read already pays). The browser runs it after the screen is painted.
--
-- Flags: record_cache and config_cache (the device copy of models, profiles,
-- users, workflows and views, src/lib/configCache/) ship OFF. A missing or
-- false row means off (unlike the fail-open kill switches in featureFlags.ts),
-- and switching one off clears the copies devices built. feature_flags was
-- readable only by system administrators, so signed-in users may now read
-- these two rows and no others.
--
-- Tests: scripts/test-record-cache-database.mjs (local PGlite),
-- scripts/verify-record-cache.sql (live, rolled back, counts only).
BEGIN;

CREATE OR REPLACE FUNCTION public.record_cache_clock()
RETURNS timestamptz
LANGUAGE sql
STABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT now();
$$;

CREATE OR REPLACE FUNCTION public.record_cache_delta(
  p_model_ids uuid[],
  p_after_ts  timestamptz,
  p_after_id  uuid,
  p_limit     integer DEFAULT 1000
)
RETURNS TABLE (
  id uuid,
  model_id uuid,
  data jsonb,
  created_by_user_id uuid,
  created_at timestamptz,
  updated_at timestamptz,
  version integer
)
LANGUAGE sql
STABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
  WITH wanted AS (
    SELECT m.id, m.is_hardcoded FROM public.models m WHERE m.id = ANY (p_model_ids)
  )
  SELECT x.id, x.model_id, x.data, x.created_by_user_id, x.created_at, x.updated_at, x.version
    FROM (
      SELECT b.id, b.model_id, b.data, b.created_by_user_id, b.created_at, b.updated_at, b.version
        FROM public.records_boot b
       WHERE b.model_id IN (SELECT w.id FROM wanted w WHERE NOT w.is_hardcoded)
         AND b.updated_at >= p_after_ts
         AND (b.updated_at > p_after_ts OR b.id > p_after_id)
      UNION ALL
      SELECT u.id, u.model_id, u.data, u.created_by_user_id, u.created_at, u.updated_at, u.version
        FROM public.unified_records u
       WHERE u.model_id IN (SELECT w.id FROM wanted w WHERE w.is_hardcoded)
         AND u.updated_at >= p_after_ts
         AND (u.updated_at > p_after_ts OR u.id > p_after_id)
    ) x
   ORDER BY x.updated_at, x.id
   LIMIT LEAST(GREATEST(COALESCE(p_limit, 1000), 1), 1000);
$$;

CREATE OR REPLACE FUNCTION public.record_cache_digest(p_model_ids uuid[])
RETURNS TABLE (model_id uuid, n bigint, v bigint)
LANGUAGE sql
STABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
  WITH wanted AS (
    SELECT m.id, m.is_hardcoded FROM public.models m WHERE m.id = ANY (p_model_ids)
  )
  SELECT b.model_id, count(*)::bigint, COALESCE(sum(b.version), 0)::bigint
    FROM public.records_boot b
   WHERE b.model_id IN (SELECT w.id FROM wanted w WHERE NOT w.is_hardcoded)
   GROUP BY b.model_id
  UNION ALL
  SELECT u.model_id, count(*)::bigint, COALESCE(sum(u.version), 0)::bigint
    FROM public.unified_records u
   WHERE u.model_id IN (SELECT w.id FROM wanted w WHERE w.is_hardcoded)
   GROUP BY u.model_id;
$$;

CREATE OR REPLACE FUNCTION public.record_cache_ids(p_model_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
  WITH frozen AS (
    SELECT COALESCE((SELECT m.is_hardcoded FROM public.models m WHERE m.id = p_model_id), false) AS yes
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_array(x.id, x.version)), '[]'::jsonb)
    FROM (
      SELECT b.id, b.version FROM public.records_boot b, frozen f WHERE b.model_id = p_model_id AND NOT f.yes
      UNION ALL
      SELECT u.id, u.version FROM public.unified_records u, frozen f WHERE u.model_id = p_model_id AND f.yes
    ) x;
$$;

CREATE OR REPLACE FUNCTION public.record_cache_rows(p_model_id uuid, p_ids uuid[])
RETURNS TABLE (
  id uuid,
  model_id uuid,
  data jsonb,
  created_by_user_id uuid,
  created_at timestamptz,
  updated_at timestamptz,
  version integer
)
LANGUAGE sql
STABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
  WITH frozen AS (
    SELECT COALESCE((SELECT m.is_hardcoded FROM public.models m WHERE m.id = p_model_id), false) AS yes
  )
  SELECT x.id, x.model_id, x.data, x.created_by_user_id, x.created_at, x.updated_at, x.version
    FROM (
      SELECT b.id, b.model_id, b.data, b.created_by_user_id, b.created_at, b.updated_at, b.version
        FROM public.records_boot b, frozen f
       WHERE b.model_id = p_model_id AND b.id = ANY (p_ids) AND NOT f.yes
      UNION ALL
      SELECT u.id, u.model_id, u.data, u.created_by_user_id, u.created_at, u.updated_at, u.version
        FROM public.unified_records u, frozen f
       WHERE u.model_id = p_model_id AND u.id = ANY (p_ids) AND f.yes
    ) x
   LIMIT 1000;
$$;

REVOKE ALL ON FUNCTION public.record_cache_clock()                                 FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.record_cache_delta(uuid[], timestamptz, uuid, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.record_cache_digest(uuid[])                          FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.record_cache_ids(uuid)                               FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.record_cache_rows(uuid, uuid[])                      FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_cache_clock()                                 TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.record_cache_delta(uuid[], timestamptz, uuid, integer) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.record_cache_digest(uuid[])                          TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.record_cache_ids(uuid)                               TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.record_cache_rows(uuid, uuid[])                      TO authenticated, service_role;

INSERT INTO public.feature_flags (key, enabled, description) VALUES
  ('record_cache', false,
   'Device record cache: a reload paints records from this device (IndexedDB), then fetches only what changed and verifies every model against the server. Off = every load downloads all records and devices clear their copies.'),
  ('config_cache', false,
   'Device config copy: a reload paints models, profiles, users, workflows and views from this device; the server''s answer replaces it before any write. Off = config loads from the network first and devices clear their copies.')
ON CONFLICT (key) DO NOTHING;

-- Signed-in users read the two device-cache switches (and no other flag).
CREATE POLICY feature_flags_device_cache_read ON public.feature_flags
  FOR SELECT TO authenticated
  USING (key IN ('record_cache', 'config_cache'));

-- Proof the objects landed with the intended security posture.
DO $$
DECLARE
  bad text;
BEGIN
  SELECT string_agg(p.proname, ', ') INTO bad
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public'
     AND p.proname IN ('record_cache_clock', 'record_cache_delta', 'record_cache_digest', 'record_cache_ids', 'record_cache_rows')
     AND (p.prosecdef OR p.provolatile <> 's');
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'record cache functions must be STABLE SECURITY INVOKER: %', bad;
  END IF;
  IF (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public'
         AND p.proname IN ('record_cache_clock', 'record_cache_delta', 'record_cache_digest', 'record_cache_ids', 'record_cache_rows')) <> 5 THEN
    RAISE EXCEPTION 'record cache functions missing or overloaded';
  END IF;
  IF has_function_privilege('anon', 'public.record_cache_delta(uuid[], timestamptz, uuid, integer)', 'execute')
     OR has_function_privilege('anon', 'public.record_cache_digest(uuid[])', 'execute') THEN
    RAISE EXCEPTION 'anon must not call the record cache functions';
  END IF;
  IF (SELECT count(*) FROM public.feature_flags WHERE key IN ('record_cache', 'config_cache')) <> 2 THEN
    RAISE EXCEPTION 'device cache flags missing';
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- The Level Zero report took one viewer or everyone, so a role with team visibility had nothing to
-- use. It now takes a list of people. The bodies are moved, not copied: each function is read from
-- the database, its viewer test becomes a list test, and the old names stay as thin wrappers, so
-- the numbers keep one implementation and the daily digest keeps working unchanged.
--
-- app_level_zero_report follows board.performance.view from here on, not the manager checks.
-- Backward compatible: same JSON, same callers.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION pg_temp.board_people_body(p_sig text, p_old text, p_new text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE d text;
BEGIN
  d := pg_get_functiondef(p_sig::regprocedure);
  IF position('.' || p_old || '(' IN d) = 0 THEN RAISE EXCEPTION 'Function name not found in %', p_sig; END IF;
  d := replace(d, '.' || p_old || '(', '.' || p_new || '(');
  d := replace(d, 'p_viewer uuid', 'p_people uuid[]');
  d := regexp_replace(d, '= p_viewer::text\y', '= ANY (p_people::text[])', 'g');
  d := regexp_replace(d, '= p_viewer\y', '= ANY (p_people)', 'g');
  IF d ~ 'p_viewer' THEN RAISE EXCEPTION 'A viewer test was left in %', p_sig; END IF;
  EXECUTE d;
END $$;

SELECT pg_temp.board_people_body('app_private.lz_report_core(uuid,timestamptz,timestamptz,uuid,boolean,timestamptz)', 'lz_report_core', 'lz_report_core_people');
SELECT pg_temp.board_people_body('app_private.lz_service_rules(uuid,timestamptz,timestamptz,uuid,boolean,timestamptz)', 'lz_service_rules', 'lz_service_rules_people');

CREATE FUNCTION app_private.lz_report_people(p_ws uuid, p_from timestamptz, p_to timestamptz, p_people uuid[], p_all boolean, p_now timestamptz) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $fn$ SELECT app_private.lz_report_core_people(p_ws, p_from, p_to, p_people, p_all, p_now)
  || jsonb_build_object('service_rules', app_private.lz_service_rules_people(p_ws, p_from, p_to, p_people, p_all, p_now)) $fn$;

CREATE OR REPLACE FUNCTION app_private.lz_report_core(p_ws uuid, p_from timestamptz, p_to timestamptz, p_viewer uuid, p_all boolean, p_now timestamptz) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $fn$ SELECT app_private.lz_report_core_people(p_ws, p_from, p_to, ARRAY[p_viewer], p_all, p_now) $fn$;

CREATE OR REPLACE FUNCTION app_private.lz_service_rules(p_ws uuid, p_from timestamptz, p_to timestamptz, p_viewer uuid, p_all boolean, p_now timestamptz) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $fn$ SELECT app_private.lz_service_rules_people(p_ws, p_from, p_to, ARRAY[p_viewer], p_all, p_now) $fn$;

-- The old board's call, kept for a browser still on the previous build.
CREATE OR REPLACE FUNCTION public.app_level_zero_report(p_from timestamptz, p_to timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$
DECLARE people uuid[] := app_private.board_people('board.performance.view');
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_to <= p_from THEN RAISE EXCEPTION 'Choose a valid date range' USING ERRCODE = 'WS422'; END IF;
  IF p_to - p_from > interval '93 days' THEN RAISE EXCEPTION 'Choose a range of at most 93 days' USING ERRCODE = 'WS422'; END IF;
  RETURN app_private.lz_report_people(app_private.workspace_of_kind('sales'), p_from, p_to, people, people IS NULL, now());
END $$;

DO $grants$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['app_private.lz_report_core_people(uuid,timestamptz,timestamptz,uuid[],boolean,timestamptz)',
    'app_private.lz_service_rules_people(uuid,timestamptz,timestamptz,uuid[],boolean,timestamptz)',
    'app_private.lz_report_people(uuid,timestamptz,timestamptz,uuid[],boolean,timestamptz)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
END $grants$;

COMMIT;

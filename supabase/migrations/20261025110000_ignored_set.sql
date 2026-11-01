-- «تجاهل» as a set in the dashboard cards and the key numbers (speed only; the
-- numbers do not change).
--
-- 20261020150000 and 20261020190000 leave out the clients tagged «تجاهل» with
-- NOT app_private.dashboard_ignored(x), row by row. Postgres never inlines
-- a SQL function with a subquery, so each row paid a function call (~20 µs), and
-- every card goes through dashboard_group over all 11,640 clients. Here the test
-- becomes x NOT IN (SELECT y FROM app_private.dashboard_ignored_clients() y),
-- hashed once per query, as 20261025100000 does for the home page:
-- - a client's own id (r.id, c.id) is never null: id NOT IN (...);
-- - any other client id can be null, and dashboard_ignored(null) is false (the
--   row counts), so it is coalesce(x, '00000000-…') NOT IN (...). The set has no
--   nulls (client_id IS NOT NULL), so NOT IN is the same as NOT EXISTS.
--
-- Functions: dashboard_group (every card), app_key_numbers, app_key_drill,
-- app_interested_clients, app_marketing_ads. Their bodies are patched as they are
-- when this runs, so a later change to them keeps its own logic. Each patch is
-- skipped when the function no longer calls dashboard_ignored(), so this file can
-- run again: if a migration that brings the per-row test back lands after this
-- one, run this file once more.
--
-- Needs app_private.dashboard_ignored_clients() from 20261025100000: apply
-- that one first.
--
-- Measured live 25 October (as the owner, warm, rolled back): see
-- docs/sales/ignored-clients.md, "Speed".

BEGIN;

DO $$
BEGIN
  IF to_regprocedure('app_private.dashboard_ignored_clients()') IS NULL THEN
    RAISE EXCEPTION 'apply 20261025100000 first: app_private.dashboard_ignored_clients() is missing';
  END IF;
END $$;

-- Rewrites every NOT app_private.dashboard_ignored(alias.column) and re-creates the function.
CREATE OR REPLACE FUNCTION pg_temp.ignored_as_set(p_fn regprocedure) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  src text := pg_get_functiondef(p_fn);
  isnt constant text := ' NOT IN (SELECT y FROM app_private.dashboard_ignored_clients() y)';
BEGIN
  IF position('dashboard_ignored(' IN src) = 0 THEN RAISE NOTICE '% already tests «تجاهل» as a set', p_fn; RETURN; END IF;
  src := regexp_replace(src, 'NOT app_private\.dashboard_ignored\(([a-z_][a-z0-9_]*\.id)\)', '\1' || isnt, 'g');
  src := regexp_replace(src, 'NOT app_private\.dashboard_ignored\(([a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*)\)',
                        'coalesce(\1, ''00000000-0000-0000-0000-000000000000'')' || isnt, 'g');
  IF position('dashboard_ignored(' IN src) > 0 THEN
    RAISE EXCEPTION '%: a dashboard_ignored() call is not of the form NOT app_private.dashboard_ignored(alias.column)', p_fn;
  END IF;
  EXECUTE src;
END $$;

SELECT pg_temp.ignored_as_set('app_private.dashboard_group(jsonb,timestamptz,timestamptz)');
SELECT pg_temp.ignored_as_set('public.app_key_numbers(timestamptz,timestamptz,integer)');
SELECT pg_temp.ignored_as_set('public.app_key_drill(text,timestamptz,timestamptz,integer)');
SELECT pg_temp.ignored_as_set('public.app_interested_clients(integer,integer,uuid,text)');
SELECT pg_temp.ignored_as_set('public.app_marketing_ads(timestamptz,timestamptz,text)');

COMMIT;

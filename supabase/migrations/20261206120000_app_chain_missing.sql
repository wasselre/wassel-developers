-- The deploy gate (docs/deployment.md, cloudbuild/app.yaml step "chain-check"): before a build sends traffic to new
-- code, it asks the company's database which of the code's migration files are not in the chain ledger
-- (fleet.applied, written by scripts/fleet/apply-chain.mjs). Any missing file, or no answer, stops the deploy, so the
-- old revision stays live and code never runs ahead of its migrations.
--
-- The build holds only the public (anon) key, so anon may call this. It answers only about names the caller sends,
-- and only whether each is in the ledger: no other row, column or table is readable through it. Names must match the
-- chain's own rule (scripts/fleet/lib/chain.mjs: 14 digits, _, a-z0-9_, .sql; 200 characters at most), and at most
-- 5,000 are taken per call. It compares names, not contents: an edited applied file is apply-chain's to catch.
--
-- Replayable on a blank database: fleet.applied is read only when the function runs (plpgsql), and without a ledger
-- every name counts as missing, which fails closed.
BEGIN;

CREATE OR REPLACE FUNCTION public.app_chain_missing(files text[])
RETURNS text[]
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $app_chain_missing$
DECLARE
  missing text[];
BEGIN
  IF files IS NULL OR cardinality(files) = 0 THEN
    RAISE EXCEPTION 'app_chain_missing: no file names given' USING ERRCODE = '22023';
  END IF;
  IF cardinality(files) > 5000 THEN
    RAISE EXCEPTION 'app_chain_missing: at most 5000 names per call' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(files) AS f WHERE f IS NULL OR f !~ '^[0-9]{14}_[a-z0-9_]+\.sql$' OR length(f) > 200) THEN
    RAISE EXCEPTION 'app_chain_missing: every name must be a migration file name' USING ERRCODE = '22023';
  END IF;
  IF to_regclass('fleet.applied') IS NULL THEN
    RETURN ARRAY(SELECT DISTINCT f FROM unnest(files) AS f ORDER BY f);
  END IF;
  SELECT coalesce(array_agg(DISTINCT f ORDER BY f), '{}'::text[]) INTO missing
    FROM unnest(files) AS f
   WHERE NOT EXISTS (SELECT 1 FROM fleet.applied AS a WHERE a.file = f);
  RETURN missing;
END
$app_chain_missing$;

REVOKE ALL ON FUNCTION public.app_chain_missing(text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_chain_missing(text[]) TO anon, authenticated, service_role;

COMMENT ON FUNCTION public.app_chain_missing(text[]) IS
  'Deploy gate: which of the given migration file names are not in fleet.applied (docs/deployment.md).';

-- PostgREST serves the new function at once (otherwise it answers 404 until its schema cache reloads). A NOTIFY in
-- a transaction is sent when it commits.
NOTIFY pgrst, 'reload schema';

COMMIT;

-- Never raise SQLSTATE 40001 or 40P01.
-- PostgREST retries a request forever, server-side and without backoff, when
-- its transaction ends in 40001 (serialization_failure) or 40P01
-- (deadlock_detected). A conflict that never clears — a task someone already
-- closed, a content item saved from a stale tab, a reservation draft that
-- moved on — then loops until the server restarts, burns database CPU, and
-- the browser never gets an answer. The inherited project hit exactly this
-- (multi-day CPU storms, fixed there on 2026-09-07); this code base already
-- says "never 40001" in src/lib/conflictBreaker.ts, but three raises came back:
--   * alkhoyool_marketing  — MARKETING:STALE_CONTENT, MARKETING:TASK_CLOSED_OR_BLOCKED
--   * inventory_action     — "Draft changed; refresh and reopen it before editing"
-- They become WS409 (a conflict the caller must resolve), which PostgREST
-- returns once, as HTTP 400. The browser shows these errors by message, so no
-- client change is needed. Each function is rewritten from its live definition
-- (pg_get_functiondef), changing only the error code; grants and ownership are
-- kept by CREATE OR REPLACE. The last block refuses to commit if any function
-- in the application schemas still raises a retryable SQLSTATE.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $fix$
DECLARE
  -- By code or condition name, in USING ERRCODE = '...' or RAISE SQLSTATE '...'.
  by_errcode constant text := $re$(errcode\s*=\s*)'(40001|40P01|serialization_failure|deadlock_detected)'$re$;
  by_sqlstate constant text := $re$(raise\s+(exception\s+)?sqlstate\s*)'(40001|40P01)'$re$;
  f record;
  def text;
  hits int;
  done text[] := '{}';
BEGIN
  FOR f IN
    SELECT p.oid, p.oid::regprocedure::text AS sig
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname IN ('public', 'alkhoyool_private') AND p.prokind IN ('f', 'p')
      AND (p.prosrc ~* by_errcode OR p.prosrc ~* by_sqlstate)
    ORDER BY 2
  LOOP
    def := pg_get_functiondef(f.oid);
    hits := (SELECT count(*) FROM regexp_matches(def, by_errcode, 'gi')) + (SELECT count(*) FROM regexp_matches(def, by_sqlstate, 'gi'));
    def := regexp_replace(def, by_errcode, $r$\1'WS409'$r$, 'gi');
    def := regexp_replace(def, by_sqlstate, $r$\1'WS409'$r$, 'gi');
    EXECUTE def;
    done := done || format('%s (%s)', f.sig, hits);
  END LOOP;
  RAISE NOTICE 'rewritten to WS409: %', coalesce(nullif(array_to_string(done, ', '), ''), 'none');
END $fix$;

DO $assert$
DECLARE bad text;
BEGIN
  SELECT string_agg(p.oid::regprocedure::text, ', ') INTO bad
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname IN ('public', 'alkhoyool_private') AND p.prokind IN ('f', 'p')
    AND (p.prosrc ~* $re$errcode\s*=\s*'(40001|40P01|serialization_failure|deadlock_detected)'$re$
      OR p.prosrc ~* $re$raise\s+(exception\s+)?sqlstate\s*'(40001|40P01)'$re$
      OR p.prosrc ~* $re$raise\s+(exception\s+)?(serialization_failure|deadlock_detected)\M$re$);
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'still raising a retryable SQLSTATE: %', bad;
  END IF;
END $assert$;

NOTIFY pgrst, 'reload schema';
COMMIT;

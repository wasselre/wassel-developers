-- Record deletes drain the deferred file-link queue without retired tables;
-- every delete rolls back.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '60s';
DO $static$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
             WHERE n.nspname='public' AND p.proname IN ('file_link_live_sources','file_link_live_sources_scoped')
               AND p.prosrc ILIKE '%mkt_content_media%') THEN
    RAISE EXCEPTION 'File-link live sources still read the archived mkt_content_media';
  END IF;
  -- The reconcile/backfill path reads every source.
  PERFORM count(*) FROM public.file_link_live_sources();
END;
$static$;

-- 1. A client deleted through the application RPC by the approved administrator.
CREATE TEMP TABLE verify_drain_target ON COMMIT DROP AS
  SELECT r.model_id, r.id FROM public.records r JOIN public.models m ON m.id=r.model_id
   WHERE m.name='clients' ORDER BY r.created_at LIMIT 1;
GRANT SELECT ON verify_drain_target TO authenticated;
SET LOCAL request.jwt.claims = '{"sub":"ea99982f-c645-4406-b590-440d2425510d","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $test$
DECLARE t record;
BEGIN
  SELECT * INTO STRICT t FROM verify_drain_target;
  PERFORM public.record_delete(t.model_id, t.id);
END;
$test$;
-- Run the deferred file_link_dirty_drain now instead of at COMMIT.
SET CONSTRAINTS ALL IMMEDIATE;
RESET ROLE;
DO $test$
BEGIN
  IF EXISTS(SELECT 1 FROM public.records r JOIN verify_drain_target t ON t.id=r.id) THEN
    RAISE EXCEPTION 'Client record survived record_delete';
  END IF;
  IF EXISTS(SELECT 1 FROM public.file_link_dirty_targets WHERE xid=pg_current_xact_id()) THEN
    RAISE EXCEPTION 'Client delete left file-link targets undrained';
  END IF;
END;
$test$;

-- 2. A record that has file links, so convergence rewrites real edges.
SET CONSTRAINTS ALL DEFERRED;
TRUNCATE verify_drain_target;
INSERT INTO verify_drain_target
  SELECT l.model_id, l.record_id FROM public.file_links l JOIN public.records r ON r.id=l.record_id
   GROUP BY 1,2 ORDER BY count(*) DESC, 2 LIMIT 1;
DO $test$
DECLARE t record;
BEGIN
  SELECT * INTO STRICT t FROM verify_drain_target;
  DELETE FROM public.records WHERE id=t.id;
END;
$test$;
SET CONSTRAINTS ALL IMMEDIATE;
DO $test$
DECLARE t record;
BEGIN
  SELECT * INTO STRICT t FROM verify_drain_target;
  IF EXISTS(SELECT 1 FROM public.file_link_dirty_targets WHERE xid=pg_current_xact_id()) THEN
    RAISE EXCEPTION 'Linked record delete left file-link targets undrained';
  END IF;
  IF EXISTS(SELECT 1 FROM public.file_link_sources s JOIN public.file_links l ON l.id=s.link_id
             WHERE l.model_id=t.model_id AND l.record_id=t.id AND s.origin='field') THEN
    RAISE EXCEPTION 'Deleted record kept field-derived file-link sources';
  END IF;
END;
$test$;
ROLLBACK;

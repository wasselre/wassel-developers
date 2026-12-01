-- Property management papers never go to File AI (Dammam move plan, finding #8; Ejar weak point #2).
--
-- File AI sends the whole file to Anthropic, outside the Kingdom. Ejar-related data (leases, deeds, ID
-- scans, proxy documents) must stay and be processed in the Kingdom, so a property management paper is
-- never queued for File AI, never handed to its reader, and leaves the queue the moment it becomes one.
--
-- A property management paper is a file that:
-- * was uploaded from a Property management screen: files.origin 'property_management', new here and set
--   by the screens' one upload path (src/lib/propertyManagement/api.ts), or
-- * is or was attached in property management:
--   - any app_pm_files row, removed ones included (the papers on a person, building, unit, agreement, lease,
--     application, inspection, repair, quote, receipt, bill, statement, settlement or deposit, with the
--     title deed and the proxy document);
--   - an agreement's signed copy (app_pm_agreements.signed_file_id);
--   - ownership evidence (app_pm_ownership.evidence_file_id);
--   - the evidence on a deposit deduction (app_pm_deposit_settlements.deductions[].evidence).
-- Property handoffs to Legal, Procurement and Finance carry only files attached in property management,
-- so the same rule covers them.
--
-- How it is kept out:
-- * file_enrichment_enqueue refuses one, whatever the reason (upload, retry, re-read).
-- * file_enrichment_claim_next drops a queued job for one instead of handing it out, so whatever way a job
--   got into the queue, the reader never receives a property management paper.
-- * Attaching a file in any of the four places above drops its queued job.
-- * Jobs already waiting for one are dropped now.
-- A job already running when its file is attached cannot be called back. Uploads from the property screens
-- are marked before they are queued, so that needs a file uploaded elsewhere and attached within seconds.
-- Additive and backward compatible: an app still without the marker has its papers kept out once attached.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ── Where a file came from: the property screens ───────────────────────────────────
ALTER TABLE public.files DROP CONSTRAINT IF EXISTS files_origin_chk;
ALTER TABLE public.files ADD CONSTRAINT files_origin_chk CHECK (origin = ANY (ARRAY['user_upload'::text, 'marketing_intake'::text,
  'integration_inbound'::text, 'generated_document'::text, 'derived_rendition'::text, 'system_artifact'::text, 'social_intake'::text,
  'property_management'::text]));

-- ── What a property management paper is ───────────────────────────────────────────
-- Removed attachments count: a paper once kept on a lease or a person stays one.
CREATE INDEX IF NOT EXISTS app_pm_files_any_file ON public.app_pm_files(file_id);

CREATE OR REPLACE FUNCTION app_private.file_ai_pm_paper(p_file uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT p_file IS NOT NULL AND (
       EXISTS (SELECT 1 FROM public.files f WHERE f.id = p_file AND f.origin = 'property_management')
    OR EXISTS (SELECT 1 FROM public.app_pm_files x WHERE x.file_id = p_file)
    OR EXISTS (SELECT 1 FROM public.app_pm_agreements a WHERE a.signed_file_id = p_file)
    OR EXISTS (SELECT 1 FROM public.app_pm_ownership o WHERE o.evidence_file_id = p_file)
    OR EXISTS (SELECT 1 FROM public.app_pm_deposit_settlements s,
                 jsonb_array_elements(CASE WHEN jsonb_typeof(s.deductions) = 'array' THEN s.deductions ELSE '[]'::jsonb END) d(value)
                WHERE jsonb_typeof(d.value->'evidence') = 'array' AND d.value->'evidence' ? p_file::text))
$$;
REVOKE ALL ON FUNCTION app_private.file_ai_pm_paper(uuid) FROM PUBLIC, anon, authenticated;

-- ── Queueing refuses one ───────────────────────────────────────────────────────────
-- 20261116500000's function, with the property check before the insert.
CREATE OR REPLACE FUNCTION public.file_enrichment_enqueue(p_file_id uuid, p_reason text DEFAULT 'manual'::text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_enabled boolean;
  v_kinds   text[];
  v_kind    text;
BEGIN
  SELECT is_enabled, read_kinds INTO v_enabled, v_kinds FROM public.file_enrichment_settings WHERE id;
  IF NOT coalesce(v_enabled, false) THEN RETURN false; END IF;
  -- Not in the plan: nothing is queued that no worker would take (the upload itself goes on).
  IF NOT app_private.file_ai_in_plan() THEN RETURN false; END IF;

  SELECT kind INTO v_kind FROM public.files WHERE id = p_file_id;
  IF v_kind IS NULL OR v_kind NOT IN ('image','pdf','document','video','audio') THEN RETURN false; END IF;
  -- The company chose not to read this type (Settings → File AI).
  IF NOT (v_kind = ANY(coalesce(v_kinds, ARRAY['image','pdf','document','video','audio']::text[]))) THEN RETURN false; END IF;
  -- A property management paper is never read: it stays in the company's own database and storage.
  IF app_private.file_ai_pm_paper(p_file_id) THEN RETURN false; END IF;

  -- No depth limit any more: a long queue is shown on the settings page and in the upload dialog,
  -- and the AI budget still caps the spending. Before S5 a file past max_queue_depth was skipped
  -- silently and never read.
  INSERT INTO public.file_enrichment_jobs (file_id, reason)
  VALUES (p_file_id, coalesce(p_reason, 'manual'))
  ON CONFLICT (file_id) WHERE status IN ('queued','running') DO NOTHING;
  RETURN true;
END $function$;
REVOKE ALL ON FUNCTION public.file_enrichment_enqueue(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.file_enrichment_enqueue(uuid, text) TO service_role;

-- ── The reader never receives one ──────────────────────────────────────────────────
-- 20261103800100's function. The next job is taken oldest first as before; a job whose file is a property
-- management paper is dropped and the next one taken.
CREATE OR REPLACE FUNCTION public.file_enrichment_claim_next(p_worker_id text)
 RETURNS TABLE(job_id uuid, file_id uuid, attempts integer, storage_bucket text, storage_path text, mime_type text, kind text, size_bytes bigint, original_name text, document_type text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE closed text; v_job uuid; v_file uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.file_enrichment_settings s WHERE s.id AND s.is_enabled) THEN RETURN; END IF;
  closed := app_private.ai_budget_closed('file_tagging');
  IF closed IS NOT NULL THEN
    UPDATE public.file_enrichment_jobs q SET waiting_for = closed WHERE q.status = 'queued' AND q.waiting_for IS DISTINCT FROM closed;
    RETURN;
  END IF;
  UPDATE public.file_enrichment_jobs q SET waiting_for = NULL
   WHERE q.status = 'queued' AND q.waiting_for IS NOT NULL AND (q.not_before IS NULL OR q.not_before <= now());
  LOOP
    v_job := NULL;
    SELECT q.id, q.file_id INTO v_job, v_file FROM public.file_enrichment_jobs q
     WHERE q.status = 'queued' AND (q.not_before IS NULL OR q.not_before <= now())
     ORDER BY q.created_at FOR UPDATE SKIP LOCKED LIMIT 1;
    EXIT WHEN v_job IS NULL OR NOT app_private.file_ai_pm_paper(v_file);
    DELETE FROM public.file_enrichment_jobs d WHERE d.id = v_job;
  END LOOP;
  IF v_job IS NULL THEN RETURN; END IF;
  RETURN QUERY
  WITH claimed AS (
    UPDATE public.file_enrichment_jobs j
      SET status = 'running', worker_id = p_worker_id, started_at = now(), attempts = j.attempts + 1, waiting_for = NULL
      WHERE j.id = v_job
      RETURNING j.id, j.file_id, j.attempts)
  SELECT c.id, c.file_id, c.attempts, f.storage_bucket, f.storage_path, f.mime_type, f.kind,
         f.size_bytes, f.original_name, f.document_type
    FROM claimed c JOIN public.files f ON f.id = c.file_id;
END $function$;
REVOKE ALL ON FUNCTION public.file_enrichment_claim_next(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.file_enrichment_claim_next(text) TO service_role;

-- ── Attaching one drops its queued job ─────────────────────────────────────────────
-- TG_ARGV[0] names the column: a file id, or the deposit deductions with their evidence lists.
CREATE OR REPLACE FUNCTION app_private.file_ai_drop_pm_jobs() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v jsonb := to_jsonb(NEW) -> TG_ARGV[0];
BEGIN
  DELETE FROM public.file_enrichment_jobs j
   WHERE j.status = 'queued'
     AND j.file_id IN (
       SELECT app_private.lz_uuid(v #>> '{}') WHERE jsonb_typeof(v) = 'string'
       UNION ALL
       SELECT app_private.lz_uuid(e.value)
         FROM jsonb_array_elements(CASE WHEN jsonb_typeof(v) = 'array' THEN v ELSE '[]'::jsonb END) d(value),
              jsonb_array_elements_text(CASE WHEN jsonb_typeof(d.value->'evidence') = 'array' THEN d.value->'evidence' ELSE '[]'::jsonb END) e(value));
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION app_private.file_ai_drop_pm_jobs() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS app_pm_files_no_file_ai ON public.app_pm_files;
CREATE TRIGGER app_pm_files_no_file_ai AFTER INSERT OR UPDATE OF file_id ON public.app_pm_files
  FOR EACH ROW EXECUTE FUNCTION app_private.file_ai_drop_pm_jobs('file_id');
DROP TRIGGER IF EXISTS app_pm_agreements_no_file_ai ON public.app_pm_agreements;
CREATE TRIGGER app_pm_agreements_no_file_ai AFTER INSERT OR UPDATE OF signed_file_id ON public.app_pm_agreements
  FOR EACH ROW EXECUTE FUNCTION app_private.file_ai_drop_pm_jobs('signed_file_id');
DROP TRIGGER IF EXISTS app_pm_ownership_no_file_ai ON public.app_pm_ownership;
CREATE TRIGGER app_pm_ownership_no_file_ai AFTER INSERT OR UPDATE OF evidence_file_id ON public.app_pm_ownership
  FOR EACH ROW EXECUTE FUNCTION app_private.file_ai_drop_pm_jobs('evidence_file_id');
DROP TRIGGER IF EXISTS app_pm_deposit_settlements_no_file_ai ON public.app_pm_deposit_settlements;
CREATE TRIGGER app_pm_deposit_settlements_no_file_ai AFTER INSERT OR UPDATE OF deductions ON public.app_pm_deposit_settlements
  FOR EACH ROW EXECUTE FUNCTION app_private.file_ai_drop_pm_jobs('deductions');

-- ── Papers already waiting leave the queue ─────────────────────────────────────────
DELETE FROM public.file_enrichment_jobs j WHERE j.status = 'queued' AND app_private.file_ai_pm_paper(j.file_id);

DO $check$
BEGIN
  IF to_regprocedure('app_private.file_ai_pm_paper(uuid)') IS NULL OR to_regprocedure('app_private.file_ai_drop_pm_jobs()') IS NULL THEN
    RAISE EXCEPTION 'file AI property papers: function missing';
  END IF;
  IF (SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal AND tgname IN ('app_pm_files_no_file_ai', 'app_pm_agreements_no_file_ai',
        'app_pm_ownership_no_file_ai', 'app_pm_deposit_settlements_no_file_ai')) <> 4 THEN
    RAISE EXCEPTION 'file AI property papers: triggers missing';
  END IF;
  IF EXISTS (SELECT 1 FROM public.file_enrichment_jobs j WHERE j.status = 'queued' AND app_private.file_ai_pm_paper(j.file_id)) THEN
    RAISE EXCEPTION 'file AI property papers: a paper is still queued';
  END IF;
END
$check$;

COMMIT;

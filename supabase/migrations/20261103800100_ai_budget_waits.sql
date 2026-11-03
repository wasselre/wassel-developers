-- AI work in a queue waits for AI budget instead of failing (owner approval 2026-11-03,
-- docs/ai-billing.md). While the month's AI ceiling is reached, or a feature's breaker or hourly
-- cap holds it, the file reader, the client summaries and the content writer take no new work:
-- what is queued stays queued, marked as waiting for AI budget, and resumes by itself when an
-- admin raises the ceiling, the breaker lets calls through again or the next month starts. A job
-- the budget refuses mid-way goes back to its queue with its attempt given back. Nothing is
-- skipped. The three claim functions start from their production definitions and change only
-- that. Backward compatible: new columns, and a worker that knows nothing of this still claims
-- only while the budget allows.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- Would a call for this feature be refused now? NULL when it would go ahead, otherwise why. A
-- soft check before work is claimed; the hold taken before the call stays the real gate.
CREATE FUNCTION app_private.ai_budget_closed(p_feature text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE f public.app_ai_features; m public.app_ai_months;
BEGIN
  SELECT * INTO f FROM public.app_ai_features WHERE key = p_feature;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF f.state = 'paused' AND (f.paused_reason = 'manual' OR f.retry_at IS NULL OR f.retry_at > now() OR f.probe_until > now()) THEN
    RETURN 'feature_paused';
  END IF;
  IF f.hour_start = date_trunc('hour', now()) AND f.hour_calls >= f.hourly_cap THEN RETURN 'hourly_cap'; END IF;
  IF app_private.ai_is_wassel(NULL, '{}'::jsonb, now()) THEN RETURN NULL; END IF;
  m := app_private.ai_month_view(app_private.ai_month_of(now()));
  IF m.used_sar + m.held_sar + f.reserve_usd * m.usd_to_sar * (1 + m.margin_pct / 100) > app_private.ai_ceiling(m) THEN
    RETURN 'budget_reached';
  END IF;
  RETURN NULL;
END $$;

-- The same answer for a worker that wants to know before it starts.
CREATE FUNCTION public.app_ai_budget_check(p_feature text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE closed text;
BEGIN
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'Only the server checks AI budget' USING ERRCODE = 'WS403'; END IF;
  closed := app_private.ai_budget_closed(p_feature);
  RETURN jsonb_build_object('open', closed IS NULL, 'reason', closed,
    'retry_at', (SELECT CASE WHEN closed = 'feature_paused' THEN retry_at WHEN closed = 'hourly_cap' THEN date_trunc('hour', now()) + interval '1 hour' END
                   FROM public.app_ai_features WHERE key = p_feature));
END $$;

-- ---------------------------------------------------------------- file reading
ALTER TABLE public.file_enrichment_jobs ADD COLUMN IF NOT EXISTS waiting_for text, ADD COLUMN IF NOT EXISTS not_before timestamptz;

CREATE OR REPLACE FUNCTION public.file_enrichment_claim_next(p_worker_id text)
 RETURNS TABLE(job_id uuid, file_id uuid, attempts integer, storage_bucket text, storage_path text, mime_type text, kind text, size_bytes bigint, original_name text, document_type text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE closed text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.file_enrichment_settings s WHERE s.id AND s.is_enabled) THEN RETURN; END IF;
  closed := app_private.ai_budget_closed('file_tagging');
  IF closed IS NOT NULL THEN
    UPDATE public.file_enrichment_jobs q SET waiting_for = closed WHERE q.status = 'queued' AND q.waiting_for IS DISTINCT FROM closed;
    RETURN;
  END IF;
  UPDATE public.file_enrichment_jobs q SET waiting_for = NULL
   WHERE q.status = 'queued' AND q.waiting_for IS NOT NULL AND (q.not_before IS NULL OR q.not_before <= now());
  RETURN QUERY
  WITH claimed AS (
    UPDATE public.file_enrichment_jobs j
      SET status = 'running', worker_id = p_worker_id, started_at = now(), attempts = j.attempts + 1, waiting_for = NULL
      WHERE j.id = (SELECT q.id FROM public.file_enrichment_jobs q
        WHERE q.status = 'queued' AND (q.not_before IS NULL OR q.not_before <= now())
        ORDER BY q.created_at FOR UPDATE SKIP LOCKED LIMIT 1)
      RETURNING j.id, j.file_id, j.attempts)
  SELECT c.id, c.file_id, c.attempts, f.storage_bucket, f.storage_path, f.mime_type, f.kind,
         f.size_bytes, f.original_name, f.document_type
    FROM claimed c JOIN public.files f ON f.id = c.file_id;
END $function$;

-- A running job the budget refused goes back to the queue, its attempt given back.
CREATE FUNCTION public.file_enrichment_wait(p_job_id uuid, p_reason text, p_until timestamptz DEFAULT NULL) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  UPDATE public.file_enrichment_jobs SET status = 'queued', worker_id = NULL, started_at = NULL, attempts = greatest(0, attempts - 1),
    waiting_for = coalesce(p_reason, 'budget_reached'), not_before = greatest(coalesce(p_until, now()), now() + interval '1 minute'), error = NULL
   WHERE id = p_job_id AND status = 'running';
  RETURN FOUND;
END $$;

-- ---------------------------------------------------------------- client summaries
ALTER TABLE public.app_client_summary_queue ADD COLUMN IF NOT EXISTS waiting_for text;

CREATE OR REPLACE FUNCTION public.app_client_summary_claim(p_limit integer DEFAULT 3)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'app_private', 'pg_temp'
AS $function$
DECLARE r record; out jsonb := '[]'::jsonb; s public.app_client_summaries; latest timestamptz; mode text; claimed timestamptz; closed text;
BEGIN
  -- While AI budget does not allow it, due requests wait (and the minute timer stops posting).
  closed := app_private.ai_budget_closed('client_summary');
  IF closed IS NOT NULL THEN
    UPDATE public.app_client_summary_queue SET waiting_for = closed, next_at = greatest(next_at, now() + interval '10 minutes')
     WHERE claimed_at IS NULL AND next_at <= now();
    RETURN out;
  END IF;
  FOR r IN SELECT q.* FROM public.app_client_summary_queue q
            WHERE q.next_at <= now() AND (q.claimed_at IS NULL OR q.claimed_at < now() - interval '10 minutes')
            ORDER BY q.requested_at LIMIT greatest(1, least(p_limit, 10)) FOR UPDATE SKIP LOCKED LOOP
    claimed := clock_timestamp();
    UPDATE public.app_client_summary_queue SET claimed_at = claimed, attempts = attempts + 1, waiting_for = NULL WHERE client_id = r.client_id;
    SELECT * INTO s FROM public.app_client_summaries WHERE client_id = r.client_id;
    latest := app_private.client_summary_latest(r.client_id);
    mode := CASE WHEN s.client_id IS NULL OR r.force_full OR s.updates_since_full >= 10 THEN 'full'
                 WHEN latest IS NOT NULL AND (s.covered_until IS NULL OR latest > s.covered_until) THEN 'update'
                 ELSE 'none' END;
    out := out || jsonb_build_object('client_id', r.client_id, 'claimed_at', claimed, 'mode', mode, 'latest', latest,
      'summary', s.summary, 'covered_until', s.covered_until, 'updates_since_full', coalesce(s.updates_since_full, 0), 'version', coalesce(s.version, 0));
  END LOOP;
  RETURN out;
END $function$;

CREATE FUNCTION public.app_client_summary_wait(p_client uuid, p_reason text, p_until timestamptz DEFAULT NULL) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$
  UPDATE public.app_client_summary_queue SET claimed_at = NULL, attempts = greatest(0, attempts - 1), waiting_for = coalesce(p_reason, 'budget_reached'),
    next_at = greatest(coalesce(p_until, now() + interval '10 minutes'), now() + interval '1 minute')
   WHERE client_id = p_client;
$$;

-- ---------------------------------------------------------------- the content writer
ALTER TABLE public.mos_writing_jobs ADD COLUMN IF NOT EXISTS waiting_for text;

CREATE OR REPLACE FUNCTION public.mos_writing_job_claim(p_worker_id text, p_kinds text[])
 RETURNS SETOF mos_writing_jobs
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE job_id uuid; closed text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.mos_writing_settings WHERE id AND is_enabled) THEN RETURN; END IF;
  closed := app_private.ai_budget_closed('studio_writer');
  IF closed IS NOT NULL THEN
    UPDATE public.mos_writing_jobs SET waiting_for = closed WHERE status = 'queued' AND kind = ANY (p_kinds) AND waiting_for IS DISTINCT FROM closed;
    RETURN;
  END IF;
  UPDATE public.mos_writing_jobs SET waiting_for = NULL WHERE status = 'queued' AND waiting_for IS NOT NULL AND run_after <= now();
  SELECT id INTO job_id FROM public.mos_writing_jobs
   WHERE status = 'queued' AND run_after <= now() AND kind = ANY (p_kinds)
   ORDER BY run_after, created_at, id
   FOR UPDATE SKIP LOCKED LIMIT 1;
  IF job_id IS NULL THEN RETURN; END IF;
  RETURN QUERY UPDATE public.mos_writing_jobs
     SET status = 'running', worker_id = p_worker_id, attempts = attempts + 1, stage = NULL, heartbeat_at = now(),
         started_at = coalesce(started_at, now()), updated_at = now(), waiting_for = NULL
   WHERE id = job_id RETURNING *;
END $function$;

CREATE FUNCTION public.mos_writing_job_wait(p_job_id uuid, p_worker_id text, p_reason text, p_until timestamptz DEFAULT NULL) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$
DECLARE j public.mos_writing_jobs;
BEGIN
  SELECT * INTO j FROM public.mos_writing_jobs WHERE id = p_job_id FOR UPDATE;
  IF j.id IS NULL OR j.status <> 'running' OR j.worker_id IS DISTINCT FROM p_worker_id THEN RETURN 'ignored'; END IF;
  UPDATE public.mos_writing_jobs
     SET status = 'queued', worker_id = NULL, heartbeat_at = NULL, stage = NULL, attempts = greatest(0, attempts - 1),
         waiting_for = coalesce(p_reason, 'budget_reached'), run_after = greatest(coalesce(p_until, now() + interval '10 minutes'), now() + interval '1 minute'),
         updated_at = now()
   WHERE id = j.id;
  RETURN 'waiting';
END $$;

-- ---------------------------------------------------------------- what the usage page counts
CREATE OR REPLACE FUNCTION app_private.ai_waiting() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT jsonb_strip_nulls(jsonb_build_object(
    'file_tagging', nullif((SELECT count(*) FROM public.file_enrichment_jobs WHERE status = 'queued' AND waiting_for IS NOT NULL), 0),
    'client_summary', nullif((SELECT count(*) FROM public.app_client_summary_queue WHERE waiting_for IS NOT NULL), 0),
    'studio_writer', nullif((SELECT count(*) FROM public.mos_writing_jobs WHERE status = 'queued' AND waiting_for IS NOT NULL), 0)))
$$;

REVOKE ALL ON FUNCTION app_private.ai_budget_closed(text), app_private.ai_waiting() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_ai_budget_check(text), public.file_enrichment_wait(uuid, text, timestamptz),
  public.app_client_summary_wait(uuid, text, timestamptz), public.mos_writing_job_wait(uuid, text, text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_ai_budget_check(text), public.file_enrichment_wait(uuid, text, timestamptz),
  public.app_client_summary_wait(uuid, text, timestamptz), public.mos_writing_job_wait(uuid, text, text, timestamptz) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

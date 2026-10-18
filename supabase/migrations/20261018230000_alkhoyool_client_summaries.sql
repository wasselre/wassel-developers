-- Saved AI client summaries (owner, 2026-10-18).
--
-- One summary per client, written in the background and shown at once:
--  - a new task queues its client; the worker (/api/client-summary-worker,
--    called every minute by pg_cron when the queue has work) writes a full
--    summary from the whole history (Kimi K3, thinking on);
--  - every summary keeps its watermark: covered_until, the newest activity it
--    includes (calls, WhatsApp on both numbers, bot taps, broadcasts, task
--    results, appointments, visits, reservations, client stage/status changes);
--  - opening a task (alk_client_summary) returns the saved summary and, when
--    something happened after the watermark, queues an update: the worker sends
--    the summary plus only the new items (thinking off) and saves the result
--    with the new watermark. After 10 updates the next one is a full rewrite.
--
-- Users read summaries of clients they can see; only the worker (service
-- role) writes them. Nothing here calls out: the worker does.
BEGIN;

CREATE TABLE public.alk_client_summaries (
  client_id uuid PRIMARY KEY REFERENCES public.records(id) ON DELETE CASCADE,
  summary text NOT NULL CHECK (char_length(summary) BETWEEN 1 AND 20000),
  language text NOT NULL DEFAULT 'ar' CHECK (language IN ('ar', 'en')),
  covered_until timestamptz,
  facts_count jsonb NOT NULL DEFAULT '{}'::jsonb,
  mode text NOT NULL CHECK (mode IN ('full', 'update')),
  updates_since_full integer NOT NULL DEFAULT 0,
  model text NOT NULL,
  generated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1
);
ALTER TABLE public.alk_client_summaries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.alk_client_summaries FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.alk_client_summaries TO service_role;

CREATE TABLE public.alk_client_summary_queue (
  client_id uuid PRIMARY KEY REFERENCES public.records(id) ON DELETE CASCADE,
  reason text NOT NULL,
  force_full boolean NOT NULL DEFAULT false,
  requested_at timestamptz NOT NULL DEFAULT now(),
  next_at timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 0,
  claimed_at timestamptz,
  last_error text
);
ALTER TABLE public.alk_client_summary_queue ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.alk_client_summary_queue FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.alk_client_summary_queue TO service_role;
CREATE INDEX alk_client_summary_queue_due ON public.alk_client_summary_queue (next_at) WHERE claimed_at IS NULL;

-- ------------------------------------------------------------------ helpers
CREATE OR REPLACE FUNCTION alkhoyool_private.client_summary_phones(p_client uuid) RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp AS $$
  SELECT coalesce(array_agg(DISTINCT p) FILTER (WHERE p IS NOT NULL), '{}')
    FROM public.records r, LATERAL (VALUES (public.ksa_phone_canon(r.data->>'phone_number')), (public.ksa_phone_canon(r.data->>'other_phone'))) v(p)
   WHERE r.id = p_client
$$;

-- The sales-line conversations linked to the client.
CREATE OR REPLACE FUNCTION alkhoyool_private.client_summary_chat_wids(p_client uuid) RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp AS $$
  SELECT coalesce(array_agg(DISTINCT ch.data->>'wid') FILTER (WHERE nullif(ch.data->>'wid', '') IS NOT NULL), '{}')
    FROM public.records ch
   WHERE ch.model_id = (SELECT id FROM public.models WHERE name = 'chats')
     AND coalesce(ch.data->'client_link'->>0, ch.data->>'client_link') = p_client::text
     AND coalesce(ch.data->>'kind', '') <> 'group'
$$;

-- Timeline events that change what a summary should say (not task creation,
-- assignment, cancellation or task field edits, which the engine makes all the time).
CREATE OR REPLACE FUNCTION alkhoyool_private.client_summary_event_counts(p_kind text, p_detail jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT p_kind NOT IN ('task_created', 'task_assigned', 'task_cancelled', 'client_created')
     AND NOT (p_kind = 'change' AND coalesce(p_detail->>'model', '') NOT IN ('clients', 'appointments', 'reservations'))
$$;

-- The watermark: the newest activity a summary of this client would include.
CREATE OR REPLACE FUNCTION alkhoyool_private.client_summary_latest(p_client uuid) RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp AS $$
  SELECT greatest(
    (SELECT max(e.at) FROM alkhoyool_private.timeline_events(ARRAY[p_client], '-infinity', 'infinity') e
      WHERE e.at <= now() AND alkhoyool_private.client_summary_event_counts(e.kind, e.detail)),
    (SELECT max(m.date) FROM public.chat_messages m WHERE m.chat_wid = ANY (alkhoyool_private.client_summary_chat_wids(p_client)) AND m.date <= now()),
    (SELECT max(c.creation_time) FROM public.call_logs c WHERE public.ksa_phone_canon(c.contact_phone) = ANY (alkhoyool_private.client_summary_phones(p_client)) AND c.creation_time <= now()))
$$;

CREATE OR REPLACE FUNCTION alkhoyool_private.client_summary_enqueue(p_client uuid, p_reason text, p_full boolean DEFAULT false) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp AS $$
  INSERT INTO public.alk_client_summary_queue AS q (client_id, reason, force_full, requested_at)
  VALUES (p_client, p_reason, p_full, clock_timestamp())
  ON CONFLICT (client_id) DO UPDATE SET force_full = q.force_full OR excluded.force_full,
    reason = CASE WHEN q.claimed_at IS NULL THEN q.reason ELSE excluded.reason END,
    requested_at = CASE WHEN q.claimed_at IS NULL THEN q.requested_at ELSE clock_timestamp() END,
    next_at = least(q.next_at, now())
$$;

-- ------------------------------------------------------------------ a new task queues its client
CREATE OR REPLACE FUNCTION alkhoyool_private.client_summary_task_trigger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp AS $$
DECLARE cid uuid;
BEGIN
  IF NEW.model_id IS DISTINCT FROM (SELECT id FROM public.models WHERE name = 'followups') THEN RETURN NULL; END IF;
  IF coalesce(NEW.data->>'followup_status', 'open') NOT IN ('open', 'in_progress', 'scheduled') THEN RETURN NULL; END IF;
  cid := alkhoyool_private.lz_uuid(alkhoyool_private.sales_id(NEW.data->'client_id'));
  IF cid IS NULL OR NOT EXISTS (SELECT 1 FROM public.records WHERE id = cid) THEN RETURN NULL; END IF;
  -- The worker decides: a first full summary, an update with what is new, or nothing.
  PERFORM alkhoyool_private.client_summary_enqueue(cid, 'task_created');
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  PERFORM alkhoyool_private.lz_alert('client_summary_enqueue_failed', 'warning', jsonb_build_object('task', NEW.id, 'error', SQLERRM));
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS zz_alk_client_summary_task ON public.records;
CREATE TRIGGER zz_alk_client_summary_task AFTER INSERT ON public.records
  FOR EACH ROW EXECUTE FUNCTION alkhoyool_private.client_summary_task_trigger();

-- ------------------------------------------------------------------ the facts
-- Everything about the client after p_since (all of it when NULL), newest
-- items kept, long text cut. The worker trims to its size budget.
CREATE OR REPLACE FUNCTION public.alk_client_summary_facts(p_client uuid, p_since timestamptz DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp AS $$
  WITH since AS (SELECT coalesce(p_since, '-infinity'::timestamptz) AS t),
  c AS (SELECT data FROM public.records WHERE id = p_client),
  fu AS (SELECT r.data, coalesce(nullif(r.data->>'actual_datetime', ''), nullif(r.data->>'cancelled_at', ''), nullif(r.data->>'scheduled_datetime', ''), r.created_at::text) AS at
           FROM public.records r WHERE r.model_id = (SELECT id FROM public.models WHERE name = 'followups') AND alkhoyool_private.sales_id(r.data->'client_id') = p_client::text),
  ev AS (SELECT * FROM alkhoyool_private.timeline_events(ARRAY[p_client], (SELECT t FROM since), now()) e WHERE e.at > (SELECT t FROM since))
  SELECT jsonb_build_object(
    'client', (SELECT jsonb_strip_nulls(jsonb_build_object('name', data->>'client_name', 'stage', data->>'client_stage', 'status', data->>'client_status',
        'notes', data->>'preference_notes', 'lost_reason', data->>'lost_reason', 'unit_type', data->'preferred_unit_type', 'bedrooms', data->'preferred_bedrooms',
        'budget', data->'budget', 'area', data->'preferred_area', 'location', data->'location', 'purchase_objective', data->'purchase_objective')) FROM c),
    -- Tasks: done or cancelled after the watermark; in a full summary also the open ones (what is planned next).
    'followups', coalesce((SELECT jsonb_agg(x ORDER BY x->>'date' DESC) FROM (
        SELECT jsonb_strip_nulls(jsonb_build_object('date', fu.at, 'type', alkhoyool_private.sales_id(fu.data->'followup_type'),
          'status', coalesce(fu.data->>'followup_status', 'open'), 'outcome', fu.data->>'call_result', 'notes', left(coalesce(fu.data->>'outcome_notes', fu.data->>'notes'), 700),
          'cancel_reason', fu.data->>'cancel_reason', 'rep', (SELECT coalesce(nullif(u.name_ar, ''), u.name_en) FROM public.users u WHERE u.id::text = alkhoyool_private.sales_id(fu.data->'sales_rep')))) AS x
          FROM fu WHERE (p_since IS NULL AND coalesce(fu.data->>'followup_status', 'open') IN ('open', 'in_progress', 'scheduled'))
             OR (coalesce(fu.data->>'followup_status', 'open') IN ('completed', 'cancelled') AND fu.at ~ '^\d{4}-' AND fu.at::timestamptz > (SELECT t FROM since))
          ORDER BY fu.at DESC LIMIT 25) s), '[]'::jsonb),
    'appointments', coalesce((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('date', r.data->>'appointment_date', 'status', r.data->>'appointment_status', 'notes', left(r.data->>'notes', 500))) ORDER BY r.created_at)
        FROM public.records r WHERE r.model_id = (SELECT id FROM public.models WHERE name = 'appointments') AND alkhoyool_private.sales_id(r.data->'client_id') = p_client::text
         AND greatest(r.created_at, r.updated_at) > (SELECT t FROM since)), '[]'::jsonb),
    'visits', coalesce((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('date', r.data->>'scheduled_datetime', 'result', r.data->>'visit_result', 'notes', left(coalesce(r.data->>'visit_notes', r.data->>'notes'), 500))) ORDER BY r.created_at)
        FROM public.records r WHERE r.model_id = (SELECT id FROM public.models WHERE name = 'visits') AND alkhoyool_private.sales_id(r.data->'client_id') = p_client::text
         AND r.created_at > (SELECT t FROM since)), '[]'::jsonb),
    'calls', coalesce((SELECT jsonb_agg(x ORDER BY x->>'date' DESC) FROM (
        SELECT jsonb_strip_nulls(jsonb_build_object('date', l.creation_time, 'direction', l.direction, 'status', l.status, 'seconds', l.duration_seconds, 'agent', l.agent_name,
          'sentiment', nullif(l.sentiment, 'unknown'), 'summary', left(l.summary, 700), 'transcript', coalesce(left(l.transcription->>'text', 700), ''))) AS x
          FROM public.call_logs l WHERE public.ksa_phone_canon(l.contact_phone) = ANY (alkhoyool_private.client_summary_phones(p_client)) AND l.creation_time > (SELECT t FROM since)
          ORDER BY l.creation_time DESC LIMIT 20) s), '[]'::jsonb),
    -- The sales number (gateway), oldest → newest.
    'whatsapp', coalesce((SELECT jsonb_agg(x ORDER BY x->>'date') FROM (
        SELECT jsonb_build_object('date', m.date, 'from', CASE WHEN m.flow = 'in' THEN 'client' ELSE 'us' END, 'text', left(m.body, 700)) AS x
          FROM public.chat_messages m WHERE m.chat_wid = ANY (alkhoyool_private.client_summary_chat_wids(p_client)) AND nullif(m.body, '') IS NOT NULL AND m.date > (SELECT t FROM since)
          ORDER BY m.date DESC LIMIT 80) s), '[]'::jsonb),
    -- The unified number (ManyChat), oldest → newest.
    'manychat', coalesce((SELECT jsonb_agg(x ORDER BY x->>'date') FROM (
        SELECT jsonb_strip_nulls(jsonb_build_object('date', e.at, 'from', CASE e.kind WHEN 'whatsapp_in' THEN 'client' WHEN 'whatsapp_staff' THEN 'staff' ELSE 'bot' END,
          'staff', CASE WHEN e.kind = 'whatsapp_staff' THEN e.actor_label END,
          'text', left(coalesce(nullif(e.detail->>'text', ''), '[template: ' || (e.detail->>'template') || ']'), 500))) AS x
          FROM ev e WHERE e.kind IN ('whatsapp_in', 'whatsapp_out', 'whatsapp_staff') AND coalesce(nullif(e.detail->>'text', ''), e.detail->>'template') IS NOT NULL
          ORDER BY e.at DESC LIMIT 80) s), '[]'::jsonb),
    'botTaps', coalesce((SELECT jsonb_agg(x ORDER BY x->>'date') FROM (
        SELECT jsonb_strip_nulls(jsonb_build_object('date', e.at, 'action', coalesce(e.detail->>'label', e.detail->>'meaning'), 'campaign', e.detail->>'campaign')) AS x
          FROM ev e WHERE e.kind = 'bot_signal' AND coalesce(e.detail->>'label', e.detail->>'meaning') IS NOT NULL ORDER BY e.at DESC LIMIT 30) s), '[]'::jsonb),
    'broadcasts', coalesce((SELECT jsonb_agg(x ORDER BY x->>'date') FROM (
        SELECT jsonb_build_object('date', e.at, 'name', coalesce(e.detail->>'label', e.detail->>'tag')) AS x
          FROM ev e WHERE e.kind = 'broadcast' ORDER BY e.at DESC LIMIT 15) s), '[]'::jsonb),
    'changes', coalesce((SELECT jsonb_agg(jsonb_build_object('date', e.at, 'field', e.detail->>'field', 'before', e.detail->'before', 'after', e.detail->'after') ORDER BY e.at)
        FROM ev e WHERE e.kind = 'change' AND e.detail->>'model' IN ('clients', 'appointments', 'reservations')), '[]'::jsonb),
    'reservations', coalesce((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('date', e.at, 'status', e.detail->>'status', 'payment', e.detail->>'payment', 'price', e.detail->>'price')) ORDER BY e.at)
        FROM ev e WHERE e.kind = 'reservation'), '[]'::jsonb),
    'unavailable', '[]'::jsonb)
$$;
REVOKE ALL ON FUNCTION public.alk_client_summary_facts(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.alk_client_summary_facts(uuid, timestamptz) TO service_role;

-- ------------------------------------------------------------------ the worker's side (service role)
-- Claim due clients: what to write (full / update / nothing) and from what.
CREATE OR REPLACE FUNCTION public.alk_client_summary_claim(p_limit integer DEFAULT 3) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp AS $$
DECLARE r record; out jsonb := '[]'::jsonb; s public.alk_client_summaries; latest timestamptz; mode text; claimed timestamptz;
BEGIN
  FOR r IN SELECT q.* FROM public.alk_client_summary_queue q
            WHERE q.next_at <= now() AND (q.claimed_at IS NULL OR q.claimed_at < now() - interval '10 minutes')
            ORDER BY q.requested_at LIMIT greatest(1, least(p_limit, 10)) FOR UPDATE SKIP LOCKED LOOP
    claimed := clock_timestamp();
    UPDATE public.alk_client_summary_queue SET claimed_at = claimed, attempts = attempts + 1 WHERE client_id = r.client_id;
    SELECT * INTO s FROM public.alk_client_summaries WHERE client_id = r.client_id;
    latest := alkhoyool_private.client_summary_latest(r.client_id);
    mode := CASE WHEN s.client_id IS NULL OR r.force_full OR s.updates_since_full >= 10 THEN 'full'
                 WHEN latest IS NOT NULL AND (s.covered_until IS NULL OR latest > s.covered_until) THEN 'update'
                 ELSE 'none' END;
    out := out || jsonb_build_object('client_id', r.client_id, 'claimed_at', claimed, 'mode', mode, 'latest', latest,
      'summary', s.summary, 'covered_until', s.covered_until, 'updates_since_full', coalesce(s.updates_since_full, 0), 'version', coalesce(s.version, 0));
  END LOOP;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION public.alk_client_summary_save(p_client uuid, p_claimed_at timestamptz, p_summary text, p_covered_until timestamptz,
  p_mode text, p_model text, p_counts jsonb DEFAULT '{}'::jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp AS $$
BEGIN
  IF p_mode NOT IN ('full', 'update') OR nullif(btrim(p_summary), '') IS NULL THEN RAISE EXCEPTION 'Invalid summary'; END IF;
  INSERT INTO public.alk_client_summaries AS s (client_id, summary, covered_until, facts_count, mode, updates_since_full, model, generated_at)
  VALUES (p_client, btrim(p_summary), p_covered_until, coalesce(p_counts, '{}'::jsonb), p_mode, CASE WHEN p_mode = 'full' THEN 0 ELSE 1 END, p_model, now())
  ON CONFLICT (client_id) DO UPDATE SET summary = excluded.summary, covered_until = excluded.covered_until, facts_count = excluded.facts_count,
    mode = excluded.mode, updates_since_full = CASE WHEN excluded.mode = 'full' THEN 0 ELSE s.updates_since_full + 1 END,
    model = excluded.model, generated_at = now(), version = s.version + 1;
  -- Done, unless the client was queued again after this claim.
  DELETE FROM public.alk_client_summary_queue WHERE client_id = p_client AND requested_at <= p_claimed_at;
  UPDATE public.alk_client_summary_queue SET claimed_at = NULL, attempts = 0 WHERE client_id = p_client;
END $$;

-- Nothing new since the watermark: drop the request.
CREATE OR REPLACE FUNCTION public.alk_client_summary_skip(p_client uuid, p_claimed_at timestamptz) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp AS $$
  DELETE FROM public.alk_client_summary_queue WHERE client_id = p_client AND requested_at <= p_claimed_at;
  UPDATE public.alk_client_summary_queue SET claimed_at = NULL WHERE client_id = p_client;
$$;

-- A failed attempt: try again later (1, 5, 15, 60 minutes, then every 6 hours).
CREATE OR REPLACE FUNCTION public.alk_client_summary_fail(p_client uuid, p_error text) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp AS $$
  UPDATE public.alk_client_summary_queue SET claimed_at = NULL, last_error = left(p_error, 500),
    next_at = now() + CASE least(attempts, 5) WHEN 1 THEN interval '1 minute' WHEN 2 THEN interval '5 minutes' WHEN 3 THEN interval '15 minutes'
                                              WHEN 4 THEN interval '1 hour' ELSE interval '6 hours' END
   WHERE client_id = p_client;
$$;

REVOKE ALL ON FUNCTION public.alk_client_summary_claim(integer), public.alk_client_summary_save(uuid, timestamptz, text, timestamptz, text, text, jsonb),
  public.alk_client_summary_skip(uuid, timestamptz), public.alk_client_summary_fail(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.alk_client_summary_claim(integer), public.alk_client_summary_save(uuid, timestamptz, text, timestamptz, text, text, jsonb),
  public.alk_client_summary_skip(uuid, timestamptz), public.alk_client_summary_fail(uuid, text) TO service_role;

-- ------------------------------------------------------------------ the rep's side
CREATE OR REPLACE FUNCTION alkhoyool_private.client_summary_allowed(p_client uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp AS $$
  SELECT alkhoyool_private.can_see_client(p_client) OR (alkhoyool_private.dashboards_show_all() AND alkhoyool_private.sales_member())
$$;

-- The saved summary. With p_check (the card's second call, in the background)
-- it also looks for activity after the watermark and queues an update.
CREATE OR REPLACE FUNCTION public.alk_client_summary(p_client uuid, p_check boolean DEFAULT true) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp AS $$
DECLARE s public.alk_client_summaries; latest timestamptz; stale boolean;
BEGIN
  IF NOT alkhoyool_private.client_summary_allowed(p_client) THEN RAISE EXCEPTION 'Permission required' USING ERRCODE = '42501'; END IF;
  SELECT * INTO s FROM public.alk_client_summaries WHERE client_id = p_client;
  IF p_check THEN latest := alkhoyool_private.client_summary_latest(p_client); END IF;
  stale := s.client_id IS NULL OR (p_check AND latest IS NOT NULL AND (s.covered_until IS NULL OR latest > s.covered_until));
  IF stale AND p_check THEN PERFORM alkhoyool_private.client_summary_enqueue(p_client, CASE WHEN s.client_id IS NULL THEN 'opened_no_summary' ELSE 'opened_new_activity' END); END IF;
  RETURN jsonb_build_object('summary', s.summary, 'covered_until', s.covered_until, 'generated_at', s.generated_at, 'mode', s.mode,
    'stale', stale, 'pending', EXISTS (SELECT 1 FROM public.alk_client_summary_queue WHERE client_id = p_client),
    'last_error', (SELECT last_error FROM public.alk_client_summary_queue WHERE client_id = p_client AND attempts > 0));
END $$;

-- «تحديث»: a full rewrite from the whole history.
CREATE OR REPLACE FUNCTION public.alk_client_summary_refresh(p_client uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp AS $$
BEGIN
  IF NOT alkhoyool_private.client_summary_allowed(p_client) THEN RAISE EXCEPTION 'Permission required' USING ERRCODE = '42501'; END IF;
  PERFORM alkhoyool_private.client_summary_enqueue(p_client, 'refresh', true);
END $$;
REVOKE ALL ON FUNCTION public.alk_client_summary(uuid, boolean), public.alk_client_summary_refresh(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.alk_client_summary(uuid, boolean), public.alk_client_summary_refresh(uuid) TO authenticated, service_role;

-- ------------------------------------------------------------------ scheduler
-- Every minute, only while the queue has due work and the worker's secret is in
-- the vault (client_summary_worker_secret, set at release, never in Git).
DO $cron$
BEGIN
  PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'alk-client-summary-worker';
  PERFORM cron.schedule('alk-client-summary-worker', '* * * * *', $job$
  select net.http_post(
    url:='https://alkhoyool-os.vercel.app/api/client-summary-worker',
    headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||
      (select decrypted_secret from vault.decrypted_secrets where name='client_summary_worker_secret')),
    body:='{}'::jsonb, timeout_milliseconds:=300000)
  where exists (select 1 from public.alk_client_summary_queue where next_at <= now() and (claimed_at is null or claimed_at < now() - interval '10 minutes'))
    and exists (select 1 from vault.decrypted_secrets where name='client_summary_worker_secret');
$job$);
END $cron$;

-- ------------------------------------------------------------------ backfill
-- Every client with an open task gets a first summary (owner, 2026-10-18).
INSERT INTO public.alk_client_summary_queue (client_id, reason, requested_at)
SELECT DISTINCT c.id, 'backfill', clock_timestamp()
  FROM public.records t
  JOIN public.records c ON c.id = alkhoyool_private.lz_uuid(alkhoyool_private.sales_id(t.data->'client_id'))
 WHERE t.model_id = (SELECT id FROM public.models WHERE name = 'followups')
   AND coalesce(t.data->>'followup_status', 'open') IN ('open', 'in_progress', 'scheduled')
ON CONFLICT (client_id) DO NOTHING;

COMMIT;

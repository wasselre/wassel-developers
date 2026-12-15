-- Marketing «التفاعل»: the timer that reads comments as they arrive and polls the platforms that send no webhook
-- (docs/marketing/engagement.md "The timer"). Same pattern as app-wa-agent-tick (20261112500004):
-- app-mkt-eng-tick runs every 30 seconds and posts {"action":"tick"} to /api/marketing-engagement only while
-- there is work (app_mkt_eng_due()), no run is under way, AND the vault holds this company's address (app_origin)
-- and the timer's secret (mkt_eng_tick_secret). With no secret in the vault it does nothing, so it is inert on every company until it is
-- set; the route answers only while src/lib/isolation/marketingEngagement.ts `tickEnabled` is on (off).
-- Additive: one new table, two new item columns, new functions, the AI batch replaced with a filter added, one cron job.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- What the timer remembers between ticks, one row (docs/marketing/engagement.md "The timer"):
-- * running_until: taken by app_mkt_eng_tick_claim() when the cron posts, cleared by the route's note. One run at a
--   time, and a post that gets no note back (refused before the route, cut off) waits until it lapses: 10 minutes.
-- * ticked_at: the route's last note. With nothing else due the timer still calls once an hour.
-- * answered_on_at: the last note with the switch on; the settings screen opens reading on arrival only while it
--   is under 2 hours old, so a company whose timer is not set up is never told it reads on arrival.
-- * synced_at / sync_on_until: the last poll, and how long the route says a platform's comments stay on (the
--   database cannot read the code's switches). Polling is due 5 minutes after the last.
-- * read_rest_until: set after the AI budget refused or reading failed, and for an hour while the switch is off.
CREATE TABLE public.app_mkt_eng_tick_state(
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  running_until timestamptz,
  ticked_at timestamptz,
  answered_on_at timestamptz,
  synced_at timestamptz,
  sync_on_until timestamptz,
  read_rest_until timestamptz);
INSERT INTO public.app_mkt_eng_tick_state(id) VALUES (true) ON CONFLICT (id) DO NOTHING;
ALTER TABLE public.app_mkt_eng_tick_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_mkt_eng_tick_state FROM PUBLIC, anon, authenticated;

-- The timer does not resend a comment for 10 minutes after a try, and gives up after the AI answered 3 times without
-- reading it (a failed call only delays it). A person's own read from the analysis page takes every unread item.
-- Additive columns; existing rows start untried.
ALTER TABLE public.app_mkt_eng_items
  ADD COLUMN IF NOT EXISTS read_tries smallint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS read_tried_at timestamptz;

CREATE FUNCTION app_private.mkt_eng_readable(i public.app_mkt_eng_items) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT auth.uid() IS NOT NULL
      OR (i.read_tries < 3 AND (i.read_tried_at IS NULL OR i.read_tried_at <= now() - interval '10 minutes'))
$$;
REVOKE ALL ON FUNCTION app_private.mkt_eng_readable(public.app_mkt_eng_items) FROM PUBLIC, anon, authenticated;

-- The batch the AI reads leaves out what was just tried or given up on (otherwise unchanged from 20261220700000).
CREATE OR REPLACE FUNCTION public.app_mkt_eng_analysis_batch(p jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE lim int := least(greatest(coalesce((p->>'limit')::int, 40), 1), 40); st public.app_mkt_eng_settings;
BEGIN
  IF auth.uid() IS NOT NULL THEN PERFORM app_private.mkt_require('engagement.analysis_run'); END IF;
  SELECT * INTO st FROM public.app_mkt_eng_settings WHERE singleton;
  IF NOT coalesce(st.analysis_enabled, false) OR (auth.uid() IS NULL AND NOT coalesce(st.analysis_on_arrival, false)) THEN
    RAISE EXCEPTION 'mkt_eng_analysis_off: Reading opinions with AI is off for this company' USING ERRCODE = 'WS409';
  END IF;
  IF nullif(p->>'client_id', '') IS NOT NULL THEN PERFORM app_private.mkt_require_client((p->>'client_id')::uuid); END IF;
  RETURN jsonb_build_object(
    'remaining', (SELECT count(*) FROM public.app_mkt_eng_items i JOIN public.app_mkt_eng_threads t ON t.id = i.thread_id
                   WHERE i.direction = 'in' AND i.read_by IS NULL AND NOT i.removed AND btrim(i.body) <> ''
                     AND app_private.mkt_eng_readable(i)
                     AND t.mkt_client_id = ANY (app_private.mkt_visible_clients()) AND app_private.mkt_eng_matches(t, p)
                     AND (auth.uid() IS NULL OR app_private.mkt_eng_sees(t))),
    'items', coalesce((SELECT jsonb_agg(x ORDER BY x->>'sent_at' DESC) FROM (
      SELECT jsonb_build_object('id', i.id, 'body', left(i.body, 1500), 'platform', t.platform, 'kind', t.kind, 'sent_at', i.sent_at,
                                'post', left(coalesce(t.post_excerpt, ''), 300),
                                'project', app_private.mkt_eng_project_name(t.project_id)) x
        FROM public.app_mkt_eng_items i JOIN public.app_mkt_eng_threads t ON t.id = i.thread_id
       WHERE i.direction = 'in' AND i.read_by IS NULL AND NOT i.removed AND btrim(i.body) <> ''
                     AND app_private.mkt_eng_readable(i)
         AND t.mkt_client_id = ANY (app_private.mkt_visible_clients()) AND app_private.mkt_eng_matches(t, p)
         AND (auth.uid() IS NULL OR app_private.mkt_eng_sees(t))
       ORDER BY i.sent_at DESC LIMIT lim) q), '[]'::jsonb));
END $$;

-- The server marks what it sent to the AI: after the call answered, a try (p_counts); after it failed, only the
-- time, so an outage delays reading and never gives up on it. Never after a budget refusal. Only unread items move.
CREATE FUNCTION public.app_mkt_eng_read_tried(p_ids uuid[], p_counts boolean DEFAULT true) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n int;
BEGIN
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'service_only' USING ERRCODE = 'WS403'; END IF;
  UPDATE public.app_mkt_eng_items SET read_tries = CASE WHEN p_counts THEN least(read_tries + 1, 100) ELSE read_tries END, read_tried_at = now()
   WHERE id = ANY ((coalesce(p_ids, '{}'::uuid[]))[1:40]) AND read_by IS NULL AND direction = 'in';
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

-- Would the route do anything now? Read only.
CREATE FUNCTION public.app_mkt_eng_due() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH st AS (SELECT s.* FROM (SELECT 1) one LEFT JOIN public.app_mkt_eng_tick_state s ON s.id),
       cfg AS (SELECT coalesce(bool_and(x.analysis_enabled AND x.analysis_on_arrival), false) AS reads
                 FROM public.app_mkt_eng_settings x WHERE x.singleton)
  SELECT coalesce((SELECT running_until FROM st), '-infinity') <= now()
     AND (coalesce((SELECT ticked_at FROM st), '-infinity') <= now() - interval '1 hour'
      OR (coalesce((SELECT sync_on_until FROM st), '-infinity') > now()
          AND coalesce((SELECT synced_at FROM st), '-infinity') <= now() - interval '5 minutes')
      OR ((SELECT reads FROM cfg)
          AND coalesce((SELECT read_rest_until FROM st), '-infinity') <= now()
          AND EXISTS (SELECT 1 FROM public.app_mkt_eng_items i
                       WHERE i.direction = 'in' AND i.read_by IS NULL AND NOT i.removed AND btrim(coalesce(i.body, '')) <> ''
                         AND app_private.mkt_eng_readable(i))))
$$;

-- The cron's own check: the vault holds both values and there is work; then it takes the run for 10 minutes.
CREATE FUNCTION public.app_mkt_eng_tick_claim() RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name = 'mkt_eng_tick_secret')
     OR NOT EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name = 'app_origin')
     OR NOT public.app_mkt_eng_due() THEN
    RETURN false;
  END IF;
  UPDATE public.app_mkt_eng_tick_state SET running_until = now() + interval '10 minutes'
   WHERE id AND (running_until IS NULL OR running_until <= now());
  RETURN FOUND;
END $$;

-- The route's note after a tick: p.switch_on, p.synced (it polled), p.sync_on_seconds (a platform's comments are on),
-- p.read_rest_seconds (wait before reading again). Each bounded to an hour. Ends the run.
CREATE FUNCTION public.app_mkt_eng_tick_note(p jsonb) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  UPDATE public.app_mkt_eng_tick_state SET
    running_until = NULL,
    ticked_at = now(),
    answered_on_at = CASE WHEN coalesce((p->>'switch_on')::boolean, false) THEN now() ELSE answered_on_at END,
    synced_at = CASE WHEN coalesce((p->>'synced')::boolean, false) THEN now() ELSE synced_at END,
    sync_on_until = CASE WHEN coalesce((p->>'sync_on_seconds')::int, 0) > 0
                         THEN now() + make_interval(secs => least((p->>'sync_on_seconds')::int, 3600)) ELSE NULL END,
    read_rest_until = CASE WHEN coalesce((p->>'read_rest_seconds')::int, 0) > 0
                           THEN now() + make_interval(secs => least((p->>'read_rest_seconds')::int, 3600)) ELSE NULL END
  WHERE id
$$;

-- For the settings screen: the timer answered with its switch on within 2 hours, so reading on arrival works here.
CREATE FUNCTION public.app_mkt_eng_timer_ready() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NOT app_private.has('marketing', 'engagement.analysis') THEN PERFORM app_private.mkt_require('engagement.view'); END IF;
  RETURN coalesce((SELECT answered_on_at > now() - interval '2 hours' FROM public.app_mkt_eng_tick_state WHERE id), false);
END $$;

REVOKE ALL ON FUNCTION public.app_mkt_eng_due(), public.app_mkt_eng_tick_note(jsonb), public.app_mkt_eng_tick_claim(),
  public.app_mkt_eng_read_tried(uuid[], boolean), public.app_mkt_eng_timer_ready() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_mkt_eng_due(), public.app_mkt_eng_tick_note(jsonb), public.app_mkt_eng_tick_claim(),
  public.app_mkt_eng_read_tried(uuid[], boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.app_mkt_eng_timer_ready() TO authenticated, service_role;

DO $cron$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'app-mkt-eng-tick';
    PERFORM cron.schedule('app-mkt-eng-tick', '30 seconds', $job$
  select net.http_post(
    url:=rtrim((select decrypted_secret from vault.decrypted_secrets where name='app_origin'),'/')||'/api/marketing-engagement',
    headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||
      (select decrypted_secret from vault.decrypted_secrets where name='mkt_eng_tick_secret')),
    body:='{"action":"tick"}'::jsonb, timeout_milliseconds:=120000)
  where public.app_mkt_eng_tick_claim();
$job$);
  END IF;
END $cron$;

NOTIFY pgrst, 'reload schema';
COMMIT;

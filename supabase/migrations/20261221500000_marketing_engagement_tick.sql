-- Marketing «التفاعل»: the timer that reads comments as they arrive and polls the platforms that send no webhook
-- (docs/marketing/engagement.md "The timer"). Same pattern as app-wa-agent-tick (20261112500004):
-- app-mkt-eng-tick runs every 30 seconds and posts {"action":"tick"} to /api/marketing-engagement only while
-- there is work (app_mkt_eng_due()) AND the vault holds this company's address (app_origin) and the timer's secret
-- (mkt_eng_tick_secret). With no secret in the vault it does nothing, so it is inert on every company until it is
-- set; the route answers only while src/lib/isolation/marketingEngagement.ts `tickEnabled` is on (off).
-- Additive: one new table, new functions, one cron job.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- What the timer remembers between ticks, one row, written only by the route (service role):
-- * ticked_at: the route's last answer. With nothing else due, the timer still calls once an hour, so a platform
--   switched on in the code is noticed without a database step.
-- * synced_at: the last poll of the platforms; polling is due again 5 minutes later.
-- * sync_on_until: the route sets it while at least one platform's comments are switched on in the code, which
--   the database cannot read. It lapses by itself.
-- * read_rest_until: set after the AI budget refused or reading failed, and for an hour while the route's switch
--   is off, so unread comments do not wake the route every 30 seconds meanwhile. It lapses by itself.
CREATE TABLE public.app_mkt_eng_tick_state(
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  ticked_at timestamptz,
  synced_at timestamptz,
  sync_on_until timestamptz,
  read_rest_until timestamptz);
INSERT INTO public.app_mkt_eng_tick_state(id) VALUES (true) ON CONFLICT (id) DO NOTHING;
ALTER TABLE public.app_mkt_eng_tick_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_mkt_eng_tick_state FROM PUBLIC, anon, authenticated;

-- Would the route do anything now? Read only, and the same filters app_mkt_eng_analysis_batch uses for the server.
CREATE FUNCTION public.app_mkt_eng_due() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH st AS (SELECT s.* FROM (SELECT 1) one LEFT JOIN public.app_mkt_eng_tick_state s ON s.id),
       cfg AS (SELECT coalesce(bool_and(x.analysis_enabled AND x.analysis_on_arrival), false) AS reads
                 FROM public.app_mkt_eng_settings x WHERE x.singleton)
  SELECT coalesce((SELECT ticked_at FROM st), '-infinity') <= now() - interval '1 hour'
      OR (coalesce((SELECT sync_on_until FROM st), '-infinity') > now()
          AND coalesce((SELECT synced_at FROM st), '-infinity') <= now() - interval '5 minutes')
      OR ((SELECT reads FROM cfg)
          AND coalesce((SELECT read_rest_until FROM st) <= now(), true)
          AND EXISTS (SELECT 1 FROM public.app_mkt_eng_items i
                       WHERE i.direction = 'in' AND i.read_by IS NULL AND NOT i.removed AND btrim(coalesce(i.body, '')) <> ''))
$$;

-- The route's note after a tick: p.synced (it polled), p.sync_on_seconds (a platform's comments are on),
-- p.read_rest_seconds (wait before reading again). Each bounded to an hour.
CREATE FUNCTION public.app_mkt_eng_tick_note(p jsonb) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  UPDATE public.app_mkt_eng_tick_state SET
    ticked_at = now(),
    synced_at = CASE WHEN coalesce((p->>'synced')::boolean, false) THEN now() ELSE synced_at END,
    sync_on_until = CASE WHEN coalesce((p->>'sync_on_seconds')::int, 0) > 0
                         THEN now() + make_interval(secs => least((p->>'sync_on_seconds')::int, 3600)) ELSE NULL END,
    read_rest_until = CASE WHEN coalesce((p->>'read_rest_seconds')::int, 0) > 0
                           THEN now() + make_interval(secs => least((p->>'read_rest_seconds')::int, 3600)) ELSE NULL END
  WHERE id
$$;

REVOKE ALL ON FUNCTION public.app_mkt_eng_due(), public.app_mkt_eng_tick_note(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_mkt_eng_due(), public.app_mkt_eng_tick_note(jsonb) TO service_role;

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
  where exists (select 1 from vault.decrypted_secrets where name='mkt_eng_tick_secret')
    and exists (select 1 from vault.decrypted_secrets where name='app_origin')
    and public.app_mkt_eng_due();
$job$);
  END IF;
END $cron$;

NOTIFY pgrst, 'reload schema';
COMMIT;

-- AI-11 (a): the WhatsApp assistant is driven by a database timer instead of the Fly polling worker.
-- app-wa-agent-tick runs every 5 seconds and posts to /api/whatsapp/agent-turn only while there is
-- work the agent's own claims would take (a queued turn, a pending delivery, a due follow-up round)
-- AND the vault holds this company's address (app_origin) and the timer's secret
-- (wa_agent_tick_secret). With no secret in the vault it does nothing, so it is inert on every
-- company until onboarding sets it, and the route stays closed while config/whatsapp-agent.json's
-- switches are off. Same pattern as app-whatsapp-cloud-tick (20261103210200). Additive.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- What the timer remembers between ticks, one row:
-- * followups_checked_at: when the follow-up round last ran. A due round it left waiting (outside
--   reply hours, say) wakes the timer again only a minute later, not every 5 seconds; a round
--   that fell due since then wakes it at once.
-- * sending_off_until: the route sets it while this deployment's sending switches are off
--   (config/whatsapp-agent.json sendingEnabled, config/whatsapp.json sendingEnabled, which the
--   database cannot read), so pending deliveries and follow-up rounds do not wake it meanwhile.
--   Turns still do. It lapses by itself, so switching sending on needs no database step.
CREATE TABLE IF NOT EXISTS public.app_wa_agent_tick_state(
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  followups_checked_at timestamptz,
  sending_off_until timestamptz);
INSERT INTO public.app_wa_agent_tick_state(id) VALUES (true) ON CONFLICT (id) DO NOTHING;
ALTER TABLE public.app_wa_agent_tick_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_wa_agent_tick_state FROM PUBLIC, anon, authenticated;

-- The one "this chat waits" filter the due check uses, the same one the claims use: the WhatsApp
-- session's app_private.wa_agent_waits (migration 20261112700500: line down, billing pause,
-- new-contact cap) when it exists, otherwise this branch's whatsapp_line_down. Called by name at
-- run time, so this migration works before and after that one.
CREATE OR REPLACE FUNCTION app_private.wa_agent_tick_waits(p_session text, p_chat text, p_delivery boolean DEFAULT false) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE waits boolean;
BEGIN
  IF p_session IS NULL THEN RETURN false; END IF;
  IF to_regprocedure('app_private.wa_agent_waits(text,text,timestamptz,boolean,boolean)') IS NOT NULL THEN
    EXECUTE 'SELECT app_private.wa_agent_waits($1, $2, now(), $3, false)' INTO waits USING p_session, p_chat, p_delivery;
    RETURN coalesce(waits, false);
  END IF;
  RETURN coalesce(app_private.whatsapp_line_down(p_session), false);
END $$;

-- Would app_wa_agent_claim, app_wa_agent_delivery_claim or app_wa_agent_followup_tick do anything
-- now? The same filters those claims use, read only, so a waiting line or a chat held by an
-- uncertain or failed send does not wake the route every 5 seconds. The claims also recover
-- leases that ran out (a turn becomes failed, a send becomes uncertain), so those count too.
CREATE OR REPLACE FUNCTION public.app_wa_agent_due() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH st AS (
    SELECT s.followups_checked_at AS checked, coalesce(s.sending_off_until > now(), false) AS resting
      FROM (SELECT 1) one LEFT JOIN public.app_wa_agent_tick_state s ON s.id)
  SELECT EXISTS (SELECT 1 FROM public.app_wa_agent_jobs WHERE status = 'running' AND lease_until < now())
      OR EXISTS (SELECT 1 FROM public.app_wa_agent_jobs q
                  WHERE q.status = 'queued' AND q.run_after <= now() AND NOT app_private.wa_agent_tick_waits(q.session, q.chat_wid)
                    AND NOT EXISTS (SELECT 1 FROM public.app_wa_agent_jobs r WHERE r.session = q.session AND r.chat_wid = q.chat_wid AND r.status = 'running'))
      OR (NOT (SELECT resting FROM st) AND (
            EXISTS (SELECT 1 FROM public.app_wa_agent_outbox WHERE status = 'sending' AND lease_until < now())
         OR EXISTS (SELECT 1 FROM public.app_wa_agent_outbox q
                     WHERE q.status = 'pending' AND NOT app_private.wa_agent_tick_waits(q.session, q.chat_wid, true)
                       AND NOT EXISTS (SELECT 1 FROM public.app_wa_agent_outbox x WHERE x.session = q.session AND x.chat_wid = q.chat_wid
                                         AND (x.status IN ('sending', 'uncertain', 'failed') OR (x.job_id = q.job_id AND x.sequence < q.sequence AND x.status <> 'sent'))))
         OR (coalesce((SELECT (p.config #>> '{followups,enabled}')::boolean FROM public.app_wa_agent_policy p WHERE p.id), false)
             AND EXISTS (SELECT 1 FROM public.app_customer_outbox o
                          LEFT JOIN LATERAL (SELECT x.session, x.chat_wid FROM public.app_wa_agent_conversations x
                                              WHERE x.client_id = o.client_id ORDER BY x.updated_at DESC LIMIT 1) c ON true
                          WHERE o.status = 'held_capability_off' AND o.kind = 'sequence_step' AND o.payload->>'sequence' = 'assistant_follow_up'
                            AND o.scheduled_for <= now()
                            AND NOT app_private.wa_agent_tick_waits(c.session, c.chat_wid)
                            AND ((SELECT checked FROM st) IS NULL OR o.scheduled_for > (SELECT checked FROM st)
                                 OR (SELECT checked FROM st) <= now() - interval '1 minute')))))
$$;

-- The follow-up round as before, and the time it ran, for the due check above.
CREATE OR REPLACE FUNCTION app_private.wa_agent_followup_round(p_limit integer DEFAULT 20) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE result jsonb;
BEGIN
  result := app_private.wa_agent_followup_tick(p_limit);
  UPDATE public.app_wa_agent_tick_state SET followups_checked_at = now() WHERE id;
  RETURN result;
END $$;
CREATE OR REPLACE FUNCTION public.app_wa_agent_followup_tick(p_limit integer DEFAULT 20) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path = pg_catalog, app_private AS $$ SELECT app_private.wa_agent_followup_round(p_limit) $$;

-- The route says sending is off here: rest the delivery and follow-up part of the due check.
CREATE OR REPLACE FUNCTION app_private.wa_agent_tick_rest(p_seconds integer) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  UPDATE public.app_wa_agent_tick_state SET sending_off_until = now() + make_interval(secs => greatest(0, least(coalesce(p_seconds, 0), 3600))) WHERE id
$$;
CREATE OR REPLACE FUNCTION public.app_wa_agent_tick_rest(p_seconds integer) RETURNS void
LANGUAGE sql SECURITY INVOKER SET search_path = pg_catalog, app_private AS $$ SELECT app_private.wa_agent_tick_rest(p_seconds) $$;

REVOKE ALL ON FUNCTION public.app_wa_agent_due(), app_private.wa_agent_tick_waits(text, text, boolean),
  app_private.wa_agent_followup_round(integer), app_private.wa_agent_tick_rest(integer), public.app_wa_agent_tick_rest(integer),
  public.app_wa_agent_followup_tick(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_wa_agent_due(), app_private.wa_agent_followup_round(integer), app_private.wa_agent_tick_rest(integer),
  public.app_wa_agent_tick_rest(integer), public.app_wa_agent_followup_tick(integer) TO service_role;

DO $cron$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'app-wa-agent-tick';
    PERFORM cron.schedule('app-wa-agent-tick', '5 seconds', $job$
  select net.http_post(
    url:=rtrim((select decrypted_secret from vault.decrypted_secrets where name='app_origin'),'/')||'/api/whatsapp/agent-turn',
    headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||
      (select decrypted_secret from vault.decrypted_secrets where name='wa_agent_tick_secret')),
    body:='{"action":"tick"}'::jsonb, timeout_milliseconds:=60000)
  where public.app_wa_agent_due()
    and exists (select 1 from vault.decrypted_secrets where name='wa_agent_tick_secret')
    and exists (select 1 from vault.decrypted_secrets where name='app_origin');
$job$);
  END IF;
END $cron$;

NOTIFY pgrst, 'reload schema';
COMMIT;

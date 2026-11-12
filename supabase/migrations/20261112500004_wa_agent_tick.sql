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

-- Would app_wa_agent_claim, app_wa_agent_delivery_claim or app_wa_agent_followup_tick take
-- anything now? The same filters those claims use, read only, so a dead line or a chat held by an
-- uncertain or failed send does not wake the route every 5 seconds.
CREATE OR REPLACE FUNCTION public.app_wa_agent_due() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.app_wa_agent_jobs q
                  WHERE q.status = 'queued' AND q.run_after <= now() AND NOT app_private.whatsapp_line_down(q.session)
                    AND NOT EXISTS (SELECT 1 FROM public.app_wa_agent_jobs r WHERE r.session = q.session AND r.chat_wid = q.chat_wid AND r.status = 'running'))
      OR EXISTS (SELECT 1 FROM public.app_wa_agent_outbox q
                  WHERE q.status = 'pending' AND NOT app_private.whatsapp_line_down(q.session)
                    AND NOT EXISTS (SELECT 1 FROM public.app_wa_agent_outbox x WHERE x.session = q.session AND x.chat_wid = q.chat_wid
                                      AND (x.status IN ('sending', 'uncertain', 'failed') OR (x.job_id = q.job_id AND x.sequence < q.sequence AND x.status <> 'sent'))))
      OR (coalesce((SELECT (p.config #>> '{followups,enabled}')::boolean FROM public.app_wa_agent_policy p WHERE p.id), false)
          AND EXISTS (SELECT 1 FROM public.app_customer_outbox o
                       WHERE o.status = 'held_capability_off' AND o.kind = 'sequence_step' AND o.payload->>'sequence' = 'assistant_follow_up'
                         AND o.scheduled_for <= now()
                         AND NOT app_private.whatsapp_line_down((SELECT x.session FROM public.app_wa_agent_conversations x WHERE x.client_id = o.client_id ORDER BY x.updated_at DESC LIMIT 1))))
$$;
REVOKE ALL ON FUNCTION public.app_wa_agent_due() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_wa_agent_due() TO service_role;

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

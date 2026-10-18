-- A WhatsApp message from us handles a due WhatsApp follow-up (owner,
-- 2026-10-18).
--
-- A «متابعة واتساب» task stayed open until the rep recorded a result on it,
-- even after they had messaged the client. Now, when a person sends the client
-- a WhatsApp message (the official ManyChat line, a flow sent from Live Chat,
-- or a sales line: an alk_contacts row channel whatsapp, direction outbound,
-- outcome reply) on or after the task's due day (workspace timezone), the
-- client's open WhatsApp follow-ups are marked sent exactly as a send from the
-- app does: whatsapp_state message_sent_waiting_response, in_progress, sent_at,
-- first_whatsapp_sent_at, and a reply deadline whatsapp_wait_hours later. The
-- existing engine then takes the next step: a client reply marks the task
-- «العميل رد» (sales_intake), and no reply by the deadline completes it as
-- no_response (sales_sweep), which creates the configured next step (the
-- sequence's next message, the second attempt, or the booking call).
--
-- Bot messages, flows and broadcasts (outcome automated) do not count; a task
-- made after the message, or due on a later day, is left alone.
--
-- Backfill: open follow-ups that already got such a message are marked from
-- the latest one, unless the client wrote after it (that conversation is
-- still the rep's to answer).
BEGIN;
-- The sales lock first, as the tick and the capture queue take it before they
-- write alk_contacts: otherwise the trigger creation below can deadlock with them.
SELECT pg_advisory_xact_lock(hashtextextended('alk-sales-transaction', 0));

CREATE OR REPLACE FUNCTION alkhoyool_private.wa_followup_mark_sent(p_task uuid, p_at timestamptz, p_contact uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp AS $$
DECLARE wait int := coalesce((alkhoyool_private.sales_config()->>'whatsapp_wait_hours')::int, 24);
BEGIN
  UPDATE public.records SET data = (data - 'fired_at' - 'client_messaged_at') || jsonb_build_object(
      'whatsapp_state', 'message_sent_waiting_response',
      'followup_status', 'in_progress',
      'sent_at', p_at,
      'first_whatsapp_sent_at', coalesce(nullif(data->>'first_whatsapp_sent_at', ''), to_jsonb(p_at)#>>'{}'),
      'whatsapp_attempt_number', coalesce(nullif(data->>'whatsapp_attempt_number', '')::int, 1),
      'scheduled_datetime', p_at + make_interval(hours => wait),
      'sent_by_contact_id', p_contact)
   WHERE id = p_task AND coalesce(data->>'followup_status', 'open') IN ('open', 'in_progress')
     AND coalesce(data->>'whatsapp_state', '') <> 'message_sent_waiting_response';
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION alkhoyool_private.wa_followup_mark_sent(uuid, timestamptz, uuid) FROM PUBLIC;

-- The client's open WhatsApp follow-ups this message handles: made before it
-- and due on or before its day.
CREATE OR REPLACE FUNCTION alkhoyool_private.wa_followups_due_for(p_client uuid, p_at timestamptz) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp AS $$
  SELECT f.id FROM public.records f
   WHERE f.model_id = (SELECT id FROM public.models WHERE name = 'followups')
     AND alkhoyool_private.sales_id(f.data->'client_id') = p_client::text
     AND alkhoyool_private.sales_id(f.data->'followup_type') = 'whatsapp_follow_up'
     AND coalesce(f.data->>'followup_status', 'open') IN ('open', 'in_progress')
     AND coalesce(f.data->>'whatsapp_state', '') <> 'message_sent_waiting_response'
     AND f.created_at <= p_at
     AND nullif(f.data->>'scheduled_datetime', '') IS NOT NULL
     AND ((f.data->>'scheduled_datetime')::timestamptz AT TIME ZONE alkhoyool_private.ws_tz(alkhoyool_private.workspace_of_kind('sales')))::date
         <= (p_at AT TIME ZONE alkhoyool_private.ws_tz(alkhoyool_private.workspace_of_kind('sales')))::date
$$;
REVOKE ALL ON FUNCTION alkhoyool_private.wa_followups_due_for(uuid, timestamptz) FROM PUBLIC;

CREATE OR REPLACE FUNCTION alkhoyool_private.wa_followup_sent_trigger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp AS $$
DECLARE t uuid;
BEGIN
  BEGIN
    FOR t IN SELECT alkhoyool_private.wa_followups_due_for(NEW.client_id, NEW.arrived_at) LOOP
      PERFORM alkhoyool_private.wa_followup_mark_sent(t, NEW.arrived_at, NEW.id);
    END LOOP;
  EXCEPTION WHEN OTHERS THEN
    PERFORM alkhoyool_private.lz_alert('whatsapp_followup_sent_failed', 'error', jsonb_build_object('contact', NEW.id, 'client_id', NEW.client_id, 'error', SQLERRM, 'sqlstate', SQLSTATE));
  END;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION alkhoyool_private.wa_followup_sent_trigger() FROM PUBLIC;

DROP TRIGGER IF EXISTS zz_alk_whatsapp_followup_sent ON public.alk_contacts;
CREATE TRIGGER zz_alk_whatsapp_followup_sent AFTER INSERT ON public.alk_contacts
  FOR EACH ROW WHEN (NEW.channel = 'whatsapp' AND NEW.direction = 'outbound' AND NEW.outcome = 'reply' AND NEW.client_id IS NOT NULL)
  EXECUTE FUNCTION alkhoyool_private.wa_followup_sent_trigger();

-- Backfill: the latest such message per open follow-up, unless the client wrote after it.
DO $backfill$
DECLARE r record; n int := 0; tz text := alkhoyool_private.ws_tz(alkhoyool_private.workspace_of_kind('sales'));
BEGIN
  FOR r IN
    SELECT DISTINCT ON (f.id) f.id AS task, a.arrived_at, a.id AS contact, a.client_id
      FROM public.records f
      JOIN public.alk_contacts a ON a.client_id::text = alkhoyool_private.sales_id(f.data->'client_id')
       AND a.channel = 'whatsapp' AND a.direction = 'outbound' AND a.outcome = 'reply'
       AND a.arrived_at >= f.created_at
       AND (a.arrived_at AT TIME ZONE tz)::date >= ((f.data->>'scheduled_datetime')::timestamptz AT TIME ZONE tz)::date
     WHERE f.model_id = (SELECT id FROM public.models WHERE name = 'followups')
       AND alkhoyool_private.sales_id(f.data->'followup_type') = 'whatsapp_follow_up'
       AND coalesce(f.data->>'followup_status', 'open') IN ('open', 'in_progress')
       AND coalesce(f.data->>'whatsapp_state', '') <> 'message_sent_waiting_response'
       AND nullif(f.data->>'scheduled_datetime', '') IS NOT NULL
     ORDER BY f.id, a.arrived_at DESC
  LOOP
    CONTINUE WHEN EXISTS (SELECT 1 FROM public.alk_contacts i WHERE i.client_id = r.client_id AND i.channel = 'whatsapp'
                           AND i.direction = 'inbound' AND i.arrived_at > r.arrived_at);
    IF alkhoyool_private.wa_followup_mark_sent(r.task, r.arrived_at, r.contact) THEN n := n + 1; END IF;
  END LOOP;
  RAISE NOTICE 'WhatsApp follow-ups marked sent: %', n;
END $backfill$;

COMMIT;

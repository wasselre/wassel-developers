-- WhatsApp assistant (13 Dec 2026): a retired client gets no message that was waiting to be sent.
--
-- Retiring a client cancelled their open tasks, but messages already waiting (follow-ups, visit
-- reminders, after-visit thank-yous) stayed on hold and still went out.
--
-- 1. Retiring now also ends, in the same transaction, the client's running sequences, their held
--    messages and the assistant's replies not yet picked up for sending (reason client_retired).
--    If any of it fails the retire fails with it: never a retired client with live messages.
-- 2. The visit reminder is the one exception: the appointment stays, so its reminder stays on hold.
--    It goes out if the client is active again before the visit, and is cancelled once the visit
--    has passed. Nothing else comes back when a client is un-retired.
-- 3. The follow-up round and the delivery claim refuse a retired client too, for messages the
--    customer did not ask for. This is not a reason in wa_agent_block: un-retiring matches the
--    client's main number only, so a retired client who writes from another linked chat stays
--    retired, and the assistant must still answer them.
-- The two assistant functions are patched in place, so every earlier fix to them stays.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

CREATE OR REPLACE FUNCTION app_private.client_is_retired(p_client uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT r.data->>'is_retired' = 'true' FROM public.records r WHERE r.id = p_client), false)
$$;
REVOKE ALL ON FUNCTION app_private.client_is_retired(uuid) FROM PUBLIC, anon, authenticated;

-- The waiting messages of a client being retired. Returns how many it ended.
CREATE OR REPLACE FUNCTION app_private.client_retired_stop_messages(p_client uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE held int; pending int;
BEGIN
  -- The client's sales lock (sales_effects): a sequence or thank-you being made this second is seen below.
  PERFORM pg_advisory_xact_lock(hashtextextended('app-sales-client:' || p_client::text, 0));
  -- A follow-up round working on this client's messages finishes first, so what it queued is seen below.
  -- Sequences then messages: the order an incoming message locks them in (wa_agent_sequence_stop).
  PERFORM 1 FROM public.app_sales_sequence_runs WHERE client_id = p_client AND status = 'active' ORDER BY id FOR UPDATE;
  PERFORM 1 FROM public.app_customer_outbox WHERE client_id = p_client AND status = 'held_capability_off' ORDER BY id FOR UPDATE;
  UPDATE public.app_customer_outbox SET status = 'cancelled', cancelled_at = now(), cancel_reason = 'client_retired'
   WHERE client_id = p_client AND status = 'held_capability_off' AND kind <> 'appointment_reminder';
  GET DIAGNOSTICS held = ROW_COUNT;

  -- Written but not picked up for sending yet, and the held message each one came from.
  WITH stopped AS (
    UPDATE public.app_wa_agent_outbox SET status = 'cancelled' WHERE client_id = p_client AND status = 'pending' RETURNING job_id),
  source AS (
    UPDATE public.app_customer_outbox o SET status = 'cancelled', cancelled_at = now(), cancel_reason = 'client_retired'
      FROM stopped s JOIN public.app_wa_agent_jobs j ON j.id = s.job_id
     WHERE o.client_id = p_client AND o.status = 'queued' AND o.id::text = j.plan->>'customer_outbox_id')
  SELECT count(*) INTO pending FROM stopped;

  -- One picked up but not handed to WhatsApp ends as cancelled, not as a failure that would hold up the
  -- chat. A chat locked now is being written by a step that moves its version or checks the client itself.
  UPDATE public.app_wa_agent_conversations SET version = version + 1
   WHERE (session, chat_wid) IN (SELECT c.session, c.chat_wid FROM public.app_wa_agent_conversations c WHERE c.client_id = p_client FOR UPDATE SKIP LOCKED);
  RETURN held + pending;
END $$;
REVOKE ALL ON FUNCTION app_private.client_retired_stop_messages(uuid) FROM PUBLIC, anon, authenticated;

-- As 20261005161532, plus the two calls marked below.
CREATE OR REPLACE FUNCTION public.clients_cancel_followups_on_retire()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO pg_catalog, public, extensions, pg_temp
AS $function$
DECLARE
  v_clients_model_id uuid;
  v_followups_model_id uuid;
BEGIN
  SELECT id INTO v_clients_model_id   FROM public.models WHERE name = 'clients';
  SELECT id INTO v_followups_model_id FROM public.models WHERE name = 'followups';
  IF v_clients_model_id IS NULL OR v_followups_model_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF NEW.model_id <> v_clients_model_id THEN
    RETURN NEW;
  END IF;

  -- The client's waiting WhatsApp messages.
  PERFORM app_private.client_retired_stop_messages(NEW.id);

  UPDATE public.records f
  SET data = f.data || jsonb_build_object(
               'followup_status', 'cancelled',
               'cancel_reason', 'client_retired',
               'cancelled_at', to_char((now() AT TIME ZONE 'Asia/Riyadh')::date, 'YYYY-MM-DD'),
               'cancelled_by_system', true,
               'cancelled_by_event_type', 'client_retired'
             )
  WHERE f.model_id = v_followups_model_id
    AND f.data->>'client_id' = NEW.id::text
    AND COALESCE(NULLIF(f.data->>'followup_status',''),'open') IN ('open','in_progress','scheduled');

  -- Running sequences, after their tasks are closed above: no later step is made.
  PERFORM app_private.sales_sequence_cancel_all(NEW.id, 'client_retired', NULL);

  RETURN NEW;
END;
$function$;

-- Patch a function's live text. A pair already applied is skipped, so this file can run twice.
CREATE OR REPLACE FUNCTION pg_temp.fn_patch(p_sig text, VARIADIC p_pairs text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE def text; i int;
BEGIN
  def := pg_get_functiondef(p_sig::regprocedure);
  FOR i IN 1 .. array_length(p_pairs, 1) BY 2 LOOP
    CONTINUE WHEN position(p_pairs[i + 1] IN def) > 0;
    IF position(p_pairs[i] IN def) = 0 THEN RAISE EXCEPTION '%: text not found: %', p_sig, left(p_pairs[i], 140); END IF;
    IF position(p_pairs[i] IN substr(def, position(p_pairs[i] IN def) + 1)) > 0 THEN RAISE EXCEPTION '%: text found twice: %', p_sig, left(p_pairs[i], 140); END IF;
    def := replace(def, p_pairs[i], p_pairs[i + 1]);
  END LOOP;
  EXECUTE def;
END $$;

-- The follow-up round: a retired client's reminder for a visit still ahead is left out of the round, so it
-- takes no place in it; every other message of a retired client is cancelled.
SELECT pg_temp.fn_patch('app_private.wa_agent_followup_tick(integer)',
  $p$ AND scheduled_for<=now() AND NOT app_private.wa_agent_waits($p$,
  $p$ AND scheduled_for<=now()
     AND NOT (kind='appointment_reminder' AND app_private.client_is_retired(app_customer_outbox.client_id) AND coalesce((app_customer_outbox.payload->>'appointment_date')::timestamptz>now(),false))
     AND NOT app_private.wa_agent_waits($p$,
  $p$  PERFORM pg_advisory_xact_lock(hashtextextended('app-wa-agent:'||c.session||':'||c.chat_wid,0));$p$,
  $p$  IF app_private.client_is_retired(o.client_id) THEN
   PERFORM app_private.wa_agent_sequence_stop(o.client_id,'client_retired');
   UPDATE public.app_customer_outbox SET status='cancelled',cancelled_at=now(),cancel_reason='client_retired' WHERE id=o.id AND status='held_capability_off';
   ended:=ended+1; CONTINUE;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('app-wa-agent:'||c.session||':'||c.chat_wid,0));$p$);

-- The delivery claim: the same for one already queued. Refused here it is cancelled; refused later, in
-- wa_agent_delivery_ready, it would count as a failed delivery and hold up the chat's next replies.
SELECT pg_temp.fn_patch('app_private.wa_agent_delivery_claim()',
  $p$ IF c.version<>o.conversation_version OR NOT app_private.wa_agent_gate_or_line_down($p$,
  $p$ IF c.version<>o.conversation_version OR (coalesce((o.payload->>'followup')::boolean,false) AND app_private.client_is_retired(o.client_id)) OR NOT app_private.wa_agent_gate_or_line_down($p$);

COMMIT;

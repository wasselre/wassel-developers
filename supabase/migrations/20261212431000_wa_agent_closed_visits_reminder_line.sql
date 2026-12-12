-- WhatsApp assistant v2 (12 Dec 2026): handled visit requests, and the line a reminder goes out on.
--
-- 1. Live test on the Wassel line (12 Dec): the team marked a visit request handled, so it left the
--    turn context, but the assistant read its own older message ("I asked the team to move your
--    visit… still with the team") and told the customer it was still waiting. The turn context now
--    also carries the customer's visit requests the team closed in the last 14 days, with when, and
--    the appointment that came of it when one exists (a moved or cancelled appointment it named, or
--    an appointment booked for that project after the request).
-- 2. Appointment reminders and after-visit messages went out only on the customer's most recently
--    updated assistant chat. When that is an official line whose 24-hour window has closed, the
--    message waited forever, though another line of the same customer could send it. The sender now
--    picks the customer's most recent chat that can send now, the chat where the appointment was
--    asked for first, and waits only when no chat can send. The latest chat still decides the
--    endings: a person, a pause, an opt-out, the reply cap or a property contact there cancels it.
-- In-place patches (pg_temp.fn_patch), so every earlier fix to these functions stays.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- The customer's visit requests the team closed in the last 14 days, newest first, with their outcome.
CREATE OR REPLACE FUNCTION app_private.wa_agent_closed_visit_requests(p_client uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'project_id', r.payload->>'project_id', 'at', r.payload->>'at', 'change', r.payload->>'change',
                                               'status', r.status, 'closed_at', r.updated_at, 'appointment', b.x) ORDER BY r.updated_at DESC), '[]'::jsonb)
  FROM (SELECT * FROM public.app_wa_agent_review x
         WHERE x.client_id = p_client AND x.kind = 'visit_request' AND x.status IN ('handled', 'answered')
           AND x.updated_at > now() - interval '14 days'
         ORDER BY x.updated_at DESC LIMIT 5) r
  LEFT JOIN LATERAL (
    SELECT jsonb_build_object('id', a.id, 'at', a.data->>'appointment_date', 'status', coalesce(a.data->>'appointment_status', 'scheduled')) x
      FROM public.records a JOIN public.models m ON m.id = a.model_id AND m.name = 'appointments'
     WHERE app_private.sales_id(a.data->'client_id') = p_client::text
       AND (a.id::text = r.payload->>'appointment_id'
            OR (NOT r.payload ? 'appointment_id' AND a.created_at >= r.created_at
                AND (r.payload->>'project_id' IS NULL
                     OR app_private.wa_agent_project(app_private.sales_id(a.data->'project_id'))::text = r.payload->>'project_id')))
     ORDER BY (a.id::text = r.payload->>'appointment_id') DESC NULLS LAST,
              (coalesce(a.data->>'appointment_status', 'scheduled') IN ('scheduled', 'confirmed', 'rescheduled')) DESC, a.created_at
     LIMIT 1) b ON true
$$;
REVOKE ALL ON FUNCTION app_private.wa_agent_closed_visit_requests(uuid) FROM PUBLIC, anon, authenticated;

-- The chat a follow-up message goes out on (see 2 above). NULL when the customer has no assistant chat.
CREATE OR REPLACE FUNCTION app_private.wa_agent_followup_chat(p_client uuid, p_appointment text DEFAULT NULL)
RETURNS public.app_wa_agent_conversations
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private AS $$
DECLARE latest public.app_wa_agent_conversations; x public.app_wa_agent_conversations; why text; own_session text; own_chat text;
BEGIN
  SELECT * INTO latest FROM public.app_wa_agent_conversations WHERE client_id = p_client ORDER BY updated_at DESC LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  why := app_private.wa_agent_block(latest.session, latest.chat_wid);
  -- These end the message, as before: no other line is tried.
  IF why IN ('human', 'paused', 'opted_out', 'reply_cap', 'property_contact') THEN RETURN latest; END IF;
  -- The chat where the appointment was asked for, moved or cancelled.
  IF p_appointment IS NOT NULL THEN
    SELECT r.session, r.chat_wid INTO own_session, own_chat
      FROM public.app_wa_agent_review r JOIN public.records a ON a.id::text = p_appointment
     WHERE r.client_id = p_client AND r.kind = 'visit_request'
       AND (r.payload->>'appointment_id' = p_appointment
            OR (NOT r.payload ? 'appointment_id' AND r.created_at <= a.created_at
                AND r.payload->>'project_id' IS NOT DISTINCT FROM app_private.wa_agent_project(app_private.sales_id(a.data->'project_id'))::text))
     ORDER BY (r.payload->>'appointment_id' = p_appointment) DESC NULLS LAST, r.created_at DESC LIMIT 1;
  END IF;
  FOR x IN SELECT * FROM public.app_wa_agent_conversations c WHERE c.client_id = p_client
            ORDER BY (c.session = own_session AND c.chat_wid = own_chat) DESC NULLS LAST, c.updated_at DESC LIMIT 10 LOOP
    IF x.session = latest.session AND x.chat_wid = latest.chat_wid THEN
      IF why IS NULL THEN RETURN x; END IF;
    ELSIF app_private.wa_agent_block(x.session, x.chat_wid) IS NULL THEN
      RETURN x;
    END IF;
  END LOOP;
  -- No chat can send now: the latest one waits, as before.
  RETURN latest;
END $$;
REVOKE ALL ON FUNCTION app_private.wa_agent_followup_chat(uuid, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION pg_temp.fn_patch(p_sig text, VARIADIC p_pairs text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE def text; i int;
BEGIN
  def := pg_get_functiondef(p_sig::regprocedure);
  FOR i IN 1 .. array_length(p_pairs, 1) BY 2 LOOP
    IF position(p_pairs[i] IN def) = 0 THEN RAISE EXCEPTION '%: text not found: %', p_sig, left(p_pairs[i], 140); END IF;
    IF position(p_pairs[i] IN substr(def, position(p_pairs[i] IN def) + 1)) > 0 THEN RAISE EXCEPTION '%: text found twice: %', p_sig, left(p_pairs[i], 140); END IF;
    def := replace(def, p_pairs[i], p_pairs[i + 1]);
  END LOOP;
  EXECUTE def;
END $$;

-- 1. The context: closed visit requests next to the open ones.
SELECT pg_temp.fn_patch('app_private.wa_agent_context(uuid,uuid)',
  $p$'visit_requests',app_private.wa_agent_open_visit_requests(c.client_id),$p$,
  $p$'visit_requests',app_private.wa_agent_open_visit_requests(c.client_id),'closed_visit_requests',app_private.wa_agent_closed_visit_requests(c.client_id),$p$);

-- 2. The follow-up sender: the chat that can send, for the line wait and for the message itself.
SELECT pg_temp.fn_patch('app_private.wa_agent_followup_tick(integer)',
  $p$NOT app_private.wa_agent_waits((SELECT x.session FROM public.app_wa_agent_conversations x WHERE x.client_id=app_customer_outbox.client_id ORDER BY x.updated_at DESC LIMIT 1),(SELECT x.chat_wid FROM public.app_wa_agent_conversations x WHERE x.client_id=app_customer_outbox.client_id ORDER BY x.updated_at DESC LIMIT 1))$p$,
  $p$NOT app_private.wa_agent_waits((app_private.wa_agent_followup_chat(app_customer_outbox.client_id,app_customer_outbox.payload->>'appointment_id')).session,(app_private.wa_agent_followup_chat(app_customer_outbox.client_id,app_customer_outbox.payload->>'appointment_id')).chat_wid)$p$,
  $p$SELECT * INTO c FROM public.app_wa_agent_conversations WHERE client_id=o.client_id ORDER BY updated_at DESC LIMIT 1;$p$,
  $p$SELECT x.* INTO c FROM public.app_wa_agent_conversations x, app_private.wa_agent_followup_chat(o.client_id,o.payload->>'appointment_id') f WHERE x.session=f.session AND x.chat_wid=f.chat_wid;$p$);

COMMIT;

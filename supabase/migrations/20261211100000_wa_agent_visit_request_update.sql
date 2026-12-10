-- WhatsApp assistant v2 (11 Dec 2026): one open visit request per project, updated rather than repeated.
--
-- Live test on the Wassel line: a customer with an open visit request (Mon 5 pm) asked to visit
-- again and the assistant made a second request (Tue 5 pm). The assistant saw booked appointments
-- only, never its own requests the team had not handled yet.
--   1. The turn context carries the customer's open, future visit requests (not appointment changes).
--   2. A visit_request action may name `replaces`: that open request of the same customer is moved
--      to the new time (previous time kept in the payload) and its task follows, instead of a new
--      review item and a second task. The server picks `replaces` from the context, never the model.
-- In-place patches (pg_temp.fn_patch), so every earlier fix to these functions stays.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- The customer's open visit requests from the assistant, future ones only, soonest first.
CREATE OR REPLACE FUNCTION app_private.wa_agent_open_visit_requests(p_client uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'project_id', r.payload->>'project_id', 'at', r.payload->>'at')
                            ORDER BY (r.payload->>'at')::timestamptz), '[]'::jsonb)
  FROM (SELECT * FROM public.app_wa_agent_review x
         WHERE x.client_id = p_client AND x.kind = 'visit_request' AND x.status = 'open'
           AND NOT x.payload ? 'appointment_id'
           AND x.payload->>'at' ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}'
           AND (x.payload->>'at')::timestamptz > now()
         ORDER BY (x.payload->>'at')::timestamptz LIMIT 5) r
$$;
REVOKE ALL ON FUNCTION app_private.wa_agent_open_visit_requests(uuid) FROM PUBLIC, anon, authenticated;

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

-- 1. The context: open visit requests next to the booked appointments.
SELECT pg_temp.fn_patch('app_private.wa_agent_context(uuid,uuid)',
  $p$'appointments',app_private.wa_agent_appointments(c.client_id),$p$,
  $p$'appointments',app_private.wa_agent_appointments(c.client_id),'visit_requests',app_private.wa_agent_open_visit_requests(c.client_id),$p$);

-- 2. The commit: a visit request that replaces the customer's own open one moves it, and its task follows.
SELECT pg_temp.fn_patch('app_private.wa_agent_commit(uuid,uuid,jsonb)',
  $p$   INSERT INTO public.app_wa_agent_review(job_id,session,chat_wid,client_id,kind,payload) VALUES(j.id,j.session,j.chat_wid,c.client_id,a->>'kind',a) RETURNING id INTO rid;$p$,
  $p$   rid := NULL;
   IF a->>'kind'='visit_request' AND a ? 'replaces' AND NOT a ? 'appointment_id' THEN
    UPDATE public.app_wa_agent_review x SET payload=x.payload||jsonb_build_object('at',a->'at','project_id',a->'project_id','customer_evidence',a->'customer_evidence','previous_at',x.payload->'at','updated_job_id',j.id),updated_at=now()
     WHERE x.id::text=a->>'replaces' AND x.client_id=c.client_id AND x.kind='visit_request' AND x.status='open' AND NOT x.payload ? 'appointment_id'
       AND x.payload->>'project_id' IS NOT DISTINCT FROM a->>'project_id'
     RETURNING x.id INTO rid;
   END IF;
   IF rid IS NULL THEN
    INSERT INTO public.app_wa_agent_review(job_id,session,chat_wid,client_id,kind,payload) VALUES(j.id,j.session,j.chat_wid,c.client_id,a->>'kind',a-'replaces') RETURNING id INTO rid;
   END IF;$p$);

COMMIT;

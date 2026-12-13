-- A new customer who writes to a salesperson's own WhatsApp line is that salesperson's (owner, 13 Dec 2026).
--
-- The rule:
--   * The line's owner keeps the customer, makes the first call and answers.
--   * Off shift: both deadlines count from the owner's next shift, plus the company's own target for each.
--   * On leave: the customer stays theirs. Their cover, or the person on duty without one, makes the first call and
--     gets the reply.
--   * Gone (no longer active, not a Sales member, or a role without the clients view: sales_can_take): the usual routing,
--     for new customers and for what is still open.
--   * The open first call and the reply are always with one person. Whoever has them keeps them until they are done, also
--     when the owner comes back; only a person who goes on leave or is gone hands them on, at once, with a fresh deadline.
--   * A shared line: exactly as before.
--
-- Until now sales_intake made the customer and routed the first call like any lead: the customer went to whoever was on
-- duty. capture_line_message asked for the line's owner last, and only for a customer with no owner.
--
-- Three paths bring the same message, in any order: the webhook (app_sales_intake), the capture queue
-- (capture_line_message) and, for an ad, the ad lead (ad_lead_apply, also while capture is off). All go through
-- line_intake, which knows the message's line and whether the customer is new. A new one carries their owner and their
-- line from the first write (client_creator_keeps), so no other name is ever written on them.
-- sales_intake and sales_allocate are not changed: sales_allocate already takes a named person ('alk.sales_assign_to')
-- and already passes an absent person's task to their cover. No existing customer or task changes.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------- the rule, one question per function
-- Whose is a new customer of this line? Nobody in particular (null) for a shared line or an owner who is gone.
CREATE OR REPLACE FUNCTION app_private.line_customer_owner(p_session text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT l.owner_user_id FROM public.app_whatsapp_connections l WHERE l.session_name = p_session AND app_private.sales_can_take(l.owner_user_id)
$$;

-- Who does this person's work at this moment? Themselves; on leave their cover; null when nobody covers: the person on duty.
CREATE OR REPLACE FUNCTION app_private.line_stand_in(p_user uuid, p_at timestamptz) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH away AS (SELECT a.user_id, a.cover_user_id FROM public.app_member_absences a
                 WHERE a.workspace_id = app_private.workspace_of_kind('sales') AND a.starts_at <= p_at AND p_at < a.ends_at ORDER BY a.starts_at DESC)
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM away WHERE user_id = p_user) THEN p_user
    ELSE (SELECT w.cover_user_id FROM away w WHERE w.user_id = p_user AND app_private.sales_can_take(w.cover_user_id)
            AND NOT EXISTS (SELECT 1 FROM away b WHERE b.user_id = w.cover_user_id) LIMIT 1) END
$$;

-- When does this person's next shift start? Null while they are on shift, and when no shift is known. A shift that starts
-- during their leave does not count.
CREATE OR REPLACE FUNCTION app_private.next_shift_of(p_user uuid, p_at timestamptz) RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT CASE WHEN bool_or(w.starts_at <= p_at) THEN NULL ELSE min(w.starts_at) END
    FROM app_private.sales_windows(app_private.workspace_of_kind('sales'), p_user, NULL, p_at, p_at + interval '31 days') w
   WHERE w.ends_at > p_at AND NOT EXISTS (SELECT 1 FROM public.app_member_absences a WHERE a.workspace_id = app_private.workspace_of_kind('sales')
           AND a.user_id = p_user AND a.starts_at <= greatest(w.starts_at, p_at) AND greatest(w.starts_at, p_at) < a.ends_at)
$$;

-- Can this person work at this moment: active in Sales, and not on leave?
CREATE OR REPLACE FUNCTION app_private.line_available(p_user uuid, p_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT coalesce(app_private.sales_can_take(p_user) AND app_private.line_stand_in(p_user, p_at) = p_user, false)
$$;

-- Who makes the first call of a customer a person's own line brought? Whoever has it, while they can work; else the line's
-- owner or their cover. Null: the duty rule decides, as for any lead. Only the first task counts: a customer from a call,
-- a form or a shared line has no creation_line, and a later call or ad task has another key. p_new: the task is being made,
-- so the person on it is only sales_allocate's first pick.
CREATE OR REPLACE FUNCTION app_private.line_first_caller(p_task jsonb, p_at timestamptz, p_new boolean DEFAULT false) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT CASE WHEN NOT p_new AND app_private.line_available(x.rep, p_at) THEN x.rep
              WHEN app_private.sales_can_take(x.owner) THEN app_private.line_stand_in(x.owner, p_at) END
    FROM (SELECT app_private.lz_uuid(app_private.sales_id(c.data->'client_owner')) AS owner, app_private.lz_uuid(app_private.sales_id(p_task->'sales_rep')) AS rep
            FROM public.records c WHERE c.id = app_private.lz_uuid(app_private.sales_id(p_task->'client_id')) AND c.data->>'creation_line' IS NOT NULL
             AND p_task->>'sales_event_key' = 'initial:' || c.id::text) x
$$;

-- Who has the open first call of a customer a person's own line brought?
CREATE OR REPLACE FUNCTION app_private.line_call_holder(p_client uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.lz_uuid(app_private.sales_id(t.data->'sales_rep')) FROM public.records t JOIN public.records c ON c.id = p_client AND c.data->>'creation_line' IS NOT NULL
   WHERE t.data->>'sales_event_key' = 'initial:' || p_client::text AND coalesce(t.data->>'followup_status', 'open') IN ('open', 'in_progress') LIMIT 1
$$;

-- Who answers on a person's own line? Whoever has the open first call. A customer without one belongs to the owner, on leave
-- too, because nobody else may open that conversation. Null: the usual routing (a shared line, or an owner who is gone).
CREATE OR REPLACE FUNCTION app_private.line_reply_holder(p_session text, p_client uuid, p_at timestamptz) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT CASE WHEN l.session_name IS NULL THEN NULL
              WHEN app_private.line_available(app_private.line_call_holder(p_client), p_at) THEN app_private.line_call_holder(p_client)
              ELSE app_private.line_customer_owner(p_session) END
    FROM (SELECT 1) one LEFT JOIN public.app_whatsapp_connections l ON l.session_name = p_session AND l.owner_user_id IS NOT NULL
$$;

-- An open reply on a person's own line that must go to somebody else now: to the person with the first call, or away from
-- somebody who can't work. Null: it stays where it is.
CREATE OR REPLACE FUNCTION app_private.line_reply_moves_to(p_session text, p_client uuid, p_now_with uuid, p_at timestamptz) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT h.holder FROM (SELECT app_private.line_reply_holder(p_session, p_client, p_at) AS holder) h
   WHERE h.holder IS DISTINCT FROM p_now_with AND (h.holder = app_private.line_call_holder(p_client) OR NOT app_private.line_available(p_now_with, p_at))
$$;

-- Who gets what the assistant hands over on this line, when its settings name nobody? Null: the usual routing (a shared line,
-- an owner who is gone, or nobody on duty).
CREATE OR REPLACE FUNCTION app_private.line_handover_person(p_session text, p_client uuid, p_at timestamptz DEFAULT now()) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT CASE WHEN o.owner IS NULL THEN NULL
    ELSE coalesce(app_private.line_stand_in(o.owner, p_at), (SELECT r.assigned_user_id FROM app_private.response_route(app_private.workspace_of_kind('sales'), p_client, p_at) r)) END
    FROM (SELECT app_private.line_customer_owner(p_session) AS owner) o
$$;

-- The first call when the line's owner makes it and is off shift: from their next shift. No row otherwise.
CREATE OR REPLACE FUNCTION app_private.line_first_call_due(p_task jsonb, p_at timestamptz, OUT opens timestamptz, OUT due timestamptz) RETURNS SETOF record
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT s.opens, s.opens + make_interval(mins => (app_private.sr_rule(app_private.workspace_of_kind('sales'), 'new_lead_first_call')->>'target_minutes')::int)
    FROM (SELECT app_private.next_shift_of(f.who, p_at) AS opens
            FROM (SELECT app_private.line_first_caller(p_task, p_at) AS who) f
            JOIN public.records c ON c.id = app_private.lz_uuid(app_private.sales_id(p_task->'client_id')) AND app_private.sales_id(c.data->'client_owner') = f.who::text) s
   WHERE s.opens IS NOT NULL
$$;

-- response_due for a message on a line: from the owner's next shift when they hold the reply and are off shift.
CREATE OR REPLACE FUNCTION app_private.line_response_due(p_ws uuid, p_company text, p_client uuid, p_at timestamptz,
  OUT due_at timestamptz, OUT coverage text, OUT outside_hours boolean, OUT next_open timestamptz) RETURNS record
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE d record; owner uuid := CASE WHEN p_company LIKE 'waha:%' THEN app_private.line_customer_owner(substr(p_company, 6)) END; opens timestamptz; target int;
BEGIN
  SELECT * INTO d FROM app_private.response_due(p_ws, p_at);
  due_at := d.due_at; coverage := d.coverage; outside_hours := d.outside_hours; next_open := d.next_open;
  IF owner IS NULL OR app_private.line_reply_holder(substr(p_company, 6), p_client, p_at) IS DISTINCT FROM owner OR NOT app_private.line_available(owner, p_at) THEN RETURN; END IF;
  opens := app_private.next_shift_of(owner, p_at);
  target := coalesce(app_private.sr_rule(p_ws, 'message_reply')->>'target_minutes', app_private.ws_ops(p_ws)->'targets'->>'message_response_minutes')::int;
  IF opens IS NOT NULL AND target IS NOT NULL THEN due_at := opens + make_interval(mins => target); next_open := opens; END IF;
END $$;

-- ---------------------------------------------------------------- one door for a WhatsApp message
CREATE OR REPLACE FUNCTION app_private.line_intake(p_event text, p_source text, p_data jsonb, p_session text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE cid uuid; keeper uuid := app_private.line_customer_owner(p_session);
BEGIN
  IF keeper IS NULL THEN RETURN app_private.sales_intake(p_event, p_source, p_data); END IF;
  -- The lock sales_intake takes, taken before looking: of two messages at the same moment, the second sees the first's customer.
  PERFORM pg_advisory_xact_lock(hashtextextended('app-sales-transaction', 0));
  IF app_private.lz_client_by_phone(public.ksa_phone_canon(p_data->>'phone')) IS NOT NULL THEN RETURN app_private.sales_intake(p_event, p_source, p_data); END IF;
  BEGIN
    PERFORM set_config('alk.sales_line_client', p_session, true);
    IF app_private.line_stand_in(keeper, now()) IS NOT NULL THEN
      PERFORM set_config('alk.sales_assign_to', keeper::text, true);
      PERFORM set_config('alk.sales_assign_rule', 'line_owner', true);
    END IF;
    cid := app_private.sales_intake(p_event, p_source, p_data);
  EXCEPTION WHEN OTHERS THEN
    PERFORM set_config('alk.sales_line_client', '', true); PERFORM set_config('alk.sales_assign_to', '', true); PERFORM set_config('alk.sales_assign_rule', '', true);
    RAISE;
  END;
  PERFORM set_config('alk.sales_line_client', '', true); PERFORM set_config('alk.sales_assign_to', '', true); PERFORM set_config('alk.sales_assign_rule', '', true);
  RETURN cid;
END $$;

-- The sales line a stored message came to; null for any other event.
CREATE OR REPLACE FUNCTION app_private.line_of_event(p_event text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT (app_private.capture_line_of(m.device_id)).session_name FROM public.chat_messages m
   WHERE p_event LIKE 'whatsapp%:%' AND m.id = substr(p_event, strpos(p_event, ':') + 1) AND m.flow = 'in'
$$;

REVOKE ALL ON FUNCTION app_private.line_customer_owner(text), app_private.line_stand_in(uuid, timestamptz), app_private.next_shift_of(uuid, timestamptz),
  app_private.line_available(uuid, timestamptz), app_private.line_first_caller(jsonb, timestamptz, boolean), app_private.line_call_holder(uuid),
  app_private.line_reply_holder(text, uuid, timestamptz), app_private.line_reply_moves_to(text, uuid, uuid, timestamptz), app_private.line_handover_person(text, uuid, timestamptz),
  app_private.line_first_call_due(jsonb, timestamptz), app_private.line_response_due(uuid, text, uuid, timestamptz),
  app_private.line_intake(text, text, jsonb, text), app_private.line_of_event(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.line_intake(text, text, jsonb, text), app_private.line_of_event(text) TO service_role;

-- The webhook's door: the same signature and rights as before.
CREATE OR REPLACE FUNCTION public.app_sales_intake(p_event text, p_source text, p_data jsonb) RETURNS uuid
LANGUAGE sql SET search_path TO 'pg_catalog', 'app_private', 'pg_temp' AS $function$
  SELECT CASE WHEN p_source IN ('whatsapp', 'whatsapp_ad') THEN app_private.line_intake(p_event, p_source, p_data, app_private.line_of_event(p_event))
              ELSE app_private.sales_intake(p_event, p_source, p_data) END $function$;

-- ---------------------------------------------------------------- the places that ask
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

-- The customer's first write names their owner and their line, as it already does for a client somebody adds by hand.
SELECT pg_temp.fn_patch('app_private.client_creator_keeps()',
  $p$BEGIN
  IF pg_trigger_depth() > 1 OR$p$,
  $p$BEGIN
  IF nullif(current_setting('alk.sales_line_client', true), '') IS NOT NULL AND EXISTS (SELECT 1 FROM public.models m WHERE m.id = NEW.model_id AND m.name = 'clients') THEN
    me := app_private.line_customer_owner(current_setting('alk.sales_line_client', true));
    IF me IS NOT NULL THEN
      NEW.data := NEW.data || jsonb_build_object('client_owner', me, 'creation_line', current_setting('alk.sales_line_client', true),
        'ownership_project_id', NEW.data->'main_project_id', 'routing_project_changed', false);
    END IF;
    RETURN NEW;
  END IF;
  IF pg_trigger_depth() > 1 OR$p$);

-- An ad's customer, when the queue is first or the webhook's call failed; and an ad on an open first call keeps its deadline.
SELECT pg_temp.fn_patch('app_private.ad_lead_apply(jsonb)',
  $p$measured boolean := false;$p$, $p$measured boolean := false; own record;$p$,
  $p$cid := app_private.sales_intake('whatsapp:' || v_key, 'whatsapp_ad',$p$, $p$cid := app_private.line_intake('whatsapp:' || v_key, 'whatsapp_ad',$p$,
  $p$'project_id', v_proj, 'main_project_id', v_proj)));$p$, $p$'project_id', v_proj, 'main_project_id', v_proj)), app_private.line_of_event('whatsapp:' || v_key));$p$,
  $p$INTO v_sched, v_due, v_inside FROM app_private.sr_due(ws, rule, v_at) s; END IF;$p$,
  $p$INTO v_sched, v_due, v_inside FROM app_private.sr_due(ws, rule, v_at) s; END IF;
    IF rule IS NOT NULL AND t.id IS NOT NULL THEN
      SELECT * INTO own FROM app_private.line_first_call_due(t.data, v_at);
      IF own.opens IS NOT NULL THEN v_sched := own.opens; v_due := own.due; v_inside := false; END IF;
    END IF;$p$);

-- The first call's time.
SELECT pg_temp.fn_patch('app_private.service_task_timing()',
  $p$lk jsonb := '{}'::jsonb;$p$, $p$lk jsonb := '{}'::jsonb; own record;$p$,
  $p$  SELECT * INTO t FROM app_private.sr_due(ws, sr, arrival);$p$,
  $p$  SELECT * INTO t FROM app_private.sr_due(ws, sr, arrival);
  IF what = 'new_lead_first_call' THEN
    SELECT * INTO own FROM app_private.line_first_call_due(NEW.data, arrival);
    IF own.opens IS NOT NULL THEN t.scheduled_at := own.opens; t.due_at := own.due; t.inside := false; END IF;
  END IF;$p$);

-- The first call's person. Every minute duty_tick asks again for a call whose person is not on duty.
SELECT pg_temp.fn_patch('app_private.duty_assign_task(uuid,text,timestamptz)',
  $p$v_name text; due timestamptz;$p$, $p$v_name text; due timestamptz; own uuid;$p$,
  $p$nullif(app_private.sales_id(c->'client_id'),'')::uuid, at, p_task);
$p$,
  $p$nullif(app_private.sales_id(c->'client_id'),'')::uuid, at, p_task);
  own := app_private.line_first_caller(c, coalesce(p_at, now()), p_reason = 'created');
  IF own IS NOT NULL THEN
    x.user_id := own; x.rule := 'line_owner'; x.routed_at := at;
    -- They already have it: nothing is rewritten, and they get the same notices as a person on duty.
    IF app_private.sales_id(c->'sales_rep') = own::text THEN c := c || jsonb_build_object('service_duty', v_duty, 'service_duty_holder', own); END IF;
  END IF;
$p$);

-- Somebody with such a first call goes on leave or is gone: it is handed on at once, not at their next shift, and the
-- customer does not wait for that shift: the deadline is today's, if that is sooner.
CREATE OR REPLACE FUNCTION app_private.line_calls_handed_on(p_now timestamptz) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ws uuid := app_private.workspace_of_kind('sales'); t record; d record; n int := 0; taker uuid;
BEGIN
  -- It runs every minute: the open tasks first (indexed), and each person is asked about once.
  FOR t IN WITH calls AS MATERIALIZED (
      SELECT r.id, app_private.lz_uuid(app_private.sales_id(r.data->'sales_rep')) AS rep FROM public.records r
        JOIN public.records c ON c.id = app_private.lz_uuid(app_private.sales_id(r.data->'client_id')) AND c.data->>'creation_line' IS NOT NULL
       WHERE r.model_id = (SELECT m.id FROM public.models m WHERE m.name = 'followups') AND coalesce(r.data->>'followup_status', 'open') = 'open'
         AND r.data->>'sales_event_key' LIKE 'initial:%' AND nullif(r.data->>'call_started_at', '') IS NULL AND r.data->>'service_responsible' LIKE 'duty:%'),
    people AS MATERIALIZED (SELECT DISTINCT c.rep FROM calls c),
    absent AS MATERIALIZED (SELECT p.rep FROM people p WHERE NOT app_private.line_available(p.rep, p_now))
    SELECT x.id, x.rep FROM calls x JOIN absent a ON a.rep IS NOT DISTINCT FROM x.rep LIMIT 200 LOOP
    taker := app_private.duty_assign_task(t.id, 'handover', p_now);
    IF taker IS NULL OR taker = t.rep THEN CONTINUE; END IF; -- nobody is there yet: asked again in a minute
    n := n + 1;
    SELECT * INTO d FROM app_private.sr_due(ws, app_private.sr_rule(ws, 'new_lead_first_call'), p_now);
    UPDATE public.records SET data = data || jsonb_build_object('scheduled_datetime', d.scheduled_at, 'service_due_at', d.due_at, 'service_inside_hours', d.inside)
     WHERE id = t.id AND (data->>'service_due_at')::timestamptz > d.due_at;
  END LOOP;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION app_private.line_calls_handed_on(timestamptz) FROM PUBLIC, anon, authenticated;
SELECT pg_temp.fn_patch('app_private.duty_tick(timestamptz)',
  $p$  captured := app_private.capture_imported_calls(p_now);$p$, $p$  captured := app_private.capture_imported_calls(p_now);
  handed := app_private.line_calls_handed_on(p_now);$p$);

-- The reply: its holder before anybody is told (the notice at the end goes to r.assigned_user_id), and its deadline.
SELECT pg_temp.fn_patch('app_private.response_open(uuid,text,text,text,uuid,uuid[],timestamptz,timestamptz,text,text)',
  $p$app_private.response_due(p_ws, p_clock);$p$, $p$app_private.line_response_due(p_ws, p_company, p_client, p_clock);$p$,
  $p$  SELECT * INTO r FROM app_private.response_route(p_ws, p_client, p_clock);$p$,
  $p$  SELECT * INTO r FROM app_private.response_route(p_ws, p_client, p_clock);
  IF p_company LIKE 'waha:%' AND app_private.line_reply_holder(substr(p_company, 6), p_client, p_clock) IS NOT NULL THEN
    r.assigned_user_id := app_private.line_reply_holder(substr(p_company, 6), p_client, p_clock); r.backup_user_id := NULL; r.rule := 'line_owner';
  END IF;$p$);
SELECT pg_temp.fn_patch('app_private.response_arrival(uuid,text,text,text,uuid,uuid,timestamptz)',
  $p$app_private.response_due(p_ws, p_at);$p$, $p$app_private.line_response_due(p_ws, p_company, coalesce(o.client_id, p_client), p_at);$p$);

-- An open reply goes with the first call, and away from somebody who can't work; the next person is told, with a deadline of
-- their own if that is sooner. Until now nobody took over a reply on a person's own line.
SELECT pg_temp.fn_patch('app_private.response_tick(timestamptz)',
  $p$sr jsonb; v_duty text;$p$, $p$sr jsonb; line_to uuid; line_due timestamptz; v_duty text;$p$,
  $p$  ops := app_private.ws_ops(ws); tz := app_private.ws_tz(ws);$p$, $p$  -- The first calls first, so a reply never goes to another person than its call.
  PERFORM app_private.line_calls_handed_on(p_now);
  ops := app_private.ws_ops(ws); tz := app_private.ws_tz(ws);$p$,
  $p$    IF NOT app_private.wa_line_owned(o.company_number) AND r.assigned_user_id IS NOT NULL$p$,
  $p$    IF app_private.wa_line_owned(o.company_number) THEN
      line_to := app_private.line_reply_moves_to(substr(o.company_number, 6), o.client_id, o.assigned_user_id, p_now);
      -- The owner is gone and no first call says who: the person the usual routing names.
      IF line_to IS NULL AND NOT app_private.line_available(o.assigned_user_id, p_now) AND app_private.line_reply_holder(substr(o.company_number, 6), o.client_id, p_now) IS NULL THEN
        line_to := r.assigned_user_id;
      END IF;
      IF line_to IS NOT NULL THEN
        line_due := CASE WHEN o.status = 'open' AND o.due_at > p_now THEN least(o.due_at, (SELECT ld.due_at FROM app_private.line_response_due(ws, o.company_number, o.client_id, p_now) ld)) ELSE o.due_at END;
        UPDATE public.app_response_obligations SET assigned_user_id = line_to, backup_user_id = NULL, due_at = line_due, updated_at = now(),
          events = events || jsonb_build_array(jsonb_build_object('at', p_now, 'event', 'reassigned', 'rule', 'line_owner', 'user', line_to, 'previous', o.assigned_user_id, 'due_at', line_due))
        WHERE id = o.id;
        o.assigned_user_id := line_to; o.backup_user_id := NULL; o.due_at := line_due;
        reassigned := reassigned + 1;
        IF o.status = 'open' THEN PERFORM app_private.duty_notify_obligation(ws, o.id, line_to, p_now); END IF;
      END IF;
    ELSIF r.assigned_user_id IS NOT NULL$p$);

-- The same notice, naming the line the customer is waiting on, and the day when the deadline is not today.
SELECT pg_temp.fn_patch('app_private.duty_notify_obligation(uuid,uuid,uuid,timestamptz)',
  $p$name text; tz text := app_private.ws_tz(p_ws);$p$, $p$name text; tz text := app_private.ws_tz(p_ws); line public.app_whatsapp_connections; on_en text := 'on the official WhatsApp'; on_ar text := 'على واتساب الرسمي'; day_en text := ''; day_ar text := '';$p$,
  $p$  RETURN app_private.lz_notify(p_user, 'level_zero_duty_whatsapp',$p$,
  $p$  SELECT * INTO line FROM public.app_whatsapp_connections l WHERE o.company_number = 'waha:' || l.session_name AND l.owner_user_id IS NOT NULL;
  IF line.owner_user_id = p_user THEN on_en := 'on your own WhatsApp line'; on_ar := 'من خط واتساب الخاص بك';
  ELSIF line.session_name IS NOT NULL THEN
    on_en := 'on the WhatsApp line "' || coalesce(nullif(line.label_en, ''), line.label_ar) || '"'; on_ar := 'من خط واتساب «' || coalesce(nullif(line.label_ar, ''), line.label_en) || '»';
  END IF;
  IF line.session_name IS NOT NULL AND (o.due_at AT TIME ZONE tz)::date > (p_at AT TIME ZONE tz)::date THEN
    day_en := ' on ' || to_char(o.due_at AT TIME ZONE tz, 'FMDay');
    day_ar := ' يوم ' || (ARRAY['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'])[extract(dow FROM o.due_at AT TIME ZONE tz)::int + 1];
  END IF;
  RETURN app_private.lz_notify(p_user, 'level_zero_duty_whatsapp',$p$,
  $p$'A customer is waiting on the official WhatsApp.' ELSE 'Reply on the official WhatsApp by ' || to_char(o.due_at AT TIME ZONE tz, 'HH24:MI') ||$p$,
  $p$'A customer is waiting ' || on_en || '.' ELSE 'Reply ' || on_en || ' by ' || to_char(o.due_at AT TIME ZONE tz, 'HH24:MI') || day_en ||$p$,
  $p$'عميل ينتظر الرد على واتساب الرسمي.' ELSE 'الرد على واتساب الرسمي قبل ' || to_char(o.due_at AT TIME ZONE tz, 'HH24:MI') ||$p$,
  $p$'عميل ينتظر الرد ' || on_ar || '.' ELSE 'الرد ' || on_ar || ' قبل ' || to_char(o.due_at AT TIME ZONE tz, 'HH24:MI') || day_ar ||$p$);

SELECT pg_temp.fn_patch('app_private.capture_line_message(public.chat_messages)',
  $p$human boolean := false; who uuid;$p$, $p$human boolean := false; keeper uuid; who uuid;$p$,
  $p$      cid := app_private.sales_intake('whatsapp:' || p.id,$p$, $p$      cid := app_private.line_intake('whatsapp:' || p.id,$p$,
  $p$'project_id', ad->'resolved'->>'project_id')));$p$, $p$'project_id', ad->'resolved'->>'project_id')), line.session_name);$p$,
  $p$    -- A client this message brought belongs to the owner of the line it came to.
    -- The queue runs outside any trigger, so sales_guard asks to be told.
    IF cid IS NOT NULL AND line.owner_user_id IS NOT NULL THEN
      PERFORM set_config('alk.sales_line_owner', 'true', true);
      UPDATE public.records SET data = data || jsonb_build_object('client_owner', line.owner_user_id, 'creation_line', line.session_name)
       WHERE id = cid AND created_at >= at AND nullif(app_private.sales_id(data->'client_owner'),'') IS NULL;
      PERFORM set_config('alk.sales_line_owner', 'false', true);
    END IF;
$p$, '',
  $p$    IF line.owner_user_id IS NOT NULL THEN
      UPDATE public.app_response_obligations SET assigned_user_id = line.owner_user_id, backup_user_id = NULL,
        events = events || jsonb_build_array(jsonb_build_object('at', at, 'event', 'assigned', 'rule', 'line_owner', 'user', line.owner_user_id, 'line', line.session_name))
       WHERE id = oid AND assigned_user_id IS DISTINCT FROM line.owner_user_id AND status IN ('open','late_open');$p$,
  $p$    -- A reply that was already open: it moves only as the clock would move it.
    keeper := (SELECT app_private.line_reply_moves_to(line.session_name, cid, o.assigned_user_id, now()) FROM public.app_response_obligations o WHERE o.id = oid);
    IF keeper IS NOT NULL THEN
      UPDATE public.app_response_obligations SET assigned_user_id = keeper, backup_user_id = NULL,
        events = events || jsonb_build_array(jsonb_build_object('at', at, 'event', 'assigned', 'rule', 'line_owner', 'user', keeper, 'line', line.session_name))
       WHERE id = oid AND status IN ('open','late_open');
      IF FOUND THEN PERFORM app_private.duty_notify_obligation(ws, oid, keeper, now()); END IF;$p$);
COMMIT;

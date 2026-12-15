-- WhatsApp assistant (28 Dec 2026): four repairs.
--
-- 1. A turn refused at saving (a newer message, a colleague, changed settings) lost the customer's stop with it.
--    Its stop, and nothing else of it, is now written, at the time of the message that turn answered.
-- 2. Two things touching one client at the same moment could lose a hand-over's task. One held the client's record
--    and waited for the sales lock ('app-sales-transaction'); the other held the sales lock and waited for that
--    record (sales_allocate). What the assistant's turn does now, for whoever shares these locks:
--      1  It takes the chat lock 'app-wa-agent:<session>:<chat>' (several: sorted), then app_wa_agent_conversations.
--      2  If it will touch sales (wa_agent_plan_touches_sales: a sales record, a hand-over, a stop, a lead status, or a
--         reply while follow-ups are on; a reply with follow-ups off never does), it takes 'app-sales-transaction' and then tries the
--         client's record, the client's open tasks and the units of a reservation without waiting. If one is
--         busy it lets go of all of them, the sales lock too, rests 20 ms and starts step 2 again, three seconds in
--         all. So it never waits for a record while it holds the sales lock, and never for the sales lock while it holds a
--         record: it fits people who lock a record first (a save, a reservation screen) and those who lock sales first.
--      3  After three seconds in vain it goes on without: the reply, the pause and the stop are saved, each sales task
--         gets a quarter of a second, and one that fails is made later (3. below).
--      4  Only then 'app-sales-client:<client>', new sales records, sequences and the two outboxes.
--      5  app_private.wa_stop_lock with app_whatsapp_opt_outs (by chat_wid).
--      6  app_whatsapp_flow_runs (by id).
-- 3. A sales task that still could not be made (a hand-over, a call-back, financing, a question, a visit, a hot lead, a
--    check-in later) is kept and tried again, in a transaction of its own, never as a second task.
-- 4. A turn refused only because the client's data or the assistant's settings changed left the customer without an
--    answer, and step 2 makes the first more frequent. The chat is now queued once more, so the assistant answers by the
--    new data and settings; refused that way again, a person gets the chat and the customer is told, in the line of the
--    reply limit. Never a third time.
-- Also: a person's undo of a stop checks on its own who may see a chat that has no client.
-- The live functions are patched in place, so every earlier fix to them stays.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- the message a turn answered
-- The server names the message; it counts only as a customer's message of this chat and line, not from the future.
CREATE OR REPLACE FUNCTION app_private.wa_agent_answered_at(p_session text, p_chat text, p_message text) RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT m.date FROM public.chat_messages m
   WHERE m.id = p_message AND m.chat_wid = p_chat AND m.device_id = p_session AND m.flow = 'in' AND m.date <= now()
$$;
REVOKE ALL ON FUNCTION app_private.wa_agent_answered_at(text, text, text) FROM PUBLIC, anon, authenticated;

-- A stop from before the customer came back is over, and so is one said by the turn that answers their START.
CREATE OR REPLACE FUNCTION app_private.wa_agent_stop_counts(p_chat text, p_message text, p_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT p_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.app_whatsapp_opt_backs b WHERE b.chat_wid = p_chat AND (b.back_at > p_at OR b.message_id = p_message))
$$;
REVOKE ALL ON FUNCTION app_private.wa_agent_stop_counts(text, text, timestamptz) FROM PUBLIC, anon, authenticated;

-- Writes a customer's stop for all their chats: the one place the assistant does. True when it counts in this chat.
-- confirmation_ref is left alone: app_wa_opt_out_confirm decides, once, whether the customer is told.
CREATE OR REPLACE FUNCTION app_private.wa_agent_stop_write(p_chat text, p_message text, p_at timestamptz) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_chats text[];
BEGIN
  IF NOT app_private.wa_agent_stop_counts(p_chat, p_message, p_at) THEN RETURN false; END IF;
  v_chats := ARRAY(SELECT x FROM app_private.wa_client_chats(p_chat) x ORDER BY x);
  PERFORM app_private.wa_stop_lock(v_chats);
  INSERT INTO public.app_whatsapp_opt_outs(chat_wid, chat_record_id, source, note, opted_out_at)
  SELECT w, (app_private.wa_chat_records(w))[1], 'keyword', 'The customer asked the WhatsApp assistant to stop.', p_at
    FROM unnest(v_chats) w
   WHERE NOT EXISTS (SELECT 1 FROM public.app_whatsapp_opt_backs b WHERE b.chat_wid = w AND b.back_at > p_at)
   ORDER BY w
  -- Staff see a stop through its conversation record, so a row without one gets it. An older stop never moves the time back.
  ON CONFLICT (chat_wid) DO UPDATE SET opted_out_at = greatest(app_whatsapp_opt_outs.opted_out_at, EXCLUDED.opted_out_at),
      chat_record_id = coalesce(app_whatsapp_opt_outs.chat_record_id, EXCLUDED.chat_record_id)
   WHERE app_whatsapp_opt_outs.opted_out_at < EXCLUDED.opted_out_at OR (app_whatsapp_opt_outs.chat_record_id IS NULL AND EXCLUDED.chat_record_id IS NOT NULL);
  -- A way back may have been saved while this waited for the lock.
  RETURN EXISTS (SELECT 1 FROM public.app_whatsapp_opt_outs o WHERE o.chat_wid = p_chat);
END $$;
REVOKE ALL ON FUNCTION app_private.wa_agent_stop_write(text, text, timestamptz) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------- the sales lock before the first sales row
-- Whether a plan makes or changes a sales record. The other actions, and a plain reply, touch none.
CREATE OR REPLACE FUNCTION app_private.wa_agent_plan_sells(p_plan jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_plan->'actions') = 'array' THEN p_plan->'actions' ELSE '[]' END) a
    WHERE a->>'kind' IN ('reserve_request', 'callback_request', 'financing', 'question', 'visit_request', 'visit_report')
       OR (a->>'kind' = 'lead_status' AND a->>'status' IN ('hot', 'not_now'))
       OR (a->>'kind' = 'handoff' AND a->>'task' IS DISTINCT FROM 'false'))
$$;
REVOKE ALL ON FUNCTION app_private.wa_agent_plan_sells(jsonb) FROM PUBLIC, anon, authenticated;

-- Whether saving this plan can reach sales at all: a sales record (above), a hand-over, a stop or a lead status (each
-- ends the client's follow-up runs, whose tasks are sales records), or a reply while follow-ups are on (it starts them
-- again, and starting ends the client's other runs). Only these take the sales lock before the client's record; a reply
-- with follow-ups off never does.
CREATE OR REPLACE FUNCTION app_private.wa_agent_plan_touches_sales(p_plan jsonb) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.wa_agent_plan_sells(p_plan)
      OR EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_plan->'actions') = 'array' THEN p_plan->'actions' ELSE '[]' END) a
                  WHERE a->>'kind' IN ('handoff', 'stop', 'lead_status'))
      OR (nullif(p_plan->>'reply', '') IS NOT NULL
          AND coalesce((SELECT (x.config #>> '{followups,enabled}')::boolean FROM public.app_wa_agent_policy x WHERE x.id), false))
$$;
REVOKE ALL ON FUNCTION app_private.wa_agent_plan_touches_sales(jsonb) FROM PUBLIC, anon, authenticated;

-- Takes the sales lock with the rows the turn needs beside it: the client's record, their open tasks (a call-back or a
-- visit brings one forward) and the units a reservation names.
-- False when that did not work within three seconds. Whoever holds the lock keeps it to the end of their transaction
-- (the minute clock, app_ops_tick, for its whole round), and a request is cut off after eight: the turn must not die
-- waiting. Without it the caller goes on, and only the steps that catch their own failure wait less
-- (wa_agent_sales_wait): a failed one leaves its alert as before, and the task is tried again by the timer.
-- The rows are not waited for (NOWAIT): a busy one, and everything is let go (the block is undone, and its locks with it) and asked
-- for again: whoever saves a client, a task or a unit
-- holds its row and then asks for the sales lock, so waiting for a row while holding the lock would be a deadlock.
CREATE OR REPLACE FUNCTION app_private.wa_agent_sales_lock(p_client uuid DEFAULT NULL, p_units text[] DEFAULT '{}') RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_was text := current_setting('lock_timeout'); v_got boolean := false; v_end timestamptz := clock_timestamp() + interval '3 seconds'; v_left integer;
BEGIN
  LOOP
    v_left := extract(epoch FROM v_end - clock_timestamp()) * 1000;
    EXIT WHEN v_got OR v_left < 10;
    BEGIN
      PERFORM set_config('lock_timeout', v_left || 'ms', true);
      PERFORM pg_advisory_xact_lock(hashtextextended('app-sales-transaction', 0));
      PERFORM 1 FROM public.records r WHERE r.id = p_client FOR NO KEY UPDATE NOWAIT;
      PERFORM 1 FROM public.records r WHERE r.model_id = (SELECT m.id FROM public.models m WHERE m.name = 'followups') AND app_private.sales_id(r.data->'client_id') = p_client::text
        AND coalesce(r.data->>'followup_status', 'open') IN ('open', 'in_progress', 'scheduled') ORDER BY r.id FOR NO KEY UPDATE NOWAIT;
      PERFORM 1 FROM public.records r WHERE r.id = ANY (ARRAY(SELECT app_private.lz_uuid(u) FROM unnest(p_units) u)) ORDER BY r.id FOR KEY SHARE NOWAIT;
      v_got := true;
    EXCEPTION WHEN deadlock_detected OR lock_not_available THEN PERFORM pg_sleep(0.02);
    END;
  END LOOP;
  PERFORM set_config('lock_timeout', v_was, true);
  PERFORM set_config('alk.wa_sales_busy', CASE WHEN v_got THEN '' ELSE v_was END, true);
  RETURN v_got;
END $$;
REVOKE ALL ON FUNCTION app_private.wa_agent_sales_lock(uuid, text[]) FROM PUBLIC, anon, authenticated;

-- Inside a block that catches its failure, first true and last false: a quarter of a second a lock, when
-- wa_agent_sales_lock has already waited in vain. Nothing otherwise. A block that fails takes its own setting back with
-- it, so the rest of the turn (the reply, the pause, the stop) always has the full wait.
CREATE OR REPLACE FUNCTION app_private.wa_agent_sales_wait(p_short boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE v_full text := nullif(current_setting('alk.wa_sales_busy', true), '');
BEGIN
  IF v_full IS NOT NULL THEN PERFORM set_config('lock_timeout', CASE WHEN p_short THEN '250ms' ELSE v_full END, true); END IF;
END $$;
REVOKE ALL ON FUNCTION app_private.wa_agent_sales_wait(boolean) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------- sales tasks still to be made
-- What a turn promised and Sales could not take at that moment. `data` holds the customer's words, as the task and the
-- review row do; rows are kept, finished ones too, and nobody signed in can read them.
CREATE TABLE IF NOT EXISTS public.app_wa_agent_task_retries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event text NOT NULL UNIQUE,
  -- review: a question, a visit request or a visit report; its row in app_wa_agent_review says what to make.
  kind text NOT NULL CHECK (kind IN ('handover', 'callback', 'financing', 'hot_lead', 'recontact', 'review')),
  client_id uuid NOT NULL,
  data jsonb NOT NULL DEFAULT '{}',
  error text,
  attempts integer NOT NULL DEFAULT 0,
  next_at timestamptz NOT NULL DEFAULT now() + interval '5 seconds',
  -- made: the task exists. handled: a person closed the review row first. too_old: a hot lead or a check-in later after
  -- a day. customer_wrote: a check-in later, when the customer came back by themselves. failed: gave up, with an alert.
  outcome text CHECK (outcome IN ('made', 'client_retired', 'client_gone', 'handled', 'customer_wrote', 'too_old', 'failed')),
  task_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  done_at timestamptz
);
CREATE INDEX IF NOT EXISTS app_wa_agent_task_retries_due ON public.app_wa_agent_task_retries(next_at) WHERE done_at IS NULL;
ALTER TABLE public.app_wa_agent_task_retries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_wa_agent_task_retries FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_wa_agent_task_retries TO service_role;

-- Keeps a task that could not be made. True the first time, when its alert is due; a retry that fails again is only
-- counted. It never fails itself: it runs where a failure is being caught, and the turn must still be saved.
CREATE OR REPLACE FUNCTION app_private.wa_agent_task_later(p_kind text, p_client uuid, p_event text, p_data jsonb, p_error text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF current_setting('alk.wa_task_retry', true) IS NOT DISTINCT FROM 'on' THEN
    UPDATE public.app_wa_agent_task_retries SET error = left(p_error, 500) WHERE event = p_event;
    RETURN false;
  END IF;
  IF p_client IS NOT NULL AND p_event IS NOT NULL THEN
    INSERT INTO public.app_wa_agent_task_retries(event, kind, client_id, data, error) VALUES (p_event, p_kind, p_client, coalesce(p_data, '{}'), left(p_error, 500))
    -- A visit request moved after its first task was made, and failing now, starts again.
    ON CONFLICT (event) DO UPDATE SET data = EXCLUDED.data, error = EXCLUDED.error, attempts = 0, next_at = EXCLUDED.next_at, outcome = NULL, task_id = NULL, created_at = EXCLUDED.created_at, done_at = NULL
      WHERE app_wa_agent_task_retries.done_at IS NOT NULL;
  END IF;
  RETURN true;
EXCEPTION WHEN OTHERS THEN RETURN true;
END $$;
REVOKE ALL ON FUNCTION app_private.wa_agent_task_later(text, uuid, text, jsonb, text) FROM PUBLIC, anon, authenticated;

-- The turn's plain sales tasks, as wa_agent_commit made them one by one: the turn and the retry call the same step.
CREATE OR REPLACE FUNCTION app_private.wa_agent_sales_step(p_kind text, p_client uuid, p_event text, p_type text, p_due timestamptz, p_extra jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE task uuid; tz text; v_day date; v_due timestamptz := p_due; v_extra jsonb := p_extra; v_alert jsonb;
BEGIN
  PERFORM app_private.wa_agent_sales_wait(true);
  IF p_kind IN ('callback', 'hot_lead') THEN
    -- The client's open call task, as a website call request finds it (site_lead_task), is brought forward and labelled.
    SELECT x.id INTO task FROM public.records x JOIN public.models mm ON mm.id = x.model_id
     WHERE mm.name = 'followups' AND app_private.sales_id(x.data->'client_id') = p_client::text
       AND app_private.sales_id(x.data->'followup_type') = ANY (app_private.call_task_types())
       AND coalesce(x.data->>'followup_status', 'open') IN ('open', 'in_progress', 'scheduled')
     ORDER BY nullif(x.data->>'scheduled_datetime', '')::timestamptz NULLS LAST, x.created_at, x.id LIMIT 1 FOR UPDATE OF x;
    UPDATE public.records SET data = data || p_extra || jsonb_build_object('original_due_at', coalesce(data->'original_due_at', data->'scheduled_datetime'),
        'scheduled_datetime', least(coalesce(nullif(data->>'scheduled_datetime', '')::timestamptz, 'infinity'::timestamptz), p_due)) WHERE id = task;
  ELSIF p_kind = 'recontact' THEN
    tz := app_private.ws_tz(app_private.workspace_of_kind('sales'));
    v_day := coalesce((p_extra->>'assistant_recontact_at')::date, (now() AT TIME ZONE tz)::date + 30);
    v_due := (v_day + time '10:00') AT TIME ZONE tz;
    v_extra := v_extra || jsonb_build_object('assistant_recontact_at', v_day::text);
  END IF;
  task := coalesce(task, app_private.sales_task(p_client, p_type, v_due, p_event, v_extra || '{"due_explicit":true}'));
  IF p_kind = 'recontact' THEN
    -- A task the rep already had keeps its date; it carries the date the customer named.
    UPDATE public.records SET data = data || jsonb_build_object('assistant_recontact', true, 'assistant_recontact_at', v_day::text)
     WHERE id = task AND data->>'assistant_recontact_at' IS DISTINCT FROM v_day::text;
  ELSIF p_kind = 'callback' THEN
    PERFORM app_private.wa_agent_task_notice(task, 'assistant_callback', 'A customer asked to be called: ', 'طلب عميل أن تتصل به: ',
      'Open the task for the time they asked.', 'افتح المهمة لمعرفة الوقت الذي طلبه.', p_event);
  ELSIF p_kind = 'financing' THEN
    PERFORM app_private.wa_agent_task_notice(task, 'assistant_financing', 'A financing question on WhatsApp: ', 'سؤال تمويل على واتساب: ',
      'The assistant gave an estimate; the customer needs the financing steps.', 'أعطى المساعد تقديراً للقسط، والعميل يحتاج خطوات التمويل.', p_event, p_client);
  END IF;
  PERFORM app_private.wa_agent_sales_wait(false);
  RETURN task;
EXCEPTION WHEN OTHERS THEN
  IF app_private.wa_agent_task_later(p_kind, p_client, p_event, jsonb_build_object('type', p_type, 'due', p_due, 'extra', p_extra), SQLERRM) THEN
    v_alert := jsonb_build_object('client_id', p_client, 'event', p_event, 'error', SQLERRM);
    CASE p_kind
      WHEN 'callback' THEN PERFORM app_private.lz_alert('assistant_callback_task_failed', 'error', v_alert);
      WHEN 'financing' THEN PERFORM app_private.lz_alert('assistant_financing_task_failed', 'error', v_alert);
      WHEN 'hot_lead' THEN PERFORM app_private.lz_alert('assistant_hot_lead_task_failed', 'error', v_alert);
      ELSE PERFORM app_private.lz_alert('assistant_recontact_task_failed', 'warning', v_alert);
    END CASE;
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION app_private.wa_agent_sales_step(text, uuid, text, text, timestamptz, jsonb) FROM PUBLIC, anon, authenticated;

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

-- The same for everything from one text up to and including the next; the new text must not be there yet.
CREATE OR REPLACE FUNCTION pg_temp.fn_patch_between(p_sig text, p_from text, p_to text, p_with text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE def text := pg_get_functiondef(p_sig::regprocedure); a int := position(p_from IN def); b int;
BEGIN
  IF position(p_with IN def) > 0 THEN RETURN; END IF;
  b := position(p_to IN substr(def, greatest(a, 1)));
  IF a = 0 OR b = 0 OR position(p_from IN substr(def, a + 1)) > 0 THEN RAISE EXCEPTION '%: text not found once: %', p_sig, left(p_from, 140); END IF;
  EXECUTE substr(def, 1, a - 1) || p_with || substr(def, a + b - 1 + length(p_to));
END $$;

SELECT pg_temp.fn_patch('app_private.wa_agent_handover(uuid,text,text,text)',
  $p$BEGIN
 SELECT config INTO p FROM$p$,
  $p$BEGIN
 PERFORM app_private.wa_agent_sales_wait(true);
 SELECT config INTO p FROM$p$,
  $p$ RETURN task;
EXCEPTION$p$,
  $p$ PERFORM app_private.wa_agent_sales_wait(false);
 RETURN task;
EXCEPTION$p$,
  $p$ PERFORM app_private.lz_alert('assistant_handover_failed','error',jsonb_build_object('client_id',p_client,'reason',p_reason,'error',SQLERRM));$p$,
  $p$ IF app_private.wa_agent_task_later('handover',p_client,p_event,jsonb_build_object('reason',p_reason,'note',left(p_note,1000)),SQLERRM) THEN
  PERFORM app_private.lz_alert('assistant_handover_failed','error',jsonb_build_object('client_id',p_client,'event',p_event,'reason',p_reason,'error',SQLERRM));
 END IF;$p$);
SELECT pg_temp.fn_patch('app_private.wa_agent_review_task(uuid)',
  $p$  tz := app_private.ws_tz($p$,
  $p$  PERFORM app_private.wa_agent_sales_wait(true);
  tz := app_private.ws_tz($p$,
  $p$  RETURN task;
EXCEPTION$p$,
  $p$  PERFORM app_private.wa_agent_sales_wait(false);
  RETURN task;
EXCEPTION$p$,
  $p$  PERFORM app_private.lz_alert('assistant_review_task_failed', 'error', jsonb_build_object('review_id', p_review, 'error', SQLERRM));$p$,
  $p$  IF app_private.wa_agent_task_later('review', r.client_id, 'assistant-review:' || p_review::text, jsonb_build_object('review_id', p_review), SQLERRM) THEN
    PERFORM app_private.lz_alert('assistant_review_task_failed', 'error', jsonb_build_object('client_id', r.client_id, 'event', 'assistant-review:' || p_review::text, 'review_id', p_review, 'error', SQLERRM));
  END IF;$p$);
SELECT pg_temp.fn_patch('app_private.wa_agent_sequence_stop(uuid,text)',
  $p$BEGIN
 FOR r IN$p$,
  $p$BEGIN
 PERFORM app_private.wa_agent_sales_wait(true);
 FOR r IN$p$,
  $p$ END LOOP;
EXCEPTION$p$,
  $p$ END LOOP;
 PERFORM app_private.wa_agent_sales_wait(false);
EXCEPTION$p$);

-- One task a call, so each has a transaction of its own and holds no chat lock: true when there was one to try.
-- sales_task finds the same event, or the client's open task of that type, so it never makes a second one.
CREATE OR REPLACE FUNCTION app_private.wa_agent_task_retry() RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE r public.app_wa_agent_task_retries; v_task uuid; v_outcome text; v_error text;
  -- Minutes to the next try: ten tries over about eighteen hours.
  v_wait integer[] := ARRAY[1, 2, 5, 10, 20, 30, 60, 240, 720];
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.app_wa_agent_task_retries WHERE done_at IS NULL AND next_at <= now()) THEN RETURN false; END IF;
  SELECT * INTO r FROM public.app_wa_agent_task_retries WHERE done_at IS NULL AND next_at <= now() ORDER BY next_at, id LIMIT 1 FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN RETURN false; END IF;
  BEGIN
  -- The same way in as a turn. Still busy: the step below gives up quickly, and this counts as a try.
  PERFORM app_private.wa_agent_sales_lock(r.client_id);
  IF NOT EXISTS (SELECT 1 FROM public.records c WHERE c.id = r.client_id) THEN v_outcome := 'client_gone';
  -- Retiring ends a client's open tasks; a late one must not open one again. The review row still shows it.
  ELSIF app_private.client_is_retired(r.client_id) THEN v_outcome := 'client_retired';
  ELSIF r.kind = 'review' AND NOT EXISTS (SELECT 1 FROM public.app_wa_agent_review x WHERE x.id = (r.data->>'review_id')::uuid AND x.status = 'open') THEN v_outcome := 'handled';
  -- The event of a hot lead names its turn; that turn's review row is what a person closes.
  ELSIF r.kind = 'hot_lead' AND EXISTS (SELECT 1 FROM public.app_wa_agent_review x WHERE 'assistant-hot:' || x.job_id::text = r.event AND x.client_id = r.client_id
      AND x.kind = 'lead_status' AND x.payload->>'status' = 'hot' AND x.status <> 'open') THEN v_outcome := 'handled';
  -- A hand-over or a call-back of a turn names that turn (its job) at the end of the event; its review row is what a
  -- person closes. A hand-over at the reply limit or in the emergency stop has none and is always made.
  ELSIF r.kind IN ('handover', 'callback') AND EXISTS (SELECT 1 FROM public.app_wa_agent_review x WHERE x.client_id = r.client_id AND x.status <> 'open'
      AND x.kind = CASE r.kind WHEN 'handover' THEN 'handoff' ELSE 'callback_request' END
      AND x.job_id::text = substring(r.event FROM '([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$')) THEN v_outcome := 'handled';
  ELSIF r.kind IN ('hot_lead', 'recontact') AND r.created_at < now() - interval '1 day' THEN v_outcome := 'too_old';
  ELSIF r.kind = 'recontact' AND EXISTS (
      SELECT 1 FROM app_private.wa_client_chats((SELECT c.chat_wid FROM public.app_wa_agent_conversations c WHERE c.client_id = r.client_id
          -- Not the chat of a person linked to this client: what they write is their own.
          AND NOT app_private.wa_chat_linked_person(c.chat_wid) ORDER BY c.chat_wid LIMIT 1)) w(wid)
        JOIN public.chat_messages m ON m.chat_wid = w.wid AND m.flow = 'in' AND m.date > r.created_at) THEN v_outcome := 'customer_wrote';
  ELSE
    PERFORM set_config('alk.wa_task_retry', 'on', true);
    v_task := CASE r.kind WHEN 'handover' THEN app_private.wa_agent_handover(r.client_id, r.event, r.data->>'reason', r.data->>'note')
      WHEN 'review' THEN app_private.wa_agent_review_task((r.data->>'review_id')::uuid)
      ELSE app_private.wa_agent_sales_step(r.kind, r.client_id, r.event, r.data->>'type', (r.data->>'due')::timestamptz, r.data->'extra') END;
    PERFORM set_config('alk.wa_task_retry', '', true);
    IF v_task IS NOT NULL THEN v_outcome := 'made'; ELSIF r.attempts + 1 > cardinality(v_wait) THEN v_outcome := 'failed'; END IF;
  END IF;
  EXCEPTION WHEN OTHERS THEN
    -- Whatever failed is undone with its locks; the row counts the try and waits its turn like any other.
    v_task := NULL; v_error := left(SQLERRM, 500);
    v_outcome := CASE WHEN r.attempts + 1 > cardinality(v_wait) THEN 'failed' END;
  END;
  UPDATE public.app_wa_agent_task_retries SET attempts = attempts + 1, outcome = v_outcome, task_id = v_task, error = coalesce(v_error, error),
      done_at = CASE WHEN v_outcome IS NOT NULL THEN now() END,
      next_at = CASE WHEN v_outcome IS NULL THEN now() + make_interval(mins => v_wait[r.attempts + 1]) ELSE next_at END
   WHERE id = r.id;
  IF v_outcome = 'failed' THEN
    PERFORM app_private.lz_alert('assistant_task_lost', 'error', jsonb_build_object('client_id', r.client_id, 'kind', r.kind, 'retry_id', r.id, 'attempts', r.attempts + 1));
  ELSIF v_outcome IS NOT NULL AND v_outcome <> 'too_old' THEN
    -- The first alert asked somebody to do this by hand: nothing is left to do.
    UPDATE public.system_alerts SET resolved_at = now() WHERE resolved_at IS NULL AND kind LIKE 'assistant\_%' AND detail->>'event' = r.event;
  END IF;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION app_private.wa_agent_task_retry() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.wa_agent_task_retry() TO service_role;
CREATE OR REPLACE FUNCTION public.app_wa_agent_task_retry() RETURNS boolean
LANGUAGE sql SECURITY INVOKER SET search_path = pg_catalog, app_private AS $$ SELECT app_private.wa_agent_task_retry() $$;
REVOKE ALL ON FUNCTION public.app_wa_agent_task_retry() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_wa_agent_task_retry() TO service_role;

-- The timer calls the server only when something is due.
SELECT pg_temp.fn_patch('public.app_wa_agent_due()',
  $p$  SELECT EXISTS (SELECT 1 FROM public.app_wa_agent_jobs WHERE status = 'running' AND lease_until < now())$p$,
  $p$  SELECT EXISTS (SELECT 1 FROM public.app_wa_agent_task_retries WHERE done_at IS NULL AND next_at <= now())
      OR EXISTS (SELECT 1 FROM public.app_wa_agent_jobs WHERE status = 'running' AND lease_until < now())$p$);

-- ---------------------------------------------------------------- saving a turn
-- The refused turn this one repeats. To count: second tries are the rows that have it; those that ended with a person
-- are the ones with an app_wa_agent_review row of kind handoff and reason client_changed.
ALTER TABLE public.app_wa_agent_jobs ADD COLUMN IF NOT EXISTS second_try_of uuid;

SELECT pg_temp.fn_patch('app_private.wa_agent_commit(uuid,uuid,jsonb)',
  $p$ PERFORM 1 FROM public.records WHERE id=c.client_id FOR NO KEY UPDATE;$p$,
  $p$ said_at:=app_private.wa_agent_answered_at(j.session,j.chat_wid,p_plan->>'answered_message_id');
 -- A second try may end in a hand-over whatever it says.
 IF app_private.wa_agent_plan_touches_sales(p_plan) OR j.second_try_of IS NOT NULL THEN
  PERFORM app_private.wa_agent_sales_lock(c.client_id,ARRAY(SELECT x->>'unit_id' FROM jsonb_array_elements(p_plan->'actions') x WHERE x->>'kind'='reserve_request'));
 END IF;
 PERFORM 1 FROM public.records WHERE id=c.client_id FOR NO KEY UPDATE;$p$,
  $p$UPDATE public.app_wa_agent_jobs SET status='suppressed' WHERE id=j.id;RETURN '{"committed":false,"reason":"changed_or_paused"}'; END IF;$p$,
  $p$UPDATE public.app_wa_agent_jobs SET status='suppressed' WHERE id=j.id;
  -- The turn is refused; the customer's stop is not. Only with the message it answered: anything later is not this turn's.
  IF said_at IS NOT NULL AND EXISTS(SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_plan->'actions')='array' THEN p_plan->'actions' ELSE '[]' END) x WHERE x->>'kind'='stop') THEN
   opted:=app_private.wa_agent_stop_write(j.chat_wid,p_plan->>'answered_message_id',said_at);
  END IF;
  -- Refused only because the client's data or the settings changed: no newer message, colleague, pause or stop, and by
  -- the settings of now the assistant may write here. Nobody else answers this customer. The queue asks every check again.
  IF NOT opted AND c.version=j.claimed_version AND app_private.wa_agent_gate_or_line_down(j.session,j.chat_wid) THEN
   IF j.second_try_of IS NULL THEN
    INSERT INTO public.app_wa_agent_jobs(session,chat_wid,run_after,second_try_of) VALUES(j.session,j.chat_wid,now()+interval '5 seconds',j.id) ON CONFLICT(session,chat_wid) WHERE status='queued' DO NOTHING;
   ELSE
    UPDATE public.app_wa_agent_conversations SET status='human',version=version+1,updated_at=now() WHERE session=j.session AND chat_wid=j.chat_wid;
    INSERT INTO public.app_wa_agent_review(job_id,session,chat_wid,client_id,kind,payload) VALUES(j.id,j.session,j.chat_wid,c.client_id,'handoff','{"kind":"handoff","reason":"client_changed"}');
    PERFORM app_private.wa_agent_handover(c.client_id,j.id::text,'client_changed','The client''s details or the assistant''s settings changed twice while the assistant was answering, so it did not answer. Read the customer''s last message and answer it.');
    -- The customer is told a colleague will reply, as at the reply limit (wa_agent_enqueue): delivery writes the line and checks again.
    INSERT INTO public.app_wa_agent_jobs(session,chat_wid,status,claimed_version,policy_version,client_version,plan)
    VALUES(j.session,j.chat_wid,'done',c.version+1,(SELECT x.version FROM public.app_wa_agent_policy x WHERE id),(SELECT r.version FROM public.records r WHERE r.id=c.client_id),jsonb_build_object('reply_cap_ack',true)) RETURNING id INTO rid;
    INSERT INTO public.app_wa_agent_outbox(job_id,session,chat_wid,client_id,sequence,payload,conversation_version)
    VALUES(rid,j.session,j.chat_wid,c.client_id,0,jsonb_build_object('kind','text','fixed','handover','handoff_ack',true,'relayed_question_ids','[]'::jsonb,'language',CASE WHEN coalesce(p_plan->>'language',c.memory->>'language')='en' THEN 'en' ELSE 'ar' END),c.version+1);
    PERFORM app_private.wa_agent_sequence_stop(c.client_id,'assistant_stopped');
   END IF;
  END IF;
  RETURN jsonb_build_object('committed',false,'reason','changed_or_paused')||CASE WHEN opted THEN '{"stopped":true}'::jsonb ELSE '{}'::jsonb END; END IF;$p$,
  $p$opted boolean:=false; stop_at timestamptz;$p$,
  $p$opted boolean:=false; said_at timestamptz; said_id text;$p$,
  $p$   reply:=NULL;opening:=NULL;stop_at:=least(coalesce(c.last_inbound,now()),now());
   -- A stop from before the customer came back is over.
   -- Nor does one said by the turn that answers their START: that message is the way back, whatever the history says.
   IF NOT EXISTS(SELECT 1 FROM public.app_whatsapp_opt_backs b WHERE b.chat_wid=j.chat_wid AND (b.back_at>stop_at OR b.message_id=(SELECT m.id FROM public.chat_messages m
     WHERE m.chat_wid=j.chat_wid AND m.device_id=j.session AND m.flow='in' ORDER BY m.date DESC,m.created_at DESC,m.id DESC LIMIT 1))) THEN v_status:='stopped';opted:=true; END IF;$p$,
  $p$   reply:=NULL;opening:=NULL;
   -- An older server names no message: then it is the conversation's last one, which an accepted turn always answered.
   IF said_at IS NOT NULL THEN said_id:=p_plan->>'answered_message_id'; ELSE
    said_at:=least(coalesce(c.last_inbound,now()),now());
    SELECT m.id INTO said_id FROM public.chat_messages m WHERE m.chat_wid=j.chat_wid AND m.device_id=j.session AND m.flow='in' ORDER BY m.date DESC,m.created_at DESC,m.id DESC LIMIT 1;
   END IF;
   IF app_private.wa_agent_stop_counts(j.chat_wid,said_id,said_at) THEN v_status:='stopped';opted:=true; END IF;$p$,
  $p$  PERFORM app_private.wa_stop_lock(ARRAY(SELECT x FROM app_private.wa_client_chats(j.chat_wid) x));
  INSERT INTO public.app_whatsapp_opt_outs(chat_wid,chat_record_id,source,note,opted_out_at)
  SELECT w.wid,(SELECT r.id FROM public.records r JOIN public.models m ON m.id=r.model_id WHERE m.name='chats' AND r.data->>'wid'=w.wid ORDER BY r.created_at LIMIT 1),'keyword','The customer asked the WhatsApp assistant to stop.',stop_at
  FROM app_private.wa_client_chats(j.chat_wid) w(wid)
  WHERE NOT EXISTS(SELECT 1 FROM public.app_whatsapp_opt_backs b WHERE b.chat_wid=w.wid AND b.back_at>stop_at)
  ORDER BY w.wid
  -- Staff see a stop through its conversation record, so a row without one gets it. An older stop never moves the time back.
  ON CONFLICT (chat_wid) DO UPDATE SET opted_out_at=greatest(app_whatsapp_opt_outs.opted_out_at,EXCLUDED.opted_out_at),chat_record_id=coalesce(app_whatsapp_opt_outs.chat_record_id,EXCLUDED.chat_record_id)
   WHERE app_whatsapp_opt_outs.opted_out_at<EXCLUDED.opted_out_at OR (app_whatsapp_opt_outs.chat_record_id IS NULL AND EXCLUDED.chat_record_id IS NOT NULL);$p$,
  $p$  PERFORM app_private.wa_agent_stop_write(j.chat_wid,said_id,said_at);$p$,
  $p$   BEGIN
    rq:=app_private.reservation_request_create($p$,
  $p$   BEGIN
    PERFORM app_private.wa_agent_sales_wait(true);
    rq:=app_private.reservation_request_create($p$,
  $p$   EXCEPTION WHEN OTHERS THEN
    rq:=jsonb_build_object('error',$p$,
  $p$    PERFORM app_private.wa_agent_sales_wait(false);
   EXCEPTION WHEN OTHERS THEN
    rq:=jsonb_build_object('error',$p$,
  $p$   BEGIN
    ctask:=coalesce(nullif(rq->>'task_id','')$p$,
  $p$   BEGIN
    PERFORM app_private.wa_agent_sales_wait(true);
    ctask:=coalesce(nullif(rq->>'task_id','')$p$,
  $p$   EXCEPTION WHEN OTHERS THEN
    PERFORM app_private.lz_alert('assistant_reservation_label_failed'$p$,
  $p$    PERFORM app_private.wa_agent_sales_wait(false);
   EXCEPTION WHEN OTHERS THEN
    PERFORM app_private.lz_alert('assistant_reservation_label_failed'$p$);

-- The turn's own sales tasks go through the shared step, so a failed one is kept.
SELECT pg_temp.fn_patch_between('app_private.wa_agent_commit(uuid,uuid,jsonb)',
  $p$   BEGIN
    tz:=app_private.ws_tz(app_private.workspace_of_kind('sales'));
    rq:=$p$,
  $p$jsonb_build_object('client_id',c.client_id,'error',SQLERRM));
   END;$p$,
  $p$   tz:=app_private.ws_tz(app_private.workspace_of_kind('sales'));
   ctask:=app_private.wa_agent_sales_step('callback',c.client_id,'assistant-callback:'||j.id::text,'missed_call_callback',(a->>'at')::timestamptz,
     jsonb_build_object('priority','high','assistant_callback',true,'assistant_callback_at',(a->>'at')::timestamptz,
      'assistant_callback_note',left(coalesce(a->>'note',''),1000),'assistant_callback_evidence',left(coalesce(a->>'customer_evidence',''),500),
      'call_list_badge',left('واتساب: طلب اتصال '||to_char((a->>'at')::timestamptz AT TIME ZONE tz,'YYYY-MM-DD HH24:MI'),200)));$p$);
SELECT pg_temp.fn_patch_between('app_private.wa_agent_commit(uuid,uuid,jsonb)',
  $p$   BEGIN
    ctask:=app_private.sales_task(c.client_id,'financing_follow_up'$p$,
  $p$jsonb_build_object('client_id',c.client_id,'error',SQLERRM));
   END;$p$,
  $p$   ctask:=app_private.wa_agent_sales_step('financing',c.client_id,'assistant-financing:'||j.id::text,'financing_follow_up',now(),
     jsonb_build_object('assistant_financing',true,'assistant_financing_evidence',left(coalesce(a->>'customer_evidence',''),500),
      'call_list_badge',left('واتساب: سؤال تمويل · '||coalesce(a->>'customer_evidence',''),200)));$p$);
SELECT pg_temp.fn_patch_between('app_private.wa_agent_commit(uuid,uuid,jsonb)',
  $p$    BEGIN
     tz:=app_private.ws_tz(app_private.workspace_of_kind('sales'));
     ctask:=$p$,
  $p$jsonb_build_object('client_id',c.client_id,'error',SQLERRM));
    END;$p$,
  $p$    ctask:=app_private.wa_agent_sales_step('recontact',c.client_id,'assistant-recontact:'||j.id::text,'whatsapp_follow_up',NULL,
      jsonb_build_object('assistant_recontact',true,'assistant_recontact_at',a->>'recontact_at','assistant_lead_status_reason',left(coalesce(a->>'reason',''),500)));$p$);
SELECT pg_temp.fn_patch_between('app_private.wa_agent_commit(uuid,uuid,jsonb)',
  $p$    BEGIN
     rq:=jsonb_build_object('assistant_hot_lead',true$p$,
  $p$jsonb_build_object('client_id',c.client_id,'error',SQLERRM));
    END;$p$,
  $p$    ctask:=app_private.wa_agent_sales_step('hot_lead',c.client_id,'assistant-hot:'||j.id::text,'appointment_booking_call',now(),
      jsonb_build_object('assistant_hot_lead',true,'call_list_badge',left('واتساب: عميل جاد · '||coalesce(nullif(a->>'customer_evidence',''),''),200)));$p$);

-- Starting the follow-ups ends the client's other runs (sales records): like every sales step of the turn, it waits
-- less when the sales lock was busy and never fails the turn. The next reply starts them again.
SELECT pg_temp.fn_patch('app_private.wa_agent_commit(uuid,uuid,jsonb)',
  $p$  PERFORM app_private.sales_sequence_start(c.client_id,'assistant_follow_up',now(),'assistant:turn',NULL);$p$,
  $p$  BEGIN
   PERFORM app_private.wa_agent_sales_wait(true);
   PERFORM app_private.sales_sequence_start(c.client_id,'assistant_follow_up',now(),'assistant:turn',NULL);
   PERFORM app_private.wa_agent_sales_wait(false);
  EXCEPTION WHEN OTHERS THEN
   PERFORM app_private.lz_alert('assistant_followup_start_failed','warning',jsonb_build_object('client_id',c.client_id,'job_id',j.id,'error',SQLERRM));
  END;$p$);

-- An incoming message hands over at the reply limit and during the emergency stop. Saving a new conversation already
-- holds the client's record (its foreign key), so the sales lock comes before it, in those two cases only, and only in a
-- chat the assistant still has: a person's, a paused or a stopped one hands over nothing.
SELECT pg_temp.fn_patch('app_private.wa_agent_enqueue(text,text)',
  $p$ INSERT INTO public.app_wa_agent_conversations(session,chat_wid,client_id,last_inbound,status)$p$,
  $p$ IF coalesce(c.status,'active') NOT IN ('human','paused','stopped') AND EXISTS(SELECT 1 FROM public.app_wa_agent_policy x WHERE x.id AND (NOT coalesce(x.runtime_enabled,false) OR coalesce(c.turns,0)>=coalesce((x.config->>'max_turns')::integer,2147483647))) THEN
  PERFORM app_private.wa_agent_sales_lock(cid);
 END IF;
 INSERT INTO public.app_wa_agent_conversations(session,chat_wid,client_id,last_inbound,status)$p$);

-- ---------------------------------------------------------------- a person's undo, a chat with no client
-- The public door asks the person's own row security first. This door now holds on its own too: a chat that belongs to
-- no client is undone only by those who may see it as it is: an administrator, someone who sees every conversation,
-- someone with a model grant on chats (the same words as the policy app_model_grant_read), or, in the chat of a person
-- linked to a client, someone who may open it through that client (app_private.linked_chats_visible). They are named
-- one by one on purpose; the undo then covers that chat only, since it belongs to no client. A chat somebody can open for another reason, such as a reply they still owe, does not give them the undo.
SELECT pg_temp.fn_patch('app_private.wa_opt_back_person(text)',
  $p$  r := app_private.wa_opt_back(p_chat, 'person', NULL, v_by, now());$p$,
  $p$  IF v_client IS NULL AND NOT app_private.is_foundation_administrator() AND app_private.can('sales', 'conversations.view') IS DISTINCT FROM 'all'
     AND NOT EXISTS (SELECT 1 FROM public.records x WHERE x.id = ANY (app_private.wa_chat_records(p_chat))
       AND (x.model_id = ANY (app_private.readable_models(false)) OR (x.model_id = ANY (app_private.readable_models(true))
         AND app_private.record_allowed('view', app_private.record_model_name(x.model_id), x.id, x.data, x.created_by_user_id))))
     AND NOT p_chat = ANY (app_private.linked_chats_visible()) THEN RAISE EXCEPTION 'Conversation access denied' USING ERRCODE = '42501'; END IF;
  r := app_private.wa_opt_back(p_chat, 'person', NULL, v_by, now());$p$);

NOTIFY pgrst, 'reload schema';
COMMIT;

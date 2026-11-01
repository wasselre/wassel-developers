-- The product has no ManyChat connection (owner, 2026-11-01). Sales runs from
-- the WhatsApp messages that arrive through the WAHA gateway (chat_messages,
-- written by api/webhook/waha and api/_lib/chatIngest).
--
-- Removed: every ManyChat table, function and trigger; broadcasts (they return
-- later on our own messaging layer); bot call requests; and what only ManyChat
-- ever fed: sales requests, response signals, lead marks, project interest and
-- client duplicates. No cron job or permission catalog row served only these.
--
-- Capture: every direct message on a sales line now reaches Level Zero, not
-- only the lines a person owns. The chat_messages trigger only queues
-- (app_capture_queue, like calls: 20261012100000, 20261012110000), so the
-- webhook's write never holds the sales lock or fails; app_private.capture_drain
-- runs it every 15 seconds: the client is found or created through
-- sales_intake('whatsapp') with the same event key as the webhook, so one
-- message is one intake; a response obligation opens; a person's reply
-- satisfies it. Reading the stored row later also means send_source is there.
--
-- Ads: the opening message's referral (chat_messages.meta.ad) replaces the
-- ManyChat tag. app_ad_tags is now one row per Meta ad, made by that ad's first
-- customer; app_ad_leads and the call task are as before.
--
-- Behaviour to note:
--   * With capture on, a WhatsApp message no longer opens «متابعة واتساب»: reply
--     tracking handles it (the owner's rule of 20261012190000, now for every
--     line). With capture off the follow-up still does.
--   * The reply clock starts at the first message; there is no bot to ask.
--   * Service rules: a browser on the old build cannot save a rule until it
--     reloads (the signal and marker keys are refused).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- patching helpers
-- Replace exact text in a function's definition; a mismatch stops the migration.
-- A function this database does not have is skipped (partial test chains); the
-- final check catches anything left behind.
CREATE FUNCTION pg_temp.fn_patch(p_sig text, VARIADIC p_pairs text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE def text; i int;
BEGIN
  IF to_regprocedure(p_sig) IS NULL THEN RETURN; END IF;
  def := pg_get_functiondef(p_sig::regprocedure);
  FOR i IN 1 .. array_length(p_pairs, 1) BY 2 LOOP
    IF position(p_pairs[i] IN def) = 0 THEN RAISE EXCEPTION '%: text not found: %', p_sig, left(p_pairs[i], 140); END IF;
    def := replace(def, p_pairs[i], p_pairs[i + 1]);
  END LOOP;
  EXECUTE def;
END $$;

-- Replace everything from p_start up to (not including) p_end.
CREATE FUNCTION pg_temp.fn_swap(p_sig text, p_start text, p_end text, p_new text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE def text; a int; b int;
BEGIN
  IF to_regprocedure(p_sig) IS NULL THEN RETURN; END IF;
  def := pg_get_functiondef(p_sig::regprocedure);
  a := position(p_start IN def);
  IF a = 0 THEN RAISE EXCEPTION '%: start not found: %', p_sig, left(p_start, 140); END IF;
  b := position(p_end IN substr(def, a + length(p_start)));
  IF b = 0 THEN RAISE EXCEPTION '%: end not found: %', p_sig, left(p_end, 140); END IF;
  EXECUTE left(def, a - 1) || p_new || substr(def, a + length(p_start) + b - 1);
END $$;

-- ---------------------------------------------------------------- small helpers
-- Is this line (company_number 'waha:<session>') one person's own?
CREATE FUNCTION app_private.wa_line_owned(p_company text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT EXISTS (SELECT 1 FROM public.app_whatsapp_connections c WHERE 'waha:' || c.session_name = p_company AND c.owner_user_id IS NOT NULL) $$;

-- A person's message, by how it was sent: typed in the app or on the phone (no
-- source), or a project a salesperson sent. Never the assistant, a workflow, a
-- bulk or document send, or a send that failed. One expression, so it inlines.
CREATE FUNCTION app_private.chat_human_source(p_source text, p_ack text) RETURNS boolean
LANGUAGE sql IMMUTABLE
AS $$ SELECT coalesce(p_source, 'composer') = ANY (ARRAY['composer','new_chat','manual','scheduled_rep','project_send']) AND p_ack IS DISTINCT FROM 'failed' $$;

-- The call task types an ad lead can bring forward.
CREATE FUNCTION app_private.call_task_types() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT ARRAY['appointment_booking_call','follow_up_call_after_visit','evening_intro_call','promised_answer','no_show_recovery_call',
  'missed_call_callback','appointment_confirmation_call','same_day_appointment_confirmation'] $$;

-- ---------------------------------------------------------------- capture: the queue
DELETE FROM public.app_capture_queue WHERE call_log_id IS NULL;
ALTER TABLE public.app_capture_queue DROP CONSTRAINT app_capture_queue_one_source;
ALTER TABLE public.app_capture_queue
  DROP COLUMN account_id, DROP COLUMN contact_id, DROP COLUMN channel, DROP COLUMN source_key, DROP COLUMN sort_id,
  ADD COLUMN chat_message_id text UNIQUE,
  ADD COLUMN sort_at timestamptz;
ALTER TABLE public.app_capture_queue ADD CONSTRAINT app_capture_queue_one_source CHECK ((call_log_id IS NULL) <> (chat_message_id IS NULL));
CREATE INDEX app_capture_queue_messages ON public.app_capture_queue (sort_at, id) WHERE chat_message_id IS NOT NULL AND attempts < 5;

-- The dashboards and the home page read messages by time.
CREATE INDEX IF NOT EXISTS idx_chat_messages_date ON public.chat_messages (date);

-- ---------------------------------------------------------------- capture: which lines
-- The sales line a message belongs to; none for operations and office outreach,
-- which stay out of the sales funnel exactly as the webhook keeps them out.
CREATE FUNCTION app_private.capture_line_of(p_device text) RETURNS public.app_whatsapp_connections
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE c public.app_whatsapp_connections; outreach text;
BEGIN
  SELECT * INTO c FROM public.app_whatsapp_connections x WHERE x.session_name = p_device AND x.purpose = 'sales' AND x.inbound_enabled;
  IF c.session_name IS NULL THEN RETURN NULL; END IF;
  IF EXISTS (SELECT 1 FROM public.whatsapp_numbers n WHERE n.device_id = p_device AND coalesce(n.is_operations, false)) THEN RETURN NULL; END IF;
  IF to_regclass('public.office_outreach_settings') IS NOT NULL THEN
    EXECUTE 'SELECT device_id FROM public.office_outreach_settings WHERE id = 1' INTO outreach;
    IF outreach = p_device THEN RETURN NULL; END IF;
  END IF;
  RETURN c;
END $$;

-- Is this outbound message a person's? The echo of an assistant message can
-- reach us before the worker stamps its row, so a queued assistant job for the
-- chat that is running, or finished just before, says whose it is.
CREATE FUNCTION app_private.capture_message_human(p public.chat_messages) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF p.flow <> 'out' OR NOT app_private.chat_human_source(p.send_source, p.ack) THEN RETURN false; END IF;
  IF p.send_source IS NOT NULL THEN RETURN true; END IF;
  RETURN NOT EXISTS (SELECT 1 FROM public.scheduled_whatsapp_jobs j
    WHERE j.chat_wid = p.chat_wid AND j.status IN ('running','sent') AND j.created_at >= p.date - interval '30 minutes'
      AND (j.reference LIKE 'ai:%' OR j.reference LIKE 'ai-project:%')
      AND (j.status = 'running' OR j.finished_at >= p.date - interval '1 minute'));
END $$;

-- ---------------------------------------------------------------- capture: one message
-- A direct message on a sales line becomes a Level Zero contact. Inbound: the
-- client is found or created through sales_intake with the webhook's own event
-- key, and a reply obligation opens (kept by the owner on a person's own line;
-- routed by duty on a shared line). Outbound: a person's message answers the
-- thread's obligation; automation is logged and answers nothing.
CREATE OR REPLACE FUNCTION app_private.capture_line_message(p public.chat_messages) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$
DECLARE ws uuid := app_private.workspace_of_kind('sales'); line public.app_whatsapp_connections; v_phone text; company text; at timestamptz;
  cid uuid; err text; contact uuid; oid uuid; inbound boolean := p.flow = 'in'; human boolean := false; who uuid; who_name text; ad jsonb := p.meta->'ad';
BEGIN
  line := app_private.capture_line_of(p.device_id);
  IF line.session_name IS NULL OR ws IS NULL THEN RETURN NULL; END IF;
  at := coalesce(p.date, p.created_at, now());
  IF NOT app_private.capture_on(ws, at) THEN RETURN NULL; END IF;
  IF coalesce(p.chat_wid,'') !~ '@(c\.us|s\.whatsapp\.net)$' THEN RETURN NULL; END IF;     -- direct chats only
  IF coalesce(p.kind,'') IN ('reaction','revoked','protocol','ciphertext','e2e_notification','notification_template','call_log','system') THEN RETURN NULL; END IF;
  IF NOT inbound AND p.ack = 'failed' THEN RETURN NULL; END IF;                             -- never reached the customer
  IF EXISTS (SELECT 1 FROM public.app_contacts WHERE source_table = 'chat_messages' AND source_id = p.id) THEN RETURN NULL; END IF;
  v_phone := public.ksa_phone_canon(coalesce(CASE WHEN inbound THEN nullif(p.from_phone,'') ELSE nullif(p.to_phone,'') END, split_part(p.chat_wid, '@', 1)));
  IF v_phone IS NULL THEN RETURN NULL; END IF;
  company := 'waha:' || line.session_name;
  IF inbound THEN
    BEGIN
      cid := app_private.sales_intake('whatsapp:' || p.id,
        CASE WHEN nullif(ad->>'ad_id','') IS NOT NULL THEN 'whatsapp_ad' ELSE 'whatsapp' END,
        jsonb_strip_nulls(jsonb_build_object('phone', v_phone, 'at', at, 'ad_id', nullif(ad->>'ad_id',''),
          'campaign_id', ad->'resolved'->>'campaign_id', 'project_id', ad->'resolved'->>'project_id')));
    EXCEPTION WHEN OTHERS THEN err := 'assignment_exception: ' || SQLERRM; cid := NULL;
    END;
    -- A client this message brought belongs to the owner of the line it came to.
    -- The queue runs outside any trigger, so sales_guard asks to be told.
    IF cid IS NOT NULL AND line.owner_user_id IS NOT NULL THEN
      PERFORM set_config('alk.sales_line_owner', 'true', true);
      UPDATE public.records SET data = data || jsonb_build_object('client_owner', line.owner_user_id, 'creation_line', line.session_name)
       WHERE id = cid AND created_at >= at AND nullif(app_private.sales_id(data->'client_owner'),'') IS NULL;
      PERFORM set_config('alk.sales_line_owner', 'false', true);
    END IF;
  ELSE
    cid := app_private.lz_client_by_phone(v_phone);
    human := app_private.capture_message_human(p);
    IF human THEN
      -- meta.sent_by is the sender's sign-in id when the app sent it.
      SELECT u.id INTO who FROM public.users u WHERE u.auth_uid = app_private.lz_uuid(p.meta->>'sent_by') OR u.id = app_private.lz_uuid(p.meta->>'sent_by') LIMIT 1;
      who := coalesce(who, line.owner_user_id);
      who_name := coalesce((SELECT coalesce(nullif(u.name_ar,''), u.name_en) FROM public.users u WHERE u.id = who),
        nullif(line.label_ar,''), nullif(line.label_en,''), line.session_name);
    END IF;
  END IF;
  INSERT INTO public.app_contacts(workspace_id, channel, direction, company_number, customer_phone, arrived_at, source_table, source_id, client_id,
    owner_user_id, human, responded_by, responder_label, responded_at, outcome, exception, detail)
  VALUES (ws, 'whatsapp', CASE WHEN inbound THEN 'inbound' ELSE 'outbound' END, company, v_phone, at, 'chat_messages', p.id, cid,
    app_private.lz_client_owner(cid), CASE WHEN NOT inbound THEN human END, who, who_name, CASE WHEN NOT inbound THEN at END,
    CASE WHEN inbound THEN 'message' WHEN human THEN 'reply' ELSE 'automated' END, err,
    jsonb_build_object('line', line.session_name, 'kind', p.kind, 'text', left(p.body, 200), 'send_source', p.send_source))
  ON CONFLICT (source_table, source_id) DO NOTHING RETURNING id INTO contact;
  IF contact IS NULL THEN RETURN NULL; END IF;

  IF inbound THEN
    oid := app_private.response_arrival(ws, 'whatsapp', company, v_phone, cid, contact, at);
    UPDATE public.app_contacts SET obligation_id = oid WHERE id = contact;
    IF line.owner_user_id IS NOT NULL THEN
      UPDATE public.app_response_obligations SET assigned_user_id = line.owner_user_id, backup_user_id = NULL,
        events = events || jsonb_build_array(jsonb_build_object('at', at, 'event', 'assigned', 'rule', 'line_owner', 'user', line.owner_user_id, 'line', line.session_name))
       WHERE id = oid AND assigned_user_id IS DISTINCT FROM line.owner_user_id AND status IN ('open','late_open');
    END IF;
  ELSIF human THEN
    PERFORM app_private.response_satisfy(ws, v_phone, company, at, who, who_name, 'human_reply', contact);
  END IF;
  RETURN contact;
END $$;

-- The trigger only queues (milliseconds) and never fails the message's write.
-- With capture off, only ad referrals are queued: the lead is still recorded.
CREATE OR REPLACE FUNCTION app_private.capture_line_trigger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  BEGIN
    IF coalesce(NEW.chat_wid,'') ~ '@(c\.us|s\.whatsapp\.net)$'
       AND (app_private.capture_line_of(NEW.device_id)).session_name IS NOT NULL
       AND (app_private.capture_on(app_private.workspace_of_kind('sales'), NEW.date) OR (NEW.flow = 'in' AND NEW.meta ? 'ad')) THEN
      INSERT INTO public.app_capture_queue(chat_message_id, sort_at) VALUES (NEW.id, NEW.date) ON CONFLICT (chat_message_id) DO NOTHING;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    PERFORM app_private.lz_alert('level_zero_capture_failed', 'error', jsonb_build_object('source', 'chat_messages', 'kind', 'enqueue', 'message', NEW.id,
      'device', NEW.device_id, 'error', SQLERRM, 'sqlstate', SQLSTATE));
  END;
  RETURN NULL;
END $$;

-- One queued item: calls first, then messages in the order they were sent.
CREATE OR REPLACE FUNCTION app_private.capture_drain_one() RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE q public.app_capture_queue; m public.chat_messages; cl public.call_logs;
BEGIN
  SELECT * INTO q FROM public.app_capture_queue WHERE call_log_id IS NOT NULL AND attempts < 5 ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED;
  IF q.id IS NOT NULL THEN
    SELECT * INTO cl FROM public.call_logs WHERE id = q.call_log_id;
    BEGIN
      IF cl.id IS NOT NULL THEN PERFORM app_private.capture_call(cl); END IF;
      DELETE FROM public.app_capture_queue WHERE id = q.id;
      RETURN 'done';
    EXCEPTION WHEN OTHERS THEN
      UPDATE public.app_capture_queue SET attempts = attempts + 1, last_error = left(SQLERRM, 500) WHERE id = q.id;
      PERFORM app_private.lz_alert('level_zero_capture_failed', 'error', jsonb_build_object('source', 'call_logs', 'kind', 'drain',
        'call_id', q.call_log_id, 'attempt', q.attempts + 1, 'error', SQLERRM, 'sqlstate', SQLSTATE));
      RETURN 'failed';
    END;
  END IF;

  SELECT * INTO q FROM public.app_capture_queue WHERE chat_message_id IS NOT NULL AND attempts < 5 ORDER BY sort_at, id LIMIT 1 FOR UPDATE SKIP LOCKED;
  IF q.id IS NULL THEN RETURN 'empty'; END IF;
  SELECT * INTO m FROM public.chat_messages WHERE id = q.chat_message_id;
  BEGIN
    IF m.id IS NOT NULL THEN
      PERFORM app_private.capture_line_message(m);
      PERFORM app_private.ad_lead_from_message(m);
    END IF;
    DELETE FROM public.app_capture_queue WHERE id = q.id;
    RETURN 'done';
  EXCEPTION WHEN OTHERS THEN
    UPDATE public.app_capture_queue SET attempts = attempts + 1, last_error = left(SQLERRM, 500) WHERE id = q.id;
    PERFORM app_private.lz_alert('level_zero_capture_failed', 'error', jsonb_build_object('source', 'chat_messages', 'kind', 'drain',
      'message', q.chat_message_id, 'attempt', q.attempts + 1, 'error', SQLERRM, 'sqlstate', SQLSTATE));
    RETURN 'failed';
  END;
END $$;

-- ---------------------------------------------------------------- obligations: the first message starts the clock
DROP FUNCTION IF EXISTS app_private.response_open(uuid, text, text, text, uuid, uuid[], timestamptz, timestamptz, text, text, uuid);
CREATE FUNCTION app_private.response_open(p_ws uuid, p_channel text, p_company text, p_phone text, p_client uuid, p_contacts uuid[],
  p_first timestamptz, p_clock timestamptz, p_basis text, p_rule text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE d record; r record; ops jsonb := app_private.ws_ops(p_ws); new_id uuid; answered record; last_at timestamptz;
BEGIN
  SELECT * INTO d FROM app_private.response_due(p_ws, p_clock);
  SELECT * INTO r FROM app_private.response_route(p_ws, p_client, p_clock);
  SELECT max(c.arrived_at) INTO last_at FROM public.app_contacts c WHERE c.id = ANY (p_contacts);
  INSERT INTO public.app_response_obligations(workspace_id, channel, company_number, customer_phone, client_id, first_arrival_at, last_arrival_at,
    due_at, coverage, outside_hours, assigned_user_id, backup_user_id, source_ids, rule_key, clock_started_at, clock_basis, events)
  VALUES (p_ws, p_channel, p_company, p_phone, p_client, p_first, greatest(p_first, coalesce(last_at, p_first)), d.due_at, coalesce(r.coverage, d.coverage),
    d.outside_hours, r.assigned_user_id, r.backup_user_id, p_contacts, p_rule, p_clock, p_basis,
    jsonb_build_array(jsonb_build_object('at', p_clock, 'event', 'opened',
        'rule', CASE WHEN d.outside_hours THEN 'outside_hours_backlog' ELSE 'covered_response_target' END, 'service_rule', p_rule,
        'clock', p_basis, 'clock_started_at', p_clock, 'due_at', d.due_at),
      jsonb_build_object('at', p_clock, 'event', 'assigned', 'rule', r.rule, 'user', r.assigned_user_id, 'backup', r.backup_user_id)))
  RETURNING app_response_obligations.id INTO new_id;
  UPDATE public.app_contacts SET obligation_id = new_id WHERE id = ANY (p_contacts);

  SELECT c.arrived_at, c.responded_by, c.responder_label, c.id, c.outcome INTO answered FROM public.app_contacts c
   WHERE c.workspace_id = p_ws AND c.customer_phone = p_phone AND c.arrived_at >= p_first
     AND ((c.outcome = 'reply' AND c.company_number = p_company) OR c.outcome IN ('answered','outbound_answered'))
   ORDER BY c.arrived_at LIMIT 1;
  IF answered.id IS NOT NULL THEN
    PERFORM app_private.response_satisfy(p_ws, p_phone, p_company, answered.arrived_at, answered.responded_by, answered.responder_label,
      CASE WHEN answered.outcome = 'reply' THEN 'human_reply' ELSE 'answered_call' END, answered.id);
    RETURN new_id;
  END IF;

  IF d.outside_hours AND (ops->'outside_hours'->>'ack_enabled')::boolean THEN
    INSERT INTO public.app_customer_outbox(workspace_id, kind, channel, company_number, customer_phone, obligation_id, template, payload, dedupe_key)
    VALUES (p_ws, 'outside_hours_ack', p_channel, p_company, p_phone, new_id, ops->'outside_hours'->>'ack_template',
      jsonb_build_object('next_open', d.next_open, 'timezone', app_private.ws_tz(p_ws), 'arrived_at', p_first),
      'outside_hours_ack:'||p_ws::text||':'||p_company||':'||p_phone||':'||coalesce(d.next_open::text, 'none'))
    ON CONFLICT (dedupe_key) DO NOTHING;
    UPDATE public.app_response_obligations SET events = events || jsonb_build_array(jsonb_build_object('at', p_clock, 'event', 'acknowledgement_held',
      'rule', 'outside_hours.ack_enabled', 'template', ops->'outside_hours'->>'ack_template')) WHERE app_response_obligations.id = new_id;
  END IF;
  PERFORM app_private.duty_notify_obligation(p_ws, new_id, r.assigned_user_id, p_clock);
  RETURN new_id;
END $$;

CREATE OR REPLACE FUNCTION app_private.response_arrival(p_ws uuid, p_channel text, p_company text, p_phone text, p_client uuid, p_contact uuid, p_at timestamptz)
 RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE o public.app_response_obligations; d record; sr jsonb;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('app-response:'||p_ws::text||':'||p_company||':'||p_phone, 0));
  SELECT * INTO o FROM public.app_response_obligations WHERE workspace_id = p_ws AND company_number = p_company AND customer_phone = p_phone
    AND status IN ('open','late_open') FOR UPDATE;
  IF o.id IS NOT NULL THEN
    IF p_at < o.first_arrival_at AND o.status = 'open' THEN
      SELECT * INTO d FROM app_private.response_due(p_ws, p_at);
      UPDATE public.app_response_obligations SET first_arrival_at = p_at, clock_started_at = least(coalesce(clock_started_at, p_at), p_at),
        due_at = least(due_at, d.due_at) WHERE id = o.id;
    END IF;
    UPDATE public.app_response_obligations SET source_ids = array_append(source_ids, p_contact), last_arrival_at = greatest(last_arrival_at, p_at),
      client_id = coalesce(client_id, p_client), updated_at = now() WHERE id = o.id;
    RETURN o.id;
  END IF;

  -- Collected after its answer: belongs to the obligation that answer resolved.
  SELECT * INTO o FROM public.app_response_obligations WHERE workspace_id = p_ws AND company_number = p_company AND customer_phone = p_phone
    AND responded_at > p_at ORDER BY responded_at LIMIT 1 FOR UPDATE;
  IF o.id IS NOT NULL THEN
    UPDATE public.app_response_obligations SET source_ids = array_append(source_ids, p_contact), client_id = coalesce(client_id, p_client),
      first_arrival_at = least(first_arrival_at, p_at), updated_at = now() WHERE id = o.id;
    RETURN o.id;
  END IF;

  sr := app_private.sr_rule(p_ws, 'message_reply');
  RETURN app_private.response_open(p_ws, p_channel, p_company, p_phone, p_client, ARRAY[p_contact], p_at, p_at, 'first_message', sr->>'key');
END $$;

-- The escalation tick never moves a message on a person's own line to someone
-- else: only its owner can answer from that number. A shared line follows the
-- shift, as the official line always did.
SELECT pg_temp.fn_patch('app_private.response_tick(timestamptz)',
  $p$o.company_number NOT LIKE 'waha:%'$p$, $p$NOT app_private.wa_line_owned(o.company_number)$p$);

-- The screens open the conversation itself.
CREATE OR REPLACE FUNCTION app_private.chat_target(p_obligation uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT jsonb_build_object('chat_record_id', (
           SELECT m.conversation_record_id FROM public.app_contacts k JOIN public.chat_messages m ON m.id = k.source_id
            WHERE k.id = ANY (o.source_ids::uuid[]) AND k.source_table = 'chat_messages' AND m.conversation_record_id IS NOT NULL
            ORDER BY k.arrived_at DESC LIMIT 1))
    FROM public.app_response_obligations o WHERE o.id = p_obligation
$$;

SELECT pg_temp.fn_patch('app_private.response_board(boolean)',
  $p$'manychat_contact_id', (SELECT x.detail->>'manychat_contact_id' FROM public.app_contacts x WHERE x.obligation_id = o.id ORDER BY x.arrived_at DESC LIMIT 1),$p$,
  $p$'chat_record_id', app_private.chat_target(o.id)->>'chat_record_id',$p$);

SELECT pg_temp.fn_patch('public.app_key_numbers(timestamptz,timestamptz,integer)',
  $p$CASE WHEN x.company_number LIKE 'waha:%' THEN 'rep' ELSE 'main' END$p$, $p$CASE WHEN app_private.wa_line_owned(x.company_number) THEN 'rep' ELSE 'main' END$p$);
SELECT pg_temp.fn_patch('public.app_key_drill(text,timestamptz,timestamptz,integer)',
  $p$CASE WHEN x.company_number LIKE 'waha:%' THEN 'rep' ELSE 'main' END$p$, $p$CASE WHEN app_private.wa_line_owned(x.company_number) THEN 'rep' ELSE 'main' END$p$);

-- The first owner of a client a person's own line brought (capture runs from the
-- queue now, not inside a trigger, so the depth test no longer lets it through).
SELECT pg_temp.fn_patch('app_private.sales_guard()',
  $p$AND pg_trigger_depth()=1 AND NOT app_private.sales_manager() THEN
 RAISE EXCEPTION 'Only a sales manager can transfer permanent ownership'$p$,
  $p$AND pg_trigger_depth()=1 AND NOT app_private.sales_manager() AND current_setting('alk.sales_line_owner', true) IS DISTINCT FROM 'true' THEN
 RAISE EXCEPTION 'Only a sales manager can transfer permanent ownership'$p$);

-- With capture on, Level Zero's reply tracking follows the message; with capture
-- off the follow-up is the only thing that does.
SELECT pg_temp.fn_patch('app_private.sales_intake(text,text,jsonb)',
  E'DECLARE cid uuid; matches uuid[]; phone text; task uuid; existing uuid; c jsonb; stamp timestamptz; answered boolean; missed boolean;\n bot boolean := coalesce((p_data->>''bot_tap'')::boolean, false);\n',
  E'DECLARE cid uuid; matches uuid[]; phone text; task uuid; existing uuid; c jsonb; stamp timestamptz; answered boolean; missed boolean;\n',
  E' -- A button tap or an answer to the bot''s own question is the bot''s conversation,\n -- not a reply to us (owner, 2026-10-18): it marks nothing and ends nothing.\n IF NOT bot THEN\n', E'',
  $p$ -- message captured late (the ManyChat copy can lag) never marks a newer task.$p$, $p$ -- message captured late never marks a newer task.$p$,
  E' -- A ManyChat message no longer opens a WhatsApp follow-up: Level Zero''s reply\n -- tracking handles it. A follow-up someone made on purpose is still marked.\n',
  E' -- With capture on, Level Zero''s reply tracking handles the message. A follow-up\n -- someone made on purpose is still marked.\n',
  $p$ELSIF p_event !~ '^manychat(_catch_up)?:' THEN task:=$p$, $p$ELSIF NOT app_private.capture_on(app_private.workspace_of_kind('sales'), stamp) THEN task:=$p$,
  E',''customer_reply'',task);\n END IF;\n ELSIF missed OR answered THEN', E',''customer_reply'',task);\n ELSIF missed OR answered THEN');

-- ---------------------------------------------------------------- service rules
UPDATE public.app_service_rules SET clock_start = 'first_message' WHERE clock_start = 'salesperson_requested';
UPDATE public.app_service_rules SET lead_markers = lead_markers - 'ad' - 'broadcast' - 'window_hours' WHERE what = 'new_lead_first_call';
UPDATE public.app_service_rules SET label_en = replace(label_en, 'New leads (ads and broadcast replies)', 'New leads from ads'),
    label_ar = replace(label_ar, 'بالعملاء الجدد (الإعلانات وردود البث)', 'بعملاء الإعلانات الجدد')
 WHERE label_en LIKE '%broadcast%' OR label_ar LIKE '%البث%';
ALTER TABLE public.app_service_rules DROP COLUMN signal_seen_at, DROP COLUMN clock_signal;

SELECT pg_temp.fn_patch('app_private.sr_normalize(uuid,jsonb)',
  $p$sig jsonb; out_sig jsonb := '{}'::jsonb; ap jsonb;$p$, $p$ap jsonb;$p$,
  $p$'clock_signal','done_by','outside','apology','enabled','sort','workspace_id','signal_seen_at','updated_at','updated_by','lead_markers') THEN$p$,
  $p$'done_by','outside','apology','enabled','sort','workspace_id','updated_at','updated_by','lead_markers') THEN$p$,
  $p$IF what = 'message_reply' THEN RAISE EXCEPTION 'Service rule %: the official WhatsApp is the ManyChat line; numbers apply to calls only', label; END IF;$p$,
  $p$IF what = 'message_reply' THEN RAISE EXCEPTION 'Service rule %: numbers apply to calls only', label; END IF;$p$,
  $p$ARRAY['first_message','salesperson_requested']$p$, $p$ARRAY['first_message']$p$,
  $p$  -- Rule 4: which new leads count (ads and broadcast replies).$p$, $p$  -- Rule 4: which new leads count (ads).$p$,
  $p$y NOT IN ('ad_sources','ad_fields','ad','broadcast','window_hours')) THEN$p$, $p$y NOT IN ('ad_sources','ad_fields')) THEN$p$,
  $p$the lead markers have ad_sources, ad_fields, ad, broadcast and window_hours$p$, $p$the lead markers have ad_sources and ad_fields$p$,
  $p$'clock_start', coalesce(p->>'clock_start', allowed_clock[1]), 'clock_signal', out_sig,$p$, $p$'clock_start', coalesce(p->>'clock_start', allowed_clock[1]),$p$);
SELECT pg_temp.fn_swap('app_private.sr_normalize(uuid,jsonb)', $p$  sig := coalesce(p->'clock_signal', '{}'::jsonb);$p$, $p$  o := coalesce(p->'outside', '{}'::jsonb);$p$, '');
SELECT pg_temp.fn_swap('app_private.sr_normalize(uuid,jsonb)', $p$    BEGIN v := coalesce((lm->>'window_hours')::numeric, 24);$p$, $p$    out_lm := jsonb_build_object($p$, '');
SELECT pg_temp.fn_swap('app_private.sr_normalize(uuid,jsonb)', $p$    out_lm := jsonb_build_object('ad_sources', to_jsonb(srcs),$p$, $p$  ELSIF lm <> '{}'::jsonb$p$,
  E'    out_lm := jsonb_build_object(''ad_sources'', to_jsonb(srcs), ''ad_fields'', coalesce((lm->>''ad_fields'')::boolean, true));\n');

SELECT pg_temp.fn_patch('public.app_coverage_save(uuid,text,jsonb)',
  $p$responsible, clock_start, clock_signal, done_by, outside,$p$, $p$responsible, clock_start, done_by, outside,$p$,
  $p$n->>'clock_start', n->'clock_signal', n->>'done_by',$p$, $p$n->>'clock_start', n->>'done_by',$p$,
  $p$clock_start = excluded.clock_start, clock_signal = excluded.clock_signal,$p$, $p$clock_start = excluded.clock_start,$p$,
  E'      signal_seen_at = CASE WHEN app_service_rules.clock_signal IS DISTINCT FROM excluded.clock_signal OR app_service_rules.clock_start IS DISTINCT FROM excluded.clock_start\n        THEN NULL ELSE app_service_rules.signal_seen_at END,\n', E'');
SELECT pg_temp.fn_patch('public.app_coverage_workspace(uuid)', $p$'signal_configured', app_private.sr_signal_configured(to_jsonb(r)),$p$, '');
SELECT pg_temp.fn_patch('public.app_level_zero_readiness()',
  E'ELSE true END,\n      ''signal'', CASE WHEN r.what = ''message_reply'' THEN jsonb_build_object(''clock_start'', r.clock_start, ''configured'', app_private.sr_signal_configured(to_jsonb(r)),\n        ''seen_at'', r.signal_seen_at) END) ORDER BY r.sort, r.key)',
  E'ELSE true END) ORDER BY r.sort, r.key)');

SELECT pg_temp.fn_patch('app_private.lz_service_rules(uuid,timestamptz,timestamptz,uuid,boolean,timestamptz)',
  $p$x.company_number LIKE 'manychat:%'$p$, $p$NOT app_private.wa_line_owned(x.company_number)$p$,
  $p$FROM tv WHERE tv.kind IN ('ad','broadcast')),$p$, $p$FROM tv WHERE tv.kind = 'ad'),$p$,
  $p$'by_kind', jsonb_build_object('ad', count(*) FILTER (WHERE kind = 'ad'), 'broadcast', count(*) FILTER (WHERE kind = 'broadcast')),$p$, $p$'by_kind', jsonb_build_object('ad', count(*) FILTER (WHERE kind = 'ad')),$p$,
  $p$tv.kind NOT IN ('ad','broadcast')$p$, $p$tv.kind <> 'ad'$p$);
SELECT pg_temp.fn_swap('app_private.lz_service_rules(uuid,timestamptz,timestamptz,uuid,boolean,timestamptz)',
  $p$      one := one || jsonb_build_object('awaiting_signal'$p$, $p$    ELSIF r.what = 'new_lead_first_call' THEN$p$, '');

-- A new lead is an ad lead by its own data: its source, or the ad fields on the client.
CREATE OR REPLACE FUNCTION app_private.lead_kind(p_ws uuid, p_rule jsonb, p_client uuid, p_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE m jsonb := coalesce(p_rule->'lead_markers', '{}'::jsonb); c jsonb;
BEGIN
  SELECT r.data INTO c FROM public.records r WHERE r.id = p_client;
  IF c IS NULL THEN RETURN jsonb_build_object('kind', 'other'); END IF;
  IF c->>'creation_source' = ANY (ARRAY(SELECT jsonb_array_elements_text(coalesce(m->'ad_sources', '["whatsapp_ad","lead_form","campaign"]'::jsonb)))) THEN
    RETURN jsonb_build_object('kind', 'ad', 'why', 'source:' || (c->>'creation_source'));
  END IF;
  IF coalesce((m->>'ad_fields')::boolean, true) AND coalesce(nullif(c->>'ad_id',''), nullif(c->>'form_id',''), nullif(c->>'campaign_id','')) IS NOT NULL THEN
    RETURN jsonb_build_object('kind', 'ad', 'why', 'ad_data');
  END IF;
  RETURN jsonb_build_object('kind', 'other');
END $$;

SELECT pg_temp.fn_patch('app_private.service_task_timing()',
  $p$NEW.data->>'lead_call' IN ('ad','broadcast')$p$, $p$NEW.data->>'lead_call' = 'ad'$p$,
  E'ELSE ''{}''::jsonb END\n    || CASE WHEN lk ? ''mark_id'' THEN jsonb_build_object(''service_lead_mark_id'', lk->>''mark_id'') ELSE ''{}''::jsonb END;', E'ELSE ''{}''::jsonb END;');
SELECT pg_temp.fn_swap('app_private.service_task_assign()', $p$  -- A captured ad / broadcast marker used by this new lead's first call$p$,
  $p$  IF coalesce(NEW.data->>'service_responsible','') LIKE 'duty:%' THEN$p$, '');
SELECT pg_temp.fn_patch('app_private.duty_assign_task(uuid,text,timestamptz)',
  $p$c->>'service_lead_kind' IN ('ad','broadcast')$p$, $p$c->>'service_lead_kind' = 'ad'$p$,
  $p$CASE c->>'service_lead_kind' WHEN 'broadcast' THEN 'Broadcast reply — call now: ' ELSE 'New ad lead — call now: ' END$p$, $p$'New ad lead — call now: '$p$,
  $p$CASE c->>'service_lead_kind' WHEN 'broadcast' THEN 'رد على البث — اتصل الآن: ' ELSE 'عميل جديد من إعلان — اتصل الآن: ' END$p$, $p$'عميل جديد من إعلان — اتصل الآن: '$p$);

SELECT pg_temp.fn_swap('app_private.channel_health(timestamptz)', $p$  IF to_regclass('public.app_manychat_collector') IS NOT NULL THEN$p$,
  $p$  IF to_regclass('public.app_maqsam_sync') IS NOT NULL THEN$p$, '');

-- ---------------------------------------------------------------- ads: the referral replaces the tag
DELETE FROM public.app_ad_tags a USING public.app_ad_tags b WHERE a.workspace_id = b.workspace_id AND a.meta_ad_id = b.meta_ad_id AND (a.updated_at, a.id) < (b.updated_at, b.id);
ALTER TABLE public.app_ad_tags DROP COLUMN signal_id, DROP COLUMN tag_id, DROP COLUMN tag_name;
ALTER TABLE public.app_ad_tags ADD CONSTRAINT app_ad_tags_workspace_id_meta_ad_id_key UNIQUE (workspace_id, meta_ad_id);

ALTER TABLE public.app_ad_leads ADD COLUMN customer_phone text;
UPDATE public.app_ad_leads l SET customer_phone = public.ksa_phone_canon(r.data->>'phone_number') FROM public.records r WHERE r.id = l.client_id;
ALTER TABLE public.app_ad_leads DROP CONSTRAINT app_ad_leads_source_check;
UPDATE public.app_ad_leads SET source = 'whatsapp' WHERE source <> 'whatsapp';
ALTER TABLE public.app_ad_leads ADD CONSTRAINT app_ad_leads_source_check CHECK (source = 'whatsapp');
ALTER TABLE public.app_ad_leads DROP COLUMN account_id, DROP COLUMN contact_id, DROP COLUMN tag_id;
CREATE INDEX app_ad_leads_phone ON public.app_ad_leads (customer_phone, event_at DESC);

-- The ledger is append-only for people; this renames one source for everyone.
ALTER TABLE public.client_attributions DROP CONSTRAINT client_attributions_source_check;
DO $attr$
BEGIN
  IF EXISTS (SELECT 1 FROM public.client_attributions WHERE source = 'manychat_ad') THEN
    ALTER TABLE public.client_attributions DISABLE TRIGGER USER;
    UPDATE public.client_attributions SET source = 'whatsapp_ad' WHERE source = 'manychat_ad';
    ALTER TABLE public.client_attributions ENABLE TRIGGER USER;
  END IF;
END $attr$;
ALTER TABLE public.client_attributions ADD CONSTRAINT client_attributions_source_check
  CHECK (source = ANY (ARRAY['lead_form', 'manual', 'import', 'inferred', 'whatsapp_ad']));

-- p: {source_key, phone, at?, meta_ad_id?, ad_title?, campaign_id?, project_id?}.
-- One arrival from an ad. Returns {outcome, lead_id, task_id, client_id};
-- 'duplicate', 'not_linked' and 'invalid' are not logged.
CREATE OR REPLACE FUNCTION app_private.ad_lead_apply(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$
DECLARE
  ws uuid := app_private.workspace_of_kind('sales');
  v_at timestamptz := coalesce(nullif(p->>'at', '')::timestamptz, now());
  v_wa text := public.ksa_phone_canon(nullif(btrim(coalesce(p->>'phone', '')), ''));
  v_ad text := nullif(btrim(coalesce(p->>'meta_ad_id', '')), '');
  v_title text := left(nullif(btrim(coalesce(p->>'ad_title', '')), ''), 120);
  v_key text := p->>'source_key';
  req uuid := gen_random_uuid(); m public.app_ad_tags; r record; cid uuid; is_new boolean := false; outcome text; detail text; c jsonb;
  v_campaign uuid := app_private.lz_uuid(p->>'campaign_id'); v_exec uuid; v_adrow uuid; v_proj uuid := app_private.lz_uuid(p->>'project_id');
  pname text; attr uuid; cfg jsonb; hrs integer; v_label text;
  t record; rule jsonb; v_sched timestamptz; v_due timestamptz; v_inside boolean; task uuid; extra jsonb; svc jsonb := '{}'::jsonb;
  measured boolean := false; rep text; v_client text; tz text; badge text;
BEGIN
  IF ws IS NULL OR coalesce(v_wa, '') !~ '^[0-9]{7,15}$' OR v_key IS NULL THEN RETURN jsonb_build_object('outcome', 'invalid'); END IF;
  IF v_ad IS NOT NULL AND v_ad !~ '^[0-9]{5,25}$' THEN v_ad := NULL; END IF;

  -- The same ad for the same customer within 30 minutes counts once.
  PERFORM pg_advisory_xact_lock(hashtextextended('app-ad-lead:' || v_wa, 0));
  IF EXISTS (SELECT 1 FROM public.app_ad_leads l WHERE l.customer_phone = v_wa AND l.meta_ad_id IS NOT DISTINCT FROM v_ad AND l.outcome NOT IN ('no_evidence', 'error')
       AND l.event_at > v_at - interval '30 minutes' AND l.event_at < v_at + interval '30 minutes')
     OR EXISTS (SELECT 1 FROM public.app_ad_leads l WHERE l.source_key = v_key) THEN
    RETURN jsonb_build_object('outcome', 'duplicate');
  END IF;

  -- Which ad, ad set, campaign and project, as the app knows them now. The first
  -- customer from an ad lists it; a person can rename it or switch it off.
  IF v_ad IS NOT NULL THEN
    SELECT * INTO r FROM public.mos_resolve_ad(v_ad);
    SELECT * INTO m FROM public.app_ad_tags x WHERE x.workspace_id = ws AND x.meta_ad_id = v_ad;
    IF m.id IS NULL THEN
      INSERT INTO public.app_ad_tags(workspace_id, meta_ad_id, label, campaign_id, project_id)
      VALUES (ws, v_ad, coalesce(v_title, nullif(btrim(r.ad_name), ''), 'Ad ' || v_ad), r.campaign_id, r.project_id)
      ON CONFLICT (workspace_id, meta_ad_id) DO NOTHING RETURNING * INTO m;
      IF m.id IS NULL THEN SELECT * INTO m FROM public.app_ad_tags x WHERE x.workspace_id = ws AND x.meta_ad_id = v_ad; END IF;
    END IF;
    IF NOT m.active THEN RETURN jsonb_build_object('outcome', 'not_linked'); END IF;
    v_adrow := r.ad_id; v_exec := r.execution_id; v_campaign := coalesce(r.campaign_id, m.campaign_id, v_campaign);
    v_proj := coalesce(m.project_id, r.project_id, v_proj);
  END IF;
  v_label := coalesce(m.label, v_title, 'إعلان');
  v_proj := coalesce(v_proj, (SELECT coalesce(k.project_id, nullif(k.project_ids->>0, '')::uuid) FROM public.mos_campaigns k WHERE k.id = v_campaign));
  IF v_proj IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.records x JOIN public.models mm ON mm.id = x.model_id WHERE x.id = v_proj AND mm.name = 'all_projects') THEN
    v_proj := NULL;
  END IF;
  SELECT btrim(x.data->>'project_name') INTO pname FROM public.records x WHERE x.id = v_proj;

  IF v_wa IN (SELECT phone FROM public.app_task_exclusions) THEN outcome := 'test_number'; END IF;

  -- The client. The webhook's intake normally made it a moment ago; created at
  -- or after the message means this message brought them.
  cid := app_private.lz_client_by_phone(v_wa);
  IF cid IS NULL AND outcome IS NULL THEN
    BEGIN
      cid := app_private.sales_intake('whatsapp:' || v_key, 'whatsapp_ad',
        jsonb_strip_nulls(jsonb_build_object('phone', v_wa, 'at', v_at, 'campaign_id', v_campaign, 'ad_id', v_ad, 'project_id', v_proj, 'main_project_id', v_proj)));
    EXCEPTION WHEN OTHERS THEN
      outcome := 'no_client'; detail := left(SQLERRM, 300); cid := NULL;
    END;
  END IF;
  SELECT x.data, x.created_at >= v_at INTO c, is_new FROM public.records x WHERE x.id = cid;
  is_new := coalesce(is_new, false);
  IF outcome IS NULL AND public.ksa_phone_canon(c->>'phone_number') IN (SELECT phone FROM public.app_task_exclusions) THEN outcome := 'test_number'; END IF;

  IF cid IS NOT NULL AND coalesce(outcome, '') <> 'test_number' THEN
    -- An existing client: the ad joins their sources; the latest campaign and ad.
    IF NOT is_new THEN
      UPDATE public.records SET data = data
          || jsonb_build_object('client_sources',
               CASE WHEN jsonb_typeof(data->'client_sources') = 'array' THEN
                      CASE WHEN data->'client_sources' ? 'whatsapp_ad' THEN data->'client_sources' ELSE data->'client_sources' || '["whatsapp_ad"]'::jsonb END
                    ELSE '["whatsapp_ad"]'::jsonb END,
             'last_ad_lead_at', v_at)
          || CASE WHEN v_campaign IS NOT NULL THEN jsonb_build_object('campaign_id', v_campaign) ELSE '{}'::jsonb END
          || CASE WHEN v_adrow IS NOT NULL THEN jsonb_build_object('ad_id', v_adrow) ELSE '{}'::jsonb END
       WHERE id = cid;
    ELSE
      UPDATE public.records SET data = data || jsonb_build_object('last_ad_lead_at', v_at) WHERE id = cid;
    END IF;
    -- Source history: the first ad touch, then each later one.
    IF v_campaign IS NOT NULL OR v_exec IS NOT NULL OR v_adrow IS NOT NULL THEN
      INSERT INTO public.client_attributions(client_record_id, campaign_id, execution_id, ad_id, touch_type, occurred_at, source, note, channel)
      VALUES (cid, v_campaign, v_exec, v_adrow,
        CASE WHEN EXISTS (SELECT 1 FROM public.client_attributions_effective e WHERE e.client_record_id = cid AND e.touch_type = 'first') THEN 'last' ELSE 'first' END,
        v_at, 'whatsapp_ad', left(v_label, 200), 'paid_ad')
      RETURNING id INTO attr;
    END IF;
  END IF;

  IF outcome IS NULL AND NOT app_private.capture_on(ws, v_at) THEN outcome := 'capture_off'; END IF;

  -- Optional "already handled" window (0 = always a task).
  IF outcome IS NULL THEN
    cfg := app_private.ad_leads_settings(ws);
    hrs := greatest(0, least(168, coalesce((cfg->>'handled_hours')::integer, 0)));
    IF hrs > 0 AND (
         EXISTS (SELECT 1 FROM public.app_contacts k WHERE k.client_id = cid AND k.channel = 'call' AND k.outcome IN ('answered', 'outbound_answered')
                  AND k.arrived_at > v_at - make_interval(hours => hrs) AND k.arrived_at <= v_at + interval '5 minutes')
      OR EXISTS (SELECT 1 FROM public.call_logs l WHERE l.status = 'completed' AND l.creation_time > v_at - make_interval(hours => hrs)
                  AND l.creation_time <= v_at + interval '5 minutes'
                  AND (l.contact_id = cid OR public.ksa_phone_canon(l.contact_phone) = public.ksa_phone_canon(c->>'phone_number')))) THEN
      outcome := 'recently_called';
    END IF;
  END IF;

  IF outcome IS NULL THEN
    -- The client's open call task (earliest due), if any.
    SELECT x.id, x.data INTO t FROM public.records x JOIN public.models mm ON mm.id = x.model_id
     WHERE mm.name = 'followups' AND app_private.sales_id(x.data->'client_id') = cid::text
       AND app_private.sales_id(x.data->'followup_type') = ANY (app_private.call_task_types())
       AND coalesce(x.data->>'followup_status', 'open') IN ('open', 'in_progress', 'scheduled')
     ORDER BY nullif(x.data->>'scheduled_datetime', '')::timestamptz NULLS LAST, x.created_at, x.id LIMIT 1 FOR UPDATE OF x;
    rule := app_private.sr_rule(ws, 'new_lead_first_call');
    IF rule IS NOT NULL THEN SELECT s.scheduled_at, s.due_at, s.inside INTO v_sched, v_due, v_inside FROM app_private.sr_due(ws, rule, v_at) s; END IF;
    badge := 'إعلان: ' || v_label || coalesce(' · ' || nullif(pname, ''), '');
    extra := jsonb_build_object('priority', 'high', 'call_list_badge', badge,
        'ad_lead_id', req, 'ad_lead_label', v_label, 'meta_ad_id', v_ad,
        'ad_leads', coalesce(t.data->'ad_leads', '[]'::jsonb) || jsonb_build_array(jsonb_build_object('lead_id', req, 'label', v_label, 'meta_ad_id', v_ad,
          'at', v_at, 'source', 'whatsapp')))
      || CASE WHEN v_campaign IS NOT NULL THEN jsonb_build_object('ad_campaign_id', v_campaign) ELSE '{}'::jsonb END
      || CASE WHEN v_proj IS NOT NULL THEN jsonb_build_object('call_list_project_id', v_proj) ELSE '{}'::jsonb END;
    IF rule IS NOT NULL THEN
      svc := jsonb_build_object('due_explicit', true, 'service_rule', rule->>'key', 'service_what', 'new_lead_first_call', 'service_arrived_at', v_at,
        'service_due_at', v_due, 'service_inside_hours', v_inside, 'service_responsible', rule->>'responsible',
        'service_duty', app_private.sr_duty(rule), 'service_lead_kind', 'ad');
    END IF;
    IF t.id IS NULL THEN
      -- Timed and routed on insert (duty new_lead_calls, owner first).
      task := app_private.sales_task(cid, 'appointment_booking_call', coalesce(v_sched, v_at), 'ad_lead:' || req, extra || svc);
      outcome := 'task_created';
    ELSE
      measured := rule IS NOT NULL AND coalesce(t.data->>'service_what', '') = '' AND app_private.sales_id(t.data->'followup_type') = 'appointment_booking_call';
      UPDATE public.records SET data = data || extra || CASE WHEN measured THEN svc ELSE '{}'::jsonb END
          || jsonb_build_object('original_due_at', coalesce(data->'original_due_at', data->'scheduled_datetime'),
               'scheduled_datetime', least(coalesce(nullif(data->>'scheduled_datetime', '')::timestamptz, 'infinity'::timestamptz), coalesce(v_sched, v_at)))
       WHERE id = t.id;
      IF measured THEN PERFORM app_private.duty_assign_task(t.id, 'ad_lead', NULL); END IF;
      task := t.id;
      outcome := 'task_updated';
    END IF;
    -- "Call now" to whoever holds it.
    SELECT app_private.sales_id(x.data->'sales_rep'), coalesce(nullif(x.data->>'client_name', ''), x.data->>'client_phone', '')
      INTO rep, v_client FROM public.records x WHERE x.id = task;
    IF nullif(rep, '') IS NOT NULL THEN
      tz := app_private.ws_tz(ws);
      PERFORM app_private.lz_notify(rep::uuid, 'level_zero_duty_call',
        'Ad lead (' || v_label || ') — call now: ' || v_client,
        'عميل من إعلان (' || v_label || ') — اتصل الآن: ' || v_client,
        CASE WHEN v_due IS NULL THEN 'Open the task and tap Call.' ELSE 'Tap Call on the task by ' || to_char(v_due AT TIME ZONE tz, 'HH24:MI') || '.' END,
        CASE WHEN v_due IS NULL THEN 'افتح المهمة واضغط اتصال.' ELSE 'اضغط اتصال في المهمة قبل ' || to_char(v_due AT TIME ZONE tz, 'HH24:MI') || '.' END,
        '/sales-workspace/work-queue', 'ad_lead:' || task || ':' || req, now());
    END IF;
  END IF;

  INSERT INTO public.app_ad_leads(id, workspace_id, customer_phone, client_id, ad_tag_id, meta_ad_id, label, ad_row_id, execution_id, campaign_id,
      project_id, source, source_key, event_at, new_client, outcome, detail, task_id, attribution_id)
  VALUES (req, ws, v_wa, cid, m.id, v_ad, v_label, v_adrow, v_exec, v_campaign, v_proj, 'whatsapp', v_key, v_at, is_new,
      outcome, detail, task, attr);
  RETURN jsonb_build_object('outcome', outcome, 'lead_id', req, 'task_id', task, 'client_id', cid, 'new_client', is_new);
END $$;

-- An ad lead never fails the capture: a failure is a logged row.
CREATE OR REPLACE FUNCTION app_private.ad_lead_safe(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE ws uuid := app_private.workspace_of_kind('sales');
BEGIN
  RETURN app_private.ad_lead_apply(p);
EXCEPTION WHEN OTHERS THEN
  IF ws IS NOT NULL AND p->>'source_key' IS NOT NULL THEN
    INSERT INTO public.app_ad_leads(workspace_id, customer_phone, source, source_key, event_at, outcome, detail)
    VALUES (ws, public.ksa_phone_canon(p->>'phone'), 'whatsapp', p->>'source_key', coalesce(nullif(p->>'at', '')::timestamptz, now()), 'error', left(SQLERRM, 300))
    ON CONFLICT (source_key) DO NOTHING;
  END IF;
  RETURN jsonb_build_object('outcome', 'error');
END $$;

-- The opening message of a click-to-WhatsApp ad carries its referral.
CREATE FUNCTION app_private.ad_lead_from_message(p public.chat_messages) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE ad jsonb := p.meta->'ad';
BEGIN
  IF p.flow <> 'in' OR ad IS NULL OR jsonb_typeof(ad) <> 'object' THEN RETURN NULL; END IF;
  RETURN app_private.ad_lead_safe(jsonb_build_object('source_key', p.id, 'at', p.date,
    'phone', public.ksa_phone_canon(coalesce(nullif(p.from_phone, ''), split_part(p.chat_wid, '@', 1))),
    'meta_ad_id', ad->>'ad_id', 'ad_title', ad->>'ad_title',
    'campaign_id', ad->'resolved'->>'campaign_id', 'project_id', ad->'resolved'->>'project_id'));
END $$;

SELECT pg_temp.fn_patch('public.app_ad_tags_list(timestamptz,timestamptz)',
  $p$'id', a.id, 'tag_id', a.tag_id, 'tag_name', a.tag_name, 'meta_ad_id', a.meta_ad_id,$p$, $p$'id', a.id, 'meta_ad_id', a.meta_ad_id,$p$,
  $p$count(DISTINCT l.contact_id) FILTER$p$, $p$count(DISTINCT l.customer_phone) FILTER$p$);

-- p: {id?, meta_ad_id, label, campaign_id?, project_id?, active?}. Names an ad,
-- or edits its link. Switching a link off stops its leads and tasks.
CREATE OR REPLACE FUNCTION public.app_ad_tags_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$
DECLARE
  me uuid := app_private.ad_tags_manager(); ws uuid := app_private.workspace_of_kind('sales');
  v_id uuid := nullif(p->>'id', '')::uuid; v_ad text := btrim(coalesce(p->>'meta_ad_id', '')); v_label text := btrim(coalesce(p->>'label', ''));
  v_campaign uuid := nullif(p->>'campaign_id', '')::uuid; v_proj uuid := nullif(p->>'project_id', '')::uuid;
  v_active boolean := coalesce((p->>'active')::boolean, true); a public.app_ad_tags;
BEGIN
  IF v_ad !~ '^[0-9]{5,25}$' THEN RAISE EXCEPTION 'The Meta ad ID is a number' USING ERRCODE = '22023'; END IF;
  IF char_length(v_label) NOT BETWEEN 1 AND 120 THEN RAISE EXCEPTION 'A label of 1 to 120 characters is required' USING ERRCODE = '22023'; END IF;
  IF v_campaign IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.mos_campaigns k WHERE k.id = v_campaign) THEN RAISE EXCEPTION 'Unknown campaign' USING ERRCODE = '22023'; END IF;
  IF v_proj IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.records x JOIN public.models mm ON mm.id = x.model_id WHERE x.id = v_proj AND mm.name = 'all_projects') THEN
    RAISE EXCEPTION 'Unknown project' USING ERRCODE = '22023';
  END IF;
  IF v_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.app_ad_tags x WHERE x.id = v_id AND x.workspace_id = ws) THEN RAISE EXCEPTION 'not_found'; END IF;
  IF EXISTS (SELECT 1 FROM public.app_ad_tags x WHERE x.workspace_id = ws AND x.meta_ad_id = v_ad AND x.id IS DISTINCT FROM v_id) THEN
    RAISE EXCEPTION 'This ad is already linked' USING ERRCODE = '23505';
  END IF;
  IF v_id IS NULL THEN
    INSERT INTO public.app_ad_tags(workspace_id, meta_ad_id, label, campaign_id, project_id, active, updated_by)
    VALUES (ws, v_ad, v_label, v_campaign, v_proj, v_active, me) RETURNING * INTO a;
  ELSE
    UPDATE public.app_ad_tags SET meta_ad_id = v_ad, label = v_label, campaign_id = v_campaign, project_id = v_proj, active = v_active, updated_at = now(), updated_by = me
     WHERE id = v_id RETURNING * INTO a;
  END IF;
  INSERT INTO public.app_access_audit(actor_user_id, workspace_id, action, payload) VALUES (me, ws, 'ad_tags_save', p);
  RETURN to_jsonb(a);
END $$;

SELECT pg_temp.fn_patch('public.app_ad_leads_recent(uuid,uuid,integer)',
  $p$'client_name', coalesce(nullif(c.data->>'client_name', ''), k.display_name), 'phone', coalesce(k.whatsapp_id, k.phone),$p$,
  $p$'client_name', nullif(c.data->>'client_name', ''), 'phone', l.customer_phone,$p$,
  E'    LEFT JOIN public.app_manychat_contacts k ON k.account_id = l.account_id AND k.contact_id = l.contact_id\n', E'');

SELECT pg_temp.fn_patch('public.app_meta_insights_campaign(uuid,date,date)',
  $p$jsonb_build_object('id', a.id, 'label', a.label, 'tag_id', a.tag_id, 'tag_name', a.tag_name)$p$, $p$jsonb_build_object('id', a.id, 'label', a.label)$p$);

-- ---------------------------------------------------------------- test numbers keep their own read
CREATE FUNCTION public.app_task_exclusions(p_workspace uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE w public.app_workspaces;
BEGIN
  SELECT * INTO w FROM public.app_workspaces WHERE id = p_workspace AND kind = 'sales';
  IF w.id IS NULL THEN RAISE EXCEPTION 'Unknown Sales workspace'; END IF;
  PERFORM app_private.require(w.id, 'workspace.settings.manage');
  RETURN jsonb_build_object('test_numbers', coalesce((SELECT jsonb_agg(jsonb_build_object('phone', x.phone, 'label', x.label, 'created_at', x.created_at) ORDER BY x.created_at)
    FROM public.app_task_exclusions x), '[]'::jsonb));
END $$;
SELECT pg_temp.fn_patch('public.app_task_exclusions_save(uuid,text,text,text)',
  $p$RETURN public.app_bot_calls(w.id) || jsonb_build_object('cancelled', n);$p$, $p$RETURN public.app_task_exclusions(w.id) || jsonb_build_object('cancelled', n);$p$);

-- ---------------------------------------------------------------- left out of every dashboard: test numbers
CREATE OR REPLACE FUNCTION app_private.dashboard_ignored(p_client uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$ SELECT p_client IS NOT NULL AND p_client IN (SELECT t FROM app_private.dashboard_test_clients() t) $$;
CREATE OR REPLACE FUNCTION app_private.dashboard_ignored_clients() RETURNS SETOF uuid
LANGUAGE sql STABLE AS $$ SELECT t FROM app_private.dashboard_test_clients() t $$;
CREATE OR REPLACE FUNCTION app_private.dashboard_ignored_phones() RETURNS SETOF text
LANGUAGE sql STABLE
AS $$
  SELECT x.phone FROM public.app_task_exclusions x
  UNION
  SELECT z.p
    FROM app_private.dashboard_test_clients() t JOIN public.records r ON r.id = t,
    LATERAL unnest(ARRAY[r.data->>'phone_number', r.data->>'other_phone']) raw(v),
    LATERAL (SELECT app_private.phone_key(raw.v) AS p) z
   WHERE length(z.p) >= 9
$$;
-- The WhatsApp report knows a contact by their phone; it runs as the caller.
CREATE OR REPLACE FUNCTION app_private.dashboard_ignored_contacts() RETURNS SETOF text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$ SELECT p FROM app_private.dashboard_ignored_phones() p WHERE app_private.is_foundation_administrator() OR app_private.sales_member() $$;

-- ---------------------------------------------------------------- dashboards, home and the timeline read chat_messages
SELECT pg_temp.fn_swap('app_private.dashboard_group(jsonb,timestamptz,timestamptz)',
  $p$    SELECT l.client_id AS id, f.at, 'whatsapp' AS via$p$, $p$    UNION ALL
    SELECT app_private.as_uuid(public._link_client_id_of(c.data))$p$,
  $p$    SELECT cand.client_id AS id, f.at, 'whatsapp' AS via
      FROM (SELECT DISTINCT i2.conversation_record_id AS chat, app_private.as_uuid(public._link_client_id_of(rc.data)) AS client_id
              -- only the columns used: chat_messages.kind would hide the variable "kind"
              FROM (SELECT x.conversation_record_id, x.flow, x.chat_wid, x.date FROM public.chat_messages x) i2
              JOIN public.records rc ON rc.id = i2.conversation_record_id
             WHERE kind = 'new_arrivals' AND ch IN ('any', 'whatsapp') AND i2.flow = 'in'
               AND i2.chat_wid NOT LIKE '%@g.us' AND i2.date BETWEEN p_from AND p_to) cand
      CROSS JOIN LATERAL (SELECT i.date AS at FROM public.chat_messages i
                           WHERE i.conversation_record_id = cand.chat AND i.flow = 'in' ORDER BY i.date LIMIT 1) f
     WHERE cand.client_id IS NOT NULL
$p$);
SELECT pg_temp.fn_swap('app_private.dashboard_group(jsonb,timestamptz,timestamptz)',
  $p$    SELECT br.client_id, min(br.tagged_at) FROM public.app_broadcast_recipients br$p$, $p$    SELECT l.client_id, min(l.event_at) FROM public.app_ad_leads l$p$, '');

CREATE OR REPLACE FUNCTION public.app_dashboard_options() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$
BEGIN
  PERFORM app_private.dashboard_user();
  RETURN jsonb_build_object(
    'owners', coalesce((SELECT jsonb_agg(jsonb_build_object('id', u.id, 'name', coalesce(nullif(u.name_ar, ''), nullif(u.name_en, ''), u.email)) ORDER BY u.name_ar)
                          FROM public.users u WHERE u.is_active), '[]'::jsonb));
END $$;

SELECT pg_temp.fn_patch('public.app_dashboard_card(jsonb,text,integer,integer)',
  $p$the client, not just a broadcast, a bot message or a field change.$p$, $p$the client, not just a bot message or a field change.$p$);

SELECT pg_temp.fn_patch('public.app_home_now()',
  E'  links AS MATERIALIZED (SELECT l.contact_id, l.client_id FROM public.app_manychat_client_links l WHERE l.account_id = ''1569714''),\n', E'');
SELECT pg_temp.fn_swap('public.app_home_now()', $p$  last_msg AS ($p$, $p$  missed AS ($p$,
  $p$  last_msg AS (
    SELECT DISTINCT ON (i.chat_wid) i.chat_wid, i.conversation_record_id, i.flow AS direction, i.date AS occurred_at, left(i.body, 80) AS txt
      FROM public.chat_messages i
     WHERE i.date > now() - interval '7 days' AND i.chat_wid NOT LIKE '%@g.us'
     ORDER BY i.chat_wid, i.date DESC),
  waiting AS (
    SELECT DISTINCT ON (c.id) c.id AS client_id, c.name, m.occurred_at AS at, m.txt
      FROM last_msg m JOIN public.records ch ON ch.id = m.conversation_record_id
      JOIN clients c ON c.id = app_private.as_uuid(public._link_client_id_of(ch.data))
     WHERE m.direction = 'in' AND m.occurred_at < now() - interval '1 hour'
     ORDER BY c.id, m.occurred_at DESC),
$p$);
SELECT pg_temp.fn_swap('public.app_home_now()', $p$  recent AS ($p$, $p$  no_task AS ($p$,
  $p$  recent AS (
    SELECT app_private.as_uuid(public._link_client_id_of(ch.data)) AS client_id, i.date AS at, 'message' AS what
      FROM public.chat_messages i JOIN public.records ch ON ch.id = i.conversation_record_id
     WHERE i.flow = 'in' AND i.date > now() - interval '24 hours' AND i.chat_wid NOT LIKE '%@g.us'),
$p$);
SELECT pg_temp.fn_swap('public.app_home_now()', $p$    SELECT coalesce(e.client_id, l.client_id) AS client_id, e.at, e.meaning AS why$p$,
  E'      FROM public.records t\n     WHERE t.model_id = m_f AND t.data->>''followup_status'' = ''completed'' AND t.data->>''call_result'' IN (''interested'', ''still_interested'')',
  E'    SELECT app_private.as_uuid(app_private.sales_id(t.data->''client_id'')) AS client_id, app_private.ts_or(t.data->>''actual_datetime'', NULL) AS at, ''result:'' || (t.data->>''call_result'') AS why\n');

SELECT pg_temp.fn_swap('public.app_home_period(text)', $p$  staff_msgs AS MATERIALIZED ($p$, $p$  -- where each new client came from:$p$,
  $p$  staff_msgs AS MATERIALIZED (
    SELECT a.client_id, max(i.date) AS last_staff
      FROM arrivals a JOIN public.records c ON c.id = a.client_id
      JOIN public.chat_messages i ON i.chat_wid = public.ksa_phone_canon(c.data->>'phone_number') || '@c.us'
     WHERE i.flow = 'out' AND app_private.chat_human_source(i.send_source, i.ack) AND i.date >= p_from GROUP BY 1),
$p$);
SELECT pg_temp.fn_swap('public.app_home_period(text)', $p$  -- where each new client came from:$p$, $p$           WHEN EXISTS (SELECT 1 FROM calls c WHERE c.client_id = a.client_id AND c.dir = 'inbound'$p$,
  $p$  -- where each new client came from: an ad around that time, a call, added in the app, else WhatsApp
  sourced AS (
    SELECT a.client_id, a.t0,
      CASE WHEN EXISTS (SELECT 1 FROM public.app_ad_leads l WHERE l.client_id = a.client_id AND l.event_at BETWEEN a.t0 - interval '1 day' AND a.t0 + interval '1 day') THEN 'campaign'
$p$);
SELECT pg_temp.fn_swap('public.app_home_period(text)', $p$  sig AS (SELECT e.project_id AS pid,$p$, $p$  appt AS (SELECT$p$,
  $p$  sig AS (SELECT l.project_id AS pid, count(DISTINCT l.client_id) AS n FROM public.app_ad_leads l
            WHERE l.project_id IS NOT NULL AND l.event_at >= p_from AND l.event_at < p_to AND NOT app_private.dashboard_ignored(l.client_id) GROUP BY 1),
$p$);

SELECT pg_temp.fn_swap('public.app_interested_clients(integer,integer,uuid,text)',
  $p$  -- a client's projects: what they tapped in the bot,$p$, $p$        FROM public.records a WHERE a.model_id IN (SELECT id FROM public.models WHERE name IN ('appointments', 'visits'))$p$,
  $p$  -- a client's projects: their appointments and visits, and the ad that brought them
  projects AS MATERIALIZED (
    SELECT DISTINCT x.client_id, x.project_id FROM (
      SELECT app_private.as_uuid(app_private.sales_id(a.data->'client_id')) AS client_id, app_private.as_uuid(app_private.sales_id(a.data->'project_id')) AS project_id
$p$);

SELECT pg_temp.fn_swap('app_private.timeline_events(uuid[],timestamptz,timestamptz)', $p$  links AS MATERIALIZED ($p$, $p$  -- calls in the period with their client link$p$,
  $p$  links AS MATERIALIZED (
    SELECT r.id AS client_id, p.phone || '@c.us' AS wid
      FROM public.records r CROSS JOIN LATERAL unnest(ARRAY[public.ksa_phone_canon(r.data->>'phone_number'), public.ksa_phone_canon(r.data->>'other_phone')]) p(phone)
     WHERE r.id IN (SELECT id FROM c) AND p.phone IS NOT NULL),
$p$);
SELECT pg_temp.fn_swap('app_private.timeline_events(uuid[],timestamptz,timestamptz)', $p$  -- WhatsApp (few clients: per contact; many clients: by time)$p$, $p$  -- calls
$p$,
  $p$  -- WhatsApp (few clients: per conversation; many clients: by time)
  SELECT l.client_id, i.date,
         CASE WHEN i.flow = 'in' THEN 'whatsapp_in' WHEN app_private.chat_human_source(i.send_source, i.ack) THEN 'whatsapp_staff' ELSE 'whatsapp_out' END,
         NULL, NULL, 'chat_messages', i.id,
         jsonb_build_object('text', left(i.body, 160), 'type', i.kind, 'reply', i.quoted IS NOT NULL)
    FROM links l JOIN public.chat_messages i ON i.chat_wid = l.wid AND i.date BETWEEN p_from AND p_to
   WHERE small
  UNION ALL
  SELECT l.client_id, i.date,
         CASE WHEN i.flow = 'in' THEN 'whatsapp_in' WHEN app_private.chat_human_source(i.send_source, i.ack) THEN 'whatsapp_staff' ELSE 'whatsapp_out' END,
         NULL, NULL, 'chat_messages', i.id,
         jsonb_build_object('text', left(i.body, 160), 'type', i.kind, 'reply', i.quoted IS NOT NULL)
    FROM public.chat_messages i JOIN links l ON l.wid = i.chat_wid
   WHERE NOT small AND i.date BETWEEN p_from AND p_to
  UNION ALL
$p$);
SELECT pg_temp.fn_patch('app_private.timeline_events(uuid[],timestamptz,timestamptz)',
  $p$'automatic', t.created_by_user_id IS NULL, 'broadcast_id', t.data->>'broadcast_id', 'imported',$p$, $p$'automatic', t.created_by_user_id IS NULL, 'imported',$p$);

SELECT pg_temp.fn_swap('public.app_client_summary_facts(uuid,timestamptz)', $p$    -- The unified number (ManyChat), oldest → newest.$p$, $p$    'changes', coalesce($p$, '');
SELECT pg_temp.fn_patch('public.app_client_summary_facts(uuid,timestamptz)',
  $p$    -- The sales number (gateway), oldest → newest.$p$, $p$    -- WhatsApp, oldest → newest.$p$);

SELECT pg_temp.fn_patch('public.app_project_send_context(uuid)',
  $p$'main_project_id', c->>'main_project_id',
      'interest_project_id', (SELECT i.project_id FROM public.app_client_project_interest i WHERE i.client_id = p_client ORDER BY i.level DESC, i.last_at DESC LIMIT 1)),$p$,
  $p$'main_project_id', c->>'main_project_id'),$p$);

ALTER TABLE public.app_project_messages DROP CONSTRAINT app_project_messages_source_check;
UPDATE public.app_project_messages SET source = 'imported' WHERE source NOT IN ('imported', 'manual');
ALTER TABLE public.app_project_messages ADD CONSTRAINT app_project_messages_source_check CHECK (source IN ('imported', 'manual'));

-- ---------------------------------------------------------------- the WhatsApp report reads the sales lines
-- A contact is a customer's phone. Runs for administrators (checked by the
-- callers), who may not read the lines registry themselves.
CREATE OR REPLACE FUNCTION app_private.whatsapp_report_messages(p_start timestamptz, p_end timestamptz)
 RETURNS TABLE(contact_id text, message_id text, occurred_at timestamptz, direction text, kind text, human_sender text, author text, bot boolean, source_error text, body text)
LANGUAGE sql STABLE SECURITY DEFINER ROWS 200000 SET search_path TO '' SET work_mem TO '64MB'
AS $$
 SELECT public.ksa_phone_canon(split_part(m.chat_wid,'@',1)),m.id,m.date,m.flow,coalesce(nullif(m.kind,''),'unknown'),
   CASE WHEN m.flow='out' AND app_private.chat_human_source(m.send_source,m.ack) THEN coalesce(nullif(m.meta->>'sent_by',''),m.device_id) END,
   CASE WHEN m.flow='out' THEN (SELECT coalesce(nullif(u.name_ar,''),nullif(u.name_en,'')) FROM public.users u WHERE u.auth_uid::text=m.meta->>'sent_by' LIMIT 1) END,
   coalesce(m.send_source,'')='ai',CASE WHEN m.flow='out' AND m.ack='failed' THEN 'failed' END,
   coalesce(nullif(m.body,''),m.media_caption,m.transcript)
 FROM public.chat_messages m JOIN public.app_whatsapp_connections c ON c.session_name=m.device_id AND c.purpose='sales'
 WHERE m.chat_wid LIKE '%@c.us' AND m.date>=p_start AND m.date<p_end
$$;

DROP FUNCTION IF EXISTS app_private.whatsapp_contact_origins(timestamptz, timestamptz);
CREATE FUNCTION app_private.whatsapp_contact_origins(p_start timestamptz, p_end timestamptz)
 RETURNS TABLE(contact_id text, first_in_at timestamptz, period_first_in timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
 WITH p AS (SELECT public.ksa_phone_canon(split_part(m.chat_wid,'@',1)) contact_id,m.chat_wid,min(m.date) at
   FROM public.chat_messages m JOIN public.app_whatsapp_connections c ON c.session_name=m.device_id AND c.purpose='sales'
   WHERE m.flow='in' AND m.chat_wid LIKE '%@c.us' AND m.date>=p_start AND m.date<p_end GROUP BY 1,2)
 SELECT p.contact_id,(SELECT min(f.date) FROM public.chat_messages f WHERE f.chat_wid=p.chat_wid AND f.flow='in'),p.at
 FROM p WHERE coalesce(p.contact_id,'') NOT IN (SELECT x FROM app_private.dashboard_ignored_contacts() x)
$$;

-- What the report says about its own history.
CREATE FUNCTION app_private.whatsapp_report_history(p_cutoff timestamptz DEFAULT now()) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
 SELECT jsonb_build_object('first_at',min(m.date),'last_at',max(m.date),'last_import_at',max(m.date),'complete',true,
     'contacts',count(DISTINCT m.chat_wid),'cutoff',p_cutoff)
 FROM public.chat_messages m JOIN public.app_whatsapp_connections c ON c.session_name=m.device_id AND c.purpose='sales'
 WHERE m.chat_wid LIKE '%@c.us'
$$;

-- Who a report row is, and the conversation to open.
CREATE FUNCTION app_private.whatsapp_contact_card(p_contact text)
 RETURNS TABLE(display_name text, phone text, chat_record_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
 SELECT coalesce((SELECT nullif(r.data->>'client_name','') FROM public.records r WHERE r.id=app_private.lz_client_by_phone(p_contact)),p_contact),p_contact,
   (SELECT m.conversation_record_id FROM public.chat_messages m WHERE m.chat_wid=p_contact||'@c.us' ORDER BY m.date DESC LIMIT 1)
$$;

SELECT pg_temp.fn_patch('app_private.whatsapp_insight_cohort(timestamptz,timestamptz)',
  $p$ -- A person's reply: a typed message with a staff identity, or a flow sent from Live Chat.$p$, $p$ -- A person's reply.$p$,
  E'AND source_error IS NULL\n   UNION ALL SELECT contact_id,occurred_at,author,body FROM app_private.whatsapp_staff_flows(p_start,p_end)),', E'AND source_error IS NULL),');

SELECT pg_temp.fn_swap('public.app_whatsapp_report(date,date)', $p$    'history',(SELECT$p$, $p$    'totals',(SELECT$p$, E'    ''history'',app_private.whatsapp_report_history(b),\n');

SELECT pg_temp.fn_patch('public.app_whatsapp_evidence(date,date,jsonb,integer)',
  $p$SELECT r.*,c.display_name,coalesce(c.phone,c.whatsapp_id) phone,$p$, $p$SELECT r.*,c.display_name,c.phone,c.chat_record_id,$p$,
  $p$JOIN public.app_manychat_contacts c ON c.account_id='1569714' AND c.contact_id=r.contact_id$p$, $p$CROSS JOIN LATERAL app_private.whatsapp_contact_card(r.contact_id) c$p$,
  $p$SELECT m.contact_id,c.display_name,coalesce(c.phone,c.whatsapp_id) phone,m.message_id source_message_id,$p$, $p$SELECT m.contact_id,c.display_name,c.phone,c.chat_record_id,m.message_id source_message_id,$p$,
  $p$JOIN public.app_manychat_contacts c ON c.account_id='1569714' AND c.contact_id=m.contact_id$p$, $p$CROSS JOIN LATERAL app_private.whatsapp_contact_card(m.contact_id) c$p$);

SELECT pg_temp.fn_patch('public.app_whatsapp_insights(date,date)',
  E'b:=least((p_to+1)::timestamp AT TIME ZONE ''Asia/Riyadh'',now(),\n   coalesce((SELECT last_successful_at FROM public.app_manychat_sync WHERE account_id=''1569714''),now()));',
  E'b:=least((p_to+1)::timestamp AT TIME ZONE ''Asia/Riyadh'',now());',
  $p$ -- A person's reply: a typed message with a staff identity, or a flow sent from Live Chat.$p$, $p$ -- A person's reply.$p$,
  E'AND source_error IS NULL\n   UNION ALL SELECT contact_id,occurred_at FROM app_private.whatsapp_staff_flows(a,b)),', E'AND source_error IS NULL),');
SELECT pg_temp.fn_swap('public.app_whatsapp_insights(date,date)', $p$   'history',(SELECT$p$, $p$   'clients',(SELECT$p$, E'   ''history'',app_private.whatsapp_report_history(b),\n');
SELECT pg_temp.fn_swap('public.app_whatsapp_insights(date,date)', $p$   'clients',(SELECT$p$, $p$   'topics',coalesce($p$,
  E'   ''clients'',(SELECT jsonb_build_object(''total'',count(*),''new'',count(*) FILTER(WHERE first_in_at>=a),''returning'',count(*) FILTER(WHERE first_in_at<a)) FROM origins),\n');

SELECT pg_temp.fn_patch('public.app_whatsapp_insight_evidence(date,date,jsonb,integer)',
  $p$NOT IN('all','new','returning','broadcast','organic','organic_new','organic_returning'))$p$, $p$NOT IN('all','new','returning'))$p$,
  E'b:=least((p_to+1)::timestamp AT TIME ZONE ''Asia/Riyadh'',now(),\n   coalesce((SELECT last_successful_at FROM public.app_manychat_sync WHERE account_id=''1569714''),now()));',
  E'b:=least((p_to+1)::timestamp AT TIME ZONE ''Asia/Riyadh'',now());',
  $p$c.display_name,coalesce(c.phone,c.whatsapp_id) phone,'in'::text direction$p$, $p$c.display_name,c.phone,c.chat_record_id,'in'::text direction$p$,
  $p$LEFT JOIN public.app_manychat_contacts c ON c.account_id='1569714' AND c.contact_id=r.contact_id$p$, $p$LEFT JOIN LATERAL app_private.whatsapp_contact_card(r.contact_id) c ON true$p$,
  $p$c.display_name,coalesce(c.phone,c.whatsapp_id) phone FROM representatives r$p$, $p$c.display_name,c.phone,c.chat_record_id FROM representatives r$p$);
SELECT pg_temp.fn_swap('public.app_whatsapp_insight_evidence(date,date,jsonb,integer)', E'\n         WHEN ''broadcast'' THEN o.outreach_at IS NOT NULL', $p$ END))),$p$, '');

-- ---------------------------------------------------------------- generic triggers that lived under ManyChat names
CREATE FUNCTION app_private.call_task_link_trigger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$
DECLARE task record;
BEGIN
  BEGIN
    IF NEW.client_id IS NULL THEN RETURN NULL; END IF;
    SELECT r.id, r.data INTO task FROM public.records r JOIN public.models m ON m.id = r.model_id
     WHERE m.name = 'followups' AND app_private.sales_id(r.data->'client_id') = NEW.client_id::text
       AND app_private.sales_id(r.data->'followup_type') IN ('appointment_booking_call','missed_call_callback','sales_request','evening_intro_call')
       AND coalesce(r.data->>'followup_status','open') IN ('open','in_progress','scheduled')
       AND coalesce(nullif(r.data->>'service_arrived_at','')::timestamptz, r.created_at) <= NEW.arrived_at
     ORDER BY r.created_at, r.id LIMIT 1 FOR UPDATE OF r;
    IF task.id IS NULL OR coalesce(task.data->'call_log_ids', '[]'::jsonb) ? NEW.source_id THEN RETURN NULL; END IF;
    UPDATE public.records SET data = data || jsonb_build_object(
        'call_log_ids', coalesce(data->'call_log_ids', '[]'::jsonb) || to_jsonb(NEW.source_id),
        'last_call_at', NEW.arrived_at, 'last_call_by', NEW.responded_by, 'last_call_outcome', NEW.outcome)
      || CASE WHEN data ? 'first_call_at' THEN '{}'::jsonb ELSE jsonb_build_object('first_call_at', NEW.arrived_at, 'first_call_by', NEW.responded_by,
           'first_call_id', NEW.source_id, 'first_call_outcome', NEW.outcome) END
     WHERE id = task.id;
    UPDATE public.app_contacts SET task_id = coalesce(task_id, task.id) WHERE id = NEW.id;
  EXCEPTION WHEN OTHERS THEN
    PERFORM app_private.lz_alert('call_task_link_failed', 'error', jsonb_build_object('contact', NEW.id, 'error', SQLERRM, 'sqlstate', SQLSTATE));
  END;
  RETURN NULL;
END $$;

CREATE FUNCTION app_private.sales_notification_push() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$
DECLARE ar boolean;
BEGIN
  BEGIN
    IF NOT coalesce((SELECT (w.settings->'push'->>'enabled')::boolean FROM public.app_workspaces w WHERE w.kind = 'sales' LIMIT 1), false) THEN RETURN NULL; END IF;
    SELECT coalesce(u.preferred_language, 'ar') <> 'en' INTO ar FROM public.users u WHERE u.id = NEW.user_id AND u.is_active;
    IF ar IS NULL THEN RETURN NULL; END IF;
    INSERT INTO app_private.maqsam_incoming_deliveries(user_id, subscription_id, phase, payload, expires_at, notification_id)
    SELECT NEW.user_id, ps.id, 'notification',
      jsonb_build_object('kind', 'sales_notification', 'notificationKind', NEW.kind,
        'title', CASE WHEN ar THEN coalesce(NEW.title_ar, NEW.title_en) ELSE coalesce(NEW.title_en, NEW.title_ar) END,
        'body', CASE WHEN ar THEN coalesce(NEW.body_ar, NEW.body_en, '') ELSE coalesce(NEW.body_en, NEW.body_ar, '') END,
        'url', CASE WHEN NEW.url LIKE '/%' AND NEW.url NOT LIKE '//%' THEN NEW.url ELSE '/' END,
        'tag', coalesce(NEW.dedupe_key, NEW.id::text)),
      clock_timestamp() + interval '10 minutes', NEW.id
      FROM public.push_subscriptions ps JOIN public.users u ON u.id = ps.user_id AND u.auth_uid = ps.auth_uid AND u.is_active
     WHERE ps.user_id = NEW.user_id
    ON CONFLICT (notification_id, subscription_id) WHERE notification_id IS NOT NULL DO NOTHING;
  EXCEPTION WHEN OTHERS THEN
    PERFORM app_private.lz_alert('sales_push_failed', 'error', jsonb_build_object('notification', NEW.id, 'error', SQLERRM, 'sqlstate', SQLSTATE));
  END;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS zz_alk_call_task_link ON public.app_contacts;
CREATE TRIGGER zz_alk_call_task_link AFTER INSERT ON public.app_contacts
  FOR EACH ROW WHEN (NEW.channel = 'call' AND NEW.outcome IN ('outbound_answered','outbound_unanswered','answered') AND NEW.source_table = 'call_logs')
  EXECUTE FUNCTION app_private.call_task_link_trigger();
DROP TRIGGER IF EXISTS zz_alk_sales_notification_push ON public.notifications;
CREATE TRIGGER zz_alk_sales_notification_push AFTER INSERT ON public.notifications
  FOR EACH ROW WHEN (NEW.workspace = 'sales' AND NEW.read_at IS NULL) EXECUTE FUNCTION app_private.sales_notification_push();

-- ---------------------------------------------------------------- data left behind
-- A thread on the old line can never be answered there: close it, on the record.
UPDATE public.app_response_obligations SET status = 'no_reply_needed', responded_at = now(), resolution = 'other',
    resolution_note = 'The line it arrived on was removed.', updated_at = now(),
    events = events || jsonb_build_array(jsonb_build_object('at', now(), 'event', 'closed', 'rule', 'line_removed'))
 WHERE company_number LIKE 'manychat:%' AND status IN ('open','late_open');
ALTER TABLE public.app_member_profiles DROP COLUMN IF EXISTS manychat_email;

-- The catalog's wording follows the product; older versions stay as they were.
UPDATE public.app_sales_policy SET catalog = replace(replace(replace(catalog::text,
    ' في ManyChat', ''), 'Reply on ManyChat to the customer', 'Reply to the customer'), ' on ManyChat', '')::jsonb
 WHERE catalog::text LIKE '%ManyChat%';

DO $cron$
BEGIN
  IF to_regclass('cron.job') IS NOT NULL THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname ~* 'manychat|broadcast';
  END IF;
END $cron$;

-- ---------------------------------------------------------------- the drops
DO $drop$
DECLARE f record;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname IN ('public', 'app_private') AND (p.proname ~* 'manychat|broadcast'
        OR p.proname ~ '^(mc_|bot_call|app_bot_call|lead_mark_|sales_request_)'
        OR p.proname IN ('lead_event_hit', 'lead_profile_hit', 'lead_call_task', 'ad_lead_from_signal', 'app_ad_lead_gate', 'app_ad_lead_request',
          'capture_flow_from_live_chat', 'contact_item_for', 'watch_created_contact', 'response_signal', 'sr_signal_configured', 'sr_markers_normalize',
          'whatsapp_staff_flows', 'dashboard_test_contacts', 'app_sales_requests_report', 'app_client_duplicates'))
  LOOP
    EXECUTE format('DROP FUNCTION IF EXISTS %s CASCADE', f.sig);
  END LOOP;
END $drop$;

DROP TABLE IF EXISTS
  public.app_broadcast_contact_states, public.app_broadcast_posts, public.app_broadcast_missing, public.app_broadcast_recipients, public.app_broadcasts,
  public.app_bot_call_requests,
  public.app_sales_requests, public.app_response_signals, public.app_lead_marks, public.app_client_project_interest, public.app_client_duplicates,
  public.app_manychat_signal_events, public.app_manychat_signals, public.app_manychat_agents, public.app_manychat_ignore_tags, public.app_manychat_ignored,
  public.app_manychat_notification_events, public.app_manychat_notification_settings, public.app_manychat_reads, public.app_manychat_watch,
  public.app_manychat_inbox_actions, public.app_manychat_inbox, public.app_manychat_reply_outbox, public.app_manychat_reply_settings, public.app_manychat_browser_lease,
  public.app_manychat_client_links, public.app_manychat_collector, public.app_manychat_sync, public.app_manychat_items, public.app_manychat_contacts,
  app_private.manychat_client_phones, app_private.manychat_contact_phones
  CASCADE;
DROP TYPE IF EXISTS app_private.broadcast_fact CASCADE;

-- ---------------------------------------------------------------- grants
REVOKE ALL ON FUNCTION app_private.wa_line_owned(text), app_private.chat_human_source(text, text), app_private.call_task_types(),
  app_private.capture_line_of(text), app_private.capture_message_human(public.chat_messages),
  app_private.response_open(uuid, text, text, text, uuid, uuid[], timestamptz, timestamptz, text, text),
  app_private.ad_lead_from_message(public.chat_messages), app_private.call_task_link_trigger(), app_private.sales_notification_push(),
  public.app_task_exclusions(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_task_exclusions(uuid) TO authenticated, service_role;
-- The WhatsApp report runs as the caller; its own check admits administrators only.
REVOKE ALL ON FUNCTION app_private.whatsapp_contact_origins(timestamptz, timestamptz), app_private.whatsapp_report_history(timestamptz),
  app_private.whatsapp_contact_card(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.whatsapp_contact_origins(timestamptz, timestamptz), app_private.whatsapp_report_history(timestamptz),
  app_private.whatsapp_contact_card(text) TO authenticated, service_role;

-- ---------------------------------------------------------------- nothing may still name what went
DO $check$
DECLARE bad text;
BEGIN
  SELECT string_agg(p.oid::regprocedure::text, ', ') INTO bad FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname IN ('public', 'app_private') AND (p.proname ~* 'manychat|broadcast'
      OR p.prosrc ~* 'manychat|app_broadcast|app_bot_call|bot_calls_settings|app_sales_requests|app_response_signals|app_lead_marks|app_client_project_interest|app_client_duplicates'
      OR p.prosrc ~ '\mmc_[a-z]|sr_signal_configured|sr_markers_normalize|whatsapp_staff_flows|lead_mark_|lead_profile_hit|lead_event_hit|lead_call_task|bot_call_|dashboard_test_contacts|response_signal\M|clock_signal|signal_seen_at');
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'Function bodies still name removed objects: %', bad; END IF;
  SELECT string_agg(c.oid::regclass::text, ', ') INTO bad FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname IN ('public', 'app_private') AND c.relkind IN ('r', 'v', 'm', 'p') AND c.relname ~* 'manychat|broadcast|bot_call';
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'Tables or views left behind: %', bad; END IF;
END $check$;

NOTIFY pgrst, 'reload schema';
COMMIT;

-- Call tasks from the WhatsApp bot (owner, 2026-10-13; docs/bot-call-tasks.md;
-- plan reviews/broadcast-call-flow/flow-ar.pdf).
--
-- A client who shows clear intent in the ManyChat bot gets a call task at
-- once: they opened the project's location link, registered their interest
-- (name + phone), tapped «حجز موعد», or a salesperson added the «طلب اتصال»
-- tag in ManyChat's Live Chat. Tapping «بيانات المشروع» alone creates nothing,
-- and «التحدث مع المبيعات» keeps its WhatsApp reply task (unchanged).
--
-- Two paths reach the same function:
--   • ManyChat's External Request posts {event, contact_id, project_id} to
--     /api/manychat-call-request. The route reads that contact from ManyChat's
--     own API and passes its tags and fields here; nothing is acted on unless
--     ManyChat confirms it (the tag or field behind the event is on the contact).
--   • The ManyChat sync (backup): a mapped location / visit / register-interest
--     signal event, usually 10–20 minutes later.
-- The same event for the same contact within 30 minutes counts once.
--
-- One call task per client: an open call task is brought forward and its
-- reason upgraded (visit > registered > staff request > location) instead of a
-- second task. No new task when the client had an answered call in the last
-- N hours (24 by default) or has an upcoming appointment, except a staff
-- request. Due time and routing come from the "new leads first call" rule
-- (duty new_lead_calls, owner first). The task carries the broadcast the
-- client came from (badge + broadcast page "Follow-up" tab).
--
-- Everything is off until a Sales manager switches it on (settings.bot_calls),
-- and it follows Level Zero's capture switch.
BEGIN;

-- ---------------------------------------------------------------- log
CREATE TABLE public.alk_bot_call_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.alk_workspaces(id) ON DELETE CASCADE,
  account_id text NOT NULL DEFAULT '1569714' CHECK (account_id = '1569714'),
  contact_id text NOT NULL CHECK (contact_id ~ '^[0-9]{1,20}$'),
  client_id uuid,
  event text NOT NULL CHECK (event IN ('location', 'register_interest', 'visit_request', 'call_request')),
  source text NOT NULL CHECK (source IN ('manychat_request', 'mirror')),
  -- The mirror's signal event (one row per signal event).
  source_key text UNIQUE,
  project_id uuid,
  broadcast_id uuid,
  event_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  name text CHECK (name IS NULL OR char_length(name) <= 120),
  phone text CHECK (phone IS NULL OR phone ~ '^[0-9]{7,15}$'),
  outcome text NOT NULL CHECK (outcome IN ('task_created', 'task_updated', 'recently_called', 'has_appointment', 'disabled', 'capture_off',
    'no_evidence', 'no_client', 'error')),
  detail text CHECK (detail IS NULL OR char_length(detail) <= 300),
  task_id uuid
);
CREATE INDEX alk_bot_call_requests_contact ON public.alk_bot_call_requests (contact_id, event, event_at DESC);
CREATE INDEX alk_bot_call_requests_client ON public.alk_bot_call_requests (client_id, event_at DESC) WHERE client_id IS NOT NULL;
CREATE INDEX alk_bot_call_requests_received ON public.alk_bot_call_requests (received_at DESC);
CREATE INDEX alk_bot_call_requests_broadcast ON public.alk_bot_call_requests (broadcast_id) WHERE broadcast_id IS NOT NULL;
ALTER TABLE public.alk_bot_call_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.alk_bot_call_requests FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.alk_bot_call_requests TO service_role;

-- ---------------------------------------------------------------- settings and labels
CREATE FUNCTION alkhoyool_private.bot_calls_settings(p_ws uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT d || s || jsonb_build_object('events', (d->'events') || coalesce(s->'events', '{}'::jsonb))
  FROM (SELECT '{"enabled":false,"events":{"location":true,"register_interest":true,"visit_request":true,"call_request":true},"handled_hours":24,"call_request_tag_id":null}'::jsonb AS d,
               coalesce((SELECT w.settings->'bot_calls' FROM public.alk_workspaces w WHERE w.id = p_ws), '{}'::jsonb) AS s) x
$$;

-- The stronger reason wins when a client does several things.
CREATE FUNCTION alkhoyool_private.bot_call_rank(p_event text) RETURNS integer
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT CASE p_event WHEN 'visit_request' THEN 40 WHEN 'register_interest' THEN 30 WHEN 'call_request' THEN 25 WHEN 'location' THEN 20 ELSE 0 END $$;

CREATE FUNCTION alkhoyool_private.bot_call_label(p_event text, p_ar boolean) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT CASE WHEN p_ar THEN CASE p_event WHEN 'visit_request' THEN 'طلب حجز موعد' WHEN 'register_interest' THEN 'سجّل اهتمامه'
    WHEN 'call_request' THEN 'طلب اتصال من الموظف' WHEN 'location' THEN 'فتح موقع المشروع' END
  ELSE CASE p_event WHEN 'visit_request' THEN 'Asked to book a visit' WHEN 'register_interest' THEN 'Registered interest'
    WHEN 'call_request' THEN 'Staff asked for a call' WHEN 'location' THEN 'Opened the project location' END END $$;

-- The follow-up types that are a call to the client: an open one of these is
-- brought forward instead of adding a booking call.
CREATE FUNCTION alkhoyool_private.bot_call_types() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT ARRAY['appointment_booking_call','follow_up_call_after_visit','evening_intro_call','promised_answer','no_show_recovery_call',
  'missed_call_callback','appointment_confirmation_call','same_day_appointment_confirmation'] $$;

-- ---------------------------------------------------------------- the core
-- p: {source, source_key?, event, contact_id, at?, project_id?, name?, phone?
--     (registered), whatsapp?, display_name?}. Returns {outcome, request_id,
-- task_id, client_id}; outcome 'duplicate' is not logged.
CREATE FUNCTION alkhoyool_private.bot_call_apply(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE
  ws uuid := alkhoyool_private.workspace_of_kind('sales');
  cfg jsonb; v_event text := p->>'event'; v_source text := p->>'source'; v_contact text := p->>'contact_id';
  v_at timestamptz := coalesce(nullif(p->>'at', '')::timestamptz, now());
  v_proj uuid := nullif(p->>'project_id', '')::uuid;
  v_name text := left(nullif(btrim(coalesce(p->>'name', '')), ''), 120);
  v_reg text := public.ksa_phone_canon(nullif(btrim(coalesce(p->>'phone', '')), ''));
  v_wa text := public.ksa_phone_canon(nullif(btrim(coalesce(p->>'whatsapp', '')), ''));
  req uuid := gen_random_uuid(); cid uuid; bc uuid; outcome text; detail text; hrs integer; c jsonb; pname text;
  t record; rule jsonb; v_sched timestamptz; v_due timestamptz; v_inside boolean; task uuid; best text; extra jsonb; svc jsonb := '{}'::jsonb; measured boolean := false; rep text; v_client text; tz text;
BEGIN
  IF ws IS NULL OR v_event NOT IN ('location', 'register_interest', 'visit_request', 'call_request') OR v_source NOT IN ('manychat_request', 'mirror')
     OR coalesce(v_contact, '') !~ '^[0-9]{1,20}$' THEN
    RETURN jsonb_build_object('outcome', 'invalid');
  END IF;
  IF v_reg IS NOT NULL AND v_reg !~ '^[0-9]{7,15}$' THEN v_reg := NULL; END IF;
  IF v_wa IS NOT NULL AND v_wa !~ '^[0-9]{7,15}$' THEN v_wa := NULL; END IF;
  cfg := alkhoyool_private.bot_calls_settings(ws);

  -- The same event for the same contact within 30 minutes counts once (ManyChat's
  -- request and the sync, the name/phone field and the model tag, a double tap).
  PERFORM pg_advisory_xact_lock(hashtextextended('alk-bot-call:' || v_contact, 0));
  IF EXISTS (SELECT 1 FROM public.alk_bot_call_requests r WHERE r.contact_id = v_contact AND r.event = v_event AND r.outcome NOT IN ('no_evidence', 'error')
       AND r.event_at > v_at - interval '30 minutes' AND r.event_at < v_at + interval '30 minutes')
     OR (p->>'source_key' IS NOT NULL AND EXISTS (SELECT 1 FROM public.alk_bot_call_requests r WHERE r.source_key = p->>'source_key')) THEN
    RETURN jsonb_build_object('outcome', 'duplicate');
  END IF;

  IF NOT coalesce((cfg->>'enabled')::boolean, false) OR NOT coalesce((cfg->'events'->>v_event)::boolean, true) THEN outcome := 'disabled';
  ELSIF NOT alkhoyool_private.capture_on(ws, v_at) THEN outcome := 'capture_off';
  END IF;

  -- The client: linked contact, else the WhatsApp number; a new number becomes a client.
  cid := alkhoyool_private.mc_client('1569714', v_contact);
  IF cid IS NULL AND v_wa IS NOT NULL THEN cid := alkhoyool_private.lz_client_by_phone(v_wa); END IF;
  IF cid IS NULL AND outcome IS NULL THEN
    IF v_wa IS NULL OR length(v_wa) < 8 THEN outcome := 'no_client'; detail := 'No WhatsApp number for this contact.';
    ELSE
      BEGIN
        cid := alkhoyool_private.sales_intake('bot_call:' || v_contact || ':' || req, 'whatsapp',
          jsonb_build_object('phone', v_wa, 'at', v_at, 'name', coalesce(v_name, nullif(btrim(coalesce(p->>'display_name', '')), ''))));
      EXCEPTION WHEN OTHERS THEN
        outcome := 'no_client'; detail := left(SQLERRM, 300); cid := NULL;
      END;
    END IF;
  END IF;
  SELECT r.data INTO c FROM public.records r WHERE r.id = cid;

  -- The registration form's name and phone, as the sync applies them.
  IF cid IS NOT NULL AND outcome IS NULL AND v_event = 'register_interest' THEN
    PERFORM alkhoyool_private.mc_registration(ws, cid, 'registration_name', v_name, v_at, 'bot_call:' || req, p->>'display_name');
    PERFORM alkhoyool_private.mc_registration(ws, cid, 'registration_phone', v_reg, v_at, 'bot_call:' || req, p->>'display_name');
    SELECT r.data INTO c FROM public.records r WHERE r.id = cid;
  END IF;

  -- Project: as sent, else the client's latest project interest.
  IF v_proj IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.records r JOIN public.models m ON m.id = r.model_id WHERE r.id = v_proj AND m.name = 'all_projects') THEN
    v_proj := NULL;
  END IF;
  IF v_proj IS NULL AND cid IS NOT NULL THEN
    SELECT i.project_id INTO v_proj FROM public.alk_client_project_interest i WHERE i.client_id = cid ORDER BY i.last_at DESC LIMIT 1;
  END IF;
  SELECT btrim(r.data->>'project_name') INTO pname FROM public.records r WHERE r.id = v_proj;

  -- The broadcast they came from (tagged in the 8 days before).
  SELECT r.broadcast_id INTO bc FROM public.alk_broadcast_recipients r
   WHERE (r.contact_id = v_contact OR (cid IS NOT NULL AND r.client_id = cid)) AND r.status = 'tagged'
     AND r.tagged_at > v_at - interval '8 days' AND r.tagged_at <= v_at + interval '5 minutes'
   ORDER BY r.tagged_at DESC LIMIT 1;

  -- Already handled: an answered call in the last N hours, or an upcoming appointment.
  -- A salesperson's own request always makes the task.
  IF outcome IS NULL AND v_event <> 'call_request' THEN
    hrs := greatest(0, least(168, coalesce((cfg->>'handled_hours')::integer, 24)));
    IF hrs > 0 AND (
         EXISTS (SELECT 1 FROM public.alk_contacts k WHERE k.client_id = cid AND k.channel = 'call' AND k.outcome IN ('answered', 'outbound_answered')
                  AND k.arrived_at > v_at - make_interval(hours => hrs) AND k.arrived_at <= v_at + interval '5 minutes')
      OR EXISTS (SELECT 1 FROM public.call_logs l WHERE l.status = 'completed' AND l.creation_time > v_at - make_interval(hours => hrs)
                  AND l.creation_time <= v_at + interval '5 minutes'
                  AND (l.contact_id = cid OR public.ksa_phone_canon(l.contact_phone) = public.ksa_phone_canon(c->>'phone_number')))) THEN
      outcome := 'recently_called';
    ELSIF EXISTS (SELECT 1 FROM public.records r JOIN public.models m ON m.id = r.model_id
                   WHERE m.name = 'appointments' AND alkhoyool_private.sales_id(r.data->'client_id') = cid::text
                     AND coalesce(r.data->>'appointment_status', 'scheduled') IN ('scheduled', 'confirmed', 'rescheduled')
                     AND nullif(r.data->>'appointment_date', '')::timestamptz > now()) THEN
      outcome := 'has_appointment';
    END IF;
  END IF;

  IF outcome IS NULL THEN
    -- The client's open call task (earliest due), if any.
    SELECT r.id, r.data INTO t FROM public.records r JOIN public.models m ON m.id = r.model_id
     WHERE m.name = 'followups' AND alkhoyool_private.sales_id(r.data->'client_id') = cid::text
       AND alkhoyool_private.sales_id(r.data->'followup_type') = ANY (alkhoyool_private.bot_call_types())
       AND coalesce(r.data->>'followup_status', 'open') IN ('open', 'in_progress', 'scheduled')
     ORDER BY nullif(r.data->>'scheduled_datetime', '')::timestamptz NULLS LAST, r.created_at, r.id LIMIT 1 FOR UPDATE OF r;
    rule := alkhoyool_private.sr_rule(ws, 'new_lead_first_call');
    IF rule IS NOT NULL THEN SELECT s.scheduled_at, s.due_at, s.inside INTO v_sched, v_due, v_inside FROM alkhoyool_private.sr_due(ws, rule, v_at) s; END IF;
    best := CASE WHEN alkhoyool_private.bot_call_rank(t.data->>'bot_call_event') >= alkhoyool_private.bot_call_rank(v_event) THEN t.data->>'bot_call_event' ELSE v_event END;
    extra := jsonb_build_object('bot_call_event', best, 'priority', 'high',
        'bot_call_events', coalesce(t.data->'bot_call_events', '[]'::jsonb) || jsonb_build_array(jsonb_build_object('event', v_event, 'at', v_at, 'request_id', req, 'source', v_source)),
        'call_list_badge', alkhoyool_private.bot_call_label(best, true) || coalesce(' · ' || nullif(pname, ''), ''))
      || CASE WHEN v_proj IS NOT NULL THEN jsonb_build_object('call_list_project_id', v_proj) ELSE '{}'::jsonb END
      || CASE WHEN bc IS NOT NULL THEN jsonb_build_object('broadcast_id', bc) ELSE '{}'::jsonb END
      || CASE WHEN v_reg ~ '^9665[0-9]{8}$' AND v_reg IS DISTINCT FROM public.ksa_phone_canon(c->>'phone_number') THEN jsonb_build_object('call_phone', v_reg) ELSE '{}'::jsonb END;
    IF rule IS NOT NULL THEN
      svc := jsonb_build_object('due_explicit', true, 'service_rule', rule->>'key', 'service_what', 'new_lead_first_call', 'service_arrived_at', v_at,
        'service_due_at', v_due, 'service_inside_hours', v_inside, 'service_responsible', rule->>'responsible',
        'service_duty', alkhoyool_private.sr_duty(rule), 'service_lead_kind', 'bot');
    END IF;
    IF t.id IS NULL THEN
      -- Timed and routed on insert (duty new_lead_calls, owner first).
      task := alkhoyool_private.sales_task(cid, 'appointment_booking_call', coalesce(v_sched, v_at), 'bot_call:' || req, extra || svc);
      outcome := 'task_created';
    ELSE
      measured := rule IS NOT NULL AND coalesce(t.data->>'service_what', '') = '' AND alkhoyool_private.sales_id(t.data->'followup_type') = 'appointment_booking_call';
      UPDATE public.records SET data = data || extra || CASE WHEN measured THEN svc ELSE '{}'::jsonb END
          || jsonb_build_object('original_due_at', coalesce(data->'original_due_at', data->'scheduled_datetime'),
               'scheduled_datetime', least(coalesce(nullif(data->>'scheduled_datetime', '')::timestamptz, 'infinity'::timestamptz), coalesce(v_sched, v_at)))
       WHERE id = t.id;
      IF measured THEN PERFORM alkhoyool_private.duty_assign_task(t.id, 'bot_call', NULL); END IF;
      task := t.id;
      outcome := 'task_updated';
    END IF;
    -- "Call now" to whoever holds it.
    SELECT alkhoyool_private.sales_id(r.data->'sales_rep'), coalesce(nullif(r.data->>'client_name', ''), r.data->>'client_phone', '')
      INTO rep, v_client FROM public.records r WHERE r.id = task;
    IF nullif(rep, '') IS NOT NULL THEN
      tz := alkhoyool_private.ws_tz(ws);
      PERFORM alkhoyool_private.lz_notify(rep::uuid, 'level_zero_duty_call',
        alkhoyool_private.bot_call_label(best, false) || ' — call now: ' || v_client,
        alkhoyool_private.bot_call_label(best, true) || ' — اتصل الآن: ' || v_client,
        CASE WHEN v_due IS NULL THEN 'Open the task and tap Call.' ELSE 'Tap Call on the task by ' || to_char(v_due AT TIME ZONE tz, 'HH24:MI') || '.' END,
        CASE WHEN v_due IS NULL THEN 'افتح المهمة واضغط اتصال.' ELSE 'اضغط اتصال في المهمة قبل ' || to_char(v_due AT TIME ZONE tz, 'HH24:MI') || '.' END,
        '/sales-workspace/work-queue', 'bot_call:' || task || ':' || req, now());
    END IF;
  END IF;

  INSERT INTO public.alk_bot_call_requests(id, workspace_id, contact_id, client_id, event, source, source_key, project_id, broadcast_id, event_at,
      name, phone, outcome, detail, task_id)
  VALUES (req, ws, v_contact, cid, v_event, v_source, p->>'source_key', v_proj, bc, v_at, v_name, coalesce(v_reg, v_wa), outcome, detail, task);
  RETURN jsonb_build_object('outcome', outcome, 'request_id', req, 'task_id', task, 'client_id', cid);
END $$;

-- An error is logged, never raised to the caller.
CREATE FUNCTION alkhoyool_private.bot_call_safe(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales');
BEGIN
  RETURN alkhoyool_private.bot_call_apply(p);
EXCEPTION WHEN OTHERS THEN
  IF ws IS NOT NULL AND coalesce(p->>'contact_id', '') ~ '^[0-9]{1,20}$' AND p->>'event' IN ('location', 'register_interest', 'visit_request', 'call_request')
     AND p->>'source' IN ('manychat_request', 'mirror') THEN
    INSERT INTO public.alk_bot_call_requests(workspace_id, contact_id, event, source, source_key, event_at, outcome, detail)
    VALUES (ws, p->>'contact_id', p->>'event', p->>'source', p->>'source_key', coalesce(nullif(p->>'at', '')::timestamptz, now()), 'error', left(SQLERRM, 300))
    ON CONFLICT (source_key) DO NOTHING;
  END IF;
  RETURN jsonb_build_object('outcome', 'error');
END $$;

-- ---------------------------------------------------------------- the sync (backup)
CREATE FUNCTION alkhoyool_private.bot_call_from_signal() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE ct public.alkhoyool_manychat_contacts;
BEGIN
  -- Past events (backfills, a mapping saved later) never make tasks.
  IF NEW.account_id <> '1569714' OR NEW.at < now() - interval '12 hours' THEN RETURN NULL; END IF;
  SELECT * INTO ct FROM public.alkhoyool_manychat_contacts k WHERE k.account_id = NEW.account_id AND k.contact_id = NEW.contact_id;
  PERFORM alkhoyool_private.bot_call_safe(jsonb_build_object('source', 'mirror', 'source_key', NEW.source_key, 'contact_id', NEW.contact_id, 'at', NEW.at,
    'event', CASE NEW.meaning WHEN 'registration_phone' THEN 'register_interest' ELSE NEW.meaning END, 'project_id', NEW.project_id,
    'phone', CASE WHEN NEW.meaning = 'registration_phone' THEN NEW.value END, 'whatsapp', coalesce(ct.whatsapp_id, ct.phone), 'display_name', ct.display_name));
  RETURN NULL;
END $$;
CREATE TRIGGER zz_alk_bot_call_from_signal AFTER INSERT ON public.alk_manychat_signal_events FOR EACH ROW
  WHEN (NEW.meaning IN ('location', 'visit_request', 'register_interest', 'registration_phone'))
  EXECUTE FUNCTION alkhoyool_private.bot_call_from_signal();

-- ---------------------------------------------------------------- ManyChat's request (service role)
-- Before reading the contact from ManyChat: switched on, and under 120 requests a minute.
CREATE FUNCTION public.alk_bot_call_gate(p_event text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales'); cfg jsonb;
BEGIN
  IF ws IS NULL OR p_event NOT IN ('location', 'register_interest', 'visit_request', 'call_request') THEN RETURN 'invalid'; END IF;
  cfg := alkhoyool_private.bot_calls_settings(ws);
  IF NOT coalesce((cfg->>'enabled')::boolean, false) OR NOT coalesce((cfg->'events'->>p_event)::boolean, true) THEN RETURN 'disabled'; END IF;
  IF (SELECT count(*) FROM public.alk_bot_call_requests r WHERE r.received_at > now() - interval '1 minute' AND r.source = 'manychat_request') >= 120 THEN RETURN 'busy'; END IF;
  RETURN 'ok';
END $$;

-- p: {event, contact_id, project_id?, contact: {name, whatsapp_phone, phone,
-- tags: [tag ids], fields: [{id, value}]}} — the contact as ManyChat's API
-- returned it. Acts only when the contact carries the tag or field behind the
-- event (mapped in Settings → ManyChat; the staff tag in Bot call tasks).
CREATE FUNCTION public.alk_bot_call_request(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE
  ws uuid := alkhoyool_private.workspace_of_kind('sales'); cfg jsonb; v_event text := p->>'event'; v_contact text := p->>'contact_id';
  k jsonb := coalesce(p->'contact', '{}'::jsonb); tags text[]; mm jsonb; ok boolean := false; v_proj uuid; v_name text; v_phone text;
BEGIN
  IF ws IS NULL OR v_event NOT IN ('location', 'register_interest', 'visit_request', 'call_request') OR coalesce(v_contact, '') !~ '^[0-9]{1,20}$' THEN
    RETURN jsonb_build_object('outcome', 'invalid');
  END IF;
  cfg := alkhoyool_private.bot_calls_settings(ws);
  SELECT coalesce(array_agg(x), '{}') INTO tags FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(k->'tags') = 'array' THEN k->'tags' ELSE '[]'::jsonb END) x;
  -- The contact's tags and set fields that are mapped to a meaning.
  SELECT coalesce(jsonb_agg(jsonb_build_object('meaning', y.meaning, 'project_id', y.project_id, 'value', y.value)), '[]'::jsonb) INTO mm FROM (
    SELECT s.meaning, s.project_id, NULL::text AS value FROM public.alk_manychat_signals s
     WHERE s.workspace_id = ws AND s.active AND s.source_kind = 'tag' AND s.source_id = ANY (tags)
    UNION ALL
    SELECT s.meaning, s.project_id, f.v FROM (SELECT e->>'id' AS id, btrim(coalesce(e->>'value', '')) AS v
                                                FROM jsonb_array_elements(CASE WHEN jsonb_typeof(k->'fields') = 'array' THEN k->'fields' ELSE '[]'::jsonb END) e) f
      JOIN public.alk_manychat_signals s ON s.workspace_id = ws AND s.active AND s.source_kind = 'field' AND s.source_id = f.id
     WHERE f.v <> '' AND lower(f.v) NOT IN ('false', 'no', '0', 'null') AND (s.field_value = '' OR lower(s.field_value) = lower(f.v))) y;
  ok := CASE v_event
    WHEN 'location' THEN EXISTS (SELECT 1 FROM jsonb_array_elements(mm) m WHERE m->>'meaning' = 'location')
    WHEN 'visit_request' THEN EXISTS (SELECT 1 FROM jsonb_array_elements(mm) m WHERE m->>'meaning' = 'visit_request')
    WHEN 'register_interest' THEN EXISTS (SELECT 1 FROM jsonb_array_elements(mm) m WHERE m->>'meaning' IN ('register_interest', 'registration_phone'))
    WHEN 'call_request' THEN nullif(cfg->>'call_request_tag_id', '') IS NOT NULL AND (cfg->>'call_request_tag_id') = ANY (tags) END;
  v_proj := nullif(p->>'project_id', '')::uuid;
  IF v_proj IS NULL THEN
    SELECT (m->>'project_id')::uuid INTO v_proj FROM jsonb_array_elements(mm) m
     WHERE m->>'project_id' IS NOT NULL AND m->>'meaning' = CASE v_event WHEN 'call_request' THEN 'none' ELSE v_event END LIMIT 1;
  END IF;
  SELECT m->>'value' INTO v_name FROM jsonb_array_elements(mm) m WHERE m->>'meaning' = 'registration_name' LIMIT 1;
  SELECT m->>'value' INTO v_phone FROM jsonb_array_elements(mm) m WHERE m->>'meaning' = 'registration_phone' LIMIT 1;
  IF NOT ok THEN
    INSERT INTO public.alk_bot_call_requests(workspace_id, contact_id, event, source, event_at, outcome, detail)
    VALUES (ws, v_contact, v_event, 'manychat_request', now(), 'no_evidence', 'ManyChat does not show this on the contact.');
    RETURN jsonb_build_object('outcome', 'no_evidence');
  END IF;
  RETURN alkhoyool_private.bot_call_safe(jsonb_build_object('source', 'manychat_request', 'event', v_event, 'contact_id', v_contact, 'at', now(),
    'project_id', v_proj, 'name', CASE WHEN v_event = 'register_interest' THEN v_name END, 'phone', CASE WHEN v_event = 'register_interest' THEN v_phone END,
    'whatsapp', coalesce(nullif(k->>'whatsapp_phone', ''), nullif(k->>'phone', '')), 'display_name', k->>'name'));
END $$;

-- ---------------------------------------------------------------- settings (Sales managers)
CREATE FUNCTION public.alk_bot_calls(p_workspace uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE w public.alk_workspaces;
BEGIN
  SELECT * INTO w FROM public.alk_workspaces WHERE id = p_workspace AND kind = 'sales';
  IF w.id IS NULL THEN RAISE EXCEPTION 'Unknown Sales workspace'; END IF;
  PERFORM alkhoyool_private.require(w.id, 'workspace.settings.manage');
  RETURN jsonb_build_object(
    'settings', alkhoyool_private.bot_calls_settings(w.id),
    'capture_on', alkhoyool_private.capture_on(w.id, now()),
    'last_7_days', coalesce((SELECT jsonb_object_agg(o, n) FROM (SELECT r.outcome AS o, count(*) AS n FROM public.alk_bot_call_requests r
        WHERE r.workspace_id = w.id AND r.received_at > now() - interval '7 days' GROUP BY r.outcome) x), '{}'::jsonb),
    'recent', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'received_at', r.received_at, 'event_at', r.event_at, 'event', r.event, 'source', r.source,
        'outcome', r.outcome, 'detail', r.detail, 'contact_id', r.contact_id, 'client_id', r.client_id,
        'client_name', coalesce(nullif(c.data->>'client_name', ''), k.display_name), 'phone', r.phone,
        'project_name', btrim(pr.data->>'project_name'), 'broadcast_label', b.label, 'task_id', r.task_id,
        'task_status', t.data->>'followup_status', 'task_rep', (SELECT coalesce(nullif(u.name_ar, ''), nullif(u.name_en, ''), u.email) FROM public.users u
           WHERE u.id::text = alkhoyool_private.sales_id(t.data->'sales_rep'))) ORDER BY r.received_at DESC)
      FROM (SELECT * FROM public.alk_bot_call_requests x WHERE x.workspace_id = w.id ORDER BY x.received_at DESC LIMIT 100) r
      LEFT JOIN public.records c ON c.id = r.client_id
      LEFT JOIN public.alkhoyool_manychat_contacts k ON k.account_id = r.account_id AND k.contact_id = r.contact_id
      LEFT JOIN public.records pr ON pr.id = r.project_id
      LEFT JOIN public.alk_broadcasts b ON b.id = r.broadcast_id
      LEFT JOIN public.records t ON t.id = r.task_id), '[]'::jsonb));
END $$;

CREATE FUNCTION public.alk_bot_calls_save(p_workspace uuid, p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE w public.alk_workspaces; me uuid := alkhoyool_private.app_user_id(); cur jsonb; x jsonb := coalesce(p_payload, '{}'::jsonb); v jsonb; e text; hrs integer; tag text;
BEGIN
  SELECT * INTO w FROM public.alk_workspaces WHERE id = p_workspace AND kind = 'sales' FOR UPDATE;
  IF w.id IS NULL THEN RAISE EXCEPTION 'Unknown Sales workspace'; END IF;
  PERFORM alkhoyool_private.require(w.id, 'workspace.settings.manage');
  cur := alkhoyool_private.bot_calls_settings(w.id);
  IF x ? 'enabled' THEN
    IF jsonb_typeof(x->'enabled') <> 'boolean' THEN RAISE EXCEPTION 'enabled must be true or false'; END IF;
    cur := cur || jsonb_build_object('enabled', x->'enabled');
  END IF;
  IF x ? 'events' THEN
    IF jsonb_typeof(x->'events') <> 'object' THEN RAISE EXCEPTION 'events must be an object'; END IF;
    FOR e, v IN SELECT * FROM jsonb_each(x->'events') LOOP
      IF e NOT IN ('location', 'register_interest', 'visit_request', 'call_request') OR jsonb_typeof(v) <> 'boolean' THEN RAISE EXCEPTION 'Unknown event switch %', e; END IF;
      cur := jsonb_set(cur, ARRAY['events', e], v);
    END LOOP;
  END IF;
  IF x ? 'handled_hours' THEN
    hrs := (x->>'handled_hours')::integer;
    IF hrs IS NULL OR hrs < 0 OR hrs > 168 THEN RAISE EXCEPTION 'handled_hours must be between 0 and 168'; END IF;
    cur := cur || jsonb_build_object('handled_hours', hrs);
  END IF;
  IF x ? 'call_request_tag_id' THEN
    tag := nullif(btrim(coalesce(x->>'call_request_tag_id', '')), '');
    IF tag IS NOT NULL AND tag !~ '^[0-9]{1,20}$' THEN RAISE EXCEPTION 'The ManyChat tag ID is a number'; END IF;
    cur := cur || jsonb_build_object('call_request_tag_id', tag);
  END IF;
  UPDATE public.alk_workspaces SET settings = settings || jsonb_build_object('bot_calls', cur) WHERE id = w.id;
  INSERT INTO public.alk_access_audit(actor_user_id, workspace_id, action, payload) VALUES (me, w.id, 'bot_calls_save', x);
  RETURN public.alk_bot_calls(w.id);
END $$;

-- ---------------------------------------------------------------- broadcast follow-up (Sales managers)
-- Per recipient who did something or has a task since the broadcast: what
-- they did in the bot, and their call / reply tasks with status and result.
CREATE FUNCTION public.alk_broadcast_followup(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE b public.alk_broadcasts; rows jsonb;
BEGIN
  PERFORM alkhoyool_private.broadcast_manager();
  SELECT * INTO b FROM public.alk_broadcasts WHERE id = p_id;
  IF b.id IS NULL THEN RAISE EXCEPTION 'not_found'; END IF;
  WITH rec AS (
    SELECT r.contact_id, r.client_id, coalesce(r.tagged_at, b.tagged_at, b.tagging_started_at, b.created_at) AS t0
      FROM public.alk_broadcast_recipients r WHERE r.broadcast_id = p_id AND r.status = 'tagged'
  ), ev AS (
    SELECT rec.contact_id, jsonb_agg(jsonb_build_object('event', x.event, 'at', x.at) ORDER BY x.at) AS events,
           bool_or(x.event = 'location') AS location
      FROM rec JOIN LATERAL (
        SELECT e.meaning AS event, e.at FROM public.alk_manychat_signal_events e
         WHERE e.account_id = '1569714' AND e.contact_id = rec.contact_id AND e.meaning IN ('location', 'register_interest', 'visit_request', 'sales_request')
           AND e.at >= rec.t0 AND e.at < rec.t0 + interval '7 days'
        UNION
        SELECT q.event, q.event_at FROM public.alk_bot_call_requests q
         WHERE q.contact_id = rec.contact_id AND q.event_at >= rec.t0 AND q.event_at < rec.t0 + interval '7 days' AND q.source = 'manychat_request'
           AND q.outcome NOT IN ('no_evidence', 'error')
      ) x ON true GROUP BY rec.contact_id
  ), tk AS (
    SELECT rec.contact_id, jsonb_agg(jsonb_build_object('id', t.id, 'type', alkhoyool_private.sales_id(t.data->'followup_type'),
        'status', coalesce(t.data->>'followup_status', 'open'), 'scheduled_at', t.data->>'scheduled_datetime', 'result', t.data->>'call_result',
        'reason', t.data->>'call_list_badge', 'created_at', t.created_at,
        'rep', (SELECT coalesce(nullif(u.name_ar, ''), nullif(u.name_en, ''), u.email) FROM public.users u WHERE u.id::text = alkhoyool_private.sales_id(t.data->'sales_rep')))
        ORDER BY t.created_at) AS tasks
      FROM rec JOIN public.records t ON alkhoyool_private.sales_id(t.data->'client_id') = rec.client_id::text
      JOIN public.models m ON m.id = t.model_id AND m.name = 'followups'
     WHERE rec.client_id IS NOT NULL
       AND (t.data->>'broadcast_id' = p_id::text
         OR (t.created_at >= rec.t0 AND t.created_at < rec.t0 + interval '7 days'
             AND alkhoyool_private.sales_id(t.data->'followup_type') IN ('appointment_booking_call', 'sales_request')))
     GROUP BY rec.contact_id
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('contact_id', rec.contact_id, 'client_id', rec.client_id,
      'name', coalesce(nullif(c.data->>'client_name', ''), k.display_name), 'phone', coalesce(k.whatsapp_id, k.phone),
      'events', coalesce(ev.events, '[]'::jsonb), 'location', coalesce(ev.location, false), 'tasks', coalesce(tk.tasks, '[]'::jsonb))
      ORDER BY (tk.tasks IS NOT NULL) DESC, rec.contact_id), '[]'::jsonb)
    INTO rows
    FROM rec LEFT JOIN ev ON ev.contact_id = rec.contact_id LEFT JOIN tk ON tk.contact_id = rec.contact_id
    LEFT JOIN public.records c ON c.id = rec.client_id
    LEFT JOIN public.alkhoyool_manychat_contacts k ON k.account_id = '1569714' AND k.contact_id = rec.contact_id
   WHERE ev.contact_id IS NOT NULL OR tk.contact_id IS NOT NULL;
  RETURN jsonb_build_object('id', b.id, 'rows', rows);
END $$;

REVOKE ALL ON FUNCTION alkhoyool_private.bot_calls_settings(uuid), alkhoyool_private.bot_call_rank(text), alkhoyool_private.bot_call_label(text, boolean),
  alkhoyool_private.bot_call_types(), alkhoyool_private.bot_call_apply(jsonb), alkhoyool_private.bot_call_safe(jsonb), alkhoyool_private.bot_call_from_signal(),
  public.alk_bot_call_gate(text), public.alk_bot_call_request(jsonb), public.alk_bot_calls(uuid), public.alk_bot_calls_save(uuid, jsonb),
  public.alk_broadcast_followup(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.alk_bot_call_gate(text), public.alk_bot_call_request(jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.alk_bot_calls(uuid), public.alk_bot_calls_save(uuid, jsonb), public.alk_broadcast_followup(uuid) TO authenticated, service_role;

COMMIT;

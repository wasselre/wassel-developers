-- «تسجيل نتيجة المكالمة»: a caller who is not a client loses the profile a
-- call made (owner, 2026-10-13; docs/call-result.md).
--
-- Before 2026-10-13 every new number that called got a client profile on
-- arrival. When the person now says the caller is a supplier, contractor or
-- someone else, a profile that only a call made (creation_source inbound_call
-- or missed_call) is retired (is_retired, retired_reason caller_<kind>; its
-- open follow-ups are cancelled by records_cancel_followups_on_retire). A
-- profile a person created is never retired here: the classification is
-- refused. Later calls from a number kept as not a client ignore its retired
-- profile, so they come pre-classified. If the number is later classified as
-- a client, the retired profile is reused and reactivated.
BEGIN;

-- As 20261013120000, except the retiring and reactivation above.
CREATE OR REPLACE FUNCTION alkhoyool_private.call_result_save(p_task uuid, p_action text, p_payload jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'alkhoyool_private', 'pg_temp'
AS $$
DECLARE t public.records; d jsonb; actor uuid; phone text; cid uuid; matches uuid[]; created boolean := false; kind text; who text; note text;
  proj uuid; unit uuid; c jsonb; result text; retry timestamptz; calls uuid[]; evidence uuid; payload jsonb := coalesce(p_payload, '{}'::jsonb);
  old record; retired uuid[] := '{}';
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('alk-sales-transaction', 0));
  actor := alkhoyool_private.sales_actor();
  IF actor IS NULL OR NOT alkhoyool_private.sales_member() THEN RAISE EXCEPTION 'Sales membership required' USING ERRCODE = '42501'; END IF;
  SELECT r.* INTO t FROM public.records r JOIN public.models m ON m.id = r.model_id WHERE r.id = p_task AND m.name = 'followups' FOR UPDATE OF r;
  IF t.id IS NULL OR alkhoyool_private.sales_id(t.data->'followup_type') IS DISTINCT FROM 'register_call_result' THEN RAISE EXCEPTION 'Not a call result task'; END IF;
  IF NOT alkhoyool_private.sales_record_access(t.model_id, t.id, t.data) THEN RAISE EXCEPTION 'Sales record access denied' USING ERRCODE = '42501'; END IF;
  IF coalesce(t.data->>'followup_status', 'open') NOT IN ('open', 'in_progress') THEN RAISE EXCEPTION 'This call result is already recorded'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('alk-sales-save:'||p_task::text, 0));
  d := t.data;
  phone := public.ksa_phone_canon(coalesce(d->>'caller_phone', d->>'client_phone'));
  cid := alkhoyool_private.lz_uuid(alkhoyool_private.sales_id(d->'client_id'));
  who := nullif(btrim(coalesce(payload->>'caller_name', '')), '');
  note := nullif(btrim(coalesce(payload->>'note', '')), '');
  IF char_length(coalesce(who, '')) > 120 THEN RAISE EXCEPTION 'The name is too long'; END IF;
  IF char_length(coalesce(note, '')) > 1000 THEN RAISE EXCEPTION 'The note is too long'; END IF;
  SELECT array_agg(DISTINCT x::uuid) INTO calls FROM jsonb_array_elements_text(coalesce(d->'call_log_ids', '[]'::jsonb) || coalesce(to_jsonb(d->>'call_log_id'), '[]'::jsonb)) x
   WHERE x ~* '^[0-9a-f-]{36}$';

  IF p_action = 'unreached' THEN
    retry := nullif(payload->>'retry_at', '')::timestamptz;
    IF retry IS NOT NULL THEN
      IF retry < now() - interval '1 hour' OR retry > now() + interval '30 days' THEN RAISE EXCEPTION 'Choose a time within the coming month'; END IF;
      UPDATE public.records SET data = data || jsonb_build_object('scheduled_datetime', retry, 'due_explicit', true, 'fired_at', NULL,
          'callback_attempts', coalesce((data->>'callback_attempts')::int, 0) + 1, 'last_attempt_at', now(), 'last_attempt_by', actor)
       WHERE id = p_task;
      RETURN jsonb_build_object('status', 'rescheduled', 'scheduled_datetime', retry);
    END IF;
    result := 'caller_unreached';
  ELSIF p_action = 'not_client' THEN
    kind := payload->>'caller_kind';
    IF kind IS NULL OR kind NOT IN ('supplier', 'contractor', 'other') THEN RAISE EXCEPTION 'Choose who called'; END IF;
    IF cid IS NOT NULL THEN RAISE EXCEPTION 'This number belongs to a client'; END IF;
    IF phone IS NULL OR length(phone) < 8 THEN RAISE EXCEPTION 'The caller''s number is missing'; END IF;
    -- A client profile only a call made (the capture before 2026-10-13, or a
    -- caller classified as a client by mistake) is retired: the number is not a
    -- client. A profile a person created stays, and the classification is refused.
    FOR old IN SELECT r.id, r.data FROM public.records r JOIN public.models m ON m.id = r.model_id
                WHERE m.name = 'clients' AND public.ksa_phone_canon(r.data->>'phone_number') = phone LOOP
      IF coalesce(old.data->>'creation_source', '') NOT IN ('inbound_call', 'missed_call') THEN RAISE EXCEPTION 'This number belongs to a client'; END IF;
      IF coalesce(old.data->>'is_retired', 'false') <> 'true' THEN
        UPDATE public.records SET data = data || jsonb_build_object('is_retired', true, 'retired_at', now(), 'retired_reason', 'caller_' || kind,
            'retired_by', actor, 'retired_from_task', p_task) WHERE id = old.id;
        retired := retired || old.id;
      END IF;
      -- Its open work closes (records_cancel_followups_on_retire does the same live).
      UPDATE public.records f SET data = f.data || jsonb_build_object('followup_status', 'cancelled', 'cancel_reason', 'client_retired',
          'cancelled_at', to_char((now() AT TIME ZONE 'Asia/Riyadh')::date, 'YYYY-MM-DD'), 'cancelled_by_system', true, 'cancelled_by_event_type', 'client_retired')
        FROM public.models m WHERE m.id = f.model_id AND m.name = 'followups' AND alkhoyool_private.sales_id(f.data->'client_id') = old.id::text
         AND coalesce(f.data->>'followup_status', 'open') IN ('open', 'in_progress', 'scheduled');
    END LOOP;
    INSERT INTO public.alk_phone_directory AS x (phone, kind, name, note, classified_by, classified_at, source_task_id)
    VALUES (phone, kind, coalesce(who, nullif(d->>'caller_known_name', '')), note, actor, now(), p_task)
    ON CONFLICT ON CONSTRAINT alk_phone_directory_pkey DO UPDATE SET kind = excluded.kind, name = coalesce(excluded.name, x.name), note = coalesce(excluded.note, x.note),
      classified_by = excluded.classified_by, classified_at = excluded.classified_at, source_task_id = excluded.source_task_id;
    result := 'caller_' || kind;
  ELSIF p_action IN ('maintenance', 'interested') THEN
    proj := alkhoyool_private.lz_uuid(payload->>'project_id');
    unit := alkhoyool_private.lz_uuid(payload->>'unit_id');
    IF proj IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.records r JOIN public.models m ON m.id = r.model_id WHERE r.id = proj AND m.name IN ('all_projects', 'our_projects')) THEN
      RAISE EXCEPTION 'Choose a project from the list'; END IF;
    IF p_action = 'maintenance' THEN
      IF proj IS NULL OR unit IS NULL THEN RAISE EXCEPTION 'Choose the project and the unit'; END IF;
      IF NOT EXISTS (SELECT 1 FROM public.records r JOIN public.models m ON m.id = r.model_id
                      WHERE r.id = unit AND m.name = 'units' AND alkhoyool_private.sales_id(r.data->'project_id') = proj::text) THEN
        RAISE EXCEPTION 'This unit is not in the chosen project'; END IF;
    END IF;
    IF cid IS NULL THEN
      IF phone IS NULL OR length(phone) < 8 THEN RAISE EXCEPTION 'The caller''s number is missing'; END IF;
      -- The number may have become a client since the call.
      SELECT array_agg(r.id ORDER BY r.created_at, r.id) INTO matches FROM public.records r JOIN public.models m ON m.id = r.model_id
       WHERE m.name = 'clients' AND public.ksa_phone_canon(r.data->>'phone_number') = phone;
      IF coalesce(array_length(matches, 1), 0) > 1 THEN RAISE EXCEPTION 'Multiple clients match this phone; manager review required'; END IF;
      cid := matches[1];
      -- A profile retired when the number was classified as not a client comes back.
      UPDATE public.records SET data = data || jsonb_build_object('is_retired', false, 'reactivated_at', now(), 'reactivation_source', 'call_result')
       WHERE id = cid AND data->>'is_retired' = 'true';
      IF cid IS NULL THEN
        cid := gen_random_uuid(); created := true;
        INSERT INTO public.records(id, model_id, data, created_by_user_id)
        SELECT cid, m.id, jsonb_strip_nulls(jsonb_build_object('client_name', coalesce(who, nullif(d->>'caller_known_name', ''), phone), 'phone_number', phone,
            'initial_action', 'none', 'creation_source', 'inbound_call', 'client_sources', jsonb_build_array('inbound_call'),
            'main_project_id', proj, 'first_contact_at', coalesce(d->>'call_at', d->>'scheduled_datetime'))), actor
        FROM public.models m WHERE m.name = 'clients';
      END IF;
      SELECT data INTO c FROM public.records WHERE id = cid;
      -- The task and its calls now belong to the client (the client is server-owned on a task).
      PERFORM set_config('alk.sales_reassigning', 'true', true);
      UPDATE public.records SET data = data || jsonb_build_object('client_id', cid, 'client_name', c->>'client_name', 'client_phone', c->>'phone_number')
       WHERE id = p_task;
      PERFORM set_config('alk.sales_reassigning', 'false', true);
      UPDATE public.records r SET data = r.data || jsonb_build_object('client_link', cid)
        FROM public.models m WHERE m.id = r.model_id AND m.name = 'phone_calls' AND r.id = ANY (calls) AND nullif(r.data->>'client_link', '') IS NULL;
      UPDATE public.call_logs SET contact_id = cid WHERE id = ANY (calls) AND contact_id IS NULL;
      UPDATE public.alk_contacts SET client_id = cid, owner_user_id = coalesce(owner_user_id, alkhoyool_private.lz_client_owner(cid))
       WHERE source_table = 'call_logs' AND source_id = ANY (calls::text[]) AND client_id IS NULL;
    END IF;
    IF proj IS NOT NULL THEN
      UPDATE public.records SET data = data || jsonb_build_object('main_project_id', proj) WHERE id = cid AND nullif(data->>'main_project_id', '') IS NULL;
    END IF;
    IF p_action = 'interested' THEN
      UPDATE public.records SET data = data || jsonb_strip_nulls(jsonb_build_object('caller_kind', 'client', 'call_kind', 'interested',
          'classified_at', now(), 'classified_by', actor, 'outcome_notes', note)) WHERE id = p_task;
      RETURN jsonb_build_object('status', 'open', 'client_id', cid, 'client_created', created);
    END IF;
    -- Maintenance: an owner. The unit is kept on the profile; the outcome closes the client.
    UPDATE public.records SET data = data || jsonb_build_object('owned_project_id', proj, 'owned_unit_id', unit,
        'owned_unit_ids', (SELECT coalesce(jsonb_agg(DISTINCT v), '[]'::jsonb) FROM jsonb_array_elements_text(coalesce(data->'owned_unit_ids', '[]'::jsonb) || to_jsonb(unit::text)) v),
        'maintenance_requested_at', now())
     WHERE id = cid;
    result := 'maintenance_owner';
  ELSE
    RAISE EXCEPTION 'Unknown call result action';
  END IF;

  -- The call that reached the client is the evidence, when it is the client's.
  IF cid IS NOT NULL THEN
    SELECT r.id INTO evidence FROM public.records r JOIN public.models m ON m.id = r.model_id
     WHERE m.name = 'phone_calls' AND r.id = coalesce(alkhoyool_private.lz_uuid(d->>'answered_call_id'), alkhoyool_private.lz_uuid(d->>'call_log_id'))
       AND alkhoyool_private.sales_id(r.data->'client_link') = cid::text;
  END IF;
  -- System outcomes: recorded by the engine, never offered as buttons.
  PERFORM set_config('alk.sales_sweeping', 'true', true);
  UPDATE public.records SET data = data || jsonb_strip_nulls(jsonb_build_object('call_result', result, 'followup_status', 'completed', 'actual_datetime', now(),
      'completed_by_user', actor, 'caller_kind', CASE WHEN p_action = 'not_client' THEN kind WHEN p_action = 'maintenance' THEN 'client' END,
      'call_kind', CASE WHEN p_action = 'maintenance' THEN 'maintenance' END, 'caller_name', who, 'outcome_notes', note,
      'maintenance_project_id', CASE WHEN p_action = 'maintenance' THEN proj END, 'maintenance_unit_id', CASE WHEN p_action = 'maintenance' THEN unit END,
      'completed_by_call_id', evidence))
   WHERE id = p_task;
  PERFORM set_config('alk.sales_sweeping', 'false', true);
  RETURN jsonb_build_object('status', 'completed', 'call_result', result, 'client_id', cid, 'client_created', created, 'retired_client_ids', to_jsonb(retired));
END $$;

-- As 20261013120000, except a retired profile of a number kept in
-- alk_phone_directory does not make its calls a client's.
CREATE OR REPLACE FUNCTION alkhoyool_private.capture_call(p public.call_logs) RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales'); inbound boolean := p.direction = 'inbound'; result text; phone text; company text;
  at timestamptz := coalesce(p.creation_time, p.created_at); key text; cid uuid; matches uuid[]; err text; contact uuid; task uuid; answered_task uuid; due timestamptz;
  sr jsonb; t record; timing jsonb := '{}'::jsonb; ap jsonb;
BEGIN
  result := CASE WHEN p.status IN ('active','ringing') THEN NULL
                 WHEN p.status = 'completed' THEN CASE WHEN inbound THEN 'answered' ELSE 'outbound_answered' END
                 ELSE CASE WHEN inbound THEN 'missed' ELSE 'outbound_unanswered' END END;
  IF result IS NULL OR ws IS NULL OR NOT alkhoyool_private.capture_on(ws, at) THEN RETURN NULL; END IF;
  IF EXISTS (SELECT 1 FROM public.alk_contacts WHERE source_table = 'call_logs' AND source_id = p.id::text) THEN RETURN NULL; END IF;
  phone := public.ksa_phone_canon(p.contact_phone);
  company := coalesce(public.ksa_phone_canon(CASE WHEN inbound THEN p.callee_number ELSE p.caller_number END), 'calls:'||p.provider);
  -- Personal numbers are stored only: no capture, tracking or standards.
  IF alkhoyool_private.sr_personal_number(ws, company) THEN RETURN NULL; END IF;
  key := CASE WHEN p.provider = 'maqsam' THEN 'maqsam:' ELSE 'call:' END||p.id::text||':'||CASE WHEN result = 'answered' THEN 'answered' ELSE 'missed' END;

  IF inbound THEN
    SELECT array_agg(r.id ORDER BY r.created_at, r.id) INTO matches FROM public.records r JOIN public.models m ON m.id = r.model_id
     WHERE m.name = 'clients' AND phone IS NOT NULL AND public.ksa_phone_canon(r.data->>'phone_number') = phone
       AND NOT (r.data->>'is_retired' = 'true' AND EXISTS (SELECT 1 FROM public.alk_phone_directory d WHERE d.phone = public.ksa_phone_canon(r.data->>'phone_number')));
    BEGIN
      IF phone IS NULL OR length(phone) < 8 THEN RAISE EXCEPTION 'A valid phone is required'; END IF;
      IF coalesce(array_length(matches, 1), 0) > 1 THEN RAISE EXCEPTION 'Multiple clients match this phone; manager review required'; END IF;
      cid := matches[1];
      IF result = 'answered' THEN
        answered_task := alkhoyool_private.call_result_answered(p, key, phone, cid, at);
      ELSIF cid IS NOT NULL THEN
        -- A known client's missed call is recorded (no task here); it is called back below.
        cid := alkhoyool_private.sales_intake(key, 'inbound_call', jsonb_build_object('phone', phone, 'call_id', p.id, 'at', at, 'status', p.status));
      END IF;
    EXCEPTION WHEN OTHERS THEN
      err := 'assignment_exception: '||SQLERRM; cid := NULL; answered_task := NULL;
    END;
  ELSE
    cid := alkhoyool_private.lz_client_by_phone(phone);
  END IF;

  INSERT INTO public.alk_contacts(workspace_id, channel, direction, company_number, customer_phone, arrived_at, source_table, source_id, client_id,
    owner_user_id, human, responded_by, responder_label, responded_at, outcome, exception, detail)
  VALUES (ws, 'call', CASE WHEN inbound THEN 'inbound' ELSE 'outbound' END, company, phone, at, 'call_logs', p.id::text, cid,
    alkhoyool_private.lz_client_owner(cid), CASE WHEN NOT inbound THEN true END,
    CASE WHEN result IN ('answered','outbound_answered') THEN p.agent_user_id END, CASE WHEN result IN ('answered','outbound_answered') THEN p.agent_name END,
    CASE WHEN result IN ('answered','outbound_answered') THEN coalesce(p.pickup_time, at) END, result, err,
    jsonb_build_object('provider', p.provider, 'status', p.status, 'duration_seconds', p.duration_seconds)
      || CASE WHEN answered_task IS NOT NULL THEN jsonb_build_object('result_task_id', answered_task) ELSE '{}'::jsonb END)
  ON CONFLICT (source_table, source_id) DO NOTHING RETURNING id INTO contact;
  IF contact IS NULL THEN RETURN NULL; END IF;

  IF result IN ('answered','outbound_answered') THEN
    PERFORM alkhoyool_private.response_satisfy(ws, phone, NULL, coalesce(p.pickup_time, at), p.agent_user_id, p.agent_name, 'answered_call', contact);
  ELSIF result = 'missed' THEN
    sr := alkhoyool_private.sr_rule(ws, 'missed_call_callback');
    IF sr IS NOT NULL THEN
      SELECT * INTO t FROM alkhoyool_private.sr_due(ws, sr, at);
      due := t.due_at;
      timing := jsonb_build_object('scheduled_datetime', coalesce(t.scheduled_at, at), 'service_rule', sr->>'key', 'service_what', 'missed_call_callback',
        'service_arrived_at', at, 'service_due_at', t.due_at, 'service_inside_hours', t.inside, 'service_responsible', sr->>'responsible');
      -- The apology: held until a reviewed sender exists and the owner approves (docs/level-zero.md).
      ap := sr->'apology';
      IF phone IS NOT NULL AND coalesce((ap->>'enabled')::boolean, false) THEN
        INSERT INTO public.alk_customer_outbox(workspace_id, kind, channel, company_number, customer_phone, template, payload, dedupe_key, client_id, source_id, scheduled_for)
        VALUES (ws, 'missed_call_apology', 'whatsapp', 'official', phone, coalesce(nullif(ap->>'template_key',''), 'missed_call_apology'),
          jsonb_build_object('call_id', p.id, 'called_at', at, 'company_number', company, 'message_ar', ap->'message_ar', 'message_en', ap->'message_en', 'rule', sr->>'key'),
          'missed_call_apology:'||p.id::text, cid, p.id::text, at)
        ON CONFLICT (dedupe_key) DO NOTHING;
      END IF;
    ELSE
      due := alkhoyool_private.callback_due(ws, at);
      timing := jsonb_build_object('scheduled_datetime', coalesce(due, at));
    END IF;
    IF cid IS NOT NULL THEN
      task := alkhoyool_private.sales_task(cid, 'missed_call_callback', coalesce((timing->>'scheduled_datetime')::timestamptz, due, at), 'callback:'||p.id::text,
        timing || jsonb_build_object('missed_call_id', p.id, 'priority', 'high', 'callback_due_at', due, 'level_zero_rule', 'missed_call_callback'));
    ELSIF err IS NULL THEN
      -- Not a client (yet): call back, then record who called.
      task := alkhoyool_private.call_result_task(p, phone, at, NULL, true,
        timing || jsonb_build_object('missed_call_id', p.id, 'callback_due_at', due, 'level_zero_rule', 'missed_call_callback'));
    END IF;
    UPDATE public.alk_contacts SET task_id = task, detail = detail || jsonb_build_object('callback_due_at', due, 'service_rule', sr->>'key',
      'inside_hours', (timing->>'service_inside_hours')::boolean) WHERE id = contact;
  END IF;
  RETURN contact;
END $$;

COMMIT;

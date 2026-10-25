-- The salesperson who recorded a client's latest result sees the client
-- (owner, 2026-10-25; docs/workspaces-access.md, docs/callback-correction.md).
--
-- A salesperson held to their own clients («own», e.g. Yousef as «وكيل مبيعات»)
-- sees a client while they own it or hold an open task for it. Closing the task
-- took the client away at once: «لم يرد» on a booking call given as overflow
-- sends the retry to the owner. When the client called back, Yousef could
-- record the callback (20261025150000) but could not book the visit in
-- «حجز موعد», record a visit, open the client or send the project.
--
-- A client is now also in an own or team scope while its latest closed
-- follow-up is one of theirs: recorded by them or, when the system closed it,
-- assigned to them. Someone else recording a newer result takes it back out.
-- sales_client_scope() (RPCs, writes, per-row policies through
-- response_visible()) and sales_scope_client_ids() (alk_sales_read, once per
-- statement) apply the same rule. The callback tool now relies on it, so its
-- own exception, callback_own_latest(), is dropped.
BEGIN;

-- Whether the client's latest closed follow-up was recorded by one of p_people.
-- An unreadable actual_datetime falls back to the row's time instead of failing
-- the row-security check that calls this.
CREATE OR REPLACE FUNCTION alkhoyool_private.sales_latest_result_by(p_client text, p_people text[]) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'alkhoyool_private', 'pg_temp'
AS $$
  SELECT coalesce((
    SELECT coalesce(nullif(f.data->>'completed_by_user', ''), alkhoyool_private.sales_id(f.data->'sales_rep')) = ANY (p_people)
      FROM public.records f
     WHERE f.model_id = (SELECT id FROM public.models WHERE name = 'followups')
       AND alkhoyool_private.sales_id(f.data->'client_id') = p_client
       AND f.data->>'followup_status' = 'completed'
     ORDER BY coalesce(public.try_timestamptz(f.data->>'actual_datetime'), f.updated_at) DESC LIMIT 1), false);
$$;

CREATE OR REPLACE FUNCTION alkhoyool_private.sales_client_scope(p_client uuid, p_key text)
 RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'alkhoyool_private', 'pg_temp'
AS $function$
DECLARE s text := alkhoyool_private.can('sales', p_key); me text := alkhoyool_private.sales_actor()::text; owner text; people text[];
BEGIN
 IF alkhoyool_private.is_foundation_administrator() OR s = 'all' THEN RETURN true; END IF;
 IF s = 'none' OR me IS NULL THEN RETURN false; END IF;
 people := CASE WHEN s = 'team' THEN ARRAY(SELECT x::text FROM alkhoyool_private.team_user_ids(alkhoyool_private.workspace_of_kind('sales')) x) ELSE ARRAY[me] END;
 SELECT alkhoyool_private.sales_id(c.data->'client_owner') INTO owner FROM public.records c WHERE c.id = p_client;
 IF owner = ANY(people) THEN RETURN true; END IF;
 RETURN EXISTS(SELECT 1 FROM public.records t JOIN public.models m ON m.id=t.model_id WHERE m.name='followups'
   AND alkhoyool_private.sales_id(t.data->'client_id')=p_client::text AND alkhoyool_private.sales_id(t.data->'sales_rep')=ANY(people)
   AND coalesce(t.data->>'followup_status','open') IN ('open','in_progress'))
   OR alkhoyool_private.sales_latest_result_by(p_client::text, people);
END $function$;

CREATE OR REPLACE FUNCTION alkhoyool_private.sales_scope_client_ids(p_key text)
 RETURNS SETOF text LANGUAGE plpgsql STABLE SECURITY DEFINER ROWS 200
 SET search_path TO 'pg_catalog', 'public', 'alkhoyool_private', 'pg_temp'
AS $function$
DECLARE s text := alkhoyool_private.can('sales', p_key); me text := alkhoyool_private.sales_actor()::text; people text[];
BEGIN
  -- Never empty, so the caller's cast of the row's client reference always runs.
  RETURN NEXT '';
  IF alkhoyool_private.is_foundation_administrator() OR s = 'all' THEN RETURN; END IF;
  IF s = 'none' OR me IS NULL THEN RETURN; END IF;
  people := CASE WHEN s = 'team'
    THEN ARRAY(SELECT x::text FROM alkhoyool_private.team_user_ids(alkhoyool_private.workspace_of_kind('sales')) x)
    ELSE ARRAY[me] END;
  -- "owner = ANY(people)": the record with the client's id has one of them as client_owner.
  RETURN QUERY
    SELECT c.id::text FROM public.records c
     WHERE alkhoyool_private.sales_id(c.data->'client_owner') = ANY (people)
       AND alkhoyool_private.sales_id(c.data->'client_owner') IS NOT NULL;
  -- The EXISTS: an open or in-progress follow-up for the client assigned to one of them.
  RETURN QUERY
    SELECT alkhoyool_private.sales_id(t.data->'client_id') FROM public.records t JOIN public.models m ON m.id = t.model_id
     WHERE m.name = 'followups'
       AND alkhoyool_private.sales_id(t.data->'client_id') IS NOT NULL
       AND alkhoyool_private.sales_id(t.data->'sales_rep') = ANY (people)
       AND coalesce(t.data->>'followup_status', 'open') IN ('open', 'in_progress');
  -- sales_latest_result_by(): of the clients one of them recorded a result for, those whose latest result it is.
  RETURN QUERY
    SELECT r.cid FROM (
      SELECT DISTINCT alkhoyool_private.sales_id(t.data->'client_id') AS cid FROM public.records t JOIN public.models m ON m.id = t.model_id
       WHERE m.name = 'followups'
         AND coalesce(t.data->>'followup_status', 'open') = 'completed'
         AND coalesce(nullif(t.data->>'completed_by_user', ''), alkhoyool_private.sales_id(t.data->'sales_rep')) = ANY (people)) r
     WHERE r.cid IS NOT NULL AND alkhoyool_private.sales_latest_result_by(r.cid, people);
END
$function$;

-- The callback tool: a client its caller can see, and the closed follow-ups they can see.
CREATE OR REPLACE FUNCTION public.alk_callback_lookup(p_phone text) RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'alkhoyool_private', 'pg_temp'
AS $$
-- Arabic-Indic and Persian digits are typed as often as 0-9.
DECLARE canon text := public.ksa_phone_canon(translate(coalesce(p_phone, ''), '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789')); c public.records; fm uuid := (SELECT id FROM public.models WHERE name = 'followups');
BEGIN
  IF NOT alkhoyool_private.sales_member() THEN RAISE EXCEPTION 'Sales membership required' USING ERRCODE = '42501'; END IF;
  IF length(coalesce(canon, '')) < 8 THEN RAISE EXCEPTION 'Enter a valid phone number'; END IF;
  SELECT r.* INTO c FROM public.records r JOIN public.models m ON m.id = r.model_id
   WHERE m.name = 'clients' AND public.ksa_phone_canon(r.data->>'phone_number') = canon AND coalesce((r.data->>'is_retired')::boolean, false) = false
   ORDER BY r.created_at LIMIT 1;
  IF c.id IS NULL THEN RETURN jsonb_build_object('client', NULL); END IF;
  IF NOT alkhoyool_private.sales_client_access(c.id) THEN RAISE EXCEPTION 'You cannot see this client' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object(
    'client', jsonb_build_object('id', c.id, 'name', c.data->>'client_name', 'phone', c.data->>'phone_number',
      'stage', c.data->>'client_stage', 'status', c.data->>'client_status'),
    'followups', coalesce((SELECT jsonb_agg(x ORDER BY x->>'at' DESC) FROM (
      SELECT jsonb_build_object('id', f.id, 'type', alkhoyool_private.sales_id(f.data->'followup_type'), 'result', f.data->>'call_result',
        'notes', f.data->>'outcome_notes', 'at', coalesce(nullif(f.data->>'actual_datetime', ''), f.updated_at::text),
        'by', coalesce(nullif(f.data->>'completed_by_user', ''), alkhoyool_private.sales_id(f.data->'sales_rep')),
        'corrected_by', f.data->>'result_corrected_by', 'created', alkhoyool_private.callback_created_work(f.id)) x
      FROM public.records f
      WHERE f.model_id = fm AND f.data->>'client_id' = c.id::text AND f.data->>'followup_status' = 'completed'
        AND alkhoyool_private.sales_record_access(f.model_id, f.id, f.data)
      ORDER BY coalesce(nullif(f.data->>'actual_datetime', '')::timestamptz, f.updated_at) DESC LIMIT 5) s), '[]'::jsonb));
END $$;

-- Record the callback's result against a closed follow-up and replace what the
-- old result created. p_fields: outcome_notes, lost_reason, reschedule_contact_date.
CREATE OR REPLACE FUNCTION public.alk_callback_correct(p_followup uuid, p_result text, p_fields jsonb, p_reference text) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'alkhoyool_private', 'pg_temp'
AS $$
DECLARE actor uuid; f public.records; fm uuid := (SELECT id FROM public.models WHERE name = 'followups'); cid uuid; typ text; cat jsonb;
  g uuid; prior uuid; fields jsonb := coalesce(p_fields, '{}'::jsonb); cancelled uuid[]; runs uuid[]; run uuid; created jsonb; c jsonb;
  reason text := 'result_corrected';
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('alk-sales-transaction', 0));
  actor := alkhoyool_private.sales_actor();
  IF actor IS NULL OR NOT alkhoyool_private.sales_member() THEN RAISE EXCEPTION 'Sales membership required' USING ERRCODE = '42501'; END IF;
  IF p_reference IS NULL OR p_reference !~ '^[A-Za-z0-9_-]{8,80}$' THEN RAISE EXCEPTION 'reference is required'; END IF;
  -- The same press twice records one correction.
  SELECT r.id INTO prior FROM public.records r WHERE r.model_id = fm AND r.data->>'correction_reference' = p_reference;
  IF prior IS NOT NULL THEN
    RETURN jsonb_build_object('replayed', true, 'correction_id', prior, 'created', alkhoyool_private.callback_created_work(prior));
  END IF;

  SELECT r.* INTO f FROM public.records r WHERE r.id = p_followup AND r.model_id = fm FOR UPDATE;
  IF f.id IS NULL OR f.data->>'followup_status' IS DISTINCT FROM 'completed' THEN RAISE EXCEPTION 'Choose a closed follow-up'; END IF;
  IF nullif(f.data->>'result_corrected_by', '') IS NOT NULL THEN RAISE EXCEPTION 'This follow-up was already corrected; choose the newer one'; END IF;
  cid := nullif(alkhoyool_private.sales_id(f.data->'client_id'), '')::uuid;
  IF cid IS NULL OR NOT alkhoyool_private.sales_client_access(cid) OR NOT alkhoyool_private.sales_record_access(f.model_id, f.id, f.data) THEN
    RAISE EXCEPTION 'You cannot see this client' USING ERRCODE = '42501'; END IF;
  typ := alkhoyool_private.sales_id(f.data->'followup_type');
  SELECT p.catalog INTO cat FROM public.alk_sales_policy p WHERE p.id;
  IF alkhoyool_private.sales_outcome(cat, typ, p_result, false) IS NULL THEN RAISE EXCEPTION 'Outcome is not allowed for this task type'; END IF;
  IF p_result = f.data->>'call_result' THEN RAISE EXCEPTION 'Choose a different result'; END IF;
  SELECT data INTO c FROM public.records WHERE id = cid;

  -- 1. What the old result created and is still pending.
  WITH done AS (
    UPDATE public.records SET data = (data - 'whatsapp_state') || jsonb_build_object('followup_status', 'cancelled', 'cancel_reason', reason,
        'cancelled_at', now(), 'cancelled_by_correction_of', f.id)
     WHERE model_id = fm AND (data->>'sales_event_key' = 'complete:' || f.id::text OR data->>'previous_followup_id' = f.id::text)
       AND coalesce(data->>'followup_status', 'open') IN ('open', 'in_progress', 'scheduled')
    RETURNING id)
  SELECT coalesce(array_agg(id), '{}') INTO cancelled FROM done;
  SELECT coalesce(array_agg(r.id), '{}') INTO runs FROM public.alk_sales_sequence_runs r
   WHERE r.status = 'active' AND (r.started_by_task_id = f.id OR r.id = alkhoyool_private.lz_uuid(f.data->>'sequence_run_id'));
  FOREACH run IN ARRAY runs LOOP PERFORM alkhoyool_private.sales_sequence_cancel(run, reason, NULL); END LOOP;

  -- 2. The callback, as a new completed interaction (sales_guard validates it;
  --    sales_effects applies the new result). It is the recorder's own work.
  g := gen_random_uuid();
  INSERT INTO public.records(id, model_id, data, created_by_user_id)
  VALUES (g, fm, jsonb_strip_nulls(jsonb_build_object(
      'client_id', cid, 'client_name', c->>'client_name', 'client_phone', c->>'phone_number',
      'sales_rep', actor, 'followup_type', jsonb_build_array(typ), 'followup_status', 'completed', 'followup_number', 1,
      'call_result', p_result, 'actual_datetime', now(), 'completed_by_user', actor, 'scheduled_datetime', now(),
      'outcome_notes', nullif(btrim(coalesce(fields->>'outcome_notes', '')), ''),
      'lost_reason', nullif(fields->>'lost_reason', ''), 'reschedule_contact_date', nullif(fields->>'reschedule_contact_date', ''),
      'previous_followup_id', f.id, 'corrects_followup_id', f.id, 'corrected_result_from', f.data->>'call_result',
      'contact_channel', 'outside_unified_number', 'creation_source', 'callback_correction', 'correction_reference', p_reference,
      'sales_event_key', 'callback_correction:' || f.id::text)), actor);
  -- Routing allocated it on insert; it is the recorder's own work.
  UPDATE public.alk_sales_allocations SET agent_id = actor, reason = 'callback_correction' WHERE task_id = g;
  PERFORM set_config('alk.sales_reassigning', 'true', true);
  UPDATE public.records SET data = data || jsonb_build_object('sales_rep', actor, 'routing_reason', 'callback_correction') WHERE id = g;
  PERFORM set_config('alk.sales_reassigning', '', true);

  -- 3. The old follow-up keeps its result and points at the correction.
  UPDATE public.records SET data = data || jsonb_build_object('result_corrected_by', g, 'result_corrected_to', p_result,
      'result_corrected_at', now(), 'result_corrected_by_user', actor)
   WHERE id = f.id;

  created := alkhoyool_private.callback_created_work(g);
  INSERT INTO public.alk_next_action_events(at, client_id, task_id, kind, rule, detail)
  VALUES (now(), cid, g, 'superseded', 'result_corrected:callback_outside_unified_number', jsonb_build_object('corrected', f.id, 'from', f.data->>'call_result',
    'to', p_result, 'by', actor, 'cancelled_tasks', to_jsonb(cancelled), 'cancelled_sequences', to_jsonb(runs), 'created', created));
  RETURN jsonb_build_object('replayed', false, 'correction_id', g, 'corrected', f.id, 'from', f.data->>'call_result', 'to', p_result,
    'cancelled_tasks', to_jsonb(cancelled), 'cancelled_sequences', to_jsonb(runs), 'created', created);
END $$;

DROP FUNCTION alkhoyool_private.callback_own_latest(uuid, uuid);

REVOKE ALL ON FUNCTION alkhoyool_private.sales_latest_result_by(text, text[]) FROM PUBLIC;

COMMIT;

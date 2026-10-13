-- «تسجيل اتصال عميل من خارج الرقم الموحد» (owner, 2026-10-13; docs/callback-correction.md).
--
-- Salespeople also call from their own phones, outside the unified Maqsam
-- number. A client who did not answer then calls back on that phone, so the
-- system never sees the call: the closed follow-up still says «لم يرد» and the
-- retry it created is still open.
--
-- From Tools, the salesperson enters the client's number, picks the closed
-- follow-up (the latest by default) and records the result of the callback:
-- 1. Everything the old result created and that is still pending is cancelled:
--    the follow-ups it created (sales_event_key complete:<id>), the sequence it
--    started, and the sequence it was a step of (with its held messages).
-- 2. The callback is recorded as a new completed follow-up of the same type
--    (completed sales history is immutable), so sales_guard checks the result
--    and its required fields and sales_effects applies the new result's client
--    status and next action exactly as for any recorded outcome.
-- 3. The old follow-up keeps its result and points at the correction.
BEGIN;

CREATE OR REPLACE FUNCTION alkhoyool_private.callback_created_work(p_followup uuid) RETURNS jsonb
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'alkhoyool_private', 'pg_temp'
AS $$
  SELECT jsonb_build_object(
    'tasks', coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'type', alkhoyool_private.sales_id(t.data->'followup_type'),
        'due_at', t.data->>'scheduled_datetime', 'status', coalesce(t.data->>'followup_status', 'open')) ORDER BY t.data->>'scheduled_datetime')
      FROM public.records t
     WHERE t.model_id = (SELECT id FROM public.models WHERE name = 'followups')
       AND (t.data->>'sales_event_key' = 'complete:' || p_followup::text OR t.data->>'previous_followup_id' = p_followup::text)
       AND coalesce(t.data->>'followup_status', 'open') IN ('open', 'in_progress', 'scheduled')), '[]'::jsonb),
    'sequences', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'sequence', r.sequence_key))
      FROM public.alk_sales_sequence_runs r WHERE r.started_by_task_id = p_followup AND r.status = 'active'), '[]'::jsonb));
$$;

-- The client with this number and their recent closed follow-ups (latest first).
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

REVOKE ALL ON FUNCTION alkhoyool_private.callback_created_work(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.alk_callback_lookup(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.alk_callback_correct(uuid, text, jsonb, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.alk_callback_lookup(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.alk_callback_correct(uuid, text, jsonb, text) TO authenticated;

COMMIT;

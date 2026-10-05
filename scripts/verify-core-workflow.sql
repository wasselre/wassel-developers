-- Synthetic project -> unit -> client -> reservation; no fixture is committed.
BEGIN;
SET LOCAL request.jwt.claims = '{"sub":"ea99982f-c645-4406-b590-440d2425510d","role":"authenticated","aal":"aal1"}';
SET LOCAL ROLE authenticated;
DO $test$
DECLARE
  project_id uuid := gen_random_uuid();
  portfolio_id uuid := gen_random_uuid();
  unit_id uuid := gen_random_uuid();
  client_id uuid := gen_random_uuid();
  reservation_id uuid := gen_random_uuid();
  actor_id uuid;
  unit_model uuid;
  unit_data jsonb;
  unit_version integer;
  project_data jsonb;
BEGIN
  SELECT id INTO STRICT actor_id FROM public.users WHERE auth_uid = auth.uid();
  SELECT id INTO STRICT unit_model FROM public.models WHERE name = 'units';
  PERFORM public.record_save((SELECT id FROM public.models WHERE name='all_projects'), project_id,
    '{"project_name":"مشروع اختبار مؤقت","project_status":"available"}', actor_id);
  PERFORM public.record_save((SELECT id FROM public.models WHERE name='our_projects'), portfolio_id,
    jsonb_build_object('project',project_id,'portfolio_status','active'), actor_id);
  PERFORM public.record_save(unit_model, unit_id,
    jsonb_build_object('project_id',project_id,'unit_number',1,'unit_model','Test A',
      'unit_status','available','total_price',850000,'unit_area',150), actor_id);
  PERFORM public.record_save((SELECT id FROM public.models WHERE name='clients'), client_id,
    jsonb_build_object('client_name','عميل اختبار مؤقت','phone_number','+15555550123','client_owner',actor_id), actor_id);
  PERFORM public.record_save((SELECT id FROM public.models WHERE name='reservations'), reservation_id,
    jsonb_build_object('client_id',client_id,'project_id',project_id,'unit_id',unit_id,
      'reservation_amount',1000,'payment_status','pending'), actor_id);

  SELECT data,version INTO STRICT unit_data,unit_version FROM public.records WHERE id=unit_id;
  PERFORM public.record_save(unit_model,unit_id,unit_data || '{"unit_status":"reserved"}',actor_id,unit_version);
  IF (SELECT data->>'unit_status' FROM public.records WHERE id=unit_id) <> 'reserved' THEN
    RAISE EXCEPTION 'Unit reservation status did not persist';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.records WHERE id=reservation_id
    AND data->>'client_id'=client_id::text AND data->>'unit_id'=unit_id::text
    AND data->>'project_id'=project_id::text) THEN
    RAISE EXCEPTION 'Reservation links were not preserved';
  END IF;
  SELECT data INTO STRICT project_data FROM public.records WHERE id=project_id;
  IF (project_data->>'unit_count')::integer IS DISTINCT FROM 1 OR
     (project_data->>'reserved_units')::integer IS DISTINCT FROM 1 OR
     (project_data->>'available_units')::integer IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'Project unit counts did not follow the reservation: %',project_data;
  END IF;
END;
$test$;
RESET ROLE;
ROLLBACK;
SELECT 'Project, portfolio, unit, client, reservation links and unit counts passed; fixtures rolled back' AS verification;

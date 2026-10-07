-- Runs inside the release transport's outer rollback. No Auth user or provider
-- message is created. Synthetic users/records/allocations are never committed.
DO $fixture$
DECLARE profile uuid:=gen_random_uuid(); agent uuid:=gen_random_uuid(); au uuid:=gen_random_uuid();
 project uuid:=gen_random_uuid(); cid uuid; cm uuid; fm uuid; am uuid; vm uuid; rm uuid; fin uuid; tm uuid;
 task uuid; appointment uuid:=gen_random_uuid(); reservation uuid:=gen_random_uuid(); d jsonb; v integer;
 denied boolean; event text:='sales-process-smoke:'||gen_random_uuid();
BEGIN
 INSERT INTO profiles(id,label_ar,label_en,is_admin) VALUES(profile,'اختبار إصدار مؤقت','Disposable process check',false);
 INSERT INTO users(id,auth_uid,profile_id,name_ar,name_en,email) VALUES(agent,au,profile,'اختبار مؤقت','Disposable process agent',agent::text||'@example.invalid');
 SELECT id INTO cm FROM models WHERE name='clients'; SELECT id INTO fm FROM models WHERE name='followups';
 SELECT id INTO am FROM models WHERE name='appointments'; SELECT id INTO vm FROM models WHERE name='visits';
 SELECT id INTO rm FROM models WHERE name='reservations'; SELECT id INTO fin FROM models WHERE name='financing';
 SELECT id INTO tm FROM models WHERE name='ownership_transfer';
 INSERT INTO records(id,model_id,data) SELECT project,id,jsonb_build_object('project_name','Disposable process project') FROM models WHERE name='all_projects';
 UPDATE alk_sales_agents SET available=false;
 INSERT INTO alk_sales_agents(user_id,role,available,daily_limit,project_ids) VALUES(agent,'agent',true,100,ARRAY[project]);
 cid:=public.alk_sales_intake(event,'lead_form',jsonb_build_object('phone', '0599999817','main_project_id',project,'client_name','Disposable process client'));
 SELECT r.id,r.data,r.version INTO STRICT task,d,v FROM records r WHERE r.model_id=fm AND r.data->>'client_id'=cid::text AND r.data->>'followup_status'='open';
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',au,'role','authenticated')::text,true);
 PERFORM set_config('request.jwt.claim.sub',au::text,true);
 EXECUTE 'SET LOCAL ROLE authenticated';
 PERFORM public.alk_sales_record_save(fm,task,d||jsonb_build_object('call_result','interested','actual_datetime',now(),'followup_status','completed'),NULL,v);
 IF (SELECT data->>'client_stage' FROM records WHERE id=cid) IS DISTINCT FROM 'مهتم' THEN RAISE EXCEPTION 'Interest did not advance'; END IF;
 SELECT data,version INTO d,v FROM records WHERE id=cid;
 denied:=false;
 BEGIN PERFORM public.alk_sales_record_save(cm,cid,d||jsonb_build_object('sales_milestones','{}'::jsonb),NULL,v);
 EXCEPTION WHEN OTHERS THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Agent forged milestone history'; END IF;
 PERFORM public.alk_sales_record_save(am,appointment,jsonb_build_object('client_id',cid,'appointment_date',now()+interval '3 days','appointment_status','scheduled'),NULL,NULL);
 SELECT data,version INTO d,v FROM records WHERE id=appointment;
 PERFORM public.alk_sales_record_save(am,appointment,d||jsonb_build_object('appointment_status','no_show'),NULL,v);
 IF (SELECT data->>'client_stage' FROM records WHERE id=cid) IS DISTINCT FROM 'موعد زيارة' OR (SELECT data->>'client_status' FROM records WHERE id=cid) IS DISTINCT FROM 'لم يحضر الموعد' THEN RAISE EXCEPTION 'No-show changed stage or missed status'; END IF;
 PERFORM public.alk_sales_record_save(vm,gen_random_uuid(),jsonb_build_object('client_id',cid,'appointment_id',appointment,'scheduled_datetime',now()),NULL,NULL);
 IF (SELECT data->>'client_stage' FROM records WHERE id=cid) IS DISTINCT FROM 'زيارة' THEN RAISE EXCEPTION 'Visit did not advance'; END IF;
 EXECUTE 'RESET ROLE';
 -- Inventory confirmation remains its separately guarded manual action; the
 -- combined embedded commercial fixture covers the full inventory transaction.
 INSERT INTO records(id,model_id,data) VALUES(reservation,rm,jsonb_build_object('client_id',cid,'reservation_status','draft'));
 IF (SELECT data->>'client_stage' FROM records WHERE id=cid) IS DISTINCT FROM 'طلب حجز' THEN RAISE EXCEPTION 'Draft reservation did not request'; END IF;
 SELECT r.id,r.data,r.version INTO STRICT task,d,v FROM records r WHERE r.model_id=fm AND r.data->>'client_id'=cid::text AND r.data->'followup_type'->>0='reservation_payment_follow_up' AND r.data->>'followup_status'='open';
 EXECUTE 'SET LOCAL ROLE authenticated';
 PERFORM public.alk_sales_record_save(fm,task,d||jsonb_build_object('call_result','payment_received','actual_datetime',now(),'followup_status','completed'),NULL,v);
 IF (SELECT data->>'client_stage' FROM records WHERE id=cid) IS DISTINCT FROM 'طلب حجز' THEN RAISE EXCEPTION 'Payment confirmed reservation'; END IF;
 PERFORM public.alk_sales_record_save(fin,gen_random_uuid(),jsonb_build_object('client_id',cid,'financing_status','documents_required'),NULL,NULL);
 IF (SELECT data->>'client_stage' FROM records WHERE id=cid) IS DISTINCT FROM 'تمويل' THEN RAISE EXCEPTION 'Explicit financing did not start'; END IF;
 PERFORM public.alk_sales_record_save(tm,gen_random_uuid(),jsonb_build_object('client_id',cid,'transfer_status','pending'),NULL,NULL);
 SELECT r.id,r.data,r.version INTO STRICT task,d,v FROM records r WHERE r.model_id=fm AND r.data->>'client_id'=cid::text AND r.data->'followup_type'->>0='ownership_transfer_follow_up' AND r.data->>'followup_status'='open';
 denied:=false;
 BEGIN PERFORM public.alk_sales_record_save(fm,task,d||jsonb_build_object('call_result','sale_completed','actual_datetime',now(),'followup_status','completed'),NULL,v);
 EXCEPTION WHEN OTHERS THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Closing succeeded without note'; END IF;
 PERFORM public.alk_sales_record_save(fm,task,d||jsonb_build_object('call_result','sale_completed','actual_datetime',now(),'followup_status','completed','outcome_notes','Agent manually confirmed synthetic completion'),NULL,v);
 IF (SELECT data->>'client_stage' FROM records WHERE id=cid) IS DISTINCT FROM 'مغلق ناجح' THEN RAISE EXCEPTION 'Manual closing failed'; END IF;
 EXECUTE 'RESET ROLE';
 EXECUTE 'SET LOCAL ROLE anon'; denied:=false;
 BEGIN PERFORM public.alk_sales_settings(); EXCEPTION WHEN insufficient_privilege THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Anonymous sales access succeeded'; END IF;
 EXECUTE 'RESET ROLE';
END $fixture$;

-- The release transport wraps this fixture in an outer transaction and rolls
-- everything back. No fixture records, documents, files or messages are saved.
DO $fixture$
DECLARE actor uuid; auth_id uuid; project uuid:=gen_random_uuid(); unit uuid:=gen_random_uuid(); client uuid:=gen_random_uuid();
 request uuid:=gen_random_uuid(); result jsonb; second jsonb; tx uuid; doc uuid; payload jsonb; frozen jsonb; rejected boolean;
 template jsonb:='{"type":"doc","attrs":{"reservationForm":"alkhoyool-photo-v1"},"content":[{"type":"paragraph","content":[{"type":"text","text":"Disposable reservation release fixture [غير واضح]"}]}]}';
BEGIN
 SELECT id,auth_uid INTO STRICT actor,auth_id FROM public.users WHERE is_active AND profile_id='ed8349bc-e083-46cb-9bcb-34727fb7fb78' LIMIT 1;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',auth_id,'role','authenticated','aal','aal1')::text,true);
 PERFORM public.record_save((SELECT id FROM public.models WHERE name='all_projects'),project,jsonb_build_object('project_name','Disposable reservation release fixture'),actor);
 PERFORM public.record_save((SELECT id FROM public.models WHERE name='units'),unit,jsonb_build_object('project_id',project,'unit_number','QA-101','unit_status','available','total_price',1000000,'unit_area',250,'unit_model','B','plan_number','QA-PLAN','parcel_number','QA-PARCEL'),actor);
 PERFORM public.record_save((SELECT id FROM public.models WHERE name='clients'),client,jsonb_build_object('client_name','Disposable reservation release fixture','client_phone','0500000000','national_id','0000000000','email','fixture@example.invalid','client_owner',actor),actor);
 payload:=jsonb_build_object('client_id',client,'sales_rep',actor,'agreed_price',1000000,'reservation_amount',20000,'reservation_date',to_char(now() AT TIME ZONE 'Asia/Riyadh','YYYY-MM-DD'),'reservation_days',2,'document_fields',jsonb_build_object('client_id_number','0000000000','plan_number','QA-PLAN','parcel_number','QA-PARCEL','bank_name','Synthetic bank','bank_account_name','Synthetic account','bank_iban','Synthetic field'));
 result:=public.alkhoyool_generate_reservation(request,unit,payload,template);
 tx:=(result->>'transaction_id')::uuid; doc:=(result->>'document_id')::uuid;
 IF (SELECT data->>'reservation_status' FROM records WHERE id=tx) IS DISTINCT FROM 'draft'
  OR (SELECT data->>'client_stage' FROM records WHERE id=client) IS DISTINCT FROM 'طلب حجز'
  OR (SELECT data->>'client_status' FROM records WHERE id=client) IS DISTINCT FROM 'تم إنشاء طلب حجز'
  OR (SELECT data->>'unit_stage' FROM records WHERE id=unit) IS DISTINCT FROM 'طلب حجز'
  OR (SELECT data->>'unit_status' FROM records WHERE id=unit) IS DISTINCT FROM 'requested_reservation'
  THEN RAISE EXCEPTION 'Requested reservation did not update both records'; END IF;
 IF (SELECT (data->'inventory_counts'->>'open')::integer FROM records WHERE id=project) IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'Requested unit lost open inventory count'; END IF;
 IF public.alkhoyool_generate_reservation(request,unit,payload,template) IS DISTINCT FROM result THEN RAISE EXCEPTION 'Retry generated another reservation'; END IF;
 SELECT snapshot INTO STRICT frozen FROM alkhoyool_inventory_documents WHERE id=doc;
 IF frozen->>'client_id_number' IS DISTINCT FROM '0000000000' OR frozen->>'unit_number' IS DISTINCT FROM 'QA-101' THEN RAISE EXCEPTION 'Frozen source facts incorrect'; END IF;
 -- Forward-entry controls: changed contact details are document-only; date,
 -- price and legal identifiers come from the authoritative record/server.
 second:=public.alkhoyool_generate_reservation(gen_random_uuid(),unit,payload||jsonb_build_object('reservation_date','1999-01-01','document_fields',(payload->'document_fields')||jsonb_build_object('client_id_number','0099999999','client_phone','0509999999','client_email','edited@example.invalid','plan_number','WRONG','parcel_number','WRONG')),template);
 IF (SELECT snapshot->>'client_phone' FROM alkhoyool_inventory_documents WHERE id=(second->>'document_id')::uuid) IS DISTINCT FROM '0509999999'
 OR (SELECT snapshot->>'client_email' FROM alkhoyool_inventory_documents WHERE id=(second->>'document_id')::uuid) IS DISTINCT FROM 'edited@example.invalid'
 OR (SELECT snapshot->>'client_id_number' FROM alkhoyool_inventory_documents WHERE id=(second->>'document_id')::uuid) IS DISTINCT FROM '0099999999'
 OR (SELECT snapshot->>'reservation_date' FROM alkhoyool_inventory_documents WHERE id=(second->>'document_id')::uuid) IS DISTINCT FROM to_char(now() AT TIME ZONE 'Asia/Riyadh','YYYY-MM-DD')
 OR (SELECT snapshot->>'plan_number' FROM alkhoyool_inventory_documents WHERE id=(second->>'document_id')::uuid) IS DISTINCT FROM 'QA-PLAN'
 OR (SELECT snapshot->>'parcel_number' FROM alkhoyool_inventory_documents WHERE id=(second->>'document_id')::uuid) IS DISTINCT FROM 'QA-PARCEL'
 OR (SELECT data->>'client_phone' FROM records WHERE id=client) IS DISTINCT FROM '0500000000'
 THEN RAISE EXCEPTION 'Reservation entry controls or source-profile preservation failed'; END IF;
 PERFORM public.alkhoyool_inventory_action('cancel_reservation',unit,(second->>'transaction_id')::uuid);
 rejected:=false;
 BEGIN PERFORM public.alkhoyool_generate_reservation(gen_random_uuid(),unit,payload||jsonb_build_object('agreed_price',999999),template); EXCEPTION WHEN OTHERS THEN rejected:=true; END;
 IF NOT rejected THEN RAISE EXCEPTION 'Altered unit price accepted'; END IF;
 rejected:=false;
 BEGIN PERFORM public.alkhoyool_generate_reservation(gen_random_uuid(),unit,payload||jsonb_build_object('document_fields',(payload->'document_fields')||'{"client_id_number":"  "}'::jsonb),template); EXCEPTION WHEN OTHERS THEN rejected:=true; END;
 IF NOT rejected THEN RAISE EXCEPTION 'Identity entry not required'; END IF;
 second:=public.alkhoyool_generate_reservation(gen_random_uuid(),unit,payload,template);
 PERFORM public.alkhoyool_inventory_action('confirm_reservation',unit,tx);
 IF (SELECT data->>'client_stage' FROM records WHERE id=client) IS DISTINCT FROM 'حجز'
  OR (SELECT data->>'client_status' FROM records WHERE id=client) IS DISTINCT FROM 'تم تأكيد الحجز'
  OR (SELECT data->>'unit_stage' FROM records WHERE id=unit) IS DISTINCT FROM 'حجز'
  OR (SELECT data->>'unit_status' FROM records WHERE id=unit) IS DISTINCT FROM 'reserved'
  THEN RAISE EXCEPTION 'Confirmation did not update both records'; END IF;
 IF (SELECT count(*) FROM alkhoyool_inventory_documents WHERE transaction_id=tx)<>1 OR (SELECT snapshot FROM alkhoyool_inventory_documents WHERE id=doc) IS DISTINCT FROM frozen THEN RAISE EXCEPTION 'Confirmation replaced the frozen document'; END IF;
 rejected:=false;
 BEGIN PERFORM public.alkhoyool_inventory_action('confirm_reservation',unit,(second->>'transaction_id')::uuid); EXCEPTION WHEN OTHERS THEN rejected:=true; END;
 IF NOT rejected THEN RAISE EXCEPTION 'Competing request confirmed over reserved unit'; END IF;
 PERFORM public.alkhoyool_inventory_action('cancel_reservation',unit,tx);
 IF (SELECT data->>'unit_status' FROM records WHERE id=unit) IS DISTINCT FROM 'requested_reservation' OR (SELECT data->>'client_status' FROM records WHERE id=client) IS DISTINCT FROM 'تم إنشاء طلب حجز' THEN RAISE EXCEPTION 'Remaining request not reconciled'; END IF;
 PERFORM public.alkhoyool_inventory_action('cancel_reservation',unit,(second->>'transaction_id')::uuid);
 IF (SELECT data->>'unit_status' FROM records WHERE id=unit) IS DISTINCT FROM 'available' OR (SELECT data->>'client_stage' FROM records WHERE id=client) IS DISTINCT FROM 'حجز' OR (SELECT data->>'client_status' FROM records WHERE id=client) IS DISTINCT FROM 'تم إلغاء الحجز' THEN RAISE EXCEPTION 'Cancellation regressed stage or failed to release unit'; END IF;
 second:=public.alkhoyool_generate_reservation(gen_random_uuid(),unit,payload,template);
 PERFORM set_config('alkhoyool.inventory_action','on',true);
 UPDATE records SET data=data||jsonb_build_object('expires_at',now()-interval '1 second') WHERE id=(second->>'transaction_id')::uuid;
 PERFORM set_config('alkhoyool.inventory_action','off',true);
 PERFORM public.alkhoyool_inventory_action('expire',unit);
 IF (SELECT data->>'unit_status' FROM records WHERE id=unit) IS DISTINCT FROM 'available' OR (SELECT data->>'client_status' FROM records WHERE id=client) IS DISTINCT FROM 'انتهت مدة الحجز' THEN RAISE EXCEPTION 'Draft expiry did not reconcile both records'; END IF;
 rejected:=false;
 BEGIN UPDATE records SET data=data||'{"unit_stage":"حجز"}' WHERE id=unit; EXCEPTION WHEN insufficient_privilege THEN rejected:=true; END;
 IF NOT rejected THEN RAISE EXCEPTION 'Direct unit stage edit allowed'; END IF;
 rejected:=false;
 BEGIN UPDATE alkhoyool_inventory_documents SET snapshot='{}' WHERE id=doc; EXCEPTION WHEN OTHERS THEN rejected:=true; END;
 IF NOT rejected THEN RAISE EXCEPTION 'Frozen document overwritten'; END IF;
 rejected:=false;
 BEGIN DELETE FROM alkhoyool_inventory_documents WHERE id=doc; EXCEPTION WHEN OTHERS THEN rejected:=true; END;
 IF NOT rejected THEN RAISE EXCEPTION 'Frozen document deleted'; END IF;
 IF has_function_privilege('anon','public.alkhoyool_generate_reservation(uuid,uuid,jsonb,jsonb)','EXECUTE') OR NOT has_function_privilege('authenticated','public.alkhoyool_generate_reservation(uuid,uuid,jsonb,jsonb)','EXECUTE') THEN RAISE EXCEPTION 'Generation RPC grants incorrect'; END IF;
 PERFORM set_config('request.jwt.claims','{}',true);
 rejected:=false;
 BEGIN PERFORM public.alkhoyool_generate_reservation(gen_random_uuid(),unit,payload,template); EXCEPTION WHEN insufficient_privilege THEN rejected:=true; END;
 IF NOT rejected THEN RAISE EXCEPTION 'Unapproved caller allowed'; END IF;
END $fixture$;

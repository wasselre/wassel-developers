CREATE UNIQUE INDEX alkhoyool_reservation_request_once
 ON public.alkhoyool_inventory_documents ((snapshot->>'generation_request_id'))
 WHERE snapshot ? 'generation_request_id';

CREATE FUNCTION alkhoyool_private.reservation_document(p_request uuid,p_unit uuid,p_payload jsonb,p_template jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,alkhoyool_private AS $f$
DECLARE actor uuid; u public.records%ROWTYPE; c public.records%ROWTYPE; tx public.records%ROWTYPE;
 project_data jsonb; extra jsonb; snapshot jsonb; template jsonb; response jsonb;
 prior public.alkhoyool_inventory_documents%ROWTYPE; doc_id uuid; fingerprint text;
 rm uuid; um uuid; cm uuid; deadline timestamptz; start_date date; days integer;
BEGIN
 IF NOT alkhoyool_private.is_foundation_administrator() THEN RAISE EXCEPTION 'Approved administrator access required' USING ERRCODE='42501'; END IF;
 SELECT id INTO STRICT actor FROM users WHERE auth_uid=auth.uid() AND is_active;
 IF p_request IS NULL OR p_unit IS NULL OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Choose a unit and reservation details'; END IF;
 fingerprint:=md5(p_unit::text||p_payload::text||COALESCE(p_template::text,''));
 -- Lock the unit first, matching the existing commercial lock order.
 SELECT * INTO STRICT u FROM records WHERE id=p_unit AND model_id=(SELECT id FROM models WHERE name='units') FOR UPDATE;
 SELECT * INTO prior FROM alkhoyool_inventory_documents doc WHERE doc.snapshot->>'generation_request_id'=p_request::text;
 IF prior.id IS NOT NULL THEN
   IF prior.snapshot->>'generation_fingerprint' IS DISTINCT FROM fingerprint OR prior.snapshot->>'generated_by' IS DISTINCT FROM actor::text THEN RAISE EXCEPTION 'Generation request does not match'; END IF;
   RETURN jsonb_build_object('transaction_id',prior.transaction_id,'document_id',prior.id);
 END IF;
 SELECT id INTO rm FROM models WHERE name='reservations';
 SELECT id INTO cm FROM models WHERE name='clients';
 SELECT id INTO um FROM models WHERE name='units';
 SELECT * INTO STRICT c FROM records WHERE id=alkhoyool_private.inventory_id(p_payload->'client_id') AND model_id=cm;
 SELECT data INTO STRICT project_data FROM records WHERE id=alkhoyool_private.inventory_id(u.data->'project_id') AND model_id=(SELECT id FROM models WHERE name='all_projects');
 extra:=COALESCE(p_payload->'document_fields','{}');
 IF jsonb_typeof(extra) IS DISTINCT FROM 'object' OR EXISTS(SELECT 1 FROM jsonb_each(extra) e WHERE e.key NOT IN ('client_id_number','client_email','client_phone','plan_number','parcel_number','bank_name','bank_account_name','bank_iban') OR jsonb_typeof(e.value)<>'string' OR length(e.value#>>'{}')>250) THEN RAISE EXCEPTION 'Invalid document field'; END IF;
 IF NULLIF(p_payload->>'template_id','') IS NOT NULL THEN
   SELECT CASE WHEN dt.template_key='alkhoyool_reservation_photo' THEN jsonb_set(wd.content_json,'{attrs}',COALESCE(wd.content_json->'attrs','{}')||'{"reservationForm":"alkhoyool-photo-v1"}'::jsonb) ELSE wd.content_json END INTO STRICT template FROM document_templates dt JOIN wassel_documents wd ON wd.file_id=dt.file_id WHERE dt.id=(p_payload->>'template_id')::uuid AND dt.is_active AND dt.model_id=rm;
 ELSE template:=p_template; END IF;
 IF template->>'type' IS DISTINCT FROM 'doc' OR jsonb_typeof(template->'content') IS DISTINCT FROM 'array' OR length(template::text)>200000 THEN RAISE EXCEPTION 'Choose a reservation template'; END IF;
 start_date:=(p_payload->>'reservation_date')::date;
 days:=(p_payload->>'reservation_days')::integer;
 IF start_date IS NULL OR days IS NULL OR days<1 OR days>90 THEN RAISE EXCEPTION 'Choose a date and duration of 1-90 days'; END IF;
 deadline:=((start_date+days)::timestamp AT TIME ZONE 'Asia/Riyadh');
 IF deadline<=now() THEN RAISE EXCEPTION 'Reservation expiry must be in the future'; END IF;
 IF template->'attrs'->>'reservationForm'='alkhoyool-photo-v1' AND (NULLIF(btrim(extra->>'bank_name'),'') IS NULL OR NULLIF(btrim(extra->>'bank_account_name'),'') IS NULL OR NULLIF(btrim(extra->>'bank_iban'),'') IS NULL) THEN RAISE EXCEPTION 'Complete the bank details printed in the reservation form'; END IF;
 response:=alkhoyool_private.inventory_action('draft_reservation',p_unit,NULL,p_payload||jsonb_build_object('expires_at',deadline));
 SELECT * INTO STRICT tx FROM records WHERE id=(response->>'transaction_id')::uuid;
 snapshot:=tx.data||extra||jsonb_build_object(
   'transaction_id',tx.id,'reservation_number',to_char(now() AT TIME ZONE 'Asia/Riyadh','YYYY-MM-DD')||'-'||upper(left(replace(tx.id::text,'-',''),8)),
   'generation_request_id',p_request,'generation_fingerprint',fingerprint,'generated_by',actor,
   'reservation_date',start_date,'reservation_days',days,
   'client_name',COALESCE(c.data->>'client_name',c.data->>'name',c.data->>'name_ar',c.data->>'name_en'),
   'client_phone',COALESCE(NULLIF(c.data->>'client_phone',''),NULLIF(c.data->>'phone',''),NULLIF(c.data->>'mobile',''),extra->>'client_phone'),
   'client_email',COALESCE(NULLIF(c.data->>'client_email',''),NULLIF(c.data->>'email',''),extra->>'client_email'),
   'client_id_number',COALESCE(NULLIF(c.data->>'client_id_number',''),NULLIF(c.data->>'national_id',''),NULLIF(c.data->>'id_number',''),NULLIF(c.data->>'identity_number',''),extra->>'client_id_number'),
   'project_name',project_data->>'project_name','unit_number',u.data->>'unit_number','unit_model',u.data->>'unit_model','unit_area',u.data->'unit_area','unit_type',u.data->>'unit_type',
   'unit_type_labels',(SELECT option FROM models m CROSS JOIN LATERAL jsonb_array_elements(m.schema->'sections') s CROSS JOIN LATERAL jsonb_array_elements(s->'fields') field CROSS JOIN LATERAL jsonb_array_elements(field->'options') option WHERE m.id=um AND field->>'name'='unit_type' AND option->>'value'=u.data->>'unit_type' LIMIT 1),
   'sales_rep',(SELECT COALESCE(name_ar,name_en) FROM users WHERE id=alkhoyool_private.inventory_id(tx.data->'sales_rep')),
   'sales_rep_ar',(SELECT name_ar FROM users WHERE id=alkhoyool_private.inventory_id(tx.data->'sales_rep')),
   'today',to_char(now() AT TIME ZONE 'Asia/Riyadh','YYYY-MM-DD'));
 IF NULLIF(btrim(snapshot->>'client_name'),'') IS NULL OR NULLIF(btrim(snapshot->>'client_phone'),'') IS NULL THEN RAISE EXCEPTION 'Client name and phone are required'; END IF;
 INSERT INTO alkhoyool_inventory_documents(unit_id,transaction_id,kind,language,snapshot,template_json)
 VALUES(p_unit,tx.id,'reservation','ar',snapshot,template) RETURNING id INTO doc_id;
 INSERT INTO alkhoyool_inventory_events(unit_id,transaction_id,action,before_status,after_status,actor_id)
 VALUES(p_unit,tx.id,'generate_reservation_document',response->>'status',response->>'status',actor);
 RETURN jsonb_build_object('transaction_id',tx.id,'document_id',doc_id);
END $f$;

CREATE FUNCTION public.alkhoyool_generate_reservation(p_request uuid,p_unit uuid,p_payload jsonb,p_template jsonb)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $f$
 SELECT alkhoyool_private.reservation_document(p_request,p_unit,p_payload,p_template)
$f$;
REVOKE ALL ON FUNCTION public.alkhoyool_generate_reservation(uuid,uuid,jsonb,jsonb),alkhoyool_private.reservation_document(uuid,uuid,jsonb,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.alkhoyool_generate_reservation(uuid,uuid,jsonb,jsonb),alkhoyool_private.reservation_document(uuid,uuid,jsonb,jsonb) TO authenticated;

CREATE FUNCTION alkhoyool_private.inventory_document_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $f$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Generated documents must be preserved'; END IF;
 IF ROW(NEW.id,NEW.unit_id,NEW.transaction_id,NEW.kind,NEW.language,NEW.snapshot,NEW.template_json,NEW.created_at) IS DISTINCT FROM ROW(OLD.id,OLD.unit_id,OLD.transaction_id,OLD.kind,OLD.language,OLD.snapshot,OLD.template_json,OLD.created_at)
   OR (OLD.file_id IS NOT NULL AND NEW.file_id IS DISTINCT FROM OLD.file_id) THEN RAISE EXCEPTION 'Generated document is immutable'; END IF;
 RETURN NEW;
END $f$;
REVOKE ALL ON FUNCTION alkhoyool_private.inventory_document_guard() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER alkhoyool_inventory_document_guard BEFORE UPDATE OR DELETE ON public.alkhoyool_inventory_documents FOR EACH ROW EXECUTE FUNCTION alkhoyool_private.inventory_document_guard();

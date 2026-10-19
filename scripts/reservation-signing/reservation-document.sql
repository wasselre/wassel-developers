-- reservation_document: the form, fee, duration and bank details come from the
-- current Sales settings version; the browser sends only the client's ID
-- number, phone and email (legacy bank keys are accepted and ignored).
CREATE OR REPLACE FUNCTION alkhoyool_private.reservation_document(p_request uuid, p_unit uuid, p_payload jsonb, p_template jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'alkhoyool_private'
AS $function$
DECLARE actor uuid; u public.records%ROWTYPE; c public.records%ROWTYPE; tx public.records%ROWTYPE;
 project_data jsonb; parcels jsonb; parcel_data jsonb; unit_price numeric; extra jsonb; snapshot jsonb; template jsonb; response jsonb;
 prior public.alkhoyool_inventory_documents%ROWTYPE; doc_id uuid; fingerprint text; form public.alk_reservation_form_versions; terms jsonb;
 rm uuid; um uuid; cm uuid; deadline timestamptz; start_date date; days integer; fee numeric; project uuid;
BEGIN
 IF NOT (alkhoyool_private.is_foundation_administrator() OR alkhoyool_private.has('sales','reservations.manage') OR alkhoyool_private.inventory_own_client(alkhoyool_private.inventory_id(p_payload->'client_id'))) THEN RAISE EXCEPTION 'Approved administrator access required' USING ERRCODE='42501'; END IF;
 SELECT id INTO STRICT actor FROM users WHERE auth_uid=auth.uid() AND is_active;
 IF p_request IS NULL OR p_unit IS NULL OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Choose a unit and reservation details'; END IF;
 -- The browser's template is no longer used; the request is identified by the unit and payload.
 fingerprint:=md5(p_unit::text||p_payload::text);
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
 project:=alkhoyool_private.inventory_id(u.data->'project_id');
 SELECT data INTO STRICT project_data FROM records WHERE id=project AND model_id=(SELECT id FROM models WHERE name='all_projects');
 extra:=COALESCE(p_payload->'document_fields','{}');
 IF jsonb_typeof(extra) IS DISTINCT FROM 'object' OR EXISTS(SELECT 1 FROM jsonb_each(extra) e WHERE e.key NOT IN ('client_id_number','client_email','client_phone','plan_number','parcel_number','bank_name','bank_account_name','bank_iban') OR jsonb_typeof(e.value)<>'string' OR length(e.value#>>'{}')>250) THEN RAISE EXCEPTION 'Invalid document field'; END IF;
 -- Agents may edit only the client's details on the document.
 extra:=jsonb_strip_nulls(jsonb_build_object('client_id_number',extra->'client_id_number','client_email',extra->'client_email','client_phone',extra->'client_phone'));
 IF NULLIF(btrim(extra->>'client_id_number'),'') IS NULL THEN RAISE EXCEPTION 'Enter the client identity number'; END IF;
 form:=alkhoyool_private.reservation_form();
 IF form.id IS NULL THEN RAISE EXCEPTION 'Set up the reservation form in Sales settings first'; END IF;
 -- Date and price are authoritative; reject stale previews before creating anything.
 start_date:=(now() AT TIME ZONE 'Asia/Riyadh')::date;
 unit_price:=(u.data->>'total_price')::numeric;
 IF unit_price IS NULL OR unit_price<=0 THEN RAISE EXCEPTION 'The selected unit needs a valid inventory price'; END IF;
 IF (p_payload->>'agreed_price')::numeric IS DISTINCT FROM unit_price THEN RAISE EXCEPTION 'Unit price changed; refresh the selected unit'; END IF;
 fee:=(alkhoyool_private.reservation_terms_for(form.form,project)->>'fee')::numeric;
 days:=(alkhoyool_private.reservation_terms_for(form.form,project)->>'days')::integer;
 IF fee IS NULL OR fee<0 OR fee>unit_price OR days IS NULL OR days<1 OR days>90 THEN RAISE EXCEPTION 'The reservation fee or duration in Sales settings is not valid for this unit'; END IF;
 p_payload:=(p_payload-'template_id')||jsonb_build_object('agreed_price',unit_price,'reservation_date',start_date,'reservation_amount',fee,'reservation_days',days);
 parcels:=CASE WHEN jsonb_typeof(project_data->'project_parcels')='array' THEN project_data->'project_parcels' ELSE '[]'::jsonb END;
 SELECT value INTO parcel_data FROM jsonb_array_elements(parcels)
 WHERE (NULLIF(u.data->>'parcel_reference','') IS NOT NULL AND value->>'parcel_reference'=u.data->>'parcel_reference') OR jsonb_array_length(parcels)=1
 ORDER BY (value->>'parcel_reference'=u.data->>'parcel_reference') DESC NULLS LAST LIMIT 1;
 deadline:=((start_date+days)::timestamp AT TIME ZONE 'Asia/Riyadh');
 IF deadline<=now() THEN RAISE EXCEPTION 'Reservation expiry must be in the future'; END IF;
 response:=alkhoyool_private.inventory_action('draft_reservation',p_unit,NULL,p_payload||jsonb_build_object('expires_at',deadline));
 SELECT * INTO STRICT tx FROM records WHERE id=(response->>'transaction_id')::uuid;
 template:=jsonb_build_object('type','doc','attrs',jsonb_build_object('reservationForm','alkhoyool-photo-v1','reservationLayout','v3','formVersion',form.version),'content','[]'::jsonb);
 snapshot:=tx.data||extra||jsonb_build_object(
   'transaction_id',tx.id,'reservation_number',to_char(now() AT TIME ZONE 'Asia/Riyadh','YYYY-MM-DD')||'-'||upper(left(replace(tx.id::text,'-',''),8)),
   'generation_request_id',p_request,'generation_fingerprint',fingerprint,'generated_by',actor,
   'reservation_date',start_date,'reservation_days',days,'reservation_amount',fee,
   'client_name',COALESCE(c.data->>'client_name',c.data->>'name',c.data->>'name_ar',c.data->>'name_en'),
   'client_phone',CASE WHEN extra ? 'client_phone' THEN btrim(extra->>'client_phone') ELSE COALESCE(NULLIF(c.data->>'client_phone',''),NULLIF(c.data->>'phone_number',''),NULLIF(c.data->>'phone',''),NULLIF(c.data->>'mobile','')) END,
   'client_email',CASE WHEN extra ? 'client_email' THEN btrim(extra->>'client_email') ELSE COALESCE(NULLIF(c.data->>'client_email',''),NULLIF(c.data->>'email','')) END,
   'client_id_number',btrim(extra->>'client_id_number'),
   'plan_number',COALESCE(u.data->>'plan_number',parcel_data->>'plan_number'),
   'parcel_number',COALESCE(u.data->>'parcel_number',parcel_data->>'parcel_number'),
   'project_name',project_data->>'project_name','unit_number',u.data->>'unit_number','unit_model',u.data->>'unit_model','unit_area',u.data->'unit_area','unit_type',u.data->>'unit_type',
   'unit_type_labels',(SELECT option FROM models m CROSS JOIN LATERAL jsonb_array_elements(m.schema->'sections') s CROSS JOIN LATERAL jsonb_array_elements(s->'fields') field CROSS JOIN LATERAL jsonb_array_elements(field->'options') option WHERE m.id=um AND field->>'name'='unit_type' AND option->>'value'=u.data->>'unit_type' LIMIT 1),
   'sales_rep',(SELECT COALESCE(name_ar,name_en) FROM users WHERE id=alkhoyool_private.inventory_id(tx.data->'sales_rep')),
   'sales_rep_ar',(SELECT name_ar FROM users WHERE id=alkhoyool_private.inventory_id(tx.data->'sales_rep')),
   'bank_name',form.form->'bank'->>'name','bank_account_name',form.form->'bank'->>'account_name','bank_iban',form.form->'bank'->>'iban',
   'form',jsonb_build_object('version',form.version,'title',form.form->>'title','terms',form.form->'terms'),
   'today',to_char(now() AT TIME ZONE 'Asia/Riyadh','YYYY-MM-DD'));
 IF NULLIF(btrim(snapshot->>'client_name'),'') IS NULL OR NULLIF(btrim(snapshot->>'client_phone'),'') IS NULL THEN RAISE EXCEPTION 'Client name and phone are required'; END IF;
 INSERT INTO alkhoyool_inventory_documents(unit_id,transaction_id,kind,language,snapshot,template_json)
 VALUES(p_unit,tx.id,'reservation','ar',snapshot,template) RETURNING id INTO doc_id;
 INSERT INTO alkhoyool_inventory_events(unit_id,transaction_id,action,before_status,after_status,actor_id)
 VALUES(p_unit,tx.id,'generate_reservation_document',response->>'status',response->>'status',actor);
 -- The fingerprint of the frozen document, which every signature records.
 PERFORM set_config('alkhoyool.inventory_action','on',true);
 UPDATE records SET data=data||jsonb_build_object('document_hash',alkhoyool_private.reservation_hash(template,snapshot),'form_version',form.version),updated_at=now(),version=version+1 WHERE id=tx.id;
 PERFORM set_config('alkhoyool.inventory_action','off',true);
 RETURN jsonb_build_object('transaction_id',tx.id,'document_id',doc_id);
END $function$;

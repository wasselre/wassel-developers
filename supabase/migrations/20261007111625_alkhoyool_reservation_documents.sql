-- Forward migration: generate a reservation document BEFORE manual confirmation.
-- No live application here. Existing grants, unit locks, discount/confirmation
-- checks and immutable historical PDFs are preserved.
BEGIN;
CREATE OR REPLACE FUNCTION alkhoyool_private.inventory_action(p_action text,p_unit uuid DEFAULT NULL,p_transaction uuid DEFAULT NULL,p_payload jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,alkhoyool_private AS $f$
<<inventory_operation>>
DECLARE u public.records%ROWTYPE; tx public.records%ROWTYPE; r record; actor uuid;
  um uuid; pm uuid; om uuid; rm uuid; cm uuid; fm uuid; project uuid; client uuid;
  new_tx_id uuid; mid uuid; status text; before_status text; d jsonb; price numeric; lim numeric; discount numeric;
  snapshot jsonb; template jsonb; template_model uuid; deadline timestamptz; kind text;
BEGIN
 IF NOT alkhoyool_private.is_foundation_administrator() THEN RAISE EXCEPTION 'Approved administrator access required' USING ERRCODE='42501'; END IF;
 SELECT id INTO actor FROM public.users WHERE auth_uid=auth.uid() AND is_active;
 SELECT id INTO um FROM public.models WHERE name='units';
 SELECT id INTO pm FROM public.models WHERE name='all_projects';
 SELECT id INTO om FROM public.models WHERE name='offer_prices';
 SELECT id INTO rm FROM public.models WHERE name='reservations';
 SELECT id INTO cm FROM public.models WHERE name='clients';
 SELECT id INTO fm FROM public.models WHERE name='followups';
 PERFORM set_config('alkhoyool.inventory_action','on',true);
 IF p_action='settings' THEN
   UPDATE public.alkhoyool_inventory_settings SET discount_limit=(p_payload->>'discount_limit')::numeric WHERE id;
   PERFORM set_config('alkhoyool.inventory_action','off',true);
   RETURN jsonb_build_object('discount_limit',(SELECT discount_limit FROM public.alkhoyool_inventory_settings WHERE id));
 END IF;
 IF p_action='refresh' THEN
   -- Stable lock order. Expiry needs no worker/cron and is also enforced before every write.
   PERFORM id FROM public.records WHERE model_id=um ORDER BY id FOR UPDATE;
   FOR r IN SELECT id FROM public.records WHERE model_id=um ORDER BY id LOOP
     PERFORM alkhoyool_private.inventory_action('expire',r.id);
   END LOOP;
   PERFORM set_config('alkhoyool.inventory_action','off',true);
   RETURN '{}'::jsonb;
 END IF;
 SELECT * INTO STRICT u FROM public.records WHERE id=p_unit AND model_id=um FOR UPDATE;
 before_status:=u.data->>'unit_status';
 project:=alkhoyool_private.inventory_id(u.data->'project_id');
 IF NOT EXISTS(SELECT 1 FROM public.records WHERE id=project AND model_id=pm) THEN RAISE EXCEPTION 'Unit must link to a project master'; END IF;
 FOR r IN SELECT * FROM public.records WHERE model_id IN (om,rm) AND alkhoyool_private.inventory_id(data->'unit_id')=p_unit
   AND ((model_id=om AND data->>'offer_status' IN ('sent','accepted','signed') AND (data->>'valid_until')::timestamptz<=now())
     OR (model_id=rm AND data->>'reservation_status'='confirmed' AND (data->>'expires_at')::timestamptz<=now())) ORDER BY id FOR UPDATE
 LOOP
   UPDATE public.records SET data=data||jsonb_build_object(CASE WHEN r.model_id=om THEN 'offer_status' ELSE 'reservation_status' END,'expired'),updated_at=now(),version=version+1 WHERE records.id=r.id;
   INSERT INTO public.alkhoyool_inventory_events(unit_id,transaction_id,action,actor_id,before_status,after_status) VALUES(p_unit,r.id,'expired',actor,before_status,alkhoyool_private.inventory_reconcile(p_unit));
 END LOOP;
 status:=alkhoyool_private.inventory_reconcile(p_unit);
 SELECT * INTO u FROM public.records WHERE id=p_unit;
 IF p_action='expire' THEN PERFORM set_config('alkhoyool.inventory_action','off',true); RETURN jsonb_build_object('unit',to_jsonb(u)); END IF;
 IF p_transaction IS NOT NULL THEN
   SELECT * INTO STRICT tx FROM public.records WHERE records.id=p_transaction AND model_id IN (om,rm) FOR UPDATE;
   IF alkhoyool_private.inventory_id(tx.data->'unit_id') IS DISTINCT FROM p_unit THEN RAISE EXCEPTION 'Transaction belongs to another unit'; END IF;
 END IF;
 IF p_action IN ('draft_offer','draft_reservation') THEN
   IF status NOT IN ('available','under_offer') THEN RAISE EXCEPTION 'Unit is not open for sale'; END IF;
   mid:=CASE WHEN p_action='draft_offer' THEN om ELSE rm END;
   IF p_transaction IS NOT NULL AND (tx.model_id<>mid OR COALESCE(tx.data->>'offer_status',tx.data->>'reservation_status')<>'draft') THEN RAISE EXCEPTION 'Only drafts can be edited'; END IF;
   IF p_transaction IS NOT NULL AND (p_payload->>'expected_version')::integer IS DISTINCT FROM tx.version THEN RAISE EXCEPTION 'Draft changed; refresh and reopen it before editing' USING ERRCODE='40001'; END IF;
   IF p_transaction IS NOT NULL AND EXISTS(SELECT 1 FROM public.alkhoyool_inventory_documents WHERE transaction_id=p_transaction) THEN RAISE EXCEPTION 'Generated reservation is immutable; cancel it and create a new reservation'; END IF;
   client:=alkhoyool_private.inventory_id(p_payload->'client_id');
   IF NOT EXISTS(SELECT 1 FROM public.records WHERE records.id=client AND model_id=cm) THEN RAISE EXCEPTION 'Choose an existing client'; END IF;
   price:=(p_payload->>CASE WHEN mid=om THEN 'offer_amount' ELSE 'agreed_price' END)::numeric;
   IF price IS NULL OR price<=0 THEN RAISE EXCEPTION 'A positive agreed/offered price is required'; END IF;
   deadline:=(p_payload->>CASE WHEN mid=om THEN 'valid_until' ELSE 'expires_at' END)::timestamptz;
   IF deadline IS NULL OR deadline<=now() THEN RAISE EXCEPTION 'Expiry must be in the future'; END IF;
   IF NULLIF(p_payload->>'sales_rep','') IS NULL OR NOT EXISTS(SELECT 1 FROM public.users WHERE id=(p_payload->>'sales_rep')::uuid AND is_active) THEN RAISE EXCEPTION 'Choose an active sales representative'; END IF;
   d:=jsonb_build_object('unit_id',p_unit,'client_id',client,'project_master_id',project,'project_id',project,'sales_rep',p_payload->>'sales_rep','notes',COALESCE(p_payload->>'notes',''),'terms',COALESCE(p_payload->>'terms',''),'document_template_id',NULLIF(p_payload->>'template_id',''));
   IF mid=om THEN
     d:=d||jsonb_build_object('offer_status','draft','offer_amount',price,'offer_date',COALESCE(p_payload->>'offer_date',now()::text),'valid_until',deadline);
   ELSE
     IF COALESCE((p_payload->>'reservation_amount')::numeric,-1)<0 OR (p_payload->>'reservation_amount')::numeric>price THEN RAISE EXCEPTION 'Invalid reservation amount'; END IF;
     IF COALESCE(p_payload->>'payment_status','pending') NOT IN ('pending','paid','cheque_received') THEN RAISE EXCEPTION 'Invalid payment status'; END IF;
     d:=d||jsonb_build_object('reservation_status','draft','agreed_price',price,'reservation_amount',(p_payload->>'reservation_amount')::numeric,'payment_status',COALESCE(p_payload->>'payment_status','pending'),'reservation_date',COALESCE(p_payload->>'reservation_date',now()::text),'expires_at',deadline);
     IF NULLIF(p_payload->>'offer_id','') IS NOT NULL THEN
       IF NOT EXISTS(SELECT 1 FROM public.records WHERE records.id=(p_payload->>'offer_id')::uuid AND model_id=om AND alkhoyool_private.inventory_id(data->'unit_id')=p_unit AND alkhoyool_private.inventory_id(data->'client_id')=client AND data->>'offer_status' IN ('sent','accepted','signed') AND (data->>'valid_until')::timestamptz>now()) THEN RAISE EXCEPTION 'Linked offer must be active for this client and unit'; END IF;
       d:=d||jsonb_build_object('offer_id',p_payload->>'offer_id');
     END IF;
   END IF;
   new_tx_id:=COALESCE(p_transaction,gen_random_uuid());
   PERFORM alkhoyool_private.record_save(mid,new_tx_id,d,actor,CASE WHEN p_transaction IS NOT NULL THEN tx.version ELSE NULL END);
   IF NOT EXISTS(SELECT 1 FROM public.records WHERE id=new_tx_id AND model_id=mid AND data @> d) THEN RAISE EXCEPTION 'Record save was blocked; refresh before retrying'; END IF;
 ELSIF p_action IN ('issue_offer','approve_offer','accept_offer','reject_offer') THEN
   IF tx.id IS NULL OR tx.model_id<>om THEN RAISE EXCEPTION 'Choose a price offer'; END IF;
   IF p_action IN ('issue_offer','approve_offer') THEN
     IF status NOT IN ('available','under_offer') THEN RAISE EXCEPTION 'Unit is not open for sale'; END IF;
     IF (tx.data->>'valid_until')::timestamptz<=now() THEN RAISE EXCEPTION 'Offer has expired'; END IF;
     IF tx.data->>'offer_status' NOT IN ('draft','pending_approval') THEN RAISE EXCEPTION 'Offer is already issued or closed'; END IF;
     IF p_action='approve_offer' AND tx.data->>'offer_status'<>'pending_approval' THEN RAISE EXCEPTION 'Offer is not awaiting approval'; END IF;
     price:=(u.data->>'total_price')::numeric;
     IF price IS NULL OR price<=0 THEN RAISE EXCEPTION 'Set a positive unit list price before issuing'; END IF;
     discount:=greatest(0,(price-(tx.data->>'offer_amount')::numeric)/price*100);
     SELECT discount_limit INTO lim FROM public.alkhoyool_inventory_settings WHERE id;
     d:=tx.data||jsonb_build_object('list_price_at_issue',price,'discount_percent',discount);
     IF discount>lim AND p_action<>'approve_offer' THEN d:=d||'{"offer_status":"pending_approval"}';
     ELSE d:=d||jsonb_build_object('offer_status','sent','issued_at',now(),'approved_by',CASE WHEN p_action='approve_offer' THEN actor ELSE NULL END); kind:='offer'; END IF;
   ELSE
     IF tx.data->>'offer_status' NOT IN ('sent','accepted','signed','pending_approval','draft') THEN RAISE EXCEPTION 'Offer is closed'; END IF;
     IF p_action='accept_offer' AND tx.data->>'offer_status' NOT IN ('sent','signed') THEN RAISE EXCEPTION 'Only an issued offer can be accepted'; END IF;
     d:=tx.data||jsonb_build_object('offer_status',CASE WHEN p_action='accept_offer' THEN 'accepted' ELSE 'rejected' END);
   END IF;
   new_tx_id:=tx.id; UPDATE public.records SET data=d,updated_at=now(),version=version+1 WHERE records.id=new_tx_id;
 ELSIF p_action IN ('confirm_reservation','cancel_reservation') THEN
   IF tx.id IS NULL OR tx.model_id<>rm THEN RAISE EXCEPTION 'Choose a reservation'; END IF;
   IF p_action='confirm_reservation' THEN
     IF tx.data->>'reservation_status'<>'draft' THEN RAISE EXCEPTION 'Only a draft can be confirmed'; END IF;
     IF status NOT IN ('available','under_offer') THEN RAISE EXCEPTION 'Unit is not open for sale'; END IF;
     IF (tx.data->>'expires_at')::timestamptz<=now() THEN RAISE EXCEPTION 'Reservation has expired'; END IF;
     IF tx.data->>'offer_id' IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.records offer WHERE offer.id=alkhoyool_private.inventory_id(tx.data->'offer_id') AND offer.model_id=om AND alkhoyool_private.inventory_id(offer.data->'unit_id')=p_unit AND alkhoyool_private.inventory_id(offer.data->'client_id')=alkhoyool_private.inventory_id(tx.data->'client_id') AND offer.data->>'offer_status' IN ('sent','accepted','signed') AND (offer.data->>'valid_until')::timestamptz>now()) THEN RAISE EXCEPTION 'Linked offer is no longer active'; END IF;
     price:=(u.data->>'total_price')::numeric;
     SELECT discount_limit INTO lim FROM public.alkhoyool_inventory_settings WHERE id;
     IF price IS NULL OR price<=0 THEN RAISE EXCEPTION 'Set a positive unit list price before confirming'; END IF;
     IF greatest(0,(price-(tx.data->>'agreed_price')::numeric)/price*100)>lim AND NOT EXISTS(SELECT 1 FROM public.records offer WHERE offer.id=alkhoyool_private.inventory_id(tx.data->'offer_id') AND offer.data->>'approved_by' IS NOT NULL AND (offer.data->>'offer_amount')::numeric=(tx.data->>'agreed_price')::numeric) THEN RAISE EXCEPTION 'Discounted reservation requires a matching approved price offer'; END IF;
     d:=tx.data||jsonb_build_object('reservation_status','confirmed','confirmed_at',now()); kind:='reservation';
   ELSE
     IF tx.data->>'reservation_status' NOT IN ('draft','confirmed') THEN RAISE EXCEPTION 'Reservation is closed'; END IF;
     d:=tx.data||'{"reservation_status":"cancelled"}';
   END IF;
   new_tx_id:=tx.id; UPDATE public.records SET data=d,updated_at=now(),version=version+1 WHERE records.id=new_tx_id;
 ELSIF p_action='sell' THEN
   IF status<>'reserved' OR tx.id IS NULL OR tx.model_id<>rm OR tx.data->>'reservation_status'<>'confirmed' THEN RAISE EXCEPTION 'A confirmed reservation is required to record the sale'; END IF;
   new_tx_id:=tx.id; UPDATE public.records SET data=data||jsonb_build_object('reservation_status','sold','sold_at',now()),updated_at=now(),version=version+1 WHERE records.id=new_tx_id;
   UPDATE public.records SET data=data||'{"unit_status":"sold"}',updated_at=now(),version=version+1 WHERE records.id=p_unit;
 ELSIF p_action IN ('block','unblock') THEN
   IF (p_action='block' AND status NOT IN ('available','under_offer')) OR (p_action='unblock' AND status<>'blocked') THEN RAISE EXCEPTION 'Invalid management hold transition'; END IF;
   IF NULLIF(btrim(p_payload->>'notes'),'') IS NULL THEN RAISE EXCEPTION 'A management reason is required'; END IF;
   UPDATE public.records SET data=data||jsonb_build_object('management_hold',p_action='block','unit_status','available'),updated_at=now(),version=version+1 WHERE records.id=p_unit;
 ELSE RAISE EXCEPTION 'Unknown inventory action';
 END IF;
 status:=alkhoyool_private.inventory_reconcile(p_unit);
 INSERT INTO public.alkhoyool_inventory_events(unit_id,transaction_id,action,before_status,after_status,actor_id,details)
 VALUES(p_unit,new_tx_id,p_action,before_status,status,actor,jsonb_build_object('notes',p_payload->>'notes'));
 IF kind IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.alkhoyool_inventory_documents WHERE transaction_id=new_tx_id AND alkhoyool_inventory_documents.kind=inventory_operation.kind) THEN
   SELECT data INTO d FROM public.records WHERE records.id=new_tx_id;
   snapshot:=d||jsonb_build_object('transaction_id',new_tx_id,'unit_number',u.data->>'unit_number','unit_type',u.data->>'unit_type','unit_area',u.data->'unit_area','total_price',u.data->'total_price','payment_plans',u.data->'payment_plans','project_name',(SELECT data->>'project_name' FROM public.records WHERE records.id=project),'client_name',(SELECT COALESCE(data->>'client_name',data->>'name',data->>'name_en') FROM public.records WHERE records.id=alkhoyool_private.inventory_id(d->'client_id')),'sales_rep',(SELECT COALESCE(name_ar,name_en) FROM public.users WHERE users.id=alkhoyool_private.inventory_id(d->'sales_rep')),'today',to_char(now() AT TIME ZONE 'Asia/Riyadh','YYYY-MM-DD'));
   snapshot:=snapshot||jsonb_build_object('client_phone',(SELECT COALESCE(data->>'client_phone',data->>'phone',data->>'mobile') FROM public.records WHERE records.id=alkhoyool_private.inventory_id(d->'client_id')),
     'sales_rep_ar',(SELECT name_ar FROM public.users WHERE users.id=alkhoyool_private.inventory_id(d->'sales_rep')),'sales_rep_en',(SELECT name_en FROM public.users WHERE users.id=alkhoyool_private.inventory_id(d->'sales_rep')),
     'unit_type_labels',(SELECT option FROM public.models model CROSS JOIN LATERAL jsonb_array_elements(model.schema->'sections') section CROSS JOIN LATERAL jsonb_array_elements(section->'fields') field CROSS JOIN LATERAL jsonb_array_elements(field->'options') option WHERE model.id=um AND field->>'name'='unit_type' AND option->>'value'=u.data->>'unit_type' LIMIT 1));
   IF NULLIF(COALESCE(p_payload->>'template_id',d->>'document_template_id'),'') IS NOT NULL THEN
     SELECT wd.content_json INTO STRICT template FROM public.document_templates dt JOIN public.wassel_documents wd ON wd.file_id=dt.file_id WHERE dt.id=COALESCE(NULLIF(p_payload->>'template_id',''),d->>'document_template_id')::uuid AND dt.is_active AND dt.model_id=CASE WHEN kind='offer' THEN om ELSE rm END;
   ELSE
     template:=p_payload->'template_json';
   END IF;
   IF template->>'type' IS DISTINCT FROM 'doc' OR jsonb_typeof(template->'content') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'A document template snapshot is required to issue'; END IF;
   INSERT INTO public.alkhoyool_inventory_documents(unit_id,transaction_id,kind,language,snapshot,template_json)
     VALUES(p_unit,new_tx_id,kind,CASE WHEN p_payload->>'language'='en' THEN 'en' ELSE 'ar' END,snapshot,template);
   -- Local follow-up record, no workflow execution or external send.
   IF fm IS NOT NULL THEN
     PERFORM alkhoyool_private.record_save(fm,gen_random_uuid(),jsonb_build_object('client_id',d->'client_id','followup_type',jsonb_build_array(CASE WHEN kind='offer' THEN 'offer_follow_up' ELSE 'reservation_payment_follow_up' END),'followup_status','open','scheduled_datetime',now()+interval '1 day','sales_rep',d->'sales_rep','inventory_transaction_id',new_tx_id),actor,NULL);
   END IF;
 END IF;
 PERFORM set_config('alkhoyool.inventory_action','off',true);
 RETURN jsonb_build_object('transaction_id',new_tx_id,'status',status);
END $f$;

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

COMMIT;

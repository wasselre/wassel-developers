-- Local migration candidate. Do not apply without explicit release authorization.
-- Existing records remain authoritative; no source-company history/data is imported.
CREATE TABLE public.alkhoyool_inventory_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  discount_limit numeric NOT NULL DEFAULT 0 CHECK (discount_limit BETWEEN 0 AND 100)
);
INSERT INTO public.alkhoyool_inventory_settings(id) VALUES(true);
CREATE TABLE public.alkhoyool_inventory_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), unit_id uuid NOT NULL REFERENCES public.records(id),
  transaction_id uuid REFERENCES public.records(id), action text NOT NULL,
  before_status text, after_status text, actor_id uuid REFERENCES public.users(id),
  details jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON public.alkhoyool_inventory_events(unit_id, created_at DESC);
CREATE TABLE public.alkhoyool_inventory_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), unit_id uuid NOT NULL REFERENCES public.records(id),
  transaction_id uuid NOT NULL REFERENCES public.records(id), kind text NOT NULL CHECK(kind IN ('offer','reservation')),
  language text NOT NULL CHECK(language IN ('ar','en')), snapshot jsonb NOT NULL,
  template_json jsonb, file_id uuid REFERENCES public.files(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(transaction_id,kind)
);
DO $security$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['alkhoyool_inventory_settings','alkhoyool_inventory_events','alkhoyool_inventory_documents'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('CREATE POLICY inventory_admin_read ON public.%I FOR SELECT TO authenticated USING ((SELECT alkhoyool_private.is_foundation_administrator()))',t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated',t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated',t);
  END LOOP;
END $security$;

CREATE FUNCTION alkhoyool_private.inventory_id(v jsonb) RETURNS uuid
LANGUAGE sql IMMUTABLE SET search_path='' AS $f$
  SELECT NULLIF(CASE WHEN jsonb_typeof(v)='array' THEN v->>0 ELSE v#>>'{}' END,'')::uuid
$f$;
CREATE FUNCTION alkhoyool_private.inventory_reconcile(p_unit uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,alkhoyool_private AS $f$
DECLARE d jsonb; s text; offers uuid; reservations uuid;
BEGIN
  SELECT data INTO d FROM public.records WHERE id=p_unit FOR UPDATE;
  SELECT id INTO offers FROM public.models WHERE name='offer_prices';
  SELECT id INTO reservations FROM public.models WHERE name='reservations';
  s := CASE
    WHEN d->>'unit_status'='sold' THEN 'sold'
    WHEN d->>'management_hold'='true' OR d->>'unit_status'='blocked' THEN 'blocked'
    WHEN EXISTS(SELECT 1 FROM public.records WHERE model_id=reservations AND alkhoyool_private.inventory_id(data->'unit_id')=p_unit AND data->>'reservation_status'='confirmed') THEN 'reserved'
    -- Retain pre-existing holds whose transaction has not been reconciled by this workflow.
    WHEN d->>'unit_status'='reserved' AND NOT EXISTS(SELECT 1 FROM public.records WHERE model_id=reservations AND alkhoyool_private.inventory_id(data->'unit_id')=p_unit AND data ? 'reservation_status') THEN 'reserved'
    WHEN EXISTS(SELECT 1 FROM public.records WHERE model_id=offers AND alkhoyool_private.inventory_id(data->'unit_id')=p_unit AND data->>'offer_status' IN ('sent','accepted','signed') AND (data->>'valid_until')::timestamptz>now()) THEN 'under_offer'
    ELSE 'available' END;
  UPDATE public.records SET data=jsonb_set(data,'{unit_status}',to_jsonb(s)),updated_at=now(),version=version+1
    WHERE id=p_unit AND data->>'unit_status' IS DISTINCT FROM s;
  RETURN s;
END $f$;

-- Use a unique index as the final concurrency guarantee, including direct SQL writers.
DO $index$
DECLARE mid uuid;
BEGIN
 SELECT id INTO STRICT mid FROM public.models WHERE name='reservations';
 EXECUTE format('CREATE UNIQUE INDEX alkhoyool_one_confirmed_reservation ON public.records (alkhoyool_private.inventory_id(data->''unit_id'')) WHERE model_id=%L::uuid AND data->>''reservation_status''=''confirmed''',mid);
END $index$;

CREATE FUNCTION alkhoyool_private.inventory_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $f$
DECLARE n text; d jsonb;
BEGIN
 IF TG_OP='UPDATE' AND NEW.model_id IS DISTINCT FROM OLD.model_id THEN RAISE EXCEPTION 'Records cannot change model' USING ERRCODE='42501'; END IF;
 SELECT name INTO n FROM public.models WHERE id=CASE WHEN TG_OP='DELETE' THEN OLD.model_id ELSE NEW.model_id END;
 IF current_setting('alkhoyool.inventory_action',true)='on' THEN
   IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
 END IF;
 IF n IN ('offer_prices','reservations') THEN
   RAISE EXCEPTION 'Use the inventory transaction workflow' USING ERRCODE='42501';
 END IF;
 IF n='units' THEN
   IF TG_OP='DELETE' AND EXISTS(SELECT 1 FROM public.alkhoyool_inventory_events WHERE unit_id=OLD.id) THEN
     RAISE EXCEPTION 'Units with commercial history cannot be deleted';
   END IF;
   IF TG_OP='UPDATE' AND (NEW.data->'unit_status' IS DISTINCT FROM OLD.data->'unit_status' OR NEW.data->'management_hold' IS DISTINCT FROM OLD.data->'management_hold') THEN
     RAISE EXCEPTION 'Use the inventory commercial actions' USING ERRCODE='42501';
   END IF;
   IF TG_OP='INSERT' THEN
     IF COALESCE(NEW.data->>'unit_status','available') NOT IN ('available','under_construction') THEN
       RAISE EXCEPTION 'New units must be available; use commercial actions afterwards';
     END IF;
     IF NEW.data->>'unit_status'='under_construction' THEN NEW.data:=NEW.data||'{"construction_status":"under_construction"}'; END IF;
     NEW.data:=NEW.data||'{"unit_status":"available"}';
   END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $f$;
CREATE TRIGGER zz_alkhoyool_inventory_guard BEFORE INSERT OR UPDATE OR DELETE ON public.records
FOR EACH ROW EXECUTE FUNCTION alkhoyool_private.inventory_guard();

CREATE FUNCTION alkhoyool_private.inventory_action(p_action text,p_unit uuid DEFAULT NULL,p_transaction uuid DEFAULT NULL,p_payload jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,alkhoyool_private AS $f$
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
 IF kind IS NOT NULL THEN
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

CREATE FUNCTION public.alkhoyool_inventory_action(p_action text,p_unit uuid DEFAULT NULL,p_transaction uuid DEFAULT NULL,p_payload jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $f$
 SELECT alkhoyool_private.inventory_action(p_action,p_unit,p_transaction,p_payload)
$f$;
CREATE FUNCTION public.alkhoyool_inventory_snapshot() RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $f$
BEGIN
 IF NOT alkhoyool_private.is_foundation_administrator() THEN RAISE EXCEPTION 'Approved administrator access required' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('records',(SELECT COALESCE(jsonb_agg(to_jsonb(r)),'[]') FROM public.records r JOIN public.models m ON m.id=r.model_id WHERE m.name IN ('all_projects','units','offer_prices','reservations','clients','our_projects','followups')),
 'events',(SELECT COALESCE(jsonb_agg(to_jsonb(e) ORDER BY created_at DESC),'[]') FROM public.alkhoyool_inventory_events e),
 'documents',(SELECT COALESCE(jsonb_agg(to_jsonb(d) ORDER BY created_at DESC),'[]') FROM public.alkhoyool_inventory_documents d),
 'discount_limit',(SELECT discount_limit FROM public.alkhoyool_inventory_settings WHERE id),'server_time',now());
END $f$;
CREATE FUNCTION alkhoyool_private.inventory_attach_document(p_document uuid,p_file uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,alkhoyool_private AS $f$
DECLARE d public.alkhoyool_inventory_documents%ROWTYPE;
BEGIN
 IF NOT alkhoyool_private.is_foundation_administrator() THEN RAISE EXCEPTION 'Approved administrator access required' USING ERRCODE='42501'; END IF;
 SELECT * INTO STRICT d FROM public.alkhoyool_inventory_documents WHERE id=p_document FOR UPDATE;
 IF d.file_id IS NOT NULL THEN
   IF d.file_id=p_file THEN RETURN; END IF;
   RAISE EXCEPTION 'Issued document is already preserved';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.files WHERE id=p_file AND mime_type='application/pdf' AND record_id=d.transaction_id AND uploaded_by_user_id=(SELECT id FROM public.users WHERE auth_uid=auth.uid())) THEN RAISE EXCEPTION 'PDF must belong to the transaction and caller'; END IF;
 UPDATE public.alkhoyool_inventory_documents SET file_id=p_file WHERE id=p_document;
END $f$;
CREATE FUNCTION public.alkhoyool_inventory_attach_document(p_document uuid,p_file uuid) RETURNS void
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $f$ SELECT alkhoyool_private.inventory_attach_document(p_document,p_file) $f$;
CREATE FUNCTION alkhoyool_private.inventory_file_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $f$
BEGIN
 IF EXISTS(SELECT 1 FROM public.alkhoyool_inventory_documents WHERE file_id=OLD.id) AND
   (TG_OP='DELETE' OR ROW(NEW.storage_bucket,NEW.storage_path,NEW.mime_type) IS DISTINCT FROM ROW(OLD.storage_bucket,OLD.storage_path,OLD.mime_type)) THEN
   RAISE EXCEPTION 'Issued inventory documents must be preserved';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $f$;
CREATE TRIGGER alkhoyool_inventory_file_guard BEFORE UPDATE OR DELETE ON public.files FOR EACH ROW EXECUTE FUNCTION alkhoyool_private.inventory_file_guard();
CREATE FUNCTION alkhoyool_private.inventory_storage_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $f$
BEGIN
 IF EXISTS(SELECT 1 FROM public.files file JOIN public.alkhoyool_inventory_documents doc ON doc.file_id=file.id WHERE file.storage_bucket=OLD.bucket_id AND file.storage_path=OLD.name) THEN
   RAISE EXCEPTION 'Issued inventory PDF objects cannot be replaced or deleted';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $f$;
CREATE TRIGGER alkhoyool_inventory_storage_guard BEFORE UPDATE OR DELETE ON storage.objects FOR EACH ROW EXECUTE FUNCTION alkhoyool_private.inventory_storage_guard();
REVOKE ALL ON FUNCTION alkhoyool_private.inventory_file_guard(),alkhoyool_private.inventory_storage_guard() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION alkhoyool_private.inventory_id(jsonb),alkhoyool_private.inventory_reconcile(uuid),alkhoyool_private.inventory_guard() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION alkhoyool_private.inventory_action(text,uuid,uuid,jsonb),alkhoyool_private.inventory_attach_document(uuid,uuid),public.alkhoyool_inventory_action(text,uuid,uuid,jsonb),public.alkhoyool_inventory_snapshot(),public.alkhoyool_inventory_attach_document(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION alkhoyool_private.inventory_action(text,uuid,uuid,jsonb),alkhoyool_private.inventory_attach_document(uuid,uuid),public.alkhoyool_inventory_action(text,uuid,uuid,jsonb),public.alkhoyool_inventory_snapshot(),public.alkhoyool_inventory_attach_document(uuid,uuid) TO authenticated;

-- A forward schema extension; existing project/portfolio links remain intact.
DO $schema$
DECLARE m record; section jsonb; fields jsonb;
BEGIN
 PERFORM set_config('alkhoyool.inventory_action','on',true);
 UPDATE public.records rec SET data=rec.data||'{"unit_status":"available","construction_status":"under_construction"}' FROM public.models mod WHERE rec.model_id=mod.id AND mod.name='units' AND rec.data->>'unit_status'='under_construction';
 -- Normalize transaction project references to their master, retaining legacy links for audit.
 UPDATE public.records tx SET data=tx.data||jsonb_build_object('legacy_portfolio_id',tx.data->'project_id','project_id',pointer.data->'project','project_master_id',pointer.data->'project')
 FROM public.records pointer,public.models pointer_model,public.models tx_model
 WHERE pointer.model_id=pointer_model.id AND pointer_model.name='our_projects' AND tx.model_id=tx_model.id AND tx_model.name IN ('offer_prices','reservations') AND alkhoyool_private.inventory_id(tx.data->'project_id')=pointer.id;
 FOR m IN SELECT * FROM public.models WHERE models.name IN ('all_projects','units','offer_prices','reservations') LOOP
   fields:='[]';
   IF m.name='all_projects' AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(m.schema->'sections') s CROSS JOIN LATERAL jsonb_array_elements(s->'fields') field WHERE field->>'name'='construction_progress') THEN
     fields:=jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'name','construction_progress','type','number','label_ar','تقدم الإنشاء (%)','label_en','Construction progress (%)'));
   ELSIF m.name='units' THEN
     fields:=jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'name','construction_status','type','text','label_ar','حالة الإنشاء','label_en','Construction status'));
   ELSIF m.name='reservations' THEN
     fields:=jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'name','reservation_status','type','text','label_ar','حالة الحجز','label_en','Reservation status'),jsonb_build_object('id',gen_random_uuid(),'name','agreed_price','type','currency','label_ar','سعر البيع المتفق عليه','label_en','Agreed sale price'),jsonb_build_object('id',gen_random_uuid(),'name','expires_at','type','datetime','label_ar','انتهاء الحجز','label_en','Reservation expiry'));
   END IF;
   IF m.name IN ('offer_prices','reservations') THEN
     fields:=fields||jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'name','terms','type','textarea','label_ar','الشروط','label_en','Terms'));
   END IF;
   IF jsonb_array_length(fields)>0 THEN
     section:=jsonb_build_object('id',gen_random_uuid(),'label_ar','المعلومات التجارية','label_en','Commercial information','order',100,'fields',fields);
     UPDATE public.models SET schema=jsonb_set(schema,'{sections}',COALESCE(schema->'sections','[]')||section) WHERE id=m.id;
   END IF;
 END LOOP;
 -- Replace the mixed status menu with explicit commercial states.
 FOR m IN SELECT * FROM public.models WHERE models.name IN ('units','offer_prices','reservations') LOOP
   SELECT jsonb_agg(CASE WHEN s->>'id' IS NOT NULL THEN jsonb_set(s,'{fields}',COALESCE((SELECT jsonb_agg(CASE
     WHEN f->>'name'='unit_status' THEN jsonb_set(f,'{options}','[{"value":"available","label_ar":"متاحة","label_en":"Available","color":"#10B981"},{"value":"under_offer","label_ar":"تحت العرض","label_en":"Under Offer","color":"#F59E0B"},{"value":"reserved","label_ar":"محجوزة","label_en":"Reserved","color":"#3B82F6"},{"value":"sold","label_ar":"مباعة","label_en":"Sold","color":"#8B5CF6"},{"value":"blocked","label_ar":"موقوفة","label_en":"Blocked","color":"#6B7280"}]')
     WHEN f->>'name'='offer_status' THEN jsonb_set(f,'{options}',COALESCE(f->'options','[]')||'[{"value":"draft","label_ar":"مسودة","label_en":"Draft"},{"value":"pending_approval","label_ar":"بانتظار الاعتماد","label_en":"Pending approval"}]')
     WHEN f->>'name'='project_id' AND m.name IN ('offer_prices','reservations') THEN jsonb_set(f,'{lookup_model_id}',to_jsonb((SELECT id FROM public.models WHERE models.name='all_projects'))) ELSE f END) FROM jsonb_array_elements(s->'fields') f),'[]'::jsonb)) ELSE s END)
     INTO section FROM jsonb_array_elements(m.schema->'sections') s;
   UPDATE public.models SET schema=jsonb_set(schema,'{sections}',section) WHERE id=m.id;
 END LOOP;
 PERFORM set_config('alkhoyool.inventory_action','off',true);
END $schema$;

-- Keep canonical counts on the master; never allow entered totals to drive inventory.
-- A separate namespace avoids conflicting with inherited available-only rollups.
CREATE FUNCTION alkhoyool_private.inventory_project_totals(p_project uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,alkhoyool_private AS $f$
DECLARE totals jsonb;
BEGIN
 IF p_project IS NULL THEN RETURN; END IF;
 PERFORM id FROM public.records WHERE id=p_project FOR UPDATE;
 SELECT jsonb_build_object('total',count(*),'available',count(*) FILTER(WHERE data->>'unit_status'='available'),
   'under_offer',count(*) FILTER(WHERE data->>'unit_status'='under_offer'),'open',count(*) FILTER(WHERE data->>'unit_status' IN ('available','under_offer')),
   'reserved',count(*) FILTER(WHERE data->>'unit_status'='reserved'),'sold',count(*) FILTER(WHERE data->>'unit_status'='sold'),'blocked',count(*) FILTER(WHERE data->>'unit_status'='blocked'),
   'price_range',CASE WHEN count(*) FILTER(WHERE data->>'unit_status' IN ('available','under_offer') AND NULLIF(data->>'total_price','') IS NOT NULL)>0 THEN
     jsonb_build_object('min',min(NULLIF(data->>'total_price','')::numeric) FILTER(WHERE data->>'unit_status' IN ('available','under_offer')),'max',max(NULLIF(data->>'total_price','')::numeric) FILTER(WHERE data->>'unit_status' IN ('available','under_offer'))) END,
   'area_range',CASE WHEN count(*) FILTER(WHERE data->>'unit_status' IN ('available','under_offer') AND NULLIF(data->>'unit_area','') IS NOT NULL)>0 THEN
     jsonb_build_object('min',min(NULLIF(data->>'unit_area','')::numeric) FILTER(WHERE data->>'unit_status' IN ('available','under_offer')),'max',max(NULLIF(data->>'unit_area','')::numeric) FILTER(WHERE data->>'unit_status' IN ('available','under_offer'))) END)
 INTO totals FROM public.records WHERE model_id=(SELECT id FROM public.models WHERE name='units') AND inventory_id(data->'project_id')=p_project;
 UPDATE public.records SET data=jsonb_set(data,'{inventory_counts}',totals),updated_at=now(),version=version+1 WHERE id=p_project AND model_id=(SELECT id FROM public.models WHERE name='all_projects') AND data->'inventory_counts' IS DISTINCT FROM totals;
END $f$;
CREATE FUNCTION alkhoyool_private.inventory_rollup_trigger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,alkhoyool_private AS $f$
DECLARE previous uuid; following uuid; project uuid;
BEGIN
 IF (SELECT name FROM public.models WHERE id=CASE WHEN TG_OP='DELETE' THEN OLD.model_id ELSE NEW.model_id END)<>'units' THEN RETURN NULL; END IF;
 IF TG_OP<>'INSERT' THEN previous:=inventory_id(OLD.data->'project_id'); END IF;
 IF TG_OP<>'DELETE' THEN following:=inventory_id(NEW.data->'project_id'); END IF;
 FOR project IN SELECT DISTINCT unnest(ARRAY[previous,following]) ORDER BY 1 LOOP PERFORM inventory_project_totals(project); END LOOP;
 RETURN NULL;
END $f$;
CREATE TRIGGER zz_alkhoyool_inventory_rollup AFTER INSERT OR UPDATE OR DELETE ON public.records FOR EACH ROW EXECUTE FUNCTION alkhoyool_private.inventory_rollup_trigger();
REVOKE ALL ON FUNCTION alkhoyool_private.inventory_project_totals(uuid),alkhoyool_private.inventory_rollup_trigger() FROM PUBLIC,anon,authenticated;
DO $backfill$ DECLARE project uuid; BEGIN
 FOR project IN SELECT id FROM public.records WHERE model_id=(SELECT id FROM public.models WHERE name='all_projects') ORDER BY id LOOP PERFORM alkhoyool_private.inventory_project_totals(project); END LOOP;
END $backfill$;
-- Advance sales follow-ups on issuance/confirmation, never on draft save.
CREATE OR REPLACE FUNCTION public.tg_records_supersede_followups()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_name    text;
  v_event   text;
  v_client  uuid;
  v_terminal text[] := ARRAY['مغلق ناجح','خاسر','غير مؤهل','يريد إيجار','طلب غير مجاب'];
BEGIN
  SELECT name INTO v_name FROM models WHERE id = NEW.model_id;
  IF v_name IS NULL THEN RETURN NEW; END IF;

  IF v_name = 'appointments' THEN
    IF TG_OP <> 'INSERT' THEN RETURN NEW; END IF;
    v_event := 'appointment_created';
    v_client := NULLIF(NEW.data->>'client_id','')::uuid;

  ELSIF v_name = 'visits' THEN
    IF TG_OP <> 'INSERT' THEN RETURN NEW; END IF;
    v_event := 'visit_created';
    v_client := NULLIF(NEW.data->>'client_id','')::uuid;

  ELSIF v_name = 'offer_prices' THEN
    IF COALESCE(NEW.data->>'offer_status','') NOT IN ('sent','accepted','signed') OR (TG_OP='UPDATE' AND OLD.data->>'offer_status' IN ('sent','accepted','signed')) THEN RETURN NEW; END IF;
    v_event := 'offer_created';
    v_client := NULLIF(NEW.data->>'client_id','')::uuid;

  ELSIF v_name = 'reservations' THEN
    IF NEW.data->>'reservation_status' IS DISTINCT FROM 'confirmed' OR (TG_OP='UPDATE' AND OLD.data->>'reservation_status'='confirmed') THEN RETURN NEW; END IF;
    v_event := 'reservation_created';
    v_client := NULLIF(NEW.data->>'client_id','')::uuid;

  ELSIF v_name = 'financing' THEN
    IF TG_OP = 'INSERT' THEN
      NULL;
    ELSIF TG_OP = 'UPDATE' AND (OLD.data->>'financing_status') IS DISTINCT FROM (NEW.data->>'financing_status') THEN
      NULL;
    ELSE
      RETURN NEW;
    END IF;
    IF NEW.data->>'financing_status' = 'completed' THEN
      v_event := 'transfer_started';
    ELSE
      v_event := 'financing_advanced';
    END IF;
    v_client := NULLIF(NEW.data->>'client_id','')::uuid;

  ELSIF v_name = 'ownership_transfer' THEN
    IF TG_OP = 'INSERT' THEN
      v_event := 'transfer_started';
      v_client := NULLIF(NEW.data->>'client_id','')::uuid;
    ELSIF TG_OP = 'UPDATE'
          AND (OLD.data->>'transfer_status') IS DISTINCT FROM (NEW.data->>'transfer_status')
          AND NEW.data->>'transfer_status' = 'completed' THEN
      v_event := 'transfer_completed';
      v_client := NULLIF(NEW.data->>'client_id','')::uuid;
    ELSE
      RETURN NEW;
    END IF;

  ELSIF v_name = 'clients' THEN
    IF TG_OP = 'UPDATE'
       AND (NEW.data->>'client_stage') = ANY(v_terminal)
       AND (OLD.data->>'client_stage') IS DISTINCT FROM (NEW.data->>'client_stage') THEN
      v_event := CASE WHEN NEW.data->>'client_stage' = 'مغلق ناجح' THEN 'client_closed_won' ELSE 'client_lost' END;
      v_client := NEW.id;
    ELSE
      RETURN NEW;
    END IF;

  ELSE
    RETURN NEW;
  END IF;

  IF v_client IS NOT NULL THEN
    PERFORM public.reconcile_superseded_followups(v_client, v_event, NEW.id);
  END IF;
  RETURN NEW;
END;
$function$;
NOTIFY pgrst,'reload schema';

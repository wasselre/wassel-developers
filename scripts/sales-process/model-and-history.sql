-- Replace only the stage dropdown; keep all fields, section order and matching
-- option IDs. Append new status/outcome choices without rewriting history.
DO $$
DECLARE m record; s jsonb; f jsonb; new_sections jsonb; new_fields jsonb;
 options jsonb; item jsonb; old_option jsonb; new_option jsonb; policy jsonb;
BEGIN
 SELECT catalog INTO policy FROM public.alk_sales_policy WHERE id;
 FOR m IN SELECT id,name,schema FROM public.models WHERE name IN ('clients','followups') LOOP
  new_sections:='[]';
  FOR s IN SELECT value FROM jsonb_array_elements(coalesce(m.schema->'sections','[]')) LOOP
   new_fields:='[]';
   FOR f IN SELECT value FROM jsonb_array_elements(coalesce(s->'fields','[]')) LOOP
    IF m.name='clients' AND f->>'name'='client_stage' THEN
     options:='[]';
     FOR item IN SELECT value FROM jsonb_array_elements(policy->'stages') LOOP
      SELECT value INTO old_option FROM jsonb_array_elements(coalesce(f->'options','[]')) WHERE value->>'value'=item->>'value' LIMIT 1;
      options:=options||jsonb_build_array(coalesce(old_option,jsonb_build_object('id',gen_random_uuid()))||
       jsonb_build_object('value',item->>'value','label_ar',item->>'label_ar','label_en',item->>'label_en','color',item->>'color'));
     END LOOP;
     f:=jsonb_set(f,'{options}',options);
    ELSIF m.name='clients' AND f->>'name'='client_status' THEN
     options:=coalesce(f->'options','[]');
     FOR item IN SELECT * FROM jsonb_array_elements('[
      {"value":"جديد","label_en":"New"},
      {"value":"زار المشروع","label_en":"Visited"},
      {"value":"تم إنشاء طلب حجز","label_en":"Reservation Created"},
      {"value":"تم استلام دفعة الحجز","label_en":"Reservation Payment Received"},
      {"value":"تم بدء التمويل","label_en":"Financing Started"},
      {"value":"تم قبول العرض","label_en":"Offer Accepted"}]'::jsonb) LOOP
      IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(options) o WHERE o->>'value'=item->>'value') THEN
       options:=options||jsonb_build_array(item||jsonb_build_object('id',gen_random_uuid(),'label_ar',item->>'value'));
      END IF;
     END LOOP;
     f:=jsonb_set(f,'{options}',options);
    ELSIF m.name='followups' AND f->>'name'='call_result' THEN
     options:=coalesce(f->'options','[]');
     IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(options) o WHERE o->>'value'='sale_completed') THEN
      options:=options||jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'value','sale_completed','label_ar','تم إتمام البيع','label_en','Sale Completed'));
     END IF;
     f:=jsonb_set(f,'{options}',options);
    END IF;
    new_fields:=new_fields||jsonb_build_array(f);
   END LOOP;
   new_sections:=new_sections||jsonb_build_array(jsonb_set(s,'{fields}',new_fields));
  END LOOP;
  UPDATE public.models SET schema=jsonb_set(m.schema,'{sections}',new_sections) WHERE id=m.id;
 END LOOP;
END $$;

-- Backfill CURRENT client classification from recorded facts. In particular,
-- quotations never become reservation requests and confirmed reservations do
-- not imply that financing started. Completed activities remain byte-for-byte.
-- Freeze lifecycle effects while reclassifying so no new work is manufactured.
ALTER TABLE public.records DISABLE TRIGGER zz_alk_sales_effects;
WITH facts AS (
 SELECT c.id,c.data,
  EXISTS(SELECT 1 FROM records r JOIN models m ON m.id=r.model_id WHERE m.name='visits' AND alkhoyool_private.sales_id(r.data->'client_id')=c.id::text) AS visited,
  EXISTS(SELECT 1 FROM records r JOIN models m ON m.id=r.model_id WHERE m.name='appointments' AND alkhoyool_private.sales_id(r.data->'client_id')=c.id::text) AS appointed,
  EXISTS(SELECT 1 FROM records r JOIN models m ON m.id=r.model_id WHERE m.name='reservations' AND alkhoyool_private.sales_id(r.data->'client_id')=c.id::text AND r.data->>'reservation_status'='draft') AS requested,
  EXISTS(SELECT 1 FROM records r JOIN models m ON m.id=r.model_id WHERE m.name='reservations' AND alkhoyool_private.sales_id(r.data->'client_id')=c.id::text AND r.data->>'reservation_status' IN ('confirmed','sold')) AS reserved,
  EXISTS(SELECT 1 FROM records r JOIN models m ON m.id=r.model_id WHERE m.name='financing' AND alkhoyool_private.sales_id(r.data->'client_id')=c.id::text) AS financing,
  EXISTS(SELECT 1 FROM records r JOIN models m ON m.id=r.model_id WHERE alkhoyool_private.sales_id(r.data->'client_id')=c.id::text AND (m.name='ownership_transfer' OR (m.name='financing' AND r.data->>'financing_status'='completed'))) AS transferring,
  EXISTS(SELECT 1 FROM records r JOIN models m ON m.id=r.model_id WHERE m.name='followups' AND alkhoyool_private.sales_id(r.data->'client_id')=c.id::text AND r.data->>'followup_status'='completed' AND r.data->>'call_result' IN ('interested','still_interested','request_offer','offer_accepted')) AS interested
 FROM records c JOIN models m ON m.id=c.model_id WHERE m.name='clients'
), mapped AS (
 SELECT id,data,CASE
  WHEN data->>'client_stage' IN ('مغلق ناجح','خاسر','غير مؤهل','يريد إيجار','طلب غير مجاب') THEN data->>'client_stage'
  WHEN data ? 'sales_milestones' AND alkhoyool_private.sales_stage_order(data->>'client_stage')>=0 THEN data->>'client_stage'
  WHEN transferring OR data->>'client_stage'='الإفراغ' THEN 'الإفراغ'
  WHEN financing THEN 'تمويل'
  WHEN reserved THEN 'حجز'
  WHEN requested THEN 'طلب حجز'
  WHEN visited OR data->>'client_stage' IN ('زيارة','متابعة بعد الزيارة') THEN 'زيارة'
  WHEN appointed OR data->>'client_stage'='موعد زيارة' THEN 'موعد زيارة'
  WHEN interested OR data->>'client_stage' IN ('مهتم','عرض سعر') OR data->>'client_status' IN ('مهتم','مهتم جدًا') THEN 'مهتم'
  ELSE 'جديد' END AS stage
 FROM facts
), milestones AS (
 SELECT c.id,coalesce(jsonb_object_agg(e.stage,e.at) FILTER(WHERE e.stage IS NOT NULL),'{}') AS history
 FROM mapped c LEFT JOIN LATERAL (
  SELECT stage,min(at) AS at FROM (
   SELECT CASE m.name WHEN 'appointments' THEN 'موعد زيارة' WHEN 'visits' THEN 'زيارة'
    WHEN 'reservations' THEN 'طلب حجز' WHEN 'financing' THEN 'تمويل'
    WHEN 'ownership_transfer' THEN 'الإفراغ' END AS stage,r.created_at AS at
   FROM records r JOIN models m ON m.id=r.model_id
   WHERE alkhoyool_private.sales_id(r.data->'client_id')=c.id::text
    AND m.name IN ('appointments','visits','reservations','financing','ownership_transfer')
   UNION ALL
   SELECT 'حجز',coalesce(nullif(r.data->>'confirmed_at','')::timestamptz,r.created_at)
   FROM records r JOIN models m ON m.id=r.model_id WHERE m.name='reservations'
    AND alkhoyool_private.sales_id(r.data->'client_id')=c.id::text
    AND (r.data->>'reservation_status' IN ('confirmed','sold') OR nullif(r.data->>'confirmed_at','') IS NOT NULL)
  ) events GROUP BY stage
 ) e ON true GROUP BY c.id
)
UPDATE records r SET data=r.data||jsonb_build_object('client_stage',c.stage,'sales_milestones',h.history||coalesce(r.data->'sales_milestones','{}'))
 ||CASE WHEN c.stage IS DISTINCT FROM r.data->>'client_stage' AND NOT r.data ? 'sales_stage_before_v2' THEN jsonb_build_object('sales_stage_before_v2',r.data->>'client_stage') ELSE '{}'::jsonb END
FROM mapped c JOIN milestones h ON h.id=c.id WHERE r.id=c.id;
ALTER TABLE public.records ENABLE TRIGGER zz_alk_sales_effects;

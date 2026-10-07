-- Requested reservations remain in existing available-only project rollups.
-- Preserve the prior English/Arabic matching and existing grants.
CREATE OR REPLACE FUNCTION public._rollup_status_is(v text, kind text)
RETURNS boolean LANGUAGE sql IMMUTABLE
SET search_path TO pg_catalog, public, extensions, pg_temp
AS $function$
 WITH s AS (SELECT lower(btrim(coalesce(v, ''))) AS x),
 n AS (SELECT unnest(CASE kind
  WHEN 'available' THEN ARRAY['available','requested_reservation','متاح','متاحة']
  WHEN 'reserved' THEN ARRAY['reserved','محجوز','محجوزة']
  WHEN 'sold' THEN ARRAY['sold','مباع','مباعة','مبيع']
  ELSE ARRAY[]::text[] END) AS ndl)
 SELECT EXISTS(SELECT 1 FROM s,n WHERE s.x<>'' AND (s.x=n.ndl OR position(n.ndl IN s.x)>0));
$function$;

CREATE OR REPLACE FUNCTION alkhoyool_private.inventory_reconcile(p_unit uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,alkhoyool_private AS $f$
DECLARE d jsonb; s text; stage text; offers uuid; reservations uuid;
BEGIN
 SELECT data INTO d FROM public.records WHERE id=p_unit FOR UPDATE;
 SELECT id INTO offers FROM public.models WHERE name='offer_prices';
 SELECT id INTO reservations FROM public.models WHERE name='reservations';
 s:=CASE
  WHEN d->>'unit_status'='sold' THEN 'sold'
  WHEN d->>'management_hold'='true' OR d->>'unit_status'='blocked' THEN 'blocked'
  WHEN EXISTS(SELECT 1 FROM public.records WHERE model_id=reservations AND alkhoyool_private.inventory_id(data->'unit_id')=p_unit AND data->>'reservation_status'='confirmed' AND (data->>'expires_at')::timestamptz>now()) THEN 'reserved'
  WHEN d->>'unit_status'='reserved' AND NOT EXISTS(SELECT 1 FROM public.records WHERE model_id=reservations AND alkhoyool_private.inventory_id(data->'unit_id')=p_unit AND data ? 'reservation_status') THEN 'reserved'
  WHEN EXISTS(SELECT 1 FROM public.records WHERE model_id=reservations AND alkhoyool_private.inventory_id(data->'unit_id')=p_unit AND data->>'reservation_status'='draft' AND (data->>'expires_at')::timestamptz>now()) THEN 'requested_reservation'
  WHEN EXISTS(SELECT 1 FROM public.records WHERE model_id=offers AND alkhoyool_private.inventory_id(data->'unit_id')=p_unit AND data->>'offer_status' IN ('sent','accepted','signed') AND (data->>'valid_until')::timestamptz>now()) THEN 'under_offer'
  ELSE 'available' END;
 -- Cancellation/expiry changes current status while retaining the reached stage.
 stage:=CASE WHEN s='reserved' THEN 'حجز' WHEN s='requested_reservation' THEN 'طلب حجز' ELSE d->>'unit_stage' END;
 UPDATE public.records SET data=data||jsonb_strip_nulls(jsonb_build_object('unit_status',s,'unit_stage',stage)),updated_at=now(),version=version+1
 WHERE id=p_unit AND (data->>'unit_status' IS DISTINCT FROM s OR data->>'unit_stage' IS DISTINCT FROM stage);
 RETURN s;
END $f$;

-- Keep the existing options/IDs and section ordering. Add the unit stage field
-- and explicit requested/confirmed labels used by the existing model renderer.
DO $schema$
DECLARE m record; s jsonb; f jsonb; sections jsonb; fields jsonb; options jsonb; item jsonb; has_stage boolean;
BEGIN
 FOR m IN SELECT id,name,schema FROM public.models WHERE name IN ('units','clients') LOOP
  sections:='[]'; has_stage:=EXISTS(SELECT 1 FROM jsonb_array_elements(m.schema->'sections') ss CROSS JOIN LATERAL jsonb_array_elements(ss->'fields') ff WHERE ff->>'name'='unit_stage');
  FOR s IN SELECT value FROM jsonb_array_elements(m.schema->'sections') LOOP
   fields:='[]';
   FOR f IN SELECT value FROM jsonb_array_elements(s->'fields') LOOP
    IF (m.name='units' AND f->>'name'='unit_status') OR (m.name='clients' AND f->>'name'='client_status') THEN
     options:=coalesce(f->'options','[]');
     FOR item IN SELECT value FROM jsonb_array_elements(CASE WHEN m.name='units' THEN
      '[{"value":"requested_reservation","label_ar":"طلب حجز","label_en":"Requested reservation","color":"#F59E0B"},{"value":"reserved","label_ar":"حجز مؤكد","label_en":"Confirmed reservation","color":"#3B82F6"}]'::jsonb ELSE
      '[{"value":"تم إنشاء طلب حجز","label_ar":"تم إنشاء طلب حجز","label_en":"Requested reservation"},{"value":"تم تأكيد الحجز","label_ar":"تم تأكيد الحجز","label_en":"Confirmed reservation"},{"value":"تم إلغاء الحجز","label_ar":"تم إلغاء الحجز","label_en":"Reservation cancelled"},{"value":"انتهت مدة الحجز","label_ar":"انتهت مدة الحجز","label_en":"Reservation expired"}]'::jsonb END) LOOP
      IF EXISTS(SELECT 1 FROM jsonb_array_elements(options) o WHERE o->>'value'=item->>'value') THEN
       SELECT jsonb_agg(CASE WHEN o->>'value'=item->>'value' THEN o||item ELSE o END ORDER BY ord) INTO options FROM jsonb_array_elements(options) WITH ORDINALITY a(o,ord);
      ELSE options:=options||jsonb_build_array(item||jsonb_build_object('id',gen_random_uuid())); END IF;
     END LOOP;
     f:=jsonb_set(f,'{options}',options);
    END IF;
    fields:=fields||jsonb_build_array(f);
    IF m.name='units' AND f->>'name'='unit_status' AND NOT has_stage THEN
     fields:=fields||jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'name','unit_stage','label_ar','مرحلة الوحدة','label_en','Unit stage','type','dropdown','required',false,'read_only',true,'order',coalesce((f->>'order')::integer,0)+1,'section_id',s->>'id','width','half','show_in_table',true,'options',
       (SELECT jsonb_agg(o||jsonb_build_object('id',gen_random_uuid()) ORDER BY ord) FROM jsonb_array_elements('[{"value":"طلب حجز","label_ar":"طلب حجز","label_en":"Requested reservation","color":"#F59E0B"},{"value":"حجز","label_ar":"حجز مؤكد","label_en":"Confirmed reservation","color":"#3B82F6"}]'::jsonb) WITH ORDINALITY a(o,ord))));
     has_stage:=true;
    END IF;
   END LOOP;
   sections:=sections||jsonb_build_array(jsonb_set(s,'{fields}',fields));
  END LOOP;
  UPDATE public.models SET schema=jsonb_set(m.schema,'{sections}',sections) WHERE id=m.id;
 END LOOP;
END $schema$;

-- Reconcile pre-existing active reservations in stable unit lock order. The
-- Guarded refresh also expires stale drafts and confirmed holds afterward.
DO $backfill$
DECLARE u record;
BEGIN
 PERFORM set_config('alkhoyool.inventory_action','on',true);
 FOR u IN SELECT r.id FROM public.records r JOIN public.models m ON m.id=r.model_id WHERE m.name='units' ORDER BY r.id FOR UPDATE OF r LOOP
  PERFORM alkhoyool_private.inventory_reconcile(u.id);
 END LOOP;
 PERFORM set_config('alkhoyool.inventory_action','off',true);
END $backfill$;

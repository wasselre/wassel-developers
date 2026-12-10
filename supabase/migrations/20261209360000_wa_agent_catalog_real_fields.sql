-- WhatsApp assistant v2 (9 Dec 2026), found by the Stage 3 test on the REAL old-CRM projects and units:
-- 1. Real project records keep their place in data.location {city, district} (ids of public.cities /
--    public.districts), plus city_name and preferred_neighborhoods; readiness in construction_status and
--    the handover in handover_date. The catalogue read only data.city / data.district and the manager's
--    knowledge, so all 96 real projects reached the agent with no city, district, readiness or handover,
--    and a search by place found nothing. The manager's knowledge still wins when it is filled.
-- 2. A project with no row in app_project_payment_plans offers the plans its own record states: its plan list
--    (payment_plan_schedule), else its percentages (down_payment_percent, during_construction_percent, on_handover_percent).
-- 3. The safety cap rises from 5,000 to 20,000 available units: the real stock is 6,249, so "knows all
--    projects" would have refused to load. Units never go into the AI's prompt (only up to four project
--    cards); the cap only bounds the snapshot the worker reads (about 1.8 MB for 6,249 units).
BEGIN;
SET LOCAL lock_timeout = '5s';

-- The place names, read through the app's own place tables when they exist (never a guess).
CREATE OR REPLACE FUNCTION app_private.wa_agent_place_name(p_table text, p_id text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE v text;
BEGIN
  IF p_id IS NULL OR p_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' OR p_table NOT IN ('cities','districts')
     OR to_regclass('public.' || p_table) IS NULL THEN RETURN NULL; END IF;
  EXECUTE format('SELECT nullif(btrim(coalesce(name_ar, display_name, name_en)), %L) FROM public.%I WHERE id = $1', '', p_table) INTO v USING p_id::uuid;
  RETURN v;
END $$;
REVOKE ALL ON FUNCTION app_private.wa_agent_place_name(text, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION app_private.wa_agent_record_city(d jsonb) RETURNS text LANGUAGE sql STABLE SET search_path=pg_catalog,app_private AS $$
  SELECT coalesce(app_private.wa_agent_place_name('cities', d->'location'->>'city'), nullif(btrim(d->>'city_name'), ''), nullif(btrim(d->>'preferred_city'), ''))
$$;
CREATE OR REPLACE FUNCTION app_private.wa_agent_record_district(d jsonb) RETURNS text LANGUAGE sql STABLE SET search_path=pg_catalog,app_private AS $$
  SELECT coalesce(app_private.wa_agent_place_name('districts', d->'location'->>'district'),
    CASE WHEN jsonb_typeof(d->'preferred_neighborhoods') = 'string' THEN nullif(btrim(d->>'preferred_neighborhoods'), '') END)
$$;
CREATE OR REPLACE FUNCTION app_private.wa_agent_record_readiness(d jsonb) RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
  SELECT CASE lower(btrim(coalesce(d->>'construction_status', '')))
    WHEN 'ready' THEN 'جاهز' WHEN 'جاهز' THEN 'جاهز'
    WHEN 'تحت-التطوير' THEN 'تحت الإنشاء' WHEN 'under_construction' THEN 'تحت الإنشاء' WHEN 'تحت الإنشاء' THEN 'تحت الإنشاء'
    WHEN 'off_plan' THEN 'على الخارطة' WHEN 'على-الخارطة' THEN 'على الخارطة' WHEN 'على الخارطة' THEN 'على الخارطة'
    -- No construction status: the project's sales status says it (available = ready, available_on_map = off plan).
    WHEN '' THEN CASE lower(btrim(coalesce(d->>'project_status', ''))) WHEN 'available' THEN 'جاهز' WHEN 'available_on_map' THEN 'على الخارطة' WHEN 'under_construction' THEN 'تحت الإنشاء' END
    ELSE nullif(replace(btrim(coalesce(d->>'construction_status', '')), '-', ' '), '') END
$$;
CREATE OR REPLACE FUNCTION app_private.wa_agent_record_handover(d jsonb) RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
  SELECT CASE WHEN d->>'handover_date' ~ '^\d{4}-\d{2}-\d{2}' THEN left(d->>'handover_date', 10) END
$$;
-- The project's own plans: its plan list (payment_plan_schedule: up to 12 plans with down, during construction,
-- on handover, after handover and the written schedule), else one plan from its percentages. A plan is kept only
-- when its numbers add up to 100.
CREATE OR REPLACE FUNCTION app_private.wa_agent_record_plan(d jsonb) RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog,app_private AS $$
  WITH listed AS (
    SELECT jsonb_build_object('plan', left(coalesce(nullif(btrim(x->>'plan'), ''), 'خطة ' || n), 80), 'down', dn, 'before_handover', coalesce(du, 0), 'on_handover', coalesce(oh, 0),
             'after_handover', coalesce(ah, 0), 'schedule', left(coalesce(x->>'schedule', ''), 600)) p, n
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(d->'payment_plan_schedule') = 'array' THEN d->'payment_plan_schedule' ELSE '[]' END) WITH ORDINALITY e(x, n),
    LATERAL (SELECT app_private.wa_agent_number(x->'down') dn, app_private.wa_agent_number(x->'during_construction') du,
                    app_private.wa_agent_number(x->'on_handover') oh, app_private.wa_agent_number(x->'post_handover') ah) v
    WHERE jsonb_typeof(x) = 'object' AND dn IS NOT NULL AND abs(dn + coalesce(du, 0) + coalesce(oh, 0) + coalesce(ah, 0) - 100) < 0.5 AND n <= 12),
  single AS (
    SELECT jsonb_build_object('plan', 'المعتمدة في سجل المشروع', 'down', dn, 'before_handover', coalesce(du, 0), 'on_handover', oh, 'after_handover', 0,
             'schedule', left(coalesce(nullif(btrim(d->>'payment_plan_summary'), ''), ''), 600)) p
    FROM (SELECT app_private.wa_agent_number(d->'down_payment_percent') dn, app_private.wa_agent_number(d->'during_construction_percent') du,
                 app_private.wa_agent_number(d->'on_handover_percent') oh) x
    WHERE dn IS NOT NULL AND oh IS NOT NULL AND abs(dn + coalesce(du, 0) + oh - 100) < 0.5)
  SELECT CASE WHEN EXISTS (SELECT 1 FROM listed) THEN (SELECT jsonb_agg(p ORDER BY n) FROM listed) ELSE (SELECT jsonb_agg(p) FROM single) END
$$;
REVOKE ALL ON FUNCTION app_private.wa_agent_record_city(jsonb), app_private.wa_agent_record_district(jsonb), app_private.wa_agent_record_readiness(jsonb),
  app_private.wa_agent_record_handover(jsonb), app_private.wa_agent_record_plan(jsonb) FROM PUBLIC, anon, authenticated;

SET LOCAL check_function_bodies = off;
CREATE OR REPLACE FUNCTION pg_temp.fn_patch(p_sig text, VARIADIC p_pairs text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE def text; i int;
BEGIN
  def := pg_get_functiondef(p_sig::regprocedure);
  FOR i IN 1 .. array_length(p_pairs, 1) BY 2 LOOP
    IF position(p_pairs[i] IN def) = 0 THEN RAISE EXCEPTION '%: text not found: %', p_sig, left(p_pairs[i], 140); END IF;
    IF position(p_pairs[i] IN substr(def, position(p_pairs[i] IN def) + 1)) > 0 THEN RAISE EXCEPTION '%: text found twice: %', p_sig, left(p_pairs[i], 140); END IF;
    def := replace(def, p_pairs[i], p_pairs[i + 1]);
  END LOOP;
  EXECUTE def;
END $$;

SELECT pg_temp.fn_patch('app_private.wa_agent_catalog()',
  $p$'city',coalesce(a.knowledge->>'city',app_private.wa_agent_label(app_private.sales_id(r.data->'city'))),$p$,
  $p$'city',coalesce(a.knowledge->>'city',app_private.wa_agent_label(app_private.sales_id(r.data->'city')),app_private.wa_agent_record_city(r.data)),$p$,
  $p$'district',coalesce(a.knowledge->>'district',app_private.wa_agent_label(app_private.sales_id(r.data->'district'))),$p$,
  $p$'district',coalesce(a.knowledge->>'district',app_private.wa_agent_label(app_private.sales_id(r.data->'district')),app_private.wa_agent_record_district(r.data)),$p$,
  $p$'readiness',a.knowledge->>'readiness','handover',a.knowledge->>'handover',$p$,
  $p$'readiness',coalesce(a.knowledge->>'readiness',app_private.wa_agent_record_readiness(r.data)),'handover',coalesce(a.knowledge->>'handover',app_private.wa_agent_record_handover(r.data)),$p$,
  $p$FROM public.app_project_payment_plans pp WHERE pp.project_id=r.id),'[]'),$p$,
  $p$FROM public.app_project_payment_plans pp WHERE pp.project_id=r.id),app_private.wa_agent_record_plan(r.data),'[]'),$p$,
  $p$IF n>5000 THEN$p$,
  $p$IF n>20000 THEN$p$);

COMMIT;

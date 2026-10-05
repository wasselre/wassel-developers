CREATE OR REPLACE FUNCTION public._rollup_range(a numeric, b numeric)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
  SELECT CASE WHEN a IS NULL AND b IS NULL THEN 'null'::jsonb
              ELSE jsonb_build_object('min', a, 'max', b) END;
$function$;

CREATE OR REPLACE FUNCTION public._rollup_status_is(v text, kind text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
  WITH s AS (SELECT lower(btrim(coalesce(v, ''))) AS x),
       n AS (
         SELECT unnest(CASE kind
           WHEN 'available' THEN ARRAY['available','متاح','متاحة']
           WHEN 'reserved'  THEN ARRAY['reserved','محجوز','محجوزة']
           WHEN 'sold'      THEN ARRAY['sold','مباع','مباعة','مبيع']
           ELSE ARRAY[]::text[] END) AS ndl
       )
  SELECT EXISTS (
    SELECT 1 FROM s, n
    WHERE s.x <> '' AND (s.x = n.ndl OR position(n.ndl IN s.x) > 0)
  );
$function$;

CREATE OR REPLACE FUNCTION public.recalc_project_payment_plans_data(p_project_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_units   uuid := public._rollups_units_model_id();
  v_pid     text := p_project_id::text;
  v_sched   jsonb;
  v_summary text;
  v_n       int;
  v_down    numeric;
  v_during  numeric;
  v_on      numeric;
BEGIN
  IF v_units IS NULL THEN
    RETURN '{}'::jsonb;
  END IF;

  WITH cards AS (
    SELECT u.id AS unit_id,
           COALESCE(public.try_numeric(e->>'down'), 0)            AS down,
           COALESCE(public.try_numeric(e->>'before_handover'), 0) AS during,
           COALESCE(public.try_numeric(e->>'on_handover'), 0)     AS on_h,
           COALESCE(public.try_numeric(e->>'after_handover'), 0)  AS post,
           nullif(btrim(COALESCE(e->>'plan', '')), '')            AS plan,
           nullif(btrim(COALESCE(e->>'schedule', '')), '')        AS schedule
    FROM public.records u,
         jsonb_array_elements(
           CASE WHEN jsonb_typeof(u.data->'payment_plans') = 'array'
                THEN u.data->'payment_plans' ELSE '[]'::jsonb END
         ) e
    WHERE u.model_id = v_units
      AND (
        u.data->>'project_id' = v_pid
        OR (jsonb_typeof(u.data->'project_id') = 'array' AND u.data->'project_id' ? v_pid)
      )
  ),
  valid AS (                       -- an all-zero card is not a plan
    SELECT * FROM cards WHERE down + during + on_h + post > 0
  ),
  grp AS (                         -- one row per distinct structure
    SELECT down, during, on_h, post,
           count(DISTINCT unit_id) AS n_units,
           mode() WITHIN GROUP (ORDER BY plan)     FILTER (WHERE plan IS NOT NULL)     AS plan,
           mode() WITHIN GROUP (ORDER BY schedule) FILTER (WHERE schedule IS NOT NULL) AS schedule
    FROM valid
    GROUP BY down, during, on_h, post
  ),
  ranked AS (
    SELECT g.*,
           row_number() OVER (ORDER BY down, during, on_h, post) AS pno,
           public._pp_fmt(down) || '/' || public._pp_fmt(during) || '/'
             || public._pp_fmt(on_h) || '/' || public._pp_fmt(post) AS skey
    FROM grp g
  )
  SELECT
    jsonb_agg(jsonb_build_object(
      '_row_id',             md5(v_pid || ':' || skey)::uuid,
      'plan',                COALESCE(plan, pno::text),
      'down',                down,
      'during_construction', during,
      'on_handover',         on_h,
      'post_handover',       post,
      'schedule',            schedule
    ) ORDER BY pno),
    string_agg(
      COALESCE(plan, 'خطة ' || pno) || ': ' ||
      concat_ws(' / ',
        CASE WHEN down   > 0 THEN public._pp_fmt(down)   || '% مقدم'          END,
        CASE WHEN during > 0 THEN public._pp_fmt(during) || '% أثناء الإنشاء' END,
        CASE WHEN on_h   > 0 THEN public._pp_fmt(on_h)   || '% عند التسليم'   END,
        CASE WHEN post   > 0 THEN public._pp_fmt(post)   || '% بعد التسليم'   END),
      E'\n' ORDER BY pno),
    count(*),
    -- entry plan = lowest down %, tie-break highest on-handover %
    (array_agg(down   ORDER BY down ASC, on_h DESC))[1],
    (array_agg(during ORDER BY down ASC, on_h DESC))[1],
    (array_agg(on_h   ORDER BY down ASC, on_h DESC))[1]
  INTO v_sched, v_summary, v_n, v_down, v_during, v_on
  FROM ranked;

  IF COALESCE(v_n, 0) = 0 THEN
    RETURN '{}'::jsonb;            -- no unit plans → leave the manual values alone
  END IF;

  RETURN jsonb_build_object(
    'payment_plan_schedule',       v_sched,
    'payment_plan_summary',        v_summary,
    'down_payment_percent',        v_down,
    'during_construction_percent', v_during,
    'on_handover_percent',         v_on
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.try_numeric(t text)
 RETURNS numeric
 LANGUAGE plpgsql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
BEGIN
  IF t IS NULL OR t = '' THEN RETURN NULL; END IF;
  RETURN t::numeric;
EXCEPTION WHEN others THEN RETURN NULL;
END;
$function$;


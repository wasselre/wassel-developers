-- ============================================================================
-- branch-bootstrap-05.sql — functions
-- Generated offline from the reviewed schema/configuration capture.
-- Apply reviewed migration files in order to the bound Alkhoyool project only.
-- ============================================================================
SET check_function_bodies = off;
SET client_min_messages = warning;
REVOKE ALL ON FUNCTION public."mkt_deliverable_schedule_blockers"(p_deliverable_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_deliverable_schedule_blockers"(p_deliverable_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_diagnostic_set(p_check text, p_status text, p_detail text DEFAULT NULL::text, p_latency_ms integer DEFAULT NULL::integer)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  INSERT INTO public.mkt_diagnostics (check_name, status, detail, latency_ms, checked_at)
  VALUES (p_check, p_status, p_detail, p_latency_ms, now())
  ON CONFLICT (check_name) DO UPDATE SET status=EXCLUDED.status, detail=EXCLUDED.detail, latency_ms=EXCLUDED.latency_ms, checked_at=now();
$function$;
REVOKE ALL ON FUNCTION public."mkt_diagnostic_set"(p_check text, p_status text, p_detail text, p_latency_ms integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_diagnostic_set"(p_check text, p_status text, p_detail text, p_latency_ms integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_discovery_evidence_add(p_run uuid, p_org uuid, p_source text, p_kind text, p_platform text, p_handle text, p_url text, p_title text, p_snippet text, p_extracted jsonb DEFAULT '{}'::jsonb, p_screenshot text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  INSERT INTO public.mkt_discovery_evidence (run_id, organization_id, source, kind, platform, handle, url, title, snippet, extracted, screenshot_ref)
  VALUES (p_run, p_org, p_source, p_kind, p_platform, p_handle, p_url, p_title, p_snippet, COALESCE(p_extracted,'{}'::jsonb), p_screenshot)
  RETURNING id;
$function$;
REVOKE ALL ON FUNCTION public."mkt_discovery_evidence_add"(p_run uuid, p_org uuid, p_source text, p_kind text, p_platform text, p_handle text, p_url text, p_title text, p_snippet text, p_extracted jsonb, p_screenshot text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_discovery_evidence_add"(p_run uuid, p_org uuid, p_source text, p_kind text, p_platform text, p_handle text, p_url text, p_title text, p_snippet text, p_extracted jsonb, p_screenshot text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_discovery_query_log(p_run uuid, p_org uuid, p_source text, p_query text, p_results integer)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  INSERT INTO public.mkt_discovery_queries (run_id, organization_id, source, query, result_count)
  VALUES (p_run, p_org, p_source, p_query, COALESCE(p_results,0));
$function$;
REVOKE ALL ON FUNCTION public."mkt_discovery_query_log"(p_run uuid, p_org uuid, p_source text, p_query text, p_results integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_discovery_query_log"(p_run uuid, p_org uuid, p_source text, p_query text, p_results integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_discovery_run_finish(p_run uuid, p_status text, p_sources text[], p_queries integer, p_evidence integer, p_candidates integer, p_confirmed integer, p_cost numeric, p_summary jsonb DEFAULT '{}'::jsonb, p_error text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  UPDATE public.mkt_discovery_runs SET
    status=p_status, sources_used=COALESCE(p_sources,'{}'), queries_count=p_queries, evidence_count=p_evidence,
    candidates_count=p_candidates, confirmed_count=p_confirmed, cost_usd=p_cost,
    summary=COALESCE(p_summary,'{}'::jsonb), error=p_error, finished_at=now()
  WHERE id=p_run;
$function$;
REVOKE ALL ON FUNCTION public."mkt_discovery_run_finish"(p_run uuid, p_status text, p_sources text[], p_queries integer, p_evidence integer, p_candidates integer, p_confirmed integer, p_cost numeric, p_summary jsonb, p_error text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_discovery_run_finish"(p_run uuid, p_status text, p_sources text[], p_queries integer, p_evidence integer, p_candidates integer, p_confirmed integer, p_cost numeric, p_summary jsonb, p_error text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_discovery_run_start(p_org uuid, p_trigger text DEFAULT 'manual'::text)
 RETURNS uuid
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  INSERT INTO public.mkt_discovery_runs (organization_id, trigger) VALUES (p_org, p_trigger) RETURNING id;
$function$;
REVOKE ALL ON FUNCTION public."mkt_discovery_run_start"(p_org uuid, p_trigger text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_discovery_run_start"(p_org uuid, p_trigger text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_district_norm(p text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select nullif(btrim(regexp_replace(btrim(coalesce(p,'')), '^(حي|حى)\s+', '')), '');
$function$;
REVOKE ALL ON FUNCTION public."mkt_district_norm"(p text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.mkt_emit_facts_enrichment(p_enr_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE n integer := 0; m integer := 0;
BEGIN
  DELETE FROM mkt_observed_facts WHERE source_type='enrichment' AND source_id=p_enr_id;

  WITH scalars AS (
    SELECT e.id AS enr_id, e.content_post_id, e.organization_id, e.primary_project_id,
           cp.published_at, k AS json_key, e.result->>k AS value_text
    FROM mkt_content_enrichment e
    JOIN mkt_content_posts cp ON cp.id = e.content_post_id
    CROSS JOIN LATERAL (VALUES ('offer'),('price'),('payment_plan'),('financing'),
                               ('district'),('location'),('campaign_message'),
                               ('content_type'),('objective'),('language'),('audience')) v(k)
    WHERE e.id = p_enr_id AND jsonb_typeof(e.result->k)='string'
      AND length(trim(e.result->>k)) > 0
  ),
  routed AS (
    SELECT s.*,
           CASE WHEN s.json_key = 'offer' AND NOT mkt_is_commercial_offer(s.value_text)
                THEN 'selling_point' ELSE s.json_key END AS fact_type
    FROM scalars s
  ),
  ded AS (
    SELECT DISTINCT ON (fact_type, mkt_fact_norm_key(fact_type, value_text)) *
    FROM routed ORDER BY fact_type, mkt_fact_norm_key(fact_type, value_text), value_text
  ),
  ins AS (
    INSERT INTO mkt_observed_facts
      (fact_type, value_text, value_num, value_unit, normalized_key, organization_id,
       project_id, content_post_id, source_type, source_id, extractor,
       extractor_version, confidence, observed_at)
    SELECT fact_type, left(value_text, 2000),
           CASE WHEN fact_type='price' THEN mkt_fact_num(value_text) END,
           CASE WHEN fact_type='price' AND mkt_fact_num(value_text) IS NOT NULL THEN 'SAR' END,
           mkt_fact_norm_key(fact_type, value_text),
           organization_id, primary_project_id, content_post_id,
           'enrichment', enr_id, 'skill', 'live-v2', 0.8, published_at
    FROM ded
    ON CONFLICT (source_type, source_id, fact_type, normalized_key, extractor) DO NOTHING
    RETURNING 1
  )
  SELECT count(*) INTO n FROM ins;

  WITH arrays AS (
    SELECT e.id AS enr_id, e.content_post_id, e.organization_id, e.primary_project_id,
           cp.published_at,
           CASE v.k WHEN 'unit_types' THEN 'unit_type' WHEN 'amenities' THEN 'amenity'
                    WHEN 'selling_points' THEN 'selling_point' WHEN 'ctas' THEN 'cta' END AS fact_type,
           trim(elem) AS value_text
    FROM mkt_content_enrichment e
    JOIN mkt_content_posts cp ON cp.id = e.content_post_id
    CROSS JOIN LATERAL (VALUES ('unit_types'),('amenities'),('selling_points'),('ctas')) v(k)
    CROSS JOIN LATERAL jsonb_array_elements_text(
          CASE WHEN jsonb_typeof(e.result->v.k)='array' THEN e.result->v.k ELSE '[]'::jsonb END) elem
    WHERE e.id = p_enr_id AND length(trim(elem)) > 0
  ),
  ded2 AS (
    SELECT DISTINCT ON (fact_type, mkt_fact_norm_key(fact_type, value_text)) *
    FROM arrays ORDER BY fact_type, mkt_fact_norm_key(fact_type, value_text), value_text
  ),
  ins2 AS (
    INSERT INTO mkt_observed_facts
      (fact_type, value_text, normalized_key, organization_id, project_id,
       content_post_id, source_type, source_id, extractor, extractor_version,
       confidence, observed_at)
    SELECT fact_type, left(value_text, 2000), mkt_fact_norm_key(fact_type, value_text),
           organization_id, primary_project_id, content_post_id,
           'enrichment', enr_id, 'skill', 'live-v2', 0.8, published_at
    FROM ded2 WHERE fact_type IS NOT NULL
    ON CONFLICT (source_type, source_id, fact_type, normalized_key, extractor) DO NOTHING
    RETURNING 1
  )
  SELECT count(*) INTO m FROM ins2;

  RETURN n + m;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_emit_facts_enrichment"(p_enr_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_emit_facts_enrichment"(p_enr_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_emit_facts_paid_ad(p_ad_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE n integer := 0;
BEGIN
  DELETE FROM mkt_observed_facts WHERE source_type='paid_ad' AND source_id=p_ad_id;

  WITH claims AS (
    SELECT a.id, a.organization_id, coalesce(a.platform_started_at, a.first_seen_at) AS observed_at,
           t.fact_type, t.value_text
    FROM mkt_paid_ads a
    CROSS JOIN LATERAL (VALUES
      ('cta',              a.cta),
      ('url',              a.landing_url),
      ('campaign_message', a.headline)
    ) t(fact_type, value_text)
    WHERE a.id = p_ad_id AND t.value_text IS NOT NULL AND length(trim(t.value_text)) > 0
  ),
  ded AS (
    SELECT DISTINCT ON (fact_type, mkt_fact_norm_key(fact_type, value_text)) *
    FROM claims ORDER BY fact_type, mkt_fact_norm_key(fact_type, value_text), value_text
  ),
  ins AS (
    INSERT INTO mkt_observed_facts
      (fact_type, value_text, normalized_key, organization_id, paid_ad_id,
       source_type, source_id, extractor, extractor_version, confidence, observed_at)
    SELECT fact_type, left(trim(value_text), 2000), mkt_fact_norm_key(fact_type, value_text),
           organization_id, id, 'paid_ad', id, 'deterministic', 'live-v1', 0.9, observed_at
    FROM ded
    ON CONFLICT (source_type, source_id, fact_type, normalized_key, extractor) DO NOTHING
    RETURNING 1
  )
  SELECT count(*) INTO n FROM ins;
  RETURN n;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_emit_facts_paid_ad"(p_ad_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_emit_facts_paid_ad"(p_ad_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_emit_facts_visual_text(p_vt_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE n integer := 0;
BEGIN
  DELETE FROM mkt_observed_facts WHERE source_type='visual_text' AND source_id=p_vt_id;

  WITH src AS (
    SELECT v.id AS vt_id, v.content_post_id, cp.organization_id, cp.published_at,
           k.key AS json_key, elem AS raw_value
    FROM mkt_visual_text v
    JOIN mkt_content_posts cp ON cp.id = v.content_post_id
    CROSS JOIN LATERAL jsonb_each(v.structured) k(key, val)
    CROSS JOIN LATERAL jsonb_array_elements_text(
          CASE WHEN jsonb_typeof(k.val)='array' THEN k.val ELSE '[]'::jsonb END) elem
    WHERE v.id = p_vt_id AND v.structured IS NOT NULL
      AND k.key IN ('prices','offers','payment_plans','unit_types','districts',
                    'locations','phones','urls','ctas','dates','project_names',
                    'developer_names','amenities','selling_points')
      AND length(trim(elem)) > 0
  ),
  mapped AS (
    SELECT vt_id, content_post_id, organization_id, published_at,
           CASE json_key
             WHEN 'prices' THEN 'price'
             -- ROUTING: a non-commercial "offer" is a selling point, not an
             -- offer. Fixes historical rows on re-emit and guards against model
             -- drift going forward.
             WHEN 'offers' THEN CASE WHEN mkt_is_commercial_offer(raw_value)
                                     THEN 'offer' ELSE 'selling_point' END
             WHEN 'payment_plans'  THEN 'payment_plan'
             WHEN 'unit_types'     THEN 'unit_type'
             WHEN 'districts'      THEN 'district'
             WHEN 'locations'      THEN 'location'
             WHEN 'phones'         THEN 'phone'
             WHEN 'urls'           THEN 'url'
             WHEN 'ctas'           THEN 'cta'
             WHEN 'dates'          THEN 'delivery_date'
             WHEN 'project_names'  THEN 'project_name'
             WHEN 'developer_names' THEN 'developer_name'
             WHEN 'amenities'      THEN 'amenity'
             WHEN 'selling_points' THEN 'selling_point'
           END AS fact_type,
           trim(raw_value) AS value_text
    FROM src
  ),
  deduped AS (
    SELECT DISTINCT ON (fact_type, mkt_fact_norm_key(fact_type, value_text))
           vt_id, content_post_id, organization_id, published_at, fact_type, value_text
    FROM mapped WHERE fact_type IS NOT NULL
    ORDER BY fact_type, mkt_fact_norm_key(fact_type, value_text), value_text
  ),
  ins AS (
    INSERT INTO mkt_observed_facts
      (fact_type, value_text, value_num, value_unit, normalized_key, organization_id,
       content_post_id, source_type, source_id, extractor, extractor_version,
       confidence, observed_at)
    SELECT fact_type, left(value_text, 2000),
           CASE WHEN fact_type='price' THEN mkt_fact_num(value_text) END,
           CASE WHEN fact_type='price' AND mkt_fact_num(value_text) IS NOT NULL THEN 'SAR' END,
           mkt_fact_norm_key(fact_type, value_text),
           organization_id, content_post_id, 'visual_text', vt_id, 'ocr', 'live-v2',
           0.7, published_at
    FROM deduped
    ON CONFLICT (source_type, source_id, fact_type, normalized_key, extractor) DO NOTHING
    RETURNING 1
  )
  SELECT count(*) INTO n FROM ins;
  RETURN n;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_emit_facts_visual_text"(p_vt_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_emit_facts_visual_text"(p_vt_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_enqueue_attribution_rerun(p_org uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 10000)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_count int := 0; v_max int;
BEGIN
  SELECT COALESCE((SELECT (value)::int FROM public.mkt_settings WHERE key = 'max_attempts'), 5) INTO v_max;

  WITH active AS (
    SELECT DISTINCT (j.params->>'content_post_id')::uuid AS post_id
      FROM public.mkt_collection_jobs j
     WHERE j.kind = 'content_process' AND j.status IN ('queued','running')
       AND j.params ? 'content_post_id'
  ), picked AS (
    SELECT cp.id, cp.organization_id
      FROM public.mkt_content_posts cp
      JOIN public.mkt_content_enrichment e ON e.content_post_id = cp.id
     WHERE (p_org IS NULL OR cp.organization_id = p_org)
       AND cp.processing_status IN ('processed','partial','awaiting_intelligence')
       AND cp.availability = 'available'
       AND e.attribution_locked_at IS NULL
     ORDER BY cp.published_at DESC NULLS LAST
     LIMIT GREATEST(0, p_limit)
  ), ins AS (
    INSERT INTO public.mkt_collection_jobs (kind, provider, social_account_id, params, priority, max_attempts, requested_by, fallback_of)
    SELECT 'content_process', 'internal', NULL,
           jsonb_build_object('content_post_id', p.id, 'organization_id', p.organization_id,
                              'from', 'attribution_rerun', 'mode', 'narrow_only'),
           40, v_max, NULL, NULL
      FROM picked p
     WHERE NOT EXISTS (SELECT 1 FROM active a WHERE a.post_id = p.id)
    RETURNING 1
  )
  SELECT count(*) INTO v_count FROM ins;
  RETURN v_count;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_enqueue_attribution_rerun"(p_org uuid, p_limit integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_enqueue_attribution_rerun"(p_org uuid, p_limit integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_enqueue_campaign_summaries(p_org uuid, p_batch integer DEFAULT 4, p_max_jobs integer DEFAULT 10, p_min_members integer DEFAULT 1, p_force boolean DEFAULT false)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_jobs int := 0; v_ids uuid[];
BEGIN
  LOOP
    EXIT WHEN v_jobs >= p_max_jobs;
    SELECT array_agg(id) INTO v_ids FROM (
      SELECT c.id FROM mkt_campaigns c
      LEFT JOIN mkt_campaign_summaries su ON su.campaign_id = c.id
      WHERE c.organization_id = p_org
        AND c.member_count >= p_min_members
        AND (
          p_force
          OR su.id IS NULL
          OR su.status = 'failed'
          OR su.member_count_at_summary IS DISTINCT FROM c.member_count
          OR su.last_seen_at_at_summary IS DISTINCT FROM c.last_seen_at
        )
        AND NOT EXISTS (
          SELECT 1 FROM claude_jobs j
          WHERE j.kind = 'mkt_campaign_summary' AND j.status IN ('pending','running')
            AND j.payload->'campaign_ids' @> to_jsonb(c.id::text)
        )
      ORDER BY c.last_seen_at DESC NULLS LAST
      LIMIT GREATEST(1, p_batch)
    ) z;
    EXIT WHEN v_ids IS NULL OR array_length(v_ids,1) IS NULL;
    INSERT INTO claude_jobs(kind, payload, status)
    VALUES ('mkt_campaign_summary',
            jsonb_build_object('organization_id', p_org, 'campaign_ids', to_jsonb(v_ids)),
            'pending');
    v_jobs := v_jobs + 1;
  END LOOP;
  RETURN v_jobs;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_enqueue_campaign_summaries"(p_org uuid, p_batch integer, p_max_jobs integer, p_min_members integer, p_force boolean) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_enqueue_campaign_summaries"(p_org uuid, p_batch integer, p_max_jobs integer, p_min_members integer, p_force boolean) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_enqueue_content_processing(p_org uuid, p_limit integer DEFAULT 100, p_force boolean DEFAULT false)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_count int := 0; r record;
BEGIN
  FOR r IN
    SELECT cp.id FROM public.mkt_content_posts cp
    WHERE cp.organization_id = p_org
      AND (p_force OR cp.processing_status IN ('collected','failed','partial'))
      AND cp.availability = 'available'
    ORDER BY cp.published_at DESC NULLS LAST
    LIMIT GREATEST(0, p_limit)
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM public.mkt_collection_jobs j
      WHERE j.kind='content_process' AND j.status IN ('queued','running')
        AND (j.params->>'content_post_id')::uuid = r.id
    ) THEN
      PERFORM public.mkt_job_enqueue('content_process','internal',NULL,
        jsonb_build_object('content_post_id', r.id, 'organization_id', p_org), 45, NULL, NULL);
      v_count := v_count + 1;
    END IF;
  END LOOP;
  RETURN v_count;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_enqueue_content_processing"(p_org uuid, p_limit integer, p_force boolean) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_enqueue_content_processing"(p_org uuid, p_limit integer, p_force boolean) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_enqueue_due_accounts()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE r record; n int := 0; v_cap int; v_paused boolean;
BEGIN
  SELECT (value)::boolean INTO v_paused FROM public.mkt_settings WHERE key = 'collection_paused';
  IF COALESCE(v_paused, true) THEN RETURN 0; END IF;
  SELECT COALESCE((value)::int, 10) INTO v_cap FROM public.mkt_settings WHERE key = 'max_accounts_per_batch';

  PERFORM public.mkt_provider_resume_expired();

  FOR r IN
    SELECT d.* FROM (
      SELECT a.id, a.provider, a.last_incremental_at, a.last_metrics_at,
             public.mkt_incremental_due(
               a.last_incremental_at, a.cadence,
               (SELECT max(p.published_at) FROM public.mkt_content_posts p WHERE p.social_account_id = a.id)
             ) AS inc_due,
             -- a views check only when a post is actually due for one (7 / 30 days old)
             ((a.last_metrics_at IS NULL OR a.last_metrics_at < now() - interval '20 hours')
               AND EXISTS (SELECT 1 FROM public.mkt_posts_due_for_metrics(a.id, 1))) AS met_due
        FROM public.mkt_social_accounts a
        JOIN public.mkt_providers pr ON pr.provider_key = a.provider AND pr.is_enabled
       WHERE a.collection_enabled AND a.is_active AND a.provider IS NOT NULL
         AND (pr.paused_until IS NULL OR pr.paused_until <= now())
    ) d
    WHERE d.inc_due OR d.met_due
    ORDER BY LEAST(coalesce(d.last_incremental_at, '-infinity'::timestamptz),
                   coalesce(d.last_metrics_at,     '-infinity'::timestamptz))
    LIMIT v_cap
  LOOP
    IF r.inc_due THEN
      PERFORM public.mkt_job_enqueue('incremental', r.provider, r.id, '{"reason":"scheduled"}'::jsonb, 100);
      n := n + 1;
    END IF;
    IF r.met_due THEN
      PERFORM public.mkt_job_enqueue('post_metrics', r.provider, r.id, '{"reason":"scheduled"}'::jsonb, 120);
      n := n + 1;
    END IF;
  END LOOP;
  RETURN n;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_enqueue_due_accounts"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_enqueue_due_accounts"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_enqueue_intelligence(p_org uuid, p_batch integer DEFAULT 15, p_max_jobs integer DEFAULT 20)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_jobs int := 0; v_ids uuid[];
BEGIN
  LOOP
    EXIT WHEN v_jobs >= p_max_jobs;
    SELECT array_agg(id) INTO v_ids FROM (
      SELECT cp.id FROM mkt_content_posts cp
      WHERE cp.organization_id = p_org AND cp.processing_status = 'awaiting_intelligence'
        AND NOT EXISTS (
          SELECT 1 FROM claude_jobs j WHERE j.kind='mkt_content_enrichment' AND j.status IN ('pending','running')
            AND j.payload->'post_ids' @> to_jsonb(cp.id::text)
        )
      ORDER BY cp.published_at DESC NULLS LAST
      LIMIT GREATEST(1, p_batch)
    ) z;
    EXIT WHEN v_ids IS NULL OR array_length(v_ids,1) IS NULL;
    INSERT INTO claude_jobs(kind, payload, status)
    VALUES ('mkt_content_enrichment', jsonb_build_object('organization_id', p_org, 'post_ids', to_jsonb(v_ids)), 'pending');
    v_jobs := v_jobs + 1;
  END LOOP;
  RETURN v_jobs;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_enqueue_intelligence"(p_org uuid, p_batch integer, p_max_jobs integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_enqueue_intelligence"(p_org uuid, p_batch integer, p_max_jobs integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_enqueue_tiktok_redownloads(p_max_jobs integer DEFAULT 3)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE r record; n integer := 0;
BEGIN
  -- Never while collection is stopped: this path costs money.
  IF NOT EXISTS (SELECT 1 FROM public.mkt_providers pr
                  WHERE pr.provider_key = 'apify' AND pr.is_enabled
                    AND (pr.paused_until IS NULL OR pr.paused_until <= now())) THEN
    RETURN 0;
  END IF;

  FOR r IN
    SELECT a.id
      FROM public.mkt_social_accounts a
     WHERE a.platform = 'tiktok' AND a.provider = 'apify' AND a.is_active AND a.collection_enabled
       AND EXISTS (SELECT 1 FROM public.mkt_tiktok_videos_missing(a.id, 1, 3))
       AND NOT EXISTS (SELECT 1 FROM public.mkt_collection_jobs j
                        WHERE j.social_account_id = a.id AND j.params->>'mode' = 'tiktok_redownload'
                          AND (j.status IN ('queued', 'running') OR j.created_at > now() - interval '20 hours'))
     ORDER BY a.id
     LIMIT GREATEST(0, p_max_jobs)
  LOOP
    PERFORM public.mkt_job_enqueue('backfill', 'apify', r.id,
      jsonb_build_object('mode', 'tiktok_redownload', 'limit', 25, 'reason', 'sweep'), 90);
    n := n + 1;
  END LOOP;
  RETURN n;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_enqueue_tiktok_redownloads"(p_max_jobs integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_enqueue_tiktok_redownloads"(p_max_jobs integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_enrichment_upsert(p_post uuid, p_model text, p_rule_version text, p_org uuid, p_developer uuid, p_marketer uuid, p_primary_project uuid, p_candidates jsonb, p_result jsonb, p_cost numeric, p_status text, p_failure text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_id uuid;
BEGIN
  INSERT INTO public.mkt_content_enrichment(content_post_id,model,rule_version,organization_id,developer_id,marketer_id,primary_project_id,candidate_projects,result,cost_usd,status,failure_reason)
  VALUES (p_post,p_model,p_rule_version,p_org,p_developer,p_marketer,p_primary_project,COALESCE(p_candidates,'[]'::jsonb),COALESCE(p_result,'{}'::jsonb),COALESCE(p_cost,0),COALESCE(p_status,'done'),p_failure)
  ON CONFLICT (content_post_id) DO UPDATE SET
    model=EXCLUDED.model, rule_version=EXCLUDED.rule_version, organization_id=EXCLUDED.organization_id,
    developer_id=EXCLUDED.developer_id, marketer_id=EXCLUDED.marketer_id,
    primary_project_id = CASE WHEN mkt_content_enrichment.attribution_locked_at IS NOT NULL
                              THEN mkt_content_enrichment.primary_project_id
                              ELSE EXCLUDED.primary_project_id END,
    candidate_projects=EXCLUDED.candidate_projects, result=EXCLUDED.result, cost_usd=EXCLUDED.cost_usd,
    status=EXCLUDED.status, failure_reason=EXCLUDED.failure_reason, updated_at=now()
  RETURNING id INTO v_id;
  RETURN v_id;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_enrichment_upsert"(p_post uuid, p_model text, p_rule_version text, p_org uuid, p_developer uuid, p_marketer uuid, p_primary_project uuid, p_candidates jsonb, p_result jsonb, p_cost numeric, p_status text, p_failure text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_enrichment_upsert"(p_post uuid, p_model text, p_rule_version text, p_org uuid, p_developer uuid, p_marketer uuid, p_primary_project uuid, p_candidates jsonb, p_result jsonb, p_cost numeric, p_status text, p_failure text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_fact_belongs_to_project(p_fact_project uuid, p_fact_post uuid, p_project uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT p_project IS NULL
      OR p_fact_project = p_project
      OR EXISTS (SELECT 1 FROM mkt_content_attributions a
                 WHERE a.content_post_id = p_fact_post
                   AND a.project_id = p_project
                   AND a.review_status IN ('auto_accepted','confirmed'));
$function$;
REVOKE ALL ON FUNCTION public."mkt_fact_belongs_to_project"(p_fact_project uuid, p_fact_post uuid, p_project uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_fact_belongs_to_project"(p_fact_project uuid, p_fact_post uuid, p_project uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_fact_norm_key(p_fact_type text, p_value text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT CASE p_fact_type
    -- identifiers collapse to their identity, so one phone written three ways
    -- ("920033158", "9200 33 158") is ONE value, not three
    WHEN 'phone' THEN coalesce(nullif(regexp_replace(p_value, '[^0-9]', '', 'g'), ''),
                               left(lower(p_value), 300))
    WHEN 'url'   THEN left(regexp_replace(
                         regexp_replace(lower(trim(p_value)), '^https?://(www\.)?', ''),
                         '/+$', ''), 300)
    ELSE left(lower(regexp_replace(p_value, '\s+', ' ', 'g')), 300)
  END;
$function$;
REVOKE ALL ON FUNCTION public."mkt_fact_norm_key"(p_fact_type text, p_value text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.mkt_fact_num(p_value text)
 RETURNS numeric
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT nullif(regexp_replace(
    coalesce((regexp_match(replace(replace(p_value, ',', ''), ' ', ''), '\d{4,}'))[1], ''),
    '[^0-9]', '', 'g'), '')::numeric;
$function$;
REVOKE ALL ON FUNCTION public."mkt_fact_num"(p_value text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.mkt_fact_top(p_fact_type text, p_limit integer DEFAULT 20, p_from date DEFAULT NULL::date, p_to date DEFAULT NULL::date, p_org uuid DEFAULT NULL::uuid, p_project uuid DEFAULT NULL::uuid, p_min_conf numeric DEFAULT 0.0)
 RETURNS TABLE(normalized_key text, sample_value text, observations bigint, distinct_posts bigint, distinct_orgs bigint, first_seen timestamp with time zone, last_seen timestamp with time zone, share_pct numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH scoped AS (
    SELECT f.* FROM mkt_observed_facts f
    WHERE f.fact_type = p_fact_type
      AND f.confidence >= coalesce(p_min_conf, 0)
      AND (p_from IS NULL OR f.observed_at >= p_from)
      AND (p_to   IS NULL OR f.observed_at <  (p_to + 1))
      AND (p_org  IS NULL OR f.organization_id = p_org)
      AND mkt_fact_belongs_to_project(f.project_id, f.content_post_id, p_project)
  ), tot AS (SELECT count(*)::numeric AS n FROM scoped)
  SELECT s.normalized_key,
         (array_agg(s.value_text ORDER BY length(s.value_text) DESC))[1],
         count(*), count(DISTINCT s.content_post_id), count(DISTINCT s.organization_id),
         min(s.observed_at), max(s.observed_at),
         round(100 * count(*) / nullif((SELECT n FROM tot), 0), 2)
  FROM scoped s GROUP BY s.normalized_key
  ORDER BY 3 DESC, 7 DESC NULLS LAST
  LIMIT greatest(1, coalesce(p_limit, 20));
$function$;
REVOKE ALL ON FUNCTION public."mkt_fact_top"(p_fact_type text, p_limit integer, p_from date, p_to date, p_org uuid, p_project uuid, p_min_conf numeric) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_fact_top"(p_fact_type text, p_limit integer, p_from date, p_to date, p_org uuid, p_project uuid, p_min_conf numeric) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_fact_trend(p_fact_type text, p_bucket text DEFAULT 'month'::text, p_from date DEFAULT NULL::date, p_to date DEFAULT NULL::date, p_org uuid DEFAULT NULL::uuid, p_project uuid DEFAULT NULL::uuid, p_district text DEFAULT NULL::text, p_min_conf numeric DEFAULT 0.0)
 RETURNS TABLE(bucket_start date, observations bigint, distinct_values bigint, numeric_count bigint, min_value numeric, max_value numeric, avg_value numeric, median_value numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH scoped AS (
    SELECT f.* FROM mkt_observed_facts f
    WHERE f.fact_type = p_fact_type
      AND f.observed_at IS NOT NULL
      AND f.confidence >= coalesce(p_min_conf, 0)
      AND (p_from IS NULL OR f.observed_at >= p_from)
      AND (p_to   IS NULL OR f.observed_at <  (p_to + 1))
      AND (p_org  IS NULL OR f.organization_id = p_org)
      AND mkt_fact_belongs_to_project(f.project_id, f.content_post_id, p_project)
      AND (p_district IS NULL OR EXISTS (
            SELECT 1 FROM mkt_observed_facts d
            WHERE d.content_post_id = f.content_post_id
              AND d.fact_type = 'district'
              AND d.normalized_key = mkt_fact_norm_key('district', p_district)))
  )
  SELECT date_trunc(coalesce(p_bucket,'month'), observed_at)::date,
         count(*), count(DISTINCT normalized_key), count(value_num),
         min(value_num), max(value_num), round(avg(value_num), 2),
         percentile_cont(0.5) WITHIN GROUP (ORDER BY value_num)
  FROM scoped GROUP BY 1 ORDER BY 1;
$function$;
REVOKE ALL ON FUNCTION public."mkt_fact_trend"(p_fact_type text, p_bucket text, p_from date, p_to date, p_org uuid, p_project uuid, p_district text, p_min_conf numeric) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_fact_trend"(p_fact_type text, p_bucket text, p_from date, p_to date, p_org uuid, p_project uuid, p_district text, p_min_conf numeric) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_freshness_scan()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE r record; v_org int:=0; v_gap int:=0; v_prov int:=0; v_ads int:=0; v_met int:=0;
  org_h numeric := mkt_setting_num('ops_org_stale_hours',26);
  prov_h numeric := mkt_setting_num('ops_provider_stale_hours',26);
  ads_h numeric := mkt_setting_num('ops_ads_stale_hours',48);
  met_h numeric := mkt_setting_num('ops_metrics_stale_hours',48);
BEGIN
  FOR r IN
    SELECT o.id, COALESCE(o.name_ar,o.name_en) nm, max(a.last_synced_at) ls
    FROM mkt_organizations o JOIN mkt_social_accounts a ON a.organization_id=o.id AND a.collection_enabled
    GROUP BY o.id, nm
  LOOP
    IF r.ls IS NULL OR r.ls < now() - (org_h * interval '1 hour') THEN
      PERFORM mkt_alert_emit('org_stale', 'org_stale:'||r.id, 'مؤسسة متوقفة عن التجميع — '||COALESCE(r.nm,'?'),
        'warning','organization',r.id::text, 'آخر تجميع ناجح: '||COALESCE(r.ls::text,'never'),
        jsonb_build_object('last_synced_at', r.ls, 'threshold_hours', org_h));
      v_org := v_org + 1;
      IF r.ls IS NOT NULL AND r.ls < now() - (org_h * 3 * interval '1 hour') THEN
        PERFORM mkt_alert_emit('freshness_gap','freshness_gap:'||r.id,'فجوة طويلة في التجميع — '||COALESCE(r.nm,'?'),
          'critical','organization',r.id::text,'لا يوجد تجميع منذ '||round(EXTRACT(EPOCH FROM (now()-r.ls))/3600)||' ساعة',
          jsonb_build_object('last_synced_at', r.ls));
        v_gap := v_gap + 1;
      END IF;
    ELSE
      PERFORM mkt_alert_resolve('org_stale', r.id::text);
      PERFORM mkt_alert_resolve('freshness_gap', r.id::text);
    END IF;
    IF EXISTS (SELECT 1 FROM mkt_social_accounts a WHERE a.organization_id=r.id AND a.collection_enabled
              AND (a.last_metrics_at IS NULL OR a.last_metrics_at < now() - (met_h * interval '1 hour'))) THEN
      PERFORM mkt_alert_emit('metrics_stale','metrics_stale:'||r.id,'مقاييس قديمة — '||COALESCE(r.nm,'?'),
        'info','organization',r.id::text,NULL,jsonb_build_object('threshold_hours', met_h));
      v_met := v_met + 1;
    ELSE
      PERFORM mkt_alert_resolve('metrics_stale', r.id::text);
    END IF;
  END LOOP;

  FOR r IN
    SELECT o.id, COALESCE(o.name_ar,o.name_en) nm, max(pa.last_seen_at) ls, count(*) c
    FROM mkt_organizations o JOIN mkt_paid_ads pa ON pa.organization_id=o.id
    WHERE o.meta_confirmed GROUP BY o.id, nm
  LOOP
    IF r.c > 0 AND (r.ls IS NULL OR r.ls < now() - (ads_h * interval '1 hour')) THEN
      PERFORM mkt_alert_emit('ads_stale','ads_stale:'||r.id,'إعلانات لم تُحدَّث — '||COALESCE(r.nm,'?'),
        'warning','organization',r.id::text,'أحدث ظهور: '||COALESCE(r.ls::text,'?'),jsonb_build_object('last_seen_at', r.ls, 'ad_count', r.c));
      v_ads := v_ads + 1;
    ELSE
      PERFORM mkt_alert_resolve('ads_stale', r.id::text);
    END IF;
  END LOOP;

  FOR r IN SELECT provider_key pk, display_name dn FROM mkt_providers WHERE is_enabled LOOP
    IF NOT EXISTS (SELECT 1 FROM mkt_ingestion_runs x WHERE x.provider=r.pk AND x.status IN ('succeeded','partial') AND x.started_at > now() - (prov_h * interval '1 hour'))
       AND EXISTS (SELECT 1 FROM mkt_ingestion_runs x WHERE x.provider=r.pk) THEN
      PERFORM mkt_alert_emit('provider_no_data','provider_no_data:'||r.pk,'مزوّد لا يُرجع بيانات — '||r.dn,
        'warning','provider',r.pk,'لا تشغيل ناجح خلال '||prov_h||' ساعة',jsonb_build_object('threshold_hours', prov_h));
      v_prov := v_prov + 1;
    ELSE
      PERFORM mkt_alert_resolve('provider_no_data', r.pk);
    END IF;
  END LOOP;

  RETURN jsonb_build_object('org_stale',v_org,'freshness_gap',v_gap,'provider_no_data',v_prov,'ads_stale',v_ads,'metrics_stale',v_met);
END $function$;
REVOKE ALL ON FUNCTION public."mkt_freshness_scan"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_freshness_scan"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_generate_content_tasks(p_content_item_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_item public.mkt_content_items%ROWTYPE;
  v_steps text[][]; v_prev uuid; v_id uuid; v_n int := 0; i int;
  v_type text; v_title_ar text;
BEGIN
  SELECT * INTO v_item FROM public.mkt_content_items WHERE id=p_content_item_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'content item % not found', p_content_item_id; END IF;
  IF EXISTS (SELECT 1 FROM public.mkt_content_tasks WHERE content_item_id=p_content_item_id) THEN
    RETURN 0;   -- idempotent: never duplicate a checklist
  END IF;

  IF v_item.content_type IN ('carousel','static_image','infographic','paid_image_ad') THEN
    v_steps := ARRAY[
      ARRAY['write_brief','كتابة الموجز'], ARRAY['write_copy','كتابة نص الشرائح'],
      ARRAY['approve_script','اعتماد النص'], ARRAY['design_slides','تصميم الشرائح'],
      ARRAY['review_design','مراجعة التصميم'], ARRAY['revisions','تنفيذ التعديلات'],
      ARRAY['approve_final','الاعتماد النهائي'], ARRAY['schedule_publication','جدولة النشر'],
      ARRAY['record_performance','تسجيل الأداء']];
  ELSE
    v_steps := ARRAY[
      ARRAY['write_brief','كتابة الموجز'], ARRAY['write_script','كتابة السيناريو'],
      ARRAY['approve_script','اعتماد السيناريو'], ARRAY['prepare_assets','تجهيز المواد الخام'],
      ARRAY['record','التصوير'], ARRAY['edit_video','مونتاج الفيديو'],
      ARRAY['review_video','مراجعة الفيديو'], ARRAY['revisions','تنفيذ التعديلات'],
      ARRAY['write_caption','كتابة التعليق'], ARRAY['approve_final','الاعتماد النهائي'],
      ARRAY['schedule_publication','جدولة النشر'], ARRAY['record_performance','تسجيل الأداء']];
  END IF;

  FOR i IN 1 .. array_length(v_steps,1) LOOP
    v_type := v_steps[i][1]; v_title_ar := v_steps[i][2];
    INSERT INTO public.mkt_content_tasks
      (title, task_type, content_item_id, campaign_id, project_id, due_date,
       depends_on_task_id, sort_order, created_by_user_id,
       status, blocked_reason)
    VALUES (v_title_ar, v_type, p_content_item_id, v_item.campaign_id, v_item.project_id,
            v_item.due_date, v_prev, i, v_item.created_by_user_id,
            CASE WHEN v_prev IS NULL THEN 'not_started' ELSE 'blocked' END,
            CASE WHEN v_prev IS NULL THEN NULL ELSE 'في انتظار إنهاء المهمة السابقة' END)
    RETURNING id INTO v_id;
    v_prev := v_id; v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_generate_content_tasks"(p_content_item_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_generate_content_tasks"(p_content_item_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_generate_deliverable_tasks(p_deliverable_id uuid, p_replace boolean DEFAULT false)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  d record; tkey text; s record; n int := 0;
  v_id uuid; v_map jsonb := '{}'::jsonb; v_dep uuid;
BEGIN
  SELECT * INTO d FROM public.mkt_content_deliverables WHERE id = p_deliverable_id;
  IF d IS NULL THEN RAISE EXCEPTION 'deliverable not found' USING ERRCODE='no_data_found'; END IF;

  tkey := COALESCE(d.workflow_template_key,
                   (SELECT key FROM public.mkt_workflow_templates
                     WHERE format = d.format AND is_active LIMIT 1));
  IF tkey IS NULL THEN
    RAISE EXCEPTION 'no workflow template for format "%" — pick one explicitly', d.format
      USING ERRCODE='no_data_found';
  END IF;

  IF p_replace THEN
    DELETE FROM public.mkt_content_tasks
     WHERE deliverable_id = p_deliverable_id
       AND step_key IS NOT NULL
       AND status = 'not_started'
       AND completed_at IS NULL;
  END IF;

  FOR s IN SELECT * FROM public.mkt_workflow_steps WHERE template_key = tkey ORDER BY sort_order LOOP
    v_dep := NULLIF(v_map ->> s.depends_on_step_key, '')::uuid;
    v_id := NULL;

    INSERT INTO public.mkt_content_tasks
      (title, task_type, content_item_id, deliverable_id, project_id, status, priority,
       sort_order, template_key, step_key, artifact_type, depends_on_task_id,
       assigned_user_id, created_by_user_id)
    VALUES
      (s.label_ar, s.task_type, d.content_item_id, p_deliverable_id,
       (SELECT project_id FROM public.mkt_content_items WHERE id = d.content_item_id),
       CASE WHEN s.depends_on_step_key IS NULL THEN 'not_started' ELSE 'blocked' END,
       'normal', s.sort_order, tkey, s.step_key, s.artifact_type, v_dep,
       CASE WHEN s.role_key = 'owner' THEN d.owner_user_id ELSE NULL END,
       d.created_by_user_id)
    ON CONFLICT (deliverable_id, step_key)
      WHERE deliverable_id IS NOT NULL AND step_key IS NOT NULL
      DO NOTHING
    RETURNING id INTO v_id;

    IF v_id IS NULL THEN
      SELECT id INTO v_id FROM public.mkt_content_tasks
       WHERE deliverable_id = p_deliverable_id AND step_key = s.step_key;
    ELSE
      n := n + 1;
    END IF;
    v_map := v_map || jsonb_build_object(s.step_key, v_id);
  END LOOP;

  UPDATE public.mkt_content_deliverables
     SET workflow_template_key = tkey, updated_at = now()
   WHERE id = p_deliverable_id AND workflow_template_key IS DISTINCT FROM tkey;

  RETURN n;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_generate_deliverable_tasks"(p_deliverable_id uuid, p_replace boolean) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_generate_deliverable_tasks"(p_deliverable_id uuid, p_replace boolean) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_generate_trend_insights(p_window_days integer DEFAULT 30, p_min_prior integer DEFAULT 5, p_change_pct numeric DEFAULT 30)
 RETURNS TABLE(kind text, emitted integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_now      date := current_date;
  v_cur_from date := current_date - p_window_days;
  v_prv_from date := current_date - (p_window_days * 2);
  v_period   text := to_char(current_date, 'YYYY-MM');
  v_n        int;
BEGIN
  -- ── 1. Posting frequency changed (org) ────────────────────────────────────
  WITH windows AS (
    SELECT cp.organization_id,
           count(*) FILTER (WHERE cp.published_at >= v_cur_from) AS cur,
           count(*) FILTER (WHERE cp.published_at >= v_prv_from AND cp.published_at < v_cur_from) AS prv
    FROM mkt_content_posts cp
    WHERE cp.published_at >= v_prv_from AND cp.organization_id IS NOT NULL
    GROUP BY cp.organization_id
  ),
  scored AS (
    SELECT w.*, o.name_en, o.name_ar,
           round(100.0 * (w.cur - w.prv) / nullif(w.prv,0), 1) AS pct
    FROM windows w JOIN mkt_organizations o ON o.id = w.organization_id
    WHERE w.prv >= p_min_prior
      AND abs(round(100.0 * (w.cur - w.prv) / nullif(w.prv,0), 1)) >= p_change_pct
  )
  SELECT count(*) INTO v_n FROM (
    SELECT mkt_insight_emit(
      'posting_frequency_change', 'pfc:' || organization_id::text || ':' || v_period,
      coalesce(name_ar, name_en) || ' — ' ||
        CASE WHEN pct > 0 THEN 'ارتفع النشر ' ELSE 'انخفض النشر ' END || abs(pct)::text || '%',
      NULL, CASE WHEN pct > 0 THEN 'opportunity' ELSE 'warning' END,
      organization_id, NULL, NULL,
      jsonb_build_object('rule','posting_frequency_change',
        'current_window_posts', cur, 'prior_window_posts', prv,
        'change_pct', pct, 'window_days', p_window_days,
        'window_current', jsonb_build_array(v_cur_from, v_now),
        'window_prior', jsonb_build_array(v_prv_from, v_cur_from),
        'threshold_pct', p_change_pct, 'min_prior_posts', p_min_prior))
    AS emitted_id FROM scored) z WHERE z.emitted_id IS NOT NULL;
  kind := 'posting_frequency_change'; emitted := v_n; RETURN NEXT;

  -- ── 2. Advertiser gone inactive ───────────────────────────────────────────
  WITH prior_active AS (
    SELECT cp.organization_id, count(*) AS prv, max(cp.published_at) AS last_post
    FROM mkt_content_posts cp
    WHERE cp.published_at >= v_now - (p_window_days * 4) AND cp.published_at < v_cur_from
      AND cp.organization_id IS NOT NULL
    GROUP BY cp.organization_id HAVING count(*) >= p_min_prior
  ),
  silent AS (
    SELECT pa.*, o.name_en, o.name_ar FROM prior_active pa
    JOIN mkt_organizations o ON o.id = pa.organization_id
    WHERE NOT EXISTS (SELECT 1 FROM mkt_content_posts c2
                      WHERE c2.organization_id = pa.organization_id AND c2.published_at >= v_cur_from)
      AND NOT EXISTS (SELECT 1 FROM mkt_paid_ads a2
                      WHERE a2.organization_id = pa.organization_id
                        AND coalesce(a2.platform_started_at, a2.first_seen_at) >= v_cur_from)
  )
  SELECT count(*) INTO v_n FROM (
    SELECT mkt_insight_emit(
      'advertiser_inactive', 'inact:' || organization_id::text || ':' || v_period,
      coalesce(name_ar, name_en) || ' — توقّف النشاط التسويقي',
      NULL, 'warning', organization_id, NULL, NULL,
      jsonb_build_object('rule','advertiser_inactive',
        'posts_in_prior_period', prv, 'last_post_at', last_post,
        'silent_since_days', p_window_days, 'checked_organic_and_paid', true,
        'min_prior_posts', p_min_prior))
    AS emitted_id FROM silent) z WHERE z.emitted_id IS NOT NULL;
  kind := 'advertiser_inactive'; emitted := v_n; RETURN NEXT;

  -- ── 3. Platform shift ─────────────────────────────────────────────────────
  WITH pw AS (
    SELECT cp.organization_id, cp.platform,
           count(*) FILTER (WHERE cp.published_at >= v_cur_from) AS cur,
           count(*) FILTER (WHERE cp.published_at >= v_prv_from AND cp.published_at < v_cur_from) AS prv
    FROM mkt_content_posts cp
    WHERE cp.published_at >= v_prv_from AND cp.organization_id IS NOT NULL
    GROUP BY 1,2
  ),
  shifted AS (
    SELECT pw.*, o.name_en, o.name_ar,
           round((pw.cur::numeric) / nullif(pw.prv,0), 2) AS ratio
    FROM pw JOIN mkt_organizations o ON o.id = pw.organization_id
    WHERE pw.prv >= 3 AND (pw.cur >= pw.prv * 2 OR pw.cur * 2 <= pw.prv)
  )
  SELECT count(*) INTO v_n FROM (
    SELECT mkt_insight_emit(
      'platform_shift',
      'pshift:' || organization_id::text || ':' || platform || ':' || v_period,
      coalesce(name_ar, name_en) || ' — ' || platform || ': ' ||
        CASE WHEN ratio >= 2 THEN 'تضاعف النشاط' ELSE 'تراجع النشاط للنصف' END,
      NULL, CASE WHEN ratio >= 2 THEN 'opportunity' ELSE 'info' END,
      organization_id, NULL, NULL,
      jsonb_build_object('rule','platform_shift', 'platform', platform,
        'current_window_posts', cur, 'prior_window_posts', prv, 'ratio', ratio,
        'window_days', p_window_days, 'min_prior_posts', 3))
    AS emitted_id FROM shifted) z WHERE z.emitted_id IS NOT NULL;
  kind := 'platform_shift'; emitted := v_n; RETURN NEXT;

  -- ── 4. Messaging shift ────────────────────────────────────────────────────
  WITH fw AS (
    SELECT f.organization_id, f.fact_type,
           count(*) FILTER (WHERE f.observed_at >= v_cur_from) AS cur,
           count(*) FILTER (WHERE f.observed_at >= v_prv_from AND f.observed_at < v_cur_from) AS prv
    FROM mkt_observed_facts f
    WHERE f.observed_at >= v_prv_from AND f.organization_id IS NOT NULL
      AND f.fact_type IN ('payment_plan','financing','offer','content_type','price')
    GROUP BY 1,2
  ),
  shifted AS (
    SELECT fw.*, o.name_en, o.name_ar,
           round(100.0 * (fw.cur - fw.prv) / nullif(fw.prv,0), 1) AS pct
    FROM fw JOIN mkt_organizations o ON o.id = fw.organization_id
    WHERE fw.prv >= 3 AND abs(round(100.0 * (fw.cur - fw.prv) / nullif(fw.prv,0), 1)) >= 50
  )
  SELECT count(*) INTO v_n FROM (
    SELECT mkt_insight_emit(
      'messaging_shift',
      'mshift:' || organization_id::text || ':' || fact_type || ':' || v_period,
      coalesce(name_ar, name_en) || ' — ' ||
        CASE WHEN pct > 0 THEN 'تزايد استخدام ' ELSE 'تراجع استخدام ' END || fact_type ||
        ' (' || abs(pct)::text || '%)',
      NULL, 'info', organization_id, NULL, NULL,
      jsonb_build_object('rule','messaging_shift', 'fact_type', fact_type,
        'current_window_observations', cur, 'prior_window_observations', prv,
        'change_pct', pct, 'window_days', p_window_days,
        'threshold_pct', 50, 'min_prior_observations', 3))
    AS emitted_id FROM shifted) z WHERE z.emitted_id IS NOT NULL;
  kind := 'messaging_shift'; emitted := v_n; RETURN NEXT;

  -- ── 5. New COMMERCIAL offer detected (noise-filtered) ─────────────────────
  WITH first_seen AS (
    SELECT f.organization_id, f.fact_type,
           -- punctuation-insensitive novelty key: "تحكم ذكي - X" and
           -- "تحكم ذكي / X" are ONE claim
           regexp_replace(lower(f.normalized_key), '[^[:alnum:][:space:]؀-ۿ]', '', 'g') AS novelty_key,
           min(f.observed_at) AS first_at,
           (array_agg(f.value_text ORDER BY f.observed_at))[1] AS sample_value,
           (array_agg(f.id ORDER BY f.observed_at))[1] AS sample_fact_id,
           (array_agg(f.content_post_id ORDER BY f.observed_at))[1] AS sample_post_id
    FROM mkt_observed_facts f
    WHERE f.fact_type IN ('offer','financing','payment_plan')
      AND f.organization_id IS NOT NULL
      -- financing/payment_plan are inherently commercial; a bare `offer` must
      -- carry a commercial signal or it is a tagline, not an offer.
      AND (f.fact_type IN ('financing','payment_plan')
           OR f.value_text ~ '[0-9]'
           OR f.value_text ~* '(%|ريال|SAR|تقسيط|دفعة|خصم|تمويل|مجان|كاش|قسط|عرض خاص)')
    GROUP BY 1,2,3
  ),
  org_history AS (
    SELECT organization_id, min(observed_at) AS org_first_fact
    FROM mkt_observed_facts WHERE organization_id IS NOT NULL GROUP BY 1
  ),
  novel AS (
    SELECT fs.*, o.name_en, o.name_ar FROM first_seen fs
    JOIN mkt_organizations o ON o.id = fs.organization_id
    JOIN org_history h ON h.organization_id = fs.organization_id
    WHERE fs.first_at >= v_cur_from AND h.org_first_fact < v_cur_from
  )
  SELECT count(*) INTO v_n FROM (
    SELECT mkt_insight_emit(
      'new_offer_detected',
      'newoffer:' || organization_id::text || ':' || fact_type || ':' || left(novelty_key, 120),
      coalesce(name_ar, name_en) || ' — عرض جديد: ' || left(sample_value, 80),
      sample_value, 'opportunity', organization_id, NULL, NULL,
      jsonb_build_object('rule','new_offer_detected', 'fact_type', fact_type,
        'value', sample_value, 'novelty_key', novelty_key, 'first_observed_at', first_at,
        'source_fact_id', sample_fact_id, 'source_post_id', sample_post_id,
        'commercial_signal_required', fact_type = 'offer', 'window_days', p_window_days))
    AS emitted_id FROM novel) z WHERE z.emitted_id IS NOT NULL;
  kind := 'new_offer_detected'; emitted := v_n; RETURN NEXT;

  -- ── 6. New marketer on a project (import-safe) ────────────────────────────
  -- Requires a PRIOR marketer link on the same project, observed >= 1 day
  -- earlier. The first marketer we ever record cannot be called "new" — we just
  -- started looking. Only a genuine ADDITION fires.
  WITH entered AS (
    SELECT po.project_id, po.organization_id, po.relationship_type,
           po.first_observed_at, po.confidence, po.human_confirmed,
           o.name_en, o.name_ar, r.data->>'project_name' AS project_name,
           (SELECT min(p2.first_observed_at) FROM mkt_project_organizations p2
             WHERE p2.project_id = po.project_id
               AND p2.relationship_type IN ('authorized_marketer','observed_marketer')
               AND p2.organization_id <> po.organization_id) AS prior_marketer_at
    FROM mkt_project_organizations po
    JOIN mkt_organizations o ON o.id = po.organization_id
    LEFT JOIN unified_records r ON r.id = po.project_id
    WHERE po.relationship_type IN ('authorized_marketer','observed_marketer')
      AND po.first_observed_at >= v_cur_from
  ),
  additions AS (
    SELECT * FROM entered
    WHERE prior_marketer_at IS NOT NULL
      AND prior_marketer_at < first_observed_at - interval '1 day'
  )
  SELECT count(*) INTO v_n FROM (
    SELECT mkt_insight_emit(
      'new_marketer',
      'newmkt:' || project_id::text || ':' || organization_id::text || ':' || relationship_type,
      'مسوّق جديد على ' || coalesce(project_name, 'مشروع') || ' — ' || coalesce(name_ar, name_en),
      NULL, 'opportunity', organization_id, project_id, NULL,
      jsonb_build_object('rule','new_marketer', 'relationship_type', relationship_type,
        'first_observed_at', first_observed_at,
        'prior_marketer_first_observed_at', prior_marketer_at,
        'link_confidence', confidence, 'human_confirmed', human_confirmed,
        'guard', 'requires an existing marketer on the project >= 1 day earlier, '
              || 'so a bulk import cannot be reported as arrivals',
        'window_days', p_window_days))
    AS emitted_id FROM additions) z WHERE z.emitted_id IS NOT NULL;
  kind := 'new_marketer'; emitted := v_n; RETURN NEXT;

  -- ── 7. Advertised price movement ──────────────────────────────────────────
  WITH pw AS (
    SELECT f.organization_id,
           avg(f.value_num) FILTER (WHERE f.observed_at >= v_now - (p_window_days*3)) AS cur_avg,
           count(*)         FILTER (WHERE f.observed_at >= v_now - (p_window_days*3)) AS cur_n,
           avg(f.value_num) FILTER (WHERE f.observed_at >= v_now - (p_window_days*6)
                                      AND f.observed_at <  v_now - (p_window_days*3)) AS prv_avg,
           count(*)         FILTER (WHERE f.observed_at >= v_now - (p_window_days*6)
                                      AND f.observed_at <  v_now - (p_window_days*3)) AS prv_n
    FROM mkt_observed_facts f
    WHERE f.fact_type = 'price' AND f.value_num IS NOT NULL
      AND f.organization_id IS NOT NULL AND f.observed_at >= v_now - (p_window_days*6)
    GROUP BY 1
  ),
  moved AS (
    SELECT pw.*, o.name_en, o.name_ar,
           round(100.0 * (pw.cur_avg - pw.prv_avg) / nullif(pw.prv_avg,0), 1) AS pct
    FROM pw JOIN mkt_organizations o ON o.id = pw.organization_id
    WHERE pw.cur_n >= 2 AND pw.prv_n >= 2
      AND abs(round(100.0 * (pw.cur_avg - pw.prv_avg) / nullif(pw.prv_avg,0), 1)) >= 10
  )
  SELECT count(*) INTO v_n FROM (
    SELECT mkt_insight_emit(
      'price_movement', 'pmove:' || organization_id::text || ':' || v_period,
      coalesce(name_ar, name_en) || ' — ' ||
        CASE WHEN pct > 0 THEN 'ارتفاع الأسعار المعلنة ' ELSE 'انخفاض الأسعار المعلنة ' END
        || abs(pct)::text || '%',
      NULL, 'info', organization_id, NULL, NULL,
      jsonb_build_object('rule','price_movement',
        'current_avg', round(cur_avg), 'prior_avg', round(prv_avg),
        'current_observations', cur_n, 'prior_observations', prv_n,
        'change_pct', pct, 'currency', 'SAR', 'window_days', p_window_days * 3,
        'threshold_pct', 10, 'min_observations_each_side', 2))
    AS emitted_id FROM moved) z WHERE z.emitted_id IS NOT NULL;
  kind := 'price_movement'; emitted := v_n; RETURN NEXT;

  RETURN;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_generate_trend_insights"(p_window_days integer, p_min_prior integer, p_change_pct numeric) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_generate_trend_insights"(p_window_days integer, p_min_prior integer, p_change_pct numeric) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_goal_actual(p_goal_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE g record; v numeric; n int; v_last date;
BEGIN
  SELECT * INTO g FROM public.mkt_goals WHERE id = p_goal_id;
  IF g IS NULL THEN RETURN NULL; END IF;

  SELECT count(*), max(measured_at) INTO n, v_last
    FROM public.mkt_goal_measurements WHERE goal_id = p_goal_id;

  IF n = 0 THEN
    RETURN jsonb_build_object('value', NULL, 'measurements', 0, 'is_measured', false,
      'method', g.aggregation_method, 'last_measured_at', NULL);
  END IF;

  v := CASE COALESCE(g.aggregation_method, 'latest')
    WHEN 'sum'     THEN (SELECT sum(value)  FROM public.mkt_goal_measurements WHERE goal_id=p_goal_id)
    WHEN 'average' THEN (SELECT avg(value)  FROM public.mkt_goal_measurements WHERE goal_id=p_goal_id)
    WHEN 'rate'    THEN (SELECT value FROM public.mkt_goal_measurements
                          WHERE goal_id=p_goal_id ORDER BY measured_at DESC, created_at DESC LIMIT 1)
    WHEN 'min'     THEN (SELECT min(value)  FROM public.mkt_goal_measurements WHERE goal_id=p_goal_id)
    WHEN 'max'     THEN (SELECT max(value)  FROM public.mkt_goal_measurements WHERE goal_id=p_goal_id)
    WHEN 'custom'  THEN (SELECT value FROM public.mkt_goal_measurements
                          WHERE goal_id=p_goal_id ORDER BY measured_at DESC, created_at DESC LIMIT 1)
    ELSE                (SELECT value FROM public.mkt_goal_measurements
                          WHERE goal_id=p_goal_id ORDER BY measured_at DESC, created_at DESC LIMIT 1)
  END;

  RETURN jsonb_build_object('value', v, 'measurements', n, 'is_measured', true,
    'method', COALESCE(g.aggregation_method, 'latest'), 'last_measured_at', v_last);
END $function$;
REVOKE ALL ON FUNCTION public."mkt_goal_actual"(p_goal_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_goal_actual"(p_goal_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_goal_allocation_status(p_goal_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE g record; v_sum numeric; n int; v_additive boolean;
BEGIN
  SELECT * INTO g FROM public.mkt_goals WHERE id = p_goal_id;
  IF g IS NULL THEN RETURN NULL; END IF;

  SELECT count(*), sum(target_value) INTO n, v_sum
    FROM public.mkt_goal_target_periods WHERE goal_id = p_goal_id;

  v_additive := COALESCE(g.aggregation_method, 'latest') = 'sum';

  RETURN jsonb_build_object(
    'goal_id',    p_goal_id,
    'periods',    n,
    'has_allocation', n > 0,
    'is_additive', v_additive,
    'target',     g.target_value,
    'allocated',  v_sum,
    'difference', CASE WHEN v_additive AND g.target_value IS NOT NULL AND n > 0
                       THEN COALESCE(v_sum,0) - g.target_value ELSE NULL END,
    'consistent', CASE WHEN NOT v_additive THEN NULL
                       WHEN n = 0 OR g.target_value IS NULL THEN NULL
                       ELSE COALESCE(v_sum,0) = g.target_value END,
    'note', CASE
      WHEN NOT v_additive THEN 'non-additive metric: periods are independent targets, they do not sum to the total'
      WHEN n = 0 THEN 'no allocation set'
      ELSE NULL END);
END $function$;
REVOKE ALL ON FUNCTION public."mkt_goal_allocation_status"(p_goal_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_goal_allocation_status"(p_goal_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_goal_effective_dates(p_goal_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object(
    'start',      COALESCE(g.start_date, p.period_start),
    'end',        COALESCE(g.end_date,   p.period_end),
    'start_overridden', g.start_date IS NOT NULL,
    'end_overridden',   g.end_date   IS NOT NULL,
    'plan_start', p.period_start,
    'plan_end',   p.period_end)
  FROM public.mkt_goals g JOIN public.mkt_plans p ON p.id = g.plan_id
  WHERE g.id = p_goal_id;
$function$;
REVOKE ALL ON FUNCTION public."mkt_goal_effective_dates"(p_goal_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_goal_effective_dates"(p_goal_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_goal_missing_requirements(p_goal_id uuid)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE g record; d jsonb; missing text[] := ARRAY[]::text[];
BEGIN
  SELECT * INTO g FROM public.mkt_goals WHERE id = p_goal_id;
  IF g IS NULL THEN RETURN ARRAY['goal not found']; END IF;

  IF g.plan_id IS NULL                                THEN missing := array_append(missing,'plan'); END IF;
  IF g.goal_class IS NULL                             THEN missing := array_append(missing,'goal_class'); END IF;
  IF g.metric IS NULL OR btrim(g.metric) = ''         THEN missing := array_append(missing,'metric'); END IF;
  IF g.unit IS NULL OR btrim(g.unit) = ''             THEN missing := array_append(missing,'unit'); END IF;
  IF g.target_value IS NULL                           THEN missing := array_append(missing,'target'); END IF;
  IF g.owner_user_id IS NULL                          THEN missing := array_append(missing,'owner'); END IF;
  IF g.measurement_frequency IS NULL                  THEN missing := array_append(missing,'measurement_frequency'); END IF;
  IF g.source_of_truth IS NULL                        THEN missing := array_append(missing,'source_of_truth'); END IF;
  IF g.aggregation_method IS NULL                     THEN missing := array_append(missing,'aggregation_method'); END IF;
  IF g.baseline_state IS NULL                         THEN missing := array_append(missing,'baseline_state'); END IF;

  d := public.mkt_goal_effective_dates(p_goal_id);
  IF d IS NULL OR d->>'start' IS NULL                 THEN missing := array_append(missing,'start_date'); END IF;
  IF d IS NULL OR d->>'end'   IS NULL                 THEN missing := array_append(missing,'end_date'); END IF;

  RETURN missing;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_goal_missing_requirements"(p_goal_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_goal_missing_requirements"(p_goal_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_goal_pacing(p_goal_id uuid, p_as_of date DEFAULT CURRENT_DATE)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE g record; v_expected numeric; v_actual numeric; v_periods int; v_measured int;
BEGIN
  SELECT * INTO g FROM public.mkt_goals WHERE id = p_goal_id;
  IF g IS NULL THEN RETURN NULL; END IF;
  SELECT count(*), count(actual_value),
         sum(target_value) FILTER (WHERE period_start <= p_as_of),
         sum(actual_value)
    INTO v_periods, v_measured, v_expected, v_actual
    FROM public.mkt_goal_target_periods WHERE goal_id = p_goal_id;
  RETURN jsonb_build_object(
    'goal_id',        p_goal_id,
    'target',         g.target_value,
    'has_periods',    COALESCE(v_periods, 0) > 0,
    'periods_total',  COALESCE(v_periods, 0),
    'periods_measured', COALESCE(v_measured, 0),
    'expected_to_date', v_expected,
    'actual_to_date',   COALESCE(v_actual, g.actual_value),
    'forecast',       g.forecast_value,
    'forecast_is_estimate', g.forecast_value IS NOT NULL,
    'result',         g.result,
    'source_of_truth', g.source_of_truth,
    'coverage', CASE WHEN COALESCE(v_periods,0) = 0 THEN NULL
                     ELSE jsonb_build_object('measured', COALESCE(v_measured,0), 'total', v_periods) END
  );
END $function$;
REVOKE ALL ON FUNCTION public."mkt_goal_pacing"(p_goal_id uuid, p_as_of date) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_goal_pacing"(p_goal_id uuid, p_as_of date) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_goal_rollup(p_goal_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_items int; v_direct int; v_influenced int; v_revenue numeric;
        v_measured int; v_pubs int;
BEGIN
  WITH items AS (
    SELECT DISTINCT ci.id
      FROM public.mkt_content_items ci
     WHERE ci.archived_at IS NULL AND (
       ci.primary_goal_id = p_goal_id
       OR ci.origin_program_id IN (
            SELECT id FROM public.mkt_programs WHERE primary_goal_id = p_goal_id
            UNION SELECT program_id FROM public.mkt_activity_goals
                   WHERE goal_id = p_goal_id AND program_id IS NOT NULL)
       OR ci.origin_campaign_id IN (
            SELECT id FROM public.mkt_internal_campaigns WHERE primary_goal_id = p_goal_id
            UNION SELECT campaign_id FROM public.mkt_activity_goals
                   WHERE goal_id = p_goal_id AND campaign_id IS NOT NULL)
       OR EXISTS (SELECT 1 FROM public.mkt_content_usage u
                   WHERE u.content_item_id = ci.id AND (
                     u.campaign_id IN (SELECT id FROM public.mkt_internal_campaigns
                                        WHERE primary_goal_id = p_goal_id)
                  OR u.program_id  IN (SELECT id FROM public.mkt_programs
                                        WHERE primary_goal_id = p_goal_id)))
     )
  ),
  pubs AS (
    SELECT p.id,
           EXISTS (SELECT 1 FROM public.mkt_performance_snapshots s
                    WHERE s.publication_id = p.id
                      AND s.collection_status IN ('collected','partial')) AS measured
      FROM public.mkt_publications p
     WHERE p.content_item_id IN (SELECT id FROM items)
  ),
  leads AS (
    SELECT count(DISTINCT client_id) FILTER (WHERE touch_type = 'last'
               OR attribution_type IN ('platform_lead_form','manual_confirmed')) AS direct,
           count(DISTINCT client_id) FILTER (WHERE touch_type IN ('first','multi')
               AND attribution_type NOT IN ('platform_lead_form','manual_confirmed')) AS influenced,
           sum(revenue) AS revenue
      FROM public.mkt_lead_attributions
     WHERE content_item_id IN (SELECT id FROM items)
  )
  SELECT (SELECT count(*) FROM items),
         (SELECT count(*) FROM pubs),
         (SELECT count(*) FROM pubs WHERE measured),
         l.direct, l.influenced, l.revenue
    INTO v_items, v_pubs, v_measured, v_direct, v_influenced, v_revenue
    FROM leads l;

  RETURN jsonb_build_object(
    'goal_id',          p_goal_id,
    'content_items',    COALESCE(v_items, 0),
    'publications',     COALESCE(v_pubs, 0),
    'coverage',         jsonb_build_object('measured', COALESCE(v_measured, 0),
                                           'total', COALESCE(v_pubs, 0)),
    'leads_direct',     COALESCE(v_direct, 0),
    'leads_influenced', COALESCE(v_influenced, 0),
    'revenue',          v_revenue,
    'pacing',           public.mkt_goal_pacing(p_goal_id)
  );
END $function$;
REVOKE ALL ON FUNCTION public."mkt_goal_rollup"(p_goal_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_goal_rollup"(p_goal_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_heartbeat(p_component text, p_detail jsonb DEFAULT '{}'::jsonb)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  INSERT INTO public.mkt_ops_heartbeats (component, last_beat_at, detail)
  VALUES (p_component, now(), COALESCE(p_detail,'{}'::jsonb))
  ON CONFLICT (component) DO UPDATE SET last_beat_at=now(), detail=EXCLUDED.detail;
$function$;
REVOKE ALL ON FUNCTION public."mkt_heartbeat"(p_component text, p_detail jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_heartbeat"(p_component text, p_detail jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_identity_candidate_upsert(p_org uuid, p_platform text, p_handle text, p_account_id text, p_url text, p_class text, p_score numeric, p_confidence text, p_is_marketplace boolean, p_reasons jsonb, p_evidence jsonb, p_status text, p_verification_method text, p_run uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_id uuid; v_existing text;
BEGIN
  SELECT id, status INTO v_id, v_existing FROM public.mkt_identity_candidates
   WHERE organization_id=p_org AND platform=p_platform AND handle=p_handle;
  IF v_id IS NULL THEN
    INSERT INTO public.mkt_identity_candidates
      (organization_id, platform, handle, account_id, url, account_class, score, confidence, is_marketplace,
       reasons, evidence, status, verification_method, discovery_run_id)
    VALUES (p_org, p_platform, p_handle, p_account_id, p_url, COALESCE(p_class,'unknown'), p_score, p_confidence,
            COALESCE(p_is_marketplace,false), COALESCE(p_reasons,'[]'::jsonb), COALESCE(p_evidence,'[]'::jsonb),
            COALESCE(p_status,'candidate'), p_verification_method, p_run)
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.mkt_identity_candidates SET
      account_id=COALESCE(p_account_id, account_id), url=COALESCE(p_url, url), account_class=COALESCE(p_class, account_class),
      score=p_score, confidence=p_confidence, is_marketplace=COALESCE(p_is_marketplace,false),
      reasons=COALESCE(p_reasons, reasons), evidence=COALESCE(p_evidence, evidence),
      status=CASE WHEN status IN ('confirmed','rejected') AND p_status NOT IN ('confirmed','rejected') THEN status ELSE COALESCE(p_status, status) END,
      verification_method=COALESCE(p_verification_method, verification_method),
      discovery_run_id=COALESCE(p_run, discovery_run_id), last_verified_at=now(), updated_at=now()
    WHERE id=v_id;
  END IF;
  RETURN v_id;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_identity_candidate_upsert"(p_org uuid, p_platform text, p_handle text, p_account_id text, p_url text, p_class text, p_score numeric, p_confidence text, p_is_marketplace boolean, p_reasons jsonb, p_evidence jsonb, p_status text, p_verification_method text, p_run uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_identity_candidate_upsert"(p_org uuid, p_platform text, p_handle text, p_account_id text, p_url text, p_class text, p_score numeric, p_confidence text, p_is_marketplace boolean, p_reasons jsonb, p_evidence jsonb, p_status text, p_verification_method text, p_run uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_incremental_due(p_last timestamp with time zone, p_cadence jsonb, p_newest_post timestamp with time zone, p_now timestamp with time zone DEFAULT now())
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
DECLARE v_mode text; v_day_start timestamptz;
BEGIN
  IF p_last IS NULL THEN RETURN true; END IF;
  v_mode := lower(coalesce(p_cadence->>'incremental', 'daily'));
  IF p_newest_post IS NULL OR p_newest_post < p_now - interval '30 days' THEN
    v_mode := 'weekly';
  END IF;
  v_day_start := (date_trunc('day', p_now AT TIME ZONE 'Asia/Riyadh')) AT TIME ZONE 'Asia/Riyadh';
  IF v_mode = 'weekly' THEN
    RETURN p_last < v_day_start - interval '6 days';
  END IF;
  RETURN p_last < v_day_start;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_incremental_due"(p_last timestamp with time zone, p_cadence jsonb, p_newest_post timestamp with time zone, p_now timestamp with time zone) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.mkt_ingestion_run_finish(p_run_id uuid, p_status text, p_received integer, p_inserted integer, p_updated integer, p_skipped integer, p_errors jsonb DEFAULT '[]'::jsonb, p_cost jsonb DEFAULT NULL::jsonb, p_rate jsonb DEFAULT NULL::jsonb)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  UPDATE public.mkt_ingestion_runs
     SET status=p_status, finished_at=now(), items_received=p_received, items_inserted=p_inserted,
         items_updated=p_updated, items_skipped=p_skipped, errors=COALESCE(p_errors,'[]'::jsonb),
         provider_cost=p_cost, rate_limit_info=p_rate
   WHERE id=p_run_id;
$function$;
REVOKE ALL ON FUNCTION public."mkt_ingestion_run_finish"(p_run_id uuid, p_status text, p_received integer, p_inserted integer, p_updated integer, p_skipped integer, p_errors jsonb, p_cost jsonb, p_rate jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_ingestion_run_finish"(p_run_id uuid, p_status text, p_received integer, p_inserted integer, p_updated integer, p_skipped integer, p_errors jsonb, p_cost jsonb, p_rate jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_ingestion_run_start(p_provider text, p_source_account_id uuid, p_scope jsonb, p_worker_job_ref text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  INSERT INTO public.mkt_ingestion_runs (provider, source_account_id, requested_scope, worker_job_ref)
  VALUES (p_provider, p_source_account_id, COALESCE(p_scope,'{}'::jsonb), p_worker_job_ref)
  RETURNING id;
$function$;
REVOKE ALL ON FUNCTION public."mkt_ingestion_run_start"(p_provider text, p_source_account_id uuid, p_scope jsonb, p_worker_job_ref text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_ingestion_run_start"(p_provider text, p_source_account_id uuid, p_scope jsonb, p_worker_job_ref text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_initiative_missing_requirements(p_initiative_id uuid)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE i record; missing text[] := '{}'; n_exec int;
BEGIN
  SELECT * INTO i FROM public.mkt_initiatives WHERE id = p_initiative_id;
  IF i IS NULL THEN RETURN ARRAY['not_found']; END IF;
  IF i.plan_id IS NULL         THEN missing := array_append(missing, 'plan'); END IF;
  IF i.primary_goal_id IS NULL THEN missing := array_append(missing, 'primary_goal'); END IF;
  IF i.owner_user_id IS NULL   THEN missing := array_append(missing, 'owner'); END IF;
  IF i.hypothesis IS NULL OR btrim(i.hypothesis) = ''
                               THEN missing := array_append(missing, 'hypothesis'); END IF;
  IF i.expected_contribution IS NULL OR btrim(i.expected_contribution) = ''
                               THEN missing := array_append(missing, 'expected_contribution'); END IF;
  SELECT (SELECT count(*) FROM public.mkt_programs WHERE initiative_id = i.id AND archived_at IS NULL)
       + (SELECT count(*) FROM public.mkt_internal_campaigns WHERE initiative_id = i.id AND archived_at IS NULL)
    INTO n_exec;
  IF n_exec = 0 THEN missing := array_append(missing, 'execution'); END IF;
  RETURN missing;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_initiative_missing_requirements"(p_initiative_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_initiative_missing_requirements"(p_initiative_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_insight_emit(p_kind text, p_dedup_key text, p_title text, p_body text DEFAULT NULL::text, p_severity text DEFAULT 'info'::text, p_organization_id uuid DEFAULT NULL::uuid, p_project_id uuid DEFAULT NULL::uuid, p_campaign_id uuid DEFAULT NULL::uuid, p_evidence jsonb DEFAULT '{}'::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_id uuid;
BEGIN
  INSERT INTO public.mkt_insights (kind, dedup_key, title, body, severity, organization_id, project_id, campaign_id, evidence)
  VALUES (p_kind, p_dedup_key, p_title, p_body, p_severity, p_organization_id, p_project_id, p_campaign_id, COALESCE(p_evidence,'{}'::jsonb))
  ON CONFLICT (dedup_key) DO NOTHING RETURNING id INTO v_id;
  RETURN v_id;  -- NULL when it already existed (idempotent)
END $function$;
REVOKE ALL ON FUNCTION public."mkt_insight_emit"(p_kind text, p_dedup_key text, p_title text, p_body text, p_severity text, p_organization_id uuid, p_project_id uuid, p_campaign_id uuid, p_evidence jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_insight_emit"(p_kind text, p_dedup_key text, p_title text, p_body text, p_severity text, p_organization_id uuid, p_project_id uuid, p_campaign_id uuid, p_evidence jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_insight_set_dismissed(p_insight_id uuid, p_dismissed boolean)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  UPDATE public.mkt_insights SET dismissed = COALESCE(p_dismissed, true)
   WHERE id = p_insight_id
  RETURNING true;
$function$;
REVOKE ALL ON FUNCTION public."mkt_insight_set_dismissed"(p_insight_id uuid, p_dismissed boolean) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_insight_set_dismissed"(p_insight_id uuid, p_dismissed boolean) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_intelligence_evidence(p_post_ids uuid[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT coalesce(jsonb_agg(ev), '[]'::jsonb) FROM (
    SELECT jsonb_build_object(
      'post_id', cp.id,
      'platform', cp.platform,
      'post_type', cp.post_type,
      'account', (SELECT '@'||handle||' ('||platform||')' FROM mkt_social_accounts sa WHERE sa.id=cp.social_account_id),
      'organization_id', cp.organization_id,
      'organization_name', o.name_ar,
      'brand_tokens', COALESCE((
        SELECT jsonb_agg(DISTINCT w) FROM (
          SELECT regexp_split_to_table(lower(coalesce(o.name_ar,'')||' '||coalesce(o.name_en,'')), '\s+') AS w
          UNION ALL
          SELECT regexp_split_to_table(lower(regexp_replace(coalesce(sa2.handle,'')||' '||coalesce(sa2.display_name,''), '[._-]+', ' ', 'g')), '\s+')
            FROM mkt_social_accounts sa2 WHERE sa2.organization_id = cp.organization_id
        ) t WHERE length(w) >= 3
      ), '[]'::jsonb),
      'sibling_projects', COALESCE((
        SELECT jsonb_agg(DISTINCT COALESCE(ur.data->>'project_name', ur.data->>'project_name_en'))
          FROM mkt_project_organizations po
          JOIN unified_records ur ON ur.id = po.project_id
         WHERE po.organization_id = cp.organization_id AND po.is_active
      ), '[]'::jsonb),
      'attribution_locked', (e.attribution_locked_at IS NOT NULL),
      'caption',    left(coalesce(cp.caption,''), 8000),
      'transcript', left(coalesce(tr.txt,''),    16000),
      'ocr_text',   left(coalesce(oc.txt,''),    12000),
      'evidence_lengths', jsonb_build_object(
        'caption',    length(coalesce(cp.caption,'')),
        'transcript', length(coalesce(tr.txt,'')),
        'ocr_text',   length(coalesce(oc.txt,''))
      ),
      'evidence_truncated', jsonb_build_object(
        'caption',    length(coalesce(cp.caption,'')) > 8000,
        'transcript', length(coalesce(tr.txt,''))    > 16000,
        'ocr_text',   length(coalesce(oc.txt,''))    > 12000
      ),
      'candidates', coalesce(e.candidate_projects, '[]'::jsonb),
      'deterministic_partial', coalesce((e.result->>'deterministic_partial')::boolean, false),
      'snippet', coalesce(e.result->>'snippet','')
    ) AS ev
    FROM mkt_content_posts cp
    LEFT JOIN mkt_organizations o ON o.id = cp.organization_id
    LEFT JOIN mkt_content_enrichment e ON e.content_post_id = cp.id
    LEFT JOIN LATERAL (
      SELECT string_agg(nullif(t.text,''), ' ') AS txt
      FROM mkt_transcripts t WHERE t.content_post_id = cp.id AND t.status = 'done'
    ) tr ON true
    LEFT JOIN LATERAL (
      -- Each distinct text once, in first-seen order (images/thumbnails by
      -- read time, frames by timestamp). The same end-card read off six frames
      -- is one piece of evidence, not six.
      SELECT string_agg(d.txt, ' | ' ORDER BY d.first_at, d.first_ts) AS txt
      FROM (
        SELECT btrim(v.text) AS txt, min(v.created_at) AS first_at, min(coalesce(v.frame_ts_ms, 0)) AS first_ts
          FROM mkt_visual_text v
         WHERE v.content_post_id = cp.id AND nullif(btrim(v.text), '') IS NOT NULL
         GROUP BY btrim(v.text)
      ) d
    ) oc ON true
    WHERE cp.id = ANY(p_post_ids)
  ) s;
$function$;
REVOKE ALL ON FUNCTION public."mkt_intelligence_evidence"(p_post_ids uuid[]) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_intelligence_evidence"(p_post_ids uuid[]) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_intelligence_index(p_limit integer DEFAULT 60)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_all_projects constant uuid := '220c49b9-de57-492d-9eca-c0d9f54fd40f';
  v_limit int := greatest(1, least(coalesce(p_limit, 60), 500));
  v_insights jsonb; v_projects jsonb; v_orgs jsonb; v_coverage jsonb;
  v_proj_total int; v_org_total int; v_ins_total int;
BEGIN
  SELECT count(*) INTO v_ins_total FROM mkt_insights WHERE COALESCE(dismissed,false) = false;

  SELECT COALESCE(jsonb_agg(x ORDER BY x.severity_rank, x.generated_at DESC), '[]'::jsonb)
    INTO v_insights
  FROM (
    SELECT i.id, i.kind, i.severity, i.title, i.body, i.evidence, i.generated_at,
           i.project_id, i.organization_id,
           r.data->>'project_name' AS project_name,
           COALESCE(o.name_ar, o.name_en) AS organization_name,
           CASE i.severity WHEN 'critical' THEN 0 WHEN 'warning' THEN 1 ELSE 2 END AS severity_rank
    FROM mkt_insights i
    LEFT JOIN unified_records r ON r.id = i.project_id AND r.model_id = v_all_projects
    LEFT JOIN mkt_organizations o ON o.id = i.organization_id
    WHERE COALESCE(i.dismissed,false) = false
    ORDER BY severity_rank, i.generated_at DESC
    LIMIT v_limit
  ) x;

  SELECT count(*) INTO v_proj_total
  FROM mkt_project_marketing_state s
  WHERE s.post_count > 0 OR s.candidate_post_count > 0 OR s.ad_count > 0;

  SELECT COALESCE(jsonb_agg(x ORDER BY x.last_activity_at DESC NULLS LAST), '[]'::jsonb)
    INTO v_projects
  FROM (
    SELECT s.project_id, r.data->>'project_name' AS name, r.data->>'city' AS city,
           s.post_count, s.candidate_post_count, s.ad_count, s.fact_count,
           s.org_count, s.platform_count, s.platforms,
           s.min_advertised_price, s.max_advertised_price, s.last_activity_at
    FROM mkt_project_marketing_state s
    LEFT JOIN unified_records r ON r.id = s.project_id AND r.model_id = v_all_projects
    WHERE s.post_count > 0 OR s.candidate_post_count > 0 OR s.ad_count > 0
    ORDER BY s.last_activity_at DESC NULLS LAST
    LIMIT v_limit
  ) x;

  SELECT count(*) INTO v_org_total
  FROM mkt_organizations o
  WHERE EXISTS (SELECT 1 FROM mkt_content_posts p WHERE p.organization_id = o.id)
     OR EXISTS (SELECT 1 FROM mkt_project_organizations po WHERE po.organization_id = o.id AND po.is_active);

  SELECT COALESCE(jsonb_agg(x ORDER BY x.post_count DESC, x.name), '[]'::jsonb)
    INTO v_orgs
  FROM (
    SELECT o.id AS organization_id,
           COALESCE(o.name_ar, o.name_en) AS name,
           o.name_ar, o.name_en, o.hq_city, o.status, o.website,
           (SELECT count(*) FROM mkt_project_organizations po
             WHERE po.organization_id = o.id AND po.is_active)            AS project_count,
           (SELECT count(*) FROM mkt_content_posts p
             WHERE p.organization_id = o.id)                              AS post_count,
           (SELECT count(*) FROM mkt_observed_facts f
             WHERE f.organization_id = o.id)                              AS fact_count,
           (SELECT max(p.published_at) FROM mkt_content_posts p
             WHERE p.organization_id = o.id)                              AS last_activity_at
    FROM mkt_organizations o
    WHERE EXISTS (SELECT 1 FROM mkt_content_posts p WHERE p.organization_id = o.id)
       OR EXISTS (SELECT 1 FROM mkt_project_organizations po WHERE po.organization_id = o.id AND po.is_active)
    ORDER BY post_count DESC, name
    LIMIT v_limit
  ) x;

  SELECT jsonb_build_object(
    'posts_total',        (SELECT count(*) FROM mkt_content_posts),
    'posts_processed',    (SELECT count(*) FROM mkt_content_posts
                            WHERE processing_status IN ('processed','partial')),
    'posts_awaiting_intelligence', (SELECT count(*) FROM mkt_content_posts
                                     WHERE processing_status = 'awaiting_intelligence'),
    'posts_failed',       (SELECT count(*) FROM mkt_content_posts
                            WHERE processing_status = 'failed'),
    'posts_by_status',    (SELECT COALESCE(jsonb_object_agg(s, n), '{}'::jsonb)
                             FROM (SELECT COALESCE(processing_status,'(none)') AS s, count(*) AS n
                                     FROM mkt_content_posts GROUP BY 1) q),
    'posts_without_ocr',  (SELECT count(*) FROM mkt_content_posts p
                            WHERE NOT EXISTS (SELECT 1 FROM mkt_visual_text v
                                               WHERE v.content_post_id = p.id)),
    'facts_total',        (SELECT count(*) FROM mkt_observed_facts),
    'orgs_total',         v_org_total,
    'orgs_with_facts',    (SELECT count(DISTINCT organization_id) FROM mkt_observed_facts
                            WHERE organization_id IS NOT NULL),
    'attribution',        jsonb_build_object(
                            'confirmed',   (SELECT count(*) FROM mkt_content_attributions
                                             WHERE review_status IN ('auto_accepted','confirmed')),
                            'speculative', (SELECT count(*) FROM mkt_content_attributions
                                             WHERE review_status = 'candidate')),
    'note_ar', 'أعداد منشورات المشاريع تحتسب الإسناد المؤكد فقط. المرشّحة تُعرض منفصلة ولا تُخلط أبداً. المنشورات بانتظار الإسناد لها حقائق مستخرجة بالفعل (الوسائط وقراءة الصور واستخراج الحقائق مكتملة) لكن دون قرار مشروع بعد. المنشورات بلا قراءة صور تساهم بنص التعليق والتفريغ فقط.', 'note', 'Project post counts are CONFIRMED attributions only. Speculative '
         || 'candidates are reported separately and are never mixed in. Posts '
         || 'awaiting_intelligence already contribute facts (media, OCR and fact '
         || 'extraction are complete) but carry no project decision yet. Posts '
         || 'without OCR contribute caption and transcript evidence only.'
  ) INTO v_coverage;

  RETURN jsonb_build_object(
    'generated_at', now(),
    'insights',      jsonb_build_object('shown', jsonb_array_length(v_insights),
                                        'total', v_ins_total, 'rows', v_insights),
    'projects',      jsonb_build_object('shown', jsonb_array_length(v_projects),
                                        'total', v_proj_total, 'rows', v_projects),
    'organizations', jsonb_build_object('shown', jsonb_array_length(v_orgs),
                                        'total', v_org_total, 'rows', v_orgs),
    'coverage', v_coverage
  );
END $function$;
REVOKE ALL ON FUNCTION public."mkt_intelligence_index"(p_limit integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_intelligence_index"(p_limit integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_is_commercial_offer(p_value text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  SELECT coalesce(
    p_value ~* ('(تقسيط|أقساط|قسط\y|دفعة|مقدم'
             || '|خصم|خصوم|تخفيض|عرض خاص|عرض لفترة|سعر خاص'
             || '|مجان|هدية|كاش ?باك|استرداد|إعفاء|اعفاء|بدون رسوم'
             || '|تمويل|دعم عقاري'
             || '|discount|cashback|free|gift|installment|instalment|waiv|bonus|promo)')
    OR (p_value ~ '[0-9]' AND p_value ~* '(%|ريال|ر\.س|SAR|halala|هللة)'),
    false);
$function$;
REVOKE ALL ON FUNCTION public."mkt_is_commercial_offer"(p_value text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.mkt_job_cancel_paused(p_job_id uuid, p_error text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  UPDATE public.mkt_collection_jobs
     SET status = 'cancelled', error_message = p_error, finished_at = now(), lease_expires_at = NULL
   WHERE id = p_job_id AND status = 'running';
  RETURN CASE WHEN FOUND THEN 'cancelled' ELSE 'noop' END;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_job_cancel_paused"(p_job_id uuid, p_error text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_job_cancel_paused"(p_job_id uuid, p_error text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_job_claim_next(p_worker_id text, p_lease_seconds integer DEFAULT 600)
 RETURNS TABLE(job_id uuid, kind text, provider text, social_account_id uuid, params jsonb, attempts integer, max_attempts integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_paused boolean;
BEGIN
  SELECT (value)::boolean INTO v_paused FROM public.mkt_settings WHERE key='collection_paused';
  IF COALESCE(v_paused, true) THEN RETURN; END IF;
  RETURN QUERY
  UPDATE public.mkt_collection_jobs j
     SET status='running', worker_id=p_worker_id, started_at=now(),
         lease_expires_at=now() + make_interval(secs => p_lease_seconds), attempts=j.attempts + 1
   WHERE j.id = (
     SELECT c.id FROM public.mkt_collection_jobs c
      LEFT JOIN public.mkt_social_accounts a ON a.id = c.social_account_id
      JOIN public.mkt_providers pr ON pr.provider_key = c.provider
      WHERE c.status='queued' AND c.next_run_at <= now()
        AND pr.is_enabled
        AND (c.social_account_id IS NULL OR (a.collection_enabled AND a.is_active))
        AND (SELECT count(*) FROM public.mkt_collection_jobs rr WHERE rr.status='running' AND rr.provider=c.provider) < pr.max_concurrency
      -- external collection first (bounded by its provider's max_concurrency),
      -- then internal work (reading) by priority — see the header.
      ORDER BY (c.provider = 'internal'), c.priority, c.next_run_at
      FOR UPDATE OF c SKIP LOCKED LIMIT 1
   )
   RETURNING j.id, j.kind, j.provider, j.social_account_id, j.params, j.attempts, j.max_attempts;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_job_claim_next"(p_worker_id text, p_lease_seconds integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_job_claim_next"(p_worker_id text, p_lease_seconds integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_job_complete(p_job_id uuid, p_result jsonb, p_run_id uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  UPDATE public.mkt_collection_jobs SET status='succeeded', result=COALESCE(p_result,'{}'::jsonb),
         ingestion_run_id=COALESCE(p_run_id, ingestion_run_id), finished_at=now(), lease_expires_at=NULL
   WHERE id=p_job_id AND status='running';
$function$;
REVOKE ALL ON FUNCTION public."mkt_job_complete"(p_job_id uuid, p_result jsonb, p_run_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_job_complete"(p_job_id uuid, p_result jsonb, p_run_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_job_enqueue(p_kind text, p_provider text, p_social_account_id uuid, p_params jsonb DEFAULT '{}'::jsonb, p_priority integer DEFAULT 100, p_requested_by uuid DEFAULT NULL::uuid, p_fallback_of uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_id uuid; v_max int; v_org uuid; v_conf boolean; v_page text;
BEGIN
  IF p_kind = 'paid_ads' THEN
    v_org := NULLIF(p_params->>'organization_id','')::uuid;
    IF v_org IS NULL THEN RAISE EXCEPTION 'paid_ads requires organization_id in params' USING ERRCODE='23514'; END IF;
    SELECT meta_confirmed, meta_page_id INTO v_conf, v_page FROM public.mkt_organizations WHERE id=v_org;
    IF NOT COALESCE(v_conf,false) OR v_page IS NULL THEN
      RAISE EXCEPTION 'paid_ads blocked: organization % has no confirmed advertiser page', v_org USING ERRCODE='23514';
    END IF;
  END IF;

  -- account-scoped dedup: never queue two of the same kind for one account
  IF p_social_account_id IS NOT NULL THEN
    SELECT id INTO v_id FROM public.mkt_collection_jobs
     WHERE social_account_id = p_social_account_id AND kind = p_kind AND status IN ('pending','queued','running') LIMIT 1;
    IF v_id IS NOT NULL THEN RETURN v_id; END IF;
  -- org-scoped dedup for account-less kinds (discover_advertiser, paid_ads):
  -- a double-click/retry returns the in-flight job instead of a duplicate Apify run.
  ELSIF p_kind IN ('discover_advertiser','paid_ads') AND NULLIF(p_params->>'organization_id','') IS NOT NULL THEN
    SELECT id INTO v_id FROM public.mkt_collection_jobs
     WHERE kind = p_kind AND status IN ('pending','queued','running')
       AND params->>'organization_id' = (p_params->>'organization_id') LIMIT 1;
    IF v_id IS NOT NULL THEN RETURN v_id; END IF;
  END IF;

  SELECT COALESCE((SELECT (value)::int FROM public.mkt_settings WHERE key='max_attempts'),5) INTO v_max;
  INSERT INTO public.mkt_collection_jobs (kind, provider, social_account_id, params, priority, max_attempts, requested_by, fallback_of)
  VALUES (p_kind, p_provider, p_social_account_id, COALESCE(p_params,'{}'::jsonb), p_priority, v_max, p_requested_by, p_fallback_of)
  RETURNING id INTO v_id;
  RETURN v_id;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_job_enqueue"(p_kind text, p_provider text, p_social_account_id uuid, p_params jsonb, p_priority integer, p_requested_by uuid, p_fallback_of uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_job_enqueue"(p_kind text, p_provider text, p_social_account_id uuid, p_params jsonb, p_priority integer, p_requested_by uuid, p_fallback_of uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_job_fail(p_job_id uuid, p_error text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_att int; v_max int; v_delay int;
BEGIN
  SELECT attempts, max_attempts INTO v_att, v_max FROM public.mkt_collection_jobs WHERE id=p_job_id AND status='running';
  IF NOT FOUND THEN RETURN 'noop'; END IF;
  IF v_att >= v_max THEN
    UPDATE public.mkt_collection_jobs SET status='failed', error_message=p_error, finished_at=now(), lease_expires_at=NULL WHERE id=p_job_id;
    RETURN 'failed';
  ELSE
    v_delay := LEAST(3600, (power(2, v_att) * 60)::int);
    UPDATE public.mkt_collection_jobs SET status='queued', error_message=p_error, next_run_at=now() + make_interval(secs => v_delay),
           worker_id=NULL, started_at=NULL, lease_expires_at=NULL WHERE id=p_job_id;
    RETURN 'requeued';
  END IF;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_job_fail"(p_job_id uuid, p_error text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_job_fail"(p_job_id uuid, p_error text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_job_retry(p_job_id uuid, p_requested_by uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  UPDATE public.mkt_collection_jobs SET status='queued', attempts=0, next_run_at=now(), error_message=NULL,
         worker_id=NULL, started_at=NULL, lease_expires_at=NULL, finished_at=NULL, requested_by=COALESCE(p_requested_by, requested_by)
   WHERE id=p_job_id AND status IN ('failed','cancelled');
$function$;
REVOKE ALL ON FUNCTION public."mkt_job_retry"(p_job_id uuid, p_requested_by uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_job_retry"(p_job_id uuid, p_requested_by uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_jobs_watchdog()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE n int;
BEGIN
  UPDATE public.mkt_collection_jobs
     SET status = CASE WHEN attempts >= max_attempts THEN 'failed' ELSE 'queued' END,
         error_message = COALESCE(error_message,'') || ' [lease expired]',
         next_run_at = now(), worker_id=NULL, started_at=NULL, lease_expires_at=NULL,
         finished_at = CASE WHEN attempts >= max_attempts THEN now() ELSE NULL END
   WHERE status='running' AND lease_expires_at < now();
  GET DIAGNOSTICS n = ROW_COUNT; RETURN n;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_jobs_watchdog"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_jobs_watchdog"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_landing_recount()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF TG_OP IN ('UPDATE','DELETE') AND OLD.landing_page_id IS NOT NULL THEN
    UPDATE public.mkt_landing_pages SET ad_count=(SELECT count(*) FROM public.mkt_paid_ads WHERE landing_page_id=OLD.landing_page_id) WHERE id=OLD.landing_page_id;
  END IF;
  IF TG_OP IN ('INSERT','UPDATE') AND NEW.landing_page_id IS NOT NULL THEN
    UPDATE public.mkt_landing_pages SET ad_count=(SELECT count(*) FROM public.mkt_paid_ads WHERE landing_page_id=NEW.landing_page_id) WHERE id=NEW.landing_page_id;
  END IF;
  RETURN NULL;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_landing_recount"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_landing_recount"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_landing_upsert(p_canonical_url text, p_destination_domain text, p_project_id uuid DEFAULT NULL::uuid, p_organization_id uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_id uuid;
BEGIN
  INSERT INTO public.mkt_landing_pages (canonical_url, destination_domain, project_id, organization_id)
  VALUES (p_canonical_url, p_destination_domain, p_project_id, p_organization_id)
  ON CONFLICT (canonical_url) DO UPDATE SET last_seen_at=now(),
    project_id=COALESCE(mkt_landing_pages.project_id, EXCLUDED.project_id),
    organization_id=COALESCE(mkt_landing_pages.organization_id, EXCLUDED.organization_id)
  RETURNING id INTO v_id;
  RETURN v_id;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_landing_upsert"(p_canonical_url text, p_destination_domain text, p_project_id uuid, p_organization_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_landing_upsert"(p_canonical_url text, p_destination_domain text, p_project_id uuid, p_organization_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_market_watch(p_days integer DEFAULT 30, p_kinds text[] DEFAULT NULL::text[], p_org uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 200)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
WITH posts AS (
  SELECT p.id, p.organization_id AS org_id, o.name_ar AS org_name, p.platform, p.post_type, p.published_at, p.post_url,
         e.primary_project_id AS project_id, e.result AS r, (e.result->>'content_type') AS content_type,
         coalesce(p.caption, '') AS caption
    FROM public.mkt_content_posts p
    JOIN public.mkt_organizations o ON o.id = p.organization_id
    JOIN public.mkt_content_enrichment e ON e.content_post_id = p.id AND e.status = 'done'
   WHERE p.published_at IS NOT NULL AND (p_org IS NULL OR p.organization_id = p_org)
     AND p.repost_of IS NULL  -- a cross-post is one piece of news, not two
),
win AS (SELECT now() - make_interval(days => GREATEST(p_days, 1)) AS since),
pname AS (
  SELECT ur.id, COALESCE(ur.data->>'project_name', ur.data->>'name') AS name FROM public.unified_records ur
   WHERE ur.id IN (SELECT DISTINCT project_id FROM posts WHERE project_id IS NOT NULL)
),
-- catalog project, first post by ANYONE (not limited by p_org: "new to the market")
first_catalog AS (
  SELECT DISTINCT ON (e.primary_project_id) e.primary_project_id AS project_id, p.id AS post_id, p.published_at, p.organization_id
    FROM public.mkt_content_posts p JOIN public.mkt_content_enrichment e ON e.content_post_id = p.id AND e.status = 'done'
   WHERE e.primary_project_id IS NOT NULL AND p.published_at IS NOT NULL AND p.repost_of IS NULL
   ORDER BY e.primary_project_id, p.published_at
),
unknown_mentions AS (
  SELECT public.mkt_norm_phrase(x) AS key, btrim(x) AS name, p.*
    FROM posts p, jsonb_array_elements_text(COALESCE(p.r->'mentioned_projects', '[]'::jsonb)) x
   WHERE btrim(x) <> ''
),
ev_new_project AS (
  SELECT 'new_project'::text AS kind, f.published_at AS at, f.organization_id AS org_id, f.project_id,
         NULL::text AS name, jsonb_build_object('in_catalog', true) AS detail, ARRAY[f.post_id] AS post_ids
    FROM first_catalog f WHERE (p_org IS NULL OR f.organization_id = p_org)
  UNION ALL
  SELECT 'new_project', min(m.published_at), (array_agg(m.org_id ORDER BY m.published_at))[1], NULL,
         (array_agg(m.name ORDER BY m.published_at))[1], jsonb_build_object('in_catalog', false, 'companies', count(DISTINCT m.org_id)),
         (array_agg(m.id ORDER BY m.published_at))[1:5]
    FROM unknown_mentions m GROUP BY m.key
),
ev_launch AS (
  -- one item per company + project; a project we do not have yet is grouped by
  -- its name, so two launch posts for «EWAN LIVING» are one launch
  SELECT 'launch'::text, min(published_at), org_id, project_id,
         CASE WHEN project_id IS NULL THEN (array_agg(NULLIF(r->'mentioned_projects'->>0, '') ORDER BY published_at))[1] END,
         jsonb_build_object('posts', count(*)), (array_agg(id ORDER BY published_at))[1:5]
    FROM posts p, win WHERE content_type = 'project_launch' AND published_at >= win.since
   GROUP BY org_id, project_id,
            CASE WHEN project_id IS NULL THEN COALESCE(public.mkt_norm_phrase(NULLIF(r->'mentioned_projects'->>0, '')), p.id::text) END
),
offers AS (
  SELECT p.*, public.mkt_norm_phrase(r->>'offer') AS okey FROM posts p WHERE COALESCE(r->>'offer', '') <> ''
),
ev_offer AS (
  SELECT 'offer'::text, min(published_at), org_id, project_id, NULL::text,
         jsonb_build_object('offer', (array_agg(r->>'offer' ORDER BY published_at))[1], 'price', (array_agg(NULLIF(r->>'price','') ORDER BY published_at))[1],
                            'payment_plan', (array_agg(NULLIF(r->>'payment_plan','') ORDER BY published_at))[1], 'posts', count(*)),
         (array_agg(id ORDER BY published_at))[1:5]
    FROM offers GROUP BY org_id, project_id, okey
),
prices AS (
  SELECT p.*, public.mkt_price_number(r->>'price') AS amount,
         lag(public.mkt_price_number(r->>'price')) OVER w AS prev_amount, lag(r->>'price') OVER w AS prev_price
    FROM posts p WHERE public.mkt_price_number(r->>'price') > 1000 AND project_id IS NOT NULL
  WINDOW w AS (PARTITION BY org_id, project_id ORDER BY published_at)
),
ev_price AS (
  -- the AMOUNT moved by more than 1% (wording alone never counts)
  SELECT 'price'::text, published_at, org_id, project_id, NULL::text,
         jsonb_build_object('price', r->>'price', 'previous', prev_price, 'amount', amount, 'previous_amount', prev_amount,
                            'change_pct', round((amount - prev_amount) / prev_amount * 100, 1)), ARRAY[id]
    FROM prices WHERE prev_amount IS NOT NULL AND abs(amount - prev_amount) > 0.01 * prev_amount
),
ev_event AS (
  SELECT 'event'::text, min(published_at), org_id, project_id, NULL::text,
         jsonb_build_object('message', (array_agg(NULLIF(r->>'campaign_message','') ORDER BY published_at))[1], 'posts', count(*)),
         (array_agg(id ORDER BY published_at))[1:5]
    FROM posts WHERE content_type = 'event' AND COALESCE((r->>'is_general_branding')::boolean, false) = false
   GROUP BY org_id, project_id, date_trunc('day', published_at)
),
sold AS (
  SELECT p.* FROM posts p
   WHERE (p.caption || ' ' || COALESCE((SELECT string_agg(v.text, ' ') FROM public.mkt_visual_text v WHERE v.content_post_id = p.id), '')
          || ' ' || COALESCE((SELECT string_agg(t.text, ' ') FROM public.mkt_transcripts t WHERE t.content_post_id = p.id AND t.status = 'done'), ''))
         ~* '(تم البيع بالكامل|بيعت بالكامل|بيع كامل|تم بيع جميع|تم بيع كامل|نفدت الوحدات|نفذت الوحدات|اكتمل البيع|sold[ -]?out|fully sold)'
),
ev_sold AS (
  SELECT 'sold_out'::text, min(published_at), org_id, project_id, NULL::text,
         jsonb_build_object('posts', count(*)), (array_agg(id ORDER BY published_at))[1:5]
    FROM sold GROUP BY org_id, project_id, CASE WHEN project_id IS NULL THEN id END
),
all_ev AS (
  SELECT * FROM ev_new_project UNION ALL SELECT * FROM ev_launch UNION ALL SELECT * FROM ev_offer
  UNION ALL SELECT * FROM ev_price UNION ALL SELECT * FROM ev_event UNION ALL SELECT * FROM ev_sold
),
picked AS (
  SELECT a.* FROM all_ev a, win
   WHERE a.at >= win.since AND (p_kinds IS NULL OR a.kind = ANY(p_kinds))
)
SELECT jsonb_build_object(
  'counts', COALESCE((SELECT jsonb_object_agg(kind, n) FROM (SELECT a.kind, count(*) n FROM all_ev a, win WHERE a.at >= win.since GROUP BY 1) c), '{}'::jsonb),
  'items', COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'kind', x.kind, 'at', x.at, 'organization_id', x.org_id,
      'org_name', (SELECT o.name_ar FROM public.mkt_organizations o WHERE o.id = x.org_id),
      'project_id', x.project_id, 'project_name', COALESCE((SELECT n.name FROM pname n WHERE n.id = x.project_id),
                                                            (SELECT COALESCE(ur.data->>'project_name', ur.data->>'name') FROM public.unified_records ur WHERE ur.id = x.project_id)),
      'name', NULLIF(x.name, ''), 'detail', x.detail,
      'posts', (SELECT jsonb_agg(jsonb_build_object('id', p.id, 'url', p.post_url, 'platform', p.platform, 'at', p.published_at,
                  'thumb', (SELECT m.stored_url FROM public.mkt_content_media m WHERE m.content_post_id = p.id AND m.download_status = 'stored' AND m.stored_url IS NOT NULL
                             ORDER BY (m.media_kind = 'thumbnail') DESC, (m.media_kind = 'image') DESC, m.created_at LIMIT 1))
                  ORDER BY p.published_at)
                  FROM public.mkt_content_posts p WHERE p.id = ANY(x.post_ids))
    ) ORDER BY x.at DESC)
    FROM (SELECT * FROM picked ORDER BY at DESC LIMIT GREATEST(LEAST(p_limit, 500), 1)) x
  ), '[]'::jsonb)
);
$function$;
REVOKE ALL ON FUNCTION public."mkt_market_watch"(p_days integer, p_kinds text[], p_org uuid, p_limit integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_market_watch"(p_days integer, p_kinds text[], p_org uuid, p_limit integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_metric_snapshot_insert(p_subject_type text, p_subject_id uuid, p_metrics jsonb, p_provider text DEFAULT NULL::text, p_raw_ref uuid DEFAULT NULL::uuid, p_captured_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_id uuid;
BEGIN
  INSERT INTO public.mkt_metric_snapshots (subject_type, subject_id, captured_at, metrics, provider, raw_ref)
  VALUES (p_subject_type, p_subject_id, COALESCE(p_captured_at, now()), p_metrics, p_provider, p_raw_ref)
  RETURNING id INTO v_id;
  IF p_subject_type = 'post' THEN
    UPDATE public.mkt_content_posts SET engagement = p_metrics, last_seen_at = now() WHERE id = p_subject_id;
  END IF;
  RETURN v_id;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_metric_snapshot_insert"(p_subject_type text, p_subject_id uuid, p_metrics jsonb, p_provider text, p_raw_ref uuid, p_captured_at timestamp with time zone) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_metric_snapshot_insert"(p_subject_type text, p_subject_id uuid, p_metrics jsonb, p_provider text, p_raw_ref uuid, p_captured_at timestamp with time zone) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_metrics_capture(p_day date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  d0 timestamptz := p_day::timestamptz;
  d1 timestamptz := (p_day + 1)::timestamptz;
  v_runs int; v_fail int; v_recv numeric; v_ins numeric; v_updskip numeric; v_cost numeric; v_lat numeric; v_ok numeric; v_total numeric;
BEGIN
  SELECT count(*) FILTER (WHERE status <> 'running'),
         count(*) FILTER (WHERE status='failed'),
         COALESCE(sum((provider_cost->>'dataset_items')::numeric),0),
         COALESCE(sum(items_inserted),0),
         COALESCE(sum(items_updated + items_skipped),0),
         COALESCE(sum((provider_cost->>'usage_total_usd')::numeric),0),
         AVG(EXTRACT(EPOCH FROM (finished_at - started_at))*1000) FILTER (WHERE finished_at IS NOT NULL),
         count(*) FILTER (WHERE status IN ('succeeded','partial')),
         count(*) FILTER (WHERE status <> 'running')
    INTO v_runs, v_fail, v_recv, v_ins, v_updskip, v_cost, v_lat, v_ok, v_total
    FROM public.mkt_ingestion_runs WHERE started_at >= d0 AND started_at < d1;

  INSERT INTO public.mkt_metric_daily (day, metric, provider, value) VALUES
    (p_day,'runs','all',COALESCE(v_runs,0)),
    (p_day,'failures','all',COALESCE(v_fail,0)),
    (p_day,'items_collected','all',COALESCE(v_recv,0)),
    (p_day,'duplicates_prevented','all',COALESCE(v_updskip,0)),
    (p_day,'provider_cost_usd','all',COALESCE(v_cost,0)),
    (p_day,'avg_latency_ms','all',COALESCE(round(v_lat),0)),
    (p_day,'success_rate','all',CASE WHEN COALESCE(v_total,0)>0 THEN round(v_ok/v_total,4) ELSE 0 END),
    (p_day,'posts_collected','all',(SELECT count(*) FROM public.mkt_content_posts WHERE first_seen_at>=d0 AND first_seen_at<d1)),
    (p_day,'ads_collected','all',(SELECT count(*) FROM public.mkt_paid_ads WHERE first_seen_at>=d0 AND first_seen_at<d1)),
    (p_day,'new_campaigns','all',(SELECT count(*) FROM public.mkt_ad_campaigns WHERE first_seen_at>=d0 AND first_seen_at<d1)),
    (p_day,'new_landing_pages','all',(SELECT count(*) FROM public.mkt_landing_pages WHERE first_seen_at>=d0 AND first_seen_at<d1)),
    (p_day,'new_projects','all',(SELECT count(*) FROM public.mkt_project_organizations WHERE first_observed_at>=d0 AND first_observed_at<d1))
  ON CONFLICT (day, metric, provider) DO UPDATE SET value=EXCLUDED.value, updated_at=now();

  INSERT INTO public.mkt_metric_daily (day, metric, provider, value)
  SELECT p_day, m.metric, r.provider, m.value FROM (
    SELECT provider,
      COALESCE(sum((provider_cost->>'usage_total_usd')::numeric),0) AS cost,
      count(*) FILTER (WHERE status<>'running') AS runs,
      count(*) FILTER (WHERE status='failed') AS fails
    FROM public.mkt_ingestion_runs WHERE started_at>=d0 AND started_at<d1 GROUP BY provider
  ) r, LATERAL (VALUES ('provider_cost_usd', r.cost), ('runs', r.runs), ('failures', r.fails)) AS m(metric, value)
  ON CONFLICT (day, metric, provider) DO UPDATE SET value=EXCLUDED.value, updated_at=now();
END $function$;
REVOKE ALL ON FUNCTION public."mkt_metrics_capture"(p_day date) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_metrics_capture"(p_day date) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_mgmt_generate_alerts()
 RETURNS TABLE(kind text, emitted integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE n int;
BEGIN
  -- 1. missed content deadline
  WITH x AS (
    INSERT INTO public.mkt_mgmt_alerts(kind,severity,title_ar,title_en,body_ar,body_en,target_type,target_id,evidence,dedup_key)
    SELECT 'content_overdue','warning',
           'محتوى متأخر: '||i.title, 'Overdue content: '||i.title,
           'تاريخ الاستحقاق '||i.due_date::text, 'Due '||i.due_date::text,
           'content_item', i.id,
           jsonb_build_object('rule','content_overdue','due_date',i.due_date,'status',i.status),
           'content_overdue:'||i.id::text||':'||i.due_date::text
    FROM public.mkt_content_items i
    WHERE i.archived_at IS NULL AND i.due_date < current_date
      AND i.status NOT IN ('published','cancelled','archived')
    ON CONFLICT (dedup_key) DO NOTHING RETURNING 1)
  SELECT count(*) INTO n FROM x; kind:='content_overdue'; emitted:=n; RETURN NEXT;

  -- 2. campaign with no content
  WITH x AS (
    INSERT INTO public.mkt_mgmt_alerts(kind,severity,title_ar,title_en,target_type,target_id,evidence,dedup_key)
    SELECT 'campaign_without_content','warning',
           'حملة بلا محتوى: '||c.name_ar, 'Campaign has no content: '||COALESCE(c.name_en,c.name_ar),
           'campaign', c.id, jsonb_build_object('rule','campaign_without_content','status',c.status),
           'campaign_without_content:'||c.id::text
    FROM public.mkt_internal_campaigns c
    WHERE c.status IN ('planned','active') AND c.archived_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM public.mkt_content_items i WHERE i.campaign_id=c.id AND i.archived_at IS NULL)
    ON CONFLICT (dedup_key) DO NOTHING RETURNING 1)
  SELECT count(*) INTO n FROM x; kind:='campaign_without_content'; emitted:=n; RETURN NEXT;

  -- 3. scheduled publication with no APPROVED final asset
  WITH x AS (
    INSERT INTO public.mkt_mgmt_alerts(kind,severity,title_ar,title_en,target_type,target_id,evidence,dedup_key)
    SELECT 'scheduled_without_approved_asset','critical',
           'نشر مجدول بلا نسخة معتمدة', 'Scheduled publication has no approved version',
           'publication', p.id,
           jsonb_build_object('rule','scheduled_without_approved_asset','platform',p.platform,'scheduled_for',p.scheduled_for),
           'sched_no_approved:'||p.id::text
    FROM public.mkt_publications p
    WHERE p.status IN ('scheduled','ready')
      AND NOT EXISTS (SELECT 1 FROM public.mkt_content_versions v
                       WHERE v.content_item_id=p.content_item_id
                         AND v.approval_state='approved' AND v.version_type IN ('final','published'))
    ON CONFLICT (dedup_key) DO NOTHING RETURNING 1)
  SELECT count(*) INTO n FROM x; kind:='scheduled_without_approved_asset'; emitted:=n; RETURN NEXT;

  -- 4. waiting too long for approval (>3 days)
  WITH x AS (
    INSERT INTO public.mkt_mgmt_alerts(kind,severity,title_ar,title_en,target_type,target_id,evidence,dedup_key)
    SELECT 'approval_stalled','warning',
           'موافقة متعثرة منذ '||round(EXTRACT(EPOCH FROM (now()-a.created_at))/86400)||' أيام',
           'Approval pending '||round(EXTRACT(EPOCH FROM (now()-a.created_at))/86400)||' days',
           'content_item', a.target_id,
           jsonb_build_object('rule','approval_stalled','stage',a.stage,'threshold_days',3,'created_at',a.created_at),
           'approval_stalled:'||a.id::text
    FROM public.mkt_approvals a
    WHERE a.decision='pending' AND a.created_at < now() - interval '3 days' AND a.target_type='content_item'
    ON CONFLICT (dedup_key) DO NOTHING RETURNING 1)
  SELECT count(*) INTO n FROM x; kind:='approval_stalled'; emitted:=n; RETURN NEXT;

  -- 5. content item with no owner
  WITH x AS (
    INSERT INTO public.mkt_mgmt_alerts(kind,severity,title_ar,title_en,target_type,target_id,evidence,dedup_key)
    SELECT 'content_without_owner','info',
           'محتوى بلا مسؤول: '||i.title, 'Content has no owner: '||i.title,
           'content_item', i.id, jsonb_build_object('rule','content_without_owner'),
           'content_no_owner:'||i.id::text
    FROM public.mkt_content_items i
    WHERE i.owner_user_id IS NULL AND i.archived_at IS NULL AND i.status NOT IN ('cancelled','archived')
    ON CONFLICT (dedup_key) DO NOTHING RETURNING 1)
  SELECT count(*) INTO n FROM x; kind:='content_without_owner'; emitted:=n; RETURN NEXT;

  -- 6. published content with no performance snapshot after 3 days
  WITH x AS (
    INSERT INTO public.mkt_mgmt_alerts(kind,severity,title_ar,title_en,target_type,target_id,evidence,dedup_key)
    SELECT 'published_without_performance','warning',
           'منشور بلا بيانات أداء', 'Published content missing performance data',
           'publication', p.id,
           jsonb_build_object('rule','published_without_performance','published_at',p.published_at,'threshold_days',3),
           'pub_no_perf:'||p.id::text
    FROM public.mkt_publications p
    WHERE p.status='published' AND p.published_at < now() - interval '3 days'
      AND NOT EXISTS (SELECT 1 FROM public.mkt_performance_snapshots s WHERE s.publication_id=p.id)
    ON CONFLICT (dedup_key) DO NOTHING RETURNING 1)
  SELECT count(*) INTO n FROM x; kind:='published_without_performance'; emitted:=n; RETURN NEXT;

  -- 7. campaign nearing end date with low completion
  WITH x AS (
    INSERT INTO public.mkt_mgmt_alerts(kind,severity,title_ar,title_en,target_type,target_id,evidence,dedup_key)
    SELECT 'campaign_at_risk','critical',
           'حملة معرّضة للخطر: '||c.name_ar, 'Campaign at risk: '||COALESCE(c.name_en,c.name_ar),
           'campaign', c.id,
           jsonb_build_object('rule','campaign_at_risk','end_date',c.end_date,
             'published', (SELECT count(*) FROM public.mkt_content_items i WHERE i.campaign_id=c.id AND i.status='published'),
             'total', (SELECT count(*) FROM public.mkt_content_items i WHERE i.campaign_id=c.id)),
           'campaign_at_risk:'||c.id::text||':'||c.end_date::text
    FROM public.mkt_internal_campaigns c
    WHERE c.status='active' AND c.end_date IS NOT NULL
      AND c.end_date BETWEEN current_date AND current_date + 7
      AND (SELECT count(*) FROM public.mkt_content_items i WHERE i.campaign_id=c.id AND i.status='published')
          < (SELECT count(*) FROM public.mkt_content_items i WHERE i.campaign_id=c.id) * 0.5
      AND EXISTS (SELECT 1 FROM public.mkt_content_items i WHERE i.campaign_id=c.id)
    ON CONFLICT (dedup_key) DO NOTHING RETURNING 1)
  SELECT count(*) INTO n FROM x; kind:='campaign_at_risk'; emitted:=n; RETURN NEXT;

  -- resolve alerts whose cause has cleared
  UPDATE public.mkt_mgmt_alerts a SET resolved_at=now()
  WHERE a.resolved_at IS NULL AND (
    (a.kind='content_overdue' AND EXISTS (SELECT 1 FROM public.mkt_content_items i
        WHERE i.id=a.target_id AND (i.status IN ('published','cancelled','archived') OR i.due_date >= current_date)))
    OR (a.kind='campaign_without_content' AND EXISTS (SELECT 1 FROM public.mkt_content_items i WHERE i.campaign_id=a.target_id))
    OR (a.kind='content_without_owner' AND EXISTS (SELECT 1 FROM public.mkt_content_items i WHERE i.id=a.target_id AND i.owner_user_id IS NOT NULL))
    OR (a.kind='published_without_performance' AND EXISTS (SELECT 1 FROM public.mkt_performance_snapshots s WHERE s.publication_id=a.target_id))
  );
  RETURN;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_mgmt_generate_alerts"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_mgmt_generate_alerts"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_mgmt_generate_v2_alerts()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE out jsonb := '[]'::jsonb; n int; r record;
BEGIN
  n := 0;
  FOR r IN SELECT p.id, p.name_ar FROM public.mkt_plans p
            WHERE p.status = 'active' AND p.archived_at IS NULL
              AND (p.strategy_version_id IS NULL
                   OR NOT EXISTS (SELECT 1 FROM public.mkt_strategy_versions s
                                   WHERE s.id = p.strategy_version_id AND s.status = 'approved'))
  LOOP
    n := n + public.mkt_alert_emit('plan_without_approved_strategy','critical',
      'خطة نشطة بلا استراتيجية معتمدة', 'Active plan without an approved strategy',
      'plan', r.id, jsonb_build_object('plan', r.name_ar),
      'plan_no_strategy:'||r.id::text);
  END LOOP;
  out := out || jsonb_build_array(jsonb_build_object('kind','plan_without_approved_strategy','emitted',n));

  n := 0;
  FOR r IN SELECT p.id, p.name_ar FROM public.mkt_plans p
            WHERE p.status IN ('approved','active') AND p.archived_at IS NULL
              AND NOT EXISTS (SELECT 1 FROM public.mkt_goals g
                               WHERE g.plan_id = p.id AND g.archived_at IS NULL)
  LOOP
    n := n + public.mkt_alert_emit('plan_without_goals','critical',
      'خطة بلا أهداف', 'Plan without goals', 'plan', r.id,
      jsonb_build_object('plan', r.name_ar), 'plan_no_goals:'||r.id::text);
  END LOOP;
  out := out || jsonb_build_array(jsonb_build_object('kind','plan_without_goals','emitted',n));

  n := 0;
  FOR r IN SELECT g.id, g.name_ar FROM public.mkt_goals g
            WHERE g.status = 'active' AND g.archived_at IS NULL
              AND (g.source_of_truth IS NULL OR btrim(g.source_of_truth) = '')
  LOOP
    n := n + public.mkt_alert_emit('goal_without_source_of_truth','warning',
      'هدف بلا مصدر قياس', 'Goal without a source of truth', 'goal', r.id,
      jsonb_build_object('goal', r.name_ar), 'goal_no_source:'||r.id::text);
  END LOOP;
  out := out || jsonb_build_array(jsonb_build_object('kind','goal_without_source_of_truth','emitted',n));

  n := 0;
  FOR r IN SELECT g.id, g.name_ar, g.result FROM public.mkt_goals g
            WHERE g.status = 'active' AND g.archived_at IS NULL AND g.result = 'off_track'
  LOOP
    n := n + public.mkt_alert_emit('goal_off_track','critical',
      'هدف خارج المسار', 'Goal off track', 'goal', r.id,
      jsonb_build_object('goal', r.name_ar, 'result', r.result), 'goal_off_track:'||r.id::text);
  END LOOP;
  out := out || jsonb_build_array(jsonb_build_object('kind','goal_off_track','emitted',n));

  n := 0;
  FOR r IN SELECT i.id, i.name_ar FROM public.mkt_initiatives i
            WHERE i.status IN ('proposed','active') AND i.archived_at IS NULL
              AND i.primary_goal_id IS NULL
  LOOP
    n := n + public.mkt_alert_emit('initiative_without_primary_goal','warning',
      'مبادرة بلا هدف رئيسي', 'Initiative without a primary goal', 'initiative', r.id,
      jsonb_build_object('initiative', r.name_ar), 'init_no_goal:'||r.id::text);
  END LOOP;
  out := out || jsonb_build_array(jsonb_build_object('kind','initiative_without_primary_goal','emitted',n));

  n := 0;
  FOR r IN SELECT i.id, i.name_ar FROM public.mkt_initiatives i
            WHERE i.status = 'active' AND i.archived_at IS NULL
              AND NOT EXISTS (SELECT 1 FROM public.mkt_programs pr WHERE pr.initiative_id = i.id)
              AND NOT EXISTS (SELECT 1 FROM public.mkt_internal_campaigns c WHERE c.initiative_id = i.id)
  LOOP
    n := n + public.mkt_alert_emit('initiative_without_activity','warning',
      'مبادرة نشطة بلا برامج أو حملات', 'Active initiative with no programs or campaigns',
      'initiative', r.id, jsonb_build_object('initiative', r.name_ar),
      'init_no_activity:'||r.id::text);
  END LOOP;
  out := out || jsonb_build_array(jsonb_build_object('kind','initiative_without_activity','emitted',n));

  n := 0;
  FOR r IN SELECT p.id, p.name_ar FROM public.mkt_programs p
            WHERE p.status = 'active' AND p.archived_at IS NULL AND p.commitment_count IS NULL
  LOOP
    n := n + public.mkt_alert_emit('program_without_commitment','warning',
      'برنامج بلا التزام متكرر', 'Program without a recurring commitment', 'program', r.id,
      jsonb_build_object('program', r.name_ar),
      'prog_no_commitment:'||r.id::text);
  END LOOP;
  out := out || jsonb_build_array(jsonb_build_object('kind','program_without_commitment','emitted',n));

  n := 0;
  FOR r IN SELECT p.id, p.name_ar, p.commitment_count, p.commitment_unit
             FROM public.mkt_programs p
            WHERE p.status = 'active' AND p.archived_at IS NULL
              AND p.commitment_unit = 'week' AND p.commitment_count > 0
              AND (SELECT count(*) FROM public.mkt_content_items ci
                    WHERE ci.origin_program_id = p.id
                      AND ci.created_at >= date_trunc('week', now()) - interval '7 days'
                      AND ci.created_at <  date_trunc('week', now())) < p.commitment_count
  LOOP
    n := n + public.mkt_alert_emit('program_commitment_overdue','warning',
      'التزام برنامج غير مُنجز', 'Program commitment not met last week', 'program', r.id,
      jsonb_build_object('committed', r.commitment_count, 'unit', r.commitment_unit),
      'prog_overdue:'||r.id::text||':'||to_char(date_trunc('week', now()), 'IYYY-IW'));
  END LOOP;
  out := out || jsonb_build_array(jsonb_build_object('kind','program_commitment_overdue','emitted',n));

  n := 0;
  FOR r IN SELECT c.id, c.code FROM public.mkt_internal_campaigns c
            WHERE c.status IN ('planned','active') AND c.archived_at IS NULL
              AND jsonb_array_length(COALESCE(c.deliverables, '[]'::jsonb)) = 0
  LOOP
    n := n + public.mkt_alert_emit('campaign_without_deliverables','warning',
      'حملة بلا مخرجات محددة', 'Campaign without deliverables', 'campaign', r.id,
      jsonb_build_object('code', r.code), 'camp_no_deliverables:'||r.id::text);
  END LOOP;
  out := out || jsonb_build_array(jsonb_build_object('kind','campaign_without_deliverables','emitted',n));

  n := 0;
  FOR r IN
    SELECT cp.id AS channel_plan_id, a.week_start, cp.platform,
           cp.max_per_week,
           sum(a.slots_requested) FILTER (WHERE a.allocation_kind='campaign_allocation') AS requested,
           sum(a.slots_requested) FILTER (WHERE a.allocation_kind='program_reservation')  AS reserved,
           COALESCE(sum(a.slots_requested) FILTER (WHERE a.allocation_kind='reactive_reserve'),
                    cp.reactive_reserve) AS reactive
      FROM public.mkt_capacity_allocations a
      JOIN public.mkt_channel_plans cp ON cp.id = a.channel_plan_id
     WHERE cp.max_per_week IS NOT NULL
     GROUP BY cp.id, a.week_start, cp.platform, cp.max_per_week, cp.reactive_reserve
    HAVING COALESCE(sum(a.slots_requested) FILTER (WHERE a.allocation_kind='campaign_allocation'), 0)
         > cp.max_per_week
         - COALESCE(sum(a.slots_requested) FILTER (WHERE a.allocation_kind='program_reservation'), 0)
         - COALESCE(sum(a.slots_requested) FILTER (WHERE a.allocation_kind='reactive_reserve'),
                    cp.reactive_reserve)
  LOOP
    n := n + public.mkt_alert_emit('channel_over_allocated','critical',
      'طلبات الحملات تتجاوز سعة القناة', 'Campaign requests exceed channel capacity',
      'channel_plan', r.channel_plan_id,
      jsonb_build_object('platform', r.platform, 'week_start', r.week_start,
                         'week_capacity', r.max_per_week, 'program_reserved', r.reserved,
                         'reactive_reserved', r.reactive, 'campaign_requested', r.requested),
      'chan_over:'||r.channel_plan_id::text||':'||r.week_start::text);
  END LOOP;
  out := out || jsonb_build_array(jsonb_build_object('kind','channel_over_allocated','emitted',n));

  n := 0;
  FOR r IN SELECT ci.id, ci.content_number FROM public.mkt_content_items ci
            WHERE ci.status IN ('internal_review','awaiting_final_approval')
              AND ci.archived_at IS NULL
              AND array_length(public.mkt_content_missing_context(ci.id), 1) > 0
  LOOP
    n := n + public.mkt_alert_emit('content_without_strategic_context','warning',
      'محتوى بانتظار الاعتماد بلا سياق استراتيجي',
      'Content awaiting approval without strategic context', 'content_item', r.id,
      jsonb_build_object('content_number', r.content_number,
                         'missing', public.mkt_content_missing_context(r.id)),
      'content_no_context:'||r.id::text);
  END LOOP;
  out := out || jsonb_build_array(jsonb_build_object('kind','content_without_strategic_context','emitted',n));

  n := 0;
  FOR r IN SELECT ad.id, ad.name FROM public.mkt_ads ad
            WHERE ad.status = 'active'
              AND (ad.content_item_id IS NULL
                   OR NOT EXISTS (SELECT 1 FROM public.mkt_content_items ci
                                   WHERE ci.id = ad.content_item_id
                                     AND ci.status IN ('approved','ready_to_publish','scheduled','published')))
  LOOP
    n := n + public.mkt_alert_emit('ad_without_approved_creative','critical',
      'إعلان نشط بلا مادة معتمدة', 'Active ad without an approved creative', 'ad', r.id,
      jsonb_build_object('ad', r.name), 'ad_no_creative:'||r.id::text);
  END LOOP;
  out := out || jsonb_build_array(jsonb_build_object('kind','ad_without_approved_creative','emitted',n));

  n := 0;
  FOR r IN SELECT ci.id, ci.content_number FROM public.mkt_content_items ci
            WHERE ci.needs_classification AND ci.archived_at IS NULL
  LOOP
    n := n + public.mkt_alert_emit('legacy_needs_classification','info',
      'سجل قديم يحتاج تصنيفاً استراتيجياً', 'Legacy record needs strategic classification',
      'content_item', r.id, jsonb_build_object('content_number', r.content_number),
      'legacy_class:'||r.id::text);
  END LOOP;
  out := out || jsonb_build_array(jsonb_build_object('kind','legacy_needs_classification','emitted',n));

  RETURN out;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_mgmt_generate_v2_alerts"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_mgmt_generate_v2_alerts"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_mgmt_overview(p_limit integer DEFAULT 12)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object(
    'generated_at', now(),
    'kpis', jsonb_build_object(
      'planned_this_month', (SELECT count(*) FROM mkt_content_items
         WHERE archived_at IS NULL AND planned_publish_at >= date_trunc('month', now())
           AND planned_publish_at < date_trunc('month', now()) + interval '1 month'),
      'in_production', (SELECT count(*) FROM mkt_content_items WHERE archived_at IS NULL
         AND status IN ('writing','approved_for_production','raw_assets_required','recording','designing','editing')),
      'awaiting_approval', (SELECT count(*) FROM mkt_content_items WHERE archived_at IS NULL
         AND status IN ('awaiting_script_approval','awaiting_final_approval','internal_review')),
      'ready_to_publish', (SELECT count(*) FROM mkt_content_items WHERE archived_at IS NULL AND status='ready_to_publish'),
      'scheduled', (SELECT count(*) FROM mkt_publications WHERE status='scheduled'),
      'published_this_month', (SELECT count(*) FROM mkt_publications
         WHERE status='published' AND published_at >= date_trunc('month', now())),
      'late', (SELECT count(*) FROM mkt_content_items WHERE archived_at IS NULL
         AND due_date < current_date AND status NOT IN ('published','cancelled','archived')),
      'blocked', (SELECT count(*) FROM mkt_content_tasks WHERE status='blocked'),
      'active_organic_campaigns', (SELECT count(*) FROM mkt_internal_campaigns
         WHERE status='active' AND channel_mix IN ('organic','both')),
      'active_paid_campaigns', (SELECT count(*) FROM mkt_internal_campaigns
         WHERE status='active' AND channel_mix IN ('paid','both')),
      'raw_assets_available', (SELECT count(*) FROM mkt_raw_assets
         WHERE archived_at IS NULL AND usage_status='available'),
      'leads_attributed', (SELECT count(*) FROM mkt_lead_attributions WHERE client_id IS NOT NULL),
      'revenue_attributed', (SELECT sum(revenue) FROM mkt_lead_attributions),
      -- unmeasurable until a source exists: null, NOT zero
      'appointments_attributed', (SELECT count(*) FROM mkt_lead_attributions WHERE appointment_id IS NOT NULL),
      'sales_attributed', (SELECT count(*) FROM mkt_lead_attributions WHERE reservation_id IS NOT NULL)
    ),
    'due_today', COALESCE((SELECT jsonb_agg(to_jsonb(t)) FROM (
        SELECT i.id, i.content_number, i.title, i.status, i.due_date, i.owner_user_id
        FROM mkt_content_items i WHERE i.archived_at IS NULL AND i.due_date = current_date
          AND i.status NOT IN ('published','cancelled','archived')
        ORDER BY i.priority DESC LIMIT p_limit) t), '[]'::jsonb),
    'overdue', COALESCE((SELECT jsonb_agg(to_jsonb(t)) FROM (
        SELECT i.id, i.content_number, i.title, i.status, i.due_date,
               (current_date - i.due_date) AS days_late
        FROM mkt_content_items i WHERE i.archived_at IS NULL AND i.due_date < current_date
          AND i.status NOT IN ('published','cancelled','archived')
        ORDER BY i.due_date LIMIT p_limit) t), '[]'::jsonb),
    'approval_queue', COALESCE((SELECT jsonb_agg(to_jsonb(t)) FROM (
        SELECT a.id, a.stage, a.target_id, a.created_at, i.title, i.content_number,
               round(EXTRACT(EPOCH FROM (now()-a.created_at))/3600)::int AS hours_waiting
        FROM mkt_approvals a LEFT JOIN mkt_content_items i ON i.id=a.target_id
        WHERE a.decision='pending' ORDER BY a.created_at LIMIT p_limit) t), '[]'::jsonb),
    'publishing_queue', COALESCE((SELECT jsonb_agg(to_jsonb(t)) FROM (
        SELECT p.id, p.platform, p.scheduled_for, p.status, i.title, i.content_number,
               EXISTS (SELECT 1 FROM mkt_content_versions v WHERE v.content_item_id=p.content_item_id
                        AND v.approval_state='approved') AS has_approved_version
        FROM mkt_publications p JOIN mkt_content_items i ON i.id=p.content_item_id
        WHERE p.status IN ('ready','scheduled') ORDER BY p.scheduled_for NULLS LAST LIMIT p_limit) t), '[]'::jsonb),
    'recently_published', COALESCE((SELECT jsonb_agg(to_jsonb(t)) FROM (
        SELECT p.id, p.platform, p.published_at, p.published_url, i.title, i.content_number,
               EXISTS (SELECT 1 FROM mkt_performance_snapshots s WHERE s.publication_id=p.id) AS has_performance
        FROM mkt_publications p JOIN mkt_content_items i ON i.id=p.content_item_id
        WHERE p.status='published' ORDER BY p.published_at DESC LIMIT p_limit) t), '[]'::jsonb),
    'alerts', COALESCE((SELECT jsonb_agg(to_jsonb(t)) FROM (
        SELECT a.id, a.kind, a.severity, a.title_ar, a.title_en, a.target_type, a.target_id, a.evidence, a.generated_at
        FROM mkt_mgmt_alerts a WHERE a.resolved_at IS NULL AND a.dismissed=false
        ORDER BY CASE a.severity WHEN 'critical' THEN 0 WHEN 'warning' THEN 1 ELSE 2 END,
                 a.generated_at DESC LIMIT p_limit) t), '[]'::jsonb),
    'workload', COALESCE((SELECT jsonb_agg(to_jsonb(t)) FROM (
        SELECT t2.assigned_user_id, count(*) AS open_tasks,
               count(*) FILTER (WHERE t2.due_date < current_date) AS overdue_tasks
        FROM mkt_content_tasks t2
        WHERE t2.assigned_user_id IS NOT NULL AND t2.status NOT IN ('completed','cancelled')
        GROUP BY 1 ORDER BY 2 DESC LIMIT p_limit) t), '[]'::jsonb),
    'coverage', jsonb_build_object(
      'campaigns_total', (SELECT count(*) FROM mkt_internal_campaigns WHERE archived_at IS NULL),
      'content_total',   (SELECT count(*) FROM mkt_content_items WHERE archived_at IS NULL),
      'publications_total', (SELECT count(*) FROM mkt_publications),
      'assets_total',    (SELECT count(*) FROM mkt_raw_assets WHERE archived_at IS NULL),
      'note_ar', 'أرقام الإسناد تحتسب ما هو مسجَّل فقط. غياب الرقم يعني أنه غير مسجَّل، وليس أنه صفر.', 'note', 'Attribution figures count only recorded attributions. Absence of a number means not recorded, not zero.'
    )
  );
$function$;
REVOKE ALL ON FUNCTION public."mkt_mgmt_overview"(p_limit integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_mgmt_overview"(p_limit integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_next_campaign_code()
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_code text; v_guard int := 0;
BEGIN
  LOOP
    v_code := 'CMP-' || lpad(nextval('public.mkt_campaign_code_seq')::text, 4, '0');
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.mkt_internal_campaigns WHERE code = v_code);
    v_guard := v_guard + 1;
    IF v_guard > 10000 THEN
      RAISE EXCEPTION 'MKT:campaign_code_unavailable' USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;
  RETURN v_code;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_next_campaign_code"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_next_campaign_code"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_norm_ar(t text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  SELECT lower(btrim(regexp_replace(
    translate(COALESCE(t,''),
      'أإآٱىﻻئؤةـًٌٍَُِّْ',
      'ااااي  ه          '),
    '\s+', ' ', 'g')));
$function$;
REVOKE ALL ON FUNCTION public."mkt_norm_ar"(t text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.mkt_norm_phrase(p text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT lower(btrim(regexp_replace(
           translate(coalesce(p, ''), 'أإآىةـ', 'ااايه'),
           '\s+', ' ', 'g')))
$function$;
REVOKE ALL ON FUNCTION public."mkt_norm_phrase"(p text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.mkt_notification_emit(p_insight_id uuid, p_kind text, p_dedup_key text, p_organization_id uuid DEFAULT NULL::uuid, p_project_id uuid DEFAULT NULL::uuid, p_payload jsonb DEFAULT '{}'::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_id uuid;
BEGIN
  INSERT INTO public.mkt_notifications (insight_id, kind, dedup_key, organization_id, project_id, payload)
  VALUES (p_insight_id, p_kind, p_dedup_key, p_organization_id, p_project_id, COALESCE(p_payload,'{}'::jsonb))
  ON CONFLICT (dedup_key) DO NOTHING RETURNING id INTO v_id;
  RETURN v_id;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_notification_emit"(p_insight_id uuid, p_kind text, p_dedup_key text, p_organization_id uuid, p_project_id uuid, p_payload jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_notification_emit"(p_insight_id uuid, p_kind text, p_dedup_key text, p_organization_id uuid, p_project_id uuid, p_payload jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_ops_dashboard()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH ph AS (SELECT mkt_provider_health() AS v), q AS (SELECT mkt_queue_health() AS v)
  SELECT jsonb_build_object(
    'generated_at', now(),
    'providers', (SELECT v FROM ph),
    'provider_counts', (SELECT jsonb_build_object(
        'healthy', count(*) FILTER (WHERE e->>'health_status'='healthy' OR ((e->>'success_rate')::numeric >= 0.8 AND (e->>'consecutive_failures')::int = 0)),
        'degraded', count(*) FILTER (WHERE (e->>'consecutive_failures')::int BETWEEN 1 AND 2 OR ((e->>'success_rate')::numeric < 0.8 AND (e->>'success_rate') IS NOT NULL)),
        'offline', count(*) FILTER (WHERE (e->>'consecutive_failures')::int >= 3 OR NOT (e->>'is_enabled')::boolean),
        'total', count(*))
      FROM jsonb_array_elements((SELECT v FROM ph)) e),
    'queue', (SELECT v FROM q),
    'diagnostics', (SELECT COALESCE(jsonb_object_agg(check_name, jsonb_build_object('status',status,'detail',detail,'checked_at',checked_at)),'{}'::jsonb) FROM mkt_diagnostics),
    'heartbeats', (SELECT COALESCE(jsonb_object_agg(component, last_beat_at),'{}'::jsonb) FROM mkt_ops_heartbeats),
    'cost', mkt_cost_summary(),
    'open_alerts', (SELECT count(*) FROM mkt_ops_alerts WHERE status='open'),
    'critical_alerts', (SELECT count(*) FROM mkt_ops_alerts WHERE status='open' AND severity='critical'),
    'last_success_collection', (SELECT max(finished_at) FROM mkt_ingestion_runs WHERE status IN ('succeeded','partial')),
    'last_failed_collection', (SELECT max(finished_at) FROM mkt_ingestion_runs WHERE status='failed'),
    'jobs_running', (SELECT count(*) FROM mkt_collection_jobs WHERE status='running'),
    'avg_collection_duration_ms', (SELECT round(avg(EXTRACT(EPOCH FROM (finished_at-started_at))*1000)) FROM mkt_ingestion_runs WHERE finished_at IS NOT NULL AND started_at > now()-interval '7 days'),
    'collections_today', (SELECT count(*) FROM mkt_ingestion_runs WHERE started_at >= date_trunc('day',now()) AND status<>'running'),
    'failures_today', (SELECT count(*) FROM mkt_ingestion_runs WHERE started_at >= date_trunc('day',now()) AND status='failed'),
    'collection_paused', COALESCE((SELECT (value#>>'{}')::boolean FROM mkt_settings WHERE key='collection_paused'), false)
  );
$function$;
REVOKE ALL ON FUNCTION public."mkt_ops_dashboard"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_ops_dashboard"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_ops_evaluate()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  fresh jsonb; diag jsonb; cost jsonb; q jsonb; r record;
  backlog_n numeric := mkt_setting_num('ops_queue_backlog_count',25);
  backlog_age numeric := mkt_setting_num('ops_queue_backlog_age_minutes',30);
  timeout_m numeric := mkt_setting_num('ops_collection_timeout_minutes',20);
  cons_n numeric := mkt_setting_num('ops_consecutive_failures_alert',3);
  n_pending int; oldest timestamptz;
BEGIN
  PERFORM mkt_heartbeat('ops', jsonb_build_object('at', now()));
  PERFORM mkt_metrics_capture(current_date);
  PERFORM mkt_metrics_capture(current_date - 1);
  diag := mkt_run_diagnostics();
  fresh := mkt_freshness_scan();
  cost := mkt_cost_summary();
  q := mkt_queue_health();

  SELECT count(*), min(created_at) INTO n_pending, oldest FROM mkt_collection_jobs WHERE status='queued';
  IF n_pending >= backlog_n OR (oldest IS NOT NULL AND oldest < now() - (backlog_age * interval '1 minute')) THEN
    PERFORM mkt_alert_emit('queue_backlog','queue_backlog','تكدّس في قائمة المهام','warning','queue','queue',
      n_pending||' مهمة معلّقة',jsonb_build_object('pending', n_pending, 'oldest', oldest));
  ELSE
    PERFORM mkt_alert_resolve('queue_backlog','queue');
  END IF;

  FOR r IN SELECT id, kind, provider, started_at FROM mkt_collection_jobs WHERE status='running' AND started_at < now() - (timeout_m * interval '1 minute') LOOP
    PERFORM mkt_alert_emit('collection_timeout','collection_timeout:'||r.id,'مهمة تجاوزت المهلة — '||r.kind,'warning','queue',r.id::text,
      'قيد التشغيل منذ '||round(EXTRACT(EPOCH FROM (now()-r.started_at))/60)||' دقيقة',jsonb_build_object('provider', r.provider, 'started_at', r.started_at));
  END LOOP;

  IF (cost->'spike'->>'is_spike')::boolean THEN
    PERFORM mkt_alert_emit('cost_spike','cost_spike:'||current_date,'ارتفاع غير معتاد في التكلفة','critical','system','cost',
      'تكلفة اليوم '||(cost->'spike'->>'today_usd')||'$ مقابل متوسط '||(cost->'spike'->>'avg7_usd')||'$',cost->'spike');
  ELSE
    PERFORM mkt_alert_resolve('cost_spike', 'cost');
  END IF;

  FOR r IN SELECT provider_key pk, display_name dn FROM mkt_providers WHERE is_enabled LOOP
    IF (SELECT count(*) FROM mkt_ingestion_runs x WHERE x.provider=r.pk AND x.status='failed'
        AND x.started_at > COALESCE((SELECT max(s.started_at) FROM mkt_ingestion_runs s WHERE s.provider=r.pk AND s.status IN ('succeeded','partial')),'-infinity'::timestamptz)) >= cons_n THEN
      PERFORM mkt_alert_emit('consecutive_failures','consecutive_failures:'||r.pk,'إخفاقات متتالية — '||r.dn,'critical','provider',r.pk,NULL,
        jsonb_build_object('threshold', cons_n));
    ELSE
      PERFORM mkt_alert_resolve('consecutive_failures', r.pk);
    END IF;
  END LOOP;

  BEGIN
    PERFORM public.mkt_generate_trend_insights();
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'mkt_generate_trend_insights failed during ops evaluate: % (%)', SQLERRM, SQLSTATE;
  END;

  BEGIN
    PERFORM public.mkt_check_processing_health();
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'mkt_check_processing_health failed during ops evaluate: % (%)', SQLERRM, SQLSTATE;
  END;

  RETURN jsonb_build_object('evaluated_at', now(), 'freshness', fresh, 'diagnostics', diag, 'queue', q,
    'cost_spike', cost->'spike', 'open_alerts', (SELECT count(*) FROM mkt_ops_alerts WHERE status='open'));
END $function$;
REVOKE ALL ON FUNCTION public."mkt_ops_evaluate"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_ops_evaluate"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_org_health()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT COALESCE(jsonb_agg(row ORDER BY (row->>'is_stale')::boolean DESC NULLS LAST), '[]'::jsonb) FROM (
    SELECT jsonb_build_object(
      'organization_id', o.id,
      'name_ar', o.name_ar, 'name_en', o.name_en, 'org_type', o.org_type,
      'accounts', (SELECT count(*) FROM mkt_social_accounts a WHERE a.organization_id=o.id AND a.collection_enabled),
      'last_success_collection', (SELECT max(a.last_synced_at) FROM mkt_social_accounts a WHERE a.organization_id=o.id),
      'last_metrics_update', (SELECT max(a.last_metrics_at) FROM mkt_social_accounts a WHERE a.organization_id=o.id),
      'last_new_content', (SELECT max(first_seen_at) FROM mkt_content_posts c WHERE c.organization_id=o.id),
      'last_paid_ad', (SELECT max(first_seen_at) FROM mkt_paid_ads pa WHERE pa.organization_id=o.id),
      'cadence', (SELECT to_jsonb(a.cadence) FROM mkt_social_accounts a WHERE a.organization_id=o.id AND a.collection_enabled LIMIT 1),
      'next_scheduled_run', (SELECT min(j.next_run_at) FROM mkt_collection_jobs j JOIN mkt_social_accounts a ON a.id=j.social_account_id WHERE a.organization_id=o.id AND j.status IN ('pending','retrying')),
      'consecutive_failures', (SELECT count(*) FROM mkt_ingestion_runs r JOIN mkt_social_accounts a ON a.id=r.source_account_id WHERE a.organization_id=o.id AND r.status='failed'
          AND r.started_at > COALESCE((SELECT max(s.started_at) FROM mkt_ingestion_runs s JOIN mkt_social_accounts a2 ON a2.id=s.source_account_id WHERE a2.organization_id=o.id AND s.status IN ('succeeded','partial')), '-infinity'::timestamptz)),
      'is_stale', (SELECT COALESCE(max(a.last_synced_at) < now() - (mkt_setting_num('ops_org_stale_hours',26) * interval '1 hour'), true)
          FROM mkt_social_accounts a WHERE a.organization_id=o.id AND a.collection_enabled)
    ) AS row
    FROM mkt_organizations o
    WHERE EXISTS (SELECT 1 FROM mkt_social_accounts a WHERE a.organization_id=o.id AND a.collection_enabled)
       OR o.meta_confirmed
  ) x;
$function$;
REVOKE ALL ON FUNCTION public."mkt_org_health"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_org_health"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_org_in_our_projects_scope(p_org uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.mkt_project_organizations po
    JOIN public.v_our_projects_scope s ON s.project_id = po.project_id
    WHERE po.organization_id = p_org AND po.is_active
  );
$function$;
REVOKE ALL ON FUNCTION public."mkt_org_in_our_projects_scope"(p_org uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_org_in_our_projects_scope"(p_org uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_org_name_key(p text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT regexp_replace(
           regexp_replace(
             translate(regexp_replace(coalesce(p, ''), '[ً-ْـ]', '', 'g'),  -- harakat U+064B..U+0652 + tatweel U+0640
                       'أإآةى', 'اااهي'),
             '(للتسويق العقاري|التسويق العقاري|للتسويق|العقاريه|العقاري|شركه|مؤسسه)', '', 'g'),
           '[[:space:]_.،,|-]+', '', 'g');
$function$;
REVOKE ALL ON FUNCTION public."mkt_org_name_key"(p text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.mkt_org_set_advertiser(p_org uuid, p_page_id text, p_advertiser_id text, p_page_url text, p_display_name text, p_verification jsonb DEFAULT NULL::jsonb, p_confirmed boolean DEFAULT true, p_candidates jsonb DEFAULT NULL::jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_old_page text; v_old_confirmed boolean;
BEGIN
  SELECT meta_page_id, meta_confirmed INTO v_old_page, v_old_confirmed FROM public.mkt_organizations WHERE id=p_org;

  IF p_confirmed THEN
    IF p_page_id IS NULL OR p_page_id = '' THEN
      RAISE EXCEPTION 'a confirmed advertiser must have a Meta Page ID' USING ERRCODE='23514';
    END IF;
    IF v_old_page IS NOT NULL AND v_old_page <> p_page_id THEN
      INSERT INTO public.mkt_advertiser_audit(organization_id, event, old_page_id, new_page_id, detail)
      VALUES (p_org, 'page_id_changed', v_old_page, p_page_id, COALESCE(p_verification,'{}'::jsonb));
    END IF;
    UPDATE public.mkt_organizations SET
      meta_page_id=p_page_id, meta_advertiser_id=COALESCE(p_advertiser_id, p_page_id),
      meta_page_url=p_page_url, meta_display_name=p_display_name,
      meta_verification=p_verification, meta_confirmation_evidence=p_verification,
      meta_discovery_confidence=(p_verification->>'confidence'),
      meta_confirmed=true, meta_confirmed_at=now(),
      meta_candidates=COALESCE(p_candidates, meta_candidates), updated_at=now()
    WHERE id=p_org;
    INSERT INTO public.mkt_advertiser_audit(organization_id, event, old_page_id, new_page_id, detail)
    VALUES (p_org, 'confirmed', v_old_page, p_page_id, COALESCE(p_verification,'{}'::jsonb));
  ELSE
    IF COALESCE(v_old_confirmed,false) AND (p_page_id IS NULL OR p_page_id='') THEN
      UPDATE public.mkt_organizations SET meta_candidates=COALESCE(p_candidates, meta_candidates), updated_at=now() WHERE id=p_org;
    ELSE
      IF COALESCE(v_old_confirmed,false) THEN
        INSERT INTO public.mkt_advertiser_audit(organization_id, event, old_page_id, new_page_id, detail)
        VALUES (p_org, 'unconfirmed', v_old_page, NULL, COALESCE(p_verification,'{}'::jsonb));
      END IF;
      UPDATE public.mkt_organizations SET
        meta_page_id=p_page_id, meta_advertiser_id=p_advertiser_id, meta_page_url=p_page_url,
        meta_display_name=p_display_name, meta_verification=p_verification,
        meta_confirmed=false, meta_confirmed_at=NULL,
        meta_candidates=COALESCE(p_candidates, meta_candidates), updated_at=now()
      WHERE id=p_org;
    END IF;
  END IF;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_org_set_advertiser"(p_org uuid, p_page_id text, p_advertiser_id text, p_page_url text, p_display_name text, p_verification jsonb, p_confirmed boolean, p_candidates jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_org_set_advertiser"(p_org uuid, p_page_id text, p_advertiser_id text, p_page_url text, p_display_name text, p_verification jsonb, p_confirmed boolean, p_candidates jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_organization_intelligence(p_org_id uuid, p_from date DEFAULT NULL::date, p_to date DEFAULT NULL::date, p_limit integer DEFAULT 10)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_lim  int  := greatest(1, least(coalesce(p_limit,10), 50));
  v_from date := coalesce(p_from, '1900-01-01'::date);
  v_to   date := coalesce(p_to,   '2999-12-31'::date);
  v_out  jsonb;
BEGIN
  SELECT jsonb_build_object(
    'generated_at', now(),
    'window', jsonb_build_object('from', p_from, 'to', p_to),

    'organization', (
      SELECT jsonb_build_object(
        'id', o.id, 'name', coalesce(o.name_en, o.name_ar),
        'name_ar', o.name_ar, 'name_en', o.name_en,
        'website', o.website, 'hq_city', o.hq_city, 'status', o.status,
        'followers_cached', o.followers_cached,
        'meta_page_url', o.meta_page_url, 'meta_confirmed', o.meta_confirmed,
        'developer_record_id', o.developer_record_id)
      FROM mkt_organizations o WHERE o.id = p_org_id),

    -- What this org IS, derived from its links (never from org_type, which is
    -- superseded — see docs §2.6).
    'roles', coalesce((
      SELECT jsonb_object_agg(relationship_type, n) FROM (
        SELECT relationship_type, count(DISTINCT project_id) AS n
        FROM mkt_project_organizations WHERE organization_id = p_org_id
        GROUP BY relationship_type) r), '{}'::jsonb),

    -- ── Projects it develops / markets, with their marketing state ─────────
    'projects', jsonb_build_object(
      'total', (SELECT count(DISTINCT project_id) FROM mkt_project_organizations
                WHERE organization_id = p_org_id),
      'shown', v_lim,
      'items', coalesce((
        SELECT jsonb_agg(x ORDER BY (x->>'post_count')::int DESC NULLS LAST) FROM (
          SELECT jsonb_build_object(
            'project_id', po.project_id,
            'name', r.data->>'project_name',
            'city', r.data->>'city_name',
            'status', r.data->>'project_status',
            'role', po.relationship_type,
            'human_confirmed', po.human_confirmed,
            'post_count', coalesce(s.post_count, 0),
            'candidate_post_count', coalesce(s.candidate_post_count, 0),
            'fact_count', coalesce(s.fact_count, 0),
            'last_activity_at', s.last_activity_at,
            'min_advertised_price', s.min_advertised_price,
            'max_advertised_price', s.max_advertised_price) AS x
          FROM mkt_project_organizations po
          LEFT JOIN unified_records r ON r.id = po.project_id
          LEFT JOIN mkt_project_marketing_state s ON s.project_id = po.project_id
          WHERE po.organization_id = p_org_id
          ORDER BY coalesce(s.post_count,0) DESC, s.last_activity_at DESC NULLS LAST
          LIMIT v_lim) z), '[]'::jsonb)),

    'social_accounts', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', sa.id, 'platform', sa.platform, 'handle', sa.handle,
        'profile_url', sa.profile_url, 'followers', sa.followers,
        'verified', sa.verified, 'collection_enabled', sa.collection_enabled,
        'last_synced_at', sa.last_synced_at)
        ORDER BY sa.followers DESC NULLS LAST, sa.platform)
      FROM mkt_social_accounts sa WHERE sa.organization_id = p_org_id), '[]'::jsonb),

    -- ── Audience growth. Honest about whether it is measurable AT ALL. ─────
    'audience', (
      WITH series AS (
        SELECT am.social_account_id, am.captured_at, am.followers
        FROM mkt_account_metrics am
        JOIN mkt_social_accounts sa ON sa.id = am.social_account_id
        WHERE sa.organization_id = p_org_id
      ),
      per_account AS (
        SELECT social_account_id, count(*) AS points,
               min(captured_at) AS first_at, max(captured_at) AS last_at,
               (array_agg(followers ORDER BY captured_at))[1] AS first_followers,
               (array_agg(followers ORDER BY captured_at DESC))[1] AS last_followers
        FROM series GROUP BY social_account_id
      )
      SELECT jsonb_build_object(
        'current_followers', (SELECT sum(followers) FROM mkt_social_accounts
                              WHERE organization_id = p_org_id),
        'history_points', coalesce((SELECT sum(points) FROM per_account), 0),
        -- Growth needs >= 2 observations on at least one account. Saying so is
        -- the difference between "no growth" and "we cannot see growth yet".
        'growth_measurable', coalesce((SELECT bool_or(points >= 2) FROM per_account), false),
        'net_change', (SELECT sum(last_followers - first_followers) FROM per_account WHERE points >= 2),
        'first_observed_at', (SELECT min(first_at) FROM per_account),
        'last_observed_at', (SELECT max(last_at) FROM per_account),
        'series', coalesce((
          SELECT jsonb_agg(jsonb_build_object('day', d, 'followers', f) ORDER BY d)
          FROM (SELECT captured_at::date AS d, sum(followers) AS f
                FROM series GROUP BY 1) g), '[]'::jsonb))),

    -- ── Posting frequency: rate + a current-vs-prior comparison ────────────
    'posting_frequency', (
      WITH months AS (
        SELECT t.bucket_start, t.posts
        FROM mkt_activity_trend('month', p_from, p_to, p_org_id, NULL) t
      ),
      recent AS (
        SELECT coalesce(sum(posts),0)::numeric AS n FROM months
        WHERE bucket_start >= (date_trunc('month', now()) - interval '3 months')::date
      ),
      prior AS (
        SELECT coalesce(sum(posts),0)::numeric AS n FROM months
        WHERE bucket_start >= (date_trunc('month', now()) - interval '6 months')::date
          AND bucket_start <  (date_trunc('month', now()) - interval '3 months')::date
      )
      SELECT jsonb_build_object(
        'total_posts', (SELECT coalesce(sum(posts),0) FROM months),
        'months_active', (SELECT count(*) FROM months WHERE posts > 0),
        'avg_posts_per_active_month',
          (SELECT round(avg(posts)::numeric, 1) FROM months WHERE posts > 0),
        'last_3_months', (SELECT n FROM recent),
        'prior_3_months', (SELECT n FROM prior),
        -- NULL (not 0) when there is no prior baseline: a percentage against
        -- zero history would be a fabricated claim.
        'change_pct', CASE WHEN (SELECT n FROM prior) > 0
                           THEN round(100 * ((SELECT n FROM recent) - (SELECT n FROM prior))
                                          / (SELECT n FROM prior), 1) END)),

    -- ── Paid activity ───────────────────────────────────────────────────────
    'ads', jsonb_build_object(
      'total', (SELECT count(*) FROM mkt_paid_ads WHERE organization_id = p_org_id),
      'active', (SELECT count(*) FROM mkt_paid_ads WHERE organization_id = p_org_id AND is_active),
      'shown', v_lim,
      'recent', coalesce((
        SELECT jsonb_agg(x ORDER BY x->>'started_at' DESC NULLS LAST) FROM (
          SELECT jsonb_build_object(
            'ad_id', pa.id, 'platform', pa.platform, 'headline', pa.headline,
            'cta', pa.cta, 'landing_url', pa.landing_url, 'is_active', pa.is_active,
            'started_at', coalesce(pa.platform_started_at, pa.first_seen_at),
            'ended_at', pa.platform_ended_at,
            'creative_url', pa.creative_stored_url) AS x
          FROM mkt_paid_ads pa WHERE pa.organization_id = p_org_id
          ORDER BY coalesce(pa.platform_started_at, pa.first_seen_at) DESC NULLS LAST
          LIMIT v_lim) z), '[]'::jsonb)),

    -- ── What they say. campaign_message/selling_point ARE the hooks. ───────
    'facts', (
      SELECT jsonb_object_agg(ft, vals) FROM (
        SELECT ft, coalesce((
          SELECT jsonb_agg(jsonb_build_object(
            'value', t.sample_value, 'key', t.normalized_key,
            'observations', t.observations, 'posts', t.distinct_posts,
            'first_seen', t.first_seen, 'last_seen', t.last_seen,
            'share_pct', t.share_pct))
          FROM mkt_fact_top(ft, v_lim, p_from, p_to, p_org_id, NULL) t), '[]'::jsonb) AS vals
        FROM unnest(ARRAY['cta','offer','campaign_message','selling_point','content_type',
                          'price','phone','payment_plan','unit_type','district',
                          'delivery_date','financing','amenity','audience','objective']) ft) z),

    'trends', jsonb_build_object(
      'activity', coalesce((
        SELECT jsonb_agg(jsonb_build_object(
          'bucket', t.bucket_start, 'posts', t.posts, 'ads', t.ads,
          'platforms', t.platforms, 'engagement', t.engagement) ORDER BY t.bucket_start)
        FROM mkt_activity_trend('month', p_from, p_to, p_org_id, NULL) t), '[]'::jsonb),
      'price', coalesce((
        SELECT jsonb_agg(jsonb_build_object(
          'bucket', t.bucket_start, 'observations', t.observations,
          'min', t.min_value, 'max', t.max_value, 'avg', t.avg_value) ORDER BY t.bucket_start)
        FROM mkt_fact_trend('price','month', p_from, p_to, p_org_id, NULL) t
        WHERE t.numeric_count > 0), '[]'::jsonb),
      'platforms', coalesce((
        SELECT jsonb_agg(jsonb_build_object(
          'platform', d.platform, 'posts', d.posts, 'share_pct', d.share_pct,
          'engagement', d.engagement))
        FROM mkt_platform_distribution(p_from, p_to, p_org_id, NULL) d), '[]'::jsonb)),

    'share_of_voice', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'period_start', s.period_start, 'period_end', s.period_end,
        'scope', s.scope_type, 'scope_key', s.scope_key,
        'post_count', s.post_count, 'ad_count', s.ad_count,
        'engagement_total', s.engagement_total, 'share_pct', s.share_pct)
        ORDER BY s.period_start DESC)
      FROM mkt_share_of_voice s WHERE s.organization_id = p_org_id), '[]'::jsonb),

    'campaigns', jsonb_build_object(
      'total', (SELECT count(*) FROM mkt_campaigns WHERE organization_id = p_org_id),
      'active', (SELECT count(*) FROM mkt_campaigns WHERE organization_id = p_org_id AND is_active),
      'shown', v_lim,
      'items', coalesce((
        SELECT jsonb_agg(x ORDER BY x->>'last_seen_at' DESC NULLS LAST) FROM (
          SELECT jsonb_build_object(
            'campaign_id', c.id, 'label', coalesce(c.manual_label, c.label),
            'objective', c.objective, 'platforms', to_jsonb(c.platforms),
            'is_active', c.is_active, 'member_count', c.member_count,
            'first_seen_at', c.first_seen_at, 'last_seen_at', c.last_seen_at,
            'summary', (SELECT jsonb_build_object('confidence', su.confidence,
                          'summary_ar', su.result->>'summary_ar',
                          'summary_en', su.result->>'summary_en')
                        FROM mkt_campaign_summaries su WHERE su.campaign_id = c.id)) AS x
          FROM mkt_campaigns c WHERE c.organization_id = p_org_id
          ORDER BY c.last_seen_at DESC NULLS LAST LIMIT v_lim) z), '[]'::jsonb)),

    'insights', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', i.id, 'kind', i.kind, 'severity', i.severity, 'title', i.title,
        'body', i.body, 'evidence', i.evidence, 'generated_at', i.generated_at)
        ORDER BY i.generated_at DESC)
      FROM mkt_insights i
      WHERE i.organization_id = p_org_id AND NOT coalesce(i.dismissed,false)), '[]'::jsonb),

    -- ── Coverage: what this page CANNOT answer yet, and why ────────────────
    -- Stated explicitly so an empty section is never mistaken for a zero.
    'coverage', jsonb_build_object(
      'has_content', (SELECT count(*) > 0 FROM mkt_content_posts WHERE organization_id = p_org_id),
      'has_facts',   (SELECT count(*) > 0 FROM mkt_observed_facts WHERE organization_id = p_org_id),
      'has_ads',     (SELECT count(*) > 0 FROM mkt_paid_ads WHERE organization_id = p_org_id),
      'content_processed_posts', (
        SELECT count(*) FROM mkt_content_posts
        WHERE organization_id = p_org_id AND processing_status IN ('processed','partial')),
      'content_unprocessed_posts', (
        SELECT count(*) FROM mkt_content_posts
        WHERE organization_id = p_org_id AND processing_status NOT IN ('processed','partial')),
      'note', 'Facts (offers, prices, CTAs, hooks) exist only for posts that have '
           || 'been through content processing. An empty facts section with a high '
           || 'content_unprocessed_posts count means the content was collected but '
           || 'not yet OCR''d/enriched — not that the advertiser says nothing.')
  ) INTO v_out;
  RETURN v_out;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_organization_intelligence"(p_org_id uuid, p_from date, p_to date, p_limit integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_organization_intelligence"(p_org_id uuid, p_from date, p_to date, p_limit integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_paid_ad_upsert(p_platform text, p_external_ad_id text, p_provider text, p_organization_id uuid DEFAULT NULL::uuid, p_advertiser_name text DEFAULT NULL::text, p_creative_media_ref text DEFAULT NULL::text, p_creative_type text DEFAULT NULL::text, p_headline text DEFAULT NULL::text, p_body text DEFAULT NULL::text, p_description text DEFAULT NULL::text, p_cta text DEFAULT NULL::text, p_landing_url text DEFAULT NULL::text, p_languages text[] DEFAULT '{}'::text[], p_platform_started_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_is_active boolean DEFAULT true, p_reach_info jsonb DEFAULT '{}'::jsonb, p_raw_ref uuid DEFAULT NULL::uuid, p_run_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(id uuid, was_inserted boolean, changes text[])
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_id uuid; e record; ch text[] := '{}';
BEGIN
  SELECT * INTO e FROM public.mkt_paid_ads a WHERE a.platform=p_platform AND a.external_ad_id=p_external_ad_id;
  IF e.id IS NULL THEN
    INSERT INTO public.mkt_paid_ads (platform, external_ad_id, organization_id, advertiser_name, creative_media_ref, creative_type, headline, body, description, cta, landing_url, languages, platform_started_at, is_active, reach_info, providers, raw_ref, first_seen_at, last_seen_at)
    VALUES (p_platform, p_external_ad_id, p_organization_id, p_advertiser_name, p_creative_media_ref, p_creative_type, p_headline, p_body, p_description, p_cta, p_landing_url, COALESCE(p_languages,'{}'), p_platform_started_at, p_is_active, COALESCE(p_reach_info,'{}'::jsonb), ARRAY[p_provider], p_raw_ref, now(), now())
    RETURNING mkt_paid_ads.id INTO v_id;
    INSERT INTO public.mkt_ad_history (paid_ad_id, change_type, new_value, run_id) VALUES (v_id,'new',to_jsonb(p_external_ad_id),p_run_id);
    RETURN QUERY SELECT v_id, true, ARRAY['new']; RETURN;
  END IF;
  v_id := e.id;
  IF p_creative_media_ref IS NOT NULL AND mkt_url_key(p_creative_media_ref) IS DISTINCT FROM mkt_url_key(e.creative_media_ref) THEN
    INSERT INTO mkt_ad_history(paid_ad_id,change_type,field,old_value,new_value,run_id) VALUES (v_id,'creative_change','creative_media_ref',to_jsonb(e.creative_media_ref),to_jsonb(p_creative_media_ref),p_run_id);
    ch := array_append(ch,'creative_change');
  END IF;
  IF p_cta IS NOT NULL AND p_cta IS DISTINCT FROM e.cta THEN
    INSERT INTO mkt_ad_history(paid_ad_id,change_type,field,old_value,new_value,run_id) VALUES (v_id,'cta_change','cta',to_jsonb(e.cta),to_jsonb(p_cta),p_run_id);
    ch := array_append(ch,'cta_change');
  END IF;
  IF p_landing_url IS NOT NULL AND mkt_url_key(p_landing_url) IS DISTINCT FROM mkt_url_key(e.landing_url) THEN
    INSERT INTO mkt_ad_history(paid_ad_id,change_type,field,old_value,new_value,run_id) VALUES (v_id,'landing_change','landing_url',to_jsonb(e.landing_url),to_jsonb(p_landing_url),p_run_id);
    ch := array_append(ch,'landing_change');
  END IF;
  IF p_is_active IS DISTINCT FROM e.is_active THEN
    INSERT INTO mkt_ad_history(paid_ad_id,change_type,field,old_value,new_value,run_id) VALUES (v_id,'status_change','is_active',to_jsonb(e.is_active),to_jsonb(p_is_active),p_run_id);
    ch := array_append(ch,'status_change');
  END IF;
  IF (p_body IS NOT NULL AND p_body IS DISTINCT FROM e.body) OR (p_headline IS NOT NULL AND p_headline IS DISTINCT FROM e.headline) THEN
    INSERT INTO mkt_ad_history(paid_ad_id,change_type,field,old_value,new_value,run_id) VALUES (v_id,'text_change','body/headline',jsonb_build_object('headline',e.headline,'body',e.body),jsonb_build_object('headline',p_headline,'body',p_body),p_run_id);
    ch := array_append(ch,'text_change');
  END IF;
  UPDATE public.mkt_paid_ads a SET
    providers=(SELECT array_agg(DISTINCT x) FROM unnest(a.providers || ARRAY[p_provider]) x),
    organization_id=COALESCE(p_organization_id,a.organization_id), advertiser_name=COALESCE(p_advertiser_name,a.advertiser_name),
    creative_media_ref=COALESCE(p_creative_media_ref,a.creative_media_ref), creative_type=COALESCE(p_creative_type,a.creative_type),
    headline=COALESCE(p_headline,a.headline), body=COALESCE(p_body,a.body), description=COALESCE(p_description,a.description),
    cta=COALESCE(p_cta,a.cta), landing_url=COALESCE(p_landing_url,a.landing_url),
    languages=CASE WHEN p_languages IS NULL OR p_languages='{}' THEN a.languages ELSE p_languages END,
    platform_started_at=COALESCE(p_platform_started_at,a.platform_started_at), is_active=p_is_active,
    platform_ended_at=CASE WHEN a.is_active AND NOT p_is_active THEN now() ELSE a.platform_ended_at END,
    reach_info=CASE WHEN p_reach_info IS NULL OR p_reach_info='{}'::jsonb THEN a.reach_info ELSE p_reach_info END,
    raw_ref=COALESCE(p_raw_ref,a.raw_ref), last_seen_at=now(), updated_at=now()
  WHERE a.id=v_id;
  RETURN QUERY SELECT v_id, false, ch;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_paid_ad_upsert"(p_platform text, p_external_ad_id text, p_provider text, p_organization_id uuid, p_advertiser_name text, p_creative_media_ref text, p_creative_type text, p_headline text, p_body text, p_description text, p_cta text, p_landing_url text, p_languages text[], p_platform_started_at timestamp with time zone, p_is_active boolean, p_reach_info jsonb, p_raw_ref uuid, p_run_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_paid_ad_upsert"(p_platform text, p_external_ad_id text, p_provider text, p_organization_id uuid, p_advertiser_name text, p_creative_media_ref text, p_creative_type text, p_headline text, p_body text, p_description text, p_cta text, p_landing_url text, p_languages text[], p_platform_started_at timestamp with time zone, p_is_active boolean, p_reach_info jsonb, p_raw_ref uuid, p_run_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_pipeline_health()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
SELECT jsonb_build_object(
  'collected',    (SELECT count(*) FROM mkt_content_posts),
  'media_stored', (SELECT count(*) FROM mkt_content_media WHERE download_status='stored'),
  'media_failed', (SELECT count(*) FROM mkt_content_media WHERE download_status='failed'),
  'ocr_done',     (SELECT count(*) FROM mkt_visual_text WHERE status='done'),
  'transcribed',  (SELECT count(*) FROM mkt_transcripts WHERE status='done'),
  'enriched',     (SELECT count(*) FROM mkt_content_enrichment WHERE status='done'),
  'facts',        (SELECT count(*) FROM mkt_observed_facts),
  'attributed',   (SELECT count(*) FROM mkt_content_enrichment WHERE status='done' AND primary_project_id IS NOT NULL),
  'by_status',    (SELECT COALESCE(jsonb_object_agg(processing_status, c), '{}'::jsonb)
                    FROM (SELECT processing_status, count(*) c FROM mkt_content_posts GROUP BY 1) s),
  'attribution',  public.mkt_attribution_health()
);
$function$;
REVOKE ALL ON FUNCTION public."mkt_pipeline_health"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_pipeline_health"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_plan_missing_requirements(p_plan_id uuid)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE p record; v_status text; missing text[] := ARRAY[]::text[];
BEGIN
  SELECT * INTO p FROM public.mkt_plans WHERE id = p_plan_id;
  IF p IS NULL THEN RETURN ARRAY['plan not found']; END IF;

  IF p.strategy_version_id IS NULL THEN
    missing := array_append(missing, 'strategy_version');
  ELSE
    SELECT status INTO v_status FROM public.mkt_strategy_versions WHERE id = p.strategy_version_id;
    IF v_status IS DISTINCT FROM 'approved' THEN
      missing := array_append(missing, 'approved_strategy_version');
    END IF;
  END IF;

  IF p.owner_user_id IS NULL THEN missing := array_append(missing, 'owner'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.mkt_goals g
                  WHERE g.plan_id = p_plan_id AND g.archived_at IS NULL) THEN
    missing := array_append(missing, 'at_least_one_goal');
  END IF;

  RETURN missing;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_plan_missing_requirements"(p_plan_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_plan_missing_requirements"(p_plan_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_plan_rank(p_type text)
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT CASE p_type WHEN 'annual' THEN 4 WHEN 'quarterly' THEN 3
                     WHEN 'monthly' THEN 2 ELSE 1 END;
$function$;
REVOKE ALL ON FUNCTION public."mkt_plan_rank"(p_type text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.mkt_plan_rebase_strategy(p_plan_id uuid, p_new_version_id uuid, p_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE p record; v record; v_old_id uuid;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.wassell_mkt_can('write_plan') THEN
    RAISE EXCEPTION 'your marketing role does not permit changing a plan''s strategy version'
      USING ERRCODE='insufficient_privilege';
  END IF;

  SELECT * INTO p FROM public.mkt_plans WHERE id = p_plan_id;
  IF p IS NULL THEN RAISE EXCEPTION 'plan not found' USING ERRCODE='no_data_found'; END IF;

  SELECT * INTO v FROM public.mkt_strategy_versions WHERE id = p_new_version_id;
  IF v IS NULL THEN
    RAISE EXCEPTION 'strategy version not found' USING ERRCODE='foreign_key_violation';
  END IF;

  IF p.status IN ('approved','active') AND v.status <> 'approved' THEN
    RAISE EXCEPTION
      'plan "%" is % — it can only be rebased onto an APPROVED strategy version (target is %)',
      p.name_ar, p.status, v.status USING ERRCODE='check_violation';
  END IF;

  IF p.strategy_version_id = p_new_version_id THEN
    RETURN jsonb_build_object('changed', false, 'reason', 'already bound to this version');
  END IF;

  v_old_id := p.strategy_version_id;
  PERFORM set_config('wassell.rebase_reason',
                     COALESCE(p_reason, 'rebased without a stated reason'), true);
  UPDATE public.mkt_plans SET strategy_version_id = p_new_version_id, updated_at = now()
   WHERE id = p_plan_id;
  PERFORM set_config('wassell.rebase_reason', '', true);

  RETURN jsonb_build_object(
    'changed', true, 'plan_id', p_plan_id,
    'from_version_id', v_old_id, 'to_version_id', p_new_version_id,
    'to_version_number', v.version_number, 'to_status', v.status);
END $function$;
REVOKE ALL ON FUNCTION public."mkt_plan_rebase_strategy"(p_plan_id uuid, p_new_version_id uuid, p_reason text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_plan_rebase_strategy"(p_plan_id uuid, p_new_version_id uuid, p_reason text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_platform_config_issues(p_platform text, p_config jsonb, p_schema_version integer DEFAULT 1)
 RETURNS text[]
 LANGUAGE plpgsql
 IMMUTABLE
AS $function$
DECLARE issues text[] := ARRAY[]::text[];
BEGIN
  IF p_config IS NULL OR jsonb_typeof(p_config) <> 'object' THEN
    RETURN ARRAY['platform_config must be a JSON object'];
  END IF;
  IF p_schema_version < 1 THEN issues := issues || 'config_schema_version must be >= 1'; END IF;
  IF p_config ? 'daily_budget' AND jsonb_typeof(p_config->'daily_budget') <> 'number' THEN
    issues := issues || 'daily_budget must be a number'; END IF;
  IF p_config ? 'placements' AND jsonb_typeof(p_config->'placements') <> 'array' THEN
    issues := issues || 'placements must be an array'; END IF;
  RETURN issues;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_platform_config_issues"(p_platform text, p_config jsonb, p_schema_version integer) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.mkt_platform_distribution(p_from date DEFAULT NULL::date, p_to date DEFAULT NULL::date, p_org uuid DEFAULT NULL::uuid, p_project uuid DEFAULT NULL::uuid)
 RETURNS TABLE(platform text, posts bigint, share_pct numeric, engagement bigint, first_post timestamp with time zone, last_post timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH scoped AS (
    SELECT cp.* FROM mkt_content_posts cp
    WHERE (p_from IS NULL OR cp.published_at >= p_from)
      AND (p_to   IS NULL OR cp.published_at <  (p_to + 1))
      AND (p_org  IS NULL OR cp.organization_id = p_org)
      AND (p_project IS NULL OR EXISTS (
            SELECT 1 FROM mkt_content_attributions a
            WHERE a.content_post_id = cp.id AND a.project_id = p_project
              AND a.review_status IN ('auto_accepted','confirmed')))
  ), tot AS (SELECT count(*)::numeric n FROM scoped)
  SELECT s.platform, count(*) AS posts,
         round(100 * count(*) / nullif((SELECT n FROM tot),0), 2) AS share_pct,
         sum(coalesce((s.engagement->>'likes')::bigint,0)
           + coalesce((s.engagement->>'comments')::bigint,0)
           + coalesce((s.engagement->>'shares')::bigint,0)
           + coalesce((s.engagement->>'views')::bigint,0)) AS engagement,
         min(s.published_at), max(s.published_at)
  FROM scoped s GROUP BY s.platform ORDER BY posts DESC;
$function$;
REVOKE ALL ON FUNCTION public."mkt_platform_distribution"(p_from date, p_to date, p_org uuid, p_project uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_platform_distribution"(p_from date, p_to date, p_org uuid, p_project uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_post_age_reading(p_post uuid, p_published timestamp with time zone, p_days integer)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT s.metrics || jsonb_build_object('captured_at', s.captured_at)
    FROM public.mkt_metric_snapshots s
   WHERE s.subject_type = 'post' AND s.subject_id = p_post AND p_published IS NOT NULL
     AND s.captured_at BETWEEN p_published + make_interval(days => CASE WHEN p_days <= 7 THEN 5 ELSE 25 END)
                           AND p_published + make_interval(days => CASE WHEN p_days <= 7 THEN 12 ELSE 45 END)
   ORDER BY abs(extract(epoch FROM (s.captured_at - (p_published + make_interval(days => p_days)))))
   LIMIT 1;
$function$;
REVOKE ALL ON FUNCTION public."mkt_post_age_reading"(p_post uuid, p_published timestamp with time zone, p_days integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_post_age_reading"(p_post uuid, p_published timestamp with time zone, p_days integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_post_metrics_mark(p_post_ids uuid[], p_stage text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE n integer;
BEGIN
  IF p_stage NOT IN ('7d', '30d') THEN
    RAISE EXCEPTION 'unknown metrics stage %', p_stage USING ERRCODE = '22023';
  END IF;
  UPDATE public.mkt_content_posts
     SET metrics_7d_at  = CASE WHEN p_stage = '7d'  THEN now() ELSE metrics_7d_at  END,
         metrics_30d_at = CASE WHEN p_stage = '30d' THEN now() ELSE metrics_30d_at END,
         updated_at = now()
   WHERE id = ANY (coalesce(p_post_ids, '{}'::uuid[]));
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_post_metrics_mark"(p_post_ids uuid[], p_stage text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_post_metrics_mark"(p_post_ids uuid[], p_stage text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_posts_due_for_metrics(p_account uuid, p_limit integer DEFAULT 50)
 RETURNS TABLE(post_id uuid, external_id text, post_url text, stage text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT d.id, d.external_id, d.post_url, d.stage FROM (
    SELECT p.id, p.external_id, p.post_url, '7d'::text AS stage, p.published_at
      FROM public.mkt_content_posts p
     WHERE p.social_account_id = p_account AND p.availability = 'available'
       AND p.metrics_7d_at IS NULL
       AND p.published_at <= now() - interval '7 days'
       AND p.published_at >  now() - interval '14 days'      -- a missed window is skipped, not chased
       AND p.first_seen_at < p.published_at + interval '7 days'
    UNION ALL
    SELECT p.id, p.external_id, p.post_url, '30d', p.published_at
      FROM public.mkt_content_posts p
     WHERE p.social_account_id = p_account AND p.availability = 'available'
       AND p.metrics_30d_at IS NULL
       AND p.published_at <= now() - interval '30 days'
       AND p.published_at >  now() - interval '45 days'
       AND p.first_seen_at < p.published_at + interval '30 days'
  ) d
  ORDER BY d.published_at
  LIMIT GREATEST(0, p_limit);
$function$;
REVOKE ALL ON FUNCTION public."mkt_posts_due_for_metrics"(p_account uuid, p_limit integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_posts_due_for_metrics"(p_account uuid, p_limit integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_price_number(p text)
 RETURNS numeric
 LANGUAGE plpgsql
 IMMUTABLE
AS $function$
DECLARE t text; m text; v numeric;
BEGIN
  t := translate(coalesce(p, ''), '٠١٢٣٤٥٦٧٨٩٫٬', '0123456789.,');
  m := substring(t FROM '([0-9][0-9,]*(\.[0-9]+)?)');
  IF m IS NULL THEN RETURN NULL; END IF;
  v := replace(m, ',', '')::numeric;
  IF t ~ 'مليون|million' AND v < 1000 THEN v := v * 1000000;
  ELSIF t ~ '(ألف|الف|thousand|\yk\y)' AND v < 100000 THEN v := v * 1000; END IF;
  RETURN v;
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
  RETURN NULL;  -- a malformed number is "no amount", never a crash of the feed
END $function$;
REVOKE ALL ON FUNCTION public."mkt_price_number"(p text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.mkt_program_missing_requirements(p_program_id uuid)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE g record; missing text[] := '{}';
BEGIN
  SELECT * INTO g FROM public.mkt_programs WHERE id = p_program_id;
  IF g IS NULL THEN RETURN ARRAY['not_found']; END IF;
  IF g.plan_id IS NULL         THEN missing := array_append(missing, 'plan'); END IF;
  IF g.primary_goal_id IS NULL THEN missing := array_append(missing, 'primary_goal'); END IF;
  IF g.owner_user_id IS NULL   THEN missing := array_append(missing, 'owner'); END IF;
  IF g.commitment_count IS NULL OR g.commitment_unit IS NULL
                               THEN missing := array_append(missing, 'commitment'); END IF;
  IF g.output_type IS NULL OR btrim(g.output_type) = ''
                               THEN missing := array_append(missing, 'output_type'); END IF;
  IF g.purpose IS NULL OR btrim(g.purpose) = ''
                               THEN missing := array_append(missing, 'purpose'); END IF;
  RETURN missing;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_program_missing_requirements"(p_program_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_program_missing_requirements"(p_program_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_project_intelligence(p_project_id uuid, p_from date DEFAULT NULL::date, p_to date DEFAULT NULL::date, p_limit integer DEFAULT 10)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_lim int := greatest(1, least(coalesce(p_limit,10), 50));
  v_from date := coalesce(p_from, '1900-01-01'::date);
  v_to   date := coalesce(p_to,   '2999-12-31'::date);
  v_out jsonb;
BEGIN
  SELECT jsonb_build_object(

    'generated_at', now(),
    'window', jsonb_build_object('from', p_from, 'to', p_to),

    -- ── Project header ──────────────────────────────────────────────────────
    'project', (
      SELECT jsonb_build_object(
        'id', r.id,
        'name', r.data->>'project_name',
        'city', r.data->>'city_name',
        'status', r.data->>'project_status',
        'type', r.data->>'project_type',
        'page_url', r.data->>'project_page_url',
        'developer', (SELECT jsonb_build_object('record_id', d.id, 'name',
                        coalesce(d.data->>'developer_name', d.data->>'name'))
                      FROM unified_records d WHERE d.id = (r.data->>'developer')::uuid))
      FROM unified_records r WHERE r.id = p_project_id),

    -- ── Who markets it (role lives on the LINK, not the org) ────────────────
    'organizations', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'organization_id', o.id,
        'name', coalesce(o.name_en, o.name_ar),
        'role', po.relationship_type,
        'confidence', po.confidence,
        'human_confirmed', po.human_confirmed,
        'first_observed_at', po.first_observed_at,
        'last_observed_at', po.last_observed_at,
        'is_active', po.is_active)
        ORDER BY po.relationship_type, po.confidence DESC NULLS LAST)
      FROM mkt_project_organizations po
      JOIN mkt_organizations o ON o.id = po.organization_id
      WHERE po.project_id = p_project_id), '[]'::jsonb),

    'social_accounts', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', sa.id, 'platform', sa.platform, 'handle', sa.handle,
        'profile_url', sa.profile_url, 'followers', sa.followers,
        'organization_id', sa.organization_id,
        'collection_enabled', sa.collection_enabled,
        'last_synced_at', sa.last_synced_at)
        ORDER BY sa.platform, sa.handle)
      FROM mkt_social_accounts sa
      WHERE sa.organization_id IN (
        SELECT organization_id FROM mkt_project_organizations WHERE project_id = p_project_id)
      ), '[]'::jsonb),

    -- ── Organic content ─────────────────────────────────────────────────────
    'content', jsonb_build_object(
      'total', (SELECT count(DISTINCT cp.id) FROM mkt_content_posts cp
                JOIN mkt_content_attributions a ON a.content_post_id = cp.id
                WHERE a.project_id = p_project_id
                  AND a.review_status IN ('auto_accepted','confirmed')
                  AND cp.published_at BETWEEN v_from AND v_to),
      'shown', v_lim,
      'recent', coalesce((
        SELECT jsonb_agg(x ORDER BY x->>'published_at' DESC) FROM (
          SELECT jsonb_build_object(
            'post_id', cp.id, 'platform', cp.platform, 'post_type', cp.post_type,
            'url', cp.post_url, 'published_at', cp.published_at,
            'caption_preview', left(coalesce(cp.caption,''), 240),
            'caption_full_length', length(coalesce(cp.caption,'')),
            'engagement', cp.engagement,
            'attribution_method', a.attribution_method,
            'attribution_confidence', a.confidence) AS x
          FROM mkt_content_posts cp
          JOIN mkt_content_attributions a ON a.content_post_id = cp.id
          WHERE a.project_id = p_project_id
            AND a.review_status IN ('auto_accepted','confirmed')
            AND cp.published_at BETWEEN v_from AND v_to
          ORDER BY cp.published_at DESC LIMIT v_lim) s), '[]'::jsonb)),

    -- ── Paid ads (via mkt_ad_attributions) ──────────────────────────────────
    'paid_ads', jsonb_build_object(
      'total', (SELECT count(*) FROM mkt_ad_attributions aa
                WHERE aa.project_id = p_project_id),
      'shown', v_lim,
      'recent', coalesce((
        SELECT jsonb_agg(jsonb_build_object(
          'ad_id', pa.id, 'platform', pa.platform, 'headline', pa.headline,
          'cta', pa.cta, 'landing_url', pa.landing_url,
          'is_active', pa.is_active,
          'started_at', coalesce(pa.platform_started_at, pa.first_seen_at),
          'ended_at', pa.platform_ended_at,
          'creative_url', pa.creative_stored_url))
        FROM mkt_ad_attributions aa
        JOIN mkt_paid_ads pa ON pa.id = aa.paid_ad_id
        WHERE aa.project_id = p_project_id), '[]'::jsonb)),

    -- ── What they are saying (facts; each carries its evidence counts) ──────
    'facts', (
      SELECT jsonb_object_agg(ft, vals) FROM (
        SELECT ft, coalesce((
          SELECT jsonb_agg(jsonb_build_object(
            'value', t.sample_value, 'key', t.normalized_key,
            'observations', t.observations, 'posts', t.distinct_posts,
            'first_seen', t.first_seen, 'last_seen', t.last_seen,
            'share_pct', t.share_pct))
          FROM mkt_fact_top(ft, v_lim, p_from, p_to, NULL, p_project_id) t), '[]'::jsonb) AS vals
        FROM unnest(ARRAY['price','offer','cta','campaign_message','selling_point',
                          'phone','payment_plan','delivery_date','unit_type',
                          'district','financing','amenity','audience']) ft) z),

    -- ── Trends ──────────────────────────────────────────────────────────────
    'trends', jsonb_build_object(
      'activity', coalesce((
        SELECT jsonb_agg(jsonb_build_object(
          'bucket', t.bucket_start, 'posts', t.posts, 'ads', t.ads,
          'platforms', t.platforms, 'engagement', t.engagement) ORDER BY t.bucket_start)
        FROM mkt_activity_trend('month', p_from, p_to, NULL, p_project_id) t), '[]'::jsonb),
      'price', coalesce((
        SELECT jsonb_agg(jsonb_build_object(
          'bucket', t.bucket_start, 'observations', t.observations,
          'min', t.min_value, 'max', t.max_value, 'avg', t.avg_value) ORDER BY t.bucket_start)
        FROM mkt_fact_trend('price','month', p_from, p_to, NULL, p_project_id) t
        WHERE t.numeric_count > 0), '[]'::jsonb),
      'platforms', coalesce((
        SELECT jsonb_agg(jsonb_build_object(
          'platform', d.platform, 'posts', d.posts, 'share_pct', d.share_pct,
          'engagement', d.engagement))
        FROM mkt_platform_distribution(p_from, p_to, NULL, p_project_id) d), '[]'::jsonb)),

    -- ── Share of voice for the orgs marketing this project ──────────────────
    'share_of_voice', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'organization_id', s.organization_id,
        'name', coalesce(o.name_en, o.name_ar),
        'period_start', s.period_start, 'period_end', s.period_end,
        'scope', s.scope_type, 'post_count', s.post_count, 'ad_count', s.ad_count,
        'share_pct', s.share_pct) ORDER BY s.period_start DESC, s.share_pct DESC)
      FROM mkt_share_of_voice s
      JOIN mkt_organizations o ON o.id = s.organization_id
      WHERE s.organization_id IN (
        SELECT organization_id FROM mkt_project_organizations WHERE project_id = p_project_id)
      ), '[]'::jsonb),

    -- ── Timeline: campaigns + when each marketer first appeared ─────────────
    'timeline', jsonb_build_object(
      'campaigns', coalesce((
        SELECT jsonb_agg(jsonb_build_object(
          'campaign_id', c.id, 'label', coalesce(c.manual_label, c.label),
          'objective', c.objective, 'platforms', to_jsonb(c.platforms),
          'is_active', c.is_active, 'member_count', c.member_count,
          'first_seen_at', c.first_seen_at, 'last_seen_at', c.last_seen_at,
          'summary', (SELECT jsonb_build_object('confidence', su.confidence,
                        'summary_ar', su.result->>'summary_ar',
                        'summary_en', su.result->>'summary_en')
                      FROM mkt_campaign_summaries su WHERE su.campaign_id = c.id))
          ORDER BY c.last_seen_at DESC NULLS LAST)
        FROM mkt_campaigns c WHERE c.project_id = p_project_id), '[]'::jsonb),
      'org_first_seen', coalesce((
        SELECT jsonb_agg(jsonb_build_object(
          'organization_id', po.organization_id,
          'name', coalesce(o.name_en, o.name_ar),
          'role', po.relationship_type,
          'first_observed_at', po.first_observed_at) ORDER BY po.first_observed_at)
        FROM mkt_project_organizations po
        JOIN mkt_organizations o ON o.id = po.organization_id
        WHERE po.project_id = p_project_id AND po.first_observed_at IS NOT NULL), '[]'::jsonb)),

    -- ── Rollup state (already maintained; do not recompute here) ────────────
    'state', (SELECT to_jsonb(s) FROM mkt_project_marketing_state s
              WHERE s.project_id = p_project_id),

    -- ── Existing insights (AI-derived content, surfaced with provenance) ────
    'insights', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', i.id, 'kind', i.kind, 'severity', i.severity,
        'title', i.title, 'body', i.body, 'evidence', i.evidence,
        'generated_at', i.generated_at, 'dismissed', i.dismissed)
        ORDER BY i.generated_at DESC)
      FROM mkt_insights i
      WHERE i.project_id = p_project_id AND NOT coalesce(i.dismissed,false)), '[]'::jsonb),

    -- ── Honesty block: what is being EXCLUDED and why ───────────────────────
    'attribution_quality', (
      SELECT jsonb_build_object(
        'confirmed_posts', count(DISTINCT a.content_post_id)
                             FILTER (WHERE a.review_status IN ('auto_accepted','confirmed')),
        'speculative_posts', count(DISTINCT a.content_post_id)
                             FILTER (WHERE a.review_status NOT IN ('auto_accepted','confirmed')),
        'note', 'Everything above counts CONFIRMED attributions only. Speculative '
              || 'marketer_assignment candidates (confidence 0.40) are excluded; they '
              || 'would overstate project activity roughly 4x. See docs section 6a.')
      FROM mkt_content_attributions a WHERE a.project_id = p_project_id)

  ) INTO v_out;

  RETURN v_out;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_project_intelligence"(p_project_id uuid, p_from date, p_to date, p_limit integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_project_intelligence"(p_project_id uuid, p_from date, p_to date, p_limit integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_project_roster()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
with ours as (
  select distinct (data->>'project')::uuid as pid
    from records
   where model_id = '6609286a-f95a-45db-94e6-48cfa915ccbd'
     and data->>'project' ~ '^[0-9a-fA-F-]{36}$'
),
posts as (
  select e.primary_project_id as pid, p.organization_id as org, count(*) as n,
         count(*) filter (where p.published_at > now() - interval '90 days') as n90,
         max(p.published_at) as last_post
    from mkt_content_posts p
    join mkt_content_enrichment e on e.content_post_id = p.id and e.status = 'done'
   where e.primary_project_id is not null and p.organization_id is not null
   group by 1, 2
),
links as (
  select l.project_id as pid, l.organization_id as org,
         max(case when l.relationship_type = 'developer' then 'developer' else 'marketer' end) as role
    from mkt_project_organizations l
   where l.is_active and l.relationship_type in ('developer', 'authorized_marketer')
   group by 1, 2
),
pairs as (
  select coalesce(po.pid, l.pid) as pid, coalesce(po.org, l.org) as org, l.role,
         coalesce(po.n, 0) as n, coalesce(po.n90, 0) as n90, po.last_post
    from posts po full join links l on l.pid = po.pid and l.org = po.org
),
scope as (select pid from ours union select pid from posts),
-- aggregated ONCE per project (a per-project subquery over `pairs` re-ran the
-- whole join for every row and timed out)
per_project as (
  select x.pid, sum(x.n)::int as posts, sum(x.n90)::int as posts_90d, max(x.last_post) as last_post,
         jsonb_agg(jsonb_build_object(
             'org', o.id, 'name', o.name_ar, 'name_en', o.name_en, 'org_type', o.org_type,
             'role', x.role, 'posts', x.n, 'posts_90d', x.n90, 'last_post', x.last_post)
           order by x.n desc, o.name_ar) as companies
    from pairs x join mkt_organizations o on o.id = x.org
   group by x.pid
),
-- the Companies list is ~230 rows: resolve names from it, not from all records
co as (
  select id::text as id, data->>'name' as name
    from records where model_id = '11bade2c-7da9-4d00-b045-eaab37153da2'
)
select jsonb_build_object(
  'projects', coalesce(jsonb_agg(to_jsonb(row) order by row.ours desc, row.posts desc, row.name), '[]'::jsonb)
) from (
  select r.id, r.data->>'project_name' as name,
    d.name as developer,
    (select coalesce(jsonb_agg(c.name order by c.name), '[]'::jsonb)
       from co c where c.id = any (public.mkt_record_id_list(r.data->'marketer'))) as marketers,
    (o.pid is not null) as ours,
    coalesce(pp.posts, 0) as posts,
    coalesce(pp.posts_90d, 0) as posts_90d,
    pp.last_post,
    coalesce(pp.companies, '[]'::jsonb) as companies
  from scope s
  join records r on r.id = s.pid and r.model_id = '220c49b9-de57-492d-9eca-c0d9f54fd40f'
  left join ours o on o.pid = r.id
  left join per_project pp on pp.pid = r.id
  left join co d on d.id = r.data->>'developer'
) row;
$function$;
REVOKE ALL ON FUNCTION public."mkt_project_roster"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_project_roster"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_provider_health()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT COALESCE(jsonb_agg(row), '[]'::jsonb) FROM (
    SELECT jsonb_build_object(
      'provider', p.provider_key,
      'display_name', p.display_name,
      'is_enabled', p.is_enabled,
      'health_status', p.health_status,
      'health_detail', p.health_detail,
      'last_checked_at', p.last_checked_at,
      'last_success', (SELECT max(finished_at) FROM mkt_ingestion_runs r WHERE r.provider=p.provider_key AND r.status IN ('succeeded','partial')),
      'last_failure', (SELECT max(finished_at) FROM mkt_ingestion_runs r WHERE r.provider=p.provider_key AND r.status='failed'),
      'consecutive_failures', (SELECT count(*) FROM mkt_ingestion_runs r WHERE r.provider=p.provider_key AND r.status='failed'
          AND r.started_at > COALESCE((SELECT max(started_at) FROM mkt_ingestion_runs s WHERE s.provider=p.provider_key AND s.status IN ('succeeded','partial')), '-infinity'::timestamptz)),
      'avg_run_duration_ms', (SELECT round(avg(EXTRACT(EPOCH FROM (finished_at-started_at))*1000)) FROM mkt_ingestion_runs r WHERE r.provider=p.provider_key AND r.finished_at IS NOT NULL AND r.started_at > now()-interval '14 days'),
      'avg_response_ms', (SELECT round(avg(EXTRACT(EPOCH FROM (finished_at-started_at))*1000)) FROM mkt_ingestion_runs r WHERE r.provider=p.provider_key AND r.finished_at IS NOT NULL AND r.started_at > now()-interval '14 days'),
      'runs_14d', (SELECT count(*) FROM mkt_ingestion_runs r WHERE r.provider=p.provider_key AND r.status<>'running' AND r.started_at > now()-interval '14 days'),
      'success_rate', (SELECT CASE WHEN count(*) FILTER (WHERE status<>'running')>0
          THEN round(count(*) FILTER (WHERE status IN ('succeeded','partial'))::numeric / count(*) FILTER (WHERE status<>'running'),4) ELSE NULL END
          FROM mkt_ingestion_runs r WHERE r.provider=p.provider_key AND r.started_at > now()-interval '14 days'),
      'error_rate', (SELECT CASE WHEN count(*) FILTER (WHERE status<>'running')>0
          THEN round(count(*) FILTER (WHERE status='failed')::numeric / count(*) FILTER (WHERE status<>'running'),4) ELSE NULL END
          FROM mkt_ingestion_runs r WHERE r.provider=p.provider_key AND r.started_at > now()-interval '14 days'),
      'cost_today', (SELECT COALESCE(sum((provider_cost->>'usage_total_usd')::numeric),0) FROM mkt_ingestion_runs r WHERE r.provider=p.provider_key AND r.started_at >= date_trunc('day', now())),
      'cost_month', (SELECT COALESCE(sum((provider_cost->>'usage_total_usd')::numeric),0) FROM mkt_ingestion_runs r WHERE r.provider=p.provider_key AND r.started_at >= date_trunc('month', now()))
    ) AS row
    FROM mkt_providers p ORDER BY p.provider_key
  ) x;
$function$;
REVOKE ALL ON FUNCTION public."mkt_provider_health"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_provider_health"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_provider_pause_for_budget(p_provider text, p_until timestamp with time zone, p_detail text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_until timestamptz; v_cancelled int := 0; v_new boolean; v_key text;
  v_until_local text; v_title text; v_body text; v_push text; v_pushed int := 0;
BEGIN
  IF p_until IS NULL OR p_until <= now() THEN
    RAISE EXCEPTION 'mkt_provider_pause_for_budget: pause end must be in the future (got %)', p_until USING ERRCODE = '22023';
  END IF;

  UPDATE public.mkt_providers
     SET paused_until    = GREATEST(coalesce(paused_until, p_until), p_until),
         pause_reason    = 'budget_exhausted',
         health_status   = 'budget_exhausted',
         health_detail   = left(coalesce(p_detail, 'monthly usage limit reached'), 500),
         last_checked_at = now(),
         updated_at      = now()
   WHERE provider_key = p_provider
  RETURNING paused_until INTO v_until;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'mkt_provider_pause_for_budget: unknown provider %', p_provider USING ERRCODE = '22023';
  END IF;

  v_until_local := to_char(v_until AT TIME ZONE 'Asia/Riyadh', 'YYYY-MM-DD HH24:MI');

  UPDATE public.mkt_collection_jobs
     SET status = 'cancelled', finished_at = now(), lease_expires_at = NULL,
         error_message = format('paused: %s monthly budget used up until %s (Riyadh)', p_provider, v_until_local)
   WHERE provider = p_provider AND status = 'queued';
  GET DIAGNOSTICS v_cancelled = ROW_COUNT;

  v_key := format('budget:%s:%s', p_provider, to_char(v_until, 'YYYY-MM-DD'));
  PERFORM pg_advisory_xact_lock(hashtext(v_key));
  v_new := NOT EXISTS (SELECT 1 FROM public.mkt_ops_alerts WHERE dedup_key = v_key AND status <> 'resolved');

  v_title := format('نفدت ميزانية %s الشهرية — التجميع متوقف حتى %s', p_provider, v_until_local);
  v_body  := format(
    'استُهلك الحد الشهري لحساب %1$s، فأوقفنا جمع محتوى المنافسين تلقائياً حتى يتجدد الحد في %2$s بتوقيت الرياض. ' ||
    'لن يُجمع أي منشور جديد من إنستقرام وتيك توك قبل ذلك. لاستئناف أسرع ارفع الحد من إعدادات الفوترة في %1$s.' ||
    E'\n\n' ||
    'The %1$s monthly usage limit is spent, so competitor collection is paused until the limit renews at %2$s (Riyadh). ' ||
    'No new Instagram or TikTok posts are collected until then. To resume sooner, raise the limit in %1$s billing settings.',
    p_provider, v_until_local);
  v_push := format('نفدت ميزانية %s — جمع محتوى المنافسين متوقف حتى %s', p_provider, v_until_local);

  PERFORM public.mkt_alert_emit(
    p_kind => 'provider_budget_exhausted', p_dedup_key => v_key, p_title => v_title,
    p_severity => 'critical', p_subject_type => 'provider', p_subject_id => p_provider,
    p_body => v_body,
    p_evidence => jsonb_build_object('paused_until', v_until, 'detail', p_detail, 'cancelled_jobs', v_cancelled));

  IF v_new THEN
    INSERT INTO public.push_outbox (user_id, kind, title, body, url, tag, dedupe_key)
    SELECT u.id, 'ops_alert', 'وصل — تنبيه تشغيل', v_push, '/settings/marketing-ops',
           'budget-' || p_provider, v_key || ':' || u.id
      FROM public.users u
      JOIN public.profiles pf ON pf.id = u.profile_id
     WHERE u.is_active AND pf.is_admin;
    GET DIAGNOSTICS v_pushed = ROW_COUNT;
  END IF;

  RETURN jsonb_build_object('paused_until', v_until, 'cancelled_jobs', v_cancelled,
                            'alert_new', v_new, 'admins_notified', v_pushed);
END $function$;
REVOKE ALL ON FUNCTION public."mkt_provider_pause_for_budget"(p_provider text, p_until timestamp with time zone, p_detail text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_provider_pause_for_budget"(p_provider text, p_until timestamp with time zone, p_detail text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_provider_resume_expired()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_n int;
BEGIN
  WITH lifted AS (
    UPDATE public.mkt_providers
       SET paused_until = NULL, pause_reason = NULL,
           health_status = 'connected',
           health_detail = 'budget pause ended ' || to_char(now() AT TIME ZONE 'Asia/Riyadh', 'YYYY-MM-DD HH24:MI') || ' (Riyadh); the next run confirms the account is usable',
           updated_at = now()
     WHERE paused_until IS NOT NULL AND paused_until <= now()
    RETURNING provider_key
  )
  UPDATE public.mkt_ops_alerts a
     SET status = 'resolved', resolved_at = now()
    FROM lifted l
   WHERE a.kind = 'provider_budget_exhausted' AND a.subject_id = l.provider_key AND a.status <> 'resolved';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_provider_resume_expired"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_provider_resume_expired"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_queue_health()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object(
    'queued',     (SELECT count(*) FROM mkt_collection_jobs WHERE status='pending'),
    'running',    (SELECT count(*) FROM mkt_collection_jobs WHERE status='running'),
    'retrying',   (SELECT count(*) FROM mkt_collection_jobs WHERE status='retrying'),
    'succeeded_24h', (SELECT count(*) FROM mkt_collection_jobs WHERE status='succeeded' AND finished_at > now()-interval '24 hours'),
    'failed_24h',    (SELECT count(*) FROM mkt_collection_jobs WHERE status='failed' AND updated_at > now()-interval '24 hours'),
    'retried_total', (SELECT COALESCE(sum(GREATEST(attempts-1,0)),0) FROM mkt_collection_jobs WHERE attempts>1),
    'oldest_queued_at',  (SELECT min(created_at) FROM mkt_collection_jobs WHERE status='pending'),
    'longest_running_at',(SELECT min(started_at) FROM mkt_collection_jobs WHERE status='running')
  );
$function$;
REVOKE ALL ON FUNCTION public."mkt_queue_health"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_queue_health"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_raw_ingestion_insert(p_provider text, p_source_type text, p_external_identity text, p_payload jsonb, p_dedup_key text DEFAULT NULL::text, p_run_id uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  INSERT INTO public.mkt_raw_ingestions (provider, source_type, external_identity, payload, dedup_key, ingestion_run_id)
  VALUES (p_provider, p_source_type, p_external_identity, p_payload, p_dedup_key, p_run_id)
  RETURNING id;
$function$;
REVOKE ALL ON FUNCTION public."mkt_raw_ingestion_insert"(p_provider text, p_source_type text, p_external_identity text, p_payload jsonb, p_dedup_key text, p_run_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_raw_ingestion_insert"(p_provider text, p_source_type text, p_external_identity text, p_payload jsonb, p_dedup_key text, p_run_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_raw_ingestions_cleanup(p_days integer DEFAULT 90)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE n int;
BEGIN
  DELETE FROM public.mkt_raw_ingestions WHERE collected_at < now() - (p_days || ' days')::interval;
  GET DIAGNOSTICS n = ROW_COUNT; RETURN n;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_raw_ingestions_cleanup"(p_days integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_raw_ingestions_cleanup"(p_days integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_recompute_project_marketing_state()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE n integer;
BEGIN
  WITH strong AS (
    SELECT a.project_id,
           count(DISTINCT cp.id)              AS post_count,
           count(DISTINCT cp.platform)        AS platform_count,
           array_agg(DISTINCT cp.platform)    AS platforms,
           count(DISTINCT cp.organization_id) AS org_count,
           min(cp.published_at)               AS first_at,
           max(cp.published_at)               AS last_at
    FROM mkt_content_attributions a
    JOIN mkt_content_posts cp ON cp.id = a.content_post_id
    WHERE a.review_status IN ('auto_accepted','confirmed')
    GROUP BY a.project_id
  ),
  weak AS (
    SELECT a.project_id, count(DISTINCT a.content_post_id) AS candidate_post_count
    FROM mkt_content_attributions a
    WHERE a.review_status NOT IN ('auto_accepted','confirmed')
    GROUP BY a.project_id
  ),
  camps AS (
    SELECT project_id, count(*) AS campaign_count,
           count(*) FILTER (WHERE is_active) AS active_campaign_count
    FROM mkt_campaigns WHERE project_id IS NOT NULL GROUP BY project_id
  ),
  -- facts resolved the SAME way the intelligence page resolves them
  facts AS (
    SELECT a.project_id, count(DISTINCT f.id) AS fact_count,
           min(f.value_num) FILTER (WHERE f.fact_type='price') AS min_price,
           max(f.value_num) FILTER (WHERE f.fact_type='price') AS max_price
    FROM mkt_observed_facts f
    JOIN mkt_content_attributions a ON a.content_post_id = f.content_post_id
    WHERE a.review_status IN ('auto_accepted','confirmed')
    GROUP BY a.project_id
  ),
  keys AS (
    SELECT project_id FROM strong UNION SELECT project_id FROM weak
    UNION SELECT project_id FROM camps UNION SELECT project_id FROM facts
  ),
  merged AS (
    SELECT k.project_id,
           coalesce(s.post_count, 0)            AS post_count,
           coalesce(w.candidate_post_count, 0)  AS candidate_post_count,
           coalesce(s.platform_count, 0)        AS platform_count,
           coalesce(s.platforms, '{}')          AS platforms,
           coalesce(s.org_count, 0)             AS org_count,
           coalesce(c.campaign_count, 0)        AS campaign_count,
           coalesce(c.active_campaign_count, 0) AS active_campaign_count,
           coalesce(f.fact_count, 0)            AS fact_count,
           f.min_price, f.max_price, s.first_at, s.last_at
    FROM keys k
    LEFT JOIN strong s ON s.project_id = k.project_id
    LEFT JOIN weak   w ON w.project_id = k.project_id
    LEFT JOIN camps  c ON c.project_id = k.project_id
    LEFT JOIN facts  f ON f.project_id = k.project_id
  )
  INSERT INTO mkt_project_marketing_state
    (project_id, post_count, candidate_post_count, platform_count, platforms,
     org_count, campaign_count, active_campaign_count, fact_count,
     min_advertised_price, max_advertised_price, first_activity_at, last_activity_at, computed_at)
  SELECT project_id, post_count, candidate_post_count, platform_count, platforms,
         org_count, campaign_count, active_campaign_count, fact_count,
         min_price, max_price, first_at, last_at, now()
  FROM merged WHERE project_id IS NOT NULL
  ON CONFLICT (project_id) DO UPDATE SET
    post_count=EXCLUDED.post_count, candidate_post_count=EXCLUDED.candidate_post_count,
    platform_count=EXCLUDED.platform_count, platforms=EXCLUDED.platforms,
    org_count=EXCLUDED.org_count, campaign_count=EXCLUDED.campaign_count,
    active_campaign_count=EXCLUDED.active_campaign_count, fact_count=EXCLUDED.fact_count,
    min_advertised_price=EXCLUDED.min_advertised_price,
    max_advertised_price=EXCLUDED.max_advertised_price,
    first_activity_at=EXCLUDED.first_activity_at, last_activity_at=EXCLUDED.last_activity_at,
    computed_at=now();
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_recompute_project_marketing_state"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_recompute_project_marketing_state"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_record_id_list(p jsonb)
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT CASE jsonb_typeof(p)
    WHEN 'array'  THEN coalesce((SELECT array_agg(e ORDER BY o)
                                   FROM jsonb_array_elements_text(p) WITH ORDINALITY x(e, o)
                                  WHERE e <> ''), '{}'::text[])
    WHEN 'string' THEN CASE WHEN p #>> '{}' <> '' THEN ARRAY[p #>> '{}'] ELSE '{}'::text[] END
    ELSE '{}'::text[] END;
$function$;
REVOKE ALL ON FUNCTION public."mkt_record_id_list"(p jsonb) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.mkt_reemit_all_facts()
 RETURNS TABLE(source text, rows_processed bigint, facts_emitted bigint)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE r record; c bigint; f bigint;
BEGIN
  c := 0; f := 0;
  FOR r IN SELECT id FROM mkt_visual_text LOOP
    f := f + mkt_emit_facts_visual_text(r.id); c := c + 1;
  END LOOP;
  source := 'visual_text'; rows_processed := c; facts_emitted := f; RETURN NEXT;

  c := 0; f := 0;
  FOR r IN SELECT id FROM mkt_content_enrichment LOOP
    f := f + mkt_emit_facts_enrichment(r.id); c := c + 1;
  END LOOP;
  source := 'enrichment'; rows_processed := c; facts_emitted := f; RETURN NEXT;

  c := 0; f := 0;
  FOR r IN SELECT id FROM mkt_paid_ads LOOP
    f := f + mkt_emit_facts_paid_ad(r.id); c := c + 1;
  END LOOP;
  source := 'paid_ad'; rows_processed := c; facts_emitted := f; RETURN NEXT;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_reemit_all_facts"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_reemit_all_facts"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_refresh_our_projects_coverage()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_n integer;
BEGIN
  INSERT INTO public.mkt_project_coverage (project_id)
  SELECT s.project_id FROM public.v_our_projects_scope s
  ON CONFLICT (project_id) DO NOTHING;

  WITH s AS (SELECT * FROM public.v_our_projects_scope),
  dev AS (
    SELECT s.project_id,
           (SELECT po.organization_id FROM public.mkt_project_organizations po
             WHERE po.project_id = s.project_id AND po.is_active
               AND po.relationship_type = 'developer' LIMIT 1) AS dev_org
    FROM s
  ),
  agg AS (
    SELECT s.project_id,
      (SELECT count(*) FROM public.mkt_project_organizations po
        WHERE po.project_id=s.project_id AND po.is_active
          AND po.relationship_type <> 'developer')                          AS marketers,
      (SELECT count(DISTINCT a2.id) FROM public.mkt_social_accounts a2
         JOIN public.mkt_project_organizations po2 ON po2.organization_id=a2.organization_id
        WHERE po2.project_id=s.project_id AND po2.is_active)                AS accounts_cfg,
      (SELECT count(*) FROM public.mkt_content_attributions ca
        WHERE ca.project_id=s.project_id
          AND ca.review_status IN ('auto_accepted','confirmed'))            AS confirmed,
      (SELECT COALESCE(array_agg(DISTINCT a3.platform), '{}')
         FROM public.mkt_social_accounts a3
         JOIN public.mkt_project_organizations po3 ON po3.organization_id=a3.organization_id
        WHERE po3.project_id=s.project_id AND po3.is_active)                AS platforms
    FROM s
  )
  UPDATE public.mkt_project_coverage c
  SET developer_org_id     = dev.dev_org,
      developer_resolved   = dev.dev_org IS NOT NULL,
      marketers_found      = agg.marketers,
      accounts_configured  = agg.accounts_cfg,
      accounts_found       = agg.accounts_cfg,
      platforms_researched = agg.platforms,
      project_aliases      = ARRAY[COALESCE(s.project_name_ar,'')]::text[],
      coverage_state = CASE
        WHEN agg.accounts_cfg = 0 AND dev.dev_org IS NULL THEN 'not_researched'
        WHEN agg.accounts_cfg = 0                          THEN 'accounts_not_found'
        WHEN agg.confirmed >= 20                           THEN 'sufficient_coverage'
        WHEN agg.confirmed > 0                             THEN 'partial_coverage'
        ELSE 'accounts_configured'
      END,
      coverage_limitations = CASE
        WHEN agg.accounts_cfg = 0 THEN 'no social account configured for any linked organization'
        WHEN agg.confirmed = 0    THEN 'accounts collected but no content attributed to this project yet'
        WHEN agg.confirmed < 20   THEN 'below the 20-confirmed-record sufficiency bar'
        ELSE NULL END,
      last_audited_at = now(),
      updated_at      = now()
  FROM s, dev, agg
  WHERE c.project_id = s.project_id AND dev.project_id = s.project_id AND agg.project_id = s.project_id;

  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_refresh_our_projects_coverage"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_refresh_our_projects_coverage"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_relink_reposts(p_org uuid, p_key text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE n integer := 0;
BEGIN
  IF p_org IS NULL OR p_key IS NULL THEN RETURN 0; END IF;
  WITH g AS (
    SELECT id, platform, published_at FROM public.mkt_content_posts
     WHERE organization_id = p_org AND public.mkt_repost_key(caption) = p_key AND published_at IS NOT NULL
  ), pick AS (
    SELECT a.id,
           (SELECT b.id FROM g b
             WHERE b.platform <> a.platform
               AND b.published_at >= a.published_at - interval '3 days'
               AND (b.published_at, b.platform) < (a.published_at, a.platform)
             ORDER BY b.published_at, b.platform LIMIT 1) AS orig
      FROM g a
  )
  UPDATE public.mkt_content_posts p SET repost_of = pick.orig
    FROM pick
   WHERE p.id = pick.id AND p.repost_of IS DISTINCT FROM pick.orig;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_relink_reposts"(p_org uuid, p_key text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_relink_reposts"(p_org uuid, p_key text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_repost_key(p_caption text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT CASE WHEN length(k) >= 25 THEN k END
    FROM (SELECT left(public.mkt_norm_phrase(
                   regexp_replace(coalesce(p_caption, ''), '[#@]\S+|https?://\S+|[^\w\s]', '', 'g')), 120) AS k) s
$function$;
REVOKE ALL ON FUNCTION public."mkt_repost_key"(p_caption text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.mkt_rescore_project_organizations(p_project uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  PERFORM public.mkt_sync_developer_relationships(p_project, NULL);
  RETURN public.mkt_enqueue_attribution_rerun(NULL, 20000);
END $function$;
REVOKE ALL ON FUNCTION public."mkt_rescore_project_organizations"(p_project uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_rescore_project_organizations"(p_project uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_run_diagnostics()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  wb timestamptz; sb timestamptz; enabled_n int; ok_n int;
  woff numeric := mkt_setting_num('ops_worker_offline_seconds',180);
  soff numeric := mkt_setting_num('ops_scheduler_offline_seconds',5400);
  prov_h numeric := mkt_setting_num('ops_provider_stale_hours',26);
BEGIN
  PERFORM mkt_diagnostic_set('db_connectivity','ok','reachable',0);
  PERFORM mkt_diagnostic_set('queue_responsive','ok', (SELECT count(*)::text||' jobs' FROM mkt_collection_jobs),0);

  SELECT last_beat_at INTO wb FROM mkt_ops_heartbeats WHERE component='worker';
  IF wb IS NULL THEN
    PERFORM mkt_diagnostic_set('worker_heartbeat','down','no heartbeat recorded',NULL);
    PERFORM mkt_alert_emit('worker_offline','worker_offline','العامل غير متصل (لا نبضة)','critical','worker','worker','No worker heartbeat',jsonb_build_object());
  ELSIF wb < now() - (woff * interval '1 second') THEN
    PERFORM mkt_diagnostic_set('worker_heartbeat','down','stale: '||round(EXTRACT(EPOCH FROM (now()-wb)))||'s',NULL);
    PERFORM mkt_alert_emit('worker_offline','worker_offline','العامل غير متصل','critical','worker','worker','Heartbeat stale '||round(EXTRACT(EPOCH FROM (now()-wb)))||'s',jsonb_build_object('last_beat_at', wb));
  ELSE
    PERFORM mkt_diagnostic_set('worker_heartbeat','ok','fresh',round(EXTRACT(EPOCH FROM (now()-wb))*1000)::int);
    PERFORM mkt_alert_resolve('worker_offline','worker');
  END IF;

  SELECT last_beat_at INTO sb FROM mkt_ops_heartbeats WHERE component='scheduler';
  IF sb IS NULL OR sb < now() - (soff * interval '1 second') THEN
    PERFORM mkt_diagnostic_set('scheduler_heartbeat', CASE WHEN sb IS NULL THEN 'down' ELSE 'degraded' END, COALESCE('stale: '||round(EXTRACT(EPOCH FROM (now()-sb)))||'s','no heartbeat'),NULL);
    PERFORM mkt_alert_emit('scheduler_offline','scheduler_offline','المُجدوِل متوقف','warning','scheduler','scheduler',NULL,jsonb_build_object('last_beat_at', sb));
  ELSE
    PERFORM mkt_diagnostic_set('scheduler_heartbeat','ok','fresh',NULL);
    PERFORM mkt_alert_resolve('scheduler_offline','scheduler');
  END IF;

  SELECT count(*) FILTER (WHERE is_enabled),
         count(*) FILTER (WHERE is_enabled AND EXISTS (SELECT 1 FROM mkt_ingestion_runs x WHERE x.provider=p.provider_key AND x.status IN ('succeeded','partial') AND x.started_at > now() - (prov_h * interval '1 hour')))
    INTO enabled_n, ok_n FROM mkt_providers p;
  PERFORM mkt_diagnostic_set('provider_connectivity',
    CASE WHEN enabled_n=0 THEN 'down' WHEN ok_n=enabled_n THEN 'ok' WHEN ok_n=0 THEN 'down' ELSE 'degraded' END,
    ok_n||'/'||enabled_n||' providers with recent success', NULL);

  RETURN (SELECT COALESCE(jsonb_object_agg(check_name, jsonb_build_object('status',status,'detail',detail,'latency_ms',latency_ms,'checked_at',checked_at)),'{}'::jsonb) FROM mkt_diagnostics);
END $function$;
REVOKE ALL ON FUNCTION public."mkt_run_diagnostics"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_run_diagnostics"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_script_exemplars(p_query vector, p_content_types text[], p_platforms text[], p_language text, p_exclude_org uuid, p_limit integer DEFAULT 40)
 RETURNS TABLE(content_post_id uuid, organization_id uuid, org_name text, platform text, post_type text, content_type text, language text, views bigint, similarity numeric, transcript_text text, transcript_segments jsonb, transcript_language text, ocr_text text, campaign_message text, selling_points jsonb, offer text, unit_types jsonb, district text, published_at timestamp with time zone, post_url text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
  WITH tx AS (
    SELECT DISTINCT ON (t.content_post_id) t.content_post_id, t.text, t.segments, t.language
      FROM public.mkt_transcripts t
     WHERE t.status = 'done' AND length(COALESCE(t.text,'')) > 80
     ORDER BY t.content_post_id, (t.language = 'ar') DESC, length(t.text) DESC
  ), ocr AS (
    SELECT v.content_post_id, string_agg(NULLIF(v.text,''), ' | ') AS ocr_text
      FROM public.mkt_visual_text v WHERE v.status = 'done' GROUP BY v.content_post_id
  )
  SELECT p.id, p.organization_id, o.name_ar, p.platform, p.post_type,
         e.result->>'content_type', COALESCE(e.result->>'language', tx.language),
         NULLIF(p.engagement->>'views','')::bigint,
         (1 - (emb.embedding <=> p_query))::numeric AS similarity,
         tx.text, tx.segments, tx.language, ocr.ocr_text,
         NULLIF(e.result->>'campaign_message',''), e.result->'selling_points', NULLIF(e.result->>'offer',''),
         e.result->'unit_types', NULLIF(e.result->>'district',''), p.published_at, p.post_url
    FROM public.mkt_content_embeddings emb
    JOIN public.mkt_content_posts p ON p.id = emb.content_post_id
    LEFT JOIN public.mkt_organizations o ON o.id = p.organization_id
    LEFT JOIN public.mkt_content_enrichment e ON e.content_post_id = p.id AND e.status = 'done'
    LEFT JOIN tx ON tx.content_post_id = p.id
    LEFT JOIN ocr ON ocr.content_post_id = p.id
   WHERE p.post_type IN ('video','reel','short')
     AND (tx.text IS NOT NULL OR ocr.ocr_text IS NOT NULL)
     AND (p_content_types IS NULL OR cardinality(p_content_types) = 0 OR (e.result->>'content_type') = ANY(p_content_types))
     AND (p_exclude_org IS NULL OR p.organization_id IS DISTINCT FROM p_exclude_org)
     AND COALESCE((e.result->>'is_general_branding')::boolean, false) = false
   ORDER BY emb.embedding <=> p_query
   LIMIT GREATEST(p_limit, 1);
$function$;
REVOKE ALL ON FUNCTION public."mkt_script_exemplars"(p_query vector, p_content_types text[], p_platforms text[], p_language text, p_exclude_org uuid, p_limit integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_script_exemplars"(p_query vector, p_content_types text[], p_platforms text[], p_language text, p_exclude_org uuid, p_limit integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_script_transcripts_sample()
 RETURNS TABLE(txt text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT LEFT(t.text, 500) AS txt
  FROM public.mkt_transcripts t
  JOIN public.mkt_content_posts p ON p.id = t.content_post_id
  JOIN public.mkt_content_enrichment e ON e.content_post_id = p.id AND e.status = 'done'
  WHERE t.status = 'done' AND length(t.text) > 200
    AND (e.result->>'content_type') IN ('walkthrough','offer','project_launch','teaser')
  ORDER BY length(t.text) DESC
  LIMIT 12;
$function$;
REVOKE ALL ON FUNCTION public."mkt_script_transcripts_sample"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_script_transcripts_sample"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_set_role_grant(p_user_id uuid, p_role text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.wassell_mkt_can('manage_roles') THEN
    RAISE EXCEPTION 'your marketing role does not permit granting marketing roles'
      USING ERRCODE='insufficient_privilege';
  END IF;
  IF p_role IS NULL THEN
    DELETE FROM public.mkt_role_grants WHERE user_id = p_user_id;
    RETURN;
  END IF;
  IF p_role NOT IN ('administrator','marketing_manager','content_manager','writer','designer',
                    'video_editor','publisher','reviewer','sales','viewer') THEN
    RAISE EXCEPTION 'unknown marketing role: %', p_role USING ERRCODE='check_violation';
  END IF;
  INSERT INTO public.mkt_role_grants (user_id, mkt_role, granted_by_user_id)
  VALUES (p_user_id, p_role, public.wassell_app_user_id(auth.uid()))
  ON CONFLICT (user_id) DO UPDATE
    SET mkt_role = EXCLUDED.mkt_role,
        granted_by_user_id = EXCLUDED.granted_by_user_id;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_set_role_grant"(p_user_id uuid, p_role text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_set_role_grant"(p_user_id uuid, p_role text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_setting_num(p_key text, p_default numeric)
 RETURNS numeric
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  SELECT COALESCE((SELECT (value#>>'{}')::numeric FROM public.mkt_settings WHERE key=p_key), p_default);
$function$;
REVOKE ALL ON FUNCTION public."mkt_setting_num"(p_key text, p_default numeric) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.mkt_snapshot_account_followers()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.followers IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.followers IS DISTINCT FROM OLD.followers)
  THEN
    BEGIN
      INSERT INTO public.mkt_account_metrics
        (social_account_id, captured_at, followers, following, posts_count, raw)
      VALUES (NEW.id, date_trunc('hour', now()), NEW.followers, NULL, NULL,
              jsonb_build_object('source','snapshot-on-write trigger',
                                 'display_name', NEW.display_name,
                                 'platform', NEW.platform))
      ON CONFLICT (social_account_id, captured_at) DO NOTHING;
    EXCEPTION WHEN OTHERS THEN
      -- Never let history capture break an account update. Losing a snapshot is
      -- recoverable; losing the collection write is not.
      RAISE WARNING 'follower snapshot failed for account % : % (%)', NEW.id, SQLERRM, SQLSTATE;
    END;
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_snapshot_account_followers"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_snapshot_account_followers"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_storage_usage()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
SELECT jsonb_build_object(
  'media_bytes',     (SELECT COALESCE(sum(bytes),0) FROM mkt_content_media WHERE download_status='stored'),
  'media_rows',      (SELECT count(*) FROM mkt_content_media WHERE download_status='stored'),
  'raw_asset_bytes', (SELECT COALESCE(sum(size_bytes),0) FROM mkt_raw_assets),
  'by_kind', (SELECT COALESCE(jsonb_object_agg(media_kind, jsonb_build_object('count', c, 'bytes', b)), '{}'::jsonb)
               FROM (SELECT media_kind, count(*) c, COALESCE(sum(bytes),0) b
                     FROM mkt_content_media WHERE download_status='stored' GROUP BY 1) s),
  'by_company', (SELECT COALESCE(jsonb_agg(to_jsonb(cc) ORDER BY cc.bytes DESC), '[]'::jsonb) FROM (
      SELECT o.name_ar AS org, count(m.id) AS files, COALESCE(sum(m.bytes),0) AS bytes
      FROM mkt_content_media m
      JOIN mkt_content_posts p ON p.id = m.content_post_id
      JOIN mkt_organizations o ON o.id = p.organization_id
      WHERE m.download_status='stored'
      GROUP BY o.id, o.name_ar
      ORDER BY bytes DESC LIMIT 12) cc)
);
$function$;
REVOKE ALL ON FUNCTION public."mkt_storage_usage"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_storage_usage"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_sync_developer_relationships(p_project uuid DEFAULT NULL::uuid, p_org uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  n int := 0;
  k int;
  c_all_projects constant uuid := '220c49b9-de57-492d-9eca-c0d9f54fd40f';
BEGIN
  -- 1. developer links
  INSERT INTO public.mkt_project_organizations
    (project_id, organization_id, relationship_type, confidence, evidence, human_confirmed, is_active)
  SELECT r.id, o.id, 'developer', 1,
         jsonb_build_object('source', 'developer_field_sync', 'synced_at', now()), false, true
    FROM public.records r
    JOIN public.mkt_organizations o
      ON o.developer_record_id IS NOT NULL
     AND o.developer_record_id::text = r.data->>'developer'
   WHERE r.model_id = c_all_projects
     AND (p_project IS NULL OR r.id = p_project)
     AND (p_org IS NULL OR o.id = p_org)
  ON CONFLICT (project_id, organization_id, relationship_type) DO UPDATE
     SET is_active = true, last_observed_at = now(), updated_at = now();
  GET DIAGNOSTICS k = ROW_COUNT; n := n + k;

  -- 2. marketer links: every company in the project's marketers list
  INSERT INTO public.mkt_project_organizations
    (project_id, organization_id, relationship_type, confidence, evidence, human_confirmed, is_active)
  SELECT r.id, o.id, 'authorized_marketer', 1,
         jsonb_build_object('source', 'crm_marketer_field', 'synced_at', now()), false, true
    FROM public.records r
    JOIN public.mkt_organizations o
      ON o.developer_record_id IS NOT NULL
     AND o.developer_record_id::text = ANY (public.mkt_record_id_list(r.data->'marketer'))
     AND o.developer_record_id::text IS DISTINCT FROM r.data->>'developer'
   WHERE r.model_id = c_all_projects
     AND (p_project IS NULL OR r.id = p_project)
     AND (p_org IS NULL OR o.id = p_org)
  ON CONFLICT (project_id, organization_id, relationship_type) DO UPDATE
     SET is_active = true, last_observed_at = now(), updated_at = now();
  GET DIAGNOSTICS k = ROW_COUNT; n := n + k;

  -- 3. the record names this marketer again → retire its demoted copy
  UPDATE public.mkt_project_organizations f
     SET is_active = false, updated_at = now(),
         evidence = f.evidence || jsonb_build_object(
           'deactivated_at', now(),
           'deactivated_reason', 'the project record names this organization as marketer again')
   WHERE f.is_active
     AND f.relationship_type = 'former_marketer'
     AND f.evidence->>'demoted_from' = 'authorized_marketer'
     AND (p_project IS NULL OR f.project_id = p_project)
     AND (p_org IS NULL OR f.organization_id = p_org)
     AND EXISTS (SELECT 1 FROM public.mkt_project_organizations a
                  WHERE a.project_id = f.project_id AND a.organization_id = f.organization_id
                    AND a.relationship_type = 'authorized_marketer' AND a.is_active);

  -- 4. CRM copies the record no longer supports
  WITH stale AS (
    SELECT po.id, po.project_id, po.organization_id, po.relationship_type,
           (r.id IS NULL) AS project_gone,
           (o.developer_record_id IS NOT NULL
            AND o.developer_record_id::text = r.data->>'developer') AS org_is_developer
      FROM public.mkt_project_organizations po
      JOIN public.mkt_organizations o ON o.id = po.organization_id
      LEFT JOIN public.records r ON r.id = po.project_id AND r.model_id = c_all_projects
     WHERE po.is_active
       AND po.relationship_type IN ('developer', 'authorized_marketer')
       AND coalesce(po.evidence->>'source', '') IN
           ('developer_field_sync', 'all_projects.developer', 'our_projects_portfolio', 'crm_marketer_field')
       AND po.confirmed_by IS NULL
       AND (p_project IS NULL OR po.project_id = p_project)
       AND (p_org IS NULL OR po.organization_id = p_org)
       AND NOT (
         r.id IS NOT NULL AND o.developer_record_id IS NOT NULL AND (
              (po.relationship_type = 'developer'
               AND o.developer_record_id::text = r.data->>'developer')
           OR (po.relationship_type = 'authorized_marketer'
               AND o.developer_record_id::text = ANY (public.mkt_record_id_list(r.data->'marketer'))
               AND o.developer_record_id::text IS DISTINCT FROM r.data->>'developer')))
  ), demoted AS (
    UPDATE public.mkt_project_organizations po
       SET relationship_type = 'former_marketer', updated_at = now(),
           evidence = po.evidence || jsonb_build_object(
             'demoted_from', 'authorized_marketer', 'demoted_at', now(),
             'reason', 'the project record no longer names this organization as marketer')
      FROM stale s
     WHERE po.id = s.id
       AND s.relationship_type = 'authorized_marketer'
       AND NOT s.project_gone
       AND NOT s.org_is_developer
       AND NOT EXISTS (SELECT 1 FROM public.mkt_project_organizations x
                        WHERE x.project_id = s.project_id AND x.organization_id = s.organization_id
                          AND x.relationship_type = 'former_marketer')
    RETURNING po.id
  )
  UPDATE public.mkt_project_organizations po
     SET is_active = false, updated_at = now(),
         evidence = po.evidence || jsonb_build_object(
           'deactivated_at', now(),
           'deactivated_reason', CASE
             WHEN s.project_gone THEN 'project record no longer exists'
             WHEN s.relationship_type = 'authorized_marketer' AND s.org_is_developer
               THEN 'the company is the project''s developer; a developer is never listed as its own marketer'
             ELSE 'the project record no longer names this organization' END)
    FROM stale s
   WHERE po.id = s.id
     AND po.id NOT IN (SELECT id FROM demoted);
  GET DIAGNOSTICS k = ROW_COUNT; n := n + k;

  RETURN n;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_sync_developer_relationships"(p_project uuid, p_org uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_sync_developer_relationships"(p_project uuid, p_org uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_tg_ad_creative_approved()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_status text;
BEGIN
  IF NEW.status IN ('active','in_review') AND NEW.content_item_id IS NOT NULL THEN
    SELECT status INTO v_status FROM public.mkt_content_items WHERE id = NEW.content_item_id;
    IF v_status NOT IN ('approved','ready_to_publish','scheduled','published') THEN
      RAISE EXCEPTION
        'ad creative must be approved content before the ad goes %; creative status is %',
        NEW.status, v_status USING ERRCODE='check_violation';
    END IF;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_tg_ad_creative_approved"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_tg_ad_creative_approved"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_tg_artifact_version_number()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF TG_OP = 'INSERT' AND (NEW.version_number IS NULL OR NEW.version_number = 0) THEN
    SELECT COALESCE(max(version_number), 0) + 1 INTO NEW.version_number
      FROM public.mkt_content_versions
     WHERE version_type = NEW.version_type
       AND ((NEW.deliverable_id IS NOT NULL AND deliverable_id = NEW.deliverable_id)
         OR (NEW.deliverable_id IS NULL AND deliverable_id IS NULL
             AND content_item_id = NEW.content_item_id));
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_tg_artifact_version_number"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_tg_artifact_version_number"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_tg_campaign_block_delete()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE n bigint;
BEGIN
  SELECT
    (SELECT count(*) FROM public.mkt_content_items      WHERE campaign_id = OLD.id)
  + (SELECT count(*) FROM public.mkt_publications       WHERE campaign_id = OLD.id)
  + (SELECT count(*) FROM public.mkt_platform_campaigns WHERE campaign_id = OLD.id)
  + (SELECT count(*) FROM public.mkt_performance_snapshots WHERE campaign_id = OLD.id)
  + (SELECT count(*) FROM public.mkt_lead_attributions  WHERE campaign_id = OLD.id)
  INTO n;
  IF n > 0 THEN
    RAISE EXCEPTION 'MKT:has_dependents' USING ERRCODE = 'check_violation';
  END IF;
  RETURN OLD;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_tg_campaign_block_delete"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_tg_campaign_block_delete"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_tg_campaign_channel_mix()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.campaign_class IS NOT NULL THEN
    IF TG_OP = 'INSERT' OR COALESCE(OLD.channel_mix, '') <> 'both' THEN
      NEW.channel_mix := NEW.campaign_class;
    END IF;
  END IF;
  NEW.needs_classification := (
    NEW.plan_id IS NULL OR NEW.primary_goal_id IS NULL
    OR NEW.campaign_class IS NULL OR NEW.campaign_type IS NULL
    OR NEW.channel_mix = 'both');
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_tg_campaign_channel_mix"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_tg_campaign_channel_mix"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_tg_campaign_history_append_only()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF TG_OP = 'DELETE' AND NOT EXISTS (
       SELECT 1 FROM public.mkt_internal_campaigns WHERE id = OLD.campaign_id) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'MKT:history_append_only' USING ERRCODE = 'check_violation';
END $function$;
REVOKE ALL ON FUNCTION public."mkt_tg_campaign_history_append_only"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_tg_campaign_history_append_only"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_tg_campaign_portfolio_valid()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_init_plan uuid; v_prog_plan uuid; p record;
BEGIN
  IF NEW.code IS NULL OR btrim(NEW.code) = '' THEN
    NEW.code := public.mkt_next_campaign_code();
  END IF;

  IF TG_OP = 'INSERT' AND NEW.campaign_class IS NULL THEN
    RAISE EXCEPTION 'MKT:campaign_class_required' USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.initiative_id IS NOT NULL THEN
    SELECT plan_id INTO v_init_plan FROM public.mkt_initiatives WHERE id = NEW.initiative_id;
    IF NEW.plan_id IS NOT NULL AND v_init_plan IS NOT NULL AND v_init_plan <> NEW.plan_id THEN
      RAISE EXCEPTION 'MKT:initiative_other_plan' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.plan_id IS NULL THEN NEW.plan_id := v_init_plan; END IF;
  END IF;

  IF NEW.program_id IS NOT NULL THEN
    SELECT plan_id INTO v_prog_plan FROM public.mkt_programs WHERE id = NEW.program_id;
    IF NEW.plan_id IS NOT NULL AND v_prog_plan IS NOT NULL AND v_prog_plan <> NEW.plan_id THEN
      RAISE EXCEPTION 'MKT:program_other_plan' USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW.primary_goal_id IS NOT NULL AND NEW.plan_id IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.mkt_goals
                    WHERE id = NEW.primary_goal_id AND plan_id = NEW.plan_id) THEN
      RAISE EXCEPTION 'MKT:goal_other_plan' USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW.plan_id IS NOT NULL AND NEW.start_date IS NOT NULL AND NEW.end_date IS NOT NULL THEN
    SELECT period_start, period_end INTO p FROM public.mkt_plans WHERE id = NEW.plan_id;
    IF p IS NOT NULL AND (NEW.start_date < p.period_start OR NEW.end_date > p.period_end)
       AND COALESCE(btrim(NEW.period_override_reason), '') = '' THEN
      RAISE EXCEPTION 'MKT:dates_outside_plan' USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF COALESCE(btrim(NEW.period_override_reason), '') <> ''
     AND (TG_OP = 'INSERT' OR COALESCE(btrim(OLD.period_override_reason), '') = '') THEN
    NEW.period_override_at := now();
    IF NEW.period_override_by_user_id IS NULL THEN
      NEW.period_override_by_user_id := public.wassell_app_user_id(auth.uid());
    END IF;
  END IF;

  NEW.needs_classification := (NEW.plan_id IS NULL OR NEW.primary_goal_id IS NULL);

  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_tg_campaign_portfolio_valid"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_tg_campaign_portfolio_valid"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_tg_campaign_status_log()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO public.mkt_campaign_status_history
      (campaign_id, from_status, to_status, changed_by_user_id)
    VALUES (NEW.id, CASE WHEN TG_OP = 'UPDATE' THEN OLD.status END, NEW.status,
            public.wassell_app_user_id(auth.uid()));
  END IF;
  RETURN NULL;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_tg_campaign_status_log"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_tg_campaign_status_log"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_tg_campaign_status_machine()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE blockers text[];
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT public.mkt_campaign_status_allowed(OLD.status, NEW.status) THEN
      RAISE EXCEPTION 'MKT:invalid_status_transition' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status IN ('planned', 'active') THEN
      blockers := public.mkt_campaign_activation_blockers(NEW.id);
      IF array_length(blockers, 1) IS NOT NULL THEN
        RAISE EXCEPTION 'MKT:campaign_incomplete:%', array_to_string(blockers, ',')
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_tg_campaign_status_machine"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_tg_campaign_status_machine"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_tg_capture_account_metrics()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  BEGIN
    IF NEW.followers IS NOT NULL THEN
      INSERT INTO mkt_account_metrics (social_account_id, captured_at, followers, provider)
      VALUES (NEW.id, date_trunc('day', now()), NEW.followers, NEW.provider)
      ON CONFLICT (social_account_id, captured_at)
      DO UPDATE SET followers = EXCLUDED.followers, provider = EXCLUDED.provider;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    -- Same asymmetric-cost rule as fact emission: losing the account sync to
    -- protect a derived history row would be the worse trade. Loud, not silent.
    RAISE WARNING 'mkt_account_metrics capture failed for account % : % (%)',
      NEW.id, SQLERRM, SQLSTATE;
  END;
  RETURN NULL;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_tg_capture_account_metrics"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_tg_capture_account_metrics"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_tg_company_to_org()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_org  public.mkt_organizations%ROWTYPE;
  v_type text;
  v_name text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    UPDATE public.mkt_organizations
       SET developer_record_id = NULL, status = 'archived',
           metadata = metadata || jsonb_build_object('archived_reason', 'company record deleted',
                                                     'company_record_id', OLD.id, 'archived_at', now())
     WHERE developer_record_id = OLD.id;
    RETURN OLD;
  END IF;

  v_type := CASE NEW.data->>'company_type' WHEN 'developer' THEN 'developer' WHEN 'marketer' THEN 'marketer' END;
  v_name := nullif(btrim(NEW.data->>'name'), '');

  SELECT * INTO v_org FROM public.mkt_organizations WHERE developer_record_id = NEW.id;
  IF NOT FOUND THEN
    IF v_name IS NULL THEN RETURN NEW; END IF;
    INSERT INTO public.mkt_organizations (name_ar, org_type, website, developer_record_id, status, metadata)
    VALUES (v_name, coalesce(v_type, 'developer'), nullif(btrim(NEW.data->>'website'), ''), NEW.id, 'active',
            jsonb_build_object('source', 'companies_list', 'company_record_id', NEW.id));
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF v_name IS NULL OR NOT (OLD.data->>'name' IS DISTINCT FROM NEW.data->>'name') THEN
      v_name := v_org.name_ar;
    END IF;
    v_type := coalesce(v_type, v_org.org_type);
    IF v_name IS DISTINCT FROM v_org.name_ar OR v_type IS DISTINCT FROM v_org.org_type THEN
      UPDATE public.mkt_organizations SET name_ar = v_name, org_type = v_type WHERE id = v_org.id;
    END IF;
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_tg_company_to_org"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_tg_company_to_org"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_tg_content_activation_gate()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE missing text[];
BEGIN
  IF NEW.status = 'idea' OR NEW.status IN ('cancelled','archived') THEN RETURN NULL; END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = NEW.status THEN RETURN NULL; END IF;
  IF TG_OP = 'UPDATE' AND OLD.status <> 'idea' THEN RETURN NULL; END IF;

  missing := public.mkt_content_missing_requirements(NEW.id);
  IF array_length(missing, 1) > 0 THEN
    RAISE EXCEPTION 'content % cannot leave the idea stage yet — missing: %',
      NEW.content_number, array_to_string(missing, ', ') USING ERRCODE='check_violation';
  END IF;
  RETURN NULL;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_tg_content_activation_gate"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_tg_content_activation_gate"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_tg_content_context_gate()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE gated text[] := ARRAY['awaiting_final_approval','approved','ready_to_publish',
                              'scheduled','published'];
        missing text[];
BEGIN
  IF NEW.status = ANY(gated) AND NEW.status IS DISTINCT FROM OLD.status THEN
    missing := public.mkt_content_missing_context(NEW.id);
    IF array_length(missing, 1) > 0 THEN
      RAISE EXCEPTION
        'content % cannot move to % until its strategic context is complete — missing: %',
        NEW.content_number, NEW.status, array_to_string(missing, ', ')
        USING ERRCODE='check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_tg_content_context_gate"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_tg_content_context_gate"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_tg_content_origin_sync()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.origin_campaign_id IS NULL AND NEW.campaign_id IS NOT NULL THEN
      NEW.origin_campaign_id := NEW.campaign_id;
      IF NEW.origin_kind IS NULL THEN NEW.origin_kind := 'campaign'; END IF;
    ELSIF NEW.origin_campaign_id IS NOT NULL THEN
      NEW.campaign_id := NEW.origin_campaign_id;
    END IF;
  ELSE
    IF NEW.origin_campaign_id IS DISTINCT FROM OLD.origin_campaign_id THEN
      NEW.campaign_id := NEW.origin_campaign_id;
    ELSIF NEW.campaign_id IS DISTINCT FROM OLD.campaign_id THEN
      NEW.origin_campaign_id := NEW.campaign_id;
      IF NEW.campaign_id IS NOT NULL AND NEW.origin_kind IS NULL THEN
        NEW.origin_kind := 'campaign';
      END IF;
    END IF;
  END IF;
  IF NEW.primary_pillar_id IS NULL AND NEW.content_pillar IS NOT NULL THEN
    SELECT id INTO NEW.primary_pillar_id FROM public.mkt_content_pillars
      WHERE slug = NEW.content_pillar OR name_en = NEW.content_pillar OR name_ar = NEW.content_pillar
      LIMIT 1;
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_tg_content_origin_sync"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_tg_content_origin_sync"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_tg_content_status()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF TG_OP='UPDATE' AND NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT public.mkt_content_status_allowed(OLD.status, NEW.status) THEN
      RAISE EXCEPTION 'invalid content status transition: % -> % (content %)',
        OLD.status, NEW.status, OLD.content_number USING ERRCODE='check_violation';
    END IF;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_tg_content_status"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_tg_content_status"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_tg_content_status_history()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF TG_OP='INSERT' THEN
    INSERT INTO public.mkt_content_status_history(content_item_id, from_status, to_status, changed_by_user_id, reason)
    VALUES (NEW.id, NULL, NEW.status,
            COALESCE(NEW.created_by_user_id, public.wassell_app_user_id(auth.uid())), 'created');
  ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO public.mkt_content_status_history(content_item_id, from_status, to_status, changed_by_user_id, reason)
    VALUES (NEW.id, OLD.status, NEW.status, public.wassell_app_user_id(auth.uid()),
            NULLIF(current_setting('wassell.status_reason', true),''));
  END IF;
  RETURN NULL;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_tg_content_status_history"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_tg_content_status_history"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_tg_deliverable_number()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.deliverable_number IS NULL OR NEW.deliverable_number = 0 THEN
    SELECT COALESCE(max(deliverable_number), 0) + 1 INTO NEW.deliverable_number
      FROM public.mkt_content_deliverables WHERE content_item_id = NEW.content_item_id;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_tg_deliverable_number"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_tg_deliverable_number"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_tg_emit_facts()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  BEGIN
    CASE TG_TABLE_NAME
      WHEN 'mkt_visual_text'         THEN PERFORM mkt_emit_facts_visual_text(NEW.id);
      WHEN 'mkt_content_enrichment'  THEN PERFORM mkt_emit_facts_enrichment(NEW.id);
      WHEN 'mkt_paid_ads'            THEN PERFORM mkt_emit_facts_paid_ad(NEW.id);
    END CASE;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'mkt fact emission failed for %.% : % (%) — artifact was still saved; run mkt_reemit_all_facts() to recover',
      TG_TABLE_NAME, NEW.id, SQLERRM, SQLSTATE;
  END;
  RETURN NULL;  -- AFTER trigger
END $function$;
REVOKE ALL ON FUNCTION public."mkt_tg_emit_facts"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_tg_emit_facts"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_tg_final_media_to_library()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE d record; c record; v_asset uuid;
BEGIN
  IF NEW.approval_state <> 'approved' OR NEW.version_type <> 'final_media'
     OR NEW.file_id IS NULL OR NEW.deliverable_id IS NULL THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.approval_state = 'approved' THEN RETURN NULL; END IF;

  SELECT * INTO d FROM public.mkt_content_deliverables WHERE id = NEW.deliverable_id;
  SELECT * INTO c FROM public.mkt_content_items WHERE id = NEW.content_item_id;

  SELECT id INTO v_asset FROM public.mkt_raw_assets WHERE file_id = NEW.file_id LIMIT 1;
  IF v_asset IS NULL THEN
    INSERT INTO public.mkt_raw_assets
      (file_id, asset_name, asset_type, asset_class, project_id, source_kind,
       owner_user_id, uploaded_by_user_id, approval_status, usage_status)
    VALUES
      (NEW.file_id,
       COALESCE(NULLIF(d.label,''), c.title)
         || CASE WHEN d.platform IS NULL THEN '' ELSE ' — ' || d.platform END,
       'custom',
       'final', c.project_id, 'in_house',
       COALESCE(d.owner_user_id, c.owner_user_id), NEW.approved_by_user_id,
       'approved', 'in_use')
    RETURNING id INTO v_asset;
  ELSE
    UPDATE public.mkt_raw_assets
       SET asset_class = 'final', usage_status = 'in_use'
     WHERE id = v_asset AND asset_class <> 'final';
  END IF;

  INSERT INTO public.mkt_asset_links (asset_id, target_type, target_id, role, created_by_user_id)
  VALUES (v_asset, 'deliverable', NEW.deliverable_id, 'final', NEW.approved_by_user_id)
  ON CONFLICT (asset_id, target_type, target_id) DO NOTHING;

  RETURN NULL;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_tg_final_media_to_library"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_tg_final_media_to_library"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_tg_goal_activation_gate()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE missing text[];
BEGIN
  IF NEW.status = 'active'
     AND (TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status) THEN
    missing := public.mkt_goal_missing_requirements(NEW.id);
    IF array_length(missing,1) > 0 THEN
      RAISE EXCEPTION
        'goal "%" cannot be activated until it is complete — missing: %',
        NEW.name_ar, array_to_string(missing, ', ') USING ERRCODE='check_violation';
    END IF;
  END IF;
  RETURN NULL;   -- AFTER trigger: return value is ignored
END $function$;
REVOKE ALL ON FUNCTION public."mkt_tg_goal_activation_gate"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_tg_goal_activation_gate"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_tg_goal_hierarchy()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_plan uuid; hops int := 0; cur uuid;
BEGIN
  IF NEW.parent_goal_id IS NOT NULL THEN
    SELECT plan_id INTO v_plan FROM public.mkt_goals WHERE id = NEW.parent_goal_id;
    IF v_plan IS NULL THEN
      RAISE EXCEPTION 'parent goal does not exist' USING ERRCODE='foreign_key_violation';
    END IF;
    IF v_plan <> NEW.plan_id THEN
      RAISE EXCEPTION 'a sub-goal must belong to the same plan as its parent'
        USING ERRCODE='check_violation';
    END IF;
    cur := NEW.parent_goal_id;
    WHILE cur IS NOT NULL AND hops < 20 LOOP
      IF cur = NEW.id THEN
        RAISE EXCEPTION 'goal hierarchy would form a cycle' USING ERRCODE='check_violation';
      END IF;
      SELECT parent_goal_id INTO cur FROM public.mkt_goals WHERE id = cur;
      hops := hops + 1;
    END LOOP;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_tg_goal_hierarchy"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_tg_goal_hierarchy"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_tg_goal_refresh_actual()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  UPDATE public.mkt_goals
     SET actual_value = (public.mkt_goal_actual(NEW.goal_id) ->> 'value')::numeric,
         updated_at = now()
   WHERE id = NEW.goal_id;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_tg_goal_refresh_actual"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_tg_goal_refresh_actual"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_tg_history_append_only()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF TG_OP='UPDATE' THEN
    RAISE EXCEPTION 'mkt_content_status_history is append-only — status history is never rewritten'
      USING ERRCODE='check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM public.mkt_content_items i WHERE i.id = OLD.content_item_id) THEN
    RAISE EXCEPTION 'status history cannot be deleted while its content item exists (archive the item instead)'
      USING ERRCODE='check_violation';
  END IF;
  RETURN OLD;   -- cascade cleanup
END $function$;
REVOKE ALL ON FUNCTION public."mkt_tg_history_append_only"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_tg_history_append_only"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_tg_initiative_block_delete()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE n bigint;
BEGIN
  SELECT
    (SELECT count(*) FROM public.mkt_internal_campaigns WHERE initiative_id = OLD.id)
  + (SELECT count(*) FROM public.mkt_programs           WHERE initiative_id = OLD.id)
  + (SELECT count(*) FROM public.mkt_content_usage      WHERE initiative_id = OLD.id)
  INTO n;
  IF n > 0 THEN
    RAISE EXCEPTION 'MKT:has_dependents' USING ERRCODE = 'check_violation';
  END IF;
  RETURN OLD;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_tg_initiative_block_delete"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_tg_initiative_block_delete"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_tg_initiative_goal_valid()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.primary_goal_id IS NOT NULL AND NEW.plan_id IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.mkt_goals
                    WHERE id = NEW.primary_goal_id AND plan_id = NEW.plan_id) THEN
      RAISE EXCEPTION 'MKT:goal_other_plan' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  NEW.needs_classification := (NEW.plan_id IS NULL OR NEW.primary_goal_id IS NULL);
  NEW.updated_at := now();
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_tg_initiative_goal_valid"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_tg_initiative_goal_valid"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_tg_measurements_append_only()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM public.mkt_goals WHERE id = OLD.goal_id) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION
    'goal measurements are append-only — record a NEW measurement instead of editing (attempted %)', TG_OP
    USING ERRCODE='check_violation';
END $function$;
REVOKE ALL ON FUNCTION public."mkt_tg_measurements_append_only"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_tg_measurements_append_only"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_tg_org_rescore_on_developer_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NEW.developer_record_id IS NOT NULL THEN
    PERFORM public.mkt_sync_developer_relationships(NULL, NEW.id);
    PERFORM public.mkt_enqueue_attribution_rerun(NEW.id, 10000);
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_tg_org_rescore_on_developer_change"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_tg_org_rescore_on_developer_change"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_tg_org_sync_developer_relationships()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  PERFORM public.mkt_sync_developer_relationships(NULL, NEW.id);
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_tg_org_sync_developer_relationships"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_tg_org_sync_developer_relationships"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_tg_plan_hierarchy()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE p record; hops int := 0; cur uuid;
BEGIN
  IF NEW.parent_plan_id IS NOT NULL THEN
    SELECT plan_type, period_start, period_end INTO p
      FROM public.mkt_plans WHERE id = NEW.parent_plan_id;
    IF p IS NULL THEN
      RAISE EXCEPTION 'parent plan does not exist' USING ERRCODE='foreign_key_violation';
    END IF;
    IF public.mkt_plan_rank(NEW.plan_type) >= public.mkt_plan_rank(p.plan_type) THEN
      RAISE EXCEPTION
        'a % plan cannot sit under a % plan — a parent must cover a longer period',
        NEW.plan_type, p.plan_type
        USING ERRCODE='check_violation';
    END IF;
    IF NEW.period_start < p.period_start OR NEW.period_end > p.period_end THEN
      RAISE EXCEPTION 'child plan period (% .. %) must fall inside its parent (% .. %)',
        NEW.period_start, NEW.period_end, p.period_start, p.period_end
        USING ERRCODE='check_violation';
    END IF;
    cur := NEW.parent_plan_id;
    WHILE cur IS NOT NULL AND hops < 20 LOOP
      IF cur = NEW.id THEN
        RAISE EXCEPTION 'plan hierarchy would form a cycle' USING ERRCODE='check_violation';
      END IF;
      SELECT parent_plan_id INTO cur FROM public.mkt_plans WHERE id = cur;
      hops := hops + 1;
    END LOOP;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_tg_plan_hierarchy"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_tg_plan_hierarchy"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_tg_plan_needs_approved_strategy()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_status text; v_name text; v_ver int;
BEGIN
  IF NEW.status IN ('approved','active')
     AND (TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status
          OR NEW.strategy_version_id IS DISTINCT FROM OLD.strategy_version_id) THEN
    IF NEW.strategy_version_id IS NULL THEN
      RAISE EXCEPTION
        'plan "%" cannot be % without a strategy version — link one first', NEW.name_ar, NEW.status
        USING ERRCODE='check_violation';
    END IF;
    SELECT status, name_ar, version_number INTO v_status, v_name, v_ver
      FROM public.mkt_strategy_versions WHERE id = NEW.strategy_version_id;
    IF v_status IS DISTINCT FROM 'approved' THEN
      RAISE EXCEPTION
        'plan "%" cannot be % — its strategy version (% v%) is %, not approved',
        NEW.name_ar, NEW.status, v_name, v_ver, COALESCE(v_status, 'missing')
        USING ERRCODE='check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_tg_plan_needs_approved_strategy"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_tg_plan_needs_approved_strategy"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_tg_plan_strategy_history()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.strategy_version_id IS NOT NULL THEN
      INSERT INTO public.mkt_plan_strategy_links
        (plan_id, from_strategy_version_id, to_strategy_version_id,
         plan_status_at_change, reason, changed_by_user_id)
      VALUES (NEW.id, NULL, NEW.strategy_version_id, NEW.status, 'created',
              COALESCE(NEW.created_by_user_id, public.wassell_app_user_id(auth.uid())));
    END IF;
  ELSIF NEW.strategy_version_id IS DISTINCT FROM OLD.strategy_version_id THEN
    INSERT INTO public.mkt_plan_strategy_links
      (plan_id, from_strategy_version_id, to_strategy_version_id,
       plan_status_at_change, reason, changed_by_user_id)
    VALUES (NEW.id, OLD.strategy_version_id, NEW.strategy_version_id, NEW.status,
            NULLIF(current_setting('wassell.rebase_reason', true), ''),
            public.wassell_app_user_id(auth.uid()));
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_tg_plan_strategy_history"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_tg_plan_strategy_history"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_tg_plan_strategy_links_append_only()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  RAISE EXCEPTION 'mkt_plan_strategy_links is append-only (attempted %)', TG_OP
    USING ERRCODE='check_violation';
END $function$;
REVOKE ALL ON FUNCTION public."mkt_tg_plan_strategy_links_append_only"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_tg_plan_strategy_links_append_only"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_tg_platform_campaign_valid()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_class text;
BEGIN
  SELECT campaign_class INTO v_class FROM public.mkt_internal_campaigns WHERE id = NEW.campaign_id;
  IF v_class IS DISTINCT FROM 'paid' THEN
    RAISE EXCEPTION
      'a platform campaign requires a paid parent campaign (campaign_class is %)',
      COALESCE(v_class, 'not set') USING ERRCODE='check_violation';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_tg_platform_campaign_valid"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_tg_platform_campaign_valid"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_tg_program_block_delete()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE n bigint;
BEGIN
  SELECT
    (SELECT count(*) FROM public.mkt_internal_campaigns WHERE program_id = OLD.id)
  + (SELECT count(*) FROM public.mkt_content_items      WHERE origin_program_id = OLD.id)
  + (SELECT count(*) FROM public.mkt_content_usage      WHERE program_id = OLD.id)
  INTO n;
  IF n > 0 THEN
    RAISE EXCEPTION 'MKT:has_dependents' USING ERRCODE = 'check_violation';
  END IF;
  RETURN OLD;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_tg_program_block_delete"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_tg_program_block_delete"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_tg_program_portfolio_valid()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_init_plan uuid;
BEGIN
  IF NEW.initiative_id IS NOT NULL THEN
    SELECT plan_id INTO v_init_plan FROM public.mkt_initiatives WHERE id = NEW.initiative_id;
    IF NEW.plan_id IS NOT NULL AND v_init_plan IS NOT NULL AND v_init_plan <> NEW.plan_id THEN
      RAISE EXCEPTION 'MKT:initiative_other_plan' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.plan_id IS NULL THEN NEW.plan_id := v_init_plan; END IF;
  END IF;
  IF NEW.primary_goal_id IS NOT NULL AND NEW.plan_id IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.mkt_goals
                    WHERE id = NEW.primary_goal_id AND plan_id = NEW.plan_id) THEN
      RAISE EXCEPTION 'MKT:goal_other_plan' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  NEW.needs_classification := (NEW.plan_id IS NULL OR NEW.primary_goal_id IS NULL);
  NEW.updated_at := now();
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_tg_program_portfolio_valid"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_tg_program_portfolio_valid"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_tg_publication_gate()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE blockers text[];
BEGIN
  IF NEW.status NOT IN ('scheduled','publishing','published') THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = NEW.status THEN RETURN NEW; END IF;

  IF NEW.deliverable_id IS NULL THEN
    RAISE EXCEPTION 'a publication must belong to a deliverable before it can be scheduled'
      USING ERRCODE='check_violation';
  END IF;

  blockers := public.mkt_deliverable_schedule_blockers(NEW.deliverable_id);
  IF array_length(blockers, 1) > 0 THEN
    RAISE EXCEPTION 'cannot schedule this deliverable yet — missing: %',
      array_to_string(blockers, ', ') USING ERRCODE='check_violation';
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_tg_publication_gate"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_tg_publication_gate"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_tg_publication_lock_versions()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.deliverable_id IS NOT NULL AND NEW.status IN ('scheduled','publishing','published') THEN
    NEW.locked_copy_version_id := COALESCE(NEW.locked_copy_version_id,
      public.mkt_approved_artifact(NEW.deliverable_id, 'caption'));
    NEW.locked_media_version_id := COALESCE(NEW.locked_media_version_id,
      public.mkt_approved_artifact(NEW.deliverable_id, 'final_media'),
      public.mkt_approved_artifact(NEW.deliverable_id, 'design_file'));
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_tg_publication_lock_versions"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_tg_publication_lock_versions"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_tg_records_rescore_on_project_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  PERFORM public.mkt_rescore_project_organizations(NEW.id);
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_tg_records_rescore_on_project_change"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_tg_records_rescore_on_project_change"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_tg_records_sync_developer_relationship()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  PERFORM public.mkt_sync_developer_relationships(NEW.id, NULL);
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_tg_records_sync_developer_relationship"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_tg_records_sync_developer_relationship"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_tg_review_decision_apply()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.decision IN ('continue','change','scale','pause','stop') THEN
    IF NEW.initiative_id IS NOT NULL THEN
      UPDATE public.mkt_initiatives
         SET decision = NEW.decision, decision_note = NEW.rationale, decided_at = now()
       WHERE id = NEW.initiative_id;
    ELSIF NEW.program_id IS NOT NULL THEN
      UPDATE public.mkt_programs
         SET decision = NEW.decision, decision_note = NEW.rationale, decided_at = now()
       WHERE id = NEW.program_id;
    ELSIF NEW.campaign_id IS NOT NULL THEN
      UPDATE public.mkt_internal_campaigns
         SET decision = NEW.decision, decision_note = NEW.rationale, decided_at = now()
       WHERE id = NEW.campaign_id;
    END IF;
  END IF;
  IF NEW.goal_id IS NOT NULL AND NEW.goal_forecast_after IS NOT NULL THEN
    UPDATE public.mkt_goals SET forecast_value = NEW.goal_forecast_after, updated_at = now()
     WHERE id = NEW.goal_id;
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_tg_review_decision_apply"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_tg_review_decision_apply"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_tg_saved_view_touch()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  NEW.updated_at := now();
  IF NEW.is_default THEN
    UPDATE public.mkt_content_saved_views
       SET is_default = false
     WHERE owner_user_id = NEW.owner_user_id AND id <> NEW.id AND is_default;
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_tg_saved_view_touch"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_tg_saved_view_touch"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_tg_strategy_immutable()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF OLD.status IN ('approved','superseded') THEN
    IF (NEW.status IS DISTINCT FROM OLD.status
        AND NEW.status IN ('superseded','archived'))
       OR (NEW.archived_at IS DISTINCT FROM OLD.archived_at)
       OR (NEW.expires_at IS DISTINCT FROM OLD.expires_at) THEN
      NEW.updated_at := now();
      RETURN NEW;
    END IF;
    IF to_jsonb(NEW) - 'updated_at' IS DISTINCT FROM to_jsonb(OLD) - 'updated_at' THEN
      RAISE EXCEPTION
        'strategy version % is % — create a NEW version instead of editing it',
        OLD.version_number, OLD.status USING ERRCODE='check_violation';
    END IF;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_tg_strategy_immutable"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_tg_strategy_immutable"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_tg_strategy_supersede_valid()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_status text;
BEGIN
  IF NEW.supersedes_version_id IS NOT NULL THEN
    SELECT status INTO v_status FROM public.mkt_strategy_versions WHERE id = NEW.supersedes_version_id;
    IF v_status IS NULL THEN
      RAISE EXCEPTION 'superseded strategy version does not exist' USING ERRCODE='foreign_key_violation';
    END IF;
    IF v_status NOT IN ('approved','superseded') THEN
      RAISE EXCEPTION 'a strategy version can only supersede an approved version (target is %)', v_status
        USING ERRCODE='check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_tg_strategy_supersede_valid"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_tg_strategy_supersede_valid"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_tg_task_dependency_gate()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_dep text;
BEGIN
  IF NEW.status IN ('in_progress','completed','waiting_review')
     AND NEW.depends_on_task_id IS NOT NULL THEN
    SELECT status INTO v_dep FROM public.mkt_content_tasks WHERE id=NEW.depends_on_task_id;
    IF v_dep IS DISTINCT FROM 'completed' AND v_dep IS DISTINCT FROM 'cancelled' THEN
      RAISE EXCEPTION 'task "%" is blocked by an unfinished dependency (dependency status: %)',
        NEW.title, COALESCE(v_dep,'missing') USING ERRCODE='check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_tg_task_dependency_gate"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_tg_task_dependency_gate"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_tg_task_unblock()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.status IN ('completed','skipped') AND OLD.status IS DISTINCT FROM NEW.status THEN
    UPDATE public.mkt_content_tasks
       SET status = 'not_started', updated_at = now()
     WHERE depends_on_task_id = NEW.id AND status = 'blocked';
  END IF;
  IF NEW.status = 'completed' AND NEW.completed_at IS NULL THEN
    NEW.completed_at := now();
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_tg_task_unblock"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_tg_task_unblock"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_tg_touch_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN NEW.updated_at := now(); RETURN NEW; END $function$;
REVOKE ALL ON FUNCTION public."mkt_tg_touch_updated_at"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.mkt_tg_version_approved()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE n int;
BEGIN
  IF NEW.approval_state <> 'approved'
     OR (TG_OP = 'UPDATE' AND OLD.approval_state = 'approved') THEN
    RETURN NULL;
  END IF;

  UPDATE public.mkt_content_versions
     SET approval_state = 'superseded', superseded_by = NEW.id
   WHERE id <> NEW.id
     AND version_type = NEW.version_type
     AND approval_state = 'approved'
     AND ((NEW.deliverable_id IS NOT NULL AND deliverable_id = NEW.deliverable_id)
       OR (NEW.deliverable_id IS NULL AND deliverable_id IS NULL
           AND content_item_id = NEW.content_item_id));

  UPDATE public.mkt_content_versions
     SET is_stale = true,
         stale_since = COALESCE(stale_since, now()),
         stale_reason = COALESCE(stale_reason,
           format('upstream %s was replaced by v%s', NEW.version_type, NEW.version_number))
   WHERE parent_version_id IN (
           SELECT id FROM public.mkt_content_versions
            WHERE version_type = NEW.version_type AND id <> NEW.id
              AND ((NEW.deliverable_id IS NOT NULL AND deliverable_id = NEW.deliverable_id)
                OR (NEW.deliverable_id IS NULL AND deliverable_id IS NULL
                    AND content_item_id = NEW.content_item_id)))
     AND approval_state = 'approved' AND NOT is_stale;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n > 0 THEN
    RAISE NOTICE '% downstream artifact(s) marked stale by % v%', n, NEW.version_type, NEW.version_number;
  END IF;

  RETURN NULL;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_tg_version_approved"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_tg_version_approved"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_tg_version_immutable()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF OLD.approval_state = 'approved' THEN
    IF NEW.payload IS DISTINCT FROM OLD.payload
       OR NEW.file_id IS DISTINCT FROM OLD.file_id
       OR NEW.version_type IS DISTINCT FROM OLD.version_type
       OR NEW.version_number IS DISTINCT FROM OLD.version_number
       OR NEW.content_item_id IS DISTINCT FROM OLD.content_item_id
       OR NEW.deliverable_id IS DISTINCT FROM OLD.deliverable_id THEN
      RAISE EXCEPTION
        'artifact % v% is approved and cannot be edited — create a new version instead',
        OLD.version_type, OLD.version_number USING ERRCODE='check_violation';
    END IF;
    IF NEW.approval_state NOT IN ('approved','superseded') THEN
      RAISE EXCEPTION
        'artifact % v% is approved — supersede it with a new version rather than reverting its state',
        OLD.version_type, OLD.version_number USING ERRCODE='check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_tg_version_immutable"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_tg_version_immutable"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_tg_version_no_delete()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF OLD.is_locked
     AND EXISTS (SELECT 1 FROM public.mkt_content_items i WHERE i.id = OLD.content_item_id) THEN
    RAISE EXCEPTION 'approved/published version % (%) cannot be deleted — supersede it instead',
      OLD.version_number, OLD.version_type USING ERRCODE='check_violation';
  END IF;
  RETURN OLD;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_tg_version_no_delete"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_tg_version_no_delete"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_tiktok_redownload_mark(p_post_ids uuid[])
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE n integer;
BEGIN
  UPDATE public.mkt_content_media
     SET redownload_attempts = redownload_attempts + 1, updated_at = now()
   WHERE content_post_id = ANY (coalesce(p_post_ids, '{}'::uuid[]))
     AND media_kind = 'video' AND download_status = 'failed';
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_tiktok_redownload_mark"(p_post_ids uuid[]) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_tiktok_redownload_mark"(p_post_ids uuid[]) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_tiktok_videos_missing(p_account uuid, p_limit integer DEFAULT 25, p_max_attempts integer DEFAULT 3)
 RETURNS TABLE(post_id uuid, external_id text, post_url text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT p.id, p.external_id, p.post_url
    FROM public.mkt_content_posts p
    JOIN public.mkt_content_media m
      ON m.content_post_id = p.id AND m.media_kind = 'video' AND m.download_status = 'failed'
   WHERE p.platform = 'tiktok'
     AND p.post_type = 'video'          -- a photo post has no file to fetch
     AND p.social_account_id = p_account
     AND p.availability = 'available'
     AND nullif(p.post_url, '') IS NOT NULL
     AND m.redownload_attempts < GREATEST(1, p_max_attempts)
     AND NOT EXISTS (SELECT 1 FROM public.mkt_content_media s
                      WHERE s.content_post_id = p.id AND s.media_kind = 'video' AND s.download_status = 'stored')
   ORDER BY m.redownload_attempts, p.published_at DESC NULLS LAST, p.id
   LIMIT GREATEST(0, p_limit);
$function$;
REVOKE ALL ON FUNCTION public."mkt_tiktok_videos_missing"(p_account uuid, p_limit integer, p_max_attempts integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_tiktok_videos_missing"(p_account uuid, p_limit integer, p_max_attempts integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_touch_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN NEW.updated_at := now(); RETURN NEW; END; $function$;
REVOKE ALL ON FUNCTION public."mkt_touch_updated_at"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.mkt_transcript_upsert(p_media uuid, p_post uuid, p_provider text, p_model text, p_language text, p_text text, p_segments jsonb, p_duration_ms integer, p_confidence numeric, p_cost numeric, p_status text, p_failure text, p_source_checksum text, p_raw jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_id uuid;
BEGIN
  INSERT INTO public.mkt_transcripts(content_media_id,content_post_id,provider,model,language,text,segments,duration_ms,confidence,cost_usd,status,failure_reason,source_checksum,raw)
  VALUES (p_media,p_post,p_provider,p_model,p_language,p_text,COALESCE(p_segments,'[]'::jsonb),p_duration_ms,p_confidence,COALESCE(p_cost,0),COALESCE(p_status,'done'),p_failure,p_source_checksum,p_raw)
  ON CONFLICT (content_media_id,model) DO UPDATE SET
    language=EXCLUDED.language, text=EXCLUDED.text, segments=EXCLUDED.segments, duration_ms=EXCLUDED.duration_ms,
    confidence=EXCLUDED.confidence, cost_usd=EXCLUDED.cost_usd, status=EXCLUDED.status, failure_reason=EXCLUDED.failure_reason,
    source_checksum=EXCLUDED.source_checksum, raw=EXCLUDED.raw, updated_at=now()
  RETURNING id INTO v_id;
  RETURN v_id;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_transcript_upsert"(p_media uuid, p_post uuid, p_provider text, p_model text, p_language text, p_text text, p_segments jsonb, p_duration_ms integer, p_confidence numeric, p_cost numeric, p_status text, p_failure text, p_source_checksum text, p_raw jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_transcript_upsert"(p_media uuid, p_post uuid, p_provider text, p_model text, p_language text, p_text text, p_segments jsonb, p_duration_ms integer, p_confidence numeric, p_cost numeric, p_status text, p_failure text, p_source_checksum text, p_raw jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_url_key(u text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT regexp_replace(split_part(COALESCE(u,''),'?',1),'^https?://[^/]+','');
$function$;
REVOKE ALL ON FUNCTION public."mkt_url_key"(u text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.mkt_v2_reconcile()
 RETURNS TABLE(check_name text, count bigint, detail text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT 'campaigns_total', count(*)::bigint, 'all campaigns preserved'
    FROM public.mkt_internal_campaigns
  UNION ALL SELECT 'content_total', count(*)::bigint, 'all content preserved'
    FROM public.mkt_content_items
  UNION ALL SELECT 'content_without_origin', count(*)::bigint,
                   'must be 0 after backfill'
    FROM public.mkt_content_items WHERE origin_kind IS NULL
  UNION ALL SELECT 'content_origin_mismatch', count(*)::bigint,
                   'campaign_id and origin_campaign_id disagree — mirror trigger failed'
    FROM public.mkt_content_items WHERE campaign_id IS DISTINCT FROM origin_campaign_id
  UNION ALL SELECT 'active_content_missing_context', count(*)::bigint,
                   'approved/scheduled/published content lacking required context'
    FROM public.mkt_content_items
   WHERE status IN ('approved','ready_to_publish','scheduled','published')
     AND array_length(public.mkt_content_missing_context(id), 1) > 0
  UNION ALL SELECT 'broken_publication_links', count(*)::bigint,
                   'publications whose content item is gone'
    FROM public.mkt_publications p
   WHERE p.content_item_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.mkt_content_items c WHERE c.id = p.content_item_id)
  UNION ALL SELECT 'broken_asset_links', count(*)::bigint,
                   'asset links pointing at a missing asset'
    FROM public.mkt_asset_links l
   WHERE NOT EXISTS (SELECT 1 FROM public.mkt_raw_assets a WHERE a.id = l.asset_id)
  UNION ALL SELECT 'broken_attribution_links', count(*)::bigint,
                   'attribution rows with no surviving marketing side'
    FROM public.mkt_lead_attributions a
   WHERE a.campaign_id IS NULL AND a.content_item_id IS NULL
     AND a.publication_id IS NULL AND a.paid_ad_id IS NULL
  UNION ALL SELECT 'duplicate_usage_links', count(*)::bigint,
                   'must be 0 — unique indexes should prevent this'
    FROM (SELECT content_item_id, usage_kind, campaign_id, program_id, initiative_id, publication_id
            FROM public.mkt_content_usage
           GROUP BY 1,2,3,4,5,6 HAVING count(*) > 1) d
  UNION ALL SELECT 'orphan_platform_campaigns', count(*)::bigint,
                   'platform campaigns whose parent is not paid'
    FROM public.mkt_platform_campaigns pc
    JOIN public.mkt_internal_campaigns c ON c.id = pc.campaign_id
   WHERE c.campaign_class IS DISTINCT FROM 'paid'
  UNION ALL SELECT 'campaigns_needing_classification', count(*)::bigint,
                   'legacy campaigns with no plan — expected, not an error'
    FROM public.mkt_internal_campaigns WHERE needs_classification
  UNION ALL SELECT 'content_needing_classification', count(*)::bigint,
                   'legacy content with no plan — expected, not an error'
    FROM public.mkt_content_items WHERE needs_classification
  UNION ALL SELECT 'invalid_plan_parents', count(*)::bigint,
                   'child plan of an equal-or-shorter parent'
    FROM public.mkt_plans c JOIN public.mkt_plans p ON p.id = c.parent_plan_id
   WHERE public.mkt_plan_rank(c.plan_type) > public.mkt_plan_rank(p.plan_type)
  UNION ALL SELECT 'goals_in_wrong_plan', count(*)::bigint,
                   'sub-goal whose parent belongs to another plan'
    FROM public.mkt_goals g JOIN public.mkt_goals p ON p.id = g.parent_goal_id
   WHERE g.plan_id <> p.plan_id;
$function$;
REVOKE ALL ON FUNCTION public."mkt_v2_reconcile"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_v2_reconcile"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_video_frames_finish(p_done uuid[], p_unread uuid[])
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_requeued integer := 0; v_max integer;
BEGIN
  UPDATE public.mkt_video_frames
     SET ocr_status = 'done', failure = NULL, updated_at = now()
   WHERE id = ANY (coalesce(p_done, '{}'::uuid[])) AND ocr_status = 'pending';

  UPDATE public.mkt_video_frames
     SET attempts = attempts + 1,
         ocr_status = CASE WHEN attempts + 1 >= 3 THEN 'failed' ELSE 'pending' END,
         failure = CASE WHEN attempts + 1 >= 3 THEN 'not read after 3 OCR attempts' ELSE failure END,
         updated_at = now()
   WHERE id = ANY (coalesce(p_unread, '{}'::uuid[])) AND ocr_status = 'pending';

  SELECT coalesce((SELECT (value)::int FROM public.mkt_settings WHERE key = 'max_attempts'), 5) INTO v_max;

  WITH touched AS (
    SELECT DISTINCT f.content_post_id AS post_id
      FROM public.mkt_video_frames f
     WHERE f.id = ANY (coalesce(p_done, '{}'::uuid[]) || coalesce(p_unread, '{}'::uuid[]))
  ), ready AS (
    SELECT t.post_id, cp.organization_id
      FROM touched t
      JOIN public.mkt_content_posts cp ON cp.id = t.post_id
      JOIN public.mkt_content_enrichment e ON e.content_post_id = cp.id
     WHERE NOT EXISTS (SELECT 1 FROM public.mkt_video_frames f
                        WHERE f.content_post_id = t.post_id AND f.ocr_status = 'pending')
       AND EXISTS (SELECT 1 FROM public.mkt_video_frames f
                    WHERE f.content_post_id = t.post_id AND f.ocr_status = 'done')
       AND cp.processing_status IN ('processed', 'partial', 'awaiting_intelligence')
       AND cp.availability = 'available'
       AND e.attribution_locked_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM public.mkt_collection_jobs j
                        WHERE j.kind = 'content_process' AND j.status IN ('queued', 'running')
                          AND j.params->>'content_post_id' = t.post_id::text)
  ), ins AS (
    INSERT INTO public.mkt_collection_jobs (kind, provider, social_account_id, params, priority, max_attempts, requested_by, fallback_of)
    SELECT 'content_process', 'internal', NULL,
           jsonb_build_object('content_post_id', r.post_id, 'organization_id', r.organization_id,
                              'from', 'video_frames_ocr', 'mode', 'narrow_only'),
           40, v_max, NULL, NULL
      FROM ready r
    RETURNING 1
  )
  SELECT count(*) INTO v_requeued FROM ins;
  RETURN v_requeued;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_video_frames_finish"(p_done uuid[], p_unread uuid[]) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_video_frames_finish"(p_done uuid[], p_unread uuid[]) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_video_frames_pending(p_limit integer DEFAULT 24)
 RETURNS TABLE(id uuid, content_post_id uuid)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT f.id, f.content_post_id
    FROM public.mkt_video_frames f
   WHERE f.ocr_status = 'pending' AND f.frame_ts_ms >= 0
     AND NOT EXISTS (SELECT 1 FROM public.claude_jobs j
                      WHERE j.kind = 'mkt_visual_ocr' AND j.status IN ('pending', 'running')
                        AND j.payload->'frame_ids' ? f.id::text)
   ORDER BY f.content_post_id, f.frame_ts_ms
   LIMIT GREATEST(0, p_limit);
$function$;
REVOKE ALL ON FUNCTION public."mkt_video_frames_pending"(p_limit integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_video_frames_pending"(p_limit integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_videos_needing_frames(p_limit integer DEFAULT 40)
 RETURNS TABLE(content_post_id uuid)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT DISTINCT m.content_post_id
    FROM public.mkt_content_media m
   WHERE m.media_kind = 'video' AND m.download_status = 'stored' AND m.stored_url IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.mkt_visual_text v
                      WHERE v.content_media_id = m.id AND v.source = 'frame')
     AND NOT EXISTS (SELECT 1 FROM public.mkt_video_frames f WHERE f.content_media_id = m.id)
     AND NOT EXISTS (SELECT 1 FROM public.mkt_collection_jobs j
                      WHERE j.kind = 'content_process' AND j.status IN ('queued', 'running')
                        AND j.params->>'content_post_id' = m.content_post_id::text)
   LIMIT GREATEST(0, p_limit);
$function$;
REVOKE ALL ON FUNCTION public."mkt_videos_needing_frames"(p_limit integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_videos_needing_frames"(p_limit integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_visual_text_upsert(p_media uuid, p_post uuid, p_source text, p_frame_ts_ms integer, p_model text, p_text text, p_structured jsonb, p_confidence numeric, p_cost numeric, p_status text, p_failure text, p_raw jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_id uuid;
BEGIN
  INSERT INTO public.mkt_visual_text(content_media_id,content_post_id,source,frame_ts_ms,model,text,structured,confidence,cost_usd,status,failure_reason,raw)
  VALUES (p_media,p_post,p_source,p_frame_ts_ms,p_model,p_text,COALESCE(p_structured,'{}'::jsonb),p_confidence,COALESCE(p_cost,0),COALESCE(p_status,'done'),p_failure,p_raw)
  ON CONFLICT (content_media_id,source,frame_ts_ms) DO UPDATE SET
    model=EXCLUDED.model, text=EXCLUDED.text, structured=EXCLUDED.structured, confidence=EXCLUDED.confidence,
    cost_usd=EXCLUDED.cost_usd, status=EXCLUDED.status, failure_reason=EXCLUDED.failure_reason, raw=EXCLUDED.raw
  RETURNING id INTO v_id;
  RETURN v_id;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_visual_text_upsert"(p_media uuid, p_post uuid, p_source text, p_frame_ts_ms integer, p_model text, p_text text, p_structured jsonb, p_confidence numeric, p_cost numeric, p_status text, p_failure text, p_raw jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_visual_text_upsert"(p_media uuid, p_post uuid, p_source text, p_frame_ts_ms integer, p_model text, p_text text, p_structured jsonb, p_confidence numeric, p_cost numeric, p_status text, p_failure text, p_raw jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.ml_clean_html(t text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT NULLIF(btrim(regexp_replace(
    replace(replace(replace(replace(replace(replace(replace(replace(
      regexp_replace(COALESCE(t,''), '<[^>]+>', ' ', 'g'),
      '&nbsp;',' '),'&amp;','&'),'&lt;','<'),'&gt;','>'),'&quot;','"'),'&#39;',''''),'&rsquo;',''''),'&ndash;','-'),
    '\s+', ' ', 'g')), '');
$function$;
REVOKE ALL ON FUNCTION public."ml_clean_html"(t text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.models_block_schema_shrink()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  jwt_role text;
  old_n int;
  new_n int;
BEGIN
  BEGIN
    jwt_role := nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'role';
  EXCEPTION WHEN OTHERS THEN
    jwt_role := NULL;
  END;
  IF jwt_role IS NULL OR jwt_role = 'service_role' THEN
    RETURN NEW;  -- trusted server-side writer
  END IF;

  -- Fingerprint 1: created_at rewrite = seed upsert. Applies to ALL models.
  IF NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'models_guard: refusing created_at rewrite on model "%" from a browser session — this is the seed-upsert fingerprint (stale bundle re-seeding). Reload the app to get the current version.',
      NEW.name
      USING ERRCODE = 'P0001';
  END IF;

  IF COALESCE(NEW.is_system, false) THEN
    -- Fingerprint 2: field-count shrink on a system model.
    SELECT count(*) INTO old_n
    FROM jsonb_array_elements(COALESCE(OLD.schema, '{}'::jsonb)->'sections') s,
         jsonb_array_elements(COALESCE(s->'fields', '[]'::jsonb)) f;
    SELECT count(*) INTO new_n
    FROM jsonb_array_elements(COALESCE(NEW.schema, '{}'::jsonb)->'sections') s,
         jsonb_array_elements(COALESCE(s->'fields', '[]'::jsonb)) f;
    IF new_n < old_n THEN
      RAISE EXCEPTION 'models_guard: refusing schema shrink on system model "%" (% -> % fields) from a browser session. Schema changes to system models go through migrations (service role).',
        NEW.name, old_n, new_n
        USING ERRCODE = 'P0001';
    END IF;

    -- Fingerprint 3 (2026-09-20): OPTION-count shrink on a system model. Total
    -- dropdown/multiselect options across every field. Catches the re-seed that
    -- kept the field and emptied its option list.
    SELECT count(*) INTO old_n
    FROM jsonb_array_elements(COALESCE(OLD.schema, '{}'::jsonb)->'sections') s,
         jsonb_array_elements(COALESCE(s->'fields', '[]'::jsonb)) f,
         jsonb_array_elements(COALESCE(f->'options', '[]'::jsonb)) o;
    SELECT count(*) INTO new_n
    FROM jsonb_array_elements(COALESCE(NEW.schema, '{}'::jsonb)->'sections') s,
         jsonb_array_elements(COALESCE(s->'fields', '[]'::jsonb)) f,
         jsonb_array_elements(COALESCE(f->'options', '[]'::jsonb)) o;
    IF new_n < old_n THEN
      RAISE EXCEPTION 'models_guard: refusing OPTION shrink on system model "%" (% -> % options) from a browser session. Removing a dropdown option on a system model goes through a migration (service role).',
        NEW.name, old_n, new_n
        USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."models_block_schema_shrink"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."models_block_schema_shrink"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.models_view_sync_trigger()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM public.drop_model_view(OLD.name);
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.name IS DISTINCT FROM NEW.name THEN
    PERFORM public.drop_model_view(OLD.name);
  END IF;
  PERFORM public.regenerate_model_view(NEW.id);
  RETURN NEW;
EXCEPTION WHEN others THEN
  BEGIN
    INSERT INTO public.model_view_sync_failures (model_id, model_name, tg_op, sqlstate, message)
    VALUES (
      COALESCE(NEW.id, OLD.id),
      COALESCE(NEW.name, OLD.name),
      TG_OP,
      SQLSTATE,
      SQLERRM
    );
  EXCEPTION WHEN others THEN
    NULL;
  END;
  RAISE WARNING '[models_view_sync] % on model %: %', TG_OP, COALESCE(NEW.id, OLD.id), SQLERRM;
  RETURN COALESCE(NEW, OLD);
END;
$function$;
REVOKE ALL ON FUNCTION public."models_view_sync_trigger"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."models_view_sync_trigger"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_ad_sets_touch()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN NEW.updated_at := now(); RETURN NEW; END; $function$;
REVOKE ALL ON FUNCTION public."mos_ad_sets_touch"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.mos_assert_ledger_conformance()
 RETURNS integer
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_n int;
BEGIN
  SELECT count(*) INTO v_n
    FROM public.mos_task_reservations r
    JOIN public.workflow_role_tasks t ON t.id = r.consumed_task_id
   WHERE r.status = 'consumed' AND t.status = 'open' AND t.assignee_user_id IS NULL;
  RETURN v_n;
END $function$;
REVOKE ALL ON FUNCTION public."mos_assert_ledger_conformance"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_assert_ledger_conformance"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_caller_is_trusted_service()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_claims text;
BEGIN
  v_claims := NULLIF(current_setting('request.jwt.claims', true), '');
  -- No PostgREST request context at all → a direct connection: the Fly worker,
  -- a cron tick, or a migration. Those are trusted.
  IF v_claims IS NULL THEN RETURN true; END IF;
  RETURN (v_claims::jsonb ->> 'role') = 'service_role';
EXCEPTION WHEN invalid_text_representation OR invalid_parameter_value THEN
  -- Claims that are not parseable JSON. Fail CLOSED: an unreadable caller is
  -- not a trusted one.
  RAISE WARNING 'MOS:UNPARSEABLE_JWT_CLAIMS — treating caller as untrusted';
  RETURN false;
END $function$;
REVOKE ALL ON FUNCTION public."mos_caller_is_trusted_service"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.mos_campaign_execution_for(p_campaign_id uuid, p_platform text)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT COALESCE(
    (SELECT x.id FROM public.mos_campaign_executions x
      WHERE p_campaign_id IS NOT NULL AND x.campaign_id = p_campaign_id
        AND x.platform = p_platform AND COALESCE(x.label, '') = '' AND x.archived_at IS NULL
      ORDER BY x.created_at LIMIT 1),
    (SELECT min(x.id::text)::uuid FROM public.mos_campaign_executions x
      WHERE p_campaign_id IS NOT NULL AND x.campaign_id = p_campaign_id
        AND x.platform = p_platform AND x.archived_at IS NULL
     HAVING count(*) = 1));
$function$;
REVOKE ALL ON FUNCTION public."mos_campaign_execution_for"(p_campaign_id uuid, p_platform text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_campaign_execution_for"(p_campaign_id uuid, p_platform text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_campaign_outcomes(p_campaign_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
WITH cfg AS (
  SELECT
    COALESCE(
      (SELECT (value->>'window_days')::int
         FROM public.mos_settings WHERE key = 'attribution'), 90)      AS window_days,
    COALESCE(
      (SELECT (value->>'exclude_cancelled')::boolean
         FROM public.mos_settings WHERE key = 'attribution'), true)    AS exclude_cancelled
),
attributed AS (
  -- Effective FIRST-touch rows for this campaign: linked to the campaign
  -- directly, to one of its executions, or to an ad of one of its executions.
  SELECT a.client_record_id, a.occurred_at
  FROM public.client_attributions_effective a
  WHERE a.touch_type = 'first'
    AND (
      a.campaign_id = p_campaign_id
      OR a.execution_id IN (
        SELECT e.id FROM public.mos_campaign_executions e
        WHERE e.campaign_id = p_campaign_id)
      OR a.ad_id IN (
        SELECT ad.id FROM public.mos_execution_ads ad
        JOIN public.mos_campaign_executions e ON e.id = ad.execution_id
        WHERE e.campaign_id = p_campaign_id)
    )
),
-- Unique attributed clients; the CRM link is data->>'client_id' = records.id::text.
clients AS (
  SELECT DISTINCT client_record_id FROM attributed
),
appt AS (
  SELECT DISTINCT r.id
  FROM public.unified_records r
  JOIN attributed a ON a.client_record_id::text = r.data->>'client_id'
  CROSS JOIN cfg
  WHERE r.model_id = 'b032a675-6237-4436-9783-a1a253855f74'::uuid
    AND public.try_timestamptz(r.data->>'appointment_date')
          BETWEEN a.occurred_at
              AND a.occurred_at + make_interval(days => cfg.window_days)
    -- Appointments honor exclude_cancelled (see header note).
    AND (NOT cfg.exclude_cancelled
         OR r.data->>'appointment_status' NOT IN ('cancelled','no_show'))
),
vis AS (
  SELECT DISTINCT r.id
  FROM public.unified_records r
  JOIN attributed a ON a.client_record_id::text = r.data->>'client_id'
  CROSS JOIN cfg
  WHERE r.model_id = '372ed642-3753-40b4-9dd7-e8390f91b1f8'::uuid
    AND public.try_timestamptz(r.data->>'scheduled_datetime')
          BETWEEN a.occurred_at
              AND a.occurred_at + make_interval(days => cfg.window_days)
),
res AS (
  SELECT DISTINCT r.id, public.try_numeric(r.data->>'reservation_amount') AS amount
  FROM public.unified_records r
  JOIN attributed a ON a.client_record_id::text = r.data->>'client_id'
  CROSS JOIN cfg
  WHERE r.model_id = '5a1e0ffe-0000-4000-8000-000000000002'::uuid
    AND public.try_timestamptz(r.data->>'reservation_date')
          BETWEEN a.occurred_at
              AND a.occurred_at + make_interval(days => cfg.window_days)
)
SELECT jsonb_build_object(
  'attributed_clients', (SELECT count(*) FROM clients),   -- unique clients
  'appointments',       (SELECT count(*) FROM appt),      -- event count
  'visits',             (SELECT count(*) FROM vis),       -- event count (no status on the model)
  'reservations',       (SELECT count(*) FROM res),       -- unique events
  'reservation_value',  (SELECT COALESCE(sum(amount), 0) FROM res),
  'window_days',        (SELECT window_days FROM cfg),
  'touch',              'first',
  'computed_at',        now()
);
$function$;
REVOKE ALL ON FUNCTION public."mos_campaign_outcomes"(p_campaign_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_campaign_outcomes"(p_campaign_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_campaign_plan_commit(p_plan_id uuid, p_reservations jsonb, p_expected_hash text, p_materialise jsonb, p_actor uuid, p_batch_mode boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_plan     public.mos_campaign_plans%ROWTYPE;
  v_hash     text;
  v_cells    jsonb;
  v_campaign uuid;
  v_kind     text;
  v_rs       date;
  v_re       date;
  v_exec_map jsonb := '{}'::jsonb;
  v_item_map jsonb := '{}'::jsonb;
  v_batch_map jsonb := '{}'::jsonb;
  v_cycle_map jsonb := '{}'::jsonb;
  e          jsonb;
  it         jsonb;
  pl         jsonb;
  v_id       uuid;
  v_ct       uuid;
  v_ver      uuid;
  v_n_items  int := 0;
  v_n_res    int := 0;
  v_n_kept   int := 0;
  v_n_batch  int := 0;
  v_n_pub    int := 0;
  v_n_slot   int := 0;
  v_n_cycle  int := 0;
  v_row_map   jsonb := '{}'::jsonb;
  v_pair_map  jsonb := '{}'::jsonb;
  v_pl        jsonb;
  v_row_id    uuid;
  v_cycle_id  uuid;
  v_res_cid   uuid;
  v_pub_id    uuid;
  v_pair_uuid uuid;
  v_pair_key  text;
  v_variant   text;
  v_n_rows    int := 0;
  v_n_rel     int := 0;
  v_carry_idx int[] := '{}';
  v_carry_ids uuid[] := '{}';
  v_kept_idx  int[]  := '{}';
  v_moved_ids uuid[] := '{}';
  v_idx       int;
  c           record;
  v_retire    jsonb := '{}'::jsonb;
  v_subj_key  text;
  v_live      public.mos_task_reservations%ROWTYPE;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.wassell_mos_can('approve_plan') THEN
    RAISE EXCEPTION 'MOS:NOT_ALLOWED' USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- (a) the lock, first
  PERFORM public.mos_ledger_lock();

  SELECT * INTO v_plan FROM public.mos_campaign_plans WHERE id = p_plan_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'MOS:PLAN_NOT_FOUND %', p_plan_id USING ERRCODE = 'no_data_found';
  END IF;
  IF v_plan.status = 'approved' THEN
    RETURN jsonb_build_object(
      'already', true, 'plan_id', p_plan_id,
      'items',        (SELECT count(*) FROM public.mos_content_plan      WHERE plan_id = p_plan_id),
      'reservations', (SELECT count(*) FROM public.mos_task_reservations WHERE plan_id = p_plan_id),
      'batches',      (SELECT count(*) FROM public.mos_publish_batches   WHERE plan_id = p_plan_id),
      'publications', (SELECT count(*) FROM public.mos_publications p
                        JOIN public.mos_publish_batches b ON b.id = p.batch_id WHERE b.plan_id = p_plan_id),
      'slots',        (SELECT count(*) FROM public.mos_creative_slots    WHERE plan_id = p_plan_id),
      'cycles',       (SELECT count(*) FROM public.mos_refresh_cycles    WHERE plan_id = p_plan_id),
      'rows',         (SELECT count(*) FROM public.mos_content_rows      WHERE plan_id = p_plan_id));
  END IF;
  IF v_plan.status <> 'proposed' THEN
    RAISE EXCEPTION 'MOS:PLAN_NOT_PROPOSED %', v_plan.status USING ERRCODE = 'invalid_parameter_value';
  END IF;

  -- (b) the hash gate
  v_hash := public.mos_workload_snapshot_hash();
  IF p_expected_hash IS NOT NULL AND p_expected_hash <> v_hash THEN
    RAISE EXCEPTION 'plan_changed'
      USING ERRCODE = 'WS409',
            DETAIL  = jsonb_build_object('expected', p_expected_hash, 'actual', v_hash)::text,
            HINT    = 'the workload moved since the preview — re-plan';
  END IF;

  -- (c0) the campaign this plan belongs to (NULL = a fresh campaign, D10)
  v_campaign := COALESCE(NULLIF(p_materialise ->> 'campaign_id', '')::uuid, v_plan.campaign_id);
  v_kind     := COALESCE(p_materialise ->> 'kind', 'organic');
  v_rs       := NULLIF(p_materialise ->> 'range_start', '')::date;
  v_re       := NULLIF(p_materialise ->> 'range_end', '')::date;

  -- (c1) the carry set: payload entries whose subject already holds a LIVE booking
  SELECT COALESCE(array_agg(x.idx), '{}'), COALESCE(array_agg(x.reservation_id), '{}'),
         COALESCE(array_agg(x.idx) FILTER (WHERE x.res_status = 'consumed'), '{}'),
         COALESCE(array_agg(x.reservation_id) FILTER (WHERE x.res_status <> 'consumed'), '{}')
    INTO v_carry_idx, v_carry_ids, v_kept_idx, v_moved_ids
    FROM public.mos_plan_resolve_carry(v_campaign, p_plan_id, p_reservations, p_materialise) x;

  IF NOT p_batch_mode THEN
    -- Phase 1: retire the replaced plans (carried rows and started work untouched)
    v_retire := public.mos_retire_superseded(v_campaign, p_plan_id, p_plan_id, v_carry_ids);
    -- Phase 2: ONE guard — everything the plan books at its NEW dates (a re-dated
    -- carried entry included, its OLD ledger rows ignored) minus the entries
    -- that keep their dates (consumed: already counted through their task)
    v_cells := public.mos_capacity_check(
                 public.mos_plan_proposed_minus(p_reservations, v_kept_idx), '[]'::jsonb, v_moved_ids);
    IF jsonb_array_length(v_cells) > 0 THEN
      RAISE EXCEPTION 'capacity_conflict'
        USING ERRCODE = 'WS409', DETAIL = v_cells::text, HINT = 'the plan would overbook these cells';
    END IF;
  END IF;

  -- (d) materialise ------------------------------------------------------
  FOR e IN SELECT * FROM jsonb_array_elements(COALESCE(p_materialise -> 'executions', '[]'::jsonb)) LOOP
    v_id := NULLIF(e ->> 'execution_id', '')::uuid;
    IF v_id IS NULL AND v_campaign IS NOT NULL THEN
      v_id := public.mos_campaign_execution_for(v_campaign, e ->> 'platform');
    END IF;
    IF v_id IS NULL THEN
      INSERT INTO public.mos_campaign_executions
        (campaign_id, platform, status, starts_on, ends_on, source, refresh_policy, publishing_rules)
      VALUES (v_campaign, e ->> 'platform', 'draft', v_rs, v_re, 'manual',
              CASE WHEN e -> 'refresh_policy'   = 'null'::jsonb THEN NULL ELSE e -> 'refresh_policy'   END,
              CASE WHEN e -> 'publishing_rules' = 'null'::jsonb THEN NULL ELSE e -> 'publishing_rules' END)
      RETURNING id INTO v_id;
    ELSE
      UPDATE public.mos_campaign_executions
         SET starts_on        = COALESCE(starts_on, v_rs),
             ends_on          = COALESCE(ends_on, v_re),
             refresh_policy   = COALESCE(CASE WHEN e -> 'refresh_policy'   = 'null'::jsonb THEN NULL ELSE e -> 'refresh_policy'   END, refresh_policy),
             publishing_rules = COALESCE(CASE WHEN e -> 'publishing_rules' = 'null'::jsonb THEN NULL ELSE e -> 'publishing_rules' END, publishing_rules)
       WHERE id = v_id;
    END IF;
    v_exec_map := v_exec_map || jsonb_build_object(e ->> 'key', v_id::text);
  END LOOP;

  FOR e IN SELECT * FROM jsonb_array_elements(COALESCE(p_materialise -> 'rows', '[]'::jsonb)) LOOP
    CONTINUE WHEN NULLIF(e ->> 'row_key', '') IS NULL;
    v_ver := NULL;
    SELECT (SELECT wv.id FROM public.workflow_versions wv WHERE wv.workflow_id = ct.workflow_id ORDER BY wv.version_no DESC LIMIT 1)
      INTO v_ver
      FROM public.mos_content_types ct
     WHERE ct.archived_at IS NULL
       AND ct.key = (SELECT it2.value ->> 'content_type_key'
                       FROM jsonb_array_elements(COALESCE(p_materialise -> 'items', '[]'::jsonb)) it2
                      WHERE it2.value ->> 'row_key' = e ->> 'row_key'
                      ORDER BY COALESCE((it2.value ->> 'row_order')::int, 0) LIMIT 1);
    SELECT id INTO v_id FROM public.mos_content_rows WHERE row_key = e ->> 'row_key';
    IF v_id IS NULL THEN
      INSERT INTO public.mos_content_rows (campaign_id, project_id, plan_id, kind, batch_day, workflow_version_id, row_key)
      VALUES (v_campaign, NULLIF(e ->> 'project_id', '')::uuid, p_plan_id,
              COALESCE(NULLIF(e ->> 'kind', ''), 'organic_row'), NULLIF(e ->> 'batch_day', '')::date, v_ver, e ->> 'row_key')
      RETURNING id INTO v_id;
      v_n_rows := v_n_rows + 1;
    ELSE
      UPDATE public.mos_content_rows
         SET campaign_id = COALESCE(v_campaign, campaign_id), plan_id = p_plan_id,
             project_id = NULLIF(e ->> 'project_id', '')::uuid,
             kind = COALESCE(NULLIF(e ->> 'kind', ''), kind),
             batch_day = COALESCE(NULLIF(e ->> 'batch_day', '')::date, batch_day),
             workflow_version_id = COALESCE(v_ver, workflow_version_id), updated_at = now()
       WHERE id = v_id;
    END IF;
    v_row_map := v_row_map || jsonb_build_object(e ->> 'row_key', v_id::text);
  END LOOP;

  FOR e IN SELECT * FROM jsonb_array_elements(COALESCE(p_materialise -> 'batches', '[]'::jsonb)) LOOP
    SELECT id INTO v_id FROM public.mos_publish_batches WHERE plan_id = p_plan_id AND batch_key = e ->> 'key';
    IF v_id IS NULL THEN
      INSERT INTO public.mos_publish_batches (plan_id, campaign_id, execution_id, platform, day, sequence, batch_key, status)
      VALUES (p_plan_id, v_campaign, NULLIF(v_exec_map ->> (e ->> 'execution_key'), '')::uuid,
              e ->> 'platform', (e ->> 'day')::date, COALESCE((e ->> 'sequence')::int, 1), e ->> 'key', 'planned')
      RETURNING id INTO v_id;
      v_n_batch := v_n_batch + 1;
    END IF;
    v_batch_map := v_batch_map || jsonb_build_object(e ->> 'key', v_id::text);
  END LOOP;

  FOR e IN SELECT * FROM jsonb_array_elements(COALESCE(p_materialise -> 'cycles', '[]'::jsonb)) LOOP
    v_id := NULLIF(v_exec_map ->> (e ->> 'execution_key'), '')::uuid;
    IF v_id IS NULL THEN CONTINUE; END IF;
    INSERT INTO public.mos_refresh_cycles
      (execution_id, plan_id, round, refresh_on, ready_by, production_start_on, decision_due_on, status, decision)
    VALUES (v_id, p_plan_id, (e ->> 'round')::int,
            NULLIF(e ->> 'refresh_on','')::date, NULLIF(e ->> 'ready_by','')::date,
            NULLIF(e ->> 'production_start_on','')::date, NULLIF(e ->> 'decision_due_on','')::date,
            'scheduled',
            jsonb_build_object('produced', COALESCE((e ->> 'produced')::int, 0), 'banked_spare_slot_id', e ->> 'banked_spare_slot_id'))
    ON CONFLICT (execution_id, round) DO UPDATE
      SET plan_id = EXCLUDED.plan_id, refresh_on = EXCLUDED.refresh_on, ready_by = EXCLUDED.ready_by,
          production_start_on = EXCLUDED.production_start_on, decision_due_on = EXCLUDED.decision_due_on
    RETURNING id INTO v_id;
    v_n_cycle := v_n_cycle + 1;
    v_cycle_map := v_cycle_map || jsonb_build_object((e ->> 'execution_key') || '#' || (e ->> 'round'), v_id::text);
    IF NULLIF(e ->> 'banked_spare_slot_id', '') IS NOT NULL THEN
      UPDATE public.mos_creative_slots SET bank_reserved_for_cycle_id = v_id
       WHERE id = (e ->> 'banked_spare_slot_id')::uuid AND status = 'ready' AND kind IN ('fifth','spare')
         AND bank_reserved_for_cycle_id IS NULL;
    END IF;
  END LOOP;

  FOR it IN SELECT * FROM jsonb_array_elements(COALESCE(p_materialise -> 'items', '[]'::jsonb)) LOOP
    v_id := NULL;
    -- A creative the CAMPAIGN already materialised (this plan, a replaced plan,
    -- or a shell the sweep created for a refresh cycle) is REUSED — a re-plan
    -- re-dates the record it already has, it never duplicates it (D3).
    SELECT cp.content_id INTO v_id
      FROM public.mos_content_plan cp LEFT JOIN public.mos_campaign_plans p ON p.id = cp.plan_id
     WHERE cp.content_key = it ->> 'key'
       AND (cp.plan_id = p_plan_id OR (v_campaign IS NOT NULL AND p.campaign_id = v_campaign))
     LIMIT 1;
    IF v_id IS NULL AND it -> 'slot' IS NOT NULL AND it -> 'slot' <> 'null'::jsonb THEN
      SELECT sl.content_id INTO v_id FROM public.mos_creative_slots sl
       WHERE sl.content_key = it ->> 'key' AND sl.content_id IS NOT NULL
         AND sl.execution_id = NULLIF(v_exec_map ->> (it -> 'slot' ->> 'execution_key'), '')::uuid
       LIMIT 1;
    END IF;

    IF v_id IS NULL THEN
      IF it -> 'slot' IS NOT NULL AND it -> 'slot' <> 'null'::jsonb
         AND COALESCE((it -> 'slot' ->> 'cycle_round')::int, 0) > 0 THEN
        v_id := NULL;   -- deferred shell: the sweep creates it at production_start_on
      ELSE
        SELECT ct.id, (SELECT wv.id FROM public.workflow_versions wv WHERE wv.workflow_id = ct.workflow_id ORDER BY wv.version_no DESC LIMIT 1)
          INTO v_ct, v_ver
          FROM public.mos_content_types ct WHERE ct.key = it ->> 'content_type_key' AND ct.archived_at IS NULL;
        IF v_ct IS NULL THEN
          RAISE EXCEPTION 'MOS:UNKNOWN_CONTENT_TYPE %', it ->> 'content_type_key' USING ERRCODE = 'invalid_parameter_value';
        END IF;
        INSERT INTO public.mos_content
          (content_type_id, workflow_id, workflow_version_id, title, project_id, project_ids,
           campaign_id, purpose, target_publish_at, created_by_user_id, organic_platforms, row_id, row_order)
        SELECT v_ct, ct.workflow_id, v_ver, it ->> 'title',
               NULLIF(it ->> 'project_id', '')::uuid,
               CASE WHEN NULLIF(it ->> 'project_id', '') IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(it ->> 'project_id') END,
               v_campaign,
               CASE WHEN v_kind = 'paid' THEN 'paid' ELSE 'organic' END,
               NULLIF(it ->> 'need_at', '')::timestamptz, p_actor,
               CASE WHEN v_kind = 'paid' THEN '{}'::text[]
                    ELSE COALESCE((SELECT array_agg(DISTINCT pp ->> 'platform')
                                     FROM jsonb_array_elements(COALESCE(it -> 'placements','[]'::jsonb)) pp), '{}'::text[]) END,
               NULLIF(v_row_map ->> COALESCE(it ->> 'row_key', ''), '')::uuid,
               NULLIF(it ->> 'row_order', '')::int
          FROM public.mos_content_types ct WHERE ct.id = v_ct
        RETURNING id INTO v_id;
        v_n_items := v_n_items + 1;
      END IF;
    END IF;

    IF v_id IS NOT NULL THEN
      IF NULLIF(it ->> 'row_key', '') IS NOT NULL THEN
        UPDATE public.mos_content
           SET row_id = NULLIF(v_row_map ->> (it ->> 'row_key'), '')::uuid,
               row_order = NULLIF(it ->> 'row_order', '')::int, updated_at = now()
         WHERE id = v_id
           AND (row_id IS DISTINCT FROM NULLIF(v_row_map ->> (it ->> 'row_key'), '')::uuid
             OR row_order IS DISTINCT FROM NULLIF(it ->> 'row_order', '')::int);
      END IF;
      -- a reused paid creative follows the new plan's need/activation
      IF v_kind = 'paid' THEN
        UPDATE public.mos_content SET target_publish_at = NULLIF(it ->> 'need_at', '')::timestamptz, updated_at = now()
         WHERE id = v_id AND NULLIF(it ->> 'need_at', '') IS NOT NULL
           AND target_publish_at IS DISTINCT FROM NULLIF(it ->> 'need_at', '')::timestamptz;
      END IF;

      INSERT INTO public.mos_content_plan
        (content_id, plan_id, campaign_id, need_at, required_ready_at, production_start, priority, stage_deadlines, stage_assignees, status, content_key)
      VALUES (v_id, p_plan_id, v_campaign,
              NULLIF(it ->> 'need_at', '')::timestamptz, NULLIF(it ->> 'required_ready_at', '')::date,
              NULLIF(it ->> 'production_start', '')::date, COALESCE((it ->> 'priority')::int, 1000),
              COALESCE(it -> 'stage_deadlines', '{}'::jsonb), COALESCE(it -> 'stage_assignees', '{}'::jsonb),
              'planned', it ->> 'key')
      ON CONFLICT (content_id) DO UPDATE
        SET plan_id = EXCLUDED.plan_id, campaign_id = EXCLUDED.campaign_id,
            need_at = EXCLUDED.need_at, required_ready_at = EXCLUDED.required_ready_at,
            production_start = EXCLUDED.production_start, priority = EXCLUDED.priority,
            stage_deadlines = EXCLUDED.stage_deadlines, stage_assignees = EXCLUDED.stage_assignees,
            content_key = EXCLUDED.content_key,
            status = CASE WHEN mos_content_plan.status IN ('planned','at_risk','late') THEN 'planned' ELSE mos_content_plan.status END;

      IF v_kind <> 'paid' THEN
        SELECT count(*) INTO v_n_rel
          FROM jsonb_array_elements(COALESCE(p_materialise -> 'releases', '[]'::jsonb)) x
         WHERE x.value ->> 'item_key' = it ->> 'key' AND COALESCE(x.value ->> 'kind', 'organic') <> 'ad';
        IF v_n_rel = 0 THEN
          FOR pl IN SELECT * FROM jsonb_array_elements(COALESCE(it -> 'placements', '[]'::jsonb)) LOOP
            INSERT INTO public.mos_publications
              (content_id, platform, status, planned_at, execution_id, batch_id, grid_row, grid_col, campaign_id, scheduled_timezone)
            VALUES (v_id, pl ->> 'platform', 'planned', NULLIF(pl ->> 'planned_at', '')::timestamptz,
                    NULLIF(v_exec_map ->> (pl ->> 'execution_key'), '')::uuid,
                    NULLIF(v_batch_map ->> (pl ->> 'batch_key'), '')::uuid,
                    NULLIF(pl ->> 'grid_row', '')::int, NULLIF(pl ->> 'grid_col', '')::int, v_campaign, 'Asia/Riyadh')
            ON CONFLICT (content_id, platform, account_id, COALESCE(placement_variant, '')) DO NOTHING;
            IF FOUND THEN v_n_pub := v_n_pub + 1; END IF;
          END LOOP;
        ELSE
          FOR pl IN
            SELECT x.value FROM jsonb_array_elements(COALESCE(p_materialise -> 'releases', '[]'::jsonb)) x
             WHERE x.value ->> 'item_key' = it ->> 'key' AND COALESCE(x.value ->> 'kind', 'organic') <> 'ad'
             ORDER BY ((x.value ->> 'placement_variant') IS NOT DISTINCT FROM 'story'), x.value ->> 'key'
          LOOP
            v_variant  := NULLIF(pl ->> 'placement_variant', '');
            v_pair_key := NULLIF(pl ->> 'pair_id', '');
            v_pub_id   := NULL;
            SELECT pb.id INTO v_pub_id FROM public.mos_publications pb
             WHERE pb.content_id = v_id AND pb.platform = pl ->> 'platform'
               AND COALESCE(pb.placement_variant, '') = COALESCE(v_variant, '');
            IF v_pub_id IS NOT NULL THEN
              SELECT COALESCE(pb.pair_id, pb.id) INTO v_pair_uuid FROM public.mos_publications pb WHERE pb.id = v_pub_id;
              IF v_pair_key IS NOT NULL THEN
                v_pair_map := v_pair_map || jsonb_build_object(v_pair_key, v_pair_uuid::text);
                UPDATE public.mos_publications
                   SET pair_id = COALESCE(pair_id, v_pair_uuid), placement_variant = COALESCE(placement_variant, v_variant), updated_at = now()
                 WHERE id = v_pub_id AND (pair_id IS NULL OR placement_variant IS NULL);
              END IF;
              -- a re-plan moves the moment of an unpublished release
              UPDATE public.mos_publications SET planned_at = NULLIF(pl ->> 'planned_at', '')::timestamptz, updated_at = now()
               WHERE id = v_pub_id AND status = 'planned' AND NULLIF(pl ->> 'planned_at', '') IS NOT NULL
                 AND planned_at IS DISTINCT FROM NULLIF(pl ->> 'planned_at', '')::timestamptz;
            ELSE
              v_pub_id := gen_random_uuid();
              IF v_pair_key IS NULL THEN
                v_pair_uuid := NULL;
              ELSE
                v_pair_uuid := NULLIF(v_pair_map ->> v_pair_key, '')::uuid;
                IF v_pair_uuid IS NULL THEN
                  v_pair_uuid := v_pub_id;
                  v_pair_map  := v_pair_map || jsonb_build_object(v_pair_key, v_pub_id::text);
                END IF;
              END IF;
              v_pl := NULL;
              SELECT p2.value INTO v_pl FROM jsonb_array_elements(COALESCE(it -> 'placements', '[]'::jsonb)) p2
               WHERE p2.value ->> 'platform' = pl ->> 'platform'
                 AND (p2.value ->> 'day') IS NOT DISTINCT FROM (pl ->> 'day') LIMIT 1;
              v_pl := COALESCE(v_pl, '{}'::jsonb);
              INSERT INTO public.mos_publications
                (id, content_id, platform, account_id, status, planned_at, execution_id, batch_id, grid_row, grid_col,
                 campaign_id, scheduled_timezone, placement_variant, pair_id)
              VALUES (v_pub_id, v_id, pl ->> 'platform', NULLIF(pl ->> 'account_id', '')::uuid, 'planned',
                      NULLIF(pl ->> 'planned_at', '')::timestamptz,
                      NULLIF(v_exec_map ->> (pl ->> 'execution_key'), '')::uuid,
                      NULLIF(v_batch_map ->> (v_pl ->> 'batch_key'), '')::uuid,
                      NULLIF(v_pl ->> 'grid_row', '')::int, NULLIF(v_pl ->> 'grid_col', '')::int,
                      v_campaign, 'Asia/Riyadh', v_variant, v_pair_uuid)
              ON CONFLICT (content_id, platform, account_id, COALESCE(placement_variant, '')) DO NOTHING;
              IF FOUND THEN
                v_n_pub := v_n_pub + 1;
              ELSE
                SELECT pb.id, COALESCE(pb.pair_id, pb.id) INTO v_pub_id, v_pair_uuid FROM public.mos_publications pb
                 WHERE pb.content_id = v_id AND pb.platform = pl ->> 'platform'
                   AND COALESCE(pb.placement_variant, '') = COALESCE(v_variant, '');
                IF v_pair_key IS NOT NULL AND v_pub_id IS NOT NULL THEN
                  v_pair_map := v_pair_map || jsonb_build_object(v_pair_key, v_pair_uuid::text);
                END IF;
              END IF;
            END IF;
          END LOOP;
        END IF;
      END IF;
    END IF;

    v_item_map := v_item_map || jsonb_build_object(it ->> 'key', COALESCE(v_id::text, ''));

    IF it -> 'slot' IS NOT NULL AND it -> 'slot' <> 'null'::jsonb THEN
      INSERT INTO public.mos_creative_slots
        (execution_id, cycle_id, plan_id, slot_index, kind, status, content_id, content_key, activate_on)
      SELECT NULLIF(v_exec_map ->> (it -> 'slot' ->> 'execution_key'), '')::uuid,
             NULLIF(v_cycle_map ->> ((it -> 'slot' ->> 'execution_key') || '#' || (it -> 'slot' ->> 'cycle_round')), '')::uuid,
             p_plan_id, COALESCE((it -> 'slot' ->> 'slot_index')::int, 0), COALESCE(it -> 'slot' ->> 'kind', 'initial'),
             'reserved', v_id, it ->> 'key',
             (SELECT refresh_on FROM public.mos_refresh_cycles
               WHERE id = NULLIF(v_cycle_map ->> ((it -> 'slot' ->> 'execution_key') || '#' || (it -> 'slot' ->> 'cycle_round')), '')::uuid)
      WHERE NULLIF(v_exec_map ->> (it -> 'slot' ->> 'execution_key'), '') IS NOT NULL
      ON CONFLICT (cycle_id, slot_index) WHERE cycle_id IS NOT NULL DO UPDATE
        SET plan_id = EXCLUDED.plan_id,
            activate_on = COALESCE(EXCLUDED.activate_on, mos_creative_slots.activate_on),
            content_id = COALESCE(mos_creative_slots.content_id, EXCLUDED.content_id);
      IF FOUND THEN v_n_slot := v_n_slot + 1; END IF;
    END IF;
  END LOOP;

  -- rule 4: reservations — carried entries are re-pointed (bound → new dates,
  -- consumed → dates kept); everything else is inserted; the live-set unique
  -- index is the backstop, a within-plan duplicate is refused by name.
  v_idx := -1;
  FOR e IN SELECT * FROM jsonb_array_elements(COALESCE(p_reservations, '[]'::jsonb)) LOOP
    v_idx := v_idx + 1;

    IF v_idx = ANY (v_carry_idx) THEN
      SELECT x.* INTO c FROM public.mos_plan_resolve_carry(v_campaign, p_plan_id, p_reservations, p_materialise) x WHERE x.idx = v_idx;
      IF c.res_status IN ('bound','reserved','stale') THEN
        -- an unstarted step takes the new dates (D16); a stale one is live again
        UPDATE public.mos_task_reservations
           SET plan_id = p_plan_id,
               status = CASE WHEN status = 'stale' THEN 'reserved' ELSE status END,
               planned_start = (e ->> 'planned_start')::date, planned_end = (e ->> 'planned_end')::date,
               weight = COALESCE((e ->> 'weight')::numeric, weight),
               assignee_user_id = COALESCE(NULLIF(e ->> 'assignee_user_id', '')::uuid, assignee_user_id),
               bucket = COALESCE(e ->> 'bucket', bucket), updated_at = now()
         WHERE id = c.reservation_id;
        UPDATE public.workflow_role_tasks t
           SET scheduled_start = (e ->> 'planned_start')::date, scheduled_end = (e ->> 'planned_end')::date,
               effort_days = GREATEST(COALESCE((e ->> 'weight')::numeric, t.effort_days, 1), 0.5),
               offered_to_user_id = NULL, offered_at = NULL, updated_at = now()
         WHERE t.id = c.res_task_id AND t.status = 'open' AND t.assignee_user_id IS NULL;
      ELSE
        UPDATE public.mos_task_reservations SET plan_id = p_plan_id, updated_at = now() WHERE id = c.reservation_id;
      END IF;
      v_n_kept := v_n_kept + 1;
      CONTINUE;
    END IF;

    v_row_id := NULLIF(v_row_map ->> COALESCE(e ->> 'row_key', ''), '')::uuid;
    IF NULLIF(e ->> 'row_key', '') IS NOT NULL AND v_row_id IS NULL THEN
      RAISE EXCEPTION 'MOS:UNKNOWN_ROW_KEY %', e ->> 'row_key' USING ERRCODE = 'invalid_parameter_value';
    END IF;
    IF NULLIF(e ->> 'row_key', '') IS NULL AND NOT (v_item_map ? COALESCE(e ->> 'item_key', '')) THEN
      RAISE EXCEPTION 'MOS:UNKNOWN_ITEM_KEY %', COALESCE(e ->> 'item_key', '(null)') USING ERRCODE = 'invalid_parameter_value';
    END IF;
    v_cycle_id := COALESCE(NULLIF(e ->> 'cycle_id', '')::uuid, NULLIF(v_cycle_map ->> COALESCE(e ->> 'cycle_key', ''), '')::uuid);
    v_res_cid  := CASE WHEN v_row_id IS NULL THEN NULLIF(v_item_map ->> (e ->> 'item_key'), '')::uuid END;
    IF v_res_cid IS NULL AND v_row_id IS NULL AND v_cycle_id IS NULL THEN
      RAISE EXCEPTION 'MOS:UNBINDABLE_RESERVATION %', COALESCE(e ->> 'item_key', '(null)')
        USING ERRCODE = 'invalid_parameter_value', HINT = 'a deferred paid reservation must carry cycle_key (execution_key#round) or cycle_id';
    END IF;

    -- a second entry for the same (subject, step) in ONE payload is a bug, refused by name
    v_subj_key := COALESCE(v_res_cid::text, v_row_id::text, v_cycle_id::text || ':' || (e ->> 'item_key'));
    SELECT * INTO v_live FROM public.mos_task_reservations r
     WHERE r.step_key = e ->> 'step_key' AND r.status IN ('reserved','stale','bound','consumed')
       AND COALESCE(r.content_id::text, r.row_id::text, r.cycle_id::text || ':' || r.content_key) = v_subj_key
     LIMIT 1;
    IF FOUND THEN
      IF v_live.plan_id = p_plan_id THEN
        RAISE EXCEPTION 'MOS:PLAN_DUPLICATE_SUBJECT_STEP % %', v_subj_key, e ->> 'step_key' USING ERRCODE = 'raise_exception';
      END IF;
      -- a still-live booking of another plan for this subject+step that the
      -- carry pass did not claim (status reserved/stale): it had to be retired
      -- first — refuse loudly rather than silently re-point old dates
      RAISE EXCEPTION 'MOS:LIVE_BOOKING_NOT_RETIRED % % (plan %, status %)', v_subj_key, e ->> 'step_key', v_live.plan_id, v_live.status
        USING ERRCODE = 'WS409';
    END IF;

    INSERT INTO public.mos_task_reservations
      (plan_id, content_id, row_id, content_key, step_key, role_key, assignee_user_id, bucket,
       planned_start, planned_end, weight, status, cycle_id)
    VALUES (p_plan_id, v_res_cid, v_row_id, e ->> 'item_key', e ->> 'step_key', e ->> 'role_key',
            NULLIF(e ->> 'assignee_user_id', '')::uuid, COALESCE(e ->> 'bucket', 'post'),
            (e ->> 'planned_start')::date, (e ->> 'planned_end')::date,
            COALESCE((e ->> 'weight')::numeric, 1), 'reserved', v_cycle_id);
    v_n_res := v_n_res + 1;
  END LOOP;

  -- carried tasks: planned handoff + deadline re-stamped through the one chain
  UPDATE public.workflow_role_tasks t
     SET plan_handoff_at = ch.plan_handoff_at, plan_due_at = ch.plan_due_at
    FROM public.mos_task_reservations r
    JOIN LATERAL (SELECT c2.plan_handoff_at, c2.plan_due_at
                    FROM public.mos_plan_chain(CASE WHEN r.row_id IS NOT NULL THEN 'mos_content_rows' ELSE 'mos_content' END,
                                               COALESCE(r.row_id, r.content_id)) c2
                   WHERE c2.step_key = r.step_key LIMIT 1) ch ON true
   WHERE r.plan_id = p_plan_id AND r.consumed_task_id = t.id AND t.status = 'open';

  IF v_campaign IS NOT NULL THEN
    UPDATE public.mos_campaigns
       SET plan_id = p_plan_id, requirements = COALESCE(v_plan.input, '{}'::jsonb),
           starts_on = COALESCE(v_rs, starts_on), ends_on = COALESCE(v_re, ends_on)
     WHERE id = v_campaign;
  END IF;

  UPDATE public.mos_campaign_plans
     SET status = 'approved', approved_at = now(), approved_by_user_id = p_actor,
         snapshot_hash = v_hash, campaign_id = COALESCE(campaign_id, v_campaign), updated_at = now()
   WHERE id = p_plan_id;

  RETURN jsonb_build_object(
    'already', false, 'plan_id', p_plan_id, 'campaign_id', v_campaign,
    'items', v_n_items, 'reservations', v_n_res, 'reservations_kept', v_n_kept,
    'batches', v_n_batch, 'publications', v_n_pub, 'slots', v_n_slot, 'cycles', v_n_cycle,
    'rows', v_n_rows, 'retired', v_retire, 'snapshot_hash', v_hash);
END $function$;
REVOKE ALL ON FUNCTION public."mos_campaign_plan_commit"(p_plan_id uuid, p_reservations jsonb, p_expected_hash text, p_materialise jsonb, p_actor uuid, p_batch_mode boolean) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_campaign_plan_commit"(p_plan_id uuid, p_reservations jsonb, p_expected_hash text, p_materialise jsonb, p_actor uuid, p_batch_mode boolean) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_campaign_plan_commit_month(p_plans jsonb, p_expected_hash text, p_actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_hash   text;
  v_out    jsonb := '[]'::jsonb;
  v_res    jsonb;
  e        jsonb;
  v_n      int := 0;
  v_pid    uuid; v_camp uuid; v_status text;
  v_carry_idx int[]; v_carry_ids uuid[]; v_kept_idx int[]; v_moved_ids uuid[]; v_moved uuid[] := '{}';
  v_union  jsonb := '[]'::jsonb;
  v_cells  jsonb;
  v_retire jsonb := '[]'::jsonb;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.wassell_mos_can('approve_plan') THEN
    RAISE EXCEPTION 'MOS:NOT_ALLOWED' USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- Phase 0
  PERFORM public.mos_ledger_lock();
  v_hash := public.mos_workload_snapshot_hash();
  IF p_expected_hash IS NOT NULL AND p_expected_hash <> v_hash THEN
    RAISE EXCEPTION 'plan_changed'
      USING ERRCODE = 'WS409',
            DETAIL  = jsonb_build_object('expected', p_expected_hash, 'actual', v_hash)::text,
            HINT    = 'the workload moved since the preview — re-plan the month';
  END IF;

  -- Phase 1: per committing PROPOSED plan — resolve, carry, retire (provenance per campaign)
  FOR e IN SELECT * FROM jsonb_array_elements(COALESCE(p_plans, '[]'::jsonb)) LOOP
    v_pid := NULLIF(e ->> 'plan_id', '')::uuid;
    IF v_pid IS NULL THEN
      RAISE EXCEPTION 'MOS:PLAN_ID_REQUIRED' USING ERRCODE = 'invalid_parameter_value';
    END IF;
    SELECT status, campaign_id INTO v_status, v_camp FROM public.mos_campaign_plans WHERE id = v_pid;
    CONTINUE WHEN v_status IS DISTINCT FROM 'proposed';
    v_camp := COALESCE(NULLIF(e -> 'materialise' ->> 'campaign_id', '')::uuid, v_camp);
    SELECT COALESCE(array_agg(x.idx), '{}'), COALESCE(array_agg(x.reservation_id), '{}'),
           COALESCE(array_agg(x.idx) FILTER (WHERE x.res_status = 'consumed'), '{}'),
           COALESCE(array_agg(x.reservation_id) FILTER (WHERE x.res_status <> 'consumed'), '{}')
      INTO v_carry_idx, v_carry_ids, v_kept_idx, v_moved_ids
      FROM public.mos_plan_resolve_carry(v_camp, v_pid, COALESCE(e -> 'reservations', '[]'::jsonb), COALESCE(e -> 'materialise', '{}'::jsonb)) x;
    v_retire := v_retire || jsonb_build_array(jsonb_build_object('plan_id', v_pid,
                  'result', public.mos_retire_superseded(v_camp, v_pid, v_pid, v_carry_ids)));
    v_union := v_union || public.mos_plan_proposed_minus(COALESCE(e -> 'reservations', '[]'::jsonb), v_kept_idx);
    v_moved := v_moved || v_moved_ids;
  END LOOP;

  -- Phase 2: ONE guard
  v_cells := public.mos_capacity_check(v_union, '[]'::jsonb, v_moved);
  IF jsonb_array_length(v_cells) > 0 THEN
    RAISE EXCEPTION 'capacity_conflict'
      USING ERRCODE = 'WS409', DETAIL = v_cells::text, HINT = 'the month would overbook these cells';
  END IF;

  -- Phase 3: inserts (batch mode: no second retire, no second guard)
  FOR e IN SELECT * FROM jsonb_array_elements(COALESCE(p_plans, '[]'::jsonb)) LOOP
    v_res := public.mos_campaign_plan_commit(
      (e ->> 'plan_id')::uuid, COALESCE(e -> 'reservations', '[]'::jsonb), NULL,
      COALESCE(e -> 'materialise', '{}'::jsonb), p_actor, true);
    v_out := v_out || jsonb_build_array(jsonb_build_object('plan_id', e ->> 'plan_id', 'result', v_res));
    v_n := v_n + 1;
  END LOOP;

  -- the decider runs once for whatever the new bookings make due today
  PERFORM public.mos_refill_request(NULL);

  RETURN jsonb_build_object('ok', true, 'plans', v_n, 'snapshot_hash', v_hash, 'committed', v_out, 'retired', v_retire);
END $function$;
REVOKE ALL ON FUNCTION public."mos_campaign_plan_commit_month"(p_plans jsonb, p_expected_hash text, p_actor uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_campaign_plan_commit_month"(p_plans jsonb, p_expected_hash text, p_actor uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_campaign_rollup(p_campaign_id uuid, p_execution_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH ex AS (
    SELECT e.* FROM public.mos_campaign_executions e
     WHERE e.campaign_id = p_campaign_id AND e.archived_at IS NULL
       AND (p_execution_id IS NULL OR e.id = p_execution_id)
  ), ads AS (
    SELECT a.* FROM public.mos_execution_ads a
     JOIN ex ON ex.id = a.execution_id
    WHERE a.archived_at IS NULL
  ), pubs AS (
    SELECT p.* FROM public.mos_publications p
     WHERE (p.campaign_id = p_campaign_id
            OR p.execution_id IN (SELECT id FROM ex)
            OR p.content_id IN (SELECT id FROM public.mos_content WHERE campaign_id = p_campaign_id))
       AND (p_execution_id IS NULL OR p.execution_id = p_execution_id)
  ), content AS (
    SELECT DISTINCT id FROM (
      SELECT c.id FROM public.mos_content c
       WHERE c.campaign_id = p_campaign_id AND c.archived_at IS NULL
         AND p_execution_id IS NULL
      UNION
      SELECT a.content_id FROM ads a WHERE a.content_id IS NOT NULL
      UNION
      SELECT p.content_id FROM pubs p WHERE p.content_id IS NOT NULL) u
  )
  SELECT jsonb_build_object(
    'campaign_id',  p_campaign_id,
    'execution_id', p_execution_id,
    'content', jsonb_build_object(
      'total', (SELECT count(*) FROM content),
      'by_status', COALESCE((SELECT jsonb_object_agg(k, n) FROM (
                      SELECT COALESCE(v.status_key, 'draft') AS k, count(*) AS n
                        FROM content ct LEFT JOIN public.mos_content_v v ON v.id = ct.id
                       GROUP BY 1) s), '{}'::jsonb)),
    'placements', jsonb_build_object(
      'total', (SELECT count(*) FROM pubs),
      'by_platform', COALESCE((SELECT jsonb_object_agg(k, n) FROM (
                       SELECT platform AS k, count(*) AS n FROM pubs GROUP BY 1) s), '{}'::jsonb)),
    'ads', jsonb_build_object(
      'total',   (SELECT count(*) FROM ads),
      'running', (SELECT count(*) FROM ads WHERE status = 'running'),
      'paused',  (SELECT count(*) FROM ads WHERE status = 'paused'),
      'waiting', (SELECT count(*) FROM ads WHERE status = 'waiting')),
    'metrics', (SELECT jsonb_build_object(
        'spend',       COALESCE(sum(a.spend), 0),
        'impressions', COALESCE(sum(a.impressions), 0),
        'clicks',      COALESCE(sum(a.clicks), 0),
        'leads',       COALESCE(sum(a.leads), 0),
        'qualified',   COALESCE(sum(a.qualified), 0),
        'cpl', CASE WHEN COALESCE(sum(a.leads), 0) > 0
                    THEN COALESCE(sum(a.spend), 0) / sum(a.leads) END)
      FROM ads a),
    'executions', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'id', e.id, 'platform', e.platform, 'label', e.label, 'status', e.status,
        'starts_on', e.starts_on, 'ends_on', e.ends_on, 'budget', e.budget,
        'ads', (SELECT count(*) FROM ads a WHERE a.execution_id = e.id),
        'slots_active', (SELECT count(*) FROM public.mos_creative_slots sl
                          WHERE sl.execution_id = e.id AND sl.status = 'active'))
        ORDER BY e.created_at) FROM ex e), '[]'::jsonb),
    'cycles', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'id', cy.id, 'execution_id', cy.execution_id, 'round', cy.round,
        'refresh_on', cy.refresh_on, 'status', cy.status) ORDER BY cy.round)
        FROM public.mos_refresh_cycles cy WHERE cy.execution_id IN (SELECT id FROM ex)), '[]'::jsonb),
    'batches', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'id', b.id, 'day', b.day, 'platform', b.platform, 'sequence', b.sequence,
        'items', b.items, 'risk', b.risk) ORDER BY b.day, b.sequence)
        FROM public.mos_publish_batch_v b WHERE b.campaign_id = p_campaign_id), '[]'::jsonb));
$function$;
REVOKE ALL ON FUNCTION public."mos_campaign_rollup"(p_campaign_id uuid, p_execution_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_campaign_rollup"(p_campaign_id uuid, p_execution_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_capacity_backlog()
 RETURNS TABLE(capacity_key text, role_key text, waiting_tasks integer, waiting_units numeric, daily_limit integer, holders integer, days_to_clear numeric, oldest_waiting_at timestamp with time zone, oldest_waiting_hours numeric, next_publish_at timestamp with time zone, next_publish_in_hours numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH waiting AS (
    SELECT
      sr.capacity_key,
      t.role_key,
      COALESCE(t.units, public.mos_task_units(t.subject_table, t.subject_id), 1) AS units,
      COALESCE(t.waiting_since, t.created_at) AS since,
      public.mos_subject_publish_at(t.subject_table, t.subject_id) AS publish_at,
      sr.daily_limit
    FROM public.workflow_role_tasks t
    JOIN public.mos_step_rules sr ON sr.step_key = t.step_key
   WHERE t.status = 'open'
     AND t.assignee_user_id IS NULL
     AND t.waiting_since IS NOT NULL
     AND t.waiting_reason = 'capacity'
     AND sr.capacity_key IS NOT NULL
     AND NOT public.mos_subject_inactive(t.subject_table, t.subject_id)
  ),
  holders AS (
    SELECT sr.capacity_key, w.role_key, count(*)::int AS n
      FROM (SELECT DISTINCT capacity_key, role_key FROM waiting) w
      JOIN public.mos_step_rules sr ON sr.capacity_key = w.capacity_key
     CROSS JOIN LATERAL public.mos_role_routine_holders(w.role_key) h(uid)
     GROUP BY 1, 2
  )
  SELECT
    w.capacity_key,
    w.role_key,
    count(*)::int                                            AS waiting_tasks,
    sum(w.units)                                             AS waiting_units,
    max(w.daily_limit)                                       AS daily_limit,
    COALESCE(max(h.n), 0)                                    AS holders,
    -- Working days to clear at the current rate. NULL — not zero — when there
    -- is nobody holding the role: "it never clears" is not "it clears today".
    CASE WHEN COALESCE(max(h.n), 0) > 0 AND max(w.daily_limit) > 0
         THEN round(sum(w.units) / (COALESCE(max(h.n), 0) * max(w.daily_limit))::numeric, 1)
    END                                                      AS days_to_clear,
    min(w.since)                                             AS oldest_waiting_at,
    round(EXTRACT(EPOCH FROM (now() - min(w.since))) / 3600.0, 1) AS oldest_waiting_hours,
    min(w.publish_at)                                        AS next_publish_at,
    round(EXTRACT(EPOCH FROM (min(w.publish_at) - now())) / 3600.0, 1) AS next_publish_in_hours
  FROM waiting w
  LEFT JOIN holders h ON h.capacity_key = w.capacity_key AND h.role_key = w.role_key
  GROUP BY w.capacity_key, w.role_key
  ORDER BY sum(w.units) DESC
$function$;
REVOKE ALL ON FUNCTION public."mos_capacity_backlog"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_capacity_backlog"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_capacity_check(p_reservations jsonb, p_extra_cells jsonb DEFAULT '[]'::jsonb, p_ignore_reservation_ids uuid[] DEFAULT '{}'::uuid[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH prop AS (
    SELECT (x ->> 'assignee_user_id')::uuid AS uid, COALESCE(x ->> 'bucket', 'post') AS bucket,
           (x ->> 'planned_start')::date AS ps, COALESCE((x ->> 'weight')::numeric, 1) AS total,
           NULLIF(x ->> 'row_key', '') IS NOT NULL AS same_day
      FROM jsonb_array_elements(COALESCE(p_reservations, '[]'::jsonb)) x
     WHERE NULLIF(x ->> 'assignee_user_id', '') IS NOT NULL),
  spread AS (
    SELECT prop.uid, prop.bucket, s.day, s.weight AS w
      FROM prop CROSS JOIN LATERAL public.mos_spread_effort_mode(GREATEST(prop.ps, public.mos_perf_today()), prop.total, prop.same_day) s),
  extra AS (
    SELECT (x ->> 'user_id')::uuid AS uid, COALESCE(x ->> 'bucket', 'post') AS bucket, (x ->> 'day')::date AS day, 0::numeric AS w
      FROM jsonb_array_elements(COALESCE(p_extra_cells, '[]'::jsonb)) x
     WHERE NULLIF(x ->> 'user_id', '') IS NOT NULL AND NULLIF(x ->> 'day', '') IS NOT NULL),
  agg AS (
    SELECT uid, bucket, day, sum(w) AS proposed FROM (SELECT * FROM spread UNION ALL SELECT * FROM extra) u GROUP BY 1, 2, 3)
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'user_id', a.uid, 'day', a.day, 'bucket', a.bucket,
           'existing', x.existing, 'proposed', a.proposed,
           'capacity', public.mos_user_daily_slots(a.uid, a.bucket),
           'on_leave', public.mos_on_leave(a.uid, a.day))), '[]'::jsonb)
    FROM agg a
    CROSS JOIN LATERAL (SELECT COALESCE(sum(l.weight), 0) AS existing FROM public.mos_work_ledger_v l
                         WHERE l.user_id = a.uid AND l.day = a.day AND l.bucket = a.bucket
                           AND NOT (l.source = 'reservation' AND l.ref_id = ANY (COALESCE(p_ignore_reservation_ids, '{}'::uuid[])))) x
   WHERE public.mos_on_leave(a.uid, a.day)
      OR (x.existing + a.proposed) > public.mos_user_daily_slots(a.uid, a.bucket);
$function$;
REVOKE ALL ON FUNCTION public."mos_capacity_check"(p_reservations jsonb, p_extra_cells jsonb, p_ignore_reservation_ids uuid[]) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_capacity_check"(p_reservations jsonb, p_extra_cells jsonb, p_ignore_reservation_ids uuid[]) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_capacity_key_of(p_step_key text)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT sr.capacity_key FROM public.mos_step_rules sr WHERE sr.step_key = p_step_key;
$function$;
REVOKE ALL ON FUNCTION public."mos_capacity_key_of"(p_step_key text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_capacity_key_of"(p_step_key text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_capacity_used(p_user_id uuid, p_capacity_key text, p_at timestamp with time zone)
 RETURNS numeric
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT COALESCE(sum(COALESCE(t.units, 1)), 0)
    FROM public.workflow_role_tasks t
    JOIN public.mos_step_rules sr ON sr.step_key = t.step_key
   WHERE t.assignee_user_id = p_user_id
     AND sr.capacity_key = p_capacity_key
     AND t.assigned_at IS NOT NULL
     AND t.assigned_at >  p_at - interval '24 hours'
     AND t.assigned_at <= p_at
$function$;
REVOKE ALL ON FUNCTION public."mos_capacity_used"(p_user_id uuid, p_capacity_key text, p_at timestamp with time zone) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_capacity_used"(p_user_id uuid, p_capacity_key text, p_at timestamp with time zone) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_caption_hash(p_text text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT CASE WHEN NULLIF(btrim(COALESCE(p_text, '')), '') IS NULL
              THEN NULL ELSE md5(btrim(p_text)) END;
$function$;
REVOKE ALL ON FUNCTION public."mos_caption_hash"(p_text text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.mos_capture_ad_acquisition(p_phone text, p_resolved jsonb, p_occurred_at timestamp with time zone DEFAULT now(), p_suggested_name text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_clients_model uuid;
  v_client_id     uuid;
  v_ad_id         uuid := NULLIF(p_resolved->>'ad_id','')::uuid;
  v_exec_id       uuid := NULLIF(p_resolved->>'execution_id','')::uuid;
  v_camp_id       uuid := NULLIF(p_resolved->>'campaign_id','')::uuid;
  v_inferred      boolean := COALESCE(p_resolved->>'inferred', '') = 'true';
  v_touch         text;
  v_name          text;
  v_note          text;
  v_sup_id        uuid;
  v_sup_touch     text;
  v_sup_at        timestamptz;
BEGIN
  IF p_phone IS NULL OR public.ksa_phone_canon(p_phone) IS NULL THEN RETURN NULL; END IF;
  SELECT id INTO v_clients_model FROM public.models WHERE name = 'clients' LIMIT 1;
  IF v_clients_model IS NULL THEN RETURN NULL; END IF;

  -- An inferred touch never credits an ad, whatever the caller passed.
  IF v_inferred THEN v_ad_id := NULL; END IF;

  v_client_id := public.find_client_id_by_phone(p_phone);

  IF v_client_id IS NULL THEN
    v_client_id := gen_random_uuid();
    v_name := COALESCE(NULLIF(btrim(p_suggested_name), ''), regexp_replace(p_phone, '[^0-9+]', '', 'g'));
    INSERT INTO public.records (id, model_id, data, created_by_user_id)
    VALUES (v_client_id, v_clients_model,
      jsonb_build_object(
        'client_name',     v_name,
        'phone_number',    p_phone,
        'client_stage',    'جديد',
        'client_sources',  jsonb_build_array('ترويج'),
        'creation_source', 'ad_inbound'
      ), NULL);
  ELSE
    UPDATE public.records
       SET data = jsonb_set(data, '{client_sources}',
             COALESCE(data->'client_sources','[]'::jsonb) || jsonb_build_array('ترويج'))
     WHERE id = v_client_id
       AND NOT (COALESCE(data->'client_sources','[]'::jsonb) ? 'ترويج');
  END IF;

  IF v_ad_id IS NOT NULL OR v_exec_id IS NOT NULL OR v_camp_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.client_attributions_effective e
      WHERE e.client_record_id = v_client_id
        AND ( (v_ad_id   IS NOT NULL AND e.ad_id        = v_ad_id)
           OR (v_ad_id   IS NULL AND v_exec_id IS NOT NULL AND e.execution_id = v_exec_id)
           OR (v_ad_id   IS NULL AND v_exec_id IS NULL AND v_camp_id IS NOT NULL AND e.campaign_id = v_camp_id) )
    ) THEN
      -- A tagged copy of a message first seen WITHOUT its ad card corrects that
      -- inferred touch rather than stacking a second one behind it.
      IF v_ad_id IS NOT NULL THEN
        SELECT e.id, e.touch_type, e.occurred_at
          INTO v_sup_id, v_sup_touch, v_sup_at
          FROM public.client_attributions_effective e
         WHERE e.client_record_id = v_client_id
           AND e.source = 'inferred' AND e.ad_id IS NULL
           AND ( (v_exec_id IS NOT NULL AND e.execution_id = v_exec_id)
              OR (e.execution_id IS NULL AND v_camp_id IS NOT NULL AND e.campaign_id = v_camp_id) )
           AND abs(extract(epoch FROM (e.occurred_at - p_occurred_at))) <= 1800
         ORDER BY e.occurred_at
         LIMIT 1;
      END IF;

      IF v_sup_id IS NOT NULL THEN
        v_touch := v_sup_touch;
      ELSE
        SELECT CASE WHEN EXISTS (
                 SELECT 1 FROM public.client_attributions_effective e
                 WHERE e.client_record_id = v_client_id
               ) THEN 'last' ELSE 'first' END
          INTO v_touch;
      END IF;
      v_note := left(concat_ws(' · ',
                  NULLIF(p_resolved->>'campaign_name',''),
                  NULLIF(p_resolved->>'ad_name',''),
                  CASE WHEN v_inferred THEN
                    'مستنتج من رسالة العميل «' || COALESCE(p_resolved->>'matched_name', '') || '» — لم يرسل واتساب رقم الإعلان'
                  END), 500);
      INSERT INTO public.client_attributions
        (client_record_id, campaign_id, execution_id, ad_id, touch_type,
         occurred_at, source, channel, note, supersedes_id, created_by_user_id)
      VALUES
        (v_client_id, v_camp_id, v_exec_id, v_ad_id, v_touch,
         CASE WHEN v_sup_id IS NOT NULL THEN LEAST(v_sup_at, p_occurred_at) ELSE p_occurred_at END,
         CASE WHEN v_inferred THEN 'inferred' ELSE 'lead_form' END,
         'paid_ad', v_note, v_sup_id, NULL);
    END IF;
  END IF;

  RETURN v_client_id;
END; $function$;
REVOKE ALL ON FUNCTION public."mos_capture_ad_acquisition"(p_phone text, p_resolved jsonb, p_occurred_at timestamp with time zone, p_suggested_name text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_capture_ad_acquisition"(p_phone text, p_resolved jsonb, p_occurred_at timestamp with time zone, p_suggested_name text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_client_acquisition(p_client_record_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_rec public.records%ROWTYPE;
  v_out jsonb;
BEGIN
  SELECT * INTO v_rec FROM public.records WHERE id = p_client_record_id;
  IF NOT FOUND THEN RETURN '[]'::jsonb; END IF;
  IF public.wassell_can_view_record(auth.uid(), v_rec) IS NOT TRUE THEN
    RAISE EXCEPTION 'MOS:ACQUISITION_FORBIDDEN — not permitted to view this client';
  END IF;

  SELECT COALESCE(jsonb_agg(to_jsonb(t) ORDER BY t.occurred_at), '[]'::jsonb)
    INTO v_out
  FROM (
    SELECT
      e.id,
      e.occurred_at,
      e.touch_type,
      e.channel,
      e.source,
      e.note,
      ex.platform                                   AS platform,
      e.ad_id,
      ad.label                                      AS ad_name,
      s.name                                        AS ad_set_name,
      COALESCE(e.execution_id, ad.execution_id)     AS execution_id,
      ex.label                                      AS execution_label,
      COALESCE(e.campaign_id, ex.campaign_id)       AS campaign_id,
      c.name                                        AS campaign_name,
      c.offer                                       AS offer,
      COALESCE(c.project_id, NULLIF(c.project_ids->>0,'')::uuid) AS project_id,
      pr.data->>'project_name'                      AS project_name,
      COALESCE(ad.content_id, ex.content_id)        AS content_id,
      co.title                                      AS content_title
    FROM public.client_attributions_effective e
    LEFT JOIN public.mos_execution_ads       ad ON ad.id = e.ad_id
    LEFT JOIN public.mos_ad_sets             s  ON s.id  = ad.ad_set_id
    LEFT JOIN public.mos_campaign_executions ex ON ex.id = COALESCE(e.execution_id, ad.execution_id)
    LEFT JOIN public.mos_campaigns           c  ON c.id  = COALESCE(e.campaign_id, ex.campaign_id)
    LEFT JOIN public.mos_content             co ON co.id = COALESCE(ad.content_id, ex.content_id)
    LEFT JOIN public.unified_records         pr ON pr.id = COALESCE(c.project_id, NULLIF(c.project_ids->>0,'')::uuid)
    WHERE e.client_record_id = p_client_record_id
  ) t;

  RETURN v_out;
END; $function$;
REVOKE ALL ON FUNCTION public."mos_client_acquisition"(p_client_record_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_client_acquisition"(p_client_record_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_completion_effect_done(p_event_id uuid, p_kind text, p_ref text, p_outcome text, p_error text DEFAULT NULL::text, p_detail jsonb DEFAULT NULL::jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_eff jsonb; v_out jsonb := '[]'::jsonb; e jsonb; v_hit boolean := false;
BEGIN
  IF p_outcome NOT IN ('done','failed','superseded','pending') THEN
    RAISE EXCEPTION 'MOS:BAD_EFFECT_OUTCOME %', p_outcome USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT side_effects INTO v_eff FROM public.mos_completion_events WHERE event_id = p_event_id FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  FOR e IN SELECT * FROM jsonb_array_elements(v_eff) LOOP
    IF e ->> 'kind' = p_kind AND (p_ref IS NULL OR e ->> 'ref' = p_ref) AND NOT v_hit THEN
      v_hit := true;
      e := e || jsonb_build_object('status', p_outcome,
                                   'attempts', COALESCE((e ->> 'attempts')::int, 0) + 1,
                                   'last_error', p_error,
                                   'detail', COALESCE(p_detail, e -> 'detail'),
                                   'updated_at', now());
      IF p_outcome = 'done' THEN e := e || jsonb_build_object('done_at', now()); END IF;
    END IF;
    v_out := v_out || jsonb_build_array(e);
  END LOOP;
  IF v_hit THEN
    UPDATE public.mos_completion_events SET side_effects = v_out WHERE event_id = p_event_id;
  END IF;
  RETURN v_hit;
END $function$;
REVOKE ALL ON FUNCTION public."mos_completion_effect_done"(p_event_id uuid, p_kind text, p_ref text, p_outcome text, p_error text, p_detail jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_completion_effect_done"(p_event_id uuid, p_kind text, p_ref text, p_outcome text, p_error text, p_detail jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_completion_event_peek(p_event_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object('operation', e.operation, 'task_id', e.task_id, 'outcome', e.outcome,
                            'side_effects', e.side_effects, 'created_at', e.created_at)
    FROM public.mos_completion_events e
   WHERE e.event_id = p_event_id
     AND (auth.uid() IS NULL OR e.actor_user_id = public.wassell_app_user_id(auth.uid()));
$function$;
REVOKE ALL ON FUNCTION public."mos_completion_event_peek"(p_event_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_completion_event_peek"(p_event_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_completion_pending_effects(p_min_age interval DEFAULT '00:02:00'::interval, p_limit integer DEFAULT 50)
 RETURNS TABLE(event_id uuid, operation text, subject_table text, subject_id uuid, actor_user_id uuid, side_effects jsonb, created_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT e.event_id, e.operation, e.subject_table, e.subject_id, e.actor_user_id, e.side_effects, e.created_at
    FROM public.mos_completion_events e
   WHERE auth.uid() IS NULL
     AND e.side_effects @> '[{"status":"pending"}]'::jsonb
     AND e.created_at < now() - p_min_age
   ORDER BY e.created_at
   LIMIT p_limit;
$function$;
REVOKE ALL ON FUNCTION public."mos_completion_pending_effects"(p_min_age interval, p_limit integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_completion_pending_effects"(p_min_age interval, p_limit integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_completion_replay(p_event_id uuid, p_operation text, p_task_id uuid, p_request_hash text, p_actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_ev public.mos_completion_events%ROWTYPE;
BEGIN
  IF p_event_id IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO v_ev FROM public.mos_completion_events WHERE event_id = p_event_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF v_ev.actor_user_id IS DISTINCT FROM p_actor THEN
    RAISE EXCEPTION 'MOS:EVENT_OWNER_MISMATCH' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF v_ev.operation IS DISTINCT FROM p_operation
     OR v_ev.task_id IS DISTINCT FROM p_task_id
     OR v_ev.request_hash IS DISTINCT FROM COALESCE(p_request_hash, '') THEN
    RAISE EXCEPTION 'MOS:EVENT_MISMATCH' USING ERRCODE = 'WS409',
      DETAIL = jsonb_build_object('event_id', p_event_id, 'stored_operation', v_ev.operation,
                                  'stored_task_id', v_ev.task_id)::text;
  END IF;
  RETURN v_ev.outcome || jsonb_build_object('replayed', true, 'event_id', p_event_id,
                                            'side_effects', v_ev.side_effects);
END $function$;
REVOKE ALL ON FUNCTION public."mos_completion_replay"(p_event_id uuid, p_operation text, p_task_id uuid, p_request_hash text, p_actor uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_completion_replay"(p_event_id uuid, p_operation text, p_task_id uuid, p_request_hash text, p_actor uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_content_design_hash(p_content_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT md5(COALESCE((
    SELECT string_agg(al.role || '=' || al.asset_id::text || ':' || al.version::text, '|' ORDER BY al.role)
      FROM public.mos_asset_links al
     WHERE al.content_id = p_content_id
       AND al.superseded_at IS NULL
       AND al.role IN ('final','final_square','final_vertical')), ''));
$function$;
REVOKE ALL ON FUNCTION public."mos_content_design_hash"(p_content_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_content_design_hash"(p_content_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_content_is_locked(p_content_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.mos_content_approvals a
                  WHERE a.content_id = p_content_id)
     AND NOT public.mos_revision_is_open(p_content_id);
$function$;
REVOKE ALL ON FUNCTION public."mos_content_is_locked"(p_content_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_content_is_locked"(p_content_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_content_package_hash(p_content_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT md5(public.mos_content_writing_hash(p_content_id) || '#' ||
             public.mos_content_design_hash(p_content_id) || '#' ||
             COALESCE(public.mos_caption_hash((SELECT data ->> 'caption' FROM public.mos_content WHERE id = p_content_id)), ''));
$function$;
REVOKE ALL ON FUNCTION public."mos_content_package_hash"(p_content_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_content_package_hash"(p_content_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_content_request_caption(p_content_id uuid, p_note text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_c     public.mos_content%ROWTYPE;
  v_ver   uuid;
  v_step  jsonb;
  v_round int;
  v_new   uuid;
BEGIN
  PERFORM public.mos_ledger_lock();
  IF NULLIF(btrim(COALESCE(p_note, '')), '') IS NULL THEN
    RAISE EXCEPTION 'MOS:NOTE_REQUIRED' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  SELECT * INTO v_c FROM public.mos_content WHERE id = p_content_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'MOS:CONTENT_NOT_FOUND %', p_content_id USING ERRCODE = 'no_data_found';
  END IF;
  IF EXISTS (SELECT 1 FROM public.workflow_role_tasks t
              WHERE t.subject_table = 'mos_content' AND t.subject_id = p_content_id AND t.status = 'open') THEN
    RAISE EXCEPTION 'MOS:CONTENT_IN_PROGRESS % already has an open step', v_c.ref USING ERRCODE = 'invalid_parameter_value';
  END IF;
  -- Only a post that passed its FINAL approval: this is a caption on finished
  -- work, not a way to skip the design of unfinished work.
  IF NOT EXISTS (SELECT 1 FROM public.workflow_role_tasks t
                  WHERE t.subject_table = 'mos_content' AND t.subject_id = p_content_id
                    AND t.step_key = 'design_review' AND t.result = 'approved') THEN
    RAISE EXCEPTION 'MOS:NOT_FINALLY_APPROVED %', v_c.ref USING ERRCODE = 'invalid_parameter_value';
  END IF;

  v_ver := v_c.workflow_version_id;
  SELECT e.elem INTO v_step
    FROM public.workflow_versions v, LATERAL jsonb_array_elements(v.definition -> 'metadata' -> 'steps') e(elem)
   WHERE v.id = v_ver AND e.elem ->> 'key' = 'writing' LIMIT 1;
  IF v_step IS NULL THEN
    RAISE EXCEPTION 'MOS:NO_WRITING_STEP % on version %', v_c.ref, v_ver USING ERRCODE = 'invalid_parameter_value';
  END IF;

  v_round := COALESCE((SELECT max(round) FROM public.workflow_role_tasks
                        WHERE subject_table = 'mos_content' AND subject_id = p_content_id), 0) + 1;

  UPDATE public.mos_content
     SET data = (((((data - 'caption_confirmed_text') - 'caption_confirmed_at') - 'caption_confirmed_hash')
                   - 'caption_confirmed_by_writer_at')
                 || jsonb_build_object('revision', jsonb_build_object(
                      'round', v_round, 'scope', jsonb_build_array('caption'), 'note', p_note,
                      'opened_at', now(), 'reason', 'caption_request',
                      'skip_steps', jsonb_build_array('design', 'design_writer_review')))),
         on_hold_at = NULL, rejected_at = NULL
   WHERE id = p_content_id;

  INSERT INTO public.mos_content_events (content_id, kind, actor_user_id, detail)
  VALUES (p_content_id, 'revision_opened', NULL,
          jsonb_build_object('scope', jsonb_build_array('caption'), 'note', p_note, 'round', v_round,
                             'reason', 'caption_request'));

  v_new := public.mos_task_open_step('mos_content', p_content_id, v_ver, v_step, v_round);
  PERFORM public.mos_refill_request(ARRAY[v_step ->> 'role_key']);
  RETURN jsonb_build_object('content_id', p_content_id, 'ref', v_c.ref, 'round', v_round, 'opened_task_id', v_new);
END $function$;
REVOKE ALL ON FUNCTION public."mos_content_request_caption"(p_content_id uuid, p_note text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_content_request_caption"(p_content_id uuid, p_note text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_content_writing_hash(p_content_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT md5(COALESCE((
    SELECT string_agg(fk.k || '=' || COALESCE(c.data ->> fk.k, ''), '|' ORDER BY fk.k)
      FROM public.mos_content c
      JOIN public.mos_content_types ct ON ct.id = c.content_type_id
      CROSS JOIN LATERAL (
        SELECT DISTINCT COALESCE(f ->> 'key', f #>> '{}') AS k
          FROM jsonb_array_elements(COALESCE(ct.field_schema, '[]'::jsonb)) f) fk
     WHERE c.id = p_content_id
       AND fk.k IS NOT NULL
       AND fk.k NOT IN ('caption','hashtags','notes','caption_confirmed_text','caption_confirmed_at','caption_confirmed_hash','caption_confirmed_by_writer_at')
  ), '')
  || '#' || COALESCE((SELECT c.title FROM public.mos_content c WHERE c.id = p_content_id), ''));
$function$;
REVOKE ALL ON FUNCTION public."mos_content_writing_hash"(p_content_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_content_writing_hash"(p_content_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_creative_job_cancel(p_job_id uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  UPDATE public.mos_creative_jobs SET status = 'cancelled', error_kind = 'cancelled', finished_at = now()
   WHERE id = p_job_id AND status = 'queued';
$function$;
REVOKE ALL ON FUNCTION public."mos_creative_job_cancel"(p_job_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_creative_job_cancel"(p_job_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_creative_job_claim_next(p_worker_id text)
 RETURNS TABLE(job_id uuid, content_id uuid, kind text, params jsonb, requested_by uuid, attempts integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE r public.mos_creative_jobs%ROWTYPE;
BEGIN
  SELECT * INTO r FROM public.mos_creative_jobs
   WHERE status = 'queued' ORDER BY created_at
   FOR UPDATE SKIP LOCKED LIMIT 1;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE public.mos_creative_jobs
     SET status = 'running', started_at = now(), worker_id = p_worker_id,
         lease_expires_at = now() + interval '10 minutes', attempts = r.attempts + 1
   WHERE id = r.id;
  job_id := r.id; content_id := r.content_id; kind := r.kind; params := r.params;
  requested_by := r.requested_by; attempts := r.attempts + 1;
  RETURN NEXT;
END;
$function$;
REVOKE ALL ON FUNCTION public."mos_creative_job_claim_next"(p_worker_id text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_creative_job_claim_next"(p_worker_id text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_creative_job_complete(p_job_id uuid, p_result jsonb, p_roles jsonb, p_cost_usd numeric)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  UPDATE public.mos_creative_jobs
     SET status = 'completed', result = p_result, roles = p_roles, cost_usd = p_cost_usd,
         error = NULL, error_kind = NULL, finished_at = now(), lease_expires_at = NULL
   WHERE id = p_job_id AND status = 'running';
$function$;
REVOKE ALL ON FUNCTION public."mos_creative_job_complete"(p_job_id uuid, p_result jsonb, p_roles jsonb, p_cost_usd numeric) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_creative_job_complete"(p_job_id uuid, p_result jsonb, p_roles jsonb, p_cost_usd numeric) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_creative_job_enqueue(p_content_id uuid, p_kind text, p_params jsonb, p_requested_by uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_id uuid;
BEGIN
  INSERT INTO public.mos_creative_jobs (content_id, kind, params, requested_by)
  VALUES (p_content_id, p_kind, COALESCE(p_params, '{}'::jsonb), p_requested_by)
  RETURNING id INTO v_id;
  RETURN v_id;
EXCEPTION
  WHEN unique_violation THEN RAISE EXCEPTION 'active_job_exists';
END;
$function$;
REVOKE ALL ON FUNCTION public."mos_creative_job_enqueue"(p_content_id uuid, p_kind text, p_params jsonb, p_requested_by uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_creative_job_enqueue"(p_content_id uuid, p_kind text, p_params jsonb, p_requested_by uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_creative_job_fail(p_job_id uuid, p_error text, p_error_kind text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  UPDATE public.mos_creative_jobs
     SET status = CASE WHEN attempts < max_attempts AND p_error_kind IN ('provider','transient')
                    THEN 'queued' ELSE 'failed' END,
         error = LEFT(COALESCE(p_error, 'unknown'), 2000),
         error_kind = COALESCE(p_error_kind, 'unknown'),
         worker_id = CASE WHEN attempts < max_attempts AND p_error_kind IN ('provider','transient')
                    THEN NULL ELSE worker_id END,
         lease_expires_at = NULL,
         finished_at = CASE WHEN attempts < max_attempts AND p_error_kind IN ('provider','transient')
                    THEN NULL ELSE now() END
   WHERE id = p_job_id AND status = 'running';
$function$;
REVOKE ALL ON FUNCTION public."mos_creative_job_fail"(p_job_id uuid, p_error text, p_error_kind text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_creative_job_fail"(p_job_id uuid, p_error text, p_error_kind text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_creative_job_stage(p_job_id uuid, p_stage text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$ UPDATE public.mos_creative_jobs SET stage = p_stage WHERE id = p_job_id AND status = 'running'; $function$;
REVOKE ALL ON FUNCTION public."mos_creative_job_stage"(p_job_id uuid, p_stage text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_creative_job_stage"(p_job_id uuid, p_stage text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_creative_jobs_watchdog()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE n int;
BEGIN
  UPDATE public.mos_creative_jobs
     SET status = 'failed', error = 'watchdog: lease expired while running',
         error_kind = 'watchdog', finished_at = now()
   WHERE status = 'running' AND lease_expires_at < now();
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$function$;
REVOKE ALL ON FUNCTION public."mos_creative_jobs_watchdog"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_creative_jobs_watchdog"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_creative_package_next_version(p_content_id uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$ SELECT COALESCE(max(version), 0) + 1 FROM public.mos_creative_packages WHERE content_id = p_content_id; $function$;
REVOKE ALL ON FUNCTION public."mos_creative_package_next_version"(p_content_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_creative_package_next_version"(p_content_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_creative_package_patch(p_package_id uuid, p_path text[], p_value jsonb)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$ UPDATE public.mos_creative_packages SET base = jsonb_set(base, p_path, p_value, true), updated_at = now() WHERE id = p_package_id; $function$;
REVOKE ALL ON FUNCTION public."mos_creative_package_patch"(p_package_id uuid, p_path text[], p_value jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_creative_package_patch"(p_package_id uuid, p_path text[], p_value jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_creative_window_metrics(p_ad_row_id uuid, p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object(
    'spend',       COALESCE(sum(m.spend), 0),
    'impressions', COALESCE(sum(m.impressions), 0),
    'clicks',      COALESCE(sum(m.clicks), 0),
    'leads',       COALESCE(sum(m.leads), 0),
    'reach',       COALESCE(sum(m.reach), 0),
    'frequency',   COALESCE(max(m.frequency), 0),
    'cpl',         CASE WHEN COALESCE(sum(m.leads), 0) > 0
                        THEN COALESCE(sum(m.spend), 0) / sum(m.leads) END,
    'ctr',         CASE WHEN COALESCE(sum(m.impressions), 0) > 0
                        THEN (COALESCE(sum(m.clicks), 0)::numeric / sum(m.impressions)) * 100 END,
    'cpm',         CASE WHEN COALESCE(sum(m.impressions), 0) > 0
                        THEN (COALESCE(sum(m.spend), 0) / sum(m.impressions)) * 1000 END)
    FROM public.mos_ad_metrics_daily m
   WHERE m.ad_row_id = p_ad_row_id
     AND (p_from IS NULL OR m.day >= p_from)
     AND (p_to   IS NULL OR m.day <= p_to);
$function$;
REVOKE ALL ON FUNCTION public."mos_creative_window_metrics"(p_ad_row_id uuid, p_from date, p_to date) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_creative_window_metrics"(p_ad_row_id uuid, p_from date, p_to date) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_day_start(p_day date)
 RETURNS timestamp with time zone
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT (p_day::timestamp AT TIME ZONE 'Asia/Riyadh');
$function$;
REVOKE ALL ON FUNCTION public."mos_day_start"(p_day date) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.mos_dispatch_sweep()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  RETURN public.mos_refill(NULL);
END $function$;
REVOKE ALL ON FUNCTION public."mos_dispatch_sweep"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_dispatch_sweep"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_exception_is_platform_rejection(p_bundle_status text, p_bundle_error text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT COALESCE(p_bundle_status, '') ~* '(reject|denied|refus|violat|policy|disapprov)'
      OR COALESCE(p_bundle_error,  '') ~* '(reject|denied|refus|violat|policy|disapprov)';
$function$;
REVOKE ALL ON FUNCTION public."mos_exception_is_platform_rejection"(p_bundle_status text, p_bundle_error text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.mos_infer_ad_from_greeting(p_body text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_text    text := btrim(COALESCE(p_body, ''));
  v_named   text;
  v_key     text;
  v_matches jsonb;
  v_n       int;
  v_first   jsonb;
BEGIN
  -- One line, exactly the button's shape. Free text that merely mentions a
  -- project is not the greeting and is never attributed.
  IF v_text = '' OR strpos(v_text, chr(10)) > 0 OR strpos(v_text, chr(13)) > 0 THEN
    RETURN NULL;
  END IF;
  v_named := substring(v_text FROM '^مهتم[[:space:]]+بمشروع[[:space:]]+(.+)$');
  v_named := btrim(regexp_replace(COALESCE(v_named, ''), '[.!؟?،,]+$', ''));
  IF v_named = '' THEN RETURN NULL; END IF;
  v_key := public.wassell_search_norm(v_named);

  SELECT COALESCE(jsonb_agg(to_jsonb(m) ORDER BY m.execution_id), '[]'::jsonb)
    INTO v_matches
  FROM (
    SELECT DISTINCT ON (e.id)
           e.id AS execution_id, e.campaign_id, e.platform, e.platform_campaign_id,
           c.name AS campaign_name,
           COALESCE(c.project_id, NULLIF(c.project_ids->>0, '')::uuid) AS project_id
      FROM public.mos_execution_ads a
      JOIN public.mos_campaign_executions e ON e.id = a.execution_id
      JOIN public.mos_campaigns c           ON c.id = e.campaign_id
      JOIN public.v_all_projects pr
        ON pr.id = COALESCE(c.project_id, NULLIF(c.project_ids->>0, '')::uuid)
     WHERE a.archived_at IS NULL AND a.status = 'running' AND a.platform_ad_id IS NOT NULL
       AND e.archived_at IS NULL AND e.status = 'running'
       AND c.archived_at IS NULL
       AND (public.wassell_search_norm(pr.project_name) = v_key
            OR public.wassell_search_norm(btrim(split_part(pr.project_name, ' - ', 1))) = v_key)
     ORDER BY e.id
  ) m;

  v_n := jsonb_array_length(v_matches);
  IF v_n = 0 THEN RETURN NULL; END IF;
  -- Two live campaigns answer to the same name: we cannot tell which, so we
  -- name neither. The lead is still onboarded, just not attributed.
  IF (SELECT count(DISTINCT x->>'campaign_id') FROM jsonb_array_elements(v_matches) x) > 1 THEN
    RETURN NULL;
  END IF;

  v_first := v_matches->0;
  RETURN jsonb_build_object(
    'ad_id', NULL, 'ad_name', NULL, 'ad_set_id', NULL, 'ad_set_name', NULL, 'content_id', NULL,
    -- Two executions of one campaign: the campaign is known, the execution is not.
    'execution_id',         CASE WHEN v_n = 1 THEN v_first->'execution_id' END,
    'platform_campaign_id', CASE WHEN v_n = 1 THEN v_first->'platform_campaign_id' END,
    'platform',      v_first->'platform',
    'campaign_id',   v_first->'campaign_id',
    'campaign_name', v_first->'campaign_name',
    'project_id',    v_first->'project_id',
    'inferred',      true,
    'inferred_from', 'greeting',
    'matched_name',  v_named,
    'resolved_at',   now());
END $function$;
REVOKE ALL ON FUNCTION public."mos_infer_ad_from_greeting"(p_body text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_infer_ad_from_greeting"(p_body text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_is_working_day(p_day date)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT p_day IS NOT NULL
     AND NOT (EXTRACT(dow FROM p_day)::int = ANY (public.mos_weekend_days()))
     AND NOT EXISTS (SELECT 1 FROM public.mos_holidays h WHERE h.day = p_day);
$function$;
REVOKE ALL ON FUNCTION public."mos_is_working_day"(p_day date) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_is_working_day"(p_day date) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_item_executable(p_task_id uuid, p_reservation_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT public.mos_item_readiness(p_task_id, p_reservation_id) IN ('ready','reserved_future');
$function$;
REVOKE ALL ON FUNCTION public."mos_item_executable"(p_task_id uuid, p_reservation_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_item_executable"(p_task_id uuid, p_reservation_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_item_readiness(p_task_id uuid, p_reservation_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  t     public.workflow_role_tasks%ROWTYPE;
  r     public.mos_task_reservations%ROWTYPE;
  v_st  text; v_sid uuid; v_first text; v_pred text; v_day date;
BEGIN
  IF p_task_id IS NOT NULL THEN
    SELECT * INTO t FROM public.workflow_role_tasks WHERE id = p_task_id;
    IF NOT FOUND THEN RETURN 'inactive'; END IF;
    IF t.blocked THEN RETURN 'blocked'; END IF;
    IF public.mos_subject_inactive(t.subject_table, t.subject_id) THEN RETURN 'inactive'; END IF;
    IF t.scheduled_start IS NOT NULL AND t.scheduled_start > public.mos_perf_today() THEN RETURN 'reserved_future'; END IF;
    RETURN 'ready';
  END IF;

  SELECT * INTO r FROM public.mos_task_reservations WHERE id = p_reservation_id;
  IF NOT FOUND THEN RETURN 'inactive'; END IF;
  v_st  := CASE WHEN r.row_id IS NOT NULL THEN 'mos_content_rows' ELSE 'mos_content' END;
  v_sid := COALESCE(r.row_id, r.content_id);
  IF v_sid IS NULL THEN RETURN 'awaiting:materialise'; END IF;    -- deferred paid shell
  IF public.mos_subject_inactive(v_st, v_sid) THEN RETURN 'inactive'; END IF;

  SELECT e.elem ->> 'key' INTO v_first
    FROM public.workflow_versions v,
         LATERAL jsonb_array_elements(v.definition -> 'metadata' -> 'steps') WITH ORDINALITY e(elem, ord)
   WHERE v.id = public.mos_subject_version_id(v_st, v_sid)
   ORDER BY e.ord LIMIT 1;

  IF r.step_key IS DISTINCT FROM v_first
     OR EXISTS (SELECT 1 FROM public.workflow_role_tasks x
                 WHERE x.subject_table = v_st AND x.subject_id = v_sid) THEN
    SELECT prev.elem ->> 'key' INTO v_pred
      FROM public.workflow_versions v,
           LATERAL jsonb_array_elements(v.definition -> 'metadata' -> 'steps') WITH ORDINALITY cur(elem, ord),
           LATERAL jsonb_array_elements(v.definition -> 'metadata' -> 'steps') WITH ORDINALITY prev(elem, ord)
     WHERE v.id = public.mos_subject_version_id(v_st, v_sid)
       AND cur.elem ->> 'key' = r.step_key AND prev.ord = cur.ord - 1
     LIMIT 1;
    RETURN 'awaiting:' || COALESCE(v_pred, 'previous');
  END IF;

  v_day := r.planned_start;
  IF v_day > public.mos_perf_today() THEN RETURN 'reserved_future'; END IF;
  RETURN 'ready';
END $function$;
REVOKE ALL ON FUNCTION public."mos_item_readiness"(p_task_id uuid, p_reservation_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_item_readiness"(p_task_id uuid, p_reservation_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_leave_decide(p_leave_id uuid, p_approve boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_leave public.mos_leaves%ROWTYPE;
  v_shift interval;
BEGIN
  PERFORM public.mos_ledger_lock();

  IF NOT public.wassell_mos_can('manage_performance') THEN
    RAISE EXCEPTION 'MOS:NOT_ALLOWED' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO v_leave FROM public.mos_leaves WHERE id = p_leave_id FOR UPDATE;
  IF NOT FOUND OR v_leave.status <> 'requested' THEN RAISE EXCEPTION 'MOS:LEAVE_NOT_PENDING'; END IF;
  UPDATE public.mos_leaves
     SET status = CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,
         approved_by = public.wassell_app_user_id(auth.uid())
   WHERE id = p_leave_id;
  IF p_approve THEN
    v_shift := v_leave.end_at - v_leave.start_at;
    UPDATE public.workflow_role_tasks
       SET due_at = due_at + v_shift, updated_at = now()
     WHERE status = 'open' AND assignee_user_id = v_leave.user_id
       AND due_at IS NOT NULL AND due_at >= v_leave.start_at;
    UPDATE public.mos_manual_tasks
       SET due_at = due_at + v_shift, updated_at = now()
     WHERE status = 'open' AND assignee_user_id = v_leave.user_id
       AND due_at IS NOT NULL AND due_at >= v_leave.start_at;
  END IF;
END $function$;
REVOKE ALL ON FUNCTION public."mos_leave_decide"(p_leave_id uuid, p_approve boolean) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_leave_decide"(p_leave_id uuid, p_approve boolean) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_leave_request(p_start timestamp with time zone, p_end timestamp with time zone, p_kind text, p_note text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user uuid := public.wassell_app_user_id(auth.uid());
  v_id   uuid;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'MOS:NOT_ALLOWED' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_end <= p_start THEN RAISE EXCEPTION 'MOS:BAD_RANGE'; END IF;
  INSERT INTO public.mos_leaves (user_id, start_at, end_at, kind, note)
  VALUES (v_user, p_start, p_end,
          CASE WHEN p_kind IN ('annual','sick','other') THEN p_kind ELSE 'other' END, p_note)
  RETURNING id INTO v_id;
  RETURN v_id;
END $function$;
REVOKE ALL ON FUNCTION public."mos_leave_request"(p_start timestamp with time zone, p_end timestamp with time zone, p_kind text, p_note text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_leave_request"(p_start timestamp with time zone, p_end timestamp with time zone, p_kind text, p_note text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_ledger_bucket(p_version_id uuid, p_step_key text, p_content_bucket text)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT CASE WHEN public.mos_step_is_approval(p_version_id, p_step_key)
              THEN 'approvals' ELSE COALESCE(p_content_bucket, 'post') END;
$function$;
REVOKE ALL ON FUNCTION public."mos_ledger_bucket"(p_version_id uuid, p_step_key text, p_content_bucket text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_ledger_bucket"(p_version_id uuid, p_step_key text, p_content_bucket text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_ledger_lock()
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT pg_advisory_xact_lock(hashtext('mos_work_ledger'));
$function$;
REVOKE ALL ON FUNCTION public."mos_ledger_lock"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_ledger_lock"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_manual_task_bucket(p_user_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM public.users u
                  JOIN public.roles r
                    ON r.key IN ('mos_montage','mos_writer','mos_ops_supervisor')
                   AND r.id::text IN (SELECT e ->> 'role_id'
                                        FROM jsonb_array_elements(COALESCE(u.role_assignments, '[]'::jsonb)) e)
                 WHERE u.id = p_user_id)
    THEN (SELECT b.bucket FROM (VALUES ('post'), ('video')) b(bucket)
           ORDER BY public.mos_user_daily_slots(p_user_id, b.bucket) DESC, b.bucket
           LIMIT 1)
    ELSE 'approvals' END;
$function$;
REVOKE ALL ON FUNCTION public."mos_manual_task_bucket"(p_user_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_manual_task_bucket"(p_user_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_meta_ad_enqueue(p_job_id uuid, p_phase text, p_event_id uuid, p_content_id uuid, p_content_title text, p_ad_row_id uuid, p_execution_id uuid, p_ad_set_id uuid, p_platform_adset_id text, p_ad_set_name text, p_approved_by_auth_uid uuid, p_approved_by_user_id uuid, p_approved_caption jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_row     uuid := COALESCE(p_ad_row_id, CASE WHEN p_event_id IS NULL THEN NULL ELSE public.mos_meta_ad_row_id(p_event_id) END);
  v_ad      record;
  v_state   text;
  v_hash    text;
  v_live    record;
  v_auto    jsonb;
  v_reason  text;
BEGIN
  IF auth.uid() IS NOT NULL THEN
    RAISE EXCEPTION 'MOS:NOT_ALLOWED' USING ERRCODE = 'insufficient_privilege';   -- service only
  END IF;
  IF p_phase NOT IN ('caption','create') THEN
    RAISE EXCEPTION 'MOS:BAD_PHASE %', p_phase USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_phase = 'create' AND NULLIF(btrim(COALESCE(p_approved_caption ->> 'text', '')), '') IS NULL THEN
    RAISE EXCEPTION 'MOS:NO_APPROVED_PAYLOAD a create job must carry the approved caption'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF v_row IS NULL THEN
    RAISE EXCEPTION 'MOS:NO_AD_ROW neither an ad row nor an event id to derive one' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  -- the hash the DATABASE computes, so every comparison uses one function
  v_hash := CASE WHEN p_phase = 'create' THEN public.mos_caption_hash(p_approved_caption ->> 'text') END;

  -- (i) ensure the ad row exists (deterministic id when there was no placeholder)
  INSERT INTO public.mos_execution_ads (id, execution_id, ad_set_id, content_id, label, status, creative)
  VALUES (v_row, p_execution_id, p_ad_set_id, p_content_id, p_content_title, 'waiting', '{}'::jsonb)
  ON CONFLICT (id) DO NOTHING;

  -- (ii) lock it
  SELECT ea.id, ea.platform_ad_id, ea.status, ea.creative, ea.creative -> 'auto_ad' AS auto_ad
    INTO v_ad FROM public.mos_execution_ads ea WHERE ea.id = v_row FOR UPDATE;
  v_state := COALESCE(v_ad.auto_ad ->> 'state', '');

  -- (iii) replay: this exact job already exists → touch nothing
  IF EXISTS (SELECT 1 FROM public.generation_jobs g WHERE g.id = p_job_id) THEN
    RETURN jsonb_build_object('enqueued', false, 'reason', 'replay', 'job_id', p_job_id,
                              'ad_row_id', v_row, 'ad_state', v_state);
  END IF;

  -- (iv) phase-specific admission
  -- already produced? (create: built; caption: caption written or beyond)
  IF p_phase = 'create' AND (v_ad.platform_ad_id IS NOT NULL
        OR (v_state IN ('creating','created') AND COALESCE(v_ad.auto_ad ->> 'phase', 'create') = 'create')) THEN
    IF v_ad.auto_ad ->> 'approval_hash' IS NOT DISTINCT FROM v_hash THEN
      RETURN jsonb_build_object('enqueued', false, 'reason', 'already_done', 'job_id', v_ad.auto_ad ->> 'job_id',
                                'ad_row_id', v_row, 'ad_state', v_state);
    END IF;
    RETURN jsonb_build_object('enqueued', false, 'reason', 'superseded', 'detail', 'built_with_other_caption',
                              'ad_row_id', v_row, 'ad_state', v_state);
  END IF;
  IF p_phase = 'caption' AND (v_ad.platform_ad_id IS NOT NULL OR v_state IN ('caption_review','creating','created')) THEN
    RETURN jsonb_build_object('enqueued', false, 'reason', 'already_done', 'ad_row_id', v_row, 'ad_state', v_state);
  END IF;

  -- being performed by a live job of the SAME phase (and, for create, the same approved payload)?
  SELECT g.id, g.params INTO v_live
    FROM public.generation_jobs g
   WHERE g.kind = 'meta-ad' AND g.status IN ('queued','running')
     AND g.params ->> 'ad_row_id' = v_row::text
     AND COALESCE(g.params ->> 'phase', 'caption') = p_phase
   ORDER BY g.created_at DESC LIMIT 1;
  IF v_live.id IS NOT NULL THEN
    IF p_phase = 'create' AND (v_live.params -> 'approved_caption' ->> 'hash') IS DISTINCT FROM v_hash THEN
      RETURN jsonb_build_object('enqueued', false, 'reason', 'superseded', 'detail', 'superseded_by_job:' || v_live.id,
                                'job_id', v_live.id, 'ad_row_id', v_row, 'ad_state', v_state);
    END IF;
    RETURN jsonb_build_object('enqueued', false, 'reason', 'satisfied_by', 'job_id', v_live.id,
                              'ad_row_id', v_row, 'ad_state', v_state);
  END IF;

  -- ready to start? (a live job of ANOTHER phase is neither a satisfaction nor a blocker)
  v_reason := NULL;
  IF p_phase = 'create' AND v_state NOT IN ('', 'caption_review', 'failed', 'queued') THEN v_reason := 'wrong_state:' || v_state; END IF;
  IF p_phase = 'caption' AND v_state NOT IN ('', 'failed') THEN v_reason := 'wrong_state:' || v_state; END IF;
  IF v_state = 'queued' AND COALESCE(v_ad.auto_ad ->> 'phase', '') <> p_phase
     AND EXISTS (SELECT 1 FROM public.generation_jobs g WHERE g.id::text = v_ad.auto_ad ->> 'job_id' AND g.status IN ('queued','running')) THEN
    v_reason := 'retry_later';     -- the predecessor phase is queued and has not produced its output yet
  END IF;
  IF v_reason IS NOT NULL THEN
    RETURN jsonb_build_object('enqueued', false, 'reason', CASE WHEN v_reason = 'retry_later' THEN 'retry_later' ELSE 'retry_later' END,
                              'detail', v_reason, 'ad_row_id', v_row, 'ad_state', v_state);
  END IF;

  -- (v) admit: the job, then the reset — same transaction, gated on the same insert
  INSERT INTO public.generation_jobs (id, record_id, message_id, generation_id, user_id, kind, status, prompt, params)
  VALUES (p_job_id, p_content_id, v_row::text, NULL, p_approved_by_auth_uid, 'meta-ad', 'queued', NULL,
          jsonb_build_object('content_id', p_content_id, 'ad_row_id', v_row, 'execution_id', p_execution_id,
                             'ad_set_id', p_ad_set_id, 'platform_adset_id', p_platform_adset_id,
                             'ad_set_name', p_ad_set_name, 'approved_by_user_id', p_approved_by_user_id,
                             'phase', p_phase, 'event_id', p_event_id,
                             'approved_caption', CASE WHEN p_phase = 'create'
                                                      THEN p_approved_caption || jsonb_build_object('hash', v_hash)
                                                      ELSE NULL END))
  ON CONFLICT (id) DO NOTHING;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('enqueued', false, 'reason', 'replay', 'job_id', p_job_id, 'ad_row_id', v_row, 'ad_state', v_state);
  END IF;

  v_auto := COALESCE(v_ad.auto_ad, '{}'::jsonb)
            || jsonb_build_object('state', 'queued', 'phase', p_phase, 'job_id', p_job_id, 'queued_at', now(),
                                  'approved_by_user_id', p_approved_by_user_id, 'error', NULL,
                                  'approval_hash', v_hash, 'approval_scope', 'caption', 'event_id', p_event_id);
  UPDATE public.mos_execution_ads
     SET content_id = COALESCE(p_content_id, content_id),
         ad_set_id  = COALESCE(p_ad_set_id, ad_set_id),
         status     = 'waiting',
         creative   = COALESCE(creative, '{}'::jsonb)
                      || CASE WHEN p_phase = 'create'
                              THEN jsonb_build_object('primary_text', p_approved_caption ->> 'text',
                                                      'message', p_approved_caption ->> 'text')
                              ELSE '{}'::jsonb END
                      || jsonb_build_object('auto_ad', v_auto),
         updated_at = now()
   WHERE id = v_row;

  RETURN jsonb_build_object('enqueued', true, 'reason', 'enqueued', 'job_id', p_job_id, 'ad_row_id', v_row, 'ad_state', 'queued');
END $function$;
REVOKE ALL ON FUNCTION public."mos_meta_ad_enqueue"(p_job_id uuid, p_phase text, p_event_id uuid, p_content_id uuid, p_content_title text, p_ad_row_id uuid, p_execution_id uuid, p_ad_set_id uuid, p_platform_adset_id text, p_ad_set_name text, p_approved_by_auth_uid uuid, p_approved_by_user_id uuid, p_approved_caption jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_meta_ad_enqueue"(p_job_id uuid, p_phase text, p_event_id uuid, p_content_id uuid, p_content_title text, p_ad_row_id uuid, p_execution_id uuid, p_ad_set_id uuid, p_platform_adset_id text, p_ad_set_name text, p_approved_by_auth_uid uuid, p_approved_by_user_id uuid, p_approved_caption jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_meta_ad_row_id(p_event_id uuid)
 RETURNS uuid
 LANGUAGE sql
 IMMUTABLE
AS $function$ SELECT md5('meta-ad-row:' || p_event_id::text)::uuid $function$;
REVOKE ALL ON FUNCTION public."mos_meta_ad_row_id"(p_event_id uuid) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.mos_meta_ad_status(p text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT CASE upper(coalesce(p,''))
    WHEN 'ACTIVE'          THEN 'running'
    WHEN 'PAUSED'          THEN 'paused'
    WHEN 'CAMPAIGN_PAUSED' THEN 'paused'
    WHEN 'ADSET_PAUSED'    THEN 'paused'
    WHEN 'DISAPPROVED'     THEN 'paused'
    WHEN 'ARCHIVED'        THEN 'paused'
    WHEN 'DELETED'         THEN 'paused'
    ELSE 'waiting' END;
$function$;
REVOKE ALL ON FUNCTION public."mos_meta_ad_status"(p text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.mos_meta_exec_status(p text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT CASE upper(coalesce(p,''))
    WHEN 'ACTIVE'          THEN 'running'
    WHEN 'PAUSED'          THEN 'paused'
    WHEN 'CAMPAIGN_PAUSED' THEN 'paused'
    WHEN 'ADSET_PAUSED'    THEN 'paused'
    WHEN 'ARCHIVED'        THEN 'ended'
    WHEN 'DELETED'         THEN 'ended'
    ELSE 'draft' END;
$function$;
REVOKE ALL ON FUNCTION public."mos_meta_exec_status"(p text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.mos_meta_force_reresolve_execution(p_execution_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_count int := 0;
BEGIN
  UPDATE public.chat_messages cm
  SET meta = jsonb_set(
        cm.meta, '{ad,resolved}',
        (SELECT to_jsonb(r) - 'project_ids' || jsonb_build_object('resolved_at', now())
         FROM public.mos_resolve_ad(cm.meta->'ad'->>'ad_id') r LIMIT 1),
        true)
  WHERE cm.meta->'ad'->>'ad_id' IN (
          SELECT a.platform_ad_id FROM public.mos_execution_ads a
          WHERE a.execution_id = p_execution_id AND a.platform_ad_id IS NOT NULL
        )
    AND EXISTS (SELECT 1 FROM public.mos_resolve_ad(cm.meta->'ad'->>'ad_id'));
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END; $function$;
REVOKE ALL ON FUNCTION public."mos_meta_force_reresolve_execution"(p_execution_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_meta_force_reresolve_execution"(p_execution_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_meta_job_id(p_event_id uuid)
 RETURNS uuid
 LANGUAGE sql
 IMMUTABLE
AS $function$ SELECT md5('meta-ad:' || p_event_id::text)::uuid $function$;
REVOKE ALL ON FUNCTION public."mos_meta_job_id"(p_event_id uuid) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.mos_meta_sync_apply(p_account_id text, p_holder_name text, p_currency text, p_campaigns jsonb, p_ad_sets jsonb, p_ads jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_holder_ref text := 'meta-sync:act_' || p_account_id;
  v_holder     uuid;
  rec          jsonb;
  v_exec       uuid;
  v_adset      uuid;
  v_healed     int := 0;
  v_h          int;
  v_pruned_ads int := 0;
  v_pruned_sets int := 0;
  v_pruned_execs int := 0;
  v_camp_ids   text[] := '{}';
  v_adset_ids  text[] := '{}';
  v_ad_ids     text[] := '{}';
  aid          text;
BEGIN
  SELECT id INTO v_holder FROM mos_campaigns WHERE ref = v_holder_ref;
  IF v_holder IS NULL THEN
    INSERT INTO mos_campaigns (ref, name, kind, objective, status, note)
    VALUES (v_holder_ref, p_holder_name, 'paid', 'leads', 'active',
            'Auto-created holder for Meta-synced campaigns. Link each execution to its real project campaign.')
    RETURNING id INTO v_holder;
  END IF;

  FOR rec IN SELECT value FROM jsonb_array_elements(coalesce(p_campaigns,'[]'::jsonb)) AS t(value) LOOP
    v_camp_ids := array_append(v_camp_ids, rec->>'id');
    -- campaign_id NOT overwritten on update: preserve a human's project link.
    UPDATE mos_campaign_executions SET
      label       = rec->>'name',
      status      = mos_meta_exec_status(rec->>'status'),
      budget      = NULLIF(coalesce(rec->>'daily_budget', rec->>'lifetime_budget'),'')::numeric / 100.0,
      spend       = NULLIF(rec->>'spend','')::numeric,
      impressions = NULLIF(rec->>'impressions','')::int,
      clicks      = NULLIF(rec->>'clicks','')::int,
      leads       = NULLIF(rec->>'leads','')::int,
      source      = 'api',
      updated_at  = now()
    WHERE platform = 'meta' AND platform_campaign_id = rec->>'id'
    RETURNING id INTO v_exec;

    IF v_exec IS NULL THEN
      INSERT INTO mos_campaign_executions
        (campaign_id, platform, platform_campaign_id, label, status, source,
         budget, spend, impressions, clicks, leads)
      VALUES (v_holder, 'meta', rec->>'id', rec->>'name',
              mos_meta_exec_status(rec->>'status'), 'api',
              NULLIF(coalesce(rec->>'daily_budget', rec->>'lifetime_budget'),'')::numeric / 100.0,
              NULLIF(rec->>'spend','')::numeric, NULLIF(rec->>'impressions','')::int,
              NULLIF(rec->>'clicks','')::int, NULLIF(rec->>'leads','')::int);
    END IF;
  END LOOP;

  FOR rec IN SELECT value FROM jsonb_array_elements(coalesce(p_ad_sets,'[]'::jsonb)) AS t(value) LOOP
    v_adset_ids := array_append(v_adset_ids, rec->>'id');
    SELECT id INTO v_exec FROM mos_campaign_executions
      WHERE platform = 'meta' AND platform_campaign_id = rec->>'campaign_id';
    IF v_exec IS NULL THEN CONTINUE; END IF;

    UPDATE mos_ad_sets SET
      execution_id = v_exec,
      name         = rec->>'name',
      status       = CASE WHEN mos_meta_exec_status(rec->>'status') = 'running' THEN 'active' ELSE 'paused' END,
      updated_at   = now()
    WHERE platform_adset_id = rec->>'id'
    RETURNING id INTO v_adset;

    IF v_adset IS NULL THEN
      INSERT INTO mos_ad_sets (execution_id, name, platform_adset_id, status)
      VALUES (v_exec, rec->>'name', rec->>'id',
              CASE WHEN mos_meta_exec_status(rec->>'status') = 'running' THEN 'active' ELSE 'paused' END);
    END IF;
  END LOOP;

  FOR rec IN SELECT value FROM jsonb_array_elements(coalesce(p_ads,'[]'::jsonb)) AS t(value) LOOP
    v_ad_ids := array_append(v_ad_ids, rec->>'id');
    SELECT id INTO v_exec FROM mos_campaign_executions
      WHERE platform = 'meta' AND platform_campaign_id = rec->>'campaign_id';
    IF v_exec IS NULL THEN CONTINUE; END IF;
    SELECT id INTO v_adset FROM mos_ad_sets WHERE platform_adset_id = rec->>'adset_id';

    UPDATE mos_execution_ads SET
      execution_id = v_exec,
      ad_set_id    = v_adset,
      label        = rec->>'name',
      status       = mos_meta_ad_status(rec->>'status'),
      spend        = NULLIF(rec->>'spend','')::numeric,
      impressions  = NULLIF(rec->>'impressions','')::int,
      clicks       = NULLIF(rec->>'clicks','')::int,
      leads        = NULLIF(rec->>'leads','')::int,
      updated_at   = now()
    WHERE platform_ad_id = rec->>'id';

    IF NOT FOUND THEN
      INSERT INTO mos_execution_ads
        (execution_id, ad_set_id, platform_ad_id, label, status, spend, impressions, clicks, leads)
      VALUES (v_exec, v_adset, rec->>'id', rec->>'name', mos_meta_ad_status(rec->>'status'),
              NULLIF(rec->>'spend','')::numeric, NULLIF(rec->>'impressions','')::int,
              NULLIF(rec->>'clicks','')::int, NULLIF(rec->>'leads','')::int);
    END IF;
  END LOOP;

  WITH d AS (
    DELETE FROM mos_execution_ads a USING mos_campaign_executions e
    WHERE a.execution_id = e.id AND e.campaign_id = v_holder AND e.platform = 'meta'
      AND a.platform_ad_id IS NOT NULL AND NOT (a.platform_ad_id = ANY(v_ad_ids))
    RETURNING 1) SELECT count(*) INTO v_pruned_ads FROM d;

  WITH d AS (
    DELETE FROM mos_ad_sets s USING mos_campaign_executions e
    WHERE s.execution_id = e.id AND e.campaign_id = v_holder AND e.platform = 'meta'
      AND s.platform_adset_id IS NOT NULL AND NOT (s.platform_adset_id = ANY(v_adset_ids))
    RETURNING 1) SELECT count(*) INTO v_pruned_sets FROM d;

  WITH d AS (
    DELETE FROM mos_campaign_executions e
    WHERE e.campaign_id = v_holder AND e.platform = 'meta'
      AND e.platform_campaign_id IS NOT NULL AND NOT (e.platform_campaign_id = ANY(v_camp_ids))
    RETURNING 1) SELECT count(*) INTO v_pruned_execs FROM d;

  FOREACH aid IN ARRAY v_ad_ids LOOP
    v_h := public.mos_reresolve_first_touch(aid);
    v_healed := v_healed + coalesce(v_h, 0);
  END LOOP;

  INSERT INTO mos_meta_sync_state (ad_account_id, holder_campaign_id, currency, last_synced_at, last_result, last_error)
  VALUES (p_account_id, v_holder, p_currency, now(),
          jsonb_build_object(
            'campaigns', jsonb_array_length(coalesce(p_campaigns,'[]'::jsonb)),
            'ad_sets',   jsonb_array_length(coalesce(p_ad_sets,'[]'::jsonb)),
            'ads',       jsonb_array_length(coalesce(p_ads,'[]'::jsonb)),
            'healed',    v_healed,
            'pruned_ads', v_pruned_ads, 'pruned_ad_sets', v_pruned_sets, 'pruned_executions', v_pruned_execs),
          NULL)
  ON CONFLICT (ad_account_id) DO UPDATE SET
    holder_campaign_id = EXCLUDED.holder_campaign_id,
    currency           = EXCLUDED.currency,
    last_synced_at     = EXCLUDED.last_synced_at,
    last_result        = EXCLUDED.last_result,
    last_error         = NULL;

  RETURN (SELECT last_result FROM mos_meta_sync_state WHERE ad_account_id = p_account_id)
         || jsonb_build_object('holder_campaign_id', v_holder);
END; $function$;
REVOKE ALL ON FUNCTION public."mos_meta_sync_apply"(p_account_id text, p_holder_name text, p_currency text, p_campaigns jsonb, p_ad_sets jsonb, p_ads jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_meta_sync_apply"(p_account_id text, p_holder_name text, p_currency text, p_campaigns jsonb, p_ad_sets jsonb, p_ads jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_meta_sync_state_touch()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN NEW.updated_at := now(); RETURN NEW; END; $function$;
REVOKE ALL ON FUNCTION public."mos_meta_sync_state_touch"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.mos_month_exceptions(p_month date DEFAULT NULL::date)
 RETURNS TABLE(kind text, severity text, subject_kind text, subject_id uuid, label_ar text, detail_ar text, occurred_on date, project_id uuid, campaign_id uuid, action_hint text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
WITH
  gate AS (SELECT (public.mos_caller_is_trusted_service() OR public.wassell_mos_can('read')) AS ok),
  today AS (SELECT public.mos_perf_today() AS d),

  a1 AS (
    SELECT 'row_incomplete'::text, 'blocker'::text, 'row'::text, r.id,
           'صف غير مكتمل في موعد نشره'::text,
           ('الصف فيه ' || (SELECT count(*) FROM public.mos_content c WHERE c.row_id = r.id)
             || ' منشورات وما زال عليه عمل مفتوح عند '
             || COALESCE(r.batch_day::text, '—'))::text,
           r.batch_day, r.project_id, r.campaign_id,
           'move_row_or_drop_late_post'::text
      FROM public.mos_content_rows r, today
     WHERE r.batch_day IS NOT NULL
       AND r.batch_day <= today.d
       AND (EXISTS (SELECT 1 FROM public.workflow_role_tasks t
                     WHERE t.status = 'open'
                       AND t.subject_table = 'mos_content_rows' AND t.subject_id = r.id)
         OR EXISTS (SELECT 1 FROM public.workflow_role_tasks t
                      JOIN public.mos_content c ON c.id = t.subject_id
                     WHERE t.status = 'open' AND t.subject_table = 'mos_content'
                       AND c.row_id = r.id))),

  a2 AS (
    SELECT 'changes_requested_3'::text, 'blocker'::text,
           CASE WHEN t.subject_table = 'mos_content_rows' THEN 'row' ELSE 'content' END::text,
           t.subject_id,
           'أُعيد للتعديل ثلاث مرات أو أكثر'::text,
           ('عدد مرات الإعادة: ' || count(*)::text)::text,
           max((t.closed_at AT TIME ZONE 'Asia/Riyadh')::date),
           NULL::uuid, NULL::uuid,
           'replace_or_move_row'::text
      FROM public.workflow_role_tasks t
     WHERE t.status = 'done'
       AND t.result IN ('changes_requested', 'rejected')
       AND t.subject_table IN ('mos_content','mos_content_rows')
       AND EXISTS (SELECT 1 FROM public.workflow_role_tasks o
                    WHERE o.status = 'open'
                      AND o.subject_table = t.subject_table
                      AND o.subject_id = t.subject_id)
     GROUP BY t.subject_table, t.subject_id
    HAVING count(*) >= 3),

  a3 AS (
    SELECT 'ad_failed'::text, 'blocker'::text, 'ad'::text,
           COALESCE(m.entity_id, m.ref_id, m.id),
           'فشل إنشاء إعلان'::text,
           COALESCE(NULLIF(btrim(m.details), ''), m.title)::text,
           (m.created_at AT TIME ZONE 'Asia/Riyadh')::date,
           m.project_id, m.campaign_id,
           'retry_or_replace_creative'::text
      FROM public.mos_manual_tasks m
     WHERE m.status = 'open' AND m.kind = 'ad_failed'),

  rel AS (
    SELECT r.*, t.d AS today,
           CASE
             WHEN r.due_at IS NOT NULL AND r.due_at <= now()
                  AND (r.account_id IS NULL
                       OR COALESCE(r.account_connected, false) = false
                       OR COALESCE(r.account_can_publish, false) = false)
               THEN 'account_not_connected'
             WHEN public.mos_exception_is_platform_rejection(r.bundle_status, r.bundle_error)
               THEN 'platform_rejected'
             WHEN COALESCE(r.bundle_status, '') IN ('failed','error')
                  OR NULLIF(btrim(r.bundle_error), '') IS NOT NULL
               THEN 'publish_failed'
             ELSE NULL
           END AS why
      FROM public.mos_release_v r, today t
     WHERE r.status NOT IN ('published','cancelled')),

  a456 AS (
    SELECT r.why::text, 'blocker'::text, 'release'::text, r.release_id,
           (CASE r.why
              WHEN 'account_not_connected' THEN 'الحساب غير موصول أو لا يملك صلاحية النشر'
              WHEN 'platform_rejected'     THEN 'المنصة رفضت المنشور'
              ELSE 'فشل النشر الآلي' END)::text,
           (CASE r.why
              WHEN 'account_not_connected'
                THEN 'المنصة: ' || r.platform || COALESCE(' · ' || r.account_handle, '')
              ELSE COALESCE(NULLIF(btrim(r.bundle_error), ''),
                            'حالة النشر: ' || COALESCE(r.bundle_status, '—')) END)::text,
           COALESCE((r.due_at AT TIME ZONE 'Asia/Riyadh')::date, r.today),
           r.project_id, r.campaign_id,
           (CASE r.why
              WHEN 'account_not_connected' THEN 'connect_account_then_retry'
              WHEN 'platform_rejected'     THEN 'fix_what_was_named_then_retry'
              ELSE 'retry_or_record_manually' END)::text
      FROM rel r
     WHERE r.why IS NOT NULL),

  a7 AS (
    SELECT DISTINCT 'project_sold_out'::text, 'blocker'::text, 'project'::text, p.id,
           'مشروع نفدت وحداته'::text,
           ('الوحدات المتاحة: 0 من ' ||
             COALESCE(public.try_numeric(p.data ->> 'unit_count')::text, '—'))::text,
           t.d, p.id, NULL::uuid,
           'pick_replacement_project'::text
      FROM public.records p, today t
     WHERE p.model_id = (SELECT m.id FROM public.models m WHERE m.name = 'all_projects')
       AND COALESCE(public.try_numeric(p.data ->> 'unit_count'), 0) > 0
       AND COALESCE(public.try_numeric(p.data ->> 'available_units'), 0) = 0
       AND (EXISTS (SELECT 1 FROM public.mos_content_rows r
                     WHERE r.project_id = p.id
                       AND COALESCE(r.batch_day, t.d) >= t.d)
         OR EXISTS (SELECT 1 FROM public.mos_campaigns cm
                     WHERE cm.project_id = p.id AND cm.status = 'active'
                       AND cm.archived_at IS NULL))),

  a8 AS (
    SELECT 'capacity_breach'::text, 'warning'::text, 'person'::text, l.user_id,
           'حمل يتجاوز طاقة اليوم'::text,
           ('اليوم ' || l.day::text || ' · ' || l.bucket || ' · '
             || round(sum(l.weight), 2)::text || ' من ' || cap.daily_slots::text)::text,
           l.day, NULL::uuid, NULL::uuid,
           'rebalance_or_move_a_batch'::text
      FROM public.mos_work_ledger_v l
      JOIN public.mos_user_capacity cap
        ON cap.user_id = l.user_id AND cap.bucket = l.bucket
      CROSS JOIN today t
     WHERE l.day >= t.d
       AND cap.daily_slots > 0
     GROUP BY l.user_id, l.day, l.bucket, cap.daily_slots
    HAVING sum(l.weight) > cap.daily_slots),

  a9 AS (
    SELECT 'ranking_cleared_none'::text, 'blocker'::text, 'cycle'::text, cy.id,
           'الترتيب الأسبوعي لم يرشّح أي تصميم'::text,
           COALESCE(cy.decision -> 'exception' ->> 'message_ar',
                    cy.decision -> 'exception' ->> 'message',
                    'لم يجتز أي إعلان حدّي الإنفاق والظهور، فلن يُوقَف شيء بينما تُفعَّل خمسة جديدة.')::text,
           COALESCE(cy.decision_due_on, cy.refresh_on),
           cm.project_id, ex.campaign_id,
           'decide_slate_manually'::text
      FROM public.mos_refresh_cycles cy
      JOIN public.mos_campaign_executions ex ON ex.id = cy.execution_id
      LEFT JOIN public.mos_campaigns cm ON cm.id = ex.campaign_id
     WHERE cy.decision -> 'exception' ->> 'code' = 'ranking_empty'
       AND cy.status NOT IN ('applied','cancelled','skipped')),

  -- A release the sweep could not post and recorded why (2026-09-29). One line
  -- per release, and only when the arm above has not already named a cause for
  -- it (account / platform rejection / failure keep their own wording).
  a10 AS (
    SELECT 'release_held'::text, 'blocker'::text, 'release'::text, r.release_id,
           public.mos_release_hold_label(p.hold_reason)::text,
           (COALESCE(r.content_ref, '') || ' · '
             || CASE p.placement_variant WHEN 'feed' THEN 'فيد' WHEN 'story' THEN 'ستوري'
                                        ELSE r.platform END
             || ' — ' || COALESCE(p.hold_detail, public.mos_release_hold_text(p.hold_reason)))::text,
           COALESCE((r.due_at AT TIME ZONE 'Asia/Riyadh')::date, t.d),
           r.project_id, r.campaign_id,
           'publish_now_reschedule_or_cancel'::text
      FROM public.mos_release_v r
      JOIN public.mos_publications p ON p.id = r.release_id
      CROSS JOIN today t
     WHERE p.hold_reason IS NOT NULL
       AND r.status NOT IN ('published', 'cancelled')
       AND r.bundle_post_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM rel x WHERE x.release_id = r.release_id AND x.why IS NOT NULL)),

  all_rows(kind, severity, subject_kind, subject_id, label_ar, detail_ar,
           occurred_on, project_id, campaign_id, action_hint) AS (
    SELECT * FROM a1 UNION ALL SELECT * FROM a2 UNION ALL SELECT * FROM a3
    UNION ALL SELECT * FROM a456
    UNION ALL SELECT * FROM a7 UNION ALL SELECT * FROM a8 UNION ALL SELECT * FROM a9
    UNION ALL SELECT * FROM a10)
SELECT x.*
  FROM all_rows x, gate
 WHERE gate.ok
   AND (p_month IS NULL
        OR x.occurred_on IS NULL
        OR date_trunc('month', x.occurred_on) = date_trunc('month', p_month))
 ORDER BY (x.severity = 'blocker') DESC, x.occurred_on NULLS LAST, x.kind, x.subject_id;
$function$;
REVOKE ALL ON FUNCTION public."mos_month_exceptions"(p_month date) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_month_exceptions"(p_month date) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_month_metrics(p_from date, p_to date, p_excluded_stages text[], p_month date DEFAULT NULL::date, p_project_ids uuid[] DEFAULT NULL::uuid[], p_include_ranking boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_today    date := public.mos_perf_today();
  v_projects jsonb;
  v_unattr   jsonb;
  v_hist     jsonb;
  v_totals   jsonb;
  v_ranking  jsonb := '[]'::jsonb;
BEGIN
  IF NOT (public.mos_caller_is_trusted_service() OR public.wassell_mos_can('read')) THEN
    RAISE EXCEPTION 'MOS:NOT_ALLOWED' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from THEN
    RAISE EXCEPTION 'MOS:BAD_WINDOW % → %', p_from, p_to USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_excluded_stages IS NULL OR cardinality(p_excluded_stages) = 0 THEN
    RAISE EXCEPTION 'MOS:QUALIFIED_STAGES_MISSING — pass the terminal-lost stages from src/lib/salesProcess/'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  WITH
  ads AS (
    SELECT a.id AS ad_row_id, a.status, a.archived_at, e.campaign_id, c.project_id
      FROM public.mos_execution_ads a
      LEFT JOIN public.mos_campaign_executions e ON e.id = a.execution_id
      LEFT JOIN public.mos_campaigns          c ON c.id = e.campaign_id
  ),
  spend AS (
    SELECT ad.project_id,
           sum(d.spend) AS spend, sum(d.impressions) AS impressions,
           sum(d.clicks) AS clicks, sum(d.leads) AS meta_leads,
           min(d.day) AS first_day, max(d.day) AS last_day,
           count(DISTINCT d.ad_row_id) AS ads_with_spend
      FROM public.mos_ad_metrics_daily d
      JOIN ads ad ON ad.ad_row_id = d.ad_row_id
     WHERE d.day BETWEEN p_from AND p_to
     GROUP BY 1
  ),
  ad_counts AS (
    SELECT project_id, count(*) AS ads_total,
           count(*) FILTER (WHERE status = 'running') AS ads_active,
           count(*) FILTER (WHERE status = 'paused')  AS ads_paused
      FROM ads WHERE archived_at IS NULL GROUP BY 1
  ),
  att AS (
    -- 2026-09-28: a touch with no ad (an ad lead whose ad ID WhatsApp did not
    -- send, source 'inferred') counts for its campaign's project too. Ad-linked
    -- touches still take their project from the ad, exactly as before.
    SELECT COALESCE(ad.project_id, ac.project_id) AS project_id, a.client_record_id,
           max(cl.data ->> 'client_stage') AS stage
      FROM public.client_attributions a
      LEFT JOIN ads ad ON ad.ad_row_id = a.ad_id
      LEFT JOIN public.mos_campaign_executions ae ON a.ad_id IS NULL AND ae.id = a.execution_id
      LEFT JOIN public.mos_campaigns ac ON a.ad_id IS NULL AND ac.id = COALESCE(a.campaign_id, ae.campaign_id)
      LEFT JOIN public.records cl ON cl.id = a.client_record_id
     WHERE a.channel = 'paid_ad'
       AND (ad.ad_row_id IS NOT NULL OR (a.ad_id IS NULL AND ac.id IS NOT NULL))
       AND NOT EXISTS (SELECT 1 FROM public.client_attributions b WHERE b.supersedes_id = a.id)
       AND (a.occurred_at AT TIME ZONE 'Asia/Riyadh')::date BETWEEN p_from AND p_to
     GROUP BY 1, 2
  ),
  qual AS (
    SELECT project_id, count(*) AS clients,
           count(*) FILTER (WHERE stage IS NOT NULL AND NOT (stage = ANY (p_excluded_stages))) AS qualified,
           count(*) FILTER (WHERE stage IS NULL) AS ungraded
      FROM att GROUP BY 1
  ),
  pub AS (
    SELECT ct.project_id, count(*) AS releases_published,
           count(DISTINCT p.content_id) AS posts_published
      FROM public.mos_publications p
      JOIN public.mos_content ct ON ct.id = p.content_id
     WHERE p.status = 'published' AND p.published_at IS NOT NULL
       AND (p.published_at AT TIME ZONE 'Asia/Riyadh')::date BETWEEN p_from AND p_to
     GROUP BY 1
  ),
  keys AS (
    SELECT project_id FROM spend WHERE project_id IS NOT NULL
    UNION SELECT project_id FROM qual WHERE project_id IS NOT NULL
    UNION SELECT project_id FROM pub  WHERE project_id IS NOT NULL
    UNION SELECT unnest(COALESCE(p_project_ids, ARRAY[]::uuid[]))
  ),
  rows_out AS (
    SELECT k.project_id,
           COALESCE(pr.project_name, left(k.project_id::text, 8)) AS project_name,
           COALESCE(s.spend, 0)::numeric       AS spend,
           COALESCE(s.impressions, 0)::bigint  AS impressions,
           COALESCE(s.clicks, 0)::bigint       AS clicks,
           COALESCE(s.meta_leads, 0)::bigint   AS meta_leads,
           COALESCE(ac.ads_total, 0)::int      AS ads_total,
           COALESCE(ac.ads_active, 0)::int     AS ads_active,
           COALESCE(ac.ads_paused, 0)::int     AS ads_paused,
           COALESCE(q.clients, 0)::int         AS attributed_clients,
           COALESCE(q.qualified, 0)::int       AS qualified_clients,
           COALESCE(q.ungraded, 0)::int        AS ungraded_clients,
           COALESCE(pb.posts_published, 0)::int    AS posts_published,
           COALESCE(pb.releases_published, 0)::int AS releases_published,
           pr.available_units, pr.unit_count
      FROM keys k
      LEFT JOIN spend     s  ON s.project_id  = k.project_id
      LEFT JOIN ad_counts ac ON ac.project_id = k.project_id
      LEFT JOIN qual      q  ON q.project_id  = k.project_id
      LEFT JOIN pub       pb ON pb.project_id = k.project_id
      LEFT JOIN public.v_all_projects pr ON pr.id = k.project_id
     WHERE k.project_id IS NOT NULL
       AND (p_project_ids IS NULL OR k.project_id = ANY (p_project_ids)
            OR COALESCE(s.spend, 0) > 0 OR COALESCE(q.clients, 0) > 0)
  )
  SELECT
    COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.spend DESC, r.project_name), '[]'::jsonb),
    jsonb_build_object(
      'spend', COALESCE(sum(r.spend), 0), 'impressions', COALESCE(sum(r.impressions), 0),
      'clicks', COALESCE(sum(r.clicks), 0), 'meta_leads', COALESCE(sum(r.meta_leads), 0),
      'attributed_clients', COALESCE(sum(r.attributed_clients), 0),
      'qualified_clients', COALESCE(sum(r.qualified_clients), 0),
      'ungraded_clients', COALESCE(sum(r.ungraded_clients), 0),
      'posts_published', COALESCE(sum(r.posts_published), 0),
      'releases_published', COALESCE(sum(r.releases_published), 0),
      'ads_active', COALESCE(sum(r.ads_active), 0), 'ads_paused', COALESCE(sum(r.ads_paused), 0),
      'projects', count(*))
    INTO v_projects, v_totals
    FROM rows_out r;

  WITH ads AS (
    SELECT a.id AS ad_row_id, c.project_id
      FROM public.mos_execution_ads a
      LEFT JOIN public.mos_campaign_executions e ON e.id = a.execution_id
      LEFT JOIN public.mos_campaigns          c ON c.id = e.campaign_id
  )
  SELECT
    jsonb_build_object(
      'spend',       COALESCE(sum(d.spend)       FILTER (WHERE d.day BETWEEN p_from AND p_to), 0),
      'impressions', COALESCE(sum(d.impressions) FILTER (WHERE d.day BETWEEN p_from AND p_to), 0),
      'leads',       COALESCE(sum(d.leads)       FILTER (WHERE d.day BETWEEN p_from AND p_to), 0),
      'ads',         count(DISTINCT d.ad_row_id) FILTER (WHERE d.day BETWEEN p_from AND p_to)),
    jsonb_build_object(
      'spend',       COALESCE(sum(d.spend)       FILTER (WHERE d.day < p_from), 0),
      'impressions', COALESCE(sum(d.impressions) FILTER (WHERE d.day < p_from), 0),
      'first_day',   min(d.day) FILTER (WHERE d.day < p_from),
      'last_day',    max(d.day) FILTER (WHERE d.day < p_from))
    INTO v_unattr, v_hist
    FROM public.mos_ad_metrics_daily d
    JOIN ads ad ON ad.ad_row_id = d.ad_row_id
   WHERE ad.project_id IS NULL;

  IF p_include_ranking THEN
    WITH ads AS (
      SELECT a.id AS ad_row_id, c.project_id
        FROM public.mos_execution_ads a
        LEFT JOIN public.mos_campaign_executions e ON e.id = a.execution_id
        LEFT JOIN public.mos_campaigns          c ON c.id = e.campaign_id
       WHERE c.project_id IS NOT NULL
    ),
    last_spend AS (
      SELECT ad.project_id, max(d.day) AS day
        FROM public.mos_ad_metrics_daily d JOIN ads ad ON ad.ad_row_id = d.ad_row_id
       GROUP BY 1
    ),
    last_content AS (
      SELECT project_id, max((created_at AT TIME ZONE 'Asia/Riyadh')::date) AS day
        FROM public.mos_content WHERE project_id IS NOT NULL AND archived_at IS NULL GROUP BY 1
    ),
    last_month AS (SELECT project_id, date_trunc('month', day)::date AS m FROM last_spend),
    lm_spend AS (
      SELECT lm.project_id, lm.m, sum(d.spend) AS spend
        FROM last_month lm
        JOIN ads ad ON ad.project_id = lm.project_id
        JOIN public.mos_ad_metrics_daily d ON d.ad_row_id = ad.ad_row_id
       WHERE d.day >= lm.m AND d.day < (lm.m + interval '1 month')::date
       GROUP BY 1, 2
    ),
    att_all AS (
      -- Effective paid-ad touches with the project they count for: through the
      -- ad when there is one, else through the execution/campaign (2026-09-28,
      -- the 'inferred' touches that name no ad).
      SELECT COALESCE(ad.project_id, ac.project_id) AS project_id, a.client_record_id, a.occurred_at
        FROM public.client_attributions a
        LEFT JOIN ads ad ON ad.ad_row_id = a.ad_id
        LEFT JOIN public.mos_campaign_executions ae ON a.ad_id IS NULL AND ae.id = a.execution_id
        LEFT JOIN public.mos_campaigns ac ON a.ad_id IS NULL AND ac.id = COALESCE(a.campaign_id, ae.campaign_id)
       WHERE a.channel = 'paid_ad'
         AND NOT EXISTS (SELECT 1 FROM public.client_attributions b WHERE b.supersedes_id = a.id)
    ),
    lm_att AS (
      SELECT lm.project_id, x.client_record_id, max(cl.data ->> 'client_stage') AS stage
        FROM last_month lm
        JOIN att_all x ON x.project_id = lm.project_id
        LEFT JOIN public.records cl ON cl.id = x.client_record_id
       WHERE (x.occurred_at AT TIME ZONE 'Asia/Riyadh')::date >= lm.m
         AND (x.occurred_at AT TIME ZONE 'Asia/Riyadh')::date < (lm.m + interval '1 month')::date
       GROUP BY 1, 2
    ),
    lm_qual AS (
      SELECT project_id, count(*) AS clients,
             count(*) FILTER (WHERE stage IS NOT NULL AND NOT (stage = ANY (p_excluded_stages))) AS qualified
        FROM lm_att GROUP BY 1
    ),
    cand AS (
      SELECT pr.id AS project_id, pr.project_name,
             COALESCE(pr.available_units, 0)::numeric AS available_units,
             COALESCE(pr.unit_count, 0)::numeric      AS unit_count,
             pr.available_price_range_min             AS price_from,
             GREATEST(ls.day, lc.day)                 AS last_featured_on,
             CASE WHEN ls.day IS NOT NULL AND (lc.day IS NULL OR ls.day >= lc.day) THEN 'spend'
                  WHEN lc.day IS NOT NULL THEN 'content' ELSE NULL END AS last_featured_source,
             lms.m AS last_run_month, lms.spend AS last_run_spend,
             lmq.qualified AS last_run_qualified, lmq.clients AS last_run_clients
        FROM public.v_all_projects pr
        LEFT JOIN last_spend   ls  ON ls.project_id  = pr.id
        LEFT JOIN last_content lc  ON lc.project_id  = pr.id
        LEFT JOIN lm_spend     lms ON lms.project_id = pr.id
        LEFT JOIN lm_qual      lmq ON lmq.project_id = pr.id
       WHERE pr.is_public IS TRUE
    ),
    scored AS (
      SELECT c.*,
             CASE WHEN c.last_featured_on IS NULL THEN NULL ELSE (v_today - c.last_featured_on) END AS days_since_featured,
             CASE WHEN COALESCE(c.last_run_qualified, 0) > 0
                  THEN round(c.last_run_spend / c.last_run_qualified, 2) END AS cost_per_qualified_lead
        FROM cand c
    ),
    ranked AS (
      SELECT s.*,
             round(
               LEAST(s.available_units / 100.0, 1.0)
               + CASE WHEN s.last_featured_on IS NULL THEN 1.0
                      ELSE LEAST(COALESCE(s.days_since_featured, 0) / 180.0, 1.0) END
               + CASE WHEN s.cost_per_qualified_lead IS NULL THEN 0.5
                      ELSE GREATEST(0.0, 1.0 - s.cost_per_qualified_lead / 100.0) END
             , 3) AS score
        FROM scored s WHERE s.available_units > 0
    )
    SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.score DESC, r.available_units DESC), '[]'::jsonb)
      INTO v_ranking FROM ranked r;
  END IF;

  RETURN jsonb_build_object(
    'window', jsonb_build_object('from', p_from, 'to', p_to, 'month', p_month, 'today', v_today),
    'excluded_stages', to_jsonb(p_excluded_stages),
    'projects', COALESCE(v_projects, '[]'::jsonb),
    'totals', COALESCE(v_totals, '{}'::jsonb),
    'unattributed', COALESCE(v_unattr, '{}'::jsonb),
    'unattributed_history', COALESCE(v_hist, '{}'::jsonb),
    'ranking', v_ranking);
END
$function$;
REVOKE ALL ON FUNCTION public."mos_month_metrics"(p_from date, p_to date, p_excluded_stages text[], p_month date, p_project_ids uuid[], p_include_ranking boolean) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_month_metrics"(p_from date, p_to date, p_excluded_stages text[], p_month date, p_project_ids uuid[], p_include_ranking boolean) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_next_ref(p_prefix text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_num integer;
BEGIN
  INSERT INTO public.mos_ref_counters (prefix, next_number) VALUES (p_prefix, 2)
  ON CONFLICT (prefix) DO UPDATE SET next_number = public.mos_ref_counters.next_number + 1
  RETURNING next_number - 1 INTO v_num;
  -- lpad TRUNCATES when the text is longer than the width, so a 4-digit v_num
  -- (>=1000) must never be forced into width 3. Pad to 3 for small numbers,
  -- otherwise use the number's own width (no truncation, no collision).
  RETURN p_prefix || lpad(v_num::text, GREATEST(3, char_length(v_num::text)), '0');
END $function$;
REVOKE ALL ON FUNCTION public."mos_next_ref"(p_prefix text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_next_ref"(p_prefix text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_notification_digest(p_hour integer)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_external boolean;
  v_user     record;
  v_unread   integer;
  v_count    integer := 0;
BEGIN
  -- The digest is a push — an external effect. The kill switch suppresses it.
  v_external := COALESCE(
    (SELECT (value->>'enabled')::boolean FROM public.mos_settings WHERE key = 'external_effects'),
    true);
  IF NOT v_external THEN
    RAISE NOTICE 'mos_notification_digest: skipped (external_effects off) hour=%', p_hour;
    RETURN 0;
  END IF;

  FOR v_user IN
    SELECT u.id
      FROM public.users u
      LEFT JOIN public.notification_prefs p ON p.user_id = u.id
     WHERE u.is_active
       -- Absent prefs row = the default digest hour (8 = «٨:٠٠ ص» on s43).
       AND COALESCE(p.digest_hour, 8) = p_hour
  LOOP
    SELECT count(*) INTO v_unread
      FROM public.notifications n
     WHERE n.user_id = v_user.id
       AND n.read_at IS NULL
       -- Only notifications that have sat unread for a while — something you
       -- received 5 minutes ago is not yet "missed".
       AND n.created_at < now() - interval '1 hour';

    IF v_unread = 0 THEN
      CONTINUE;
    END IF;

    INSERT INTO public.push_outbox (user_id, kind, title, body, url, tag, dedupe_key)
    VALUES (
      v_user.id,
      'notify:digest',
      'ملخص التسويق: ' || v_unread || ' إشعارات غير مقروءة',
      '',
      '/m',
      'ntf-digest',
      -- Once per user per day. The day boundary is the DB server's clock
      -- (UTC); the worker passes the Riyadh hour, and for the digest hours
      -- anyone would actually pick (morning) the two calendars agree.
      'digest:' || v_user.id || ':' || to_char(now(), 'YYYY-MM-DD')
    )
    ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;

    IF FOUND THEN
      v_count := v_count + 1;
    END IF;
  END LOOP;

  RETURN v_count;
END;
$function$;
REVOKE ALL ON FUNCTION public."mos_notification_digest"(p_hour integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_notification_digest"(p_hour integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_notification_sweep()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_publish_due  integer := 0;
  v_task_overdue integer := 0;
  v_pub          record;
  v_task         record;
  v_url          text;
BEGIN
  -- ── a. publish_due — a scheduled publication inside the next 60 minutes ──
  -- Recipients: the roles that publish/write (per the s43 matrix, «حان وقت
  -- النشر» is للدور الذي ينشر فقط). notify_emit filters channels per the rule
  -- matrix; the in-app row goes to every recipient.
  FOR v_pub IN
    SELECT p.id, p.content_id
      FROM public.mos_publications p
     WHERE p.status = 'scheduled'
       AND p.scheduled_at >= now()
       AND p.scheduled_at <= now() + interval '60 minutes'
  LOOP
    v_url := '/m/content/' || v_pub.content_id || '?tab=publish';

    -- Idempotency: the URL is content-scoped (it opens the content's publish
    -- tab), so the dedupe is per CONTENT — one «حان وقت النشر» covers every
    -- platform publication of that content. (A publication-id substring check
    -- could never match a URL that does not contain the publication id.)
    IF EXISTS (
      SELECT 1 FROM public.notifications n
       WHERE n.kind = 'publish_due' AND n.url = v_url
    ) THEN
      CONTINUE;
    END IF;

    PERFORM public.notify_emit(
      'marketing',
      'publish_due',
      ARRAY['mos_ops_supervisor', 'mos_writer'],
      '{}'::uuid[],
      'حان وقت النشر',
      NULL,
      'محتوى مجدول يقترب موعد نشره خلال الساعة القادمة.',
      NULL,
      v_url
    );
    v_publish_due := v_publish_due + 1;
  END LOOP;

  -- ── b. task_overdue — an open role task past its due_at ──────────────────
  -- Recipients: the task's own role + its assignee. Re-fires at most once per
  -- 24 h per subject (s43: «بعد يوم» — a delayed escalation, not a loop).
  FOR v_task IN
    SELECT t.id, t.subject_table, t.subject_id, t.role_key, t.assignee_user_id
      FROM public.workflow_role_tasks t
     WHERE t.status = 'open'
       AND t.due_at IS NOT NULL
       AND t.due_at < now()
       -- The URL shape below is content-scoped; other subject tables need
       -- their own shape before they join this sweep.
       AND t.subject_table = 'mos_content'
  LOOP
    v_url := '/m/content/' || v_task.subject_id;

    IF EXISTS (
      SELECT 1 FROM public.notifications n
       WHERE n.kind = 'task_overdue'
         AND n.url LIKE '%' || v_task.subject_id || '%'
         AND n.created_at > now() - interval '24 hours'
    ) THEN
      CONTINUE;
    END IF;

    PERFORM public.notify_emit(
      'marketing',
      'task_overdue',
      -- roles.key is mos_*-prefixed; workflow_role_tasks.role_key is not.
      ARRAY['mos_' || v_task.role_key],
      CASE WHEN v_task.assignee_user_id IS NULL
           THEN '{}'::uuid[]
           ELSE ARRAY[v_task.assignee_user_id] END,
      'مهمتك تأخرت',
      NULL,
      'مهمة تجاوزت موعدها المستحق ولم تُغلق بعد.',
      NULL,
      v_url
    );
    v_task_overdue := v_task_overdue + 1;
  END LOOP;

  RETURN jsonb_build_object('publish_due', v_publish_due, 'task_overdue', v_task_overdue);
END;
$function$;
REVOKE ALL ON FUNCTION public."mos_notification_sweep"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_notification_sweep"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_offer_eligible(p_task_id uuid, p_user_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  t public.workflow_role_tasks%ROWTYPE; r public.mos_task_reservations%ROWTYPE;
  v_cap text; v_h int;
BEGIN
  SELECT * INTO t FROM public.workflow_role_tasks WHERE id = p_task_id;
  IF NOT FOUND OR t.status <> 'open' OR t.assignee_user_id IS NOT NULL
     OR t.offered_to_user_id IS DISTINCT FROM p_user_id THEN RETURN false; END IF;             -- e1
  IF public.mos_subject_inactive(t.subject_table, t.subject_id) THEN RETURN false; END IF;      -- e2
  SELECT * INTO r FROM public.mos_task_reservations WHERE consumed_task_id = t.id AND status = 'bound';
  IF NOT FOUND THEN RETURN false; END IF;                                                       -- e3
  IF NOT public.mos_item_executable(t.id, NULL) THEN RETURN false; END IF;                     -- e4
  IF t.scheduled_start IS NULL OR t.scheduled_start <= public.mos_perf_today() THEN RETURN false; END IF; -- e5
  IF p_user_id NOT IN (SELECT public.mos_role_routine_holders(t.role_key)) THEN RETURN false; END IF;      -- e6
  IF public.mos_on_leave(p_user_id, t.scheduled_start) THEN RETURN false; END IF;
  v_cap := public.mos_capacity_key_of(t.step_key);
  IF v_cap IS NULL THEN RETURN false; END IF;
  v_h := public.mos_planning_num('band_c_horizon_days', 14)::int;
  IF EXISTS (SELECT 1 FROM public.mos_person_future_items(p_user_id, v_cap, v_h) f               -- e7
              WHERE f.executable AND f.planned_day < t.scheduled_start) THEN RETURN false; END IF;
  IF NOT public.mos_person_idle(p_user_id, v_cap) THEN RETURN false; END IF;                   -- e8 (D12)
  RETURN true;
END $function$;
REVOKE ALL ON FUNCTION public."mos_offer_eligible"(p_task_id uuid, p_user_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_offer_eligible"(p_task_id uuid, p_user_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_on_leave(p_user_id uuid, p_day date)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.mos_leaves l
                  WHERE l.user_id = p_user_id AND l.status = 'approved'
                    AND (l.start_at AT TIME ZONE 'Asia/Riyadh')::date <= p_day
                    AND (l.end_at   AT TIME ZONE 'Asia/Riyadh')::date >= p_day);
$function$;
REVOKE ALL ON FUNCTION public."mos_on_leave"(p_user_id uuid, p_day date) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_on_leave"(p_user_id uuid, p_day date) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_paid_analytics(p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH
  ad_map AS (
    SELECT a.id AS ad_row_id, e.id AS execution_id, e.campaign_id,
           COALESCE(e.platform, 'meta') AS platform
      FROM mos_execution_ads a
      LEFT JOIN mos_campaign_executions e ON e.id = a.execution_id
  ),
  synced_exec AS (
    SELECT DISTINCT m.execution_id
      FROM mos_ad_metrics_daily d
      JOIN ad_map m ON m.ad_row_id = d.ad_row_id
     WHERE m.execution_id IS NOT NULL
  ),
  rows_in AS (
    SELECT d.day, m.execution_id, m.campaign_id, m.platform,
           COALESCE(d.spend, 0)::numeric       AS spend,
           COALESCE(d.impressions, 0)::bigint  AS impressions,
           COALESCE(d.clicks, 0)::bigint       AS clicks,
           COALESCE(d.leads, 0)::bigint        AS leads,
           0::int                              AS qualified
      FROM mos_ad_metrics_daily d
      JOIN ad_map m ON m.ad_row_id = d.ad_row_id
     WHERE d.day >= p_from AND d.day < p_to
    UNION ALL
    SELECT x.day, x.execution_id, e.campaign_id, COALESCE(e.platform, 'meta'),
           COALESCE(x.spend, 0)::numeric, 0::bigint, 0::bigint,
           COALESCE(x.leads, 0)::bigint, COALESCE(x.qualified, 0)::int
      FROM mos_execution_daily x
      JOIN mos_campaign_executions e ON e.id = x.execution_id
     WHERE x.day >= p_from AND x.day < p_to
       AND NOT EXISTS (SELECT 1 FROM synced_exec s WHERE s.execution_id = x.execution_id)
  ),
  daily AS (
    SELECT day,
           sum(spend)::numeric       AS spend,
           sum(leads)::bigint        AS leads,
           sum(qualified)::int       AS qualified,
           sum(impressions)::bigint  AS impressions,
           sum(clicks)::bigint       AS clicks
      FROM rows_in GROUP BY day
  ),
  tot AS (
    SELECT COALESCE(sum(spend), 0)::numeric       AS spend,
           COALESCE(sum(leads), 0)::bigint        AS leads,
           COALESCE(sum(qualified), 0)::int       AS qualified,
           COALESCE(sum(impressions), 0)::bigint  AS impressions,
           COALESCE(sum(clicks), 0)::bigint       AS clicks,
           count(*)::int                          AS days
      FROM daily
  ),
  life AS (
    SELECT COALESCE(sum(e.spend), 0)::numeric AS spend,
           COALESCE(sum(e.leads), 0)::int     AS leads,
           COALESCE(sum(e.spend) FILTER (WHERE NOT EXISTS (
             SELECT 1 FROM synced_exec s WHERE s.execution_id = e.id)
             AND NOT EXISTS (SELECT 1 FROM mos_execution_daily x WHERE x.execution_id = e.id)), 0)::numeric AS undated_spend,
           COALESCE(sum(e.leads) FILTER (WHERE NOT EXISTS (
             SELECT 1 FROM synced_exec s WHERE s.execution_id = e.id)
             AND NOT EXISTS (SELECT 1 FROM mos_execution_daily x WHERE x.execution_id = e.id)), 0)::int AS undated_leads
      FROM mos_campaign_executions e
  ),
  by_platform AS (
    SELECT platform,
           sum(spend)::numeric       AS spend,
           sum(impressions)::bigint  AS impressions,
           sum(clicks)::bigint       AS clicks,
           sum(leads)::bigint        AS leads
      FROM rows_in GROUP BY platform
  ),
  by_campaign AS (
    SELECT c.id, c.name,
           sum(r.spend)::numeric       AS spend,
           sum(r.impressions)::bigint  AS impressions,
           sum(r.clicks)::bigint       AS clicks,
           sum(r.leads)::bigint        AS leads,
           sum(r.qualified)::int       AS qualified
      FROM rows_in r
      JOIN mos_campaigns c ON c.id = r.campaign_id
     GROUP BY c.id, c.name
  )
  SELECT jsonb_build_object(
    'from', p_from,
    'to',   p_to,
    'daily', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'day', day, 'spend', spend, 'leads', leads, 'qualified', qualified,
        'impressions', impressions, 'clicks', clicks) ORDER BY day)
      FROM daily), '[]'::jsonb),
    'totals', jsonb_build_object(
      'spend',         (SELECT spend FROM tot),
      'leads',         (SELECT leads FROM tot),
      'qualified',     (SELECT qualified FROM tot),
      'daily_days',    (SELECT days FROM tot),
      'impressions',   (SELECT impressions FROM tot),
      'clicks',        (SELECT clicks FROM tot),
      'exec_spend',    (SELECT spend FROM life),
      'exec_leads',    (SELECT leads FROM life),
      'undated_spend', (SELECT undated_spend FROM life),
      'undated_leads', (SELECT undated_leads FROM life)
    ),
    'by_platform', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'platform', platform, 'spend', spend, 'impressions', impressions,
        'clicks', clicks, 'leads', leads) ORDER BY spend DESC)
      FROM by_platform), '[]'::jsonb),
    'by_campaign', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', id, 'name', name, 'spend', spend, 'impressions', impressions,
        'clicks', clicks, 'leads', leads, 'qualified', qualified) ORDER BY spend DESC)
      FROM by_campaign), '[]'::jsonb)
  );
$function$;
REVOKE ALL ON FUNCTION public."mos_paid_analytics"(p_from date, p_to date) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_paid_analytics"(p_from date, p_to date) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_perf_bucket_of(p_content_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT COALESCE(
    (SELECT b.bucket FROM public.mos_content c
      JOIN public.mos_load_buckets b ON b.content_type_id = c.content_type_id
     WHERE c.id = p_content_id),
    (SELECT CASE WHEN t.key = 'video' THEN 'video' ELSE 'post' END
       FROM public.mos_content c JOIN public.mos_content_types t ON t.id = c.content_type_id
      WHERE c.id = p_content_id),
    'post');
$function$;
REVOKE ALL ON FUNCTION public."mos_perf_bucket_of"(p_content_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_perf_bucket_of"(p_content_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_perf_claim_reward(p_reward_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user   uuid := public.wassell_app_user_id(auth.uid());
  v_reward public.mos_rewards%ROWTYPE;
  v_bal    int;
  v_id     uuid;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'MOS:NOT_ALLOWED' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO v_reward FROM public.mos_rewards WHERE id = p_reward_id AND active;
  IF NOT FOUND THEN RAISE EXCEPTION 'MOS:REWARD_NOT_FOUND'; END IF;
  SELECT COALESCE(sum(points), 0) INTO v_bal FROM public.mos_xp_ledger WHERE user_id = v_user;
  SELECT v_bal - COALESCE(sum(cost_xp), 0) INTO v_bal
    FROM public.mos_reward_claims WHERE user_id = v_user AND status = 'requested';
  IF v_bal < v_reward.cost_xp THEN RAISE EXCEPTION 'MOS:INSUFFICIENT_XP'; END IF;
  INSERT INTO public.mos_reward_claims (user_id, reward_id, cost_xp)
  VALUES (v_user, p_reward_id, v_reward.cost_xp) RETURNING id INTO v_id;
  RETURN v_id;
END $function$;
REVOKE ALL ON FUNCTION public."mos_perf_claim_reward"(p_reward_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_perf_claim_reward"(p_reward_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_perf_decide_discipline(p_action_id uuid, p_approve boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_action public.mos_discipline_actions%ROWTYPE;
  v_s      public.mos_perf_settings%ROWTYPE;
BEGIN
  IF NOT public.wassell_mos_can('manage_performance') THEN
    RAISE EXCEPTION 'MOS:NOT_ALLOWED' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO v_s FROM public.mos_perf_settings WHERE id;
  SELECT * INTO v_action FROM public.mos_discipline_actions WHERE id = p_action_id FOR UPDATE;
  IF NOT FOUND OR v_action.status NOT IN ('pending','disputed') THEN
    RAISE EXCEPTION 'MOS:ACTION_NOT_PENDING';
  END IF;
  IF p_approve AND v_action.kind = 'deduction'
     AND (v_s.discipline_observe OR NOT v_s.deductions_enabled) THEN
    RAISE EXCEPTION 'MOS:DEDUCTIONS_DISABLED';
  END IF;
  UPDATE public.mos_discipline_actions
     SET status = CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,
         decided_by = public.wassell_app_user_id(auth.uid()), decided_at = now()
   WHERE id = p_action_id;
END $function$;
REVOKE ALL ON FUNCTION public."mos_perf_decide_discipline"(p_action_id uuid, p_approve boolean) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_perf_decide_discipline"(p_action_id uuid, p_approve boolean) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_perf_decide_reward(p_claim_id uuid, p_approve boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_claim public.mos_reward_claims%ROWTYPE;
  v_bal   int;
BEGIN
  IF NOT public.wassell_mos_can('manage_performance') THEN
    RAISE EXCEPTION 'MOS:NOT_ALLOWED' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO v_claim FROM public.mos_reward_claims WHERE id = p_claim_id FOR UPDATE;
  IF NOT FOUND OR v_claim.status <> 'requested' THEN RAISE EXCEPTION 'MOS:CLAIM_NOT_PENDING'; END IF;
  IF p_approve THEN
    SELECT COALESCE(sum(points), 0) INTO v_bal FROM public.mos_xp_ledger WHERE user_id = v_claim.user_id;
    IF v_bal < v_claim.cost_xp THEN RAISE EXCEPTION 'MOS:INSUFFICIENT_XP'; END IF;
    UPDATE public.mos_reward_claims
       SET status = 'approved', decided_by = public.wassell_app_user_id(auth.uid()), decided_at = now()
     WHERE id = p_claim_id;
    INSERT INTO public.mos_xp_ledger (user_id, source, ref_id, points, note)
    VALUES (v_claim.user_id, 'reward_spend', p_claim_id, -v_claim.cost_xp, 'reward approved');
  ELSE
    UPDATE public.mos_reward_claims
       SET status = 'rejected', decided_by = public.wassell_app_user_id(auth.uid()), decided_at = now()
     WHERE id = p_claim_id;
  END IF;
END $function$;
REVOKE ALL ON FUNCTION public."mos_perf_decide_reward"(p_claim_id uuid, p_approve boolean) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_perf_decide_reward"(p_claim_id uuid, p_approve boolean) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_perf_dispute_discipline(p_action_id uuid, p_note text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user uuid := public.wassell_app_user_id(auth.uid());
BEGIN
  IF NULLIF(btrim(COALESCE(p_note, '')), '') IS NULL THEN
    RAISE EXCEPTION 'MOS:NOTE_REQUIRED';
  END IF;
  UPDATE public.mos_discipline_actions
     SET dispute_note = p_note, status = 'disputed'
   WHERE id = p_action_id AND user_id = v_user AND status = 'pending';
  IF NOT FOUND THEN RAISE EXCEPTION 'MOS:ACTION_NOT_PENDING'; END IF;
END $function$;
REVOKE ALL ON FUNCTION public."mos_perf_dispute_discipline"(p_action_id uuid, p_note text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_perf_dispute_discipline"(p_action_id uuid, p_note text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_perf_due_after(p_start timestamp with time zone, p_hours numeric)
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 STABLE
AS $function$
DECLARE
  v_cursor    timestamptz := p_start;
  v_remaining numeric := GREATEST(COALESCE(p_hours, 0), 0);
  v_local     timestamp;
  v_day_end   timestamptz;
  v_seg       numeric;
  v_guard     int := 0;
BEGIN
  IF v_remaining <= 0 THEN RETURN p_start; END IF;
  WHILE v_remaining > 0 AND v_guard < 400 LOOP
    v_guard := v_guard + 1;
    v_local := v_cursor AT TIME ZONE 'Asia/Riyadh';
    v_day_end := ((date_trunc('day', v_local) + interval '1 day') AT TIME ZONE 'Asia/Riyadh');
    IF EXTRACT(DOW FROM v_local) = 5 THEN
      v_cursor := v_day_end;
    ELSE
      v_seg := EXTRACT(EPOCH FROM (v_day_end - v_cursor)) / 3600.0;
      IF v_seg >= v_remaining THEN
        v_cursor := v_cursor + (v_remaining * interval '1 hour');
        v_remaining := 0;
      ELSE
        v_cursor := v_day_end;
        v_remaining := v_remaining - v_seg;
      END IF;
    END IF;
  END LOOP;
  RETURN v_cursor;
END $function$;
REVOKE ALL ON FUNCTION public."mos_perf_due_after"(p_start timestamp with time zone, p_hours numeric) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.mos_perf_kpi_evaluate(p_month text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  g        record;
  v_spend  numeric; v_imps bigint; v_clicks bigint; v_leads bigint;
  v_actual numeric;
  v_hit    boolean;
  v_count  int := 0;
BEGIN
  IF NOT public.wassell_mos_can('read') THEN
    RAISE EXCEPTION 'MOS:NOT_ALLOWED' USING ERRCODE = 'insufficient_privilege';
  END IF;
  FOR g IN SELECT * FROM public.mos_perf_kpi_goals WHERE month_key = p_month LOOP
    SELECT COALESCE(sum(spend),0), COALESCE(sum(impressions),0),
           COALESCE(sum(clicks),0), COALESCE(sum(leads),0)
      INTO v_spend, v_imps, v_clicks, v_leads
      FROM public.mos_perf_paid_monthly m
     WHERE m.month_key = p_month
       AND (g.scope_campaign_ids IS NULL OR m.campaign_id = ANY(g.scope_campaign_ids));

    v_actual := CASE g.metric
      WHEN 'cpl'   THEN CASE WHEN v_leads  > 0 THEN v_spend  / v_leads  END
      WHEN 'ctr'   THEN CASE WHEN v_imps   > 0 THEN v_clicks::numeric / v_imps END
      WHEN 'cpc'   THEN CASE WHEN v_clicks > 0 THEN v_spend  / v_clicks END
      WHEN 'leads' THEN v_leads
      WHEN 'spend' THEN v_spend
    END;
    v_hit := v_actual IS NOT NULL AND (
      (g.comparator = 'lte' AND v_actual <= g.target) OR
      (g.comparator = 'gte' AND v_actual >= g.target));

    INSERT INTO public.mos_perf_kpi_results (goal_id, actual, hit, evaluated_at)
    VALUES (g.id, v_actual, v_hit, now())
    ON CONFLICT (goal_id) DO UPDATE SET
      actual = EXCLUDED.actual, hit = EXCLUDED.hit, evaluated_at = now();
    v_count := v_count + 1;
  END LOOP;
  RETURN jsonb_build_object('month', p_month, 'evaluated', v_count);
END $function$;
REVOKE ALL ON FUNCTION public."mos_perf_kpi_evaluate"(p_month text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_perf_kpi_evaluate"(p_month text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_perf_late_sweep()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_month   text := public.mos_perf_month_key();
  v_new     int := 0;
  v_actions int := 0;
  rec       record;
  v_event   uuid;
  v_ordinal int;
BEGIN
  FOR rec IN
    SELECT 'workflow' AS task_source, t.id, t.assignee_user_id AS user_id, t.subject_id AS content_id
      FROM public.workflow_role_tasks t
     WHERE t.status = 'open' AND NOT t.blocked AND NOT t.late_flag
       AND t.due_at IS NOT NULL AND t.due_at < now()
       AND t.assignee_user_id IS NOT NULL
       AND (t.subject_table <> 'mos_content'
            OR EXISTS (SELECT 1 FROM public.mos_content c WHERE c.id = t.subject_id))
    UNION ALL
    SELECT 'manual', m.id, m.assignee_user_id, m.content_id
      FROM public.mos_manual_tasks m
     WHERE m.status = 'open' AND NOT m.blocked AND NOT m.late_flag
       AND m.due_at IS NOT NULL AND m.due_at < now()
       AND m.assignee_user_id IS NOT NULL
       -- Publishing is not a task (2026-09-27): it can never become a lateness strike.
       AND m.kind IS DISTINCT FROM 'publish'
  LOOP
    CONTINUE WHEN public.mos_perf_on_leave_now(rec.user_id);

    IF rec.task_source = 'workflow' THEN
      UPDATE public.workflow_role_tasks SET late_flag = true WHERE id = rec.id;
    ELSE
      UPDATE public.mos_manual_tasks SET late_flag = true WHERE id = rec.id;
    END IF;

    INSERT INTO public.mos_late_events (user_id, task_source, task_id, content_id, month_key)
    VALUES (rec.user_id, rec.task_source, rec.id, rec.content_id, v_month)
    ON CONFLICT (task_id) DO NOTHING
    RETURNING id INTO v_event;
    CONTINUE WHEN v_event IS NULL;
    v_new := v_new + 1;

    SELECT count(*) INTO v_ordinal FROM public.mos_late_events
     WHERE user_id = rec.user_id AND month_key = v_month;

    INSERT INTO public.mos_discipline_actions
      (user_id, month_key, ordinal, kind, amount_days, late_event_id)
    VALUES
      (rec.user_id, v_month, v_ordinal,
       CASE WHEN v_ordinal >= 4 THEN 'deduction' ELSE 'warning' END,
       CASE WHEN v_ordinal >= 4 THEN 1.0 ELSE NULL END,
       v_event)
    ON CONFLICT (late_event_id) DO NOTHING;
    v_actions := v_actions + 1;

    PERFORM public.notify_emit(
      'marketing', 'task_late', ARRAY[]::text[], ARRAY[rec.user_id],
      'مهمة متأخرة', 'A task passed its deadline',
      'مهمة تجاوزت موعدها ولا تزال مفتوحة — أنجزها بأسرع وقت.', 'An open task passed its due date.',
      CASE WHEN rec.content_id IS NOT NULL THEN '/m/content/' || rec.content_id ELSE '/m/my-work' END,
      NULL);
  END LOOP;

  RETURN jsonb_build_object('month', v_month, 'new_late_events', v_new, 'actions', v_actions);
END $function$;
REVOKE ALL ON FUNCTION public."mos_perf_late_sweep"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_perf_late_sweep"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_perf_month_key()
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  SELECT to_char(now() AT TIME ZONE 'Asia/Riyadh', 'YYYY-MM');
$function$;
REVOKE ALL ON FUNCTION public."mos_perf_month_key"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.mos_perf_on_leave_now(p_user_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.mos_leaves
    WHERE user_id = p_user_id AND status = 'approved'
      AND start_at <= now() AND end_at >= now());
$function$;
REVOKE ALL ON FUNCTION public."mos_perf_on_leave_now"(p_user_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_perf_on_leave_now"(p_user_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_perf_on_task_close()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user uuid;
BEGIN
  IF OLD.status = 'open' AND NEW.status = 'done'
     AND NEW.due_at IS NOT NULL AND NEW.closed_at IS NOT NULL
     AND NEW.closed_at <= NEW.due_at
     AND COALESCE((SELECT xp_rewards_enabled FROM public.mos_perf_settings WHERE id), false)
  THEN
    v_user := COALESCE(NEW.assignee_user_id, NEW.closed_by_user_id);
    IF v_user IS NOT NULL THEN
      INSERT INTO public.mos_xp_ledger (user_id, source, ref_id, points, note)
      VALUES (v_user, 'on_time', NEW.id, 2, 'closed before due')
      ON CONFLICT (ref_id) WHERE source = 'on_time' DO NOTHING;
    END IF;
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."mos_perf_on_task_close"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_perf_on_task_close"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_perf_paid_monthly_upsert(p_month text, p_rows jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  rec     jsonb;
  v_exec  uuid;
  v_camp  uuid;
  v_count int := 0;
BEGIN
  FOR rec IN SELECT value FROM jsonb_array_elements(COALESCE(p_rows, '[]'::jsonb)) AS t(value) LOOP
    SELECT e.id, e.campaign_id INTO v_exec, v_camp
      FROM public.mos_campaign_executions e
     WHERE e.platform = 'meta' AND e.platform_campaign_id = rec->>'platform_campaign_id';
    CONTINUE WHEN v_exec IS NULL;
    INSERT INTO public.mos_perf_paid_monthly
      (month_key, execution_id, campaign_id, spend, impressions, clicks, leads, synced_at)
    VALUES
      (p_month, v_exec, v_camp,
       NULLIF(rec->>'spend','')::numeric, NULLIF(rec->>'impressions','')::bigint,
       NULLIF(rec->>'clicks','')::bigint, NULLIF(rec->>'leads','')::bigint, now())
    ON CONFLICT (month_key, execution_id) DO UPDATE SET
      campaign_id = EXCLUDED.campaign_id, spend = EXCLUDED.spend,
      impressions = EXCLUDED.impressions, clicks = EXCLUDED.clicks,
      leads = EXCLUDED.leads, synced_at = now();
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END $function$;
REVOKE ALL ON FUNCTION public."mos_perf_paid_monthly_upsert"(p_month text, p_rows jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_perf_paid_monthly_upsert"(p_month text, p_rows jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_perf_place_open_task(p_task_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_role text;
BEGIN
  SELECT role_key INTO v_role FROM public.workflow_role_tasks WHERE id = p_task_id;
  IF v_role IS NOT NULL THEN PERFORM public.mos_refill_request(ARRAY[v_role]); END IF;
END $function$;
REVOKE ALL ON FUNCTION public."mos_perf_place_open_task"(p_task_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_perf_place_open_task"(p_task_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_perf_rate_content(p_content_id uuid, p_level text, p_overrides jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_rater   uuid := public.wassell_app_user_id(auth.uid());
  v_count   int := 0;
  rec       record;
  v_level   text;
  v_pts     int;
  v_rating  uuid;
  v_old_pts int;
BEGIN
  IF NOT public.wassell_mos_can('rate_creative') THEN
    RAISE EXCEPTION 'MOS:NOT_ALLOWED' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT COALESCE((SELECT ratings_enabled FROM public.mos_perf_settings WHERE id), false) THEN
    RAISE EXCEPTION 'MOS:RATINGS_DISABLED';
  END IF;
  IF p_level NOT IN ('normal','good','very_good','excellent','very_excellent') THEN
    RAISE EXCEPTION 'MOS:BAD_LEVEL %', p_level;
  END IF;
  IF EXISTS (SELECT 1 FROM public.workflow_role_tasks
              WHERE subject_table = 'mos_content' AND subject_id = p_content_id AND status = 'open') THEN
    RAISE EXCEPTION 'MOS:CONTENT_NOT_DONE';
  END IF;

  FOR rec IN
    SELECT DISTINCT ON (t.assignee_user_id) t.assignee_user_id AS user_id, t.role_key
      FROM public.workflow_role_tasks t
     WHERE t.subject_table = 'mos_content' AND t.subject_id = p_content_id
       AND t.status = 'done' AND t.assignee_user_id IS NOT NULL
     ORDER BY t.assignee_user_id, t.closed_at DESC
  LOOP
    v_level := COALESCE(p_overrides->>rec.user_id::text, p_level);
    IF v_level NOT IN ('normal','good','very_good','excellent','very_excellent') THEN
      v_level := p_level;
    END IF;
    v_pts := CASE v_level
      WHEN 'normal' THEN 1 WHEN 'good' THEN 2 WHEN 'very_good' THEN 4
      WHEN 'excellent' THEN 7 ELSE 10 END;

    SELECT id, points INTO v_rating, v_old_pts
      FROM public.mos_creative_ratings
     WHERE content_id = p_content_id AND contributor_user_id = rec.user_id;

    IF v_rating IS NULL THEN
      INSERT INTO public.mos_creative_ratings
        (content_id, contributor_user_id, contributor_role_key, level,
         is_override, points, rated_by)
      VALUES (p_content_id, rec.user_id, rec.role_key, v_level,
              (p_overrides ? rec.user_id::text), v_pts, v_rater)
      RETURNING id INTO v_rating;
      IF COALESCE((SELECT xp_rewards_enabled FROM public.mos_perf_settings WHERE id), false) THEN
        INSERT INTO public.mos_xp_ledger (user_id, source, ref_id, points, note)
        VALUES (rec.user_id, 'rating', v_rating, v_pts, v_level)
        ON CONFLICT (ref_id) WHERE source = 'rating' DO NOTHING;
      END IF;
    ELSE
      UPDATE public.mos_creative_ratings
         SET level = v_level, points = v_pts,
             is_override = (p_overrides ? rec.user_id::text),
             rated_by = v_rater, updated_at = now()
       WHERE id = v_rating;
      IF v_old_pts <> v_pts
         AND COALESCE((SELECT xp_rewards_enabled FROM public.mos_perf_settings WHERE id), false) THEN
        INSERT INTO public.mos_xp_ledger (user_id, source, ref_id, points, note)
        VALUES (rec.user_id, 'adjustment', v_rating, v_pts - v_old_pts, 're-rated to ' || v_level);
      END IF;
    END IF;
    v_count := v_count + 1;
  END LOOP;

  IF v_count = 0 THEN
    RAISE EXCEPTION 'MOS:NO_CONTRIBUTORS';
  END IF;
  RETURN jsonb_build_object('rated', v_count);
END $function$;
REVOKE ALL ON FUNCTION public."mos_perf_rate_content"(p_content_id uuid, p_level text, p_overrides jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_perf_rate_content"(p_content_id uuid, p_level text, p_overrides jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_perf_sla_hours(p_role_key text, p_bucket text, p_step_key text)
 RETURNS numeric
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT s.sla_hours FROM public.mos_role_sla s
  JOIN public.roles r ON r.id = s.role_id
  WHERE r.key = 'mos_' || p_role_key
    AND (s.bucket = p_bucket OR s.bucket = '*')
    AND (s.step_key = COALESCE(p_step_key, '*') OR s.step_key = '*')
  ORDER BY (s.bucket <> '*') DESC, (s.step_key <> '*') DESC
  LIMIT 1;
$function$;
REVOKE ALL ON FUNCTION public."mos_perf_sla_hours"(p_role_key text, p_bucket text, p_step_key text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_perf_sla_hours"(p_role_key text, p_bucket text, p_step_key text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_perf_task_block(p_task_source text, p_task_id uuid, p_blocked boolean, p_reason text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_by uuid := public.wassell_app_user_id(auth.uid());
BEGIN
  PERFORM public.mos_ledger_lock();

  IF NOT public.wassell_mos_can('manage_performance') THEN
    RAISE EXCEPTION 'MOS:NOT_ALLOWED' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_blocked AND NULLIF(btrim(COALESCE(p_reason, '')), '') IS NULL THEN
    RAISE EXCEPTION 'MOS:NOTE_REQUIRED';
  END IF;
  IF p_task_source = 'workflow' THEN
    IF p_blocked THEN
      UPDATE public.workflow_role_tasks
         SET blocked = true, blocked_reason = p_reason, blocked_by = v_by,
             blocked_at = now(), updated_at = now()
       WHERE id = p_task_id AND status = 'open' AND NOT blocked;
    ELSE
      UPDATE public.workflow_role_tasks
         SET blocked = false,
             due_at = CASE WHEN due_at IS NOT NULL AND blocked_at IS NOT NULL
                           THEN due_at + (now() - blocked_at) ELSE due_at END,
             updated_at = now()
       WHERE id = p_task_id AND blocked;
    END IF;
  ELSIF p_task_source = 'manual' THEN
    IF p_blocked THEN
      UPDATE public.mos_manual_tasks
         SET blocked = true, blocked_reason = p_reason, blocked_by = v_by,
             blocked_at = now(), updated_at = now()
       WHERE id = p_task_id AND status = 'open' AND NOT blocked;
    ELSE
      UPDATE public.mos_manual_tasks
         SET blocked = false,
             due_at = CASE WHEN due_at IS NOT NULL AND blocked_at IS NOT NULL
                           THEN due_at + (now() - blocked_at) ELSE due_at END,
             updated_at = now()
       WHERE id = p_task_id AND blocked;
    END IF;
  ELSE
    RAISE EXCEPTION 'MOS:BAD_TASK_SOURCE %', p_task_source;
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'MOS:TASK_NOT_FOUND'; END IF;
END $function$;
REVOKE ALL ON FUNCTION public."mos_perf_task_block"(p_task_source text, p_task_id uuid, p_blocked boolean, p_reason text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_perf_task_block"(p_task_source text, p_task_id uuid, p_blocked boolean, p_reason text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_perf_today()
 RETURNS date
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  SELECT (now() AT TIME ZONE 'Asia/Riyadh')::date;
$function$;
REVOKE ALL ON FUNCTION public."mos_perf_today"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.mos_person_future_items(p_user_id uuid, p_capacity_key text, p_horizon_days integer)
 RETURNS TABLE(kind text, task_id uuid, reservation_id uuid, subject_table text, subject_id uuid, step_key text, role_key text, planned_day date, readiness text, executable boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH today AS (SELECT public.mos_perf_today() AS d)
  SELECT 'task', t.id, t.reservation_id, t.subject_table, t.subject_id, t.step_key, t.role_key,
         t.scheduled_start, public.mos_item_readiness(t.id, NULL),
         public.mos_item_executable(t.id, NULL)
    FROM public.workflow_role_tasks t
    JOIN public.mos_task_reservations r ON r.consumed_task_id = t.id AND r.status = 'bound'
    JOIN public.mos_step_rules sr ON sr.step_key = t.step_key, today
   WHERE t.status = 'open' AND t.assignee_user_id IS NULL
     AND r.assignee_user_id = p_user_id AND sr.capacity_key = p_capacity_key
     AND t.scheduled_start > today.d AND t.scheduled_start <= today.d + p_horizon_days
  UNION ALL
  SELECT 'reservation', NULL, r.id,
         CASE WHEN r.row_id IS NOT NULL THEN 'mos_content_rows' ELSE 'mos_content' END,
         COALESCE(r.row_id, r.content_id), r.step_key, r.role_key,
         r.planned_start, public.mos_item_readiness(NULL, r.id),
         public.mos_item_executable(NULL, r.id)
    FROM public.mos_task_reservations r
    JOIN public.mos_step_rules sr ON sr.step_key = r.step_key, today
   WHERE r.status = 'reserved' AND r.assignee_user_id = p_user_id AND sr.capacity_key = p_capacity_key
     AND COALESCE(r.row_id, r.content_id) IS NOT NULL
     AND r.planned_start > today.d AND r.planned_start <= today.d + p_horizon_days
     AND NOT EXISTS (SELECT 1 FROM public.workflow_role_tasks x
                      WHERE x.subject_table = CASE WHEN r.row_id IS NOT NULL THEN 'mos_content_rows' ELSE 'mos_content' END
                        AND x.subject_id = COALESCE(r.row_id, r.content_id));
$function$;
REVOKE ALL ON FUNCTION public."mos_person_future_items"(p_user_id uuid, p_capacity_key text, p_horizon_days integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_person_future_items"(p_user_id uuid, p_capacity_key text, p_horizon_days integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_person_idle(p_user_id uuid, p_capacity_key text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT NOT EXISTS (
    SELECT 1 FROM public.workflow_role_tasks a
      JOIN public.mos_step_rules sr ON sr.step_key = a.step_key
     WHERE a.status = 'open' AND a.assignee_user_id = p_user_id AND a.blocked IS NOT TRUE
       AND sr.capacity_key = p_capacity_key);
$function$;
REVOKE ALL ON FUNCTION public."mos_person_idle"(p_user_id uuid, p_capacity_key text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_person_idle"(p_user_id uuid, p_capacity_key text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_pick_holder(p_task_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  t public.workflow_role_tasks%ROWTYPE; v_planned uuid; v_cap text; v_pick uuid;
BEGIN
  SELECT * INTO t FROM public.workflow_role_tasks WHERE id = p_task_id;
  SELECT r.assignee_user_id INTO v_planned FROM public.mos_task_reservations r
   WHERE r.consumed_task_id = t.id AND r.status = 'bound' LIMIT 1;
  IF v_planned IS NOT NULL
     AND v_planned IN (SELECT public.mos_role_routine_holders(t.role_key))
     AND NOT public.mos_on_leave(v_planned, public.mos_perf_today()) THEN
    RETURN v_planned;
  END IF;
  v_cap := public.mos_capacity_key_of(t.step_key);
  SELECT h.uid INTO v_pick
    FROM public.mos_role_routine_holders(t.role_key) h(uid)
   WHERE NOT public.mos_on_leave(h.uid, public.mos_perf_today())
   ORDER BY (SELECT COALESCE(sum(COALESCE(a.units, 1)), 0)
               FROM public.workflow_role_tasks a
               LEFT JOIN public.mos_step_rules sr ON sr.step_key = a.step_key
              WHERE a.status = 'open' AND a.assignee_user_id = h.uid
                AND (v_cap IS NULL OR sr.capacity_key = v_cap)) ASC,
            (SELECT max(a.assigned_at) FROM public.workflow_role_tasks a
              WHERE a.assignee_user_id = h.uid AND a.role_key = t.role_key) ASC NULLS FIRST,
            h.uid
   LIMIT 1;
  RETURN v_pick;
END $function$;
REVOKE ALL ON FUNCTION public."mos_pick_holder"(p_task_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_pick_holder"(p_task_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_plan_carried_cells(p_reservations jsonb, p_carried_idx integer[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT COALESCE(jsonb_agg(jsonb_build_object('user_id', x.r ->> 'assignee_user_id', 'bucket', COALESCE(x.r ->> 'bucket', 'post'), 'day', s.day)), '[]'::jsonb)
    FROM (SELECT r, (ord - 1)::int AS idx FROM jsonb_array_elements(COALESCE(p_reservations, '[]'::jsonb)) WITH ORDINALITY t(r, ord)) x
    CROSS JOIN LATERAL public.mos_spread_effort_mode(GREATEST((x.r ->> 'planned_start')::date, public.mos_perf_today()),
                                                    COALESCE((x.r ->> 'weight')::numeric, 1),
                                                    NULLIF(x.r ->> 'row_key', '') IS NOT NULL) s
   WHERE x.idx = ANY (p_carried_idx) AND NULLIF(x.r ->> 'assignee_user_id', '') IS NOT NULL;
$function$;
REVOKE ALL ON FUNCTION public."mos_plan_carried_cells"(p_reservations jsonb, p_carried_idx integer[]) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_plan_carried_cells"(p_reservations jsonb, p_carried_idx integer[]) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_plan_chain(p_subject_table text, p_subject_id uuid)
 RETURNS TABLE(step_key text, sort_order integer, booked_day date, target_hours numeric, allowance_hours numeric, plan_handoff_at timestamp with time zone, plan_due_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  r        record;
  v_prev_h timestamptz := NULL;
  v_prev_t numeric := NULL;
  v_cand   timestamptz;
BEGIN
  FOR r IN
    SELECT res.step_key, public.mos_step_sort(res.step_key) AS so, res.planned_start,
           public.mos_step_target_hours(res.step_key) AS tgt,
           COALESCE(sr.allowance_hours, 24) AS allow
      FROM public.mos_task_reservations res
      LEFT JOIN public.mos_step_rules sr ON sr.step_key = res.step_key
     WHERE res.status IN ('reserved','stale','bound','consumed')
       AND ((p_subject_table = 'mos_content_rows' AND res.row_id = p_subject_id)
         OR (p_subject_table = 'mos_content'      AND res.content_id = p_subject_id))
     ORDER BY public.mos_step_sort(res.step_key), res.planned_start
  LOOP
    IF v_prev_h IS NULL THEN
      plan_handoff_at := public.mos_day_start(r.planned_start);
    ELSE
      v_cand := CASE WHEN v_prev_t IS NULL THEN v_prev_h
                     ELSE public.mos_work_due_at(v_prev_h, v_prev_t) END;
      plan_handoff_at := GREATEST(public.mos_day_start(r.planned_start), v_cand);
    END IF;
    step_key := r.step_key; sort_order := r.so; booked_day := r.planned_start;
    target_hours := r.tgt; allowance_hours := r.allow;
    plan_due_at := public.mos_work_due_at(plan_handoff_at, r.allow);
    v_prev_h := plan_handoff_at; v_prev_t := r.tgt;
    RETURN NEXT;
  END LOOP;
END $function$;
REVOKE ALL ON FUNCTION public."mos_plan_chain"(p_subject_table text, p_subject_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_plan_chain"(p_subject_table text, p_subject_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_plan_consume_reservation(p_task_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_task   public.workflow_role_tasks%ROWTYPE;
  v_res    public.mos_task_reservations%ROWTYPE;
  v_key    text;
  v_is_row boolean;
  v_chain  record;
BEGIN
  PERFORM public.mos_ledger_lock();

  SELECT * INTO v_task FROM public.workflow_role_tasks WHERE id = p_task_id FOR UPDATE;
  IF NOT FOUND OR v_task.status <> 'open'
     OR v_task.subject_table NOT IN ('mos_content', 'mos_content_rows') THEN
    RETURN NULL;
  END IF;
  IF v_task.reservation_id IS NOT NULL THEN
    RETURN v_task.reservation_id;
  END IF;

  v_is_row := v_task.subject_table = 'mos_content_rows';
  IF v_is_row THEN
    SELECT r.row_key INTO v_key FROM public.mos_content_rows r WHERE r.id = v_task.subject_id;
  ELSE
    SELECT cp.content_key INTO v_key FROM public.mos_content_plan cp WHERE cp.content_id = v_task.subject_id;
  END IF;

  -- The consume-search stays on reserved/stale: a `bound` reservation can never
  -- be bound twice (§9 E-LEDGER-6).
  SELECT * INTO v_res
    FROM public.mos_task_reservations r
   WHERE r.status IN ('reserved','stale')
     AND r.step_key = v_task.step_key
     AND (CASE WHEN v_is_row THEN
                 r.row_id = v_task.subject_id
                 OR (r.row_id IS NULL AND r.content_id IS NULL
                     AND v_key IS NOT NULL AND r.content_key = v_key)
               ELSE
                 r.content_id = v_task.subject_id
                 OR (r.content_id IS NULL AND r.row_id IS NULL
                     AND v_key IS NOT NULL AND r.content_key = v_key)
          END)
   ORDER BY (CASE WHEN v_is_row THEN r.row_id IS NOT NULL ELSE r.content_id IS NOT NULL END) DESC,
            r.planned_start
   LIMIT 1
   FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;

  UPDATE public.mos_task_reservations
     SET status           = 'bound',
         consumed_task_id = v_task.id,
         content_id       = CASE WHEN v_is_row THEN content_id ELSE v_task.subject_id END,
         row_id           = CASE WHEN v_is_row THEN v_task.subject_id ELSE row_id END,
         updated_at       = now()
   WHERE id = v_res.id;

  UPDATE public.workflow_role_tasks
     SET scheduled_start = v_res.planned_start,
         scheduled_end   = v_res.planned_end,
         effort_days     = GREATEST(v_res.weight, 0.5),
         reservation_id  = v_res.id,
         bucket          = COALESCE(bucket, v_res.bucket),
         units           = COALESCE(units, public.mos_task_units(v_task.subject_table, v_task.subject_id)),
         waiting_since   = NULL, waiting_reason = NULL
   WHERE id = v_task.id;

  -- planned handoff + deadline from the ONE chain implementation
  SELECT c.plan_handoff_at, c.plan_due_at INTO v_chain
    FROM public.mos_plan_chain(v_task.subject_table, v_task.subject_id) c
   WHERE c.step_key = v_task.step_key LIMIT 1;
  IF FOUND THEN
    UPDATE public.workflow_role_tasks
       SET plan_handoff_at = v_chain.plan_handoff_at, plan_due_at = v_chain.plan_due_at
     WHERE id = v_task.id;
  END IF;

  RETURN v_res.id;
END $function$;
REVOKE ALL ON FUNCTION public."mos_plan_consume_reservation"(p_task_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_plan_consume_reservation"(p_task_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_plan_proposed_minus(p_reservations jsonb, p_carried_idx integer[])
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT COALESCE(jsonb_agg(r ORDER BY ord), '[]'::jsonb)
    FROM jsonb_array_elements(COALESCE(p_reservations, '[]'::jsonb)) WITH ORDINALITY t(r, ord)
   WHERE NOT ((ord - 1)::int = ANY (COALESCE(p_carried_idx, '{}')));
$function$;
REVOKE ALL ON FUNCTION public."mos_plan_proposed_minus"(p_reservations jsonb, p_carried_idx integer[]) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.mos_plan_release(p_content_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.wassell_mos_can('plan_campaign') THEN
    RAISE EXCEPTION 'MOS:NOT_ALLOWED' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN public.mos_plan_release_internal(p_content_id);
END $function$;
REVOKE ALL ON FUNCTION public."mos_plan_release"(p_content_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_plan_release"(p_content_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_plan_release_internal(p_content_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_n integer; v_key text;
BEGIN
  PERFORM public.mos_ledger_lock();
  SELECT content_key INTO v_key FROM public.mos_content_plan WHERE content_id = p_content_id;
  UPDATE public.mos_task_reservations r
     SET status = 'released', updated_at = now()
   WHERE r.status IN ('reserved','stale')
     AND (r.content_id = p_content_id
          OR (r.content_id IS NULL AND v_key IS NOT NULL AND r.content_key = v_key));
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN COALESCE(v_n, 0);
END $function$;
REVOKE ALL ON FUNCTION public."mos_plan_release_internal"(p_content_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_plan_release_internal"(p_content_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_plan_repair(p_campaign_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_today date := public.mos_perf_today(); v_staled int := 0; v_late int := 0; v_batches int := 0;
BEGIN
  PERFORM public.mos_ledger_lock();
  UPDATE public.mos_task_reservations res
     SET status = 'stale', updated_at = now()
   WHERE res.status = 'reserved' AND res.planned_end < v_today AND res.consumed_task_id IS NULL
     AND (p_campaign_id IS NULL
          OR EXISTS (SELECT 1 FROM public.mos_content_plan cp
                      WHERE cp.content_id = res.content_id AND cp.campaign_id = p_campaign_id));
  GET DIAGNOSTICS v_staled = ROW_COUNT;

  UPDATE public.mos_content_plan cp SET status = 'late'
   WHERE cp.status IN ('planned','in_production','at_risk')
     AND cp.required_ready_at IS NOT NULL AND cp.required_ready_at < v_today
     AND (p_campaign_id IS NULL OR cp.campaign_id = p_campaign_id);
  GET DIAGNOSTICS v_late = ROW_COUNT;

  UPDATE public.mos_publish_batches b SET status = v.risk
    FROM public.mos_publish_batch_v v
   WHERE v.id = b.id AND b.status <> v.risk
     AND v.risk IN ('planned','on_track','at_risk','late','done')
     AND (p_campaign_id IS NULL OR b.campaign_id = p_campaign_id);
  GET DIAGNOSTICS v_batches = ROW_COUNT;

  RETURN jsonb_build_object('staled', v_staled, 'redated', 0, 'at_risk', 0, 'late', v_late,
                            'batches', v_batches, 'risk', public.mos_risk_sweep());
END $function$;
REVOKE ALL ON FUNCTION public."mos_plan_repair"(p_campaign_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_plan_repair"(p_campaign_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_plan_resolve_carry(p_campaign_id uuid, p_plan_id uuid, p_reservations jsonb, p_materialise jsonb)
 RETURNS TABLE(idx integer, item_key text, row_key text, step_key text, subject_key text, reservation_id uuid, res_status text, res_plan_id uuid, res_task_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH execs AS (
    SELECT e ->> 'key' AS ekey,
           COALESCE(NULLIF(e ->> 'execution_id', '')::uuid,
                    public.mos_campaign_execution_for(p_campaign_id, e ->> 'platform')) AS eid
      FROM jsonb_array_elements(COALESCE(p_materialise -> 'executions', '[]'::jsonb)) e),
  entries AS (
    SELECT (ord - 1)::int AS idx, r ->> 'item_key' AS item_key, NULLIF(r ->> 'row_key', '') AS row_key,
           r ->> 'step_key' AS step_key, NULLIF(r ->> 'cycle_key', '') AS cycle_key, NULLIF(r ->> 'cycle_id', '') AS cycle_id_txt
      FROM jsonb_array_elements(COALESCE(p_reservations, '[]'::jsonb)) WITH ORDINALITY t(r, ord)),
  resolved AS (
    SELECT en.idx, en.item_key, en.row_key, en.step_key,
      CASE WHEN en.row_key IS NOT NULL THEN
             (SELECT rw.id::text FROM public.mos_content_rows rw WHERE rw.row_key = en.row_key)
           ELSE COALESCE(
             (SELECT cp.content_id::text FROM public.mos_content_plan cp
                LEFT JOIN public.mos_campaign_plans p ON p.id = cp.plan_id
               WHERE cp.content_key = en.item_key
                 AND (cp.plan_id = p_plan_id OR (p_campaign_id IS NOT NULL AND p.campaign_id = p_campaign_id))
               LIMIT 1),
             (SELECT sl.content_id::text FROM public.mos_creative_slots sl
               WHERE sl.content_key = en.item_key AND sl.content_id IS NOT NULL
                 AND sl.execution_id IN (SELECT eid FROM execs WHERE eid IS NOT NULL) LIMIT 1),
             (SELECT cy.id::text || ':' || en.item_key FROM public.mos_refresh_cycles cy
               WHERE cy.id = COALESCE(en.cycle_id_txt::uuid,
                       (SELECT cy2.id FROM public.mos_refresh_cycles cy2 JOIN execs ex ON ex.eid = cy2.execution_id
                         WHERE en.cycle_key IS NOT NULL AND ex.ekey = split_part(en.cycle_key, '#', 1)
                           AND cy2.round = NULLIF(split_part(en.cycle_key, '#', 2), '')::int LIMIT 1)))
           ) END AS subject_key
      FROM entries en)
  SELECT r.idx, r.item_key, r.row_key, r.step_key, r.subject_key, res.id, res.status, res.plan_id, res.consumed_task_id
    FROM resolved r
    JOIN public.mos_task_reservations res
      ON res.step_key = r.step_key AND res.status IN ('bound','consumed','reserved','stale')
     AND COALESCE(res.content_id::text, res.row_id::text, res.cycle_id::text || ':' || res.content_key) = r.subject_key
   WHERE r.subject_key IS NOT NULL;
$function$;
REVOKE ALL ON FUNCTION public."mos_plan_resolve_carry"(p_campaign_id uuid, p_plan_id uuid, p_reservations jsonb, p_materialise jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_plan_resolve_carry"(p_campaign_id uuid, p_plan_id uuid, p_reservations jsonb, p_materialise jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_plan_start_due()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_today   date := public.mos_perf_today();
  r record; s record;
  v_started int := 0; v_rows int := 0; v_shells int := 0; v_cycles int := 0;
  v_ct uuid; v_ver uuid; v_new uuid; v_first jsonb; v_res jsonb;
BEGIN
  PERFORM public.mos_ledger_lock();
  PERFORM set_config('mos.in_refill', '1', true);   -- openers below only queue refills

  FOR r IN
    SELECT q.st, q.id, q.ver
      FROM (
        SELECT 'mos_content_rows'::text AS st, rw.id, rw.workflow_version_id AS ver
          FROM public.mos_content_rows rw
         WHERE EXISTS (SELECT 1 FROM public.mos_task_reservations tr
                        WHERE tr.row_id = rw.id AND tr.status IN ('reserved','stale')
                          AND tr.planned_start <= v_today)
           AND NOT EXISTS (SELECT 1 FROM public.workflow_role_tasks t
                            WHERE t.subject_table = 'mos_content_rows' AND t.subject_id = rw.id)
        UNION ALL
        SELECT 'mos_content', c.id, c.workflow_version_id
          FROM public.mos_content_plan cp
          JOIN public.mos_content c ON c.id = cp.content_id AND c.row_id IS NULL
         WHERE cp.status = 'planned'
           AND (cp.production_start IS NOT NULL AND cp.production_start <= v_today
                OR EXISTS (SELECT 1 FROM public.mos_task_reservations tr
                            WHERE tr.content_id = c.id AND tr.status IN ('reserved','stale')
                              AND tr.planned_start <= v_today))
           AND NOT EXISTS (SELECT 1 FROM public.workflow_role_tasks t
                            WHERE t.subject_table = 'mos_content' AND t.subject_id = cp.content_id)
      ) q
     WHERE NOT public.mos_subject_inactive(q.st, q.id)
     ORDER BY public.mos_subject_publish_at(q.st, q.id) ASC NULLS LAST, public.mos_subject_publish_rank(q.st, q.id) ASC, q.id
  LOOP
    SELECT v.definition->'metadata'->'steps'->0 INTO v_first FROM public.workflow_versions v WHERE v.id = r.ver;
    IF v_first IS NULL THEN
      RAISE WARNING 'MOS:START_NO_WORKFLOW % % has no pinned workflow steps', r.st, r.id;
      CONTINUE;
    END IF;
    v_res := public.mos_task_open(r.st, r.id);
    IF (v_res ->> 'opened_task_id') IS NULL THEN CONTINUE; END IF;
    IF r.st = 'mos_content_rows' THEN
      UPDATE public.mos_content_plan cp SET status = 'in_production'
       WHERE cp.status = 'planned'
         AND cp.content_id IN (SELECT c.id FROM public.mos_content c WHERE c.row_id = r.id);
      v_rows := v_rows + 1;
    ELSE
      UPDATE public.mos_content_plan SET status = 'in_production' WHERE content_id = r.id;
    END IF;
    v_started := v_started + 1;
  END LOOP;

  UPDATE public.mos_content_plan cp SET status = 'in_production'
   WHERE cp.status = 'planned'
     AND (EXISTS (SELECT 1 FROM public.workflow_role_tasks t
                   WHERE t.subject_table = 'mos_content' AND t.subject_id = cp.content_id)
       OR EXISTS (SELECT 1 FROM public.mos_content c
                    JOIN public.workflow_role_tasks t ON t.subject_table = 'mos_content_rows' AND t.subject_id = c.row_id
                   WHERE c.id = cp.content_id));

  FOR r IN
    SELECT cy.id AS cycle_id, cy.execution_id, cy.round, ex.campaign_id, cm.name AS campaign_name, cm.project_id
      FROM public.mos_refresh_cycles cy
      JOIN public.mos_campaign_executions ex ON ex.id = cy.execution_id
      LEFT JOIN public.mos_campaigns cm ON cm.id = ex.campaign_id
     WHERE cy.status = 'scheduled' AND cy.production_start_on IS NOT NULL AND cy.production_start_on <= v_today
     ORDER BY cy.production_start_on, cy.round
  LOOP
    SELECT ct.id, (SELECT wv.id FROM public.workflow_versions wv WHERE wv.workflow_id = ct.workflow_id ORDER BY wv.version_no DESC LIMIT 1)
      INTO v_ct, v_ver FROM public.mos_content_types ct WHERE ct.key = 'post' AND ct.archived_at IS NULL;
    IF v_ct IS NOT NULL THEN
      FOR s IN
        SELECT sl.id, sl.slot_index, sl.kind, sl.content_key FROM public.mos_creative_slots sl
         WHERE sl.cycle_id = r.cycle_id AND sl.content_id IS NULL AND sl.status = 'reserved'
         ORDER BY sl.slot_index
      LOOP
        INSERT INTO public.mos_content (content_type_id, workflow_id, workflow_version_id, title, project_id, project_ids, campaign_id, purpose)
        SELECT v_ct, ct.workflow_id, v_ver,
               COALESCE(r.campaign_name, 'حملة') || ' — تحديث ' || r.round || '/' || (s.slot_index + 1),
               r.project_id,
               CASE WHEN r.project_id IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(r.project_id) END,
               r.campaign_id, 'paid'
          FROM public.mos_content_types ct WHERE ct.id = v_ct
        RETURNING id INTO v_new;
        UPDATE public.mos_creative_slots SET content_id = v_new, status = 'producing' WHERE id = s.id;
        UPDATE public.mos_task_reservations SET content_id = v_new
         WHERE content_id IS NULL AND row_id IS NULL AND cycle_id = r.cycle_id
           AND content_key IS NOT NULL AND content_key = s.content_key;
        PERFORM public.mos_task_open('mos_content', v_new);
        v_started := v_started + 1; v_shells := v_shells + 1;
      END LOOP;
    END IF;
    UPDATE public.mos_refresh_cycles SET status = 'producing' WHERE id = r.cycle_id AND status = 'scheduled';
    v_cycles := v_cycles + 1;
  END LOOP;

  PERFORM set_config('mos.in_refill', '0', true);
  RETURN jsonb_build_object('started', v_started, 'rows_started', v_rows, 'shells_created', v_shells,
                            'cycles_started', v_cycles, 'dispatch', public.mos_refill(NULL));
END $function$;
REVOKE ALL ON FUNCTION public."mos_plan_start_due"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_plan_start_due"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_planned_steps(p_user_id uuid, p_horizon_days integer DEFAULT NULL::integer)
 RETURNS TABLE(band text, kind text, task_id uuid, reservation_id uuid, subject_table text, subject_id uuid, step_key text, role_key text, planned_day date, plan_due_at timestamp with time zone, readiness text, executable boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_h int := COALESCE(p_horizon_days, public.mos_planning_num('band_c_horizon_days', 14)::int);
BEGIN
  IF auth.uid() IS NOT NULL AND p_user_id IS DISTINCT FROM public.wassell_app_user_id(auth.uid())
     AND NOT public.wassell_mos_can('assign') THEN
    RAISE EXCEPTION 'MOS:NOT_ALLOWED' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY
  -- B: offered to me
  SELECT 'available_early', 'task', t.id, t.reservation_id, t.subject_table, t.subject_id, t.step_key, t.role_key,
         t.scheduled_start, t.plan_due_at, public.mos_item_readiness(t.id, NULL), public.mos_item_executable(t.id, NULL)
    FROM public.workflow_role_tasks t
   WHERE t.status = 'open' AND t.assignee_user_id IS NULL AND t.offered_to_user_id = p_user_id
  UNION ALL
  -- C: open unassigned tasks of my roles that are not offered (planned to me, or to nobody)
  SELECT 'planned', 'task', t.id, t.reservation_id, t.subject_table, t.subject_id, t.step_key, t.role_key,
         t.scheduled_start, t.plan_due_at, public.mos_item_readiness(t.id, NULL), public.mos_item_executable(t.id, NULL)
    FROM public.workflow_role_tasks t
    LEFT JOIN public.mos_task_reservations r ON r.consumed_task_id = t.id AND r.status = 'bound'
   WHERE t.status = 'open' AND t.assignee_user_id IS NULL AND t.offered_to_user_id IS NULL
     AND public.mos_user_holds_role(p_user_id, t.role_key)
     AND (r.assignee_user_id IS NULL OR r.assignee_user_id = p_user_id)
     AND (t.scheduled_start IS NULL OR t.scheduled_start <= public.mos_perf_today() + v_h)
  UNION ALL
  -- C: my reservations with no task yet
  SELECT 'planned', 'reservation', NULL, r.id,
         CASE WHEN r.row_id IS NOT NULL THEN 'mos_content_rows' ELSE 'mos_content' END,
         COALESCE(r.row_id, r.content_id), r.step_key, r.role_key, r.planned_start,
         (SELECT c.plan_due_at FROM public.mos_plan_chain(
             CASE WHEN r.row_id IS NOT NULL THEN 'mos_content_rows' ELSE 'mos_content' END,
             COALESCE(r.row_id, r.content_id)) c WHERE c.step_key = r.step_key LIMIT 1),
         public.mos_item_readiness(NULL, r.id), public.mos_item_executable(NULL, r.id)
    FROM public.mos_task_reservations r
   WHERE r.status IN ('reserved','stale') AND r.assignee_user_id = p_user_id
     AND COALESCE(r.row_id, r.content_id) IS NOT NULL
     AND r.planned_start <= public.mos_perf_today() + v_h
     AND NOT EXISTS (SELECT 1 FROM public.workflow_role_tasks x
                      WHERE x.subject_table = CASE WHEN r.row_id IS NOT NULL THEN 'mos_content_rows' ELSE 'mos_content' END
                        AND x.subject_id = COALESCE(r.row_id, r.content_id) AND x.status = 'open'
                        AND x.step_key = r.step_key)
  ORDER BY 9 NULLS LAST, 7;
END $function$;
REVOKE ALL ON FUNCTION public."mos_planned_steps"(p_user_id uuid, p_horizon_days integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_planned_steps"(p_user_id uuid, p_horizon_days integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_planning_cfg()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT COALESCE((SELECT value FROM public.mos_settings WHERE key = 'planning'), '{}'::jsonb);
$function$;
REVOKE ALL ON FUNCTION public."mos_planning_cfg"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_planning_cfg"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_planning_num(p_key text, p_default numeric)
 RETURNS numeric
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT COALESCE((public.mos_planning_cfg() ->> p_key)::numeric, p_default);
$function$;
REVOKE ALL ON FUNCTION public."mos_planning_num"(p_key text, p_default numeric) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_planning_num"(p_key text, p_default numeric) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_platform_automatable(p_platform text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT COALESCE((public.mos_planning_cfg() ->> 'release_auto_publish')::boolean, true)
     AND NOT COALESCE(
           public.mos_planning_cfg() -> 'release_manual_platforms' @> to_jsonb(p_platform), false)
     AND EXISTS (SELECT 1 FROM public.mos_platform_accounts a
                  WHERE a.platform = p_platform
                    AND a.archived_at IS NULL
                    AND a.is_connected IS TRUE
                    AND a.can_publish IS TRUE);
$function$;
REVOKE ALL ON FUNCTION public."mos_platform_automatable"(p_platform text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_platform_automatable"(p_platform text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_platform_automatable_map()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT COALESCE(jsonb_object_agg(p.platform, public.mos_platform_automatable(p.platform)), '{}'::jsonb)
    FROM (SELECT DISTINCT platform FROM public.mos_platform_accounts WHERE archived_at IS NULL) p;
$function$;
REVOKE ALL ON FUNCTION public."mos_platform_automatable_map"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_platform_automatable_map"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_promote_approval_asset(p_content_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_asset uuid;
BEGIN
  SELECT approval_asset_id INTO v_asset FROM public.mos_content WHERE id = p_content_id;
  IF v_asset IS NULL THEN RETURN NULL; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.mos_asset_links
     WHERE content_id = p_content_id AND asset_id = v_asset
  ) THEN
    RETURN NULL;
  END IF;
  IF EXISTS (SELECT 1 FROM public.mos_asset_links
              WHERE content_id = p_content_id AND asset_id = v_asset AND role LIKE 'final%') THEN
    RETURN v_asset;
  END IF;
  INSERT INTO public.mos_asset_links (asset_id, content_id, role)
    VALUES (v_asset, p_content_id, 'final')
    ON CONFLICT (asset_id, content_id) DO UPDATE
      SET role = CASE WHEN mos_asset_links.role LIKE 'final%' THEN mos_asset_links.role ELSE 'final' END;
  RETURN v_asset;
END $function$;
REVOKE ALL ON FUNCTION public."mos_promote_approval_asset"(p_content_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_promote_approval_asset"(p_content_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_publication_default_account()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NEW.account_id IS NOT NULL OR NEW.platform IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT a.id INTO NEW.account_id
    FROM public.mos_platform_accounts a
   WHERE a.platform = NEW.platform
     AND a.archived_at IS NULL
     AND a.is_connected IS TRUE
     AND a.can_publish IS TRUE
   ORDER BY a.sort_order NULLS LAST, a.created_at
   LIMIT 1;

  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."mos_publication_default_account"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_publication_default_account"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_publication_risk(p_subject_table text, p_subject_id uuid)
 RETURNS TABLE(projected_ready_at timestamp with time zone, required_ready_at timestamp with time zone, publish_at timestamp with time zone, risk text, risk_step text, risk_reason text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_now      timestamptz := clock_timestamp();
  v_paid     boolean := false;
  v_open     public.workflow_role_tasks%ROWTYPE;
  v_ver      uuid; v_steps jsonb; v_pos int;
  v_cursor   timestamptz; v_target numeric; v_daystart timestamptz;
  v_lead     numeric; v_A date;
  v_n_tasks  int; v_complete boolean := false; v_has_live_res boolean;
  v_last_prod int;
  r          record;
  v_pub      record; v_ad record;
BEGIN
  projected_ready_at := NULL; required_ready_at := NULL; publish_at := NULL;
  risk := NULL; risk_step := NULL; risk_reason := NULL;

  IF p_subject_table = 'mos_content' THEN
    SELECT (c.purpose = 'paid') INTO v_paid FROM public.mos_content c WHERE c.id = p_subject_id;
  END IF;

  -- instants
  IF v_paid THEN
    SELECT s.activate_on INTO v_A FROM public.mos_creative_slots s
     WHERE s.content_id = p_subject_id AND s.activate_on IS NOT NULL ORDER BY s.activate_on LIMIT 1;
    v_lead := public.mos_planning_num('ad_build_lead_hours', 2);
    IF v_A IS NOT NULL THEN
      required_ready_at := public.mos_day_start(v_A) - make_interval(hours => v_lead::int);
      publish_at        := public.mos_day_start(v_A + 1);
    END IF;
  ELSE
    SELECT min(pb.planned_at) INTO publish_at
      FROM public.mos_publications pb JOIN public.mos_content c ON c.id = pb.content_id
     WHERE pb.status <> 'cancelled'
       AND ((p_subject_table = 'mos_content_rows' AND c.row_id = p_subject_id)
         OR (p_subject_table = 'mos_content' AND c.id = p_subject_id));
    v_lead := public.mos_planning_num('release_lead_hours', 2);
    IF publish_at IS NOT NULL THEN
      required_ready_at := publish_at - make_interval(hours => v_lead::int);
    END IF;
  END IF;

  v_ver := public.mos_subject_version_id(p_subject_table, p_subject_id);
  SELECT v.definition -> 'metadata' -> 'steps' INTO v_steps FROM public.workflow_versions v WHERE v.id = v_ver;

  SELECT count(*) INTO v_n_tasks FROM public.workflow_role_tasks
   WHERE subject_table = p_subject_table AND subject_id = p_subject_id;
  SELECT * INTO v_open FROM public.workflow_role_tasks
   WHERE subject_table = p_subject_table AND subject_id = p_subject_id AND status = 'open' LIMIT 1;

  -- (C) production complete? latest task done+approved/submitted at/after the last production step
  SELECT max(public.mos_step_sort(sr.step_key)) INTO v_last_prod
    FROM public.mos_step_rules sr WHERE sr.target_hours IS NOT NULL;
  IF v_open.id IS NULL AND v_n_tasks > 0 THEN
    SELECT (x.status = 'done' AND x.result IN ('approved','submitted')
            AND public.mos_step_sort(x.step_key) >= COALESCE(v_last_prod, 0)) INTO v_complete
      FROM public.workflow_role_tasks x
     WHERE x.subject_table = p_subject_table AND x.subject_id = p_subject_id
     ORDER BY x.round DESC, public.mos_step_sort(x.step_key) DESC, x.closed_at DESC NULLS LAST LIMIT 1;
  END IF;

  IF v_open.id IS NOT NULL THEN
    -- (B) in production
    IF v_open.blocked THEN
      risk := 'blocked'; risk_step := v_open.step_key; risk_reason := COALESCE(v_open.blocked_reason, 'blocked');
      RETURN NEXT; RETURN;
    END IF;
    risk_step := v_open.step_key;
    SELECT c.booked_day INTO v_daystart FROM public.mos_plan_chain(p_subject_table, p_subject_id) c
     WHERE c.step_key = v_open.step_key LIMIT 1;
    v_target := public.mos_step_target_hours(v_open.step_key);
    v_cursor := COALESCE(v_open.assigned_at,
                         GREATEST(v_now, COALESCE(public.mos_day_start(v_daystart::date), v_now)));
    v_cursor := GREATEST(v_now, CASE WHEN v_target IS NULL THEN v_cursor
                                     ELSE public.mos_work_due_at(v_cursor, v_target) END);
    SELECT ord - 1 INTO v_pos FROM jsonb_array_elements(v_steps) WITH ORDINALITY e(elem, ord)
     WHERE elem ->> 'key' = v_open.step_key LIMIT 1;
    FOR r IN
      SELECT elem ->> 'key' AS k FROM jsonb_array_elements(v_steps) WITH ORDINALITY e(elem, ord)
       WHERE ord - 1 > COALESCE(v_pos, -1) ORDER BY ord
    LOOP
      v_target := public.mos_step_target_hours(r.k);
      CONTINUE WHEN v_target IS NULL;
      SELECT c.booked_day INTO v_daystart FROM public.mos_plan_chain(p_subject_table, p_subject_id) c
       WHERE c.step_key = r.k LIMIT 1;
      v_cursor := public.mos_work_due_at(GREATEST(v_cursor, COALESCE(public.mos_day_start(v_daystart::date), v_cursor)), v_target);
    END LOOP;
    projected_ready_at := v_cursor;
  ELSIF v_n_tasks = 0 THEN
    -- (A) not started: the whole chain from the first booked day
    SELECT EXISTS (SELECT 1 FROM public.mos_plan_chain(p_subject_table, p_subject_id)) INTO v_has_live_res;
    IF NOT v_has_live_res THEN
      risk := 'unscheduled'; risk_reason := 'not planned'; RETURN NEXT; RETURN;
    END IF;
    v_cursor := NULL;
    FOR r IN SELECT * FROM public.mos_plan_chain(p_subject_table, p_subject_id) ORDER BY sort_order LOOP
      CONTINUE WHEN r.target_hours IS NULL;
      IF v_cursor IS NULL THEN
        v_cursor := public.mos_work_due_at(GREATEST(v_now, public.mos_day_start(r.booked_day)), r.target_hours);
        risk_step := r.step_key;
      ELSE
        v_cursor := public.mos_work_due_at(GREATEST(v_cursor, public.mos_day_start(r.booked_day)), r.target_hours);
      END IF;
    END LOOP;
    projected_ready_at := v_cursor;
  ELSIF NOT v_complete THEN
    -- stalled: tasks exist, none open, production not finished (D19)
    risk := 'at_risk'; risk_reason := 'stalled: no open task'; RETURN NEXT; RETURN;
  END IF;

  IF NOT v_complete THEN
    IF publish_at IS NULL THEN
      risk := 'unscheduled'; risk_reason := CASE WHEN v_paid THEN 'no activation day' ELSE 'no publish date' END;
    ELSIF projected_ready_at <= required_ready_at THEN risk := 'on_track';
    ELSIF projected_ready_at <= publish_at THEN risk := 'at_risk';
    ELSE risk := 'late'; END IF;
    RETURN NEXT; RETURN;
  END IF;

  -- (C) terminal: production complete — judged by what actually happened, by time
  risk_step := CASE WHEN v_paid THEN 'activation' ELSE 'publication' END;
  IF v_paid THEN
    SELECT ea.status, ea.activated_at, ea.platform_ad_id, ea.creative -> 'auto_ad' AS auto_ad INTO v_ad
      FROM public.mos_execution_ads ea
     WHERE ea.content_id = p_subject_id AND ea.archived_at IS NULL
     ORDER BY ea.created_at DESC LIMIT 1;
    IF v_A IS NULL THEN risk := 'unscheduled'; risk_reason := 'no activation day';
    ELSIF v_ad.activated_at IS NOT NULL OR v_ad.auto_ad ->> 'ad_status' = 'ACTIVE' THEN risk := 'active';
    ELSIF v_ad.platform_ad_id IS NOT NULL AND v_now < publish_at THEN risk := 'on_track';
    ELSIF v_now < required_ready_at THEN risk := 'on_track';
    ELSIF v_now < publish_at THEN risk := 'at_risk'; risk_reason := 'ad not built';
    ELSE risk := 'late'; risk_reason := 'activation day passed, ad not live'; END IF;
  ELSE
    SELECT bool_and(pb.published_at IS NOT NULL OR pb.status = 'published') AS all_pub,
           bool_or(pb.bundle_error IS NOT NULL) AS any_err,
           bool_or(pb.status = 'planned') AS any_planned,
           count(*) AS n INTO v_pub
      FROM public.mos_publications pb JOIN public.mos_content c ON c.id = pb.content_id
     WHERE pb.status <> 'cancelled'
       AND ((p_subject_table = 'mos_content_rows' AND c.row_id = p_subject_id)
         OR (p_subject_table = 'mos_content' AND c.id = p_subject_id));
    IF COALESCE(v_pub.n, 0) = 0 OR publish_at IS NULL THEN risk := 'unscheduled'; risk_reason := 'no publish date';
    ELSIF v_pub.all_pub THEN risk := 'published';
    ELSIF v_pub.any_err THEN risk := 'late'; risk_reason := 'publish failed';
    ELSIF publish_at >= v_now THEN
      IF v_now > required_ready_at AND v_pub.any_planned THEN risk := 'at_risk'; risk_reason := 'not handed off';
      ELSE risk := 'on_track'; END IF;
    ELSE risk := 'late'; risk_reason := 'publish time passed'; END IF;
  END IF;
  RETURN NEXT;
END $function$;
REVOKE ALL ON FUNCTION public."mos_publication_risk"(p_subject_table text, p_subject_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_publication_risk"(p_subject_table text, p_subject_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_readiness_is_known(p_readiness text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT p_readiness IN ('blocked','inactive','reserved_future','ready')
      OR p_readiness LIKE 'awaiting:%';
$function$;
REVOKE ALL ON FUNCTION public."mos_readiness_is_known"(p_readiness text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.mos_refill(p_roles text[] DEFAULT NULL::text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  r          record;
  p          record;
  f          record;
  v_today    date := public.mos_perf_today();
  v_working  boolean := public.mos_is_working_day(public.mos_perf_today());
  v_released int := 0; v_assigned int := 0; v_unplanned int := 0; v_withdrawn int := 0;
  v_offered  int := 0; v_waiting int := 0; v_passes int := 0;
  v_pick     uuid; v_cap text; v_limit int; v_units numeric; v_open numeric;
  v_day      date; v_new uuid; v_h int;
BEGIN
  PERFORM public.mos_ledger_lock();
  PERFORM set_config('mos.in_refill', '1', true);
  v_h := public.mos_planning_num('band_c_horizon_days', 14)::int;

  LOOP
    v_passes := v_passes + 1;
    PERFORM set_config('mos.refill_again', '0', true);

    -- 0. strays: the assignee no longer holds the role → back to the reservation arm
    FOR r IN
      SELECT t.id FROM public.workflow_role_tasks t
       WHERE t.status = 'open' AND t.assignee_user_id IS NOT NULL
         AND t.subject_table IN ('mos_content','mos_content_rows')
         AND (p_roles IS NULL OR t.role_key = ANY (p_roles))
         AND NOT public.mos_subject_inactive(t.subject_table, t.subject_id)
         AND NOT public.mos_user_holds_role(t.assignee_user_id, t.role_key)
    LOOP
      PERFORM public.mos_task_release(r.id);
      v_released := v_released + 1;
    END LOOP;

    IF v_working THEN
      -- 1. mandatory: planned work whose day has come. Not capacity-gated (D2).
      FOR r IN
        SELECT t.id, t.step_key, t.role_key
          FROM public.workflow_role_tasks t
         WHERE t.status = 'open' AND t.assignee_user_id IS NULL
           AND t.reservation_id IS NOT NULL
           AND t.subject_table IN ('mos_content','mos_content_rows')
           AND (p_roles IS NULL OR t.role_key = ANY (p_roles))
           AND COALESCE(t.scheduled_start, v_today) <= v_today
           AND public.mos_item_readiness(t.id, NULL) = 'ready'
         ORDER BY public.mos_task_planned_day(t.id) ASC NULLS LAST,
                  public.mos_subject_publish_at(t.subject_table, t.subject_id) ASC NULLS LAST,
                  public.mos_subject_publish_rank(t.subject_table, t.subject_id) ASC,
                  public.mos_step_sort(t.step_key), t.round, t.id
      LOOP
        v_pick := public.mos_pick_holder(r.id);
        IF v_pick IS NULL THEN
          UPDATE public.workflow_role_tasks
             SET waiting_since = COALESCE(waiting_since, now()), waiting_reason = 'no_holder'
           WHERE id = r.id;
          v_waiting := v_waiting + 1;
          CONTINUE;
        END IF;
        PERFORM public.mos_task_assign_apply(r.id, v_pick, true);
        v_assigned := v_assigned + 1;
      END LOOP;

      -- 2. tasks without reservations (revisions, legacy): open-units rule.
      --    OPERATIONAL (D12b): before early work is offered.
      FOR r IN
        SELECT t.id, t.step_key, t.role_key, COALESCE(t.units, public.mos_task_units(t.subject_table, t.subject_id)) AS units
          FROM public.workflow_role_tasks t
         WHERE t.status = 'open' AND t.assignee_user_id IS NULL
           AND t.reservation_id IS NULL
           AND t.subject_table IN ('mos_content','mos_content_rows')
           AND (p_roles IS NULL OR t.role_key = ANY (p_roles))
           AND public.mos_item_readiness(t.id, NULL) = 'ready'
         ORDER BY public.mos_task_planned_day(t.id) ASC NULLS LAST,
                  public.mos_subject_publish_at(t.subject_table, t.subject_id) ASC NULLS LAST,
                  public.mos_subject_publish_rank(t.subject_table, t.subject_id) ASC,
                  public.mos_step_sort(t.step_key), t.round, t.id
      LOOP
        v_cap := public.mos_capacity_key_of(r.step_key);
        SELECT sr.daily_limit INTO v_limit FROM public.mos_step_rules sr WHERE sr.step_key = r.step_key;
        SELECT h.uid INTO v_pick
          FROM public.mos_role_routine_holders(r.role_key) h(uid)
          CROSS JOIN LATERAL (
            SELECT COALESCE(sum(COALESCE(a.units, 1)), 0) AS open_units
              FROM public.workflow_role_tasks a
              LEFT JOIN public.mos_step_rules sr ON sr.step_key = a.step_key
             WHERE a.status = 'open' AND a.assignee_user_id = h.uid
               AND (v_cap IS NULL OR sr.capacity_key = v_cap)) x
         WHERE NOT public.mos_on_leave(h.uid, v_today)
           AND (v_cap IS NULL OR x.open_units = 0 OR x.open_units + r.units <= v_limit)
         ORDER BY x.open_units ASC, h.uid
         LIMIT 1;
        IF v_pick IS NULL THEN
          UPDATE public.workflow_role_tasks
             SET waiting_since = COALESCE(waiting_since, now()), waiting_reason = 'capacity'
           WHERE id = r.id;
          v_waiting := v_waiting + 1;
          CONTINUE;
        END IF;
        PERFORM public.mos_task_assign_apply(r.id, v_pick, true);
        v_unplanned := v_unplanned + 1;
      END LOOP;
    ELSE
      UPDATE public.workflow_role_tasks
         SET waiting_since = COALESCE(waiting_since, now()), waiting_reason = 'day_off'
       WHERE status = 'open' AND assignee_user_id IS NULL
         AND (p_roles IS NULL OR role_key = ANY (p_roles));
    END IF;

    -- 3. reconcile existing offers on the POST-assignment state (v6)
    FOR r IN
      SELECT t.id, t.offered_to_user_id AS uid
        FROM public.workflow_role_tasks t
       WHERE t.status = 'open' AND t.assignee_user_id IS NULL AND t.offered_to_user_id IS NOT NULL
         AND (p_roles IS NULL OR t.role_key = ANY (p_roles))
    LOOP
      IF NOT public.mos_offer_eligible(r.id, r.uid) THEN
        UPDATE public.workflow_role_tasks
           SET offered_to_user_id = NULL, offered_at = NULL, updated_at = now()
         WHERE id = r.id;
        v_withdrawn := v_withdrawn + 1;
      END IF;
    END LOOP;

    -- 4 + 5. idle test, then ONE future day's whole executable batch per (person, capacity key)
    IF v_working THEN
      FOR p IN
        SELECT DISTINCT h.uid, sr.capacity_key, sr.step_key
          FROM public.mos_step_rules sr
          JOIN LATERAL (SELECT DISTINCT s2.role_key
                          FROM public.mos_task_reservations s2
                         WHERE s2.step_key = sr.step_key) rk ON true
          JOIN public.mos_role_routine_holders(rk.role_key) h(uid) ON true
         WHERE sr.capacity_key IS NOT NULL
           AND (p_roles IS NULL OR rk.role_key = ANY (p_roles))
      LOOP
        CONTINUE WHEN NOT public.mos_person_idle(p.uid, p.capacity_key);
        CONTINUE WHEN EXISTS (SELECT 1 FROM public.workflow_role_tasks o
                                JOIN public.mos_step_rules s3 ON s3.step_key = o.step_key
                               WHERE o.status = 'open' AND o.assignee_user_id IS NULL
                                 AND o.offered_to_user_id = p.uid AND s3.capacity_key = p.capacity_key);
        SELECT min(fi.planned_day) INTO v_day
          FROM public.mos_person_future_items(p.uid, p.capacity_key, v_h) fi
         WHERE fi.executable;
        CONTINUE WHEN v_day IS NULL;
        FOR f IN
          SELECT * FROM public.mos_person_future_items(p.uid, p.capacity_key, v_h) fi
           WHERE fi.executable AND fi.planned_day = v_day
        LOOP
          v_new := f.task_id;
          IF v_new IS NULL THEN
            v_new := (public.mos_task_open(f.subject_table, f.subject_id) ->> 'opened_task_id')::uuid;
            CONTINUE WHEN v_new IS NULL;
          END IF;
          UPDATE public.workflow_role_tasks
             SET offered_to_user_id = p.uid, offered_at = now(), updated_at = now()
           WHERE id = v_new AND status = 'open' AND assignee_user_id IS NULL;
          IF FOUND THEN v_offered := v_offered + 1; END IF;
        END LOOP;
      END LOOP;
    END IF;

    EXIT WHEN COALESCE(current_setting('mos.refill_again', true), '0') <> '1' OR v_passes >= 5;
  END LOOP;

  PERFORM set_config('mos.in_refill', '0', true);
  RETURN jsonb_build_object('released', v_released, 'assigned', v_assigned, 'unplanned', v_unplanned,
                            'withdrawn', v_withdrawn, 'offered', v_offered, 'waiting', v_waiting,
                            'passes', v_passes, 'working_day', v_working);
END $function$;
REVOKE ALL ON FUNCTION public."mos_refill"(p_roles text[]) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_refill"(p_roles text[]) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_refill_request(p_roles text[] DEFAULT NULL::text[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF COALESCE(current_setting('mos.in_refill', true), '') = '1' THEN
    PERFORM set_config('mos.refill_again', '1', true);
    RETURN;
  END IF;
  PERFORM public.mos_refill(p_roles);
END $function$;
REVOKE ALL ON FUNCTION public."mos_refill_request"(p_roles text[]) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_refill_request"(p_roles text[]) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_refresh_cycle_apply(p_cycle_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_cy        public.mos_refresh_cycles%ROWTYPE;
  v_min       int;
  v_active    int;
  v_out       uuid[];
  v_expected  int;
  v_n_act     int;
  v_cap       int;
  v_from      date;
  v_to        date;
  v_activate  jsonb;
  v_pause     jsonb;
BEGIN
  PERFORM public.mos_ledger_lock();

  SELECT * INTO v_cy FROM public.mos_refresh_cycles WHERE id = p_cycle_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'MOS:CYCLE_NOT_FOUND %', p_cycle_id USING ERRCODE = 'no_data_found';
  END IF;
  IF v_cy.status = 'applied' THEN
    RETURN jsonb_build_object('cycle_id', p_cycle_id, 'cycle_status', 'applied', 'already', true,
                              'activate', '[]'::jsonb, 'pause', '[]'::jsonb,
                              'min_active', COALESCE((SELECT (value ->> 'min_active_creatives')::int
                                                        FROM public.mos_settings WHERE key = 'planning'), 5));
  END IF;
  IF v_cy.status NOT IN ('decided','applying','partial','ready','producing') THEN
    RAISE EXCEPTION 'MOS:CYCLE_NOT_DECIDED %', v_cy.status USING ERRCODE = 'invalid_parameter_value';
  END IF;

  v_min := COALESCE((SELECT (value ->> 'min_active_creatives')::int
                       FROM public.mos_settings WHERE key = 'planning'), 5);

  SELECT array_agg(x::uuid) INTO v_out
    FROM jsonb_array_elements_text(COALESCE(v_cy.decision -> 'replace', '[]'::jsonb)) x;
  v_out := COALESCE(v_out, '{}'::uuid[]);
  v_expected := COALESCE(array_length(v_out, 1), 0);

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'slot_id', t.slot_id, 'ad_row_id', t.ad_row_id,
           'platform_ad_id', t.platform_ad_id,
           'shadow_ad_row_id', t.shadow_ad_row_id,
           'shadow_platform_ad_id', t.shadow_platform_ad_id) ORDER BY t.slot_index), '[]'::jsonb),
         count(*)
    INTO v_activate, v_n_act
    FROM (
      SELECT sl.id AS slot_id, sl.slot_index, a.id AS ad_row_id, a.platform_ad_id,
             sh.id AS shadow_ad_row_id, sh.platform_ad_id AS shadow_platform_ad_id
        FROM public.mos_creative_slots sl
        JOIN public.mos_execution_ads a ON a.id = sl.ad_row_id AND a.archived_at IS NULL
        LEFT JOIN public.mos_execution_ads sh
               ON sh.pair_id = a.id AND sh.placement_variant = 'story' AND sh.archived_at IS NULL
       WHERE sl.status = 'ready'
         AND sl.ad_row_id IS NOT NULL
         AND (sl.cycle_id = p_cycle_id OR sl.bank_reserved_for_cycle_id = p_cycle_id)
    ) t;

  SELECT count(*) INTO v_active
    FROM public.mos_execution_ads a
   WHERE a.execution_id = v_cy.execution_id AND a.archived_at IS NULL
     AND a.status = 'running' AND a.retired_at IS NULL;

  v_cap := GREATEST(LEAST(v_n_act, v_active + v_n_act - v_min), 0);

  v_from := COALESCE((SELECT max(prev.refresh_on) FROM public.mos_refresh_cycles prev
                       WHERE prev.execution_id = v_cy.execution_id AND prev.round < v_cy.round),
                     v_cy.production_start_on, public.mos_perf_today() - 7);
  v_to   := COALESCE(v_cy.decision_due_on, public.mos_perf_today());

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'slot_id', t.slot_id, 'ad_row_id', t.ad_row_id,
           'platform_ad_id', t.platform_ad_id,
           'shadow_ad_row_id', t.shadow_ad_row_id,
           'shadow_platform_ad_id', t.shadow_platform_ad_id) ORDER BY t.rn), '[]'::jsonb)
    INTO v_pause
    FROM (
      SELECT sl.id AS slot_id, a.id AS ad_row_id, a.platform_ad_id,
             sh.id AS shadow_ad_row_id, sh.platform_ad_id AS shadow_platform_ad_id,
             row_number() OVER (
               ORDER BY (COALESCE((mm.m ->> 'leads')::numeric, 0) > 0) ASC,
                        CASE WHEN COALESCE((mm.m ->> 'leads')::numeric, 0) = 0
                             THEN (mm.m ->> 'ctr')::numeric END ASC NULLS FIRST,
                        CASE WHEN COALESCE((mm.m ->> 'leads')::numeric, 0) = 0
                             THEN (mm.m ->> 'cpm')::numeric END DESC NULLS LAST,
                        CASE WHEN COALESCE((mm.m ->> 'leads')::numeric, 0) > 0
                             THEN (mm.m ->> 'cpl')::numeric END DESC NULLS LAST,
                        a.created_at) AS rn
        FROM public.mos_execution_ads a
        LEFT JOIN public.mos_creative_slots sl ON sl.ad_row_id = a.id AND sl.status = 'active'
        LEFT JOIN public.mos_execution_ads sh
               ON sh.pair_id = a.id AND sh.placement_variant = 'story' AND sh.archived_at IS NULL
        CROSS JOIN LATERAL (SELECT public.mos_creative_window_metrics(a.id, v_from, v_to) AS m) mm
       WHERE a.id = ANY (v_out)
         AND a.archived_at IS NULL AND a.retired_at IS NULL AND a.status = 'running'
    ) t
   WHERE t.rn <= v_cap;

  UPDATE public.mos_refresh_cycles SET status = 'applying', updated_at = now()
   WHERE id = p_cycle_id AND status <> 'applying';

  IF v_expected > v_n_act THEN
    INSERT INTO public.mos_manual_tasks
      (title, details, assignee_user_id, created_by_user_id, kind, ref_id, entity_kind, entity_id,
       action, due_at, campaign_id)
    SELECT 'تأخر ' || (v_expected - v_n_act) || ' من بدائل التحديث',
           'الدورة ' || v_cy.round || ' — جاهز: ' || v_n_act || ' من ' || v_expected,
           u.id, u.id, 'plan_conflict', p_cycle_id, 'refresh_cycle', p_cycle_id,
           'review_refresh_cycle', now() + interval '1 day', ex.campaign_id
      FROM public.mos_campaign_executions ex
      CROSS JOIN LATERAL (
        SELECT us.id FROM public.users us
         WHERE us.is_active
           AND EXISTS (SELECT 1 FROM public.roles rr
                        WHERE rr.key = 'mos_marketing_manager'
                          AND rr.id::text IN (SELECT el ->> 'role_id'
                                                FROM jsonb_array_elements(COALESCE(us.role_assignments,'[]'::jsonb)) el))
         ORDER BY us.created_at LIMIT 1) u
     WHERE ex.id = v_cy.execution_id
       AND NOT EXISTS (SELECT 1 FROM public.mos_manual_tasks mt
                        WHERE mt.kind = 'plan_conflict' AND mt.ref_id = p_cycle_id AND mt.status = 'open');
  END IF;

  RETURN jsonb_build_object(
    'cycle_id', p_cycle_id, 'cycle_status', 'applying', 'already', false,
    'activate', v_activate, 'pause', v_pause,
    'min_active', v_min, 'active_before', v_active,
    'ready', v_n_act, 'expected', v_expected,
    'window', jsonb_build_object('from', v_from, 'to', v_to));
END $function$;
REVOKE ALL ON FUNCTION public."mos_refresh_cycle_apply"(p_cycle_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_refresh_cycle_apply"(p_cycle_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_refresh_cycle_decide(p_cycle_id uuid, p_keep_ad_ids uuid[], p_replace_ad_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_cy    public.mos_refresh_cycles%ROWTYPE;
  v_actor uuid := public.wassell_app_user_id(auth.uid());
  v_bad   int;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.wassell_mos_can('decide_refresh') THEN
    RAISE EXCEPTION 'MOS:NOT_ALLOWED' USING ERRCODE = 'insufficient_privilege';
  END IF;

  SELECT * INTO v_cy FROM public.mos_refresh_cycles WHERE id = p_cycle_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'MOS:CYCLE_NOT_FOUND %', p_cycle_id USING ERRCODE = 'no_data_found';
  END IF;
  IF v_cy.status IN ('applied','cancelled','skipped') THEN
    RAISE EXCEPTION 'MOS:CYCLE_CLOSED %', v_cy.status USING ERRCODE = 'invalid_parameter_value';
  END IF;

  SELECT count(*) INTO v_bad
    FROM unnest(COALESCE(p_keep_ad_ids, '{}'::uuid[]) || COALESCE(p_replace_ad_ids, '{}'::uuid[])) x(id)
   WHERE NOT EXISTS (SELECT 1 FROM public.mos_execution_ads a
                      WHERE a.id = x.id AND a.execution_id = v_cy.execution_id AND a.archived_at IS NULL);
  IF v_bad > 0 THEN
    RAISE EXCEPTION 'MOS:AD_NOT_IN_EXECUTION' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(COALESCE(p_keep_ad_ids,'{}'::uuid[])) k
              JOIN unnest(COALESCE(p_replace_ad_ids,'{}'::uuid[])) r ON k = r) THEN
    RAISE EXCEPTION 'MOS:KEEP_REPLACE_OVERLAP' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  UPDATE public.mos_refresh_cycles
     SET status   = 'decided',
         decision = COALESCE(decision, '{}'::jsonb) || jsonb_build_object(
           'keep', to_jsonb(COALESCE(p_keep_ad_ids, '{}'::uuid[])),
           'replace', to_jsonb(COALESCE(p_replace_ad_ids, '{}'::uuid[])),
           'decided_by', v_actor, 'decided_at', now()),
         updated_at = now()
   WHERE id = p_cycle_id;

  UPDATE public.mos_manual_tasks
     SET status = 'done', closed_at = now(), closed_by_user_id = v_actor
   WHERE kind = 'refresh_decision' AND ref_id = p_cycle_id AND status = 'open';

  RETURN jsonb_build_object('cycle_id', p_cycle_id, 'status', 'decided',
                            'keep', COALESCE(array_length(p_keep_ad_ids, 1), 0),
                            'replace', COALESCE(array_length(p_replace_ad_ids, 1), 0));
END $function$;
REVOKE ALL ON FUNCTION public."mos_refresh_cycle_decide"(p_cycle_id uuid, p_keep_ad_ids uuid[], p_replace_ad_ids uuid[]) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_refresh_cycle_decide"(p_cycle_id uuid, p_keep_ad_ids uuid[], p_replace_ad_ids uuid[]) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_refresh_cycle_record_swap(p_cycle_id uuid, p_activated_ad_ids uuid[], p_paused_ad_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_cy        public.mos_refresh_cycles%ROWTYPE;
  v_act       uuid[] := COALESCE(p_activated_ad_ids, '{}'::uuid[]);
  v_pau       uuid[] := COALESCE(p_paused_ad_ids, '{}'::uuid[]);
  v_min       int;
  v_active    int;
  v_expected  int;
  v_done      int;
  v_n_act     int := 0;
  v_n_pau     int := 0;
BEGIN
  PERFORM public.mos_ledger_lock();

  SELECT * INTO v_cy FROM public.mos_refresh_cycles WHERE id = p_cycle_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'MOS:CYCLE_NOT_FOUND %', p_cycle_id USING ERRCODE = 'no_data_found';
  END IF;

  v_min := COALESCE((SELECT (value ->> 'min_active_creatives')::int
                       FROM public.mos_settings WHERE key = 'planning'), 5);

  UPDATE public.mos_execution_ads
     SET status = 'running', activated_at = COALESCE(activated_at, now())
   WHERE id = ANY (v_act) AND archived_at IS NULL AND retired_at IS NULL;
  GET DIAGNOSTICS v_n_act = ROW_COUNT;

  UPDATE public.mos_creative_slots
     SET status = 'active', activated_at = COALESCE(activated_at, now()),
         cycle_id = COALESCE(cycle_id, p_cycle_id), bank_reserved_for_cycle_id = NULL
   WHERE ad_row_id = ANY (v_act) AND status = 'ready';

  SELECT count(*) INTO v_active
    FROM public.mos_execution_ads a
   WHERE a.execution_id = v_cy.execution_id AND a.archived_at IS NULL
     AND a.status = 'running' AND a.retired_at IS NULL;

  IF (v_active - COALESCE(array_length(v_pau, 1), 0)) < v_min THEN
    RAISE EXCEPTION 'MOS:MIN_ACTIVE_GUARD active=% pausing=% min=%',
      v_active, COALESCE(array_length(v_pau, 1), 0), v_min
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  UPDATE public.mos_execution_ads
     SET status = 'paused', retired_at = COALESCE(retired_at, now())
   WHERE id = ANY (v_pau) AND archived_at IS NULL AND retired_at IS NULL;
  GET DIAGNOSTICS v_n_pau = ROW_COUNT;

  UPDATE public.mos_creative_slots
     SET status = 'retired', retired_at = COALESCE(retired_at, now())
   WHERE ad_row_id = ANY (v_pau) AND status = 'active';

  SELECT COALESCE(jsonb_array_length(v_cy.decision -> 'replace'), 0) INTO v_expected;
  SELECT count(*) INTO v_done
    FROM public.mos_creative_slots sl
   WHERE sl.cycle_id = p_cycle_id AND sl.status = 'active';

  UPDATE public.mos_refresh_cycles
     SET status = CASE WHEN v_done >= v_expected AND v_expected > 0 THEN 'applied' ELSE 'partial' END,
         updated_at = now()
   WHERE id = p_cycle_id;

  RETURN jsonb_build_object('cycle_id', p_cycle_id, 'activated', v_n_act, 'paused', v_n_pau,
    'cycle_status', (SELECT status FROM public.mos_refresh_cycles WHERE id = p_cycle_id),
    'active_after', (SELECT count(*) FROM public.mos_execution_ads a
                      WHERE a.execution_id = v_cy.execution_id AND a.archived_at IS NULL
                        AND a.status = 'running' AND a.retired_at IS NULL));
END $function$;
REVOKE ALL ON FUNCTION public."mos_refresh_cycle_record_swap"(p_cycle_id uuid, p_activated_ad_ids uuid[], p_paused_ad_ids uuid[]) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_refresh_cycle_record_swap"(p_cycle_id uuid, p_activated_ad_ids uuid[], p_paused_ad_ids uuid[]) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_register_record_file(p_file_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  f            record;
  v_model_name text;
  v_asset_id   uuid;
  v_kind       text;
  v_project    uuid;
  v_title      text;
BEGIN
  SELECT id, model_id, record_id, kind, mime_type, original_name, size_bytes,
         uploaded_by_user_id
    INTO f
    FROM public.files
   WHERE id = p_file_id;
  IF NOT FOUND OR f.record_id IS NULL OR f.model_id IS NULL THEN
    RETURN NULL;
  END IF;

  -- TRUSTED-LINK: registering a file into the library makes it viewable by
  -- every library reader, so the caller must already be able to view it.
  IF NOT public.wassell_can_access_file(p_file_id, 'view') THEN
    RETURN NULL;
  END IF;

  IF f.kind NOT IN ('image', 'pdf') THEN
    RETURN NULL;
  END IF;
  SELECT name INTO v_model_name FROM public.models WHERE id = f.model_id;
  IF v_model_name IS NULL
     OR v_model_name NOT IN ('all_projects', 'our_projects', 'targeted_projects') THEN
    RETURN NULL;
  END IF;

  v_kind := CASE WHEN f.kind = 'pdf' THEN 'document' ELSE 'photo' END;
  v_project := CASE WHEN v_model_name = 'all_projects' THEN f.record_id ELSE NULL END;
  v_title := regexp_replace(COALESCE(f.original_name, 'ملف'), '\.[^.]+$', '');

  SELECT id INTO v_asset_id FROM public.mos_assets WHERE file_id = p_file_id;
  IF v_asset_id IS NULL THEN
    INSERT INTO public.mos_assets
      (title, kind, source, project_id, file_id, size_bytes, mime_type, original_name,
       created_by_user_id)
    VALUES
      (v_title, v_kind, 'developer', v_project, f.id, f.size_bytes, f.mime_type, f.original_name,
       f.uploaded_by_user_id)
    ON CONFLICT (file_id) WHERE file_id IS NOT NULL DO NOTHING
    RETURNING id INTO v_asset_id;
    IF v_asset_id IS NULL THEN
      SELECT id INTO v_asset_id FROM public.mos_assets WHERE file_id = p_file_id;
    END IF;
  END IF;

  INSERT INTO public.mos_asset_record_links (asset_id, model_id, record_id, role)
  VALUES (v_asset_id, f.model_id, f.record_id, 'source')
  ON CONFLICT (asset_id, record_id) DO NOTHING;

  RETURN v_asset_id;
END;
$function$;
REVOKE ALL ON FUNCTION public."mos_register_record_file"(p_file_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_register_record_file"(p_file_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_release_close_task(p_publication_id uuid, p_note text DEFAULT NULL::text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_n int;
BEGIN
  UPDATE public.mos_manual_tasks
     SET status = 'done', closed_at = now(),
         closed_by_user_id = public.wassell_app_user_id(auth.uid()),
         done_note = COALESCE(p_note, done_note)
   WHERE kind = 'publish' AND ref_id = p_publication_id AND status = 'open';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END $function$;
REVOKE ALL ON FUNCTION public."mos_release_close_task"(p_publication_id uuid, p_note text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_release_close_task"(p_publication_id uuid, p_note text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_release_due(p_horizon_minutes integer DEFAULT NULL::integer)
 RETURNS TABLE(release_id uuid, content_id uuid, platform text, account_id uuid, due_at timestamp with time zone, automatable boolean, reason text, open_task_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT r.release_id, r.content_id, r.platform, r.account_id, r.due_at, r.automatable,
         CASE
           WHEN r.automatable THEN NULL
           -- The switch, named as the switch (2026-09-29). This used to fall
           -- through to 'account_not_connected' while every account was connected.
           WHEN NOT COALESCE((public.mos_planning_cfg() ->> 'release_auto_publish')::boolean, true)
             THEN 'auto_publish_off'
           WHEN NOT EXISTS (SELECT 1 FROM public.mos_platform_accounts a
                             WHERE a.platform = r.platform AND a.archived_at IS NULL)
             THEN 'platform_not_automatable'
           WHEN public.mos_planning_cfg() -> 'release_manual_platforms' @> to_jsonb(r.platform)
             THEN 'manual_by_policy'
           ELSE 'account_not_connected'
         END AS reason,
         r.open_task_id
    FROM public.mos_release_v r
   WHERE r.status IN ('planned','draft','scheduled')
     -- Already handed to bundle.social: the platform owns it now. Re-offering it
     -- made the sweep re-publish, get a 409 and log a false failure every tick.
     AND r.bundle_post_id IS NULL
     -- A handoff that has failed too many times is no longer offered (2026-09-30).
     -- It waits for «انشر الآن» or a new time, either of which resets the count.
     AND NOT EXISTS (SELECT 1 FROM public.mos_publications hp
                      WHERE hp.id = r.release_id
                        AND hp.hold_reason = 'publish_failed'
                        AND hp.publish_attempts >= COALESCE(
                              (public.mos_planning_cfg() ->> 'release_max_attempts')::int, 3))
     AND r.due_at IS NOT NULL
     AND r.due_at <= now() + make_interval(
           mins => COALESCE(p_horizon_minutes,
                            (public.mos_planning_cfg() ->> 'release_sweep_horizon_minutes')::int,
                            15))
   ORDER BY r.due_at;
$function$;
REVOKE ALL ON FUNCTION public."mos_release_due"(p_horizon_minutes integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_release_due"(p_horizon_minutes integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_release_hold_label(p_reason text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  SELECT CASE p_reason
    WHEN 'auto_publish_off'         THEN 'لم يُنشر: النشر الآلي متوقف'
    WHEN 'not_approved'             THEN 'حان موعده ولم يُعتمد'
    WHEN 'in_production'            THEN 'حان موعده وما زال قيد العمل'
    WHEN 'stale'                    THEN 'فات موعده ولم يُنشر'
    WHEN 'material_unresolved'      THEN 'ينقصه التصميم'
    WHEN 'approval_mismatch'        THEN 'تغيّر بعد الاعتماد'
    WHEN 'preflight_blocked'        THEN 'لا يستوفي شروط المنصة'
    WHEN 'row_incomplete'           THEN 'ينتظر اكتمال الصف'
    WHEN 'publish_failed'           THEN 'فشل النشر'
    WHEN 'account_not_connected'    THEN 'يحتاج نشرًا يدويًا'
    WHEN 'platform_not_automatable' THEN 'يحتاج نشرًا يدويًا'
    WHEN 'manual_by_policy'         THEN 'يحتاج نشرًا يدويًا'
    ELSE 'متوقف بانتظار قرارك'
  END;
$function$;
REVOKE ALL ON FUNCTION public."mos_release_hold_label"(p_reason text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.mos_release_hold_text(p_reason text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  SELECT CASE p_reason
    WHEN 'auto_publish_off'         THEN 'النشر الآلي متوقف من الإعدادات، فلم يُرسل هذا المنشور.'
    WHEN 'not_approved'             THEN 'لم يُعتمد التصميم النهائي بعد — لا يُنشر شيء قبل الاعتماد.'
    WHEN 'in_production'            THEN 'المحتوى ما زال قيد العمل — يُنشر بعد اعتماده النهائي.'
    WHEN 'stale'                    THEN 'فات موعده بأكثر من يوم فلم يُنشر آليًا.'
    WHEN 'material_unresolved'      THEN 'ينقص التصميم المطلوب لهذه الوجهة.'
    WHEN 'approval_mismatch'        THEN 'تغيّر التصميم أو الكابشن بعد الاعتماد — لن يُنشر شيء غير معتمد.'
    WHEN 'preflight_blocked'        THEN 'لا يستوفي شروط المنصة.'
    WHEN 'row_incomplete'           THEN 'منشورات الفيد في إنستقرام تُنشر صفًا كاملًا من ثلاثة — ينتظر بقية الصف.'
    WHEN 'publish_failed'           THEN 'فشل إرساله إلى المنصة.'
    WHEN 'account_not_connected'    THEN 'الحساب غير موصول أو لا يملك صلاحية النشر.'
    WHEN 'platform_not_automatable' THEN 'هذه المنصة بلا ربط نشر آلي.'
    WHEN 'manual_by_policy'         THEN 'النشر على هذه المنصة يدوي بقرار التشغيل.'
    ELSE 'توقّف قبل النشر وينتظر قرارك.'
  END;
$function$;
REVOKE ALL ON FUNCTION public."mos_release_hold_text"(p_reason text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.mos_release_open_task(p_publication_id uuid, p_reason text, p_detail text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_rel      record;
  v_existing uuid;
  v_owner    uuid;
  v_role     text := COALESCE(public.mos_planning_cfg() ->> 'release_owner_role', 'mos_writer');
  v_id       uuid;
  v_title    text;
BEGIN
  -- Publishing is not a task (2026-09-27). Off unless the setting says exactly
  -- true: no publish task is opened, by any caller. NULL is the function's own
  -- "nothing to open" answer, which every caller already handles.
  IF COALESCE(public.mos_planning_cfg() ->> 'publish_tasks_enabled', 'false') <> 'true' THEN
    -- Still no task — but never silence (2026-09-29). Until now this RETURNed
    -- and the release sat in 'planned' with nobody told: 12 posts missed their
    -- dates that way. The reason is recorded on the release itself, where the
    -- month page's «يحتاج قرارك» lists it with «انشر الآن / أعد الجدولة / ألغِ».
    -- Written only when it changes, so a 5-minute sweep re-refusing the same
    -- release does not rewrite the row every tick.
    IF p_reason = 'publish_failed' THEN
      -- (2026-09-30) A REFUSAL is not a failed handoff. The material rule has
      -- already recorded why on the release (in production, not approved, …);
      -- the sweep shipped before this date then re-reported the same refusal
      -- as a generic 'publish_failed', which would now be counted and stop the
      -- retries — stranding a post that is merely approved late. A real
      -- handoff failure always carries the platform's own message.
      IF position('bundle.social:' IN COALESCE(p_detail, '')) = 0
         AND EXISTS (SELECT 1 FROM public.mos_publications r
                      WHERE r.id = p_publication_id
                        AND r.hold_reason IN ('in_production', 'not_approved', 'approval_mismatch',
                                              'material_unresolved', 'preflight_blocked',
                                              -- (2026-10-01) waiting for the rest of its Instagram row
                                              'row_incomplete')) THEN
        RETURN NULL;
      END IF;
      -- Every failed handoff is COUNTED, including a repeat of the same error:
      -- the count is what stops the retries (see mos_release_due).
      UPDATE public.mos_publications r
         SET publish_attempts = r.publish_attempts + 1
       WHERE r.id = p_publication_id
         AND r.status NOT IN ('published', 'cancelled')
         AND r.bundle_post_id IS NULL;
    END IF;
    UPDATE public.mos_publications p
       SET hold_reason = p_reason,
           hold_detail = COALESCE(NULLIF(btrim(p_detail), ''), public.mos_release_hold_text(p_reason)),
           hold_at     = now()
     WHERE p.id = p_publication_id
       AND p.status NOT IN ('published', 'cancelled')
       AND p.bundle_post_id IS NULL
       AND (p.hold_reason IS DISTINCT FROM p_reason
            OR p.hold_detail IS DISTINCT FROM
               COALESCE(NULLIF(btrim(p_detail), ''), public.mos_release_hold_text(p_reason)));
    RETURN NULL;
  END IF;

  SELECT * INTO v_rel FROM public.mos_release_v WHERE release_id = p_publication_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'MOS:RELEASE_NOT_FOUND %', p_publication_id USING ERRCODE = 'no_data_found';
  END IF;

  SELECT id INTO v_existing FROM public.mos_manual_tasks
   WHERE kind = 'publish' AND ref_id = p_publication_id AND status = 'open' LIMIT 1;
  IF v_existing IS NOT NULL THEN RETURN v_existing; END IF;

  IF v_rel.status IN ('published','cancelled') THEN RETURN NULL; END IF;

  -- 1. whoever holds the configured release role, most publishing headroom first
  SELECT u.id INTO v_owner
    FROM public.users u
    JOIN public.roles r
      ON r.key = v_role
     AND r.id::text IN (SELECT e ->> 'role_id'
                          FROM jsonb_array_elements(COALESCE(u.role_assignments, '[]'::jsonb)) e)
   WHERE u.is_active
   ORDER BY public.mos_user_daily_slots(u.id, 'publishing') DESC, u.id
   LIMIT 1;

  -- 2. the marketing manager, who can always reassign it
  IF v_owner IS NULL THEN
    SELECT u.id INTO v_owner
      FROM public.users u
      JOIN public.roles r
        ON r.key = 'mos_marketing_manager'
       AND r.id::text IN (SELECT e ->> 'role_id'
                            FROM jsonb_array_elements(COALESCE(u.role_assignments, '[]'::jsonb)) e)
     WHERE u.is_active
     ORDER BY u.id
     LIMIT 1;
  END IF;

  -- 3. anyone who works in marketing at all
  IF v_owner IS NULL THEN
    SELECT u.id INTO v_owner
      FROM public.users u
      JOIN public.roles r
        ON r.key LIKE 'mos\_%' ESCAPE '\'
       AND r.id::text IN (SELECT e ->> 'role_id'
                            FROM jsonb_array_elements(COALESCE(u.role_assignments, '[]'::jsonb)) e)
     WHERE u.is_active
     ORDER BY u.id
     LIMIT 1;
  END IF;

  -- Nobody at all. Say so in the log instead of returning a quiet NULL that
  -- reads like "nothing to do": this release cannot go out and no one knows.
  IF v_owner IS NULL THEN
    RAISE WARNING 'MOS:RELEASE_UNASSIGNABLE % (%) — no active marketing user to own it', p_publication_id, p_reason;
    RETURN NULL;
  END IF;

  v_title := 'نشر — ' || COALESCE(v_rel.content_title, v_rel.content_ref, '') ||
             ' · ' || v_rel.platform;

  INSERT INTO public.mos_manual_tasks
    (title, details, assignee_user_id, created_by_user_id, campaign_id, content_id, project_id,
     status, due_at, kind, ref_id, entity_kind, entity_id, action)
  VALUES (
    left(v_title, 200),
    COALESCE(p_detail, CASE p_reason
      WHEN 'account_not_connected'    THEN 'الحساب غير موصول أو لا يملك صلاحية النشر — انشر يدويًا ثم ألصق الرابط.'
      WHEN 'platform_not_automatable' THEN 'هذه المنصة بلا ربط نشر — انشر يدويًا ثم ألصق الرابط.'
      WHEN 'manual_by_policy'         THEN 'النشر على هذه المنصة يدوي بقرار التشغيل.'
      WHEN 'preflight_blocked'        THEN 'متطلبات المنصة غير مستوفاة — عالجها ثم انشر.'
      WHEN 'publish_failed'           THEN 'فشل النشر الآلي — راجع السبب ثم أعد المحاولة.'
      ELSE 'يحتاج النشر إلى تدخل يدوي.' END),
    v_owner, v_owner, v_rel.campaign_id, v_rel.content_id, v_rel.project_id,
    'open', v_rel.due_at, 'publish', p_publication_id, 'publication', p_publication_id, p_reason)
  RETURNING id INTO v_id;

  RETURN v_id;
END $function$;
REVOKE ALL ON FUNCTION public."mos_release_open_task"(p_publication_id uuid, p_reason text, p_detail text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_release_open_task"(p_publication_id uuid, p_reason text, p_detail text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_release_sweep()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  r record;
  v_opened int := 0;
  v_seen int := 0;
  v_unassignable int := 0;
  v_task uuid;
BEGIN
  PERFORM public.mos_ledger_lock();
  FOR r IN SELECT * FROM public.mos_release_due(NULL) LOOP
    v_seen := v_seen + 1;
    CONTINUE WHEN r.automatable OR r.open_task_id IS NOT NULL;
    v_task := public.mos_release_open_task(r.release_id, COALESCE(r.reason, 'manual'));
    IF v_task IS NOT NULL THEN v_opened := v_opened + 1;
    ELSE v_unassignable := v_unassignable + 1;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('due', v_seen, 'tasks_opened', v_opened,
                            'unassignable', v_unassignable);
END $function$;
REVOKE ALL ON FUNCTION public."mos_release_sweep"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_release_sweep"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_reresolve_first_touch(p_platform_ad_id text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_resolved jsonb;
  v_count    integer := 0;
BEGIN
  IF p_platform_ad_id IS NULL OR p_platform_ad_id = '' THEN RETURN 0; END IF;

  SELECT to_jsonb(r) - 'project_ids' || jsonb_build_object('resolved_at', now())
    INTO v_resolved
  FROM public.mos_resolve_ad(p_platform_ad_id) r
  LIMIT 1;
  IF v_resolved IS NULL THEN RETURN 0; END IF;

  UPDATE public.chat_messages
     SET meta = jsonb_set(meta, '{ad,resolved}', v_resolved, true)
   WHERE meta->'ad'->>'ad_id' = p_platform_ad_id
     AND (meta->'ad'->'resolved' IS NULL
          OR jsonb_typeof(meta->'ad'->'resolved') = 'null');
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END; $function$;
REVOKE ALL ON FUNCTION public."mos_reresolve_first_touch"(p_platform_ad_id text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_reresolve_first_touch"(p_platform_ad_id text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_resolve_ad(p_platform_ad_id text)
 RETURNS TABLE(ad_id uuid, ad_name text, ad_set_id uuid, ad_set_name text, execution_id uuid, platform text, platform_campaign_id text, campaign_id uuid, campaign_name text, project_id uuid, project_ids jsonb, content_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT
    a.id, a.label, a.ad_set_id, s.name, a.execution_id, e.platform, e.platform_campaign_id,
    c.id, c.name,
    COALESCE(c.project_id, NULLIF(c.project_ids->>0, '')::uuid),
    c.project_ids, a.content_id
  FROM public.mos_execution_ads a
  JOIN public.mos_campaign_executions e ON e.id = a.execution_id
  JOIN public.mos_campaigns c            ON c.id = e.campaign_id
  LEFT JOIN public.mos_ad_sets s         ON s.id = a.ad_set_id
  WHERE a.platform_ad_id = p_platform_ad_id
    AND a.archived_at IS NULL
  LIMIT 1;
$function$;
REVOKE ALL ON FUNCTION public."mos_resolve_ad"(p_platform_ad_id text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_resolve_ad"(p_platform_ad_id text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_retire_superseded(p_campaign_id uuid, p_keep_plan_id uuid, p_by_plan uuid, p_carry_ids uuid[] DEFAULT '{}'::uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_repl uuid[]; v_retired int := 0; v_closed int := 0; v_plans int := 0; v_adopted int := 0; v_carry uuid[] := COALESCE(p_carry_ids, '{}');
BEGIN
  IF p_campaign_id IS NULL THEN
    RETURN jsonb_build_object('retired', 0, 'tasks_closed', 0, 'plans', 0);
  END IF;
  SELECT array_agg(id) INTO v_repl FROM public.mos_campaign_plans
   WHERE campaign_id = p_campaign_id AND status IN ('proposed','approved') AND id <> p_keep_plan_id;
  IF v_repl IS NULL THEN
    RETURN jsonb_build_object('retired', 0, 'tasks_closed', 0, 'plans', 0);
  END IF;

  -- 1a unconsumed bookings → history — EXCEPT a STARTED subject's (D11, 2026-09-22):
  --    an item someone has begun keeps every booking it holds; the steps the new
  --    plan names are re-dated through the carry, the rest are adopted as they are.
  UPDATE public.mos_task_reservations r
     SET status = 'superseded', superseded_by_plan_id = p_by_plan, superseded_at = now(), updated_at = now()
   WHERE r.plan_id = ANY (v_repl) AND r.status IN ('reserved','stale') AND r.consumed_task_id IS NULL
     AND NOT (r.id = ANY (v_carry))
     AND NOT public.mos_subject_started(COALESCE(r.content_id, r.row_id));
  GET DIAGNOSTICS v_retired = ROW_COUNT;

  -- 1a' a started subject's bookings the new plan does not name follow it, dates untouched
  UPDATE public.mos_task_reservations r
     SET plan_id = p_keep_plan_id, updated_at = now()
   WHERE r.plan_id = ANY (v_repl) AND r.status IN ('reserved','stale','bound','consumed')
     AND NOT (r.id = ANY (v_carry))
     AND public.mos_subject_started(COALESCE(r.content_id, r.row_id));
  GET DIAGNOSTICS v_adopted = ROW_COUNT;

  -- 1b bound (opened, unassigned) bookings the new plan does NOT carry: the task
  --    closes as skipped, the booking becomes history. Offered work adds no
  --    mandatory workload — the offer is withdrawn, it never becomes a deadline.
  WITH gone AS (
    SELECT r.id AS res_id, r.consumed_task_id AS task_id
      FROM public.mos_task_reservations r
      JOIN public.workflow_role_tasks t ON t.id = r.consumed_task_id
     WHERE r.plan_id = ANY (v_repl) AND r.status = 'bound' AND NOT (r.id = ANY (v_carry))
       AND t.status = 'open' AND t.assignee_user_id IS NULL
       AND NOT public.mos_subject_started(COALESCE(r.content_id, r.row_id))),
  closed AS (
    UPDATE public.workflow_role_tasks t
       SET status = 'skipped', closed_at = now(), offered_to_user_id = NULL, offered_at = NULL,
           late_flag = false, updated_at = now(),
           note = COALESCE(t.note, '') || ' plan_superseded:' || COALESCE(p_by_plan::text, '-')
      FROM gone WHERE t.id = gone.task_id
    RETURNING t.id)
  UPDATE public.mos_task_reservations r
     SET status = 'superseded', superseded_by_plan_id = p_by_plan, superseded_at = now(), updated_at = now()
    FROM closed WHERE r.consumed_task_id = closed.id;
  GET DIAGNOSTICS v_closed = ROW_COUNT;

  -- 1c consumed (assigned) bookings: untouched; still counted through the task.
  -- 1d the plans
  UPDATE public.mos_campaign_plans
     SET status = 'superseded', superseded_by = p_by_plan, updated_at = now()
   WHERE id = ANY (v_repl);
  GET DIAGNOSTICS v_plans = ROW_COUNT;

  RETURN jsonb_build_object('retired', v_retired, 'tasks_closed', v_closed, 'plans', v_plans, 'adopted', v_adopted);
END $function$;
REVOKE ALL ON FUNCTION public."mos_retire_superseded"(p_campaign_id uuid, p_keep_plan_id uuid, p_by_plan uuid, p_carry_ids uuid[]) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_retire_superseded"(p_campaign_id uuid, p_keep_plan_id uuid, p_by_plan uuid, p_carry_ids uuid[]) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_revision_is_open(p_content_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT COALESCE((SELECT (c.data -> 'revision') IS NOT NULL
                      AND (c.data -> 'revision' ->> 'closed_at') IS NULL
                     FROM public.mos_content c WHERE c.id = p_content_id), false);
$function$;
REVOKE ALL ON FUNCTION public."mos_revision_is_open"(p_content_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_revision_is_open"(p_content_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_risk_sweep()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE r record; v_n int := 0; v_late int := 0; v_at_risk int := 0;
BEGIN
  FOR r IN
    SELECT t.id, t.subject_table, t.subject_id FROM public.workflow_role_tasks t
     WHERE t.status = 'open' AND t.subject_table IN ('mos_content','mos_content_rows')
  LOOP
    UPDATE public.workflow_role_tasks t
       SET risk = pr.risk, risk_reason = pr.risk_reason, risk_at = now()
      FROM public.mos_publication_risk(r.subject_table, r.subject_id) pr
     WHERE t.id = r.id;
    v_n := v_n + 1;
  END LOOP;
  SELECT count(*) FILTER (WHERE risk = 'late'), count(*) FILTER (WHERE risk = 'at_risk')
    INTO v_late, v_at_risk FROM public.workflow_role_tasks WHERE status = 'open';
  RETURN jsonb_build_object('evaluated', v_n, 'late', v_late, 'at_risk', v_at_risk);
END $function$;
REVOKE ALL ON FUNCTION public."mos_risk_sweep"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_risk_sweep"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_role_grant(p_user_id uuid, p_role_key text, p_grant boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_full_key text;
  v_role_id  uuid;
  v_current  jsonb;
BEGIN
  -- Definer rights bypass RLS, so the authorization lives here. manage_roles
  -- is held by app admins and the Marketing Manager (see wassell_mos_can).
  IF NOT public.wassell_mos_can('manage_roles') THEN
    RAISE EXCEPTION 'MOS:NOT_ALLOWED' USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- Accept the key with or without the mos_ prefix; validate against the three
  -- marketing roles (CEO and Operations supervisor retired 2026-10-04).
  v_full_key := CASE
    WHEN p_role_key LIKE 'mos\_%' THEN p_role_key
    ELSE 'mos_' || p_role_key
  END;
  IF v_full_key NOT IN ('mos_marketing_manager', 'mos_writer', 'mos_montage') THEN
    RAISE EXCEPTION 'MOS:UNKNOWN_ROLE %', p_role_key;
  END IF;

  SELECT id INTO v_role_id FROM public.roles WHERE key = v_full_key;
  IF v_role_id IS NULL THEN
    RAISE EXCEPTION 'MOS:UNKNOWN_ROLE %', p_role_key;
  END IF;

  SELECT COALESCE(u.role_assignments, '[]'::jsonb)
    INTO v_current
    FROM public.users u
   WHERE u.id = p_user_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'MOS:UNKNOWN_USER';
  END IF;

  -- Strip any existing assignment of this role (idempotent re-grant, and the
  -- revoke path), then append on grant. Array order is otherwise preserved.
  v_current := COALESCE(
    (SELECT jsonb_agg(elem)
       FROM jsonb_array_elements(v_current) elem
      WHERE elem->>'role_id' <> v_role_id::text),
    '[]'::jsonb
  );

  IF p_grant THEN
    v_current := v_current
      || jsonb_build_object('role_id', v_role_id::text, 'field_values', '{}'::jsonb);
  END IF;

  UPDATE public.users
     SET role_assignments = v_current
   WHERE id = p_user_id;
END $function$;
REVOKE ALL ON FUNCTION public."mos_role_grant"(p_user_id uuid, p_role_key text, p_grant boolean) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_role_grant"(p_user_id uuid, p_role_key text, p_grant boolean) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_role_has_room(p_role_key text, p_step_key text, p_units numeric)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1
      FROM public.mos_role_routine_holders(p_role_key) h(uid)
      LEFT JOIN public.mos_step_rules sr ON sr.step_key = p_step_key
     WHERE sr.capacity_key IS NULL
        OR public.mos_capacity_used(h.uid, sr.capacity_key, clock_timestamp()) + p_units <= sr.daily_limit
        OR public.mos_capacity_used(h.uid, sr.capacity_key, clock_timestamp()) = 0)
$function$;
REVOKE ALL ON FUNCTION public."mos_role_has_room"(p_role_key text, p_step_key text, p_units numeric) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_role_has_room"(p_role_key text, p_step_key text, p_units numeric) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_role_routine_holders(p_role_key text)
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT u.id
    FROM public.users u
    JOIN public.roles r ON r.key = 'mos_' || p_role_key
   WHERE u.is_active
     AND jsonb_typeof(COALESCE(u.role_assignments, '[]'::jsonb)) = 'array'
     AND EXISTS (SELECT 1 FROM jsonb_array_elements(u.role_assignments) e
                  WHERE e->>'role_id' = r.id::text)
     AND NOT EXISTS (SELECT 1 FROM public.mos_auto_assign_opt_out o
                      WHERE o.user_id = u.id AND o.role_key = p_role_key)
$function$;
REVOKE ALL ON FUNCTION public."mos_role_routine_holders"(p_role_key text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_role_routine_holders"(p_role_key text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_row_bucket(p_row_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  -- A row's load bucket is its members'. 'video' wins if ANY member is a video
  -- (a row is charged on one day; the heavier bucket is the honest one).
  SELECT COALESCE(
    (SELECT 'video' FROM public.mos_content c
      WHERE c.row_id = p_row_id
        AND public.mos_perf_bucket_of(c.id) = 'video' LIMIT 1),
    (SELECT public.mos_perf_bucket_of(c.id) FROM public.mos_content c
      WHERE c.row_id = p_row_id
      ORDER BY c.row_order NULLS LAST, c.created_at LIMIT 1),
    'post');
$function$;
REVOKE ALL ON FUNCTION public."mos_row_bucket"(p_row_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_row_bucket"(p_row_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_row_summary(p_row_ids uuid[])
 RETURNS TABLE(row_id uuid, kind text, batch_day date, row_key text, campaign_id uuid, project_id uuid, plan_id uuid, workflow_version_id uuid, member_count integer, member_ids uuid[])
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT r.id, r.kind, r.batch_day, r.row_key,
         r.campaign_id, r.project_id, r.plan_id, r.workflow_version_id,
         COALESCE(m.n, 0)::int, COALESCE(m.ids, ARRAY[]::uuid[])
    FROM public.mos_content_rows r
    LEFT JOIN LATERAL (
      SELECT count(*)::int AS n,
             array_agg(c.id ORDER BY c.row_order NULLS LAST, c.created_at) AS ids
        FROM public.mos_content c WHERE c.row_id = r.id) m ON true
   WHERE r.id = ANY(COALESCE(p_row_ids, ARRAY[]::uuid[]))
     AND (public.mos_caller_is_trusted_service() OR public.wassell_mos_can('read'));
$function$;
REVOKE ALL ON FUNCTION public."mos_row_summary"(p_row_ids uuid[]) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_row_summary"(p_row_ids uuid[]) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_scene_protection(p_content_id uuid)
 RETURNS TABLE(scene_id uuid, "position" integer, visual text, replaceable boolean, reason text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT s.id, s.position, s.visual,
         (s.source = 'ai' AND s.manually_edited_at IS NULL
            AND NOT EXISTS (SELECT 1 FROM public.mos_shoot_items i WHERE i.scene_id = s.id)
            AND s.asset_id IS NULL AND s.footage_status NOT IN ('have','template')) AS replaceable,
         CASE
           WHEN s.source <> 'ai' THEN 'manual'
           WHEN s.manually_edited_at IS NOT NULL THEN 'edited'
           WHEN EXISTS (SELECT 1 FROM public.mos_shoot_items i WHERE i.scene_id = s.id) THEN 'shoot_linked'
           WHEN s.asset_id IS NOT NULL OR s.footage_status IN ('have','template') THEN 'production_used'
           ELSE NULL END AS reason
    FROM public.mos_scenes s WHERE s.content_id = p_content_id ORDER BY s.position;
$function$;
REVOKE ALL ON FUNCTION public."mos_scene_protection"(p_content_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_scene_protection"(p_content_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_script_brief(p_content_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  c record;
  v_camp_id uuid; v_camp_name text; v_objective text; v_kind text; v_offer text; v_camp_audience text; v_audience_id uuid;
  v_aud_name text; v_aud_details text;
  v_platforms text[]; v_paid_platforms text[];
  v_project_name text; v_projects jsonb; v_scenes jsonb; v_assets jsonb; v_purpose text; v_objective_norm text; v_funnel text;
BEGIN
  SELECT * INTO c FROM public.mos_content_v WHERE id = p_content_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF c.campaign_id IS NOT NULL THEN
    SELECT id, name, objective, kind, offer, audience, audience_id
      INTO v_camp_id, v_camp_name, v_objective, v_kind, v_offer, v_camp_audience, v_audience_id
      FROM public.mos_campaigns WHERE id = c.campaign_id;
    IF v_audience_id IS NOT NULL THEN
      SELECT name, details INTO v_aud_name, v_aud_details FROM public.mos_audiences WHERE id = v_audience_id;
    END IF;
    SELECT array_agg(DISTINCT e.platform) INTO v_paid_platforms FROM public.mos_campaign_executions e WHERE e.campaign_id = c.campaign_id AND e.platform IS NOT NULL;
  END IF;
  v_platforms := COALESCE(c.organic_platforms, '{}') || COALESCE(v_paid_platforms, '{}');
  v_purpose := COALESCE(NULLIF(c.purpose,''), v_kind, 'unknown');
  v_objective_norm := COALESCE(v_objective, NULLIF(c.goal,''));
  v_funnel := CASE
    WHEN v_objective_norm = 'awareness' THEN 'top'
    WHEN v_objective_norm IN ('sales') THEN 'bottom'
    ELSE 'mid' END;  -- leads/traffic/other/null -> mid
  SELECT data->>'project_name' INTO v_project_name FROM public.unified_records WHERE id = c.project_id;
  v_projects := COALESCE(c.project_ids, '[]'::jsonb);
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', s.id, 'position', s.position, 'visual', s.visual, 'voiceover', s.voiceover,
           'on_screen_text', s.on_screen_text, 'footage_status', s.footage_status, 'source', s.source, 'manually_edited_at', s.manually_edited_at) ORDER BY s.position), '[]'::jsonb)
    INTO v_scenes FROM public.mos_scenes s WHERE s.content_id = p_content_id;
  SELECT jsonb_build_object('count', count(*), 'kinds', COALESCE(jsonb_object_agg(k.kind, k.n) FILTER (WHERE k.kind IS NOT NULL), '{}'::jsonb))
    INTO v_assets
    FROM (SELECT a.kind, count(*) AS n FROM public.mos_asset_links l JOIN public.mos_assets a ON a.id = l.asset_id
           WHERE l.content_id = p_content_id AND a.archived_at IS NULL GROUP BY a.kind) k;
  RETURN jsonb_build_object(
    'content_id', c.id, 'title', c.title, 'content_type_key', c.content_type_key,
    'project_id', c.project_id, 'project_ids', v_projects, 'project_name', v_project_name,
    'multi_project_warning', (jsonb_array_length(v_projects) > 1),
    'campaign', CASE WHEN v_camp_id IS NULL THEN NULL ELSE jsonb_build_object(
        'id', v_camp_id, 'name', v_camp_name, 'objective', v_objective, 'kind', v_kind, 'offer', v_offer,
        'audience_text', COALESCE(NULLIF(c.audience,''), v_camp_audience), 'audience_id', v_audience_id,
        'audience_name', v_aud_name, 'audience_details', v_aud_details) END,
    'purpose', v_purpose, 'platforms', to_jsonb(v_platforms), 'funnel', v_funnel,
    'objective', v_objective_norm,
    'audience', COALESCE(NULLIF(c.audience,''), v_camp_audience, v_aud_details),
    'language', COALESCE(c.language, 'ar'), 'cta', NULLIF(c.cta,''), 'angle', NULLIF(c.angle,''),
    'core_message', c.data->>'core_message', 'idea', c.data->>'idea', 'hook', c.data->>'hook',
    'existing_scenes', v_scenes, 'assets_summary', COALESCE(v_assets, '{"count":0,"kinds":{}}'::jsonb));
END; $function$;
REVOKE ALL ON FUNCTION public."mos_script_brief"(p_content_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_script_brief"(p_content_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_script_job_claim_next(p_worker_id text)
 RETURNS TABLE(job_id uuid, content_id uuid, recipe text, requested_by uuid, attempts integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE r public.mos_script_jobs%ROWTYPE;
BEGIN
  SELECT * INTO r FROM public.mos_script_jobs
   WHERE status = 'queued'
   ORDER BY created_at
   FOR UPDATE SKIP LOCKED
   LIMIT 1;
  IF NOT FOUND THEN RETURN; END IF;

  UPDATE public.mos_script_jobs
     SET status = 'running', started_at = now(), worker_id = p_worker_id,
         attempts = r.attempts + 1
   WHERE id = r.id;

  job_id := r.id; content_id := r.content_id; recipe := r.recipe;
  requested_by := r.requested_by; attempts := r.attempts + 1;
  RETURN NEXT;
END;
$function$;
REVOKE ALL ON FUNCTION public."mos_script_job_claim_next"(p_worker_id text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_script_job_claim_next"(p_worker_id text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_script_job_complete(p_job_id uuid, p_scene_count integer, p_hooks jsonb)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  UPDATE public.mos_script_jobs
     SET status = 'completed', scene_count = p_scene_count, hooks = p_hooks,
         error = NULL, finished_at = now()
   WHERE id = p_job_id AND status = 'running';
$function$;
REVOKE ALL ON FUNCTION public."mos_script_job_complete"(p_job_id uuid, p_scene_count integer, p_hooks jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_script_job_complete"(p_job_id uuid, p_scene_count integer, p_hooks jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_script_job_complete(p_job_id uuid, p_scene_count integer, p_hooks jsonb, p_draft_id uuid, p_cost_usd numeric, p_roles jsonb)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  UPDATE public.mos_script_jobs
     SET status = 'completed', scene_count = p_scene_count, hooks = p_hooks, draft_id = p_draft_id,
         cost_usd = COALESCE(p_cost_usd, 0), roles = p_roles, stage = 'draft', error = NULL, finished_at = now()
   WHERE id = p_job_id AND status = 'running';
$function$;
REVOKE ALL ON FUNCTION public."mos_script_job_complete"(p_job_id uuid, p_scene_count integer, p_hooks jsonb, p_draft_id uuid, p_cost_usd numeric, p_roles jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_script_job_complete"(p_job_id uuid, p_scene_count integer, p_hooks jsonb, p_draft_id uuid, p_cost_usd numeric, p_roles jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_script_job_fail(p_job_id uuid, p_error text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  UPDATE public.mos_script_jobs
     SET status = 'failed', error = LEFT(COALESCE(p_error, 'unknown'), 2000),
         finished_at = now()
   WHERE id = p_job_id AND status = 'running';
$function$;
REVOKE ALL ON FUNCTION public."mos_script_job_fail"(p_job_id uuid, p_error text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_script_job_fail"(p_job_id uuid, p_error text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_script_job_fail(p_job_id uuid, p_error text, p_error_kind text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  UPDATE public.mos_script_jobs
     SET status = 'failed', error = LEFT(COALESCE(p_error, 'unknown'), 2000), error_kind = p_error_kind, finished_at = now()
   WHERE id = p_job_id AND status = 'running';
$function$;
REVOKE ALL ON FUNCTION public."mos_script_job_fail"(p_job_id uuid, p_error text, p_error_kind text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_script_job_fail"(p_job_id uuid, p_error text, p_error_kind text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_script_job_stage(p_job_id uuid, p_stage text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  UPDATE public.mos_script_jobs SET stage = p_stage WHERE id = p_job_id AND status = 'running';
$function$;
REVOKE ALL ON FUNCTION public."mos_script_job_stage"(p_job_id uuid, p_stage text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_script_job_stage"(p_job_id uuid, p_stage text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_script_jobs_watchdog()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE n int;
BEGIN
  UPDATE public.mos_script_jobs
     SET status = 'failed', error = 'watchdog: stuck running > 8 min', error_kind = 'watchdog', finished_at = now()
   WHERE status = 'running' AND started_at < now() - interval '8 minutes';
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END; $function$;
REVOKE ALL ON FUNCTION public."mos_script_jobs_watchdog"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_script_jobs_watchdog"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_spread_effort(p_start date, p_effort numeric)
 RETURNS TABLE(day date, weight numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT w.d,
         CASE WHEN w.rn < ceil(COALESCE(p_effort, 0))::int THEN 1::numeric
              ELSE COALESCE(p_effort, 0) - (ceil(COALESCE(p_effort, 0))::int - 1)::numeric END
    FROM (SELECT dd AS d, row_number() OVER (ORDER BY dd) AS rn
            FROM public.mos_working_days_from(p_start, ceil(COALESCE(p_effort, 0))::int) dd) w
   WHERE COALESCE(p_effort, 0) > 0;
$function$;
REVOKE ALL ON FUNCTION public."mos_spread_effort"(p_start date, p_effort numeric) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_spread_effort"(p_start date, p_effort numeric) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_spread_effort_mode(p_start date, p_effort numeric, p_same_day boolean)
 RETURNS TABLE(day date, weight numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF COALESCE(p_same_day, false) THEN
    RETURN QUERY SELECT s.day, s.weight
                   FROM public.mos_spread_effort_same_day(p_start, p_effort) s;
  ELSE
    RETURN QUERY SELECT s.day, s.weight
                   FROM public.mos_spread_effort(p_start, p_effort) s;
  END IF;
END $function$;
REVOKE ALL ON FUNCTION public."mos_spread_effort_mode"(p_start date, p_effort numeric, p_same_day boolean) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_spread_effort_mode"(p_start date, p_effort numeric, p_same_day boolean) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_spread_effort_same_day(p_start date, p_effort numeric)
 RETURNS TABLE(day date, weight numeric)
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$ SELECT p_start, GREATEST(COALESCE(p_effort, 0), 0); $function$;
REVOKE ALL ON FUNCTION public."mos_spread_effort_same_day"(p_start date, p_effort numeric) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.mos_step_effort_days(p_workflow_key text, p_step_key text, p_bucket text)
 RETURNS numeric
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT COALESCE(
    (SELECT working_days FROM public.mos_step_effort
      WHERE workflow_key = p_workflow_key AND step_key = p_step_key AND bucket = p_bucket),
    (SELECT working_days FROM public.mos_step_effort
      WHERE workflow_key = p_workflow_key AND step_key = p_step_key ORDER BY bucket LIMIT 1),
    1::numeric);
$function$;
REVOKE ALL ON FUNCTION public."mos_step_effort_days"(p_workflow_key text, p_step_key text, p_bucket text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_step_effort_days"(p_workflow_key text, p_step_key text, p_bucket text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_step_is_approval(p_version_id uuid, p_step_key text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT COALESCE((SELECT (e.elem ->> 'is_approval')::boolean
                     FROM public.workflow_versions v,
                          LATERAL jsonb_array_elements(v.definition -> 'metadata' -> 'steps') e(elem)
                    WHERE v.id = p_version_id AND e.elem ->> 'key' = p_step_key
                    LIMIT 1), false);
$function$;
REVOKE ALL ON FUNCTION public."mos_step_is_approval"(p_version_id uuid, p_step_key text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_step_is_approval"(p_version_id uuid, p_step_key text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_step_sort(p_step_key text)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT COALESCE((SELECT sr.sort_order FROM public.mos_step_rules sr WHERE sr.step_key = p_step_key), 1000);
$function$;
REVOKE ALL ON FUNCTION public."mos_step_sort"(p_step_key text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_step_sort"(p_step_key text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_step_target_hours(p_step_key text)
 RETURNS numeric
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT sr.target_hours FROM public.mos_step_rules sr WHERE sr.step_key = p_step_key;
$function$;
REVOKE ALL ON FUNCTION public."mos_step_target_hours"(p_step_key text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_step_target_hours"(p_step_key text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_subject_bucket(p_subject_table text, p_subject_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT CASE p_subject_table
           WHEN 'mos_content_rows' THEN public.mos_row_bucket(p_subject_id)
           WHEN 'mos_content'      THEN public.mos_perf_bucket_of(p_subject_id)
           ELSE 'post'
         END;
$function$;
REVOKE ALL ON FUNCTION public."mos_subject_bucket"(p_subject_table text, p_subject_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_subject_bucket"(p_subject_table text, p_subject_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_subject_inactive(p_subject_table text, p_subject_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT CASE WHEN p_subject_table = 'mos_content_rows' THEN
           NOT EXISTS (SELECT 1 FROM public.mos_content c
                        WHERE c.row_id = p_subject_id AND c.archived_at IS NULL
                          AND c.on_hold_at IS NULL AND c.rejected_at IS NULL)
         ELSE
           NOT EXISTS (SELECT 1 FROM public.mos_content c
                        WHERE c.id = p_subject_id AND c.archived_at IS NULL
                          AND c.on_hold_at IS NULL AND c.rejected_at IS NULL)
         END
$function$;
REVOKE ALL ON FUNCTION public."mos_subject_inactive"(p_subject_table text, p_subject_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_subject_inactive"(p_subject_table text, p_subject_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_subject_publish_at(p_subject_table text, p_subject_id uuid)
 RETURNS timestamp with time zone
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT CASE WHEN p_subject_table = 'mos_content_rows' THEN
           (SELECT (r.batch_day::timestamp AT TIME ZONE 'Asia/Riyadh')
              FROM public.mos_content_rows r WHERE r.id = p_subject_id)
         ELSE
           (SELECT COALESCE(c.target_publish_at, cp.need_at)
              FROM public.mos_content c
              LEFT JOIN public.mos_content_plan cp ON cp.content_id = c.id
             WHERE c.id = p_subject_id)
         END
$function$;
REVOKE ALL ON FUNCTION public."mos_subject_publish_at"(p_subject_table text, p_subject_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_subject_publish_at"(p_subject_table text, p_subject_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_subject_publish_rank(p_subject_table text, p_subject_id uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT CASE
    WHEN p_subject_table = 'mos_content_rows' THEN 0
    WHEN EXISTS (
      SELECT 1
        FROM public.mos_content c
        LEFT JOIN public.mos_content_plan cp ON cp.content_id = c.id
        CROSS JOIN public.mos_month_template t
       WHERE c.id = p_subject_id
         AND c.purpose = 'paid'
         AND COALESCE(
               t.month_starts
                 -> to_char(COALESCE(c.target_publish_at, cp.need_at) AT TIME ZONE 'Asia/Riyadh', 'YYYY-MM')
                 ->> 'ads_live_when_ready',
               'false') = 'true'
    ) THEN 1
    ELSE 0
  END
$function$;
REVOKE ALL ON FUNCTION public."mos_subject_publish_rank"(p_subject_table text, p_subject_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_subject_publish_rank"(p_subject_table text, p_subject_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_subject_reservation(p_subject_table text, p_subject_id uuid, p_step_key text)
 RETURNS mos_task_reservations
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT r.* FROM public.mos_task_reservations r
   WHERE r.step_key = p_step_key
     AND r.status IN ('reserved','stale','bound','consumed')
     AND ((p_subject_table = 'mos_content_rows' AND r.row_id = p_subject_id)
       OR (p_subject_table = 'mos_content'      AND r.content_id = p_subject_id))
   LIMIT 1;
$function$;
REVOKE ALL ON FUNCTION public."mos_subject_reservation"(p_subject_table text, p_subject_id uuid, p_step_key text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_subject_reservation"(p_subject_table text, p_subject_id uuid, p_step_key text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_subject_started(p_subject_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT p_subject_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.workflow_role_tasks t
     WHERE t.subject_id = p_subject_id
       AND (t.status = 'done' OR (t.status = 'open' AND t.assignee_user_id IS NOT NULL)));
$function$;
REVOKE ALL ON FUNCTION public."mos_subject_started"(p_subject_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_subject_started"(p_subject_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_subject_version_id(p_subject_table text, p_subject_id uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT CASE p_subject_table
           WHEN 'mos_content_rows'
             THEN (SELECT r.workflow_version_id FROM public.mos_content_rows r WHERE r.id = p_subject_id)
           WHEN 'mos_content'
             THEN (SELECT c.workflow_version_id FROM public.mos_content c WHERE c.id = p_subject_id)
           ELSE NULL
         END;
$function$;
REVOKE ALL ON FUNCTION public."mos_subject_version_id"(p_subject_table text, p_subject_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_subject_version_id"(p_subject_table text, p_subject_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_subject_workflow_key(p_subject_table text, p_subject_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT CASE WHEN public.mos_subject_bucket(p_subject_table, p_subject_id) = 'video'
              THEN 'video_std' ELSE 'post_std' END;
$function$;
REVOKE ALL ON FUNCTION public."mos_subject_workflow_key"(p_subject_table text, p_subject_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_subject_workflow_key"(p_subject_table text, p_subject_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_task_assign_apply(p_task_id uuid, p_user_id uuid, p_notify boolean DEFAULT true)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_task    public.workflow_role_tasks%ROWTYPE;
  v_rule    public.mos_step_rules%ROWTYPE;
  v_now     timestamptz := clock_timestamp();
  v_due     timestamptz;
  v_leave_h numeric;
BEGIN
  SELECT * INTO v_task FROM public.workflow_role_tasks WHERE id = p_task_id FOR UPDATE;
  IF NOT FOUND OR v_task.status <> 'open' THEN
    RAISE EXCEPTION 'MOS:APPLY_INVARIANT task % is not open', p_task_id USING ERRCODE = 'WS409';
  END IF;
  IF v_task.assignee_user_id IS NOT NULL THEN
    IF v_task.assignee_user_id = p_user_id THEN RETURN 'already_assigned'; END IF;
    RAISE EXCEPTION 'MOS:APPLY_INVARIANT task % is already assigned', p_task_id USING ERRCODE = 'WS409';
  END IF;
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'MOS:APPLY_INVARIANT no assignee for task %', p_task_id USING ERRCODE = 'WS409';
  END IF;

  SELECT * INTO v_rule FROM public.mos_step_rules WHERE step_key = v_task.step_key;
  v_due := GREATEST(COALESCE(v_task.plan_due_at, '-infinity'::timestamptz),
                    public.mos_work_due_at(v_now, COALESCE(v_rule.allowance_hours, 24)));

  SELECT COALESCE(sum(EXTRACT(EPOCH FROM (LEAST(l.end_at, v_due) - GREATEST(l.start_at, v_now))) / 3600.0), 0)
    INTO v_leave_h
    FROM public.mos_leaves l
   WHERE l.user_id = p_user_id AND l.status = 'approved' AND l.start_at < v_due AND l.end_at > v_now;
  IF v_leave_h > 0 THEN v_due := v_due + (v_leave_h * interval '1 hour'); END IF;

  UPDATE public.workflow_role_tasks
     SET assignee_user_id = p_user_id, assigned_at = v_now, due_at = v_due,
         bucket = COALESCE(bucket, public.mos_subject_bucket(subject_table, subject_id)),
         units  = COALESCE(units,  public.mos_task_units(subject_table, subject_id)),
         offered_to_user_id = NULL, offered_at = NULL,
         waiting_since = NULL, waiting_reason = NULL,
         handoff_slip = CASE WHEN plan_handoff_at IS NULL THEN NULL ELSE v_now - plan_handoff_at END,
         updated_at = v_now
   WHERE id = p_task_id;

  -- the exactly-once transfer between ledger arms (§3b)
  UPDATE public.mos_task_reservations
     SET status = 'consumed', updated_at = v_now
   WHERE consumed_task_id = p_task_id AND status = 'bound';

  IF p_notify THEN PERFORM public.mos_task_notify_assigned(p_task_id); END IF;
  RETURN 'assigned';
END $function$;
REVOKE ALL ON FUNCTION public."mos_task_assign_apply"(p_task_id uuid, p_user_id uuid, p_notify boolean) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_task_assign_apply"(p_task_id uuid, p_user_id uuid, p_notify boolean) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_task_dispatch(p_task_id uuid, p_notify boolean DEFAULT false)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_role text;
BEGIN
  SELECT role_key INTO v_role FROM public.workflow_role_tasks WHERE id = p_task_id;
  IF v_role IS NULL THEN RETURN 'not_open'; END IF;
  PERFORM public.mos_refill_request(ARRAY[v_role]);
  RETURN CASE WHEN EXISTS (SELECT 1 FROM public.workflow_role_tasks WHERE id = p_task_id AND assignee_user_id IS NOT NULL)
              THEN 'assigned' ELSE 'waiting' END;
END $function$;
REVOKE ALL ON FUNCTION public."mos_task_dispatch"(p_task_id uuid, p_notify boolean) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_task_dispatch"(p_task_id uuid, p_notify boolean) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_task_notify_assigned(p_task_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_task  public.workflow_role_tasks%ROWTYPE;
  v_label text;
BEGIN
  SELECT * INTO v_task FROM public.workflow_role_tasks WHERE id = p_task_id;
  IF NOT FOUND OR v_task.status <> 'open' OR v_task.assignee_user_id IS NULL THEN RETURN; END IF;
  v_label := COALESCE(
    (SELECT COALESCE(NULLIF(btrim(c.title), ''), c.ref) FROM public.mos_content c
      WHERE v_task.subject_table = 'mos_content' AND c.id = v_task.subject_id),
    (SELECT string_agg(COALESCE(NULLIF(btrim(c.title), ''), c.ref), ' · ' ORDER BY c.row_order NULLS LAST)
       FROM public.mos_content c
      WHERE v_task.subject_table = 'mos_content_rows' AND c.row_id = v_task.subject_id
        AND c.archived_at IS NULL),
    '');
  BEGIN
    PERFORM public.notify_emit('marketing', 'task_assigned', ARRAY[]::text[], ARRAY[v_task.assignee_user_id],
      'فُتحت لك مهمة', 'A task was assigned to you',
      format('«%s» بانتظار خطوتك.', v_label), v_label, '/m/my-work', NULL);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'MOS:DISPATCH_NOTIFY_FAILED task % user %: % %',
      p_task_id, v_task.assignee_user_id, SQLSTATE, SQLERRM;
  END;
END $function$;
REVOKE ALL ON FUNCTION public."mos_task_notify_assigned"(p_task_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_task_notify_assigned"(p_task_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_task_open(p_subject_table text, p_subject_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_steps jsonb; v_first jsonb; v_ver uuid; v_new uuid; v_found boolean;
BEGIN
  PERFORM public.mos_ledger_lock();
  IF p_subject_table NOT IN ('mos_content', 'mos_content_rows') THEN
    RAISE EXCEPTION 'MOS:UNSUPPORTED_SUBJECT %', p_subject_table USING ERRCODE = 'feature_not_supported';
  END IF;
  IF EXISTS (SELECT 1 FROM public.workflow_role_tasks
              WHERE subject_table = p_subject_table AND subject_id = p_subject_id AND status = 'open') THEN
    RETURN jsonb_build_object('opened_task_id', NULL, 'already_open', true);
  END IF;
  IF p_subject_table = 'mos_content_rows' THEN
    SELECT true, r.workflow_version_id, v.definition->'metadata'->'steps' INTO v_found, v_ver, v_steps
      FROM public.mos_content_rows r LEFT JOIN public.workflow_versions v ON v.id = r.workflow_version_id
     WHERE r.id = p_subject_id;
  ELSE
    SELECT true, c.workflow_version_id, v.definition->'metadata'->'steps' INTO v_found, v_ver, v_steps
      FROM public.mos_content c LEFT JOIN public.workflow_versions v ON v.id = c.workflow_version_id
     WHERE c.id = p_subject_id;
  END IF;
  IF NOT COALESCE(v_found, false) THEN
    RAISE EXCEPTION 'MOS:SUBJECT_NOT_FOUND % %', p_subject_table, p_subject_id USING ERRCODE = 'no_data_found';
  END IF;
  IF v_steps IS NULL OR jsonb_typeof(v_steps) <> 'array' OR jsonb_array_length(v_steps) = 0 THEN
    RETURN jsonb_build_object('opened_task_id', NULL, 'already_open', false);
  END IF;
  v_first := v_steps -> 0;
  v_new := public.mos_task_open_step(p_subject_table, p_subject_id, v_ver, v_first, 1);
  RETURN jsonb_build_object('opened_task_id', v_new, 'already_open', false);
END $function$;
REVOKE ALL ON FUNCTION public."mos_task_open"(p_subject_table text, p_subject_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_task_open"(p_subject_table text, p_subject_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_task_open_step(p_subject_table text, p_subject_id uuid, p_version_id uuid, p_step jsonb, p_round integer)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_new uuid;
BEGIN
  INSERT INTO public.workflow_role_tasks
    (subject_table, subject_id, workflow_version_id, step_key, role_key, round, due_at,
     bucket, units)
  VALUES
    (p_subject_table, p_subject_id, p_version_id, p_step ->> 'key', p_step ->> 'role_key', p_round, NULL,
     public.mos_subject_bucket(p_subject_table, p_subject_id),
     public.mos_task_units(p_subject_table, p_subject_id))
  RETURNING id INTO v_new;
  PERFORM public.mos_plan_consume_reservation(v_new);
  RETURN v_new;
END $function$;
REVOKE ALL ON FUNCTION public."mos_task_open_step"(p_subject_table text, p_subject_id uuid, p_version_id uuid, p_step jsonb, p_round integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_task_open_step"(p_subject_table text, p_subject_id uuid, p_version_id uuid, p_step jsonb, p_round integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_task_planned_day(p_task_id uuid)
 RETURNS date
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT COALESCE(
    t.scheduled_start,
    (SELECT min(r.planned_start) FROM public.mos_task_reservations r
      WHERE r.status IN ('reserved','stale','bound','consumed')
        AND ((t.subject_table = 'mos_content_rows' AND r.row_id = t.subject_id)
          OR (t.subject_table = 'mos_content'      AND r.content_id = t.subject_id))),
    (public.mos_subject_publish_at(t.subject_table, t.subject_id) AT TIME ZONE 'Asia/Riyadh')::date)
    FROM public.workflow_role_tasks t WHERE t.id = p_task_id;
$function$;
REVOKE ALL ON FUNCTION public."mos_task_planned_day"(p_task_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_task_planned_day"(p_task_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_task_release(p_task_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  UPDATE public.workflow_role_tasks
     SET assignee_user_id = NULL, assigned_at = NULL, due_at = NULL, handoff_slip = NULL,
         offered_to_user_id = NULL, offered_at = NULL, late_flag = false, updated_at = now()
   WHERE id = p_task_id AND status = 'open';
  UPDATE public.mos_task_reservations
     SET status = 'bound', updated_at = now()
   WHERE consumed_task_id = p_task_id AND status = 'consumed';
END $function$;
REVOKE ALL ON FUNCTION public."mos_task_release"(p_task_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_task_release"(p_task_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_task_rules_audit()
 RETURNS TABLE(rule text, ref_id uuid, detail text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  RETURN QUERY
  WITH b AS (
    SELECT r.id, r.step_key, r.planned_start,
           COALESCE(r.row_id::text, r.content_id::text, r.content_key) AS subj,
           public.mos_step_sort(r.step_key) AS so
      FROM public.mos_task_reservations r
     WHERE r.status IN ('reserved','stale','bound')
  )
  SELECT 'R1_order', later.id,
         format('%s booked %s, before %s booked %s', later.step_key, later.planned_start, earlier.step_key, earlier.planned_start)
    FROM b later JOIN b earlier ON earlier.subj = later.subj AND earlier.so < later.so
   WHERE later.planned_start < earlier.planned_start;

  RETURN QUERY
  SELECT 'R2_uncounted', r.id,
         format('consumed reservation behind OPEN UNASSIGNED task %s (counted by nobody)', t.id)
    FROM public.mos_task_reservations r JOIN public.workflow_role_tasks t ON t.id = r.consumed_task_id
   WHERE r.status = 'consumed' AND t.status = 'open' AND t.assignee_user_id IS NULL;

  RETURN QUERY
  SELECT 'R3_deadline', t.id,
         format('%s due %s below its planned deadline %s', t.step_key,
                t.due_at AT TIME ZONE 'Asia/Riyadh', t.plan_due_at AT TIME ZONE 'Asia/Riyadh')
    FROM public.workflow_role_tasks t
   WHERE t.status = 'open' AND t.assignee_user_id IS NOT NULL
     AND t.handoff_slip IS NOT NULL   -- assigned by the new engine; legacy deadlines are left as they are (decision A)
     AND t.plan_due_at IS NOT NULL AND t.due_at IS NOT NULL AND t.due_at < t.plan_due_at - interval '1 minute';

  RETURN QUERY
  SELECT 'R4_role', t.id,
         format('%s is with %s, who does not hold %s', t.step_key,
                (SELECT u.email FROM public.users u WHERE u.id = t.assignee_user_id), t.role_key)
    FROM public.workflow_role_tasks t
   WHERE t.status = 'open' AND t.assignee_user_id IS NOT NULL
     AND NOT public.mos_subject_inactive(t.subject_table, t.subject_id)
     AND NOT public.mos_user_holds_role(t.assignee_user_id, t.role_key);

  RETURN QUERY
  SELECT 'R5_due_unassigned', t.id,
         format('%s planned %s is unassigned on a working day with a holder available', t.step_key, t.scheduled_start)
    FROM public.workflow_role_tasks t
   WHERE t.status = 'open' AND t.assignee_user_id IS NULL AND t.reservation_id IS NOT NULL
     AND t.scheduled_start <= public.mos_perf_today()
     AND public.mos_is_working_day(public.mos_perf_today())
     AND public.mos_item_readiness(t.id, NULL) = 'ready'
     AND EXISTS (SELECT 1 FROM public.mos_role_routine_holders(t.role_key));

  RETURN QUERY
  SELECT 'R6_offer_ineligible', t.id,
         format('%s offered to %s but no longer eligible', t.step_key,
                (SELECT u.email FROM public.users u WHERE u.id = t.offered_to_user_id))
    FROM public.workflow_role_tasks t
   WHERE t.status = 'open' AND t.assignee_user_id IS NULL AND t.offered_to_user_id IS NOT NULL
     AND NOT public.mos_offer_eligible(t.id, t.offered_to_user_id);

  RETURN QUERY
  SELECT 'R7_opted_out', t.id,
         format('%s handed to %s, who takes no routine %s work', t.step_key,
                (SELECT u.email FROM public.users u WHERE u.id = t.assignee_user_id), t.role_key)
    FROM public.workflow_role_tasks t
    JOIN public.mos_auto_assign_opt_out o ON o.user_id = t.assignee_user_id AND o.role_key = t.role_key
   WHERE t.status = 'open' AND t.assigned_at IS NOT NULL AND t.assigned_at > o.created_at;

  RETURN QUERY
  SELECT 'R8_readiness_vocabulary', t.id, format('unknown readiness token %s', public.mos_item_readiness(t.id, NULL))
    FROM public.workflow_role_tasks t
   WHERE t.status = 'open' AND NOT public.mos_readiness_is_known(public.mos_item_readiness(t.id, NULL));
END $function$;
REVOKE ALL ON FUNCTION public."mos_task_rules_audit"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_task_rules_audit"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_task_series_materialize()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  s          record;
  d          date;
  today      date;
  win_from   date;
  win_to     date;
  win_last   date;
  months     integer;
  target_day integer;
  hit        boolean;
  made       integer := 0;
BEGIN
  IF NOT public.wassell_mos_can('read') THEN
    RETURN 0;
  END IF;

  today  := (now() AT TIME ZONE 'Asia/Riyadh')::date;
  win_to := today + 14;

  FOR s IN
    SELECT * FROM public.mos_task_series
    WHERE is_active
      AND starts_on <= win_to
      AND (ends_on IS NULL OR ends_on >= today - 14)
  LOOP
    win_from := greatest(s.starts_on, today - 14);
    win_last := least(win_to, COALESCE(s.ends_on, win_to));

    d := win_from;
    WHILE d <= win_last LOOP
      IF s.freq = 'daily' THEN
        hit := (d - s.starts_on) % s.interval_n = 0;

      ELSIF s.freq = 'weekly' THEN
        hit := EXTRACT(DOW FROM d)::smallint = ANY (s.byweekday)
               AND ((((d - EXTRACT(DOW FROM d)::integer)
                      - (s.starts_on - EXTRACT(DOW FROM s.starts_on)::integer)) / 7)
                    % s.interval_n) = 0;

      ELSE
        months := (EXTRACT(YEAR  FROM d)::integer - EXTRACT(YEAR  FROM s.starts_on)::integer) * 12
                + (EXTRACT(MONTH FROM d)::integer - EXTRACT(MONTH FROM s.starts_on)::integer);
        target_day := least(
          s.bymonthday,
          EXTRACT(DAY FROM (date_trunc('month', d::timestamp) + interval '1 month - 1 day'))::integer
        );
        hit := months % s.interval_n = 0
               AND target_day = EXTRACT(DAY FROM d)::integer;
      END IF;

      IF hit THEN
        INSERT INTO public.mos_manual_tasks (
          series_id, occurrence_on, title, details,
          assignee_user_id, created_by_user_id,
          campaign_id, content_id, goal_id, project_id,
          due_at
        ) VALUES (
          s.id, d, s.title, s.details,
          s.assignee_user_id, s.created_by_user_id,
          s.campaign_id, s.content_id, s.goal_id, s.project_id,
          ((d + s.due_time) AT TIME ZONE 'Asia/Riyadh')
        )
        ON CONFLICT (series_id, occurrence_on) WHERE series_id IS NOT NULL DO NOTHING;
        IF FOUND THEN made := made + 1; END IF;
      END IF;
      d := d + 1;
    END LOOP;
  END LOOP;

  RETURN made;
END;
$function$;
REVOKE ALL ON FUNCTION public."mos_task_series_materialize"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_task_series_materialize"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_task_start_early(p_task_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  t public.workflow_role_tasks%ROWTYPE; v_actor uuid := public.wassell_app_user_id(auth.uid());
  v_reason text;
BEGIN
  PERFORM public.mos_ledger_lock();
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'MOS:NOT_ALLOWED' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO t FROM public.workflow_role_tasks WHERE id = p_task_id FOR UPDATE;
  v_reason := CASE
    WHEN NOT FOUND OR t.status <> 'open' THEN 'not_open'
    WHEN t.assignee_user_id IS NOT NULL AND t.assignee_user_id <> v_actor THEN 'already_taken'
    WHEN t.assignee_user_id = v_actor THEN NULL
    WHEN t.offered_to_user_id IS DISTINCT FROM v_actor THEN 'not_offered'
    WHEN public.mos_subject_inactive(t.subject_table, t.subject_id) THEN 'subject_inactive'
    WHEN NOT EXISTS (SELECT 1 FROM public.mos_task_reservations r
                      WHERE r.consumed_task_id = t.id AND r.status = 'bound') THEN 'superseded'
    WHEN NOT public.mos_item_executable(t.id, NULL) THEN 'blocked_or_awaiting'
    WHEN NOT public.mos_is_working_day(public.mos_perf_today()) THEN 'day_off'
    ELSE NULL END;
  IF v_reason IS NOT NULL THEN
    RAISE EXCEPTION 'MOS:OFFER_WITHDRAWN' USING ERRCODE = 'WS409',
      DETAIL = jsonb_build_object('reason', v_reason, 'task', p_task_id)::text;
  END IF;
  IF t.assignee_user_id = v_actor THEN
    RETURN jsonb_build_object('task_id', p_task_id, 'result', 'already_assigned');
  END IF;
  PERFORM public.mos_task_assign_apply(p_task_id, v_actor, false);
  RETURN jsonb_build_object('task_id', p_task_id, 'result', 'started_early',
                            'due_at', (SELECT due_at FROM public.workflow_role_tasks WHERE id = p_task_id));
END $function$;
REVOKE ALL ON FUNCTION public."mos_task_start_early"(p_task_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_task_start_early"(p_task_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_task_units(p_subject_table text, p_subject_id uuid)
 RETURNS numeric
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT CASE WHEN p_subject_table = 'mos_content_rows' THEN
           GREATEST((SELECT count(*) FROM public.mos_content c
                      WHERE c.row_id = p_subject_id AND c.archived_at IS NULL), 1)::numeric
         ELSE 1::numeric END
$function$;
REVOKE ALL ON FUNCTION public."mos_task_units"(p_subject_table text, p_subject_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_task_units"(p_subject_table text, p_subject_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_team_kpis(p_period text DEFAULT 'month'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.wassell_mos_can('view_team_kpis') THEN
    RAISE EXCEPTION 'view_team_kpis capability required' USING ERRCODE = '42501';
  END IF;
  RETURN public.mos_team_kpis_core(p_period);
END $function$;
REVOKE ALL ON FUNCTION public."mos_team_kpis"(p_period text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mos_team_kpis"(p_period text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mos_team_kpis_core(p_period text DEFAULT 'month'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_period  text := CASE WHEN p_period = 'week' THEN 'week' ELSE 'month' END;
  v_today   date := public.mos_perf_today();
  v_from    date;
  v_from_ts timestamptz;
  v_to_ts   timestamptz;
  v_out     jsonb;
BEGIN
  v_from := CASE WHEN v_period = 'week' THEN v_today - 6
                 ELSE v_today - (EXTRACT(DAY FROM v_today)::int - 1) END;
  v_from_ts := v_from::timestamp AT TIME ZONE 'Asia/Riyadh';
  v_to_ts   := (v_today + 1)::timestamp AT TIME ZONE 'Asia/Riyadh';

  WITH tasks AS (
    -- Workflow tasks: open now (on content that still exists — the late
    -- sweep's own test), or finished inside the period.
    SELECT t.assignee_user_id AS uid, t.status, t.due_at, t.closed_at, t.blocked, t.late_flag,
           COALESCE(t.assigned_at, t.opened_at, t.created_at) AS start_at,
           -- The plan's day for the task — the same day mos_work_ledger_v books it.
           COALESCE(t.scheduled_start, v_today) AS plan_day
      FROM public.workflow_role_tasks t
     WHERE t.assignee_user_id IS NOT NULL
       AND ((t.status = 'open'
             AND (t.subject_table <> 'mos_content'
                  OR EXISTS (SELECT 1 FROM public.mos_content c WHERE c.id = t.subject_id)))
         OR (t.status = 'done' AND t.closed_at >= v_from_ts AND t.closed_at < v_to_ts))
    UNION ALL
    -- Hand-assigned tasks. Publishing is not a task.
    SELECT m.assignee_user_id, m.status, m.due_at, m.closed_at, m.blocked, m.late_flag, m.created_at,
           COALESCE((m.due_at AT TIME ZONE 'Asia/Riyadh')::date, v_today)
      FROM public.mos_manual_tasks m
     WHERE m.assignee_user_id IS NOT NULL
       AND m.kind IS DISTINCT FROM 'publish'
       AND (m.status = 'open'
         OR (m.status = 'done' AND m.closed_at >= v_from_ts AND m.closed_at < v_to_ts))
  ),
  per AS (
    SELECT uid,
           count(*) FILTER (WHERE status = 'open') AS open_now,
           count(*) FILTER (WHERE status = 'open' AND plan_day <= v_today) AS open_today,
           count(*) FILTER (WHERE status = 'open' AND plan_day > v_today) AS open_later,
           count(*) FILTER (WHERE status = 'open' AND NOT blocked AND due_at < now()) AS late_now,
           count(*) FILTER (WHERE status = 'open' AND blocked) AS blocked_now,
           count(*) FILTER (WHERE status = 'open' AND NOT blocked AND due_at >= now()
                              AND (due_at AT TIME ZONE 'Asia/Riyadh')::date = v_today) AS due_today,
           count(*) FILTER (WHERE status = 'done') AS done,
           count(*) FILTER (WHERE status = 'done' AND (late_flag OR closed_at > due_at)) AS done_late,
           count(*) FILTER (WHERE status = 'done' AND due_at IS NULL AND NOT late_flag) AS done_no_deadline,
           round((percentile_cont(0.5) WITHIN GROUP (
                    ORDER BY (EXTRACT(EPOCH FROM (closed_at - start_at)) / 3600)::float8)
                  FILTER (WHERE status = 'done' AND closed_at >= start_at))::numeric, 1) AS median_hours
      FROM tasks
     GROUP BY uid
  ),
  team AS (
    SELECT count(*) FILTER (WHERE status = 'open') AS open_now,
           count(*) FILTER (WHERE status = 'open' AND plan_day <= v_today) AS open_today,
           count(*) FILTER (WHERE status = 'open' AND plan_day > v_today) AS open_later,
           count(*) FILTER (WHERE status = 'open' AND NOT blocked AND due_at < now()) AS late_now,
           count(*) FILTER (WHERE status = 'open' AND blocked) AS blocked_now,
           count(*) FILTER (WHERE status = 'open' AND NOT blocked AND due_at >= now()
                              AND (due_at AT TIME ZONE 'Asia/Riyadh')::date = v_today) AS due_today,
           count(*) FILTER (WHERE status = 'done') AS done,
           count(*) FILTER (WHERE status = 'done' AND (late_flag OR closed_at > due_at)) AS done_late,
           count(*) FILTER (WHERE status = 'done' AND due_at IS NULL AND NOT late_flag) AS done_no_deadline,
           round((percentile_cont(0.5) WITHIN GROUP (
                    ORDER BY (EXTRACT(EPOCH FROM (closed_at - start_at)) / 3600)::float8)
                  FILTER (WHERE status = 'done' AND closed_at >= start_at))::numeric, 1) AS median_hours
      FROM tasks
  ),
  stk AS (
    SELECT le.user_id AS uid, count(*) AS n
      FROM public.mos_late_events le
     WHERE le.created_at >= v_from_ts AND le.created_at < v_to_ts
     GROUP BY 1
  ),
  lv AS MATERIALIZED (
    SELECT l.user_id AS uid, l.day, l.bucket, l.weight, l.source || ':' || l.ref_id::text AS item
      FROM public.mos_work_ledger_v l
     WHERE l.day >= v_today AND l.day < v_today + 30
  ),
  led AS (
    SELECT uid, day, bucket, sum(weight) AS units FROM lv GROUP BY 1, 2, 3
  ),
  bk AS (
    SELECT uid, count(DISTINCT item) AS items, sum(weight) AS units FROM lv GROUP BY 1
  ),
  caps AS (
    SELECT x.uid, x.bucket, public.mos_user_daily_slots(x.uid, x.bucket) AS capacity
      FROM (SELECT DISTINCT uid, bucket FROM led) x
  ),
  ppl AS (
    SELECT uid FROM per UNION SELECT uid FROM stk UNION SELECT uid FROM lv
  ),
  dd AS (
    SELECT (v_today + g)::date AS day, public.mos_is_working_day((v_today + g)::date) AS working
      FROM generate_series(0, 29) g
  ),
  strip AS (
    SELECT p.uid,
           jsonb_agg(jsonb_build_object(
             'day', d.day,
             'off', NOT d.working,
             'leave', public.mos_on_leave(p.uid, d.day),
             'loads', COALESCE((
               SELECT jsonb_agg(jsonb_build_object(
                        'bucket', c.bucket,
                        'units', round(COALESCE(l.units, 0), 2),
                        'capacity', c.capacity) ORDER BY c.bucket)
                 FROM caps c
                 LEFT JOIN led l ON l.uid = c.uid AND l.bucket = c.bucket AND l.day = d.day
                WHERE c.uid = p.uid), '[]'::jsonb)
           ) ORDER BY d.day) AS days
      FROM ppl p CROSS JOIN dd d
     GROUP BY p.uid
  ),
  roles_of AS (
    SELECT p.uid,
           COALESCE(array_agg(DISTINCT substr(r.key, 5)) FILTER (WHERE r.key IS NOT NULL), '{}'::text[]) AS roles
      FROM ppl p
      JOIN public.users u ON u.id = p.uid
      LEFT JOIN LATERAL jsonb_array_elements(
             CASE WHEN jsonb_typeof(u.role_assignments) = 'array' THEN u.role_assignments ELSE '[]'::jsonb END) e ON true
      LEFT JOIN public.roles r ON r.id::text = e ->> 'role_id' AND r.key LIKE 'mos\_%' ESCAPE '\'
     GROUP BY p.uid
  )
  SELECT jsonb_build_object(
           'period', v_period,
           'from', v_from,
           'to', v_today,
           'horizon_days', 30,
           'team', (SELECT to_jsonb(team) FROM team) || jsonb_build_object(
             'strikes', COALESCE((SELECT sum(n) FROM stk), 0),
             'booked_items', (SELECT count(DISTINCT item) FROM lv),
             'booked_units', COALESCE((SELECT round(sum(weight), 1) FROM lv), 0)),
           'people', COALESCE((
             SELECT jsonb_agg(jsonb_build_object(
                      'user_id', p.uid,
                      'name_ar', u.name_ar,
                      'name_en', u.name_en,
                      'roles', to_jsonb(COALESCE(ro.roles, '{}'::text[])),
                      'open_now', COALESCE(pr.open_now, 0),
                      'open_today', COALESCE(pr.open_today, 0),
                      'open_later', COALESCE(pr.open_later, 0),
                      'late_now', COALESCE(pr.late_now, 0),
                      'blocked_now', COALESCE(pr.blocked_now, 0),
                      'due_today', COALESCE(pr.due_today, 0),
                      'done', COALESCE(pr.done, 0),
                      'done_late', COALESCE(pr.done_late, 0),
                      'done_no_deadline', COALESCE(pr.done_no_deadline, 0),
                      'median_hours', pr.median_hours,
                      'strikes', COALESCE(s.n, 0),
                      'booked_items', COALESCE(b.items, 0),
                      'booked_units', COALESCE(round(b.units, 1), 0),
                      'days', COALESCE(st.days, '[]'::jsonb))
                    ORDER BY COALESCE(u.name_ar, u.name_en, p.uid::text))
               FROM ppl p
               LEFT JOIN public.users u ON u.id = p.uid
               LEFT JOIN per pr ON pr.uid = p.uid
               LEFT JOIN stk s ON s.uid = p.uid
               LEFT JOIN bk b ON b.uid = p.uid
               LEFT JOIN strip st ON st.uid = p.uid
               LEFT JOIN roles_of ro ON ro.uid = p.uid), '[]'::jsonb))
    INTO v_out;

  RETURN v_out;
END $function$;

-- ============================================================================
-- branch-bootstrap-08.sql — views
-- Generated offline from the reviewed schema/configuration capture.
-- Apply reviewed migration files in order to the bound Alkhoyool project only.
-- ============================================================================
SET check_function_bodies = off;
SET client_min_messages = warning;
CREATE OR REPLACE VIEW public."cities_v" WITH (security_invoker=true) AS
 SELECT id,
    'd15a0001-0000-4000-8000-000000000002'::uuid AS model_id,
    (jsonb_strip_nulls(jsonb_build_object('name_ar', name_ar, 'name_en', name_en, 'display_name', display_name, 'spl_city_id', spl_city_id, 'region_lookup', region_lookup, 'region_name_ar', region_name_ar, 'region_name_en', region_name_en, 'source', source, 'source_updated_at', source_updated_at, 'has_districts', has_districts, 'is_active', is_active, 'country_code', country_code)) || COALESCE(custom_data, '{}'::jsonb)) AS data,
    created_by_user_id,
    created_at,
    updated_at,
    version
   FROM cities t;
CREATE OR REPLACE VIEW public."client_attributions_effective" WITH (security_invoker=true) AS
 SELECT id,
    client_record_id,
    campaign_id,
    execution_id,
    ad_id,
    touch_type,
    occurred_at,
    source,
    note,
    supersedes_id,
    created_by_user_id,
    created_at,
    channel
   FROM client_attributions a
  WHERE (NOT (EXISTS ( SELECT 1
           FROM client_attributions b
          WHERE (b.supersedes_id = a.id))));
CREATE OR REPLACE VIEW public."conflict_storm_now" WITH (security_invoker=true) AS
 SELECT service,
    session_id,
    tab_id,
    build_id,
    instance,
    user_id,
    record_id,
    model_id,
    reject_reason,
    sum(count) AS conflicts,
    min(first_seen_at) AS first_seen,
    max(last_seen_at) AS last_seen
   FROM conflict_telemetry_buckets
  WHERE (bucket_start >= (now() - '00:01:00'::interval))
  GROUP BY service, session_id, tab_id, build_id, instance, user_id, record_id, model_id, reject_reason
  ORDER BY (sum(count)) DESC
 LIMIT 50;
CREATE OR REPLACE VIEW public."districts_v" WITH (security_invoker=true) AS
 SELECT id,
    'd9a9db7e-b602-470c-b81b-5d6ff17048e9'::uuid AS model_id,
    (jsonb_strip_nulls(jsonb_build_object('district_id', district_id, 'name_ar', name_ar, 'name_en', name_en, 'municipality', municipality, 'center_lat', center_lat, 'center_lng', center_lng, 'boundary_geojson', boundary_geojson, 'region', region, 'precise_location', precise_location, 'city', city, 'spl_district_id', spl_district_id, 'display_name', display_name, 'city_lookup', city_lookup, 'city_id', city_id, 'city_name_ar', city_name_ar, 'city_name_en', city_name_en, 'region_lookup', region_lookup, 'region_id', region_id, 'region_name_ar', region_name_ar, 'region_name_en', region_name_en, 'centroid_lat', centroid_lat, 'centroid_lng', centroid_lng, 'source', source, 'source_updated_at', source_updated_at, 'is_active', is_active, 'legacy_status', legacy_status, 'migration_notes', migration_notes, 'country_code', country_code)) || COALESCE(custom_data, '{}'::jsonb)) AS data,
    created_by_user_id,
    created_at,
    updated_at,
    version
   FROM districts t;
CREATE OR REPLACE VIEW public."files_rights_v" WITH (security_invoker=true) AS
 SELECT f.id AS file_id,
    f.usage_rights,
    COALESCE(p.state, 'unknown'::text) AS rights_provenance,
    (p.state = ANY (ARRAY['human_approved'::text, 'human_modified'::text])) AS rights_verified,
    p.decided_by,
    p.decided_at
   FROM (files f
     LEFT JOIN LATERAL ( SELECT pr.state,
            pr.decided_by,
            pr.decided_at
           FROM file_metadata_provenance pr
          WHERE ((pr.file_id = f.id) AND (pr.field_path = 'usage_rights'::text))
          ORDER BY pr.decided_at DESC
         LIMIT 1) p ON (true));
CREATE OR REPLACE VIEW public."market_listings_summary" WITH (security_invoker=true) AS
 SELECT id,
    '8f06bc39-4bee-42e9-9fab-77023fb89ede'::uuid AS model_id,
    created_by_user_id,
    created_at,
    updated_at,
    (jsonb_strip_nulls(jsonb_build_object('external_id', external_id, 'source', source, 'title', title, 'title_ar', title_ar, 'listing_type', listing_type, 'category', category, 'property_type', property_type, 'price', price, 'price_per_m2', price_per_m2, 'area', area, 'bedrooms', bedrooms, 'bathrooms', bathrooms, 'location', location, 'latitude', latitude, 'longitude', longitude, 'is_active', is_active, 'main_image_url', main_image_url, 'advertiser_name', advertiser_name, 'image_count', image_count, 'video_count', video_count, 'advertiser_phone', advertiser_phone, 'advertiser', advertiser, 'quality_score', quality_score, 'quality_grade', quality_grade, 'emirate', emirate, 'community', community, 'building', building, 'permit_number', permit_number, 'dupe_group_id', dupe_group_id, 'dupe_role', dupe_role, 'dupe_split', dupe_split, 'reference_number', reference_number)) || COALESCE(custom_data, '{}'::jsonb)) AS data
   FROM market_listings t
  WHERE
        CASE ( SELECT wassell_view_scope_class(( SELECT auth.uid() AS uid), '8f06bc39-4bee-42e9-9fab-77023fb89ede'::uuid) AS wassell_view_scope_class)
            WHEN 'all'::text THEN true
            WHEN 'none'::text THEN false
            ELSE wassell_can_view_jsonb(( SELECT auth.uid() AS uid), '8f06bc39-4bee-42e9-9fab-77023fb89ede'::uuid, id, created_by_user_id, jsonb_build_object('source', source, 'is_active', is_active, 'created_by_user_id', created_by_user_id, 'external_id', external_id))
        END;
CREATE OR REPLACE VIEW public."market_listings_v" WITH (security_invoker=true) AS
 SELECT id,
    '8f06bc39-4bee-42e9-9fab-77023fb89ede'::uuid AS model_id,
    (jsonb_strip_nulls(((jsonb_build_object('external_id', external_id, 'source', source, 'source_url', source_url, 'title', title, 'listing_type', listing_type, 'category', category, 'property_type', property_type, 'price', price, 'description', description, 'location', try_jsonb(location), 'title_ar', title_ar, 'description_ar', description_ar, 'plot_area', plot_area, 'furnished', furnished, 'completion_status', completion_status, 'emirate', emirate, 'community', community, 'building', building, 'permit_number', permit_number, 'permit_key', permit_key, 'reference_number', reference_number, 'agency_name', agency_name, 'agent_whatsapp', agent_whatsapp, 'is_verified', is_verified, 'listed_at', listed_at, 'dupe_group_id', dupe_group_id, 'dupe_role', dupe_role, 'source_payload', source_payload, 'area_sqft', area_sqft, 'plot_area_sqft', plot_area_sqft, 'purpose', purpose, 'property_age', property_age, 'handover', handover, 'zone_name', zone_name, 'tour_url', tour_url, 'listed_by', listed_by, 'whatsapp_number', whatsapp_number, 'ded_license_number', ded_license_number, 'brn', brn, 'developer', developer) || jsonb_build_object('project_name', project_name, 'offer_type', offer_type, 'title_en', title_en, 'description_en', description_en, 'area', area, 'price_per_m2', price_per_m2, 'bedrooms', bedrooms, 'bathrooms', bathrooms, 'living_rooms', living_rooms, 'floors_count', floors_count, 'age', age, 'frontage', frontage, 'street_name', street_name, 'features', COALESCE(( SELECT jsonb_agg(market_listings__features.value ORDER BY market_listings__features.value) AS jsonb_agg
           FROM market_listings__features
          WHERE (market_listings__features.record_id = t.id)), '[]'::jsonb), 'location_url', location_url, 'latitude', latitude, 'longitude', longitude, 'main_image_url', main_image_url, 'image_urls', image_urls, 'image_count', image_count, 'video_urls', video_urls, 'video_count', video_count, 'advertiser_name', advertiser_name, 'advertiser_phone', advertiser_phone, 'advertiser', advertiser, 'advertiser_rating', advertiser_rating, 'ad_license_number', ad_license_number, 'ad_license_url', ad_license_url, 'is_active', is_active, 'first_seen', first_seen, 'last_seen', last_seen, 'sold_at', sold_at, 'scraped_at', scraped_at, 'source_last_updated_at', source_last_updated_at, 'description_char_count', description_char_count, 'description_word_count', description_word_count, 'feature_count', feature_count, 'basic_info_completed_count', basic_info_completed_count, 'basic_info_missing_keys', COALESCE(( SELECT jsonb_agg(market_listings__basic_info_missing_keys.value ORDER BY market_listings__basic_info_missing_keys.value) AS jsonb_agg
           FROM market_listings__basic_info_missing_keys
          WHERE (market_listings__basic_info_missing_keys.record_id = t.id)), '[]'::jsonb), 'views_count', views_count)) || jsonb_build_object('deed_number', deed_number, 'street_width', street_width, 'quality_score', quality_score, 'quality_grade', quality_grade, 'quality_breakdown', quality_breakdown, 'scraped_extras', scraped_extras))) || COALESCE(custom_data, '{}'::jsonb)) AS data,
    created_by_user_id,
    created_at,
    updated_at,
    version
   FROM market_listings t;
CREATE OR REPLACE VIEW public."marketing_operations_v" WITH (security_invoker=true) AS
 SELECT id,
    '1fa8c801-8886-4403-96b0-0ea1fb143612'::uuid AS model_id,
    jsonb_strip_nulls(jsonb_build_object('status', status, 'reels_count', reels_count, 'reels_type', reels_type, 'reels_platform', reels_platform, 'posts_count', posts_count, 'posts_type', posts_type, 'research_error', research_error, 'project', project, 'facts', COALESCE(( SELECT jsonb_agg((((to_jsonb(s.*) - 'id'::text) - 'record_id'::text) - 'row_index'::text) ORDER BY s.row_index) AS jsonb_agg
           FROM marketing_operations__facts s
          WHERE (s.record_id = t.id)), '[]'::jsonb), 'sources', COALESCE(( SELECT jsonb_agg((((to_jsonb(s.*) - 'id'::text) - 'record_id'::text) - 'row_index'::text) ORDER BY s.row_index) AS jsonb_agg
           FROM marketing_operations__sources s
          WHERE (s.record_id = t.id)), '[]'::jsonb), 'not_found', not_found, 'confidence', confidence, 'research_notes', research_notes)) AS data,
    created_by_user_id,
    created_at,
    updated_at,
    version
   FROM marketing_operations t;
CREATE OR REPLACE VIEW public."mkt_account_baseline_v" WITH (security_invoker=true) AS
 WITH x AS (
         SELECT p.social_account_id,
            try_numeric((p.engagement ->> 'views'::text)) AS v,
            try_numeric((p.engagement ->> 'likes'::text)) AS l
           FROM mkt_content_posts p
          WHERE ((p.social_account_id IS NOT NULL) AND (p.published_at > (now() - '365 days'::interval)))
        )
 SELECT social_account_id,
        CASE
            WHEN (count(*) FILTER (WHERE (v > (0)::numeric)) >= 10) THEN (percentile_cont((0.5)::double precision) WITHIN GROUP (ORDER BY ((v)::double precision)) FILTER (WHERE (v > (0)::numeric)))::numeric
            ELSE NULL::numeric
        END AS median_views,
        CASE
            WHEN (count(*) FILTER (WHERE (l > (0)::numeric)) >= 10) THEN (percentile_cont((0.5)::double precision) WITHIN GROUP (ORDER BY ((l)::double precision)) FILTER (WHERE (l > (0)::numeric)))::numeric
            ELSE NULL::numeric
        END AS median_likes,
    count(*) AS posts_12m
   FROM x
  GROUP BY social_account_id;
CREATE OR REPLACE VIEW public."mos_publication_v" WITH (security_invoker=true) AS
 SELECT p.id,
    p.content_id,
    p.platform,
    p.account_id,
    p.status,
    p.scheduled_at,
    p.published_at,
    p.caption,
    p.file_id,
    p.external_url,
    p.external_id,
    p.published_by_user_id,
    p.note,
    p.created_at,
    p.updated_at,
    a.label_ar AS account_label_ar,
    a.label_en AS account_label_en,
    a.handle AS account_handle,
    a.is_connected AS account_connected,
    s.captured_at AS latest_captured_at,
    s.source AS latest_source,
    s.views AS latest_views,
    s.engagement AS latest_engagement,
    s.enquiries AS latest_enquiries,
    ( SELECT count(*) AS count
           FROM mos_metric_snapshots x
          WHERE (x.publication_id = p.id)) AS snapshot_count,
    s.likes AS latest_likes,
    s.comments AS latest_comments,
    s.saves AS latest_saves,
    p.asset_id,
    p.bundle_post_id,
    p.bundle_status,
    p.bundle_error,
    p.bundle_synced_at,
    a.can_publish AS account_can_publish,
    p.asset_ids,
    p.campaign_id,
    p.planned_at,
    COALESCE(p.scheduled_at, p.planned_at) AS due_at
   FROM ((mos_publications p
     LEFT JOIN mos_platform_accounts a ON ((a.id = p.account_id)))
     LEFT JOIN LATERAL ( SELECT m.id,
            m.publication_id,
            m.captured_at,
            m.source,
            m.views,
            m.engagement,
            m.enquiries,
            m.likes,
            m.comments,
            m.saves,
            m.extra,
            m.entered_by_user_id,
            m.created_at
           FROM mos_metric_snapshots m
          WHERE (m.publication_id = p.id)
          ORDER BY m.captured_at DESC
         LIMIT 1) s ON (true));
CREATE OR REPLACE VIEW public."mos_account_pulse_v" WITH (security_invoker=true) AS
 SELECT a.id AS account_id,
    a.platform,
    a.handle,
    a.label_ar,
    a.label_en,
    a.is_connected,
    a.can_read_metrics,
    a.bundle_account_id,
    latest.captured_at AS latest_captured_at,
    latest.followers,
    latest.following,
    latest.post_count,
    latest.reach AS reach_30d,
    latest.impressions AS impressions_30d,
    latest.views AS views_30d,
    (latest.followers - d7.followers) AS followers_delta_7d,
    (latest.followers - d30.followers) AS followers_delta_30d,
    ( SELECT count(*) AS count
           FROM mos_publications p
          WHERE ((p.account_id = a.id) AND (p.status = 'published'::text) AND (p.published_at >= (now() - '7 days'::interval)))) AS posts_7d,
    ( SELECT count(*) AS count
           FROM mos_publications p
          WHERE ((p.account_id = a.id) AND (p.status = 'published'::text) AND (p.published_at >= (now() - '30 days'::interval)))) AS posts_30d,
    ( SELECT COALESCE(sum(pv.latest_engagement), (0)::bigint) AS "coalesce"
           FROM mos_publication_v pv
          WHERE ((pv.account_id = a.id) AND (pv.status = 'published'::text) AND (pv.published_at >= (now() - '30 days'::interval)))) AS engagement_30d
   FROM (((mos_platform_accounts a
     LEFT JOIN LATERAL ( SELECT s.id,
            s.account_id,
            s.captured_at,
            s.captured_on,
            s.source,
            s.followers,
            s.following,
            s.post_count,
            s.impressions,
            s.reach,
            s.views,
            s.likes,
            s.comments,
            s.extra,
            s.entered_by_user_id,
            s.created_at
           FROM mos_account_metric_snapshots s
          WHERE (s.account_id = a.id)
          ORDER BY s.captured_at DESC
         LIMIT 1) latest ON (true))
     LEFT JOIN LATERAL ( SELECT s.followers
           FROM mos_account_metric_snapshots s
          WHERE ((s.account_id = a.id) AND (s.captured_on <= (CURRENT_DATE - 7)))
          ORDER BY s.captured_on DESC
         LIMIT 1) d7 ON (true))
     LEFT JOIN LATERAL ( SELECT s.followers
           FROM mos_account_metric_snapshots s
          WHERE ((s.account_id = a.id) AND (s.captured_on <= (CURRENT_DATE - 30)))
          ORDER BY s.captured_on DESC
         LIMIT 1) d30 ON (true))
  WHERE (a.archived_at IS NULL);
CREATE OR REPLACE VIEW public."mos_campaign_v" WITH (security_invoker=true) AS
 SELECT c.id,
    c.ref,
    c.name,
    c.project_id,
    c.objective,
    c.status,
    c.starts_on,
    c.ends_on,
    c.budget_total,
    c.note,
    c.created_by_user_id,
    c.created_at,
    c.updated_at,
    c.archived_at,
    c.kind,
    c.goal,
    c.owner_role,
    c.success_metric,
    c.success_threshold,
    COALESCE(e.exec_count, (0)::bigint) AS execution_count,
    e.total_spend,
    e.total_leads,
    e.total_qualified,
    e.total_impressions,
    e.total_clicks,
    COALESCE(ct.content_count, (0)::bigint) AS content_count,
    c.project_ids
   FROM ((mos_campaigns c
     LEFT JOIN LATERAL ( SELECT count(*) AS exec_count,
            sum(x.spend) AS total_spend,
            sum(x.leads) AS total_leads,
            sum(x.qualified) AS total_qualified,
            sum(x.impressions) AS total_impressions,
            sum(x.clicks) AS total_clicks
           FROM mos_campaign_executions x
          WHERE (x.campaign_id = c.id)) e ON (true))
     LEFT JOIN LATERAL ( SELECT count(*) AS content_count
           FROM mos_content m
          WHERE (m.campaign_id = c.id)) ct ON (true));
CREATE OR REPLACE VIEW public."mos_content_performance_v" WITH (security_invoker=true) AS
 SELECT p.content_id,
    count(*) AS publications,
    COALESCE(sum(ls.views), (0)::bigint) AS views,
    COALESCE(sum(ls.engagement), (0)::bigint) AS engagement,
    COALESCE(sum(try_numeric((ls.extra ->> 'likes'::text))), (0)::numeric) AS likes,
    COALESCE(sum(try_numeric((ls.extra ->> 'comments'::text))), (0)::numeric) AS comments,
    COALESCE(sum(try_numeric((ls.extra ->> 'saves'::text))), (0)::numeric) AS saves,
    COALESCE(sum(ls.enquiries), (0)::bigint) AS enquiries,
    max(ls.captured_at) AS last_captured_at
   FROM (mos_publications p
     LEFT JOIN LATERAL ( SELECT s.views,
            s.engagement,
            s.enquiries,
            s.extra,
            s.captured_at
           FROM mos_metric_snapshots s
          WHERE (s.publication_id = p.id)
          ORDER BY s.captured_at DESC
         LIMIT 1) ls ON (true))
  GROUP BY p.content_id;
CREATE OR REPLACE VIEW public."mos_content_v" WITH (security_invoker=true) AS
 SELECT c.id,
    c.ref,
    c.content_type_id,
    c.workflow_id,
    c.title,
    c.project_id,
    c.campaign_id,
        CASE
            WHEN ((EXISTS ( SELECT 1
               FROM mos_execution_ads ea
              WHERE ((ea.content_id = c.id) AND (ea.archived_at IS NULL)))) AND ((EXISTS ( SELECT 1
               FROM mos_publications pp
              WHERE (pp.content_id = c.id))) OR (COALESCE(array_length(c.organic_platforms, 1), 0) > 0))) THEN 'both'::text
            WHEN (EXISTS ( SELECT 1
               FROM mos_execution_ads ea
              WHERE ((ea.content_id = c.id) AND (ea.archived_at IS NULL)))) THEN 'paid'::text
            WHEN ((EXISTS ( SELECT 1
               FROM mos_publications pp
              WHERE (pp.content_id = c.id))) OR (COALESCE(array_length(c.organic_platforms, 1), 0) > 0)) THEN 'organic'::text
            ELSE c.purpose
        END AS purpose,
    c.language,
    c.goal,
    c.audience,
    c.angle,
    c.cta,
    c.target_publish_at,
    c.due_at,
    c.data,
    c.created_by_user_id,
    c.created_at,
    c.updated_at,
    c.archived_at,
    c.workflow_version_id,
    ct.key AS content_type_key,
    ct.label_ar AS content_type_label_ar,
    ct.label_en AS content_type_label_en,
    t.id AS open_task_id,
    t.role_key AS owner_role,
    t.assignee_user_id AS current_assignee_user_id,
    t.due_at AS current_task_due_at,
    t.round AS current_round,
    t.step_key AS current_step_key,
    (s.elem ->> 'label_ar'::text) AS current_step_label_ar,
    (s.elem ->> 'label_en'::text) AS current_step_label_en,
    s."position" AS current_step_position,
        CASE
            WHEN (c.rejected_at IS NOT NULL) THEN 'rejected'::text
            WHEN (c.on_hold_at IS NOT NULL) THEN 'on_hold'::text
            WHEN (s.elem IS NOT NULL) THEN t.step_key
            WHEN (t.id IS NOT NULL) THEN 'unassigned'::text
            WHEN (tc.total_tasks > 0) THEN 'done'::text
            WHEN ((cp.content_id IS NOT NULL) AND (cp.status = 'planned'::text)) THEN 'planned'::text
            ELSE 'draft'::text
        END AS status_key,
    c.project_ids,
    c.approval_asset_id,
    c.organic_platforms,
    cp.status AS plan_status,
    cp.plan_id,
    cp.required_ready_at,
    cp.need_at,
    cp.production_start,
    cp.priority AS plan_priority,
    NULLIF(btrim(COALESCE((c.data ->> 'caption'::text), ''::text)), ''::text) AS caption,
    ((NULLIF((c.data ->> 'caption'::text), ''::text) IS NOT NULL) AND ((c.data ->> 'caption_confirmed_text'::text) = (c.data ->> 'caption'::text))) AS caption_confirmed,
    c.on_hold_at,
    c.rejected_at,
    c.row_id,
    c.row_order,
    t.subject_table AS open_task_subject_table,
    t.waiting_since AS current_task_waiting_since,
    t.waiting_reason AS current_task_waiting_reason,
    t.scheduled_start AS current_task_scheduled_start,
    t.scheduled_end AS current_task_scheduled_end
   FROM ((((((mos_content c
     JOIN mos_content_types ct ON ((ct.id = c.content_type_id)))
     LEFT JOIN LATERAL ( SELECT tt.id,
            tt.subject_table,
            tt.subject_id,
            tt.workflow_version_id,
            tt.step_key,
            tt.role_key,
            tt.assignee_user_id,
            tt.status,
            tt.result,
            tt.note,
            tt.revision_targets,
            tt.round,
            tt.opened_at,
            tt.due_at,
            tt.closed_at,
            tt.closed_by_user_id,
            tt.created_at,
            tt.updated_at,
            tt.bucket,
            tt.blocked,
            tt.blocked_reason,
            tt.blocked_by,
            tt.blocked_at,
            tt.late_flag,
            tt.scheduled_start,
            tt.scheduled_end,
            tt.effort_days,
            tt.progress_days,
            tt.reservation_id,
            tt.waiting_since,
            tt.waiting_reason
           FROM workflow_role_tasks tt
          WHERE ((tt.status = 'open'::text) AND (((tt.subject_table = 'mos_content'::text) AND (tt.subject_id = c.id)) OR ((tt.subject_table = 'mos_content_rows'::text) AND (c.row_id IS NOT NULL) AND (tt.subject_id = c.row_id))))
          ORDER BY (tt.subject_table = 'mos_content'::text) DESC, tt.opened_at
         LIMIT 1) t ON (true))
     LEFT JOIN workflow_versions v ON ((v.id = COALESCE(t.workflow_version_id, c.workflow_version_id))))
     LEFT JOIN mos_content_plan cp ON ((cp.content_id = c.id)))
     LEFT JOIN LATERAL ( SELECT e.elem,
            (e.ord)::integer AS "position"
           FROM jsonb_array_elements(((v.definition -> 'metadata'::text) -> 'steps'::text)) WITH ORDINALITY e(elem, ord)
          WHERE ((e.elem ->> 'key'::text) = t.step_key)) s ON (true))
     LEFT JOIN LATERAL ( SELECT count(*) AS total_tasks
           FROM workflow_role_tasks tt
          WHERE (((tt.subject_table = 'mos_content'::text) AND (tt.subject_id = c.id)) OR ((tt.subject_table = 'mos_content_rows'::text) AND (c.row_id IS NOT NULL) AND (tt.subject_id = c.row_id)))) tc ON (true));
CREATE OR REPLACE VIEW public."mos_creative_perf_v" WITH (security_invoker=true) AS
 SELECT a.id AS ad_row_id,
    a.execution_id,
    a.content_id,
    a.slot_id,
    a.status AS ad_status,
    a.activated_at,
    a.retired_at,
    w7.spend AS spend_7d,
    w7.impressions AS impressions_7d,
    w7.clicks AS clicks_7d,
    w7.leads AS leads_7d,
    w7.reach AS reach_7d,
    w7.frequency AS frequency_7d,
        CASE
            WHEN (w7.leads > (0)::numeric) THEN (w7.spend / w7.leads)
            ELSE NULL::numeric
        END AS cpl_7d,
        CASE
            WHEN (w7.impressions > (0)::numeric) THEN ((w7.clicks / w7.impressions) * (100)::numeric)
            ELSE NULL::numeric
        END AS ctr_7d,
        CASE
            WHEN (w7.impressions > (0)::numeric) THEN ((w7.spend / w7.impressions) * (1000)::numeric)
            ELSE NULL::numeric
        END AS cpm_7d,
    lt.spend AS spend_lifetime,
    lt.impressions AS impressions_lifetime,
    lt.clicks AS clicks_lifetime,
    lt.leads AS leads_lifetime,
    lt.reach AS reach_lifetime,
    lt.frequency AS frequency_lifetime,
        CASE
            WHEN (lt.leads > (0)::numeric) THEN (lt.spend / lt.leads)
            ELSE NULL::numeric
        END AS cpl_lifetime,
        CASE
            WHEN (lt.impressions > (0)::numeric) THEN ((lt.clicks / lt.impressions) * (100)::numeric)
            ELSE NULL::numeric
        END AS ctr_lifetime,
        CASE
            WHEN (lt.impressions > (0)::numeric) THEN ((lt.spend / lt.impressions) * (1000)::numeric)
            ELSE NULL::numeric
        END AS cpm_lifetime,
    lt.first_day,
    lt.last_day
   FROM ((mos_execution_ads a
     LEFT JOIN LATERAL ( SELECT COALESCE(sum(m.spend), (0)::numeric) AS spend,
            COALESCE(sum(m.impressions), (0)::numeric) AS impressions,
            COALESCE(sum(m.clicks), (0)::numeric) AS clicks,
            COALESCE(sum(m.leads), (0)::numeric) AS leads,
            COALESCE(sum(m.reach), (0)::numeric) AS reach,
            COALESCE(max(m.frequency), (0)::numeric) AS frequency
           FROM mos_ad_metrics_daily m
          WHERE ((m.ad_row_id = a.id) AND (m.day > (mos_perf_today() - 7)))) w7 ON (true))
     LEFT JOIN LATERAL ( SELECT COALESCE(sum(m.spend), (0)::numeric) AS spend,
            COALESCE(sum(m.impressions), (0)::numeric) AS impressions,
            COALESCE(sum(m.clicks), (0)::numeric) AS clicks,
            COALESCE(sum(m.leads), (0)::numeric) AS leads,
            COALESCE(sum(m.reach), (0)::numeric) AS reach,
            COALESCE(max(m.frequency), (0)::numeric) AS frequency,
            min(m.day) AS first_day,
            max(m.day) AS last_day
           FROM mos_ad_metrics_daily m
          WHERE (m.ad_row_id = a.id)) lt ON (true))
  WHERE (a.archived_at IS NULL);
CREATE OR REPLACE VIEW public."mos_publish_batch_v" WITH (security_invoker=true) AS
 SELECT b.id,
    b.plan_id,
    b.campaign_id,
    b.execution_id,
    b.platform,
    b.day,
    b.sequence,
    b.batch_key,
    b.status,
    COALESCE(x.items, (0)::bigint) AS items,
    COALESCE(x.ready, (0)::bigint) AS ready_items,
    COALESCE(x.at_risk, (0)::bigint) AS at_risk_items,
    COALESCE(x.late, (0)::bigint) AS late_items,
    COALESCE(x.published, (0)::bigint) AS published_items,
        CASE
            WHEN (COALESCE(x.items, (0)::bigint) = 0) THEN b.status
            WHEN (COALESCE(x.published, (0)::bigint) = x.items) THEN 'done'::text
            WHEN (COALESCE(x.late, (0)::bigint) > 0) THEN 'late'::text
            WHEN (COALESCE(x.at_risk, (0)::bigint) > 0) THEN 'at_risk'::text
            WHEN ((b.day < mos_perf_today()) AND (COALESCE(x.published, (0)::bigint) < x.items)) THEN 'late'::text
            ELSE 'on_track'::text
        END AS risk,
    b.created_at,
    b.updated_at
   FROM (mos_publish_batches b
     LEFT JOIN LATERAL ( SELECT count(DISTINCT p.content_id) AS items,
            count(DISTINCT p.content_id) FILTER (WHERE (cp.status = ANY (ARRAY['ready'::text, 'published'::text]))) AS ready,
            count(DISTINCT p.content_id) FILTER (WHERE (cp.status = 'at_risk'::text)) AS at_risk,
            count(DISTINCT p.content_id) FILTER (WHERE (cp.status = 'late'::text)) AS late,
            count(DISTINCT p.content_id) FILTER (WHERE (p.status = 'published'::text)) AS published
           FROM (mos_publications p
             LEFT JOIN mos_content_plan cp ON ((cp.content_id = p.content_id)))
          WHERE (p.batch_id = b.id)) x ON (true));
CREATE OR REPLACE VIEW public."mos_release_v" WITH (security_invoker=true) AS
 SELECT p.id AS release_id,
    'organic'::text AS kind,
    p.content_id,
    c.ref AS content_ref,
    c.title AS content_title,
    c.project_id,
    p.campaign_id,
    p.execution_id,
    p.batch_id,
    p.platform,
    p.account_id,
    a.handle AS account_handle,
    a.is_connected AS account_connected,
    a.can_publish AS account_can_publish,
    COALESCE(p.scheduled_at, p.planned_at) AS due_at,
    p.scheduled_timezone,
    p.status,
    p.published_at,
    p.external_url,
    p.bundle_post_id,
    p.bundle_status,
    p.bundle_error,
    COALESCE(NULLIF(p.caption, ''::text), (c.data ->> 'caption'::text)) AS caption,
    COALESCE(NULLIF(p.asset_ids, '{}'::uuid[]),
        CASE
            WHEN (p.asset_id IS NULL) THEN '{}'::uuid[]
            ELSE ARRAY[p.asset_id]
        END) AS asset_ids,
    p.file_id,
    mos_platform_automatable(p.platform) AS automatable,
    ( SELECT t.id
           FROM mos_manual_tasks t
          WHERE ((t.kind = 'publish'::text) AND (t.ref_id = p.id) AND (t.status = 'open'::text))
         LIMIT 1) AS open_task_id
   FROM ((mos_publications p
     JOIN mos_content c ON ((c.id = p.content_id)))
     LEFT JOIN mos_platform_accounts a ON ((a.id = p.account_id)));
CREATE OR REPLACE VIEW public."mos_work_ledger_v" WITH (security_invoker=true) AS
 SELECT t.assignee_user_id AS user_id,
    s.day,
    mos_ledger_bucket(t.workflow_version_id, t.step_key, COALESCE(t.bucket, mos_subject_bucket(t.subject_table, t.subject_id))) AS bucket,
    s.weight,
    'task'::text AS source,
    t.id AS ref_id
   FROM (workflow_role_tasks t
     CROSS JOIN LATERAL mos_spread_effort(GREATEST(COALESCE(t.scheduled_start, mos_perf_today()), mos_perf_today()), GREATEST((COALESCE(t.effort_days, mos_step_effort_days(mos_workflow_key_of(t.subject_id), t.step_key, mos_ledger_bucket(t.workflow_version_id, t.step_key, COALESCE(t.bucket, mos_perf_bucket_of(t.subject_id))))) - COALESCE(t.progress_days, (0)::numeric)), 0.5)) s(day, weight))
  WHERE ((t.status = 'open'::text) AND (t.subject_table = 'mos_content'::text) AND (t.assignee_user_id IS NOT NULL))
UNION ALL
 SELECT t.assignee_user_id AS user_id,
    s.day,
    mos_ledger_bucket(t.workflow_version_id, t.step_key, COALESCE(t.bucket, mos_subject_bucket(t.subject_table, t.subject_id))) AS bucket,
    s.weight,
    'task'::text AS source,
    t.id AS ref_id
   FROM (workflow_role_tasks t
     CROSS JOIN LATERAL mos_spread_effort_same_day(GREATEST(COALESCE(t.scheduled_start, mos_perf_today()), mos_perf_today()), GREATEST((COALESCE(t.effort_days, ((GREATEST(( SELECT count(*) AS count
           FROM mos_content c
          WHERE (c.row_id = t.subject_id)), (1)::bigint))::numeric * mos_step_effort_days(mos_subject_workflow_key(t.subject_table, t.subject_id), t.step_key, mos_ledger_bucket(t.workflow_version_id, t.step_key, COALESCE(t.bucket, mos_subject_bucket(t.subject_table, t.subject_id)))))) - COALESCE(t.progress_days, (0)::numeric)), 0.5)) s(day, weight))
  WHERE ((t.status = 'open'::text) AND (t.subject_table = 'mos_content_rows'::text) AND (t.assignee_user_id IS NOT NULL))
UNION ALL
 SELECT r.assignee_user_id AS user_id,
    s.day,
    r.bucket,
    s.weight,
    'reservation'::text AS source,
    r.id AS ref_id
   FROM (mos_task_reservations r
     CROSS JOIN LATERAL mos_spread_effort_mode(GREATEST(r.planned_start, mos_perf_today()), r.weight, (r.row_id IS NOT NULL)) s(day, weight))
  WHERE ((r.status = ANY (ARRAY['reserved'::text, 'bound'::text])) AND (r.planned_end >= mos_perf_today()) AND (r.assignee_user_id IS NOT NULL))
UNION ALL
 SELECT r.assignee_user_id AS user_id,
    s.day,
    r.bucket,
    s.weight,
    'reservation'::text AS source,
    r.id AS ref_id
   FROM (mos_task_reservations r
     CROSS JOIN LATERAL mos_spread_effort_mode(mos_perf_today(), r.weight, (r.row_id IS NOT NULL)) s(day, weight))
  WHERE (((r.status = 'stale'::text) OR ((r.status = ANY (ARRAY['reserved'::text, 'bound'::text])) AND (r.planned_end < mos_perf_today()))) AND (r.assignee_user_id IS NOT NULL))
UNION ALL
 SELECT m.assignee_user_id AS user_id,
    GREATEST(COALESCE(((m.due_at AT TIME ZONE 'Asia/Riyadh'::text))::date, mos_perf_today()), mos_perf_today()) AS day,
    mos_manual_task_bucket(m.assignee_user_id) AS bucket,
    COALESCE(((mos_planning_cfg() ->> 'manual_task_weight'::text))::numeric, 0.5) AS weight,
    'manual'::text AS source,
    m.id AS ref_id
   FROM mos_manual_tasks m
  WHERE ((m.status = 'open'::text) AND (m.assignee_user_id IS NOT NULL) AND (m.kind IS DISTINCT FROM 'publish'::text));
CREATE OR REPLACE VIEW public."regions_v" WITH (security_invoker=true) AS
 SELECT id,
    'd15a0001-0000-4000-8000-000000000001'::uuid AS model_id,
    (jsonb_strip_nulls(jsonb_build_object('name_ar', name_ar, 'name_en', name_en, 'spl_region_id', spl_region_id, 'country_code', country_code, 'source', source, 'source_updated_at', source_updated_at, 'is_active', is_active, 'country_lookup', country_lookup)) || COALESCE(custom_data, '{}'::jsonb)) AS data,
    created_by_user_id,
    created_at,
    updated_at,
    version
   FROM regions t;
CREATE OR REPLACE VIEW public."unified_records" WITH (security_invoker=true) AS
 SELECT records.id,
    records.model_id,
    records.data,
    records.created_by_user_id,
    records.created_at,
    records.updated_at,
    records.version
   FROM records
UNION ALL
 SELECT cities_v.id,
    cities_v.model_id,
    cities_v.data,
    cities_v.created_by_user_id,
    cities_v.created_at,
    cities_v.updated_at,
    cities_v.version
   FROM cities_v
UNION ALL
 SELECT districts_v.id,
    districts_v.model_id,
    districts_v.data,
    districts_v.created_by_user_id,
    districts_v.created_at,
    districts_v.updated_at,
    districts_v.version
   FROM districts_v
UNION ALL
 SELECT market_listings_v.id,
    market_listings_v.model_id,
    market_listings_v.data,
    market_listings_v.created_by_user_id,
    market_listings_v.created_at,
    market_listings_v.updated_at,
    market_listings_v.version
   FROM market_listings_v
UNION ALL
 SELECT regions_v.id,
    regions_v.model_id,
    regions_v.data,
    regions_v.created_by_user_id,
    regions_v.created_at,
    regions_v.updated_at,
    regions_v.version
   FROM regions_v;
CREATE OR REPLACE VIEW public."v_advertisers" WITH (security_invoker=true) AS
 SELECT id,
    created_at,
    updated_at,
    model_id,
    (data ->> 'name'::text) AS name,
    (data ->> 'phone'::text) AS phone,
    (data ->> 'agent_name'::text) AS agent_name,
    (data ->> 'broker_type'::text) AS broker_type,
    (data ->> 'fal_license'::text) AS fal_license,
    (data ->> 'unified_number'::text) AS unified_number,
    (data ->> 'source'::text) AS source,
    try_timestamptz((data ->> 'first_seen'::text)) AS first_seen,
    try_timestamptz((data ->> 'last_seen'::text)) AS last_seen,
    (data -> 'notes'::text) AS notes
   FROM records
  WHERE (model_id = 'a1b2c3d4-e5f6-4a7b-8c9d-000000000001'::uuid);
CREATE OR REPLACE VIEW public."v_ai_account_balances" WITH (security_invoker=true) AS
 WITH credits AS (
         SELECT ai_credit_entries.account_id,
            sum(ai_credit_entries.amount_usd) AS credited_usd,
            min(ai_credit_entries.effective_at) AS tracking_since,
            max(ai_credit_entries.effective_at) FILTER (WHERE (ai_credit_entries.kind <> 'adjustment'::text)) AS last_topup_at,
            count(*) AS entry_count
           FROM ai_credit_entries
          GROUP BY ai_credit_entries.account_id
        ), spend AS (
         SELECT a_1.id AS account_id,
            COALESCE(sum(u.cost_usd) FILTER (WHERE u.cost_known), (0)::numeric) AS spent_usd,
            count(u.id) FILTER (WHERE (NOT u.cost_known)) AS unpriced_calls,
            count(u.id) AS total_calls
           FROM ((ai_provider_accounts a_1
             LEFT JOIN credits c_1 ON ((c_1.account_id = a_1.id)))
             LEFT JOIN ai_usage u ON (((u.provider = a_1.provider) AND (c_1.tracking_since IS NOT NULL) AND (u.created_at >= c_1.tracking_since))))
          GROUP BY a_1.id
        )
 SELECT a.id,
    a.provider,
    a.label,
    a.currency,
    a.is_active,
    a.low_balance_threshold,
    a.notes,
    COALESCE(c.credited_usd, (0)::numeric) AS credited_usd,
    c.tracking_since,
    c.last_topup_at,
    COALESCE(c.entry_count, (0)::bigint) AS entry_count,
    COALESCE(s.spent_usd, (0)::numeric) AS spent_usd,
    (COALESCE(c.credited_usd, (0)::numeric) - COALESCE(s.spent_usd, (0)::numeric)) AS remaining_usd,
        CASE
            WHEN (COALESCE(c.credited_usd, (0)::numeric) > (0)::numeric) THEN round((((100)::numeric * COALESCE(s.spent_usd, (0)::numeric)) / c.credited_usd), 1)
            ELSE NULL::numeric
        END AS pct_used,
    COALESCE(s.unpriced_calls, (0)::bigint) AS unpriced_calls,
    COALESCE(s.total_calls, (0)::bigint) AS total_calls,
    (COALESCE(s.unpriced_calls, (0)::bigint) > 0) AS remaining_is_upper_bound,
    ((a.low_balance_threshold IS NOT NULL) AND ((COALESCE(c.credited_usd, (0)::numeric) - COALESCE(s.spent_usd, (0)::numeric)) <= a.low_balance_threshold)) AS is_low
   FROM ((ai_provider_accounts a
     LEFT JOIN credits c ON ((c.account_id = a.id)))
     LEFT JOIN spend s ON ((s.account_id = a.id)));
CREATE OR REPLACE VIEW public."v_ai_account_runway" WITH (security_invoker=true) AS
 WITH burn AS (
         SELECT a.id AS account_id,
            COALESCE(sum(u.cost_usd) FILTER (WHERE u.cost_known), (0)::numeric) AS spent_30d,
            count(u.id) FILTER (WHERE (NOT u.cost_known)) AS unpriced_30d
           FROM (ai_provider_accounts a
             LEFT JOIN ai_usage u ON (((u.provider = a.provider) AND (u.created_at >= (now() - '30 days'::interval)))))
          GROUP BY a.id
        )
 SELECT b.account_id,
    bal.provider,
    bal.label,
    b.spent_30d,
    b.unpriced_30d,
    round((b.spent_30d / 30.0), 4) AS avg_daily_usd,
    bal.remaining_usd,
        CASE
            WHEN ((b.spent_30d > (0)::numeric) AND (bal.remaining_usd > (0)::numeric)) THEN floor((bal.remaining_usd / (b.spent_30d / 30.0)))
            ELSE NULL::numeric
        END AS days_remaining
   FROM (burn b
     JOIN v_ai_account_balances bal ON ((bal.id = b.account_id)));
CREATE OR REPLACE VIEW public."v_ai_balance_reconciliation" WITH (security_invoker=true) AS
 WITH latest_ok AS (
         SELECT DISTINCT ON (ai_provider_balance_probes.provider) ai_provider_balance_probes.provider,
            ai_provider_balance_probes.checked_at,
            ai_provider_balance_probes.balance_usd,
            ai_provider_balance_probes.source
           FROM ai_provider_balance_probes
          WHERE (ai_provider_balance_probes.status = 'ok'::text)
          ORDER BY ai_provider_balance_probes.provider, ai_provider_balance_probes.checked_at DESC
        ), latest_any AS (
         SELECT DISTINCT ON (ai_provider_balance_probes.provider) ai_provider_balance_probes.provider,
            ai_provider_balance_probes.checked_at,
            ai_provider_balance_probes.status,
            ai_provider_balance_probes.error,
            ai_provider_balance_probes.source
           FROM ai_provider_balance_probes
          ORDER BY ai_provider_balance_probes.provider, ai_provider_balance_probes.checked_at DESC
        ), steps AS (
         SELECT ai_provider_balance_probes.provider,
            ai_provider_balance_probes.checked_at,
            ai_provider_balance_probes.balance_usd,
            lag(ai_provider_balance_probes.balance_usd) OVER w AS prev_balance,
            lag(ai_provider_balance_probes.checked_at) OVER w AS prev_at
           FROM ai_provider_balance_probes
          WHERE (ai_provider_balance_probes.status = 'ok'::text)
          WINDOW w AS (PARTITION BY ai_provider_balance_probes.provider ORDER BY ai_provider_balance_probes.checked_at)
        ), window_24h AS (
         SELECT s.provider,
            a_1.billing_mode,
            sum(
                CASE
                    WHEN (a_1.billing_mode = 'postpaid'::text) THEN
                    CASE
                        WHEN (s.balance_usd >= s.prev_balance) THEN (s.balance_usd - s.prev_balance)
                        ELSE s.balance_usd
                    END
                    ELSE GREATEST((s.prev_balance - s.balance_usd), (0)::numeric)
                END) AS vendor_spent,
            sum(
                CASE
                    WHEN (a_1.billing_mode = 'prepaid'::text) THEN GREATEST((s.balance_usd - s.prev_balance), (0)::numeric)
                    ELSE (0)::numeric
                END) AS topups,
            min(s.prev_at) AS window_from,
            max(s.checked_at) AS window_to
           FROM (steps s
             JOIN ai_provider_accounts a_1 ON (((a_1.provider = s.provider) AND a_1.is_active)))
          WHERE ((s.prev_balance IS NOT NULL) AND (s.checked_at > (now() - '24:00:00'::interval)))
          GROUP BY s.provider, a_1.billing_mode
        ), metered_24h AS (
         SELECT w_1.provider,
            COALESCE(sum(u.cost_usd) FILTER (WHERE u.cost_known), (0)::numeric) AS metered,
            count(*) FILTER (WHERE (NOT u.cost_known)) AS unpriced_calls
           FROM (window_24h w_1
             LEFT JOIN ai_usage u ON (((u.provider = w_1.provider) AND (u.created_at > w_1.window_from) AND (u.created_at <= w_1.window_to))))
          GROUP BY w_1.provider
        )
 SELECT a.provider,
    a.label,
    a.billing_mode,
    a.low_balance_threshold,
    a.spend_alert_threshold,
    o.balance_usd AS vendor_value_usd,
    o.checked_at AS vendor_value_at,
    o.source AS vendor_value_source,
    l.checked_at AS probe_checked_at,
    l.status AS probe_status,
    l.source AS probe_source,
    l.error AS probe_error,
    round(w.vendor_spent, 4) AS vendor_spent_24h,
    round(m.metered, 4) AS metered_24h,
    round(w.topups, 4) AS topups_24h,
    round((w.vendor_spent - m.metered), 4) AS unmetered_24h,
    COALESCE(m.unpriced_calls, (0)::bigint) AS unpriced_calls_24h,
    w.window_from,
    w.window_to,
        CASE
            WHEN (a.billing_mode = 'prepaid'::text) THEN ((o.balance_usd IS NOT NULL) AND (a.low_balance_threshold IS NOT NULL) AND (o.balance_usd < a.low_balance_threshold))
            ELSE ((o.balance_usd IS NOT NULL) AND (a.spend_alert_threshold IS NOT NULL) AND (o.balance_usd > a.spend_alert_threshold))
        END AS needs_alert,
        CASE
            WHEN ((o.balance_usd IS NULL) AND (l.status = 'unsupported'::text)) THEN 'unsupported'::text
            WHEN (o.balance_usd IS NULL) THEN 'no_reading'::text
            WHEN (o.checked_at < (now() - '24:00:00'::interval)) THEN 'stale'::text
            WHEN ((a.billing_mode = 'prepaid'::text) AND (a.low_balance_threshold IS NOT NULL) AND (o.balance_usd < a.low_balance_threshold)) THEN 'LOW_BALANCE'::text
            WHEN ((a.billing_mode = 'postpaid'::text) AND (a.spend_alert_threshold IS NOT NULL) AND (o.balance_usd > a.spend_alert_threshold)) THEN 'OVER_BUDGET'::text
            WHEN ((w.vendor_spent IS NOT NULL) AND ((w.vendor_spent - m.metered) > GREATEST(0.50, (0.20 * m.metered)))) THEN 'UNMETERED_SPEND'::text
            ELSE 'ok'::text
        END AS verdict
   FROM ((((ai_provider_accounts a
     LEFT JOIN latest_ok o ON ((o.provider = a.provider)))
     LEFT JOIN latest_any l ON ((l.provider = a.provider)))
     LEFT JOIN window_24h w ON ((w.provider = a.provider)))
     LEFT JOIN metered_24h m ON ((m.provider = a.provider)))
  WHERE a.is_active;
CREATE OR REPLACE VIEW public."v_ai_chats" WITH (security_invoker=true) AS
 SELECT id,
    created_at,
    updated_at,
    model_id,
    (data ->> 'title'::text) AS title,
    (data ->> 'status'::text) AS status,
    try_numeric((data ->> 'message_count'::text)) AS message_count,
    try_timestamptz((data ->> 'last_message_at'::text)) AS last_message_at,
    (data ->> 'linked_client_id'::text) AS linked_client_id
   FROM records
  WHERE (model_id = 'ca95e4eb-da23-47fa-9f77-3149ba5fa37c'::uuid);
CREATE OR REPLACE VIEW public."v_ai_cost_reconciliation" WITH (security_invoker=true) AS
 WITH ours AS (
         SELECT ai_usage.provider,
            (ai_usage.created_at)::date AS day,
            round(sum(ai_usage.cost_usd) FILTER (WHERE ai_usage.cost_known), 6) AS ours_usd,
            count(*) AS ours_calls,
            count(*) FILTER (WHERE (NOT ai_usage.cost_known)) AS ours_unpriced_calls
           FROM ai_usage
          GROUP BY ai_usage.provider, ((ai_usage.created_at)::date)
        ), vendor AS (
         SELECT ai_vendor_cost.provider,
            ai_vendor_cost.day,
            round(sum(ai_vendor_cost.amount_usd), 6) AS vendor_usd,
            max(ai_vendor_cost.fetched_at) AS vendor_fetched_at
           FROM ai_vendor_cost
          GROUP BY ai_vendor_cost.provider, ai_vendor_cost.day
        )
 SELECT COALESCE(o.provider, v.provider) AS provider,
    COALESCE(o.day, v.day) AS day,
    o.ours_usd,
    o.ours_calls,
    o.ours_unpriced_calls,
    v.vendor_usd,
    v.vendor_fetched_at,
    round((COALESCE(v.vendor_usd, (0)::numeric) - COALESCE(o.ours_usd, (0)::numeric)), 6) AS delta_usd,
        CASE
            WHEN ((o.ours_usd IS NULL) OR (v.vendor_usd IS NULL)) THEN NULL::numeric
            WHEN (o.ours_usd = (0)::numeric) THEN NULL::numeric
            ELSE round((((100)::numeric * (v.vendor_usd - o.ours_usd)) / o.ours_usd), 1)
        END AS delta_pct,
        CASE
            WHEN ((o.provider IS NOT NULL) AND (v.provider IS NOT NULL)) THEN 'both'::text
            WHEN (o.provider IS NOT NULL) THEN 'ours_only'::text
            ELSE 'vendor_only'::text
        END AS coverage
   FROM (ours o
     FULL JOIN vendor v ON (((v.provider = o.provider) AND (v.day = o.day))));
CREATE OR REPLACE VIEW public."v_ai_usage_daily" WITH (security_invoker=true) AS
 SELECT (date_trunc('day'::text, created_at))::date AS day,
    area,
    call_site,
    provider,
    model,
    count(*) AS calls,
    count(*) FILTER (WHERE (status = 'error'::text)) AS errors,
    count(*) FILTER (WHERE is_fallback) AS fallback_calls,
    sum(input_tokens) AS input_tokens,
    sum(output_tokens) AS output_tokens,
    sum(cache_read_tokens) AS cache_read_tokens,
    sum(cache_write_tokens) AS cache_write_tokens,
    sum(units) AS units,
    count(*) FILTER (WHERE (NOT cost_known)) AS unpriced_calls,
    round(sum(cost_usd) FILTER (WHERE cost_known), 6) AS cost_usd,
    round(avg(latency_ms), 0) AS avg_latency_ms
   FROM ai_usage
  GROUP BY ((date_trunc('day'::text, created_at))::date), area, call_site, provider, model;
CREATE OR REPLACE VIEW public."v_ai_usage_unpriced" WITH (security_invoker=true) AS
 SELECT provider,
    model,
    count(*) AS calls,
    sum(input_tokens) AS input_tokens,
    sum(output_tokens) AS output_tokens,
    sum(units) AS units,
    max(unit_kind) AS unit_kind,
    min(created_at) AS first_seen,
    max(created_at) AS last_seen
   FROM ai_usage
  WHERE (cost_known = false)
  GROUP BY provider, model
  ORDER BY (count(*)) DESC;
CREATE OR REPLACE VIEW public."v_all_projects" WITH (security_invoker=true) AS
 SELECT id,
    created_at,
    updated_at,
    model_id,
    (data ->> 'project_name'::text) AS project_name,
    (data ->> 'developer'::text) AS developer,
    (data ->> 'project_id'::text) AS project_id,
    (data ->> 'project_type'::text) AS project_type,
    (data ->> 'project_status'::text) AS project_status,
    (data ->> 'project_classification'::text) AS project_classification,
    (data ->> 'construction_status'::text) AS construction_status,
    (data -> 'unit_types'::text) AS unit_types,
    (data -> 'preferred_amenities'::text) AS preferred_amenities,
    try_timestamptz((data ->> 'status_checked_at'::text)) AS status_checked_at,
    (data ->> 'marketer'::text) AS marketer,
    (data ->> 'source_office_id'::text) AS source_office_id,
    (data ->> 'source_request_id'::text) AS source_request_id,
    (data ->> 'location'::text) AS location,
    (data ->> 'project_location'::text) AS project_location,
    try_numeric((data ->> 'latitude'::text)) AS latitude,
    try_numeric((data ->> 'longitude'::text)) AS longitude,
    (data ->> 'geo_source'::text) AS geo_source,
    (data ->> 'geo_confidence'::text) AS geo_confidence,
    try_timestamptz((data ->> 'location_verified_at'::text)) AS location_verified_at,
    try_numeric((data ->> 'unit_count'::text)) AS unit_count,
    try_numeric((data ->> 'available_units'::text)) AS available_units,
    try_numeric((data ->> 'sold_units'::text)) AS sold_units,
    try_numeric((data ->> 'reserved_units'::text)) AS reserved_units,
    try_numeric(((data -> 'price_range'::text) ->> 'min'::text)) AS price_range_min,
    try_numeric(((data -> 'price_range'::text) ->> 'max'::text)) AS price_range_max,
    try_numeric(((data -> 'area_range'::text) ->> 'min'::text)) AS area_range_min,
    try_numeric(((data -> 'area_range'::text) ->> 'max'::text)) AS area_range_max,
    try_numeric(((data -> 'bedroom_range'::text) ->> 'min'::text)) AS bedroom_range_min,
    try_numeric(((data -> 'bedroom_range'::text) ->> 'max'::text)) AS bedroom_range_max,
    try_numeric(((data -> 'bathroom_range'::text) ->> 'min'::text)) AS bathroom_range_min,
    try_numeric(((data -> 'bathroom_range'::text) ->> 'max'::text)) AS bathroom_range_max,
    try_numeric((data ->> 'avg_min_price_per_m2'::text)) AS avg_min_price_per_m2,
    try_numeric((data ->> 'avg_max_price_per_m2'::text)) AS avg_max_price_per_m2,
    try_numeric((data ->> 'avg_price_per_m2'::text)) AS avg_price_per_m2,
    try_numeric(((data -> 'available_price_range'::text) ->> 'min'::text)) AS available_price_range_min,
    try_numeric(((data -> 'available_price_range'::text) ->> 'max'::text)) AS available_price_range_max,
    try_numeric(((data -> 'available_area_range'::text) ->> 'min'::text)) AS available_area_range_min,
    try_numeric(((data -> 'available_area_range'::text) ->> 'max'::text)) AS available_area_range_max,
    try_numeric(((data -> 'available_native_price_range'::text) ->> 'min'::text)) AS available_native_price_range_min,
    try_numeric(((data -> 'available_native_price_range'::text) ->> 'max'::text)) AS available_native_price_range_max,
    try_boolean((data ->> 'is_targeted'::text)) AS is_targeted,
    (data ->> 'project_targt_status'::text) AS project_targt_status,
    (data ->> 'sales_priority'::text) AS sales_priority,
    (data ->> 'exclusive_status'::text) AS exclusive_status,
    (data ->> 'internal_sales_notes'::text) AS internal_sales_notes,
    (data ->> 'objection_handling_notes'::text) AS objection_handling_notes,
    (data ->> 'main_image'::text) AS main_image,
    (data ->> 'project_images'::text) AS project_images,
    (data ->> 'project_videos'::text) AS project_videos,
    (data -> 'features'::text) AS features,
    (data -> 'guarantees'::text) AS guarantees,
    (data -> 'nearby_landmarks'::text) AS nearby_landmarks,
    (data -> 'services'::text) AS services,
    (data ->> 'broucher_developer'::text) AS broucher_developer,
    (data ->> 'project_page_url'::text) AS project_page_url,
    (data ->> 'developer_content'::text) AS developer_content,
    (data ->> 'brochure_link'::text) AS brochure_link,
    (data ->> 'project_analysis'::text) AS project_analysis,
    (data ->> 'project_content'::text) AS project_content,
    (data ->> 'marketing_document'::text) AS marketing_document,
    try_boolean((data ->> 'is_public'::text)) AS is_public,
    (data -> 'data_sources'::text) AS data_sources,
    try_timestamptz((data ->> 'last_verified_at'::text)) AS last_verified_at,
    try_numeric((data ->> 'data_confidence_score'::text)) AS data_confidence_score,
    (data ->> 'missing_required_fields'::text) AS missing_required_fields,
    (data ->> 'ai_audit_notes'::text) AS ai_audit_notes,
    (data ->> 'source_notes'::text) AS source_notes,
    (data ->> 'update_source'::text) AS update_source,
    (data ->> 'update_source_url'::text) AS update_source_url,
    (data ->> 'update_source_notes'::text) AS update_source_notes,
    try_timestamptz((data ->> 'last_source_update'::text)) AS last_source_update,
    try_timestamptz((data ->> 'handover_date'::text)) AS handover_date,
    (data ->> 'developer_currency'::text) AS developer_currency,
    (data ->> 'payment_plan_summary'::text) AS payment_plan_summary,
    try_numeric((data ->> 'down_payment_percent'::text)) AS down_payment_percent,
    try_numeric((data ->> 'during_construction_percent'::text)) AS during_construction_percent,
    try_numeric((data ->> 'on_handover_percent'::text)) AS on_handover_percent,
    try_numeric((data ->> 'post_handover_months'::text)) AS post_handover_months,
    (data -> 'payment_plan_schedule'::text) AS payment_plan_schedule
   FROM records
  WHERE (model_id = '220c49b9-de57-492d-9eca-c0d9f54fd40f'::uuid);
CREATE OR REPLACE VIEW public."v_all_projects_geo_integrity" WITH (security_invoker=true) AS
 WITH ap AS (
         SELECT r.id,
            (r.data ->> 'project_name'::text) AS project_name,
            (NULLIF((r.data ->> 'latitude'::text), ''::text))::double precision AS lat,
            (NULLIF((r.data ->> 'longitude'::text), ''::text))::double precision AS lng,
            NULLIF(((r.data -> 'location'::text) ->> 'district'::text), ''::text) AS stored_district_id,
            NULLIF(((r.data -> 'location'::text) ->> 'city'::text), ''::text) AS stored_city_id,
            NULLIF((r.data ->> 'geo_source'::text), ''::text) AS geo_source
           FROM (records r
             JOIN models m ON ((m.id = r.model_id)))
          WHERE (m.name = 'all_projects'::text)
        )
 SELECT ap.id,
    ap.project_name,
    ap.lat,
    ap.lng,
    ap.stored_district_id,
    ap.stored_city_id,
    ap.geo_source,
    (poly.district_record_id)::text AS polygon_district_id,
    poly.city_id AS polygon_city_id,
        CASE
            WHEN ((ap.lat IS NULL) OR (ap.lng IS NULL)) THEN
            CASE
                WHEN (ap.stored_district_id IS NOT NULL) THEN 'unverified_no_coords'::text
                ELSE 'no_geography'::text
            END
            WHEN (poly.district_record_id IS NULL) THEN 'outside_known_districts'::text
            WHEN (ap.stored_district_id IS NULL) THEN 'verified_derived'::text
            WHEN (ap.stored_district_id = (poly.district_record_id)::text) THEN 'verified_match'::text
            ELSE 'mismatch'::text
        END AS geo_status,
        CASE
            WHEN ((ap.lat IS NOT NULL) AND (ap.lng IS NOT NULL) AND (poly.district_record_id IS NOT NULL) AND ((ap.stored_district_id IS NULL) OR (ap.stored_district_id = (poly.district_record_id)::text))) THEN 'high'::text
            WHEN (((ap.lat IS NULL) OR (ap.lng IS NULL)) AND (ap.stored_district_id IS NOT NULL)) THEN 'medium'::text
            ELSE 'low'::text
        END AS geo_confidence
   FROM (ap
     LEFT JOIN LATERAL ( SELECT b.district_record_id,
            b.city_id
           FROM district_boundaries b
          WHERE (b.is_active AND (ap.lat IS NOT NULL) AND (ap.lng IS NOT NULL) AND st_contains(b.geom, st_setsrid(st_makepoint(ap.lng, ap.lat), 4326)))
         LIMIT 1) poly ON (true));
CREATE OR REPLACE VIEW public."v_appointments" WITH (security_invoker=true) AS
 SELECT id,
    created_at,
    updated_at,
    model_id,
    (data ->> 'phone_number'::text) AS phone_number,
    (data ->> 'client_id'::text) AS client_id,
    (data ->> 'client_name'::text) AS client_name,
    (data ->> 'app_id'::text) AS app_id,
    try_timestamptz((data ->> 'appointment_date'::text)) AS appointment_date,
    (data ->> 'project_id'::text) AS project_id,
    (data ->> 'sales_rep'::text) AS sales_rep,
    (data ->> 'appointment_status'::text) AS appointment_status,
    (data ->> 'notes'::text) AS notes,
    (data ->> 'source_followup_id'::text) AS source_followup_id,
    (data ->> 'units'::text) AS units
   FROM records
  WHERE (model_id = 'b032a675-6237-4436-9783-a1a253855f74'::uuid);
CREATE OR REPLACE VIEW public."v_chat_templates" WITH (security_invoker=true) AS
 SELECT id,
    created_at,
    updated_at,
    model_id,
    (data ->> 'name'::text) AS name,
    (data ->> 'language'::text) AS language,
    (data -> 'tags'::text) AS tags,
    (data ->> 'body_ar'::text) AS body_ar,
    (data ->> 'body_en'::text) AS body_en,
    (data ->> 'media_kind'::text) AS media_kind,
    (data ->> 'media_filename'::text) AS media_filename,
    (data ->> 'media_file_id'::text) AS media_file_id,
    (data ->> 'media_mime'::text) AS media_mime,
    try_numeric((data ->> 'media_size'::text)) AS media_size,
    (data ->> 'project_id'::text) AS project_id,
    (data ->> 'listing_id'::text) AS listing_id,
    (data ->> 'category'::text) AS category
   FROM records
  WHERE (model_id = '4a70d8f1-2a6a-4ea7-b7ef-45c6e6af732b'::uuid);
CREATE OR REPLACE VIEW public."v_chats" WITH (security_invoker=true) AS
 SELECT id,
    created_at,
    updated_at,
    model_id,
    (data ->> 'wid'::text) AS wid,
    (data ->> 'name'::text) AS name,
    (data ->> 'phone'::text) AS phone,
    (data ->> 'kind'::text) AS kind,
    (data ->> 'device_id'::text) AS device_id,
    (data ->> 'status'::text) AS status,
    (data ->> 'owner'::text) AS owner,
    (data -> 'labels'::text) AS labels,
    try_numeric((data ->> 'unread_count'::text)) AS unread_count,
    try_timestamptz((data ->> 'last_message_at'::text)) AS last_message_at,
    (data ->> 'last_message_preview'::text) AS last_message_preview,
    (data ->> 'client_link'::text) AS client_link,
    (data ->> 'client_owner'::text) AS client_owner,
    (data ->> 'last_message_flow'::text) AS last_message_flow,
    try_timestamptz((data ->> 'last_read_at'::text)) AS last_read_at
   FROM records
  WHERE (model_id = '7e6c23b5-5492-413a-bc34-d928086f6e7e'::uuid);
CREATE OR REPLACE VIEW public."v_client_pref_review_outcomes" WITH (security_invoker=true) AS
 WITH per_field AS (
         SELECT ((p.created_at AT TIME ZONE 'Asia/Riyadh'::text))::date AS day,
            p.source,
            s.slug,
            p.model,
                CASE
                    WHEN ((p.status = 'saved'::text) AND (s.slug = ANY (COALESCE(p.saved_fields, ARRAY[]::text[])))) THEN 'accepted'::text
                    WHEN (p.status = 'saved'::text) THEN 'unticked'::text
                    WHEN (p.status = 'dismissed'::text) THEN 'dismissed'::text
                    WHEN (p.status = 'superseded'::text) THEN 'superseded'::text
                    ELSE 'open'::text
                END AS outcome,
            ((p.current_values -> s.slug) IS DISTINCT FROM (s.sug -> 'value'::text)) AS was_change
           FROM (client_pref_proposals p
             CROSS JOIN LATERAL jsonb_each(p.suggestions) s(slug, sug))
        )
 SELECT day,
    source,
    slug,
    model,
    count(*) AS suggested,
    count(*) FILTER (WHERE was_change) AS suggested_changes,
    count(*) FILTER (WHERE (outcome = 'accepted'::text)) AS accepted,
    count(*) FILTER (WHERE (outcome = 'unticked'::text)) AS unticked,
    count(*) FILTER (WHERE (outcome = 'dismissed'::text)) AS dismissed,
    count(*) FILTER (WHERE (outcome = 'superseded'::text)) AS superseded,
    count(*) FILTER (WHERE (outcome = 'open'::text)) AS open,
    round(((count(*) FILTER (WHERE (outcome = 'accepted'::text)))::numeric / (NULLIF(count(*) FILTER (WHERE (outcome = ANY (ARRAY['accepted'::text, 'unticked'::text, 'dismissed'::text]))), 0))::numeric), 3) AS acceptance_rate
   FROM per_field
  GROUP BY day, source, slug, model;
CREATE OR REPLACE VIEW public."v_project_interest" WITH (security_invoker=true) AS
 WITH agg AS (
         SELECT l.chat_wid,
            l.project_id,
            (array_agg(l.client_id ORDER BY l.created_at DESC) FILTER (WHERE (l.client_id IS NOT NULL)))[1] AS client_id,
            (array_agg(l.conversation_record_id ORDER BY l.created_at DESC))[1] AS conversation_record_id,
            count(DISTINCT l.id) AS messages,
            max(l.created_at) AS last_sent_at,
            count(DISTINCT e.session_id) FILTER (WHERE (e.kind = 'view'::text)) AS sessions,
            count(DISTINCT ((e.created_at AT TIME ZONE 'Asia/Riyadh'::text))::date) FILTER (WHERE (e.kind = 'view'::text)) AS open_days,
            max(e.created_at) AS last_activity_at,
            count(DISTINCT e.item) FILTER (WHERE (e.kind = 'photo_open'::text)) AS photos_opened,
            count(DISTINCT e.item) FILTER (WHERE (e.kind = ANY (ARRAY['video_play'::text, 'video_progress'::text]))) AS videos_played,
            COALESCE(max(e.value) FILTER (WHERE (e.kind = 'video_progress'::text)), (0)::numeric) AS max_video_pct,
            COALESCE(sum(e.value) FILTER (WHERE ((e.kind = 'time'::text) AND (e.section = ANY (ARRAY['photos'::text, 'videos'::text])))), (0)::numeric) AS media_seconds,
            COALESCE(sum(e.value) FILTER (WHERE ((e.kind = 'time'::text) AND (e.section = 'brochure'::text))), (0)::numeric) AS brochure_seconds,
            COALESCE(sum(e.value) FILTER (WHERE ((e.kind = 'time'::text) AND (e.section = ANY (ARRAY['units'::text, 'unit'::text])))), (0)::numeric) AS units_seconds,
            count(DISTINCT e.item) FILTER (WHERE (e.kind = 'brochure_page'::text)) AS brochure_pages,
            count(DISTINCT e.item) FILTER (WHERE (e.kind = 'unit_open'::text)) AS units_opened,
            COALESCE(bool_or((e.kind = 'map_open'::text)), false) AS opened_map,
            count(DISTINCT l.id) FILTER (WHERE (l.focus = 'project'::text)) AS project_messages,
            count(DISTINCT l.id) FILTER (WHERE (l.focus = 'units'::text)) AS units_links,
            count(DISTINCT l.id) FILTER (WHERE (l.focus = 'unit'::text)) AS unit_links
           FROM (tracked_links l
             LEFT JOIN tracked_link_events e ON ((e.link_id = l.id)))
          WHERE (l.chat_wid IS NOT NULL)
          GROUP BY l.chat_wid, l.project_id
        )
 SELECT chat_wid,
    project_id,
    client_id,
    conversation_record_id,
    messages,
    last_sent_at,
    sessions,
    open_days,
    last_activity_at,
    photos_opened,
    videos_played,
    max_video_pct,
    media_seconds,
    brochure_seconds,
    units_seconds,
    brochure_pages,
    units_opened,
    opened_map,
    tracked_interest_score((sessions)::integer, (photos_opened)::integer, (videos_played)::integer, max_video_pct, brochure_seconds, (brochure_pages)::integer, opened_map, (open_days)::integer, media_seconds, (units_opened)::integer, units_seconds) AS score,
    project_messages,
    units_links,
    unit_links
   FROM agg;
CREATE OR REPLACE VIEW public."v_client_project_interest" WITH (security_invoker=true) AS
 WITH w AS (
         SELECT COALESCE(( SELECT ai_automation_settings.interest_weights
                   FROM ai_automation_settings
                  WHERE (ai_automation_settings.id = 1)), '{"asked": 15, "visit": 50, "wants": 25, "appointment": 40}'::jsonb) AS w
        ), ours AS (
         SELECT op.id AS our_id,
            ((op.data ->> 'project'::text))::uuid AS project_id
           FROM (records op
             JOIN models m ON (((m.id = op.model_id) AND (m.name = 'our_projects'::text))))
          WHERE ((op.data ->> 'project'::text) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'::text)
        ), links AS (
         SELECT COALESCE(v_1.client_id,
                CASE
                    WHEN ((c.data ->> 'client_link'::text) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'::text) THEN ((c.data ->> 'client_link'::text))::uuid
                    ELSE NULL::uuid
                END) AS client_id,
            v_1.project_id,
            max(v_1.score) AS link_score,
            max(v_1.last_activity_at) AS last_link_at
           FROM (v_project_interest v_1
             LEFT JOIN records c ON ((c.id = v_1.conversation_record_id)))
          WHERE (v_1.project_id IS NOT NULL)
          GROUP BY COALESCE(v_1.client_id,
                CASE
                    WHEN ((c.data ->> 'client_link'::text) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'::text) THEN ((c.data ->> 'client_link'::text))::uuid
                    ELSE NULL::uuid
                END), v_1.project_id
        ), appts AS (
         SELECT ((r.data ->> 'client_id'::text))::uuid AS client_id,
            o.project_id,
            count(*) FILTER (WHERE (COALESCE((r.data ->> 'appointment_status'::text), ''::text) <> ALL (ARRAY['cancelled'::text, 'no_show'::text]))) AS appointments,
            count(*) FILTER (WHERE ((r.data ->> 'appointment_status'::text) = 'completed'::text)) AS attended,
            count(*) FILTER (WHERE ((r.data ->> 'appointment_status'::text) = 'no_show'::text)) AS no_shows
           FROM ((records r
             JOIN models m ON (((m.id = r.model_id) AND (m.name = 'appointments'::text))))
             JOIN ours o ON ((o.our_id =
                CASE
                    WHEN ((r.data ->> 'project_id'::text) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'::text) THEN ((r.data ->> 'project_id'::text))::uuid
                    ELSE NULL::uuid
                END)))
          WHERE ((r.data ->> 'client_id'::text) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'::text)
          GROUP BY ((r.data ->> 'client_id'::text))::uuid, o.project_id
        ), visits AS (
         SELECT ((r.data ->> 'client_id'::text))::uuid AS client_id,
            o.project_id,
            count(*) FILTER (WHERE ((try_timestamptz((r.data ->> 'scheduled_datetime'::text)) IS NULL) OR (try_timestamptz((r.data ->> 'scheduled_datetime'::text)) <= now()))) AS visits,
            count(*) FILTER (WHERE (try_timestamptz((r.data ->> 'scheduled_datetime'::text)) > now())) AS planned_visits
           FROM ((records r
             JOIN models m ON (((m.id = r.model_id) AND (m.name = 'visits'::text))))
             JOIN ours o ON ((o.our_id =
                CASE
                    WHEN ((r.data ->> 'project_id'::text) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'::text) THEN ((r.data ->> 'project_id'::text))::uuid
                    ELSE NULL::uuid
                END)))
          WHERE ((r.data ->> 'client_id'::text) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'::text)
          GROUP BY ((r.data ->> 'client_id'::text))::uuid, o.project_id
        ), keys AS (
         SELECT links.client_id,
            links.project_id
           FROM links
          WHERE (links.client_id IS NOT NULL)
        UNION
         SELECT appts.client_id,
            appts.project_id
           FROM appts
        UNION
         SELECT visits.client_id,
            visits.project_id
           FROM visits
        UNION
         SELECT client_project_message_signals.client_id,
            client_project_message_signals.project_id
           FROM client_project_message_signals
        )
 SELECT k.client_id,
    k.project_id,
    COALESCE(l.link_score, 0) AS link_score,
    l.last_link_at,
    (COALESCE(a.appointments, (0)::bigint) + COALESCE(v.planned_visits, (0)::bigint)) AS appointments,
    COALESCE(a.no_shows, (0)::bigint) AS no_shows,
    (COALESCE(v.visits, (0)::bigint) + COALESCE(a.attended, (0)::bigint)) AS visits,
    s.level AS message_level,
    s.quote AS message_quote,
    LEAST(100, ((COALESCE(l.link_score, 0) + GREATEST(
        CASE
            WHEN ((COALESCE(v.visits, (0)::bigint) + COALESCE(a.attended, (0)::bigint)) > 0) THEN COALESCE(((w.w ->> 'visit'::text))::integer, 0)
            ELSE 0
        END,
        CASE
            WHEN ((COALESCE(a.appointments, (0)::bigint) + COALESCE(v.planned_visits, (0)::bigint)) > 0) THEN COALESCE(((w.w ->> 'appointment'::text))::integer, 0)
            ELSE 0
        END)) +
        CASE s.level
            WHEN 'wants'::text THEN COALESCE(((w.w ->> 'wants'::text))::integer, 0)
            WHEN 'asked'::text THEN COALESCE(((w.w ->> 'asked'::text))::integer, 0)
            ELSE 0
        END)) AS score
   FROM (((((keys k
     CROSS JOIN w)
     LEFT JOIN links l ON (((l.client_id = k.client_id) AND (l.project_id = k.project_id))))
     LEFT JOIN appts a ON (((a.client_id = k.client_id) AND (a.project_id = k.project_id))))
     LEFT JOIN visits v ON (((v.client_id = k.client_id) AND (v.project_id = k.project_id))))
     LEFT JOIN client_project_message_signals s ON (((s.client_id = k.client_id) AND (s.project_id = k.project_id))));
CREATE OR REPLACE VIEW public."v_client_property_options" WITH (security_invoker=true) AS
 SELECT id,
    created_at,
    updated_at,
    model_id,
    (data ->> 'client_id'::text) AS client_id,
    (data ->> 'source_name'::text) AS source_name,
    (data ->> 'source_type'::text) AS source_type,
    (data ->> 'source_id'::text) AS source_id,
    (data ->> 'status'::text) AS status,
    try_boolean((data ->> 'is_main'::text)) AS is_main,
    try_numeric((data ->> 'match_score'::text)) AS match_score,
    try_numeric((data ->> 'priority_rank'::text)) AS priority_rank,
    (data ->> 'match_run_id'::text) AS match_run_id,
    (data ->> 'added_from'::text) AS added_from,
    (data ->> 'added_by'::text) AS added_by,
    (data ->> 'sales_notes'::text) AS sales_notes,
    (data ->> 'elimination_notes'::text) AS elimination_notes
   FROM records
  WHERE (model_id = 'e00d8df8-905c-4fb7-a117-3aefa6fd5603'::uuid);
CREATE OR REPLACE VIEW public."v_clients" WITH (security_invoker=true) AS
 SELECT id,
    created_at,
    updated_at,
    model_id,
    (data ->> 'client_code'::text) AS client_code,
    (data ->> 'client_name'::text) AS client_name,
    (data ->> 'phone_number'::text) AS phone_number,
    (data ->> 'client_status'::text) AS client_status,
    (data ->> 'client_stage'::text) AS client_stage,
    (data -> 'client_sources'::text) AS client_sources,
    (data -> 'notes'::text) AS notes,
    (data -> 'purchase_objective'::text) AS purchase_objective,
    (data ->> 'client_owner'::text) AS client_owner,
    try_boolean((data ->> 'is_retired'::text)) AS is_retired,
    try_timestamptz((data ->> 'retired_at'::text)) AS retired_at,
    (data ->> 'retired_reason'::text) AS retired_reason,
    (data ->> 'location'::text) AS location,
    try_numeric(((data -> 'preferred_area'::text) ->> 'min'::text)) AS preferred_area_min,
    try_numeric(((data -> 'preferred_area'::text) ->> 'max'::text)) AS preferred_area_max,
    (data ->> 'preferred_language'::text) AS preferred_language,
    (data -> 'preferred_unit_type'::text) AS preferred_unit_type,
    (data ->> 'preferred_max_unit_age'::text) AS preferred_max_unit_age,
    (data -> 'preferred_amenities'::text) AS preferred_amenities,
    try_numeric(((data -> 'budget'::text) ->> 'min'::text)) AS budget_min,
    try_numeric(((data -> 'budget'::text) ->> 'max'::text)) AS budget_max,
    try_numeric(((data -> 'preferred_bedrooms'::text) ->> 'min'::text)) AS preferred_bedrooms_min,
    try_numeric(((data -> 'preferred_bedrooms'::text) ->> 'max'::text)) AS preferred_bedrooms_max,
    (data ->> 'preference_notes'::text) AS preference_notes,
    (data -> 'preferred_readiness'::text) AS preferred_readiness,
    (data ->> 'whatsapp_history'::text) AS whatsapp_history,
    (data ->> 'call_history'::text) AS call_history
   FROM records
  WHERE (model_id = '2e86f197-385f-4853-908f-b4cb7237f7d8'::uuid);
CREATE OR REPLACE VIEW public."v_competitors" WITH (security_invoker=true) AS
 SELECT id,
    created_at,
    updated_at,
    model_id,
    (data ->> 'name'::text) AS name,
    (data ->> 'type'::text) AS type,
    (data ->> 'content'::text) AS content,
    (data ->> 'notes'::text) AS notes,
    (data ->> 'clean_content'::text) AS clean_content,
    (data ->> 'hook'::text) AS hook,
    (data ->> 'hook_type'::text) AS hook_type,
    (data -> 'angle'::text) AS angle,
    (data -> 'psych_trigger'::text) AS psych_trigger,
    (data ->> 'structure'::text) AS structure,
    (data -> 'tone'::text) AS tone,
    (data ->> 'cta'::text) AS cta,
    (data ->> 'cta_type'::text) AS cta_type,
    (data ->> 'analysis_notes'::text) AS analysis_notes,
    (data ->> 'processing_status'::text) AS processing_status
   FROM records
  WHERE (model_id = '484b5157-ed8c-4013-9dd7-442476a7f9ff'::uuid);
CREATE OR REPLACE VIEW public."v_contacts" WITH (security_invoker=true) AS
 SELECT id,
    created_at,
    updated_at,
    model_id,
    (data ->> 'name'::text) AS name,
    (data ->> 'phone'::text) AS phone,
    (data ->> 'company'::text) AS company,
    (data ->> 'position'::text) AS "position",
    (data ->> 'email'::text) AS email,
    (data ->> 'notes'::text) AS notes
   FROM records
  WHERE (model_id = 'f08c674a-0808-4c5e-8421-101d76b30187'::uuid);
CREATE OR REPLACE VIEW public."v_countries" WITH (security_invoker=true) AS
 SELECT id,
    created_at,
    updated_at,
    model_id,
    (data ->> 'name_ar'::text) AS name_ar,
    (data ->> 'name_en'::text) AS name_en,
    (data ->> 'display_name'::text) AS display_name,
    (data ->> 'iso_code'::text) AS iso_code,
    try_boolean((data ->> 'is_active'::text)) AS is_active
   FROM records
  WHERE (model_id = 'd15a0001-0000-4000-8000-000000000003'::uuid);
CREATE OR REPLACE VIEW public."v_data_migration" WITH (security_invoker=true) AS
 SELECT id,
    created_at,
    updated_at,
    model_id,
    (data ->> 'title'::text) AS title,
    (data ->> 'status'::text) AS status,
    (data ->> 'target_model_id'::text) AS target_model_id,
    (data ->> 'step'::text) AS step,
    (data ->> 'error_message'::text) AS error_message
   FROM records
  WHERE (model_id = 'd1aa4823-e020-494d-9ec1-ae9dc6caf426'::uuid);
CREATE OR REPLACE VIEW public."v_decks" WITH (security_invoker=true) AS
 SELECT id,
    created_at,
    updated_at,
    model_id,
    (data ->> 'title'::text) AS title,
    (data ->> 'brief'::text) AS brief,
    (data ->> 'status'::text) AS status,
    (data ->> 'language'::text) AS language,
    (data ->> 'model_used'::text) AS model_used,
    (data ->> 'size'::text) AS size,
    (data ->> 'filename'::text) AS filename,
    (data ->> 'file_url'::text) AS file_url,
    (data ->> 'file_path'::text) AS file_path,
    (data ->> 'anthropic_file_id'::text) AS anthropic_file_id,
    (data ->> 'error_message'::text) AS error_message
   FROM records
  WHERE (model_id = 'b5593ffd-c79c-4847-87fb-4621e47d29d9'::uuid);
CREATE OR REPLACE VIEW public."v_design_templates" WITH (security_invoker=true) AS
 SELECT id,
    created_at,
    updated_at,
    model_id,
    (data ->> 'name'::text) AS name,
    (data ->> 'reference_image'::text) AS reference_image,
    (data ->> 'cleanup_prompt'::text) AS cleanup_prompt,
    (data ->> 'editing_prompt'::text) AS editing_prompt,
    (data ->> 'design_prompt'::text) AS design_prompt,
    (data -> 'variables'::text) AS variables,
    (data ->> 'notes'::text) AS notes
   FROM records
  WHERE (model_id = '457b679b-0c39-44ac-a345-8c911ebacfe1'::uuid);
CREATE OR REPLACE VIEW public."v_developers" WITH (security_invoker=true) AS
 SELECT id,
    created_at,
    updated_at,
    model_id,
    (data ->> 'developer_id'::text) AS developer_id,
    (data ->> 'name'::text) AS name,
    (data ->> 'company_type'::text) AS company_type,
    (data ->> 'phone'::text) AS phone,
    (data ->> 'email'::text) AS email,
    (data ->> 'website'::text) AS website,
    (data ->> 'notes'::text) AS notes
   FROM records
  WHERE (model_id = '11bade2c-7da9-4d00-b045-eaab37153da2'::uuid);
CREATE OR REPLACE VIEW public."v_financing" WITH (security_invoker=true) AS
 SELECT id,
    created_at,
    updated_at,
    model_id,
    (data ->> 'client_id'::text) AS client_id,
    (data ->> 'project_id'::text) AS project_id,
    (data ->> 'financing_status'::text) AS financing_status,
    (data ->> 'bank_name'::text) AS bank_name,
    try_numeric((data ->> 'requested_amount'::text)) AS requested_amount,
    try_timestamptz((data ->> 'submitted_date'::text)) AS submitted_date,
    try_timestamptz((data ->> 'approval_date'::text)) AS approval_date,
    (data ->> 'sales_rep'::text) AS sales_rep,
    (data -> 'notes'::text) AS notes
   FROM records
  WHERE (model_id = '5a1e0ffe-0000-4000-8000-000000000003'::uuid);
CREATE OR REPLACE VIEW public."v_followups" WITH (security_invoker=true) AS
 SELECT id,
    created_at,
    updated_at,
    model_id,
    (data ->> 'client_name'::text) AS client_name,
    (data ->> 'client_phone'::text) AS client_phone,
    try_timestamptz((data ->> 'scheduled_datetime'::text)) AS scheduled_datetime,
    try_numeric((data ->> 'followup_number'::text)) AS followup_number,
    (data ->> 'client_id'::text) AS client_id,
    try_timestamptz((data ->> 'fired_at'::text)) AS fired_at,
    (data ->> 'sales_rep'::text) AS sales_rep,
    (data ->> 'appointment_id'::text) AS appointment_id,
    (data ->> 'appointment_date'::text) AS appointment_date,
    (data ->> 'appointment_project'::text) AS appointment_project,
    (data ->> 'visit'::text) AS visit,
    (data ->> 'visited_projects'::text) AS visited_projects,
    (data ->> 'followup_status'::text) AS followup_status,
    (data ->> 'priority'::text) AS priority,
    (data ->> 'whatsapp_state'::text) AS whatsapp_state,
    (data ->> 'followup_type'::text) AS followup_type,
    (data ->> 'rating_token'::text) AS rating_token,
    (data ->> 'client_pref'::text) AS client_pref,
    try_timestamptz((data ->> 'actual_datetime'::text)) AS actual_datetime,
    try_timestamptz((data ->> 'reschedule_contact_date'::text)) AS reschedule_contact_date,
    try_numeric((data ->> 'next_followup_after_days'::text)) AS next_followup_after_days,
    (data ->> 'outcome_notes'::text) AS outcome_notes,
    (data ->> 'lost_reason'::text) AS lost_reason,
    (data ->> 'completed_by_call_id'::text) AS completed_by_call_id,
    (data ->> 'completed_by_chat_id'::text) AS completed_by_chat_id,
    (data ->> 'completed_by_user'::text) AS completed_by_user,
    try_timestamptz((data ->> 'new_appointment_datetime'::text)) AS new_appointment_datetime,
    (data ->> 'source_stage_snapshot'::text) AS source_stage_snapshot,
    (data ->> 'source_status_snapshot'::text) AS source_status_snapshot,
    try_timestamptz((data ->> 'sent_at'::text)) AS sent_at,
    try_timestamptz((data ->> 'first_whatsapp_sent_at'::text)) AS first_whatsapp_sent_at,
    try_numeric((data ->> 'whatsapp_attempt_number'::text)) AS whatsapp_attempt_number,
    (data ->> 'escalation_reason'::text) AS escalation_reason,
    (data ->> 'previous_followup_id'::text) AS previous_followup_id,
    (data ->> 'source_followup_id'::text) AS source_followup_id,
    (data ->> 'sent_by_user'::text) AS sent_by_user,
    (data ->> 'whatsapp_template_id'::text) AS whatsapp_template_id,
    (data ->> 'call_result'::text) AS call_result,
    try_timestamptz((data ->> 'client_messaged_at'::text)) AS client_messaged_at,
    (data ->> 'cancel_reason'::text) AS cancel_reason,
    try_timestamptz((data ->> 'cancelled_at'::text)) AS cancelled_at,
    (data ->> 'cancelled_by_event_type'::text) AS cancelled_by_event_type,
    (data ->> 'cancelled_by_event_id'::text) AS cancelled_by_event_id,
    try_boolean((data ->> 'cancelled_by_system'::text)) AS cancelled_by_system
   FROM records
  WHERE (model_id = '764e0e67-0ad1-4e21-8ed3-8f32cb0e6e63'::uuid);
CREATE OR REPLACE VIEW public."v_geo_pref_review_outcomes" WITH (security_invoker=true) AS
 SELECT ((at AT TIME ZONE 'Asia/Riyadh'::text))::date AS day,
    count(*) FILTER (WHERE (action = 'confirm'::text)) AS saved_unchanged,
    count(*) FILTER (WHERE (action = 'edit'::text)) AS saved_after_edit,
    count(*) FILTER (WHERE (action = 'reject'::text)) AS dismissed,
    count(*) FILTER (WHERE (action = 'must_confirm'::text)) AS deferred,
    round(((count(*) FILTER (WHERE (action = 'confirm'::text)))::numeric / (NULLIF(count(*) FILTER (WHERE (action = ANY (ARRAY['confirm'::text, 'edit'::text, 'reject'::text]))), 0))::numeric), 3) AS unchanged_rate
   FROM geo_pref_review_audit a
  GROUP BY (((at AT TIME ZONE 'Asia/Riyadh'::text))::date);
CREATE OR REPLACE VIEW public."v_image_chats" WITH (security_invoker=true) AS
 SELECT id,
    created_at,
    updated_at,
    model_id,
    (data ->> 'title'::text) AS title,
    (data ->> 'status'::text) AS status,
    try_numeric((data ->> 'message_count'::text)) AS message_count,
    try_timestamptz((data ->> 'last_message_at'::text)) AS last_message_at
   FROM records
  WHERE (model_id = '9dfb157f-b464-4899-b729-ad81360bfd0d'::uuid);
CREATE OR REPLACE VIEW public."v_image_presets" WITH (security_invoker=true) AS
 SELECT id,
    created_at,
    updated_at,
    model_id,
    (data ->> 'name'::text) AS name,
    (data ->> 'description'::text) AS description,
    (data ->> 'prompt_text'::text) AS prompt_text,
    (data ->> 'images'::text) AS images
   FROM records
  WHERE (model_id = '4629991b-6d10-4048-ba96-06db708f67d5'::uuid);
CREATE OR REPLACE VIEW public."v_interest_officer_due" WITH (security_invoker=true) AS
 SELECT x.id,
    x.client_id,
    x.project_id,
    x.source,
    x.chat_wid,
    x.detected_at,
    COALESCE(i.score, x.score) AS score
   FROM (client_project_interest x
     LEFT JOIN v_client_project_interest i ON (((i.client_id = x.client_id) AND (i.project_id = x.project_id))))
  WHERE ((x.officer_done_at IS NULL) AND ((x.source = 'ai_outcome'::text) OR (COALESCE(i.score, x.score, 0) >= COALESCE(( SELECT ai_automation_settings.interest_score_threshold
           FROM ai_automation_settings
          WHERE (ai_automation_settings.id = 1)), 40))));
CREATE OR REPLACE VIEW public."v_lead_portals" WITH (security_invoker=true) AS
 SELECT id,
    created_at,
    updated_at,
    model_id,
    (data ->> 'name'::text) AS name,
    (data ->> 'login_url'::text) AS login_url,
    (data ->> 'developer'::text) AS developer,
    (data ->> 'marketer'::text) AS marketer,
    (data ->> 'officers'::text) AS officers,
    (data ->> 'projects'::text) AS projects,
    try_boolean((data ->> 'is_active'::text)) AS is_active,
    (data ->> 'notes'::text) AS notes,
    (data ->> 'login_phone'::text) AS login_phone,
    (data ->> 'login_email'::text) AS login_email,
    (data ->> 'login_password'::text) AS login_password,
    (data ->> 'otp_channel'::text) AS otp_channel,
    (data ->> 'required_fields'::text) AS required_fields,
    (data ->> 'recipe'::text) AS recipe,
    try_boolean((data ->> 'auto_register'::text)) AS auto_register,
    try_boolean((data ->> 'otp_whatsapp_relay'::text)) AS otp_whatsapp_relay,
    (data ->> 'otp_relay_phone'::text) AS otp_relay_phone,
    (data ->> 'login_id'::text) AS login_id,
    try_boolean((data ->> 'browserbase_persist_context'::text)) AS browserbase_persist_context,
    (data ->> 'browserbase_context_id'::text) AS browserbase_context_id,
    try_timestamptz((data ->> 'browserbase_authenticated_at'::text)) AS browserbase_authenticated_at,
    try_timestamptz((data ->> 'browserbase_last_authenticated_at'::text)) AS browserbase_last_authenticated_at,
    try_timestamptz((data ->> 'browserbase_session_reused_at'::text)) AS browserbase_session_reused_at,
    try_numeric((data ->> 'browserbase_login_survived_s'::text)) AS browserbase_login_survived_s,
    try_boolean((data ->> 'inventory_capture_enabled'::text)) AS inventory_capture_enabled
   FROM records
  WHERE (model_id = '1ead0000-0000-4000-8000-000000000001'::uuid);
CREATE OR REPLACE VIEW public."v_market_listings" WITH (security_invoker=true) AS
 SELECT id,
    external_id,
    source,
    source_url,
    title,
    listing_type,
    category,
    property_type,
    price,
    description,
    location,
    title_ar,
    description_ar,
    plot_area,
    furnished,
    completion_status,
    emirate,
    community,
    building,
    permit_number,
    permit_key,
    reference_number,
    agency_name,
    agent_whatsapp,
    is_verified,
    listed_at,
    dupe_group_id,
    dupe_role,
    source_payload,
    area,
    price_per_m2,
    bedrooms,
    bathrooms,
    living_rooms,
    floors_count,
    age,
    frontage,
    street_name,
    location_url,
    latitude,
    longitude,
    main_image_url,
    image_urls,
    image_count,
    video_urls,
    video_count,
    advertiser_name,
    advertiser_phone,
    advertiser,
    advertiser_rating,
    ad_license_number,
    ad_license_url,
    is_active,
    first_seen,
    last_seen,
    sold_at,
    scraped_at,
    source_last_updated_at,
    description_char_count,
    description_word_count,
    feature_count,
    basic_info_completed_count,
    views_count,
    deed_number,
    street_width,
    quality_score,
    quality_grade,
    quality_breakdown,
    scraped_extras,
    custom_data,
    created_by_user_id,
    created_at,
    updated_at,
    version,
    area_sqft,
    plot_area_sqft,
    purpose,
    property_age,
    handover,
    zone_name,
    tour_url,
    listed_by,
    whatsapp_number,
    ded_license_number,
    brn,
    detail_enriched_at,
    enrich_status,
    enrich_attempts,
    developer,
    project_name
   FROM market_listings;
CREATE OR REPLACE VIEW public."v_market_properties" WITH (security_invoker=true) AS
 WITH ml AS (
         SELECT ur.id,
            ur.data,
            COALESCE(NULLIF((ur.data ->> 'dupe_group_id'::text), ''::text), (ur.id)::text) AS group_id,
            (ur.data ->> 'dupe_role'::text) AS role
           FROM unified_records ur
          WHERE ((ur.model_id = '8f06bc39-4bee-42e9-9fab-77023fb89ede'::uuid) AND COALESCE(try_boolean((ur.data ->> 'is_active'::text)), true))
        ), grp AS (
         SELECT ml_1.group_id,
            count(*) AS ad_count,
            array_agg(DISTINCT (ml_1.data ->> 'source'::text)) AS sources,
            min(try_numeric((ml_1.data ->> 'price'::text))) AS min_price,
            max(try_numeric((ml_1.data ->> 'price'::text))) AS max_price
           FROM ml ml_1
          GROUP BY ml_1.group_id
        )
 SELECT DISTINCT ON (ml.group_id) ml.group_id AS dupe_group_id,
    ml.id AS canonical_record_id,
    grp.ad_count,
    grp.sources,
    (array_length(grp.sources, 1) > 1) AS cross_platform,
    grp.min_price,
    grp.max_price,
    ml.data
   FROM (ml
     JOIN grp USING (group_id))
  ORDER BY ml.group_id, (ml.role = 'canonical'::text) DESC, (try_boolean((ml.data ->> 'is_verified'::text))) DESC NULLS LAST, COALESCE(try_numeric((ml.data ->> 'image_count'::text)), (0)::numeric) DESC;
CREATE OR REPLACE VIEW public."v_matching_chats" WITH (security_invoker=true) AS
 SELECT id,
    created_at,
    updated_at,
    model_id,
    (data ->> 'title'::text) AS title,
    (data ->> 'status'::text) AS status,
    try_numeric((data ->> 'message_count'::text)) AS message_count,
    try_timestamptz((data ->> 'last_message_at'::text)) AS last_message_at
   FROM records
  WHERE (model_id = '7c0ffee2-5cab-4b0a-9d3e-12ab34cd56ef'::uuid);
CREATE OR REPLACE VIEW public."v_offer_prices" WITH (security_invoker=true) AS
 SELECT id,
    created_at,
    updated_at,
    model_id,
    (data ->> 'client_id'::text) AS client_id,
    (data ->> 'project_id'::text) AS project_id,
    (data ->> 'unit_id'::text) AS unit_id,
    try_numeric((data ->> 'offer_amount'::text)) AS offer_amount,
    (data ->> 'offer_status'::text) AS offer_status,
    try_timestamptz((data ->> 'offer_date'::text)) AS offer_date,
    try_timestamptz((data ->> 'valid_until'::text)) AS valid_until,
    (data ->> 'sales_rep'::text) AS sales_rep,
    (data -> 'notes'::text) AS notes
   FROM records
  WHERE (model_id = '5a1e0ffe-0000-4000-8000-000000000001'::uuid);
CREATE OR REPLACE VIEW public."v_our_projects" WITH (security_invoker=true) AS
 SELECT id,
    created_at,
    updated_at,
    model_id,
    (data ->> 'project'::text) AS project,
    (data ->> 'brochure'::text) AS brochure,
    (data ->> 'project_data'::text) AS project_data,
    (data ->> 'geographic_info'::text) AS geographic_info,
    (data ->> 'unit_details'::text) AS unit_details,
    (data ->> 'portfolio_status'::text) AS portfolio_status,
    (data ->> 'sales_priority'::text) AS sales_priority,
    try_numeric((data ->> 'website_display_order'::text)) AS website_display_order,
    (data ->> 'hero_image_override'::text) AS hero_image_override,
    (data ->> 'sales_pitch'::text) AS sales_pitch,
    (data ->> 'objection_handling_notes'::text) AS objection_handling_notes,
    (data ->> 'exclusive_status'::text) AS exclusive_status,
    (data ->> 'commission_notes'::text) AS commission_notes,
    try_boolean((data ->> 'show_on_website'::text)) AS show_on_website,
    (data ->> 'portfolio_notes'::text) AS portfolio_notes
   FROM records
  WHERE (model_id = '6609286a-f95a-45db-94e6-48cfa915ccbd'::uuid);
CREATE OR REPLACE VIEW public."v_our_projects_scope" WITH (security_invoker=true) AS
 SELECT op.id AS our_project_id,
    ap.id AS project_id,
    (ap.data ->> 'project_name'::text) AS project_name_ar,
    (ap.data ->> 'project_name_en'::text) AS project_name_en,
    (NULLIF((ap.data ->> 'developer'::text), ''::text))::uuid AS developer_record_id,
    (dev.data ->> 'name'::text) AS developer_name,
    (ap.data ->> 'city_name'::text) AS city,
    (ap.data ->> 'project_location'::text) AS location_text,
    (ap.data ->> 'project_page_url'::text) AS project_page_url,
    (ap.data ->> 'brochure_link'::text) AS brochure_url,
    (ap.data ->> 'project_status'::text) AS project_status,
    (ap.data ->> 'project_id'::text) AS external_project_id,
    (op.data ->> 'portfolio_status'::text) AS portfolio_status,
    (op.data ->> 'sales_priority'::text) AS sales_priority,
    ((op.data ->> 'show_on_website'::text))::boolean AS show_on_website,
    op.created_at AS scoped_since,
    (dev.data ->> 'website'::text) AS developer_website,
    (dev.data ->> 'phone'::text) AS developer_phone
   FROM ((unified_records op
     JOIN unified_records ap ON (((ap.id = (NULLIF((op.data ->> 'project'::text), ''::text))::uuid) AND (ap.model_id = '220c49b9-de57-492d-9eca-c0d9f54fd40f'::uuid))))
     LEFT JOIN unified_records dev ON (((dev.id = (NULLIF((ap.data ->> 'developer'::text), ''::text))::uuid) AND (dev.model_id = '11bade2c-7da9-4d00-b045-eaab37153da2'::uuid))))
  WHERE (op.model_id = '6609286a-f95a-45db-94e6-48cfa915ccbd'::uuid);
CREATE OR REPLACE VIEW public."v_ownership_transfer" WITH (security_invoker=true) AS
 SELECT id,
    created_at,
    updated_at,
    model_id,
    (data ->> 'client_id'::text) AS client_id,
    (data ->> 'project_id'::text) AS project_id,
    (data ->> 'unit_id'::text) AS unit_id,
    (data ->> 'transfer_status'::text) AS transfer_status,
    (data ->> 'deed_number'::text) AS deed_number,
    try_timestamptz((data ->> 'transfer_date'::text)) AS transfer_date,
    (data ->> 'sales_rep'::text) AS sales_rep,
    (data -> 'notes'::text) AS notes
   FROM records
  WHERE (model_id = '5a1e0ffe-0000-4000-8000-000000000004'::uuid);
CREATE OR REPLACE VIEW public."v_phone_calls" WITH (security_invoker=true) AS
 SELECT id,
    created_at,
    updated_at,
    model_id,
    (data ->> 'call_id'::text) AS call_id,
    (data ->> 'direction'::text) AS direction,
    (data ->> 'status'::text) AS status,
    (data ->> 'customer_phone'::text) AS customer_phone,
    try_numeric((data ->> 'duration_seconds'::text)) AS duration_seconds,
    try_timestamptz((data ->> 'call_time'::text)) AS call_time,
    (data ->> 'agent_name'::text) AS agent_name,
    (data ->> 'dtmf_digit'::text) AS dtmf_digit,
    (data ->> 'dtmf_label'::text) AS dtmf_label,
    (data ->> 'sentiment'::text) AS sentiment,
    (data ->> 'ai_summary'::text) AS ai_summary,
    try_timestamptz((data ->> 'pickup_time'::text)) AS pickup_time,
    try_timestamptz((data ->> 'hangup_time'::text)) AS hangup_time,
    (data ->> 'recording_url'::text) AS recording_url,
    (data ->> 'client_link'::text) AS client_link,
    (data ->> 'transcription_text'::text) AS transcription_text
   FROM records
  WHERE (model_id = '1ef36cc7-a5bb-4fdc-b3ef-9fc965c2b2d4'::uuid);
CREATE OR REPLACE VIEW public."v_project_details" WITH (security_invoker=true) AS
 SELECT id,
    created_at,
    updated_at,
    model_id,
    (data ->> 'project_id'::text) AS project_id,
    (data ->> 'hero_image_url'::text) AS hero_image_url,
    (data ->> 'gallery_image_1'::text) AS gallery_image_1,
    (data ->> 'gallery_image_2'::text) AS gallery_image_2,
    (data ->> 'gallery_image_3'::text) AS gallery_image_3,
    (data ->> 'gallery_image_4'::text) AS gallery_image_4,
    (data ->> 'gallery_image_5'::text) AS gallery_image_5,
    (data ->> 'gallery_image_6'::text) AS gallery_image_6,
    (data ->> 'gallery_image_7'::text) AS gallery_image_7,
    (data ->> 'gallery_image_8'::text) AS gallery_image_8,
    (data ->> 'agent_whatsapp'::text) AS agent_whatsapp,
    try_boolean((data ->> 'show_units'::text)) AS show_units
   FROM records
  WHERE (model_id = '1194e916-78c5-4542-9035-23f15e968739'::uuid);
CREATE OR REPLACE VIEW public."v_project_officers" WITH (security_invoker=true) AS
 SELECT id,
    created_at,
    updated_at,
    model_id,
    (data ->> 'name'::text) AS name,
    (data ->> 'phone'::text) AS phone,
    (data ->> 'developer'::text) AS developer,
    (data ->> 'projects'::text) AS projects,
    try_boolean((data ->> 'is_active'::text)) AS is_active,
    (data ->> 'notes'::text) AS notes,
    (data ->> 'marketer'::text) AS marketer
   FROM records
  WHERE (model_id = '026855a4-02cb-41de-b9b5-91c0eee331a9'::uuid);
CREATE OR REPLACE VIEW public."v_prompt_snippets" WITH (security_invoker=true) AS
 SELECT id,
    created_at,
    updated_at,
    model_id,
    (data ->> 'title'::text) AS title,
    (data ->> 'category'::text) AS category,
    (data ->> 'text'::text) AS text,
    (data ->> 'images'::text) AS images
   FROM records
  WHERE (model_id = 'fd5bab91-50a8-41e9-a733-bce2592559f3'::uuid);
CREATE OR REPLACE VIEW public."v_real_estate_offices" WITH (security_invoker=true) AS
 SELECT id,
    created_at,
    updated_at,
    model_id,
    (data ->> 'office_name'::text) AS office_name,
    (data ->> 'broker_type'::text) AS broker_type,
    (data ->> 'mobile_number'::text) AS mobile_number,
    (data ->> 'street'::text) AS street,
    (data ->> 'email'::text) AS email,
    (data ->> 'location'::text) AS location
   FROM records
  WHERE (model_id = '62256164-281b-4f1f-85a8-a3dac40b9ae9'::uuid);
CREATE OR REPLACE VIEW public."v_reel_scripts" WITH (security_invoker=true) AS
 SELECT id,
    created_at,
    updated_at,
    model_id,
    (data ->> 'title'::text) AS title,
    (data ->> 'project'::text) AS project,
    (data ->> 'status'::text) AS status,
    (data ->> 'reel_idea'::text) AS reel_idea,
    (data ->> 'objective'::text) AS objective,
    (data ->> 'target_audience'::text) AS target_audience,
    (data ->> 'key_message'::text) AS key_message,
    (data ->> 'hook'::text) AS hook,
    (data ->> 'angle'::text) AS angle,
    (data -> 'script_table'::text) AS script_table,
    (data ->> 'cta'::text) AS cta,
    (data ->> 'alt_hooks'::text) AS alt_hooks,
    (data ->> 'approval_status'::text) AS approval_status,
    (data -> 'review_comments'::text) AS review_comments,
    (data -> 'production_notes'::text) AS production_notes
   FROM records
  WHERE (model_id = '7c0ffee1-5cab-4b0a-9d3e-12ab34cd56ef'::uuid);
CREATE OR REPLACE VIEW public."v_reservations" WITH (security_invoker=true) AS
 SELECT id,
    created_at,
    updated_at,
    model_id,
    (data ->> 'client_id'::text) AS client_id,
    (data ->> 'offer_id'::text) AS offer_id,
    (data ->> 'project_id'::text) AS project_id,
    (data ->> 'unit_id'::text) AS unit_id,
    try_numeric((data ->> 'reservation_amount'::text)) AS reservation_amount,
    (data ->> 'payment_status'::text) AS payment_status,
    try_timestamptz((data ->> 'reservation_date'::text)) AS reservation_date,
    (data ->> 'sales_rep'::text) AS sales_rep,
    (data -> 'notes'::text) AS notes
   FROM records
  WHERE (model_id = '5a1e0ffe-0000-4000-8000-000000000002'::uuid);
CREATE OR REPLACE VIEW public."v_sales_tasks" WITH (security_invoker=true) AS
 SELECT id,
    created_at,
    updated_at,
    model_id,
    (data ->> 'task_number'::text) AS task_number,
    (data ->> 'title'::text) AS title,
    (data ->> 'task_kind'::text) AS task_kind,
    (data ->> 'task_status'::text) AS task_status,
    (data ->> 'assignee'::text) AS assignee,
    try_timestamptz((data ->> 'due_date'::text)) AS due_date,
    (data ->> 'details'::text) AS details,
    (data ->> 'client_id'::text) AS client_id,
    (data ->> 'request_id'::text) AS request_id,
    (data ->> 'task_result'::text) AS task_result,
    (data ->> 'found_option'::text) AS found_option,
    (data ->> 'lost_reason'::text) AS lost_reason,
    (data ->> 'outcome_notes'::text) AS outcome_notes,
    (data ->> 'completed_by_user'::text) AS completed_by_user,
    try_timestamptz((data ->> 'completed_at'::text)) AS completed_at,
    (data ->> 'creation_source'::text) AS creation_source
   FROM records
  WHERE (model_id = '5a1e7a50-0000-4000-8000-000000000001'::uuid);
CREATE OR REPLACE VIEW public."v_site_settings" WITH (security_invoker=true) AS
 SELECT id,
    created_at,
    updated_at,
    model_id,
    (data ->> 'brand_name_ar'::text) AS brand_name_ar,
    (data ->> 'brand_name_en'::text) AS brand_name_en,
    (data ->> 'nav_home'::text) AS nav_home,
    (data ->> 'nav_projects'::text) AS nav_projects,
    (data ->> 'nav_map'::text) AS nav_map,
    (data ->> 'nav_cta'::text) AS nav_cta,
    (data ->> 'hero_bg_image_url'::text) AS hero_bg_image_url,
    (data ->> 'journey_headline'::text) AS journey_headline,
    (data ->> 'cap_headline'::text) AS cap_headline,
    (data ->> 'services_headline'::text) AS services_headline,
    (data ->> 'footer_brand_ar'::text) AS footer_brand_ar,
    (data ->> 'footer_brand_en'::text) AS footer_brand_en,
    (data ->> 'footer_tagline_ar'::text) AS footer_tagline_ar,
    (data ->> 'footer_tagline_2'::text) AS footer_tagline_2,
    (data ->> 'footer_contact_heading'::text) AS footer_contact_heading,
    (data ->> 'address_ar'::text) AS address_ar,
    (data ->> 'address_en'::text) AS address_en,
    (data ->> 'contact_phone'::text) AS contact_phone,
    (data ->> 'contact_email'::text) AS contact_email,
    (data ->> 'footer_hours_heading'::text) AS footer_hours_heading,
    (data ->> 'hours_ar'::text) AS hours_ar,
    (data ->> 'hours_weekend'::text) AS hours_weekend,
    (data ->> 'footer_social_heading'::text) AS footer_social_heading,
    (data ->> 'linkedin_url'::text) AS linkedin_url,
    (data ->> 'tiktok_url'::text) AS tiktok_url,
    (data ->> 'instagram_url'::text) AS instagram_url,
    (data ->> 'whatsapp_phone'::text) AS whatsapp_phone,
    (data ->> 'footer_copyright'::text) AS footer_copyright,
    (data ->> 'footer_back_to_top'::text) AS footer_back_to_top,
    (data ->> 'card_status_field'::text) AS card_status_field,
    (data ->> 'card_chip1_field'::text) AS card_chip1_field,
    (data ->> 'card_chip2_field'::text) AS card_chip2_field,
    (data ->> 'card_chip3_field'::text) AS card_chip3_field,
    (data ->> 'card_price_field'::text) AS card_price_field,
    (data ->> 'card_cta_url_field'::text) AS card_cta_url_field,
    (data ->> 'proj_card_image_field'::text) AS proj_card_image_field,
    (data ->> 'proj_card_title_field'::text) AS proj_card_title_field,
    (data ->> 'proj_card_subtitle_field'::text) AS proj_card_subtitle_field,
    (data ->> 'proj_card_status_field'::text) AS proj_card_status_field,
    (data ->> 'proj_card_chip1_field'::text) AS proj_card_chip1_field,
    (data ->> 'proj_card_chip2_field'::text) AS proj_card_chip2_field,
    (data ->> 'proj_card_price_field'::text) AS proj_card_price_field,
    (data ->> 'proj_card_cta_url_field'::text) AS proj_card_cta_url_field,
    (data ->> 'unit_card_image_field'::text) AS unit_card_image_field,
    (data ->> 'unit_card_title_field'::text) AS unit_card_title_field,
    (data ->> 'unit_card_subtitle_field'::text) AS unit_card_subtitle_field,
    (data ->> 'unit_card_status_field'::text) AS unit_card_status_field,
    (data ->> 'unit_card_badge_field'::text) AS unit_card_badge_field,
    (data ->> 'unit_card_price_field'::text) AS unit_card_price_field,
    (data ->> 'unit_card_spec1_field'::text) AS unit_card_spec1_field,
    (data ->> 'unit_card_spec2_field'::text) AS unit_card_spec2_field,
    (data ->> 'unit_card_spec3_field'::text) AS unit_card_spec3_field
   FROM records
  WHERE (model_id = '0fcb55a5-f7e7-452f-90db-d05c728798c2'::uuid);
CREATE OR REPLACE VIEW public."v_source_field_status" WITH (security_invoker=true) AS
 WITH active_map AS (
         SELECT DISTINCT ON (source_field_mappings.platform, source_field_mappings.source_path) source_field_mappings.platform,
            source_field_mappings.source_path,
            source_field_mappings.contract_version,
            source_field_mappings.status,
            source_field_mappings.canonical_field,
            source_field_mappings.reviewer,
            source_field_mappings.reason,
            source_field_mappings.decided_at
           FROM source_field_mappings
          ORDER BY source_field_mappings.platform, source_field_mappings.source_path, source_field_mappings.contract_version DESC
        )
 SELECT c.platform,
    c.source_path,
    c.source_label,
    c.page_section,
    c.raw_data_type,
    c.language,
    c.occurrence_count,
    c.last_seen,
    c.example_values,
    COALESCE(m.status, 'unresolved'::text) AS authoritative_status,
    m.canonical_field,
    m.reviewer,
    m.reason,
    m.decided_at,
    g.status AS gap_status,
    g.criticality,
    g.affected_record_count,
    g.replayable
   FROM ((source_field_catalog c
     LEFT JOIN active_map m USING (platform, source_path))
     LEFT JOIN schema_gap_events g ON (((g.platform = c.platform) AND (g.source_path = c.source_path) AND (g.contract_version = c.contract_version))));
CREATE OR REPLACE VIEW public."v_targeted_projects" WITH (security_invoker=true) AS
 SELECT id,
    created_at,
    updated_at,
    model_id,
    (data ->> 'project_name'::text) AS project_name,
    (data ->> 'developer'::text) AS developer,
    (data ->> 'priority'::text) AS priority,
    try_timestamptz((data ->> 'target_date'::text)) AS target_date,
    (data ->> 'contact_person'::text) AS contact_person,
    (data ->> 'contact_phone'::text) AS contact_phone,
    (data ->> 'notes'::text) AS notes
   FROM records
  WHERE (model_id = '8550651a-8d65-4e4d-a842-c800be336f78'::uuid);
CREATE OR REPLACE VIEW public."v_tasks" WITH (security_invoker=true) AS
 SELECT id,
    created_at,
    updated_at,
    model_id,
    (data ->> 'task'::text) AS task,
    try_timestamptz((data ->> 'task_date'::text)) AS task_date,
    (data ->> 'project'::text) AS project,
    (data ->> 'files'::text) AS files,
    (data -> 'task_updates'::text) AS task_updates,
    (data ->> 'task_number'::text) AS task_number,
    (data ->> 'links'::text) AS links,
    try_boolean((data ->> 'completed'::text)) AS completed,
    (data ->> 'reviewer'::text) AS reviewer,
    (data ->> 'task_status'::text) AS task_status,
    (data ->> 'responsible_officer'::text) AS responsible_officer
   FROM records
  WHERE (model_id = '70396cc3-a246-4c2d-9653-dc1a208b9001'::uuid);
CREATE OR REPLACE VIEW public."v_tracked_link_engagement" WITH (security_invoker=true) AS
 WITH agg AS (
         SELECT e.link_id,
            count(DISTINCT e.session_id) FILTER (WHERE (e.kind = 'view'::text)) AS sessions,
            count(DISTINCT ((e.created_at AT TIME ZONE 'Asia/Riyadh'::text))::date) FILTER (WHERE (e.kind = 'view'::text)) AS open_days,
            min(e.created_at) AS first_open_at,
            max(e.created_at) AS last_activity_at,
            count(DISTINCT e.item) FILTER (WHERE (e.kind = 'photo_open'::text)) AS photos_opened,
            count(DISTINCT e.item) FILTER (WHERE (e.kind = ANY (ARRAY['video_play'::text, 'video_progress'::text]))) AS videos_played,
            COALESCE(max(e.value) FILTER (WHERE (e.kind = 'video_progress'::text)), (0)::numeric) AS max_video_pct,
            COALESCE(sum(e.value) FILTER (WHERE ((e.kind = 'time'::text) AND (e.section = 'photos'::text))), (0)::numeric) AS photos_seconds,
            COALESCE(sum(e.value) FILTER (WHERE ((e.kind = 'time'::text) AND (e.section = 'videos'::text))), (0)::numeric) AS videos_seconds,
            COALESCE(sum(e.value) FILTER (WHERE ((e.kind = 'time'::text) AND (e.section = 'brochure'::text))), (0)::numeric) AS brochure_seconds,
            COALESCE(sum(e.value) FILTER (WHERE ((e.kind = 'time'::text) AND (e.section = ANY (ARRAY['units'::text, 'unit'::text])))), (0)::numeric) AS units_seconds,
            count(DISTINCT e.item) FILTER (WHERE (e.kind = 'brochure_page'::text)) AS brochure_pages,
            count(DISTINCT e.item) FILTER (WHERE (e.kind = 'unit_open'::text)) AS units_opened,
            array_remove(array_agg(DISTINCT e.item) FILTER (WHERE (e.kind = 'unit_open'::text)), NULL::text) AS unit_ids_opened,
            bool_or((e.kind = 'map_open'::text)) AS opened_map,
            array_remove(array_agg(DISTINCT e.section) FILTER (WHERE (e.kind = 'view'::text)), NULL::text) AS sections_opened,
            (array_agg(e.item ORDER BY e.created_at DESC) FILTER (WHERE ((e.kind = 'units_filter'::text) AND (e.item IS NOT NULL))))[1] AS last_units_filter
           FROM tracked_link_events e
          GROUP BY e.link_id
        )
 SELECT l.id AS link_id,
    l.token,
    l.project_id,
    l.unit_id,
    l.chat_wid,
    l.conversation_record_id,
    l.client_id,
    l.sent_via,
    l.sections,
    l.created_at,
    COALESCE(a.sessions, (0)::bigint) AS sessions,
    COALESCE(a.open_days, (0)::bigint) AS open_days,
    a.first_open_at,
    a.last_activity_at,
    COALESCE(a.photos_opened, (0)::bigint) AS photos_opened,
    COALESCE(a.videos_played, (0)::bigint) AS videos_played,
    COALESCE(a.max_video_pct, (0)::numeric) AS max_video_pct,
    COALESCE(a.photos_seconds, (0)::numeric) AS photos_seconds,
    COALESCE(a.videos_seconds, (0)::numeric) AS videos_seconds,
    COALESCE(a.brochure_seconds, (0)::numeric) AS brochure_seconds,
    COALESCE(a.brochure_pages, (0)::bigint) AS brochure_pages,
    COALESCE(a.units_seconds, (0)::numeric) AS units_seconds,
    COALESCE(a.units_opened, (0)::bigint) AS units_opened,
    COALESCE(a.unit_ids_opened, '{}'::text[]) AS unit_ids_opened,
    COALESCE(a.opened_map, false) AS opened_map,
    COALESCE(a.sections_opened, '{}'::text[]) AS sections_opened,
    tracked_interest_score((a.sessions)::integer, (a.photos_opened)::integer, (a.videos_played)::integer, a.max_video_pct, a.brochure_seconds, (a.brochure_pages)::integer, a.opened_map, (a.open_days)::integer, (a.photos_seconds + a.videos_seconds), (a.units_opened)::integer, a.units_seconds) AS score,
    a.last_units_filter
   FROM (tracked_links l
     LEFT JOIN agg a ON ((a.link_id = l.id)));
CREATE OR REPLACE VIEW public."v_translation_blocked" WITH (security_invoker=true) AS
 SELECT u.resource_kind,
    u.entity_id,
    u.model_id,
    m.name AS model_name,
    u.field_path,
    u.retry_count,
    u.blocked_at,
    u.block_reason,
    u.generation,
    "left"(u.source_excerpt, 120) AS source_excerpt
   FROM (translation_units u
     LEFT JOIN models m ON ((m.id = u.model_id)))
  WHERE (u.blocked_at IS NOT NULL)
  ORDER BY u.blocked_at DESC;
CREATE OR REPLACE VIEW public."v_unanswered_requests" WITH (security_invoker=true) AS
 SELECT id,
    created_at,
    updated_at,
    model_id,
    (data ->> 'client_id'::text) AS client_id,
    (data ->> 'client_name'::text) AS client_name,
    (data ->> 'client_mobile_number'::text) AS client_mobile_number,
    (data ->> 'client_preferences'::text) AS client_preferences,
    (data -> 'request_updates'::text) AS request_updates,
    (data ->> 'request_notes'::text) AS request_notes,
    (data ->> 'request_status'::text) AS request_status,
    (data ->> 'assigned_to'::text) AS assigned_to,
    try_timestamptz((data ->> 'target_date'::text)) AS target_date,
    (data ->> 'offices_contacted'::text) AS offices_contacted,
    (data ->> 'found_option'::text) AS found_option,
    try_timestamptz((data ->> 'closed_at'::text)) AS closed_at,
    (data ->> 'closed_reason'::text) AS closed_reason
   FROM records
  WHERE (model_id = 'da920a2c-43c2-4b82-9c39-ac36c4602e51'::uuid);
CREATE OR REPLACE VIEW public."v_unit_updates" WITH (security_invoker=true) AS
 SELECT id,
    created_at,
    updated_at,
    model_id,
    (data ->> 'project'::text) AS project,
    (data ->> 'update_frequency'::text) AS update_frequency,
    (data ->> 'source_type'::text) AS source_type,
    (data ->> 'source_url'::text) AS source_url,
    try_timestamptz((data ->> 'last_migrated_at'::text)) AS last_migrated_at,
    try_timestamptz((data ->> 'next_due'::text)) AS next_due,
    try_boolean((data ->> 'is_active'::text)) AS is_active,
    (data ->> 'migration_instructions'::text) AS migration_instructions,
    (data ->> 'migration_log'::text) AS migration_log,
    (data ->> 'auto_scope'::text) AS auto_scope,
    (data ->> 'stated_unit_type'::text) AS stated_unit_type,
    (data ->> 'stated_unit_type_source'::text) AS stated_unit_type_source
   FROM records
  WHERE (model_id = 'aa10c001-2026-4824-9000-000000000001'::uuid);
CREATE OR REPLACE VIEW public."v_units" WITH (security_invoker=true) AS
 SELECT id,
    created_at,
    updated_at,
    model_id,
    (data ->> 'project_id'::text) AS project_id,
    (data ->> 'developer_id'::text) AS developer_id,
    (data ->> 'unit_code'::text) AS unit_code,
    try_numeric((data ->> 'unit_number'::text)) AS unit_number,
    (data ->> 'unit_model'::text) AS unit_model,
    (data ->> 'building_number'::text) AS building_number,
    (data ->> 'block'::text) AS block,
    (data ->> 'developer_unit_code'::text) AS developer_unit_code,
    (data ->> 'unit_source'::text) AS unit_source,
    (data ->> 'source_office_id'::text) AS source_office_id,
    (data ->> 'source_request_id'::text) AS source_request_id,
    (data ->> 'unit_status'::text) AS unit_status,
    try_numeric((data ->> 'total_price'::text)) AS total_price,
    try_timestamptz((data ->> 'project_opening_date'::text)) AS project_opening_date,
    (data -> 'payment_plans'::text) AS payment_plans,
    (data ->> 'unit_type'::text) AS unit_type,
    try_numeric((data ->> 'bedrooms'::text)) AS bedrooms,
    try_numeric((data ->> 'bathrooms'::text)) AS bathrooms,
    (data ->> 'floor'::text) AS floor,
    (data -> 'unit_components'::text) AS unit_components,
    (data -> 'facade'::text) AS facade,
    (data ->> 'elevator_status'::text) AS elevator_status,
    (data -> 'parking_space'::text) AS parking_space,
    (data ->> 'view'::text) AS view,
    try_numeric((data ->> 'unit_area'::text)) AS unit_area,
    try_numeric((data ->> 'private_area'::text)) AS private_area,
    try_numeric((data ->> 'total_area'::text)) AS total_area,
    try_numeric((data ->> 'yard_area'::text)) AS yard_area,
    try_numeric((data ->> 'deed_area'::text)) AS deed_area,
    try_numeric((data ->> 'balcony_area'::text)) AS balcony_area,
    try_numeric((data ->> 'terrace_area'::text)) AS terrace_area,
    (data ->> 'project_location'::text) AS project_location,
    (data ->> 'location_url'::text) AS location_url,
    (data ->> 'street_width'::text) AS street_width,
    (data ->> 'office_unit_location'::text) AS office_unit_location,
    (data ->> 'unit_plan'::text) AS unit_plan,
    (data ->> 'unit_brochure'::text) AS unit_brochure,
    (data ->> 'project_brochure'::text) AS project_brochure,
    (data ->> 'notes'::text) AS notes,
    (data ->> 'source_currency'::text) AS source_currency,
    try_numeric((data ->> 'source_price'::text)) AS source_price,
    try_numeric((data ->> 'source_fx_rate'::text)) AS source_fx_rate,
    (data ->> 'source_area_unit'::text) AS source_area_unit,
    try_numeric((data ->> 'source_total_area'::text)) AS source_total_area,
    try_numeric((data ->> 'source_net_area'::text)) AS source_net_area,
    try_numeric((data ->> 'source_terrace_area'::text)) AS source_terrace_area,
    try_numeric((data ->> 'source_balcony_area'::text)) AS source_balcony_area,
    (data ->> 'source_floor'::text) AS source_floor,
    (data ->> 'source_unit_type'::text) AS source_unit_type,
    (data ->> 'source_file'::text) AS source_file,
    try_timestamptz((data ->> 'source_synced_at'::text)) AS source_synced_at,
    (data ->> 'source_view'::text) AS source_view
   FROM records
  WHERE (model_id = '7ca3014d-f658-418e-9c53-2d279c97f009'::uuid);
CREATE OR REPLACE VIEW public."v_visits" WITH (security_invoker=true) AS
 SELECT id,
    created_at,
    updated_at,
    model_id,
    (data ->> 'phone'::text) AS phone,
    (data ->> 'name'::text) AS name,
    try_timestamptz((data ->> 'scheduled_datetime'::text)) AS scheduled_datetime,
    (data ->> 'project_id'::text) AS project_id,
    (data ->> 'sales_representative'::text) AS sales_representative,
    (data -> 'visit_notes'::text) AS visit_notes,
    (data ->> 'units'::text) AS units,
    (data ->> 'client_id'::text) AS client_id,
    (data ->> 'source_followup_id'::text) AS source_followup_id,
    (data ->> 'rating_token'::text) AS rating_token,
    try_numeric((data ->> 'visit_rating'::text)) AS visit_rating,
    try_timestamptz((data ->> 'rated_at'::text)) AS rated_at,
    (data ->> 'visit_result'::text) AS visit_result
   FROM records
  WHERE (model_id = '372ed642-3753-40b4-9dd7-e8390f91b1f8'::uuid);
CREATE OR REPLACE VIEW public."v_website_public" WITH (security_invoker=true) AS
 SELECT ur.id AS record_id,
    ur.model_id,
    w.field_path,
    (ur.data ->> w.field_path) AS value_source,
        CASE
            WHEN ('ar'::text = ANY (w.langs)) THEN COALESCE(( SELECT v.display_text
               FROM (translation_variants v
                 JOIN translation_units u USING (resource_kind, entity_id, field_path))
              WHERE ((v.resource_kind = 'record'::text) AND (v.entity_id = ur.id) AND (v.field_path = w.field_path) AND (v.lang = 'ar'::text) AND (v.role = 'target'::text) AND (v.state = ANY (ARRAY['translated'::text, 'approved'::text])) AND (v.generation = u.generation))),
            CASE
                WHEN ((ur.data ->> w.field_path) ~ '[؀-ۿ]'::text) THEN (ur.data ->> w.field_path)
                ELSE NULL::text
            END)
            ELSE NULL::text
        END AS value_ar,
        CASE
            WHEN ('en'::text = ANY (w.langs)) THEN COALESCE(( SELECT v.display_text
               FROM (translation_variants v
                 JOIN translation_units u USING (resource_kind, entity_id, field_path))
              WHERE ((v.resource_kind = 'record'::text) AND (v.entity_id = ur.id) AND (v.field_path = w.field_path) AND (v.lang = 'en'::text) AND (v.role = 'target'::text) AND (v.state = ANY (ARRAY['translated'::text, 'approved'::text])) AND (v.generation = u.generation))),
            CASE
                WHEN ((ur.data ->> w.field_path) !~ '[؀-ۿ]'::text) THEN (ur.data ->> w.field_path)
                ELSE NULL::text
            END)
            ELSE NULL::text
        END AS value_en
   FROM (unified_records ur
     JOIN website_publish_fields w ON (((w.resource_kind = 'record'::text) AND (w.scope_id = ur.model_id))))
  WHERE (COALESCE(((ur.data ->> 'is_public'::text))::boolean, false) = true);
CREATE OR REPLACE VIEW public."workflow_runner_action_support" WITH (security_invoker=true) AS
 WITH acts AS (
         SELECT w.id AS workflow_id,
            COALESCE(w.label_en, w.label_ar) AS workflow_name,
            w.trigger_model_id AS model_id,
            w.trigger_event,
            w.is_active,
            (a.value ->> 'id'::text) AS action_id,
            (a.value ->> 'type'::text) AS action_type
           FROM workflows w,
            LATERAL jsonb_array_elements(COALESCE(w.branches, '[]'::jsonb)) br(value),
            LATERAL jsonb_array_elements(COALESCE((br.value -> 'actions'::text), '[]'::jsonb)) a(value)
        UNION
         SELECT w.id,
            COALESCE(w.label_en, w.label_ar) AS "coalesce",
            w.trigger_model_id,
            w.trigger_event,
            w.is_active,
            (a.value ->> 'id'::text),
            (a.value ->> 'type'::text)
           FROM workflows w,
            LATERAL jsonb_array_elements(COALESCE(w.actions, '[]'::jsonb)) a(value)
        )
 SELECT DISTINCT workflow_id,
    workflow_name,
    model_id,
    trigger_event,
    is_active,
    action_id,
    action_type,
        CASE
            WHEN (action_type = ANY (ARRAY['create_record'::text, 'update_record'::text, 'send_whatsapp_message'::text])) THEN 'supported'::text
            ELSE 'unsupported_in_runner_v1'::text
        END AS runner_support_status
   FROM acts;

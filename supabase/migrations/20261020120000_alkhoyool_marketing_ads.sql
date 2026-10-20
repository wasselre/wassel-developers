-- Paid ads in the dashboards' Marketing tab (owner request, 20 October 2026:
-- "we have launched paid ads campaigns, add their analytics to the marketing
-- dashboard"). One read-only function joins Meta's numbers (imported every 15
-- minutes by Meta ID, 20261019230000) with what the app knows of the people
-- each ad brought (alk_ad_leads, 20261019180000):
--
-- alk_marketing_ads(p_from, p_to) -> {
--   currency, updated_at, from, to (days in the ad account's time zone),
--   totals: {now, before}  -- before = the same number of days just before
--     spend, impressions, reach (sum of daily reach), link_clicks,
--     conversations (WhatsApp conversations started, Meta), first_replies,
--     leads (people the app recorded from an ad), new_clients, booked, visited,
--     reserved (by those people, after they arrived from the ad)
--   campaigns: per campaign with spend or leads in the period, or active
--   ads:       per ad, the same numbers, with its ad set and status
--   daily:     per day: spend, conversations, leads
-- }
-- Leads count people the app recorded from an ad (an ad's ManyChat tag); an ad
-- whose tag is not linked in the app shows Meta's numbers with no leads.
-- For anyone in Sales or Marketing, and administrators.
BEGIN;

CREATE FUNCTION public.alk_marketing_ads(p_from timestamptz, p_to timestamptz DEFAULT now()) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE
  me uuid := alkhoyool_private.ad_leads_reader();
  s alkhoyool_private.meta_insights_state;
  tz text; f date; t date; n integer; pf date; pt date;
  m_a uuid := (SELECT id FROM public.models WHERE name = 'appointments');
  m_v uuid := (SELECT id FROM public.models WHERE name = 'visits');
  m_r uuid := (SELECT id FROM public.models WHERE name = 'reservations');
  out jsonb;
BEGIN
  SELECT * INTO s FROM alkhoyool_private.meta_insights_state WHERE singleton;
  tz := coalesce(s.timezone, 'Asia/Riyadh');
  f := (p_from AT TIME ZONE tz)::date; t := (coalesce(p_to, now()) AT TIME ZONE tz)::date;
  IF t < f OR t - f > 400 THEN RAISE EXCEPTION 'invalid_period'; END IF;
  n := t - f + 1; pf := f - n; pt := f - 1;

  WITH leads AS MATERIALIZED (
    -- people the app recorded from an ad, in either window, with what they did after
    SELECT l.meta_ad_id, o.campaign_meta_id, l.client_id, l.new_client, l.event_at,
           CASE WHEN (l.event_at AT TIME ZONE tz)::date BETWEEN f AND t THEN 'now' ELSE 'before' END AS w,
           (l.event_at AT TIME ZONE tz)::date AS day,
           EXISTS (SELECT 1 FROM public.records a WHERE a.model_id = m_a AND NOT a.data ? 'source_import' AND a.created_at >= l.event_at
                     AND alkhoyool_private.sales_id(a.data->'client_id') = l.client_id::text) AS booked,
           EXISTS (SELECT 1 FROM public.records v WHERE v.model_id = m_v AND NOT v.data ? 'source_import' AND v.created_at >= l.event_at
                     AND alkhoyool_private.sales_id(v.data->'client_id') = l.client_id::text) AS visited,
           EXISTS (SELECT 1 FROM public.records r WHERE r.model_id = m_r AND r.created_at >= l.event_at
                     AND alkhoyool_private.sales_id(r.data->'client_id') = l.client_id::text) AS reserved
      FROM public.alk_ad_leads l LEFT JOIN public.alk_meta_objects o ON o.meta_id = l.meta_ad_id AND o.level = 'ad'
     WHERE l.meta_ad_id IS NOT NULL AND l.client_id IS NOT NULL AND (l.event_at AT TIME ZONE tz)::date BETWEEN pf AND t),
  people AS (
    -- one row per person per window (a person who came twice counts once)
    SELECT w, client_id, bool_or(new_client) AS new_client, bool_or(booked) AS booked, bool_or(visited) AS visited, bool_or(reserved) AS reserved
      FROM leads GROUP BY 1, 2),
  daily AS MATERIALIZED (
    SELECT d.*, CASE WHEN d.day BETWEEN f AND t THEN 'now' ELSE 'before' END AS w
      FROM public.alk_meta_insights_daily d WHERE d.day BETWEEN pf AND t),
  meta_sums AS (
    SELECT w, sum(spend) AS spend, sum(impressions) AS impressions, sum(reach) AS reach, sum(link_clicks) AS link_clicks,
           sum(conversations) AS conversations, sum(first_replies) AS first_replies
      FROM daily WHERE level = 'campaign' GROUP BY 1),
  totals AS (
    SELECT k.w, jsonb_build_object(
      'spend', round(coalesce(m.spend, 0), 2), 'impressions', coalesce(m.impressions, 0), 'reach', coalesce(m.reach, 0),
      'link_clicks', coalesce(m.link_clicks, 0), 'conversations', coalesce(m.conversations, 0), 'first_replies', coalesce(m.first_replies, 0),
      'leads', (SELECT count(*) FROM people p WHERE p.w = k.w), 'new_clients', (SELECT count(*) FROM people p WHERE p.w = k.w AND p.new_client),
      'booked', (SELECT count(*) FROM people p WHERE p.w = k.w AND p.booked), 'visited', (SELECT count(*) FROM people p WHERE p.w = k.w AND p.visited),
      'reserved', (SELECT count(*) FROM people p WHERE p.w = k.w AND p.reserved)) AS v
      FROM (VALUES ('now'), ('before')) k(w) LEFT JOIN meta_sums m ON m.w = k.w),
  per AS (
    -- Meta's numbers and the app's people for one campaign or ad, this period
    SELECT d.level, d.meta_id, sum(d.spend) AS spend, sum(d.impressions) AS impressions, sum(d.link_clicks) AS link_clicks,
           sum(d.conversations) AS conversations, sum(d.first_replies) AS first_replies
      FROM daily d WHERE d.w = 'now' AND d.level IN ('campaign', 'ad') GROUP BY 1, 2),
  lead_per AS (
    SELECT 'ad' AS level, meta_ad_id AS meta_id, count(DISTINCT client_id) AS leads, count(DISTINCT client_id) FILTER (WHERE new_client) AS new_clients,
           count(DISTINCT client_id) FILTER (WHERE booked) AS booked, count(DISTINCT client_id) FILTER (WHERE visited) AS visited
      FROM leads WHERE w = 'now' GROUP BY 2
    UNION ALL
    SELECT 'campaign', campaign_meta_id, count(DISTINCT client_id), count(DISTINCT client_id) FILTER (WHERE new_client),
           count(DISTINCT client_id) FILTER (WHERE booked), count(DISTINCT client_id) FILTER (WHERE visited)
      FROM leads WHERE w = 'now' AND campaign_meta_id IS NOT NULL GROUP BY 2),
  rows AS (
    SELECT o.level, o.meta_id, o.name, o.effective_status AS status, o.campaign_meta_id, o.adset_meta_id,
           (SELECT x.name FROM public.alk_meta_objects x WHERE x.meta_id = o.adset_meta_id) AS adset,
           (SELECT x.name FROM public.alk_meta_objects x WHERE x.meta_id = o.campaign_meta_id) AS campaign,
           round(coalesce(p.spend, 0), 2) AS spend, coalesce(p.impressions, 0) AS impressions, coalesce(p.link_clicks, 0) AS link_clicks,
           coalesce(p.conversations, 0) AS conversations, coalesce(p.first_replies, 0) AS first_replies,
           coalesce(l.leads, 0) AS leads, coalesce(l.new_clients, 0) AS new_clients, coalesce(l.booked, 0) AS booked, coalesce(l.visited, 0) AS visited
      FROM public.alk_meta_objects o
      LEFT JOIN per p ON p.level = o.level AND p.meta_id = o.meta_id
      LEFT JOIN lead_per l ON l.level = o.level AND l.meta_id = o.meta_id
     WHERE o.level IN ('campaign', 'ad') AND (coalesce(p.spend, 0) > 0 OR coalesce(l.leads, 0) > 0 OR o.effective_status = 'ACTIVE')),
  days AS (
    SELECT g::date AS day,
           round(coalesce((SELECT sum(spend) FROM daily d WHERE d.level = 'campaign' AND d.day = g::date), 0), 2) AS spend,
           coalesce((SELECT sum(conversations) FROM daily d WHERE d.level = 'campaign' AND d.day = g::date), 0) AS conversations,
           (SELECT count(DISTINCT client_id) FROM leads l WHERE l.day = g::date) AS leads
      FROM generate_series(f, t, interval '1 day') g)
  SELECT jsonb_build_object(
    'currency', s.currency, 'updated_at', s.last_success_at, 'timezone', tz, 'from', f, 'to', t, 'before_from', pf, 'before_to', pt,
    'totals', (SELECT jsonb_object_agg(w, v) FROM totals),
    'campaigns', coalesce((SELECT jsonb_agg(to_jsonb(r) - 'level' - 'campaign_meta_id' - 'adset_meta_id' - 'adset' - 'campaign'
        ORDER BY (r.status = 'ACTIVE') DESC, r.spend DESC, r.name) FROM rows r WHERE r.level = 'campaign'), '[]'),
    'ads', coalesce((SELECT jsonb_agg(to_jsonb(r) - 'level' ORDER BY r.spend DESC, r.leads DESC, r.name) FROM rows r WHERE r.level = 'ad'), '[]'),
    'daily', coalesce((SELECT jsonb_agg(to_jsonb(d) ORDER BY d.day) FROM days d), '[]'))
  INTO out;
  RETURN out;
END $$;

REVOKE ALL ON FUNCTION public.alk_marketing_ads(timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.alk_marketing_ads(timestamptz, timestamptz) TO authenticated, service_role;

COMMIT;

-- Paid ads becomes a management screen.
--
-- app_paid_ads(from, to): every Meta campaign, ad set and ad with its status, its
-- budget and, for people holding performance.view, its results and the people it
-- brought. Reading the list needs campaigns.view.
--
-- app_meta_changes: one row per change a person asks for at Meta (pause, resume,
-- rename, budget), written before the request leaves and finished after Meta's
-- answer is read back. An unknown outcome stays visible and is only ever rechecked,
-- never sent again. One open change per object at a time.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE public.app_meta_changes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  meta_id text NOT NULL CHECK (meta_id ~ '^[0-9]{5,25}$'),
  level text NOT NULL CHECK (level IN ('campaign', 'adset', 'ad')),
  action text NOT NULL CHECK (action IN ('pause', 'resume', 'rename', 'budget')),
  before jsonb NOT NULL DEFAULT '{}'::jsonb,
  requested jsonb NOT NULL,
  status text NOT NULL DEFAULT 'attempted' CHECK (status IN ('attempted', 'confirmed', 'rejected', 'uncertain')),
  reason text,
  requested_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE UNIQUE INDEX app_meta_changes_one_open ON public.app_meta_changes (meta_id) WHERE status = 'attempted';
CREATE INDEX app_meta_changes_recent ON public.app_meta_changes (meta_id, created_at DESC);

ALTER TABLE public.app_meta_changes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_meta_changes FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.app_meta_changes TO authenticated;
GRANT ALL ON public.app_meta_changes TO service_role;
CREATE POLICY app_meta_changes_read ON public.app_meta_changes FOR SELECT TO authenticated
  USING ((SELECT app_private.has('marketing', 'campaigns.view')));

CREATE FUNCTION public.app_paid_ads(p_from date DEFAULT NULL, p_to date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE
  s app_private.meta_insights_state; tz text; t date; f date;
  results boolean := app_private.has('marketing', 'performance.view');
  out jsonb;
BEGIN
  IF NOT app_private.has('marketing', 'campaigns.view') THEN
    RAISE EXCEPTION 'Permission required: campaigns' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO s FROM app_private.meta_insights_state WHERE singleton;
  tz := coalesce(s.timezone, 'Asia/Riyadh');
  t := coalesce(p_to, (now() AT TIME ZONE tz)::date);
  f := coalesce(p_from, t - 29);
  IF t < f OR t - f > 400 THEN RAISE EXCEPTION 'Choose a period of up to 400 days' USING ERRCODE = 'WS422'; END IF;

  WITH sums AS (
    SELECT level, meta_id, sum(spend) AS spend, sum(impressions) AS impressions, sum(link_clicks) AS link_clicks,
           sum(conversations) AS conversations, sum(first_replies) AS first_replies
      FROM public.app_meta_insights_daily WHERE day BETWEEN f AND t GROUP BY 1, 2),
  people AS (
    SELECT l.meta_ad_id, o.adset_meta_id, o.campaign_meta_id, l.client_id, l.new_client
      FROM public.app_ad_leads l LEFT JOIN public.app_meta_objects o ON o.meta_id = l.meta_ad_id AND o.level = 'ad'
     WHERE l.meta_ad_id IS NOT NULL AND l.client_id IS NOT NULL AND (l.event_at AT TIME ZONE tz)::date BETWEEN f AND t),
  per_level AS (
    SELECT 'ad' AS level, meta_ad_id AS meta_id, client_id, new_client FROM people
    UNION ALL SELECT 'adset', adset_meta_id, client_id, new_client FROM people WHERE adset_meta_id IS NOT NULL
    UNION ALL SELECT 'campaign', campaign_meta_id, client_id, new_client FROM people WHERE campaign_meta_id IS NOT NULL),
  lead_sums AS (
    SELECT level, meta_id, count(DISTINCT client_id) AS leads, count(DISTINCT client_id) FILTER (WHERE new_client) AS new_clients
      FROM per_level GROUP BY 1, 2),
  local_campaigns AS (
    SELECT provider_id AS meta_id, campaign_id FROM public.app_meta_campaign_drafts WHERE provider_id IS NOT NULL
    UNION
    SELECT platform_campaign_id, campaign_id FROM public.mos_campaign_executions
     WHERE platform_campaign_id ~ '^[0-9]{5,25}$' AND archived_at IS NULL),
  rows AS (
    SELECT o.level, o.name, jsonb_build_object(
        'meta_id', o.meta_id, 'level', o.level, 'name', o.name, 'status', o.status, 'effective_status', o.effective_status,
        'objective', o.objective, 'optimization_goal', o.optimization_goal, 'daily_budget', o.daily_budget, 'lifetime_budget', o.lifetime_budget,
        'budget_remaining', o.budget_remaining, 'campaign_meta_id', o.campaign_meta_id, 'adset_meta_id', o.adset_meta_id, 'issues', o.issues,
        'app_campaign_id', (SELECT lc.campaign_id FROM local_campaigns lc WHERE lc.meta_id = coalesce(o.campaign_meta_id, o.meta_id) LIMIT 1),
        'open_change', (SELECT jsonb_build_object('id', c.id, 'action', c.action, 'status', c.status, 'created_at', c.created_at)
                          FROM public.app_meta_changes c WHERE c.meta_id = o.meta_id AND c.status IN ('attempted', 'uncertain')
                         ORDER BY c.created_at DESC LIMIT 1))
      || CASE WHEN results THEN jsonb_build_object(
        'spend', round(coalesce(p.spend, 0), 2), 'impressions', coalesce(p.impressions, 0), 'link_clicks', coalesce(p.link_clicks, 0),
        'conversations', coalesce(p.conversations, 0), 'first_replies', coalesce(p.first_replies, 0),
        'leads', coalesce(l.leads, 0), 'new_clients', coalesce(l.new_clients, 0)) ELSE '{}'::jsonb END AS row
      FROM public.app_meta_objects o
      LEFT JOIN sums p ON p.level = o.level AND p.meta_id = o.meta_id
      LEFT JOIN lead_sums l ON l.level = o.level AND l.meta_id = o.meta_id
     WHERE o.effective_status IS DISTINCT FROM 'DELETED')
  SELECT jsonb_build_object(
    'enabled', coalesce(s.enabled, false), 'currency', s.currency, 'timezone', tz, 'updated_at', s.last_success_at, 'from', f, 'to', t, 'results', results,
    'campaigns', coalesce((SELECT jsonb_agg(r.row ORDER BY (r.row->>'effective_status' = 'ACTIVE') DESC, r.name) FROM rows r WHERE r.level = 'campaign'), '[]'::jsonb),
    'adsets', coalesce((SELECT jsonb_agg(r.row ORDER BY r.name) FROM rows r WHERE r.level = 'adset'), '[]'::jsonb),
    'ads', coalesce((SELECT jsonb_agg(r.row ORDER BY (r.row->>'effective_status' = 'ACTIVE') DESC, r.name) FROM rows r WHERE r.level = 'ad'), '[]'::jsonb))
  INTO out;
  RETURN out;
END $$;
REVOKE ALL ON FUNCTION public.app_paid_ads(date, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_paid_ads(date, date) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

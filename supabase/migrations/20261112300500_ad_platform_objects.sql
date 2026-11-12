-- Generic non-Meta ad objects and daily numbers. Meta's existing tables are unchanged.
-- request_key is durable before a provider create; an unclear answer never authorizes a second create.
BEGIN;

CREATE TABLE public.app_ad_platform_objects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  platform text NOT NULL CHECK (platform IN ('meta', 'tiktok', 'snapchat', 'google_ads', 'linkedin', 'x')),
  kind text NOT NULL CHECK (kind IN ('campaign', 'ad_group', 'ad')),
  external_id text,
  parent text,
  campaign_ref text NOT NULL,
  status text NOT NULL,
  request_key text NOT NULL UNIQUE CHECK (char_length(request_key) BETWEEN 8 AND 200),
  currency text CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$'),
  lifetime_budget numeric CHECK (lifetime_budget IS NULL OR lifetime_budget > 0),
  creative_external_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX app_ad_platform_objects_external
  ON public.app_ad_platform_objects (platform, kind, external_id) WHERE external_id IS NOT NULL;
CREATE INDEX app_ad_platform_objects_campaign ON public.app_ad_platform_objects (platform, campaign_ref, kind);
CREATE INDEX app_ad_platform_objects_parent ON public.app_ad_platform_objects (platform, parent);

CREATE TABLE public.app_ad_insights_daily (
  platform text NOT NULL CHECK (platform IN ('meta', 'tiktok', 'snapchat', 'google_ads', 'linkedin', 'x')),
  external_id text NOT NULL,
  day date NOT NULL,
  spend numeric NOT NULL DEFAULT 0 CHECK (spend >= 0),
  impressions bigint NOT NULL DEFAULT 0 CHECK (impressions >= 0),
  clicks bigint NOT NULL DEFAULT 0 CHECK (clicks >= 0),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  PRIMARY KEY (platform, external_id, day)
);
CREATE INDEX app_ad_insights_daily_day ON public.app_ad_insights_daily (day, platform);

ALTER TABLE public.app_ad_platform_objects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_ad_insights_daily ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_ad_platform_objects, public.app_ad_insights_daily FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.app_ad_platform_objects, public.app_ad_insights_daily TO authenticated;
GRANT ALL ON public.app_ad_platform_objects, public.app_ad_insights_daily TO service_role;

CREATE POLICY campaigns_view_ad_platform_objects ON public.app_ad_platform_objects
  FOR SELECT TO authenticated USING ((SELECT app_private.has('marketing', 'campaigns.view')));
CREATE POLICY campaigns_view_ad_insights_daily ON public.app_ad_insights_daily
  FOR SELECT TO authenticated USING ((SELECT app_private.has('marketing', 'campaigns.view')));

COMMIT;

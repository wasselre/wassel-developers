-- Google Ads campaign edits (6 Dec 2026): change budget, add / pause / remove keywords, edit the responsive search ad.
--
-- 1. app_ad_platform_objects.budget_external_id keeps the id of the Google campaign budget that a campaign spends
--    from (customers/<customer>/campaignBudgets/<id>). New campaigns save it right after the paused create; older
--    ones look it up once from Google (campaign.campaign_budget) the first time someone opens or changes them.
--    A null value only means "not looked up yet". Other platforms leave it null.
-- 2. app_ad_platform_changes: one row per edit a person asks for at an ad platform, written before the request
--    leaves and finished after the platform's answer is read back, like app_meta_changes does for Meta. It is the
--    audit of who asked for which change, what it was before, and what the platform confirmed. One change per
--    campaign is open ('attempted') at a time, so two people can't send overlapping edits. requested_by holds the
--    signed-in person's auth id, as audit_log.actor_auth_uid does (no personal data is copied here).
--
-- Backward compatible: a nullable column and a new table. Nothing reads them until the code that uses them ships.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.app_ad_platform_objects
  ADD COLUMN budget_external_id text CHECK (budget_external_id IS NULL OR budget_external_id ~ '^[0-9]{1,20}$');

CREATE TABLE public.app_ad_platform_changes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  platform text NOT NULL CHECK (platform IN ('google_ads')),
  external_campaign_id text NOT NULL CHECK (external_campaign_id ~ '^[0-9]{1,20}$'),
  action text NOT NULL CHECK (action IN ('budget', 'keyword_add', 'keyword_pause', 'keyword_enable', 'keyword_remove', 'ad_edit')),
  before jsonb NOT NULL DEFAULT '{}'::jsonb,
  requested jsonb NOT NULL,
  status text NOT NULL DEFAULT 'attempted' CHECK (status IN ('attempted', 'confirmed', 'rejected', 'uncertain')),
  reason text CHECK (reason IS NULL OR char_length(reason) <= 300),
  requested_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE UNIQUE INDEX app_ad_platform_changes_one_open
  ON public.app_ad_platform_changes (platform, external_campaign_id) WHERE status = 'attempted';
CREATE INDEX app_ad_platform_changes_recent
  ON public.app_ad_platform_changes (platform, external_campaign_id, created_at DESC);

ALTER TABLE public.app_ad_platform_changes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_ad_platform_changes FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.app_ad_platform_changes TO authenticated;
GRANT ALL ON public.app_ad_platform_changes TO service_role;
CREATE POLICY campaigns_view_ad_platform_changes ON public.app_ad_platform_changes
  FOR SELECT TO authenticated USING ((SELECT app_private.has('marketing', 'campaigns.view')));

COMMIT;

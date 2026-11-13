-- B9: no REGA licence check and no Wassel ad review (owner decision, 13 November 2026).
-- Wassel's terms make each client responsible for its own licences, and Wassel does not approve its
-- clients' ads. The pre-flight before scheduling a post or turning a campaign on now judges only the
-- copy (banned promotional phrases) and the landing-page link.
--
-- No database function refused activation by itself: the app read app_marketing_compliance_context and
-- refused on its licence, first-campaign and review facts. This replaces that one function so it no
-- longer reads or returns any of them, and so ads.review (retired in the app) no longer opens it.
--
-- Add-only. Nothing is dropped or deleted: app_ad_reviews, app_campaign_rega, mos_content.rega_ad_licence,
-- the settings row and the review and licence functions stay with their old records; the app no longer
-- calls them. Same signature and return type as 20261112300600, so older callers keep working.
--
-- Release order: the B9 code ships first, then this migration. The extra keys isProperty = false,
-- hasApprovedReview = true and (for a campaign) approvedAmountSar = its amount exist only to soften any
-- window where this migration lands while the pre-B9 app is still live: that app would otherwise read
-- their absence as a property ad with no licence, or an unreviewed campaign, and block every post and
-- turn-on. With them it skips its licence and review rules. The B9 app ignores all three.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.app_marketing_compliance_context(p_kind text, p_ref text, p_platform text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $fn$
DECLARE
  c public.mos_content;
  campaign public.mos_campaigns;
  settings public.app_marketing_compliance_settings;
  project_id uuid;
  landing text;
  v_amount numeric;
BEGIN
  IF p_kind NOT IN ('post','campaign') OR NULLIF(btrim(p_ref),'') IS NULL
    OR p_platform NOT IN ('meta','instagram','facebook','tiktok','snapchat','google_ads','linkedin','x') THEN
    RAISE EXCEPTION 'Invalid compliance subject' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO settings FROM public.app_marketing_compliance_settings WHERE id = true;

  IF p_kind = 'post' THEN
    SELECT * INTO c FROM public.mos_content WHERE id = p_ref::uuid;
    IF c.id IS NULL OR NOT app_private.mk_content_visible(c.id) THEN
      RAISE EXCEPTION 'Permission required: content.view' USING ERRCODE = '42501';
    END IF;
    project_id := c.project_id;
    IF c.campaign_id IS NOT NULL THEN
      SELECT cm.project_id, cm.destination_url INTO project_id, landing FROM public.mos_campaigns cm WHERE cm.id = c.campaign_id;
      project_id := COALESCE(project_id, c.project_id);
    END IF;
    landing := COALESCE(NULLIF(c.data->>'landing_url',''), NULLIF(c.data->>'destination_url',''), NULLIF(landing,''));
    RETURN jsonb_build_object(
      'kind','post','contentId',c.id,'projectId',project_id,
      'captionText',COALESCE(c.data->'app_approval'->>'caption',c.data->>'caption',c.data->>'message',''),
      'landingUrl',landing,'subjectName',c.title,
      -- For the app deployed before B9 only (see the release-window note above).
      'isProperty',false,'hasApprovedReview',true,
      'settings',jsonb_build_object('banned_phrases',COALESCE(settings.banned_phrases,'{}'::text[]))
    );
  END IF;

  SELECT * INTO campaign FROM public.mos_campaigns WHERE id = p_ref::uuid;
  IF campaign.id IS NULL OR NOT app_private.sees('marketing','campaigns.view',campaign.created_by_user_id) THEN
    RAISE EXCEPTION 'Permission required: campaigns.view' USING ERRCODE = '42501';
  END IF;
  project_id := COALESCE(campaign.project_id,NULLIF(campaign.project_ids->>0,'')::uuid);
  v_amount := COALESCE(campaign.budget_total,NULLIF(campaign.requirements->>'lifetime_budget','')::numeric,
    NULLIF(campaign.requirements->'execution_settings'->>'lifetime_budget','')::numeric);
  landing := COALESCE(NULLIF(campaign.destination_url,''),NULLIF(campaign.requirements->'execution_settings'->>'destination_url',''));
  RETURN jsonb_build_object(
    'kind','campaign','campaignId',campaign.id,'projectId',project_id,
    'captionText',COALESCE(campaign.requirements->>'caption',campaign.requirements->'execution_settings'->>'caption',''),
    'landingUrl',landing,'amountSar',v_amount,'subjectName',campaign.name,
    -- For the app deployed before B9 only (see the release-window note above).
    'isProperty',false,'hasApprovedReview',true,'approvedAmountSar',v_amount,
    'settings',jsonb_build_object('banned_phrases',COALESCE(settings.banned_phrases,'{}'::text[]))
  );
END $fn$;
REVOKE ALL ON FUNCTION public.app_marketing_compliance_context(text,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_marketing_compliance_context(text,text,text) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

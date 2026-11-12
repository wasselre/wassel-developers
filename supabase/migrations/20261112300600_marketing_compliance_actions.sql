BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION public.app_marketing_rega_save(p_content uuid, p_licence text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $fn$
DECLARE
  normalized text;
BEGIN
  PERFORM app_private.mk_require('studio.approve');
  IF NOT app_private.mk_content_visible(p_content) THEN
    RAISE EXCEPTION 'Permission required: content.view' USING ERRCODE = '42501';
  END IF;
  normalized := NULLIF(btrim(translate(COALESCE(p_licence, ''), '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789')), '');
  IF normalized IS NOT NULL AND normalized !~ '^[0-9]{7,12}$' THEN
    RAISE EXCEPTION 'REGA licence must contain 7 to 12 digits only' USING ERRCODE = '22023';
  END IF;
  UPDATE public.mos_content SET rega_ad_licence = normalized WHERE id = p_content;
  RETURN jsonb_build_object('id', p_content, 'rega_ad_licence', normalized);
END $fn$;
REVOKE ALL ON FUNCTION public.app_marketing_rega_save(uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_marketing_rega_save(uuid,text) TO authenticated, service_role;

-- A campaign's ads are made at the platform, not always from Wassel content, so a campaign manager records
-- the licence the ads carry and confirms it is shown in them. Kept apart from mos_campaigns so no other
-- campaign save can overwrite it; who confirmed and when is kept.
CREATE TABLE public.app_campaign_rega (
  campaign_id uuid PRIMARY KEY REFERENCES public.mos_campaigns(id) ON DELETE CASCADE,
  licence text CHECK (licence IS NULL OR licence ~ '^[0-9]{7,12}$'),
  shown_in_ads boolean NOT NULL DEFAULT false,
  confirmed_by uuid,
  confirmed_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.app_campaign_rega ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_campaign_rega FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_campaign_rega TO service_role;

CREATE FUNCTION public.app_marketing_campaign_rega_confirm(p_campaign uuid, p_licence text, p_shown boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $fn$
DECLARE
  campaign public.mos_campaigns;
  normalized text;
BEGIN
  IF NOT app_private.has('marketing', 'campaigns.manage') THEN
    RAISE EXCEPTION 'Permission required: campaigns.manage' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO campaign FROM public.mos_campaigns WHERE id = p_campaign;
  IF campaign.id IS NULL OR NOT app_private.sees('marketing', 'campaigns.view', campaign.created_by_user_id) THEN
    RAISE EXCEPTION 'Permission required: campaigns.view' USING ERRCODE = '42501';
  END IF;
  normalized := NULLIF(btrim(translate(COALESCE(p_licence, ''), '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789')), '');
  IF normalized IS NOT NULL AND normalized !~ '^[0-9]{7,12}$' THEN
    RAISE EXCEPTION 'REGA licence must contain 7 to 12 digits only' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.app_campaign_rega(campaign_id, licence, shown_in_ads, confirmed_by, confirmed_at)
  VALUES (p_campaign, normalized, COALESCE(p_shown, false), app_private.app_user_id(), now())
  ON CONFLICT (campaign_id) DO UPDATE SET licence = EXCLUDED.licence, shown_in_ads = EXCLUDED.shown_in_ads,
    confirmed_by = EXCLUDED.confirmed_by, confirmed_at = EXCLUDED.confirmed_at;
  RETURN jsonb_build_object('campaignId', p_campaign, 'licence', normalized, 'shownInAds', COALESCE(p_shown, false));
END $fn$;
REVOKE ALL ON FUNCTION public.app_marketing_campaign_rega_confirm(uuid,text,boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_marketing_campaign_rega_confirm(uuid,text,boolean) TO authenticated, service_role;

CREATE FUNCTION public.app_marketing_compliance_context(p_kind text, p_ref text, p_platform text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $fn$
DECLARE
  c public.mos_content;
  campaign public.mos_campaigns;
  settings public.app_marketing_compliance_settings;
  project_id uuid;
  project_licence text;
  landing text;
  approved_review boolean;
  review public.app_ad_reviews;
  first_campaign boolean;
  v_amount numeric;
  picture boolean;
  cr public.app_campaign_rega;
  approved_amount numeric;
  threshold numeric;
BEGIN
  IF p_kind NOT IN ('post','campaign') OR NULLIF(btrim(p_ref),'') IS NULL
    OR p_platform NOT IN ('meta','instagram','facebook','tiktok','snapchat','google_ads','linkedin','x') THEN
    RAISE EXCEPTION 'Invalid compliance subject' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO settings FROM public.app_marketing_compliance_settings WHERE id = true;

  IF p_kind = 'post' THEN
    SELECT * INTO c FROM public.mos_content WHERE id = p_ref::uuid;
    IF c.id IS NULL OR NOT (app_private.mk_content_visible(c.id) OR app_private.has('marketing','ads.review')) THEN
      RAISE EXCEPTION 'Permission required: content.view' USING ERRCODE = '42501';
    END IF;
    project_id := c.project_id;
    IF c.campaign_id IS NOT NULL THEN
      SELECT cm.project_id, cm.destination_url INTO project_id, landing FROM public.mos_campaigns cm WHERE cm.id = c.campaign_id;
      project_id := COALESCE(project_id, c.project_id);
    END IF;
    IF project_id IS NOT NULL THEN
      SELECT NULLIF(btrim(r.data->>'rega_ad_licence'),'') INTO project_licence FROM public.records r
        JOIN public.models m ON m.id = r.model_id AND m.name = 'all_projects' WHERE r.id = project_id;
    END IF;
    landing := COALESCE(NULLIF(c.data->>'landing_url',''), NULLIF(c.data->>'destination_url',''), NULLIF(landing,''));
    picture := COALESCE(c.data->'app_approval'->'picture_has_rega' = 'true'::jsonb, false)
      OR COALESCE(c.data->'app_approval'->'rega_in_picture' = 'true'::jsonb, false)
      OR COALESCE(c.data->'picture_has_rega' = 'true'::jsonb, false)
      OR COALESCE(c.data->'rega_in_picture' = 'true'::jsonb, false);
    SELECT EXISTS(SELECT 1 FROM public.app_ad_reviews r WHERE r.subject_kind = p_kind AND r.subject_ref = p_ref AND r.platform = p_platform AND r.status = 'approved') INTO approved_review;
    SELECT * INTO review FROM public.app_ad_reviews r
      WHERE r.subject_kind = p_kind AND r.subject_ref = p_ref AND r.platform = p_platform
      ORDER BY r.created_at DESC, r.id DESC LIMIT 1;
    RETURN jsonb_build_object(
      'kind','post','isProperty',true,'contentId',c.id,'projectId',project_id,
      'regaLicence',COALESCE(c.rega_ad_licence,project_licence),
      'contentRegaLicence',c.rega_ad_licence,'projectRegaLicence',project_licence,
      'captionText',COALESCE(c.data->'app_approval'->>'caption',c.data->>'caption',c.data->>'message',''),
      'pictureHasRega',CASE WHEN picture THEN true ELSE NULL END,
      'landingUrl',landing,'hasApprovedReview',approved_review,'reviewStatus',review.status,'reviewReason',review.reason,
      'subjectName',c.title,
      'settings',jsonb_build_object('first_campaign_review',true,
        'review_threshold_sar',LEAST(COALESCE(settings.review_threshold_sar,5000),5000),
        'banned_phrases',COALESCE(settings.banned_phrases,'{}'::text[]))
    );
  END IF;

  SELECT * INTO campaign FROM public.mos_campaigns WHERE id = p_ref::uuid;
  IF campaign.id IS NULL OR NOT (app_private.sees('marketing','campaigns.view',campaign.created_by_user_id) OR app_private.has('marketing','ads.review')) THEN
    RAISE EXCEPTION 'Permission required: campaigns.view' USING ERRCODE = '42501';
  END IF;
  project_id := COALESCE(campaign.project_id,NULLIF(campaign.project_ids->>0,'')::uuid);
  IF project_id IS NOT NULL THEN
    SELECT NULLIF(btrim(r.data->>'rega_ad_licence'),'') INTO project_licence FROM public.records r
      JOIN public.models m ON m.id = r.model_id AND m.name = 'all_projects' WHERE r.id = project_id;
  END IF;
  -- First campaign: no other campaign has ever held budget or been approved by Wassel.
  SELECT NOT EXISTS(SELECT 1 FROM public.app_ad_holds h WHERE h.campaign_ref <> p_ref AND h.status IN ('open','closed'))
     AND NOT EXISTS(SELECT 1 FROM public.app_ad_reviews ar WHERE ar.subject_kind = 'campaign' AND ar.subject_ref <> p_ref AND ar.status = 'approved')
    INTO first_campaign;
  SELECT * INTO review FROM public.app_ad_reviews r
    WHERE r.subject_kind = p_kind AND r.subject_ref = p_ref AND r.platform = p_platform
    ORDER BY r.created_at DESC, r.id DESC LIMIT 1;
  v_amount := COALESCE(campaign.budget_total,NULLIF(campaign.requirements->>'lifetime_budget','')::numeric,
    NULLIF(campaign.requirements->'execution_settings'->>'lifetime_budget','')::numeric);
  landing := COALESCE(NULLIF(campaign.destination_url,''),NULLIF(campaign.requirements->'execution_settings'->>'destination_url',''));
  threshold := LEAST(COALESCE(settings.review_threshold_sar,5000),5000);
  -- An approval covers the amount it was given for; one recorded without an amount covers only amounts below
  -- the review threshold (a first campaign). The client and the server judge the platform's own budget
  -- against approvedAmountSar.
  SELECT max(r.amount) INTO approved_amount FROM public.app_ad_reviews r
   WHERE r.subject_kind = p_kind AND r.subject_ref = p_ref AND r.platform = p_platform AND r.status = 'approved';
  SELECT EXISTS(SELECT 1 FROM public.app_ad_reviews r WHERE r.subject_kind = p_kind AND r.subject_ref = p_ref AND r.platform = p_platform
    AND r.status = 'approved' AND ((r.amount IS NOT NULL AND r.amount >= COALESCE(v_amount, 0))
      OR (r.amount IS NULL AND COALESCE(v_amount, 0) < threshold))) INTO approved_review;
  SELECT * INTO cr FROM public.app_campaign_rega WHERE campaign_id = campaign.id;
  picture := COALESCE(cr.shown_in_ads, false)
    OR COALESCE(campaign.requirements->'picture_has_rega' = 'true'::jsonb,false)
    OR COALESCE(campaign.requirements->'rega_in_picture' = 'true'::jsonb,false);
  RETURN jsonb_build_object(
    'kind','campaign','isProperty',true,'campaignId',campaign.id,'projectId',project_id,
    'regaLicence',COALESCE(cr.licence,project_licence),'projectRegaLicence',project_licence,'campaignRegaLicence',cr.licence,
    'regaShownInAds',COALESCE(cr.shown_in_ads,false),'approvedAmountSar',approved_amount,
    'captionText',COALESCE(campaign.requirements->>'caption',campaign.requirements->'execution_settings'->>'caption',''),
    'pictureHasRega',CASE WHEN picture THEN true ELSE NULL END,
    'landingUrl',landing,'amountSar',v_amount,'isFirstCampaign',first_campaign,
    'hasApprovedReview',approved_review,'reviewStatus',review.status,'reviewReason',review.reason,'subjectName',campaign.name,
    'settings',jsonb_build_object('first_campaign_review',true,
      'review_threshold_sar',LEAST(COALESCE(settings.review_threshold_sar,5000),5000),
      'banned_phrases',COALESCE(settings.banned_phrases,'{}'::text[]))
  );
END $fn$;
REVOKE ALL ON FUNCTION public.app_marketing_compliance_context(text,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_marketing_compliance_context(text,text,text) TO authenticated, service_role;

CREATE FUNCTION public.app_ad_reviews_list(p_status text DEFAULT 'pending') RETURNS SETOF jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $fn$
DECLARE
  review public.app_ad_reviews;
  context jsonb;
BEGIN
  IF NOT app_private.has('marketing','ads.review') THEN
    RAISE EXCEPTION 'Permission required: ads.review' USING ERRCODE = '42501';
  END IF;
  IF p_status NOT IN ('pending','approved','rejected') THEN
    RAISE EXCEPTION 'Invalid review status' USING ERRCODE = '22023';
  END IF;
  FOR review IN SELECT * FROM public.app_ad_reviews r WHERE r.status = p_status ORDER BY r.created_at DESC, r.id DESC LIMIT 200 LOOP
    BEGIN
      context := public.app_marketing_compliance_context(review.subject_kind,review.subject_ref,review.platform);
    EXCEPTION WHEN OTHERS THEN
      context := jsonb_build_object('subjectName',NULL,'unavailable',true);
    END;
    RETURN NEXT to_jsonb(review) || context;
  END LOOP;
  RETURN;
END $fn$;
REVOKE ALL ON FUNCTION public.app_ad_reviews_list(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_ad_reviews_list(text) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

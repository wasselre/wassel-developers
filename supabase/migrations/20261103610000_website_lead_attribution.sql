-- Website requests credited to the campaign that brought them (owner, 2026-11-03; asked by the
-- property management session after waves 4 and 5).
--
-- Wave 5's report (docs/campaign-results.md) credits a visit or reservation to the client's touches in
-- client_attributions, stamped as known then (app_private.attribution_asof). A website request kept its
-- ad tags (app_site_leads.attribution) but recorded no touch, so web leads counted as untouched. Now
-- the hand-over to Sales records one touch per request, like the WhatsApp capture (ad_lead_apply):
--
-- * paid_ad, with the app's ad, execution and campaign, when the request carries a Meta ad id the app
--   holds (mos_resolve_ad, or the ad's tag), or a Meta campaign id that exactly one app campaign holds
--   (the inverse of app_private.meta_campaigns_of). First touch if the client has none, else last.
--   Names, utm_campaign and a landing page's campaign label are free text and are never matched.
-- * Otherwise how the visitor came, with no campaign: organic, referral, direct, or other (a paid click
--   whose campaign is not in the app, a Facebook or Instagram link that may or may not be an ad, an
--   email or print link). attribution_asof takes the newest touch of any kind as the last one, so a
--   touch without a campaign is recorded only as the first touch of a client this request created:
--   as a later touch it would take the last-touch credit away from the campaign that brought them.
--
-- Source lead_form. One touch per request (app_site_leads.attribution_id), so sending a request to
-- Sales again adds nothing. Recording it never fails the request: a failure is noted on it (shown in
-- Website > Requests) and raised as a warning.
--
-- Backward compatible: one column added, one function replaced (same signature and result), two added.
-- Checks: scripts/test-website-database.mjs ("campaign credit").
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

ALTER TABLE public.app_site_leads ADD COLUMN attribution_id uuid REFERENCES public.client_attributions(id);

-- The one app campaign behind a platform campaign id, or nothing when no campaign or several hold it.
CREATE FUNCTION app_private.site_campaign_of(p_platform_campaign text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT CASE WHEN count(DISTINCT z.c) = 1 THEN (array_agg(z.c))[1] END FROM (
    SELECT e.campaign_id AS c FROM public.mos_campaign_executions e WHERE e.platform_campaign_id = p_platform_campaign
    UNION
    SELECT coalesce(r.campaign_id, a.campaign_id) FROM public.app_ad_tags a
      JOIN public.app_meta_objects o ON o.meta_id = a.meta_ad_id
      LEFT JOIN LATERAL (SELECT x.campaign_id FROM public.mos_resolve_ad(a.meta_ad_id) x) r ON true
     WHERE o.campaign_meta_id = p_platform_campaign) z
   WHERE z.c IS NOT NULL
$$;

-- How a website request arrived: {channel, campaign_id, execution_id, ad_id, note}.
CREATE FUNCTION app_private.site_lead_touch(p_lead public.app_site_leads) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE a jsonb := coalesce(p_lead.attribution, '{}'::jsonb); meta_ad text := a->>'ad_id'; meta_camp text := a->>'campaign_id';
  medium text := lower(coalesce(a->>'utm_medium', '')); r record; camp uuid; exec uuid; ad uuid; host text; own text[]; tagged boolean; seen text;
BEGIN
  IF meta_ad IS NOT NULL THEN
    SELECT x.ad_id, x.execution_id, x.campaign_id INTO r FROM public.mos_resolve_ad(meta_ad) x;
    ad := r.ad_id; exec := r.execution_id;
    camp := coalesce(r.campaign_id, (SELECT t.campaign_id FROM public.app_ad_tags t
      WHERE t.meta_ad_id = meta_ad AND t.active AND t.workspace_id = app_private.workspace_of_kind('sales')));
  END IF;
  IF camp IS NULL AND meta_camp IS NOT NULL THEN
    camp := app_private.site_campaign_of(meta_camp);
    IF camp IS NOT NULL AND exec IS NULL THEN
      SELECT CASE WHEN count(*) = 1 THEN (array_agg(e.id))[1] END INTO exec FROM public.mos_campaign_executions e
       WHERE e.campaign_id = camp AND e.platform_campaign_id = meta_camp;
    END IF;
  END IF;
  seen := concat_ws(' ', 'utm_source=' || nullif(a->>'utm_source', ''), 'utm_medium=' || nullif(a->>'utm_medium', ''),
    'utm_campaign=' || nullif(a->>'utm_campaign', ''), 'ad ' || meta_ad, 'campaign ' || meta_camp,
    CASE WHEN a ? 'fbclid' THEN 'a Facebook or Instagram link' END);
  IF coalesce(ad, exec, camp) IS NOT NULL THEN
    RETURN jsonb_build_object('channel', 'paid_ad', 'campaign_id', camp, 'execution_id', exec, 'ad_id', ad, 'note', left('Website: ' || seen, 200));
  END IF;
  IF meta_ad IS NOT NULL OR meta_camp IS NOT NULL OR a ?| ARRAY['gclid', 'gbraid', 'wbraid', 'msclkid', 'ttclid', 'sccid', 'twclid']
     OR medium ~ '^(cpc|ppc|cpm|cpv|paid|paid[_ -]?social|paidsocial|ads?|display|banner|sponsored|retargeting)$' THEN
    RETURN jsonb_build_object('channel', 'other', 'note', left('Website: a paid click whose campaign is not in the app. ' || seen, 200));
  END IF;
  -- The address the visitor came from when they arrived, less the site's own domains.
  host := regexp_replace(lower(coalesce(substring(coalesce(p_lead.referrer, '') FROM '^[A-Za-z][A-Za-z0-9+.-]*://([^/:?#]+)'), '')), '^www\.', '');
  SELECT coalesce(array_agg(regexp_replace(d, '^www\.', '')), '{}') INTO own FROM public.app_site_settings s, unnest(s.domains) d WHERE s.id;
  IF host = ANY (own) THEN host := ''; END IF;
  tagged := a ?| ARRAY['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'utm_id', 'fbclid'];
  IF medium IN ('organic', 'social', 'seo', 'post', 'story', 'bio', 'profile')
     OR (NOT tagged AND p_lead.referrer ~* '^https?://' AND host ~ ('(^|\.)(google\.[a-z.]+|bing\.com|yahoo\.com|duckduckgo\.com|yandex\.[a-z.]+|baidu\.com|ecosia\.org'
       || '|instagram\.com|facebook\.com|fb\.com|threads\.net|tiktok\.com|snapchat\.com|twitter\.com|x\.com|t\.co|linkedin\.com|lnkd\.in|youtube\.com|pinterest\.[a-z.]+|reddit\.com)$')) THEN
    RETURN jsonb_build_object('channel', 'organic', 'note', left('Website: ' || coalesce(nullif(seen, ''), 'from ' || host), 200));
  END IF;
  IF medium = 'referral' OR (NOT tagged AND host <> '') THEN
    RETURN jsonb_build_object('channel', 'referral', 'note', left('Website: ' || coalesce(nullif(seen, ''), 'from ' || host), 200));
  END IF;
  IF NOT tagged THEN RETURN jsonb_build_object('channel', 'direct', 'note', 'Website: no ad tags and no referring site'); END IF;
  RETURN jsonb_build_object('channel', 'other', 'note', left('Website: ' || seen, 200));
END $$;

-- Records the request's touch for its client, once. Returns the touch, or nothing when none is recorded.
CREATE FUNCTION app_private.site_lead_attribute(p_lead public.app_site_leads, p_client uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE t jsonb; kind text; made uuid; created_here boolean;
BEGIN
  IF p_lead.attribution_id IS NOT NULL OR p_client IS NULL THEN RETURN p_lead.attribution_id; END IF;
  t := app_private.site_lead_touch(p_lead);
  IF t->>'channel' = 'paid_ad' THEN
    kind := CASE WHEN EXISTS (SELECT 1 FROM public.client_attributions_effective e WHERE e.client_record_id = p_client AND e.touch_type = 'first')
                 THEN 'last' ELSE 'first' END;
  ELSE
    SELECT r.created_at >= p_lead.created_at INTO created_here FROM public.records r WHERE r.id = p_client;
    IF NOT coalesce(created_here, false) OR EXISTS (SELECT 1 FROM public.client_attributions_effective e WHERE e.client_record_id = p_client) THEN
      RETURN NULL;
    END IF;
    kind := 'first';
  END IF;
  INSERT INTO public.client_attributions(client_record_id, campaign_id, execution_id, ad_id, touch_type, occurred_at, source, note, channel)
  VALUES (p_client, (t->>'campaign_id')::uuid, (t->>'execution_id')::uuid, (t->>'ad_id')::uuid, kind, p_lead.created_at, 'lead_form', t->>'note', t->>'channel')
  RETURNING id INTO made;
  UPDATE public.app_site_leads SET attribution_id = made WHERE id = p_lead.id;
  RETURN made;
END $$;

-- Sends one stored request to Sales. A refusal keeps the request for review with its
-- reason, and never fails the caller: the customer's request is already safe.
CREATE OR REPLACE FUNCTION app_private.site_lead_to_sales(p_id uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE l public.app_site_leads; cid uuid; task uuid; note text;
BEGIN
  SELECT * INTO l FROM public.app_site_leads WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'missing'; END IF;
  BEGIN
    cid := app_private.sales_intake('website:' || l.id::text, 'website', jsonb_strip_nulls(jsonb_build_object(
      'phone', l.phone, 'name', l.name, 'email', l.email, 'message', l.message, 'kind', l.kind,
      'project_id', l.project_id, 'main_project_id', l.project_id, 'unit_id', l.unit_id, 'visit_at', l.visit_at, 'fields', l.fields,
      'campaign_id', l.attribution->>'campaign_id', 'ad_id', l.attribution->>'ad_id', 'campaign', l.campaign,
      'page', l.page_path, 'landing', l.landing_path, 'referrer', l.referrer, 'attribution', l.attribution,
      'preferred_time', l.preferred_time, 'consent_marketing', l.consent_marketing, 'lang', l.lang,
      'website_request_id', l.id, 'at', l.created_at)));
    task := app_private.site_lead_task(l, cid);
    -- The campaign that brought the request, for wave 5's report.
    BEGIN
      PERFORM app_private.site_lead_attribute(l, cid);
    EXCEPTION WHEN OTHERS THEN
      note := left('Campaign not recorded: ' || SQLERRM, 240);
      RAISE WARNING 'Website request % campaign not recorded: %', l.id, SQLERRM;
    END;
    -- Called by name, so this works whether or not lead to keys is installed yet.
    IF l.kind = 'reservation' AND to_regprocedure('app_private.reservation_request_create(jsonb)') IS NOT NULL THEN
      BEGIN
        UPDATE public.records SET data = data || '{"followup_status": "open"}'::jsonb
         WHERE id = task AND data->>'followup_status' = 'scheduled';
        EXECUTE 'SELECT app_private.reservation_request_create($1)' USING jsonb_strip_nulls(jsonb_build_object(
          'client_id', cid, 'unit_id', l.unit_id, 'source', 'website', 'source_ref', 'website:' || l.id::text,
          'name', l.name, 'phone', l.phone, 'message', l.message, 'lang', l.lang, 'requested_at', l.created_at));
      EXCEPTION WHEN OTHERS THEN
        note := concat_ws('; ', note, left('Not added to the reservation requests: ' || SQLERRM, 250));
        RAISE WARNING 'Website reservation % not added to the reservation requests: %', l.id, SQLERRM;
      END;
    END IF;
    UPDATE public.app_site_leads SET status = 'in_sales', client_id = cid, task_id = task, error = left(note, 500) WHERE id = l.id;
    RETURN 'in_sales';
  EXCEPTION WHEN OTHERS THEN
    UPDATE public.app_site_leads SET status = 'needs_review', error = left(SQLERRM, 500) WHERE id = l.id;
    RAISE WARNING 'Website request % kept for review: %', l.id, SQLERRM;
    RETURN 'needs_review';
  END;
END $$;

REVOKE ALL ON FUNCTION app_private.site_campaign_of(text), app_private.site_lead_touch(public.app_site_leads),
  app_private.site_lead_attribute(public.app_site_leads, uuid), app_private.site_lead_to_sales(uuid) FROM PUBLIC, anon, authenticated;

COMMIT;

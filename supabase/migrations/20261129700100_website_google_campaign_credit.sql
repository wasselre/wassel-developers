-- Website requests from a Google ad are credited to the app campaign behind it (Google Ads track E6,
-- 29 Nov 2026).
--
-- 20261103610000 credits a website request to an app campaign only through Meta ids. A Google click (gclid,
-- gbraid, wbraid) always counted as "a paid click whose campaign is not in the app", so a Google lead never
-- reached its campaign and Google had no cost per lead. Now:
--
-- * A request from a Google ad carries its Google campaign id in utm_id, a key requests already keep:
--   Google campaigns the app creates have the final URL suffix utm_id={campaignid}
--   (api/_lib/ads/adapters/google.ts), and the website script keeps Google's own gad_campaignid as utm_id
--   when the address has no utm_id (api/_lib/site/script.ts).
-- * A request with a Google click id and a utm_id equal to the id of exactly one Google campaign this app
--   created (app_ad_platform_objects: google_ads, campaign) whose app campaign exists is a paid_ad touch for
--   that app campaign, first touch or last, like a Meta ad. No execution or ad is recorded: the app holds a
--   Google campaign in app_ad_platform_objects, not in mos_campaign_executions.
-- * Meta ids still come first, and everything else is unchanged. utm_id is matched only as an exact id
--   against campaigns the app made, never as free text; without a Google click id it is not read at all.
--
-- Behind the existing switches: only Google campaigns created with campaignsEnabled on are in the registry,
-- so while Google campaigns are off every request is credited exactly as before.
--
-- Backward compatible: one function added, one replaced (same signature and result).
-- Checks: scripts/test-website-database.mjs ("campaign credit: a Google ad").
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- The one app campaign behind a Google campaign id the app created, or nothing when none or several hold it.
CREATE FUNCTION app_private.site_google_campaign_of(p_google_campaign text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT CASE WHEN count(DISTINCT c.id) = 1 THEN (array_agg(DISTINCT c.id))[1] END
    FROM public.app_ad_platform_objects o
    JOIN public.mos_campaigns c ON c.id::text = lower(o.campaign_ref)
   WHERE p_google_campaign ~ '^[0-9]{1,20}$'
     AND o.platform = 'google_ads' AND o.kind = 'campaign' AND o.external_id = p_google_campaign
$$;

-- How a website request arrived: {channel, campaign_id, execution_id, ad_id, note}.
CREATE OR REPLACE FUNCTION app_private.site_lead_touch(p_lead public.app_site_leads) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE a jsonb := coalesce(p_lead.attribution, '{}'::jsonb); meta_ad text := a->>'ad_id'; meta_camp text := a->>'campaign_id';
  medium text := lower(coalesce(a->>'utm_medium', ''));
  -- A Google click carries its Google campaign id in utm_id (the campaign's URL suffix, or Google's own gad_campaignid).
  google_camp text := CASE WHEN coalesce(p_lead.attribution, '{}'::jsonb) ?| ARRAY['gclid', 'gbraid', 'wbraid']
    AND p_lead.attribution->>'utm_id' ~ '^[0-9]{1,20}$' THEN p_lead.attribution->>'utm_id' END; google_credit boolean := false; r record; camp uuid; exec uuid; ad uuid; host text; own text[]; tagged boolean; seen text;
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
  IF camp IS NULL AND exec IS NULL AND ad IS NULL AND google_camp IS NOT NULL THEN
    camp := app_private.site_google_campaign_of(google_camp);
    google_credit := camp IS NOT NULL;
  END IF;
  seen := concat_ws(' ', 'utm_source=' || nullif(a->>'utm_source', ''), 'utm_medium=' || nullif(a->>'utm_medium', ''),
    'utm_campaign=' || nullif(a->>'utm_campaign', ''), 'ad ' || meta_ad, 'campaign ' || meta_camp,
    CASE WHEN google_credit THEN 'Google campaign ' || google_camp END,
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

REVOKE ALL ON FUNCTION app_private.site_google_campaign_of(text), app_private.site_lead_touch(public.app_site_leads)
  FROM PUBLIC, anon, authenticated;

COMMIT;

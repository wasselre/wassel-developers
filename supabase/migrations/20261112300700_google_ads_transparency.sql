BEGIN;

ALTER TABLE public.app_ad_platform_objects ADD COLUMN ends_at timestamptz;

CREATE FUNCTION public.app_google_ads_insights(p_from date, p_to date) RETURNS TABLE(
  customer_id text,
  month text,
  google_spend numeric,
  impressions bigint,
  clicks bigint,
  currency text
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE
  f date := COALESCE(p_from, p_to, date_trunc('month', (now() AT TIME ZONE 'Asia/Riyadh')::date)::date);
  t date := COALESCE(p_to, (now() AT TIME ZONE 'Asia/Riyadh')::date);
BEGIN
  IF NOT app_private.has('marketing', 'ads.spend_view') THEN
    RAISE EXCEPTION 'Permission required: Google Ads transparency' USING ERRCODE = '42501';
  END IF;
  IF t < f OR t - f > 400 THEN RAISE EXCEPTION 'Choose a period of up to 400 days' USING ERRCODE = '22023'; END IF;
  RETURN QUERY
    SELECT o.parent, to_char(i.day, 'YYYY-MM'), round(sum(i.spend), 6),
      sum(i.impressions)::bigint, sum(i.clicks)::bigint, i.currency
    FROM public.app_ad_insights_daily i
    JOIN public.app_ad_platform_objects o
      ON o.platform = i.platform AND o.kind = 'campaign' AND o.external_id = i.external_id
    WHERE i.platform = 'google_ads' AND o.parent IS NOT NULL AND i.day BETWEEN f AND t
    GROUP BY o.parent, to_char(i.day, 'YYYY-MM'), i.currency
    ORDER BY o.parent, to_char(i.day, 'YYYY-MM'), i.currency;
END $$;
REVOKE ALL ON FUNCTION public.app_google_ads_insights(date,date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_google_ads_insights(date,date) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

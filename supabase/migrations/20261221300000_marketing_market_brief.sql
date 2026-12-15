-- Marketing «السوق»: the competition brief for one of our projects, shown on the project's Marketing tab
-- (Projects & Inventory → a project → «التسويق», docs/marketing/market.md). Read only: no table, no key, no data.
-- The caller needs Marketing market_watch.competitors_view and must see the project's marketing client; otherwise, or
-- when no competitor competes with the project, the answer is null. A figure nobody recorded is null, never 0.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION public.app_mkt_project_competition_brief(p_project uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE
  ours record;
  rivals uuid[];
  projects uuid[];
  lowest numeric;
  per_metre numeric;
  ads integer;
  items jsonb := '[]'::jsonb;
BEGIN
  IF p_project IS NULL OR auth.uid() IS NULL OR NOT app_private.has('marketing', 'market_watch.competitors_view') THEN
    RETURN NULL;
  END IF;
  SELECT o.* INTO ours FROM app_private.mkt_market_our_projects(app_private.mkt_visible_clients()) o WHERE o.id = p_project;
  IF ours.id IS NULL THEN RETURN NULL; END IF;

  -- Competing projects, as the agent pairs them: linked to ours, else in the same city and district.
  SELECT array_agg(DISTINCT p.id), array_agg(DISTINCT c.id) INTO projects, rivals
    FROM public.app_mkt_competitor_projects p
    JOIN public.app_mkt_competitors c ON c.id = p.competitor_id AND c.archived_at IS NULL AND c.mkt_client_id = ours.client_id
   WHERE p.archived_at IS NULL
     AND (ours.id = ANY (p.our_project_ids)
          OR (cardinality(p.our_project_ids) = 0 AND ours.district IS NOT NULL AND p.district IS NOT NULL
              AND lower(ours.district) = lower(btrim(p.district))
              AND (ours.city IS NULL OR p.city IS NULL OR lower(ours.city) = lower(btrim(p.city)))));
  IF rivals IS NULL THEN RETURN NULL; END IF;

  SELECT min(x.price_from) INTO lowest FROM (
    SELECT DISTINCT ON (o.project_id) o.price_from FROM public.app_mkt_market_observations o
     WHERE o.project_id = ANY (projects) AND o.removed_at IS NULL AND o.price_from IS NOT NULL AND o.observed_on >= current_date - 180
     ORDER BY o.project_id, o.observed_on DESC, o.created_at DESC) x;
  SELECT count(*) INTO ads FROM public.app_mkt_market_observations o
   WHERE o.competitor_id = ANY (rivals) AND o.removed_at IS NULL AND o.kind = 'ad' AND coalesce(o.ad_last_seen, o.observed_on) >= current_date - 30;
  IF ours.district IS NOT NULL AND app_private.has('marketing', 'market_watch.indicators_view') THEN
    SELECT i.value INTO per_metre FROM public.app_mkt_market_indicators i
     WHERE i.removed_at IS NULL AND i.measure = 'sale_price_per_metre'
       AND lower(btrim(i.district)) = lower(ours.district) AND (ours.city IS NULL OR lower(btrim(i.city)) = lower(ours.city))
     ORDER BY i.period_end DESC, i.created_at DESC LIMIT 1;
  END IF;

  items := jsonb_build_array(
    jsonb_build_object('label_ar', 'منافسون على المشروع', 'label_en', 'Competitors', 'value', cardinality(rivals)),
    jsonb_build_object('label_ar', 'أقل سعر رُصد لديهم', 'label_en', 'Their lowest price seen', 'value', lowest),
    jsonb_build_object('label_ar', 'سعرنا يبدأ من', 'label_en', 'Our price from', 'value', ours.min_price),
    jsonb_build_object('label_ar', 'الفرق عن سعرنا (%)', 'label_en', 'Difference from ours (%)', 'value',
      CASE WHEN lowest IS NOT NULL AND ours.min_price > 0 THEN round((lowest - ours.min_price) / ours.min_price * 100, 1) END),
    jsonb_build_object('label_ar', 'إعلاناتهم في آخر 30 يومًا', 'label_en', 'Their ads in 30 days', 'value', ads));
  IF per_metre IS NOT NULL THEN
    items := items || jsonb_build_object('label_ar', 'متوسط سعر المتر في الحي', 'label_en', 'District price per metre', 'value', per_metre);
  END IF;

  RETURN jsonb_build_object('title_ar', 'المنافسة على هذا المشروع', 'title_en', 'Competition for this project',
    'items', items, 'link', '/m/market?project=' || p_project);
END $$;

REVOKE ALL ON FUNCTION public.app_mkt_project_competition_brief(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_mkt_project_competition_brief(uuid) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

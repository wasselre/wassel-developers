-- Dashboards made by business type (owner request, 25 October 2026: "the way
-- to create dashboards is very complicated and unrealistic"). A dashboard is
-- now created as sales, marketing, broadcasts, customer service or mixed, from
-- blocks of that type, with its filters set once for the whole dashboard.
--
-- alk_dashboards.settings holds those choices:
--   {type, period, owners[], audience, campaign, broadcast_ids[], broadcasts_in_period}
-- cards may now hold blocks ({kind:"block", id, block, ...}) next to the
-- builder cards they always held. Dashboards made before keep working.
BEGIN;

ALTER TABLE public.alk_dashboards ADD COLUMN settings jsonb NOT NULL DEFAULT '{}'
  CHECK (jsonb_typeof(settings) = 'object' AND length(settings::text) <= 4000);

CREATE OR REPLACE FUNCTION public.alk_dashboards_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE me uuid := alkhoyool_private.dashboard_user();
BEGIN
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'shared', d.shared, 'cards', d.cards, 'settings', d.settings, 'mine', d.owner_user_id = me,
      'owner', (SELECT coalesce(nullif(u.name_ar, ''), nullif(u.name_en, ''), u.email) FROM public.users u WHERE u.id = d.owner_user_id), 'updated_at', d.updated_at)
      ORDER BY (d.owner_user_id = me) DESC, d.updated_at DESC)
    FROM public.alk_dashboards d WHERE d.owner_user_id = me OR d.shared), '[]'::jsonb);
END $$;

-- Create or update (owner only). p_settings NULL keeps what the dashboard has
-- (the app before this change saves without it).
DROP FUNCTION public.alk_dashboard_save(uuid, text, boolean, jsonb);
CREATE FUNCTION public.alk_dashboard_save(p_id uuid, p_name text, p_shared boolean, p_cards jsonb, p_settings jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE me uuid := alkhoyool_private.dashboard_user(); d public.alk_dashboards;
BEGIN
  IF p_cards IS NULL OR jsonb_typeof(p_cards) <> 'array' OR jsonb_array_length(p_cards) > 24 OR length(p_cards::text) > 100000 THEN RAISE EXCEPTION 'invalid_cards'; END IF;
  IF btrim(coalesce(p_name, '')) = '' OR char_length(btrim(p_name)) > 80 THEN RAISE EXCEPTION 'invalid_name'; END IF;
  IF p_settings IS NOT NULL AND (jsonb_typeof(p_settings) <> 'object' OR length(p_settings::text) > 4000) THEN RAISE EXCEPTION 'invalid_settings'; END IF;
  SELECT * INTO d FROM public.alk_dashboards WHERE id = p_id;
  IF FOUND AND d.owner_user_id <> me THEN RAISE EXCEPTION 'Permission required: only its owner edits a dashboard' USING ERRCODE = '42501'; END IF;
  INSERT INTO public.alk_dashboards AS x (id, owner_user_id, name, shared, cards, settings)
  VALUES (p_id, me, btrim(p_name), coalesce(p_shared, false), p_cards, coalesce(p_settings, '{}'))
  ON CONFLICT (id) DO UPDATE SET name = excluded.name, shared = excluded.shared, cards = excluded.cards,
    settings = CASE WHEN p_settings IS NULL THEN x.settings ELSE excluded.settings END, updated_at = now();
  RETURN (SELECT jsonb_build_object('id', id, 'name', name, 'shared', shared, 'cards', cards, 'settings', settings, 'mine', true, 'updated_at', updated_at)
            FROM public.alk_dashboards WHERE id = p_id);
END $$;

REVOKE ALL ON FUNCTION public.alk_dashboard_save(uuid, text, boolean, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.alk_dashboard_save(uuid, text, boolean, jsonb, jsonb) TO authenticated, service_role;

-- A marketing dashboard asks for its campaign once: Meta's numbers use the
-- Meta campaign, and the people blocks use the linked ads (alk_ad_tags) whose
-- Meta ad belongs to it. Campaigns that are running, spent in the last 90
-- days, or have a linked ad.
CREATE FUNCTION public.alk_dashboard_ad_campaigns() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE me uuid := alkhoyool_private.dashboard_user();
BEGIN
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('meta_id', c.meta_id, 'name', c.name, 'status', c.effective_status, 'ad_tag_ids', c.tags)
      ORDER BY (c.effective_status = 'ACTIVE') DESC, c.name)
    FROM (SELECT o.meta_id, o.name, o.effective_status,
            coalesce((SELECT jsonb_agg(a.id ORDER BY a.label) FROM public.alk_ad_tags a JOIN public.alk_meta_objects ad ON ad.meta_id = a.meta_ad_id
                       WHERE ad.campaign_meta_id = o.meta_id), '[]') AS tags
            FROM public.alk_meta_objects o WHERE o.level = 'campaign') c
   WHERE c.effective_status = 'ACTIVE' OR jsonb_array_length(c.tags) > 0
      OR EXISTS (SELECT 1 FROM public.alk_meta_insights_daily d WHERE d.level = 'campaign' AND d.meta_id = c.meta_id AND d.spend > 0
                  AND d.day >= (now() AT TIME ZONE 'Asia/Riyadh')::date - 90)), '[]'::jsonb);
END $$;

REVOKE ALL ON FUNCTION public.alk_dashboard_ad_campaigns() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.alk_dashboard_ad_campaigns() TO authenticated, service_role;

COMMIT;

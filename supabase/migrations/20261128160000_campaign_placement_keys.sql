-- Campaign placements use the placement catalogue's keys.
--
-- The "New campaign" form offered the placement "instagram_stories", which the
-- catalogue (app_placements) never had: its key is "instagram_story". Paid
-- content may only use its campaign's placements (mk_validate_placements) and
-- Instagram reels take video only, so a campaign made in the form could never
-- carry a 9:16 image, and with the paid ad setting "Stories and Reels" on every
-- image ad from such a campaign failed "Check files and prepare ads".
--
-- * app_private.mk_placement_keys: the retired key becomes the catalogue key,
--   repeats are dropped and the order is kept.
-- * Campaigns (requirements.execution_settings.placements) and presets
--   (settings.placements) pass through it on every write, so an app still
--   sending the retired key keeps working. A changed list that names a key the
--   catalogue does not have is refused, as content already is
--   (MARKETING:UNKNOWN_PLACEMENT). An unchanged list is never re-checked.
-- * Stored campaigns and presets that carry the retired key are rewritten
--   once (schema backfill: no company data, listed in
--   scripts/fleet/migration-data-exceptions.json).

CREATE OR REPLACE FUNCTION app_private.mk_placement_keys(p_keys jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$
  SELECT CASE WHEN jsonb_typeof(p_keys) = 'array' THEN coalesce((
    SELECT jsonb_agg(d.k ORDER BY d.first)
      FROM (SELECT m.k, min(m.ord) AS first
              FROM (SELECT CASE WHEN e.value = '"instagram_stories"'::jsonb THEN '"instagram_story"'::jsonb ELSE e.value END AS k, e.ord
                      FROM jsonb_array_elements(p_keys) WITH ORDINALITY AS e(value, ord)) m
             GROUP BY m.k) d), '[]'::jsonb)
  ELSE p_keys END
$$;

-- The entries of a placement list that are not catalogue keys, or null.
CREATE OR REPLACE FUNCTION app_private.mk_unknown_placements(p_keys jsonb) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT string_agg(CASE WHEN jsonb_typeof(e.value) = 'string' THEN e.value #>> '{}' ELSE e.value::text END, ', ' ORDER BY e.ord)
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_keys) = 'array' THEN p_keys ELSE '[]'::jsonb END) WITH ORDINALITY AS e(value, ord)
   WHERE jsonb_typeof(e.value) <> 'string'
      OR NOT EXISTS (SELECT 1 FROM public.app_placements p WHERE p.key = e.value #>> '{}')
$$;

CREATE OR REPLACE FUNCTION app_private.mk_campaign_placements_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE v_keys jsonb := NEW.requirements->'execution_settings'->'placements'; v_bad text;
BEGIN
  IF jsonb_typeof(v_keys) IS DISTINCT FROM 'array' THEN RETURN NEW; END IF;
  v_keys := app_private.mk_placement_keys(v_keys);
  NEW.requirements := jsonb_set(NEW.requirements, '{execution_settings,placements}', v_keys);
  IF TG_OP = 'UPDATE' AND v_keys = app_private.mk_placement_keys(OLD.requirements->'execution_settings'->'placements') THEN RETURN NEW; END IF;
  v_bad := app_private.mk_unknown_placements(v_keys);
  IF v_bad IS NOT NULL THEN RAISE EXCEPTION 'MARKETING:UNKNOWN_PLACEMENT %', v_bad; END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION app_private.mk_preset_placements_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE v_keys jsonb := NEW.settings->'placements'; v_bad text;
BEGIN
  IF jsonb_typeof(v_keys) IS DISTINCT FROM 'array' THEN RETURN NEW; END IF;
  v_keys := app_private.mk_placement_keys(v_keys);
  NEW.settings := jsonb_set(NEW.settings, '{placements}', v_keys);
  IF TG_OP = 'UPDATE' AND v_keys = app_private.mk_placement_keys(OLD.settings->'placements') THEN RETURN NEW; END IF;
  v_bad := app_private.mk_unknown_placements(v_keys);
  IF v_bad IS NOT NULL THEN RAISE EXCEPTION 'MARKETING:UNKNOWN_PLACEMENT %', v_bad; END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE TRIGGER app_marketing_campaign_placements BEFORE INSERT OR UPDATE OF requirements ON public.mos_campaigns
  FOR EACH ROW EXECUTE FUNCTION app_private.mk_campaign_placements_guard();
CREATE OR REPLACE TRIGGER app_marketing_preset_placements BEFORE INSERT OR UPDATE OF settings ON public.app_marketing_presets
  FOR EACH ROW EXECUTE FUNCTION app_private.mk_preset_placements_guard();

DO $grants$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['app_private.mk_placement_keys(jsonb)','app_private.mk_unknown_placements(jsonb)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['app_private.mk_campaign_placements_guard()','app_private.mk_preset_placements_guard()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
END $grants$;

-- Stored lists that still carry the retired key. The guards above see an
-- unchanged list (after the key change) and check nothing further.
UPDATE public.mos_campaigns
   SET requirements = jsonb_set(requirements, '{execution_settings,placements}', app_private.mk_placement_keys(requirements->'execution_settings'->'placements'))
 WHERE jsonb_typeof(requirements->'execution_settings'->'placements') = 'array'
   AND requirements->'execution_settings'->'placements' ? 'instagram_stories';
UPDATE public.app_marketing_presets
   SET settings = jsonb_set(settings, '{placements}', app_private.mk_placement_keys(settings->'placements'))
 WHERE jsonb_typeof(settings->'placements') = 'array'
   AND settings->'placements' ? 'instagram_stories';

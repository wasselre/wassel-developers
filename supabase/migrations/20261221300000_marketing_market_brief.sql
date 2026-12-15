-- Marketing «السوق»: the competition brief for one of our projects, shown on the project's Marketing tab
-- (Projects & Inventory → a project → «التسويق», docs/marketing/market.md). Read only: no table, no key, no data.
-- The caller needs Marketing market_watch.competitors_view and must see the project's marketing client; otherwise, or
-- when no competitor competes with the project, the answer is null. A figure nobody recorded is null, never 0.
-- Each item says what it is (kind: count, money in riyals, percent) and, for a seen price, the day it was seen (as_of).
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Our projects as real records hold them (TEST release check, RV-1): the price is available_price_range/price_range
-- {min,max} (an older flat min_price/max_price still counts), the place is location {city,district} ids into
-- public.cities / public.districts, and unit types are keys (villa, apartment, …). Replaced in place, same signature
-- and columns, so every reader of the earlier migration gets the corrected values.
--
-- Places meet by one spelling: a typed district or city is kept as the app's own name for it when there is one
-- («الاندلس» → «الأندلس», «حي النرجس» → «النرجس»), found through public._geo_norm_ar; our projects take the same
-- names from the same tables. So the earlier migration's comparisons (lower = lower) hold without being rewritten.

-- A place name compared loosely: no «حي», no tatweel, أإآ → ا, ة → ه, ى → ي, lower case (the steps of
-- public._geo_norm_ar, written here so the indexes below depend on nothing another migration may change, and anyone
-- writing a district or city may evaluate them).
CREATE FUNCTION app_private.mkt_market_place_key(p text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT nullif(regexp_replace(lower(btrim(translate(regexp_replace(regexp_replace(coalesce(p, ''), '^\s*حي\s+', ''), 'ـ', '', 'g'),
           'أإآةى', 'اااهي'))), '[[:space:]]+', ' ', 'g'), '')
$$;
GRANT EXECUTE ON FUNCTION app_private.mkt_market_place_key(text) TO authenticated, service_role;

-- Looked up by that key for every one of our projects on every read, so each lookup is an index scan
-- (public.districts holds thousands of rows).
CREATE INDEX IF NOT EXISTS districts_mkt_market_place_key ON public.districts (app_private.mkt_market_place_key(name_ar));
CREATE INDEX IF NOT EXISTS cities_mkt_market_place_key ON public.cities (app_private.mkt_market_place_key(name_ar));

-- The name to keep for a district or city: the app's own Arabic name without «حي», else what was typed, tidied.
CREATE FUNCTION app_private.mkt_market_place_name(p text, p_district boolean) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE k text := app_private.mkt_market_place_key(p); found text;
BEGIN
  IF k IS NULL THEN RETURN NULL; END IF;
  IF p_district THEN
    SELECT min(d.name_ar) INTO found FROM public.districts d WHERE app_private.mkt_market_place_key(d.name_ar) = k;
  ELSE
    SELECT min(c.name_ar) INTO found FROM public.cities c WHERE app_private.mkt_market_place_key(c.name_ar) = k;
  END IF;
  RETURN nullif(btrim(regexp_replace(regexp_replace(btrim(coalesce(found, p)), '^حي[[:space:]]+', ''), '[[:space:]]+', ' ', 'g')), '');
END $$;

CREATE FUNCTION app_private.mkt_market_first_id(p jsonb) RETURNS uuid
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE WHEN v ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN v::uuid END
    FROM (SELECT CASE jsonb_typeof(p) WHEN 'array' THEN p->>0 WHEN 'string' THEN p#>>'{}' END AS v) x
$$;

-- The kinds of unit a text names, by whole words in groups (as the app's own matching, src/lib/matching/unitScore.ts):
-- «فيلا دورين» is a villa, not a floor; «بنتهاوس» is not a townhouse; «شقة أرضية» is not land.
CREATE FUNCTION app_private.mkt_market_unit_kinds(p text) RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  WITH words AS (
    SELECT DISTINCT CASE WHEN char_length(w) > 4 AND w LIKE 'ال%' THEN substr(w, 3) ELSE w END AS w
      FROM regexp_split_to_table(
             replace(lower(translate(regexp_replace(coalesce(p, ''), '[ًٌٍَُِّْـ]', '', 'g'), 'أإآةى', 'اااهي')), 'تاون هاوس', 'تاونهاوس'),
             '[^[:alnum:]]+') w
     WHERE w <> ''),
  kinds(kind, word) AS (VALUES
    ('apartment', 'شقه'), ('apartment', 'شقق'), ('apartment', 'apartment'), ('apartment', 'apartments'), ('apartment', 'flat'), ('apartment', 'flats'),
    ('villa', 'فيلا'), ('villa', 'فيله'), ('villa', 'فله'), ('villa', 'فلل'), ('villa', 'villa'), ('villa', 'villas'),
    ('floor', 'دور'), ('floor', 'ادوار'), ('floor', 'floor'), ('floor', 'floors'),
    ('townhouse', 'تاونهاوس'), ('townhouse', 'townhouse'), ('townhouse', 'townhouses'),
    ('duplex', 'دوبلكس'), ('duplex', 'دبلكس'), ('duplex', 'duplex'), ('duplex', 'duplexes'),
    ('penthouse', 'بنتهاوس'), ('penthouse', 'penthouse'), ('penthouse', 'penthouses'),
    ('studio', 'استوديو'), ('studio', 'ستوديو'), ('studio', 'studio'), ('studio', 'studios'),
    ('land', 'ارض'), ('land', 'اراضي'), ('land', 'land'), ('land', 'lands'), ('land', 'plot'), ('land', 'plots'),
    ('office', 'مكتب'), ('office', 'مكاتب'), ('office', 'office'), ('office', 'offices'),
    ('shop', 'محل'), ('shop', 'محلات'), ('shop', 'معرض'), ('shop', 'معارض'), ('shop', 'shop'), ('shop', 'shops'),
    ('building', 'عماره'), ('building', 'عمائر'), ('building', 'building'), ('building', 'buildings'),
    ('chalet', 'شاليه'), ('chalet', 'شاليهات'), ('chalet', 'chalet'), ('chalet', 'chalets'))
  SELECT coalesce(array_agg(DISTINCT k.kind ORDER BY k.kind), '{}') FROM words JOIN kinds k ON k.word = words.w
$$;

CREATE OR REPLACE FUNCTION app_private.mkt_market_our_projects(p_clients uuid[]) RETURNS TABLE(id uuid, client_id uuid, name text, city text, district text, min_price numeric, max_price numeric, types text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT r.id, coalesce(p.client_id, app_private.mkt_default_client()), coalesce(nullif(btrim(r.data->>'project_name'), ''), '—'),
         coalesce(
           (SELECT app_private.mkt_market_place_name(coalesce(nullif(btrim(c.name_ar), ''), c.display_name), false) FROM public.cities c
             WHERE c.id = app_private.mkt_market_first_id(r.data->'location'->'city')),
           CASE WHEN jsonb_typeof(r.data->'city') = 'string' THEN app_private.mkt_market_place_name(r.data->>'city', false) END),
         coalesce(
           (SELECT app_private.mkt_market_place_name(coalesce(nullif(btrim(d.name_ar), ''), d.display_name), true) FROM public.districts d
             WHERE d.id = app_private.mkt_market_first_id(r.data->'location'->'district')),
           CASE WHEN jsonb_typeof(r.data->'district') = 'string' THEN app_private.mkt_market_place_name(r.data->>'district', true) END),
         -- What a buyer can buy from now: the available range. A project whose available range is empty while its full
         -- range is known has nothing left to sell, so it has no price to compare.
         CASE WHEN r.data ? 'available_price_range' AND jsonb_typeof(r.data->'available_price_range') IS DISTINCT FROM 'object'
                   AND jsonb_typeof(r.data->'price_range') = 'object' THEN NULL
              ELSE coalesce(app_private.mkt_market_number(r.data->'available_price_range'->>'min'),
                            app_private.mkt_market_number(r.data->'price_range'->>'min'),
                            app_private.mkt_market_number(r.data->>'min_price')) END,
         coalesce(app_private.mkt_market_number(r.data->'available_price_range'->>'max'),
                  app_private.mkt_market_number(r.data->'price_range'->>'max'),
                  app_private.mkt_market_number(r.data->>'max_price')),
         -- The unit kinds only (not project_type, whose general words would pair unlike units).
         nullif(array_to_string(app_private.mkt_market_unit_kinds(concat_ws(' ',
           (SELECT string_agg(t, ' ') FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(r.data->'unit_types') = 'array' THEN r.data->'unit_types' ELSE '[]'::jsonb END) t),
           CASE WHEN jsonb_typeof(r.data->'unit_types') = 'string' THEN r.data->>'unit_types' END,
           CASE WHEN jsonb_typeof(r.data->'unit_type') = 'string' THEN r.data->>'unit_type' END)), ' '), '')
    FROM public.records r
    JOIN public.models m ON m.id = r.model_id AND m.name = 'all_projects'
    LEFT JOIN public.app_mkt_projects p ON p.project_id = r.id
   WHERE coalesce(p.client_id, app_private.mkt_default_client()) = ANY (p_clients)
$$;

-- Types meet when both name a kind in common; when either side names no kind we know, they are not kept apart.
CREATE OR REPLACE FUNCTION app_private.mkt_market_types_meet(p_theirs text[], p_ours text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT cardinality(o) = 0 OR cardinality(t) = 0 OR o && t
    FROM (SELECT app_private.mkt_market_unit_kinds(p_ours) AS o,
                 app_private.mkt_market_unit_kinds(array_to_string(coalesce(p_theirs, '{}'), ' ')) AS t) x
$$;

-- A typed district or city is kept as the app's name for it, so it meets ours and the district figures'.
CREATE FUNCTION app_private.mkt_market_place_tidy() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, app_private, pg_temp AS $$
BEGIN
  NEW.district := app_private.mkt_market_place_name(NEW.district, true);
  NEW.city := coalesce(app_private.mkt_market_place_name(NEW.city, false), NEW.city);
  RETURN NEW;
END $$;
CREATE TRIGGER a_mkt_market_place_tidy BEFORE INSERT OR UPDATE OF city, district ON public.app_mkt_competitor_projects
  FOR EACH ROW EXECUTE FUNCTION app_private.mkt_market_place_tidy();
CREATE TRIGGER a_mkt_market_place_tidy BEFORE INSERT OR UPDATE OF city, district ON public.app_mkt_market_indicators
  FOR EACH ROW EXECUTE FUNCTION app_private.mkt_market_place_tidy();
-- Rows saved before this release take the same names (the trigger does the work).
UPDATE public.app_mkt_competitor_projects SET district = district WHERE district IS NOT NULL OR city IS NOT NULL;
UPDATE public.app_mkt_market_indicators SET district = district WHERE district IS NOT NULL OR city IS NOT NULL;
REVOKE ALL ON FUNCTION app_private.mkt_market_place_name(text, boolean) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.app_mkt_project_competition_brief(p_project uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE
  ours record;
  rivals uuid[];
  projects uuid[];
  lowest numeric;
  lowest_on date;
  per_metre numeric;
  per_metre_on date;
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

  -- Like with like, as the agent compares: a price seen for one unit type, or a project of other types, is left out
  -- when both sides' types are known (app_private.mkt_market_types_meet).
  SELECT x.price_from, x.observed_on INTO lowest, lowest_on FROM (
    SELECT DISTINCT ON (o.project_id) o.price_from, o.observed_on, o.unit_type, cp.unit_types
      FROM public.app_mkt_market_observations o
      JOIN public.app_mkt_competitor_projects cp ON cp.id = o.project_id
     WHERE o.project_id = ANY (projects) AND o.removed_at IS NULL AND o.price_from IS NOT NULL AND o.observed_on >= current_date - 180
     ORDER BY o.project_id, o.observed_on DESC, o.created_at DESC) x
   WHERE app_private.mkt_market_types_meet(CASE WHEN x.unit_type IS NOT NULL THEN ARRAY[x.unit_type] ELSE x.unit_types END, ours.types)
   ORDER BY x.price_from, x.observed_on DESC LIMIT 1;
  -- Ads for the competing projects, or for the company in general; null when no ad of theirs was ever recorded
  -- (unwatched is not the same as quiet).
  IF EXISTS (SELECT 1 FROM public.app_mkt_market_observations o WHERE o.competitor_id = ANY (rivals) AND o.removed_at IS NULL
               AND o.kind = 'ad' AND (o.project_id IS NULL OR o.project_id = ANY (projects))) THEN
    SELECT count(*) INTO ads FROM public.app_mkt_market_observations o
     WHERE o.competitor_id = ANY (rivals) AND o.removed_at IS NULL AND o.kind = 'ad'
       AND (o.project_id IS NULL OR o.project_id = ANY (projects))
       AND coalesce(o.ad_last_seen, o.observed_on) >= current_date - 30;
  END IF;
  IF ours.district IS NOT NULL AND app_private.has('marketing', 'market_watch.indicators_view') THEN
    SELECT i.value, i.period_end INTO per_metre, per_metre_on FROM public.app_mkt_market_indicators i
     WHERE i.removed_at IS NULL AND i.measure = 'sale_price_per_metre'
       AND lower(btrim(i.district)) = lower(ours.district) AND (ours.city IS NULL OR lower(btrim(i.city)) = lower(ours.city))
     ORDER BY i.period_end DESC, i.created_at DESC LIMIT 1;
  END IF;

  items := jsonb_build_array(
    jsonb_build_object('label_ar', 'منافسون على المشروع', 'label_en', 'Competitors', 'kind', 'count', 'value', cardinality(rivals)),
    jsonb_build_object('label_ar', 'أقل سعر رُصد لديهم (ر.س)', 'label_en', 'Their lowest price seen (SAR)', 'kind', 'money',
      'value', lowest, 'as_of', lowest_on),
    jsonb_build_object('label_ar', 'سعرنا يبدأ من (ر.س)', 'label_en', 'Our price from (SAR)', 'kind', 'money', 'value', ours.min_price),
    -- Negative: theirs starts below ours; positive: above.
    jsonb_build_object('label_ar', 'سعرهم مقارنة بسعرنا (%)', 'label_en', 'Their price against ours (%)', 'kind', 'percent', 'value',
      CASE WHEN lowest IS NOT NULL AND ours.min_price > 0 THEN round((lowest - ours.min_price) / ours.min_price * 100, 1) END),
    jsonb_build_object('label_ar', 'إعلاناتهم في آخر 30 يومًا', 'label_en', 'Their ads in 30 days', 'kind', 'count', 'value', ads));
  IF per_metre IS NOT NULL THEN
    items := items || jsonb_build_object('label_ar', 'متوسط سعر المتر في الحي (ر.س)', 'label_en', 'District price per metre (SAR)',
      'kind', 'money', 'value', per_metre, 'as_of', per_metre_on);
  END IF;

  RETURN jsonb_build_object('title_ar', 'المنافسة على هذا المشروع', 'title_en', 'Competition for this project',
    'items', items, 'link', '/m/market?project=' || p_project);
END $$;

REVOKE ALL ON FUNCTION public.app_mkt_project_competition_brief(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_mkt_project_competition_brief(uuid) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

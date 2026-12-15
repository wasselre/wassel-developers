-- Marketing «الحملات»: the agent's proposal and the client's spend approval say the project's facts in words
-- (docs/marketing/campaigns.md, "The agent's proposal"). A project keeps its location as the ids of a city and a
-- district, and its prices and areas as {min, max}; the proposal's message lines, its audience and the approval sent
-- to the client showed those raw («الأسعار {"max": 2615000, "min": 1610000}», a location of record ids, «google_ads:
-- 22800 ر.س», «من 2026-12-20»). Now places are named from the app's own place tables, ranges read with their unit,
-- amounts with thousands separators, dates as days and platforms by name. Nothing else in the proposal changes: the
-- builder from 20261220100000 runs as before and only its wording is replaced. Proposals already made keep their text.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- An amount with thousands separators and no decimals it does not have: 60000 → «60,000», 12.5 → «12.5».
CREATE FUNCTION app_private.mkt_amount_words(p numeric) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN p IS NULL THEN NULL WHEN p = trunc(p) THEN to_char(p, 'FM999,999,999,999,990')
    ELSE rtrim(rtrim(to_char(p, 'FM999,999,999,999,990.99'), '0'), '.') END
$$;

-- A day in words: {"ar": "20 ديسمبر 2026", "en": "20 December 2026"}.
CREATE FUNCTION app_private.mkt_day_words(p date) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN p IS NULL THEN NULL ELSE jsonb_build_object(
    'ar', extract(day FROM p)::int || ' ' || (ARRAY['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر',
      'أكتوبر', 'نوفمبر', 'ديسمبر'])[extract(month FROM p)::int] || ' ' || extract(year FROM p)::int,
    'en', extract(day FROM p)::int || ' ' || trim(to_char(p, 'FMMonth')) || ' ' || extract(year FROM p)::int) END
$$;

-- A range fact ({min, max}, a number, or text typed by hand) as {lo, hi}, or {text} when it is not a number.
CREATE FUNCTION app_private.mkt_fact_range(p jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, app_private, pg_temp AS $$
DECLARE lo numeric; hi numeric;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) = 'null' THEN RETURN NULL; END IF;
  IF jsonb_typeof(p) = 'object' THEN
    lo := app_private.record_num(coalesce(p->'min', p->'from')); hi := app_private.record_num(coalesce(p->'max', p->'to'));
  ELSIF jsonb_typeof(p) IN ('number', 'string') THEN
    lo := app_private.record_num(p); hi := lo;
    IF lo IS NULL THEN RETURN CASE WHEN nullif(btrim(p #>> '{}'), '') IS NOT NULL THEN jsonb_build_object('text', btrim(p #>> '{}')) END; END IF;
  ELSE RETURN NULL;
  END IF;
  IF lo IS NULL AND hi IS NULL THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('lo', coalesce(lo, hi), 'hi', coalesce(hi, lo));
END $$;

-- A place's name from the app's own place tables (cities, districts), in both languages; NULL when not found.
CREATE FUNCTION app_private.mkt_place_words(p_table text, p_id text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ar text; en text;
BEGIN
  IF p_id IS NULL OR p_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' OR p_table NOT IN ('cities', 'districts')
     OR to_regclass('public.' || p_table) IS NULL THEN RETURN NULL; END IF;
  EXECUTE format('SELECT nullif(btrim(coalesce(name_ar, display_name, name_en)), %L), nullif(btrim(coalesce(name_en, display_name, name_ar)), %L) FROM public.%I WHERE id = $1',
    '', '', p_table) INTO ar, en USING p_id::uuid;
  RETURN CASE WHEN ar IS NULL AND en IS NULL THEN NULL ELSE jsonb_build_object('ar', coalesce(ar, en), 'en', coalesce(en, ar)) END;
END $$;

-- Where the project is: «النرجس، الرياض» from its location (ids of a district and a city), else the city it names.
-- {"ar", "en", "city_ar", "city_en"}; NULL when nothing is known. An id is never shown.
CREATE FUNCTION app_private.mkt_location_words(p_location jsonb, p_city_name jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE city jsonb; district jsonb; typed text;
BEGIN
  IF jsonb_typeof(p_location) = 'object' THEN
    city := app_private.mkt_place_words('cities', p_location->>'city');
    district := app_private.mkt_place_words('districts', p_location->>'district');
  END IF;
  typed := CASE WHEN jsonb_typeof(p_city_name) = 'string' THEN nullif(btrim(p_city_name #>> '{}'), '') END;
  IF typed ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    city := coalesce(city, app_private.mkt_place_words('cities', typed)); typed := NULL;
  END IF;
  city := coalesce(city, CASE WHEN typed IS NOT NULL THEN jsonb_build_object('ar', typed, 'en', typed) END);
  IF city IS NULL AND district IS NULL THEN RETURN NULL; END IF;
  RETURN jsonb_build_object(
    'ar', concat_ws('، ', district->>'ar', city->>'ar'), 'en', concat_ws(', ', district->>'en', city->>'en'),
    'city_ar', city->>'ar', 'city_en', city->>'en');
END $$;

-- The builder from 20261220100000 stays as it is; the proposal's wording is made here from its result.
ALTER FUNCTION app_private.mkt_campaign_proposal_build(jsonb) RENAME TO mkt_campaign_proposal_figures;

CREATE FUNCTION app_private.mkt_campaign_proposal_build(p jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE r jsonb := app_private.mkt_campaign_proposal_figures(p); facts jsonb; q jsonb; connected text[];
  area jsonb; price jsonb; place jsonb; messages jsonb := '[]'::jsonb; audiences jsonb;
  area_ar text; area_en text; price_ar text; price_en text; search_ar text; search_en text;
BEGIN
  facts := app_private.mw_facts_live(nullif(r->>'project_id', '')::uuid);
  q := coalesce(facts->'quotable', '{}'::jsonb);
  connected := ARRAY(SELECT jsonb_array_elements_text(coalesce(r->'connected', '[]'::jsonb)));
  area := app_private.mkt_fact_range(q->'area');
  price := app_private.mkt_fact_range(q->'price');
  place := app_private.mkt_location_words(q->'location', q->'city_name');

  -- The messages to test, from the project's approved facts (never a price or promise that is not in them).
  IF area IS NOT NULL THEN
    IF area ? 'text' THEN  -- typed by hand: its unit only when it has none
      area_ar := (area->>'text') || CASE WHEN (area->>'text') ~* '(م²|م2|متر|m²|m2|sqm)' THEN '' ELSE ' م²' END;
      area_en := 'of ' || (area->>'text') || CASE WHEN (area->>'text') ~* '(م²|م2|متر|m²|m2|sqm)' THEN '' ELSE ' m²' END;
    ELSIF (area->>'lo')::numeric = (area->>'hi')::numeric THEN
      area_ar := app_private.mkt_amount_words((area->>'lo')::numeric) || ' م²';
      area_en := 'of ' || app_private.mkt_amount_words((area->>'lo')::numeric) || ' m²';
    ELSE
      area_ar := 'من ' || app_private.mkt_amount_words((area->>'lo')::numeric) || ' إلى ' || app_private.mkt_amount_words((area->>'hi')::numeric) || ' م²';
      area_en := 'from ' || app_private.mkt_amount_words((area->>'lo')::numeric) || ' to ' || app_private.mkt_amount_words((area->>'hi')::numeric) || ' m²';
    END IF;
    messages := messages || jsonb_build_array(jsonb_build_object('angle', 'space', 'title_ar', 'المساحة', 'title_en', 'Space',
      'line_ar', 'مساحات ' || area_ar, 'line_en', 'Homes ' || area_en,
      'platforms', to_jsonb(ARRAY(SELECT x FROM unnest(connected) x WHERE x IN ('meta', 'snapchat', 'tiktok')))));
  END IF;
  IF price IS NOT NULL THEN
    IF price ? 'text' THEN price_ar := price->>'text'; price_en := price->>'text';
    ELSIF (price->>'lo')::numeric = (price->>'hi')::numeric THEN
      price_ar := app_private.mkt_amount_words((price->>'lo')::numeric) || ' ريال'; price_en := 'SAR ' || app_private.mkt_amount_words((price->>'lo')::numeric);
    ELSE
      price_ar := 'من ' || app_private.mkt_amount_words((price->>'lo')::numeric) || ' إلى ' || app_private.mkt_amount_words((price->>'hi')::numeric) || ' ريال';
      price_en := 'from SAR ' || app_private.mkt_amount_words((price->>'lo')::numeric) || ' to ' || app_private.mkt_amount_words((price->>'hi')::numeric);
    END IF;
    messages := messages || jsonb_build_array(jsonb_build_object('angle', 'price', 'title_ar', 'السعر', 'title_en', 'Price',
      'line_ar', 'الأسعار ' || price_ar, 'line_en', 'Prices ' || price_en, 'platforms', to_jsonb(connected)));
  END IF;
  IF place IS NOT NULL THEN
    messages := messages || jsonb_build_array(jsonb_build_object('angle', 'location', 'title_ar', 'الموقع', 'title_en', 'Location',
      'line_ar', 'في ' || (place->>'ar'), 'line_en', 'In ' || (place->>'en'),
      'platforms', to_jsonb(ARRAY(SELECT x FROM unnest(connected) x WHERE x IN ('meta', 'snapchat')))));
  END IF;
  IF nullif(btrim(q->>'payment_plan_summary'), '') IS NOT NULL OR app_private.record_num(q->'down_payment_percent') IS NOT NULL THEN
    messages := messages || jsonb_build_array(jsonb_build_object('angle', 'payment', 'title_ar', 'خطة الدفع', 'title_en', 'Payment plan',
      'line_ar', coalesce(nullif(btrim(q->>'payment_plan_summary'), ''), 'دفعة أولى ' || app_private.mkt_amount_words(app_private.record_num(q->'down_payment_percent')) || '٪'),
      'line_en', coalesce(nullif(btrim(q->>'payment_plan_summary'), ''), app_private.mkt_amount_words(app_private.record_num(q->'down_payment_percent')) || '% down payment'),
      'platforms', to_jsonb(connected)));
  END IF;
  IF 'google_ads' = ANY (connected) THEN
    search_ar := concat_ws(' | ', r->>'project_name', CASE WHEN area_ar IS NOT NULL THEN 'مساحات ' || area_ar END, CASE WHEN price_ar IS NOT NULL THEN 'الأسعار ' || price_ar END);
    search_en := concat_ws(' | ', r->>'project_name', CASE WHEN area_en IS NOT NULL THEN 'Homes ' || area_en END, CASE WHEN price_en IS NOT NULL THEN 'Prices ' || price_en END);
    messages := messages || jsonb_build_array(jsonb_build_object('angle', 'search', 'title_ar', 'إعلان بحث', 'title_en', 'Search ad',
      'line_ar', search_ar, 'line_en', search_en, 'platforms', '["google_ads"]'::jsonb));
  END IF;

  -- The first audience is the project's city, by name.
  audiences := coalesce(r->'audiences', '[]'::jsonb);
  IF jsonb_array_length(audiences) > 0 AND audiences->0->>'kind' = 'interest' THEN
    audiences := jsonb_set(audiences, '{0}', (audiences->0) || jsonb_build_object(
      'ar', 'المهتمون بالسكن في ' || coalesce(place->>'city_ar', 'منطقة المشروع'),
      'en', 'Home seekers in ' || coalesce(place->>'city_en', 'the project''s area')));
  END IF;

  RETURN r || jsonb_build_object('messages', messages, 'audiences', audiences);
END $$;

-- What the client is asked to approve, in words: platforms by name, amounts with separators, the dates as days.
CREATE OR REPLACE FUNCTION app_private.mkt_proposal_opened() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE c public.mos_campaigns; aid uuid; scope jsonb; starts jsonb; ends jsonb;
BEGIN
  SELECT * INTO c FROM public.mos_campaigns WHERE id = NEW.campaign_id;
  SELECT coalesce(jsonb_agg(CASE x->>'platform'
      WHEN 'reserve' THEN 'احتياطي للتجربة: '
      ELSE coalesce(CASE x->>'platform' WHEN 'meta' THEN 'ميتا' WHEN 'google_ads' THEN 'جوجل' WHEN 'tiktok' THEN 'تيك توك'
        WHEN 'snapchat' THEN 'سناب شات' WHEN 'linkedin' THEN 'لينكدإن' WHEN 'x' THEN 'إكس' END, x->>'platform') || ': ' END
      || app_private.mkt_amount_words(app_private.record_num(x->'amount')) || ' ريال'), '[]'::jsonb)
    INTO scope FROM (SELECT x FROM jsonb_array_elements(coalesce(NEW.plan->'platforms', '[]'::jsonb)) x LIMIT 9) t;
  starts := app_private.mkt_day_words(nullif(NEW.plan->>'starts_on', '')::date);
  ends := app_private.mkt_day_words(nullif(NEW.plan->>'ends_on', '')::date);
  IF starts IS NOT NULL AND ends IS NOT NULL THEN
    scope := scope || jsonb_build_array('من ' || (starts->>'ar') || ' إلى ' || (ends->>'ar'));
  END IF;
  aid := app_private.mkt_spend_approval_open(c.id, 'حملة يقترحها الوكيل: ' || c.name,
    'ميزانية ' || coalesce(app_private.mkt_amount_words(app_private.record_num(NEW.plan->'budget')), '') || ' ريال موزعة على المنصات المربوطة، مع حدود لتصرف الوكيل لا تتجاوز المعتمد.',
    scope, (NEW.plan->>'budget')::numeric, NEW.plan->>'goal_text', auth.uid() IS NULL);
  IF aid IS NOT NULL THEN
    UPDATE public.app_mkt_campaign_proposals SET approval_request_id = aid, approval_status = 'waiting' WHERE id = NEW.id;
  ELSIF app_private.mkt_approvals_on() THEN
    UPDATE public.app_mkt_campaign_proposals SET approval_status = 'unopened' WHERE id = NEW.id;
  END IF;
  PERFORM app_private.mkt_agent_log(jsonb_build_object('outcome', 'proposed',
    'summary_ar', 'جهّز الوكيل مقترح حملة «' || c.name || '»', 'summary_en', 'The agent prepared a campaign proposal for «' || c.name || '»',
    'subject', 'campaign', 'subject_id', c.id, 'project_id', c.project_id, 'request_id', aid, 'link', '/m/campaigns/' || c.id || '?tab=proposal',
    'client_id', c.mkt_client_id));
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION app_private.mkt_budget_request_opened() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE c public.mos_campaigns; aid uuid;
BEGIN
  SELECT * INTO c FROM public.mos_campaigns WHERE id = NEW.campaign_id;
  aid := app_private.mkt_spend_approval_open(c.id,
    CASE NEW.kind WHEN 'initial' THEN 'ميزانية حملة ' ELSE 'زيادة ميزانية حملة ' END || c.name,
    coalesce(NEW.reason_ar, NEW.reason_en),
    jsonb_build_array(CASE NEW.kind WHEN 'initial' THEN 'ميزانية معتمدة ' ELSE 'زيادة على المعتمد ' END || app_private.mkt_amount_words(NEW.amount) || ' ريال'),
    -- Only the agent itself, with nobody signed in (a rule's run), sends as the agent; a person's call is the person's.
    NEW.amount, coalesce(NEW.reason_ar, NEW.reason_en), NEW.source <> 'person' AND auth.uid() IS NULL);
  IF aid IS NOT NULL THEN
    UPDATE public.app_mkt_campaign_budget_requests SET approval_request_id = aid, approval_status = 'waiting' WHERE id = NEW.id;
  ELSIF app_private.mkt_approvals_on() THEN
    UPDATE public.app_mkt_campaign_budget_requests SET approval_status = 'unopened' WHERE id = NEW.id;
  END IF;
  RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION app_private.mkt_amount_words(numeric), app_private.mkt_day_words(date), app_private.mkt_fact_range(jsonb),
  app_private.mkt_place_words(text, text), app_private.mkt_location_words(jsonb, jsonb), app_private.mkt_campaign_proposal_build(jsonb),
  app_private.mkt_campaign_proposal_figures(jsonb), app_private.mkt_proposal_opened(), app_private.mkt_budget_request_opened()
  FROM PUBLIC, anon, authenticated;

COMMIT;

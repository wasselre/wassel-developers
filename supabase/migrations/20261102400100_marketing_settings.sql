-- Two habits of the source systems become settings every company owns.
--
-- app_marketing_brand: what the writer writes as (name, logo, colours, fonts,
--   website, house rules, goals and calls to action). Empty fields mean "read the
--   company profile, then the product's neutral defaults"; nothing here names a
--   company. studio.view reads it, studio.brand writes it.
--
-- app_marketing_ad_settings: Instagram placements, the default destination, the
--   WhatsApp link, the currency, the Saved Audience and the fallback link that used
--   to be fixed in code. campaigns.view reads them, campaigns.manage writes them.
--
-- Both are single rows written only through the functions below, with a version
-- so two people editing at once cannot overwrite each other.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE public.app_marketing_brand (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  name_ar text NOT NULL DEFAULT '' CHECK (char_length(name_ar) <= 120),
  name_en text NOT NULL DEFAULT '' CHECK (char_length(name_en) <= 120),
  logo_file_id uuid REFERENCES public.files(id) ON DELETE SET NULL,
  -- [{"name":"Primary","hex":"#123456"}]
  colors jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(colors) = 'array'),
  -- {"heading":"…","body":"…"}
  fonts jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(fonts) = 'object'),
  website text NOT NULL DEFAULT '' CHECK (char_length(website) <= 200),
  -- [{"ar":"…","en":"…"}]: added to the rules every profile writes under.
  house_rules jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(house_rules) = 'array'),
  -- [{"key":"price","on":true,"label_ar":"…","label_en":"…","brief_en":"…"}]: changes to the product's goals.
  goals jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(goals) = 'array'),
  -- [{"ar":"…","en":"…"}]: empty means the product's neutral list.
  ctas jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(ctas) = 'array'),
  version integer NOT NULL DEFAULT 1,
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.app_marketing_brand(id) VALUES (true);

CREATE TABLE public.app_marketing_ad_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  instagram_feed boolean NOT NULL DEFAULT true,
  instagram_stories_reels boolean NOT NULL DEFAULT true,
  mobile_only boolean NOT NULL DEFAULT true,
  default_destination text NOT NULL DEFAULT 'whatsapp' CHECK (default_destination IN ('whatsapp', 'website', 'instant_form')),
  whatsapp_link text NOT NULL DEFAULT '' CHECK (whatsapp_link = '' OR whatsapp_link ~ '^https://wa\.me/[0-9]{8,15}(\?.*)?$'),
  currency text NOT NULL DEFAULT 'SAR' CHECK (currency ~ '^[A-Z]{3}$'),
  min_daily_budget numeric NOT NULL DEFAULT 40 CHECK (min_daily_budget > 0),
  saved_audience_id text CHECK (saved_audience_id IS NULL OR saved_audience_id ~ '^[0-9]{5,30}$'),
  saved_audience_name text NOT NULL DEFAULT '' CHECK (char_length(saved_audience_name) <= 200),
  saved_audience_required boolean NOT NULL DEFAULT false,
  fallback_link text NOT NULL DEFAULT '' CHECK (fallback_link = '' OR fallback_link ~ '^https://[^[:space:]]+$'),
  version integer NOT NULL DEFAULT 1,
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT app_marketing_ad_settings_one_placement CHECK (instagram_feed OR instagram_stories_reels),
  CONSTRAINT app_marketing_ad_settings_audience CHECK (NOT saved_audience_required OR saved_audience_id IS NOT NULL)
);
INSERT INTO public.app_marketing_ad_settings(id) VALUES (true);

ALTER TABLE public.app_marketing_brand ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_marketing_ad_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_marketing_brand, public.app_marketing_ad_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.app_marketing_brand, public.app_marketing_ad_settings TO authenticated;
GRANT ALL ON public.app_marketing_brand, public.app_marketing_ad_settings TO service_role;
CREATE POLICY app_marketing_brand_read ON public.app_marketing_brand FOR SELECT TO authenticated
  USING ((SELECT app_private.has('marketing', 'studio.view')));
CREATE POLICY app_marketing_ad_settings_read ON public.app_marketing_ad_settings FOR SELECT TO authenticated
  USING ((SELECT app_private.has('marketing', 'campaigns.view')));

CREATE FUNCTION public.app_marketing_brand_save(p_brand jsonb, p_base_version integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE cur public.app_marketing_brand; actor uuid := app_private.app_user_id(); c jsonb; site text := btrim(coalesce(p_brand->>'website', ''));
BEGIN
  IF NOT app_private.has('marketing', 'studio.brand') THEN
    RAISE EXCEPTION 'Permission required: brand' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_brand) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invalid brand' USING ERRCODE = 'WS400'; END IF;
  SELECT * INTO cur FROM public.app_marketing_brand WHERE id FOR UPDATE;
  IF p_base_version IS DISTINCT FROM cur.version THEN
    RAISE EXCEPTION 'The brand was changed by someone else; reload it before saving' USING ERRCODE = 'WS409';
  END IF;
  IF site <> '' AND site !~* '^(https?://)?[a-z0-9-]+(\.[a-z0-9-]+)+(/[^[:space:]]*)?$' THEN
    RAISE EXCEPTION 'Enter a valid website address' USING ERRCODE = 'WS422';
  END IF;
  FOREACH c IN ARRAY coalesce((SELECT array_agg(x) FROM jsonb_array_elements(coalesce(p_brand->'colors', '[]'::jsonb)) x), ARRAY[]::jsonb[]) LOOP
    IF coalesce(c->>'hex', '') !~ '^#[0-9A-Fa-f]{6}$' THEN RAISE EXCEPTION 'Enter each colour as a hex value such as #1F4E79' USING ERRCODE = 'WS422'; END IF;
  END LOOP;
  IF jsonb_array_length(coalesce(p_brand->'colors', '[]'::jsonb)) > 12 OR jsonb_array_length(coalesce(p_brand->'house_rules', '[]'::jsonb)) > 30
    OR jsonb_array_length(coalesce(p_brand->'ctas', '[]'::jsonb)) > 12 OR jsonb_array_length(coalesce(p_brand->'goals', '[]'::jsonb)) > 30 THEN
    RAISE EXCEPTION 'Too many items in the brand' USING ERRCODE = 'WS422';
  END IF;
  UPDATE public.app_marketing_brand SET
    name_ar = btrim(coalesce(p_brand->>'name_ar', '')), name_en = btrim(coalesce(p_brand->>'name_en', '')),
    logo_file_id = nullif(p_brand->>'logo_file_id', '')::uuid,
    colors = coalesce(p_brand->'colors', '[]'::jsonb), fonts = coalesce(p_brand->'fonts', '{}'::jsonb), website = site,
    house_rules = coalesce(p_brand->'house_rules', '[]'::jsonb), goals = coalesce(p_brand->'goals', '[]'::jsonb), ctas = coalesce(p_brand->'ctas', '[]'::jsonb),
    version = version + 1, updated_by = actor, updated_at = now()
  WHERE id RETURNING * INTO cur;
  INSERT INTO public.app_access_audit(actor_user_id, workspace_id, action, payload)
  VALUES (actor, app_private.workspace_of_kind('marketing'), 'marketing_brand.save', jsonb_build_object('version', cur.version));
  RETURN to_jsonb(cur) - 'id';
END $$;

CREATE FUNCTION public.app_marketing_ad_settings_save(p_settings jsonb, p_base_version integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE cur public.app_marketing_ad_settings; actor uuid := app_private.app_user_id();
BEGIN
  IF NOT app_private.has('marketing', 'campaigns.manage') THEN
    RAISE EXCEPTION 'Permission required: paid ad settings' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_settings) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invalid settings' USING ERRCODE = 'WS400'; END IF;
  SELECT * INTO cur FROM public.app_marketing_ad_settings WHERE id FOR UPDATE;
  IF p_base_version IS DISTINCT FROM cur.version THEN
    RAISE EXCEPTION 'These settings were changed by someone else; reload them before saving' USING ERRCODE = 'WS409';
  END IF;
  BEGIN
    UPDATE public.app_marketing_ad_settings SET
      instagram_feed = coalesce((p_settings->>'instagram_feed')::boolean, instagram_feed),
      instagram_stories_reels = coalesce((p_settings->>'instagram_stories_reels')::boolean, instagram_stories_reels),
      mobile_only = coalesce((p_settings->>'mobile_only')::boolean, mobile_only),
      default_destination = coalesce(p_settings->>'default_destination', default_destination),
      whatsapp_link = btrim(coalesce(p_settings->>'whatsapp_link', whatsapp_link)),
      currency = upper(btrim(coalesce(p_settings->>'currency', currency))),
      min_daily_budget = coalesce((p_settings->>'min_daily_budget')::numeric, min_daily_budget),
      saved_audience_id = CASE WHEN p_settings ? 'saved_audience_id' THEN nullif(btrim(p_settings->>'saved_audience_id'), '') ELSE saved_audience_id END,
      saved_audience_name = btrim(coalesce(p_settings->>'saved_audience_name', saved_audience_name)),
      saved_audience_required = coalesce((p_settings->>'saved_audience_required')::boolean, saved_audience_required),
      fallback_link = btrim(coalesce(p_settings->>'fallback_link', fallback_link)),
      version = version + 1, updated_by = actor, updated_at = now()
    WHERE id RETURNING * INTO cur;
  EXCEPTION WHEN check_violation OR invalid_text_representation THEN
    RAISE EXCEPTION 'Check the paid ad settings: a link, the currency or the budget is not valid, or no Saved Audience is chosen' USING ERRCODE = 'WS422';
  END;
  INSERT INTO public.app_access_audit(actor_user_id, workspace_id, action, payload)
  VALUES (actor, app_private.workspace_of_kind('marketing'), 'marketing_ad_settings.save', jsonb_build_object('version', cur.version));
  RETURN to_jsonb(cur) - 'id';
END $$;

REVOKE ALL ON FUNCTION public.app_marketing_brand_save(jsonb, integer), public.app_marketing_ad_settings_save(jsonb, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_marketing_brand_save(jsonb, integer), public.app_marketing_ad_settings_save(jsonb, integer) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

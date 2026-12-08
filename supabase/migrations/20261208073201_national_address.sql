-- National Address verification with Saudi Post (owner, 6 Dec 2026; docs/national-address.md).
--
-- A person checks a Saudi National Address (building number, postal code, additional number) with Saudi Post's
-- own API through /api/national-address. Two places use it: the buyer on a deal (Sales) and a building's Ejar
-- details (Property). It only shows what Saudi Post holds; nothing is blocked by it.
--
-- Every check is one row of app_national_address_checks, written only by the server (service role) after Saudi
-- Post answered, so nobody can record an address Saudi Post did not confirm. The buyer's or building's address is
-- the latest verified check. People read it through app_national_address_saved, under their own access.
--
-- Every company shares Wassel's one Saudi Post key (the free plan allows 100 calls a month for all of them), so
-- each call is reserved in app_national_address_calls before it is made, within this company's monthly share and
-- each person's hourly limit (app_national_address_settings, set by Wassel's fleet).
--
-- Backward compatible and replayable: new keys, a new table and new functions only; no company data.

-- ---------------------------------------------------------------- permissions
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
 ('national_address.view', 'sales', true, false, 'See a buyer''s National Address confirmed by Saudi Post (SPL)',
  'عرض العنوان الوطني الموثّق للمشتري', 49),
 ('national_address.verify', 'sales', true, false, 'Check a buyer''s National Address with Saudi Post (SPL)',
  'التحقق من العنوان الوطني للمشتري لدى سبل', 50),
 ('pm.ejar.address_verify', 'property', false, false, 'Check a building''s National Address with Saudi Post (SPL)',
  'التحقق من العنوان الوطني للمبنى لدى سبل', 35)
ON CONFLICT (key) DO NOTHING;

-- Whoever sees deals sees and checks their buyers' addresses, in the same scope (own, team or all). The owner can
-- then keep checks, which spend Wassel's shared calls, to fewer roles.
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT rp.role_id, k.key, rp.scope
  FROM public.app_workspace_role_permissions rp
  CROSS JOIN (VALUES ('national_address.view'), ('national_address.verify')) AS k(key)
 WHERE rp.permission_key = 'deals.view'
ON CONFLICT (role_id, permission_key) DO NOTHING;

-- Whoever fills a building's Ejar details checks its address.
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT rp.role_id, 'pm.ejar.address_verify', 'all'
  FROM public.app_workspace_role_permissions rp
 WHERE rp.permission_key = 'pm.properties.manage'
ON CONFLICT (role_id, permission_key) DO NOTHING;

-- ---------------------------------------------------------------- the checks
-- One row per check. A client's or building's rows go with it.
CREATE TABLE IF NOT EXISTS public.app_national_address_checks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid REFERENCES public.records(id) ON DELETE CASCADE,
  building_id uuid REFERENCES public.app_pm_buildings(id) ON DELETE CASCADE,
  building_number text NOT NULL CHECK (building_number ~ '^[0-9]{4}$'),
  postal_code text NOT NULL CHECK (postal_code ~ '^[0-9]{5}$'),
  additional_number text NOT NULL CHECK (additional_number ~ '^[0-9]{4}$'),
  outcome text NOT NULL CHECK (outcome IN ('verified', 'not_found', 'failed')),
  reason text CHECK (reason IN ('key_refused', 'limit_reached', 'busy', 'unavailable', 'unreadable')),
  -- What Saudi Post returned: street, district, city, region, latitude, longitude and the three numbers.
  address jsonb CHECK (address IS NULL OR jsonb_typeof(address) = 'object'),
  -- The answer came from a check of the same numbers within a day, without asking Saudi Post again.
  reused boolean NOT NULL DEFAULT false,
  checked_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  checked_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT app_national_address_checks_one_target CHECK ((client_id IS NULL) <> (building_id IS NULL)),
  CONSTRAINT app_national_address_checks_address CHECK ((outcome = 'verified') = (address IS NOT NULL)),
  CONSTRAINT app_national_address_checks_reason CHECK ((outcome = 'failed') = (reason IS NOT NULL)),
  CONSTRAINT app_national_address_checks_reuse CHECK (NOT reused OR outcome <> 'failed')
);
CREATE INDEX IF NOT EXISTS app_national_address_checks_client ON public.app_national_address_checks(client_id, checked_at DESC) WHERE client_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS app_national_address_checks_building ON public.app_national_address_checks(building_id, checked_at DESC) WHERE building_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS app_national_address_checks_numbers ON public.app_national_address_checks(building_number, postal_code, additional_number, checked_at DESC)
  WHERE NOT reused AND outcome <> 'failed';
CREATE INDEX IF NOT EXISTS app_national_address_checks_refusals ON public.app_national_address_checks(checked_at DESC) WHERE outcome = 'failed';

ALTER TABLE public.app_national_address_checks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_national_address_checks FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_national_address_checks TO service_role;

-- ---------------------------------------------------------------- Wassel's shared calls
-- Every call made to Saudi Post, reserved before it is made, so the limits count calls whatever their outcome.
CREATE TABLE IF NOT EXISTS public.app_national_address_calls (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  called_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  called_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS app_national_address_calls_at ON public.app_national_address_calls(called_at DESC);
CREATE INDEX IF NOT EXISTS app_national_address_calls_person ON public.app_national_address_calls(called_by, called_at DESC);

-- This company's share of Wassel's calls. One row; Wassel's fleet changes it with the service role. The defaults
-- suit Saudi Post's free Development plan, which allows 100 calls a month for every company together.
CREATE TABLE IF NOT EXISTS public.app_national_address_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  monthly_calls integer NOT NULL DEFAULT 15 CHECK (monthly_calls >= 0),
  hourly_calls_per_person integer NOT NULL DEFAULT 5 CHECK (hourly_calls_per_person > 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.app_national_address_settings(id) VALUES (true) ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.app_national_address_calls ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_national_address_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_national_address_calls, public.app_national_address_settings FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_national_address_calls, public.app_national_address_settings TO service_role;

-- ---------------------------------------------------------------- access
-- May the signed-in person reach this buyer (with one of the given Sales keys, in that key's scope) or this
-- building (Property pm.ejar.address_verify, on a building they see)? Refuses with WS403 without the permission
-- and WS404 for a buyer or building outside the person's scope.
CREATE OR REPLACE FUNCTION app_private.national_address_reach(p_target text, p_id uuid, p_client_keys text[]) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_manager uuid; v_found boolean;
BEGIN
  IF app_private.app_user_id() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF p_target = 'client' THEN
    IF NOT app_private.is_foundation_administrator() AND NOT EXISTS (SELECT 1 FROM unnest(p_client_keys) k(key) WHERE app_private.has('sales', k.key)) THEN
      RAISE EXCEPTION 'permission_required: %', array_to_string(p_client_keys, ' / ') USING ERRCODE = 'WS403';
    END IF;
    SELECT true INTO v_found FROM public.records c JOIN public.models m ON m.id = c.model_id WHERE c.id = p_id AND m.name = 'clients';
    IF v_found IS NULL OR NOT EXISTS (SELECT 1 FROM unnest(p_client_keys) k(key) WHERE app_private.sales_client_scope(p_id, k.key)) THEN
      RAISE EXCEPTION 'client_not_found: This buyer is not available' USING ERRCODE = 'WS404';
    END IF;
  ELSIF p_target = 'building' THEN
    PERFORM app_private.pm_require('pm.ejar.address_verify');
    SELECT true, b.manager_user_id INTO v_found, v_manager FROM public.app_pm_buildings b WHERE b.id = p_id;
    IF v_found IS NULL OR NOT app_private.pm_sees('pm.properties.view', v_manager, NULL) THEN
      RAISE EXCEPTION 'building_not_found: This building is not available' USING ERRCODE = 'WS404';
    END IF;
  ELSE
    RAISE EXCEPTION 'unknown_target: %', p_target USING ERRCODE = 'WS400';
  END IF;
END $$;
REVOKE ALL ON FUNCTION app_private.national_address_reach(text, uuid, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.national_address_reach(text, uuid, text[]) TO service_role;

-- May the signed-in person check this buyer's (Sales national_address.verify) or building's address?
CREATE OR REPLACE FUNCTION public.app_national_address_may_verify(p_target text, p_id uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.national_address_reach(p_target, p_id, ARRAY['national_address.verify']);
END $$;

-- The latest verified address of this buyer (Sales national_address.view or .verify, in its scope) or building,
-- with when and by whom it was checked; NULL when none.
CREATE OR REPLACE FUNCTION public.app_national_address_saved(p_target text, p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE r record;
BEGIN
  PERFORM app_private.national_address_reach(p_target, p_id, ARRAY['national_address.view', 'national_address.verify']);
  SELECT k.address, k.checked_at, u.name_ar, u.name_en INTO r
    FROM public.app_national_address_checks k LEFT JOIN public.users u ON u.id = k.checked_by
   WHERE k.outcome = 'verified'
     AND ((p_target = 'client' AND k.client_id = p_id) OR (p_target = 'building' AND k.building_id = p_id))
   ORDER BY k.checked_at DESC, k.id DESC LIMIT 1;
  IF r.address IS NULL THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('address', r.address, 'checked_at', r.checked_at,
    'checked_by_ar', coalesce(nullif(btrim(r.name_ar), ''), nullif(btrim(r.name_en), '')),
    'checked_by_en', coalesce(nullif(btrim(r.name_en), ''), nullif(btrim(r.name_ar), '')));
END $$;

REVOKE ALL ON FUNCTION public.app_national_address_may_verify(text, uuid), public.app_national_address_saved(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_national_address_may_verify(text, uuid), public.app_national_address_saved(text, uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------- the server's steps (service role only)
-- The active person behind a signed-in call, from the auth id the server verified.
CREATE OR REPLACE FUNCTION app_private.national_address_actor(p_auth_uid uuid) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v uuid;
BEGIN
  SELECT u.id INTO v FROM public.users u WHERE u.auth_uid = p_auth_uid AND u.is_active LIMIT 1;
  IF v IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  RETURN v;
END $$;
REVOKE ALL ON FUNCTION app_private.national_address_actor(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.national_address_actor(uuid) TO service_role;

-- Before asking Saudi Post, in this order:
--   reuse            a definitive answer for the same numbers within a day: no call;
--   paused           Saudi Post said Wassel's allowance is used up (within a day) or refused the key (within an hour);
--   company_limited  this company made its monthly share of calls (Riyadh calendar month);
--   limited          the person made their hourly calls.
-- Otherwise the call is reserved and counted ({"limited": false, "call": id}); only Saudi Post's "busy" answer gives
-- it back (app_national_address_record). One step at a time per company, so parallel requests cannot pass the limits
-- together.
CREATE OR REPLACE FUNCTION public.app_national_address_begin(p_auth_uid uuid, p_building text, p_postal text, p_additional text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE
  v_actor uuid := app_private.national_address_actor(p_auth_uid);
  r record;
  v_paused text;
  v_monthly integer;
  v_hourly integer;
  v_calls integer;
  v_call uuid;
  -- The Riyadh calendar month, whatever the session's time zone.
  v_month_start timestamptz := date_trunc('month', now() AT TIME ZONE 'Asia/Riyadh') AT TIME ZONE 'Asia/Riyadh';
BEGIN
  SELECT k.outcome, k.address, k.checked_at INTO r FROM public.app_national_address_checks k
   WHERE k.building_number = p_building AND k.postal_code = p_postal AND k.additional_number = p_additional
     AND NOT k.reused AND k.outcome <> 'failed' AND k.checked_at > now() - interval '24 hours'
   ORDER BY k.checked_at DESC LIMIT 1;
  IF r.outcome IS NOT NULL THEN
    RETURN jsonb_build_object('reuse', jsonb_build_object('outcome', r.outcome, 'address', r.address, 'checked_at', r.checked_at));
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('app_national_address_calls'));
  SELECT k.reason INTO v_paused FROM public.app_national_address_checks k
   WHERE k.outcome = 'failed'
     AND ((k.reason = 'limit_reached' AND k.checked_at > now() - interval '24 hours')
       OR (k.reason = 'key_refused' AND k.checked_at > now() - interval '1 hour'))
   ORDER BY k.checked_at DESC LIMIT 1;
  IF v_paused IS NOT NULL THEN RETURN jsonb_build_object('paused', v_paused); END IF;

  SELECT coalesce(max(s.monthly_calls), 15), coalesce(max(s.hourly_calls_per_person), 5) INTO v_monthly, v_hourly
    FROM public.app_national_address_settings s;
  SELECT count(*) INTO v_calls FROM public.app_national_address_calls c WHERE c.called_at >= v_month_start;
  IF v_calls >= v_monthly THEN RETURN jsonb_build_object('company_limited', true); END IF;
  SELECT count(*) INTO v_calls FROM public.app_national_address_calls c
   WHERE c.called_by = v_actor AND c.called_at > now() - interval '1 hour';
  IF v_calls >= v_hourly THEN RETURN jsonb_build_object('limited', true); END IF;

  INSERT INTO public.app_national_address_calls(called_by) VALUES (v_actor) RETURNING id INTO v_call;
  RETURN jsonb_build_object('limited', false, 'call', v_call);
END $$;

-- Records a check after Saudi Post answered (or a reused answer). The address keeps only the reviewed keys, and its
-- three numbers are always the ones checked. When Saudi Post answered "busy" (it turned the call away), the call
-- reserved by app_national_address_begin is given back, so retrying does not spend the person's or company's calls.
CREATE OR REPLACE FUNCTION public.app_national_address_record(p_auth_uid uuid, p_target text, p_id uuid, p_building text, p_postal text,
  p_additional text, p_outcome text, p_reason text, p_address jsonb, p_reused boolean, p_call uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_actor uuid := app_private.national_address_actor(p_auth_uid); v_address jsonb; v_at timestamptz;
BEGIN
  IF p_target NOT IN ('client', 'building') THEN RAISE EXCEPTION 'unknown_target: %', p_target USING ERRCODE = 'WS400'; END IF;
  IF p_outcome = 'verified' THEN
    IF p_address IS NULL OR jsonb_typeof(p_address) <> 'object' THEN RAISE EXCEPTION 'address_required: A verified check needs its address' USING ERRCODE = 'WS400'; END IF;
    v_address := jsonb_build_object(
      'building_number', p_building, 'postal_code', p_postal, 'additional_number', p_additional,
      'street', left(nullif(btrim(p_address->>'street'), ''), 200), 'district', left(nullif(btrim(p_address->>'district'), ''), 200),
      'city', left(nullif(btrim(p_address->>'city'), ''), 200), 'region', left(nullif(btrim(p_address->>'region'), ''), 200),
      'latitude', CASE WHEN jsonb_typeof(p_address->'latitude') = 'number' AND abs((p_address->>'latitude')::numeric) <= 90 THEN p_address->'latitude' END,
      'longitude', CASE WHEN jsonb_typeof(p_address->'longitude') = 'number' AND abs((p_address->>'longitude')::numeric) <= 180 THEN p_address->'longitude' END);
  END IF;
  INSERT INTO public.app_national_address_checks(client_id, building_id, building_number, postal_code, additional_number, outcome, reason,
    address, reused, checked_by)
  VALUES (CASE WHEN p_target = 'client' THEN p_id END, CASE WHEN p_target = 'building' THEN p_id END, p_building, p_postal, p_additional,
    p_outcome, CASE WHEN p_outcome = 'failed' THEN p_reason END, v_address, coalesce(p_reused, false), v_actor)
  RETURNING checked_at INTO v_at;
  IF p_outcome = 'failed' AND p_reason = 'busy' AND p_call IS NOT NULL THEN
    DELETE FROM public.app_national_address_calls c WHERE c.id = p_call AND c.called_by = v_actor;
  END IF;
  RETURN jsonb_build_object('checked_at', v_at);
END $$;

REVOKE ALL ON FUNCTION public.app_national_address_begin(uuid, text, text, text),
  public.app_national_address_record(uuid, text, uuid, text, text, text, text, text, jsonb, boolean, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_national_address_begin(uuid, text, text, text),
  public.app_national_address_record(uuid, text, uuid, text, text, text, text, text, jsonb, boolean, uuid) TO service_role;

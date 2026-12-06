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
-- Backward compatible and replayable: new keys, a new table and new functions only; no company data.

-- ---------------------------------------------------------------- permissions
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
 ('national_address.verify', 'sales', true, false, 'See a buyer''s National Address and check it with Saudi Post (SPL)',
  'عرض العنوان الوطني للمشتري والتحقق منه لدى سبل', 50),
 ('pm.ejar.address_verify', 'property', false, false, 'Check a building''s National Address with Saudi Post (SPL)',
  'التحقق من العنوان الوطني للمبنى لدى سبل', 35)
ON CONFLICT (key) DO NOTHING;

-- Whoever sees deals sees and checks their buyers' addresses, in the same scope (own, team or all).
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT rp.role_id, 'national_address.verify', rp.scope
  FROM public.app_workspace_role_permissions rp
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
CREATE INDEX IF NOT EXISTS app_national_address_checks_person ON public.app_national_address_checks(checked_by, checked_at DESC) WHERE NOT reused;

ALTER TABLE public.app_national_address_checks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_national_address_checks FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_national_address_checks TO service_role;

-- ---------------------------------------------------------------- access
-- May the signed-in person check (and see) this buyer's or building's address? Refuses with WS403 without the
-- feature's permission and WS404 for a buyer or building outside the person's scope.
CREATE OR REPLACE FUNCTION public.app_national_address_may_verify(p_target text, p_id uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_manager uuid; v_found boolean;
BEGIN
  IF app_private.app_user_id() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF p_target = 'client' THEN
    IF NOT app_private.has('sales', 'national_address.verify') AND NOT app_private.is_foundation_administrator() THEN
      RAISE EXCEPTION 'permission_required: national_address.verify' USING ERRCODE = 'WS403';
    END IF;
    SELECT true INTO v_found FROM public.records c JOIN public.models m ON m.id = c.model_id WHERE c.id = p_id AND m.name = 'clients';
    IF v_found IS NULL OR NOT app_private.sales_client_scope(p_id, 'national_address.verify') THEN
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

-- The latest verified address of this buyer or building, with when and by whom it was checked; NULL when none.
CREATE OR REPLACE FUNCTION public.app_national_address_saved(p_target text, p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE r record;
BEGIN
  PERFORM public.app_national_address_may_verify(p_target, p_id);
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

-- Before asking Saudi Post: a definitive answer for the same numbers within a day is reused (Saudi Post's free
-- plan allows 100 calls a month for every company on Wassel's key), and a person past 20 calls in the last hour
-- waits. Failed calls count toward that hour.
CREATE OR REPLACE FUNCTION public.app_national_address_begin(p_auth_uid uuid, p_building text, p_postal text, p_additional text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_actor uuid := app_private.national_address_actor(p_auth_uid); r record; v_calls integer;
BEGIN
  SELECT k.outcome, k.address, k.checked_at INTO r FROM public.app_national_address_checks k
   WHERE k.building_number = p_building AND k.postal_code = p_postal AND k.additional_number = p_additional
     AND NOT k.reused AND k.outcome <> 'failed' AND k.checked_at > now() - interval '24 hours'
   ORDER BY k.checked_at DESC LIMIT 1;
  IF r.outcome IS NOT NULL THEN
    RETURN jsonb_build_object('reuse', jsonb_build_object('outcome', r.outcome, 'address', r.address, 'checked_at', r.checked_at));
  END IF;
  SELECT count(*) INTO v_calls FROM public.app_national_address_checks k
   WHERE k.checked_by = v_actor AND NOT k.reused AND k.checked_at > now() - interval '1 hour';
  RETURN jsonb_build_object('limited', v_calls >= 20);
END $$;

-- Records a check after Saudi Post answered (or a reused answer). The address keeps only the reviewed keys, and its
-- three numbers are always the ones checked.
CREATE OR REPLACE FUNCTION public.app_national_address_record(p_auth_uid uuid, p_target text, p_id uuid, p_building text, p_postal text,
  p_additional text, p_outcome text, p_reason text, p_address jsonb, p_reused boolean) RETURNS jsonb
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
  RETURN jsonb_build_object('checked_at', v_at);
END $$;

REVOKE ALL ON FUNCTION public.app_national_address_begin(uuid, text, text, text),
  public.app_national_address_record(uuid, text, uuid, text, text, text, text, text, jsonb, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_national_address_begin(uuid, text, text, text),
  public.app_national_address_record(uuid, text, uuid, text, text, text, text, text, jsonb, boolean) TO service_role;

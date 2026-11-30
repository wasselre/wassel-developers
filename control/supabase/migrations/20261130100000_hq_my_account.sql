-- HQ «حسابي» (My account), owner request 2026-11-30: every HQ user keeps their own name and mobile number beside the
-- email and password they sign in with. Name and number are saved here by the person themself; the email changes
-- through the hq-users function (it is the sign-in), which calls hq_user_service_email after Auth accepts it.
-- Backward compatible: two nullable columns, hq_me gains two keys, two new functions.

ALTER TABLE public.fleet_operators
  ADD COLUMN IF NOT EXISTS full_name text,
  ADD COLUMN IF NOT EXISTS phone text;

ALTER TABLE public.fleet_operators
  ADD CONSTRAINT fleet_operators_full_name_check CHECK (full_name IS NULL OR char_length(full_name) BETWEEN 2 AND 80),
  -- Stored in international form: + then 8 to 15 digits (+9665…).
  ADD CONSTRAINT fleet_operators_phone_check CHECK (phone IS NULL OR phone ~ '^\+[1-9][0-9]{7,14}$');

CREATE OR REPLACE FUNCTION public.hq_me() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  RETURN jsonb_build_object(
    'operator', control_private.is_operator(),
    'switchedOff', EXISTS (SELECT 1 FROM public.fleet_operators o WHERE o.user_id = auth.uid() AND NOT o.active),
    'email', (SELECT o.email FROM public.fleet_operators o WHERE o.user_id = auth.uid()),
    'name', (SELECT o.full_name FROM public.fleet_operators o WHERE o.user_id = auth.uid()),
    'phone', (SELECT o.phone FROM public.fleet_operators o WHERE o.user_id = auth.uid()),
    'aal', coalesce(auth.jwt() ->> 'aal', ''),
    'secondFactorRequired', coalesce((SELECT s.value FROM public.control_settings s WHERE s.key = 'hq_require_aal2'), 'on') = 'on',
    'keys', CASE WHEN control_private.is_operator() THEN (
      SELECT coalesce(jsonb_agg(p.key ORDER BY p.key), '[]'::jsonb) FROM public.fleet_operator_permissions p
      WHERE p.user_id = auth.uid()) ELSE '[]'::jsonb END);
END $$;

-- Your own name and mobile number. Anyone switched on in HQ may change their own, whatever else they may open.
-- An empty value clears it. The number may be typed as 05…, 9665…, 009665… or +…; it is stored as +….
CREATE FUNCTION public.hq_my_account_save(p_name text, p_phone text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE
  v_name text := nullif(regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g'), '');
  v_digits text := regexp_replace(coalesce(p_phone, ''), '[\s\-().]', '', 'g');
  v_phone text;
  v_before public.fleet_operators;
BEGIN
  IF NOT control_private.is_operator() THEN RAISE EXCEPTION 'permission_required'; END IF;
  IF v_name IS NOT NULL AND char_length(v_name) NOT BETWEEN 2 AND 80 THEN RAISE EXCEPTION 'invalid_name'; END IF;
  IF v_digits = '' THEN
    v_phone := NULL;
  ELSIF v_digits ~ '^05[0-9]{8}$' THEN
    v_phone := '+966' || substr(v_digits, 2);
  ELSIF v_digits ~ '^5[0-9]{8}$' THEN
    v_phone := '+966' || v_digits;
  ELSIF v_digits ~ '^00[1-9][0-9]{7,14}$' THEN
    v_phone := '+' || substr(v_digits, 3);
  ELSIF v_digits ~ '^\+[1-9][0-9]{7,14}$' THEN
    v_phone := v_digits;
  ELSIF v_digits ~ '^[1-9][0-9]{10,14}$' THEN
    v_phone := '+' || v_digits;
  ELSE
    RAISE EXCEPTION 'invalid_phone';
  END IF;

  SELECT * INTO v_before FROM public.fleet_operators o WHERE o.user_id = auth.uid() FOR UPDATE;
  UPDATE public.fleet_operators SET full_name = v_name, phone = v_phone WHERE user_id = auth.uid();
  IF v_before.full_name IS DISTINCT FROM v_name OR v_before.phone IS DISTINCT FROM v_phone THEN
    INSERT INTO public.fleet_audit(actor, action, slug, detail)
    VALUES (auth.uid()::text, 'hq_my_account', NULL, jsonb_build_object(
      'nameChanged', v_before.full_name IS DISTINCT FROM v_name,
      'phoneChanged', v_before.phone IS DISTINCT FROM v_phone));
  END IF;
  RETURN jsonb_build_object('name', v_name, 'phone', v_phone);
END $$;

-- Called by the hq-users function after Auth has moved the person's sign-in to the new email.
CREATE FUNCTION public.hq_user_service_email(p_user uuid, p_email text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_before text;
BEGIN
  SELECT o.email INTO v_before FROM public.fleet_operators o WHERE o.user_id = p_user AND o.active FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'permission_required'; END IF;
  UPDATE public.fleet_operators SET email = lower(btrim(p_email)) WHERE user_id = p_user;
  INSERT INTO public.fleet_audit(actor, action, slug, detail)
  VALUES (p_user::text, 'hq_user_email', NULL, jsonb_build_object('from', v_before, 'to', lower(btrim(p_email)), 'own', true, 'via', 'hq-users'));
END $$;

REVOKE ALL ON FUNCTION public.hq_my_account_save(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.hq_my_account_save(text, text) TO authenticated;
REVOKE ALL ON FUNCTION public.hq_user_service_email(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hq_user_service_email(uuid, text) TO service_role;

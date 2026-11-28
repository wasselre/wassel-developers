-- Wassel HQ users (owner decision 2026-11-28): HQ manages its own users like the app does. Whoever holds
-- hq.users.manage creates a person with an email and a password, ticks what they may open, and can switch them off.
-- Sign-in is email and password only: the owner switched off the authenticator step for everyone
-- (control_settings.hq_require_aal2 = off), knowing that a password alone then opens everything its holder may open.
-- The setting stays a switch: 'on' brings the second factor back for every HQ function.

INSERT INTO public.fleet_permission_catalog(key, label_en, label_ar) VALUES
  ('hq.users.manage', 'Manage HQ users and what they may open', 'إدارة مستخدمي المقر وما يفتحه كل منهم')
ON CONFLICT (key) DO NOTHING;

-- The owner already holds the release key; he gets user management with it.
INSERT INTO public.fleet_operator_permissions(user_id, key)
SELECT p.user_id, 'hq.users.manage' FROM public.fleet_operator_permissions p WHERE p.key = 'fleet.release'
ON CONFLICT DO NOTHING;

UPDATE public.control_settings SET value = 'off' WHERE key = 'hq_require_aal2';
INSERT INTO public.control_settings(key, value) VALUES ('hq_require_aal2', 'off') ON CONFLICT (key) DO NOTHING;

-- Whether an operator may manage users (for the server function, which acts with the service key).
CREATE FUNCTION control_private.hq_user_manager(p_actor uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.fleet_operators o JOIN public.fleet_operator_permissions p ON p.user_id = o.user_id
    WHERE o.user_id = p_actor AND o.active AND p.key = 'hq.users.manage');
$$;

CREATE FUNCTION control_private.hq_user_json(p_user uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RETURN (SELECT jsonb_build_object('id', o.user_id, 'email', o.email, 'active', o.active, 'addedAt', o.added_at,
    'lastSignInAt', (SELECT u.last_sign_in_at FROM auth.users u WHERE u.id = o.user_id),
    'keys', (SELECT coalesce(jsonb_agg(p.key ORDER BY p.key), '[]'::jsonb) FROM public.fleet_operator_permissions p WHERE p.user_id = o.user_id))
  FROM public.fleet_operators o WHERE o.user_id = p_user);
END $$;

-- What can be given: the whole permission catalogue, with labels.
CREATE FUNCTION public.hq_permissions() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  PERFORM control_private.hq_guard('hq.users.manage');
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('key', c.key, 'labelEn', c.label_en, 'labelAr', c.label_ar) ORDER BY c.key), '[]'::jsonb)
    FROM public.fleet_permission_catalog c);
END $$;

CREATE FUNCTION public.hq_users() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  PERFORM control_private.hq_guard('hq.users.manage');
  RETURN (SELECT coalesce(jsonb_agg(control_private.hq_user_json(o.user_id) ORDER BY o.active DESC, o.email), '[]'::jsonb)
    FROM public.fleet_operators o);
END $$;

-- Replace what a user may open, and switch them on or off. No one can take away their own user management or
-- switch themselves off, so HQ always keeps someone who can manage users.
CREATE FUNCTION public.hq_user_access(p_user uuid, p_keys text[], p_active boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v_keys text[] := coalesce(p_keys, '{}');
BEGIN
  PERFORM control_private.hq_guard('hq.users.manage');
  IF NOT EXISTS (SELECT 1 FROM public.fleet_operators o WHERE o.user_id = p_user) THEN RAISE EXCEPTION 'user_not_found' USING ERRCODE = 'P0002'; END IF;
  IF p_active IS NULL THEN RAISE EXCEPTION 'invalid_active' USING ERRCODE = '22023'; END IF;
  IF EXISTS (SELECT 1 FROM unnest(v_keys) k WHERE NOT EXISTS (SELECT 1 FROM public.fleet_permission_catalog c WHERE c.key = k)) THEN
    RAISE EXCEPTION 'invalid_keys' USING ERRCODE = '22023';
  END IF;
  IF p_user = auth.uid() AND (NOT p_active OR NOT ('hq.users.manage' = ANY (v_keys))) THEN
    RAISE EXCEPTION 'cannot_lock_yourself_out' USING ERRCODE = '22023';
  END IF;
  UPDATE public.fleet_operators SET active = p_active WHERE user_id = p_user;
  DELETE FROM public.fleet_operator_permissions WHERE user_id = p_user AND NOT (key = ANY (v_keys));
  INSERT INTO public.fleet_operator_permissions(user_id, key) SELECT p_user, k FROM unnest(v_keys) k ON CONFLICT DO NOTHING;
  PERFORM control_private.hq_audit('hq_user_access', NULL, jsonb_build_object('user', p_user,
    'email', (SELECT o.email FROM public.fleet_operators o WHERE o.user_id = p_user), 'keys', to_jsonb(v_keys), 'active', p_active));
  RETURN control_private.hq_user_json(p_user);
END $$;

-- Service only (the hq-users function, after it created the sign-in): make the person an operator with their keys.
CREATE FUNCTION public.hq_user_service_add(p_actor uuid, p_user uuid, p_email text, p_keys text[]) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v_keys text[] := coalesce(p_keys, '{}');
BEGIN
  IF NOT control_private.hq_user_manager(p_actor) THEN RAISE EXCEPTION 'permission_required' USING ERRCODE = '42501', DETAIL = 'hq.users.manage'; END IF;
  IF EXISTS (SELECT 1 FROM unnest(v_keys) k WHERE NOT EXISTS (SELECT 1 FROM public.fleet_permission_catalog c WHERE c.key = k)) THEN
    RAISE EXCEPTION 'invalid_keys' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.fleet_operators o WHERE o.user_id = p_user AND o.active) THEN
    RAISE EXCEPTION 'email_taken' USING ERRCODE = '23505';
  END IF;
  -- Someone switched off earlier comes back with exactly what was ticked now.
  INSERT INTO public.fleet_operators(user_id, email, active) VALUES (p_user, lower(btrim(p_email)), true)
  ON CONFLICT (user_id) DO UPDATE SET email = EXCLUDED.email, active = true;
  DELETE FROM public.fleet_operator_permissions WHERE user_id = p_user AND NOT (key = ANY (v_keys));
  INSERT INTO public.fleet_operator_permissions(user_id, key) SELECT p_user, k FROM unnest(v_keys) k ON CONFLICT DO NOTHING;
  INSERT INTO public.fleet_audit(actor, action, slug, detail)
  VALUES (p_actor::text, 'hq_user_add', NULL, jsonb_build_object('user', p_user, 'email', lower(btrim(p_email)), 'keys', to_jsonb(v_keys), 'via', 'hq-users'));
  RETURN control_private.hq_user_json(p_user);
END $$;

CREATE FUNCTION public.hq_user_service_manager(p_actor uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  SELECT control_private.hq_user_manager(p_actor);
$$;

-- Service only: whether this sign-in is already a switched-on HQ user (then adding them again is refused before
-- their password is touched).
CREATE FUNCTION public.hq_user_service_is_active(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.fleet_operators o WHERE o.user_id = p_user AND o.active);
$$;

CREATE FUNCTION public.hq_user_service_audit(p_actor uuid, p_action text, p_detail jsonb) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  INSERT INTO public.fleet_audit(actor, action, slug, detail) VALUES (p_actor::text, p_action, NULL, coalesce(p_detail, '{}'::jsonb) || '{"via":"hq-users"}');
$$;

REVOKE ALL ON FUNCTION control_private.hq_user_manager(uuid), control_private.hq_user_json(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.hq_permissions(), public.hq_users(), public.hq_user_access(uuid, text[], boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.hq_permissions(), public.hq_users(), public.hq_user_access(uuid, text[], boolean) TO authenticated;
REVOKE ALL ON FUNCTION public.hq_user_service_add(uuid, uuid, text, text[]), public.hq_user_service_manager(uuid),
  public.hq_user_service_is_active(uuid), public.hq_user_service_audit(uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hq_user_service_add(uuid, uuid, text, text[]), public.hq_user_service_manager(uuid),
  public.hq_user_service_is_active(uuid), public.hq_user_service_audit(uuid, text, jsonb) TO service_role;

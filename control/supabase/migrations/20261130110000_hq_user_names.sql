-- HQ Users shows each person's own name and mobile number (saved from «حسابي», 20261130100000_hq_my_account), so a
-- manager sees who someone is, not only their email (review DBW-1, 2026-11-30). Backward compatible: two new keys.

CREATE OR REPLACE FUNCTION control_private.hq_user_json(p_user uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RETURN (SELECT jsonb_build_object('id', o.user_id, 'email', o.email, 'name', o.full_name, 'phone', o.phone,
    'active', o.active, 'addedAt', o.added_at,
    'lastSignInAt', (SELECT u.last_sign_in_at FROM auth.users u WHERE u.id = o.user_id),
    'keys', (SELECT coalesce(jsonb_agg(p.key ORDER BY p.key), '[]'::jsonb) FROM public.fleet_operator_permissions p WHERE p.user_id = o.user_id))
  FROM public.fleet_operators o WHERE o.user_id = p_user);
END $$;

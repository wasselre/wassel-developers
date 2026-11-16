-- Marketing B14/B18/B20. TEST has applied up to 20261116700000, so this file runs out of order there
-- (warning only); it depends only on 20261112300200..20261112301600.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $guard$
BEGIN
  IF to_regclass('public.app_permission_catalog') IS NULL THEN RETURN; END IF;
  INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
    ('ads.fee_notice_accept', 'marketing', false, false, 'Accept Wassel''s fee notice for ads Wassel pays for', 'الموافقة على إشعار رسوم وصل للإعلانات التي تدفعها وصل', 41),
    ('ads.wassel_billing_setup', 'marketing', false, true, 'Link the Google Ads account to Wassel''s manager and make Wassel the payer', 'ربط حساب Google Ads بمدير وصل وجعل وصل الجهة الدافعة', 42)
  ON CONFLICT (key) DO NOTHING;

  IF to_regclass('public.app_workspace_role_permissions') IS NOT NULL
    AND to_regclass('public.app_workspace_roles') IS NOT NULL
    AND to_regclass('public.app_workspaces') IS NOT NULL THEN
    WITH follows(held, added) AS (VALUES
      ('campaigns.activate', 'ads.fee_notice_accept'),
      ('marketing.connections_manage', 'ads.wassel_billing_setup'))
    INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
    SELECT DISTINCT r.id, f.added, 'all'
      FROM public.app_workspace_roles r
      JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'marketing'
      JOIN public.app_workspace_role_permissions p ON p.role_id = r.id
      JOIN follows f ON f.held = p.permission_key
    ON CONFLICT (role_id, permission_key) DO NOTHING;
  END IF;
END
$guard$;

DO $guard$
BEGIN
  IF to_regclass('public.app_permission_catalog') IS NULL
    OR to_regclass('public.app_modules') IS NULL
    OR NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_attribute
      WHERE attrelid = to_regclass('public.app_permission_catalog')
        AND attname = 'module' AND attnum > 0 AND NOT attisdropped
    ) THEN
    RETURN;
  END IF;
  EXECUTE $update$
    UPDATE public.app_permission_catalog c
       SET module = 'paid_ads'
     WHERE c.key IN ('ads.fee_notice_accept', 'ads.wassel_billing_setup')
       AND c.module IS DISTINCT FROM 'paid_ads'
       AND EXISTS (SELECT 1 FROM public.app_modules m WHERE m.key = 'paid_ads')
  $update$;
END
$guard$;

CREATE TABLE IF NOT EXISTS public.app_ads_fee_notice_acceptances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  route text NOT NULL CHECK (route IN ('google_ads','linkedin')),
  version text NOT NULL,
  fee_pct numeric NOT NULL CHECK (fee_pct >= 0),
  accepted_by uuid NOT NULL,
  accepted_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (route, version, fee_pct)
);
ALTER TABLE public.app_ads_fee_notice_acceptances ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_ads_fee_notice_acceptances FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.app_ads_fee_notice_acceptances TO authenticated;
GRANT ALL ON public.app_ads_fee_notice_acceptances TO service_role;
DROP POLICY IF EXISTS ads_fee_notice_read ON public.app_ads_fee_notice_acceptances;
CREATE POLICY ads_fee_notice_read ON public.app_ads_fee_notice_acceptances
  FOR SELECT TO authenticated USING (
    (SELECT app_private.has('marketing', 'campaigns.view'))
    OR (SELECT app_private.has('marketing', 'ads.fee_notice_accept'))
  );

CREATE OR REPLACE FUNCTION app_private.ads_fee_pct() RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT round((app_private.ads_margin_factor() - 1) * 100, 2)
$$;
REVOKE ALL ON FUNCTION app_private.ads_fee_pct() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.ads_fee_pct() TO service_role;

CREATE OR REPLACE FUNCTION public.app_ads_fee_notice_state(p_route text, p_version text)
RETURNS TABLE(fee_pct numeric, accepted boolean, accepted_at timestamptz, accepted_by_name text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE
  v_fee numeric := app_private.ads_fee_pct();
BEGIN
  IF p_route NOT IN ('google_ads','linkedin') OR NULLIF(btrim(p_version), '') IS NULL THEN
    RAISE EXCEPTION 'Invalid fee notice' USING ERRCODE = '22023';
  END IF;
  IF current_setting('role', true) IS DISTINCT FROM 'service_role'
    AND NOT (app_private.has('marketing', 'campaigns.view') OR app_private.has('marketing', 'ads.fee_notice_accept')) THEN
    RAISE EXCEPTION 'Permission required: ads fee notice' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT v_fee, a.id IS NOT NULL, a.accepted_at,
      (SELECT COALESCE(NULLIF(u.name_ar, ''), NULLIF(u.name_en, ''), u.email)
         FROM public.users u
        WHERE u.id = a.accepted_by OR u.auth_uid = a.accepted_by
        ORDER BY u.id LIMIT 1)
      FROM (SELECT NULL::uuid AS id, NULL::uuid AS accepted_by, NULL::timestamptz AS accepted_at) empty
      LEFT JOIN public.app_ads_fee_notice_acceptances a
        ON a.route = p_route AND a.version = p_version AND a.fee_pct = v_fee;
END $$;
REVOKE ALL ON FUNCTION public.app_ads_fee_notice_state(text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_ads_fee_notice_state(text,text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.app_ads_fee_notice_accept(
  p_route text, p_version text, p_fee_pct numeric, p_user uuid DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE
  v_fee numeric := app_private.ads_fee_pct();
  v_actor uuid := COALESCE(p_user, app_private.app_user_id());
BEGIN
  IF p_route NOT IN ('google_ads','linkedin') OR NULLIF(btrim(p_version), '') IS NULL THEN
    RAISE EXCEPTION 'Invalid fee notice' USING ERRCODE = '22023';
  END IF;
  IF p_fee_pct IS DISTINCT FROM v_fee THEN RAISE EXCEPTION 'fee_changed' USING ERRCODE = '22023'; END IF;
  IF v_actor IS NULL THEN RAISE EXCEPTION 'authenticated_user_required' USING ERRCODE = '42501'; END IF;
  INSERT INTO public.app_ads_fee_notice_acceptances(route, version, fee_pct, accepted_by)
  VALUES (p_route, p_version, v_fee, v_actor)
  ON CONFLICT (route, version, fee_pct) DO NOTHING;
END $$;
REVOKE ALL ON FUNCTION public.app_ads_fee_notice_accept(text,text,numeric,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_ads_fee_notice_accept(text,text,numeric,uuid) TO service_role;

CREATE TABLE IF NOT EXISTS public.app_google_ads_billing_links (
  customer_id text PRIMARY KEY CHECK (customer_id ~ '^\d{1,20}$'),
  manager_id text NOT NULL CHECK (manager_id ~ '^\d{10}$'),
  manager_link_id text,
  link_status text NOT NULL DEFAULT 'none' CHECK (link_status IN ('none','pending','active','refused','inactive','failed')),
  billing_setup_id text,
  billing_status text NOT NULL DEFAULT 'none' CHECK (billing_status IN ('none','pending','approved_held','approved','cancelled','failed')),
  payments_account text,
  detail text,
  checked_at timestamptz,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.app_google_ads_billing_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_google_ads_billing_links FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_google_ads_billing_links TO service_role;

CREATE OR REPLACE FUNCTION public.app_google_ads_billing_link_state()
RETURNS SETOF public.app_google_ads_billing_links
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF current_setting('role', true) IS DISTINCT FROM 'service_role'
    AND NOT (app_private.has('marketing', 'campaigns.view')
      OR app_private.has('marketing', 'marketing.connections_manage')
      OR app_private.has('marketing', 'ads.wassel_billing_setup')) THEN
    RAISE EXCEPTION 'Permission required: Google Wassel billing' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT b.* FROM public.app_google_ads_billing_links b
     WHERE b.customer_id = (
       SELECT c.external_id FROM public.app_google_ads_campaign_account a
       JOIN public.app_social_connections c ON c.id = a.connection_id
       WHERE a.id
     );
END $$;
REVOKE ALL ON FUNCTION public.app_google_ads_billing_link_state() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_google_ads_billing_link_state() TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

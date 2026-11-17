-- Marketing B14 (LinkedIn) and B24: LinkedIn ads that Wassel pays for. Every switch stays off
-- (config/linkedin-ads-wassel-pays.json); built to the published LinkedIn Marketing API 202610 contracts in
-- docs/marketing/platforms/linkedin.md ("Ads writes"), not observed live. No company data.
-- TEST's ledger is already ahead of this number (it has 20261117700000 and later), so this file runs out of
-- order there (warning only). It depends only on 20261112300000 (app_social_connections),
-- 20261112300500 (app_ad_platform_objects), 20261112300700 (ad holds) and 20261116300100 (fee notice,
-- early-close marker, app_ad_hold_close).
--
-- 1. Permission ads.linkedin_billing_admin, seeded to the roles that manage connections (as Google's
--    ads.wassel_billing_setup was).
-- 2. The one LinkedIn ad account campaigns use, under the LinkedIn sign-in that holds the token. Its row goes
--    with that sign-in (ON DELETE CASCADE), so the 30-day connection purge also removes it. The choice cannot
--    move to another ad account while a LinkedIn hold is open.
-- 3. Whether Wassel's billing-admin member is the ad account's billing admin, keyed by ad account id only, so
--    the accounting link survives a disconnect (B24).
-- 4. Outside-spend audit rows, as for Google.
-- 5. app_ad_hold_close: LinkedIn holds get Google's early-close and late-cost behaviour.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- 1. Permission.
DO $guard$
BEGIN
  IF to_regclass('public.app_permission_catalog') IS NULL THEN RETURN; END IF;
  INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
    ('ads.linkedin_billing_admin', 'marketing', false, true,
     'Check that Wassel is billing admin on the LinkedIn ad account, and stop Wassel paying',
     'التحقق من أن وصل مسؤولة الفوترة في حساب إعلانات لينكدإن، وإيقاف دفع وصل', 43)
  ON CONFLICT (key) DO NOTHING;

  IF to_regclass('public.app_workspace_role_permissions') IS NOT NULL
    AND to_regclass('public.app_workspace_roles') IS NOT NULL
    AND to_regclass('public.app_workspaces') IS NOT NULL THEN
    INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
    SELECT DISTINCT r.id, 'ads.linkedin_billing_admin', 'all'
      FROM public.app_workspace_roles r
      JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'marketing'
      JOIN public.app_workspace_role_permissions p ON p.role_id = r.id AND p.permission_key = 'marketing.connections_manage'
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
     WHERE c.key = 'ads.linkedin_billing_admin'
       AND c.module IS DISTINCT FROM 'paid_ads'
       AND EXISTS (SELECT 1 FROM public.app_modules m WHERE m.key = 'paid_ads')
  $update$;
END
$guard$;

-- 2. The chosen LinkedIn ad account. One row.
CREATE TABLE IF NOT EXISTS public.app_linkedin_ads_campaign_account (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  connection_id uuid NOT NULL REFERENCES public.app_social_connections(id) ON DELETE CASCADE,
  ad_account_id text NOT NULL CHECK (ad_account_id ~ '^\d{1,20}$'),
  name text CHECK (name IS NULL OR char_length(name) <= 200),
  currency text CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$'),
  account_status text,
  account_type text,
  test boolean NOT NULL DEFAULT false,
  member_role text,
  chosen_by uuid,
  chosen_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.app_linkedin_ads_campaign_account ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_linkedin_ads_campaign_account FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_linkedin_ads_campaign_account TO service_role;

CREATE OR REPLACE FUNCTION public.app_linkedin_ads_account_choose(
  p_connection uuid, p_ad_account text, p_name text, p_currency text, p_status text, p_type text,
  p_test boolean, p_role text, p_chosen_by uuid
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_row record;
  v_current text;
  v_open integer := 0;
BEGIN
  IF p_ad_account IS NULL OR p_ad_account !~ '^\d{1,20}$' THEN RAISE EXCEPTION 'invalid_ad_account' USING ERRCODE = '22023'; END IF;
  SELECT c.id, c.mode, c.health INTO v_row FROM public.app_social_connections c
   WHERE c.id = p_connection AND c.platform = 'linkedin' AND c.account_kind = 'profile' FOR UPDATE;
  IF NOT FOUND OR v_row.mode <> 'client_owned' THEN RAISE EXCEPTION 'choice_not_found' USING ERRCODE = '22023'; END IF;
  IF v_row.health <> 'connected' THEN RAISE EXCEPTION 'not_connected' USING ERRCODE = '22023'; END IF;
  SELECT a.ad_account_id INTO v_current FROM public.app_linkedin_ads_campaign_account a WHERE a.id FOR UPDATE;
  IF v_current IS NOT NULL AND v_current <> p_ad_account AND to_regclass('public.app_ad_holds') IS NOT NULL THEN
    EXECUTE $q$SELECT count(*)::int FROM public.app_ad_holds h WHERE h.status = 'open' AND h.platform = 'linkedin'$q$ INTO v_open;
    IF v_open > 0 THEN RAISE EXCEPTION 'campaigns_active' USING ERRCODE = '22023'; END IF;
  END IF;
  INSERT INTO public.app_linkedin_ads_campaign_account(id, connection_id, ad_account_id, name, currency, account_status,
    account_type, test, member_role, chosen_by, chosen_at)
  VALUES (true, p_connection, p_ad_account, left(p_name, 200), p_currency, p_status, p_type, COALESCE(p_test, false), p_role, p_chosen_by, now())
  ON CONFLICT (id) DO UPDATE SET connection_id = EXCLUDED.connection_id, ad_account_id = EXCLUDED.ad_account_id,
    name = EXCLUDED.name, currency = EXCLUDED.currency, account_status = EXCLUDED.account_status,
    account_type = EXCLUDED.account_type, test = EXCLUDED.test, member_role = EXCLUDED.member_role,
    chosen_by = EXCLUDED.chosen_by, chosen_at = now();
END $$;
REVOKE ALL ON FUNCTION public.app_linkedin_ads_account_choose(uuid, text, text, text, text, text, boolean, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_linkedin_ads_account_choose(uuid, text, text, text, text, text, boolean, text, uuid) TO service_role;

-- 3. Billing admin state (B24), one row per LinkedIn ad account.
CREATE TABLE IF NOT EXISTS public.app_linkedin_ads_billing_admin (
  ad_account_id text PRIMARY KEY CHECK (ad_account_id ~ '^\d{1,20}$'),
  status text NOT NULL DEFAULT 'unknown' CHECK (status IN ('unknown','not_wassel','wassel','unreadable','stop_requested')),
  serving_statuses text[] NOT NULL DEFAULT '{}',
  detail text,
  checked_at timestamptz,
  checked_by uuid,
  stop_requested_at timestamptz,
  -- First time Wassel was read back as billing admin: the outside-spend window starts no earlier.
  wassel_since timestamptz,
  -- After a stop: what the latest check read, and when it first read that Wassel was no longer billing admin.
  last_read text CHECK (last_read IS NULL OR last_read IN ('unknown','not_wassel','wassel','unreadable')),
  removed_confirmed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.app_linkedin_ads_billing_admin ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_linkedin_ads_billing_admin FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_linkedin_ads_billing_admin TO service_role;

-- A stop request is sticky: a later check cannot clear it (only a reviewed operator change can). After a stop,
-- a check is recorded in last_read; a read without Wassel as billing admin confirms the removal, a later read
-- with Wassel again clears that confirmation. The stop itself never changes last_read.
CREATE OR REPLACE FUNCTION public.app_linkedin_ads_billing_admin_record(
  p_ad_account text, p_status text, p_serving text[], p_detail text, p_by uuid
) RETURNS public.app_linkedin_ads_billing_admin
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_row public.app_linkedin_ads_billing_admin;
BEGIN
  IF p_ad_account IS NULL OR p_ad_account !~ '^\d{1,20}$'
    OR p_status NOT IN ('unknown','not_wassel','wassel','unreadable','stop_requested') THEN
    RAISE EXCEPTION 'invalid_billing_admin_state' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.app_linkedin_ads_billing_admin AS b(ad_account_id, status, serving_statuses, detail, checked_at, checked_by,
    stop_requested_at, wassel_since, last_read, updated_at)
  VALUES (p_ad_account, p_status, COALESCE(p_serving, '{}'), p_detail, now(), p_by,
    CASE WHEN p_status = 'stop_requested' THEN now() END, CASE WHEN p_status = 'wassel' THEN now() END,
    CASE WHEN p_status <> 'stop_requested' THEN p_status END, now())
  ON CONFLICT (ad_account_id) DO UPDATE SET
    status = CASE WHEN b.status = 'stop_requested' THEN 'stop_requested' ELSE EXCLUDED.status END,
    serving_statuses = CASE WHEN EXCLUDED.status = 'stop_requested' THEN b.serving_statuses ELSE EXCLUDED.serving_statuses END,
    detail = EXCLUDED.detail,
    last_read = COALESCE(EXCLUDED.last_read, b.last_read),
    removed_confirmed_at = CASE
      WHEN b.status <> 'stop_requested' AND EXCLUDED.status <> 'stop_requested' THEN NULL
      WHEN EXCLUDED.last_read = 'not_wassel' THEN COALESCE(b.removed_confirmed_at, now())
      WHEN EXCLUDED.last_read = 'wassel' THEN NULL
      ELSE b.removed_confirmed_at END,
    checked_at = now(), checked_by = EXCLUDED.checked_by,
    stop_requested_at = COALESCE(b.stop_requested_at, EXCLUDED.stop_requested_at),
    wassel_since = COALESCE(b.wassel_since, EXCLUDED.wassel_since),
    updated_at = now()
  RETURNING * INTO v_row;
  RETURN v_row;
END $$;
REVOKE ALL ON FUNCTION public.app_linkedin_ads_billing_admin_record(text, text, text[], text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_linkedin_ads_billing_admin_record(text, text, text[], text, uuid) TO service_role;

-- 4. Outside-spend audit.
CREATE TABLE IF NOT EXISTS public.app_linkedin_ads_outside_spend_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ad_account_id text NOT NULL CHECK (ad_account_id ~ '^\d{1,20}$'),
  campaign_id text NOT NULL CHECK (campaign_id ~ '^\d+$'),
  campaign_name text NOT NULL,
  cost numeric NOT NULL CHECK (cost >= 0),
  window_from date NOT NULL,
  window_to date NOT NULL,
  clears_on date NOT NULL,
  paused boolean NOT NULL DEFAULT false,
  detail text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS app_linkedin_ads_outside_spend_events_created
  ON public.app_linkedin_ads_outside_spend_events(created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS app_linkedin_ads_outside_spend_events_window
  ON public.app_linkedin_ads_outside_spend_events(ad_account_id, campaign_id, window_to);
ALTER TABLE public.app_linkedin_ads_outside_spend_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_linkedin_ads_outside_spend_events FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_linkedin_ads_outside_spend_events TO service_role;

-- 5. Google's early close and late-cost settlement also for LinkedIn. Same as 20261116300100 except the two
--    platform tests, which now read IN ('google_ads','linkedin').
DO $guard$
BEGIN
  IF to_regclass('public.app_ad_holds') IS NULL
    OR to_regclass('public.app_ad_spend_daily') IS NULL
    OR to_regclass('public.app_ad_hold_topups') IS NULL
    OR NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_attribute
      WHERE attrelid = to_regclass('public.app_ad_holds') AND attname = 'early_close_requested_at' AND attnum > 0 AND NOT attisdropped
    ) THEN
    RETURN;
  END IF;
  EXECUTE $create$
CREATE OR REPLACE FUNCTION public.app_ad_hold_close(p_hold uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $fn$
DECLARE
  h public.app_ad_holds;
  part record;
  v_platform_spend numeric;
  v_cumulative numeric;
  v_before_caps numeric := 0;
  v_base_cap numeric;
  v_target numeric;
  v_total numeric;
  v_wallet jsonb;
  v_released numeric := 0;
BEGIN
  SELECT * INTO h FROM public.app_ad_holds WHERE id = p_hold FOR UPDATE;
  IF h.id IS NULL THEN RAISE EXCEPTION 'Ad hold not found' USING ERRCODE = '22023'; END IF;
  IF h.status = 'closed' THEN RETURN jsonb_build_object('ok', true, 'hold_id', h.id, 'total_settled', h.amount_settled, 'released_sar', 0); END IF;
  SELECT COALESCE(sum(s.platform_spend), 0), COALESCE(sum(round(s.platform_spend * h.margin_factor, 2)), 0)
    INTO v_platform_spend, v_cumulative FROM public.app_ad_spend_daily s WHERE s.hold_id = h.id;
  v_cumulative := GREATEST(v_cumulative, h.amount_settled);
  IF h.platform IN ('google_ads','linkedin') AND (h.ends_at IS NULL OR now() < h.ends_at + interval '3 days')
    AND (h.early_close_requested_at IS NULL OR h.early_close_requested_at + interval '24 hours' > now()) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'early_close_not_due');
  END IF;
  IF (h.platform NOT IN ('google_ads','linkedin') OR h.early_close_requested_at IS NULL) AND (v_platform_spend > 0 OR h.amount_settled > 0)
    AND (h.ends_at IS NULL OR now() < h.ends_at + interval '3 days') THEN
    RETURN jsonb_build_object('ok', false, 'reason', CASE WHEN h.ends_at IS NULL THEN 'campaign_end_required' ELSE 'close_too_early' END,
      'close_after', h.ends_at + interval '3 days');
  END IF;
  IF h.wallet_hold_ref IS NULL THEN
    IF v_platform_spend > 0 OR h.amount_settled > 0 THEN RETURN jsonb_build_object('ok', false, 'reason', 'wallet_unavailable'); END IF;
    UPDATE public.app_ad_holds SET status = 'closed', closed_at = now() WHERE id = h.id;
    RETURN jsonb_build_object('ok', true, 'hold_id', h.id, 'total_settled', 0, 'released_sar', 0);
  END IF;
  IF to_regprocedure('public.app_wallet_hold_settle(text,numeric,boolean,jsonb)') IS NULL
    OR to_regprocedure('public.app_wallet_hold_release(text,text)') IS NULL THEN RETURN jsonb_build_object('ok', false, 'reason', 'wallet_unavailable'); END IF;
  v_total := h.amount_settled;
  v_base_cap := h.amount_held - COALESCE((SELECT sum(t.amount_held) FROM public.app_ad_hold_topups t WHERE t.hold_id = h.id), 0);
  FOR part IN
    SELECT 'base'::text AS kind, h.id AS id, h.wallet_hold_ref AS ref, v_base_cap AS cap, (h.amount_settled - COALESCE((SELECT sum(t.amount_settled) FROM public.app_ad_hold_topups t WHERE t.hold_id = h.id), 0)) AS settled, h.opened_at AS opened_at
    UNION ALL
    SELECT 'topup', t.id, t.wallet_hold_ref, t.amount_held, t.amount_settled, t.opened_at
      FROM public.app_ad_hold_topups t WHERE t.hold_id = h.id AND t.status = 'open'
    ORDER BY opened_at, kind
  LOOP
    v_target := LEAST(GREATEST(v_cumulative - v_before_caps, 0), part.cap);
    v_before_caps := v_before_caps + part.cap;
    v_target := GREATEST(v_target, part.settled);
    IF v_target = part.settled AND part.settled > 0 THEN
      v_wallet := public.app_wallet_hold_release(part.ref, 'campaign_final');
    ELSE
      v_wallet := public.app_wallet_hold_settle(part.ref, v_target, true,
        jsonb_build_object('hold_id', h.id, 'part_id', part.id, 'part_kind', part.kind, 'platform_spend', v_platform_spend, 'ends_at', h.ends_at));
    END IF;
    IF NOT COALESCE((v_wallet ->> 'ok')::boolean, false) THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'wallet_unavailable', 'wallet_reason', v_wallet ->> 'reason');
    END IF;
    v_total := v_total + GREATEST(v_target - part.settled, 0);
    v_released := v_released + COALESCE((v_wallet ->> 'released_sar')::numeric, 0);
    IF part.kind = 'topup' THEN UPDATE public.app_ad_hold_topups SET amount_settled = v_target, status = 'closed' WHERE id = part.id; END IF;
  END LOOP;
  UPDATE public.app_ad_holds SET status = 'closed', closed_at = now(), amount_settled = v_total,
    revised_down_sar = GREATEST(v_total - (SELECT COALESCE(sum(round(s.platform_spend * h.margin_factor, 2)), 0) FROM public.app_ad_spend_daily s WHERE s.hold_id = h.id), 0)
   WHERE id = h.id RETURNING revised_down_sar INTO h.revised_down_sar;
  RETURN jsonb_build_object('ok', true, 'hold_id', h.id, 'total_settled', v_total, 'released_sar', v_released, 'mode', h.wallet_mode,
    'revised_down_sar', h.revised_down_sar);
EXCEPTION WHEN undefined_function THEN
  RETURN jsonb_build_object('ok', false, 'reason', 'wallet_unavailable');
END $fn$;
  $create$;
  EXECUTE 'REVOKE ALL ON FUNCTION public.app_ad_hold_close(uuid) FROM PUBLIC, anon, authenticated';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.app_ad_hold_close(uuid) TO service_role';
END
$guard$;

NOTIFY pgrst, 'reload schema';
COMMIT;

-- Additive campaign lifecycle, default-off capabilities. No provider or company values.
BEGIN;
SET LOCAL lock_timeout='5s';
ALTER TABLE public.app_ads_fee_notice_acceptances DROP CONSTRAINT IF EXISTS app_ads_fee_notice_acceptances_route_check;
ALTER TABLE public.app_ads_fee_notice_acceptances ADD CONSTRAINT app_ads_fee_notice_acceptances_route_check CHECK(route IN ('google_ads','linkedin','tiktok','snapchat','x'));
CREATE OR REPLACE FUNCTION public.app_ads_fee_notice_state(p_route text, p_version text)
RETURNS TABLE(fee_pct numeric, accepted boolean, accepted_at timestamptz, accepted_by_name text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE
  v_fee numeric := app_private.ads_fee_pct();
BEGIN
  IF p_route NOT IN ('google_ads','linkedin','tiktok','snapchat','x') OR NULLIF(btrim(p_version), '') IS NULL THEN
    RAISE EXCEPTION 'Invalid fee notice' USING ERRCODE = '22023';
  END IF;
  IF current_setting('role', true) IS DISTINCT FROM 'service_role'
    AND NOT (app_private.has('marketing', 'campaigns.view') OR app_private.has('marketing', 'ads.fee_notice_accept')) THEN
    RAISE EXCEPTION 'Permission required: ads fee notice' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT v_fee, a.id IS NOT NULL, a.accepted_at,
      (SELECT COALESCE(NULLIF(u.name_ar, ''), NULLIF(u.name_en, ''), 'A team member')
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
  IF p_route NOT IN ('google_ads','linkedin','tiktok','snapchat','x') OR NULLIF(btrim(p_version), '') IS NULL THEN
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
  IF h.platform IN ('tiktok','snapchat','x') AND (COALESCE(h.early_close_requested_at,h.ends_at) IS NULL OR now() < COALESCE(h.early_close_requested_at,h.ends_at)+(CASE WHEN h.platform='x' THEN interval '14 days' ELSE interval '3 days' END)) THEN
    RETURN jsonb_build_object('ok',false,'reason','early_close_not_due');
  END IF;
  IF h.platform IN ('google_ads','linkedin','tiktok','snapchat','x') AND (h.ends_at IS NULL OR now() < h.ends_at + interval '3 days')
    AND (h.early_close_requested_at IS NULL OR h.early_close_requested_at + interval '24 hours' > now()) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'early_close_not_due');
  END IF;
  IF (h.platform NOT IN ('google_ads','linkedin','tiktok','snapchat','x') OR h.early_close_requested_at IS NULL) AND (v_platform_spend > 0 OR h.amount_settled > 0)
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

CREATE TABLE public.app_ads_operations (
  platform text NOT NULL CHECK(platform IN ('tiktok','snapchat','x')),
  external_id text NOT NULL CHECK(external_id ~ '^[A-Za-z0-9_-]{1,100}$'),
  lease uuid NOT NULL, lease_until timestamptz NOT NULL,
  PRIMARY KEY(platform,external_id)
);
ALTER TABLE public.app_ads_operations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_ads_operations FROM PUBLIC,anon,authenticated;
GRANT ALL ON public.app_ads_operations TO service_role;
CREATE FUNCTION public.app_ads_operation_claim(p_platform text,p_id text,p_lease uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ BEGIN
  INSERT INTO public.app_ads_operations(platform,external_id,lease,lease_until) VALUES(p_platform,p_id,p_lease,now()+interval '4 minutes')
  ON CONFLICT(platform,external_id) DO UPDATE SET lease=EXCLUDED.lease,lease_until=EXCLUDED.lease_until
    WHERE app_ads_operations.lease_until <= now();
  RETURN FOUND;
END $$;
CREATE FUNCTION public.app_ads_operation_finish(p_platform text,p_id text,p_lease uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  DELETE FROM public.app_ads_operations WHERE platform=p_platform AND external_id=p_id AND lease=p_lease
$$;
REVOKE ALL ON FUNCTION public.app_ads_operation_claim(text,text,uuid),public.app_ads_operation_finish(text,text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.app_ads_operation_claim(text,text,uuid),public.app_ads_operation_finish(text,text,uuid) TO service_role;

CREATE FUNCTION public.app_ads_billing_verification_record(p_platform text,p_account text,p_payer text,p_reference text,p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_previous public.app_ads_billing_verifications;
BEGIN
  IF p_actor IS NULL OR p_payer NOT IN ('client','wassel') OR length(btrim(p_reference)) NOT BETWEEN 8 AND 200 THEN
    RAISE EXCEPTION 'Invalid billing verification' USING ERRCODE='22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('ads-billing:'||p_platform||':'||p_account));
  SELECT * INTO v_previous FROM public.app_ads_billing_verifications WHERE platform=p_platform AND account_id=p_account FOR UPDATE;
  IF v_previous.account_id IS NOT NULL AND (v_previous.payer <> p_payer OR v_previous.stopped_at IS NOT NULL)
    AND EXISTS(SELECT 1 FROM public.app_ad_holds h JOIN public.app_ad_platform_objects o ON o.platform=h.platform AND o.campaign_ref=h.campaign_ref AND o.kind='campaign'
      WHERE h.platform=p_platform AND o.parent=p_account AND h.status='open') THEN
    RETURN jsonb_build_object('ok',false,'reason','settlement_pending');
  END IF;
  INSERT INTO public.app_ads_billing_verifications(platform,account_id,payer,verified_by,verification_ref)
    VALUES(p_platform,p_account,p_payer,p_actor,btrim(p_reference))
    ON CONFLICT(platform,account_id) DO UPDATE SET payer=EXCLUDED.payer,verified_by=EXCLUDED.verified_by,verification_ref=EXCLUDED.verification_ref,
      verified_at=now(),stopped_at=NULL,removal_confirmed_at=NULL;
  UPDATE public.app_ads_monitor_accounts SET last_success_at=NULL,last_error='billing_changed' WHERE platform=p_platform AND account_id=p_account;
  RETURN jsonb_build_object('ok',true);
END $$;
REVOKE ALL ON FUNCTION public.app_ads_billing_verification_record(text,text,text,text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.app_ads_billing_verification_record(text,text,text,text,uuid) TO service_role;
CREATE OR REPLACE FUNCTION public.app_social_connection_erase(p_id uuid, p_by uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE
  v_platform text;
  v_ids uuid[];
  v_ad_platforms text[];
  v_campaigns jsonb := '[]'::jsonb;
  v_code text := substr(replace(gen_random_uuid()::text, '-', ''), 1, 20);
  v_count integer;
BEGIN
  SELECT c.platform INTO v_platform FROM public.app_social_connections c WHERE c.id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Social connection not found' USING ERRCODE = '22023'; END IF;
  v_ids := app_private.social_connections_with_children(ARRAY[p_id]);
  IF EXISTS (SELECT 1 FROM public.app_social_connections c WHERE c.id = ANY(v_ids) AND c.mode = 'wassel_managed') THEN
    RETURN jsonb_build_object('erased', false, 'reason', 'wassel_managed');
  END IF;

  SELECT COALESCE(array_agg(DISTINCT c.platform), '{}') INTO v_ad_platforms
    FROM public.app_social_connections c WHERE c.id = ANY(v_ids) AND (c.account_kind IN ('ad_account', 'customer', 'login') OR (c.platform='snapchat' AND c.account_kind='profile'));
  IF cardinality(v_ad_platforms) > 0 AND to_regclass('public.app_ad_holds') IS NOT NULL THEN
    EXECUTE $q$SELECT COALESCE(jsonb_agg(DISTINCT h.campaign_ref), '[]'::jsonb)
                 FROM public.app_ad_holds h WHERE h.status = 'open' AND h.platform = ANY($1)$q$
      INTO v_campaigns USING v_ad_platforms;
    IF jsonb_array_length(v_campaigns) > 0 THEN
      RETURN jsonb_build_object('erased', false, 'reason', 'running_campaigns', 'campaigns', v_campaigns);
    END IF;
  END IF;

  v_count := app_private.social_connections_erase(v_ids);
  INSERT INTO public.app_platform_data_deletions(confirmation_code, platform, source, status, held, connections_deleted, requested_at, completed_at, requested_by)
  VALUES (v_code, v_platform, 'company_admin', 'completed', v_count > 0, v_count, now(), now(), p_by);
  RETURN jsonb_build_object('erased', true, 'confirmation_code', v_code);
END $$;
REVOKE ALL ON FUNCTION public.app_social_connection_erase(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_social_connection_erase(uuid, uuid) TO service_role;
COMMIT;

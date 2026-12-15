-- WhatsApp workspace step 3 (docs/whatsapp/workspace.md "Marketing turned off at WhatsApp" and "Sending again"):
-- 1. A flow's marketing template step is skipped for a customer who turned marketing off; each run counts what it
--    skipped (`marketing_skipped`), and the flow's figures carry the total so its card can say so.
-- 2. The cost estimate counts a draft's audience as the person asking, so it counts only who scheduling (which runs as
--    the person) will take. Prices and a scheduled broadcast's recipients are still read with the owner's rights.
-- No company data. Replayable. Backward compatible: a new column with a default, the same function signatures.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.app_whatsapp_flow_runs ADD COLUMN IF NOT EXISTS marketing_skipped integer NOT NULL DEFAULT 0;
DO $c$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'app_whatsapp_flow_runs_marketing_skipped_check'
                 AND conrelid = 'public.app_whatsapp_flow_runs'::regclass) THEN
    ALTER TABLE public.app_whatsapp_flow_runs ADD CONSTRAINT app_whatsapp_flow_runs_marketing_skipped_check CHECK (marketing_skipped >= 0);
  END IF;
END $c$;

-- The runner counts a skipped marketing step on the run it holds (service only).
CREATE OR REPLACE FUNCTION public.app_whatsapp_flow_run_marketing_skipped(p_run uuid, p_lease uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  UPDATE public.app_whatsapp_flow_runs SET marketing_skipped = marketing_skipped + 1 WHERE id = p_run AND lease_token = p_lease;
$$;
REVOKE ALL ON FUNCTION public.app_whatsapp_flow_run_marketing_skipped(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_flow_run_marketing_skipped(uuid, uuid) TO service_role;

-- Meta's 131050 on a flow's template, recorded as the broadcast trigger records it: the link to a client and to the
-- broadcast that first found it are kept, and a refusal after they came back turns it off again (service only).
CREATE OR REPLACE FUNCTION public.app_whatsapp_marketing_off_flow(p_chat_wid text, p_chat_record_id uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  INSERT INTO public.app_whatsapp_marketing_off AS m (chat_wid, chat_record_id, off_at)
  VALUES (p_chat_wid, p_chat_record_id, now())
  ON CONFLICT (chat_wid) DO UPDATE
    SET off_at = greatest(m.off_at, EXCLUDED.off_at),
        chat_record_id = coalesce(EXCLUDED.chat_record_id, m.chat_record_id),
        back_at = CASE WHEN m.back_at IS NOT NULL AND m.back_at < EXCLUDED.off_at THEN NULL ELSE m.back_at END,
        back_how = CASE WHEN m.back_at IS NOT NULL AND m.back_at < EXCLUDED.off_at THEN NULL ELSE m.back_how END,
        back_by = CASE WHEN m.back_at IS NOT NULL AND m.back_at < EXCLUDED.off_at THEN NULL ELSE m.back_by END;
$$;
REVOKE ALL ON FUNCTION public.app_whatsapp_marketing_off_flow(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_marketing_off_flow(text, uuid) TO service_role;

-- As 20261103210200, plus marketing_skipped: marketing steps not sent in the last 30 days' runs.
CREATE OR REPLACE FUNCTION public.app_whatsapp_flow_stats() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NOT (app_private.has('sales', 'automations.view') OR app_private.has('sales', 'automations.manage')) THEN RAISE EXCEPTION 'Flow permission required' USING ERRCODE = '42501'; END IF;
  RETURN coalesce((SELECT jsonb_object_agg(s.flow_id, jsonb_build_object('started', s.started, 'live', s.live, 'done', s.done, 'handed_off', s.handed_off, 'failed', s.failed,
      'last_error', s.last_error, 'marketing_skipped', s.marketing_skipped))
    FROM (SELECT flow_id, count(*) AS started,
                 count(*) FILTER (WHERE status IN ('running', 'waiting_reply', 'waiting_timer')) AS live,
                 count(*) FILTER (WHERE status = 'done') AS done,
                 count(*) FILTER (WHERE status = 'handed_off') AS handed_off,
                 count(*) FILTER (WHERE status = 'failed') AS failed,
                 (array_agg(last_error ORDER BY updated_at DESC) FILTER (WHERE status = 'failed'))[1] AS last_error,
                 coalesce(sum(marketing_skipped), 0) AS marketing_skipped
            FROM public.app_whatsapp_flow_runs WHERE started_at > now() - interval '30 days' GROUP BY flow_id) s), '{}'::jsonb);
END $$;

-- What the estimate reads with the owner's rights: the module and permission checks, a scheduled broadcast's
-- recipients (all of them: that is what it will send), and the prices.
CREATE OR REPLACE FUNCTION app_private.wa_broadcast_estimate_parts(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_status text; v_count integer; v_price numeric; v_usd numeric; v_rate numeric; v_meta numeric;
BEGIN
  IF NOT app_private.whatsapp_cloud_module_on() THEN
    RAISE EXCEPTION 'Official WhatsApp is not enabled' USING ERRCODE = 'WS409';
  END IF;
  IF NOT app_private.has('sales', 'broadcasts.send') THEN RAISE EXCEPTION 'Broadcast permission required' USING ERRCODE = 'WS403'; END IF;
  SELECT status INTO v_status FROM public.app_whatsapp_broadcasts WHERE id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown broadcast' USING ERRCODE = 'WS404'; END IF;
  IF v_status <> 'draft' THEN
    SELECT count(*) INTO v_count FROM public.app_whatsapp_broadcast_recipients WHERE broadcast_id = p_id AND status <> 'skipped';
  END IF;
  IF to_regprocedure('app_private.wa_wallet_price(text)') IS NOT NULL THEN v_price := app_private.wa_wallet_price('whatsapp_official_marketing'); END IF;
  IF to_regclass('public.app_price_list') IS NOT NULL THEN
    EXECUTE $q$SELECT cost_amount * cost_factor FROM public.app_price_list
      WHERE service_key = 'whatsapp_official_marketing' AND is_active AND cost_basis = 'usd'
        AND effective_from <= (now() AT TIME ZONE 'Asia/Riyadh')::date
      ORDER BY effective_from DESC LIMIT 1$q$ INTO v_usd;
  END IF;
  IF v_usd IS NOT NULL AND to_regclass('public.app_ai_billing_settings') IS NOT NULL THEN
    EXECUTE 'SELECT usd_to_sar FROM public.app_ai_billing_settings LIMIT 1' INTO v_rate;
  END IF;
  IF v_usd IS NOT NULL AND v_rate IS NOT NULL AND v_rate > 0 THEN v_meta := round(v_usd * v_rate, 4); END IF;
  RETURN jsonb_build_object('draft', v_status = 'draft', 'count', v_count, 'price_sar', v_price, 'meta_price_usd', v_usd,
    'usd_to_sar', CASE WHEN v_meta IS NULL THEN NULL ELSE v_rate END, 'meta_price_sar', v_meta);
END $$;
REVOKE ALL ON FUNCTION app_private.wa_broadcast_estimate_parts(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.wa_broadcast_estimate_parts(uuid) TO authenticated, service_role;

-- As 20261112701200, the same answer, except that a draft's audience is counted as the caller (it was counted with
-- the owner's rights, past the person's row security, so it could exceed what scheduling takes).
CREATE OR REPLACE FUNCTION public.app_whatsapp_broadcast_estimate(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_parts jsonb; v_count integer; v_price numeric; v_meta numeric; v_audience jsonb;
BEGIN
  v_parts := app_private.wa_broadcast_estimate_parts(p_id);
  IF (v_parts->>'draft')::boolean THEN
    SELECT audience INTO v_audience FROM public.app_whatsapp_broadcasts WHERE id = p_id;
    -- A draft the person may not read is unknown to them, as scheduling would say, never an empty audience.
    IF NOT FOUND THEN RAISE EXCEPTION 'Unknown broadcast' USING ERRCODE = 'WS404'; END IF;
    SELECT count(*) INTO v_count FROM app_private.whatsapp_audience(v_audience);
  ELSE
    v_count := (v_parts->>'count')::integer;
  END IF;
  v_price := (v_parts->>'price_sar')::numeric;
  v_meta := (v_parts->>'meta_price_sar')::numeric;
  RETURN jsonb_build_object('count', v_count, 'price_sar', v_price,
    'total_sar', CASE WHEN v_price IS NULL THEN NULL ELSE v_count * v_price END, 'currency', 'SAR',
    'meta_price_usd', (v_parts->>'meta_price_usd')::numeric, 'usd_to_sar', (v_parts->>'usd_to_sar')::numeric,
    'meta_price_sar', v_meta, 'meta_total_sar', CASE WHEN v_meta IS NULL THEN NULL ELSE round(v_count * v_meta, 2) END);
END $$;
REVOKE ALL ON FUNCTION public.app_whatsapp_broadcast_estimate(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_broadcast_estimate(uuid) TO authenticated, service_role;

COMMIT;

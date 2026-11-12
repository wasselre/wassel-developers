-- Broadcast wallet settlement survives a hold that closed before every message was priced (wallet RV-H3).
-- A broadcast hold can expire or be released before Meta's last pricing webhook arrives. Before this file,
-- app_whatsapp_cloud_settle_broadcast raised on any refusal, and it runs from the recipient-status trigger,
-- so every later status update for that broadcast failed. Now:
--   * a final settle answered with hold_closed, already or below_previous_sar counts as settled;
--   * a message priced after its broadcast's hold closed is recorded as plain usage, without the hold;
--   * the recipient trigger and the wallet-done step never raise because of settlement.
-- Same signatures and grants; one new service-only function. Dormant while walletMetaBillingEnabled is off.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- True only while this broadcast's hold can still take charges: the broadcast is not settled and, once the
-- wallet is installed, its hold row is still open.
CREATE OR REPLACE FUNCTION app_private.wa_broadcast_hold_open(p_ref text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_open boolean;
BEGIN
  IF p_ref IS NULL OR NOT EXISTS (SELECT 1 FROM public.app_whatsapp_broadcasts
                                   WHERE wallet_hold_ref = p_ref AND wallet_settled_at IS NULL) THEN
    RETURN false;
  END IF;
  IF to_regclass('public.app_wallet_holds') IS NULL THEN RETURN true; END IF;
  EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.app_wallet_holds WHERE ref = $1 AND state = ''open'')' INTO v_open USING p_ref;
  RETURN coalesce(v_open, false);
END $$;
REVOKE ALL ON FUNCTION app_private.wa_broadcast_hold_open(text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.app_whatsapp_cloud_usage_prepare(
  p_message_id text, p_status text, p_line text, p_happened_at timestamptz,
  p_category text, p_model text, p_type text, p_deprecated_billable boolean DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_billable boolean; v_meter text; v_source text; v_hold text; v_event public.app_whatsapp_usage_events; v_inserted boolean;
BEGIN
  IF NOT app_private.whatsapp_cloud_module_on() THEN
    RAISE EXCEPTION 'Official WhatsApp is not enabled' USING ERRCODE = 'WS409';
  END IF;
  IF p_message_id IS NULL OR p_status IS NULL OR NOT EXISTS (SELECT 1 FROM public.app_whatsapp_cloud_lines WHERE session_name = p_line) THEN
    RAISE EXCEPTION 'A registered line and Meta message status are required';
  END IF;
  -- pricing.billable is deprecated: regular is billable, every free_* type is not.
  v_billable := CASE WHEN p_type = 'regular' THEN true WHEN p_type LIKE 'free\_%' ESCAPE '\' THEN false ELSE NULL END;
  v_meter := CASE p_category WHEN 'marketing' THEN 'whatsapp_official_marketing'
    WHEN 'utility' THEN 'whatsapp_official_utility' WHEN 'authentication' THEN 'whatsapp_official_authentication'
    WHEN 'service' THEN 'whatsapp_official_service' ELSE NULL END;
  SELECT send_source INTO v_source FROM public.chat_messages WHERE id = p_message_id;
  -- Only a broadcast whose hold is still open takes this message; a late one is plain usage.
  SELECT b.wallet_hold_ref INTO v_hold
    FROM public.app_whatsapp_broadcast_recipients r JOIN public.app_whatsapp_broadcasts b ON b.id = r.broadcast_id
   WHERE r.message_id = p_message_id AND app_private.wa_broadcast_hold_open(b.wallet_hold_ref) LIMIT 1;
  INSERT INTO public.app_whatsapp_usage_events(message_id, status, line, happened_at, pricing_category,
    pricing_model, pricing_type, billable, deprecated_billable, send_source, meter, hold_ref)
  VALUES (p_message_id, p_status, p_line, p_happened_at, p_category, p_model, p_type, v_billable,
    p_deprecated_billable, v_source, v_meter, v_hold)
  ON CONFLICT (message_id, status) DO NOTHING
  RETURNING * INTO v_event;
  v_inserted := FOUND;
  IF NOT v_inserted THEN
    -- A retry after the hold closed drops the hold so the wallet records the message as plain usage.
    UPDATE public.app_whatsapp_usage_events SET hold_ref = NULL
     WHERE message_id = p_message_id AND status = p_status AND hold_ref IS NOT NULL AND NOT wallet_completed
       AND NOT app_private.wa_broadcast_hold_open(hold_ref);
    SELECT * INTO v_event FROM public.app_whatsapp_usage_events WHERE message_id = p_message_id AND status = p_status;
  END IF;
  IF v_inserted THEN
    PERFORM public.app_whatsapp_usage_record(p_line, 'official', coalesce(p_happened_at, now())::date, 0,
      CASE WHEN p_category = 'marketing' THEN 1 ELSE 0 END,
      CASE WHEN p_category = 'utility' THEN 1 ELSE 0 END,
      CASE WHEN p_category = 'authentication' THEN 1 ELSE 0 END,
      CASE WHEN p_category = 'service' THEN 1 ELSE 0 END,
      CASE WHEN v_billable AND v_meter IS NOT NULL THEN 1 ELSE 0 END, NULL);
  END IF;
  RETURN jsonb_build_object('recorded', v_inserted, 'message_id', v_event.message_id, 'status', v_event.status,
    'meter', v_event.meter, 'billable', v_event.billable, 'send_source', v_event.send_source,
    'hold_ref', v_event.hold_ref, 'wallet_completed', v_event.wallet_completed, 'charged_sar', v_event.charged_sar);
END $$;

-- The wallet refused a hold charge because the hold closed between prepare and metering: the server
-- detaches the event from the hold and meters it again as plain usage.
CREATE OR REPLACE FUNCTION public.app_whatsapp_cloud_usage_unhold(p_message_id text, p_status text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NOT app_private.whatsapp_cloud_module_on() THEN
    RAISE EXCEPTION 'Official WhatsApp is not enabled' USING ERRCODE = 'WS409';
  END IF;
  UPDATE public.app_whatsapp_usage_events SET hold_ref = NULL
   WHERE message_id = p_message_id AND status = p_status AND NOT wallet_completed;
  RETURN FOUND;
END $$;

CREATE OR REPLACE FUNCTION public.app_whatsapp_cloud_usage_wallet_done(p_message_id text, p_status text, p_charged numeric) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_broadcast uuid;
BEGIN
  IF NOT app_private.whatsapp_cloud_module_on() THEN
    RAISE EXCEPTION 'Official WhatsApp is not enabled' USING ERRCODE = 'WS409';
  END IF;
  IF p_charged IS NULL OR p_charged < 0 THEN RAISE EXCEPTION 'A nonnegative wallet charge is required'; END IF;
  UPDATE public.app_whatsapp_usage_events SET wallet_completed = true, charged_sar = p_charged
   WHERE message_id = p_message_id AND status = p_status;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown Meta usage event'; END IF;
  SELECT broadcast_id INTO v_broadcast FROM public.app_whatsapp_broadcast_recipients WHERE message_id = p_message_id LIMIT 1;
  IF v_broadcast IS NOT NULL THEN
    -- The message is charged; a settlement problem must not undo that or make Meta retry forever.
    BEGIN PERFORM public.app_whatsapp_cloud_settle_broadcast(v_broadcast);
    EXCEPTION WHEN OTHERS THEN RAISE WARNING 'Broadcast % settlement deferred: %', v_broadcast, SQLERRM; END;
  END IF;
END $$;

-- Failed and skipped recipients need no pricing webhook. Delivered/read recipients must finish
-- their wallet entry first; wallet_done also calls this for the opposite arrival order.
CREATE OR REPLACE FUNCTION public.app_whatsapp_cloud_settle_broadcast(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_broadcast public.app_whatsapp_broadcasts; v_total numeric; v_result jsonb; v_reason text;
BEGIN
  IF NOT app_private.whatsapp_cloud_module_on() THEN
    RAISE EXCEPTION 'Official WhatsApp is not enabled' USING ERRCODE = 'WS409';
  END IF;
  SELECT * INTO v_broadcast FROM public.app_whatsapp_broadcasts WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown broadcast'; END IF;
  IF v_broadcast.wallet_hold_ref IS NULL THEN RETURN jsonb_build_object('settled', false, 'reason', 'no_hold'); END IF;
  IF v_broadcast.wallet_settled_at IS NOT NULL THEN RETURN jsonb_build_object('settled', true, 'charged_sar', v_broadcast.wallet_charge_total); END IF;
  IF EXISTS (SELECT 1 FROM public.app_whatsapp_broadcast_recipients WHERE broadcast_id = p_id
             AND status NOT IN ('delivered', 'read', 'failed', 'skipped')) THEN RETURN jsonb_build_object('settled', false, 'reason', 'recipients_pending'); END IF;
  -- A delivered message whose event left the hold (priced after it closed) is not waited for.
  IF EXISTS (SELECT 1 FROM public.app_whatsapp_broadcast_recipients r WHERE r.broadcast_id = p_id
             AND r.status IN ('delivered', 'read') AND (r.message_id IS NULL OR NOT EXISTS (
               SELECT 1 FROM public.app_whatsapp_usage_events e WHERE e.message_id = r.message_id
                 AND (e.billable IS NOT true OR e.wallet_completed OR e.hold_ref IS NULL)))) THEN
    RETURN jsonb_build_object('settled', false, 'reason', 'pricing_pending');
  END IF;
  SELECT coalesce(sum(charged_sar) FILTER (WHERE wallet_completed), 0) INTO v_total
    FROM public.app_whatsapp_usage_events WHERE hold_ref = v_broadcast.wallet_hold_ref;
  IF to_regprocedure('public.app_wallet_hold_settle(text,numeric,boolean,jsonb)') IS NULL THEN
    RAISE WARNING 'Broadcast % settlement waits: wallet settlement is not installed', p_id;
    RETURN jsonb_build_object('settled', false, 'reason', 'wallet_not_installed');
  END IF;
  EXECUTE 'SELECT public.app_wallet_hold_settle($1, $2, true, $3)'
    INTO v_result USING v_broadcast.wallet_hold_ref, v_total, '{"provider":"meta_cloud"}'::jsonb;
  v_reason := CASE
    WHEN coalesce(v_result ->> 'reason', '') = 'hold_closed' THEN 'hold_closed'
    WHEN coalesce(v_result ->> 'already', 'false') = 'true' THEN 'already'
    WHEN coalesce((v_result ->> 'below_previous_sar')::numeric, 0) > 0 THEN 'below_previous_sar'
    ELSE NULL END;
  -- hold_closed: the hold expired or was released elsewhere; nothing more can be charged to it.
  IF coalesce(v_result ->> 'ok', 'false') <> 'true' AND v_reason IS DISTINCT FROM 'hold_closed' THEN
    RAISE WARNING 'Broadcast % settlement was refused: %', p_id, coalesce(v_result ->> 'reason', 'unknown');
    RETURN jsonb_build_object('settled', false, 'reason', coalesce(v_result ->> 'reason', 'refused'));
  END IF;
  UPDATE public.app_whatsapp_broadcasts SET wallet_charge_total = v_total, wallet_settled_at = now(), updated_at = now() WHERE id = p_id;
  RETURN jsonb_build_object('settled', true, 'charged_sar', v_total, 'wallet_reason', v_reason);
END $$;

-- A recipient status update never fails because of wallet settlement.
CREATE OR REPLACE FUNCTION app_private.whatsapp_cloud_broadcast_settle() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NOT app_private.whatsapp_cloud_module_on() THEN RETURN coalesce(NEW, OLD); END IF;
  BEGIN PERFORM public.app_whatsapp_cloud_settle_broadcast(coalesce(NEW.broadcast_id, OLD.broadcast_id));
  EXCEPTION WHEN OTHERS THEN RAISE WARNING 'Broadcast % settlement deferred: %', coalesce(NEW.broadcast_id, OLD.broadcast_id), SQLERRM; END;
  RETURN coalesce(NEW, OLD);
END $$;

REVOKE ALL ON FUNCTION public.app_whatsapp_cloud_usage_prepare(text,text,text,timestamptz,text,text,text,boolean),
  public.app_whatsapp_cloud_usage_wallet_done(text,text,numeric), public.app_whatsapp_cloud_usage_unhold(text,text),
  public.app_whatsapp_cloud_settle_broadcast(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_cloud_usage_prepare(text,text,text,timestamptz,text,text,text,boolean),
  public.app_whatsapp_cloud_usage_wallet_done(text,text,numeric), public.app_whatsapp_cloud_usage_unhold(text,text),
  public.app_whatsapp_cloud_settle_broadcast(uuid) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

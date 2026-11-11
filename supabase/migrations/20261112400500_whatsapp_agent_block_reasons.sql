-- Additional waiting reasons for the assistant, and the WORKING-line restrictions shown in its banner.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

DROP FUNCTION public.app_whatsapp_lines_down();
CREATE FUNCTION public.app_whatsapp_lines_down()
RETURNS TABLE (
  session_name text, label_ar text, label_en text, status text, down_since timestamptz,
  last_good_at timestamptz, is_outage boolean, needs_relink boolean, time_zone text,
  failure_kind text, banned_until timestamptz, restriction_kind text, restricted_until timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$
BEGIN
  IF NOT (app_private.has('sales', 'conversations.line_status') OR app_private.has('technical', 'connections.view')) THEN
    RAISE EXCEPTION 'Permission required: WhatsApp line status' USING ERRCODE = 'WS403';
  END IF;
  RETURN QUERY
  SELECT c.session_name, coalesce(nullif(c.label_ar, ''), c.session_name), coalesce(nullif(c.label_en, ''), c.session_name),
         s.status, s.down_since, s.last_good_at, coalesce(s.down_since <= now() - app_private.whatsapp_line_grace(), false),
         (s.status = 'SCAN_QR_CODE' OR coalesce(s.failure_kind = 'logged_out', false))
           AND s.failure_kind IS DISTINCT FROM 'banned' AND s.failure_kind IS DISTINCT FROM 'outdated',
         app_private.ws_tz(app_private.workspace_of_kind('sales')), s.failure_kind,
         CASE WHEN s.failure_kind = 'banned' THEN (s.failure_detail->>'expires_at')::timestamptz END,
         s.restriction_kind, s.restricted_until
    FROM public.app_whatsapp_line_state s JOIN public.app_whatsapp_connections c ON c.session_name = s.session_name
   WHERE c.inbound_enabled AND (
     s.down_since IS NOT NULL OR (
       s.status = 'WORKING' AND s.down_since IS NULL
       AND s.restriction_kind IN ('timelock', 'capped')
       AND (s.restricted_until IS NULL OR s.restricted_until > now())
     )
   )
   ORDER BY s.down_since NULLS LAST, c.session_name;
END $$;
REVOKE ALL ON FUNCTION public.app_whatsapp_lines_down() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_lines_down() TO authenticated, service_role;

-- Replies inside WhatsApp's customer-service window are not held by billing.
CREATE FUNCTION app_private.wa_agent_recent_inbound(p_session text, p_chat text, p_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.chat_messages m
     WHERE m.device_id = p_session AND m.chat_wid = p_chat AND m.flow = 'in'
       AND m.date BETWEEN p_at - interval '24 hours' AND p_at
       AND coalesce(m.kind, '') NOT IN ('reaction', 'revoked', 'notification', 'call_log', 'protocol')
  )
$$;

-- Wallet is optional. A paused live line subscription holds only new outreach: a customer who
-- wrote in the last 24 hours can still be answered. Never read either wallet object before it exists.
CREATE FUNCTION app_private.wa_agent_billing_paused(p_session text, p_chat text, p_at timestamptz) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_order uuid; v_paused boolean;
BEGIN
  IF app_private.wa_agent_recent_inbound(p_session, p_chat, p_at) THEN RETURN false; END IF;
  IF to_regprocedure('public.app_wallet_status()') IS NULL
     OR to_regclass('public.app_subscriptions') IS NULL
     OR to_regclass('public.app_whatsapp_line_orders') IS NULL THEN RETURN false; END IF;
  FOR v_order IN
    SELECT o.id FROM public.app_whatsapp_line_orders o
     WHERE o.connection_session = p_session AND o.state = 'live'
  LOOP
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.app_subscriptions WHERE ref = $1 AND state = ''paused'')'
      INTO v_paused USING 'wa_line:' || v_order::text;
    IF coalesce(v_paused, false) THEN
      EXECUTE 'SELECT public.app_wallet_status()';
      RETURN true;
    END IF;
  END LOOP;
  RETURN false;
END $$;

CREATE FUNCTION app_private.wa_agent_official_line(p_session text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.app_whatsapp_connections c WHERE c.session_name = p_session AND c.provider = 'meta_cloud')
$$;

-- The line-service cap counts a chat once, on the day this line started it. Existing new chats
-- are not counted again before the customer answers, and replies to an inbound message are exempt.
CREATE FUNCTION app_private.wa_agent_new_contact_cap(p_session text, p_chat text, p_at timestamptz) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_settings jsonb; v_cap integer; v_gentle integer; v_days integer; v_live timestamptz;
BEGIN
  IF to_regclass('public.app_whatsapp_line_service_settings') IS NULL
     OR to_regclass('public.app_whatsapp_line_orders') IS NULL THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM public.chat_messages m WHERE m.device_id = p_session AND m.chat_wid = p_chat AND m.flow = 'in') THEN RETURN false; END IF;
  EXECUTE 'SELECT to_jsonb(s) FROM public.app_whatsapp_line_service_settings s WHERE s.id' INTO v_settings;
  IF v_settings IS NULL THEN RETURN false; END IF;
  v_cap := (v_settings ->> 'new_contact_daily_cap')::integer;
  v_gentle := (v_settings ->> 'gentle_new_contact_daily_cap')::integer;
  v_days := coalesce((v_settings ->> 'gentle_period_days')::integer, 0);
  SELECT o.updated_at INTO v_live FROM public.app_whatsapp_line_orders o
   WHERE o.connection_session = p_session AND o.state = 'live' ORDER BY o.updated_at DESC LIMIT 1;
  IF v_live IS NOT NULL AND p_at < v_live + make_interval(days => v_days) THEN v_cap := v_gentle; END IF;
  IF v_cap IS NULL THEN RETURN false; END IF;
  RETURN (SELECT count(DISTINCT h.chat_wid) FROM public.chat_messages h
    WHERE h.device_id = p_session AND h.chat_wid <> p_chat AND h.flow = 'out'
      AND h.date >= ((p_at AT TIME ZONE app_private.ws_tz(app_private.workspace_of_kind('sales')))::date::timestamp AT TIME ZONE app_private.ws_tz(app_private.workspace_of_kind('sales')))
      AND h.date < (((p_at AT TIME ZONE app_private.ws_tz(app_private.workspace_of_kind('sales')))::date + 1)::timestamp AT TIME ZONE app_private.ws_tz(app_private.workspace_of_kind('sales')))
      AND coalesce(h.ack, '') <> 'failed'
      AND coalesce(h.kind, '') NOT IN ('reaction', 'revoked', 'notification', 'call_log', 'protocol')
      AND NOT EXISTS (SELECT 1 FROM public.chat_messages i WHERE i.device_id = h.device_id AND i.chat_wid = h.chat_wid AND i.flow = 'in' AND i.date <= h.date)
  ) >= v_cap;
END $$;

-- Latest body: assistant settings, then property_contact, then line_down. The existing reasons
-- stay in their order. The new line checks follow them, with line_down still first among them.
CREATE OR REPLACE FUNCTION app_private.wa_agent_block(p_session text,p_chat text,p_at timestamptz DEFAULT now(),p_delivery boolean DEFAULT false,p_handoff boolean DEFAULT false) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app_private AS $$
DECLARE p jsonb; live boolean; c public.app_wa_agent_conversations; phone text; chat_phone text; cap integer; official boolean;
BEGIN
 SELECT config,runtime_enabled INTO p,live FROM public.app_wa_agent_policy WHERE id;
 IF p IS NULL OR NOT coalesce(live,false) THEN RETURN 'emergency_stop'; END IF;
 IF coalesce(p->>'mode','off') NOT IN ('test','on') THEN RETURN 'mode_off'; END IF;
 SELECT * INTO c FROM public.app_wa_agent_conversations WHERE session=p_session AND chat_wid=p_chat;
 IF NOT FOUND THEN RETURN 'no_conversation'; END IF;
 -- Locked: a customer who said stop on any line is not written to on any line.
 IF EXISTS(SELECT 1 FROM public.app_wa_agent_conversations x WHERE x.client_id=c.client_id AND x.status='stopped') THEN RETURN 'opted_out'; END IF;
 -- A tenant, owner or rental enquirer is the property office's to answer (PM15).
 IF app_private.pm_property_contact(c.client_id,p_chat) THEN RETURN 'property_contact'; END IF;
 IF c.status='paused' THEN RETURN 'paused'; END IF;
 IF c.status='human' AND NOT p_handoff THEN RETURN 'human'; END IF;
 -- Locked: a person's message pauses the assistant, however it reached the chat.
 IF EXISTS(SELECT 1 FROM public.chat_messages h WHERE h.chat_wid=p_chat AND h.flow='out' AND h.send_source IS DISTINCT FROM 'ai'
   AND coalesce(h.ack,'')<>'failed' AND coalesce(h.kind,'') NOT IN ('reaction','revoked','notification','call_log','protocol')
   AND h.date>coalesce(c.resumed_at,'-infinity'::timestamptz)
   AND NOT EXISTS(SELECT 1 FROM public.app_wa_agent_outbox o WHERE o.provider_id=h.id)) THEN RETURN 'human'; END IF;
 cap:=(p->>'max_turns')::integer;
 IF (p_delivery AND c.turns>cap) OR (NOT p_delivery AND c.turns>=cap) THEN RETURN 'reply_cap'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.app_whatsapp_connections WHERE session_name=p_session AND purpose='sales' AND pairing_enabled AND inbound_enabled AND paired_phone=expected_phone AND paired_phone IS NOT NULL) THEN RETURN 'line'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.app_wa_agent_projects WHERE enabled) THEN RETURN 'no_projects'; END IF;
 IF p->>'mode'='test' THEN
  -- Both must be listed: the client on file and the number this chat actually reaches.
  SELECT '+'||public.ksa_phone_canon(data->>'phone_number') INTO phone FROM public.records WHERE id=c.client_id;
  chat_phone:=CASE WHEN p_chat ~ '^[0-9]{8,15}@c\.us$' THEN '+'||public.ksa_phone_canon(split_part(p_chat,'@',1)) END;
  IF phone IS NULL OR chat_phone IS NULL OR NOT coalesce(p->'test_phones','[]'::jsonb) ? phone OR NOT coalesce(p->'test_phones','[]'::jsonb) ? chat_phone THEN RETURN 'test_number'; END IF;
 END IF;
 IF NOT app_private.wa_agent_hours_open(p,p_at) THEN RETURN 'hours'; END IF;
 IF app_private.whatsapp_line_down(p_session) THEN RETURN 'line_down'; END IF;
 IF app_private.wa_agent_billing_paused(p_session,p_chat,p_at) THEN RETURN 'line_paused_billing'; END IF;
 official := app_private.wa_agent_official_line(p_session);
 IF NOT official AND public.app_whatsapp_new_contact_send_blocked(p_session,p_chat) THEN RETURN 'restricted_new_contact'; END IF;
 IF official AND NOT app_private.wa_agent_recent_inbound(p_session,p_chat,p_at) THEN RETURN 'window_closed'; END IF;
 IF NOT official AND app_private.wa_agent_new_contact_cap(p_session,p_chat,p_at) THEN RETURN 'new_contact_cap'; END IF;
 RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION app_private.wa_agent_waits(p_session text,p_chat text,p_at timestamptz DEFAULT now(),p_delivery boolean DEFAULT false,p_handoff boolean DEFAULT false) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app_private AS $$
 SELECT coalesce(app_private.wa_agent_block(p_session,p_chat,p_at,p_delivery,p_handoff) IN ('line_down','line_paused_billing','new_contact_cap'),false)
$$;
CREATE OR REPLACE FUNCTION app_private.wa_agent_gate_or_line_down(p_session text,p_chat text,p_at timestamptz DEFAULT now(),p_delivery boolean DEFAULT false,p_handoff boolean DEFAULT false) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app_private AS $$
 SELECT coalesce(app_private.wa_agent_block(p_session,p_chat,p_at,p_delivery,p_handoff),'line_down') IN ('line_down','line_paused_billing','new_contact_cap')
$$;
CREATE FUNCTION public.app_wa_agent_block(p_session text,p_chat text,p_at timestamptz DEFAULT now(),p_delivery boolean DEFAULT false,p_handoff boolean DEFAULT false) RETURNS text
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,app_private AS $$
 SELECT app_private.wa_agent_block(p_session,p_chat,p_at,p_delivery,p_handoff)
$$;

CREATE OR REPLACE FUNCTION pg_temp.fn_patch(p_sig text, VARIADIC p_pairs text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE def text; i int;
BEGIN
  def := pg_get_functiondef(p_sig::regprocedure);
  FOR i IN 1 .. array_length(p_pairs, 1) BY 2 LOOP
    IF position(p_pairs[i] IN def) = 0 THEN RAISE EXCEPTION '%: text not found: %', p_sig, left(p_pairs[i], 140); END IF;
    def := replace(def, p_pairs[i], p_pairs[i + 1]);
  END LOOP;
  EXECUTE def;
END $$;

-- Waiting rows keep their place, and never suppress, cancel or fail. Other reasons are unchanged.
SELECT pg_temp.fn_patch('app_private.wa_agent_enqueue(text,text)',
  $p$IF why IS NOT NULL AND why<>'line_down' THEN$p$,
  $p$IF why IS NOT NULL AND why NOT IN ('line_down','line_paused_billing','new_contact_cap') THEN$p$);
SELECT pg_temp.fn_patch('app_private.wa_agent_claim()',
  $p$NOT app_private.whatsapp_line_down(q.session)$p$,
  $p$NOT app_private.wa_agent_waits(q.session,q.chat_wid)$p$);
SELECT pg_temp.fn_patch('app_private.wa_agent_delivery_claim()',
  $p$NOT app_private.whatsapp_line_down(q.session)$p$,
  $p$NOT app_private.wa_agent_waits(q.session,q.chat_wid,now(),true)$p$,
  $p$IF app_private.whatsapp_line_down(o.session) THEN RETURN NULL; END IF;$p$,
  $p$IF app_private.wa_agent_waits(o.session,o.chat_wid,now(),true,coalesce((o.payload->>'handoff_ack')::boolean,false)) THEN RETURN NULL; END IF;$p$);
SELECT pg_temp.fn_patch('app_private.wa_agent_followup_tick(integer)',
  $p$NOT app_private.whatsapp_line_down((SELECT x.session FROM public.app_wa_agent_conversations x WHERE x.client_id=app_customer_outbox.client_id ORDER BY x.updated_at DESC LIMIT 1))$p$,
  $p$NOT app_private.wa_agent_waits((SELECT x.session FROM public.app_wa_agent_conversations x WHERE x.client_id=app_customer_outbox.client_id ORDER BY x.updated_at DESC LIMIT 1),(SELECT x.chat_wid FROM public.app_wa_agent_conversations x WHERE x.client_id=app_customer_outbox.client_id ORDER BY x.updated_at DESC LIMIT 1))$p$,
  $p$IF greatest(o.scheduled_for,(SELECT s.recovered_at FROM public.app_whatsapp_line_state s WHERE s.session_name=c.session))<now()-interval '2 days' THEN$p$,
  $p$IF why IS NULL AND greatest(o.scheduled_for,coalesce((SELECT s.recovered_at FROM public.app_whatsapp_line_state s WHERE s.session_name=c.session),'-infinity'::timestamptz))<now()-interval '2 days' THEN$p$);

REVOKE ALL ON FUNCTION app_private.wa_agent_recent_inbound(text,text,timestamptz), app_private.wa_agent_billing_paused(text,text,timestamptz),
  app_private.wa_agent_official_line(text), app_private.wa_agent_new_contact_cap(text,text,timestamptz),
  app_private.wa_agent_waits(text,text,timestamptz,boolean,boolean), public.app_wa_agent_block(text,text,timestamptz,boolean,boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_wa_agent_block(text,text,timestamptz,boolean,boolean) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

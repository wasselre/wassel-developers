-- A flow sent from ManyChat Live Chat is a person's reply (owner, 2026-10-12).
--
-- The team often answers by sending a ready-made flow from Live Chat
-- («بيانات المشروع», «زيارة المشروع» …): 134 times to 100 customers in the
-- last 7 days. ManyChat records a flow_send_from_lc system event (the person
-- is named on the seq_resume event just before it, model.assigned_by) and the
-- flow's messages look like bot messages (no sender), so the capture never
-- counted them as replies: the reply obligation and the sales request stayed
-- open although the customer had been answered.
--
-- alkhoyool_private.capture_flow_from_live_chat records each such event as a
-- reply exactly like a typed one — an outbound alk_contacts row (outcome
-- reply, human), then response_satisfy — credited to the named person (an app
-- user when their ManyChat agent is linked, otherwise their ManyChat name).
-- The existing reply triggers mark the sales request answered. It runs in the
-- capture queue (capture_manychat_process, system events), and the flows sent
-- since capture went on are recorded now, in ManyChat order.
BEGIN;

CREATE FUNCTION alkhoyool_private.capture_flow_from_live_chat(p public.alkhoyool_manychat_items) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales'); c public.alkhoyool_manychat_contacts; phone text; company text; key text;
  who text; agent text; uid uuid; cid uuid; contact uuid; label text;
BEGIN
  IF ws IS NULL OR p.item_kind <> 'system' OR p.payload->>'sourceEventType' IS DISTINCT FROM 'flow_send_from_lc'
     OR NOT alkhoyool_private.capture_on(ws, p.occurred_at) THEN RETURN NULL; END IF;
  key := p.account_id||':'||p.contact_id||':'||p.source_event_id;
  IF EXISTS (SELECT 1 FROM public.alk_contacts WHERE source_table = 'alkhoyool_manychat_items' AND source_id = key) THEN RETURN NULL; END IF;
  SELECT * INTO c FROM public.alkhoyool_manychat_contacts WHERE account_id = p.account_id AND contact_id = p.contact_id;
  phone := coalesce(public.ksa_phone_canon(c.whatsapp_id), public.ksa_phone_canon(c.phone));
  IF phone IS NULL THEN RETURN NULL; END IF;
  company := 'manychat:'||p.account_id;
  -- Who sent it: the seq_resume ManyChat writes just before names the person.
  SELECT nullif(x.payload->'model'->>'assigned_by', '') INTO who FROM public.alkhoyool_manychat_items x
   WHERE x.account_id = p.account_id AND x.contact_id = p.contact_id AND x.payload->>'sourceEventType' = 'seq_resume'
     AND x.sort_id < p.sort_id AND x.occurred_at >= p.occurred_at - interval '2 minutes'
   ORDER BY x.sort_id DESC LIMIT 1;
  IF who IS NOT NULL THEN
    SELECT a.manychat_user_id INTO agent FROM public.alkhoyool_manychat_agents a WHERE a.account_id = p.account_id AND a.name = who LIMIT 1;
    IF agent IS NOT NULL THEN uid := alkhoyool_private.mc_agent_user(p.account_id, agent); END IF;
  END IF;
  label := coalesce(who, 'ManyChat Live Chat');
  cid := coalesce((SELECT l.client_id FROM public.alkhoyool_manychat_client_links l WHERE l.account_id = p.account_id AND l.contact_id = p.contact_id),
    alkhoyool_private.lz_client_by_phone(phone));
  INSERT INTO public.alk_contacts(workspace_id, channel, direction, company_number, customer_phone, arrived_at, source_table, source_id, client_id,
    owner_user_id, human, responded_by, responder_label, responded_at, outcome, detail)
  VALUES (ws, 'whatsapp', 'outbound', company, phone, p.occurred_at, 'alkhoyool_manychat_items', key, cid, alkhoyool_private.lz_client_owner(cid),
    true, uid, label, p.occurred_at, 'reply',
    jsonb_build_object('manychat_account_id', p.account_id, 'manychat_contact_id', p.contact_id, 'source_event_id', p.source_event_id,
      'kind', 'flow_from_live_chat', 'flow', p.payload->'model'->>'flow_name', 'sender_source_id', agent))
  ON CONFLICT (source_table, source_id) DO NOTHING RETURNING id INTO contact;
  IF contact IS NULL THEN RETURN NULL; END IF;
  PERFORM alkhoyool_private.response_satisfy(ws, phone, company, p.occurred_at, uid, label, 'human_reply', contact);
  RETURN contact;
END $$;
REVOKE ALL ON FUNCTION alkhoyool_private.capture_flow_from_live_chat(public.alkhoyool_manychat_items) FROM PUBLIC, anon, authenticated;

-- As 20261012100000, plus the flow-from-Live-Chat reply for system events.
CREATE OR REPLACE FUNCTION alkhoyool_private.capture_manychat_process(p public.alkhoyool_manychat_items) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF p.channel <> 'whatsapp' THEN RETURN; END IF;
  IF p.item_kind = 'system' THEN
    BEGIN
      PERFORM alkhoyool_private.capture_manychat_signal(p);
    EXCEPTION WHEN OTHERS THEN
      PERFORM alkhoyool_private.lz_alert('level_zero_capture_failed', 'error', jsonb_build_object('source', 'alkhoyool_manychat_items', 'kind', 'signal',
        'contact_id', p.contact_id, 'source_event_id', p.source_event_id, 'error', SQLERRM, 'sqlstate', SQLSTATE));
    END;
    BEGIN
      PERFORM alkhoyool_private.lead_mark_event(p);
    EXCEPTION WHEN OTHERS THEN
      PERFORM alkhoyool_private.lz_alert('level_zero_capture_failed', 'error', jsonb_build_object('source', 'alkhoyool_manychat_items', 'kind', 'lead_mark',
        'contact_id', p.contact_id, 'source_event_id', p.source_event_id, 'error', SQLERRM, 'sqlstate', SQLSTATE));
    END;
    BEGIN
      PERFORM alkhoyool_private.capture_flow_from_live_chat(p);
    EXCEPTION WHEN OTHERS THEN
      PERFORM alkhoyool_private.lz_alert('level_zero_capture_failed', 'error', jsonb_build_object('source', 'alkhoyool_manychat_items', 'kind', 'flow_reply',
        'contact_id', p.contact_id, 'source_event_id', p.source_event_id, 'error', SQLERRM, 'sqlstate', SQLSTATE));
    END;
    RETURN;
  END IF;
  IF p.item_kind <> 'message' OR p.direction IS NULL THEN RETURN; END IF;
  BEGIN
    PERFORM alkhoyool_private.capture_manychat(p);
  EXCEPTION WHEN OTHERS THEN
    PERFORM alkhoyool_private.lz_alert('level_zero_capture_failed', 'error', jsonb_build_object('source', 'alkhoyool_manychat_items',
      'contact_id', p.contact_id, 'source_event_id', p.source_event_id, 'error', SQLERRM, 'sqlstate', SQLSTATE));
  END;
  IF p.direction = 'in' THEN
    BEGIN
      PERFORM alkhoyool_private.lead_mark_message(p);
    EXCEPTION WHEN OTHERS THEN
      PERFORM alkhoyool_private.lz_alert('level_zero_capture_failed', 'error', jsonb_build_object('source', 'alkhoyool_manychat_items', 'kind', 'lead_mark',
        'contact_id', p.contact_id, 'source_event_id', p.source_event_id, 'error', SQLERRM, 'sqlstate', SQLSTATE));
    END;
  END IF;
END $$;

-- Flows already sent since capture went on, in ManyChat order.
DO $backfill$
DECLARE i public.alkhoyool_manychat_items; n int := 0;
BEGIN
  FOR i IN SELECT * FROM public.alkhoyool_manychat_items
            WHERE channel = 'whatsapp' AND item_kind = 'system' AND payload->>'sourceEventType' = 'flow_send_from_lc'
              AND occurred_at > now() - interval '30 days' ORDER BY sort_id LOOP
    IF alkhoyool_private.capture_flow_from_live_chat(i) IS NOT NULL THEN n := n + 1; END IF;
  END LOOP;
  RAISE NOTICE 'flows from Live Chat recorded as replies: %', n;
END $backfill$;

COMMIT;

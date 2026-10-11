-- WhatsApp button and list taps are the bot's conversation, not a reason for a
-- person to reply (owner, 2026-10-11). Most inbound messages on the official
-- line are taps on the automated flows' buttons, lists and broadcast
-- templates; they opened 5-minute reply obligations whenever the rule fell
-- back to "first message".
--
-- A tap is recognised from what ManyChat records: the message answers one of
-- our messages (model.reply) and its text is exactly one of that message's
-- button or list labels; for a broadcast template (whose buttons are not in
-- the mirror) a reply of at most 25 characters (WhatsApp's quick-reply limit)
-- without a question mark.
--
-- An answer to the bot's own question (a ManyChat "user input" block, stored
-- as an outbound message of model.type 'question': name, mobile number, …) is
-- the bot's turn too.
--
-- The rule for "official WhatsApp: a person replies within 5 minutes":
--   • a tap or an answer to the bot's question never opens an obligation by itself (it still joins one already
--     open, and a tap ManyChat tags as a sales request still starts the clock
--     through the mapped signal);
--   • a typed message (text, voice, photo, file) waits for the bot the first
--     time; when the customer types again after the bot has answered them
--     (within the rule's session hours), the clock starts at that message —
--     the menu did not help;
--   • a sales-request signal and a conversation already with a person work
--     as before.
BEGIN;

-- ---------------------------------------------------------------- classify
CREATE FUNCTION alkhoyool_private.mc_is_button_tap(p public.alkhoyool_manychat_items) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE r jsonb := p.payload->'model'->'reply'; t text := btrim(coalesce(p.text_content, ''), E' \t\r\n '); o jsonb;
BEGIN
  IF p.direction IS DISTINCT FROM 'in' OR p.item_kind IS DISTINCT FROM 'message' OR r IS NULL OR jsonb_typeof(r) <> 'object' OR t = '' THEN RETURN false; END IF;
  IF r->>'type' = 'template' THEN RETURN char_length(t) <= 25 AND t !~ '[?؟]'; END IF;
  SELECT x.payload->'model' INTO o FROM public.alkhoyool_manychat_items x
   WHERE x.account_id = p.account_id AND x.contact_id = p.contact_id AND x.direction = 'out' AND x.payload->>'sourceId' = r->>'_mid'
   ORDER BY x.sort_id DESC LIMIT 1;
  IF o IS NULL THEN RETURN false; END IF;
  RETURN EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(o->'keyboard') = 'array' THEN o->'keyboard' ELSE '[]'::jsonb END) b
                  WHERE btrim(b->>'caption', E' \t\r\n ') = t)
      OR EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(o->'sections') = 'array' THEN o->'sections' ELSE '[]'::jsonb END) s,
                  jsonb_array_elements(CASE WHEN jsonb_typeof(s->'options') = 'array' THEN s->'options' ELSE '[]'::jsonb END) op
                  WHERE btrim(op->>'caption', E' \t\r\n ') = t);
END $$;

-- The customer answers the bot's own question: our latest message before this
-- one asked for input (ManyChat user input block, model.type 'question').
CREATE FUNCTION alkhoyool_private.mc_answers_bot_question(p public.alkhoyool_manychat_items) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT coalesce((SELECT x.payload->'model'->>'type' = 'question' FROM public.alkhoyool_manychat_items x
     WHERE x.account_id = p.account_id AND x.contact_id = p.contact_id AND x.direction = 'out' AND x.item_kind = 'message'
       AND x.sort_id < p.sort_id AND x.occurred_at > p.occurred_at - interval '24 hours'
     ORDER BY x.sort_id DESC, x.part_index DESC LIMIT 1), false) AND p.direction = 'in' AND p.item_kind = 'message' $$;

-- The ManyChat message behind a captured contact (NULL for other sources).
CREATE FUNCTION alkhoyool_private.contact_manychat_item(p_contact uuid) RETURNS public.alkhoyool_manychat_items
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT i FROM public.alk_contacts c JOIN public.alkhoyool_manychat_items i
    ON i.account_id = c.detail->>'manychat_account_id' AND i.contact_id = c.detail->>'manychat_contact_id' AND i.source_event_id = c.detail->>'source_event_id'
   WHERE c.id = p_contact AND c.source_table = 'alkhoyool_manychat_items'
   ORDER BY i.part_index LIMIT 1 $$;

-- The customer wrote before, our side (bot or person) answered after that, and
-- now they write again — within p_hours.
CREATE FUNCTION alkhoyool_private.mc_after_our_answer(p public.alkhoyool_manychat_items, p_hours int) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.alkhoyool_manychat_items a
     WHERE a.account_id = p.account_id AND a.contact_id = p.contact_id AND a.direction = 'in' AND a.item_kind = 'message'
       AND a.sort_id < p.sort_id AND a.occurred_at > p.occurred_at - make_interval(hours => p_hours)
       AND EXISTS (SELECT 1 FROM public.alkhoyool_manychat_items b
                    WHERE b.account_id = p.account_id AND b.contact_id = p.contact_id AND b.direction = 'out' AND b.item_kind = 'message'
                      AND b.sort_id > a.sort_id AND b.sort_id < p.sort_id)) $$;

-- ---------------------------------------------------------------- arrival
-- As 20261010200100, plus: a button/list tap or an answer to the bot's
-- question never opens an obligation; in a
-- bot conversation a typed message opens one once our side has answered the
-- customer (clock at this message, basis first_message, event typed_after_bot).
CREATE OR REPLACE FUNCTION alkhoyool_private.response_arrival(p_ws uuid, p_channel text, p_company text, p_phone text, p_client uuid,
  p_contact uuid, p_at timestamptz) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE o public.alk_response_obligations; d record; sr jsonb; basis text; clock timestamptz := p_at; sig public.alk_response_signals; hrs int;
  item public.alkhoyool_manychat_items; typed_again boolean := false; new_id uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('alk-response:'||p_ws::text||':'||p_company||':'||p_phone, 0));
  SELECT * INTO o FROM public.alk_response_obligations WHERE workspace_id = p_ws AND company_number = p_company AND customer_phone = p_phone
    AND status IN ('open','late_open') FOR UPDATE;
  IF o.id IS NOT NULL THEN
    IF p_at < o.first_arrival_at AND o.status = 'open' THEN
      IF coalesce(o.clock_basis, 'first_message') IN ('first_message','first_message_fallback') THEN
        SELECT * INTO d FROM alkhoyool_private.response_due(p_ws, p_at);
        UPDATE public.alk_response_obligations SET first_arrival_at = p_at, clock_started_at = least(coalesce(clock_started_at, p_at), p_at),
          due_at = least(due_at, d.due_at) WHERE id = o.id;
      ELSE
        UPDATE public.alk_response_obligations SET first_arrival_at = p_at WHERE id = o.id;
      END IF;
    END IF;
    UPDATE public.alk_response_obligations SET source_ids = array_append(source_ids, p_contact), last_arrival_at = greatest(last_arrival_at, p_at),
      client_id = coalesce(client_id, p_client), updated_at = now() WHERE id = o.id;
    RETURN o.id;
  END IF;

  -- Collected after its answer: belongs to the obligation that answer resolved.
  SELECT * INTO o FROM public.alk_response_obligations WHERE workspace_id = p_ws AND company_number = p_company AND customer_phone = p_phone
    AND responded_at > p_at ORDER BY responded_at LIMIT 1 FOR UPDATE;
  IF o.id IS NOT NULL THEN
    UPDATE public.alk_response_obligations SET source_ids = array_append(source_ids, p_contact), client_id = coalesce(client_id, p_client),
      first_arrival_at = least(first_arrival_at, p_at), updated_at = now() WHERE id = o.id;
    RETURN o.id;
  END IF;

  sr := alkhoyool_private.sr_rule(p_ws, 'message_reply');
  hrs := coalesce((sr->'clock_signal'->>'human_session_hours')::int, 24);
  IF p_channel = 'whatsapp' THEN
    item := alkhoyool_private.contact_manychat_item(p_contact);
    -- A tap on the bot's buttons, lists or a broadcast template, or an answer to
    -- the bot's own question: the bot's turn. It still waits for a sales request,
    -- which opens the obligation from it.
    IF item.source_key IS NOT NULL AND alkhoyool_private.mc_is_button_tap(item) THEN
      UPDATE public.alk_contacts SET detail = detail || jsonb_build_object('button_tap', true, 'awaiting_signal', true, 'service_rule', sr->>'key') WHERE id = p_contact;
      RETURN NULL;
    END IF;
    IF item.source_key IS NOT NULL AND alkhoyool_private.mc_answers_bot_question(item) THEN
      UPDATE public.alk_contacts SET detail = detail || jsonb_build_object('bot_question_answer', true, 'awaiting_signal', true, 'service_rule', sr->>'key') WHERE id = p_contact;
      RETURN NULL;
    END IF;
    typed_again := item.source_key IS NOT NULL AND alkhoyool_private.mc_after_our_answer(item, hrs);
  END IF;

  basis := CASE WHEN sr IS NOT NULL AND sr->>'clock_start' = 'salesperson_requested' THEN 'first_message_fallback' ELSE 'first_message' END;
  IF p_channel = 'whatsapp' AND alkhoyool_private.sr_signal_configured(sr) AND sr->>'signal_seen_at' IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.alk_contacts c WHERE c.workspace_id = p_ws AND c.company_number = p_company AND c.customer_phone = p_phone
                 AND c.outcome = 'reply' AND c.arrived_at <= p_at AND c.arrived_at > p_at - make_interval(hours => hrs)) THEN
      basis := 'human_conversation';
    ELSE
      SELECT * INTO sig FROM public.alk_response_signals s WHERE s.workspace_id = p_ws AND s.company_number = p_company AND s.customer_phone = p_phone
         AND s.consumed_at IS NULL AND s.at <= p_at AND s.at > p_at - make_interval(hours => hrs) ORDER BY s.at DESC LIMIT 1 FOR UPDATE;
      IF sig.id IS NOT NULL THEN
        basis := 'salesperson_requested'; clock := sig.at;
      ELSIF typed_again THEN
        -- Typed again after the bot answered: the menu did not help.
        basis := 'first_message';
      ELSE
        UPDATE public.alk_contacts SET detail = detail || jsonb_build_object('awaiting_signal', true, 'service_rule', sr->>'key') WHERE id = p_contact;
        RETURN NULL;
      END IF;
    END IF;
  END IF;
  new_id := alkhoyool_private.response_open(p_ws, p_channel, p_company, p_phone, p_client, ARRAY[p_contact], p_at, clock, basis, sr->>'key', sig.id);
  IF new_id IS NOT NULL AND typed_again AND sig.id IS NULL AND basis = 'first_message' THEN
    UPDATE public.alk_response_obligations SET events = events || jsonb_build_array(jsonb_build_object('at', p_at, 'event', 'typed_after_bot',
      'rule', 'typed_again_after_our_answer')) WHERE id = new_id;
  END IF;
  RETURN new_id;
END $$;

REVOKE ALL ON FUNCTION alkhoyool_private.mc_is_button_tap(public.alkhoyool_manychat_items), alkhoyool_private.contact_manychat_item(uuid),
  alkhoyool_private.mc_answers_bot_question(public.alkhoyool_manychat_items),
  alkhoyool_private.mc_after_our_answer(public.alkhoyool_manychat_items, int) FROM PUBLIC, anon, authenticated;

COMMIT;

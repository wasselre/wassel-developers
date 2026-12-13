-- People linked to a client: a wife, a father, a representative (Saad, 13 Dec 2026).
--
-- Today a relative who calls or writes becomes a new client. Now the employee sees whose relative it is.
--
-- The rule, and why the table is separate:
--   * A linked person's chat is never linked to the client. The assistant reads the client of a chat (budget, calls,
--     visits), and the client's reminders go to the client's chats, so a link would tell the relative. The chat and the
--     calls stay without a client, here for every writer of them (linked_person_stays_apart).
--   * The assistant is off in that chat and no reminder goes there; a person answers. Each person's "stop" is their own.
--   * A linked number without a profile of its own makes no client: sales_intake answers "nobody" for a message, an ad
--     message and a call. One place, so the webhook, the capture queue and the ad lead all get it through line_intake.
--     mos_capture_ad_acquisition, which the webhook calls before them, makes clients too and asks the same question.
--   * A linked person with a profile of their own is an ordinary client: their calls and messages open their own.
--   * The one client a number is linked to decides who answers on a shared line and who calls back (their owner first, as
--     for the client). On a salesperson's own line the line's owner answers a relative, as any new writer. Linked to two
--     clients: the system doesn't choose, and the usual routing applies.
--   * A client who moves to another employee takes their linked people along, and a relative's waiting reply with them.
--   * Whoever may not see the client is never told their name: only which employee the client is with.
--   * Any number can be linked, also one that writes to another department. So a link opens only the messages on the Sales
--     lines, as an open reply does (open_reply_lines), and the chat's record only when every line it names is a Sales
--     line: the record keeps the newest text of each line.
-- No client, chat, call or task changes here. The client's second number (other_phone) stays as it is.
-- Who: reading follows clients.view and the client's scope; adding, changing and removing follow clients.edit and it.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE public.app_client_people (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.records(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  phone text NOT NULL CHECK (phone ~ '^[1-9][0-9]{9,14}$'),
  relationship text NOT NULL CHECK (relationship IN ('wife', 'husband', 'child', 'parent', 'sibling', 'relative', 'friend', 'representative', 'other')),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  -- A removed person stays here, so it is known who was linked, until when, and who removed them.
  removed_at timestamptz,
  removed_by uuid REFERENCES public.users(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX app_client_people_once ON public.app_client_people (client_id, phone) WHERE removed_at IS NULL;
CREATE INDEX app_client_people_phone ON public.app_client_people (phone) WHERE removed_at IS NULL;
-- The few chats whose id hides the number, by the number their record knows: found without reading every chat.
CREATE INDEX app_records_hidden_chat_phone ON public.records (public.ksa_phone_canon(data->>'phone')) WHERE data->>'wid' LIKE '%@lid';
ALTER TABLE public.app_client_people ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_client_people FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------- the questions, one per function
-- Is this number a linked person's, without a client profile of its own?
CREATE FUNCTION app_private.linked_person_only(p_phone text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.app_client_people p WHERE p.phone = public.ksa_phone_canon(p_phone) AND p.removed_at IS NULL)
     AND NOT EXISTS (SELECT 1 FROM public.records c WHERE c.model_id = (SELECT m.id FROM public.models m WHERE m.name = 'clients')
                       AND public.ksa_phone_canon(c.data->>'phone_number') = public.ksa_phone_canon(p_phone))
$$;

-- The number a WhatsApp chat reaches; null for a group and for an id that hides the number.
CREATE FUNCTION app_private.chat_number(p_chat text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN p_chat ~ '^[0-9]{8,15}@(c\.us|s\.whatsapp\.net)$' THEN public.ksa_phone_canon(split_part(p_chat, '@', 1)) END
$$;

-- The one client this linked person belongs to; null for two clients: the employee chooses.
CREATE FUNCTION app_private.linked_client_of(p_phone text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN count(*) = 1 AND app_private.linked_person_only(p_phone) THEN (array_agg(p.client_id))[1] END
    FROM public.app_client_people p WHERE p.phone = public.ksa_phone_canon(p_phone) AND p.removed_at IS NULL
$$;

-- What a notice and the list of waiting messages call this person: their own name, when the number has one name.
CREATE FUNCTION app_private.linked_person_name(p_phone text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN count(DISTINCT p.name) = 1 AND app_private.linked_person_only(p_phone) THEN min(p.name) END
    FROM public.app_client_people p WHERE p.phone = public.ksa_phone_canon(p_phone) AND p.removed_at IS NULL
$$;

-- Does this chat's record name Sales lines only? device_id is its first line, lines all of them, and line_meta has the
-- newest text of each (api/_lib/chatIngest.ts). A line we don't know, a shape we don't know or no line at all: no.
CREATE FUNCTION app_private.chat_lines_within(p_data jsonb, p_lines text[]) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(bool_and(coalesce(n.line = ANY (p_lines), false)), false) FROM (
    SELECT p_data->>'device_id' AS line WHERE jsonb_typeof(p_data->'device_id') <> 'null'
    UNION ALL SELECT jsonb_array_elements_text(CASE jsonb_typeof(p_data->'lines') WHEN 'array' THEN p_data->'lines' WHEN 'null' THEN '[]' ELSE jsonb_build_array(p_data->'lines') END) WHERE p_data ? 'lines'
    UNION ALL SELECT jsonb_object_keys(CASE jsonb_typeof(p_data->'line_meta') WHEN 'object' THEN p_data->'line_meta' WHEN 'null' THEN '{}' ELSE '{"":null}' END) WHERE p_data ? 'line_meta') n
$$;

-- The chats of the linked persons whose client's conversations the signed-in person may see. Their messages on the Sales
-- lines open, whatever else is in the chat. Asked once per read, not once per message.
CREATE FUNCTION app_private.linked_message_chats() RETURNS text[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE phones text[];
BEGIN
  IF NOT app_private.sales_member() OR app_private.can('sales', 'conversations.view') = 'none'
     OR NOT EXISTS (SELECT 1 FROM public.app_client_people p WHERE p.removed_at IS NULL) THEN RETURN '{}'; END IF;
  -- sales_client_scope and linked_person_only, asked for all at once; each number's own client by its index, never all clients.
  phones := ARRAY(SELECT DISTINCT p.phone FROM public.app_client_people p
     LEFT JOIN LATERAL (SELECT c.id FROM public.records c WHERE c.model_id = (SELECT m.id FROM public.models m WHERE m.name = 'clients')
                          AND public.ksa_phone_canon(c.data->>'phone_number') = p.phone LIMIT 1) own ON true
     WHERE p.removed_at IS NULL AND own.id IS NULL
       AND ((SELECT app_private.sales_scope_all('conversations.view')) OR p.client_id::text IN (SELECT app_private.sales_scope_client_ids('conversations.view'))));
  RETURN ARRAY(SELECT x || '@c.us' FROM unnest(phones) x) || ARRAY(SELECT x || '@s.whatsapp.net' FROM unnest(phones) x)
    || ARRAY(SELECT r.data->>'wid' FROM public.records r WHERE r.data->>'wid' LIKE '%@lid' AND public.ksa_phone_canon(r.data->>'phone') = ANY (phones)
         AND r.model_id = (SELECT m.id FROM public.models m WHERE m.name = 'chats'));
END $$;

-- Of those, the chats whose record opens too: the one place that decides it, for the read rule, record_allowed and
-- sales_record_access. Whoever has to answer another one now reads it through the open reply (20261214220000).
CREATE FUNCTION app_private.linked_chats_visible() RETURNS text[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE chats text[] := app_private.linked_message_chats(); lines text[];
BEGIN
  IF cardinality(chats) = 0 THEN RETURN '{}'; END IF;
  lines := app_private.open_reply_lines();
  RETURN ARRAY(SELECT r.data->>'wid' FROM public.records r
     WHERE r.data->>'wid' = ANY (chats) AND r.model_id = (SELECT m.id FROM public.models m WHERE m.name = 'chats')
     GROUP BY 1 HAVING bool_and(app_private.chat_lines_within(r.data, lines)));
END $$;

REVOKE ALL ON FUNCTION app_private.linked_person_only(text), app_private.chat_number(text), app_private.linked_client_of(text),
  app_private.linked_person_name(text), app_private.chat_lines_within(jsonb, text[]), app_private.linked_message_chats(), app_private.linked_chats_visible() FROM PUBLIC, anon, authenticated;
-- The read rules below ask these three, so the reader must be allowed to.
GRANT EXECUTE ON FUNCTION app_private.linked_message_chats(), app_private.linked_chats_visible(), app_private.open_reply_lines() TO authenticated;

-- ---------------------------------------------------------------- the chat and the calls stay apart
-- Every writer of a chat or a call passes here: the webhook, the phone system's import (which matches the second number
-- too), "link this chat to the client", and a save from the app.
CREATE FUNCTION app_private.linked_person_stays_apart() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE kind text := (SELECT m.name FROM public.models m WHERE m.id = NEW.model_id); number text;
BEGIN
  IF kind = 'chats' THEN number := coalesce(app_private.chat_number(NEW.data->>'wid'), NEW.data->>'phone');
  ELSIF kind = 'phone_calls' THEN number := NEW.data->>'customer_phone';
  ELSE RETURN NEW; END IF;
  IF app_private.linked_person_only(number) THEN NEW.data := NEW.data || '{"client_link":null}'::jsonb; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION app_private.linked_person_stays_apart() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER aa_app_linked_person_apart BEFORE INSERT OR UPDATE OF data ON public.records
  FOR EACH ROW WHEN (nullif(NEW.data->>'client_link', '') IS NOT NULL) EXECUTE FUNCTION app_private.linked_person_stays_apart();

CREATE POLICY app_linked_person_chat_read ON public.records FOR SELECT TO authenticated
  USING (model_id = ANY ((SELECT app_private.sales_model_ids('client_link'))::uuid[]) AND data->>'wid' = ANY ((SELECT app_private.linked_chats_visible())::text[]));
CREATE POLICY app_linked_person_messages_read ON public.chat_messages FOR SELECT TO authenticated
  USING (chat_wid = ANY ((SELECT app_private.linked_message_chats())::text[]) AND device_id = ANY ((SELECT app_private.open_reply_lines())::text[]));

-- ---------------------------------------------------------------- the places that ask
CREATE OR REPLACE FUNCTION pg_temp.fn_patch(p_sig text, VARIADIC p_pairs text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE def text; i int;
BEGIN
  def := pg_get_functiondef(p_sig::regprocedure);
  FOR i IN 1 .. array_length(p_pairs, 1) BY 2 LOOP
    IF position(p_pairs[i] IN def) = 0 THEN RAISE EXCEPTION '%: text not found: %', p_sig, left(p_pairs[i], 140); END IF;
    IF position(p_pairs[i] IN substr(def, position(p_pairs[i] IN def) + 1)) > 0 THEN RAISE EXCEPTION '%: text found twice: %', p_sig, left(p_pairs[i], 140); END IF;
    def := replace(def, p_pairs[i], p_pairs[i + 1]);
  END LOOP;
  EXECUTE def;
END $$;

-- A message, an ad message or a call from a linked number without a profile: no client. A form they fill in themselves
-- (website, lead form, campaign) is a person asking to buy, so it still makes their own profile.
SELECT pg_temp.fn_patch('app_private.sales_intake(text,text,jsonb)',
  $p$ cid:=matches[1]; stamp:=$p$,
  $p$ IF matches IS NULL AND p_source IN ('whatsapp','whatsapp_ad','inbound_call','missed_call') AND app_private.linked_person_only(phone) THEN RETURN NULL; END IF;
 cid:=matches[1]; stamp:=$p$);
SELECT pg_temp.fn_patch('public.mos_capture_ad_acquisition(text,jsonb,timestamp with time zone,text)',
  $p$  IF v_client_id IS NULL THEN
    v_client_id := gen_random_uuid();$p$,
  $p$  IF v_client_id IS NULL AND app_private.linked_person_only(p_phone) THEN RETURN NULL; END IF;
  IF v_client_id IS NULL THEN
    v_client_id := gen_random_uuid();$p$);
SELECT pg_temp.fn_patch('app_private.ad_lead_apply(jsonb)',
  $p$  is_new := coalesce(is_new, false);$p$,
  $p$  is_new := coalesce(is_new, false);
  IF cid IS NULL AND outcome IS NULL AND app_private.linked_person_only(v_wa) THEN outcome := 'no_client'; detail := 'The number belongs to a person linked to a client.'; END IF;$p$);
SELECT pg_temp.fn_patch('app_private.telephony_ingest_call(uuid,jsonb)',
  $p$IF nullif(previous->>'client_link','') IS NULL AND phone IS NOT NULL THEN$p$,
  $p$IF nullif(previous->>'client_link','') IS NULL AND phone IS NOT NULL AND NOT app_private.linked_person_only(phone) THEN$p$);
SELECT pg_temp.fn_patch('public.app_chat_link_client(uuid,uuid)',
  $p$  SELECT rec.* INTO c FROM public.records rec JOIN$p$,
  $p$  IF app_private.linked_person_only(coalesce(app_private.chat_number(r.data->>'wid'), r.data->>'phone')) THEN RETURN false; END IF;
  SELECT rec.* INTO c FROM public.records rec JOIN$p$);

-- The assistant's own functions ask linked_person_only themselves: 20261216130000_assistant_linked_people.sql, in the same
-- release. app_client_person_save stops what the assistant was already doing in such a chat.

-- Who answers: the owner of the one client first, as for the client's own message or missed call.
SELECT pg_temp.fn_patch('app_private.response_open(uuid,text,text,text,uuid,uuid[],timestamptz,timestamptz,text,text)',
  $p$app_private.response_route(p_ws, p_client, p_clock)$p$, $p$app_private.response_route(p_ws, coalesce(p_client, app_private.linked_client_of(p_phone)), p_clock)$p$);
SELECT pg_temp.fn_patch('app_private.response_tick(timestamptz)',
  $p$app_private.response_route(ws, o.client_id, p_now)$p$, $p$app_private.response_route(ws, coalesce(o.client_id, app_private.linked_client_of(o.customer_phone)), p_now)$p$,
  $p$WHERE id = o.client_id), o.customer_phone);$p$, $p$WHERE id = o.client_id), CASE WHEN o.client_id IS NULL THEN app_private.linked_person_name(o.customer_phone) END, o.customer_phone);$p$);
SELECT pg_temp.fn_patch('app_private.duty_notify_obligation(uuid,uuid,uuid,timestamptz)',
  $p$WHERE id = o.client_id), o.customer_phone);$p$, $p$WHERE id = o.client_id), CASE WHEN o.client_id IS NULL THEN app_private.linked_person_name(o.customer_phone) END, o.customer_phone);$p$);
SELECT pg_temp.fn_patch('app_private.duty_assign_task(uuid,text,timestamptz)',
  $p$duty_route_at(ws, v_duty, nullif(app_private.sales_id(c->'client_id'),'')::uuid, at, p_task)$p$,
  $p$duty_route_at(ws, v_duty, coalesce(nullif(app_private.sales_id(c->'client_id'),'')::uuid, app_private.linked_client_of(c->>'caller_phone')), at, p_task)$p$);
SELECT pg_temp.fn_patch('app_private.call_result_task(public.call_logs,text,timestamptz,uuid,boolean,jsonb)',
  $p$'client_name', coalesce(c->>'client_name', dir.name, p_phone)$p$, $p$'client_name', coalesce(c->>'client_name', app_private.linked_person_name(p_phone), dir.name, p_phone)$p$);
SELECT pg_temp.fn_patch('app_private.response_board(boolean)',
  $p$'owner_user_id', app_private.lz_client_owner(o.client_id), 'first_arrival_at'$p$,
  $p$'linked_person', CASE WHEN o.client_id IS NULL THEN app_private.linked_person_name(o.customer_phone) END,
        'owner_user_id', app_private.lz_client_owner(o.client_id), 'first_arrival_at'$p$);

-- A client who moves: a relative's waiting reply goes along by the same rule as the client's own.
SELECT pg_temp.fn_patch('app_private.owner_move_scan(uuid,uuid,timestamptz)',
  $p$WHERE o.client_id = p_client AND o.status IN ('open', 'late_open') AND o.assigned_user_id = had;$p$,
  $p$WHERE (o.client_id = p_client OR o.client_id IS NULL AND app_private.linked_client_of(o.customer_phone) = p_client) AND o.status IN ('open', 'late_open') AND o.assigned_user_id = had;$p$);
SELECT pg_temp.fn_patch('app_private.owner_move_run(jsonb,uuid)',
  $p$WHERE o.client_id = ANY (ids) AND o.status IN ('open', 'late_open') ORDER BY o.id FOR UPDATE NOWAIT;$p$,
  $p$WHERE (o.client_id = ANY (ids) OR o.client_id IS NULL AND app_private.linked_client_of(o.customer_phone) = ANY (ids)) AND o.status IN ('open', 'late_open') ORDER BY o.id FOR UPDATE NOWAIT;$p$);

-- Who may open the chat, where a chat without a client was refused to everybody but those who see all.
SELECT pg_temp.fn_patch('app_private.record_allowed(text,text,uuid,jsonb,uuid)',
  $p$    RETURN cid IS NOT NULL AND app_private.sales_client_scope(cid, k);$p$,
  $p$    IF cid IS NULL AND p_model = 'chats' AND p_action = 'view' THEN RETURN coalesce(p_data->>'wid' = ANY (app_private.linked_chats_visible()), false); END IF;
    RETURN cid IS NOT NULL AND app_private.sales_client_scope(cid, k);$p$);
SELECT pg_temp.fn_patch('app_private.sales_record_access(uuid,uuid,jsonb)',
  $p$ IF cid IS NULL THEN RETURN false; END IF;$p$,
  $p$ IF cid IS NULL AND n='chats' THEN RETURN coalesce(p_data->>'wid' = ANY (app_private.linked_chats_visible()), false); END IF;
 IF cid IS NULL THEN RETURN false; END IF;$p$);

-- "Who called?": the person linked to a client. The task closes with the client the employee chose; the call itself stays
-- without a client, because the assistant reads a client's calls.
SELECT pg_temp.fn_patch('app_private.call_result_save(uuid,text,jsonb)',
  $p$old record; retired uuid[] := '{}';$p$, $p$old record; retired uuid[] := '{}'; person public.app_client_people;$p$,
  $p$  ELSE
    RAISE EXCEPTION 'Unknown call result action';$p$,
  $p$  ELSIF p_action = 'linked_person' THEN
    IF cid IS NOT NULL THEN RAISE EXCEPTION 'This number belongs to a client'; END IF;
    SELECT * INTO person FROM public.app_client_people p WHERE p.client_id = app_private.lz_uuid(payload->>'client_id') AND p.phone = public.ksa_phone_canon(coalesce(d->>'caller_phone', d->>'client_phone')) AND p.removed_at IS NULL;
    IF person.id IS NULL THEN RAISE EXCEPTION 'Choose the client this person is linked to'; END IF;
    UPDATE public.records SET data = data || jsonb_build_object('caller_kind', 'linked_person', 'linked_client_id', person.client_id, 'linked_person_id', person.id) WHERE id = p_task;
    who := coalesce(who, person.name);
    result := 'caller_other';
  ELSE
    RAISE EXCEPTION 'Unknown call result action';$p$);

-- ---------------------------------------------------------------- what the screens call
-- The people linked to a client. Their own profile is named only to who may see it.
CREATE FUNCTION public.app_client_people(p_client uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NOT app_private.sales_client_access(p_client) THEN RAISE EXCEPTION 'You cannot see this client' USING ERRCODE = '42501'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'phone', p.phone, 'relationship', p.relationship, 'version', p.version,
      'has_profile', own.id IS NOT NULL, 'own_client_id', CASE WHEN own.id IS NOT NULL AND app_private.sales_client_access(own.id) THEN own.id END) ORDER BY p.created_at, p.id)
    FROM public.app_client_people p
    LEFT JOIN LATERAL (SELECT c.id FROM public.records c WHERE c.model_id = (SELECT m.id FROM public.models m WHERE m.name = 'clients')
       AND public.ksa_phone_canon(c.data->>'phone_number') = p.phone ORDER BY c.created_at, c.id LIMIT 1) own ON true
   WHERE p.client_id = p_client AND p.removed_at IS NULL), '[]'::jsonb);
END $$;

CREATE FUNCTION public.app_client_person_save(p_client uuid, p_id uuid, p_data jsonb, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.sales_actor(); c public.records; num text := app_private.full_phone(p_data->>'phone'); who text := btrim(coalesce(p_data->>'name', ''));
  rel text := p_data->>'relationship'; old public.app_client_people; k record;
  chats text[] := ARRAY[num || '@c.us', num || '@s.whatsapp.net']
    -- A chat whose id hides the number, when its record knows it.
    || ARRAY(SELECT r.data->>'wid' FROM public.records r WHERE r.model_id = (SELECT m.id FROM public.models m WHERE m.name = 'chats')
         AND r.data->>'wid' LIKE '%@lid' AND public.ksa_phone_canon(r.data->>'phone') = num);
BEGIN
  IF me IS NULL OR NOT app_private.sales_member() THEN RAISE EXCEPTION 'Permission required to change this client' USING ERRCODE = '42501'; END IF;
  -- The assistant's locks come first, as everywhere: its hand-over holds the chat and then asks for the sales lock.
  FOR k IN SELECT a.session, a.chat_wid FROM public.app_wa_agent_conversations a WHERE a.chat_wid = ANY (chats) ORDER BY a.session, a.chat_wid LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('app-wa-agent:' || k.session || ':' || k.chat_wid, 0));
  END LOOP;
  PERFORM 1 FROM public.app_wa_agent_conversations a WHERE a.chat_wid = ANY (chats) ORDER BY a.session, a.chat_wid FOR UPDATE;
  PERFORM pg_advisory_xact_lock(hashtextextended('app-sales-transaction', 0));
  SELECT r.* INTO c FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'clients' WHERE r.id = p_client;
  IF me IS NULL OR c.id IS NULL OR NOT app_private.sales_client_access(c.id) OR NOT app_private.sales_edit_allowed('edit', 'clients', c.id, c.data, c.created_by_user_id) THEN
    RAISE EXCEPTION 'Permission required to change this client' USING ERRCODE = '42501'; END IF;
  IF p_id IS NULL THEN RAISE EXCEPTION 'The person has no id'; END IF;
  IF char_length(who) NOT BETWEEN 1 AND 120 THEN RAISE EXCEPTION 'Enter the person''s name'; END IF;
  IF num IS NULL THEN RAISE EXCEPTION 'Enter a complete phone number'; END IF;
  IF rel IS NULL OR rel NOT IN ('wife', 'husband', 'child', 'parent', 'sibling', 'relative', 'friend', 'representative', 'other') THEN RAISE EXCEPTION 'Choose the relationship'; END IF;
  IF public.ksa_phone_canon(c.data->>'phone_number') = num THEN RAISE EXCEPTION 'This is the client''s own number'; END IF;
  SELECT * INTO old FROM public.app_client_people p WHERE p.id = p_id FOR UPDATE;
  IF old.id IS NOT NULL AND (old.client_id <> p_client OR old.removed_at IS NOT NULL) THEN RAISE EXCEPTION 'This person is no longer linked' USING ERRCODE = 'WS409'; END IF;
  -- The button pressed twice, or a retry after a lost answer.
  IF old.id IS NOT NULL AND p_version IS NULL AND (old.name, old.phone, old.relationship) = (who, num, rel) THEN RETURN jsonb_build_object('id', old.id, 'version', old.version); END IF;
  IF old.id IS NOT NULL AND p_version IS DISTINCT FROM old.version THEN RAISE EXCEPTION 'version_mismatch' USING ERRCODE = 'WS409'; END IF;
  IF EXISTS (SELECT 1 FROM public.app_client_people p WHERE p.client_id = p_client AND p.phone = num AND p.removed_at IS NULL AND p.id <> p_id) THEN
    RAISE EXCEPTION 'This number is already linked to the client' USING ERRCODE = '23505'; END IF;
  IF old.id IS NULL THEN
    IF (SELECT count(*) FROM public.app_client_people p WHERE p.client_id = p_client AND p.removed_at IS NULL) >= 20 THEN RAISE EXCEPTION 'A client has at most 20 linked people'; END IF;
    INSERT INTO public.app_client_people(id, client_id, name, phone, relationship, created_by, updated_by) VALUES (p_id, p_client, who, num, rel, me, me);
  ELSE
    -- A corrected number: the old one stays as a removed row, so it is known whose chat that was.
    IF old.phone <> num THEN
      INSERT INTO public.app_client_people(client_id, name, phone, relationship, created_at, created_by, updated_by, removed_at, removed_by)
      VALUES (p_client, old.name, old.phone, old.relationship, old.created_at, old.created_by, me, now(), me);
    END IF;
    UPDATE public.app_client_people SET name = who, phone = num, relationship = rel, version = version + 1, updated_at = now(), updated_by = me WHERE id = p_id;
  END IF;
  -- The chat may already be linked to the client, through the second number or by hand: it leaves, and the assistant stops there.
  IF app_private.linked_person_only(num) THEN
    UPDATE public.records SET data = data || '{"client_link":null}'::jsonb
     WHERE model_id = (SELECT m.id FROM public.models m WHERE m.name = 'chats') AND data->>'wid' = ANY (chats) AND nullif(data->>'client_link', '') IS NOT NULL;
    UPDATE public.app_wa_agent_outbox SET status = 'cancelled' WHERE chat_wid = ANY (chats) AND status = 'pending';
    UPDATE public.app_wa_agent_jobs SET status = 'suppressed' WHERE chat_wid = ANY (chats) AND status = 'queued';
    UPDATE public.app_wa_agent_conversations SET status = CASE WHEN status = 'stopped' THEN 'stopped' ELSE 'paused' END, version = version + 1 WHERE chat_wid = ANY (chats);
  END IF;
  RETURN (SELECT jsonb_build_object('id', p.id, 'version', p.version) FROM public.app_client_people p WHERE p.id = p_id);
END $$;

CREATE FUNCTION public.app_client_person_remove(p_id uuid, p_version integer) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.sales_actor(); old public.app_client_people; c public.records;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('app-sales-transaction', 0));
  SELECT * INTO old FROM public.app_client_people p WHERE p.id = p_id FOR UPDATE;
  SELECT r.* INTO c FROM public.records r WHERE r.id = old.client_id;
  IF me IS NULL OR c.id IS NULL OR NOT app_private.sales_client_access(c.id) OR NOT app_private.sales_edit_allowed('edit', 'clients', c.id, c.data, c.created_by_user_id) THEN
    RAISE EXCEPTION 'Permission required to change this client' USING ERRCODE = '42501'; END IF;
  IF old.removed_at IS NOT NULL THEN RETURN; END IF;
  IF old.version IS DISTINCT FROM p_version THEN RAISE EXCEPTION 'version_mismatch' USING ERRCODE = 'WS409'; END IF;
  UPDATE public.app_client_people SET removed_at = now(), removed_by = me, version = version + 1 WHERE id = p_id;
END $$;

-- Whose relative is this number? For the chat, the call and the waiting message: the clients the person may see. Whoever has
-- that call or message to answer now also learns of the others, with the employee each is with and never the client's name.
CREATE FUNCTION public.app_linked_person(p_phone text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.sales_actor(); num text := public.ksa_phone_canon(p_phone); answering boolean;
BEGIN
  IF me IS NULL OR NOT app_private.sales_member() THEN RAISE EXCEPTION 'Sales membership required' USING ERRCODE = '42501'; END IF;
  answering := app_private.has('sales', 'clients.view') AND (
    EXISTS (SELECT 1 FROM public.app_response_obligations o WHERE o.customer_phone = num AND o.status IN ('open', 'late_open') AND me IN (o.assigned_user_id, o.backup_user_id))
    OR EXISTS (SELECT 1 FROM public.records t WHERE t.model_id = (SELECT m.id FROM public.models m WHERE m.name = 'followups')
                AND t.data->>'caller_phone' IS NOT NULL AND public.ksa_phone_canon(t.data->>'caller_phone') = num
                AND app_private.sales_id(t.data->'sales_rep') = me::text AND coalesce(t.data->>'followup_status', 'open') IN ('open', 'in_progress')));
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('person_id', p.id, 'name', p.name, 'relationship', p.relationship, 'client_id', p.client_id,
      'client_name', CASE WHEN seen.it THEN coalesce(nullif(c.data->>'client_name', ''), right(c.data->>'phone_number', 4)) END, 'can_open', seen.it,
      'owner_name_ar', coalesce(nullif(u.name_ar, ''), u.name_en), 'owner_name_en', coalesce(nullif(u.name_en, ''), u.name_ar),
      'has_profile', NOT app_private.linked_person_only(num)) ORDER BY p.created_at, p.id)
    FROM public.app_client_people p JOIN public.records c ON c.id = p.client_id
    CROSS JOIN LATERAL (SELECT app_private.sales_client_access(p.client_id) AS it) seen
    LEFT JOIN public.users u ON u.id = app_private.lz_client_owner(p.client_id)
   WHERE p.phone = num AND p.removed_at IS NULL AND (answering OR seen.it)), '[]'::jsonb);
END $$;

REVOKE ALL ON FUNCTION public.app_client_people(uuid), public.app_client_person_save(uuid, uuid, jsonb, integer), public.app_client_person_remove(uuid, integer),
  public.app_linked_person(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_client_people(uuid), public.app_client_person_save(uuid, uuid, jsonb, integer), public.app_client_person_remove(uuid, integer),
  public.app_linked_person(text) TO authenticated;

-- New client and Record a visit look a typed number up. A linked number is still free: adding it gives the person a
-- profile of their own, and the link stays. The answer says they are linked, and names the client only to who may see it.
SELECT pg_temp.fn_patch('public.app_sales_client_with_colleague(text)',
  $p$      FROM public.users u WHERE u.id = owner) ELSE '{}'::jsonb END;$p$,
  $p$      FROM public.users u WHERE u.id = owner) ELSE '{}'::jsonb END
    || CASE WHEN found_state = 'free' AND app_private.linked_person_only(num) THEN jsonb_build_object('linked', true, 'linked_to', public.app_linked_person(num)) ELSE '{}'::jsonb END;$p$);

NOTIFY pgrst, 'reload schema';
COMMIT;

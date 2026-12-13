-- Whoever holds an open reply may read and answer that one conversation (owner, 13 Dec 2026).
--
-- Until now the person on duty could be given the reply to a colleague's customer, with the button «فتح المحادثة», and not
-- be allowed to open it: a conversation opens only for the client's owner, somebody with an open task on that client, or a
-- role that sees them all.
--
-- The rule:
--   * Who: only the person the reply is assigned to. Not their shift, not their backup.
--   * From the moment it is assigned, until it is closed or handed to somebody else. After their own answer, 30 more
--     minutes, so an answer in two messages can be finished.
--   * What: read the conversation, older messages included, and answer with text on the line the customer wrote to.
--   * Not: the client's page, calls, files or export, and nothing that acts on the conversation but the answer: its status,
--     link, tags, flows, broadcasts, the customer's stop.
--
-- How: NO read rule changes. Many rules ask only "can this person see the conversation's record?" (a stop, a tag, a running
-- flow, a file), and a read rule here would open all of them, also those written later. So the record and its messages stay
-- unreadable for this person, and three functions answer instead: may I open this reply, its messages, one file of them.
-- Each asks again, at every call, whether the reply is theirs now. The server sends their answer after asking the first.
-- No existing record changes.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE INDEX IF NOT EXISTS app_response_obligations_answered_by ON public.app_response_obligations (responded_by, responded_at DESC) WHERE responded_by IS NOT NULL;

-- The replies this person holds now, or answered themselves in the last 30 minutes.
CREATE OR REPLACE FUNCTION app_private.open_replies_held() RETURNS SETOF public.app_response_obligations
LANGUAGE plpgsql STABLE SECURITY DEFINER ROWS 5 SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.sales_actor();
BEGIN
  IF me IS NULL OR NOT app_private.sales_member() OR app_private.can('sales', 'conversations.view') = 'none' THEN RETURN; END IF;
  RETURN QUERY SELECT o.* FROM public.app_response_obligations o
    WHERE o.assigned_user_id = me AND o.status IN ('open', 'late_open') AND o.channel = 'whatsapp';
  RETURN QUERY SELECT o.* FROM public.app_response_obligations o
    WHERE o.responded_by = me AND o.responded_at > now() - interval '30 minutes' AND o.assigned_user_id = me
      AND o.status IN ('responded', 'late_responded') AND o.resolution = 'human_reply' AND o.channel = 'whatsapp';
END $$;

-- The reply this person holds in this conversation, and the line the customer wrote to. The conversation is taken from the
-- messages the reply waits for.
CREATE OR REPLACE FUNCTION app_private.open_reply_in(p_chat uuid) RETURNS public.app_response_obligations
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT h.* FROM app_private.open_replies_held() h
   WHERE h.company_number LIKE 'waha:%' AND EXISTS (SELECT 1 FROM public.app_contacts k JOIN public.chat_messages m ON m.id = k.source_id
                  WHERE k.id = ANY (h.source_ids) AND k.source_table = 'chat_messages' AND m.conversation_record_id = p_chat)
   ORDER BY (h.status IN ('open', 'late_open')) DESC, h.last_arrival_at DESC LIMIT 1
$$;

-- The messages of one conversation this person may read: only those on Sales lines, never another department's.
CREATE OR REPLACE FUNCTION app_private.open_reply_lines() RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT coalesce(array_agg(c.session_name), '{}'::text[]) FROM public.app_whatsapp_connections c
   WHERE c.purpose = 'sales' AND (app_private.capture_line_of(c.session_name)).session_name IS NOT NULL
$$;
REVOKE ALL ON FUNCTION app_private.open_replies_held(), app_private.open_reply_in(uuid), app_private.open_reply_lines() FROM PUBLIC, anon, authenticated;

-- How may this person be in this conversation? 'normal' as any colleague who sees it; 'open_reply' only through the reply
-- they hold, with the number and line to answer on and whose client it is (a name, nothing else); or 'none'. With p_opened,
-- the first opening is written on the reply.
CREATE OR REPLACE FUNCTION public.app_open_reply_access(p_chat uuid, p_opened boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.sales_actor(); chat public.records; o public.app_response_obligations; session text; owner uuid;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'Active account required' USING ERRCODE = '42501'; END IF;
  SELECT r.* INTO chat FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'chats' WHERE r.id = p_chat;
  IF chat.id IS NULL THEN RETURN jsonb_build_object('access', 'none'); END IF;
  IF app_private.sales_record_access(chat.model_id, chat.id, chat.data) THEN RETURN jsonb_build_object('access', 'normal'); END IF;
  o := app_private.open_reply_in(p_chat);
  IF o.id IS NULL THEN RETURN jsonb_build_object('access', 'none'); END IF;
  IF p_opened AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(o.events) e WHERE e->>'event' = 'opened_conversation' AND e->>'by' = me::text) THEN
    UPDATE public.app_response_obligations SET events = events || jsonb_build_array(jsonb_build_object('at', now(), 'event', 'opened_conversation', 'rule', 'open_reply_access', 'by', me))
     WHERE id = o.id;
  END IF;
  session := substr(o.company_number, 6);
  owner := app_private.lz_client_owner(o.client_id);
  RETURN jsonb_build_object('access', 'open_reply', 'reply_id', o.id, 'line', session, 'wid', chat.data->>'wid', 'phone', '+' || o.customer_phone,
      'can_send', app_private.has('sales', 'conversations.send'), 'official', EXISTS (SELECT 1 FROM public.app_whatsapp_cloud_lines l WHERE l.session_name = session),
      'until', CASE WHEN o.status IN ('open', 'late_open') THEN NULL ELSE o.responded_at + interval '30 minutes' END)
    || coalesce((SELECT jsonb_build_object('line_name_ar', l.label_ar, 'line_name_en', l.label_en) FROM public.app_whatsapp_connections l WHERE l.session_name = session), '{}'::jsonb)
    || coalesce((SELECT jsonb_build_object('owner_name_ar', coalesce(nullif(u.name_ar, ''), u.name_en), 'owner_name_en', coalesce(nullif(u.name_en, ''), u.name_ar))
                   FROM public.users u WHERE u.id = owner), '{}'::jsonb);
END $$;

-- The conversation itself, newest 50 first; p_before and p_before_id continue with older ones. Also since when the customer
-- has stopped automatic messages, and their last message on the reply's line: an official line takes text for 24 hours.
CREATE OR REPLACE FUNCTION public.app_open_reply_messages(p_chat uuid, p_before timestamptz DEFAULT NULL, p_before_id text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE o public.app_response_obligations := app_private.open_reply_in(p_chat); wid text; lines text[] := app_private.open_reply_lines(); found_rows jsonb; n int;
BEGIN
  IF o.id IS NULL THEN RETURN jsonb_build_object('access', 'none'); END IF;
  SELECT r.data->>'wid' INTO wid FROM public.records r WHERE r.id = p_chat;
  SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.date, x.id) FILTER (WHERE x.place <= 50), '[]'::jsonb), count(*) INTO found_rows, n FROM (
    SELECT m.id, m.chat_wid, m.device_id, m.flow, m.kind, m.subtype, m.body, m.from_phone, m.to_phone, m.ack, m.date, m.media_file_id, m.media_mime, m.media_size,
           m.media_caption, m.reference, m.quoted, m.transcript, m.transcript_lang, m.transcript_status, m.media_saved,
           m.meta->>'media_filename' AS media_filename, m.meta->'send_error' AS send_error, row_number() OVER (ORDER BY m.date DESC, m.id DESC) AS place
      FROM public.chat_messages m
     WHERE m.chat_wid = wid AND m.device_id = ANY (lines) AND (p_before IS NULL OR (m.date, m.id) < (p_before, coalesce(p_before_id, '')))
     ORDER BY m.date DESC, m.id DESC LIMIT 51) x;
  RETURN jsonb_build_object('access', 'open_reply', 'messages', found_rows, 'has_more', n > 50,
    'stopped_at', (SELECT s.opted_out_at FROM public.app_whatsapp_opt_outs s WHERE s.chat_wid = wid),
    'last_in_at', (SELECT max(m.date) FROM public.chat_messages m WHERE m.chat_wid = wid AND m.device_id = substr(o.company_number, 6) AND m.flow = 'in'),
    'until', CASE WHEN o.status IN ('open', 'late_open') THEN NULL ELSE o.responded_at + interval '30 minutes' END);
END $$;

-- May this person open this picture, voice note or document? Only one that came in a conversation whose reply they hold.
CREATE OR REPLACE FUNCTION public.app_open_reply_file(p_file text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  -- From the replies they hold to the messages, so it never searches all messages.
  SELECT jsonb_build_object('device_id', m.device_id, 'media_mime', m.media_mime)
    FROM (SELECT DISTINCT w.conversation_record_id AS chat FROM app_private.open_replies_held() h CROSS JOIN LATERAL unnest(h.source_ids) s(id)
            JOIN public.app_contacts k ON k.id = s.id AND k.source_table = 'chat_messages' JOIN public.chat_messages w ON w.id = k.source_id
           WHERE h.company_number LIKE 'waha:%') c
    JOIN public.chat_messages m ON m.conversation_record_id = c.chat AND m.media_file_id = p_file
   WHERE m.device_id = ANY ((SELECT app_private.open_reply_lines())::text[]) LIMIT 1
$$;

REVOKE ALL ON FUNCTION public.app_open_reply_access(uuid, boolean), public.app_open_reply_messages(uuid, timestamptz, text), public.app_open_reply_file(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_open_reply_access(uuid, boolean), public.app_open_reply_messages(uuid, timestamptz, text), public.app_open_reply_file(text) TO authenticated;

-- A known customer of a line whose owner is on leave (20261214130000 left the reply with them, because nobody else could
-- open the conversation): the cover, or without one the person on duty, gets the reply.
CREATE OR REPLACE FUNCTION app_private.line_reply_holder(p_session text, p_client uuid, p_at timestamptz) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT CASE WHEN l.session_name IS NULL THEN NULL
              WHEN app_private.line_available(app_private.line_call_holder(p_client), p_at) THEN app_private.line_call_holder(p_client)
              WHEN app_private.line_customer_owner(p_session) IS NULL THEN NULL
              ELSE coalesce(app_private.line_stand_in(app_private.line_customer_owner(p_session), p_at),
                (SELECT r.assigned_user_id FROM app_private.response_route(app_private.workspace_of_kind('sales'), p_client, p_at) r WHERE app_private.line_available(r.assigned_user_id, p_at)),
                app_private.line_customer_owner(p_session)) END
    FROM (SELECT 1) one LEFT JOIN public.app_whatsapp_connections l ON l.session_name = p_session AND l.owner_user_id IS NOT NULL
$$;
COMMIT;

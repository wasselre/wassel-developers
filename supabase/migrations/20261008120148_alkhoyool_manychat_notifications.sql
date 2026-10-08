-- Independent unified-number notification state. Historical imports stay silent.
-- No native chat/records writes, worker activation or customer sends.
CREATE TABLE public.alkhoyool_manychat_notification_settings (
 account_id text PRIMARY KEY CHECK(account_id='1569714'),
 starts_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 device_push_enabled boolean NOT NULL DEFAULT false,
 inbox_user_id uuid REFERENCES public.users(id)
);
INSERT INTO public.alkhoyool_manychat_notification_settings(account_id) VALUES('1569714');
CREATE TABLE public.alkhoyool_manychat_notification_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 account_id text NOT NULL CHECK(account_id='1569714'), contact_id text NOT NULL,
 source_event_id text NOT NULL, source_key text NOT NULL, recipient_id uuid REFERENCES public.users(id),
 occurred_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 preview text NOT NULL, kind text,
 UNIQUE(account_id,contact_id,source_event_id),
 FOREIGN KEY(account_id,contact_id) REFERENCES public.alkhoyool_manychat_contacts(account_id,contact_id) ON DELETE CASCADE
);
CREATE INDEX manychat_notification_contact ON public.alkhoyool_manychat_notification_events(account_id,contact_id,id DESC);
CREATE INDEX manychat_notification_recipient ON public.alkhoyool_manychat_notification_events(recipient_id,id DESC);
CREATE TABLE public.alkhoyool_manychat_reads (
 account_id text NOT NULL CHECK(account_id='1569714'), contact_id text NOT NULL,
 user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
 last_read_event_id bigint NOT NULL DEFAULT 0 CHECK(last_read_event_id>=0),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(account_id,contact_id,user_id),
 FOREIGN KEY(account_id,contact_id) REFERENCES public.alkhoyool_manychat_contacts(account_id,contact_id) ON DELETE CASCADE
);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['alkhoyool_manychat_notification_settings','alkhoyool_manychat_notification_events','alkhoyool_manychat_reads'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated,service_role',t);
 END LOOP;
END $$;

-- The unified inbox retains its existing system-owner access boundary. Route
-- owners without unified-inbox access to the configured authorized inbox user.
CREATE FUNCTION alkhoyool_private.manychat_notification_recipient(p_contact text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT u.id FROM public.users u JOIN public.alk_system_owners o ON o.user_id=u.id
 WHERE u.is_active AND u.auth_uid IS NOT NULL
 ORDER BY CASE
  WHEN u.id::text=(SELECT r.data->>'client_owner' FROM public.alkhoyool_manychat_client_links l
    JOIN public.records r ON r.id=l.client_id WHERE l.account_id='1569714' AND l.contact_id=p_contact) THEN 0
  WHEN u.id=(SELECT s.inbox_user_id FROM public.alkhoyool_manychat_notification_settings s WHERE s.account_id='1569714') THEN 1
  ELSE 2 END,u.id LIMIT 1
$$;
CREATE FUNCTION alkhoyool_private.manychat_capture_notification() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE settings public.alkhoyool_manychat_notification_settings; event_id bigint; recipient uuid;
 name text; preview text; language text;
BEGIN
 IF NEW.account_id<>'1569714' OR NEW.channel<>'whatsapp' OR NEW.item_kind<>'message' OR NEW.direction IS DISTINCT FROM 'in'
  OR coalesce(NEW.payload->>'kind','') IN ('reaction','protocol','revoked') THEN RETURN NULL; END IF;
 SELECT * INTO settings FROM public.alkhoyool_manychat_notification_settings WHERE account_id=NEW.account_id;
 IF NOT FOUND OR NEW.occurred_at<settings.starts_at
  OR NEW.occurred_at>clock_timestamp()+interval '5 minutes' THEN RETURN NULL; END IF;
 -- Acquire before allocating an ID. Commit-order cursor paging cannot skip a
 -- slower transaction that allocated an earlier event ID on another contact.
 PERFORM pg_advisory_xact_lock(hashtextextended('alkhoyool-manychat-notifications',0));
 recipient:=alkhoyool_private.manychat_notification_recipient(NEW.contact_id);
 preview:=left(coalesce(nullif(btrim(NEW.text_content),''),CASE NEW.payload->>'kind'
   WHEN 'image' THEN 'صورة' WHEN 'audio' THEN 'رسالة صوتية' WHEN 'voice' THEN 'رسالة صوتية'
   WHEN 'video' THEN 'فيديو' WHEN 'file' THEN 'مرفق' ELSE 'رسالة تفاعلية' END),120);
 INSERT INTO public.alkhoyool_manychat_notification_events(account_id,contact_id,source_event_id,source_key,recipient_id,occurred_at,preview,kind)
 VALUES(NEW.account_id,NEW.contact_id,NEW.source_event_id,NEW.source_key,recipient,NEW.occurred_at,preview,NEW.payload->>'kind')
 ON CONFLICT(account_id,contact_id,source_event_id) DO NOTHING RETURNING id INTO event_id;
 IF event_id IS NULL OR recipient IS NULL OR NEW.occurred_at<clock_timestamp()-interval '15 minutes' OR NOT settings.device_push_enabled
  OR NOT coalesce((SELECT whatsapp_inbound_enabled FROM public.push_builtin_settings WHERE id=1),false) THEN RETURN NULL; END IF;
 SELECT coalesce(nullif(r.data->>'client_name',''),nullif(c.display_name,''),c.phone,c.whatsapp_id,c.contact_id) INTO name
 FROM public.alkhoyool_manychat_contacts c LEFT JOIN public.alkhoyool_manychat_client_links l USING(account_id,contact_id)
 LEFT JOIN public.records r ON r.id=l.client_id WHERE c.account_id=NEW.account_id AND c.contact_id=NEW.contact_id;
 SELECT preferred_language INTO language FROM public.users WHERE id=recipient;
 INSERT INTO public.push_outbox(user_id,kind,title,body,url,tag,dedupe_key)
 VALUES(recipient,'whatsapp_inbound',CASE WHEN language='en' THEN '💬 New WhatsApp message' ELSE '💬 رسالة واتساب جديدة' END,
  name||' — '||preview,'/sales-workspace/whatsapp?source=unified&contact='||NEW.contact_id,
  'manychat-'||NEW.contact_id,'manychat-in:'||NEW.account_id||':'||NEW.contact_id||':'||NEW.source_event_id)
 ON CONFLICT(dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;
 RETURN NULL;
END $$;
CREATE TRIGGER manychat_capture_notification AFTER INSERT ON public.alkhoyool_manychat_items
 FOR EACH ROW EXECUTE FUNCTION alkhoyool_private.manychat_capture_notification();

-- Read only the source keys that the browser has actually loaded. Never mark
-- the current server maximum: a concurrent incoming message must stay unread.
CREATE FUNCTION alkhoyool_private.manychat_mark_read(p_contact text,p_keys text[]) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE uid uuid; seen bigint; unread bigint;
BEGIN
 IF auth.uid() IS NULL OR NOT alkhoyool_private.is_foundation_administrator() THEN RAISE EXCEPTION 'not_authorized'; END IF;
 uid:=alkhoyool_private.app_user_id();
 IF uid IS NULL OR p_contact IS NULL OR p_contact!~'^[0-9]+$' OR p_keys IS NULL OR cardinality(p_keys)>200
  OR EXISTS(SELECT 1 FROM unnest(p_keys) k WHERE k IS NULL OR k!~'^[a-f0-9]{64}$') THEN RAISE EXCEPTION 'invalid_read_state'; END IF;
 PERFORM 1 FROM public.alkhoyool_manychat_contacts WHERE account_id='1569714' AND contact_id=p_contact;
 IF NOT FOUND THEN RAISE EXCEPTION 'contact_unavailable'; END IF;
 SELECT coalesce(max(id),0) INTO seen FROM public.alkhoyool_manychat_notification_events
 WHERE account_id='1569714' AND contact_id=p_contact AND source_key=ANY(p_keys);
 INSERT INTO public.alkhoyool_manychat_reads(account_id,contact_id,user_id,last_read_event_id) VALUES('1569714',p_contact,uid,seen)
 ON CONFLICT(account_id,contact_id,user_id) DO UPDATE SET
  last_read_event_id=greatest(public.alkhoyool_manychat_reads.last_read_event_id,excluded.last_read_event_id),updated_at=clock_timestamp()
 RETURNING last_read_event_id INTO seen;
 SELECT count(*) INTO unread FROM public.alkhoyool_manychat_notification_events WHERE account_id='1569714' AND contact_id=p_contact AND id>seen;
 RETURN jsonb_build_object('contactId',p_contact,'unread_count',unread);
END $$;

-- Add unread counts to the existing filtered, ordered page without changing
-- contact linking, close/reopen semantics or its permission boundary.
ALTER FUNCTION alkhoyool_private.manychat_inbox_list(integer,text,text,text) RENAME TO manychat_inbox_list_without_unread;
CREATE FUNCTION alkhoyool_private.manychat_inbox_list(p_offset integer DEFAULT 0,p_search text DEFAULT '',p_state text DEFAULT 'all',p_kind text DEFAULT 'all') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE page jsonb; uid uuid; result jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT alkhoyool_private.is_foundation_administrator() THEN RAISE EXCEPTION 'not_authorized'; END IF;
 uid:=alkhoyool_private.app_user_id();
 page:=alkhoyool_private.manychat_inbox_list_without_unread(p_offset,p_search,p_state,p_kind);
 SELECT coalesce(jsonb_agg(c.value||jsonb_build_object('unread_count',(
  SELECT count(*) FROM public.alkhoyool_manychat_notification_events e WHERE e.account_id='1569714' AND e.contact_id=c.value->>'contact_id'
   AND e.id>coalesce((SELECT rd.last_read_event_id FROM public.alkhoyool_manychat_reads rd
    WHERE rd.account_id=e.account_id AND rd.contact_id=e.contact_id AND rd.user_id=uid),0))) ORDER BY c.ordinality),'[]'::jsonb)
 INTO result FROM jsonb_array_elements(page) WITH ORDINALITY c;
 RETURN result;
END $$;

CREATE FUNCTION alkhoyool_private.manychat_notifications(p_cursor text DEFAULT NULL,p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE uid uuid; cursor_id bigint; next_cursor bigint; events jsonb; waiting jsonb; total bigint; push_enabled boolean;
BEGIN
 IF auth.uid() IS NULL OR NOT alkhoyool_private.is_foundation_administrator() THEN RAISE EXCEPTION 'not_authorized'; END IF;
 uid:=alkhoyool_private.app_user_id();
 IF uid IS NULL OR p_offset IS NULL OR p_offset<0 OR p_offset>100000
  OR (p_cursor IS NOT NULL AND (p_cursor!~'^[0-9]{1,19}$' OR p_cursor::numeric>9223372036854775807)) THEN RAISE EXCEPTION 'invalid_notification_cursor'; END IF;
 IF p_cursor IS NULL THEN
  SELECT coalesce(max(id),0) INTO next_cursor FROM public.alkhoyool_manychat_notification_events;
  events:='[]'::jsonb;
 ELSE
  cursor_id:=p_cursor::bigint;
  WITH scanned AS (SELECT * FROM public.alkhoyool_manychat_notification_events WHERE id>cursor_id ORDER BY id LIMIT 200)
  SELECT coalesce(max(e.id),cursor_id),coalesce(jsonb_agg(jsonb_build_object('id',e.id::text,'contact_id',e.contact_id,
   'name',coalesce(nullif(r.data->>'client_name',''),nullif(c.display_name,''),c.phone,c.whatsapp_id,c.contact_id),
   'preview',e.preview,'occurred_at',e.occurred_at) ORDER BY e.id)
   FILTER(WHERE e.recipient_id=uid AND e.id>coalesce(rd.last_read_event_id,0) AND e.occurred_at>=clock_timestamp()-interval '15 minutes'),'[]'::jsonb)
  INTO next_cursor,events FROM scanned e JOIN public.alkhoyool_manychat_contacts c USING(account_id,contact_id)
  LEFT JOIN public.alkhoyool_manychat_client_links l USING(account_id,contact_id) LEFT JOIN public.records r ON r.id=l.client_id
  LEFT JOIN public.alkhoyool_manychat_reads rd ON rd.account_id=e.account_id AND rd.contact_id=e.contact_id AND rd.user_id=uid;
 END IF;
 WITH pending AS (
  SELECT e.contact_id,count(*) unread_count,max(e.occurred_at) occurred_at
  FROM public.alkhoyool_manychat_notification_events e LEFT JOIN public.alkhoyool_manychat_reads rd
   ON rd.account_id=e.account_id AND rd.contact_id=e.contact_id AND rd.user_id=uid
  WHERE e.recipient_id=uid AND e.id>coalesce(rd.last_read_event_id,0) GROUP BY e.contact_id
 ), waiting_rows AS (
  SELECT p.*,coalesce(nullif(r.data->>'client_name',''),nullif(c.display_name,''),c.phone,c.whatsapp_id,c.contact_id) name,
   message.text_content preview,message.payload->>'kind' kind
  FROM pending p JOIN public.alkhoyool_manychat_contacts c ON c.account_id='1569714' AND c.contact_id=p.contact_id
  LEFT JOIN public.alkhoyool_manychat_client_links l ON l.account_id=c.account_id AND l.contact_id=c.contact_id LEFT JOIN public.records r ON r.id=l.client_id
  LEFT JOIN LATERAL (SELECT direction,text_content,payload FROM public.alkhoyool_manychat_items i WHERE i.account_id=c.account_id
   AND i.contact_id=c.contact_id AND i.channel='whatsapp' AND i.item_kind='message' ORDER BY sort_id DESC,part_index DESC,source_key DESC LIMIT 1) message ON true
  WHERE message.direction='in'
 ) SELECT (SELECT count(*) FROM waiting_rows),coalesce((SELECT jsonb_agg(to_jsonb(page) ORDER BY page.occurred_at DESC,page.contact_id)
  FROM (SELECT * FROM waiting_rows ORDER BY occurred_at DESC,contact_id OFFSET p_offset LIMIT 60) page),'[]'::jsonb) INTO total,waiting;
 SELECT s.device_push_enabled AND coalesce(b.whatsapp_inbound_enabled,false) INTO push_enabled
 FROM public.alkhoyool_manychat_notification_settings s LEFT JOIN public.push_builtin_settings b ON b.id=1 WHERE s.account_id='1569714';
 RETURN jsonb_build_object('cursor',next_cursor::text,'events',events,'count',total,'rows',waiting,'device_push_enabled',coalesce(push_enabled,false));
END $$;

CREATE FUNCTION public.alkhoyool_manychat_mark_read(p_contact text,p_keys text[]) RETURNS jsonb
 LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT alkhoyool_private.manychat_mark_read(p_contact,p_keys) $$;
CREATE FUNCTION public.alkhoyool_manychat_notifications(p_cursor text DEFAULT NULL,p_offset integer DEFAULT 0) RETURNS jsonb
 LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT alkhoyool_private.manychat_notifications(p_cursor,p_offset) $$;
REVOKE ALL ON FUNCTION alkhoyool_private.manychat_notification_recipient(text),alkhoyool_private.manychat_capture_notification()
 FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION alkhoyool_private.manychat_mark_read(text,text[]),alkhoyool_private.manychat_inbox_list(integer,text,text,text),
 alkhoyool_private.manychat_notifications(text,integer),public.alkhoyool_manychat_mark_read(text,text[]),public.alkhoyool_manychat_notifications(text,integer)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION alkhoyool_private.manychat_mark_read(text,text[]),alkhoyool_private.manychat_inbox_list(integer,text,text,text),
 alkhoyool_private.manychat_notifications(text,integer),public.alkhoyool_manychat_mark_read(text,text[]),public.alkhoyool_manychat_notifications(text,integer) TO authenticated;

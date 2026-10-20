-- Calls and chat messages: a member's history read works out the person's scope once
-- per statement, not once per client or chat (the follow-up 20261019130454 left for
-- call_logs and chat_messages; that migration did the same for records).
--
-- alk_sales_call_history (call_logs) admits a call when a clients record has the same
-- canonical phone and sales_record_access(model_id, id, data) admits that client;
-- alk_sales_chat_history (chat_messages) admits a message when a chats record has its
-- wid and sales_record_access admits that chat. Each call re-derived facts about the
-- person only (is_foundation_administrator(), sales_member(), can() for the key,
-- sales_actor(), team_user_ids()) at about 4 ms a record, and PostgreSQL usually runs
-- the EXISTS as one hashed set over every client the caller can read. So one page of a
-- client's calls cost a member who reads all 11.6k clients about 50 s and a rep held to
-- their own clients about 3 s; chats 0.2-1.2 s. Client call history
-- (call_logs?contact_phone=in.(...)) ended at the 8 s statement timeout: 35 HTTP 500
-- between 13 and 18 October (38 statement timeouts naming call_logs).
--
-- What changes (visibility identical; proved on production before applying, for every
-- user, an unapproved account and anon, in rolled-back transactions):
-- 1. alk_sales_call_history: sales_record_access() on the matching client becomes the
--    same decision written over the helpers of 20261019130454, each evaluated once per
--    statement (an initplan or one hashed set): an administrator, or a Sales member whose
--    clients.view scope is every client or holds this one (sales_scope_client_ids).
-- 2. alk_sales_chat_history: likewise for the matching chat: an administrator, or a Sales
--    member, the chat has a client_link and conversations.view admits that client. The
--    ::uuid cast of client_link runs wherever sales_record_access ran it (every
--    non-administrator member, whatever the scope), so a malformed link still fails the
--    read instead of hiding the chat.
-- Unchanged: the matching (same canonical phone, same wid), the records and models row
-- security inside the EXISTS, each policy's name, command, roles and permissiveness, the
-- other policies on both tables (no write policy changes), and sales_record_access /
-- sales_client_scope themselves, which the RPCs still use.
--
-- Guarded: the migration fails unless both policies, the other policies on both tables
-- and the four helpers the rewrite stands on are exactly the ones this was proved
-- against (md5 of pg_get_expr / prosrc).

SET LOCAL lock_timeout = '5s';

-- Proved against exactly these definitions; anything else stops the migration.
DO $guard$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policy
                  WHERE polrelid = 'public.call_logs'::regclass AND polname = 'alk_sales_call_history'
                    AND md5(pg_get_expr(polqual, polrelid)) = 'd7de3719a09fe91b9cc9f0e9577fff5a') THEN
    RAISE EXCEPTION 'alk_sales_call_history is not the version this change was proved against';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policy
                  WHERE polrelid = 'public.chat_messages'::regclass AND polname = 'alk_sales_chat_history'
                    AND md5(pg_get_expr(polqual, polrelid)) = 'b14a07fd7d259b18d0f06bf160cc0027') THEN
    RAISE EXCEPTION 'alk_sales_chat_history is not the version this change was proved against';
  END IF;
  IF (SELECT md5(string_agg(p.polname::text || ':' || p.polcmd::text || ':' || p.polpermissive::text || ':' || p.polroles::regrole[]::text || ':'
                 || coalesce(pg_get_expr(p.polqual, p.polrelid), '') || ':' || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), ''), '|' ORDER BY p.polname))
        FROM pg_policy p WHERE p.polrelid = 'public.call_logs'::regclass AND p.polname <> 'alk_sales_call_history')
     IS DISTINCT FROM '0a1308c0a7bbcad06b7106722371adfc' THEN
    RAISE EXCEPTION 'the other call_logs policies are not the set this change was proved against';
  END IF;
  IF (SELECT md5(string_agg(p.polname::text || ':' || p.polcmd::text || ':' || p.polpermissive::text || ':' || p.polroles::regrole[]::text || ':'
                 || coalesce(pg_get_expr(p.polqual, p.polrelid), '') || ':' || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), ''), '|' ORDER BY p.polname))
        FROM pg_policy p WHERE p.polrelid = 'public.chat_messages'::regclass AND p.polname <> 'alk_sales_chat_history')
     IS DISTINCT FROM 'b5dfbb3a53c7fab01d025d6b4977a4ba' THEN
    RAISE EXCEPTION 'the other chat_messages policies are not the set this change was proved against';
  END IF;
  IF (SELECT md5(string_agg(p.prosrc, '|' ORDER BY p.proname)) FROM pg_proc p
       WHERE p.oid IN ('alkhoyool_private.sales_record_access(uuid,uuid,jsonb)'::regprocedure, 'alkhoyool_private.sales_client_scope(uuid,text)'::regprocedure,
                       'alkhoyool_private.sales_scope_all(text)'::regprocedure, 'alkhoyool_private.sales_scope_client_ids(text)'::regprocedure))
     IS DISTINCT FROM '84f32c1b8284366c2a42538a2b8ad45c' THEN
    RAISE EXCEPTION 'sales_record_access, sales_client_scope or the scope helpers are not the versions this change was proved against';
  END IF;
END
$guard$;

ALTER POLICY alk_sales_call_history ON public.call_logs USING (
  EXISTS (
    SELECT 1 FROM public.records c JOIN public.models m ON m.id = c.model_id
     WHERE m.name = 'clients'
       AND public.ksa_phone_canon(c.data ->> 'phone_number') = public.ksa_phone_canon(call_logs.contact_phone)
       -- sales_record_access(c.model_id, c.id, c.data) for a client, the person's part once per statement:
       -- administrator -> true; not a Sales member -> false; else sales_client_scope(c.id, 'clients.view').
       AND ((SELECT alkhoyool_private.is_foundation_administrator())
         OR ((SELECT alkhoyool_private.sales_member())
           AND ((SELECT alkhoyool_private.sales_scope_all('clients.view'))
             OR c.id::text IN (SELECT alkhoyool_private.sales_scope_client_ids('clients.view')))))
  )
);

ALTER POLICY alk_sales_chat_history ON public.chat_messages USING (
  EXISTS (
    SELECT 1 FROM public.records c JOIN public.models m ON m.id = c.model_id
     WHERE m.name = 'chats'
       AND (c.data ->> 'wid') = chat_messages.chat_wid
       -- sales_record_access(c.model_id, c.id, c.data) for a chat: administrator -> true; not a Sales
       -- member -> false; no client_link -> false; else sales_client_scope(client_link::uuid,
       -- 'conversations.view'), the cast first.
       AND ((SELECT alkhoyool_private.is_foundation_administrator())
         OR ((SELECT alkhoyool_private.sales_member())
           AND alkhoyool_private.sales_id(c.data -> 'client_link') IS NOT NULL
           AND CASE WHEN (SELECT alkhoyool_private.sales_scope_all('conversations.view'))
                 THEN alkhoyool_private.sales_id(c.data -> 'client_link')::uuid IS NOT NULL
                 ELSE coalesce(alkhoyool_private.sales_id(c.data -> 'client_link')::uuid::text
                        IN (SELECT alkhoyool_private.sales_scope_client_ids('conversations.view')), false)
               END))
  )
);

-- The rewrite landed and the per-record call is gone.
DO $assert$
DECLARE r record; n int := 0;
BEGIN
  FOR r IN SELECT p.polname, p.polcmd, p.polpermissive, p.polroles::regrole[]::text[] AS roles, pg_get_expr(p.polqual, p.polrelid) AS qual,
                  p.polwithcheck IS NULL AS no_check
             FROM pg_policy p
            WHERE (p.polrelid = 'public.call_logs'::regclass AND p.polname = 'alk_sales_call_history')
               OR (p.polrelid = 'public.chat_messages'::regclass AND p.polname = 'alk_sales_chat_history') LOOP
    n := n + 1;
    IF r.polcmd <> 'r' OR NOT r.polpermissive OR r.roles <> ARRAY['authenticated'] OR NOT r.no_check
       OR position('sales_record_access' IN r.qual) > 0 OR position('sales_scope_client_ids' IN r.qual) = 0 THEN
      RAISE EXCEPTION '% unexpected after rewrite: cmd=% permissive=% roles=%', r.polname, r.polcmd, r.polpermissive, r.roles;
    END IF;
  END LOOP;
  IF n <> 2 THEN RAISE EXCEPTION 'expected both history policies, found %', n; END IF;
END
$assert$;

-- Read checks and rejected enqueue attempts only. No customer send or fixture.
BEGIN;
DO $checks$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['alkhoyool_manychat_reply_settings','alkhoyool_manychat_reply_outbox','alkhoyool_manychat_browser_lease'] LOOP
    IF NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname=t AND c.relrowsecurity) THEN RAISE EXCEPTION 'reply_rls_missing: %',t; END IF;
    IF has_table_privilege('anon','public.'||t,'SELECT,INSERT,UPDATE,DELETE') THEN RAISE EXCEPTION 'anonymous_reply_access: %',t; END IF;
    IF has_table_privilege('authenticated','public.'||t,'INSERT,UPDATE,DELETE') THEN RAISE EXCEPTION 'direct_browser_reply_write: %',t; END IF;
  END LOOP;
  IF has_table_privilege('service_role','public.alkhoyool_manychat_reply_outbox','INSERT,UPDATE,DELETE') THEN RAISE EXCEPTION 'direct_service_outbox_write'; END IF;
  IF has_function_privilege('anon','public.alkhoyool_manychat_reply_enqueue(uuid,text,text)','EXECUTE') THEN RAISE EXCEPTION 'anonymous_enqueue'; END IF;
  IF has_function_privilege('authenticated','public.alkhoyool_manychat_browser_lease(uuid,text)','EXECUTE') THEN RAISE EXCEPTION 'browser_lease_access'; END IF;
  IF EXISTS(SELECT 1 FROM public.alkhoyool_manychat_reply_settings WHERE requests_enabled OR worker_enabled OR worker_heartbeat_at IS NOT NULL) THEN RAISE EXCEPTION 'sender_activated'; END IF;
  IF EXISTS(SELECT 1 FROM public.alkhoyool_manychat_browser_lease WHERE owner_token IS NOT NULL) THEN RAISE EXCEPTION 'source_lease_in_use'; END IF;
END $checks$;
SELECT set_config('request.jwt.claim.sub',(SELECT id::text FROM auth.users WHERE lower(email)='r.abanumay@wassel.re' LIMIT 1),true);
SET LOCAL ROLE authenticated;
DO $administrator$
DECLARE context jsonb;
BEGIN
  context:=public.alkhoyool_manychat_reply_context('1838737989');
  IF context->>'accountId'<>'1569714' OR (context->>'enabled')::boolean OR (context->>'workerReady')::boolean THEN RAISE EXCEPTION 'invalid_disabled_reply_context'; END IF;
  BEGIN
    PERFORM public.alkhoyool_manychat_reply_enqueue(gen_random_uuid(),'1838737989','Release guard check; must never enqueue.');
    RAISE EXCEPTION 'disabled_enqueue_accepted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM<>'capability_disabled' THEN RAISE; END IF;
  END;
END $administrator$;
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000002',true);
DO $other_user$
BEGIN
  BEGIN
    PERFORM public.alkhoyool_manychat_reply_context('1838737989');
    RAISE EXCEPTION 'other_user_context_accepted';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'not_authorized' THEN RAISE; END IF; END;
  IF (SELECT count(*) FROM public.alkhoyool_manychat_reply_outbox)<>0 THEN RAISE EXCEPTION 'other_user_outbox_visible'; END IF;
END $other_user$;
RESET ROLE;
SELECT 'PASS disabled reply release and live permission boundaries' AS verification,
  (SELECT count(*) FROM public.alkhoyool_manychat_reply_outbox) AS reply_requests,
  (SELECT count(*) FROM public.alkhoyool_manychat_contacts) AS preserved_contacts,
  (SELECT count(*) FROM public.alkhoyool_manychat_items) AS preserved_history;
ROLLBACK;

DO $check$
DECLARE implementation regprocedure; cache regclass;
BEGIN
  IF to_regprocedure('public.alkhoyool_manychat_inbox_link(text,uuid,uuid)') IS NOT NULL THEN RAISE EXCEPTION 'Manual linking exposed'; END IF;
  IF has_table_privilege('service_role','public.alkhoyool_manychat_client_links','INSERT,UPDATE,DELETE') THEN RAISE EXCEPTION 'Direct mapping writes allowed'; END IF;
  FOREACH implementation IN ARRAY ARRAY['public.alkhoyool_manychat_inbox_context(text)'::regprocedure,'public.alkhoyool_manychat_inbox_state(text,text,bigint)'::regprocedure,'public.alkhoyool_manychat_inbox_list(integer,text,text,text)'::regprocedure] LOOP
    IF NOT has_function_privilege('authenticated',implementation,'EXECUTE') OR has_function_privilege('anon',implementation,'EXECUTE') OR has_function_privilege('service_role',implementation,'EXECUTE') THEN RAISE EXCEPTION 'Inbox caller boundary changed'; END IF;
  END LOOP;
  FOREACH cache IN ARRAY ARRAY['alkhoyool_private.manychat_client_phones'::regclass,'alkhoyool_private.manychat_contact_phones'::regclass] LOOP
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid=cache) OR has_table_privilege('authenticated',cache,'SELECT,INSERT,UPDATE,DELETE') OR has_table_privilege('anon',cache,'SELECT,INSERT,UPDATE,DELETE') OR has_table_privilege('service_role',cache,'SELECT,INSERT,UPDATE,DELETE') THEN RAISE EXCEPTION 'Private cache exposed'; END IF;
  END LOOP;
  FOREACH implementation IN ARRAY ARRAY['alkhoyool_private.manychat_auto_sync(text)'::regprocedure,'alkhoyool_private.manychat_auto_record()'::regprocedure,'alkhoyool_private.manychat_auto_contact()'::regprocedure,'alkhoyool_private.manychat_auto_delete_lock()'::regprocedure] LOOP
    IF has_function_privilege('authenticated',implementation,'EXECUTE') OR has_function_privilege('anon',implementation,'EXECUTE') OR has_function_privilege('service_role',implementation,'EXECUTE') THEN RAISE EXCEPTION 'Internal matching helper exposed'; END IF;
    IF NOT (SELECT prosecdef AND proconfig @> ARRAY['search_path=""'] FROM pg_proc WHERE oid=implementation) THEN RAISE EXCEPTION 'Unsafe matching helper'; END IF;
  END LOOP;
  IF has_table_privilege('authenticated','public.alkhoyool_manychat_inbox','INSERT,UPDATE,DELETE') OR has_table_privilege('anon','public.alkhoyool_manychat_inbox','SELECT') OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.alkhoyool_manychat_inbox'::regclass) THEN RAISE EXCEPTION 'Inbox storage permissions changed'; END IF;
  IF EXISTS (
    WITH expected AS (SELECT r.id,alkhoyool_private.manychat_client_phone(r.data->>'phone_number') phone FROM public.records r JOIN public.models m ON m.id=r.model_id WHERE m.name='clients'), actual AS (SELECT client_id id,phone FROM alkhoyool_private.manychat_client_phones)
    (SELECT * FROM expected WHERE phone IS NOT NULL EXCEPT SELECT * FROM actual) UNION ALL (SELECT * FROM actual EXCEPT SELECT * FROM expected WHERE phone IS NOT NULL)
  ) THEN RAISE EXCEPTION 'Client phone cache drift'; END IF;
  IF EXISTS (
    WITH expected AS (SELECT DISTINCT c.account_id,c.contact_id,alkhoyool_private.manychat_client_phone(p.phone) phone FROM public.alkhoyool_manychat_contacts c CROSS JOIN LATERAL(VALUES(c.phone),(c.whatsapp_id)) p(phone) WHERE c.account_id='1569714'), actual AS (SELECT * FROM alkhoyool_private.manychat_contact_phones)
    (SELECT * FROM expected WHERE phone IS NOT NULL EXCEPT SELECT * FROM actual) UNION ALL (SELECT * FROM actual EXCEPT SELECT * FROM expected WHERE phone IS NOT NULL)
  ) THEN RAISE EXCEPTION 'Contact phone cache drift'; END IF;
  IF EXISTS (
    WITH expected AS (SELECT c.account_id,c.contact_id,min(r.client_id::text)::uuid client_id,min(c.phone) matched_phone FROM alkhoyool_private.manychat_contact_phones c JOIN alkhoyool_private.manychat_client_phones r ON r.phone=c.phone GROUP BY c.account_id,c.contact_id HAVING count(DISTINCT r.client_id)=1), actual AS (SELECT account_id,contact_id,client_id,matched_phone FROM public.alkhoyool_manychat_client_links)
    (SELECT * FROM expected EXCEPT SELECT * FROM actual) UNION ALL (SELECT * FROM actual EXCEPT SELECT * FROM expected)
  ) THEN RAISE EXCEPTION 'Automatic mapping drift'; END IF;
  IF EXISTS(SELECT 1 FROM public.alkhoyool_manychat_client_links WHERE match_method<>'exact_normalized_phone') THEN RAISE EXCEPTION 'Non-automatic mapping'; END IF;
END $check$;

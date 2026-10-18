-- Salespeople can read a client's options (client_property_options) whenever
-- they can see that client (18 October 2026: Ahmed's «المشاريع» filter on My
-- Clients listed no projects). The Sales read rule covered a client's
-- appointments, visits, offers and reservations but not its options, so for
-- anyone who is not a foundation administrator the options never loaded: the
-- projects and units filters, a client's Options tab and the board's project
-- grouping were empty.
--
-- Options now join the 'client_id' group: readable when the option's client
-- is (clients.view scope), exactly like appointments and visits. Writes are
-- unchanged (records_insert / records_update / records_delete).
-- Both functions are replaced with their live bodies plus that one model;
-- CREATE OR REPLACE keeps their grants.
BEGIN;

CREATE OR REPLACE FUNCTION alkhoyool_private.sales_model_ids(p_group text)
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  SELECT coalesce(array_agg(m.id), '{}') FROM public.models m WHERE m.name = ANY (CASE p_group
    WHEN 'open' THEN ARRAY['clients','our_projects','all_projects','project_details','units','regions','cities','districts','countries']
    WHEN 'followups' THEN ARRAY['followups']
    WHEN 'client_id' THEN ARRAY['appointments','visits','offer_prices','reservations','financing','ownership_transfer','client_property_options']
    WHEN 'client_link' THEN ARRAY['phone_calls','chats']
    ELSE ARRAY[]::text[] END)
$function$;

CREATE OR REPLACE FUNCTION alkhoyool_private.sales_record_access(p_model uuid, p_id uuid, p_data jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'alkhoyool_private', 'pg_temp'
AS $function$
DECLARE n text; cid text; rep text;
BEGIN
 SELECT name INTO n FROM models WHERE id=p_model;
 IF n NOT IN ('clients','followups','appointments','visits','offer_prices','reservations','financing','ownership_transfer','client_property_options','phone_calls','chats','our_projects','all_projects','project_details','units','regions','cities','districts','countries') THEN RETURN false; END IF;
 IF alkhoyool_private.is_foundation_administrator() THEN RETURN true; END IF;
 IF NOT alkhoyool_private.sales_member() THEN RETURN false; END IF;
 IF n IN ('our_projects','all_projects','project_details','units','regions','cities','districts','countries') THEN RETURN true; END IF;
 IF n='clients' THEN RETURN alkhoyool_private.sales_client_scope(p_id,'clients.view'); END IF;
 IF n='followups' THEN
   rep:=nullif(alkhoyool_private.sales_id(p_data->'sales_rep'),'');
   -- Unassigned work is visible to whoever can assign it.
   IF rep IS NULL THEN RETURN alkhoyool_private.has('sales','followups.assign'); END IF;
   RETURN alkhoyool_private.sees('sales','followups.view',rep::uuid);
 END IF;
 cid:=alkhoyool_private.sales_id(CASE WHEN n IN ('phone_calls','chats') THEN p_data->'client_link' ELSE p_data->'client_id' END);
 IF cid IS NULL THEN RETURN false; END IF;
 RETURN alkhoyool_private.sales_client_scope(cid::uuid, CASE WHEN n IN ('phone_calls','chats') THEN 'conversations.view' ELSE 'clients.view' END);
END $function$;

COMMIT;

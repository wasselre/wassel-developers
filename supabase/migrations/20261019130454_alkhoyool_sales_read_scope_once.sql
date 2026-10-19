-- Sales reps held to their own scope: the person's scope is worked out once per
-- statement, not once per record (19 October 2026: a field rep's iPhone could not
-- load the app; 109 HTTP 500 on records_boot / unified_records, 10:15-10:26 UTC).
--
-- alk_sales_read admitted a member without "all" scope through
-- sales_record_access(model_id, id, data) on every record, visible or not. Each
-- call re-derived facts about the person only — sales_member(), can() for the
-- key, sales_actor(), team_user_ids() — at about 5.7 ms a record (nested SQL
-- helpers are planned again on every call). Over ~29.7k records that is ~170 s
-- of database time for one login read or one record-cache digest, so every
-- request ended at the 8 s statement timeout (57014 -> HTTP 500).
--
-- What changes (visibility identical; proved on production before applying,
-- for every user, through records, records_boot and unified_records):
-- 1. sales_model_ids() gains two groups, 'reference' (the eight models every
--    member reads) and 'clients'; the four existing groups are unchanged.
-- 2. NEW sales_scope_all(key): is_foundation_administrator() OR can('sales',
--    key) = 'all' — sales_client_scope()'s first test, which admits every client.
-- 3. NEW sales_scope_people(key): the people sees() accepts as owners when the
--    scope is neither 'all' nor 'none' — the caller, or team_user_ids() for
--    'team'; empty for 'all', 'none' or no active user.
-- 4. NEW sales_scope_client_ids(key): the client ids sales_client_scope(client,
--    key) admits when the scope is neither every client nor none — records whose
--    client_owner is one of the caller's people, and the client_id of open or
--    in-progress follow-ups assigned to one of them — compared as text exactly as
--    sales_client_scope() compares them. It always returns one '' too, which no
--    client id equals, so the ::uuid cast of a client_id / client_link still runs
--    on every row it ran on before (and fails where it failed).
-- 5. NEW index alk_records_client_owner on sales_id(data->'client_owner'), so (4)
--    finds owned records without reading the whole table.
-- 6. alk_sales_read: the per-record sales_record_access() arm becomes the same
--    decision written over those helpers, each evaluated once per statement (an
--    initplan or one hashed set); per row only sales_id() and comparisons remain.
--    The all-scope arm, name, command, roles and permissiveness are unchanged.
--
-- sales_record_access() and sales_client_scope() stay exactly as they are: the
-- RPCs (sales_save, call_result_save, ...) and the call_logs / chat_messages
-- policies still use them. No write policy changes (records_insert /
-- records_update / records_delete, alkhoyool_foundation_administrator and
-- alkhoyool_account_boundary are untouched).
--
-- Guarded: the migration fails unless alk_sales_read's USING expression and the
-- other records policies are exactly the ones this was proved against (md5 of
-- pg_get_expr).

SET LOCAL lock_timeout = '5s';

-- Proved against exactly these records policies; anything else stops the migration.
DO $guard$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policy
                  WHERE polrelid = 'public.records'::regclass AND polname = 'alk_sales_read'
                    AND md5(pg_get_expr(polqual, polrelid)) = '59ab3314edf6e8bf18757c0bf3603fdb') THEN
    RAISE EXCEPTION 'alk_sales_read is not the version this change was proved against';
  END IF;
  IF (SELECT md5(string_agg(p.polname::text || ':' || p.polcmd::text || ':' || p.polpermissive::text || ':' || p.polroles::regrole[]::text || ':'
                 || coalesce(pg_get_expr(p.polqual, p.polrelid), '') || ':' || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), ''), '|' ORDER BY p.polname))
        FROM pg_policy p WHERE p.polrelid = 'public.records'::regclass AND p.polname <> 'alk_sales_read')
     IS DISTINCT FROM '9c122ab11919139c70a97bde2f9d3b1c' THEN
    RAISE EXCEPTION 'the other records policies are not the set this change was proved against';
  END IF;
END
$guard$;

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
    WHEN 'reference' THEN ARRAY['our_projects','all_projects','project_details','units','regions','cities','districts','countries']
    WHEN 'clients' THEN ARRAY['clients']
    ELSE ARRAY[]::text[] END)
$function$;

-- sales_client_scope()'s first test: this key admits every client.
CREATE OR REPLACE FUNCTION alkhoyool_private.sales_scope_all(p_key text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'alkhoyool_private', 'pg_temp'
AS $function$
  SELECT alkhoyool_private.is_foundation_administrator() OR alkhoyool_private.can('sales', p_key) = 'all'
$function$;

-- The owners sees('sales', key, owner) accepts when the scope is neither 'all'
-- nor 'none': the caller, or everyone team_user_ids() returns for 'team'.
CREATE OR REPLACE FUNCTION alkhoyool_private.sales_scope_people(p_key text)
 RETURNS uuid[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'alkhoyool_private', 'pg_temp'
AS $function$
DECLARE s text := alkhoyool_private.can('sales', p_key); me uuid := alkhoyool_private.app_user_id();
BEGIN
  IF s IN ('all', 'none') OR me IS NULL THEN RETURN '{}'::uuid[]; END IF;
  IF s = 'team' THEN
    RETURN ARRAY(SELECT x FROM alkhoyool_private.team_user_ids(alkhoyool_private.workspace_of_kind('sales')) x);
  END IF;
  RETURN ARRAY[me];
END
$function$;

-- The client ids sales_client_scope(client, key) admits when the scope is
-- neither every client (sales_scope_all) nor none, as text, plus one ''.
CREATE OR REPLACE FUNCTION alkhoyool_private.sales_scope_client_ids(p_key text)
 RETURNS SETOF text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 ROWS 200
 SET search_path TO 'pg_catalog', 'public', 'alkhoyool_private', 'pg_temp'
AS $function$
DECLARE s text := alkhoyool_private.can('sales', p_key); me text := alkhoyool_private.sales_actor()::text; people text[];
BEGIN
  -- Never empty, so the caller's cast of the row's client reference always runs.
  RETURN NEXT '';
  IF alkhoyool_private.is_foundation_administrator() OR s = 'all' THEN RETURN; END IF;
  IF s = 'none' OR me IS NULL THEN RETURN; END IF;
  people := CASE WHEN s = 'team'
    THEN ARRAY(SELECT x::text FROM alkhoyool_private.team_user_ids(alkhoyool_private.workspace_of_kind('sales')) x)
    ELSE ARRAY[me] END;
  -- "owner = ANY(people)": the record with the client's id has one of them as client_owner.
  RETURN QUERY
    SELECT c.id::text FROM public.records c
     WHERE alkhoyool_private.sales_id(c.data->'client_owner') = ANY (people)
       AND alkhoyool_private.sales_id(c.data->'client_owner') IS NOT NULL;
  -- The EXISTS: an open or in-progress follow-up for the client assigned to one of them.
  RETURN QUERY
    SELECT alkhoyool_private.sales_id(t.data->'client_id') FROM public.records t JOIN public.models m ON m.id = t.model_id
     WHERE m.name = 'followups'
       AND alkhoyool_private.sales_id(t.data->'client_id') IS NOT NULL
       AND alkhoyool_private.sales_id(t.data->'sales_rep') = ANY (people)
       AND coalesce(t.data->>'followup_status', 'open') IN ('open', 'in_progress');
END
$function$;

REVOKE ALL ON FUNCTION alkhoyool_private.sales_scope_all(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION alkhoyool_private.sales_scope_people(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION alkhoyool_private.sales_scope_client_ids(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION alkhoyool_private.sales_scope_all(text) TO authenticated;
GRANT EXECUTE ON FUNCTION alkhoyool_private.sales_scope_people(text) TO authenticated;
GRANT EXECUTE ON FUNCTION alkhoyool_private.sales_scope_client_ids(text) TO authenticated;

CREATE INDEX IF NOT EXISTS alk_records_client_owner ON public.records (alkhoyool_private.sales_id(data -> 'client_owner'))
  WHERE alkhoyool_private.sales_id(data -> 'client_owner') IS NOT NULL;

ALTER POLICY alk_sales_read ON public.records USING (
  (SELECT alkhoyool_private.sales_member())
  AND (
    ((SELECT alkhoyool_private.sales_reads_all())
      AND (model_id = ANY ((SELECT alkhoyool_private.sales_model_ids('open'))::uuid[])
        OR (model_id = ANY ((SELECT alkhoyool_private.sales_model_ids('followups'))::uuid[])
          AND (nullif(alkhoyool_private.sales_id(data->'sales_rep'), '') IS NOT NULL OR (SELECT alkhoyool_private.has('sales', 'followups.assign'))))
        OR (model_id = ANY ((SELECT alkhoyool_private.sales_model_ids('client_id'))::uuid[]) AND alkhoyool_private.sales_id(data->'client_id') IS NOT NULL)
        OR (model_id = ANY ((SELECT alkhoyool_private.sales_model_ids('client_link'))::uuid[]) AND alkhoyool_private.sales_id(data->'client_link') IS NOT NULL)))
    OR (NOT (SELECT alkhoyool_private.sales_reads_all())
      -- sales_record_access(model_id, id, data), the person's part once per statement:
      AND (model_id = ANY ((SELECT alkhoyool_private.sales_model_ids('reference'))::uuid[])
        -- clients: sales_client_scope(id, 'clients.view')
        OR (model_id = ANY ((SELECT alkhoyool_private.sales_model_ids('clients'))::uuid[])
          AND ((SELECT alkhoyool_private.sales_scope_all('clients.view'))
            OR id::text IN (SELECT alkhoyool_private.sales_scope_client_ids('clients.view'))))
        -- follow-ups: unassigned -> has('sales', 'followups.assign'); else sees('sales', 'followups.view', rep::uuid)
        OR (model_id = ANY ((SELECT alkhoyool_private.sales_model_ids('followups'))::uuid[])
          AND CASE
            WHEN nullif(alkhoyool_private.sales_id(data->'sales_rep'), '') IS NULL
              THEN (SELECT alkhoyool_private.has('sales', 'followups.assign'))
            WHEN (SELECT alkhoyool_private.sales_scope_all('followups.view'))
              THEN nullif(alkhoyool_private.sales_id(data->'sales_rep'), '')::uuid IS NOT NULL
            ELSE nullif(alkhoyool_private.sales_id(data->'sales_rep'), '')::uuid = ANY ((SELECT alkhoyool_private.sales_scope_people('followups.view'))::uuid[])
          END)
        -- appointments, visits, ...: sales_client_scope(client_id::uuid, 'clients.view')
        OR (model_id = ANY ((SELECT alkhoyool_private.sales_model_ids('client_id'))::uuid[])
          AND CASE WHEN (SELECT alkhoyool_private.sales_scope_all('clients.view'))
            THEN alkhoyool_private.sales_id(data->'client_id')::uuid IS NOT NULL
            ELSE coalesce(alkhoyool_private.sales_id(data->'client_id')::uuid::text IN (SELECT alkhoyool_private.sales_scope_client_ids('clients.view')), false)
          END)
        -- calls and chats: sales_client_scope(client_link::uuid, 'conversations.view')
        OR (model_id = ANY ((SELECT alkhoyool_private.sales_model_ids('client_link'))::uuid[])
          AND CASE WHEN (SELECT alkhoyool_private.sales_scope_all('conversations.view'))
            THEN alkhoyool_private.sales_id(data->'client_link')::uuid IS NOT NULL
            ELSE coalesce(alkhoyool_private.sales_id(data->'client_link')::uuid::text IN (SELECT alkhoyool_private.sales_scope_client_ids('conversations.view')), false)
          END)))
  )
);

-- The rewrite landed and the per-record call is gone.
DO $assert$
DECLARE r record;
BEGIN
  SELECT p.polcmd, p.polpermissive, p.polroles::regrole[]::text[] AS roles, pg_get_expr(p.polqual, p.polrelid) AS qual,
         p.polwithcheck IS NULL AS no_check
    INTO r FROM pg_policy p WHERE p.polrelid = 'public.records'::regclass AND p.polname = 'alk_sales_read';
  IF r.polcmd <> 'r' OR NOT r.polpermissive OR r.roles <> ARRAY['authenticated'] OR NOT r.no_check
     OR position('sales_record_access' IN r.qual) > 0 OR position('sales_scope_client_ids' IN r.qual) = 0 THEN
    RAISE EXCEPTION 'alk_sales_read unexpected after rewrite: cmd=% permissive=% roles=%', r.polcmd, r.polpermissive, r.roles;
  END IF;
END
$assert$;

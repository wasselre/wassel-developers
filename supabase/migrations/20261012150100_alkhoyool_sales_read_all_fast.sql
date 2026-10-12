-- alk_sales_read evaluated sales_record_access() per row, and each call
-- re-resolves can()/sales_member() (~5 ms a row). A member with "all" scope
-- paid ~80 s of database time per full record load, so 1000-row pages hit the
-- 8 s statement timeout and the app dropped the whole load ("no work").
--
-- sales_reads_all() and the model-id lists run once per statement (initplans).
-- For an all-scope member a row passes on the cheap branch exactly when
-- sales_record_access() would return true; every other row still goes through
-- sales_record_access(), so visibility is unchanged.

CREATE OR REPLACE FUNCTION alkhoyool_private.sales_reads_all() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT alkhoyool_private.sales_member()
    AND alkhoyool_private.can('sales', 'clients.view') = 'all'
    AND alkhoyool_private.can('sales', 'conversations.view') = 'all'
    AND alkhoyool_private.can('sales', 'followups.view') = 'all'
$$;

-- Models sales_record_access() admits outright, follow-ups (assigned ones, or
-- any for a member who can assign), and models admitted through client_id or
-- client_link.
CREATE OR REPLACE FUNCTION alkhoyool_private.sales_model_ids(p_group text) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT coalesce(array_agg(m.id), '{}') FROM public.models m WHERE m.name = ANY (CASE p_group
    WHEN 'open' THEN ARRAY['clients','our_projects','all_projects','project_details','units','regions','cities','districts','countries']
    WHEN 'followups' THEN ARRAY['followups']
    WHEN 'client_id' THEN ARRAY['appointments','visits','offer_prices','reservations','financing','ownership_transfer']
    WHEN 'client_link' THEN ARRAY['phone_calls','chats']
    ELSE ARRAY[]::text[] END)
$$;

REVOKE ALL ON FUNCTION alkhoyool_private.sales_reads_all() FROM PUBLIC;
REVOKE ALL ON FUNCTION alkhoyool_private.sales_model_ids(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION alkhoyool_private.sales_reads_all() TO authenticated;
GRANT EXECUTE ON FUNCTION alkhoyool_private.sales_model_ids(text) TO authenticated;

ALTER POLICY alk_sales_read ON public.records USING (
  (SELECT alkhoyool_private.sales_member())
  AND (
    ((SELECT alkhoyool_private.sales_reads_all())
      AND (model_id = ANY ((SELECT alkhoyool_private.sales_model_ids('open'))::uuid[])
        OR (model_id = ANY ((SELECT alkhoyool_private.sales_model_ids('followups'))::uuid[])
          AND (nullif(alkhoyool_private.sales_id(data->'sales_rep'), '') IS NOT NULL OR (SELECT alkhoyool_private.has('sales', 'followups.assign'))))
        OR (model_id = ANY ((SELECT alkhoyool_private.sales_model_ids('client_id'))::uuid[]) AND alkhoyool_private.sales_id(data->'client_id') IS NOT NULL)
        OR (model_id = ANY ((SELECT alkhoyool_private.sales_model_ids('client_link'))::uuid[]) AND alkhoyool_private.sales_id(data->'client_link') IS NOT NULL)))
    OR alkhoyool_private.sales_record_access(model_id, id, data)
  )
);

-- Archive what the workspace access model retired. Data is kept, not deleted:
-- tables move to the private alkhoyool_archive schema (not exposed through the
-- API) and can be moved back with ALTER TABLE ... SET SCHEMA public.
-- * Profile page switches for workspace-owned pages (copied first, then cleared).
-- * The sales agent/manager column values (copied; the column stays for the
--   legacy settings RPC but grants nothing).
-- * Legacy role tables no longer read: surface_access, mkt_role_grants.
-- * Unused marketing planning tables and the legacy marketing-intelligence
--   (mkt_*) tables, except the six that project/developer record triggers still
--   write: mkt_organizations, mkt_project_organizations, mkt_settings,
--   mkt_collection_jobs, mkt_content_posts, mkt_content_enrichment.
-- Kept on purpose (still read by live code): roles, role_capabilities,
-- mos_manual_tasks, mos_task_series. See docs/workspaces-access.md.
BEGIN;

CREATE SCHEMA IF NOT EXISTS alkhoyool_archive;
REVOKE ALL ON SCHEMA alkhoyool_archive FROM PUBLIC, anon, authenticated;
COMMENT ON SCHEMA alkhoyool_archive IS 'Retired data kept for reference; not exposed to the API. Restore with ALTER TABLE alkhoyool_archive.<t> SET SCHEMA public.';

CREATE TABLE alkhoyool_archive.profile_page_access AS
  SELECT id AS profile_id, page_access, now() AS archived_at FROM public.profiles;
UPDATE public.profiles
   SET page_access = page_access - ARRAY['marketing_management','sales_workspace','sw_work_queue','sw_clients','sw_whatsapp','sw_unanswered',
     'sw_dashboard','sw_overview','my_clients','my_tasks','sales_manager','projects_inventory','pi_portfolio','pi_command_center',
     'pi_market_registry','pi_customer_demand','pi_update_operations','pi_raw_admin']
 WHERE page_access ?| ARRAY['marketing_management','sales_workspace','sw_work_queue','sw_clients','sw_whatsapp','sw_unanswered',
     'sw_dashboard','sw_overview','my_clients','my_tasks','sales_manager','projects_inventory','pi_portfolio','pi_command_center',
     'pi_market_registry','pi_customer_demand','pi_update_operations','pi_raw_admin'];

CREATE TABLE alkhoyool_archive.sales_agent_roles AS
  SELECT user_id, role, now() AS archived_at FROM public.alk_sales_agents;
COMMENT ON COLUMN public.alk_sales_agents.role IS 'Retired: Sales roles live in the Sales workspace. Kept only for the legacy settings RPC; grants nothing.';

-- Legacy planning trigger that releases reservations in archived tables.
DROP TRIGGER IF EXISTS mos_content_release_reservations_tg ON public.mos_content;

DO $move$
DECLARE t text; v record; moved int;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND (
      tablename IN ('surface_access','mkt_role_grants','mos_user_capacity','mos_role_load','mos_role_sla','mos_step_effort','mos_step_rules',
        'mos_posting_targets','mos_month_template','mos_leaves','mos_campaign_plans','mos_publish_batches','mos_content_plan','mos_task_reservations')
      OR (tablename LIKE 'mkt\_%' AND tablename NOT IN ('mkt_organizations','mkt_project_organizations','mkt_settings','mkt_collection_jobs','mkt_content_posts','mkt_content_enrichment')))
  LOOP
    EXECUTE format('ALTER TABLE public.%I SET SCHEMA alkhoyool_archive', t);
  END LOOP;
  -- Views reading archived tables follow them (repeat for views on views).
  LOOP
    moved := 0;
    FOR v IN SELECT DISTINCT c.relname, c.relkind FROM pg_depend d
        JOIN pg_rewrite r ON r.oid = d.objid JOIN pg_class c ON c.oid = r.ev_class JOIN pg_namespace n ON n.oid = c.relnamespace
        JOIN pg_class src ON src.oid = d.refobjid JOIN pg_namespace sn ON sn.oid = src.relnamespace
       WHERE n.nspname = 'public' AND c.relkind IN ('v','m') AND sn.nspname = 'alkhoyool_archive' AND c.oid <> src.oid
    LOOP
      EXECUTE format(CASE WHEN v.relkind = 'm' THEN 'ALTER MATERIALIZED VIEW public.%I SET SCHEMA alkhoyool_archive' ELSE 'ALTER VIEW public.%I SET SCHEMA alkhoyool_archive' END, v.relname);
      moved := moved + 1;
    END LOOP;
    EXIT WHEN moved = 0;
  END LOOP;
END $move$;

REVOKE ALL ON ALL TABLES IN SCHEMA alkhoyool_archive FROM PUBLIC, anon, authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;

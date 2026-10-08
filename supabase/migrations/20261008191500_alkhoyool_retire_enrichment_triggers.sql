-- Finish retiring the legacy marketing-intelligence code that still points at
-- tables archived by 20261008180000 (follows 20261008181500, which removed the
-- social branch from the file-link sources).
-- * Drop the four legacy triggers on kept tables whose functions reach archived
--   tables (directly or through helpers). Both tables are empty here, but any
--   future write would fail.
-- * Move every function that directly names an archived table, plus the two
--   trigger functions that become unused, into alkhoyool_archive. None is
--   executable by signed-in users and no live trigger uses them; moving keeps
--   them restorable with ALTER FUNCTION ... SET SCHEMA public.
BEGIN;
DROP TRIGGER IF EXISTS mkt_content_enrichment_sync_file_links ON public.mkt_content_enrichment;
DROP TRIGGER IF EXISTS mkt_enrichment_emit_facts ON public.mkt_content_enrichment;
DROP TRIGGER IF EXISTS mkt_enrichment_enqueue_social_file ON public.mkt_content_enrichment;
DROP TRIGGER IF EXISTS mkt_content_posts_org_attribute ON public.mkt_content_posts;

DO $move$
DECLARE f record; moved int := 0;
BEGIN
  FOR f IN
    WITH archived AS (SELECT tablename FROM pg_tables WHERE schemaname = 'alkhoyool_archive'
                        AND tablename NOT IN ('profile_page_access','sales_agent_roles','retired_profiles','retired_profile_assignments'))
    SELECT DISTINCT p.oid FROM pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f'
       AND (EXISTS (SELECT 1 FROM archived a WHERE p.prosrc ~ ('\m(public\.)?' || a.tablename || '\M'))
            OR p.proname IN ('tg_mkt_enrichment_enqueue_social_file','mkt_content_org_attribute_trg'))
       AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
       AND NOT EXISTS (SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
                        WHERE t.tgfoid = p.oid AND NOT t.tgisinternal AND c.relnamespace = 'public'::regnamespace)
  LOOP
    EXECUTE format('ALTER FUNCTION %s SET SCHEMA alkhoyool_archive', f.oid::regprocedure);
    moved := moved + 1;
  END LOOP;
  RAISE NOTICE 'Archived % legacy functions', moved;
END $move$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA alkhoyool_archive FROM PUBLIC, anon, authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;

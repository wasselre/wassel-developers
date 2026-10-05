-- Initial foundation access is deliberately limited to approved administrators.
-- Preserve inherited policies for later permission review, outside the client roles.
CREATE OR REPLACE FUNCTION alkhoyool_private.is_foundation_administrator()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO pg_catalog, public, pg_temp
AS $fn$
  SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.auth_uid = auth.uid()
    AND u.is_active AND u.profile_id = 'ed8349bc-e083-46cb-9bcb-34727fb7fb78'::uuid);
$fn$;
REVOKE ALL ON FUNCTION alkhoyool_private.is_foundation_administrator() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION alkhoyool_private.is_foundation_administrator() TO authenticated;
DO $policy$
DECLARE p record; t record;
BEGIN
  FOR p IN SELECT schemaname,tablename,policyname FROM pg_policies
    WHERE (schemaname='public' OR (schemaname='storage' AND tablename='objects'))
      AND policyname <> 'alkhoyool_account_boundary'
  LOOP
    EXECUTE format('ALTER POLICY %I ON %I.%I TO service_role',p.policyname,p.schemaname,p.tablename);
  END LOOP;
  FOR t IN SELECT n.nspname,c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE (n.nspname='public' OR (n.nspname='storage' AND c.relname='objects')) AND c.relkind='r'
  LOOP
    EXECUTE format('CREATE POLICY alkhoyool_foundation_administrator ON %I.%I FOR ALL TO authenticated USING ((SELECT alkhoyool_private.is_foundation_administrator())) WITH CHECK ((SELECT alkhoyool_private.is_foundation_administrator()))',t.nspname,t.relname);
  END LOOP;
END;
$policy$;
UPDATE storage.buckets SET public=false;
-- Keep the mature implementations, with an explicit administrator check at entry.
DO $rpc$
DECLARE p record; d text;
BEGIN
  FOR p IN SELECT proc.oid,proc.proname,pg_get_function_identity_arguments(proc.oid) args
    FROM pg_proc proc JOIN pg_namespace n ON n.oid=proc.pronamespace JOIN pg_language l ON l.oid=proc.prolang
    WHERE n.nspname='public' AND l.lanname='plpgsql'
      AND proc.proname=ANY(ARRAY['record_save','record_delete','record_search','record_conflict_report','tracked_interest_timeline'])
  LOOP
    d := pg_get_functiondef(p.oid);
    IF position('BEGIN' in d)=0 THEN RAISE EXCEPTION 'Missing entrypoint: %',p.proname; END IF;
    d := overlay(d placing E'BEGIN\n  IF NOT alkhoyool_private.is_foundation_administrator() THEN\n    RAISE EXCEPTION ''Approved administrator access required'' USING ERRCODE=''42501'';\n  END IF;\n' from position('BEGIN' in d) for 5);
    EXECUTE d;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC, anon',p.proname,p.args);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO authenticated',p.proname,p.args);
  END LOOP;
END;
$rpc$;
GRANT EXECUTE ON FUNCTION public.wassell_search_norm(text), public.wassell_tags_text(text[]) TO authenticated;
REVOKE ALL ON FUNCTION public.record_save_workflow(uuid,uuid,jsonb,uuid,integer,integer,uuid,uuid) FROM PUBLIC,anon,authenticated;
NOTIFY pgrst, 'reload schema';

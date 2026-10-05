-- Preserve the original conflict-report JSON response through the private boundary.
DROP FUNCTION public.record_conflict_report(uuid);
CREATE FUNCTION public.record_conflict_report(p_record_id uuid)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path TO pg_catalog,alkhoyool_private,pg_temp
AS $fn$ SELECT alkhoyool_private.record_conflict_report(p_record_id); $fn$;
REVOKE ALL ON FUNCTION public.record_conflict_report(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.record_conflict_report(uuid) TO authenticated;
NOTIFY pgrst,'reload schema';

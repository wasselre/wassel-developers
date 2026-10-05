-- The API wrappers run as the caller. Privileged implementations stay outside exposed schemas,
-- and each implementation verifies the approved administrator before doing any work.
ALTER FUNCTION public.record_save(uuid,uuid,jsonb,uuid,integer) SET SCHEMA alkhoyool_private;
ALTER FUNCTION public.record_delete(uuid,uuid) SET SCHEMA alkhoyool_private;
ALTER FUNCTION public.record_conflict_report(uuid) SET SCHEMA alkhoyool_private;
CREATE FUNCTION public.record_save(p_model_id uuid,p_id uuid,p_data jsonb,p_created_by uuid DEFAULT NULL,p_expected_version integer DEFAULT NULL)
RETURNS uuid LANGUAGE sql SECURITY INVOKER SET search_path TO pg_catalog,alkhoyool_private,pg_temp
AS $fn$ SELECT alkhoyool_private.record_save(p_model_id,p_id,p_data,p_created_by,p_expected_version); $fn$;
CREATE FUNCTION public.record_delete(p_model_id uuid,p_id uuid)
RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path TO pg_catalog,alkhoyool_private,pg_temp
AS $fn$ SELECT alkhoyool_private.record_delete(p_model_id,p_id); $fn$;
CREATE FUNCTION public.record_conflict_report(p_record_id uuid)
RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path TO pg_catalog,alkhoyool_private,pg_temp
AS $fn$ SELECT alkhoyool_private.record_conflict_report(p_record_id); $fn$;
REVOKE ALL ON FUNCTION public.record_save(uuid,uuid,jsonb,uuid,integer),public.record_delete(uuid,uuid),public.record_conflict_report(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.record_save(uuid,uuid,jsonb,uuid,integer),public.record_delete(uuid,uuid),public.record_conflict_report(uuid) TO authenticated;
NOTIFY pgrst,'reload schema';

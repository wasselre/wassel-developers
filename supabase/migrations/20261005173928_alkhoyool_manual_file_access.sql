-- Reviewed capability: manual file search, classification, saved views and role
-- display on this project's private storage. External processing remains off.
-- These entrypoints run as the caller, with both the administrator gate and RLS.
DO $review$
DECLARE p record; definition text;
BEGIN
  FOR p IN SELECT oid,proname,pg_get_function_identity_arguments(oid) arguments
    FROM pg_proc WHERE pronamespace='public'::regnamespace
    AND proname IN ('business_files_search','file_document_type_create','file_views_save')
  LOOP
    definition := pg_get_functiondef(p.oid);
    IF p.proname='file_views_save' THEN
      definition := replace(definition,
        'public.wassell_app_user_id((SELECT auth.uid()))',
        '(SELECT u.id FROM public.users u WHERE u.auth_uid = auth.uid())');
    END IF;
    IF position('BEGIN' IN definition)=0 THEN RAISE EXCEPTION 'Missing reviewed entrypoint: %',p.proname; END IF;
    definition := overlay(definition placing E'BEGIN\n  IF NOT alkhoyool_private.is_foundation_administrator() THEN\n    RAISE EXCEPTION ''Approved administrator access required'' USING ERRCODE=''42501'';\n  END IF;\n'
      FROM position('BEGIN' IN definition) FOR 5);
    EXECUTE definition;
    EXECUTE format('ALTER FUNCTION public.%I(%s) SECURITY INVOKER',p.proname,p.arguments);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC,anon',p.proname,p.arguments);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO authenticated',p.proname,p.arguments);
  END LOOP;
END;
$review$;

-- This foundation admits administrators only. They own every visible file and
-- folder; retain the established response contracts without privileged helpers.
CREATE OR REPLACE FUNCTION public.wassell_effective_file_roles(p_file_ids uuid[])
RETURNS TABLE(file_id uuid, role text) LANGUAGE plpgsql STABLE SECURITY INVOKER
SET search_path TO pg_catalog, public, pg_temp AS $fn$
BEGIN
  IF NOT alkhoyool_private.is_foundation_administrator() THEN
    RAISE EXCEPTION 'Approved administrator access required' USING ERRCODE='42501';
  END IF;
  RETURN QUERY SELECT f.id,'owner'::text FROM public.files f WHERE f.id=ANY(p_file_ids);
END;
$fn$;
CREATE OR REPLACE FUNCTION public.wassell_effective_folder_roles(p_folder_ids uuid[])
RETURNS TABLE(folder_id uuid, role text) LANGUAGE plpgsql STABLE SECURITY INVOKER
SET search_path TO pg_catalog, public, pg_temp AS $fn$
BEGIN
  IF NOT alkhoyool_private.is_foundation_administrator() THEN
    RAISE EXCEPTION 'Approved administrator access required' USING ERRCODE='42501';
  END IF;
  RETURN QUERY SELECT f.id,'owner'::text FROM public.folders f WHERE f.id=ANY(p_folder_ids);
END;
$fn$;
REVOKE ALL ON FUNCTION public.wassell_effective_file_roles(uuid[]), public.wassell_effective_folder_roles(uuid[]) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.wassell_effective_file_roles(uuid[]), public.wassell_effective_folder_roles(uuid[]) TO authenticated;

-- Fresh, generic classifications required by the inherited upload contract.
-- These are newly defined Alkhoyool labels, not copied company configuration.
INSERT INTO public.file_document_types(value,label_ar,label_en,applies_to_kinds,default_confidentiality,sort,active)
VALUES ('other','ملف عام','General file','{}','internal',10,true),
       ('gallery_image','صورة','Image',ARRAY['image'],'internal',20,true),
       ('video','فيديو','Video',ARRAY['video'],'internal',30,true)
ON CONFLICT(value) DO NOTHING;

-- A manual upload must not enqueue AI work while integrations are disabled.
ALTER TABLE public.files DISABLE TRIGGER files_enqueue_enrichment;
NOTIFY pgrst,'reload schema';

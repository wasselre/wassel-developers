-- Exercise manual file metadata and library RPCs; all fixtures roll back.
BEGIN;
SET LOCAL request.jwt.claims = '{"sub":"ea99982f-c645-4406-b590-440d2425510d","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $test$
DECLARE file_id uuid := gen_random_uuid();
  actor uuid; result jsonb; saved_view public.file_views;
BEGIN
  SELECT id INTO STRICT actor FROM public.users WHERE auth_uid=auth.uid();
  INSERT INTO public.files(id,uploaded_by_user_id,original_name,mime_type,size_bytes,storage_bucket,storage_path,kind)
    VALUES(file_id,actor,'اختبار مؤقت.txt','text/plain',16,'wassel-files',auth.uid()::text || '/verification.txt','document');
  result := public.business_files_search('اختبار');
  IF (result->>'total')::integer IS DISTINCT FROM 1 OR (result->'rows'->0->>'document_type') IS DISTINCT FROM 'other' THEN
    RAISE EXCEPTION 'File search/default classification failed: %',result;
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.wassell_effective_file_roles(ARRAY[file_id]) r WHERE r.role='owner') THEN
    RAISE EXCEPTION 'Administrator file ownership display failed';
  END IF;
  -- Legacy folders are intentionally frozen in the inherited architecture.
  IF EXISTS(SELECT 1 FROM public.wassell_effective_folder_roles(ARRAY[]::uuid[])) THEN
    RAISE EXCEPTION 'Empty folder selection returned rows';
  END IF;
  PERFORM public.file_document_type_create('تصنيف اختبار مؤقت');
  saved_view := public.file_views_save('Disposable file verification','{}');
  IF saved_view.owner_user_id IS DISTINCT FROM actor THEN RAISE EXCEPTION 'Saved view belongs to the wrong account'; END IF;
  UPDATE public.files SET title='عنوان اختبار معدّل', primary_category='general_file' WHERE id=file_id;
  result := public.business_files_search('معدّل');
  IF (result->>'total')::integer IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'Edited file search failed'; END IF;
END;
$test$;
RESET ROLE;
SET LOCAL request.jwt.claims = '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated","user_metadata":{"is_admin":true}}';
SET LOCAL ROLE authenticated;
DO $test$
BEGIN
  BEGIN PERFORM public.business_files_search(); RAISE EXCEPTION 'Unknown account can search files';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.file_document_type_create('Denied'); RAISE EXCEPTION 'Unknown account can create file classifications';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.file_views_save('Denied'); RAISE EXCEPTION 'Unknown account can save file views';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.wassell_effective_file_roles(ARRAY[]::uuid[]); RAISE EXCEPTION 'Unknown account can read file roles';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.wassell_effective_folder_roles(ARRAY[]::uuid[]); RAISE EXCEPTION 'Unknown account can read folder roles';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$test$;
RESET ROLE;
ROLLBACK;
SELECT 'Manual file metadata, search, classifications, views and ownership passed; unauthorized callers denied; fixtures rolled back' AS verification;

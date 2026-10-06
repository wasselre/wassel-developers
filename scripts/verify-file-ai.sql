-- Run against independent Alkhoyool after the reviewed forward migration.
-- All fixture rows/settings changes are rolled back. No storage/provider calls.
BEGIN;
DO $verify$
DECLARE
  v_user uuid;
  v_auth uuid;
  v_model uuid;
  v_record uuid := gen_random_uuid();
  v_second uuid := gen_random_uuid();
  v_file uuid := gen_random_uuid();
  v_job uuid;
  v_result jsonb;
  v_count integer;
  v_denied boolean;
BEGIN
  SELECT id,auth_uid INTO v_user,v_auth FROM public.users WHERE is_active AND auth_uid IS NOT NULL LIMIT 1;
  IF v_user IS NULL THEN RAISE EXCEPTION 'Approved administrator missing'; END IF;
  PERFORM set_config('request.jwt.claim.sub',v_auth::text,true);
  PERFORM set_config('request.jwt.sub',v_auth::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',v_auth,'role','authenticated')::text,true);
  IF NOT alkhoyool_private.is_foundation_administrator() THEN RAISE EXCEPTION 'Fixture caller is not approved'; END IF;
  SELECT id INTO v_model FROM public.models WHERE name='all_projects';
  INSERT INTO public.records(id,model_id,data,created_by_user_id)
    VALUES(v_record,v_model,jsonb_build_object('project_name','File AI rollback QA '||v_record::text),v_user),
          (v_second,v_model,jsonb_build_object('project_name','File AI rollback QA '||v_second::text),v_user);
  UPDATE public.file_enrichment_settings SET is_enabled=true,auto_link_enabled=true WHERE id;
  INSERT INTO public.files(id,uploaded_by_user_id,original_name,mime_type,size_bytes,storage_path,kind)
    VALUES(v_file,v_user,'file-ai-rollback-fixture.png','image/png',1,v_auth::text||'/'||v_file::text||'.png','image');
  SELECT id INTO v_job FROM public.file_enrichment_jobs WHERE file_id=v_file AND status='queued';
  IF v_job IS NULL THEN RAISE EXCEPTION 'Upload trigger did not enqueue'; END IF;
  -- A synthetic result uses the actual source matcher and actual completion RPC.
  UPDATE public.file_enrichment_jobs SET status='running',started_at=now(),worker_id='rollback-fixture' WHERE id=v_job;
  v_result:=jsonb_build_object('model','rollback-test','description','وصف تجريبي',
    'primary_category','raw_photo','asset_nature','real','subjects',jsonb_build_array('interior'),
    'link_suggestions',public.file_link_suggest(ARRAY['File AI rollback QA '||v_record::text]));
  IF NOT public.file_enrichment_complete(v_job,v_result) THEN RAISE EXCEPTION 'Completion failed'; END IF;
  -- The inherited file-link projection flushes at transaction end.
  EXECUTE 'SET CONSTRAINTS ALL IMMEDIATE';
  IF NOT EXISTS(SELECT 1 FROM public.document_links WHERE file_id=v_file AND record_id=v_record)
     OR NOT EXISTS(SELECT 1 FROM public.file_links WHERE file_id=v_file AND record_id=v_record) THEN
    RAISE EXCEPTION 'Automatic document link or file-link projection failed';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.file_metadata_provenance WHERE file_id=v_file AND field_path='subject:interior' AND state='ai_suggested') THEN
    RAISE EXCEPTION 'Subject provenance missing';
  END IF;
  IF public.file_enrichment_complete(v_job,v_result) THEN RAISE EXCEPTION 'Late completion not ignored'; END IF;
  EXECUTE 'SET LOCAL ROLE authenticated';
  IF public.file_enrichment_peek(ARRAY[v_file])->0->>'status'<>'completed' THEN RAISE EXCEPTION 'Administrator peek failed'; END IF;
  v_count:=public.file_suggestions_approve(v_file);
  IF v_count<1 THEN RAISE EXCEPTION 'Administrator approval failed'; END IF;
  EXECUTE 'RESET ROLE';
  -- Approval protects metadata against a subsequent AI read.
  INSERT INTO public.file_enrichment_jobs(file_id,status,reason) VALUES(v_file,'running','reread-fixture') RETURNING id INTO v_job;
  PERFORM public.file_enrichment_complete(v_job,jsonb_build_object('model','rollback-test','description','Should not overwrite','primary_category','design'));
  IF (SELECT ai_description FROM public.files WHERE id=v_file)<>'وصف تجريبي'
     OR (SELECT primary_category FROM public.files WHERE id=v_file)<>'raw_photo' THEN
    RAISE EXCEPTION 'Human-approved metadata overwritten';
  END IF;
  IF has_function_privilege('anon','public.file_enrichment_complete(uuid,jsonb)','execute')
     OR has_function_privilege('authenticated','public.file_enrichment_claim_next(text)','execute') THEN
    RAISE EXCEPTION 'Worker privileges widened';
  END IF;
  IF EXISTS(SELECT 1 FROM storage.buckets WHERE id IN ('wassel-files','marketing-assets') AND public) THEN
    RAISE EXCEPTION 'File buckets unexpectedly public';
  END IF;
  -- Signed-in callers without the approved administrator identity cannot review.
  PERFORM set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('request.jwt.claim.sub'),'role','authenticated')::text,true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  IF public.file_ai_review_count()<>0 OR public.file_enrichment_peek(ARRAY[v_file])<>'[]'::jsonb
     OR EXISTS(SELECT 1 FROM public.file_ai_review_queue()) THEN
    RAISE EXCEPTION 'Unapproved signed-in caller can read AI review';
  END IF;
  v_denied:=false;
  BEGIN
    PERFORM public.file_suggestions_approve(v_file);
  EXCEPTION WHEN raise_exception THEN v_denied:=true;
  END;
  IF NOT v_denied THEN RAISE EXCEPTION 'Unapproved caller can approve'; END IF;
  v_denied:=false;
  BEGIN
    PERFORM public.file_suggestions_dismiss(v_file);
  EXCEPTION WHEN raise_exception THEN v_denied:=true;
  END;
  IF NOT v_denied THEN RAISE EXCEPTION 'Unapproved caller can dismiss'; END IF;
  EXECUTE 'RESET ROLE';
END
$verify$;
SELECT 'PASS actual foundation upload trigger, matcher, automatic document/file-link projection, subject provenance, authenticated review/approval, preserved human approval and private storage; fixtures rolled back' AS verification;
ROLLBACK;

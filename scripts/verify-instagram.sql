-- Independent foundation fixture. No HTTP or physical storage upload.
-- Every row, queue entry and metadata update is rolled back.
BEGIN;
DO $verify$
DECLARE
  actor uuid; caller uuid; content uuid:=gen_random_uuid(); file uuid:=gen_random_uuid();
  task uuid; asset uuid; publication uuid; account uuid; result jsonb; job jsonb; snapshot jsonb;
  model uuid; project uuid:=gen_random_uuid(); enrichment uuid;
BEGIN
  SELECT u.id,u.auth_uid INTO STRICT actor,caller FROM public.users u JOIN public.app_system_owners o ON o.user_id=u.id
    WHERE u.is_active ORDER BY o.granted_at LIMIT 1;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',caller,'role','authenticated','aal','aal1')::text,true);
  PERFORM set_config('request.jwt.claim.sub',caller::text,true);
  IF NOT public.app_instagram_authorize() THEN RAISE EXCEPTION 'Administrator denied'; END IF;
  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM public.app_marketing('content_create',jsonb_build_object('id',content,'title','Instagram rollback QA',
    'content_type_id',(SELECT id FROM public.mos_content_types WHERE key='post'),'brief','Synthetic approved creative',
    'purpose','organic','channels',jsonb_build_array('instagram'),
    'assignees',jsonb_build_object('marketing_manager',actor,'writer',actor,'montage',actor)));
  PERFORM public.app_marketing('content_save',jsonb_build_object('id',content,
    'expected_updated_at',(SELECT updated_at FROM public.mos_content WHERE id=content),
    'data',jsonb_build_object('headlines','Synthetic headline','caption','Synthetic approved caption','design_brief','Synthetic design'),
    'confirm_caption',true));
  INSERT INTO public.files(id,uploaded_by_user_id,original_name,mime_type,size_bytes,storage_bucket,storage_path,kind,title)
    VALUES(file,actor,'instagram-rollback.png','image/png',100,'wassel-files',caller::text||'/'||file::text||'.png','image','Human title');
  FOR i IN 1..5 LOOP
    IF i=4 THEN
      result:=public.app_marketing('asset_attach',jsonb_build_object('id',content,'file_id',file,'role','final'));
      asset:=(result->>'asset_id')::uuid;
    END IF;
    SELECT id INTO STRICT task FROM public.workflow_role_tasks WHERE subject_table='mos_content' AND subject_id=content AND status='open';
    PERFORM public.app_marketing('task_complete',jsonb_build_object('task_id',task,'event_id',gen_random_uuid(),
      'result',CASE WHEN i IN (3,5) THEN 'approved' ELSE 'submitted' END));
  END LOOP;
  snapshot:=(SELECT data->'app_approval' FROM public.mos_content WHERE id=content);
  IF snapshot->>'caption'<>'Synthetic approved caption' THEN RAISE EXCEPTION 'Saved approval mismatch'; END IF;
  EXECUTE 'RESET ROLE';
  INSERT INTO storage.objects(bucket_id,name,metadata)
    VALUES('wassel-files',caller::text||'/'||file::text||'.png','{"eTag":"synthetic-original"}');
  -- Only the rollback fixture marks this account eligible; release seeds none.
  PERFORM set_config('request.jwt.claims','{}',true);
  PERFORM set_config('request.jwt.claim.sub','',true);
  EXECUTE 'SET LOCAL ROLE service_role';
  result:=public.app_instagram_service('account','{"connected":true,"handle":"fake_instagram","bundle_account_id":"00000000-0000-4000-8000-000000000003"}');
  account:=(result->>'account_id')::uuid;
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',caller,'role','authenticated','aal','aal1')::text,true);
  PERFORM set_config('request.jwt.claim.sub',caller::text,true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  result:=public.app_marketing('publication_schedule',jsonb_build_object('content_id',content,'platform','instagram','account_id',account,'scheduled_at',now()+interval '1 day'));
  publication:=(result->>'id')::uuid;
  BEGIN
    PERFORM public.app_instagram_service('claim','{}');
    RAISE EXCEPTION 'Browser reached service queue';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claims','{}',true);
  PERFORM set_config('request.jwt.claim.sub','',true);
  EXECUTE 'SET LOCAL ROLE service_role';
  job:=public.app_instagram_service('enqueue',jsonb_build_object('publication_id',publication,'handle','fake_instagram','bundle_account_id','00000000-0000-4000-8000-000000000003'));
  IF public.app_instagram_service('enqueue',jsonb_build_object('publication_id',publication,'handle','fake_instagram','bundle_account_id','00000000-0000-4000-8000-000000000003'))->>'id'<>job->>'id' THEN RAISE EXCEPTION 'Duplicate handoff'; END IF;
  job:=public.app_instagram_service('claim',jsonb_build_object('id',job->>'id'));
  IF job->>'lease_token' IS NULL OR public.app_instagram_service('claim',jsonb_build_object('id',job->>'id'))<>'null'::jsonb THEN RAISE EXCEPTION 'Lease is not exclusive'; END IF;
  BEGIN
    UPDATE public.files SET storage_path='replacement.png' WHERE id=file;
    RAISE EXCEPTION 'Approved media changed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    UPDATE public.mos_content SET data='{}' WHERE id=content;
    RAISE EXCEPTION 'Queued caption changed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    UPDATE storage.objects SET metadata='{"eTag":"replacement"}' WHERE bucket_id='wassel-files' AND name=caller::text||'/'||file::text||'.png';
    RAISE EXCEPTION 'Approved storage upsert allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  EXECUTE 'RESET ROLE';
  -- Actual file-AI completion on the approved file while its publishing job is leased.
  SELECT id INTO STRICT model FROM public.models WHERE name='all_projects';
  INSERT INTO public.records(id,model_id,data,created_by_user_id) VALUES(project,model,jsonb_build_object('project_name','Instagram rollback project'),actor);
  UPDATE public.files SET usage_rights='licensed',tags=ARRAY['human'] WHERE id=file;
  INSERT INTO public.file_metadata_provenance(file_id,field_path,state) VALUES(file,'title','human_approved'),(file,'usage_rights','human_modified')
    ON CONFLICT(file_id,field_path) DO UPDATE SET state=EXCLUDED.state;
  SELECT id INTO enrichment FROM public.file_enrichment_jobs WHERE file_id=file AND status='queued';
  IF enrichment IS NULL THEN RAISE EXCEPTION 'Existing enrichment upload trigger failed'; END IF;
  UPDATE public.file_enrichment_jobs SET status='running' WHERE id=enrichment;
  result:=jsonb_build_object('model','rollback-test','description','Synthetic description','title','Overwrite attempt','usage_rights','owned',
    'primary_category','raw_photo','asset_nature','real','tags',jsonb_build_array('synthetic'),'subjects',jsonb_build_array('interior'),
    'link_suggestions',jsonb_build_array(jsonb_build_object('model_id',model,'record_id',project,'model_name','all_projects')));
  IF NOT public.file_enrichment_complete(enrichment,result) THEN RAISE EXCEPTION 'Enrichment blocked'; END IF;
  EXECUTE 'SET CONSTRAINTS ALL IMMEDIATE';
  IF NOT EXISTS(SELECT 1 FROM public.document_links WHERE file_id=file AND record_id=project)
    OR NOT EXISTS(SELECT 1 FROM public.file_subjects WHERE file_id=file AND subject='interior')
    OR NOT EXISTS(SELECT 1 FROM public.files WHERE id=file AND ai_description='Synthetic description' AND title='Human title' AND usage_rights='licensed' AND size_bytes=100)
    THEN RAISE EXCEPTION 'Enrichment compatibility or human decision preservation failed'; END IF;
  BEGIN DELETE FROM public.files WHERE id=file; RAISE EXCEPTION 'Approved file deleted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  EXECUTE 'SET LOCAL ROLE service_role';
  PERFORM public.app_instagram_service('finish',jsonb_build_object('id',job->>'id','lease_token',job->>'lease_token','status','scheduled','provider_status','SCHEDULED','provider_id','synthetic-no-remote-post'));
  IF EXISTS(SELECT 1 FROM public.mos_publications WHERE id=publication AND status='published') THEN RAISE EXCEPTION 'Scheduled falsely published'; END IF;
  job:=public.app_instagram_service('cancel_claim',jsonb_build_object('id',job->>'id'));
  PERFORM public.app_instagram_service('finish',jsonb_build_object('id',job->>'id','lease_token',job->>'lease_token','status','cancelled','provider_status','DELETED'));
  EXECUTE 'RESET ROLE';
  IF has_table_privilege('authenticated','public.app_instagram_jobs','INSERT')
     OR has_function_privilege('anon','public.app_instagram_authorize()','EXECUTE')
     OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.app_instagram_jobs'::regclass)
     THEN RAISE EXCEPTION 'Instagram permission boundary failed'; END IF;
END $verify$;
ROLLBACK;
SELECT 'PASS actual foundation: approval, queue leases, role boundaries, file-AI compatibility, immutable media and cancellation; all fixtures rolled back' AS verification;

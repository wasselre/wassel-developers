-- Alkhoyool file-only capability. Same Haiku/fal analyzer and automatic
-- single-project linking contract as Wassel, on independent Alkhoyool resources.
-- Existing files are never automatically backfilled. Activation is a separate
-- release step after the dedicated worker is healthy.
INSERT INTO public.file_enrichment_settings(id,is_enabled,max_queue_depth,auto_link_enabled)
 VALUES(true,false,500,false) ON CONFLICT(id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.file_enrichment_claim_next(p_worker_id text)
RETURNS TABLE(job_id uuid,file_id uuid,attempts int,storage_bucket text,storage_path text,
 mime_type text,kind text,size_bytes bigint,original_name text,document_type text)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,extensions,pg_temp AS $$
 WITH claimed AS (
  UPDATE public.file_enrichment_jobs j
    SET status='running',worker_id=p_worker_id,started_at=now(),attempts=j.attempts+1
    WHERE j.id=(SELECT id FROM public.file_enrichment_jobs
      WHERE status='queued'
        AND EXISTS(SELECT 1 FROM public.file_enrichment_settings WHERE id AND is_enabled)
      ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1)
    RETURNING j.id,j.file_id,j.attempts
 )
 SELECT c.id,c.file_id,c.attempts,f.storage_bucket,f.storage_path,f.mime_type,f.kind,
        f.size_bytes,f.original_name,f.document_type
 FROM claimed c JOIN public.files f ON f.id=c.file_id;
$$;

CREATE OR REPLACE FUNCTION public.file_enrichment_complete(p_job_id uuid, p_result jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_file   uuid;
  v_reason text;
  v_reread boolean;
  v_model  text := p_result->>'model';
  v_desc   text := nullif(btrim(coalesce(p_result->>'description','')), '');
  v_nature text := nullif(p_result->>'asset_nature','');
  v_acq    text := nullif(p_result->>'acquisition_source','');
  v_rights text := nullif(p_result->>'usage_rights','');
  v_state  text := nullif(p_result->>'production_state','');
  v_pcat   text := nullif(p_result->>'primary_category','');
  v_title  text := nullif(btrim(coalesce(p_result->>'title','')), '');
  v_tags   text[] := CASE WHEN p_result ? 'tags' THEN ARRAY(SELECT jsonb_array_elements_text(p_result->'tags')) END;
  v_subs   text[] := CASE WHEN p_result ? 'subjects' THEN ARRAY(SELECT jsonb_array_elements_text(p_result->'subjects')) END;
  v_edited boolean;
  v_autolink boolean;
  v_proj_count int;
  v_proj_model uuid;
  v_proj_rec   uuid;
  v_owner  uuid;
  v_links jsonb;
  s text;
BEGIN
  UPDATE public.file_enrichment_jobs
     SET status='completed', finished_at=now(), error=NULL
   WHERE id=p_job_id AND status='running'
  RETURNING file_id, reason INTO v_file, v_reason;
  IF v_file IS NULL THEN RETURN false; END IF;
  v_reread := coalesce(v_reason, '') LIKE 'reread%';
  -- Serialize with human file edits and recheck links inside this transaction.
  PERFORM 1 FROM public.files WHERE id=v_file FOR UPDATE;

  -- ai_description (free text: refreshed on a re-read, never when human-edited)
  IF v_desc IS NOT NULL THEN
    SELECT state IN ('human_modified','human_approved') INTO v_edited FROM public.file_metadata_provenance
      WHERE file_id=v_file AND field_path='ai_description';
    IF v_edited IS NOT TRUE THEN
      UPDATE public.files SET ai_description=v_desc WHERE id=v_file;
      INSERT INTO public.file_metadata_provenance(file_id, field_path, state, model, decided_at)
      VALUES (v_file,'ai_description','ai_suggested',v_model,now())
      ON CONFLICT (file_id, field_path) DO UPDATE SET state='ai_suggested', model=v_model, decided_at=now()
        WHERE public.file_metadata_provenance.state NOT IN ('human_modified','human_approved');
    END IF;
  END IF;

  -- primary_category
  IF v_pcat IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.file_vocabularies WHERE dimension='primary_category' AND value=v_pcat)
     AND public.file_enrichment_may_apply(v_file, 'primary_category',
           (SELECT primary_category FROM public.files WHERE id=v_file), v_reread) THEN
    UPDATE public.files SET primary_category=v_pcat WHERE id=v_file;
    INSERT INTO public.file_metadata_provenance(file_id, field_path, state, model, decided_at)
    VALUES (v_file,'primary_category','ai_suggested',v_model,now())
    ON CONFLICT (file_id, field_path) DO UPDATE SET state='ai_suggested', model=v_model, decided_at=now()
      WHERE public.file_metadata_provenance.state NOT IN ('human_modified','human_approved');
  END IF;

  -- asset_nature
  IF v_nature IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.file_vocabularies WHERE dimension='asset_nature' AND value=v_nature)
     AND public.file_enrichment_may_apply(v_file, 'asset_nature',
           (SELECT asset_nature FROM public.files WHERE id=v_file), v_reread) THEN
    UPDATE public.files SET asset_nature=v_nature WHERE id=v_file;
    INSERT INTO public.file_metadata_provenance(file_id, field_path, state, model, decided_at)
    VALUES (v_file,'asset_nature','ai_suggested',v_model,now())
    ON CONFLICT (file_id, field_path) DO UPDATE SET state='ai_suggested', model=v_model, decided_at=now()
      WHERE public.file_metadata_provenance.state NOT IN ('human_modified','human_approved');
  END IF;

  -- acquisition_source
  IF v_acq IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.file_vocabularies WHERE dimension='acquisition_source' AND value=v_acq)
     AND public.file_enrichment_may_apply(v_file, 'acquisition_source',
           (SELECT acquisition_source FROM public.files WHERE id=v_file), v_reread) THEN
    UPDATE public.files SET acquisition_source=v_acq WHERE id=v_file;
    INSERT INTO public.file_metadata_provenance(file_id, field_path, state, model, decided_at)
    VALUES (v_file,'acquisition_source','ai_suggested',v_model,now())
    ON CONFLICT (file_id, field_path) DO UPDATE SET state='ai_suggested', model=v_model, decided_at=now()
      WHERE public.file_metadata_provenance.state NOT IN ('human_modified','human_approved');
  END IF;

  -- usage_rights
  IF v_rights IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.file_vocabularies WHERE dimension='usage_rights' AND value=v_rights)
     AND public.file_enrichment_may_apply(v_file, 'usage_rights',
           (SELECT usage_rights FROM public.files WHERE id=v_file), v_reread) THEN
    UPDATE public.files SET usage_rights=v_rights WHERE id=v_file;
    INSERT INTO public.file_metadata_provenance(file_id, field_path, state, model, decided_at)
    VALUES (v_file,'usage_rights','ai_suggested',v_model,now())
    ON CONFLICT (file_id, field_path) DO UPDATE SET state='ai_suggested', model=v_model, decided_at=now()
      WHERE public.file_metadata_provenance.state NOT IN ('human_modified','human_approved');
  END IF;

  -- production_state
  IF v_state IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.file_vocabularies WHERE dimension='production_state' AND value=v_state)
     AND public.file_enrichment_may_apply(v_file, 'production_state',
           (SELECT production_state FROM public.files WHERE id=v_file), v_reread) THEN
    UPDATE public.files SET production_state=v_state WHERE id=v_file;
    INSERT INTO public.file_metadata_provenance(file_id, field_path, state, model, decided_at)
    VALUES (v_file,'production_state','ai_suggested',v_model,now())
    ON CONFLICT (file_id, field_path) DO UPDATE SET state='ai_suggested', model=v_model, decided_at=now()
      WHERE public.file_metadata_provenance.state NOT IN ('human_modified','human_approved');
  END IF;

  -- title: only ever fills a blank/technical title, never revised on a re-read
  IF v_title IS NOT NULL THEN
    SELECT state IN ('human_modified','human_approved') INTO v_edited FROM public.file_metadata_provenance
      WHERE file_id=v_file AND field_path='title';
    IF v_edited IS NOT TRUE AND (SELECT title IS NULL OR btrim(title)='' FROM public.files WHERE id=v_file) THEN
      UPDATE public.files SET title=v_title WHERE id=v_file;
      INSERT INTO public.file_metadata_provenance(file_id, field_path, state, model, decided_at)
      VALUES (v_file,'title','ai_suggested',v_model,now())
      ON CONFLICT (file_id, field_path) DO UPDATE SET state='ai_suggested', model=v_model, decided_at=now()
        WHERE public.file_metadata_provenance.state NOT IN ('human_modified','human_approved');
    END IF;
  END IF;

  -- tags: additive, never removes what a person added
  IF v_tags IS NOT NULL AND array_length(v_tags,1) > 0 THEN
    UPDATE public.files f SET tags = ARRAY(SELECT DISTINCT unnest(f.tags || v_tags)) WHERE f.id=v_file;
  END IF;

  -- secondary subjects: additive
  IF v_subs IS NOT NULL THEN
    FOREACH s IN ARRAY v_subs LOOP
      IF EXISTS (SELECT 1 FROM public.file_document_types WHERE value=s) THEN
        INSERT INTO public.file_subjects(file_id, subject) VALUES (v_file, s) ON CONFLICT DO NOTHING;
        IF FOUND THEN
          INSERT INTO public.file_metadata_provenance(file_id,field_path,state,model,decided_at)
            VALUES(v_file,'subject:'||s,'ai_suggested',v_model,now())
            ON CONFLICT(file_id,field_path) DO NOTHING;
        END IF;
      END IF;
    END LOOP;
  END IF;

  -- Restore Wassel's actual worker contract: link_suggestions, not detected_names.
  -- Suggestions are server-side matcher results from the service-only worker.
  IF jsonb_typeof(p_result->'link_suggestions')='array'
     AND jsonb_array_length(p_result->'link_suggestions') > 0
     AND NOT EXISTS (SELECT 1 FROM public.file_links WHERE file_id=v_file) THEN
    v_links := p_result->'link_suggestions';
    UPDATE public.files SET ai_suggestions=coalesce(ai_suggestions,'{}'::jsonb)
      || jsonb_build_object('links',v_links,'links_model',v_model,'links_at',now())
      WHERE id=v_file;
    SELECT auto_link_enabled INTO v_autolink FROM public.file_enrichment_settings WHERE id;
    IF coalesce(v_autolink,false) THEN
      -- Wassel: exactly one distinct all_projects candidate; ambiguous stays staged.
      -- array_agg instead of min(uuid), which PostgreSQL does not implement.
      SELECT count(*), (array_agg(model_id))[1], (array_agg(record_id))[1]
        INTO v_proj_count,v_proj_model,v_proj_rec
        FROM (
          SELECT DISTINCT r.model_id, r.id AS record_id
            FROM jsonb_array_elements(v_links) x
            JOIN public.records r ON r.id=(x->>'record_id')::uuid AND r.model_id=(x->>'model_id')::uuid
            JOIN public.models m ON m.id=r.model_id AND m.name='all_projects'
            WHERE x->>'model_name'='all_projects'
        ) projects;
      SELECT uploaded_by_user_id INTO v_owner FROM public.files WHERE id=v_file;
      IF v_proj_count=1 AND v_owner IS NOT NULL THEN
        INSERT INTO public.document_links(file_id,model_id,record_id,created_by_user_id,role)
          VALUES(v_file,v_proj_model,v_proj_rec,v_owner,NULL)
          ON CONFLICT(file_id,model_id,record_id) DO NOTHING;
        INSERT INTO public.file_metadata_provenance(file_id,field_path,state,model,decided_at)
          VALUES(v_file,'link:'||v_proj_rec::text,'ai_suggested',v_model,now())
          ON CONFLICT(file_id,field_path) DO NOTHING;
      END IF;
    END IF;
  END IF;

  RETURN true;
END;
$function$;

REVOKE ALL ON FUNCTION public.file_enrichment_complete(uuid,jsonb),public.file_enrichment_claim_next(text)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.file_enrichment_complete(uuid,jsonb),public.file_enrichment_claim_next(text)
 TO service_role;

-- Fresh classification labels from source code menus; no source business rows.
INSERT INTO public.file_vocabularies(dimension,value,label_ar,label_en,applies_to_kinds,sort,active) VALUES
('primary_category','raw_photo','صورة خام','Raw photo',ARRAY['image']::text[],100,true),
('primary_category','design','تصميم','Design',ARRAY['image','pdf','document']::text[],101,true),
('primary_category','unit_plan','مخطط وحدة','Unit plan',ARRAY['image','pdf','document']::text[],102,true),
('primary_category','brochure','كتيب','Brochure',ARRAY['pdf','document','image']::text[],103,true),
('primary_category','hero_image','صورة رئيسية','Hero image',ARRAY['image']::text[],104,true),
('primary_category','raw_video','فيديو خام','Raw video',ARRAY['video']::text[],105,true),
('primary_category','ready_video','فيديو جاهز','Ready video',ARRAY['video']::text[],106,true),
('primary_category','voiceover','تعليق صوتي','Voiceover',ARRAY['audio']::text[],107,true),
('primary_category','music','موسيقى','Music',ARRAY['audio']::text[],108,true),
('primary_category','ai_content','محتوى ذكاء اصطناعي','AI content',ARRAY[]::text[],109,true),
('asset_nature','real','تصوير حقيقي','Real',ARRAY[]::text[],100,true),
('asset_nature','graphic_design','تصميم جرافيكي','Graphic design',ARRAY[]::text[],101,true),
('asset_nature','cgi_render','رندر ثلاثي الأبعاد','CGI render',ARRAY[]::text[],102,true),
('asset_nature','ai_generated','مولد بالذكاء الاصطناعي','AI generated',ARRAY[]::text[],103,true),
('asset_nature','ai_edited','معدل بالذكاء الاصطناعي','AI edited',ARRAY[]::text[],104,true),
('asset_nature','screenshot','لقطة شاشة','Screenshot',ARRAY[]::text[],105,true),
('acquisition_source','internal','داخلي','Internal',ARRAY[]::text[],100,true),
('acquisition_source','developer','مطور','Developer',ARRAY[]::text[],101,true),
('acquisition_source','competitor','منافس','Competitor',ARRAY[]::text[],102,true),
('acquisition_source','client','عميل','Client',ARRAY[]::text[],103,true),
('acquisition_source','public','عام','Public',ARRAY[]::text[],104,true),
('acquisition_source','unknown','غير معروف','Unknown',ARRAY[]::text[],105,true),
('usage_rights','approved','معتمد','Approved',ARRAY[]::text[],100,true),
('usage_rights','needs_review','يحتاج مراجعة','Needs review',ARRAY[]::text[],101,true),
('usage_rights','do_not_use','لا يستخدم','Do not use',ARRAY[]::text[],102,true),
('production_state','raw','خام','Raw',ARRAY[]::text[],100,true),
('production_state','edited','معدل','Edited',ARRAY[]::text[],101,true),
('production_state','final','نهائي','Final',ARRAY[]::text[],102,true)
ON CONFLICT(dimension,value) DO NOTHING;
INSERT INTO public.file_document_types(value,label_ar,label_en,applies_to_kinds,default_confidentiality,sort,active) VALUES
('exterior','خارجي','Exterior',ARRAY['image','pdf','video','audio']::text[],'internal',100,true),
('interior','داخلي','Interior',ARRAY['image','pdf','video','audio']::text[],'internal',101,true),
('plan','مخطط','Plan',ARRAY['image','pdf','video','audio']::text[],'internal',102,true),
('aerial','جوي','Aerial',ARRAY['image','pdf','video','audio']::text[],'internal',103,true),
('lifestyle','أسلوب حياة','Lifestyle',ARRAY['image','pdf','video','audio']::text[],'internal',104,true),
('people','أشخاص','People',ARRAY['image','pdf','video','audio']::text[],'internal',105,true),
('amenity','مرافق','Amenity',ARRAY['image','pdf','video','audio']::text[],'internal',106,true),
('pool','مسبح','Pool',ARRAY['image','pdf','video','audio']::text[],'internal',107,true),
('kitchen','مطبخ','Kitchen',ARRAY['image','pdf','video','audio']::text[],'internal',108,true),
('bedroom','غرفة نوم','Bedroom',ARRAY['image','pdf','video','audio']::text[],'internal',109,true),
('majlis','مجلس','Majlis',ARRAY['image','pdf','video','audio']::text[],'internal',110,true),
('facade','واجهة','Facade',ARRAY['image','pdf','video','audio']::text[],'internal',111,true),
('garden','حديقة','Garden',ARRAY['image','pdf','video','audio']::text[],'internal',112,true),
('street','شارع','Street',ARRAY['image','pdf','video','audio']::text[],'internal',113,true),
('render','رندر','Render',ARRAY['image','pdf','video','audio']::text[],'internal',114,true),
('logo','شعار','Logo',ARRAY['image','pdf','video','audio']::text[],'internal',115,true),
('text_card','بطاقة نصية','Text card',ARRAY['image','pdf','video','audio']::text[],'internal',116,true)
ON CONFLICT(value) DO NOTHING;

-- Same source upload trigger, already present in the baseline. Settings remain dark.
ALTER TABLE public.files ENABLE TRIGGER files_enqueue_enrichment;

-- Restore review UI access only for the approved Alkhoyool administrator.
CREATE OR REPLACE FUNCTION public.file_ai_review_queue(p_limit integer DEFAULT 200, p_offset integer DEFAULT 0)
 RETURNS TABLE(id uuid, original_name text, kind text, mime_type text, document_type text, asset_nature text, ai_description text, tags text[], ai_suggestions jsonb, ai_fields text[], ai_subjects text[], created_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
  WITH pend AS (
    SELECT p.file_id,
           array_agg(p.field_path ORDER BY p.field_path) AS ai_fields,
           array_remove(array_agg(
             CASE WHEN p.field_path LIKE 'subject:%' THEN substr(p.field_path, 9) END
             ORDER BY p.field_path), NULL) AS ai_subjects
      FROM public.file_metadata_provenance p
     WHERE p.state = 'ai_suggested'
     GROUP BY p.file_id
  ),
  newest AS (
    SELECT f.id, f.original_name, f.kind, f.mime_type, f.document_type,
           f.asset_nature, f.ai_description, f.tags, f.ai_suggestions,
           pend.ai_fields, coalesce(pend.ai_subjects, '{}'::text[]) AS ai_subjects, f.created_at
      FROM pend
      JOIN public.files f ON f.id = pend.file_id
     ORDER BY f.created_at DESC
     LIMIT greatest(1, least(p_limit, 500)) OFFSET greatest(0, p_offset)
  )
  SELECT id, original_name, kind, mime_type, document_type, asset_nature,
         ai_description, tags, ai_suggestions, ai_fields, ai_subjects, created_at
    FROM newest
   WHERE (SELECT alkhoyool_private.is_foundation_administrator()) AND public.wassell_can_access_file(id, 'edit')
   ORDER BY created_at DESC;
$function$;

CREATE OR REPLACE FUNCTION public.file_enrichment_peek(p_file_ids uuid[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'file_id', f.id,
    'status', coalesce(
      (SELECT j.status FROM public.file_enrichment_jobs j
        WHERE j.file_id = f.id ORDER BY j.created_at DESC LIMIT 1), 'none'),
    'ai_description', f.ai_description,
    'asset_nature', f.asset_nature,
    'acquisition_source', f.acquisition_source,
    'usage_rights', f.usage_rights,
    'production_state', f.production_state,
    'primary_category', f.primary_category,
    'ai_title', f.ai_suggestions->>'title',
    'tags', to_jsonb(coalesce(f.tags, '{}'::text[])),
    'ai_subjects', coalesce((
      SELECT jsonb_agg(substr(p.field_path, 9))
        FROM public.file_metadata_provenance p
       WHERE p.file_id = f.id AND p.state = 'ai_suggested' AND p.field_path LIKE 'subject:%'), '[]'::jsonb),
    'has_link_suggestions', (f.ai_suggestions ? 'links'),
    'link_suggestion', CASE
      WHEN jsonb_typeof(f.ai_suggestions->'links') = 'array'
       AND jsonb_array_length(f.ai_suggestions->'links') > 0
       AND NOT EXISTS (SELECT 1 FROM public.file_links WHERE file_id = f.id)
      THEN f.ai_suggestions->'links'->0 ELSE NULL END
  )), '[]'::jsonb)
    FROM public.files f
   WHERE (SELECT alkhoyool_private.is_foundation_administrator()) AND f.id = ANY(p_file_ids)
     AND public.wassell_can_access_file(f.id, 'view');
$function$;

CREATE OR REPLACE FUNCTION public.file_suggestions_approve(p_file_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE v_n integer;
BEGIN
  IF NOT alkhoyool_private.is_foundation_administrator() THEN RAISE EXCEPTION 'Alkhoyool administrator required'; END IF;
  IF NOT public.wassell_can_access_file(p_file_id, 'edit') THEN
    RAISE EXCEPTION 'not allowed to edit this file';
  END IF;
  UPDATE public.file_metadata_provenance
     SET state = 'human_approved', decided_by = auth.uid(), decided_at = now()
   WHERE file_id = p_file_id AND state = 'ai_suggested';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END $function$;

CREATE OR REPLACE FUNCTION public.file_suggestions_dismiss(p_file_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE v_n integer; v_primary text;
BEGIN
  IF NOT alkhoyool_private.is_foundation_administrator() THEN RAISE EXCEPTION 'Alkhoyool administrator required'; END IF;
  IF NOT public.wassell_can_access_file(p_file_id, 'edit') THEN
    RAISE EXCEPTION 'not allowed to edit this file';
  END IF;
  SELECT document_type INTO v_primary FROM public.files WHERE id = p_file_id;

  UPDATE public.files SET ai_description = NULL
   WHERE id = p_file_id
     AND EXISTS (SELECT 1 FROM public.file_metadata_provenance
                  WHERE file_id = p_file_id AND field_path = 'ai_description' AND state = 'ai_suggested');
  UPDATE public.files SET asset_nature = NULL
   WHERE id = p_file_id
     AND EXISTS (SELECT 1 FROM public.file_metadata_provenance
                  WHERE file_id = p_file_id AND field_path = 'asset_nature' AND state = 'ai_suggested');
  UPDATE public.files SET acquisition_source = NULL
   WHERE id = p_file_id
     AND EXISTS (SELECT 1 FROM public.file_metadata_provenance
                  WHERE file_id = p_file_id AND field_path = 'acquisition_source' AND state = 'ai_suggested');
  UPDATE public.files SET usage_rights = NULL
   WHERE id = p_file_id
     AND EXISTS (SELECT 1 FROM public.file_metadata_provenance
                  WHERE file_id = p_file_id AND field_path = 'usage_rights' AND state = 'ai_suggested');
  UPDATE public.files SET production_state = NULL
   WHERE id = p_file_id
     AND EXISTS (SELECT 1 FROM public.file_metadata_provenance
                  WHERE file_id = p_file_id AND field_path = 'production_state' AND state = 'ai_suggested');
  UPDATE public.files SET primary_category = NULL
   WHERE id = p_file_id
     AND EXISTS (SELECT 1 FROM public.file_metadata_provenance
                  WHERE file_id = p_file_id AND field_path = 'primary_category' AND state = 'ai_suggested');

  UPDATE public.files
     SET ai_suggestions = (ai_suggestions - 'title' - 'title_model')
   WHERE id = p_file_id AND ai_suggestions ? 'title';

  DELETE FROM public.file_subjects fs
   WHERE fs.file_id = p_file_id
     AND fs.subject <> coalesce(v_primary, '')
     AND EXISTS (SELECT 1 FROM public.file_metadata_provenance p
                  WHERE p.file_id = p_file_id AND p.field_path = 'subject:' || fs.subject AND p.state = 'ai_suggested');

  DELETE FROM public.file_metadata_provenance
   WHERE file_id = p_file_id AND state = 'ai_suggested';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END $function$;

CREATE OR REPLACE FUNCTION public.file_ai_review_count() RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,extensions,pg_temp AS $$
 SELECT count(*)::int FROM (SELECT DISTINCT file_id FROM public.file_metadata_provenance WHERE state='ai_suggested') p
 WHERE (SELECT alkhoyool_private.is_foundation_administrator());
$$;
REVOKE ALL ON FUNCTION public.file_ai_review_queue(integer,integer),public.file_ai_review_count(),
 public.file_enrichment_peek(uuid[]),public.file_suggestions_approve(uuid),public.file_suggestions_dismiss(uuid)
 FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.file_ai_review_queue(integer,integer),public.file_ai_review_count(),
 public.file_enrichment_peek(uuid[]),public.file_suggestions_approve(uuid),public.file_suggestions_dismiss(uuid)
 TO authenticated,service_role;

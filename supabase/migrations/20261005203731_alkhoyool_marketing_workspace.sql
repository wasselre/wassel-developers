-- Local marketing production capability. Bound to Alkhoyool; no external calls.
-- Reuses mos_* records and canonical versioned role paths. Legacy rows are retained.
CREATE TABLE public.alkhoyool_marketing_presets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL UNIQUE,
  name_ar text NOT NULL, name_en text NOT NULL,
  settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.alkhoyool_marketing_execution (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('meta_structure','meta_ad','organic')),
  subject_id uuid NOT NULL,
  campaign_id uuid REFERENCES public.mos_campaigns(id) ON DELETE RESTRICT,
  content_id uuid REFERENCES public.mos_content(id) ON DELETE RESTRICT,
  publication_id uuid REFERENCES public.mos_publications(id) ON DELETE RESTRICT,
  revision integer NOT NULL DEFAULT 1,
  destination text NOT NULL,
  status text NOT NULL DEFAULT 'blocked' CHECK (status IN ('blocked','queued','processing','submitted','succeeded','failed','cancelled')),
  reason text,
  snapshot jsonb NOT NULL,
  external_id text, external_url text, published_at timestamptz,
  attempts integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(kind,subject_id,revision,destination)
);
CREATE INDEX alkhoyool_execution_attention ON public.alkhoyool_marketing_execution(status,created_at);
CREATE INDEX alkhoyool_execution_campaign ON public.alkhoyool_marketing_execution(campaign_id);
DO $policies$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['alkhoyool_marketing_presets','alkhoyool_marketing_execution'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('CREATE POLICY independent_account ON public.%I AS RESTRICTIVE FOR ALL TO authenticated USING ((select alkhoyool_private.is_authorized_actor())) WITH CHECK ((select alkhoyool_private.is_authorized_actor()))',t);
    EXECUTE format('CREATE POLICY foundation_administrator ON public.%I FOR ALL TO authenticated USING ((select alkhoyool_private.is_foundation_administrator())) WITH CHECK ((select alkhoyool_private.is_foundation_administrator()))',t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON public.%I TO authenticated',t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role',t);
  END LOOP;
END $policies$;

INSERT INTO public.alkhoyool_marketing_presets(key,name_ar,name_en,settings) VALUES
 ('leads','عملاء محتملون للمشروع','Project leads','{"objective":"leads","audience":"","placements":["facebook_feed","instagram_feed","instagram_reels"],"destination":"instant_form","daily_budget":100,"creation_status":"PAUSED"}'),
 ('awareness','التعريف بالمشروع','Project awareness','{"objective":"awareness","audience":"","placements":["facebook_feed","instagram_feed"],"destination":"profile","daily_budget":100,"creation_status":"PAUSED"}'),
 ('traffic','زيارات الموقع','Website traffic','{"objective":"traffic","audience":"","placements":["facebook_feed","instagram_feed"],"destination":"website","daily_budget":100,"creation_status":"PAUSED"}');

-- New paths do not alter versions pinned on any existing content or grouped row.
DO $seed$
DECLARE w uuid; ver uuid; steps jsonb; video boolean;
BEGIN
  FOREACH video IN ARRAY ARRAY[false,true] LOOP
    steps := jsonb_build_array(
      jsonb_build_object('key','brief','label_ar','الموجز','label_en','Brief','role_key','marketing_manager','due_days',1,'required_fields',jsonb_build_array('brief'),'is_approval',false),
      jsonb_build_object('key','writing','label_ar','الكتابة','label_en','Writing','role_key','writer','due_days',2,'creates_revision',true,'required_fields',CASE WHEN video THEN '["idea","hook","script","caption"]'::jsonb ELSE '["headlines","caption","design_brief"]'::jsonb END,'is_approval',false),
      jsonb_build_object('key','writing_review','label_ar','مراجعة الكتابة','label_en','Writing review','role_key','marketing_manager','due_days',1,'required_fields','[]'::jsonb,'is_approval',true),
      jsonb_build_object('key','design','label_ar',CASE WHEN video THEN 'إنتاج الفيديو' ELSE 'الإنتاج' END,'label_en',CASE WHEN video THEN 'Video production' ELSE 'Production' END,'role_key','montage','due_days',3,'creates_revision',true,'required_fields','[]'::jsonb,'required_files',jsonb_build_array('final'),'is_approval',false),
      jsonb_build_object('key','final_approval','label_ar','الاعتماد النهائي','label_en','Final approval','role_key','marketing_manager','due_days',1,'required_fields',jsonb_build_array('caption'),'required_files',jsonb_build_array('final'),'is_approval',true,'auto_meta_ad',true)
    );
    INSERT INTO public.workflows(label_ar,label_en,kind,metadata)
      VALUES(CASE WHEN video THEN 'الخيول — إنتاج فيديو' ELSE 'الخيول — إنتاج منشور' END,CASE WHEN video THEN 'Alkhoyool video production' ELSE 'Alkhoyool post production' END,'role_path',jsonb_build_object('alkhoyool_marketing',true,'steps',steps)) RETURNING id INTO w;
    -- The inherited workflow trigger creates the immutable version automatically.
    SELECT v.id INTO STRICT ver FROM public.workflow_versions v WHERE v.workflow_id=w ORDER BY v.version_no DESC LIMIT 1;
    UPDATE public.mos_content_types SET workflow_id=w WHERE workflow_id IS NULL AND ((video AND key='video') OR (NOT video AND key IN ('post','carousel','story')));
  END LOOP;
END $seed$;

CREATE FUNCTION public.alkhoyool_marketing(p_action text,p_payload jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, public, extensions, pg_temp
AS $fn$
#variable_conflict use_variable
DECLARE
  actor uuid; id uuid; c public.mos_content; t public.workflow_role_tasks;
  ver uuid; steps jsonb; step jsonb; next_step jsonb; idx integer; round_no integer;
  member public.mos_content; asset uuid; file_row public.files;
  snapshot jsonb; files_snapshot jsonb; preset jsonb; event_id uuid; replay jsonb;
  pub uuid; channel text; data_patch jsonb; return_key text; result text; final_step boolean;
BEGIN
  IF NOT alkhoyool_private.is_foundation_administrator() THEN
    RAISE EXCEPTION 'MARKETING:ACCESS_DENIED' USING ERRCODE='42501';
  END IF;
  SELECT u.id INTO STRICT actor FROM public.users u WHERE u.auth_uid=auth.uid() AND u.is_active;
  id := NULLIF(p_payload->>'id','')::uuid;
  IF p_action='campaign_create' THEN
    id := COALESCE(id,gen_random_uuid());
    IF EXISTS(SELECT 1 FROM public.mos_campaigns WHERE mos_campaigns.id=id) THEN RETURN jsonb_build_object('id',id); END IF;
    IF NOT COALESCE((p_payload->>'confirmed')::boolean,false) THEN RAISE EXCEPTION 'MARKETING:REVIEW_REQUIRED'; END IF;
    IF NOT EXISTS(SELECT 1 FROM public.v_all_projects p WHERE p.id=(p_payload->>'project_id')::uuid) THEN RAISE EXCEPTION 'MARKETING:PROJECT_REQUIRED'; END IF;
    SELECT mp.settings INTO STRICT preset FROM public.alkhoyool_marketing_presets mp WHERE mp.id=(p_payload->>'preset_id')::uuid;
    preset := preset || COALESCE(p_payload->'settings','{}'::jsonb) || '{"creation_status":"PAUSED"}'::jsonb;
    IF NULLIF(btrim(p_payload->>'name'),'') IS NULL OR COALESCE((preset->>'daily_budget')::numeric,0)<=0 THEN RAISE EXCEPTION 'MARKETING:CAMPAIGN_DETAILS_REQUIRED'; END IF;
    INSERT INTO public.mos_campaigns(id,name,project_id,project_ids,objective,starts_on,ends_on,audience,destination_url,created_by_user_id,requirements)
      VALUES(id,btrim(p_payload->>'name'),(p_payload->>'project_id')::uuid,jsonb_build_array(p_payload->>'project_id'),preset->>'objective',NULLIF(p_payload->>'starts_on','')::date,NULLIF(p_payload->>'ends_on','')::date,preset->>'audience',preset->>'destination_url',actor,jsonb_build_object('preset_id',p_payload->>'preset_id','execution_settings',preset));
    INSERT INTO public.alkhoyool_marketing_execution(kind,subject_id,campaign_id,destination,status,reason,snapshot)
      VALUES('meta_structure',id,id,'meta','blocked','meta_not_configured',jsonb_build_object('campaign_id',id,'settings',preset,'project_id',p_payload->>'project_id','starts_on',p_payload->>'starts_on','ends_on',p_payload->>'ends_on'));
    RETURN jsonb_build_object('id',id);
  ELSIF p_action='preset_save' THEN
    IF NULLIF(btrim(p_payload->>'name_en'),'') IS NULL OR NULLIF(btrim(p_payload->>'name_ar'),'') IS NULL THEN RAISE EXCEPTION 'MARKETING:NAME_REQUIRED'; END IF;
    INSERT INTO public.alkhoyool_marketing_presets(id,key,name_ar,name_en,settings)
      VALUES(COALESCE(id,gen_random_uuid()),COALESCE(p_payload->>'key',gen_random_uuid()::text),p_payload->>'name_ar',p_payload->>'name_en',COALESCE(p_payload->'settings','{}'::jsonb)||'{"creation_status":"PAUSED"}'::jsonb)
      ON CONFLICT (id) DO UPDATE SET name_ar=EXCLUDED.name_ar,name_en=EXCLUDED.name_en,settings=EXCLUDED.settings;
    RETURN '{}'::jsonb;
  ELSIF p_action='content_create' THEN
    id := COALESCE(id,gen_random_uuid());
    IF EXISTS(SELECT 1 FROM public.mos_content mc WHERE mc.id=id) THEN RETURN jsonb_build_object('id',id); END IF;
    IF NULLIF(btrim(p_payload->>'title'),'') IS NULL THEN RAISE EXCEPTION 'MARKETING:TITLE_REQUIRED'; END IF;
    IF p_payload->>'purpose' IN ('paid','both') AND NOT EXISTS(SELECT 1 FROM public.mos_campaigns cm WHERE cm.id=NULLIF(p_payload->>'campaign_id','')::uuid AND cm.archived_at IS NULL) THEN RAISE EXCEPTION 'MARKETING:CAMPAIGN_REQUIRED'; END IF;
    IF NULLIF(p_payload->>'project_id','') IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.v_all_projects p WHERE p.id=(p_payload->>'project_id')::uuid) THEN RAISE EXCEPTION 'MARKETING:PROJECT_NOT_FOUND'; END IF;
    IF EXISTS(SELECT 1 FROM public.mos_campaigns cm WHERE cm.id=NULLIF(p_payload->>'campaign_id','')::uuid AND cm.project_id IS DISTINCT FROM NULLIF(p_payload->>'project_id','')::uuid) THEN RAISE EXCEPTION 'MARKETING:PROJECT_CAMPAIGN_MISMATCH'; END IF;
    SELECT v.id,v.definition->'metadata'->'steps' INTO STRICT ver,steps
      FROM public.mos_content_types ct JOIN public.workflows w ON w.id=ct.workflow_id AND w.is_active JOIN public.workflow_versions v ON v.workflow_id=w.id
      WHERE ct.id=(p_payload->>'content_type_id')::uuid AND ct.is_active ORDER BY v.version_no DESC LIMIT 1;
    step := steps->0;
    IF step IS NULL THEN RAISE EXCEPTION 'MARKETING:WORKFLOW_REQUIRED'; END IF;
    INSERT INTO public.mos_content(id,title,content_type_id,workflow_id,workflow_version_id,project_id,campaign_id,purpose,due_at,target_publish_at,organic_platforms,data,created_by_user_id)
      SELECT id,btrim(p_payload->>'title'),ct.id,ct.workflow_id,ver,NULLIF(p_payload->>'project_id','')::uuid,NULLIF(p_payload->>'campaign_id','')::uuid,COALESCE(p_payload->>'purpose','organic'),NULLIF(p_payload->>'due_at','')::timestamptz,NULLIF(p_payload->>'target_publish_at','')::timestamptz,
        ARRAY(SELECT jsonb_array_elements_text(COALESCE(p_payload->'channels','[]'::jsonb))),jsonb_build_object('brief',COALESCE(p_payload->>'brief',''),'message',COALESCE(p_payload->>'message',''),'assignees',COALESCE(p_payload->'assignees','{}'::jsonb)),actor
      FROM public.mos_content_types ct WHERE ct.id=(p_payload->>'content_type_id')::uuid;
    INSERT INTO public.workflow_role_tasks(subject_table,subject_id,workflow_version_id,step_key,role_key,assignee_user_id,due_at)
      VALUES('mos_content',id,ver,step->>'key',step->>'role_key',COALESCE(NULLIF(p_payload->'assignees'->>(step->>'role_key'),'')::uuid,actor),now()+make_interval(days=>COALESCE((step->>'due_days')::integer,1)));
    RETURN jsonb_build_object('id',id);
  ELSIF p_action='content_save' THEN
    SELECT * INTO STRICT c FROM public.mos_content mc WHERE mc.id=id FOR UPDATE;
    IF c.updated_at IS DISTINCT FROM (p_payload->>'expected_updated_at')::timestamptz THEN RAISE EXCEPTION 'MARKETING:STALE_CONTENT' USING ERRCODE='40001'; END IF;
    IF NOT EXISTS(SELECT 1 FROM public.workflow_role_tasks wt WHERE wt.status='open' AND ((wt.subject_table='mos_content' AND wt.subject_id=id) OR (wt.subject_table='mos_content_rows' AND wt.subject_id=c.row_id))) THEN RAISE EXCEPTION 'MARKETING:OPEN_REVISION_REQUIRED'; END IF;
    data_patch := COALESCE(p_payload->'data','{}'::jsonb);
    -- Never accept approval, revision, confirmation or snapshot evidence from the browser.
    SELECT COALESCE(jsonb_object_agg(e.key,e.value),'{}'::jsonb) INTO data_patch FROM jsonb_each(data_patch) e
      WHERE e.key IN ('brief','message','headlines','caption','design_brief','visual_references','idea','hook','core_message','script','production_instructions','notes');
    IF data_patch ? 'caption' AND data_patch->>'caption' IS DISTINCT FROM c.data->>'caption' THEN c.data := c.data - 'caption_confirmed_text' - 'caption_confirmed_at'; END IF;
    c.data := c.data || data_patch;
    IF COALESCE((p_payload->>'confirm_caption')::boolean,false) THEN
      IF NULLIF(btrim(c.data->>'caption'),'') IS NULL THEN RAISE EXCEPTION 'MARKETING:CAPTION_REQUIRED'; END IF;
      c.data := c.data || jsonb_build_object('caption_confirmed_text',c.data->>'caption','caption_confirmed_at',now(),'caption_confirmed_by',actor);
    END IF;
    UPDATE public.mos_content mc SET data=c.data WHERE mc.id=id;
    RETURN jsonb_build_object('id',id);
  ELSIF p_action='asset_attach' THEN
    SELECT * INTO STRICT c FROM public.mos_content mc WHERE mc.id=id FOR UPDATE;
    IF COALESCE(p_payload->>'role','final')='final' AND NOT EXISTS(SELECT 1 FROM public.workflow_role_tasks wt WHERE wt.status='open' AND wt.step_key='design' AND ((wt.subject_table='mos_content' AND wt.subject_id=id) OR (wt.subject_table='mos_content_rows' AND wt.subject_id=c.row_id))) THEN RAISE EXCEPTION 'MARKETING:PRODUCTION_STAGE_REQUIRED'; END IF;
    SELECT * INTO STRICT file_row FROM public.files f WHERE f.id=(p_payload->>'file_id')::uuid AND f.archived_at IS NULL;
    IF p_payload->>'role' IS DISTINCT FROM 'reference' AND file_row.kind NOT IN ('image','video') THEN RAISE EXCEPTION 'MARKETING:IMAGE_OR_VIDEO_REQUIRED'; END IF;
    INSERT INTO public.mos_assets(title,kind,source,file_id,project_id,mime_type,size_bytes,original_name,created_by_user_id)
      VALUES(COALESCE(file_row.title,file_row.original_name),CASE file_row.kind WHEN 'image' THEN 'photo' WHEN 'video' THEN 'video' ELSE 'document' END,'design',file_row.id,c.project_id,file_row.mime_type,file_row.size_bytes,file_row.original_name,actor) RETURNING mos_assets.id INTO asset;
    INSERT INTO public.mos_asset_links(asset_id,content_id,role,uploaded_by_user_id) VALUES(asset,id,COALESCE(p_payload->>'role','final'),actor);
    RETURN jsonb_build_object('asset_id',asset);
  ELSIF p_action='comment_add' THEN
    INSERT INTO public.mos_comments(content_id,campaign_id,body,author_user_id)
      VALUES(NULLIF(p_payload->>'content_id','')::uuid,NULLIF(p_payload->>'campaign_id','')::uuid,NULLIF(btrim(p_payload->>'body'),''),actor);
    RETURN '{}'::jsonb;
  ELSIF p_action='task_complete' THEN
    event_id := (p_payload->>'event_id')::uuid;
    IF event_id IS NULL THEN RAISE EXCEPTION 'MARKETING:EVENT_REQUIRED'; END IF;
    SELECT ce.outcome INTO replay FROM public.mos_completion_events ce WHERE ce.event_id=event_id AND ce.actor_user_id=actor AND ce.request_hash=md5(p_payload::text);
    IF replay IS NOT NULL THEN RETURN replay; END IF;
    SELECT * INTO STRICT t FROM public.workflow_role_tasks wt WHERE wt.id=(p_payload->>'task_id')::uuid FOR UPDATE;
    IF t.status<>'open' OR t.blocked THEN RAISE EXCEPTION 'MARKETING:TASK_CLOSED_OR_BLOCKED' USING ERRCODE='40001'; END IF;
    IF t.subject_table NOT IN ('mos_content','mos_content_rows') THEN RAISE EXCEPTION 'MARKETING:CONTENT_TASK_REQUIRED'; END IF;
    SELECT v.definition->'metadata'->'steps' INTO STRICT steps FROM public.workflow_versions v WHERE v.id=t.workflow_version_id;
    SELECT e.value,(e.ordinality-1)::integer INTO STRICT step,idx FROM jsonb_array_elements(steps) WITH ORDINALITY e WHERE e.value->>'key'=t.step_key;
    result := p_payload->>'result';
    IF result NOT IN ('submitted','approved','changes_requested') OR result IS NULL THEN RAISE EXCEPTION 'MARKETING:INVALID_RESULT'; END IF;
    IF result<>'changes_requested' AND COALESCE((step->>'is_approval')::boolean,false) IS DISTINCT FROM (result='approved') THEN RAISE EXCEPTION 'MARKETING:INVALID_STAGE_ACTION'; END IF;
    IF result='changes_requested' AND (NOT COALESCE((step->>'is_approval')::boolean,false) OR NULLIF(btrim(p_payload->>'note'),'') IS NULL) THEN RAISE EXCEPTION 'MARKETING:REVIEW_COMMENT_REQUIRED'; END IF;
    final_step := idx=jsonb_array_length(steps)-1 AND result='approved';
    -- Validate EVERY member of a legacy group, not just the item currently open.
    FOR member IN SELECT mc.* FROM public.mos_content mc WHERE (t.subject_table='mos_content' AND mc.id=t.subject_id) OR (t.subject_table='mos_content_rows' AND mc.row_id=t.subject_id) ORDER BY mc.id FOR UPDATE LOOP
      IF result<>'changes_requested' THEN
        IF EXISTS(SELECT 1 FROM jsonb_array_elements(COALESCE(step->'required_fields','[]'::jsonb)) e WHERE NULLIF(btrim(member.data->>COALESCE(e->>'key',e#>>'{}')),'') IS NULL) THEN RAISE EXCEPTION 'MARKETING:REQUIRED_WRITING_MISSING %',member.title; END IF;
        IF (step->'required_fields' @> '["caption"]'::jsonb OR final_step) AND (NULLIF(btrim(member.data->>'caption'),'') IS NULL OR member.data->>'caption_confirmed_text' IS DISTINCT FROM member.data->>'caption') THEN RAISE EXCEPTION 'MARKETING:CAPTION_CONFIRMATION_REQUIRED %',member.title; END IF;
        IF EXISTS(SELECT 1 FROM jsonb_array_elements(COALESCE(step->'required_files','[]'::jsonb)) e WHERE NOT EXISTS(SELECT 1 FROM public.mos_asset_links al JOIN public.mos_assets a ON a.id=al.asset_id JOIN public.files f ON f.id=a.file_id AND f.archived_at IS NULL WHERE al.content_id=member.id AND al.role=COALESCE(e->>'role',e#>>'{}') AND al.superseded_at IS NULL)) THEN RAISE EXCEPTION 'MARKETING:REQUIRED_FILES_MISSING %',member.title; END IF;
      END IF;
      INSERT INTO public.mos_content_events(content_id,kind,actor_user_id,detail) VALUES(member.id,'stage_'||result,actor,jsonb_build_object('step',t.step_key,'note',p_payload->>'note','round',t.round));
      IF result='submitted' THEN
        INSERT INTO public.mos_content_versions(content_id,round,data,submitted_by_user_id) VALUES(member.id,t.round,member.data,actor)
          ON CONFLICT(content_id,round) DO UPDATE SET data=EXCLUDED.data,submitted_by_user_id=actor;
      END IF;
      IF result='approved' THEN
        INSERT INTO public.mos_content_approvals(content_id,step_key,round,approved_by_user_id,caption_hash) VALUES(member.id,t.step_key,t.round,actor,md5(COALESCE(member.data->>'caption','')));
      END IF;
      IF final_step THEN
        SELECT COALESCE(jsonb_agg(jsonb_build_object('asset_id',a.id,'file_id',f.id,'bucket',f.storage_bucket,'path',f.storage_path,'mime_type',f.mime_type,'size_bytes',f.size_bytes,'etag',to_jsonb(f)->'content_etag') ORDER BY al.created_at),'[]'::jsonb) INTO files_snapshot
          FROM public.mos_asset_links al JOIN public.mos_assets a ON a.id=al.asset_id JOIN public.files f ON f.id=a.file_id AND f.archived_at IS NULL WHERE al.content_id=member.id AND al.role IN ('final','final_square','final_vertical') AND al.superseded_at IS NULL;
        IF jsonb_array_length(files_snapshot)=0 THEN RAISE EXCEPTION 'MARKETING:FINAL_FILES_REQUIRED'; END IF;
        snapshot := jsonb_build_object('content_id',member.id,'round',t.round,'data',member.data-'alk_approval','caption',member.data->>'caption','files',files_snapshot,'approved_by',actor,'approved_at',now());
        UPDATE public.mos_content mc SET data=(member.data||jsonb_build_object('alk_approval',snapshot)) #- '{revision,skip_steps}' WHERE mc.id=member.id;
        -- Close any revision only AFTER its final approval, preserving old approvals.
        UPDATE public.mos_content mc SET data=jsonb_set(mc.data,'{revision,closed_at}',to_jsonb(now())) WHERE mc.id=member.id AND mc.data ? 'revision';
        IF member.purpose IN ('paid','both') THEN
          IF member.campaign_id IS NULL THEN RAISE EXCEPTION 'MARKETING:CAMPAIGN_REQUIRED'; END IF;
          INSERT INTO public.alkhoyool_marketing_execution(kind,subject_id,campaign_id,content_id,revision,destination,status,reason,snapshot)
            VALUES('meta_ad',member.id,member.campaign_id,member.id,t.round,'meta','blocked','meta_not_configured',snapshot) ON CONFLICT(kind,subject_id,revision,destination) DO NOTHING;
        END IF;
        -- Approval only establishes eligibility. Scheduling is a distinct action.
      END IF;
    END LOOP;
    UPDATE public.workflow_role_tasks wt SET status='done',result=result,note=p_payload->>'note',closed_at=now(),closed_by_user_id=actor WHERE wt.id=t.id;
    round_no := t.round;
    IF result='changes_requested' THEN
      SELECT e.value INTO next_step FROM jsonb_array_elements(steps) WITH ORDINALITY e WHERE e.ordinality-1<idx AND COALESCE((e.value->>'creates_revision')::boolean,false) ORDER BY e.ordinality DESC LIMIT 1;
      next_step := COALESCE(next_step,steps->0); round_no := t.round+1;
      UPDATE public.mos_content mc SET data=mc.data||jsonb_build_object('revision',jsonb_build_object('opened_at',now(),'note',p_payload->>'note')) WHERE (t.subject_table='mos_content' AND mc.id=t.subject_id) OR (t.subject_table='mos_content_rows' AND mc.row_id=t.subject_id);
    ELSE next_step := steps->(idx+1); END IF;
    IF next_step IS NOT NULL THEN
      SELECT mc.data INTO data_patch FROM public.mos_content mc WHERE (t.subject_table='mos_content' AND mc.id=t.subject_id) OR (t.subject_table='mos_content_rows' AND mc.row_id=t.subject_id) ORDER BY mc.id LIMIT 1;
      INSERT INTO public.workflow_role_tasks(subject_table,subject_id,workflow_version_id,step_key,role_key,round,assignee_user_id,due_at)
        VALUES(t.subject_table,t.subject_id,t.workflow_version_id,next_step->>'key',next_step->>'role_key',round_no,NULLIF(data_patch->'assignees'->>(next_step->>'role_key'),'')::uuid,now()+make_interval(days=>COALESCE((next_step->>'due_days')::integer,1))) RETURNING workflow_role_tasks.id INTO id;
    ELSE id := NULL; END IF;
    replay := jsonb_build_object('opened_task_id',id,'done',next_step IS NULL);
    INSERT INTO public.mos_completion_events(event_id,operation,task_id,subject_table,subject_id,actor_user_id,request_hash,request_snapshot,outcome) VALUES(event_id,'content.complete',t.id,t.subject_table,t.subject_id,actor,md5(p_payload::text),p_payload,replay);
    RETURN replay;
  ELSIF p_action='content_revise' THEN
    SELECT * INTO STRICT c FROM public.mos_content mc WHERE mc.id=id FOR UPDATE;
    IF c.row_id IS NOT NULL THEN RAISE EXCEPTION 'MARKETING:GROUP_REVISION_REQUIRED'; END IF;
    IF EXISTS(SELECT 1 FROM public.workflow_role_tasks wt WHERE wt.subject_table='mos_content' AND wt.subject_id=id AND wt.status='open') THEN RAISE EXCEPTION 'MARKETING:REVISION_ALREADY_OPEN'; END IF;
    IF NULLIF(btrim(p_payload->>'note'),'') IS NULL THEN RAISE EXCEPTION 'MARKETING:REVISION_REASON_REQUIRED'; END IF;
    IF EXISTS(SELECT 1 FROM public.alkhoyool_marketing_execution ex WHERE ex.content_id=id AND ex.status IN ('processing','submitted')) THEN RAISE EXCEPTION 'MARKETING:EXECUTION_IN_PROGRESS'; END IF;
    SELECT v.definition->'metadata'->'steps' INTO STRICT steps FROM public.workflow_versions v WHERE v.id=c.workflow_version_id;
    SELECT e.value INTO STRICT step FROM jsonb_array_elements(steps) e WHERE COALESCE((e.value->>'creates_revision')::boolean,false) ORDER BY CASE WHEN e.value->>'key'='writing' THEN 0 ELSE 1 END LIMIT 1;
    SELECT COALESCE(max(wt.round),0)+1 INTO round_no FROM public.workflow_role_tasks wt WHERE wt.subject_table='mos_content' AND wt.subject_id=id;
    UPDATE public.mos_content mc SET data=mc.data||jsonb_build_object('revision',jsonb_build_object('opened_at',now(),'note',p_payload->>'note')) WHERE mc.id=id;
    UPDATE public.alkhoyool_marketing_execution ex SET status='cancelled',reason='creative_revision',updated_at=now() WHERE ex.content_id=id AND ex.status IN ('blocked','queued','failed');
    UPDATE public.mos_publications mp SET status='cancelled' WHERE mp.content_id=id AND mp.status NOT IN ('published','cancelled');
    INSERT INTO public.workflow_role_tasks(subject_table,subject_id,workflow_version_id,step_key,role_key,round,assignee_user_id,due_at)
      VALUES('mos_content',id,c.workflow_version_id,step->>'key',step->>'role_key',round_no,NULLIF(c.data->'assignees'->>(step->>'role_key'),'')::uuid,now()+interval '2 days');
    INSERT INTO public.mos_content_events(content_id,kind,actor_user_id,detail) VALUES(id,'revision_opened',actor,jsonb_build_object('note',p_payload->>'note','round',round_no));
    RETURN '{}'::jsonb;
  ELSIF p_action='publication_schedule' THEN
    SELECT * INTO STRICT c FROM public.mos_content mc WHERE mc.id=(p_payload->>'content_id')::uuid FOR UPDATE;
    snapshot := c.data->'alk_approval';
    IF snapshot IS NULL OR c.purpose='paid' OR EXISTS(SELECT 1 FROM public.workflow_role_tasks wt WHERE wt.status='open' AND ((wt.subject_table='mos_content' AND wt.subject_id=c.id) OR (wt.subject_table='mos_content_rows' AND wt.subject_id=c.row_id))) THEN RAISE EXCEPTION 'MARKETING:FINAL_APPROVAL_REQUIRED'; END IF;
    IF (p_payload->>'scheduled_at')::timestamptz<=now() THEN RAISE EXCEPTION 'MARKETING:FUTURE_DATE_REQUIRED'; END IF;
    channel := p_payload->>'platform';
    IF channel NOT IN ('instagram','facebook','tiktok','snapchat','youtube','linkedin','x') THEN RAISE EXCEPTION 'MARKETING:INVALID_DESTINATION'; END IF;
    -- One execution per creative version AND destination; repeat scheduling updates it.
    SELECT ex.publication_id INTO pub FROM public.alkhoyool_marketing_execution ex WHERE ex.kind='organic' AND ex.subject_id=c.id AND ex.revision=(snapshot->>'round')::integer AND ex.destination=channel FOR UPDATE;
    IF pub IS NOT NULL AND EXISTS(SELECT 1 FROM public.alkhoyool_marketing_execution ex WHERE ex.publication_id=pub AND ex.status IN ('processing','submitted','succeeded')) THEN RAISE EXCEPTION 'MARKETING:ALREADY_SUBMITTED'; END IF;
    IF pub IS NULL THEN
      INSERT INTO public.mos_publications(content_id,campaign_id,platform,caption,scheduled_at,status,file_id,hold_reason,hold_detail)
        VALUES(c.id,c.campaign_id,channel,snapshot->>'caption',(p_payload->>'scheduled_at')::timestamptz,'scheduled',(snapshot->'files'->0->>'file_id')::uuid,'account_not_connected','Connect an independent destination account and publishing service.') RETURNING mos_publications.id INTO pub;
      INSERT INTO public.alkhoyool_marketing_execution(kind,subject_id,campaign_id,content_id,publication_id,revision,destination,status,reason,snapshot)
        VALUES('organic',c.id,c.campaign_id,c.id,pub,(snapshot->>'round')::integer,channel,'blocked','account_not_connected',snapshot||jsonb_build_object('scheduled_at',p_payload->>'scheduled_at','platform',channel));
    ELSE
      UPDATE public.mos_publications mp SET scheduled_at=(p_payload->>'scheduled_at')::timestamptz,status='scheduled',hold_reason='account_not_connected' WHERE mp.id=pub;
      UPDATE public.alkhoyool_marketing_execution ex SET status='blocked',reason='account_not_connected',snapshot=snapshot||jsonb_build_object('scheduled_at',p_payload->>'scheduled_at','platform',channel),updated_at=now() WHERE ex.publication_id=pub;
    END IF;
    RETURN jsonb_build_object('id',pub);
  ELSIF p_action='execution_cancel' THEN
    IF EXISTS(SELECT 1 FROM public.alkhoyool_marketing_execution ex WHERE ex.id=id AND ex.status IN ('processing','submitted','succeeded')) THEN RAISE EXCEPTION 'MARKETING:ALREADY_SUBMITTED'; END IF;
    UPDATE public.alkhoyool_marketing_execution ex SET status='cancelled',updated_at=now() WHERE ex.id=id;
    UPDATE public.mos_publications mp SET status='cancelled' WHERE mp.id IN (SELECT ex.publication_id FROM public.alkhoyool_marketing_execution ex WHERE ex.id=id);
    RETURN '{}'::jsonb;
  ELSIF p_action='execution_retry' THEN
    -- No credentials configured: retries remain visibly blocked, never pretend success.
    UPDATE public.alkhoyool_marketing_execution ex SET status='blocked',reason=CASE WHEN ex.kind='organic' THEN 'account_not_connected' ELSE 'meta_not_configured' END,updated_at=now() WHERE ex.id=id AND ex.status IN ('blocked','failed','cancelled');
    RETURN '{}'::jsonb;
  ELSIF p_action='task_assign' THEN
    IF NULLIF(p_payload->>'user_id','') IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.users u WHERE u.id=(p_payload->>'user_id')::uuid AND u.is_active) THEN RAISE EXCEPTION 'MARKETING:INVALID_OWNER'; END IF;
    UPDATE public.workflow_role_tasks wt SET assignee_user_id=NULLIF(p_payload->>'user_id','')::uuid,due_at=COALESCE(NULLIF(p_payload->>'due_at','')::timestamptz,wt.due_at),blocked=COALESCE((p_payload->>'blocked')::boolean,false),blocked_reason=NULLIF(p_payload->>'blocked_reason','') WHERE wt.id=id AND wt.status='open';
    RETURN '{}'::jsonb;
  ELSE RAISE EXCEPTION 'MARKETING:UNKNOWN_ACTION';
  END IF;
END $fn$;
REVOKE ALL ON FUNCTION public.alkhoyool_marketing(text,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.alkhoyool_marketing(text,jsonb) TO authenticated;
GRANT SELECT,INSERT,UPDATE ON public.mos_campaigns,public.mos_content,public.workflow_role_tasks,public.mos_content_versions,public.mos_content_approvals,public.mos_content_events,public.mos_completion_events,public.mos_assets,public.mos_asset_links,public.mos_comments,public.mos_publications TO authenticated;
GRANT SELECT ON public.mos_content_types,public.workflows,public.workflow_versions,public.mos_platform_accounts TO authenticated;
NOTIFY pgrst,'reload schema';

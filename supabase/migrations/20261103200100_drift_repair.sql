-- Three objects on the test company still hold the forms its first files had (commit 039c41c):
-- the two Meta services link to one fixed ad account and label a campaign with the source company's
-- name, and the client-summary job posts to another deployment's address. Later edits to those
-- applied files (138d18a, a613685) fixed them only for databases built afterwards, such as Mena.
-- The schema fingerprint (scripts/fleet/lib/fingerprint.mjs) found these three, and only these,
-- different between the two companies on 2026-11-02.
--
-- This file restates the current definitions, copied unchanged from 20261007100044, 20261007105121
-- and 20261018230000, so every company ends with the same objects. Where they already match
-- (Mena, a new company) nothing changes: the functions are replaced by identical text, and the job
-- is altered only when its command differs, keeping its id and run history. No company data.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.app_meta_campaign_service(p_action text,p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $fn$
DECLARE c public.mos_campaigns; j public.app_meta_campaign_drafts; claimed boolean:=false; campaign uuid;
BEGIN
  campaign := (p_payload->>'campaign_id')::uuid;
  -- All transitions use the same lock order, and only this service may mutate receipts.
  SELECT * INTO STRICT c FROM public.mos_campaigns WHERE id=campaign AND archived_at IS NULL FOR UPDATE;
  IF p_action='begin' THEN
    SELECT * INTO j FROM public.app_meta_campaign_drafts WHERE campaign_id=campaign FOR UPDATE;
    IF NOT FOUND THEN
      IF EXISTS(SELECT 1 FROM public.app_marketing_execution WHERE campaign_id=campaign AND kind='meta_structure' AND external_id IS NOT NULL) THEN
        RAISE EXCEPTION 'META:EXISTING_CAMPAIGN';
      END IF;
      IF c.objective NOT IN ('leads','awareness','traffic','visits','engagement','sales') OR NULLIF(btrim(c.name),'') IS NULL THEN
        RAISE EXCEPTION 'META:UNSUPPORTED_CAMPAIGN';
      END IF;
      INSERT INTO public.app_meta_campaign_drafts(campaign_id,snapshot,status)
      VALUES(campaign,jsonb_build_object('name',left(btrim(c.name),100)||' [AK-'||campaign::text||']','objective',c.objective),'attempted') RETURNING * INTO j;
      claimed:=true;
    ELSIF j.status='rejected' AND COALESCE((p_payload->>'retry')::boolean,false) AND j.attempts<5 THEN
      UPDATE public.app_meta_campaign_drafts SET status='attempted',attempt_token=gen_random_uuid(),attempts=attempts+1,reason=NULL,updated_at=now()
      WHERE campaign_id=campaign RETURNING * INTO j;
      claimed:=true;
    END IF;
    IF claimed THEN
      UPDATE public.app_marketing_execution SET status='processing',reason='meta_paused_creation',attempts=j.attempts,updated_at=now()
      WHERE campaign_id=campaign AND kind='meta_structure' AND destination='meta';
    END IF;
    RETURN to_jsonb(j)||jsonb_build_object('claimed',claimed);
  END IF;
  SELECT * INTO STRICT j FROM public.app_meta_campaign_drafts WHERE campaign_id=campaign FOR UPDATE;
  IF j.attempt_token<>(p_payload->>'attempt_token')::uuid OR p_payload->>'attempt_token' IS NULL THEN RAISE EXCEPTION 'META:STALE_ATTEMPT'; END IF;
  IF p_action='record_id' THEN
    IF j.status='rejected' OR COALESCE(p_payload->>'provider_id','') !~ '^[0-9]+$' OR (j.provider_id IS NOT NULL AND j.provider_id<>p_payload->>'provider_id') THEN RAISE EXCEPTION 'META:ID_CONFLICT'; END IF;
    UPDATE public.app_meta_campaign_drafts SET provider_id=p_payload->>'provider_id',updated_at=now() WHERE campaign_id=campaign RETURNING * INTO j;
  ELSIF p_action='complete' THEN
    IF p_payload->>'provider_status' IS DISTINCT FROM 'PAUSED' OR NULLIF(p_payload->>'provider_id','') IS NULL
      OR j.status='rejected' OR (j.provider_id IS NOT NULL AND j.provider_id<>p_payload->>'provider_id') THEN RAISE EXCEPTION 'META:PAUSED_EVIDENCE_REQUIRED'; END IF;
    UPDATE public.app_meta_campaign_drafts SET status='created',provider_id=p_payload->>'provider_id',reason=NULL,checked_at=now(),updated_at=now()
      WHERE campaign_id=campaign RETURNING * INTO j;
    UPDATE public.app_marketing_execution SET status='succeeded',reason='meta_campaign_paused',external_id=j.provider_id,
      external_url='https://adsmanager.facebook.com/adsmanager/manage/campaigns?act='||(p_payload->>'ad_account_id')||'&selected_campaign_ids='||j.provider_id,
      published_at=NULL,updated_at=now() WHERE campaign_id=campaign AND kind='meta_structure' AND destination='meta';
  ELSIF p_action IN ('uncertain','reject') THEN
    IF p_action='reject' AND (j.status NOT IN ('attempted','uncertain') OR j.provider_id IS NOT NULL) THEN RAISE EXCEPTION 'META:REJECTION_NOT_SAFE'; END IF;
    UPDATE public.app_meta_campaign_drafts SET status=CASE WHEN p_action='reject' THEN 'rejected' ELSE 'uncertain' END,
      reason=p_payload->>'reason',updated_at=now() WHERE campaign_id=campaign RETURNING * INTO j;
    UPDATE public.app_marketing_execution SET status=CASE WHEN p_action='reject' THEN 'failed' ELSE 'submitted' END,
      reason=CASE WHEN p_action='reject' THEN 'meta_creation_rejected' ELSE 'meta_creation_uncertain' END,updated_at=now()
      WHERE campaign_id=campaign AND kind='meta_structure' AND destination='meta';
  ELSE RAISE EXCEPTION 'META:UNKNOWN_ACTION';
  END IF;
  RETURN to_jsonb(j);
END $fn$;
REVOKE ALL ON FUNCTION public.app_meta_campaign_service(text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.app_meta_campaign_service(text,jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.app_meta_workflow_service(p_action text,p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $$
DECLARE cid uuid:=(p_payload->>'campaign_id')::uuid; p public.app_meta_workflows;
 s public.app_meta_workflow_steps; item jsonb; claimed boolean:=false; frozen boolean:=false; expected text; node text; eid uuid; local_set uuid; local_ad uuid;
BEGIN
 PERFORM 1 FROM public.mos_campaigns WHERE id=cid AND archived_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'META:CAMPAIGN_UNAVAILABLE';END IF;
 IF p_action='prepare' THEN
  IF jsonb_typeof(p_payload->'plan') IS DISTINCT FROM 'object' OR jsonb_typeof(p_payload->'steps') IS DISTINCT FROM 'array' OR jsonb_array_length(p_payload->'steps')<1 OR jsonb_array_length(p_payload->'steps')>300 THEN RAISE EXCEPTION 'META:INVALID_PLAN';END IF;
  SELECT * INTO p FROM public.app_meta_workflows WHERE campaign_id=cid FOR UPDATE;
  frozen:=EXISTS(SELECT 1 FROM public.app_meta_workflow_steps WHERE campaign_id=cid AND state<>'pending');
  IF frozen THEN
   -- Append approved content without changing settings, completed assets or receipts.
   IF (p.plan-'content') IS DISTINCT FROM ((p_payload->'plan')-'content')
    OR EXISTS(SELECT 1 FROM jsonb_array_elements(p.plan->'content') old WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p_payload->'plan'->'content') new WHERE new.value=old.value))
    OR EXISTS(SELECT 1 FROM public.app_meta_workflow_steps old WHERE old.campaign_id=cid AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p_payload->'steps') new WHERE new.value=old.definition))
    THEN RAISE EXCEPTION 'META:PLAN_FROZEN';END IF;
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.app_meta_campaign_drafts WHERE campaign_id=cid AND status='created' AND provider_id=p_payload->'plan'->>'metaCampaignId') THEN RAISE EXCEPTION 'META:CAMPAIGN_NOT_VERIFIED';END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(p_payload->'plan'->'content') LOOP
   IF NOT EXISTS(SELECT 1 FROM public.mos_content c WHERE id=(item->>'id')::uuid AND campaign_id=cid AND archived_at IS NULL AND data->'app_approval'=item->'approval'
    AND data->>'caption_confirmed_text'=data->>'caption' AND NOT EXISTS(SELECT 1 FROM public.workflow_role_tasks wt WHERE wt.status='open' AND ((wt.subject_table='mos_content' AND wt.subject_id=c.id) OR (wt.subject_table='mos_content_rows' AND wt.subject_id=c.row_id)))) THEN RAISE EXCEPTION 'META:APPROVAL_CHANGED';END IF;
  END LOOP;
  SELECT id INTO eid FROM public.mos_campaign_executions WHERE campaign_id=cid AND platform='meta' AND platform_campaign_id=p_payload->'plan'->>'metaCampaignId' AND archived_at IS NULL;
  IF eid IS NULL THEN
   INSERT INTO public.mos_campaign_executions(campaign_id,platform,label,status,source,platform_campaign_id,platform_settings)
    VALUES(cid,'meta','Paused '||(p_payload->'plan'->>'metaCampaignId'),'paused','api',p_payload->'plan'->>'metaCampaignId',p_payload->'plan'->'settings') RETURNING id INTO eid;
  END IF;
  INSERT INTO public.app_meta_workflows(campaign_id,execution_id,plan) VALUES(cid,eid,p_payload->'plan')
   ON CONFLICT(campaign_id) DO UPDATE SET plan=EXCLUDED.plan,updated_at=now();
  IF NOT frozen THEN DELETE FROM public.app_meta_workflow_steps WHERE campaign_id=cid;END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(p_payload->'steps') LOOP
   INSERT INTO public.app_meta_workflow_steps(campaign_id,step_key,definition) VALUES(cid,item->>'key',item) ON CONFLICT(campaign_id,step_key) DO NOTHING;
  END LOOP;
  RETURN jsonb_build_object('prepared',true);
 END IF;
 SELECT * INTO STRICT p FROM public.app_meta_workflows WHERE campaign_id=cid FOR UPDATE;
 SELECT * INTO STRICT s FROM public.app_meta_workflow_steps WHERE campaign_id=cid AND step_key=p_payload->>'key' FOR UPDATE;
 -- No stale approval is allowed to continue building creatives/ads.
 FOR item IN SELECT value FROM jsonb_array_elements(p.plan->'content') LOOP
  IF NOT EXISTS(SELECT 1 FROM public.mos_content c WHERE id=(item->>'id')::uuid AND campaign_id=cid AND archived_at IS NULL AND data->'app_approval'=item->'approval' AND data->>'caption'=item->>'caption'
   AND data->>'caption_confirmed_text'=data->>'caption' AND NOT EXISTS(SELECT 1 FROM public.workflow_role_tasks wt WHERE wt.status='open' AND ((wt.subject_table='mos_content' AND wt.subject_id=c.id) OR (wt.subject_table='mos_content_rows' AND wt.subject_id=c.row_id)))) THEN RAISE EXCEPTION 'META:APPROVAL_CHANGED';END IF;
 END LOOP;
 IF p_action='claim' THEN
  IF s.reason ~ '^meta_rate_limit_[0-9]+$' AND s.checked_at+make_interval(secs=>LEAST(86400,substring(s.reason from '[0-9]+$')::integer))>now() THEN RAISE EXCEPTION 'META:RATE_LIMIT';END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements_text(s.definition->'depends') d WHERE NOT EXISTS(SELECT 1 FROM public.app_meta_workflow_steps x WHERE x.campaign_id=cid AND x.step_key=d.value AND x.state='created')) THEN RAISE EXCEPTION 'META:DEPENDENCY_PENDING';END IF;
  IF s.state='pending' OR (s.state='rejected' AND COALESCE((p_payload->>'retry')::boolean,false) AND s.attempts<5) THEN
   UPDATE public.app_meta_workflow_steps SET state='attempted',attempt_token=gen_random_uuid(),attempts=attempts+1,reason=NULL
    WHERE campaign_id=cid AND step_key=s.step_key RETURNING * INTO s;claimed:=true;
  END IF;
  RETURN to_jsonb(s)||jsonb_build_object('claimed',claimed);
 END IF;
 IF p_action<>'finish' OR s.attempt_token IS DISTINCT FROM (p_payload->>'token')::uuid OR s.state='pending' THEN RAISE EXCEPTION 'META:STALE_ATTEMPT';END IF;
 expected:=p_payload->>'state';node:=p_payload->>'provider_id';
 IF expected NOT IN('attempted','uncertain','rejected','created') THEN RAISE EXCEPTION 'META:INVALID_STATE';END IF;
 IF s.provider_id IS NOT NULL AND node IS NOT NULL AND s.provider_id<>node THEN RAISE EXCEPTION 'META:PROVIDER_CONFLICT';END IF;
 IF expected='rejected' AND (s.provider_id IS NOT NULL OR COALESCE(p_payload->>'reason','') !~ '^meta_error_(10|100|190|200)_') THEN RAISE EXCEPTION 'META:UNCONFIRMED_REJECTION';END IF;
 IF expected='created' THEN
  IF COALESCE(node,s.provider_id) IS NULL OR jsonb_typeof(p_payload->'evidence') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'META:EVIDENCE_REQUIRED';END IF;
  IF s.definition->>'kind' IN('adset','ad') AND p_payload->'evidence'->>'status' IS DISTINCT FROM 'PAUSED' THEN RAISE EXCEPTION 'META:PAUSED_REQUIRED';END IF;
 END IF;
 UPDATE public.app_meta_workflow_steps SET state=expected,provider_id=COALESCE(node,provider_id),evidence=COALESCE(p_payload->'evidence',evidence),reason=p_payload->>'reason',checked_at=now()
  WHERE campaign_id=cid AND step_key=s.step_key RETURNING * INTO s;
 IF expected='created' AND s.definition->>'kind'='adset' THEN
  INSERT INTO public.mos_ad_sets(execution_id,name,platform_adset_id,status,placement_variant,pair_id)
   VALUES(p.execution_id,s.definition->>'name',s.provider_id,'paused',CASE WHEN s.definition->>'variant'='feed' THEN 'feed' ELSE 'story' END,cid)
   ON CONFLICT(platform_adset_id) WHERE platform_adset_id IS NOT NULL AND archived_at IS NULL DO UPDATE SET status='paused',updated_at=now()
    WHERE mos_ad_sets.execution_id=EXCLUDED.execution_id RETURNING id INTO local_set;
  IF local_set IS NULL THEN RAISE EXCEPTION 'META:LOCAL_PARENT_CONFLICT';END IF;
 END IF;
 IF expected='created' AND s.definition->>'kind'='ad' THEN
  SELECT a.id INTO STRICT local_set FROM public.mos_ad_sets a JOIN public.app_meta_workflow_steps d ON d.provider_id=a.platform_adset_id
   WHERE d.campaign_id=cid AND d.step_key=s.definition->'depends'->>0 AND a.execution_id=p.execution_id AND a.archived_at IS NULL;
  SELECT value INTO STRICT item FROM jsonb_array_elements(p.plan->'content') WHERE value->>'id'=s.definition->>'contentId';
  INSERT INTO public.mos_execution_ads(execution_id,content_id,label,status,creative,platform_ad_id,ad_set_id,placement_variant,pair_id,activated_at)
   VALUES(p.execution_id,(item->>'id')::uuid,item->>'title','paused',jsonb_build_object('caption',item->>'caption','approval',item->'approval','media',item->'media'->(s.definition->>'variant')),s.provider_id,local_set,
    CASE WHEN s.definition->>'variant'='feed' THEN 'feed' ELSE 'story' END,(item->>'id')::uuid,NULL)
   ON CONFLICT(platform_ad_id) WHERE platform_ad_id IS NOT NULL AND archived_at IS NULL DO UPDATE SET status='paused',updated_at=now()
    WHERE mos_execution_ads.execution_id=EXCLUDED.execution_id AND mos_execution_ads.ad_set_id=EXCLUDED.ad_set_id RETURNING id INTO local_ad;
  IF local_ad IS NULL THEN RAISE EXCEPTION 'META:LOCAL_PARENT_CONFLICT';END IF;
 END IF;
 IF expected='created' AND s.definition->>'kind'='ad' AND NOT EXISTS(
  SELECT 1 FROM public.app_meta_workflow_steps x WHERE x.campaign_id=cid AND x.definition->>'kind'='ad' AND x.definition->>'contentId'=s.definition->>'contentId' AND x.state<>'created') THEN
  UPDATE public.app_marketing_execution e SET status='succeeded',reason=NULL,external_id=s.provider_id,
   external_url='https://adsmanager.facebook.com/adsmanager/manage/ads?act='||(p_payload->>'ad_account_id')||'&selected_ad_ids='||s.provider_id,published_at=NULL,updated_at=now()
   WHERE e.campaign_id=cid AND e.content_id=(s.definition->>'contentId')::uuid AND e.kind='meta_ad' AND e.revision=(SELECT (value->>'revision')::integer FROM jsonb_array_elements(p.plan->'content') WHERE value->>'id'=s.definition->>'contentId');
 END IF;
 RETURN to_jsonb(s);
END $$;
REVOKE ALL ON FUNCTION public.app_meta_workflow_service(text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.app_meta_workflow_service(text,jsonb) TO service_role;

DO $repair$
DECLARE job bigint; wanted text := $job$
  select net.http_post(
    url:=rtrim((select decrypted_secret from vault.decrypted_secrets where name='app_origin'),'/')||'/api/client-summary-worker',
    headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||
      (select decrypted_secret from vault.decrypted_secrets where name='client_summary_worker_secret')),
    body:='{}'::jsonb, timeout_milliseconds:=300000)
  where exists (select 1 from public.app_client_summary_queue where next_at <= now() and (claimed_at is null or claimed_at < now() - interval '10 minutes'))
    and exists (select 1 from vault.decrypted_secrets where name='client_summary_worker_secret')
    and exists (select 1 from vault.decrypted_secrets where name='app_origin');
$job$;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN RETURN; END IF;
  SELECT jobid INTO job FROM cron.job WHERE jobname = 'app-client-summary-worker';
  IF job IS NOT NULL AND (SELECT j.command FROM cron.job j WHERE j.jobid = job) IS DISTINCT FROM wanted THEN
    PERFORM cron.alter_job(job, command := wanted);
  END IF;
END $repair$;

COMMIT;

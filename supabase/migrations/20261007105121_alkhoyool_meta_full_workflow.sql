-- Explicit, paused-only advertising preparation. Never starts background workers.
CREATE TABLE public.alkhoyool_meta_workflows (
 campaign_id uuid PRIMARY KEY REFERENCES public.mos_campaigns(id) ON DELETE RESTRICT,
 execution_id uuid NOT NULL REFERENCES public.mos_campaign_executions(id) ON DELETE RESTRICT,
 plan jsonb NOT NULL CHECK(jsonb_typeof(plan)='object'),
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.alkhoyool_meta_workflow_steps (
 campaign_id uuid NOT NULL REFERENCES public.alkhoyool_meta_workflows(campaign_id) ON DELETE RESTRICT,
 step_key text NOT NULL,definition jsonb NOT NULL,
 state text NOT NULL DEFAULT 'pending' CHECK(state IN('pending','attempted','uncertain','rejected','created')),
 attempt_token uuid,attempts integer NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5),
 provider_id text,evidence jsonb,reason text,checked_at timestamptz,
 PRIMARY KEY(campaign_id,step_key),
 CHECK(provider_id IS NULL OR provider_id ~ '^[A-Za-z0-9_-]{1,100}$')
);
ALTER TABLE public.alkhoyool_meta_workflows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.alkhoyool_meta_workflow_steps ENABLE ROW LEVEL SECURITY;
CREATE POLICY meta_workflow_admin_read ON public.alkhoyool_meta_workflows FOR SELECT TO authenticated USING(alkhoyool_private.is_foundation_administrator());
CREATE POLICY meta_step_admin_read ON public.alkhoyool_meta_workflow_steps FOR SELECT TO authenticated USING(alkhoyool_private.is_foundation_administrator());
REVOKE ALL ON public.alkhoyool_meta_workflows,public.alkhoyool_meta_workflow_steps FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.alkhoyool_meta_workflows,public.alkhoyool_meta_workflow_steps TO authenticated;
GRANT ALL ON public.alkhoyool_meta_workflows,public.alkhoyool_meta_workflow_steps TO service_role;

CREATE FUNCTION public.alkhoyool_meta_workflow_service(p_action text,p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $$
DECLARE cid uuid:=(p_payload->>'campaign_id')::uuid; p public.alkhoyool_meta_workflows;
 s public.alkhoyool_meta_workflow_steps; item jsonb; claimed boolean:=false; frozen boolean:=false; expected text; node text; eid uuid; local_set uuid; local_ad uuid;
BEGIN
 PERFORM 1 FROM public.mos_campaigns WHERE id=cid AND archived_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'META:CAMPAIGN_UNAVAILABLE';END IF;
 IF p_action='prepare' THEN
  IF jsonb_typeof(p_payload->'plan') IS DISTINCT FROM 'object' OR jsonb_typeof(p_payload->'steps') IS DISTINCT FROM 'array' OR jsonb_array_length(p_payload->'steps')<1 OR jsonb_array_length(p_payload->'steps')>300 THEN RAISE EXCEPTION 'META:INVALID_PLAN';END IF;
  SELECT * INTO p FROM public.alkhoyool_meta_workflows WHERE campaign_id=cid FOR UPDATE;
  frozen:=EXISTS(SELECT 1 FROM public.alkhoyool_meta_workflow_steps WHERE campaign_id=cid AND state<>'pending');
  IF frozen THEN
   -- Append approved content without changing settings, completed assets or receipts.
   IF (p.plan-'content') IS DISTINCT FROM ((p_payload->'plan')-'content')
    OR EXISTS(SELECT 1 FROM jsonb_array_elements(p.plan->'content') old WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p_payload->'plan'->'content') new WHERE new.value=old.value))
    OR EXISTS(SELECT 1 FROM public.alkhoyool_meta_workflow_steps old WHERE old.campaign_id=cid AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p_payload->'steps') new WHERE new.value=old.definition))
    THEN RAISE EXCEPTION 'META:PLAN_FROZEN';END IF;
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.alkhoyool_meta_campaign_drafts WHERE campaign_id=cid AND status='created' AND provider_id=p_payload->'plan'->>'metaCampaignId') THEN RAISE EXCEPTION 'META:CAMPAIGN_NOT_VERIFIED';END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(p_payload->'plan'->'content') LOOP
   IF NOT EXISTS(SELECT 1 FROM public.mos_content c WHERE id=(item->>'id')::uuid AND campaign_id=cid AND archived_at IS NULL AND data->'alk_approval'=item->'approval'
    AND data->>'caption_confirmed_text'=data->>'caption' AND NOT EXISTS(SELECT 1 FROM public.workflow_role_tasks wt WHERE wt.status='open' AND ((wt.subject_table='mos_content' AND wt.subject_id=c.id) OR (wt.subject_table='mos_content_rows' AND wt.subject_id=c.row_id)))) THEN RAISE EXCEPTION 'META:APPROVAL_CHANGED';END IF;
  END LOOP;
  SELECT id INTO eid FROM public.mos_campaign_executions WHERE campaign_id=cid AND platform='meta' AND platform_campaign_id=p_payload->'plan'->>'metaCampaignId' AND archived_at IS NULL;
  IF eid IS NULL THEN
   INSERT INTO public.mos_campaign_executions(campaign_id,platform,label,status,source,platform_campaign_id,platform_settings)
    VALUES(cid,'meta','Alkhoyool paused '||(p_payload->'plan'->>'metaCampaignId'),'paused','api',p_payload->'plan'->>'metaCampaignId',p_payload->'plan'->'settings') RETURNING id INTO eid;
  END IF;
  INSERT INTO public.alkhoyool_meta_workflows(campaign_id,execution_id,plan) VALUES(cid,eid,p_payload->'plan')
   ON CONFLICT(campaign_id) DO UPDATE SET plan=EXCLUDED.plan,updated_at=now();
  IF NOT frozen THEN DELETE FROM public.alkhoyool_meta_workflow_steps WHERE campaign_id=cid;END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(p_payload->'steps') LOOP
   INSERT INTO public.alkhoyool_meta_workflow_steps(campaign_id,step_key,definition) VALUES(cid,item->>'key',item) ON CONFLICT(campaign_id,step_key) DO NOTHING;
  END LOOP;
  RETURN jsonb_build_object('prepared',true);
 END IF;
 SELECT * INTO STRICT p FROM public.alkhoyool_meta_workflows WHERE campaign_id=cid FOR UPDATE;
 SELECT * INTO STRICT s FROM public.alkhoyool_meta_workflow_steps WHERE campaign_id=cid AND step_key=p_payload->>'key' FOR UPDATE;
 -- No stale approval is allowed to continue building creatives/ads.
 FOR item IN SELECT value FROM jsonb_array_elements(p.plan->'content') LOOP
  IF NOT EXISTS(SELECT 1 FROM public.mos_content c WHERE id=(item->>'id')::uuid AND campaign_id=cid AND archived_at IS NULL AND data->'alk_approval'=item->'approval' AND data->>'caption'=item->>'caption'
   AND data->>'caption_confirmed_text'=data->>'caption' AND NOT EXISTS(SELECT 1 FROM public.workflow_role_tasks wt WHERE wt.status='open' AND ((wt.subject_table='mos_content' AND wt.subject_id=c.id) OR (wt.subject_table='mos_content_rows' AND wt.subject_id=c.row_id)))) THEN RAISE EXCEPTION 'META:APPROVAL_CHANGED';END IF;
 END LOOP;
 IF p_action='claim' THEN
  IF s.reason ~ '^meta_rate_limit_[0-9]+$' AND s.checked_at+make_interval(secs=>LEAST(86400,substring(s.reason from '[0-9]+$')::integer))>now() THEN RAISE EXCEPTION 'META:RATE_LIMIT';END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements_text(s.definition->'depends') d WHERE NOT EXISTS(SELECT 1 FROM public.alkhoyool_meta_workflow_steps x WHERE x.campaign_id=cid AND x.step_key=d.value AND x.state='created')) THEN RAISE EXCEPTION 'META:DEPENDENCY_PENDING';END IF;
  IF s.state='pending' OR (s.state='rejected' AND COALESCE((p_payload->>'retry')::boolean,false) AND s.attempts<5) THEN
   UPDATE public.alkhoyool_meta_workflow_steps SET state='attempted',attempt_token=gen_random_uuid(),attempts=attempts+1,reason=NULL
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
 UPDATE public.alkhoyool_meta_workflow_steps SET state=expected,provider_id=COALESCE(node,provider_id),evidence=COALESCE(p_payload->'evidence',evidence),reason=p_payload->>'reason',checked_at=now()
  WHERE campaign_id=cid AND step_key=s.step_key RETURNING * INTO s;
 IF expected='created' AND s.definition->>'kind'='adset' THEN
  INSERT INTO public.mos_ad_sets(execution_id,name,platform_adset_id,status,placement_variant,pair_id)
   VALUES(p.execution_id,s.definition->>'name',s.provider_id,'paused',CASE WHEN s.definition->>'variant'='feed' THEN 'feed' ELSE 'story' END,cid)
   ON CONFLICT(platform_adset_id) WHERE platform_adset_id IS NOT NULL AND archived_at IS NULL DO UPDATE SET status='paused',updated_at=now()
    WHERE mos_ad_sets.execution_id=EXCLUDED.execution_id RETURNING id INTO local_set;
  IF local_set IS NULL THEN RAISE EXCEPTION 'META:LOCAL_PARENT_CONFLICT';END IF;
 END IF;
 IF expected='created' AND s.definition->>'kind'='ad' THEN
  SELECT a.id INTO STRICT local_set FROM public.mos_ad_sets a JOIN public.alkhoyool_meta_workflow_steps d ON d.provider_id=a.platform_adset_id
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
  SELECT 1 FROM public.alkhoyool_meta_workflow_steps x WHERE x.campaign_id=cid AND x.definition->>'kind'='ad' AND x.definition->>'contentId'=s.definition->>'contentId' AND x.state<>'created') THEN
  UPDATE public.alkhoyool_marketing_execution e SET status='succeeded',reason=NULL,external_id=s.provider_id,
   external_url='https://adsmanager.facebook.com/adsmanager/manage/ads?act=1516717759052853&selected_ad_ids='||s.provider_id,published_at=NULL,updated_at=now()
   WHERE e.campaign_id=cid AND e.content_id=(s.definition->>'contentId')::uuid AND e.kind='meta_ad' AND e.revision=(SELECT (value->>'revision')::integer FROM jsonb_array_elements(p.plan->'content') WHERE value->>'id'=s.definition->>'contentId');
 END IF;
 RETURN to_jsonb(s);
END $$;
REVOKE ALL ON FUNCTION public.alkhoyool_meta_workflow_service(text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.alkhoyool_meta_workflow_service(text,jsonb) TO service_role;

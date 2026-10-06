-- Instagram-only service queue. Does not enable a worker or make HTTP requests.
CREATE TABLE public.alkhoyool_instagram_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  execution_id uuid NOT NULL REFERENCES public.alkhoyool_marketing_execution(id),
  content_id uuid NOT NULL REFERENCES public.mos_content(id),
  publication_id uuid NOT NULL REFERENCES public.mos_publications(id),
  snapshot jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','publishing','scheduled','posted','uncertain','error','cancelling','cancelled')),
  lease_token uuid, lease_until timestamptz,
  create_attempted_at timestamptz,
  cancel_requested_at timestamptz,
  provider_id text, provider_status text, error text,
  next_check_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX alkhoyool_instagram_one_active ON public.alkhoyool_instagram_jobs(execution_id) WHERE status<>'cancelled';
CREATE INDEX alkhoyool_instagram_due ON public.alkhoyool_instagram_jobs(next_check_at) WHERE status NOT IN ('posted','cancelled');
ALTER TABLE public.alkhoyool_instagram_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.alkhoyool_instagram_jobs FROM PUBLIC,anon,authenticated;
GRANT ALL ON public.alkhoyool_instagram_jobs TO service_role;

CREATE FUNCTION public.alkhoyool_instagram_authorize() RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $$
  SELECT alkhoyool_private.is_foundation_administrator()
$$;
REVOKE ALL ON FUNCTION public.alkhoyool_instagram_authorize() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.alkhoyool_instagram_authorize() TO authenticated;

-- This RPC is not accessible to browser JWTs. All transitions use compare-and-set leases.
CREATE FUNCTION public.alkhoyool_instagram_service(p_action text,p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $fn$
DECLARE
  e public.alkhoyool_marketing_execution; c public.mos_content; j public.alkhoyool_instagram_jobs;
  account_id uuid; content_uuid uuid; next_status text; ext_url text; posted timestamptz;
BEGIN
  IF p_action='account' THEN
    INSERT INTO public.mos_platform_accounts(platform,handle,label_ar,label_en,is_connected,can_publish,can_read_metrics,bundle_account_id,bundle_account_type,bundle_synced_at)
    VALUES('instagram','alkhoyool_ar','الخيول العربية','Alkhoyool',COALESCE((p_payload->>'connected')::boolean,false),COALESCE((p_payload->>'connected')::boolean,false),false,'a464979c-70b6-4948-9bb2-99a855a1d73c','INSTAGRAM',now())
    ON CONFLICT(platform,handle) DO UPDATE SET is_connected=EXCLUDED.is_connected,can_publish=EXCLUDED.can_publish,bundle_account_id=EXCLUDED.bundle_account_id,bundle_account_type='INSTAGRAM',bundle_synced_at=now(),archived_at=NULL
    RETURNING id INTO account_id;
    RETURN jsonb_build_object('account_id',account_id);
  ELSIF p_action='enqueue' THEN
    SELECT ex.content_id INTO STRICT content_uuid FROM public.alkhoyool_marketing_execution ex WHERE ex.publication_id=(p_payload->>'publication_id')::uuid AND ex.kind='organic';
    -- Same lock order as the existing schedule/revision RPC.
    SELECT * INTO STRICT c FROM public.mos_content WHERE id=content_uuid FOR UPDATE;
    SELECT * INTO STRICT e FROM public.alkhoyool_marketing_execution WHERE publication_id=(p_payload->>'publication_id')::uuid AND kind='organic' FOR UPDATE;
    SELECT * INTO j FROM public.alkhoyool_instagram_jobs WHERE execution_id=e.id AND status<>'cancelled';
    IF j.id IS NOT NULL THEN RETURN to_jsonb(j); END IF;
    IF e.status NOT IN ('blocked','queued','failed') OR c.purpose='paid' OR c.data->'alk_approval' IS NULL
      OR (e.snapshot-'scheduled_at'-'platform'-'account_id') IS DISTINCT FROM c.data->'alk_approval'
      OR EXISTS(SELECT 1 FROM public.workflow_role_tasks t WHERE t.status='open' AND ((t.subject_table='mos_content' AND t.subject_id=c.id) OR (t.subject_table='mos_content_rows' AND t.subject_id=c.row_id))) THEN
      RAISE EXCEPTION 'INSTAGRAM:FINAL_APPROVAL_REQUIRED';
    END IF;
    IF e.snapshot->>'platform'<>'instagram' OR NOT EXISTS(SELECT 1 FROM public.mos_platform_accounts a WHERE a.id=(e.snapshot->>'account_id')::uuid AND a.platform='instagram' AND a.handle='alkhoyool_ar' AND a.bundle_account_id='a464979c-70b6-4948-9bb2-99a855a1d73c' AND a.is_connected AND a.can_publish AND a.archived_at IS NULL) THEN
      RAISE EXCEPTION 'INSTAGRAM:INVALID_ACCOUNT';
    END IF;
    IF (e.snapshot->>'scheduled_at')::timestamptz < now()+interval '2 minutes' THEN RAISE EXCEPTION 'INSTAGRAM:SCHEDULE_AT_LEAST_TWO_MINUTES_AHEAD'; END IF;
    INSERT INTO public.alkhoyool_instagram_jobs(execution_id,content_id,publication_id,snapshot) VALUES(e.id,e.content_id,e.publication_id,e.snapshot) RETURNING * INTO j;
    UPDATE public.alkhoyool_marketing_execution SET status='queued',reason=NULL,updated_at=now() WHERE id=e.id;
    UPDATE public.mos_publications SET hold_reason=NULL,hold_detail=NULL,bundle_error=NULL,bundle_status=NULL,updated_at=now() WHERE id=e.publication_id;
    RETURN to_jsonb(j);
  ELSIF p_action='recheck' THEN
    UPDATE public.alkhoyool_instagram_jobs SET next_check_at=now(),
      status=CASE WHEN status='error' AND create_attempted_at IS NULL AND provider_id IS NULL THEN 'pending' ELSE status END
    WHERE id=(p_payload->>'id')::uuid AND (lease_until IS NULL OR lease_until<now());
    RETURN '{}'::jsonb;
  ELSIF p_action IN ('claim','cancel_claim') THEN
    SELECT * INTO j FROM public.alkhoyool_instagram_jobs
    WHERE (NULLIF(p_payload->>'id','') IS NULL OR id=(p_payload->>'id')::uuid)
      AND status NOT IN ('posted','cancelled') AND (lease_until IS NULL OR lease_until<now())
      AND (p_action='cancel_claim' OR (next_check_at<=now() AND (status<>'error' OR NULLIF(p_payload->>'id','') IS NOT NULL)))
    ORDER BY next_check_at,id FOR UPDATE SKIP LOCKED LIMIT 1;
    IF j.id IS NULL THEN RETURN 'null'::jsonb; END IF;
    UPDATE public.alkhoyool_instagram_jobs SET status=CASE WHEN p_action='cancel_claim' OR j.cancel_requested_at IS NOT NULL THEN 'cancelling' ELSE 'publishing' END,
      cancel_requested_at=CASE WHEN p_action='cancel_claim' THEN COALESCE(cancel_requested_at,now()) ELSE cancel_requested_at END,
      lease_token=gen_random_uuid(),lease_until=now()+interval '10 minutes',updated_at=now() WHERE id=j.id RETURNING * INTO j;
    UPDATE public.alkhoyool_marketing_execution SET status='processing',reason=NULL,attempts=attempts+1,updated_at=now() WHERE id=j.execution_id;
    RETURN to_jsonb(j);
  ELSIF p_action='attempt' THEN
    UPDATE public.alkhoyool_instagram_jobs SET create_attempted_at=now() WHERE id=(p_payload->>'id')::uuid AND lease_token=(p_payload->>'lease_token')::uuid AND lease_until>now() AND create_attempted_at IS NULL RETURNING * INTO j;
    IF j.id IS NULL THEN RAISE EXCEPTION 'INSTAGRAM:STALE_LEASE'; END IF;
    RETURN to_jsonb(j);
  ELSIF p_action='finish' THEN
    SELECT * INTO j FROM public.alkhoyool_instagram_jobs WHERE id=(p_payload->>'id')::uuid AND lease_token=(p_payload->>'lease_token')::uuid AND lease_until>now() FOR UPDATE;
    IF j.id IS NULL THEN RAISE EXCEPTION 'INSTAGRAM:STALE_LEASE'; END IF;
    next_status:=p_payload->>'status';
    IF next_status NOT IN ('scheduled','posted','uncertain','error','cancelled') THEN RAISE EXCEPTION 'INSTAGRAM:INVALID_STATE'; END IF;
    posted:=NULLIF(p_payload->>'published_at','')::timestamptz;
    IF next_status='posted' AND (p_payload->>'provider_status'<>'POSTED' OR posted IS NULL OR NULLIF(p_payload->>'provider_id','') IS NULL) THEN RAISE EXCEPTION 'INSTAGRAM:PUBLICATION_EVIDENCE_REQUIRED'; END IF;
    ext_url:=NULLIF(p_payload->>'external_url','');
    UPDATE public.alkhoyool_instagram_jobs SET status=next_status,provider_id=COALESCE(p_payload->>'provider_id',provider_id),provider_status=p_payload->>'provider_status',error=p_payload->>'error',lease_token=NULL,lease_until=NULL,next_check_at=now()+interval '5 minutes',updated_at=now() WHERE id=j.id;
    UPDATE public.alkhoyool_marketing_execution SET
      status=CASE next_status WHEN 'posted' THEN 'succeeded' WHEN 'scheduled' THEN 'submitted' WHEN 'cancelled' THEN 'cancelled' WHEN 'error' THEN 'failed' ELSE 'processing' END,
      reason=CASE WHEN next_status IN ('error','uncertain') THEN COALESCE(p_payload->>'error','provider_result_unconfirmed') ELSE NULL END,
      external_id=CASE WHEN next_status='cancelled' THEN NULL ELSE COALESCE(p_payload->>'provider_id',external_id) END,external_url=ext_url,published_at=posted,updated_at=now() WHERE id=j.execution_id;
    UPDATE public.mos_publications SET status=CASE next_status WHEN 'posted' THEN 'published' WHEN 'cancelled' THEN 'cancelled' ELSE 'scheduled' END,
      bundle_post_id=CASE WHEN next_status='cancelled' THEN NULL ELSE COALESCE(p_payload->>'provider_id',bundle_post_id) END,bundle_status=p_payload->>'provider_status',bundle_error=p_payload->>'error',
      hold_reason=CASE WHEN next_status IN ('error','uncertain') THEN next_status ELSE NULL END,hold_detail=p_payload->>'error',published_at=posted,external_url=ext_url,external_id=CASE WHEN next_status='cancelled' THEN NULL ELSE COALESCE(p_payload->>'provider_id',external_id) END,bundle_synced_at=now(),updated_at=now() WHERE id=j.publication_id;
    RETURN '{}'::jsonb;
  END IF;
  RAISE EXCEPTION 'INSTAGRAM:UNKNOWN_ACTION';
END $fn$;
REVOKE ALL ON FUNCTION public.alkhoyool_instagram_service(text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.alkhoyool_instagram_service(text,jsonb) TO service_role;

-- A saved handoff cannot be changed behind the provider's back. Cancel through the API first.
CREATE FUNCTION alkhoyool_private.instagram_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,storage,pg_temp AS $guard$
DECLARE blocked boolean; protected_changed boolean := false;
BEGIN
  IF TG_TABLE_NAME='alkhoyool_marketing_execution' THEN
    IF auth.uid() IS NOT NULL AND EXISTS(SELECT 1 FROM public.alkhoyool_instagram_jobs WHERE execution_id=OLD.id AND status<>'cancelled') THEN
      RAISE EXCEPTION 'INSTAGRAM:USE_PUBLISHING_API' USING ERRCODE='42501';
    END IF;
  ELSIF TG_TABLE_NAME='mos_content' THEN
    IF NEW.data IS DISTINCT FROM OLD.data AND EXISTS(SELECT 1 FROM public.alkhoyool_instagram_jobs WHERE content_id=OLD.id AND status NOT IN ('posted','cancelled')) THEN
      RAISE EXCEPTION 'INSTAGRAM:CANCEL_SCHEDULE_BEFORE_REVISION' USING ERRCODE='42501';
    END IF;
  ELSIF TG_TABLE_NAME='mos_publications' THEN
    IF auth.uid() IS NOT NULL AND EXISTS(SELECT 1 FROM public.alkhoyool_instagram_jobs WHERE publication_id=OLD.id AND status<>'cancelled') THEN
      RAISE EXCEPTION 'INSTAGRAM:USE_PUBLISHING_API' USING ERRCODE='42501';
    END IF;
  ELSIF TG_TABLE_NAME='workflow_role_tasks' THEN
    IF NEW.status='open' AND EXISTS(SELECT 1 FROM public.alkhoyool_instagram_jobs j JOIN public.mos_content c ON c.id=j.content_id
      WHERE j.status NOT IN ('posted','cancelled') AND ((NEW.subject_table='mos_content' AND NEW.subject_id=c.id) OR (NEW.subject_table='mos_content_rows' AND NEW.subject_id=c.row_id))) THEN
      RAISE EXCEPTION 'INSTAGRAM:CANCEL_SCHEDULE_BEFORE_REVISION' USING ERRCODE='42501';
    END IF;
  ELSE
    -- Protect approved bytes/metadata, including Storage upserts and deletions.
    -- Enrichment annotations and project links do not change the approved media.
    IF TG_TABLE_NAME='files' AND TG_OP='UPDATE' THEN
      SELECT bool_or((to_jsonb(NEW)->k) IS DISTINCT FROM (to_jsonb(OLD)->k)) INTO protected_changed
      FROM unnest(ARRAY['id','storage_bucket','storage_path','mime_type','size_bytes','content_etag','checksum_sha256',
        'kind','status','archived_at','width_px','height_px','duration_seconds','aspect_ratio']) AS fields(k);
    END IF;
    SELECT EXISTS(SELECT 1 FROM public.mos_content c CROSS JOIN LATERAL jsonb_array_elements(COALESCE(c.data->'alk_approval'->'files','[]')) f
      WHERE NOT EXISTS(SELECT 1 FROM public.workflow_role_tasks t WHERE t.status='open' AND ((t.subject_table='mos_content' AND t.subject_id=c.id) OR (t.subject_table='mos_content_rows' AND t.subject_id=c.row_id)))
      AND CASE WHEN TG_TABLE_NAME='files' THEN f->>'file_id'=to_jsonb(OLD)->>'id'
               WHEN TG_TABLE_NAME='mos_assets' THEN f->>'asset_id'=to_jsonb(OLD)->>'id'
               ELSE f->>'bucket'=to_jsonb(OLD)->>'bucket_id' AND f->>'path'=to_jsonb(OLD)->>'name' END) INTO blocked;
    IF blocked AND (TG_OP='DELETE' OR protected_changed OR TG_TABLE_NAME='mos_assets'
       OR (TG_TABLE_NAME='objects' AND (to_jsonb(NEW)->'metadata' IS DISTINCT FROM to_jsonb(OLD)->'metadata' OR to_jsonb(NEW)->'name' IS DISTINCT FROM to_jsonb(OLD)->'name' OR to_jsonb(NEW)->'bucket_id' IS DISTINCT FROM to_jsonb(OLD)->'bucket_id'))) THEN
      RAISE EXCEPTION 'INSTAGRAM:OPEN_REVISION_BEFORE_CHANGING_APPROVED_FILE' USING ERRCODE='42501';
    END IF;
  END IF;
  RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END $guard$;
REVOKE ALL ON FUNCTION alkhoyool_private.instagram_guard() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER alkhoyool_instagram_execution_guard BEFORE UPDATE OR DELETE ON public.alkhoyool_marketing_execution FOR EACH ROW EXECUTE FUNCTION alkhoyool_private.instagram_guard();
CREATE TRIGGER alkhoyool_instagram_content_guard BEFORE UPDATE ON public.mos_content FOR EACH ROW EXECUTE FUNCTION alkhoyool_private.instagram_guard();
CREATE TRIGGER alkhoyool_instagram_task_guard BEFORE INSERT OR UPDATE ON public.workflow_role_tasks FOR EACH ROW EXECUTE FUNCTION alkhoyool_private.instagram_guard();
CREATE TRIGGER alkhoyool_instagram_publication_guard BEFORE UPDATE OR DELETE ON public.mos_publications FOR EACH ROW EXECUTE FUNCTION alkhoyool_private.instagram_guard();
CREATE TRIGGER alkhoyool_instagram_file_guard BEFORE UPDATE OR DELETE ON public.files FOR EACH ROW EXECUTE FUNCTION alkhoyool_private.instagram_guard();
CREATE TRIGGER alkhoyool_instagram_asset_guard BEFORE UPDATE OR DELETE ON public.mos_assets FOR EACH ROW EXECUTE FUNCTION alkhoyool_private.instagram_guard();
CREATE TRIGGER alkhoyool_instagram_storage_guard BEFORE UPDATE OR DELETE ON storage.objects FOR EACH ROW EXECUTE FUNCTION alkhoyool_private.instagram_guard();
NOTIFY pgrst,'reload schema';

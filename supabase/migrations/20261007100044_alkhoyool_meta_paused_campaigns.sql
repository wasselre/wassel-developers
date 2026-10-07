-- Durable, service-owned receipts for explicitly requested PAUSED campaigns.
CREATE TABLE public.alkhoyool_meta_campaign_drafts (
  campaign_id uuid PRIMARY KEY REFERENCES public.mos_campaigns(id) ON DELETE RESTRICT,
  snapshot jsonb NOT NULL,
  status text NOT NULL CHECK(status IN ('attempted','uncertain','rejected','created')),
  attempt_token uuid NOT NULL DEFAULT gen_random_uuid(),
  attempts integer NOT NULL DEFAULT 1 CHECK(attempts BETWEEN 1 AND 5),
  provider_id text CHECK(provider_id IS NULL OR provider_id ~ '^[0-9]+$'),
  reason text, checked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.alkhoyool_meta_campaign_drafts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.alkhoyool_meta_campaign_drafts FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.alkhoyool_meta_campaign_drafts TO authenticated;
GRANT ALL ON public.alkhoyool_meta_campaign_drafts TO service_role;
CREATE POLICY marketing_admin_read ON public.alkhoyool_meta_campaign_drafts FOR SELECT TO authenticated
USING ((SELECT alkhoyool_private.is_foundation_administrator()));

CREATE FUNCTION public.alkhoyool_meta_campaign_service(p_action text,p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $fn$
DECLARE c public.mos_campaigns; j public.alkhoyool_meta_campaign_drafts; claimed boolean:=false; campaign uuid;
BEGIN
  campaign := (p_payload->>'campaign_id')::uuid;
  -- All transitions use the same lock order, and only this service may mutate receipts.
  SELECT * INTO STRICT c FROM public.mos_campaigns WHERE id=campaign AND archived_at IS NULL FOR UPDATE;
  IF p_action='begin' THEN
    SELECT * INTO j FROM public.alkhoyool_meta_campaign_drafts WHERE campaign_id=campaign FOR UPDATE;
    IF NOT FOUND THEN
      IF EXISTS(SELECT 1 FROM public.alkhoyool_marketing_execution WHERE campaign_id=campaign AND kind='meta_structure' AND external_id IS NOT NULL) THEN
        RAISE EXCEPTION 'META:EXISTING_CAMPAIGN';
      END IF;
      IF c.objective NOT IN ('leads','awareness','traffic','visits','engagement','sales') OR NULLIF(btrim(c.name),'') IS NULL THEN
        RAISE EXCEPTION 'META:UNSUPPORTED_CAMPAIGN';
      END IF;
      INSERT INTO public.alkhoyool_meta_campaign_drafts(campaign_id,snapshot,status)
      VALUES(campaign,jsonb_build_object('name',left(btrim(c.name),100)||' [AK-'||campaign::text||']','objective',c.objective),'attempted') RETURNING * INTO j;
      claimed:=true;
    ELSIF j.status='rejected' AND COALESCE((p_payload->>'retry')::boolean,false) AND j.attempts<5 THEN
      UPDATE public.alkhoyool_meta_campaign_drafts SET status='attempted',attempt_token=gen_random_uuid(),attempts=attempts+1,reason=NULL,updated_at=now()
      WHERE campaign_id=campaign RETURNING * INTO j;
      claimed:=true;
    END IF;
    IF claimed THEN
      UPDATE public.alkhoyool_marketing_execution SET status='processing',reason='meta_paused_creation',attempts=j.attempts,updated_at=now()
      WHERE campaign_id=campaign AND kind='meta_structure' AND destination='meta';
    END IF;
    RETURN to_jsonb(j)||jsonb_build_object('claimed',claimed);
  END IF;
  SELECT * INTO STRICT j FROM public.alkhoyool_meta_campaign_drafts WHERE campaign_id=campaign FOR UPDATE;
  IF j.attempt_token<>(p_payload->>'attempt_token')::uuid OR p_payload->>'attempt_token' IS NULL THEN RAISE EXCEPTION 'META:STALE_ATTEMPT'; END IF;
  IF p_action='record_id' THEN
    IF j.status='rejected' OR COALESCE(p_payload->>'provider_id','') !~ '^[0-9]+$' OR (j.provider_id IS NOT NULL AND j.provider_id<>p_payload->>'provider_id') THEN RAISE EXCEPTION 'META:ID_CONFLICT'; END IF;
    UPDATE public.alkhoyool_meta_campaign_drafts SET provider_id=p_payload->>'provider_id',updated_at=now() WHERE campaign_id=campaign RETURNING * INTO j;
  ELSIF p_action='complete' THEN
    IF p_payload->>'provider_status' IS DISTINCT FROM 'PAUSED' OR NULLIF(p_payload->>'provider_id','') IS NULL
      OR j.status='rejected' OR (j.provider_id IS NOT NULL AND j.provider_id<>p_payload->>'provider_id') THEN RAISE EXCEPTION 'META:PAUSED_EVIDENCE_REQUIRED'; END IF;
    UPDATE public.alkhoyool_meta_campaign_drafts SET status='created',provider_id=p_payload->>'provider_id',reason=NULL,checked_at=now(),updated_at=now()
      WHERE campaign_id=campaign RETURNING * INTO j;
    UPDATE public.alkhoyool_marketing_execution SET status='succeeded',reason='meta_campaign_paused',external_id=j.provider_id,
      external_url='https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=1516717759052853&selected_campaign_ids='||j.provider_id,
      published_at=NULL,updated_at=now() WHERE campaign_id=campaign AND kind='meta_structure' AND destination='meta';
  ELSIF p_action IN ('uncertain','reject') THEN
    IF p_action='reject' AND (j.status NOT IN ('attempted','uncertain') OR j.provider_id IS NOT NULL) THEN RAISE EXCEPTION 'META:REJECTION_NOT_SAFE'; END IF;
    UPDATE public.alkhoyool_meta_campaign_drafts SET status=CASE WHEN p_action='reject' THEN 'rejected' ELSE 'uncertain' END,
      reason=p_payload->>'reason',updated_at=now() WHERE campaign_id=campaign RETURNING * INTO j;
    UPDATE public.alkhoyool_marketing_execution SET status=CASE WHEN p_action='reject' THEN 'failed' ELSE 'submitted' END,
      reason=CASE WHEN p_action='reject' THEN 'meta_creation_rejected' ELSE 'meta_creation_uncertain' END,updated_at=now()
      WHERE campaign_id=campaign AND kind='meta_structure' AND destination='meta';
  ELSE RAISE EXCEPTION 'META:UNKNOWN_ACTION';
  END IF;
  RETURN to_jsonb(j);
END $fn$;
REVOKE ALL ON FUNCTION public.alkhoyool_meta_campaign_service(text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.alkhoyool_meta_campaign_service(text,jsonb) TO service_role;

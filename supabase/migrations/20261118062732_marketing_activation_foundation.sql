-- Marketing activation foundation. Product defaults only; external actions stay off.
-- New holds follow the owner's 0% fee decision. Older holds keep their stored factor.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE OR REPLACE FUNCTION app_private.ads_margin_factor() RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT 1::numeric $$;
REVOKE ALL ON FUNCTION app_private.ads_margin_factor() FROM PUBLIC, anon, authenticated;

ALTER TABLE public.app_ad_holds ALTER COLUMN margin_factor SET DEFAULT 1;

-- Erase the connection destination in queued and historical approvals too. No outbound
-- cancellation is claimed: an already attempted publish remains explicitly uncertain.
CREATE OR REPLACE FUNCTION app_private.instagram_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,storage,pg_temp AS $guard$
DECLARE blocked boolean; protected_changed boolean := false; privacy_redaction boolean := false;
BEGIN
  -- Only the exact privacy reduction is allowed. Jobs are service-owned; their erased
  -- snapshots and invalidated leases attest that no replacement approval is being made.
  IF TG_OP='UPDATE' AND TG_TABLE_NAME='app_marketing_execution' THEN
    SELECT EXISTS(SELECT 1 FROM public.app_instagram_jobs j WHERE j.execution_id=OLD.id
      AND j.cancel_requested_at IS NOT NULL AND j.lease_token IS NULL AND j.snapshot->'destination' IS NULL
      AND NEW.snapshot=OLD.snapshot-'destination'-'connection_id'-'bundle_account_id'-'external_id'-'handle'-'account_id'
      AND NEW.status=CASE WHEN j.status='posted' THEN OLD.status WHEN j.status='cancelled' THEN 'cancelled' ELSE 'processing' END
      AND NEW.reason IS NOT DISTINCT FROM CASE WHEN j.status='posted' THEN OLD.reason ELSE 'connection_erased' END
      AND (to_jsonb(NEW)-ARRAY['snapshot','status','reason','updated_at'])=(to_jsonb(OLD)-ARRAY['snapshot','status','reason','updated_at'])) INTO privacy_redaction;
  ELSIF TG_OP='UPDATE' AND TG_TABLE_NAME='mos_publications' THEN
    SELECT EXISTS(SELECT 1 FROM public.app_instagram_jobs j WHERE j.publication_id=OLD.id
      AND j.cancel_requested_at IS NOT NULL AND j.lease_token IS NULL AND j.snapshot->'destination' IS NULL
      AND NEW.status=CASE WHEN j.status='cancelled' THEN 'cancelled' ELSE OLD.status END
      AND NEW.hold_reason IS NOT DISTINCT FROM CASE WHEN j.status IN ('posted','cancelled') THEN OLD.hold_reason ELSE 'connection_erased' END
      AND NEW.hold_detail IS NOT DISTINCT FROM CASE WHEN j.status IN ('posted','cancelled') THEN OLD.hold_detail ELSE 'The connection was erased; verify the result directly with the platform.' END
      AND (to_jsonb(NEW)-ARRAY['status','hold_reason','hold_detail','updated_at'])=(to_jsonb(OLD)-ARRAY['status','hold_reason','hold_detail','updated_at'])) INTO privacy_redaction;
  ELSIF TG_OP='UPDATE' AND TG_TABLE_NAME='mos_content' THEN
    privacy_redaction := jsonb_typeof(OLD.data->'app_approval')='object'
      AND NEW.data=jsonb_set(OLD.data,'{app_approval}',(OLD.data->'app_approval')-'destination'-'connection_id'-'bundle_account_id'-'external_id'-'handle'-'account_id')
      AND NOT EXISTS(SELECT 1 FROM public.app_social_connections c
        WHERE c.id::text=OLD.data->'app_approval'->'destination'->>'connection_id'
          OR 'inhouse:'||c.id::text=OLD.data->'app_approval'->'destination'->>'bundle_account_id');
  END IF;
  IF TG_TABLE_NAME='app_marketing_execution' THEN
    IF auth.uid() IS NOT NULL AND NOT privacy_redaction AND EXISTS(SELECT 1 FROM public.app_instagram_jobs WHERE execution_id=OLD.id AND status<>'cancelled') THEN
      RAISE EXCEPTION 'INSTAGRAM:USE_PUBLISHING_API' USING ERRCODE='42501';
    END IF;
  ELSIF TG_TABLE_NAME='mos_content' THEN
    IF NEW.data IS DISTINCT FROM OLD.data AND NOT COALESCE(privacy_redaction,false) AND EXISTS(SELECT 1 FROM public.app_instagram_jobs WHERE content_id=OLD.id AND status NOT IN ('posted','cancelled')) THEN
      RAISE EXCEPTION 'INSTAGRAM:CANCEL_SCHEDULE_BEFORE_REVISION' USING ERRCODE='42501';
    END IF;
  ELSIF TG_TABLE_NAME='mos_publications' THEN
    IF auth.uid() IS NOT NULL AND NOT privacy_redaction AND EXISTS(SELECT 1 FROM public.app_instagram_jobs WHERE publication_id=OLD.id AND status<>'cancelled') THEN
      RAISE EXCEPTION 'INSTAGRAM:USE_PUBLISHING_API' USING ERRCODE='42501';
    END IF;
  ELSIF TG_TABLE_NAME='workflow_role_tasks' THEN
    IF NEW.status='open' AND EXISTS(SELECT 1 FROM public.app_instagram_jobs j JOIN public.mos_content c ON c.id=j.content_id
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
    SELECT EXISTS(SELECT 1 FROM public.mos_content c CROSS JOIN LATERAL jsonb_array_elements(COALESCE(c.data->'app_approval'->'files','[]')) f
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
REVOKE ALL ON FUNCTION app_private.instagram_guard() FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION app_private.social_connections_with_children(p_ids uuid[]) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 WITH RECURSIVE family AS (
   SELECT c.* FROM public.app_social_connections c WHERE c.id=ANY(COALESCE(p_ids,'{}'))
   UNION
   SELECT child.* FROM public.app_social_connections child JOIN family parent ON child.parent_external_id=parent.external_id
     AND (child.platform=parent.platform OR (parent.platform='meta' AND child.platform IN ('facebook','instagram')) OR (parent.platform='facebook' AND child.platform='instagram'))
 ) SELECT COALESCE(array_agg(DISTINCT id),'{}') FROM family
$$;
REVOKE ALL ON FUNCTION app_private.social_connections_with_children(uuid[]) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION app_private.social_connections_erase(p_ids uuid[]) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app_private,pg_temp AS $$
DECLARE r record;v_count integer:=0;v_jobs uuid[];
BEGIN
 FOR r IN SELECT c.id,c.token_secret_name FROM public.app_social_connections c WHERE c.id=ANY(COALESCE(p_ids,'{}')) ORDER BY c.id FOR UPDATE LOOP
   IF to_regclass('public.app_instagram_jobs') IS NOT NULL THEN
     SELECT COALESCE(array_agg(j.id),'{}') INTO v_jobs FROM public.app_instagram_jobs j
       WHERE j.snapshot->'destination'->>'connection_id'=r.id::text
         OR j.snapshot->'destination'->>'bundle_account_id'='inhouse:'||r.id::text;
     UPDATE public.app_instagram_jobs j SET
       snapshot=j.snapshot-'destination'-'connection_id'-'bundle_account_id'-'external_id'-'handle'-'account_id',
       status=CASE WHEN j.status IN ('posted','cancelled') THEN j.status
         WHEN j.status IN ('pending','error') AND j.create_attempted_at IS NULL AND j.provider_id IS NULL THEN 'cancelled' ELSE 'uncertain' END,
       cancel_requested_at=COALESCE(j.cancel_requested_at,now()),lease_token=NULL,lease_until=NULL,
       error=CASE WHEN j.status='posted' THEN NULL ELSE 'connection_erased' END,
       next_check_at=now()+interval '100 years',updated_at=now()
       WHERE j.id=ANY(v_jobs);
     UPDATE public.app_marketing_execution e SET snapshot=e.snapshot-'destination'-'connection_id'-'bundle_account_id'-'external_id'-'handle'-'account_id',
       status=CASE WHEN j.status='posted' THEN e.status WHEN j.status='cancelled' THEN 'cancelled' ELSE 'processing' END,
       reason=CASE WHEN j.status='posted' THEN e.reason ELSE 'connection_erased' END,updated_at=now()
       FROM public.app_instagram_jobs j WHERE j.id=ANY(v_jobs) AND e.id=j.execution_id;
     UPDATE public.mos_publications p SET status=CASE WHEN j.status='cancelled' THEN 'cancelled' ELSE p.status END,
       hold_reason=CASE WHEN j.status IN ('posted','cancelled') THEN p.hold_reason ELSE 'connection_erased' END,
       hold_detail=CASE WHEN j.status IN ('posted','cancelled') THEN p.hold_detail ELSE 'The connection was erased; verify the result directly with the platform.' END,updated_at=now()
       FROM public.app_instagram_jobs j WHERE j.id=ANY(v_jobs) AND p.id=j.publication_id;
   END IF;
   PERFORM app_private.social_token_drop(r.token_secret_name);
   DELETE FROM public.app_social_connections WHERE id=r.id;
   IF to_regclass('public.mos_content') IS NOT NULL THEN
     UPDATE public.mos_content c SET data=jsonb_set(c.data,'{app_approval}',(c.data->'app_approval')-'destination'-'connection_id'-'bundle_account_id'-'external_id'-'handle'-'account_id')
       WHERE c.data->'app_approval'->'destination'->>'connection_id'=r.id::text
         OR c.data->'app_approval'->'destination'->>'bundle_account_id'='inhouse:'||r.id::text;
   END IF;
   v_count=v_count+1;
 END LOOP;
 RETURN v_count;
END $$;
REVOKE ALL ON FUNCTION app_private.social_connections_erase(uuid[]) FROM PUBLIC,anon,authenticated;

-- Retention deletes identifying revoked connections by day 30 despite accounting holds.
-- The existing erase helper removes Vault tokens and queued execution links. Financial
-- records have no connection FK and retain campaign/hold/spend identifiers.
CREATE OR REPLACE FUNCTION app_private.social_connections_purge_revoked(p_after interval DEFAULT interval '29 days')
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $fn$
DECLARE
  v_cutoff timestamptz;
  v_candidate record;
  v_log record;
  v_root_id uuid;
  v_ids uuid[];
  v_delete_ids uuid[];
  v_handled uuid[] := '{}';
  v_deleted integer;
  v_count integer := 0;
  v_sets_purged integer := 0;
  v_sets_skipped integer := 0;
  v_code text;
  v_completed jsonb := '{}'::jsonb;
  v_codes jsonb := '{}'::jsonb;
BEGIN
  IF p_after IS NULL OR p_after < interval '1 day' THEN
    RAISE EXCEPTION 'Retention must be at least one day' USING ERRCODE = 'WS422';
  END IF;
  v_cutoff := now() - p_after;
  PERFORM pg_advisory_xact_lock(hashtext('app_social_connections_purge_revoked'));

  FOR v_candidate IN
    SELECT c.id
      FROM public.app_social_connections c
     WHERE c.health = 'revoked' AND c.mode = 'client_owned'
       AND COALESCE(c.revoked_at, c.updated_at) < v_cutoff
       -- An eligible parent handles its revoked child set once.
       AND NOT EXISTS (
         SELECT 1 FROM public.app_social_connections p
          WHERE p.platform = c.platform AND p.external_id = c.parent_external_id
            AND p.health = 'revoked' AND p.mode = 'client_owned'
            AND COALESCE(p.revoked_at, p.updated_at) < v_cutoff)
     ORDER BY c.id
  LOOP
    IF v_candidate.id = ANY(v_handled) THEN CONTINUE; END IF;

    v_root_id := NULL;
    SELECT c.id INTO v_root_id
      FROM public.app_social_connections c
     WHERE c.id = v_candidate.id AND c.health = 'revoked' AND c.mode = 'client_owned'
       AND COALESCE(c.revoked_at, c.updated_at) < v_cutoff
     FOR UPDATE;
    IF v_root_id IS NULL THEN CONTINUE; END IF;

    -- A matching external id on another platform is not this connection's child.
    SELECT COALESCE(array_agg(c.id), '{}') INTO v_ids
      FROM public.app_social_connections c
      WHERE c.id = ANY(app_private.social_connections_with_children(ARRAY[v_root_id]))
        AND c.platform = (SELECT r.platform FROM public.app_social_connections r WHERE r.id = v_root_id);
    v_handled := v_handled || v_ids;
    PERFORM c.id FROM public.app_social_connections c WHERE c.id = ANY(v_ids) ORDER BY c.id FOR UPDATE;

    SELECT COALESCE(array_agg(DISTINCT c.id), '{}') INTO v_delete_ids
      FROM public.app_social_connections c
     WHERE c.id = ANY(v_ids) AND c.health = 'revoked' AND c.mode = 'client_owned'
       AND COALESCE(c.revoked_at, c.updated_at) < v_cutoff;

    FOR v_log IN
      SELECT c.platform, count(*) AS total FROM public.app_social_connections c
       WHERE c.id = ANY(v_delete_ids) GROUP BY c.platform
    LOOP
      v_completed := jsonb_set(v_completed, ARRAY[v_log.platform],
        to_jsonb(COALESCE((v_completed->>v_log.platform)::integer, 0) + v_log.total));
    END LOOP;

    v_deleted := app_private.social_connections_erase(v_delete_ids);
    v_count := v_count + v_deleted;
    IF v_deleted > 0 THEN v_sets_purged := v_sets_purged + 1; END IF;
  END LOOP;

  FOR v_log IN SELECT key AS platform, value::integer AS total FROM jsonb_each_text(v_completed) LOOP
    v_code := substr(replace(gen_random_uuid()::text, '-', ''), 1, 20);
    INSERT INTO public.app_platform_data_deletions(
      confirmation_code, platform, source, status, held, connections_deleted,
      unlinked_remaining, requested_at, completed_at, requested_by)
    VALUES (v_code, v_log.platform, 'retention_purge', 'completed', true, v_log.total, 0, now(), now(), NULL);
    v_codes := jsonb_set(v_codes, ARRAY[v_log.platform], to_jsonb(v_code));
  END LOOP;

  RETURN jsonb_build_object(
    'connections_deleted', v_count,
    'sets_purged', v_sets_purged,
    'sets_skipped', v_sets_skipped,
    'confirmation_codes', v_codes);
END
$fn$;
REVOKE ALL ON FUNCTION app_private.social_connections_purge_revoked(interval) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.social_connections_purge_revoked(interval) TO service_role;

CREATE TABLE public.app_ads_monitor_accounts (
  platform text NOT NULL CHECK (platform IN ('google_ads','linkedin','tiktok','snapchat','x')),
  account_id text NOT NULL CHECK (account_id ~ '^[A-Za-z0-9_-]{1,100}$'),
  last_attempt_at timestamptz,
  last_success_at timestamptz,
  last_error text CHECK (last_error IS NULL OR last_error ~ '^[a-z0-9_]{1,80}$'),
  lease uuid,
  lease_until timestamptz,
  PRIMARY KEY(platform, account_id)
);
ALTER TABLE public.app_ads_monitor_accounts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_ads_monitor_accounts FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.app_ads_monitor_accounts TO authenticated;
GRANT ALL ON public.app_ads_monitor_accounts TO service_role;
CREATE POLICY ads_monitor_spend_view ON public.app_ads_monitor_accounts FOR SELECT TO authenticated
  USING ((SELECT app_private.has('marketing','ads.spend_view')));
CREATE INDEX app_ads_monitor_due ON public.app_ads_monitor_accounts(platform,last_attempt_at);

CREATE FUNCTION public.app_ads_monitor_claim(p_platform text,p_account text,p_lease uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  IF p_lease IS NULL THEN RAISE EXCEPTION 'monitor_lease_required' USING ERRCODE='22023'; END IF;
  INSERT INTO public.app_ads_monitor_accounts(platform,account_id) VALUES(p_platform,p_account)
    ON CONFLICT DO NOTHING;
  UPDATE public.app_ads_monitor_accounts
     SET lease=p_lease,lease_until=now()+interval '4 minutes',last_attempt_at=now()
   WHERE platform=p_platform AND account_id=p_account
     AND (lease_until IS NULL OR lease_until <= now());
  RETURN FOUND;
END $$;
CREATE FUNCTION public.app_ads_monitor_finish(p_platform text,p_account text,p_lease uuid,p_error text DEFAULT NULL) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  UPDATE public.app_ads_monitor_accounts
     SET last_success_at=CASE WHEN p_error IS NULL THEN now() ELSE last_success_at END,
         last_error=p_error,lease=NULL,lease_until=NULL
   WHERE platform=p_platform AND account_id=p_account AND lease=p_lease AND lease_until>now();
  RETURN FOUND;
END $$;
CREATE FUNCTION public.app_ads_monitor_ready(p_platform text,p_account text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
  SELECT EXISTS(SELECT 1 FROM public.app_ads_monitor_accounts
    WHERE platform=p_platform AND account_id=p_account AND last_error IS NULL
      AND last_success_at > now()-interval '5 minutes')
$$;
REVOKE ALL ON FUNCTION public.app_ads_monitor_claim(text,text,uuid),
  public.app_ads_monitor_finish(text,text,uuid,text),public.app_ads_monitor_ready(text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.app_ads_monitor_claim(text,text,uuid),
  public.app_ads_monitor_finish(text,text,uuid,text),public.app_ads_monitor_ready(text,text) TO service_role;

CREATE TABLE public.app_ads_billing_verifications (
  platform text NOT NULL CHECK (platform IN ('tiktok','snapchat','x')),
  account_id text NOT NULL CHECK (account_id ~ '^[A-Za-z0-9_-]{1,100}$'),
  payer text NOT NULL CHECK (payer IN ('wassel','client')),
  verified_at timestamptz NOT NULL DEFAULT now(),
  verified_by uuid,
  verification_ref text NOT NULL CHECK (char_length(verification_ref) BETWEEN 1 AND 200),
  stopped_at timestamptz,
  removal_confirmed_at timestamptz,
  PRIMARY KEY(platform,account_id)
);
ALTER TABLE public.app_ads_billing_verifications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_ads_billing_verifications FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.app_ads_billing_verifications TO authenticated;
GRANT ALL ON public.app_ads_billing_verifications TO service_role;
CREATE POLICY ads_billing_verification_view ON public.app_ads_billing_verifications FOR SELECT TO authenticated
  USING ((SELECT app_private.has('marketing','ads.billing_manage')));
INSERT INTO public.app_permission_catalog(key,workspace_kind,scoped,external,label_en,label_ar,sort)
  VALUES('ads.billing_manage','marketing',false,true,'Verify platform billing and follow stopped accounts',
    'التحقق من فوترة المنصات ومتابعة الحسابات الموقوفة',44) ON CONFLICT(key) DO NOTHING;
INSERT INTO public.app_workspace_role_permissions(role_id,permission_key,scope)
  SELECT DISTINCT p.role_id,'ads.billing_manage','all' FROM public.app_workspace_role_permissions p
    JOIN public.app_workspace_roles r ON r.id=p.role_id
    JOIN public.app_workspaces w ON w.id=r.workspace_id AND w.kind='marketing'
   WHERE p.permission_key='marketing.connections_manage'
  ON CONFLICT(role_id,permission_key) DO NOTHING;
UPDATE public.app_permission_catalog SET module='paid_ads' WHERE key='ads.billing_manage';

-- No credential appears in cron job text. This is inert until a reviewed activation
-- provisions per-company Vault settings and enables ads_monitor_enabled.
CREATE FUNCTION app_private.ads_monitor_tick() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app_private,pg_temp AS $$
DECLARE v_origin text; v_secret text; v_enabled text;
BEGIN
  SELECT decrypted_secret INTO v_enabled FROM vault.decrypted_secrets WHERE name='ads_monitor_enabled' LIMIT 1;
  IF v_enabled IS DISTINCT FROM 'true' THEN RETURN jsonb_build_object('skipped','disabled'); END IF;
  SELECT decrypted_secret INTO v_origin FROM vault.decrypted_secrets WHERE name='app_origin' LIMIT 1;
  SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name='ads_monitor_secret' LIMIT 1;
  IF v_origin IS NULL OR v_origin !~ '^https://[a-z0-9.-]+$' OR v_secret IS NULL OR length(v_secret)<32 THEN
    RETURN jsonb_build_object('skipped','not_configured');
  END IF;
  PERFORM net.http_post(url:=v_origin||'/api/cron/ads',
    headers:=jsonb_build_object('Authorization','Bearer '||v_secret,'Content-Type','application/json'),
    body:='{}'::jsonb,timeout_milliseconds:=55000);
  RETURN jsonb_build_object('queued',true);
END $$;
REVOKE ALL ON FUNCTION app_private.ads_monitor_tick() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION app_private.ads_monitor_tick() TO service_role;
DO $cron$ BEGIN
  IF to_regclass('cron.job') IS NOT NULL THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname='app-ads-monitor';
    PERFORM cron.schedule('app-ads-monitor','* * * * *','select app_private.ads_monitor_tick()');
  END IF;
END $cron$;
ALTER TABLE public.app_google_ads_billing_links ADD COLUMN removal_confirmed_at timestamptz;

-- Rebuild the monitor queue from payer records, independently of wallet holds.
-- Oldest attempt first prevents a failing account starving other accounts.
CREATE OR REPLACE FUNCTION public.app_ads_monitor_targets()
RETURNS TABLE(platform text, account_id text, stopped boolean, settle_only boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $f$
BEGIN
  INSERT INTO public.app_ads_monitor_accounts(platform, account_id)
  SELECT 'google_ads', g.customer_id FROM public.app_google_ads_billing_links g
    WHERE (g.billing_status IN ('approved','stop_requested') AND g.removal_confirmed_at IS NULL) OR EXISTS(SELECT 1 FROM public.app_ad_holds h JOIN public.app_ad_platform_objects o ON o.platform=h.platform AND o.campaign_ref=h.campaign_ref AND o.kind='campaign' WHERE h.platform='google_ads' AND o.parent=g.customer_id AND h.status='open')
  UNION
  SELECT 'linkedin', l.ad_account_id FROM public.app_linkedin_ads_billing_admin l
    WHERE l.wassel_since IS NOT NULL AND (l.removed_confirmed_at IS NULL OR EXISTS(SELECT 1 FROM public.app_ad_holds h JOIN public.app_ad_platform_objects o ON o.platform=h.platform AND o.campaign_ref=h.campaign_ref AND o.kind='campaign' WHERE h.platform='linkedin' AND o.parent=l.ad_account_id AND h.status='open'))
  UNION
  SELECT b.platform, b.account_id FROM public.app_ads_billing_verifications b
    WHERE b.payer = 'wassel' AND b.removal_confirmed_at IS NULL
  ON CONFLICT DO NOTHING;
  RETURN QUERY
    SELECT m.platform, m.account_id,
      CASE m.platform
        WHEN 'google_ads' THEN g.billing_status = 'stop_requested'
        WHEN 'linkedin' THEN l.stop_requested_at IS NOT NULL
        ELSE v.stopped_at IS NOT NULL END,
      CASE m.platform WHEN 'google_ads' THEN g.removal_confirmed_at IS NOT NULL WHEN 'linkedin' THEN l.removed_confirmed_at IS NOT NULL ELSE v.removal_confirmed_at IS NOT NULL END
    FROM public.app_ads_monitor_accounts m
    LEFT JOIN public.app_google_ads_billing_links g ON m.platform='google_ads' AND g.customer_id=m.account_id
    LEFT JOIN public.app_linkedin_ads_billing_admin l ON m.platform='linkedin' AND l.ad_account_id=m.account_id
    LEFT JOIN public.app_ads_billing_verifications v ON v.platform=m.platform AND v.account_id=m.account_id
    WHERE (m.platform='google_ads' AND ((g.billing_status IN ('approved','stop_requested') AND g.removal_confirmed_at IS NULL) OR EXISTS(SELECT 1 FROM public.app_ad_holds h JOIN public.app_ad_platform_objects o ON o.platform=h.platform AND o.campaign_ref=h.campaign_ref AND o.kind='campaign' WHERE h.platform='google_ads' AND o.parent=g.customer_id AND h.status='open')))
       OR (m.platform='linkedin' AND l.wassel_since IS NOT NULL AND (l.removed_confirmed_at IS NULL OR EXISTS(SELECT 1 FROM public.app_ad_holds h JOIN public.app_ad_platform_objects o ON o.platform=h.platform AND o.campaign_ref=h.campaign_ref AND o.kind='campaign' WHERE h.platform='linkedin' AND o.parent=l.ad_account_id AND h.status='open')))
       OR (v.payer='wassel' AND v.removal_confirmed_at IS NULL)
    ORDER BY m.last_attempt_at ASC NULLS FIRST, m.platform, m.account_id
    LIMIT 100;
END $f$;
REVOKE ALL ON FUNCTION public.app_ads_monitor_targets() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_ads_monitor_targets() TO service_role;
COMMIT;

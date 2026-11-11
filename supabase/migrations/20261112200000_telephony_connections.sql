-- One off-by-default phone connection per provider, with credentials held only in Vault.
-- The browser receives connection state, never a secret or a decrypted credential.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('calls.connection_manage', 'technical', false, false, 'Manage the phone connection', 'إدارة ربط الاتصال', 90),
  ('calls.agents_map', 'technical', false, false, 'Link phone staff to users', 'ربط موظفي الاتصال بالمستخدمين', 91),
  ('calls.contact_sync_manage', 'technical', false, false, 'Sync client names to the phone system', 'مزامنة أسماء العملاء مع نظام الهاتف', 92),
  ('calls.transcription_manage', 'technical', false, false, 'Transcribe calls with AI', 'تفريغ المكالمات بالذكاء الاصطناعي', 93)
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT p.role_id, k, 'all' FROM public.app_workspace_role_permissions p
CROSS JOIN unnest(ARRAY['calls.connection_manage','calls.agents_map','calls.contact_sync_manage','calls.transcription_manage']) k
WHERE p.permission_key = 'connections.manage' ON CONFLICT DO NOTHING;

CREATE TABLE public.app_telephony_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL CHECK (provider IN ('hatif','maqsam')),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','checking','waiting_for_test_call','live','paused','failed','archived')),
  display_name text NOT NULL DEFAULT '' CHECK (char_length(display_name) <= 120),
  api_origin text CHECK ((provider = 'hatif' AND api_origin IS NULL) OR
    (provider = 'maqsam' AND api_origin ~ '^https://api\.[a-z0-9-]+\.maqsam\.com$')),
  account_label text NOT NULL DEFAULT '' CHECK (char_length(account_label) <= 120),
  vault_credential_name text NOT NULL UNIQUE,
  webhook_secret_name text NOT NULL UNIQUE,
  client_id_last4 text CHECK (client_id_last4 IS NULL OR client_id_last4 ~ '^.{4}$'),
  credentials_saved boolean NOT NULL DEFAULT false,
  webhook_saved boolean NOT NULL DEFAULT false,
  last_event_at timestamptz,
  last_error text,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX app_telephony_one_open_provider ON public.app_telephony_connections(provider) WHERE status <> 'archived';
CREATE TABLE public.app_telephony_channels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  connection_id uuid NOT NULL REFERENCES public.app_telephony_connections(id) ON DELETE CASCADE,
  provider_channel_id text NOT NULL CHECK (char_length(provider_channel_id) BETWEEN 1 AND 160),
  number text,
  name text NOT NULL DEFAULT '' CHECK (char_length(name) <= 160),
  webhook_confirmed_at timestamptz,
  signing_key_secret_name text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(connection_id, provider_channel_id)
);
CREATE TABLE public.app_telephony_agents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  connection_id uuid NOT NULL REFERENCES public.app_telephony_connections(id) ON DELETE CASCADE,
  provider_user_id text NOT NULL CHECK (char_length(provider_user_id) BETWEEN 1 AND 200),
  provider_name text NOT NULL DEFAULT '' CHECK (char_length(provider_name) <= 200),
  provider_email text CHECK (provider_email IS NULL OR char_length(provider_email) <= 254),
  user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  mapped_by text CHECK (mapped_by IN ('email','name_confirmed','manual')),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(connection_id, provider_user_id),
  CHECK ((user_id IS NULL) = (mapped_by IS NULL))
);
ALTER TABLE public.app_telephony_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_telephony_channels ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_telephony_agents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_telephony_connections, public.app_telephony_channels, public.app_telephony_agents FROM PUBLIC, anon;
GRANT SELECT ON public.app_telephony_connections, public.app_telephony_channels, public.app_telephony_agents TO authenticated;
GRANT ALL ON public.app_telephony_connections, public.app_telephony_channels, public.app_telephony_agents TO service_role;
CREATE POLICY app_telephony_connection_read ON public.app_telephony_connections FOR SELECT TO authenticated
  USING ((SELECT app_private.has('technical','calls.connection_manage')));
CREATE POLICY app_telephony_channel_read ON public.app_telephony_channels FOR SELECT TO authenticated
  USING ((SELECT app_private.has('technical','calls.connection_manage')));
CREATE POLICY app_telephony_agent_read ON public.app_telephony_agents FOR SELECT TO authenticated
  USING ((SELECT app_private.has('technical','calls.connection_manage') OR app_private.has('technical','calls.agents_map')));

-- vault.secrets is intentionally not exposed to any browser role. Replacing a named
-- secret and its first creation happen in the same transaction as the connection write.
CREATE FUNCTION app_private.telephony_secret_write(p_name text, p_secret text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF p_name !~ '^telephony/[0-9a-f-]{36}/(client_id|client_secret|webhook_secret|channels/[0-9a-f-]{36}/signing_key)$'
    OR p_secret IS NULL OR char_length(p_secret) > 8192 THEN RAISE EXCEPTION 'Invalid telephony secret'; END IF;
  IF EXISTS (SELECT 1 FROM vault.secrets WHERE name = p_name) THEN
    UPDATE vault.secrets SET secret = p_secret, updated_at = now() WHERE name = p_name;
  ELSE
    PERFORM vault.create_secret(p_secret, p_name, 'Company telephony connection');
  END IF;
END $$;
REVOKE ALL ON FUNCTION app_private.telephony_secret_write(text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.telephony_secret_write(text,text) TO service_role;

CREATE FUNCTION public.app_telephony_connection_status(p_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT app_private.has('technical','calls.connection_manage') THEN
    RAISE EXCEPTION 'Permission required: manage the phone connection' USING ERRCODE = 'WS403';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
    'id',c.id,'provider',c.provider,'status',c.status,'display_name',c.display_name,
    'api_origin',c.api_origin,'account_label',c.account_label,'client_id_last4',c.client_id_last4,
    'credentials_saved',c.credentials_saved,'webhook_saved',c.webhook_saved,
    'webhook_path','/hatif-call/'||c.id,'last_event_at',c.last_event_at,'last_error',c.last_error,
    'created_at',c.created_at,'updated_at',c.updated_at,
    'channels',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',h.id,'provider_channel_id',h.provider_channel_id,
      'number',h.number,'name',h.name,'webhook_confirmed_at',h.webhook_confirmed_at,'signing_key_saved',h.signing_key_secret_name IS NOT NULL) ORDER BY h.created_at),'[]')
      FROM public.app_telephony_channels h WHERE h.connection_id=c.id),
    'agents',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',a.id,'provider_user_id',a.provider_user_id,
      'provider_name',a.provider_name,'provider_email',a.provider_email,'user_id',a.user_id,'mapped_by',a.mapped_by,'active',a.active)
      ORDER BY a.provider_name),'[]') FROM public.app_telephony_agents a WHERE a.connection_id=c.id),
    'name_proposals',(SELECT coalesce(jsonb_agg(jsonb_build_object('provider_user_id',a.provider_user_id,'user_id',u.id,
      'user_name',coalesce(nullif(u.name_ar,''),u.name_en),'email',u.email,'user_active',u.is_active)),'[]')
      FROM public.app_telephony_agents a JOIN public.users u ON lower(regexp_replace(btrim(coalesce(u.name_ar,'')||' '||coalesce(u.name_en,'')),'\s+',' ','g'))
        = lower(regexp_replace(btrim(a.provider_name),'\s+',' ','g'))
      WHERE a.connection_id=c.id AND a.user_id IS NULL AND a.provider_name <> ''))
    ORDER BY c.created_at) FROM public.app_telephony_connections c
   WHERE (p_id IS NULL OR c.id=p_id) AND c.status <> 'archived'), '[]');
END $$;

CREATE FUNCTION public.app_telephony_connection_action(p_action text, p_id uuid DEFAULT NULL, p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c public.app_telephony_connections; v_id uuid; v_provider text; v_origin text; v_secret text;
  v_user uuid; v_agent public.app_telephony_agents; v_channel public.app_telephony_channels; v_by text;
BEGIN
  IF p_action = 'map_agent' THEN
    IF NOT app_private.has('technical','calls.agents_map') THEN RAISE EXCEPTION 'Permission required: link phone staff' USING ERRCODE='WS403'; END IF;
  ELSIF NOT app_private.has('technical','calls.connection_manage') THEN
    RAISE EXCEPTION 'Permission required: manage the phone connection' USING ERRCODE='WS403';
  END IF;
  IF p_action = 'create_draft' THEN
    v_provider := p_payload->>'provider'; v_origin := nullif(rtrim(coalesce(p_payload->>'api_origin',''),'/'),'');
    IF v_provider NOT IN ('hatif','maqsam') THEN RAISE EXCEPTION 'Unknown phone provider'; END IF;
    IF (v_provider='hatif' AND v_origin IS NOT NULL) OR (v_provider='maqsam' AND (v_origin IS NULL OR v_origin !~ '^https://api\.[a-z0-9-]+\.maqsam\.com$')) THEN
      RAISE EXCEPTION 'Phone provider origin is not allowed';
    END IF;
    v_id := gen_random_uuid(); v_secret := replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
    INSERT INTO public.app_telephony_connections(id,provider,display_name,api_origin,account_label,vault_credential_name,webhook_secret_name,created_by)
    VALUES(v_id,v_provider,left(coalesce(p_payload->>'display_name',''),120),v_origin,left(coalesce(p_payload->>'account_label',''),120),
      'telephony/'||v_id,'telephony/'||v_id||'/webhook_secret',app_private.app_user_id());
    PERFORM app_private.telephony_secret_write('telephony/'||v_id||'/webhook_secret',v_secret);
    UPDATE public.app_telephony_connections SET webhook_saved=true WHERE id=v_id;
    RETURN jsonb_build_object('connection_id',v_id,'status','draft');
  END IF;
  SELECT * INTO c FROM public.app_telephony_connections WHERE id=p_id AND status<>'archived' FOR UPDATE;
  IF c.id IS NULL THEN RAISE EXCEPTION 'Phone connection not found'; END IF;
  CASE p_action
    WHEN 'save_credentials' THEN
      IF nullif(p_payload->>'client_id','') IS NULL OR nullif(p_payload->>'client_secret','') IS NULL
        OR char_length(p_payload->>'client_id')>512 OR char_length(p_payload->>'client_secret')>4096 THEN RAISE EXCEPTION 'Both credentials are required'; END IF;
      PERFORM app_private.telephony_secret_write('telephony/'||c.id||'/client_id',p_payload->>'client_id');
      PERFORM app_private.telephony_secret_write('telephony/'||c.id||'/client_secret',p_payload->>'client_secret');
      IF p_payload ? 'webhook_secret' THEN
        IF char_length(coalesce(p_payload->>'webhook_secret','')) NOT BETWEEN 16 AND 4096 THEN RAISE EXCEPTION 'Webhook secret must contain at least 16 characters'; END IF;
        PERFORM app_private.telephony_secret_write('telephony/'||c.id||'/webhook_secret',p_payload->>'webhook_secret');
      END IF;
      UPDATE public.app_telephony_connections SET credentials_saved=true,client_id_last4=right(p_payload->>'client_id',4),
        webhook_saved=CASE WHEN p_payload ? 'webhook_secret' THEN true ELSE webhook_saved END,status='draft',last_error=null,updated_at=now() WHERE id=c.id;
    WHEN 'save_channel_signing_key' THEN
      SELECT * INTO v_channel FROM public.app_telephony_channels WHERE connection_id=c.id AND provider_channel_id=p_payload->>'provider_channel_id' FOR UPDATE;
      IF v_channel.id IS NULL THEN RAISE EXCEPTION 'Phone channel not found'; END IF;
      IF char_length(coalesce(p_payload->>'signing_key','')) NOT BETWEEN 16 AND 4096 THEN RAISE EXCEPTION 'Channel signing key must contain at least 16 characters'; END IF;
      PERFORM app_private.telephony_secret_write('telephony/'||c.id||'/channels/'||v_channel.id||'/signing_key',p_payload->>'signing_key');
      UPDATE public.app_telephony_channels SET signing_key_secret_name='telephony/'||c.id||'/channels/'||v_channel.id||'/signing_key',updated_at=now() WHERE id=v_channel.id;
    WHEN 'rotate_webhook_secret' THEN
      PERFORM app_private.telephony_secret_write('telephony/'||c.id||'/webhook_secret',replace(gen_random_uuid()::text||gen_random_uuid()::text,'-',''));
      UPDATE public.app_telephony_connections SET webhook_saved=true,status=CASE WHEN status='live' THEN 'waiting_for_test_call' ELSE status END,updated_at=now() WHERE id=c.id;
    WHEN 'pause' THEN UPDATE public.app_telephony_connections SET status='paused',updated_at=now() WHERE id=c.id AND status IN ('live','waiting_for_test_call','failed');
    WHEN 'resume' THEN UPDATE public.app_telephony_connections SET status='waiting_for_test_call',last_error=null,updated_at=now() WHERE id=c.id AND status='paused' AND credentials_saved;
    WHEN 'archive' THEN UPDATE public.app_telephony_connections SET status='archived',updated_at=now() WHERE id=c.id;
    WHEN 'map_agent' THEN
      SELECT * INTO v_agent FROM public.app_telephony_agents WHERE connection_id=c.id AND provider_user_id=p_payload->>'provider_user_id' FOR UPDATE;
      IF v_agent.id IS NULL THEN RAISE EXCEPTION 'Phone staff member not found'; END IF;
      v_by := p_payload->>'mapped_by';
      IF v_by NOT IN ('manual','name_confirmed') THEN RAISE EXCEPTION 'Choose the mapping method'; END IF;
      v_user := nullif(p_payload->>'user_id','')::uuid;
      IF v_user IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.users WHERE id=v_user) THEN RAISE EXCEPTION 'App user not found'; END IF;
      IF v_by='name_confirmed' AND (v_user IS NULL OR NOT EXISTS(SELECT 1 FROM public.users u WHERE u.id=v_user
        AND lower(regexp_replace(btrim(coalesce(u.name_ar,'')||' '||coalesce(u.name_en,'')),'\s+',' ','g'))=lower(regexp_replace(btrim(v_agent.provider_name),'\s+',' ','g')))) THEN
        RAISE EXCEPTION 'The names do not match';
      END IF;
      UPDATE public.app_telephony_agents SET user_id=v_user,mapped_by=CASE WHEN v_user IS NULL THEN null ELSE v_by END,updated_at=now() WHERE id=v_agent.id;
    ELSE RAISE EXCEPTION 'Unknown phone connection action';
  END CASE;
  IF NOT FOUND AND p_action IN ('pause','resume') THEN RAISE EXCEPTION 'The connection cannot make that transition'; END IF;
  RETURN public.app_telephony_connection_status(c.id);
END $$;

-- Only the checked server and Edge Functions may decrypt or publish provider results.
CREATE FUNCTION public.app_telephony_credentials(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('connection_id',c.id,'provider',c.provider,'status',c.status,'api_origin',c.api_origin,
    'client_id',(SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name='telephony/'||c.id||'/client_id'),
    'client_secret',(SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name='telephony/'||c.id||'/client_secret'),
    'webhook_secret',(SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name='telephony/'||c.id||'/webhook_secret'))
  FROM public.app_telephony_connections c WHERE c.id=p_id AND c.status<>'archived'
$$;
CREATE FUNCTION public.app_telephony_origin_allowed(p_provider text,p_origin text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS(SELECT 1 FROM public.app_telephony_connections c
    WHERE c.provider=p_provider AND c.status<>'archived' AND
      ((c.provider='hatif' AND c.api_origin IS NULL AND p_origin='https://api.voxa.sa') OR
       (c.provider='maqsam' AND c.api_origin=p_origin AND p_origin ~ '^https://api\.[a-z0-9-]+\.maqsam\.com$')))
$$;
CREATE FUNCTION public.app_telephony_service_action(p_action text,p_id uuid,p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c public.app_telephony_connections; item jsonb; matched uuid; v_provider_user text;
BEGIN
  SELECT * INTO c FROM public.app_telephony_connections WHERE id=p_id AND status<>'archived' FOR UPDATE;
  IF c.id IS NULL THEN RAISE EXCEPTION 'Phone connection not found'; END IF;
  CASE p_action
    WHEN 'check_succeeded' THEN
      UPDATE public.app_telephony_connections SET status='waiting_for_test_call',last_error=null,updated_at=now() WHERE id=c.id;
      IF c.provider='maqsam' THEN UPDATE app_private.maqsam_auto_import SET connection_id=c.id WHERE singleton; END IF;
    WHEN 'check_failed' THEN UPDATE public.app_telephony_connections SET status='failed',last_error=left(coalesce(p_payload->>'error','Provider check failed'),500),updated_at=now() WHERE id=c.id;
    WHEN 'save_channels' THEN
      IF jsonb_typeof(p_payload->'channels')<>'array' OR jsonb_array_length(p_payload->'channels')>200 THEN RAISE EXCEPTION 'Invalid channel list'; END IF;
      FOR item IN SELECT value FROM jsonb_array_elements(p_payload->'channels') LOOP
        INSERT INTO public.app_telephony_channels(connection_id,provider_channel_id,number,name) VALUES(c.id,item->>'id',item->>'number',left(coalesce(item->>'name',''),160))
        ON CONFLICT(connection_id,provider_channel_id) DO UPDATE SET number=excluded.number,name=excluded.name,updated_at=now();
      END LOOP;
    WHEN 'save_agents' THEN
      IF jsonb_typeof(p_payload->'agents')<>'array' OR jsonb_array_length(p_payload->'agents')>1000 THEN RAISE EXCEPTION 'Invalid staff list'; END IF;
      FOR item IN SELECT value FROM jsonb_array_elements(p_payload->'agents') LOOP
        v_provider_user:=coalesce(nullif(item->>'userId',''),item->>'id');
        IF v_provider_user IS NULL OR char_length(v_provider_user)>200 THEN RAISE EXCEPTION 'Invalid provider staff identity'; END IF;
        SELECT min(u.id::text)::uuid INTO matched FROM public.users u WHERE nullif(item->>'email','') IS NOT NULL AND lower(u.email)=lower(item->>'email') HAVING count(*)=1;
        INSERT INTO public.app_telephony_agents(connection_id,provider_user_id,provider_name,provider_email,user_id,mapped_by,active)
        VALUES(c.id,v_provider_user,left(coalesce(item->>'name',''),200),nullif(item->>'email',''),matched,CASE WHEN matched IS NOT NULL THEN 'email' END,coalesce((item->>'active')::boolean,true))
        ON CONFLICT(connection_id,provider_user_id) DO UPDATE SET provider_name=excluded.provider_name,provider_email=excluded.provider_email,
          active=excluded.active,user_id=coalesce(public.app_telephony_agents.user_id,excluded.user_id),
          mapped_by=coalesce(public.app_telephony_agents.mapped_by,excluded.mapped_by),updated_at=now();
      END LOOP;
    WHEN 'provider_event' THEN UPDATE public.app_telephony_connections SET last_event_at=now(),status=CASE WHEN status IN ('waiting_for_test_call','failed','checking') THEN 'live' ELSE status END,last_error=null,updated_at=now() WHERE id=c.id;
    ELSE RAISE EXCEPTION 'Unknown service action';
  END CASE;
  RETURN jsonb_build_object('connection_id',c.id,'saved',true);
END $$;
REVOKE ALL ON FUNCTION public.app_telephony_connection_status(uuid), public.app_telephony_connection_action(text,uuid,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_telephony_connection_status(uuid), public.app_telephony_connection_action(text,uuid,jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.app_telephony_credentials(uuid), public.app_telephony_origin_allowed(text,text), public.app_telephony_service_action(text,uuid,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_telephony_credentials(uuid), public.app_telephony_origin_allowed(text,text), public.app_telephony_service_action(text,uuid,jsonb) TO service_role;

ALTER TABLE public.app_telephony_connections ADD COLUMN provider_auth_failures integer NOT NULL DEFAULT 0 CHECK(provider_auth_failures >= 0);
ALTER TABLE public.app_telephony_connections ADD COLUMN last_provider_status integer;

CREATE OR REPLACE FUNCTION public.app_telephony_connection_status(p_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT app_private.has('technical','calls.connection_manage') THEN
    RAISE EXCEPTION 'Permission required: manage the phone connection' USING ERRCODE = 'WS403';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
    'id',c.id,'provider',c.provider,'status',c.status,'display_name',c.display_name,
    'api_origin',c.api_origin,'account_label',c.account_label,'client_id_last4',c.client_id_last4,
    'credentials_saved',c.credentials_saved,'webhook_saved',c.webhook_saved,
    'webhook_path','/hatif-call/'||c.id,'last_event_at',c.last_event_at,'last_error',c.last_error,
    'provider_auth_failures',c.provider_auth_failures,'last_provider_status',c.last_provider_status,
    'created_at',c.created_at,'updated_at',c.updated_at,
    'last_call',(SELECT jsonb_build_object('id',l.id,'received_at',l.creation_time,'status',l.status,'direction',l.direction,
      'duration_seconds',l.duration_seconds) FROM public.call_logs l WHERE l.connection_id=c.id ORDER BY l.creation_time DESC LIMIT 1),
    'channels',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',h.id,'provider_channel_id',h.provider_channel_id,
      'number',h.number,'name',h.name,'webhook_confirmed_at',h.webhook_confirmed_at,'signing_key_saved',h.signing_key_secret_name IS NOT NULL) ORDER BY h.created_at),'[]')
      FROM public.app_telephony_channels h WHERE h.connection_id=c.id),
    'agents',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',a.id,'provider_user_id',a.provider_user_id,
      'provider_name',a.provider_name,'provider_email',a.provider_email,'user_id',a.user_id,'mapped_by',a.mapped_by,'active',a.active)
      ORDER BY a.provider_name),'[]') FROM public.app_telephony_agents a WHERE a.connection_id=c.id),
    'name_proposals',(SELECT coalesce(jsonb_agg(jsonb_build_object('provider_user_id',a.provider_user_id,'user_id',u.id,
      'user_name',coalesce(nullif(u.name_ar,''),u.name_en),'email',u.email,'user_active',u.is_active)),'[]')
      FROM public.app_telephony_agents a JOIN public.users u ON lower(regexp_replace(btrim(coalesce(u.name_ar,'')||' '||coalesce(u.name_en,'')),'\s+',' ','g'))
        = lower(regexp_replace(btrim(a.provider_name),'\s+',' ','g'))
      WHERE a.connection_id=c.id AND a.user_id IS NULL AND a.provider_name <> ''))
    ORDER BY c.created_at) FROM public.app_telephony_connections c
   WHERE (p_id IS NULL OR c.id=p_id) AND c.status <> 'archived'), '[]');
END $$;

CREATE OR REPLACE FUNCTION public.app_telephony_service_action(p_action text,p_id uuid,p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c public.app_telephony_connections; item jsonb; matched uuid; v_provider_user text;
  v_status integer := CASE WHEN coalesce(p_payload->>'provider_status','') ~ '^[0-9]{3}$' THEN (p_payload->>'provider_status')::integer END;
  v_auth boolean := coalesce((p_payload->>'auth_failure')::boolean,false);
BEGIN
  SELECT * INTO c FROM public.app_telephony_connections WHERE id=p_id AND status<>'archived' FOR UPDATE;
  IF c.id IS NULL THEN RAISE EXCEPTION 'Phone connection not found'; END IF;
  CASE p_action
    WHEN 'check_succeeded' THEN
      UPDATE public.app_telephony_connections SET status='waiting_for_test_call',last_error=null,provider_auth_failures=0,
        last_provider_status=v_status,updated_at=now() WHERE id=c.id;
      IF c.provider='maqsam' THEN UPDATE app_private.maqsam_auto_import SET connection_id=c.id WHERE singleton; END IF;
    WHEN 'check_failed' THEN
      UPDATE public.app_telephony_connections SET status='failed',last_error=left(coalesce(nullif(p_payload->>'code',''),'provider_unavailable'),500),
        provider_auth_failures=CASE WHEN v_auth THEN provider_auth_failures+1 ELSE 0 END,last_provider_status=v_status,updated_at=now() WHERE id=c.id;
    WHEN 'save_channels' THEN
      IF jsonb_typeof(p_payload->'channels')<>'array' OR jsonb_array_length(p_payload->'channels')>200 THEN RAISE EXCEPTION 'Invalid channel list'; END IF;
      FOR item IN SELECT value FROM jsonb_array_elements(p_payload->'channels') LOOP
        INSERT INTO public.app_telephony_channels(connection_id,provider_channel_id,number,name) VALUES(c.id,item->>'id',item->>'number',left(coalesce(item->>'name',''),160))
        ON CONFLICT(connection_id,provider_channel_id) DO UPDATE SET number=excluded.number,name=excluded.name,updated_at=now();
      END LOOP;
    WHEN 'save_agents' THEN
      IF jsonb_typeof(p_payload->'agents')<>'array' OR jsonb_array_length(p_payload->'agents')>1000 THEN RAISE EXCEPTION 'Invalid staff list'; END IF;
      FOR item IN SELECT value FROM jsonb_array_elements(p_payload->'agents') LOOP
        v_provider_user:=coalesce(nullif(item->>'userId',''),item->>'id');
        IF v_provider_user IS NULL OR char_length(v_provider_user)>200 THEN RAISE EXCEPTION 'Invalid provider staff identity'; END IF;
        SELECT min(u.id::text)::uuid INTO matched FROM public.users u WHERE nullif(item->>'email','') IS NOT NULL AND lower(u.email)=lower(item->>'email') HAVING count(*)=1;
        INSERT INTO public.app_telephony_agents(connection_id,provider_user_id,provider_name,provider_email,user_id,mapped_by,active)
        VALUES(c.id,v_provider_user,left(coalesce(item->>'name',''),200),nullif(item->>'email',''),matched,CASE WHEN matched IS NOT NULL THEN 'email' END,coalesce((item->>'active')::boolean,true))
        ON CONFLICT(connection_id,provider_user_id) DO UPDATE SET provider_name=excluded.provider_name,provider_email=excluded.provider_email,
          active=excluded.active,user_id=coalesce(public.app_telephony_agents.user_id,excluded.user_id),
          mapped_by=coalesce(public.app_telephony_agents.mapped_by,excluded.mapped_by),updated_at=now();
      END LOOP;
    WHEN 'provider_event' THEN
      UPDATE public.app_telephony_connections SET last_event_at=now(),status=CASE WHEN status IN ('waiting_for_test_call','failed','checking') THEN 'live' ELSE status END,
        last_error=null,provider_auth_failures=0,last_provider_status=null,updated_at=now() WHERE id=c.id;
    ELSE RAISE EXCEPTION 'Unknown service action';
  END CASE;
  RETURN jsonb_build_object('connection_id',c.id,'saved',true);
END $$;
COMMIT;

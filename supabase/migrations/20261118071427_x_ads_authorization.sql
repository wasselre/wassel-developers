-- Distinct one-time OAuth1 request credentials and X Ads login/account bindings.
BEGIN;
SET LOCAL lock_timeout='5s';
ALTER TABLE public.app_ad_platform_accounts DROP CONSTRAINT IF EXISTS app_ad_platform_accounts_platform_check;
ALTER TABLE public.app_ad_platform_accounts ADD CONSTRAINT app_ad_platform_accounts_platform_check CHECK(platform IN ('tiktok','snapchat','x'));
CREATE OR REPLACE FUNCTION public.app_social_connection_permits(p_platform text, p_external_id text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS(
    SELECT 1 FROM public.app_social_connections c
     WHERE c.platform = p_platform AND c.external_id = p_external_id
       AND c.health = 'connected' AND c.token_secret_name IS NOT NULL
       AND (c.token_expires_at IS NULL OR c.token_expires_at > now()))
  OR EXISTS(
    SELECT 1 FROM public.app_social_connections c
      JOIN public.app_social_connections l
        ON l.platform = 'google_ads' AND l.account_kind = 'login' AND l.mode = 'client_owned'
       AND l.external_id = c.parent_external_id
     WHERE p_platform = 'google_ads' AND c.platform = 'google_ads' AND c.account_kind = 'customer'
       AND c.mode = 'client_owned' AND c.external_id = p_external_id AND c.health = 'connected'
       AND l.health = 'connected' AND l.token_secret_name IS NOT NULL
       AND (l.token_expires_at IS NULL OR l.token_expires_at > now()))
  OR EXISTS(
    SELECT 1 FROM public.app_ad_platform_accounts a
      JOIN public.app_social_connections l ON l.id = a.connection_id
     WHERE p_platform = 'snapchat' AND a.platform = 'snapchat' AND a.external_id = p_external_id
       AND l.platform = 'snapchat' AND l.account_kind = 'profile' AND l.mode = 'client_owned'
       AND l.health = 'connected' AND l.token_secret_name IS NOT NULL
       AND (l.token_expires_at IS NULL OR l.token_expires_at > now()))
 OR EXISTS(
  SELECT 1 FROM public.app_ad_platform_accounts a
  JOIN public.app_social_connections l ON l.id=a.connection_id AND l.platform='x' AND l.account_kind='login'
  JOIN public.app_social_connections c ON c.platform='x' AND c.account_kind='ad_account' AND c.external_id=a.external_id AND c.parent_external_id=l.external_id
  WHERE p_platform='x' AND a.platform='x' AND a.external_id=p_external_id AND c.health='connected'
    AND l.health='connected' AND l.mode='client_owned' AND l.token_secret_name IS NOT NULL
 )
$$;
CREATE OR REPLACE FUNCTION app_private.ad_platform_account_holder_check() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE h public.app_social_connections; BEGIN
 SELECT * INTO h FROM public.app_social_connections WHERE id=NEW.connection_id;
 IF h.id IS NULL OR h.platform<>NEW.platform OR h.mode<>'client_owned'
   OR (NEW.platform='tiktok' AND (h.account_kind<>'ad_account' OR h.external_id<>NEW.external_id))
   OR (NEW.platform='snapchat' AND h.account_kind<>'profile')
   OR (NEW.platform='x' AND (h.account_kind<>'login' OR left(h.external_id,6)<>'x_ads_')) THEN
   RAISE EXCEPTION 'ad_account_holder_invalid' USING ERRCODE='22023'; END IF;
 NEW.updated_at=now();RETURN NEW;
END $$;
CREATE TABLE public.app_ads_rate_limits(bucket text PRIMARY KEY,retry_at timestamptz NOT NULL);
ALTER TABLE public.app_ads_rate_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_ads_rate_limits FROM PUBLIC,anon,authenticated;
GRANT ALL ON public.app_ads_rate_limits TO service_role;
CREATE TABLE public.app_x_ads_requests(
 nonce text PRIMARY KEY, token_hash text UNIQUE NOT NULL CHECK(token_hash ~ '^[0-9a-f]{64}$'),
 actor uuid NOT NULL, secret_name text NOT NULL, expires_at timestamptz NOT NULL
);
ALTER TABLE public.app_x_ads_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_x_ads_requests FROM PUBLIC,anon,authenticated;
GRANT ALL ON public.app_x_ads_requests TO service_role;
CREATE FUNCTION app_private.x_ads_requests_purge() RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r record; BEGIN
 FOR r IN DELETE FROM public.app_x_ads_requests WHERE expires_at<=now() RETURNING nonce,secret_name LOOP
   DELETE FROM vault.secrets WHERE name=r.secret_name AND name='x_ads_request:'||r.nonce;
 END LOOP;
END $$;
REVOKE ALL ON FUNCTION app_private.x_ads_requests_purge() FROM PUBLIC,anon,authenticated;
CREATE FUNCTION public.app_x_ads_request_store(p_nonce text,p_hash text,p_actor uuid,p_secret text,p_expires timestamptz) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ BEGIN
 PERFORM app_private.x_ads_requests_purge();
 IF p_nonce !~ '^[A-Za-z0-9_-]{22}$' OR p_expires<=now() OR p_expires>now()+interval '11 minutes' OR length(p_secret) NOT BETWEEN 1 AND 2048 THEN
   RAISE EXCEPTION 'Invalid OAuth request' USING ERRCODE='22023'; END IF;
 INSERT INTO public.app_x_ads_requests VALUES(p_nonce,p_hash,p_actor,'x_ads_request:'||p_nonce,p_expires);
 PERFORM vault.create_secret(p_secret,'x_ads_request:'||p_nonce,'Temporary X Ads OAuth request');
END $$;
CREATE FUNCTION public.app_x_ads_request_consume(p_nonce text,p_hash text,p_actor uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_name text;v_secret text; BEGIN
 PERFORM app_private.x_ads_requests_purge();
 DELETE FROM public.app_x_ads_requests WHERE nonce=p_nonce AND token_hash=p_hash AND actor=p_actor AND expires_at>now() RETURNING secret_name INTO v_name;
 IF v_name IS NULL THEN RETURN NULL; END IF;
 SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name=v_name;
 DELETE FROM vault.secrets WHERE name=v_name AND name='x_ads_request:'||p_nonce;
 RETURN v_secret;
END $$;
REVOKE ALL ON FUNCTION public.app_x_ads_request_store(text,text,uuid,text,timestamptz),public.app_x_ads_request_consume(text,text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.app_x_ads_request_store(text,text,uuid,text,timestamptz),public.app_x_ads_request_consume(text,text,uuid) TO service_role;
CREATE FUNCTION public.app_x_ads_account_add(p_login uuid,p_id text,p_name text,p_timezone text,p_currency text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE l public.app_social_connections; BEGIN
 SELECT * INTO l FROM public.app_social_connections WHERE id=p_login AND platform='x' AND account_kind='login' AND left(external_id,6)='x_ads_' AND health='connected' FOR UPDATE;
 IF l.id IS NULL OR p_id !~ '^[A-Za-z0-9_-]{1,100}$' OR p_currency<>'SAR' OR NULLIF(btrim(p_name),'') IS NULL THEN
   RAISE EXCEPTION 'Invalid X account' USING ERRCODE='22023'; END IF;
 INSERT INTO public.app_social_connections(platform,account_kind,external_id,display_name,scopes,health,mode,parent_external_id,connected_by)
   VALUES('x','ad_account',p_id,p_name,'{}','connected','client_owned',l.external_id,l.connected_by)
 ON CONFLICT(platform,account_kind,external_id) DO UPDATE SET display_name=EXCLUDED.display_name,health='connected',parent_external_id=EXCLUDED.parent_external_id,revoked_at=NULL;
 INSERT INTO public.app_ad_platform_accounts(platform,external_id,connection_id,name,currency,timezone,status,test_account)
   VALUES('x',p_id,l.id,p_name,p_currency,p_timezone,'ACCEPTED',false)
 ON CONFLICT(platform,external_id) DO UPDATE SET connection_id=EXCLUDED.connection_id,name=EXCLUDED.name,currency=EXCLUDED.currency,timezone=EXCLUDED.timezone,status='ACCEPTED';
END $$;
REVOKE ALL ON FUNCTION public.app_x_ads_account_add(uuid,text,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.app_x_ads_account_add(uuid,text,text,text,text) TO service_role;
DO $cron$ BEGIN
 IF to_regclass('cron.job') IS NOT NULL THEN
   PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname='app-x-ads-request-purge';
   PERFORM cron.schedule('app-x-ads-request-purge','0 * * * *','select app_private.x_ads_requests_purge()');
 END IF;
END $cron$;
COMMIT;

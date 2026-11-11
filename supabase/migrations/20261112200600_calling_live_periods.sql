-- A wallet subscription reference cannot be reactivated after it has ended.
-- Give every entry into live its own reference and retain it for pause/archive.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

ALTER TABLE public.app_telephony_connections ADD COLUMN calling_live_period_id uuid;
UPDATE public.app_telephony_connections
SET calling_live_period_id=gen_random_uuid()
WHERE status='live' AND calling_live_period_id IS NULL;

CREATE FUNCTION app_private.calling_live_period() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app_private,pg_temp AS $$
BEGIN
  IF NEW.status='live' AND (TG_OP='INSERT' OR OLD.status IS DISTINCT FROM 'live') THEN
    NEW.calling_live_period_id:=gen_random_uuid();
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION app_private.calling_live_period() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER app_calling_live_period BEFORE INSERT OR UPDATE OF status ON public.app_telephony_connections
  FOR EACH ROW EXECUTE FUNCTION app_private.calling_live_period();

CREATE OR REPLACE FUNCTION app_private.calling_wallet_connection() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app_private,pg_temp AS $$
BEGIN
  IF NEW.calling_live_period_id IS NULL THEN RETURN NEW; END IF;
  IF NEW.status='live' AND (TG_OP='INSERT' OR OLD.status IS DISTINCT FROM 'live') THEN
    PERFORM app_private.calling_wallet_subscription('calling_connection:'||NEW.id||':'||NEW.calling_live_period_id,'activate');
  ELSIF NEW.status='paused' AND (TG_OP='INSERT' OR OLD.status IS DISTINCT FROM 'paused') THEN
    PERFORM app_private.calling_wallet_subscription('calling_connection:'||NEW.id||':'||NEW.calling_live_period_id,'pause');
  ELSIF NEW.status='archived' AND (TG_OP='INSERT' OR OLD.status IS DISTINCT FROM 'archived') THEN
    PERFORM app_private.calling_wallet_subscription('calling_connection:'||NEW.id||':'||NEW.calling_live_period_id,'archive');
  END IF;
  RETURN NEW;
END $$;

COMMIT;

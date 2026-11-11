BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

ALTER TABLE public.app_wallet ADD COLUMN IF NOT EXISTS included_storage_gb numeric(10,2) NOT NULL DEFAULT 8 CHECK (included_storage_gb >= 0);
ALTER TABLE public.app_wallet ADD COLUMN IF NOT EXISTS storage_block_uploads boolean NOT NULL DEFAULT false;

CREATE TABLE public.app_storage_readings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  db_bytes bigint NOT NULL,
  files_bytes bigint NOT NULL,
  by_bucket jsonb NOT NULL DEFAULT '[]'::jsonb,
  read_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.app_storage_snapshots (
  day date PRIMARY KEY,
  db_bytes bigint NOT NULL,
  files_bytes bigint NOT NULL,
  total_bytes bigint NOT NULL,
  quota_bytes numeric(20,0) NOT NULL,
  used_pct numeric(10,2) NOT NULL,
  read_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION public.app_storage_quota() RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
  SELECT round((w.included_storage_gb + 50 * coalesce((SELECT sum(s.quantity) FROM public.app_subscriptions s
    WHERE s.item = 'storage_pack_50' AND s.state = 'active' AND NOT s.shadow), 0)) * 1073741824)
    FROM public.app_wallet w WHERE w.id
$$;

CREATE OR REPLACE FUNCTION app_private.storage_usage_json(p_db_bytes bigint, p_files_bytes bigint, p_by_bucket jsonb,
  p_read_at timestamptz, p_cached boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
DECLARE quota numeric := public.app_storage_quota(); total numeric := p_db_bytes + p_files_bytes; pct numeric;
BEGIN
  pct := CASE WHEN quota > 0 THEN round(total * 100 / quota, 2) ELSE 100 END;
  RETURN jsonb_build_object('db_bytes', p_db_bytes, 'files_bytes', p_files_bytes, 'total_bytes', total,
    'by_bucket', coalesce(p_by_bucket, '[]'::jsonb), 'read_at', p_read_at, 'cached', p_cached,
    'quota_bytes', quota, 'used_pct', pct,
    'level', CASE WHEN pct >= 100 THEN 'full' WHEN pct >= 80 THEN 'warn80' ELSE 'ok' END);
END $$;

CREATE OR REPLACE FUNCTION app_private.storage_reading() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
DECLARE db_bytes bigint; files_bytes bigint := 0; buckets jsonb := '[]'::jsonb; reading jsonb; pct numeric; mon text;
BEGIN
  SELECT pg_database_size(current_database()) INTO db_bytes;
  IF to_regclass('storage.objects') IS NOT NULL THEN
    EXECUTE $objects$SELECT coalesce(sum(bytes), 0)::bigint,
      coalesce(jsonb_agg(jsonb_build_object('bucket', bucket_id, 'bytes', bytes) ORDER BY bucket_id)
        FILTER (WHERE bucket_id IS NOT NULL), '[]'::jsonb)
      FROM (SELECT o.bucket_id, sum(CASE WHEN o.metadata->>'size' ~ '^[0-9]+$' THEN (o.metadata->>'size')::bigint ELSE 0 END) AS bytes
        FROM storage.objects o GROUP BY o.bucket_id) x$objects$ INTO files_bytes, buckets;
  END IF;
  INSERT INTO public.app_storage_readings(id, db_bytes, files_bytes, by_bucket, read_at)
  VALUES (true, db_bytes, files_bytes, buckets, now())
  ON CONFLICT (id) DO UPDATE SET db_bytes = excluded.db_bytes, files_bytes = excluded.files_bytes,
    by_bucket = excluded.by_bucket, read_at = excluded.read_at;
  reading := app_private.storage_usage_json(db_bytes, files_bytes, buckets, now(), false);
  IF NOT EXISTS (SELECT 1 FROM public.app_wallet WHERE id AND billing_mode = 'wallet') THEN RETURN reading; END IF;
  pct := (reading->>'used_pct')::numeric;
  mon := to_char(app_private.ai_month_of(now()), 'YYYY-MM');
  IF pct >= 100 THEN
    PERFORM app_private.wallet_notice('storage_100', 'month:' || mon,
      'Storage is full', 'امتلأت مساحة التخزين',
      'Storage reached 100% of the current allowance. Add a storage pack or remove unneeded files.',
      'بلغ التخزين ١٠٠٪ من المساحة الحالية. أضف حزمة تخزين أو احذف الملفات غير المطلوبة.');
  ELSIF pct >= 80 THEN
    PERFORM app_private.wallet_notice('storage_80', 'month:' || mon,
      'Storage is above 80%', 'تجاوز التخزين ٨٠٪',
      'Storage is at ' || pct || '% of the current allowance. Add a 50 GB storage pack before it fills.',
      'بلغ التخزين ' || pct || '٪ من المساحة الحالية. أضف حزمة ٥٠ جيجابايت قبل امتلائها.');
  END IF;
  RETURN reading;
END $$;

CREATE OR REPLACE FUNCTION public.app_storage_usage_live(p_refresh boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
DECLARE r public.app_storage_readings;
BEGIN
  IF NOT app_private.has('technical', 'storage.usage_view') THEN RAISE EXCEPTION 'Permission required: storage usage' USING ERRCODE = '42501'; END IF;
  SELECT * INTO r FROM public.app_storage_readings WHERE id FOR UPDATE;
  IF r.id IS NOT NULL AND (NOT coalesce(p_refresh, false) OR r.read_at > now() - interval '1 minute') THEN
    RETURN app_private.storage_usage_json(r.db_bytes, r.files_bytes, r.by_bucket, r.read_at, true);
  END IF;
  RETURN app_private.storage_reading();
END $$;

CREATE OR REPLACE FUNCTION app_private.storage_snapshot() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
DECLARE reading jsonb := app_private.storage_reading();
BEGIN
  INSERT INTO public.app_storage_snapshots(day, db_bytes, files_bytes, total_bytes, quota_bytes, used_pct, read_at)
  VALUES ((now() AT TIME ZONE app_private.ai_zone())::date, (reading->>'db_bytes')::bigint,
    (reading->>'files_bytes')::bigint, (reading->>'total_bytes')::bigint, (reading->>'quota_bytes')::numeric,
    (reading->>'used_pct')::numeric, (reading->>'read_at')::timestamptz)
  ON CONFLICT (day) DO UPDATE SET db_bytes = excluded.db_bytes, files_bytes = excluded.files_bytes,
    total_bytes = excluded.total_bytes, quota_bytes = excluded.quota_bytes, used_pct = excluded.used_pct, read_at = excluded.read_at;
  RETURN reading;
END $$;

CREATE OR REPLACE FUNCTION public.app_storage_history(p_days integer DEFAULT 30) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
BEGIN
  IF NOT app_private.has('technical', 'storage.usage_view') THEN RAISE EXCEPTION 'Permission required: storage usage' USING ERRCODE = '42501'; END IF;
  IF p_days IS NULL OR p_days < 1 OR p_days > 365 THEN RAISE EXCEPTION 'Choose between 1 and 365 days' USING ERRCODE = 'WS422'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('day', s.day, 'db_bytes', s.db_bytes, 'files_bytes', s.files_bytes,
    'total_bytes', s.total_bytes, 'quota_bytes', s.quota_bytes, 'used_pct', s.used_pct, 'read_at', s.read_at) ORDER BY s.day DESC)
    FROM (SELECT * FROM public.app_storage_snapshots ORDER BY day DESC LIMIT p_days) s), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION app_private.storage_upload_allowed() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$ SELECT NOT storage_block_uploads FROM public.app_wallet WHERE id $$;

DO $storage_upload_policy$
BEGIN
  IF to_regclass('storage.objects') IS NOT NULL THEN
    DROP POLICY IF EXISTS app_wallet_storage_limit ON storage.objects;
    CREATE POLICY app_wallet_storage_limit ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated
      WITH CHECK ((SELECT app_private.storage_upload_allowed()));
  END IF;
END $storage_upload_policy$;

DO $storage_cron$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'app-storage-snapshot';
    PERFORM cron.schedule('app-storage-snapshot', '30 23 * * *', 'select app_private.storage_snapshot()');
  END IF;
END $storage_cron$;

CREATE TABLE public.app_wallet_settings_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  before_settings jsonb NOT NULL,
  after_settings jsonb NOT NULL,
  reason text,
  by_user uuid,
  at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION public.app_wallet_settings_set(p_discount_pct numeric DEFAULT NULL,
  p_floor_sar numeric DEFAULT NULL, p_credit_limit_sar numeric DEFAULT NULL,
  p_included_storage_gb numeric DEFAULT NULL, p_reason text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
DECLARE w public.app_wallet; before_settings jsonb; after_settings jsonb;
BEGIN
  IF (p_discount_pct IS NOT NULL AND p_discount_pct NOT BETWEEN 0 AND 100)
     OR (p_floor_sar IS NOT NULL AND p_floor_sar < 0)
     OR (p_credit_limit_sar IS NOT NULL AND p_credit_limit_sar < 0)
     OR (p_included_storage_gb IS NOT NULL AND p_included_storage_gb < 0) THEN
    RAISE EXCEPTION 'Wallet settings are outside their allowed bounds' USING ERRCODE = 'WS422';
  END IF;
  w := app_private.wallet_lock();
  before_settings := jsonb_build_object('discount_pct', w.discount_pct, 'floor_sar', w.floor_sar,
    'credit_limit_sar', w.credit_limit_sar, 'included_storage_gb', w.included_storage_gb);
  IF p_discount_pct IS NULL AND p_floor_sar IS NULL AND p_credit_limit_sar IS NULL AND p_included_storage_gb IS NULL THEN
    RETURN before_settings || jsonb_build_object('ok', true);
  END IF;
  UPDATE public.app_wallet SET discount_pct = coalesce(round(p_discount_pct, 2), discount_pct),
    floor_sar = coalesce(round(p_floor_sar, 4), floor_sar),
    credit_limit_sar = coalesce(round(p_credit_limit_sar, 4), credit_limit_sar),
    included_storage_gb = coalesce(round(p_included_storage_gb, 2), included_storage_gb),
    version = version + 1, updated_at = now() WHERE id RETURNING * INTO w;
  after_settings := jsonb_build_object('discount_pct', w.discount_pct, 'floor_sar', w.floor_sar,
    'credit_limit_sar', w.credit_limit_sar, 'included_storage_gb', w.included_storage_gb);
  INSERT INTO public.app_wallet_settings_log(before_settings, after_settings, reason, by_user)
  VALUES (before_settings, after_settings, p_reason, app_private.app_user_id());
  RETURN after_settings || jsonb_build_object('ok', true);
END $$;

DO $storage_grants$
DECLARE f text;
BEGIN
  ALTER TABLE public.app_storage_readings ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.app_storage_snapshots ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.app_wallet_settings_log ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON public.app_storage_readings, public.app_storage_snapshots, public.app_wallet_settings_log FROM PUBLIC, anon, authenticated;
  GRANT ALL ON public.app_storage_readings, public.app_storage_snapshots, public.app_wallet_settings_log TO service_role;
  FOREACH f IN ARRAY ARRAY['public.app_storage_quota()', 'app_private.storage_usage_json(bigint,bigint,jsonb,timestamptz,boolean)',
    'app_private.storage_reading()', 'app_private.storage_snapshot()',
    'public.app_wallet_settings_set(numeric,numeric,numeric,numeric,text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
END $storage_grants$;
REVOKE ALL ON FUNCTION public.app_storage_usage_live(boolean), public.app_storage_history(integer),
  app_private.storage_upload_allowed() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_storage_usage_live(boolean), public.app_storage_history(integer),
  app_private.storage_upload_allowed() TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

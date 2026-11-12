-- Daily WhatsApp use in the company's own database. The service role records provider facts;
-- people with whatsapp.usage.view read monthly aggregates. Wallet metering stays behind its own adapter.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE public.app_whatsapp_usage (
  line text NOT NULL CHECK (char_length(line) BETWEEN 1 AND 128),
  kind text NOT NULL CHECK (kind IN ('wassel', 'official')),
  day date NOT NULL,
  proxy_gb numeric NOT NULL DEFAULT 0 CHECK (proxy_gb >= 0),
  meta_marketing integer NOT NULL DEFAULT 0 CHECK (meta_marketing >= 0),
  meta_utility integer NOT NULL DEFAULT 0 CHECK (meta_utility >= 0),
  meta_authentication integer NOT NULL DEFAULT 0 CHECK (meta_authentication >= 0),
  meta_service integer NOT NULL DEFAULT 0 CHECK (meta_service >= 0),
  billable_count integer NOT NULL DEFAULT 0 CHECK (billable_count >= 0),
  cost numeric CHECK (cost IS NULL OR cost >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(line, day)
);
ALTER TABLE public.app_whatsapp_usage ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_whatsapp_usage FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_whatsapp_usage TO service_role;

CREATE FUNCTION public.app_whatsapp_usage_record(
  p_line text,
  p_kind text,
  p_day date,
  p_proxy_gb numeric DEFAULT 0,
  p_meta_marketing integer DEFAULT 0,
  p_meta_utility integer DEFAULT 0,
  p_meta_authentication integer DEFAULT 0,
  p_meta_service integer DEFAULT 0,
  p_billable_count integer DEFAULT 0,
  p_cost numeric DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_usage public.app_whatsapp_usage;
BEGIN
  IF p_line IS NULL OR char_length(p_line) NOT BETWEEN 1 AND 128 THEN RAISE EXCEPTION 'line is required' USING ERRCODE = 'WS422'; END IF;
  IF p_kind NOT IN ('wassel', 'official') THEN RAISE EXCEPTION 'Invalid line kind' USING ERRCODE = 'WS422'; END IF;
  IF p_day IS NULL THEN RAISE EXCEPTION 'day is required' USING ERRCODE = 'WS422'; END IF;
  IF coalesce(p_proxy_gb, 0) < 0 OR coalesce(p_meta_marketing, 0) < 0 OR coalesce(p_meta_utility, 0) < 0
     OR coalesce(p_meta_authentication, 0) < 0 OR coalesce(p_meta_service, 0) < 0
     OR coalesce(p_billable_count, 0) < 0 OR coalesce(p_cost, 0) < 0 THEN
    RAISE EXCEPTION 'Usage cannot be negative' USING ERRCODE = 'WS422';
  END IF;
  INSERT INTO public.app_whatsapp_usage(
    line, kind, day, proxy_gb, meta_marketing, meta_utility, meta_authentication,
    meta_service, billable_count, cost
  ) VALUES (
    p_line, p_kind, p_day, coalesce(p_proxy_gb, 0), coalesce(p_meta_marketing, 0),
    coalesce(p_meta_utility, 0), coalesce(p_meta_authentication, 0), coalesce(p_meta_service, 0),
    coalesce(p_billable_count, 0), p_cost
  )
  ON CONFLICT(line, day) DO UPDATE SET
    kind = EXCLUDED.kind,
    proxy_gb = app_whatsapp_usage.proxy_gb + EXCLUDED.proxy_gb,
    meta_marketing = app_whatsapp_usage.meta_marketing + EXCLUDED.meta_marketing,
    meta_utility = app_whatsapp_usage.meta_utility + EXCLUDED.meta_utility,
    meta_authentication = app_whatsapp_usage.meta_authentication + EXCLUDED.meta_authentication,
    meta_service = app_whatsapp_usage.meta_service + EXCLUDED.meta_service,
    billable_count = app_whatsapp_usage.billable_count + EXCLUDED.billable_count,
    cost = CASE WHEN EXCLUDED.cost IS NULL THEN app_whatsapp_usage.cost
                ELSE coalesce(app_whatsapp_usage.cost, 0) + EXCLUDED.cost END,
    updated_at = now()
  RETURNING * INTO v_usage;
  RETURN to_jsonb(v_usage);
END $$;

-- A usage row's line as people know it: its label and number. The line is a session name, or an
-- official line's id once official lines carry one.
CREATE FUNCTION app_private.wa_usage_line_name(p_line text, OUT label_ar text, OUT label_en text, OUT phone text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_session text := p_line;
BEGIN
  IF to_regclass('public.app_whatsapp_cloud_lines') IS NOT NULL
     AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'app_whatsapp_cloud_lines' AND column_name = 'id') THEN
    EXECUTE 'SELECT session_name FROM public.app_whatsapp_cloud_lines WHERE id::text = $1' INTO v_session USING p_line;
    v_session := coalesce(v_session, p_line);
  END IF;
  SELECT c.label_ar, c.label_en, coalesce(c.paired_phone, c.expected_phone) INTO label_ar, label_en, phone
    FROM public.app_whatsapp_connections c WHERE c.session_name = v_session;
END $$;
REVOKE ALL ON FUNCTION app_private.wa_usage_line_name(text) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.app_whatsapp_usage_month(p_month date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_month date;
BEGIN
  IF app_private.can('technical', 'whatsapp.usage.view') = 'none' THEN
    RAISE EXCEPTION 'Permission required: WhatsApp usage' USING ERRCODE = 'WS403';
  END IF;
  IF p_month IS NULL THEN RAISE EXCEPTION 'month is required' USING ERRCODE = 'WS422'; END IF;
  v_month := date_trunc('month', p_month)::date;
  RETURN jsonb_build_object(
    'month', v_month,
    'lines', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'line', u.line, 'kind', u.kind, 'proxy_gb', u.proxy_gb,
        -- People see the line's own name and number, never its internal id.
        'label_ar', n.label_ar, 'label_en', n.label_en, 'phone', n.phone,
        'meta_marketing', u.meta_marketing, 'meta_utility', u.meta_utility,
        'meta_authentication', u.meta_authentication, 'meta_service', u.meta_service,
        'billable_count', u.billable_count, 'cost', u.cost
      ) ORDER BY u.line) FROM (
        SELECT line, max(kind) AS kind, sum(proxy_gb) AS proxy_gb,
          sum(meta_marketing) AS meta_marketing, sum(meta_utility) AS meta_utility,
          sum(meta_authentication) AS meta_authentication, sum(meta_service) AS meta_service,
          sum(billable_count) AS billable_count, sum(cost) AS cost
          FROM public.app_whatsapp_usage
         WHERE day >= v_month AND day < (v_month + interval '1 month')::date
         GROUP BY line
      ) u
      LEFT JOIN LATERAL app_private.wa_usage_line_name(u.line) n ON true
    ), '[]'::jsonb),
    'totals', coalesce((
      SELECT jsonb_build_object(
        'proxy_gb', sum(proxy_gb), 'meta_marketing', sum(meta_marketing),
        'meta_utility', sum(meta_utility), 'meta_authentication', sum(meta_authentication),
        'meta_service', sum(meta_service), 'billable_count', sum(billable_count), 'cost', sum(cost)
      ) FROM public.app_whatsapp_usage
      WHERE day >= v_month AND day < (v_month + interval '1 month')::date
    ), '{}'::jsonb)
  );
END $$;

REVOKE ALL ON FUNCTION public.app_whatsapp_usage_record(text, text, date, numeric, integer, integer, integer, integer, integer, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_usage_record(text, text, date, numeric, integer, integer, integer, integer, integer, numeric) TO service_role;
REVOKE ALL ON FUNCTION public.app_whatsapp_usage_month(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_usage_month(date) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

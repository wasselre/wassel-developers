BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

INSERT INTO public.fleet_permission_catalog(key, label_en, label_ar) VALUES
  ('whatsapp.ops.view', 'View customer WhatsApp lines', 'عرض خطوط واتساب للعملاء'),
  ('whatsapp.ops.lines', 'Set up customer WhatsApp lines', 'إعداد خطوط واتساب للعملاء'),
  ('whatsapp.ops.stock', 'Manage phone stock', 'إدارة مخزون الهواتف')
ON CONFLICT (key) DO NOTHING;

CREATE TABLE public.wa_ops_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  at timestamptz NOT NULL DEFAULT now(),
  kind text NOT NULL,
  company text REFERENCES public.fleet_companies(slug) ON DELETE RESTRICT,
  gateway_id text REFERENCES public.wa_gateways(id) ON DELETE RESTRICT,
  phone uuid REFERENCES public.wa_phones(id) ON DELETE RESTRICT,
  session text,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(detail) = 'object'),
  resolved_at timestamptz
);
CREATE INDEX wa_ops_alerts_open ON public.wa_ops_alerts(at) WHERE resolved_at IS NULL;
ALTER TABLE public.wa_ops_alerts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wa_ops_alerts FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.wa_ops_alerts TO service_role;

CREATE FUNCTION public.wa_ops_open_orders()
RETURNS TABLE(
  id uuid, company text, company_order_id uuid, kind text, phone_e164 text,
  state text, queue text, phone uuid, assigned_to text, checklist jsonb,
  failure_reason text, created_at timestamptz, updated_at timestamptz
)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  IF control_private.can('whatsapp.ops.view') IS NOT TRUE THEN
    RAISE EXCEPTION 'Permission required: view WhatsApp operations' USING ERRCODE = 'WS403';
  END IF;
  RETURN QUERY
    SELECT o.id, o.company, o.company_order_id, o.kind, o.phone_e164, o.state,
           o.queue, o.phone, o.assigned_to, o.checklist, o.failure_reason, o.created_at, o.updated_at
      FROM public.wa_line_service_orders o
     WHERE o.state NOT IN ('live', 'cancelled', 'number_banned')
     ORDER BY o.created_at, o.id;
END $$;

CREATE FUNCTION public.wa_ops_lines()
RETURNS TABLE(
  company text, company_order_id uuid, state text, failure_reason text,
  phone uuid, duoplus_id text, phone_state text, power_mode text, power_status text, phone_seen_at timestamptz,
  proxy_gb_this_month numeric, proxy_unit text,
  gateway_id text, gateway_capacity integer, gateway_lines bigint, gateway_fill_percent numeric
)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  IF control_private.can('whatsapp.ops.view') IS NOT TRUE THEN
    RAISE EXCEPTION 'Permission required: view WhatsApp operations' USING ERRCODE = 'WS403';
  END IF;
  RETURN QUERY
    SELECT o.company, o.company_order_id, o.state, o.failure_reason,
           p.id, p.duoplus_id, p.state, p.power_mode, p.power_status, p.phone_seen_at,
           u.proxy_bytes / 1073741824.0,
           u.proxy_unit,
           t.gateway_id, g.capacity,
           (SELECT count(*) FROM public.wa_line_service_orders active
             WHERE active.company = t.company AND active.state NOT IN ('cancelled', 'number_banned')),
           CASE WHEN g.capacity IS NULL THEN NULL
                ELSE round((SELECT count(*)::numeric * 100 / g.capacity FROM public.wa_line_service_orders active
                             WHERE active.company = t.company AND active.state NOT IN ('cancelled', 'number_banned')), 1)
           END
      FROM public.wa_line_service_orders o
      LEFT JOIN public.wa_phones p ON p.id = o.phone
      LEFT JOIN LATERAL (
        SELECT CASE WHEN bool_and(d.proxy_bytes IS NOT NULL) THEN sum(d.proxy_bytes) ELSE NULL END AS proxy_bytes,
               CASE WHEN count(DISTINCT d.proxy_unit) = 1 THEN min(d.proxy_unit) ELSE 'mixed' END AS proxy_unit
          FROM public.wa_usage_daily d
         WHERE d.phone = o.phone
           AND d.day >= date_trunc('month', current_date)::date
           AND d.day <= current_date
      ) u ON true
      LEFT JOIN public.wa_gateway_tenants t ON t.company = o.company AND t.removed_at IS NULL
      LEFT JOIN public.wa_gateways g ON g.id = t.gateway_id
     ORDER BY o.company, o.created_at, o.company_order_id;
END $$;

CREATE FUNCTION public.wa_ops_gateways()
RETURNS TABLE(
  id text, gcp_project text, region text, machine_type text, origin text,
  status text, capacity integer, tenant_count bigint, lines bigint,
  fill_percent numeric, add_server boolean
)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  IF control_private.can('whatsapp.ops.view') IS NOT TRUE THEN
    RAISE EXCEPTION 'Permission required: view WhatsApp operations' USING ERRCODE = 'WS403';
  END IF;
  RETURN QUERY
    SELECT g.id, g.gcp_project, g.region, g.machine_type, g.origin, g.status, g.capacity,
           count(t.id),
           coalesce((SELECT count(*) FROM public.wa_line_service_orders o
                      JOIN public.wa_gateway_tenants gt ON gt.company = o.company AND gt.gateway_id = g.id AND gt.removed_at IS NULL
                      WHERE o.state NOT IN ('cancelled', 'number_banned')), 0),
           round(coalesce((SELECT count(*)::numeric * 100 / g.capacity FROM public.wa_line_service_orders o
                            JOIN public.wa_gateway_tenants gt ON gt.company = o.company AND gt.gateway_id = g.id AND gt.removed_at IS NULL
                            WHERE o.state NOT IN ('cancelled', 'number_banned')), 0), 1),
           coalesce((SELECT count(*) >= ceil(g.capacity * 0.8) FROM public.wa_line_service_orders o
                      JOIN public.wa_gateway_tenants gt ON gt.company = o.company AND gt.gateway_id = g.id AND gt.removed_at IS NULL
                      WHERE o.state NOT IN ('cancelled', 'number_banned')), false)
      FROM public.wa_gateways g
      LEFT JOIN public.wa_gateway_tenants t ON t.gateway_id = g.id AND t.removed_at IS NULL
     GROUP BY g.id
     ORDER BY g.id;
END $$;

CREATE FUNCTION public.wa_ops_order_step_done(p_id uuid, p_step text, p_actor text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE
  v_order public.wa_line_service_orders;
  v_step jsonb;
  v_index integer;
  v_expected text[];
  v_previous text;
  v_ready boolean;
BEGIN
  IF control_private.can('whatsapp.ops.lines') IS NOT TRUE THEN
    RAISE EXCEPTION 'Permission required: set up WhatsApp lines' USING ERRCODE = 'WS403';
  END IF;
  IF p_actor IS NULL OR char_length(trim(p_actor)) = 0 THEN
    RAISE EXCEPTION 'An operator is required' USING ERRCODE = 'WS422';
  END IF;
  SELECT * INTO v_order FROM public.wa_line_service_orders WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Line order not found' USING ERRCODE = 'WS404'; END IF;
  IF v_order.state IN ('live', 'cancelled', 'number_banned') THEN
    RAISE EXCEPTION 'A closed line order cannot change checklist steps' USING ERRCODE = 'WS409';
  END IF;
  SELECT value, (ordinality - 1)::integer INTO v_step, v_index
    FROM jsonb_array_elements(v_order.checklist) WITH ORDINALITY
   WHERE value ->> 'name' = p_step;
  IF v_step IS NULL THEN RAISE EXCEPTION 'Unknown checklist step' USING ERRCODE = 'WS422'; END IF;
  -- A setup step is done once; an outcome (wrong code, new code, PIN asked …) can repeat.
  IF coalesce(v_step ->> 'kind', 'step') = 'step' AND coalesce(v_step ->> 'status', 'pending') <> 'pending' THEN
    RAISE EXCEPTION 'Checklist step is already done' USING ERRCODE = 'WS409';
  END IF;
  v_expected := CASE p_step
    WHEN 'reserve_phone' THEN ARRAY['ordered', 'needs_help']
    WHEN 'power_on' THEN ARRAY['phone_ready', 'needs_help']
    WHEN 'enter_number' THEN ARRAY['phone_ready', 'needs_help']
    WHEN 'wait_for_code' THEN ARRAY['number_sent', 'needs_help']
    WHEN 'type_code' THEN ARRAY['waiting_for_code', 'code_checking', 'needs_help']
    WHEN 'type_pin' THEN ARRAY['pin_needed', 'needs_help']
    WHEN 'set_profile' THEN ARRAY['registered', 'needs_help']
    WHEN 'open_linked_devices' THEN ARRAY['registered', 'needs_help']
    WHEN 'type_gateway_pairing_code' THEN ARRAY['linking', 'needs_help']
    WHEN 'confirm_number' THEN ARRAY['checking_number', 'needs_help']
    WHEN 'report_pin_needed' THEN ARRAY['waiting_for_code', 'code_checking']
    WHEN 'report_wrong_code' THEN ARRAY['waiting_for_code', 'code_checking']
    WHEN 'retry_code' THEN ARRAY['wrong_code', 'code_expired']
    WHEN 'report_code_expired' THEN ARRAY['waiting_for_code', 'code_checking', 'pin_needed']
    WHEN 'report_number_banned' THEN ARRAY['ordered', 'phone_ready', 'number_sent', 'waiting_for_code', 'code_checking', 'pin_needed', 'registered', 'linking', 'checking_number', 'wrong_code', 'code_expired', 'needs_help']
    WHEN 'report_needs_help' THEN ARRAY['ordered', 'phone_ready', 'number_sent', 'waiting_for_code', 'code_checking', 'pin_needed', 'registered', 'linking', 'checking_number', 'wrong_code', 'code_expired']
    ELSE NULL END;
  IF v_expected IS NULL OR NOT v_order.state = ANY(v_expected) THEN
    RAISE EXCEPTION 'Checklist step is out of sequence for state %', v_order.state USING ERRCODE = 'WS409';
  END IF;
  v_previous := CASE p_step
    WHEN 'power_on' THEN 'reserve_phone'
    WHEN 'enter_number' THEN 'power_on'
    WHEN 'wait_for_code' THEN 'enter_number'
    WHEN 'type_code' THEN 'wait_for_code'
    WHEN 'type_pin' THEN 'wait_for_code'
    WHEN 'set_profile' THEN 'type_code'
    WHEN 'open_linked_devices' THEN 'set_profile'
    WHEN 'type_gateway_pairing_code' THEN 'open_linked_devices'
    WHEN 'confirm_number' THEN 'type_gateway_pairing_code'
    ELSE NULL END;
  IF v_previous IS NOT NULL THEN
    IF p_step = 'set_profile' THEN
      SELECT coalesce(bool_or(value ->> 'name' IN ('type_code', 'type_pin') AND value ->> 'status' = 'done'), false)
        INTO v_ready FROM jsonb_array_elements(v_order.checklist);
    ELSE
      SELECT coalesce(bool_or(value ->> 'name' = v_previous AND value ->> 'status' = 'done'), false)
        INTO v_ready FROM jsonb_array_elements(v_order.checklist);
    END IF;
    IF NOT v_ready THEN RAISE EXCEPTION 'Complete the previous checklist step first' USING ERRCODE = 'WS409'; END IF;
  END IF;
  UPDATE public.wa_line_service_orders
     SET checklist = jsonb_set(checklist, ARRAY[v_index::text],
           v_step || jsonb_build_object('status', 'done', 'done_at', now(), 'actor', p_actor), false),
         updated_at = now()
   WHERE id = p_id
  RETURNING * INTO v_order;
  INSERT INTO public.wa_line_service_events(order_id, event_id, direction, kind, state, detail)
  VALUES (p_id, 'ops:' || gen_random_uuid()::text, 'internal', 'checklist_step', v_order.state,
          jsonb_build_object('step', p_step, 'actor', p_actor, 'outcome', v_step ->> 'targetState'));
  RETURN to_jsonb(v_order);
END $$;

REVOKE ALL ON FUNCTION public.wa_ops_open_orders(), public.wa_ops_lines(), public.wa_ops_gateways()
  FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.wa_ops_order_step_done(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.wa_ops_open_orders(), public.wa_ops_lines(), public.wa_ops_gateways()
  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.wa_ops_order_step_done(uuid, text, text) TO authenticated, service_role;

COMMIT;

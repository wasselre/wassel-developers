BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE public.wa_line_service_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company text NOT NULL REFERENCES public.fleet_companies(slug) ON DELETE RESTRICT,
  company_order_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('wassel', 'official')),
  phone_e164 text NOT NULL CHECK (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  state text NOT NULL DEFAULT 'ordered' CHECK (state IN (
    'ordered', 'phone_ready', 'number_sent', 'waiting_for_code', 'code_checking',
    'pin_needed', 'registered', 'linking', 'checking_number', 'live', 'wrong_code',
    'code_expired', 'number_banned', 'needs_help', 'cancelled'
  )),
  queue text NOT NULL DEFAULT 'assisted' CHECK (queue IN ('assisted', 'automation', 'closed')),
  phone uuid REFERENCES public.wa_phones(id) ON DELETE RESTRICT,
  assigned_to text,
  checklist jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(checklist) = 'array'),
  failure_reason text,
  callback_origin text CHECK (callback_origin IS NULL OR (callback_origin ~ '^https://[^/@]+$' AND position('@' in callback_origin) = 0)),
  callback_key_secret_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company, company_order_id)
);
CREATE INDEX wa_line_service_orders_open ON public.wa_line_service_orders(company, created_at)
  WHERE state NOT IN ('live', 'cancelled', 'number_banned');

CREATE TABLE public.wa_line_service_events (
  order_id uuid NOT NULL REFERENCES public.wa_line_service_orders(id) ON DELETE CASCADE,
  event_id text NOT NULL CHECK (char_length(event_id) BETWEEN 1 AND 200),
  direction text NOT NULL CHECK (direction IN ('inbound', 'outbound', 'internal')),
  kind text NOT NULL,
  state text,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(detail) = 'object'),
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (order_id, event_id)
);

ALTER TABLE public.wa_line_service_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wa_line_service_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wa_line_service_orders, public.wa_line_service_events FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.wa_line_service_orders, public.wa_line_service_events TO service_role;

COMMIT;

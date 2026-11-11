BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

CREATE TABLE public.app_wallet_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  method text NOT NULL DEFAULT 'card' CHECK (method IN ('card', 'transfer')),
  net_sar numeric(14,2) NOT NULL CHECK (net_sar > 0),
  vat_sar numeric(14,2) NOT NULL CHECK (vat_sar >= 0),
  gross_sar numeric(14,2) NOT NULL CHECK (gross_sar = net_sar + vat_sar),
  paid_halalas bigint,
  status text NOT NULL DEFAULT 'started' CHECK (status IN ('started', 'paid', 'failed')),
  provider_ref text UNIQUE,
  bank_ref text UNIQUE,
  note text,
  failed_reason text,
  shadow boolean NOT NULL DEFAULT true,
  seller jsonb NOT NULL DEFAULT '{}'::jsonb,
  buyer jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  paid_at timestamptz,
  CHECK (method <> 'transfer' OR bank_ref IS NOT NULL)
);

CREATE TABLE public.app_wallet_tax_exports (
  payment_id uuid PRIMARY KEY REFERENCES public.app_wallet_payments(id),
  format text NOT NULL DEFAULT 'wassel.invoice.v2' CHECK (format = 'wassel.invoice.v2'),
  payload jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'linked')),
  connector_ref text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION app_private.wallet_tax_export(p_payment_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
DECLARE p public.app_wallet_payments;
BEGIN
  SELECT * INTO p FROM public.app_wallet_payments WHERE id = p_payment_id;
  INSERT INTO public.app_wallet_tax_exports(payment_id, payload)
  VALUES (p.id, jsonb_build_object(
    'seller', p.seller, 'buyer', p.buyer,
    'net_sar', p.net_sar, 'vat_sar', p.vat_sar, 'gross_sar', p.gross_sar,
    'currency', 'SAR', 'lines', jsonb_build_array(jsonb_build_object(
      'description', 'Wallet top-up', 'quantity', 1, 'net_sar', p.net_sar, 'vat_sar', p.vat_sar, 'gross_sar', p.gross_sar)),
    'paid_at', p.paid_at, 'method', p.method, 'shadow', p.shadow))
  ON CONFLICT (payment_id) DO NOTHING;
END $$;

CREATE OR REPLACE FUNCTION public.app_wallet_topup_start(p_amount_sar numeric) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
DECLARE s public.app_ai_billing_settings; w public.app_wallet; p public.app_wallet_payments;
  net numeric; vat numeric; rate numeric;
BEGIN
  IF NOT app_private.has('technical', 'billing.pay') THEN
    RAISE EXCEPTION 'Permission required: wallet payment' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO s FROM public.app_ai_billing_settings WHERE id;
  IF p_amount_sar IS NULL OR p_amount_sar <> round(p_amount_sar, 2)
     OR p_amount_sar < s.topup_min_sar OR p_amount_sar > s.topup_max_sar THEN
    RAISE EXCEPTION 'A wallet top-up is % to % riyals', s.topup_min_sar, s.topup_max_sar USING ERRCODE = 'WS422';
  END IF;
  IF cardinality(app_private.ai_party_problems('issuer', s.issuer) || app_private.ai_party_problems('buyer', s.buyer)) > 0 THEN
    RAISE EXCEPTION 'Set Wassel''s and the buyer''s details before topping up' USING ERRCODE = 'WS422';
  END IF;
  SELECT * INTO w FROM public.app_wallet WHERE id;
  rate := (app_private.ai_month_view(app_private.ai_month_of(now()))).vat_pct;
  net := round(p_amount_sar, 2);
  vat := round(net * rate / 100, 2);
  INSERT INTO public.app_wallet_payments(net_sar, vat_sar, gross_sar, shadow, seller, buyer, created_by)
  VALUES (net, vat, net + vat, w.billing_mode <> 'wallet', s.issuer, s.buyer, app_private.app_user_id()) RETURNING * INTO p;
  RETURN jsonb_build_object('id', p.id, 'payment_id', p.id, 'purpose', 'wallet_topup',
    'net_sar', p.net_sar, 'vat_sar', p.vat_sar, 'gross_sar', p.gross_sar,
    'amount_halalas', round(p.gross_sar * 100)::bigint, 'currency', 'SAR');
END $$;

CREATE OR REPLACE FUNCTION public.app_wallet_payment_paid(p_payment_id uuid, p_paid_halalas bigint, p_provider_ref text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
DECLARE p public.app_wallet_payments; credit jsonb; mode text;
BEGIN
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'Only the server records a wallet payment' USING ERRCODE = '42501'; END IF;
  PERFORM app_private.wallet_lock();
  SELECT * INTO p FROM public.app_wallet_payments WHERE id = p_payment_id FOR UPDATE;
  IF p.id IS NULL THEN RAISE EXCEPTION 'No such wallet payment' USING ERRCODE = 'WS422'; END IF;
  IF p.status = 'paid' THEN
    RETURN jsonb_build_object('ok', true, 'payment_id', p.id, 'credited_sar', CASE WHEN p.shadow THEN 0 ELSE p.net_sar END,
      'mode', CASE WHEN p.shadow THEN 'shadow' ELSE 'wallet' END, 'already', true);
  END IF;
  IF p_paid_halalas IS DISTINCT FROM round(p.gross_sar * 100)::bigint THEN
    UPDATE public.app_wallet_payments SET status = 'failed', paid_halalas = p_paid_halalas,
      provider_ref = coalesce(p_provider_ref, provider_ref), failed_reason = 'amount_mismatch' WHERE id = p.id;
    RETURN jsonb_build_object('ok', false, 'payment_id', p.id, 'credited_sar', 0,
      'mode', CASE WHEN p.shadow THEN 'shadow' ELSE 'wallet' END, 'reason', 'amount_mismatch');
  END IF;
  UPDATE public.app_wallet_payments SET status = 'paid', paid_halalas = p_paid_halalas,
    provider_ref = coalesce(p_provider_ref, provider_ref), paid_at = now(), failed_reason = NULL WHERE id = p.id RETURNING * INTO p;
  IF p.shadow THEN
    mode := 'shadow';
    credit := jsonb_build_object('credited_sar', 0, 'owed_paid_sar', 0);
  ELSE
    mode := 'wallet';
    credit := public.app_wallet_credit('topup', p.net_sar, 'pay:' || p.id::text, 'Card wallet top-up',
      jsonb_build_object('payment_id', p.id, 'method', 'card'));
  END IF;
  PERFORM app_private.wallet_tax_export(p.id);
  PERFORM app_private.wallet_notice('topup_paid', 'topup:' || p.id::text,
    'Wallet top-up paid: SAR ' || app_private.ai_money(p.net_sar),
    'تم شحن المحفظة: ' || app_private.ai_money(p.net_sar) || ' ريال',
    CASE WHEN p.shadow THEN 'The payment was recorded in shadow mode; no wallet balance was added.'
      ELSE 'SAR ' || app_private.ai_money(p.net_sar) || ' was added before VAT. The tax invoice is ready in Statements.' END,
    CASE WHEN p.shadow THEN 'سُجل الدفع في الوضع التجريبي ولم يُضف رصيد إلى المحفظة.'
      ELSE 'أُضيف ' || app_private.ai_money(p.net_sar) || ' ريال قبل ضريبة القيمة المضافة. الفاتورة الضريبية جاهزة في كشوف الحساب.' END);
  RETURN jsonb_build_object('ok', true, 'payment_id', p.id, 'credited_sar', credit->'credited_sar',
    'owed_paid_sar', credit->'owed_paid_sar', 'mode', mode, 'already', false);
END $$;

CREATE OR REPLACE FUNCTION public.app_wallet_transfer_topup(p_amount_sar numeric, p_bank_ref text, p_note text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
DECLARE w public.app_wallet; s public.app_ai_billing_settings; p public.app_wallet_payments;
  net numeric; vat numeric; rate numeric; credit jsonb;
BEGIN
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'Only Wassel records a bank top-up' USING ERRCODE = '42501'; END IF;
  IF nullif(btrim(p_bank_ref), '') IS NULL THEN RAISE EXCEPTION 'A bank reference is required' USING ERRCODE = 'WS422'; END IF;
  SELECT * INTO p FROM public.app_wallet_payments WHERE bank_ref = p_bank_ref;
  IF p.id IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true, 'payment_id', p.id, 'credited_sar', CASE WHEN p.shadow THEN 0 ELSE p.net_sar END,
      'mode', CASE WHEN p.shadow THEN 'shadow' ELSE 'wallet' END, 'already', true);
  END IF;
  w := app_private.wallet_lock();
  SELECT * INTO s FROM public.app_ai_billing_settings WHERE id;
  IF p_amount_sar IS NULL OR p_amount_sar <> round(p_amount_sar, 2)
     OR p_amount_sar < s.topup_min_sar OR p_amount_sar > s.topup_max_sar THEN
    RAISE EXCEPTION 'A wallet top-up is % to % riyals', s.topup_min_sar, s.topup_max_sar USING ERRCODE = 'WS422';
  END IF;
  IF cardinality(app_private.ai_party_problems('issuer', s.issuer) || app_private.ai_party_problems('buyer', s.buyer)) > 0 THEN
    RAISE EXCEPTION 'Set Wassel''s and the buyer''s details before topping up' USING ERRCODE = 'WS422';
  END IF;
  rate := (app_private.ai_month_view(app_private.ai_month_of(now()))).vat_pct;
  net := round(p_amount_sar, 2); vat := round(net * rate / 100, 2);
  INSERT INTO public.app_wallet_payments(method, net_sar, vat_sar, gross_sar, paid_halalas, status, bank_ref, note,
    shadow, seller, buyer, created_by, paid_at)
  VALUES ('transfer', net, vat, net + vat, round((net + vat) * 100)::bigint, 'paid', p_bank_ref, p_note,
    w.billing_mode <> 'wallet', s.issuer, s.buyer, app_private.app_user_id(), now()) RETURNING * INTO p;
  IF NOT p.shadow THEN
    credit := public.app_wallet_credit('topup', net, 'pay:' || p.id::text, 'Bank transfer wallet top-up',
      jsonb_build_object('payment_id', p.id, 'method', 'transfer', 'bank_ref', p_bank_ref, 'note', p_note));
  ELSE
    credit := jsonb_build_object('credited_sar', 0, 'owed_paid_sar', 0);
  END IF;
  PERFORM app_private.wallet_tax_export(p.id);
  PERFORM app_private.wallet_notice('topup_paid', 'topup:' || p.id::text,
    'Wallet transfer recorded: SAR ' || app_private.ai_money(net),
    'سُجل تحويل للمحفظة: ' || app_private.ai_money(net) || ' ريال',
    CASE WHEN p.shadow THEN 'The transfer was recorded in shadow mode; no wallet balance was added.'
      ELSE 'The bank reference is ' || p_bank_ref || '. The tax invoice is ready in Statements.' END,
    CASE WHEN p.shadow THEN 'سُجل التحويل في الوضع التجريبي ولم يُضف رصيد إلى المحفظة.'
      ELSE 'مرجع التحويل البنكي ' || p_bank_ref || '. الفاتورة الضريبية جاهزة في كشوف الحساب.' END);
  RETURN jsonb_build_object('ok', true, 'payment_id', p.id, 'credited_sar', credit->'credited_sar',
    'owed_paid_sar', credit->'owed_paid_sar', 'mode', CASE WHEN p.shadow THEN 'shadow' ELSE 'wallet' END, 'already', false);
END $$;

DO $topup_grants$
BEGIN
  ALTER TABLE public.app_wallet_payments ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.app_wallet_tax_exports ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON public.app_wallet_payments, public.app_wallet_tax_exports FROM PUBLIC, anon, authenticated;
  GRANT ALL ON public.app_wallet_payments, public.app_wallet_tax_exports TO service_role;
  REVOKE ALL ON FUNCTION app_private.wallet_tax_export(uuid),
    public.app_wallet_payment_paid(uuid, bigint, text), public.app_wallet_transfer_topup(numeric, text, text)
    FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION app_private.wallet_tax_export(uuid),
    public.app_wallet_payment_paid(uuid, bigint, text), public.app_wallet_transfer_topup(numeric, text, text) TO service_role;
END $topup_grants$;
REVOKE ALL ON FUNCTION public.app_wallet_topup_start(numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_wallet_topup_start(numeric) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

-- Operator-approved evidence for closing when Anthropic's fleet bill differs from company ledgers.
-- Kept outside app_ai_months so the wallet-owned two-argument close stays unchanged.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

CREATE TABLE public.app_ai_bill_difference_overrides (
  month date PRIMARY KEY CHECK (month = date_trunc('month', month)::date),
  reason text NOT NULL CHECK (btrim(reason) <> ''),
  bill_usd numeric(14,6) NOT NULL CHECK (bill_usd >= 0),
  ledger_usd numeric(14,6) NOT NULL CHECK (ledger_usd >= 0),
  detail jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(detail) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text NOT NULL DEFAULT 'ai-statements.mjs' CHECK (btrim(created_by) <> '')
);
ALTER TABLE public.app_ai_bill_difference_overrides ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.app_ai_bill_difference_overrides FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.app_ai_bill_difference_overrides TO service_role;

CREATE FUNCTION public.app_ai_bill_difference_accept(p_month date, p_reason text, p_detail jsonb)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE accepted public.app_ai_bill_difference_overrides;
BEGIN
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'Only Wassel records a fleet bill difference' USING ERRCODE = 'WS403'; END IF;
  IF p_month IS NULL OR p_month <> date_trunc('month', p_month)::date THEN RAISE EXCEPTION 'Pass the first day of a month' USING ERRCODE = 'WS422'; END IF;
  IF nullif(btrim(p_reason), '') IS NULL THEN RAISE EXCEPTION 'A bill-difference override needs a nonblank reason' USING ERRCODE = 'WS422'; END IF;
  IF p_detail IS NULL OR jsonb_typeof(p_detail) <> 'object' THEN RAISE EXCEPTION 'Bill-difference evidence must be a JSON object' USING ERRCODE = 'WS422'; END IF;
  IF coalesce((p_detail->>'bill_usd')::numeric, -1) < 0 OR coalesce((p_detail->>'ledger_usd')::numeric, -1) < 0 THEN
    RAISE EXCEPTION 'Bill-difference evidence needs nonnegative bill_usd and ledger_usd amounts' USING ERRCODE = 'WS422';
  END IF;
  INSERT INTO public.app_ai_bill_difference_overrides(month, reason, bill_usd, ledger_usd, detail, created_by)
  VALUES (p_month, btrim(p_reason), (p_detail->>'bill_usd')::numeric, (p_detail->>'ledger_usd')::numeric, p_detail,
    coalesce(nullif(btrim(p_detail->>'created_by'), ''), 'ai-statements.mjs'))
  ON CONFLICT (month) DO UPDATE SET reason = excluded.reason, bill_usd = excluded.bill_usd,
    ledger_usd = excluded.ledger_usd, detail = excluded.detail, created_at = now(), created_by = excluded.created_by
  RETURNING * INTO accepted;
  RETURN to_jsonb(accepted);
END $$;

REVOKE ALL ON FUNCTION public.app_ai_bill_difference_accept(date, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_ai_bill_difference_accept(date, text, jsonb) TO service_role;
COMMIT;

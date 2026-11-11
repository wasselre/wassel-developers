-- Operator-approved evidence for closing when Anthropic's fleet bill differs from company ledgers.
-- The two-argument close remains unchanged; this overload records why Wassel accepted the difference.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

CREATE FUNCTION public.app_ai_month_close(p_month date, p_force boolean, p_bill_difference jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE m public.app_ai_months; s public.app_ai_billing_settings; fig jsonb; open_holds integer; num text; inv uuid;
  extra numeric; prepaid numeric;
BEGIN
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'Only Wassel closes an AI month' USING ERRCODE = 'WS403'; END IF;
  IF p_bill_difference IS NULL OR jsonb_typeof(p_bill_difference) <> 'object'
    OR nullif(btrim(p_bill_difference->>'reason'), '') IS NULL THEN
    RAISE EXCEPTION 'A bill-difference override needs a nonblank reason' USING ERRCODE = 'WS422';
  END IF;
  IF p_month IS NULL OR p_month <> date_trunc('month', p_month)::date THEN RAISE EXCEPTION 'Pass the first day of a month' USING ERRCODE = 'WS422'; END IF;
  IF now() < app_private.ai_month_end(p_month) THEN RAISE EXCEPTION 'The month is not over' USING ERRCODE = 'WS422'; END IF;
  IF NOT p_force AND now() < app_private.ai_month_end(p_month) + interval '2 days' THEN
    RAISE EXCEPTION 'Wait two days after the month so late calls are counted' USING ERRCODE = 'WS422';
  END IF;
  IF EXISTS (SELECT 1 FROM public.app_ai_months WHERE month < p_month AND closed_at IS NULL) THEN
    RAISE EXCEPTION 'Close the earlier months first' USING ERRCODE = 'WS409';
  END IF;
  m := app_private.ai_month_open(p_month);
  IF m.closed_at IS NOT NULL THEN RETURN m.summary || jsonb_build_object('already_closed', true); END IF;
  PERFORM app_private.ai_release_expired(p_month);
  SELECT count(*) INTO open_holds FROM public.app_ai_holds WHERE month = p_month AND settled_at IS NULL;
  IF open_holds > 0 AND NOT p_force THEN RAISE EXCEPTION 'AI calls of that month are still running' USING ERRCODE = 'WS409'; END IF;
  SELECT * INTO s FROM public.app_ai_billing_settings WHERE id;
  fig := app_private.ai_month_figures(p_month);
  fig := fig || jsonb_build_object('bill_difference', p_bill_difference || jsonb_build_object('accepted_at', now()));
  prepaid := (fig->>'prepaid_sar')::numeric;
  extra := (fig->>'extra_sar')::numeric;
  IF extra > 0 AND cardinality(app_private.ai_party_problems('issuer', s.issuer) || app_private.ai_party_problems('buyer', s.buyer)) > 0 THEN
    RAISE EXCEPTION 'Set Wassel''s and the buyer''s details before an invoice is issued (scripts/fleet/ai-billing.mjs configure)' USING ERRCODE = 'WS422';
  END IF;
  UPDATE public.app_ai_holds SET settled_at = now(), outcome = 'released' WHERE month = p_month AND settled_at IS NULL;
  UPDATE public.app_ai_months SET held_sar = 0 WHERE month = p_month;
  IF prepaid > 0 THEN
    INSERT INTO public.app_ai_credit(kind, amount_sar, month, note) VALUES ('applied', -prepaid, p_month, 'AI use beyond the allowance');
  END IF;
  IF extra > 0 THEN
    num := coalesce(s.invoice_prefix, 'AI') || '-' || to_char(p_month, 'YYYYMM');
    inv := app_private.ai_invoice_issue(p_month, num, fig, s);
    fig := fig || jsonb_build_object('invoice_id', inv, 'invoice_number', num);
  END IF;
  UPDATE public.app_ai_months SET closed_at = now(), summary = fig, updated_at = now() WHERE month = p_month;
  DELETE FROM public.app_ai_holds WHERE settled_at IS NOT NULL AND month < (p_month - interval '1 month')::date;
  RETURN fig;
END $$;

REVOKE ALL ON FUNCTION public.app_ai_month_close(date, boolean, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_ai_month_close(date, boolean, jsonb) TO service_role;
COMMIT;

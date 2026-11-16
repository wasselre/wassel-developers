-- Sales V1 S6, review round 1 (BW-1, BW-2, BW-3, BW-6, BW-8). Additive and backward compatible with 20261116200000:
--   * every onboarding action needs Technical calls.connection_manage AND its own step permission (BW-3);
--     refreshing payment or contract status (reads from Hatif) needs the parent and any one step permission;
--   * a person can leave at every step: before the account exists by cancelling, after the key is saved by
--     continuing by hand (`abandon` keeps the draft connection and its Vault key for the manual wizard) (BW-1);
--   * an earlier, still payable payment link is kept when the plan or number changes, and a payment on it wins (BW-2);
--   * the card finishes by itself when its connection goes live or is removed, and a new onboarding is allowed after
--     a removal (BW-6);
--   * the status read carries a prefill from the company profile and the signed-in person (BW-8).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

ALTER TABLE public.app_telephony_onboarding DROP CONSTRAINT IF EXISTS app_telephony_onboarding_step_check;
ALTER TABLE public.app_telephony_onboarding ADD CONSTRAINT app_telephony_onboarding_step_check
  CHECK (step IN ('details','mobile_code','email_code','plan','number','payment','contract','webhook','cancelled','manual','finished'));
-- Earlier unpaid quotes: [{quote_id, plan_id, plan_name_ar, plan_name_en, plan_price, plan_setup_fee, billing_cycle,
-- phone_number_id, phone_number, number_type, number_region, quote_total, payment_url, quote_expires_at}], newest first.
ALTER TABLE public.app_telephony_onboarding ADD COLUMN IF NOT EXISTS earlier_quotes jsonb NOT NULL DEFAULT '[]'::jsonb
  CHECK (jsonb_typeof(earlier_quotes) = 'array' AND jsonb_array_length(earlier_quotes) <= 10);
DROP INDEX IF EXISTS public.app_telephony_onboarding_one_open;
CREATE UNIQUE INDEX IF NOT EXISTS app_telephony_onboarding_open ON public.app_telephony_onboarding((true))
  WHERE step NOT IN ('cancelled','manual','finished');

CREATE OR REPLACE FUNCTION app_private.telephony_onboarding_open() RETURNS public.app_telephony_onboarding
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT o FROM public.app_telephony_onboarding o WHERE o.step NOT IN ('cancelled','manual','finished') LIMIT 1
$$;
REVOKE ALL ON FUNCTION app_private.telephony_onboarding_open() FROM PUBLIC, anon, authenticated;

-- Step actions and the step permission they need. NULL action → unknown. 'any' = any one of the four.
CREATE OR REPLACE FUNCTION app_private.telephony_onboarding_key(p_action text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE
    WHEN p_action IN ('registered','details_updated','mobile_code_sent','mobile_verified','email_code_sent','email_verified','completed','cancel','abandon') THEN 'calls.connection_manage.hatif_register'
    WHEN p_action IN ('plan_chosen','quote_created') THEN 'calls.connection_manage.hatif_plan'
    WHEN p_action = 'number_chosen' THEN 'calls.connection_manage.hatif_number'
    WHEN p_action = 'activation_link' THEN 'calls.connection_manage.hatif_contract'
    WHEN p_action IN ('quote_status','contract_status','status') THEN 'any'
  END $$;
-- A plain lookup, but nothing outside these functions needs it (release-verifier O4).
REVOKE ALL ON FUNCTION app_private.telephony_onboarding_key(text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION app_private.telephony_onboarding_allowed(p_actor uuid, p_key text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT p_key IS NOT NULL
    AND app_private.user_scope(app_private.workspace_of_kind('technical'), p_actor, 'calls.connection_manage') <> 'none'
    AND CASE WHEN p_key = 'any' THEN EXISTS (SELECT 1 FROM unnest(ARRAY['calls.connection_manage.hatif_register','calls.connection_manage.hatif_plan',
          'calls.connection_manage.hatif_number','calls.connection_manage.hatif_contract']) k
          WHERE app_private.user_scope(app_private.workspace_of_kind('technical'), p_actor, k) <> 'none')
      ELSE app_private.user_scope(app_private.workspace_of_kind('technical'), p_actor, p_key) <> 'none' END
$$;
REVOKE ALL ON FUNCTION app_private.telephony_onboarding_allowed(uuid,text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION app_private.telephony_onboarding_view() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'onboarding', (SELECT jsonb_build_object(
      'id',o.id,'step',o.step,'company_name_ar',o.company_name_ar,'company_name_en',o.company_name_en,'cr_number',o.cr_number,
      'business_size',o.business_size,'owner_name',o.owner_name,'email',o.email,'mobile',o.mobile,
      'terms_accepted',o.terms_accepted_at IS NOT NULL,'registration_started',o.registration_id IS NOT NULL,
      'registration_expires_at',o.registration_expires_at,'mobile_code_sent_at',o.mobile_code_sent_at,
      'mobile_verified',o.mobile_verified_at IS NOT NULL,'email_required',o.email_required,
      'email_code_sent_at',o.email_code_sent_at,'email_verified',o.email_verified_at IS NOT NULL,
      'key_saved',o.key_saved_at IS NOT NULL,'connection_id',o.connection_id,
      'plan_id',o.plan_id,'plan_name_ar',o.plan_name_ar,'plan_name_en',o.plan_name_en,'plan_price',o.plan_price,
      'plan_setup_fee',o.plan_setup_fee,'billing_cycle',o.billing_cycle,'number_type',o.number_type,'number_region',o.number_region,
      'phone_number_id',o.phone_number_id,'phone_number',o.phone_number,'quote_status',o.quote_status,'quote_amount',o.quote_amount,
      'quote_vat',o.quote_vat,'quote_total',o.quote_total,'payment_url',o.payment_url,'quote_expires_at',o.quote_expires_at,
      'earlier_quotes',(SELECT coalesce(jsonb_agg(jsonb_build_object('plan_name_ar',e->>'plan_name_ar','plan_name_en',e->>'plan_name_en',
          'phone_number',e->>'phone_number','quote_total',(e->>'quote_total')::bigint,'payment_url',e->>'payment_url','quote_expires_at',e->>'quote_expires_at')),'[]')
        FROM jsonb_array_elements(o.earlier_quotes) e),
      'paid',o.paid_at IS NOT NULL,'activation_url',o.activation_url,'number_status',o.number_status,
      'contract_signed',o.contract_signed_at IS NOT NULL,'number_active',o.number_active_at IS NOT NULL,
      'last_error',o.last_error,'last_error_at',o.last_error_at,'consecutive_failures',o.consecutive_failures,'needs_help',o.needs_help,
      'updated_at',o.updated_at)
      FROM public.app_telephony_onboarding o WHERE o.step NOT IN ('cancelled','manual','finished') LIMIT 1),
    'other_connection', EXISTS (SELECT 1 FROM public.app_telephony_connections c WHERE c.status <> 'archived'
      AND c.id IS DISTINCT FROM (SELECT o.connection_id FROM public.app_telephony_onboarding o WHERE o.step NOT IN ('cancelled','manual','finished') LIMIT 1)))
$$;
REVOKE ALL ON FUNCTION app_private.telephony_onboarding_view() FROM PUBLIC, anon, authenticated;

-- What the browser reads: the open onboarding, and what the details form can start from (company profile, the person).
CREATE OR REPLACE FUNCTION public.app_telephony_onboarding_status() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_prefill jsonb := '{}'::jsonb; v_company jsonb;
BEGIN
  IF NOT app_private.telephony_onboarding_allowed(app_private.app_user_id(), 'any') AND NOT app_private.is_system_owner() THEN
    RAISE EXCEPTION 'Permission required: open a Hatif account' USING ERRCODE = 'WS403';
  END IF;
  IF to_regclass('public.app_company_profile') IS NOT NULL THEN
    EXECUTE $q$SELECT jsonb_build_object('company_name_ar', coalesce(nullif(legal_name_ar,''), display_name_ar),
      'company_name_en', coalesce(nullif(legal_name_en,''), display_name_en),
      'cr_number', CASE WHEN commercial_registration ~ '^[0-9]{10}$' THEN commercial_registration ELSE '' END)
      FROM public.app_company_profile LIMIT 1$q$ INTO v_company;
  END IF;
  SELECT coalesce(v_company, '{}'::jsonb) || jsonb_build_object('owner_name', coalesce(nullif(u.name_ar,''), u.name_en, ''), 'email', coalesce(u.email, ''))
    INTO v_prefill FROM public.users u WHERE u.id = app_private.app_user_id();
  RETURN app_private.telephony_onboarding_view() || jsonb_build_object('prefill', coalesce(v_prefill, coalesce(v_company, '{}'::jsonb)));
END $$;
REVOKE ALL ON FUNCTION public.app_telephony_onboarding_status() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_telephony_onboarding_status() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.app_telephony_onboarding_apply(p_actor uuid, p_action text, p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE o public.app_telephony_onboarding; v_key text; v_for text; v_id uuid; v_status integer; v_code text;
  v_email text; v_mobile text; v_cr text; v_size integer; v_quote uuid; v_earlier jsonb; v_snapshot jsonb;
BEGIN
  IF p_actor IS NULL OR NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_actor AND is_active) THEN
    RAISE EXCEPTION 'Permission required: active workspace member' USING ERRCODE = 'WS403';
  END IF;
  p_payload := coalesce(p_payload, '{}'::jsonb);
  v_for := CASE WHEN p_action = 'failed' THEN p_payload->>'for' ELSE p_action END;
  v_key := app_private.telephony_onboarding_key(v_for);
  IF v_key IS NULL THEN RAISE EXCEPTION 'Unknown onboarding action'; END IF;
  IF NOT app_private.telephony_onboarding_allowed(p_actor, v_key) THEN
    RAISE EXCEPTION 'Permission required: calls.connection_manage and %', v_key USING ERRCODE = 'WS403';
  END IF;

  SELECT * INTO o FROM public.app_telephony_onboarding WHERE step NOT IN ('cancelled','manual','finished') FOR UPDATE;

  IF p_action = 'failed' THEN
    IF o.id IS NULL THEN RETURN app_private.telephony_onboarding_view(); END IF;
    v_code := coalesce(p_payload->>'code','');
    IF v_code !~ '^[a-z_]{1,40}$' THEN v_code := 'unavailable'; END IF;
    UPDATE public.app_telephony_onboarding SET last_error = v_code, last_error_at = now(),
      consecutive_failures = consecutive_failures + CASE WHEN v_code IN ('wrong_code','too_many_codes','detail_refused') THEN 0 ELSE 1 END,
      needs_help = needs_help OR v_code IN ('link_revoked','mobile_elsewhere','invalid_response')
        OR (v_code = 'not_found' AND NOT (o.registration_expires_at IS NOT NULL AND o.registration_expires_at <= now()))
        OR (consecutive_failures + 1 >= 3 AND v_code NOT IN ('wrong_code','too_many_codes','detail_refused','not_configured','no_agreement','access_not_granted','not_found')),
      updated_by = p_actor, updated_at = now() WHERE id = o.id;
    RETURN app_private.telephony_onboarding_view();
  END IF;

  IF p_action IN ('registered','details_updated') THEN
    v_email := btrim(coalesce(p_payload->>'email',''));
    v_cr := nullif(btrim(coalesce(p_payload->>'cr_number','')),'');
    v_size := (p_payload->>'business_size')::integer;
    IF btrim(coalesce(p_payload->>'company_name_ar','')) = '' AND btrim(coalesce(p_payload->>'company_name_en','')) = '' THEN RAISE EXCEPTION 'Company name is required'; END IF;
    IF btrim(coalesce(p_payload->>'owner_name','')) = '' THEN RAISE EXCEPTION 'Owner name is required'; END IF;
    IF v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN RAISE EXCEPTION 'A valid email is required'; END IF;
    IF v_size IS NULL OR v_size NOT BETWEEN 1 AND 5 THEN RAISE EXCEPTION 'Business size is required'; END IF;
    IF v_cr IS NOT NULL AND v_cr !~ '^[0-9]{10}$' THEN RAISE EXCEPTION 'A 10-digit commercial registration is required'; END IF;
  END IF;

  IF p_action = 'registered' THEN
    v_mobile := p_payload->>'mobile';
    IF (p_payload->>'terms_accepted')::boolean IS DISTINCT FROM true THEN RAISE EXCEPTION 'Hatif terms must be accepted'; END IF;
    IF EXISTS (SELECT 1 FROM public.app_telephony_connections c WHERE c.status <> 'archived' AND c.id IS DISTINCT FROM o.connection_id) THEN
      RAISE EXCEPTION 'A phone connection already exists';
    END IF;
    IF o.id IS NOT NULL AND o.step NOT IN ('details','mobile_code','email_code') THEN RAISE EXCEPTION 'Registration is already complete'; END IF;
    IF o.id IS NULL THEN
      INSERT INTO public.app_telephony_onboarding(created_by, updated_by) VALUES (p_actor, p_actor) RETURNING * INTO o;
    END IF;
    UPDATE public.app_telephony_onboarding SET step = 'mobile_code',
      company_name_ar = left(btrim(coalesce(p_payload->>'company_name_ar','')),256), company_name_en = left(btrim(coalesce(p_payload->>'company_name_en','')),256),
      cr_number = v_cr, business_size = v_size, owner_name = left(btrim(p_payload->>'owner_name'),100), email = v_email,
      mobile = v_mobile, terms_accepted_at = coalesce(terms_accepted_at, now()),
      registration_id = (p_payload->>'registration_id')::uuid, registration_expires_at = (p_payload->>'expires_at')::timestamptz,
      mobile_code_sent_at = now(),
      mobile_verified_at = CASE WHEN registration_id = (p_payload->>'registration_id')::uuid AND mobile = v_mobile THEN mobile_verified_at END,
      email_required = null, email_code_sent_at = null, email_verified_at = null,
      last_error = null, last_error_at = null, consecutive_failures = 0, needs_help = false, updated_by = p_actor, updated_at = now()
    WHERE id = o.id;
    UPDATE public.app_telephony_onboarding SET step = 'email_code' WHERE id = o.id AND mobile_verified_at IS NOT NULL;
    RETURN app_private.telephony_onboarding_view();
  END IF;

  IF o.id IS NULL THEN RAISE EXCEPTION 'No Hatif onboarding is open'; END IF;

  -- The plan and number in force, kept when they change so a payment on that link still counts (BW-2).
  v_snapshot := CASE WHEN o.quote_id IS NOT NULL AND o.paid_at IS NULL THEN jsonb_build_object(
    'quote_id',o.quote_id,'plan_id',o.plan_id,'plan_name_ar',o.plan_name_ar,'plan_name_en',o.plan_name_en,'plan_price',o.plan_price,
    'plan_setup_fee',o.plan_setup_fee,'billing_cycle',o.billing_cycle,'phone_number_id',o.phone_number_id,'phone_number',o.phone_number,
    'number_type',o.number_type,'number_region',o.number_region,'quote_amount',o.quote_amount,'quote_vat',o.quote_vat,'quote_total',o.quote_total,
    'payment_url',o.payment_url,'quote_expires_at',o.quote_expires_at) END;
  v_earlier := CASE WHEN v_snapshot IS NULL THEN o.earlier_quotes
    ELSE (SELECT coalesce(jsonb_agg(x), '[]') FROM (SELECT x FROM jsonb_array_elements(jsonb_build_array(v_snapshot) || o.earlier_quotes) WITH ORDINALITY t(x, n) ORDER BY n LIMIT 10) s) END;

  CASE p_action
    WHEN 'details_updated' THEN
      IF o.step NOT IN ('mobile_code','email_code') THEN RAISE EXCEPTION 'Details can change only before the account exists'; END IF;
      UPDATE public.app_telephony_onboarding SET
        company_name_ar = left(btrim(coalesce(p_payload->>'company_name_ar','')),256), company_name_en = left(btrim(coalesce(p_payload->>'company_name_en','')),256),
        cr_number = v_cr, business_size = v_size, owner_name = left(btrim(p_payload->>'owner_name'),100), email = v_email,
        email_code_sent_at = null, email_verified_at = null, email_required = null WHERE id = o.id;
    WHEN 'mobile_code_sent' THEN
      IF o.step <> 'mobile_code' THEN RAISE EXCEPTION 'The mobile code is not awaited'; END IF;
      UPDATE public.app_telephony_onboarding SET mobile_code_sent_at = now() WHERE id = o.id;
    WHEN 'mobile_verified' THEN
      IF o.step <> 'mobile_code' THEN RAISE EXCEPTION 'The mobile code is not awaited'; END IF;
      UPDATE public.app_telephony_onboarding SET mobile_verified_at = now(), step = 'email_code' WHERE id = o.id;
    WHEN 'email_code_sent' THEN
      IF o.step <> 'email_code' THEN RAISE EXCEPTION 'The email code is not awaited'; END IF;
      UPDATE public.app_telephony_onboarding SET email_code_sent_at = now(),
        email_required = coalesce((p_payload->>'requires_email_verification')::boolean, true),
        email_verified_at = CASE WHEN (p_payload->>'requires_email_verification')::boolean IS FALSE THEN now() END WHERE id = o.id;
    WHEN 'email_verified' THEN
      IF o.step <> 'email_code' OR o.email_code_sent_at IS NULL THEN RAISE EXCEPTION 'The email code is not awaited'; END IF;
      UPDATE public.app_telephony_onboarding SET email_verified_at = now() WHERE id = o.id;
    WHEN 'completed' THEN
      IF o.step <> 'email_code' OR o.mobile_verified_at IS NULL OR o.email_verified_at IS NULL THEN RAISE EXCEPTION 'Both codes must be verified first'; END IF;
      IF nullif(p_payload->>'client_id','') IS NULL OR nullif(p_payload->>'client_secret','') IS NULL
        OR char_length(p_payload->>'client_id') > 512 OR char_length(p_payload->>'client_secret') > 4096 THEN RAISE EXCEPTION 'The workspace key is incomplete'; END IF;
      v_id := o.connection_id;
      IF v_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.app_telephony_connections WHERE id = v_id AND status <> 'archived') THEN
        IF EXISTS (SELECT 1 FROM public.app_telephony_connections WHERE status <> 'archived') THEN RAISE EXCEPTION 'A phone connection already exists'; END IF;
        v_id := gen_random_uuid();
        INSERT INTO public.app_telephony_connections(id, provider, display_name, account_label, vault_credential_name, webhook_secret_name, created_by)
        VALUES (v_id, 'hatif', 'Hatif', left(coalesce(nullif(o.company_name_ar,''), o.company_name_en),120), 'telephony/'||v_id, 'telephony/'||v_id||'/webhook_secret', p_actor);
        PERFORM app_private.telephony_secret_write('telephony/'||v_id||'/webhook_secret', replace(gen_random_uuid()::text||gen_random_uuid()::text,'-',''));
      END IF;
      PERFORM app_private.telephony_secret_write('telephony/'||v_id||'/client_id', btrim(p_payload->>'client_id'));
      PERFORM app_private.telephony_secret_write('telephony/'||v_id||'/client_secret', p_payload->>'client_secret');
      UPDATE public.app_telephony_connections SET credentials_saved = true, webhook_saved = true,
        client_id_last4 = right(btrim(p_payload->>'client_id'),4), status = 'draft', last_error = null, updated_at = now() WHERE id = v_id;
      UPDATE public.app_telephony_onboarding SET connection_id = v_id, workspace_id = (p_payload->>'workspace_id')::uuid,
        key_saved_at = now(), step = 'plan' WHERE id = o.id;
    WHEN 'plan_chosen' THEN
      IF o.step NOT IN ('plan','number','payment') OR o.paid_at IS NOT NULL THEN RAISE EXCEPTION 'The plan can change only before payment'; END IF;
      UPDATE public.app_telephony_onboarding SET plan_id = (p_payload->>'plan_id')::uuid,
        plan_name_ar = left(coalesce(p_payload->>'plan_name_ar',''),200), plan_name_en = left(coalesce(p_payload->>'plan_name_en',''),200),
        plan_price = (p_payload->>'plan_price')::bigint, plan_setup_fee = coalesce((p_payload->>'plan_setup_fee')::bigint,0),
        billing_cycle = left(coalesce(p_payload->>'billing_cycle',''),60), earlier_quotes = v_earlier,
        quote_id = null, quote_status = null, quote_amount = null, quote_vat = null, quote_total = null, payment_url = null, quote_expires_at = null,
        step = CASE WHEN phone_number_id IS NULL THEN 'number' ELSE 'payment' END WHERE id = o.id;
    WHEN 'number_chosen' THEN
      IF o.step NOT IN ('number','payment') OR o.paid_at IS NOT NULL OR o.plan_id IS NULL THEN RAISE EXCEPTION 'The number can change only after the plan and before payment'; END IF;
      UPDATE public.app_telephony_onboarding SET phone_number_id = (p_payload->>'phone_number_id')::uuid, phone_number = p_payload->>'phone_number',
        number_type = p_payload->>'number_type', number_region = nullif(p_payload->>'number_region',''), earlier_quotes = v_earlier,
        quote_id = null, quote_status = null, quote_amount = null, quote_vat = null, quote_total = null, payment_url = null, quote_expires_at = null,
        step = 'payment' WHERE id = o.id;
    WHEN 'quote_created' THEN
      IF o.step <> 'payment' OR o.paid_at IS NOT NULL THEN RAISE EXCEPTION 'No payment is awaited'; END IF;
      UPDATE public.app_telephony_onboarding SET quote_id = (p_payload->>'quote_id')::uuid, quote_status = left(p_payload->>'status',60),
        quote_amount = (p_payload->>'amount')::bigint, quote_vat = (p_payload->>'vat_amount')::bigint, quote_total = (p_payload->>'total_amount')::bigint,
        payment_url = p_payload->>'payment_url', quote_expires_at = (p_payload->>'expires_at')::timestamptz,
        earlier_quotes = CASE WHEN v_snapshot IS NULL THEN earlier_quotes ELSE v_earlier END WHERE id = o.id;
    WHEN 'quote_status' THEN
      IF o.step <> 'payment' THEN RAISE EXCEPTION 'No payment is awaited'; END IF;
      v_quote := (p_payload->>'quote_id')::uuid;
      IF v_quote IS NOT DISTINCT FROM o.quote_id AND o.quote_id IS NOT NULL THEN
        UPDATE public.app_telephony_onboarding SET quote_status = left(p_payload->>'status',60),
          paid_at = CASE WHEN (p_payload->>'paid')::boolean THEN now() END,
          step = CASE WHEN (p_payload->>'paid')::boolean THEN 'contract' ELSE step END WHERE id = o.id;
      ELSE
        SELECT x INTO v_snapshot FROM jsonb_array_elements(o.earlier_quotes) x WHERE (x->>'quote_id')::uuid = v_quote;
        IF v_snapshot IS NULL THEN RAISE EXCEPTION 'That is not a payment link of this onboarding'; END IF;
        IF (p_payload->>'paid')::boolean THEN
          -- A payment on an earlier link wins: that link's plan and number are what the client bought.
          UPDATE public.app_telephony_onboarding SET quote_id = v_quote, quote_status = left(p_payload->>'status',60), paid_at = now(), step = 'contract',
            plan_id = (v_snapshot->>'plan_id')::uuid, plan_name_ar = coalesce(v_snapshot->>'plan_name_ar',''), plan_name_en = coalesce(v_snapshot->>'plan_name_en',''),
            plan_price = (v_snapshot->>'plan_price')::bigint, plan_setup_fee = (v_snapshot->>'plan_setup_fee')::bigint, billing_cycle = coalesce(v_snapshot->>'billing_cycle',''),
            phone_number_id = (v_snapshot->>'phone_number_id')::uuid, phone_number = v_snapshot->>'phone_number',
            number_type = v_snapshot->>'number_type', number_region = v_snapshot->>'number_region',
            quote_amount = (v_snapshot->>'quote_amount')::bigint, quote_vat = (v_snapshot->>'quote_vat')::bigint, quote_total = (v_snapshot->>'quote_total')::bigint,
            payment_url = v_snapshot->>'payment_url', quote_expires_at = (v_snapshot->>'quote_expires_at')::timestamptz WHERE id = o.id;
        END IF;
      END IF;
    WHEN 'activation_link' THEN
      IF o.step <> 'contract' THEN RAISE EXCEPTION 'The contract is not awaited'; END IF;
      UPDATE public.app_telephony_onboarding SET activation_url = p_payload->>'url' WHERE id = o.id;
    WHEN 'contract_status' THEN
      IF o.step NOT IN ('contract','webhook') THEN RAISE EXCEPTION 'The contract is not awaited'; END IF;
      v_status := (p_payload->>'number_status')::integer;
      UPDATE public.app_telephony_onboarding SET number_status = v_status,
        contract_signed_at = CASE WHEN v_status IN (2,6) THEN coalesce(contract_signed_at, now()) ELSE contract_signed_at END,
        number_active_at = CASE WHEN v_status = 2 THEN coalesce(number_active_at, now()) ELSE number_active_at END,
        phone_number = coalesce(nullif(p_payload->>'number',''), phone_number),
        step = CASE WHEN v_status IN (2,6) THEN 'webhook' ELSE step END WHERE id = o.id;
    WHEN 'cancel' THEN
      IF o.step NOT IN ('details','mobile_code','email_code') THEN RAISE EXCEPTION 'An account that exists cannot be cancelled here'; END IF;
      UPDATE public.app_telephony_onboarding SET step = 'cancelled' WHERE id = o.id;
    WHEN 'abandon' THEN
      -- The account exists: leave the card, keep the draft connection and its Vault key for the manual wizard.
      IF o.key_saved_at IS NULL THEN RAISE EXCEPTION 'Before the account exists, cancel instead'; END IF;
      UPDATE public.app_telephony_onboarding SET step = 'manual' WHERE id = o.id;
  END CASE;
  UPDATE public.app_telephony_onboarding SET last_error = null, last_error_at = null, consecutive_failures = 0, needs_help = false,
    updated_by = p_actor, updated_at = now() WHERE id = o.id;
  RETURN app_private.telephony_onboarding_view();
END $$;
REVOKE ALL ON FUNCTION public.app_telephony_onboarding_apply(uuid,text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_telephony_onboarding_apply(uuid,text,jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.app_telephony_onboarding_handles() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT (SELECT jsonb_build_object('step',o.step,'registration_id',o.registration_id,'connection_id',o.connection_id,'quote_id',o.quote_id,
    'earlier_quote_ids',(SELECT coalesce(jsonb_agg(e->>'quote_id'),'[]') FROM jsonb_array_elements(o.earlier_quotes) e),
    'plan_id',o.plan_id,'phone_number_id',o.phone_number_id,'mobile',o.mobile,'company_name_ar',o.company_name_ar,'company_name_en',o.company_name_en,
    'cr_number',o.cr_number,'business_size',o.business_size,'owner_name',o.owner_name,'email',o.email,'paid',o.paid_at IS NOT NULL,
    'activation_url',o.activation_url)
    FROM public.app_telephony_onboarding o WHERE o.step NOT IN ('cancelled','manual','finished') LIMIT 1)
$$;
REVOKE ALL ON FUNCTION public.app_telephony_onboarding_handles() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_telephony_onboarding_handles() TO service_role;

-- The card ends by itself once its connection is live or removed; a removal allows a new onboarding (BW-6).
CREATE OR REPLACE FUNCTION app_private.telephony_onboarding_connection_done() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  UPDATE public.app_telephony_onboarding SET step = 'finished', updated_at = now()
   WHERE connection_id = NEW.id AND step NOT IN ('cancelled','manual','finished');
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION app_private.telephony_onboarding_connection_done() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS telephony_onboarding_connection_done ON public.app_telephony_connections;
CREATE TRIGGER telephony_onboarding_connection_done AFTER UPDATE OF status ON public.app_telephony_connections
  FOR EACH ROW WHEN (NEW.status IN ('live','archived') AND OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION app_private.telephony_onboarding_connection_done();

COMMIT;

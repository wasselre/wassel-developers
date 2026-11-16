-- Sales V1 S6: automatic Hatif onboarding through Hatif's Partner API (docs/calling.md, "Automatic Hatif onboarding").
-- Additive only. One resumable onboarding row per company database; the workspace key Hatif returns goes straight
-- into this company's Vault under the new phone connection's names and is never stored in a table column.
-- Four new Technical permissions, seeded to the roles that already hold calls.connection_manage.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('calls.connection_manage.hatif_register', 'technical', false, false, 'Open a Hatif account: company details and verification codes', 'فتح حساب هاتف: بيانات الشركة ورموز التحقق', 94),
  ('calls.connection_manage.hatif_plan', 'technical', false, false, 'Choose the Hatif plan and open its payment link', 'اختيار باقة هاتف وفتح رابط الدفع', 95),
  ('calls.connection_manage.hatif_number', 'technical', false, false, 'Choose the Hatif phone number', 'اختيار رقم هاتف', 96),
  ('calls.connection_manage.hatif_contract', 'technical', false, false, 'Open and follow the Hatif contract', 'فتح عقد هاتف ومتابعته', 97)
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT p.role_id, k, 'all' FROM public.app_workspace_role_permissions p
CROSS JOIN unnest(ARRAY['calls.connection_manage.hatif_register','calls.connection_manage.hatif_plan','calls.connection_manage.hatif_number','calls.connection_manage.hatif_contract']) k
WHERE p.permission_key = 'calls.connection_manage' ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS public.app_telephony_onboarding (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL DEFAULT 'hatif' CHECK (provider = 'hatif'),
  step text NOT NULL DEFAULT 'details' CHECK (step IN ('details','mobile_code','email_code','plan','number','payment','contract','webhook','cancelled')),
  company_name_ar text NOT NULL DEFAULT '' CHECK (char_length(company_name_ar) <= 256),
  company_name_en text NOT NULL DEFAULT '' CHECK (char_length(company_name_en) <= 256),
  cr_number text CHECK (cr_number IS NULL OR cr_number ~ '^[0-9]{1,32}$'),
  business_size smallint CHECK (business_size BETWEEN 1 AND 5),
  owner_name text NOT NULL DEFAULT '' CHECK (char_length(owner_name) <= 100),
  email text NOT NULL DEFAULT '' CHECK (char_length(email) <= 254),
  mobile text CHECK (mobile IS NULL OR mobile ~ '^\+9665[0-9]{8}$'),
  terms_accepted_at timestamptz,
  registration_id uuid,
  registration_expires_at timestamptz,
  mobile_code_sent_at timestamptz,
  mobile_verified_at timestamptz,
  email_required boolean,
  email_code_sent_at timestamptz,
  email_verified_at timestamptz,
  workspace_id uuid,
  connection_id uuid REFERENCES public.app_telephony_connections(id) ON DELETE SET NULL,
  key_saved_at timestamptz,
  plan_id uuid,
  plan_name_ar text NOT NULL DEFAULT '' CHECK (char_length(plan_name_ar) <= 200),
  plan_name_en text NOT NULL DEFAULT '' CHECK (char_length(plan_name_en) <= 200),
  plan_price bigint CHECK (plan_price IS NULL OR plan_price >= 0),
  plan_setup_fee bigint CHECK (plan_setup_fee IS NULL OR plan_setup_fee >= 0),
  billing_cycle text NOT NULL DEFAULT '' CHECK (char_length(billing_cycle) <= 60),
  number_type text CHECK (number_type IS NULL OR number_type IN ('FixedNumber','MobileNumber','UnifiedNumber','TollFreeNumber')),
  number_region text CHECK (number_region IS NULL OR number_region IN ('Riyadh','Western','Eastern','Northern','Qassim','Southern')),
  phone_number_id uuid,
  phone_number text CHECK (phone_number IS NULL OR phone_number ~ '^\+[0-9]{6,15}$'),
  quote_id uuid,
  quote_status text CHECK (quote_status IS NULL OR char_length(quote_status) <= 60),
  quote_amount bigint,
  quote_vat bigint,
  quote_total bigint,
  payment_url text CHECK (payment_url IS NULL OR (payment_url ~ '^https://' AND char_length(payment_url) <= 2000)),
  quote_expires_at timestamptz,
  paid_at timestamptz,
  activation_url text CHECK (activation_url IS NULL OR (activation_url ~ '^https://' AND char_length(activation_url) <= 2000)),
  number_status smallint,
  contract_signed_at timestamptz,
  number_active_at timestamptz,
  last_error text CHECK (last_error IS NULL OR last_error ~ '^[a-z_]{1,40}$'),
  last_error_at timestamptz,
  consecutive_failures integer NOT NULL DEFAULT 0,
  needs_help boolean NOT NULL DEFAULT false,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS app_telephony_onboarding_one_open ON public.app_telephony_onboarding((true)) WHERE step <> 'cancelled';
ALTER TABLE public.app_telephony_onboarding ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_telephony_onboarding FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_telephony_onboarding TO service_role;

CREATE OR REPLACE FUNCTION app_private.telephony_onboarding_key(p_action text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE
    WHEN p_action IN ('registered','details_updated','mobile_code_sent','mobile_verified','email_code_sent','email_verified','completed','cancel') THEN 'calls.connection_manage.hatif_register'
    WHEN p_action IN ('plan_chosen','quote_created','quote_status') THEN 'calls.connection_manage.hatif_plan'
    WHEN p_action = 'number_chosen' THEN 'calls.connection_manage.hatif_number'
    WHEN p_action IN ('activation_link','contract_status') THEN 'calls.connection_manage.hatif_contract'
  END $$;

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
      'paid',o.paid_at IS NOT NULL,'activation_url',o.activation_url,'number_status',o.number_status,
      'contract_signed',o.contract_signed_at IS NOT NULL,'number_active',o.number_active_at IS NOT NULL,
      'last_error',o.last_error,'last_error_at',o.last_error_at,'consecutive_failures',o.consecutive_failures,'needs_help',o.needs_help,
      'updated_at',o.updated_at)
      FROM public.app_telephony_onboarding o WHERE o.step <> 'cancelled' LIMIT 1),
    'other_connection', EXISTS (SELECT 1 FROM public.app_telephony_connections c WHERE c.status <> 'archived'
      AND c.id IS DISTINCT FROM (SELECT o.connection_id FROM public.app_telephony_onboarding o WHERE o.step <> 'cancelled' LIMIT 1)))
$$;
REVOKE ALL ON FUNCTION app_private.telephony_onboarding_view() FROM PUBLIC, anon, authenticated;

-- What the browser reads. No secret is part of this row; the key lives only in Vault.
CREATE OR REPLACE FUNCTION public.app_telephony_onboarding_status() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (app_private.has('technical','calls.connection_manage.hatif_register') OR app_private.has('technical','calls.connection_manage.hatif_plan')
      OR app_private.has('technical','calls.connection_manage.hatif_number') OR app_private.has('technical','calls.connection_manage.hatif_contract')
      OR app_private.has('technical','calls.connection_manage')) THEN
    RAISE EXCEPTION 'Permission required: open a Hatif account' USING ERRCODE = 'WS403';
  END IF;
  RETURN app_private.telephony_onboarding_view();
END $$;
REVOKE ALL ON FUNCTION public.app_telephony_onboarding_status() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_telephony_onboarding_status() TO authenticated, service_role;

-- The only writer. Called by /api/telephony/onboarding with the service role after Hatif answered, with the
-- signed-in caller as p_actor; the actor's own permission for the action is checked here again.
CREATE OR REPLACE FUNCTION public.app_telephony_onboarding_apply(p_actor uuid, p_action text, p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE o public.app_telephony_onboarding; v_key text; v_for text; v_id uuid; v_status integer; v_code text;
  v_email text; v_mobile text; v_cr text; v_size integer;
BEGIN
  IF p_actor IS NULL OR NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_actor AND is_active) THEN
    RAISE EXCEPTION 'Permission required: active workspace member' USING ERRCODE = 'WS403';
  END IF;
  p_payload := coalesce(p_payload, '{}'::jsonb);
  v_for := CASE WHEN p_action = 'failed' THEN p_payload->>'for' ELSE p_action END;
  v_key := app_private.telephony_onboarding_key(v_for);
  IF v_key IS NULL THEN RAISE EXCEPTION 'Unknown onboarding action'; END IF;
  IF app_private.user_scope(app_private.workspace_of_kind('technical'), p_actor, v_key) = 'none' THEN
    RAISE EXCEPTION 'Permission required: %', v_key USING ERRCODE = 'WS403';
  END IF;

  SELECT * INTO o FROM public.app_telephony_onboarding WHERE step <> 'cancelled' FOR UPDATE;

  IF p_action = 'failed' THEN
    IF o.id IS NULL THEN RETURN app_private.telephony_onboarding_view(); END IF;
    v_code := coalesce(p_payload->>'code','');
    IF v_code !~ '^[a-z_]{1,40}$' THEN v_code := 'unavailable'; END IF;
    UPDATE public.app_telephony_onboarding SET last_error = v_code, last_error_at = now(),
      consecutive_failures = consecutive_failures + CASE WHEN v_code IN ('wrong_code','too_many_codes','detail_refused') THEN 0 ELSE 1 END,
      needs_help = needs_help OR v_code IN ('not_found','link_revoked','mobile_elsewhere','invalid_response')
        OR (consecutive_failures + 1 >= 3 AND v_code NOT IN ('wrong_code','too_many_codes','detail_refused','not_configured','no_agreement','access_not_granted')),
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
      -- Published: the same mobile resumes the same registration and replaces its details, so codes start again.
      mobile_verified_at = CASE WHEN registration_id = (p_payload->>'registration_id')::uuid AND mobile = v_mobile THEN mobile_verified_at END,
      email_required = null, email_code_sent_at = null, email_verified_at = null,
      last_error = null, last_error_at = null, consecutive_failures = 0, needs_help = false, updated_by = p_actor, updated_at = now()
    WHERE id = o.id;
    UPDATE public.app_telephony_onboarding SET step = 'email_code' WHERE id = o.id AND mobile_verified_at IS NOT NULL;
    RETURN app_private.telephony_onboarding_view();
  END IF;

  IF o.id IS NULL THEN RAISE EXCEPTION 'No Hatif onboarding is open'; END IF;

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
        billing_cycle = left(coalesce(p_payload->>'billing_cycle',''),60),
        quote_id = null, quote_status = null, quote_amount = null, quote_vat = null, quote_total = null, payment_url = null, quote_expires_at = null,
        step = CASE WHEN phone_number_id IS NULL THEN 'number' ELSE 'payment' END WHERE id = o.id;
    WHEN 'number_chosen' THEN
      IF o.step NOT IN ('number','payment') OR o.paid_at IS NOT NULL OR o.plan_id IS NULL THEN RAISE EXCEPTION 'The number can change only after the plan and before payment'; END IF;
      UPDATE public.app_telephony_onboarding SET phone_number_id = (p_payload->>'phone_number_id')::uuid, phone_number = p_payload->>'phone_number',
        number_type = p_payload->>'number_type', number_region = nullif(p_payload->>'number_region',''),
        quote_id = null, quote_status = null, quote_amount = null, quote_vat = null, quote_total = null, payment_url = null, quote_expires_at = null,
        step = 'payment' WHERE id = o.id;
    WHEN 'quote_created' THEN
      IF o.step <> 'payment' OR o.paid_at IS NOT NULL THEN RAISE EXCEPTION 'No payment is awaited'; END IF;
      UPDATE public.app_telephony_onboarding SET quote_id = (p_payload->>'quote_id')::uuid, quote_status = left(p_payload->>'status',60),
        quote_amount = (p_payload->>'amount')::bigint, quote_vat = (p_payload->>'vat_amount')::bigint, quote_total = (p_payload->>'total_amount')::bigint,
        payment_url = p_payload->>'payment_url', quote_expires_at = (p_payload->>'expires_at')::timestamptz WHERE id = o.id;
    WHEN 'quote_status' THEN
      IF o.step <> 'payment' OR o.quote_id IS NULL THEN RAISE EXCEPTION 'No payment is awaited'; END IF;
      IF (p_payload->>'quote_id')::uuid IS DISTINCT FROM o.quote_id THEN RAISE EXCEPTION 'That is not the current payment link'; END IF;
      UPDATE public.app_telephony_onboarding SET quote_status = left(p_payload->>'status',60),
        paid_at = CASE WHEN (p_payload->>'paid')::boolean THEN now() END,
        step = CASE WHEN (p_payload->>'paid')::boolean THEN 'contract' ELSE step END WHERE id = o.id;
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
  END CASE;
  UPDATE public.app_telephony_onboarding SET last_error = null, last_error_at = null, consecutive_failures = 0, needs_help = false,
    updated_by = p_actor, updated_at = now() WHERE id = o.id;
  RETURN app_private.telephony_onboarding_view();
END $$;
REVOKE ALL ON FUNCTION public.app_telephony_onboarding_apply(uuid,text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_telephony_onboarding_apply(uuid,text,jsonb) TO service_role;

-- The ids the server needs to call Hatif again (registration, workspace key's connection, quote). Service only.
CREATE OR REPLACE FUNCTION public.app_telephony_onboarding_handles() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT (SELECT jsonb_build_object('step',o.step,'registration_id',o.registration_id,'connection_id',o.connection_id,'quote_id',o.quote_id,
    'plan_id',o.plan_id,'phone_number_id',o.phone_number_id,'mobile',o.mobile,'company_name_ar',o.company_name_ar,'company_name_en',o.company_name_en,
    'cr_number',o.cr_number,'business_size',o.business_size,'owner_name',o.owner_name,'email',o.email)
    FROM public.app_telephony_onboarding o WHERE o.step <> 'cancelled' LIMIT 1)
$$;
REVOKE ALL ON FUNCTION public.app_telephony_onboarding_handles() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_telephony_onboarding_handles() TO service_role;

COMMIT;

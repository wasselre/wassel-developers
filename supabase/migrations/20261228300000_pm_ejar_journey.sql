-- Ejar: send a whole lease as one job, with the brokerage check, the contract PDF and the manual log kept open
-- (plan items A5, A11, A12 and A9; docs/ejar-connector.md, "Sending a lease"). Nothing here calls Ejar: /api/ejar does,
-- behind its switch (config/ejar.json enabled=false and APP_EJAR_ENABLED), through src/lib/ejar/journey.ts.
--
-- * app_pm_ejar_journeys: one row per lease (one live send at a time), the step reached, Ejar's ids as they come, the
--   step sent and not yet confirmed (`attempting`, so a lost answer is read back from Ejar and never sent twice), why it
--   stopped, and the PDF once saved. Server only (service role), like the office link.
-- * app_pm_ejar_send_target(lease): under the caller's own access (pm.ejar.send and the lease's visibility), who asks.
-- * app_pm_ejar_journey_claim / _save / _pdf / _release / _cancel_claim: service role only. Sending is connected mode only. The claim checks the lease can go (office linked, ready
--   apart from the brokerage agreement, not registered by hand, no other send running), takes a short lock and gives the
--   server what to send. The save keeps each step; on registration it writes the lease's Ejar number. The PDF save
--   keeps the registered contract's PDF exactly once as a lease paper (item_key 'ejar_contract').
-- * app_pm_ejar_journey(lease): what the screen shows of a send, without ids or identity numbers.
-- * Readiness (A11): an owner without a brokerage agreement on Ejar is its own item, named, once a send found it missing.
-- * Papers (A12): the Ejar contract opens to whoever sees the lease. The tenant and owner portals do not show it yet
--   (file_pm_visible and app_pm_portal_files leave it out); offering it there is a later decision.
-- * The manual log (A9): in connected mode renew, amend and terminate are still recorded by hand; registering by hand is
--   refused for a linked office, and while a send is open, so a lease cannot be registered twice. Manual mode is unchanged.
-- * app_pm_ejar(): adds `office_linked`, which the step picker reads.
-- Additive: one table, one widened check (ejar_source 'connector'), new functions, same-signature replacements.
-- Synthetic data only in its tests (scripts/test-pm-ejar-journey-database.mjs).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- where a lease's Ejar number came from
ALTER TABLE public.app_pm_leases DROP CONSTRAINT IF EXISTS app_pm_leases_ejar_source_check;
ALTER TABLE public.app_pm_leases ADD CONSTRAINT app_pm_leases_ejar_source_check CHECK (ejar_source IN ('typed', 'imported', 'connector'));

-- ---------------------------------------------------------------- one send per lease
CREATE TABLE public.app_pm_ejar_journeys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.app_workspaces(id),
  lease_id uuid NOT NULL REFERENCES public.app_pm_leases(id),
  version_id uuid REFERENCES public.app_pm_lease_versions(id),
  status text NOT NULL DEFAULT 'running'
    CHECK (status IN ('running', 'unknown', 'refused', 'failed', 'awaiting_parties', 'registered', 'archived', 'cancelled')),
  step text NOT NULL DEFAULT 'brokerage'
    CHECK (step IN ('brokerage', 'contract', 'units', 'parties', 'financial', 'rent', 'rental_fee', 'terms', 'submit', 'awaiting_parties', 'document', 'done')),
  attempting text CHECK (attempting IN ('contract', 'units', 'parties', 'financial', 'rent', 'rental_fee', 'terms', 'submit')),
  contract_id text CHECK (char_length(contract_id) <= 80),
  contract_number text CHECK (contract_number ~ '^[0-9A-Za-z-]{1,40}$'),
  last_write_at timestamptz,
  entities jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(entities) = 'object'),
  refusal jsonb CHECK (refusal IS NULL OR jsonb_typeof(refusal) = 'object'),
  fees_paid_by text CHECK (fees_paid_by IN ('brokerage_office', 'lessor')),
  -- The PDF's file id is fixed when the send starts, so saving it twice can only ever make one file.
  pdf_file_id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  pdf_saved_at timestamptz,
  lock_token uuid,
  lock_until timestamptz,
  requested_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX app_pm_ejar_journeys_lease ON public.app_pm_ejar_journeys(lease_id) WHERE status <> 'cancelled';
CREATE INDEX app_pm_ejar_journeys_ws ON public.app_pm_ejar_journeys(workspace_id, status);
ALTER TABLE public.app_pm_ejar_journeys ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_pm_ejar_journeys FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_pm_ejar_journeys TO service_role;

-- The journey's state as the server's journey reads it (src/lib/ejar/routeActions.ts).
CREATE FUNCTION app_private.pm_ejar_journey_state(j public.app_pm_ejar_journeys) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('id', j.id, 'step', j.step, 'status', j.status, 'attempting', j.attempting, 'contract_id', j.contract_id,
    'contract_number', j.contract_number, 'last_write_at', j.last_write_at, 'entities', j.entities, 'refusal', j.refusal,
    'pdf_saved', j.pdf_saved_at IS NOT NULL) $$;

-- ---------------------------------------------------------------- who asks to send a lease
CREATE FUNCTION public.app_pm_ejar_send_target(p_lease uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE l public.app_pm_leases;
BEGIN
  IF app_private.pm_actor() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  PERFORM app_private.pm_require('pm.ejar.send');
  SELECT * INTO l FROM public.app_pm_leases WHERE id = p_lease AND workspace_id = app_private.pm_ws();
  IF l.id IS NULL OR NOT app_private.pm_lease_visible(l) THEN RAISE EXCEPTION 'lease_not_found: This lease is not available' USING ERRCODE = 'WS404'; END IF;
  RETURN jsonb_build_object('lease_id', l.id, 'actor', app_private.pm_actor());
END $$;

-- ---------------------------------------------------------------- the server takes a send
-- {lease_id, actor, fees_paid_by}. Answers {journey, package, known_contract_ids, bo_uuid, token, pdf_path}.
CREATE FUNCTION public.app_pm_ejar_journey_claim(p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); ws uuid := app_private.pm_ws(); actor uuid := app_private.lz_uuid(p->>'actor');
  fees text := p->>'fees_paid_by'; l public.app_pm_leases; o public.app_pm_ejar_office; j public.app_pm_ejar_journeys;
  v public.app_pm_lease_versions; u public.app_pm_units; b public.app_pm_buildings; r jsonb; on_day date; tok uuid := gen_random_uuid();
  iban public.app_pm_ejar_ibans; owners jsonb; tenants jsonb; sending boolean; fees_open boolean; changed_after_submit boolean := false;
BEGIN
  -- Sending is connected mode only: in manual mode the Ejar log is exactly as before.
  IF coalesce(app_private.pm_settings()->>'ejar_mode', 'manual') = 'manual' THEN
    RAISE EXCEPTION 'ejar_mode_manual: Ejar is in manual mode: record the steps taken on Ejar''s site in the Ejar log' USING ERRCODE = 'WS409';
  END IF;
  SELECT * INTO l FROM public.app_pm_leases WHERE id = app_private.lz_uuid(p->>'lease_id') AND workspace_id = ws FOR UPDATE;
  IF l.id IS NULL THEN RAISE EXCEPTION 'lease_not_found: This lease is not available' USING ERRCODE = 'WS404'; END IF;
  SELECT * INTO o FROM public.app_pm_ejar_office WHERE workspace_id = ws;
  IF o.activation_status IS DISTINCT FROM 'approved' OR o.bo_uuid IS NULL THEN
    RAISE EXCEPTION 'ejar_not_linked: The office is not linked to Ejar yet' USING ERRCODE = 'WS409';
  END IF;
  -- Registered, or being registered, by hand in the log: never a second registration.
  IF EXISTS (SELECT 1 FROM public.app_pm_ejar_operations x WHERE x.lease_id = l.id AND x.operation = 'register_contract'
              AND x.state IN ('requested', 'submitting', 'awaiting_parties', 'unknown', 'confirmed')) THEN
    RAISE EXCEPTION 'ejar_registered_by_hand: This lease is registered, or being registered, by hand in the Ejar log' USING ERRCODE = 'WS409';
  END IF;
  SELECT * INTO j FROM public.app_pm_ejar_journeys WHERE lease_id = l.id AND status <> 'cancelled' FOR UPDATE;
  IF j.id IS NULL AND l.ejar_number IS NOT NULL THEN RAISE EXCEPTION 'ejar_already_on_ejar: This lease already has its Ejar number' USING ERRCODE = 'WS409'; END IF;
  IF j.lock_until > now() THEN RAISE EXCEPTION 'ejar_send_running: This lease is being sent to Ejar now' USING ERRCODE = 'WS409'; END IF;

  SELECT * INTO v FROM public.app_pm_lease_versions WHERE id = l.current_version_id;
  IF v.id IS NULL THEN
    SELECT * INTO v FROM public.app_pm_lease_versions WHERE lease_id = l.id AND status NOT IN ('rejected', 'superseded') ORDER BY version_no DESC LIMIT 1;
  END IF;

  -- Until the contract is submitted the lease must still be ready (apart from the brokerage agreement, which the send
  -- checks on Ejar itself; and the start date when the draft already exists, since a draft keeps its dates).
  -- A submit whose answer was lost may have reached Ejar: it counts as submitted here (the run reads Ejar and moves on).
  sending := j.id IS NULL OR j.status = 'archived' OR (j.step IN ('brokerage', 'contract', 'units', 'parties', 'financial', 'rent', 'rental_fee', 'terms', 'submit')
    AND j.attempting IS DISTINCT FROM 'submit');
  -- A draft carries the version it was made from. A changed lease is never sent half old, half new: before submit the
  -- send is cancelled and sent again; after submit a change is made through Ejar's own amendment.
  IF j.id IS NOT NULL AND j.contract_id IS NOT NULL AND j.status <> 'archived' AND j.version_id IS DISTINCT FROM v.id THEN
    IF sending THEN
      RAISE EXCEPTION 'ejar_lease_changed: The lease changed after the draft was made: cancel this send and send again' USING ERRCODE = 'WS409';
    END IF;
    changed_after_submit := true;
  END IF;
  -- Who pays Ejar's fee is chosen until the terms are on Ejar, then kept with the version that was sent.
  fees_open := j.id IS NULL OR j.status = 'archived' OR j.step IN ('brokerage', 'contract', 'units', 'parties', 'financial', 'rent', 'rental_fee')
    OR (j.step = 'terms' AND j.attempting IS NULL);
  IF fees_open AND coalesce(fees, '') NOT IN ('brokerage_office', 'lessor') THEN
    RAISE EXCEPTION 'ejar_fees_payer: Choose who pays Ejar''s fee' USING ERRCODE = 'WS422';
  END IF;
  IF sending THEN
    r := app_private.pm_ejar_readiness(l);
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(r->'items') x WHERE x->>'level' = 'error' AND x->>'code' <> 'brokerage_agreement_missing'
                AND NOT (x->>'code' = 'start_not_future' AND j.contract_id IS NOT NULL AND j.status <> 'archived')) THEN
      RAISE EXCEPTION 'ejar_not_ready: The lease still lacks details Ejar needs' USING ERRCODE = 'WS409';
    END IF;
  END IF;
  SELECT * INTO u FROM public.app_pm_units WHERE id = l.pm_unit_id;
  SELECT * INTO b FROM public.app_pm_buildings WHERE id = u.building_id;
  -- The building and unit must already be on Ejar (adding them needs Ejar's form for a property, not published yet).
  IF sending AND (b.ejar_property_id IS NULL OR u.ejar_unit_id IS NULL) THEN
    RAISE EXCEPTION 'ejar_property_not_on_ejar: The building and unit are not registered on Ejar yet' USING ERRCODE = 'WS409';
  END IF;
  on_day := greatest(coalesce(v.starts_on, app_private.pm_today()), app_private.pm_today());

  SELECT coalesce(jsonb_agg(jsonb_build_object('party_id', x.id, 'name', app_private.pm_party_name(x), 'kind', x.kind,
      'id_type', app_private.pm_ejar_id_type(x.id_type), 'id_number', x.id_number) ORDER BY ow.share DESC, x.id), '[]'::jsonb) INTO owners
    FROM public.app_pm_ownership ow JOIN public.app_pm_parties x ON x.id = ow.party_id
   WHERE ow.pm_unit_id = u.id AND ow.effective_from <= on_day AND (ow.effective_to IS NULL OR ow.effective_to >= on_day);
  SELECT coalesce(jsonb_agg(jsonb_build_object('party_id', x.id, 'name', app_private.pm_party_name(x), 'kind', x.kind,
      'id_type', app_private.pm_ejar_id_type(x.id_type), 'id_number', x.id_number, 'birth_date', x.birth_date,
      'birth_date_type', x.birth_date_type, 'org_registration_date', x.org_registration_date) ORDER BY x.id), '[]'::jsonb) INTO tenants
    FROM public.app_pm_lease_parties lp JOIN public.app_pm_parties x ON x.id = lp.party_id
   WHERE lp.lease_id = l.id AND lp.role = 'tenant';
  SELECT i.* INTO iban FROM public.app_pm_ownership ow JOIN public.app_pm_ejar_ibans i ON i.party_id = ow.party_id AND i.status = 'active'
   WHERE ow.pm_unit_id = u.id AND ow.effective_from <= on_day AND (ow.effective_to IS NULL OR ow.effective_to >= on_day)
   ORDER BY ow.share DESC, i.created_at LIMIT 1;

  IF j.id IS NULL THEN
    INSERT INTO public.app_pm_ejar_journeys(workspace_id, lease_id, version_id, fees_paid_by, lock_token, lock_until, requested_by, created_by)
    VALUES (ws, l.id, v.id, fees, tok, now() + interval '3 minutes', actor, actor) RETURNING * INTO j;
    PERFORM app_private.pm_ejar_journey_log(j, 'ejar_send_started', '{}'::jsonb);
  ELSE
    UPDATE public.app_pm_ejar_journeys SET lock_token = tok, lock_until = now() + interval '3 minutes', requested_by = coalesce(actor, requested_by),
      fees_paid_by = CASE WHEN fees_open THEN fees ELSE fees_paid_by END,
      version_id = CASE WHEN contract_id IS NULL OR status = 'archived' THEN v.id ELSE version_id END,
      updated_at = now() WHERE id = j.id RETURNING * INTO j;
  END IF;

  RETURN jsonb_build_object('token', tok, 'bo_uuid', o.bo_uuid, 'journey', app_private.pm_ejar_journey_state(j),
    'pdf_path', 'pm-ejar/' || j.pdf_file_id || '.pdf', 'version_changed_after_submit', changed_after_submit,
    'known_contract_ids', (SELECT coalesce(jsonb_agg(x.contract_id), '[]'::jsonb) FROM public.app_pm_ejar_journeys x
                            WHERE x.workspace_id = ws AND x.id <> j.id AND x.contract_id IS NOT NULL),
    'package', jsonb_build_object(
      'contract', jsonb_build_object('contract_start_date', v.starts_on, 'contract_end_date', v.ends_on,
        'contract_type', CASE WHEN u.ejar_unit_usage = 'commercial' THEN 'commercial' ELSE 'residential' END, 'custom_terms_accepted', false),
      'property_id', b.ejar_property_id, 'unit_ids', CASE WHEN u.ejar_unit_id IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(u.ejar_unit_id) END,
      'unit_rent', v.annual_rent,
      'billing_type', CASE v.payment_cycle WHEN 'monthly' THEN 'monthly' WHEN 'quarterly' THEN 'quarterly' WHEN 'semiannual' THEN 'bi-annual' WHEN 'annual' THEN 'annual' END,
      'deposit', coalesce(v.deposit, 0),
      'iban', CASE WHEN iban.id IS NULL THEN NULL ELSE jsonb_build_object('iban_number', iban.iban_number, 'alias_name', iban.alias_name) END,
      'owners', owners, 'tenants', tenants, 'fees_paid_by', j.fees_paid_by));
END $$;

-- A send's history line, under the person who asked (the server writes it).
CREATE FUNCTION app_private.pm_ejar_journey_log(j public.app_pm_ejar_journeys, p_action text, p_details jsonb) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  INSERT INTO public.app_pm_log(workspace_id, actor_id, source, entity, entity_id, pm_unit_id, action, details)
  VALUES (j.workspace_id, j.requested_by, 'system', 'lease', j.lease_id,
    (SELECT l.pm_unit_id FROM public.app_pm_leases l WHERE l.id = j.lease_id), p_action,
    coalesce(p_details, '{}'::jsonb) || jsonb_build_object('journey_id', j.id)) $$;

-- ---------------------------------------------------------------- the end of a run: the lock only
-- {id, token}. Never touches the step, Ejar's ids or the write in flight: those are what the journey last saved.
CREATE FUNCTION public.app_pm_ejar_journey_release(p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb);
BEGIN
  UPDATE public.app_pm_ejar_journeys SET lock_token = NULL, lock_until = NULL
   WHERE id = app_private.lz_uuid(p->>'id') AND workspace_id = app_private.pm_ws() AND lock_token = app_private.lz_uuid(p->>'token');
  RETURN jsonb_build_object('ok', true, 'released', FOUND);
END $$;

-- ---------------------------------------------------------------- closing a send that cannot go on
-- {lease_id, actor}. Takes the lock and says whether an Ejar draft is to be archived first; the server then saves the
-- send as cancelled (app_pm_ejar_journey_save), which writes the history line. A contract already submitted is settled
-- on Ejar (the parties approve or reject it; a change goes through Ejar's amendment), so it is not cancelled here.
CREATE FUNCTION public.app_pm_ejar_journey_cancel_claim(p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); ws uuid := app_private.pm_ws(); l public.app_pm_leases; j public.app_pm_ejar_journeys;
  o public.app_pm_ejar_office; tok uuid := gen_random_uuid();
BEGIN
  SELECT * INTO l FROM public.app_pm_leases WHERE id = app_private.lz_uuid(p->>'lease_id') AND workspace_id = ws FOR UPDATE;
  IF l.id IS NULL THEN RAISE EXCEPTION 'lease_not_found: This lease is not available' USING ERRCODE = 'WS404'; END IF;
  SELECT * INTO j FROM public.app_pm_ejar_journeys WHERE lease_id = l.id AND status <> 'cancelled' FOR UPDATE;
  IF j.id IS NULL THEN RAISE EXCEPTION 'ejar_send_none: This lease has no send to Ejar to cancel' USING ERRCODE = 'WS404'; END IF;
  IF j.lock_until > now() THEN RAISE EXCEPTION 'ejar_send_running: This lease is being sent to Ejar now' USING ERRCODE = 'WS409'; END IF;
  -- An unanswered submit may have reached Ejar: it is settled there, never cancelled here (the server also reads the
  -- contract on Ejar before cancelling and refuses anything but a draft).
  IF j.status = 'registered' OR (j.status <> 'archived' AND (j.step IN ('awaiting_parties', 'document', 'done') OR j.attempting = 'submit')) THEN
    RAISE EXCEPTION 'ejar_send_submitted: The contract is already submitted on Ejar; its parties approve or reject it there, and a change goes through Ejar''s amendment' USING ERRCODE = 'WS409';
  END IF;
  SELECT * INTO o FROM public.app_pm_ejar_office WHERE workspace_id = ws;
  UPDATE public.app_pm_ejar_journeys SET lock_token = tok, lock_until = now() + interval '3 minutes',
    requested_by = coalesce(app_private.lz_uuid(p->>'actor'), requested_by), updated_at = now() WHERE id = j.id RETURNING * INTO j;
  RETURN jsonb_build_object('token', tok, 'bo_uuid', o.bo_uuid, 'journey', app_private.pm_ejar_journey_state(j),
    'draft', j.contract_id IS NOT NULL AND j.status <> 'archived' AND o.bo_uuid IS NOT NULL);
END $$;

-- ---------------------------------------------------------------- each step, as the server reaches it
-- {id, token, step, status, attempting, contract_id, contract_number, last_write_at, entities, refusal, release}
CREATE FUNCTION public.app_pm_ejar_journey_save(p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); j public.app_pm_ejar_journeys; n public.app_pm_ejar_journeys; l public.app_pm_leases; num text;
BEGIN
  SELECT * INTO j FROM public.app_pm_ejar_journeys WHERE id = app_private.lz_uuid(p->>'id') AND workspace_id = app_private.pm_ws() FOR UPDATE;
  IF j.id IS NULL THEN RAISE EXCEPTION 'ejar_journey_not_found: This send is not available' USING ERRCODE = 'WS404'; END IF;
  IF j.lock_token IS NULL OR j.lock_token IS DISTINCT FROM app_private.lz_uuid(p->>'token') THEN
    RAISE EXCEPTION 'ejar_send_running: Another send of this lease took over' USING ERRCODE = 'WS409';
  END IF;
  IF j.status = 'registered' AND coalesce(p->>'status', '') <> 'registered' THEN
    RAISE EXCEPTION 'ejar_state: A registered contract stays registered' USING ERRCODE = 'WS409';
  END IF;
  num := nullif(btrim(coalesce(p->>'contract_number', '')), '');
  UPDATE public.app_pm_ejar_journeys SET step = p->>'step', status = p->>'status', attempting = nullif(p->>'attempting', ''),
    contract_id = nullif(btrim(coalesce(p->>'contract_id', '')), ''), contract_number = num,
    last_write_at = nullif(p->>'last_write_at', '')::timestamptz,
    entities = CASE WHEN jsonb_typeof(p->'entities') = 'object' THEN p->'entities' ELSE '{}'::jsonb END,
    refusal = CASE WHEN jsonb_typeof(p->'refusal') = 'object' THEN p->'refusal' END,
    lock_token = CASE WHEN (p->>'release')::boolean IS TRUE THEN NULL ELSE lock_token END,
    lock_until = CASE WHEN (p->>'release')::boolean IS TRUE THEN NULL ELSE now() + interval '3 minutes' END,
    updated_at = now()
  WHERE id = j.id RETURNING * INTO n;

  IF n.status IS DISTINCT FROM j.status THEN
    PERFORM app_private.pm_ejar_journey_log(n, 'ejar_send_' || n.status, jsonb_build_object('step', n.step, 'code', n.refusal->>'code'));
  END IF;
  -- Registered on Ejar: the lease takes Ejar's number, once, as the lease page would.
  IF n.status = 'registered' AND j.status <> 'registered' THEN
    IF num IS NULL OR num !~ '^[0-9A-Za-z-]{5,30}$' THEN RAISE EXCEPTION 'ejar_number: Ejar''s contract number is missing' USING ERRCODE = 'WS422'; END IF;
    SELECT * INTO l FROM public.app_pm_leases WHERE id = n.lease_id FOR UPDATE;
    IF EXISTS (SELECT 1 FROM public.app_pm_leases z WHERE z.workspace_id = l.workspace_id AND upper(z.ejar_number) = upper(num) AND z.id <> l.id) THEN
      RAISE EXCEPTION 'ejar_duplicate: Another lease has this Ejar number' USING ERRCODE = 'WS409';
    END IF;
    IF l.ejar_number IS NULL THEN
      UPDATE public.app_pm_leases SET ejar_number = upper(num), ejar_source = 'connector', ejar_entered_by = n.requested_by, ejar_entered_at = now(),
        ejar_contract_id = CASE WHEN n.contract_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN n.contract_id::uuid END,
        version = version + 1, updated_at = now() WHERE id = l.id;
      PERFORM app_private.pm_ejar_journey_log(n, 'ejar_number_typed', jsonb_build_object('ejar_number', upper(num), 'via', 'connector'));
    END IF;
  END IF;
  RETURN jsonb_build_object('ok', true);
END $$;

-- ---------------------------------------------------------------- the registered contract's PDF, once
-- {id, token, path, size, sha256}. The server first stores the bytes at pm-ejar/<pdf_file_id>.pdf (wassel-files).
CREATE FUNCTION public.app_pm_ejar_journey_pdf(p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); j public.app_pm_ejar_journeys; l public.app_pm_leases; size_ bigint := app_private.pm_num(p->>'size');
  by_ uuid; link uuid;
BEGIN
  SELECT * INTO j FROM public.app_pm_ejar_journeys WHERE id = app_private.lz_uuid(p->>'id') AND workspace_id = app_private.pm_ws() FOR UPDATE;
  IF j.id IS NULL THEN RAISE EXCEPTION 'ejar_journey_not_found: This send is not available' USING ERRCODE = 'WS404'; END IF;
  IF j.lock_token IS NULL OR j.lock_token IS DISTINCT FROM app_private.lz_uuid(p->>'token') THEN
    RAISE EXCEPTION 'ejar_send_running: Another send of this lease took over' USING ERRCODE = 'WS409';
  END IF;
  IF j.pdf_saved_at IS NOT NULL THEN RETURN jsonb_build_object('ok', true, 'repeated', true, 'file_id', j.pdf_file_id); END IF;
  IF j.status <> 'registered' THEN RAISE EXCEPTION 'ejar_state: Only a contract Ejar registered has its PDF' USING ERRCODE = 'WS409'; END IF;
  IF p->>'path' IS DISTINCT FROM 'pm-ejar/' || j.pdf_file_id || '.pdf' THEN RAISE EXCEPTION 'ejar_pdf: The PDF is not where it was meant to be kept' USING ERRCODE = 'WS422'; END IF;
  IF size_ IS NULL OR size_ < 1 OR size_ > 20971520 OR coalesce(p->>'sha256', '') !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'ejar_pdf: The PDF from Ejar is empty or too large' USING ERRCODE = 'WS422';
  END IF;
  SELECT * INTO l FROM public.app_pm_leases WHERE id = j.lease_id;
  -- The file belongs to a system owner, who already sees every paper, so the sender gains no access outside the lease's
  -- rule (a sender who later stops seeing the lease stops seeing its contract). Only a company without a system owner
  -- falls back to the sender (docs/ejar-connector.md, not done).
  by_ := coalesce((SELECT so.user_id FROM public.app_system_owners so JOIN public.users u ON u.id = so.user_id WHERE u.is_active ORDER BY so.user_id LIMIT 1),
    j.requested_by, j.created_by, l.created_by);
  IF by_ IS NULL THEN RAISE EXCEPTION 'ejar_pdf: Nobody is named for this send' USING ERRCODE = 'WS409'; END IF;
  -- A property paper (origin property_management) never goes to File AI; named, it opens only by the lease's rule.
  INSERT INTO public.files(id, uploaded_by_user_id, owner_user_id, original_name, title, mime_type, size_bytes, storage_bucket, storage_path,
    kind, document_type, origin, confidentiality, checksum_sha256)
  VALUES (j.pdf_file_id, by_, by_, 'Ejar-' || coalesce(j.contract_number, l.number) || '.pdf', 'عقد إيجار ' || coalesce(j.contract_number, l.number),
    'application/pdf', size_, 'wassel-files', p->>'path', 'pdf', 'other', 'property_management', 'restricted', p->>'sha256')
  ON CONFLICT (id) DO NOTHING;
  INSERT INTO public.app_pm_files(workspace_id, entity, entity_id, file_id, kind, item_key, added_by)
  VALUES (j.workspace_id, 'lease', j.lease_id, j.pdf_file_id, 'contract', 'ejar_contract', by_)
  ON CONFLICT DO NOTHING RETURNING id INTO link;
  UPDATE public.app_pm_ejar_journeys SET pdf_saved_at = now(), updated_at = now() WHERE id = j.id;
  PERFORM app_private.pm_ejar_journey_log(j, 'ejar_contract_saved', jsonb_build_object('file_id', j.pdf_file_id));
  RETURN jsonb_build_object('ok', true, 'file_id', j.pdf_file_id, 'link_id', link);
END $$;

-- ---------------------------------------------------------------- what the screen shows of a send
CREATE FUNCTION public.app_pm_ejar_journey(p_lease uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE l public.app_pm_leases; j public.app_pm_ejar_journeys;
BEGIN
  IF app_private.pm_actor() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  PERFORM app_private.pm_ejar_readiness_require();
  SELECT * INTO l FROM public.app_pm_leases WHERE id = p_lease AND workspace_id = app_private.pm_ws();
  IF l.id IS NULL OR NOT app_private.pm_lease_visible(l) THEN RAISE EXCEPTION 'lease_not_found: This lease is not available' USING ERRCODE = 'WS404'; END IF;
  SELECT * INTO j FROM public.app_pm_ejar_journeys WHERE lease_id = l.id AND status <> 'cancelled';
  IF j.id IS NULL THEN RETURN jsonb_build_object('status', 'none', 'mode', coalesce(app_private.pm_settings()->>'ejar_mode', 'manual'),
    'can', jsonb_build_object('send', app_private.pm_holds('pm.ejar.send'))); END IF;
  RETURN jsonb_build_object('status', j.status, 'step', j.step, 'contract_number', j.contract_number,
    'archive_by', CASE WHEN j.contract_id IS NOT NULL AND j.step IN ('contract', 'units', 'parties', 'financial', 'rent', 'rental_fee', 'terms', 'submit')
      THEN j.last_write_at + interval '7 days' END,
    'refusal', CASE WHEN j.refusal IS NULL THEN NULL ELSE jsonb_build_object('code', j.refusal->>'code', 'step', j.refusal->>'step', 'next', j.refusal->>'next',
      'owners', (SELECT coalesce(jsonb_agg(CASE WHEN app_private.pm_party_visible(x) THEN app_private.pm_party_name(x) END), '[]'::jsonb)
        FROM public.app_pm_parties x WHERE x.id IN (SELECT app_private.lz_uuid(e) FROM jsonb_array_elements_text(coalesce(j.refusal->'owner_party_ids', '[]'::jsonb)) e)),
      'ejar', j.refusal->'ejar') END,
    'pdf_saved', j.pdf_saved_at IS NOT NULL, 'pdf_pending', j.status = 'registered' AND j.pdf_saved_at IS NULL,
    'fees_needed', j.status = 'archived' OR j.step IN ('brokerage', 'contract', 'units', 'parties', 'financial', 'rent', 'rental_fee') OR (j.step = 'terms' AND j.attempting IS NULL),
    'cancellable', j.status <> 'registered' AND (j.status = 'archived' OR (j.step NOT IN ('awaiting_parties', 'document', 'done') AND j.attempting IS DISTINCT FROM 'submit')),
    'sending', coalesce(j.lock_until > now(), false), 'updated_at', j.updated_at,
    'mode', coalesce(app_private.pm_settings()->>'ejar_mode', 'manual'),
    'can', jsonb_build_object('send', app_private.pm_holds('pm.ejar.send')));
END $$;

-- ---------------------------------------------------------------- readiness: the brokerage agreement (A11)
-- 20261122100100's function, unchanged but for the owner block, which now names an owner a send found without an
-- active brokerage agreement on Ejar (made only on Ejar's website). It stays until the next send finds one.
CREATE OR REPLACE FUNCTION app_private.pm_ejar_readiness(l public.app_pm_leases) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE items jsonb := '[]'::jsonb; o public.app_pm_ejar_office; v public.app_pm_lease_versions; u public.app_pm_units;
  b public.app_pm_buildings; p public.app_pm_parties; today date := app_private.pm_today(); on_day date; n integer;
  contract_type text; billing text; j public.app_pm_ejar_journeys;
BEGIN
  -- The office (UAT-03): linked, with a licence that is still valid.
  SELECT * INTO o FROM public.app_pm_ejar_office WHERE workspace_id = l.workspace_id;
  IF o.workspace_id IS NULL OR o.activation_status <> 'approved' OR o.bo_uuid IS NULL THEN
    items := items || app_private.pm_ejar_item('office', CASE WHEN o.activation_status = 'pending' THEN 'office_pending' ELSE 'office_not_linked' END, 'error', 'office');
  END IF;
  IF o.fal_expires_on IS NOT NULL AND o.fal_expires_on < today THEN
    items := items || app_private.pm_ejar_item('office', 'fal_expired', 'error', 'office');
  ELSIF o.fal_expires_on IS NOT NULL AND o.fal_expires_on < today + 30 THEN
    items := items || app_private.pm_ejar_item('office', 'fal_expiring', 'warning', 'office');
  END IF;

  -- The lease (UAT-10): a version to send, starting in the future (Ejar does not backdate), not already on Ejar.
  IF l.ejar_contract_id IS NOT NULL OR l.ejar_number IS NOT NULL THEN
    items := items || app_private.pm_ejar_item('lease', 'already_on_ejar', 'error', 'lease', l.id);
  END IF;
  IF l.status IN ('ended', 'terminated', 'cancelled') THEN items := items || app_private.pm_ejar_item('lease', 'lease_closed', 'error', 'lease', l.id); END IF;
  SELECT * INTO v FROM public.app_pm_lease_versions WHERE id = l.current_version_id;
  IF v.id IS NULL THEN
    SELECT * INTO v FROM public.app_pm_lease_versions WHERE lease_id = l.id AND status NOT IN ('rejected', 'superseded') ORDER BY version_no DESC LIMIT 1;
  END IF;
  IF v.id IS NULL THEN
    items := items || app_private.pm_ejar_item('lease', 'version_missing', 'error', 'lease', l.id);
  ELSE
    IF v.starts_on <= today THEN items := items || app_private.pm_ejar_item('lease', 'start_not_future', 'error', 'lease', l.id); END IF;
    IF v.status <> 'approved' THEN items := items || app_private.pm_ejar_item('lease', 'version_not_approved', 'warning', 'lease', l.id); END IF;
    billing := CASE v.payment_cycle WHEN 'monthly' THEN 'monthly' WHEN 'quarterly' THEN 'quarterly' WHEN 'semiannual' THEN 'bi-annual' WHEN 'annual' THEN 'annual' END;
  END IF;
  on_day := greatest(coalesce(v.starts_on, today), today);

  -- The unit (UAT-31) and its building, which is Ejar's property (UAT-27, UAT-28).
  SELECT * INTO u FROM public.app_pm_units WHERE id = l.pm_unit_id;
  IF u.ejar_unit_type IS NULL THEN items := items || app_private.pm_ejar_item('unit', 'unit_type_missing', 'error', 'unit', u.id);
  ELSIF u.ejar_unit_type IN ('duplex', 'studio', 'secondary_apartment', 'apartment_extension', 'floor_extension', 'penthouse_villa', 'drivers_room')
        AND coalesce(u.rooms, 0) < 1 THEN items := items || app_private.pm_ejar_item('unit', 'rooms_missing', 'error', 'unit', u.id);
  END IF;
  IF u.ejar_unit_usage IS NULL THEN items := items || app_private.pm_ejar_item('unit', 'unit_usage_missing', 'error', 'unit', u.id); END IF;
  contract_type := CASE WHEN u.ejar_unit_usage = 'commercial' THEN 'commercial' WHEN u.ejar_unit_usage IS NOT NULL THEN 'residential' END;

  SELECT * INTO b FROM public.app_pm_buildings WHERE id = u.building_id;
  IF b.id IS NULL THEN
    items := items || app_private.pm_ejar_item('property', 'unit_without_building', 'error', 'unit', u.id);
  ELSE
    IF b.ejar_property_number IS NULL THEN items := items || app_private.pm_ejar_item('property', 'property_number_missing', 'error', 'building', b.id); END IF;
    IF b.na_building_number IS NULL OR b.na_postal_code IS NULL OR b.na_additional_number IS NULL THEN
      items := items || app_private.pm_ejar_item('property', 'national_address_missing', 'error', 'building', b.id);
    END IF;
    IF b.ejar_property_type IS NULL THEN items := items || app_private.pm_ejar_item('property', 'property_type_missing', 'error', 'building', b.id); END IF;
    IF b.ejar_property_usage IS NULL THEN items := items || app_private.pm_ejar_item('property', 'property_usage_missing', 'error', 'building', b.id); END IF;
    -- A property's use must suit the contract (UAT-11).
    IF contract_type = 'commercial' AND b.ejar_property_usage IN ('residential_families', 'residential_singles', 'communal_housing') THEN
      items := items || app_private.pm_ejar_item('property', 'usage_mismatch', 'error', 'building', b.id);
    ELSIF contract_type = 'residential' AND b.ejar_property_usage IN ('commercial', 'industrial', 'agricultural') THEN
      items := items || app_private.pm_ejar_item('property', 'usage_mismatch', 'error', 'building', b.id);
    END IF;
    -- Ejar needs region, city and district only when the deed does not carry them (UAT-27).
    IF b.ejar_region_id IS NULL OR b.ejar_city_id IS NULL OR b.ejar_district_id IS NULL THEN
      items := items || app_private.pm_ejar_item('property', 'location_ids_missing', 'warning', 'building', b.id);
    END IF;
    IF b.deed_type IS NULL OR b.deed_number IS NULL THEN
      items := items || app_private.pm_ejar_item('property', 'deed_missing', 'error', 'building', b.id);
    ELSIF b.deed_type IN ('electronic_title_deed', 'real_estate_registry_title_deed') AND b.deed_issue_date_hijri IS NULL THEN
      -- Ejar checks these deeds against the Ministry of Justice with the Hijri issue date (UAT-28).
      items := items || app_private.pm_ejar_item('property', 'deed_date_missing', 'error', 'building', b.id);
    ELSIF b.deed_type IN ('paper_title_deed', 'hojjat', 'other') THEN
      items := items || app_private.pm_ejar_item('property', 'deed_not_verified', 'warning', 'building', b.id);
    END IF;
  END IF;

  -- The owners on the start day are Ejar's lessor (UAT-12) and receive the rent through an IBAN (UAT-14).
  SELECT count(*) INTO n FROM public.app_pm_ownership ow
   WHERE ow.pm_unit_id = u.id AND ow.effective_from <= on_day AND (ow.effective_to IS NULL OR ow.effective_to >= on_day);
  IF n = 0 THEN
    items := items || app_private.pm_ejar_item('owner', 'owner_missing', 'error', 'unit', u.id);
  ELSE
    FOR p IN SELECT pa.* FROM public.app_pm_ownership ow JOIN public.app_pm_parties pa ON pa.id = ow.party_id
              WHERE ow.pm_unit_id = u.id AND ow.effective_from <= on_day AND (ow.effective_to IS NULL OR ow.effective_to >= on_day) LOOP
      items := items || app_private.pm_ejar_party_items(p, 'owner');
    END LOOP;
    IF NOT EXISTS (SELECT 1 FROM public.app_pm_ownership ow JOIN public.app_pm_ejar_ibans i ON i.party_id = ow.party_id AND i.status = 'active'
                    WHERE ow.pm_unit_id = u.id AND ow.effective_from <= on_day AND (ow.effective_to IS NULL OR ow.effective_to >= on_day)) THEN
      items := items || app_private.pm_ejar_item('owner', 'iban_missing', 'error', 'unit', u.id);
    END IF;
    -- A send found no active brokerage agreement on Ejar between the office and this owner (A11): named, made on Ejar's site.
    SELECT * INTO j FROM public.app_pm_ejar_journeys x WHERE x.lease_id = l.id AND x.status = 'refused' AND x.refusal->>'code' = 'ejar_brokerage_missing';
    IF j.id IS NOT NULL THEN
      FOR p IN SELECT pa.* FROM public.app_pm_parties pa
                WHERE pa.id IN (SELECT app_private.lz_uuid(e) FROM jsonb_array_elements_text(coalesce(j.refusal->'owner_party_ids', '[]'::jsonb)) e)
                ORDER BY pa.id LOOP
        items := items || (app_private.pm_ejar_item('owner', 'brokerage_agreement_missing', 'error', 'party', p.id)
          || jsonb_build_object('name', CASE WHEN app_private.pm_party_visible(p) THEN app_private.pm_party_name(p) END));
      END LOOP;
    END IF;
  END IF;

  -- Tenants. Ejar has no guarantor role, and a representative needs a valid proxy document (UAT-12, UAT-17).
  IF NOT EXISTS (SELECT 1 FROM public.app_pm_lease_parties lp WHERE lp.lease_id = l.id AND lp.role = 'tenant') THEN
    items := items || app_private.pm_ejar_item('tenant', 'tenant_missing', 'error', 'lease', l.id);
  END IF;
  FOR p IN SELECT pa.* FROM public.app_pm_lease_parties lp JOIN public.app_pm_parties pa ON pa.id = lp.party_id
            WHERE lp.lease_id = l.id AND lp.role = 'tenant' LOOP
    items := items || app_private.pm_ejar_party_items(p, 'tenant');
  END LOOP;
  IF EXISTS (SELECT 1 FROM public.app_pm_lease_parties lp WHERE lp.lease_id = l.id AND lp.role = 'guarantor') THEN
    items := items || app_private.pm_ejar_item('tenant', 'guarantor_not_in_ejar', 'warning', 'lease', l.id);
  END IF;
  IF EXISTS (SELECT 1 FROM public.app_pm_lease_parties lp WHERE lp.lease_id = l.id AND lp.role = 'representative') THEN
    items := items || app_private.pm_ejar_item('tenant', 'proxy_document_needed', 'warning', 'lease', l.id);
  END IF;

  RETURN jsonb_build_object(
    'lease_id', l.id,
    'ready', NOT EXISTS (SELECT 1 FROM jsonb_array_elements(items) x WHERE x->>'level' = 'error'),
    'errors', (SELECT count(*) FROM jsonb_array_elements(items) x WHERE x->>'level' = 'error'),
    'warnings', (SELECT count(*) FROM jsonb_array_elements(items) x WHERE x->>'level' = 'warning'),
    'items', items,
    -- What the connector will send that we work out here.
    'derived', jsonb_build_object('contract_type', contract_type, 'billing_type', billing,
      'contract_start_date', v.starts_on, 'contract_end_date', v.ends_on, 'annual_rent', v.annual_rent),
    'checked_at', now());
END $$;

-- ---------------------------------------------------------------- papers: the Ejar contract stays with the lease team
-- 20261103700000's function, with the portal branch leaving out the Ejar contract (offering it in portals comes later).
CREATE OR REPLACE FUNCTION app_private.file_pm_visible(p_file uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.app_pm_files x WHERE x.file_id = p_file AND x.removed_at IS NULL
           AND (app_private.pm_entity_visible(x.entity, x.entity_id)
             OR (x.item_key IS DISTINCT FROM 'ejar_contract' AND app_private.pm_entity_portal_visible(x.entity, x.entity_id))))
      OR EXISTS (SELECT 1 FROM public.app_pm_agreements a WHERE a.signed_file_id = p_file AND app_private.pm_entity_visible('agreement', a.id))
      OR EXISTS (SELECT 1 FROM public.app_pm_ownership o WHERE o.evidence_file_id = p_file AND app_private.pm_entity_visible('unit', o.pm_unit_id))
      OR EXISTS (SELECT 1 FROM public.app_pm_deposit_settlements s, jsonb_array_elements(s.deductions) d
                  WHERE d->'evidence' ? p_file::text AND app_private.pm_entity_visible('deposit', s.id)) $$;

-- 20261103700000's function as 20261109100000 patched it (named papers listed), with the Ejar contract left out.
CREATE OR REPLACE FUNCTION public.app_pm_portal_files() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me public.app_pm_parties := app_private.pm_portal_party();
BEGIN
  IF app_private.pm_actor() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF me.id IS NULL OR NOT (app_private.pm_portal_open('owner') OR app_private.pm_portal_open('tenant') OR app_private.pm_portal_open('contractor')) THEN
    RAISE EXCEPTION 'portal_closed: There is no portal for this sign-in' USING ERRCODE = 'WS403';
  END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('file_id', x.file_id, 'entity', x.entity, 'entity_id', x.entity_id, 'kind', x.kind,
      'item_key', x.item_key, 'name', f.original_name, 'mime_type', f.mime_type, 'added_at', x.added_at) ORDER BY x.added_at), '[]'::jsonb)
    FROM public.app_pm_files x JOIN public.files f ON f.id = x.file_id
    WHERE x.removed_at IS NULL AND f.status = 'active' AND x.item_key IS DISTINCT FROM 'ejar_contract'
      AND app_private.pm_entity_portal_visible(x.entity, x.entity_id));
END $$;

-- ---------------------------------------------------------------- the ledger read: is the office linked (A9)
-- 20261103100500's function with `office_linked`, which the step picker reads.
CREATE OR REPLACE FUNCTION public.app_pm_ejar() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.pm_require('pm.leasing.view');
  RETURN jsonb_build_object('mode', app_private.pm_settings()->>'ejar_mode',
    'office_linked', EXISTS (SELECT 1 FROM public.app_pm_ejar_office o WHERE o.workspace_id = app_private.pm_ws() AND o.activation_status = 'approved' AND o.bo_uuid IS NOT NULL),
    -- Leases with a send to Ejar waiting for the parties: registering one by hand warns that it may be registered twice.
    'sends_waiting', (SELECT coalesce(jsonb_agg(j.lease_id), '[]'::jsonb) FROM public.app_pm_ejar_journeys j JOIN public.app_pm_leases l ON l.id = j.lease_id
      WHERE j.workspace_id = app_private.pm_ws() AND j.status = 'awaiting_parties' AND app_private.pm_lease_visible(l)),
    'capabilities', (SELECT coalesce(jsonb_agg(jsonb_build_object('operation', c.operation, 'label_ar', c.label_ar, 'label_en', c.label_en, 'status', c.status,
        'note', c.note, 'source', c.source, 'updated_at', c.updated_at, 'updated_by', app_private.pm_user_name(c.updated_by)) ORDER BY c.operation), '[]'::jsonb)
      FROM public.app_pm_ejar_capabilities c WHERE c.workspace_id = app_private.pm_ws()),
    'operations', (SELECT coalesce(jsonb_agg((to_jsonb(o) - 'workspace_id') || jsonb_build_object('lease', l.number,
        'unit', (SELECT app_private.pm_unit_facts(u)->>'label' FROM public.app_pm_units u WHERE u.id = l.pm_unit_id),
        'status', app_private.pm_ejar_status(l.id),
        'events', (SELECT jsonb_agg(jsonb_build_object('at', e.at, 'from', e.from_state, 'to', e.to_state, 'details', e.details,
           'actor', app_private.pm_user_name(e.actor_id)) ORDER BY e.at) FROM public.app_pm_ejar_events e WHERE e.operation_id = o.id))
        ORDER BY o.updated_at DESC), '[]'::jsonb)
      FROM public.app_pm_ejar_operations o JOIN public.app_pm_leases l ON l.id = o.lease_id
      WHERE o.workspace_id = app_private.pm_ws() AND app_private.pm_lease_visible(l)),
    'can', jsonb_build_object('record', app_private.pm_holds('pm.ejar.record'), 'settings', app_private.pm_holds('pm.settings')));
END $$;

-- ---------------------------------------------------------------- the manual log in connected mode (A9)
-- 20261124110000's function. Only `start` changes: renew, amend and terminate are recorded by hand whatever ejar_mode
-- says (as before); in connected mode registering by hand is refused for a linked office (send the lease from Wassel)
-- and while a send of the lease is open, so a lease is never registered twice. Manual mode is exactly as before; the
-- lease row is locked so registering by hand cannot race a send's claim.
CREATE OR REPLACE FUNCTION public.app_pm_ejar_action(p_action text, p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); ws uuid := app_private.pm_ws(); actor uuid := app_private.pm_actor();
  o public.app_pm_ejar_operations; l public.app_pm_leases; key_ text := app_private.pm_text(p->>'request_key', 80); why text := app_private.pm_text(p->>'note', 1000); ext text;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;

  IF p_action = 'capability_set' THEN
    PERFORM app_private.pm_require('pm.settings');
    IF coalesce(p->>'status', '') NOT IN ('supported', 'unsupported', 'awaiting_confirmation') THEN RAISE EXCEPTION 'capability_status: Choose the status' USING ERRCODE = 'WS422'; END IF;
    -- A claim about Ejar names where it comes from.
    IF p->>'status' <> 'awaiting_confirmation' AND app_private.pm_text(p->>'source', 300) IS NULL THEN
      RAISE EXCEPTION 'capability_source: Say where this answer comes from (Ejar''s letter, documentation, a call)' USING ERRCODE = 'WS422';
    END IF;
    UPDATE public.app_pm_ejar_capabilities SET status = p->>'status', note = app_private.pm_text(p->>'note', 1000), source = app_private.pm_text(p->>'source', 300),
      updated_by = actor, updated_at = now() WHERE workspace_id = ws AND operation = p->>'operation';
    IF NOT FOUND THEN RAISE EXCEPTION 'capability_not_found: Unknown operation' USING ERRCODE = 'WS404'; END IF;
    PERFORM app_private.pm_log('settings', ws, 'ejar_capability_set', NULL, p);
    RETURN jsonb_build_object('ok', true);
  END IF;

  PERFORM app_private.pm_require('pm.ejar.record');
  IF p_action = 'start' THEN
    -- The log records what a person did on Ejar's site; it never sends anything itself.
    IF coalesce(p->>'mode', 'manual') <> 'manual' THEN
      RAISE EXCEPTION 'ejar_connector_unavailable: There is no Ejar connection yet; record the steps you take on Ejar''s site' USING ERRCODE = 'WS409';
    END IF;
    -- The lease row is locked, as a send's claim locks it, so registering by hand and a send never race.
    SELECT * INTO l FROM public.app_pm_leases WHERE id = app_private.lz_uuid(p->>'lease_id') AND workspace_id = ws FOR UPDATE;
    IF l.id IS NULL OR NOT app_private.pm_lease_visible(l) THEN RAISE EXCEPTION 'lease_not_found: This lease is not available' USING ERRCODE = 'WS404'; END IF;
    IF coalesce(p->>'operation', '') NOT IN ('register_contract', 'renew', 'amend', 'terminate') THEN RAISE EXCEPTION 'ejar_operation: Choose the Ejar step' USING ERRCODE = 'WS422'; END IF;
    IF p->>'operation' = 'register_contract' THEN
      -- Renewing, amending and terminating are not in Ejar's API (UAT v2.25), so they always stay here. Registering is.
      IF coalesce(app_private.pm_settings()->>'ejar_mode', 'manual') <> 'manual'
         AND EXISTS (SELECT 1 FROM public.app_pm_ejar_office x WHERE x.workspace_id = ws AND x.activation_status = 'approved' AND x.bo_uuid IS NOT NULL) THEN
        RAISE EXCEPTION 'ejar_register_by_send: This office is linked to Ejar: send the lease to Ejar from Wassel instead of recording it by hand' USING ERRCODE = 'WS409';
      END IF;
      IF coalesce(app_private.pm_settings()->>'ejar_mode', 'manual') <> 'manual'
         AND EXISTS (SELECT 1 FROM public.app_pm_ejar_journeys x WHERE x.lease_id = l.id AND x.status NOT IN ('cancelled', 'archived')) THEN
        RAISE EXCEPTION 'ejar_send_open: This lease is being sent to Ejar from Wassel; it cannot also be registered by hand' USING ERRCODE = 'WS409';
      END IF;
    END IF;
    IF key_ IS NULL OR char_length(key_) < 8 THEN RAISE EXCEPTION 'request_key: A request key is needed' USING ERRCODE = 'WS422'; END IF;
    SELECT * INTO o FROM public.app_pm_ejar_operations WHERE workspace_id = ws AND request_key = key_;
    IF o.id IS NOT NULL THEN RETURN jsonb_build_object('ok', true, 'id', o.id, 'duplicate', true); END IF;
    BEGIN
      INSERT INTO public.app_pm_ejar_operations(workspace_id, lease_id, operation, request_key, note, created_by, updated_by)
      VALUES (ws, l.id, p->>'operation', key_, why, actor, actor) RETURNING * INTO o;
    EXCEPTION WHEN unique_violation THEN
      RAISE EXCEPTION 'ejar_operation_open: This lease already has this Ejar step open or unknown; settle it first' USING ERRCODE = 'WS409';
    END;
    INSERT INTO public.app_pm_ejar_events(operation_id, actor_id, to_state, details) VALUES (o.id, actor, 'requested', jsonb_build_object('note', why));
    PERFORM app_private.pm_log('lease', l.id, 'ejar_requested', l.pm_unit_id, jsonb_build_object('operation', o.operation));
    RETURN jsonb_build_object('ok', true, 'id', o.id, 'duplicate', false);
  END IF;

  SELECT * INTO o FROM public.app_pm_ejar_operations WHERE id = app_private.lz_uuid(p->>'id') AND workspace_id = ws FOR UPDATE;
  IF o.id IS NULL THEN RAISE EXCEPTION 'ejar_operation_not_found: This Ejar step is not available' USING ERRCODE = 'WS404'; END IF;
  SELECT * INTO l FROM public.app_pm_leases WHERE id = o.lease_id;
  IF NOT app_private.pm_lease_visible(l) THEN RAISE EXCEPTION 'ejar_operation_not_found: This Ejar step is not available' USING ERRCODE = 'WS404'; END IF;

  IF p_action = 'submitted' THEN
    -- Sent on Ejar's site; the parties now confirm there.
    IF o.state <> 'requested' THEN RAISE EXCEPTION 'ejar_state: Only a requested step can be marked as submitted' USING ERRCODE = 'WS409'; END IF;
    PERFORM app_private.pm_ejar_move(o.id, 'awaiting_parties', jsonb_build_object('note', why));
    UPDATE public.app_pm_ejar_operations SET last_checked_at = now() WHERE id = o.id;
  ELSIF p_action = 'unknown' THEN
    -- Not sure it went through (the site timed out): nothing new until someone checks Ejar.
    IF o.state NOT IN ('requested', 'submitting', 'awaiting_parties') THEN RAISE EXCEPTION 'ejar_state: This step already has an outcome' USING ERRCODE = 'WS409'; END IF;
    IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write what happened' USING ERRCODE = 'WS422'; END IF;
    PERFORM app_private.pm_ejar_move(o.id, 'unknown', jsonb_build_object('note', why));
  ELSIF p_action = 'checked' THEN
    -- Looked at Ejar and nothing changed: the check is fresh again.
    IF o.state NOT IN ('awaiting_parties', 'unknown', 'submitting') THEN RAISE EXCEPTION 'ejar_state: Only an open step is checked' USING ERRCODE = 'WS409'; END IF;
    UPDATE public.app_pm_ejar_operations SET last_checked_at = now(), updated_at = now() WHERE id = o.id;
    INSERT INTO public.app_pm_ejar_events(operation_id, actor_id, from_state, to_state, details) VALUES (o.id, actor, o.state, o.state, jsonb_build_object('checked', true, 'note', why));
  ELSIF p_action = 'resolve' THEN
    -- What Ejar shows, recorded by the person who looked (PM13).
    IF o.state IN ('confirmed', 'refused', 'failed') THEN RAISE EXCEPTION 'ejar_state: This step already has an outcome' USING ERRCODE = 'WS409'; END IF;
    IF coalesce(p->>'outcome', '') NOT IN ('confirmed', 'refused', 'failed') THEN RAISE EXCEPTION 'ejar_outcome: Choose what Ejar shows' USING ERRCODE = 'WS422'; END IF;
    IF p->>'outcome' = 'confirmed' THEN
      ext := upper(btrim(coalesce(p->>'external_id', '')));
      IF ext !~ '^[0-9A-Z-]{5,30}$' THEN RAISE EXCEPTION 'ejar_number: Write the contract number as Ejar shows it' USING ERRCODE = 'WS422'; END IF;
      UPDATE public.app_pm_ejar_operations SET external_id = ext, last_checked_at = now() WHERE id = o.id;
      IF o.operation = 'register_contract' AND l.ejar_number IS DISTINCT FROM ext THEN
        IF EXISTS (SELECT 1 FROM public.app_pm_leases z WHERE z.workspace_id = ws AND upper(z.ejar_number) = ext AND z.id <> l.id) THEN
          RAISE EXCEPTION 'ejar_duplicate: Another lease has this Ejar number' USING ERRCODE = 'WS409';
        END IF;
        UPDATE public.app_pm_leases SET ejar_number = ext, ejar_source = 'typed', ejar_entered_by = actor, ejar_entered_at = now(), version = version + 1 WHERE id = l.id;
      END IF;
    ELSIF why IS NULL THEN
      RAISE EXCEPTION 'reason_required: Write what Ejar says' USING ERRCODE = 'WS422';
    END IF;
    PERFORM app_private.pm_ejar_move(o.id, p->>'outcome', jsonb_build_object('external_id', ext, 'note', why));
  ELSE
    RAISE EXCEPTION 'unknown_action: Unknown action' USING ERRCODE = 'WS422';
  END IF;
  RETURN jsonb_build_object('ok', true);
END $$;

REVOKE ALL ON FUNCTION app_private.pm_ejar_journey_state(public.app_pm_ejar_journeys), app_private.pm_ejar_journey_log(public.app_pm_ejar_journeys, text, jsonb)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_pm_ejar_journey_claim(jsonb), public.app_pm_ejar_journey_save(jsonb), public.app_pm_ejar_journey_pdf(jsonb),
  public.app_pm_ejar_journey_release(jsonb), public.app_pm_ejar_journey_cancel_claim(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_pm_ejar_journey_claim(jsonb), public.app_pm_ejar_journey_save(jsonb), public.app_pm_ejar_journey_pdf(jsonb),
  public.app_pm_ejar_journey_release(jsonb), public.app_pm_ejar_journey_cancel_claim(jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.app_pm_ejar_send_target(uuid), public.app_pm_ejar_journey(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_pm_ejar_send_target(uuid), public.app_pm_ejar_journey(uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION app_private.pm_ejar_readiness(public.app_pm_leases), app_private.file_pm_visible(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION app_private.pm_ejar_readiness(public.app_pm_leases) FROM authenticated;
GRANT EXECUTE ON FUNCTION app_private.file_pm_visible(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.app_pm_portal_files(), public.app_pm_ejar(), public.app_pm_ejar_action(text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_pm_portal_files(), public.app_pm_ejar(), public.app_pm_ejar_action(text, jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

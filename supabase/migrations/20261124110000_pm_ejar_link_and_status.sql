-- Ejar connector: the server's reads of the office link and of a registered contract's status,
-- and the manual log kept open for the steps Ejar's API does not have.
--
-- Additive and backward compatible. Nothing here calls Ejar; /api/ejar does, behind its switch
-- (config/ejar.json and APP_EJAR_ENABLED), and records what Ejar answered through the
-- service-role functions below. docs/ejar-connector.md.
--
-- * app_pm_ejar_link(): the office's CR or unified number, BO UUID and link state, for the
--   server only (service role). The browser never reads the BO UUID.
-- * app_pm_ejar_activation_target(): under the caller's access (pm.ejar.office), the office's details
--   without its BO UUID, and who is asking.
-- * app_pm_ejar_status_target(operation): under the caller's own access (pm.ejar.send and the
--   lease's visibility), the Ejar contract number of a registered contract to check.
-- * app_pm_ejar_status_reading(payload): service role only. Records Ejar's answer to
--   GetContractStatus (UAT-22) as an event on that step and marks it checked. It never changes
--   the step's outcome: what Ejar shows is shown beside what the person recorded.
-- * app_pm_ejar_action: `start` now accepts renew, amend and terminate whatever `ejar_mode`
--   says, because Ejar's API has none of them (plan item A9). Registering a contract keeps the
--   old rule.

BEGIN;

-- ---------------------------------------------------------------- the office link, for the server
CREATE FUNCTION public.app_pm_ejar_link() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT CASE WHEN o.workspace_id IS NULL THEN jsonb_build_object('activation_status', 'not_requested')
    ELSE jsonb_build_object('cr_number', o.cr_number, 'unified_number', o.unified_number, 'bo_uuid', o.bo_uuid,
      'activation_status', o.activation_status, 'version', o.version) END
    FROM (SELECT 1) one LEFT JOIN public.app_pm_ejar_office o ON o.workspace_id = app_private.pm_ws() $$;

-- ---------------------------------------------------------------- who asks to link the office
-- Under the caller's own access: the office's details (no BO UUID) and the person asking, so the
-- server can check what is missing and record who sent the request.
CREATE FUNCTION public.app_pm_ejar_activation_target() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE o public.app_pm_ejar_office;
BEGIN
  IF app_private.pm_actor() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  PERFORM app_private.pm_require('pm.ejar.office');
  SELECT * INTO o FROM public.app_pm_ejar_office WHERE workspace_id = app_private.pm_ws();
  IF o.workspace_id IS NULL THEN RAISE EXCEPTION 'ejar_office_missing: Save the office''s CR and licence first' USING ERRCODE = 'WS409'; END IF;
  RETURN app_private.pm_ejar_office_row(o) || jsonb_build_object('actor', app_private.pm_actor());
END $$;

-- ---------------------------------------------------------------- which contract to check
CREATE FUNCTION public.app_pm_ejar_status_target(p_operation uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE o public.app_pm_ejar_operations; l public.app_pm_leases;
BEGIN
  IF app_private.pm_actor() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  PERFORM app_private.pm_require('pm.ejar.send');
  SELECT * INTO o FROM public.app_pm_ejar_operations WHERE id = p_operation AND workspace_id = app_private.pm_ws();
  IF o.id IS NULL THEN RAISE EXCEPTION 'ejar_operation_not_found: This Ejar step is not available' USING ERRCODE = 'WS404'; END IF;
  SELECT * INTO l FROM public.app_pm_leases WHERE id = o.lease_id;
  IF NOT app_private.pm_lease_visible(l) THEN RAISE EXCEPTION 'ejar_operation_not_found: This Ejar step is not available' USING ERRCODE = 'WS404'; END IF;
  IF o.operation <> 'register_contract' OR o.state <> 'confirmed' OR o.external_id IS NULL THEN
    RAISE EXCEPTION 'ejar_status_not_registered: Only a contract registered on Ejar, with its number, can be checked' USING ERRCODE = 'WS409';
  END IF;
  RETURN jsonb_build_object('operation_id', o.id, 'contract_number', o.external_id, 'actor', app_private.pm_actor());
END $$;

-- ---------------------------------------------------------------- what Ejar answered
CREATE FUNCTION public.app_pm_ejar_status_reading(p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); o public.app_pm_ejar_operations; st text := app_private.pm_text(p->>'contract_status', 40);
BEGIN
  SELECT * INTO o FROM public.app_pm_ejar_operations WHERE id = app_private.lz_uuid(p->>'operation_id') AND workspace_id = app_private.pm_ws() FOR UPDATE;
  IF o.id IS NULL THEN RAISE EXCEPTION 'ejar_operation_not_found: This Ejar step is not available' USING ERRCODE = 'WS404'; END IF;
  IF o.operation <> 'register_contract' OR o.state <> 'confirmed' OR o.external_id IS NULL THEN
    RAISE EXCEPTION 'ejar_status_not_registered: Only a contract registered on Ejar, with its number, can be checked' USING ERRCODE = 'WS409';
  END IF;
  IF st IS NULL OR st !~ '^[a-z_-]{2,40}$' THEN RAISE EXCEPTION 'ejar_status_reading: Ejar''s answer had no status' USING ERRCODE = 'WS422'; END IF;
  UPDATE public.app_pm_ejar_operations SET last_checked_at = now(), updated_at = now() WHERE id = o.id;
  INSERT INTO public.app_pm_ejar_events(operation_id, actor_id, from_state, to_state, details)
  VALUES (o.id, app_private.lz_uuid(p->>'actor'), o.state, o.state, jsonb_build_object('checked', true, 'source', 'ejar',
    'ejar_status', st, 'status_date', app_private.pm_text(p->>'status_date', 40)));
  -- The server writes this, so the history names the person who asked, not the server.
  INSERT INTO public.app_pm_log(workspace_id, actor_id, source, entity, entity_id, pm_unit_id, action, details)
  VALUES (o.workspace_id, app_private.lz_uuid(p->>'actor'), 'system', 'lease', o.lease_id,
    (SELECT l.pm_unit_id FROM public.app_pm_leases l WHERE l.id = o.lease_id), 'ejar_status_read',
    jsonb_build_object('operation', o.operation, 'ejar_status', st));
  RETURN jsonb_build_object('ok', true, 'ejar_status', st, 'checked_at', now());
END $$;

-- ---------------------------------------------------------------- the manual log (A9)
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
    -- Renewing, amending and terminating are not in Ejar's API (UAT v2.25), so they are always
    -- recorded here by hand, whatever ejar_mode says. Registering keeps the old rule.
    IF coalesce(p->>'mode', 'manual') <> 'manual' THEN
      RAISE EXCEPTION 'ejar_connector_unavailable: There is no Ejar connection yet; record the steps you take on Ejar''s site' USING ERRCODE = 'WS409';
    END IF;
    IF coalesce(p->>'operation', '') NOT IN ('renew', 'amend', 'terminate') AND coalesce(app_private.pm_settings()->>'ejar_mode', 'manual') <> 'manual' THEN
      RAISE EXCEPTION 'ejar_connector_unavailable: There is no Ejar connection yet; record the steps you take on Ejar''s site' USING ERRCODE = 'WS409';
    END IF;
    SELECT * INTO l FROM public.app_pm_leases WHERE id = app_private.lz_uuid(p->>'lease_id') AND workspace_id = ws;
    IF l.id IS NULL OR NOT app_private.pm_lease_visible(l) THEN RAISE EXCEPTION 'lease_not_found: This lease is not available' USING ERRCODE = 'WS404'; END IF;
    IF coalesce(p->>'operation', '') NOT IN ('register_contract', 'renew', 'amend', 'terminate') THEN RAISE EXCEPTION 'ejar_operation: Choose the Ejar step' USING ERRCODE = 'WS422'; END IF;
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

REVOKE ALL ON FUNCTION public.app_pm_ejar_link(), public.app_pm_ejar_status_reading(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_pm_ejar_link(), public.app_pm_ejar_status_reading(jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.app_pm_ejar_status_target(uuid), public.app_pm_ejar_activation_target() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_pm_ejar_status_target(uuid), public.app_pm_ejar_activation_target() TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

-- Property management, stages 5 and 6 and the Today page (owner, 2026-11-02; docs/property-management.md).
--
-- Stage 5, the Ejar ledger. There is no Ejar connection: Ejar has not answered how a system
-- joins its integration programme (enquiry drafted 2026-11-02). Until it does, each Ejar
-- step a person takes on Ejar's own site is recorded here (mode 'manual'), and the
-- connector mode refuses. The rules the connector will keep are already in force:
-- * one operation per lease and kind at a time, keyed so a retry cannot submit twice;
-- * an outcome that is not known ("unknown", say after a timeout) blocks a new submission
--   until a person records what Ejar shows (PM13);
-- * every lease shows when its Ejar state was last checked, and a stale check is flagged (PM14);
-- * a capability matrix says, per operation, whether Ejar supports it: every row starts
--   "awaiting confirmation" and only a person with pm.settings changes it, citing a source.
--
-- Stage 6, the portals: owners, tenants and contractors who sign in see only what is
-- theirs (PM12). A portal needs three things: the person's sign-in linked to their record,
-- the portal role, and that portal switched on in Settings. All three portals start off.
-- Owner statements and tenant dues also need rent and owner money on. Linking a sign-in
-- refuses anyone with staff access elsewhere, and marks the outside person as removed from
-- the other workspaces, so no workspace's default role reaches them. Files are not shown in
-- the portals yet: file access does not follow role scopes today (plan, stage 6).
--
-- The Today page brings together what needs a person now, in the caller's scope.
-- Additive and backward compatible.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- stage 5: Ejar
CREATE TABLE public.app_pm_ejar_capabilities (
  workspace_id uuid NOT NULL REFERENCES public.app_workspaces(id),
  operation text NOT NULL CHECK (operation ~ '^[a-z_]{2,60}$'),
  label_ar text NOT NULL, label_en text NOT NULL,
  status text NOT NULL DEFAULT 'awaiting_confirmation' CHECK (status IN ('supported', 'unsupported', 'awaiting_confirmation')),
  note text CHECK (char_length(note) <= 1000),
  source text CHECK (char_length(source) <= 300),
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, operation));
INSERT INTO public.app_pm_ejar_capabilities(workspace_id, operation, label_ar, label_en)
SELECT w.id, v.op, v.ar, v.en FROM public.app_workspaces w, (VALUES
  ('import_records', 'استيراد العقود القائمة', 'Import existing contracts'),
  ('register_parties_units', 'تسجيل الأطراف والعقارات والوحدات', 'Register parties, properties and units'),
  ('create_contract', 'إنشاء العقد وتوثيقه', 'Create and document a contract'),
  ('renew_amend_terminate', 'التجديد والتعديل والإنهاء', 'Renew, amend and terminate'),
  ('payment_status', 'الدفعات وحالة السداد', 'Instalments and payment status'),
  ('documents', 'المستندات', 'Documents'),
  ('status_updates', 'تحديثات الحالة (إشعارات أو استعلام)', 'Status updates (callbacks or polling)'),
  ('limits', 'الحدود والقيود', 'Limits'),
  ('multiple_offices', 'عدة حسابات مكاتب', 'Several office accounts'),
  ('hosting_rules', 'شروط الاستضافة والبيانات', 'Hosting and data rules')
) v(op, ar, en) WHERE w.kind = 'property'
ON CONFLICT DO NOTHING;

CREATE TABLE public.app_pm_ejar_operations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.app_workspaces(id),
  lease_id uuid NOT NULL REFERENCES public.app_pm_leases(id),
  operation text NOT NULL CHECK (operation IN ('register_contract', 'renew', 'amend', 'terminate')),
  mode text NOT NULL DEFAULT 'manual' CHECK (mode IN ('manual', 'connector')),
  state text NOT NULL DEFAULT 'requested' CHECK (state IN ('requested', 'submitting', 'awaiting_parties', 'confirmed', 'refused', 'failed', 'unknown')),
  request_key text NOT NULL CHECK (char_length(request_key) BETWEEN 8 AND 80),
  external_id text CHECK (char_length(external_id) <= 60),
  attempts integer NOT NULL DEFAULT 0,
  last_checked_at timestamptz,
  note text CHECK (char_length(note) <= 1000),
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX app_pm_ejar_operations_key ON public.app_pm_ejar_operations(workspace_id, request_key);
-- One live operation per lease and kind: nothing new while one is open or unknown.
CREATE UNIQUE INDEX app_pm_ejar_operations_live ON public.app_pm_ejar_operations(lease_id, operation)
  WHERE state IN ('requested', 'submitting', 'awaiting_parties', 'unknown');

CREATE TABLE public.app_pm_ejar_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  operation_id uuid NOT NULL REFERENCES public.app_pm_ejar_operations(id),
  at timestamptz NOT NULL DEFAULT now(),
  actor_id uuid,
  from_state text,
  to_state text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}');
CREATE INDEX app_pm_ejar_events_op ON public.app_pm_ejar_events(operation_id, at);
CREATE TRIGGER app_pm_ejar_events_immutable BEFORE UPDATE OR DELETE ON public.app_pm_ejar_events FOR EACH ROW EXECUTE FUNCTION app_private.pm_log_immutable();

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['app_pm_ejar_capabilities', 'app_pm_ejar_operations', 'app_pm_ejar_events'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
  END LOOP;
  REVOKE ALL ON SEQUENCE public.app_pm_ejar_events_id_seq FROM PUBLIC, anon, authenticated;
END $$;

-- A lease's Ejar state as the screens show it: the latest operation, when it was last
-- checked, and whether that check is too old to rely on (PM14).
CREATE FUNCTION app_private.pm_ejar_status(p_lease uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT CASE WHEN o.id IS NULL THEN jsonb_build_object('state', 'none', 'stale', false) ELSE jsonb_build_object('operation_id', o.id, 'operation', o.operation,
    'state', o.state, 'mode', o.mode, 'external_id', o.external_id, 'last_checked_at', o.last_checked_at,
    'stale', o.state IN ('submitting', 'awaiting_parties', 'unknown')
      AND coalesce(o.last_checked_at, o.updated_at) < now() - make_interval(hours => coalesce((app_private.pm_settings()->>'ejar_stale_hours')::integer, 24))) END
    FROM (SELECT 1) one LEFT JOIN LATERAL (SELECT * FROM public.app_pm_ejar_operations x WHERE x.lease_id = p_lease ORDER BY x.created_at DESC LIMIT 1) o ON true $$;

CREATE FUNCTION public.app_pm_ejar() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.pm_require('pm.leasing.view');
  RETURN jsonb_build_object('mode', app_private.pm_settings()->>'ejar_mode',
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

CREATE FUNCTION app_private.pm_ejar_move(p_op uuid, p_to text, p_details jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE o public.app_pm_ejar_operations;
BEGIN
  SELECT * INTO o FROM public.app_pm_ejar_operations WHERE id = p_op FOR UPDATE;
  UPDATE public.app_pm_ejar_operations SET state = p_to, updated_by = app_private.pm_actor(), updated_at = now(),
    attempts = attempts + CASE WHEN p_to = 'submitting' THEN 1 ELSE 0 END WHERE id = o.id;
  INSERT INTO public.app_pm_ejar_events(operation_id, actor_id, from_state, to_state, details) VALUES (o.id, app_private.pm_actor(), o.state, p_to, coalesce(p_details, '{}'));
  PERFORM app_private.pm_log('lease', o.lease_id, 'ejar_' || p_to, (SELECT l.pm_unit_id FROM public.app_pm_leases l WHERE l.id = o.lease_id),
    jsonb_build_object('operation', o.operation, 'from', o.state) || coalesce(p_details, '{}'));
END $$;

CREATE FUNCTION public.app_pm_ejar_action(p_action text, p_payload jsonb DEFAULT '{}') RETURNS jsonb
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
    IF coalesce(p->>'mode', 'manual') <> 'manual' OR coalesce(app_private.pm_settings()->>'ejar_mode', 'manual') <> 'manual' THEN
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

-- ---------------------------------------------------------------- stage 6: portals
-- The record of the person signed in, for the portals. NULL for staff and strangers.
CREATE FUNCTION app_private.pm_portal_party() RETURNS public.app_pm_parties
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT p.* FROM public.app_pm_parties p WHERE p.user_id = app_private.pm_actor() AND p.user_id IS NOT NULL AND p.status = 'active' LIMIT 1 $$;

-- A portal is open to the caller only with their record, its role and its switch.
CREATE FUNCTION app_private.pm_portal_open(p_audience text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT (app_private.pm_portal_party()).id IS NOT NULL
     AND app_private.can('property', 'pm.portal.' || p_audience) <> 'none'
     AND coalesce((app_private.pm_settings()->'portals'->>p_audience)::boolean, false) $$;

-- Gives an outside person (an owner, a tenant, a contractor) a portal sign-in. Refuses
-- anyone who works in the company: a staff member never becomes a portal account.
CREATE FUNCTION public.app_pm_portal_link(p_party uuid, p_user uuid, p_audiences text[]) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ws uuid := app_private.pm_ws(); x public.app_pm_parties; member uuid; aud text; role_ uuid; w record;
BEGIN
  PERFORM app_private.pm_require('pm.parties.manage');
  PERFORM app_private.pm_require('workspace.members.manage');
  SELECT * INTO x FROM public.app_pm_parties WHERE id = p_party AND workspace_id = ws AND status = 'active' FOR UPDATE;
  IF x.id IS NULL THEN RAISE EXCEPTION 'party_not_found: This person is not available' USING ERRCODE = 'WS404'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_user AND u.is_active) THEN RAISE EXCEPTION 'user_not_found: Invite the person first' USING ERRCODE = 'WS404'; END IF;
  IF p_audiences IS NULL OR cardinality(p_audiences) = 0 OR EXISTS (SELECT 1 FROM unnest(p_audiences) a WHERE a NOT IN ('owner', 'tenant', 'contractor')) THEN
    RAISE EXCEPTION 'portal_audience: Choose owner, tenant or contractor' USING ERRCODE = 'WS422';
  END IF;
  IF EXISTS (SELECT 1 FROM public.app_system_owners o WHERE o.user_id = p_user)
     OR EXISTS (SELECT 1 FROM public.app_workspace_members m JOIN public.app_workspace_member_roles mr ON mr.member_id = m.id
       JOIN public.app_workspace_roles r ON r.id = mr.role_id
       WHERE m.user_id = p_user AND m.status = 'active' AND (m.workspace_id <> ws OR r.key NOT LIKE '%\_portal')) THEN
    RAISE EXCEPTION 'portal_staff: This sign-in belongs to someone who works in the company' USING ERRCODE = 'WS409';
  END IF;
  IF EXISTS (SELECT 1 FROM public.app_pm_parties o WHERE o.user_id = p_user AND o.id <> x.id) THEN RAISE EXCEPTION 'portal_linked: This sign-in is linked to another person' USING ERRCODE = 'WS409'; END IF;
  UPDATE public.app_pm_parties SET user_id = p_user, version = version + 1, updated_by = app_private.pm_actor(), updated_at = now() WHERE id = x.id;
  -- Here: member with the portal roles chosen. Everywhere else: removed, so no default role applies.
  INSERT INTO public.app_workspace_members(workspace_id, user_id, status) VALUES (ws, p_user, 'active')
  ON CONFLICT (workspace_id, user_id) DO UPDATE SET status = 'active', updated_at = now() RETURNING id INTO member;
  DELETE FROM public.app_workspace_member_roles WHERE member_id = member;
  FOREACH aud IN ARRAY p_audiences LOOP
    SELECT id INTO role_ FROM public.app_workspace_roles WHERE workspace_id = ws AND key = aud || '_portal';
    INSERT INTO public.app_workspace_member_roles(member_id, role_id) VALUES (member, role_) ON CONFLICT DO NOTHING;
  END LOOP;
  FOR w IN SELECT id FROM public.app_workspaces WHERE id <> ws LOOP
    INSERT INTO public.app_workspace_members(workspace_id, user_id, status) VALUES (w.id, p_user, 'removed')
    ON CONFLICT (workspace_id, user_id) DO UPDATE SET status = 'removed', updated_at = now();
  END LOOP;
  INSERT INTO public.app_access_audit(actor_user_id, workspace_id, action, payload)
  VALUES (app_private.pm_actor(), ws, 'property_portal_link', jsonb_build_object('party_id', x.id, 'user_id', p_user, 'audiences', to_jsonb(p_audiences)));
  PERFORM app_private.pm_log('party', x.id, 'portal_linked', NULL, jsonb_build_object('user_id', p_user, 'audiences', to_jsonb(p_audiences)));
  RETURN jsonb_build_object('ok', true);
END $$;

CREATE FUNCTION public.app_pm_portal_unlink(p_party uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ws uuid := app_private.pm_ws(); x public.app_pm_parties;
BEGIN
  PERFORM app_private.pm_require('pm.parties.manage');
  PERFORM app_private.pm_require('workspace.members.manage');
  SELECT * INTO x FROM public.app_pm_parties WHERE id = p_party AND workspace_id = ws FOR UPDATE;
  IF x.id IS NULL OR x.user_id IS NULL THEN RAISE EXCEPTION 'portal_not_linked: This person has no portal sign-in' USING ERRCODE = 'WS409'; END IF;
  IF app_private.pm_text(p_reason, 500) IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
  DELETE FROM public.app_workspace_member_roles WHERE member_id IN (SELECT m.id FROM public.app_workspace_members m WHERE m.workspace_id = ws AND m.user_id = x.user_id);
  UPDATE public.app_workspace_members SET status = 'removed', updated_at = now() WHERE workspace_id = ws AND user_id = x.user_id;
  UPDATE public.app_pm_parties SET user_id = NULL, version = version + 1, updated_by = app_private.pm_actor(), updated_at = now() WHERE id = x.id;
  INSERT INTO public.app_access_audit(actor_user_id, workspace_id, action, payload)
  VALUES (app_private.pm_actor(), ws, 'property_portal_unlink', jsonb_build_object('party_id', x.id, 'user_id', x.user_id, 'reason', p_reason));
  PERFORM app_private.pm_log('party', x.id, 'portal_unlinked', NULL, jsonb_build_object('user_id', x.user_id), p_reason, 'app');
  RETURN jsonb_build_object('ok', true);
END $$;

-- Everything the caller may see in their portals, and nothing else (PM12).
CREATE FUNCTION public.app_pm_portal() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me public.app_pm_parties := app_private.pm_portal_party(); rent boolean := coalesce((app_private.pm_settings()->>'rent_enabled')::boolean, false);
  out jsonb; owned uuid[]; leases uuid[];
BEGIN
  IF app_private.pm_actor() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF me.id IS NULL OR NOT (app_private.pm_portal_open('owner') OR app_private.pm_portal_open('tenant') OR app_private.pm_portal_open('contractor')) THEN
    RAISE EXCEPTION 'portal_closed: There is no portal for this sign-in' USING ERRCODE = 'WS403';
  END IF;
  out := jsonb_build_object('me', jsonb_build_object('name', app_private.pm_party_name(me)), 'company',
    (SELECT to_jsonb(cp) - 'id' - 'version' - 'updated_by' - 'updated_at' - 'stamp_path' FROM public.app_company_profile cp LIMIT 1));
  IF app_private.pm_portal_open('owner') THEN
    SELECT coalesce(array_agg(DISTINCT o.pm_unit_id), '{}') INTO owned FROM public.app_pm_ownership o
     WHERE o.party_id = me.id AND o.effective_from <= app_private.pm_today() AND (o.effective_to IS NULL OR o.effective_to >= app_private.pm_today());
    out := out || jsonb_build_object('owner', jsonb_build_object(
      'units', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'label', app_private.pm_unit_facts(u)->>'label', 'occupancy', u.occupancy,
          'lease_state', u.lease_state, 'readiness', u.readiness, 'marketing', u.marketing,
          'share', (SELECT o.share FROM public.app_pm_ownership o WHERE o.party_id = me.id AND o.pm_unit_id = u.id AND (o.effective_to IS NULL OR o.effective_to >= app_private.pm_today()) LIMIT 1),
          'lease', (SELECT jsonb_build_object('number', l.number, 'status', l.status, 'starts_on', l.starts_on, 'ends_on', l.ends_on,
              'annual_rent', (SELECT v.annual_rent FROM public.app_pm_lease_versions v WHERE v.id = l.current_version_id),
              'tenant', (SELECT app_private.pm_party_name(t) FROM public.app_pm_parties t WHERE t.id = app_private.pm_tenant_of(l.id)))
            FROM public.app_pm_leases l WHERE l.pm_unit_id = u.id AND l.status IN ('approved', 'active') ORDER BY l.starts_on DESC LIMIT 1))
          ORDER BY app_private.pm_unit_facts(u)->>'label'), '[]'::jsonb) FROM public.app_pm_units u WHERE u.id = ANY(owned)),
      'requests', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'unit', (SELECT app_private.pm_unit_facts(u)->>'label' FROM public.app_pm_units u WHERE u.id = r.pm_unit_id),
          'title', r.title, 'status', r.status, 'urgency', r.urgency, 'created_at', r.created_at,
          'quote', (SELECT jsonb_build_object('version_no', q.version_no, 'amount', q.amount, 'scope', q.scope, 'status', q.status,
              'needs_owner', q.status = 'submitted' AND q.amount > app_private.pm_request_limit(r)) FROM public.app_pm_quotes q WHERE q.request_id = r.id AND q.status IN ('submitted', 'approved')))
          ORDER BY r.created_at DESC), '[]'::jsonb) FROM public.app_pm_requests r WHERE r.pm_unit_id = ANY(owned) AND r.status <> 'cancelled'),
      'statement', CASE WHEN rent THEN app_private.pm_owner_statement_build(me.id, date_trunc('year', app_private.pm_today()::timestamp)::date, app_private.pm_today()) END,
      'statements', CASE WHEN rent THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'from', s.period_from, 'to', s.period_to, 'version_no', s.version_no,
          'issued_at', s.issued_at, 'closing', s.snapshot->'closing') ORDER BY s.issued_at DESC), '[]'::jsonb) FROM public.app_pm_statements s WHERE s.owner_party_id = me.id) END));
  END IF;
  IF app_private.pm_portal_open('tenant') THEN
    SELECT coalesce(array_agg(DISTINCT lp.lease_id), '{}') INTO leases FROM public.app_pm_lease_parties lp JOIN public.app_pm_leases l ON l.id = lp.lease_id
     WHERE lp.party_id = me.id AND lp.role = 'tenant' AND l.status IN ('approved', 'active', 'ended', 'terminated');
    out := out || jsonb_build_object('tenant', jsonb_build_object(
      'leases', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'number', l.number, 'status', l.status, 'starts_on', l.starts_on, 'ends_on', l.ends_on,
          'pm_unit_id', l.pm_unit_id, 'unit', (SELECT app_private.pm_unit_facts(u)->>'label' FROM public.app_pm_units u WHERE u.id = l.pm_unit_id),
          'terms', (SELECT jsonb_build_object('annual_rent', v.annual_rent, 'payment_cycle', v.payment_cycle, 'deposit', v.deposit) FROM public.app_pm_lease_versions v WHERE v.id = l.current_version_id),
          'ejar_number', l.ejar_number,
          'balance', CASE WHEN rent THEN app_private.pm_lease_balance(l.id) END,
          'dues', CASE WHEN rent THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('kind', d.kind, 'due_on', d.due_on, 'amount', d.amount, 'left', d.amount - d.allocated)
             ORDER BY d.due_on), '[]'::jsonb) FROM public.app_pm_dues d WHERE d.lease_id = l.id AND d.cancelled_at IS NULL AND d.allocated < d.amount) END)
          ORDER BY l.starts_on DESC), '[]'::jsonb) FROM public.app_pm_leases l WHERE l.id = ANY(leases)),
      'requests', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'title', r.title, 'status', r.status, 'urgency', r.urgency, 'created_at', r.created_at,
          'scheduled_for', r.scheduled_for) ORDER BY r.created_at DESC), '[]'::jsonb) FROM public.app_pm_requests r
        WHERE r.reported_by_party_id = me.id OR r.lease_id = ANY(leases))));
  END IF;
  IF app_private.pm_portal_open('contractor') THEN
    out := out || jsonb_build_object('contractor', jsonb_build_object(
      'requests', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'title', r.title, 'description', r.description, 'status', r.status, 'urgency', r.urgency,
          'category', r.category, 'scheduled_for', r.scheduled_for,
          'place', coalesce((SELECT app_private.pm_unit_facts(u)->>'label' FROM public.app_pm_units u WHERE u.id = r.pm_unit_id),
             (SELECT coalesce(nullif(b.name_ar, ''), b.name_en) FROM public.app_pm_buildings b WHERE b.id = r.building_id)),
          'address', (SELECT b.address FROM public.app_pm_buildings b WHERE b.id = coalesce(r.building_id, (SELECT u.building_id FROM public.app_pm_units u WHERE u.id = r.pm_unit_id))),
          'quote', (SELECT jsonb_build_object('version_no', q.version_no, 'amount', q.amount, 'status', q.status) FROM public.app_pm_quotes q
             WHERE q.request_id = r.id AND q.status IN ('submitted', 'approved') AND q.contractor_party_id = me.id))
          ORDER BY r.created_at DESC), '[]'::jsonb)
        FROM public.app_pm_requests r WHERE r.contractor_party_id = me.id AND r.status NOT IN ('closed', 'cancelled'))));
  END IF;
  RETURN out;
END $$;

CREATE FUNCTION public.app_pm_portal_action(p_action text, p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); me public.app_pm_parties := app_private.pm_portal_party(); r public.app_pm_requests; qt public.app_pm_quotes;
  l public.app_pm_leases; n integer; amt numeric; why text := app_private.pm_text(p->>'reason', 500);
BEGIN
  IF app_private.pm_actor() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;

  IF p_action = 'report_repair' THEN
    -- A tenant reports a repair in the unit they rent.
    IF NOT app_private.pm_portal_open('tenant') THEN RAISE EXCEPTION 'portal_closed: There is no tenant portal for this sign-in' USING ERRCODE = 'WS403'; END IF;
    SELECT l2.* INTO l FROM public.app_pm_leases l2 JOIN public.app_pm_lease_parties lp ON lp.lease_id = l2.id AND lp.party_id = me.id AND lp.role = 'tenant'
     WHERE l2.id = app_private.lz_uuid(p->>'lease_id') AND l2.status = 'active';
    IF l.id IS NULL THEN RAISE EXCEPTION 'lease_not_found: This lease is not available' USING ERRCODE = 'WS404'; END IF;
    IF coalesce(p->>'urgency', 'normal') NOT IN ('emergency', 'high', 'normal') THEN RAISE EXCEPTION 'request_fields: Choose how urgent it is' USING ERRCODE = 'WS422'; END IF;
    r := app_private.pm_request_create(jsonb_build_object('pm_unit_id', l.pm_unit_id, 'title', p->>'title', 'description', p->>'description',
      'category', coalesce(p->>'category', 'other'), 'urgency', coalesce(p->>'urgency', 'normal')), 'portal', me.id);
    RETURN jsonb_build_object('ok', true, 'id', r.id);
  END IF;

  SELECT * INTO r FROM public.app_pm_requests WHERE id = app_private.lz_uuid(p->>'request_id') FOR UPDATE;

  IF p_action IN ('approve_quote', 'reject_quote') THEN
    -- An owner decides a quote above the office's limit, on a unit they own today.
    IF NOT app_private.pm_portal_open('owner') THEN RAISE EXCEPTION 'portal_closed: There is no owner portal for this sign-in' USING ERRCODE = 'WS403'; END IF;
    IF r.id IS NULL OR r.pm_unit_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.app_pm_ownership o WHERE o.party_id = me.id AND o.pm_unit_id = r.pm_unit_id
        AND o.effective_from <= app_private.pm_today() AND (o.effective_to IS NULL OR o.effective_to >= app_private.pm_today())) THEN
      RAISE EXCEPTION 'request_not_found: This request is not available' USING ERRCODE = 'WS404';
    END IF;
    SELECT * INTO qt FROM public.app_pm_quotes WHERE request_id = r.id AND status = 'submitted' FOR UPDATE;
    IF qt.id IS NULL OR qt.version_no::text <> coalesce(p->>'version_no', '') THEN
      RAISE EXCEPTION 'quote_state: The quote changed; look at the latest one' USING ERRCODE = 'WS409';
    END IF;
    IF p_action = 'reject_quote' THEN
      IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
      UPDATE public.app_pm_quotes SET status = 'rejected', approved_by = app_private.pm_actor(), approved_by_party_id = me.id, approved_at = now(), decision_reason = why WHERE id = qt.id;
      UPDATE public.app_pm_requests SET status = 'quoting', version = version + 1 WHERE id = r.id;
      PERFORM app_private.pm_log('request', r.id, 'quote_rejected_by_owner', r.pm_unit_id, jsonb_build_object('version_no', qt.version_no), why, 'portal');
    ELSE
      UPDATE public.app_pm_quotes SET status = 'approved', approval_route = 'owner', office_limit = app_private.pm_request_limit(r), approved_by = app_private.pm_actor(),
        approved_by_party_id = me.id, approval_evidence = 'Approved in the owner portal', approved_at = now() WHERE id = qt.id;
      UPDATE public.app_pm_requests SET status = 'approved', version = version + 1 WHERE id = r.id;
      PERFORM app_private.pm_log('request', r.id, 'quote_approved', r.pm_unit_id, jsonb_build_object('version_no', qt.version_no, 'amount', qt.amount, 'route', 'owner', 'owner', me.id), NULL, 'portal');
    END IF;
    RETURN jsonb_build_object('ok', true);

  ELSIF p_action = 'submit_quote' THEN
    -- A contractor prices work assigned to them; a new price is a new version.
    IF NOT app_private.pm_portal_open('contractor') THEN RAISE EXCEPTION 'portal_closed: There is no contractor portal for this sign-in' USING ERRCODE = 'WS403'; END IF;
    IF r.id IS NULL OR r.contractor_party_id IS DISTINCT FROM me.id OR r.status IN ('completed', 'closed', 'cancelled') THEN
      RAISE EXCEPTION 'request_not_found: This request is not available' USING ERRCODE = 'WS404';
    END IF;
    amt := app_private.pm_money(p->>'amount');
    IF amt IS NULL OR app_private.pm_text(p->>'scope', 2000) IS NULL THEN RAISE EXCEPTION 'quote_fields: Write the amount and what the work covers' USING ERRCODE = 'WS422'; END IF;
    UPDATE public.app_pm_quotes SET status = 'superseded' WHERE request_id = r.id AND status IN ('submitted', 'approved');
    SELECT coalesce(max(version_no), 0) + 1 INTO n FROM public.app_pm_quotes WHERE request_id = r.id;
    INSERT INTO public.app_pm_quotes(request_id, version_no, contractor_party_id, amount, scope, created_by) VALUES (r.id, n, me.id, amt, app_private.pm_text(p->>'scope', 2000), app_private.pm_actor());
    UPDATE public.app_pm_requests SET status = 'awaiting_approval', version = version + 1 WHERE id = r.id;
    PERFORM app_private.pm_log('request', r.id, 'quote_added', r.pm_unit_id, jsonb_build_object('version_no', n, 'amount', amt, 'by', 'contractor'), NULL, 'portal');
    RETURN jsonb_build_object('ok', true, 'version_no', n);
  END IF;
  RAISE EXCEPTION 'unknown_action: Unknown action' USING ERRCODE = 'WS422';
END $$;

-- ---------------------------------------------------------------- Today
CREATE FUNCTION public.app_pm_today() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE s jsonb := app_private.pm_settings(); ws uuid := app_private.pm_ws(); t date := app_private.pm_today(); rent boolean := coalesce((s->>'rent_enabled')::boolean, false);
  out jsonb;
BEGIN
  PERFORM app_private.pm_require('pm.today.view');
  out := jsonb_build_object('as_of', now(), 'rent_enabled', rent,
    'leases_ending', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'number', l.number, 'ends_on', l.ends_on,
        'unit', (SELECT app_private.pm_unit_facts(u)->>'label' FROM public.app_pm_units u WHERE u.id = l.pm_unit_id)) ORDER BY l.ends_on), '[]'::jsonb)
      FROM public.app_pm_leases l WHERE l.workspace_id = ws AND l.status = 'active' AND l.ends_on <= t + coalesce((s->>'lease_notice_days')::integer, 60)
        AND app_private.pm_sees('pm.today.view', l.created_by, l.pm_unit_id)),
    'move_outs_open', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'number', l.number, 'ended_on', l.ended_on, 'moved_out', l.moved_out_at IS NOT NULL,
        'unit', (SELECT app_private.pm_unit_facts(u)->>'label' FROM public.app_pm_units u WHERE u.id = l.pm_unit_id)) ORDER BY l.ended_on), '[]'::jsonb)
      FROM public.app_pm_leases l WHERE l.workspace_id = ws AND l.status IN ('ended', 'terminated') AND l.moved_in_at IS NOT NULL
        AND (l.moved_out_at IS NULL OR NOT EXISTS (SELECT 1 FROM public.app_pm_inspections i WHERE i.lease_id = l.id AND i.kind = 'move_out' AND i.status = 'completed'))
        AND app_private.pm_sees('pm.today.view', l.created_by, l.pm_unit_id)),
    'ejar', (SELECT coalesce(jsonb_agg(jsonb_build_object('lease_id', l.id, 'number', l.number, 'status', app_private.pm_ejar_status(l.id), 'missing_number', l.ejar_number IS NULL)
        ORDER BY l.number), '[]'::jsonb)
      FROM public.app_pm_leases l WHERE l.workspace_id = ws AND l.status IN ('approved', 'active')
        AND (l.ejar_number IS NULL OR app_private.pm_ejar_status(l.id)->>'state' = 'unknown' OR (app_private.pm_ejar_status(l.id)->>'stale')::boolean)
        AND app_private.pm_sees('pm.today.view', l.created_by, l.pm_unit_id)),
    'agreements_ending', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'number', a.number, 'ends_on', a.ends_on) ORDER BY a.ends_on), '[]'::jsonb)
      FROM public.app_pm_agreements a WHERE a.workspace_id = ws AND a.status = 'active' AND a.ends_on IS NOT NULL
        AND a.ends_on <= t + coalesce((s->>'agreement_notice_days')::integer, 60) AND app_private.pm_agreement_visible(a.id)),
    'units_unassigned', (SELECT count(*) FROM public.app_pm_units u WHERE u.workspace_id = ws AND u.status = 'active' AND app_private.pm_unit_manager(u.id) IS NULL
        AND app_private.pm_scope('pm.today.view') = 'all'),
    'enquiries_due', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'name', e.name, 'status', e.status, 'next_step_at', e.next_step_at) ORDER BY e.next_step_at), '[]'::jsonb)
      FROM public.app_pm_enquiries e WHERE e.workspace_id = ws AND e.status NOT IN ('won', 'lost') AND e.next_step_at <= now()
        AND app_private.pm_sees('pm.today.view', e.assigned_to, e.pm_unit_id)),
    'viewings_today', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'at', v.at, 'unit', (SELECT app_private.pm_unit_facts(u)->>'label' FROM public.app_pm_units u WHERE u.id = v.pm_unit_id))
        ORDER BY v.at), '[]'::jsonb)
      FROM public.app_pm_viewings v JOIN public.app_pm_enquiries e ON e.id = v.enquiry_id WHERE v.workspace_id = ws AND v.status = 'booked'
        AND (v.at AT TIME ZONE 'Asia/Riyadh')::date = t AND app_private.pm_sees('pm.today.view', e.assigned_to, v.pm_unit_id)),
    'repairs', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'title', r.title, 'status', r.status, 'urgency', r.urgency, 'assigned', r.assigned_to IS NOT NULL,
        'unit', (SELECT app_private.pm_unit_facts(u)->>'label' FROM public.app_pm_units u WHERE u.id = r.pm_unit_id))
        ORDER BY CASE r.urgency WHEN 'emergency' THEN 0 WHEN 'high' THEN 1 ELSE 2 END, r.created_at), '[]'::jsonb)
      FROM public.app_pm_requests r WHERE r.workspace_id = ws AND r.status NOT IN ('completed', 'closed', 'cancelled')
        AND (r.urgency IN ('emergency', 'high') OR r.status = 'awaiting_approval' OR r.assigned_to IS NULL)
        AND app_private.pm_sees('pm.today.view', coalesce(r.assigned_to, r.created_by), r.pm_unit_id)));
  IF rent AND app_private.pm_holds('pm.rent.view') THEN
    out := out || jsonb_build_object(
      'receipts_to_verify', (SELECT count(*) FROM public.app_pm_receipts r JOIN public.app_pm_leases l ON l.id = r.lease_id
        WHERE r.workspace_id = ws AND r.status = 'pending' AND app_private.pm_sees('pm.today.view', l.created_by, l.pm_unit_id)),
      'promises_due', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'lease_id', x.lease_id, 'amount', x.amount, 'promised_on', x.promised_on) ORDER BY x.promised_on), '[]'::jsonb)
        FROM public.app_pm_promises x JOIN public.app_pm_leases l ON l.id = x.lease_id WHERE x.workspace_id = ws AND x.status = 'open' AND x.promised_on <= t
          AND app_private.pm_sees('pm.today.view', l.created_by, l.pm_unit_id)),
      'disputes_open', (SELECT count(*) FROM public.app_pm_disputes x WHERE x.workspace_id = ws AND x.status = 'open'),
      'arrears', (SELECT count(*) FROM public.app_pm_leases l WHERE l.workspace_id = ws AND l.status IN ('active', 'ended', 'terminated')
        AND (app_private.pm_lease_balance(l.id)->>'overdue')::numeric > 0 AND app_private.pm_sees('pm.today.view', l.created_by, l.pm_unit_id)));
  END IF;
  IF rent AND app_private.pm_holds('pm.finance.view') THEN
    out := out || jsonb_build_object(
      'bills_to_post', (SELECT count(*) FROM public.app_pm_bills b WHERE b.workspace_id = ws AND b.status = 'draft'),
      'bills_to_pay', (SELECT count(*) FROM public.app_pm_bills b WHERE b.workspace_id = ws AND b.status = 'posted'),
      'settlements_to_approve', (SELECT count(*) FROM public.app_pm_settlements x WHERE x.workspace_id = ws AND x.status = 'proposed'),
      'openings_to_sign', (SELECT count(*) FROM public.app_pm_openings x WHERE x.workspace_id = ws AND x.status = 'draft'),
      'deposits_open', (SELECT count(*) FROM public.app_pm_deposit_settlements x WHERE x.workspace_id = ws AND x.status IN ('proposed', 'approved', 'disputed')));
  END IF;
  RETURN out;
END $$;

REVOKE ALL ON FUNCTION app_private.pm_ejar_status(uuid), app_private.pm_ejar_move(uuid, text, jsonb), app_private.pm_portal_party(),
  app_private.pm_portal_open(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_pm_ejar(), public.app_pm_ejar_action(text, jsonb), public.app_pm_portal_link(uuid, uuid, text[]),
  public.app_pm_portal_unlink(uuid, text), public.app_pm_portal(), public.app_pm_portal_action(text, jsonb), public.app_pm_today() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_pm_ejar(), public.app_pm_ejar_action(text, jsonb), public.app_pm_portal_link(uuid, uuid, text[]),
  public.app_pm_portal_unlink(uuid, text), public.app_pm_portal(), public.app_pm_portal_action(text, jsonb), public.app_pm_today() TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

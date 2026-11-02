-- People decide broker entitlements (owner, 2026-11-02; build plan wave 5; Nuzul audit B02 and C02;
-- docs/sales/brokers-and-collections.md).
--
-- 1. Registration requests. A broker's request from the portal, or a conflict a person files,
--    becomes a registration only when someone holding brokers.registrations.review approves it.
--    The reviewer sees, as of that moment: whether the client was already known before the
--    request, other brokers' live registrations for the client, and whether the phone matches.
--    Any of those needs a written reason, and a conflict under the one-broker rule needs an
--    explicit choice to replace the earlier registration. What the reviewer saw is kept.
-- 2. The commission basis. A commission is still created by the confirmed reservation, but it
--    cannot be approved until someone holding commissions.review has reviewed its basis: the
--    registration and its dates, the deal value and the percent and where it came from. A
--    correction keeps the original values and needs a reason. Approving and paying stay separate
--    permissions, and who did each is recorded.
-- 3. A paid commission whose deal is cancelled stays paid (money paid is a fact) and now waits
--    for a decision by someone holding commissions.recovery: recover it from the broker, or keep
--    it paid, with a note. Nothing about the review, approval or payment is cleared.
--
-- Additive except one rule: app_commission_action('approve') now refuses a commission whose
-- basis has not been reviewed. app_private.commission_close, app_commission_action and
-- app_commission_list are replaced from their 20261102200000 bodies with only these changes.

BEGIN;
SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------- permissions
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('brokers.registrations.review', 'sales', false, false, 'Review broker registration requests and conflicts', 'مراجعة طلبات تسجيل الوسطاء وتعارضاتها', 53),
  ('commissions.review', 'sales', false, false, 'Review a commission''s basis before it is approved', 'مراجعة أساس العمولة قبل اعتمادها', 56),
  ('commissions.recovery', 'sales', false, false, 'Decide on a paid commission whose deal was cancelled', 'البتّ في عمولة مصروفة أُلغيت صفقتها', 58)
ON CONFLICT (key) DO NOTHING;

-- New: for the roles that set the broker rules (requests) and that approve commissions (basis and
-- recovery); the Sales Manager by default. Roles change it in settings.
WITH follows(held, added) AS (VALUES
  ('brokers.settings', 'brokers.registrations.review'),
  ('commissions.approve', 'commissions.review'),
  ('commissions.approve', 'commissions.recovery'))
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT DISTINCT rp.role_id, f.added, 'all'
  FROM public.app_workspace_role_permissions rp
  JOIN public.app_workspace_roles r ON r.id = rp.role_id
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'sales'
  JOIN follows f ON f.held = rp.permission_key
ON CONFLICT (role_id, permission_key) DO NOTHING;

-- ---------------------------------------------------------------- columns
ALTER TABLE public.app_broker_registrations
  ADD COLUMN request_id uuid REFERENCES public.app_broker_registration_requests(id),
  ADD COLUMN reviewed_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN review_reason text CHECK (char_length(review_reason) <= 500);

ALTER TABLE public.app_commissions
  ADD COLUMN basis_reviewed_at timestamptz,
  ADD COLUMN basis_reviewed_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  -- What the reviewer saw: registration, reservation, dates, value, percent and its source.
  ADD COLUMN basis_review jsonb,
  -- Set once, when a review corrects the value or the percent.
  ADD COLUMN original_deal_value numeric(14,2),
  ADD COLUMN original_percent numeric(6,3),
  ADD COLUMN recovery_status text NOT NULL DEFAULT 'none' CHECK (recovery_status IN ('none', 'needed', 'resolved')),
  ADD COLUMN recovery_outcome text CHECK (recovery_outcome IN ('recover_from_broker', 'keep_paid')),
  ADD COLUMN recovery_note text CHECK (char_length(recovery_note) <= 500),
  ADD COLUMN recovery_reviewed_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN recovery_reviewed_at timestamptz;
CREATE INDEX app_commissions_recovery ON public.app_commissions(workspace_id, recovery_status) WHERE recovery_status = 'needed';

-- ---------------------------------------------------------------- the reservation closes
-- As 20261102200000, plus: a paid commission now waits for a recovery decision.
CREATE OR REPLACE FUNCTION app_private.commission_close(p_tx public.records, p_status text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE c public.app_commissions;
BEGIN
  SELECT * INTO c FROM public.app_commissions WHERE reservation_id = p_tx.id FOR UPDATE;
  IF c.id IS NULL OR c.status = 'cancelled' THEN RETURN; END IF;
  IF c.status = 'paid' THEN
    UPDATE public.app_commissions SET recovery_status = 'needed' WHERE id = c.id AND recovery_status = 'none';
    PERFORM app_private.commerce_log('commission', c.id, 'commission_paid_reservation_closed', p_tx.id, jsonb_build_object('reservation_status', p_status));
    RETURN;
  END IF;
  UPDATE public.app_commissions SET status = 'cancelled', cancelled_at = now(), cancelled_by = app_private.sales_actor(),
    cancel_reason = 'reservation_' || p_status WHERE id = c.id;
  PERFORM app_private.commerce_log('commission', c.id, 'commission_cancelled', p_tx.id, jsonb_build_object('from', c.status, 'reason', 'reservation_' || p_status));
END $$;

-- ---------------------------------------------------------------- what a reviewer sees
-- The client's situation for a broker, client and project, as of now.
CREATE FUNCTION app_private.broker_conflicts(p_broker uuid, p_client uuid, p_project uuid, p_phone text, p_since timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE c public.records; cphone text; others jsonb; same boolean; cm uuid := (SELECT id FROM public.models WHERE name = 'clients');
BEGIN
  SELECT * INTO c FROM public.records WHERE id = p_client AND model_id = cm;
  cphone := public.ksa_phone_canon(coalesce(c.data->>'phone_number', c.data->>'client_phone', c.data->>'phone', c.data->>'mobile'));
  SELECT coalesce(jsonb_agg(jsonb_build_object('registration_id', r.id, 'broker', jsonb_build_object('id', b.id, 'name', b.name, 'company', b.company),
      'project', jsonb_build_object('id', r.project_id, 'name', pr.data->>'project_name'), 'registered_at', r.registered_at, 'expires_at', r.expires_at)
      ORDER BY r.registered_at, r.id), '[]')
    INTO others FROM public.app_broker_registrations r JOIN public.app_brokers b ON b.id = r.broker_id LEFT JOIN public.records pr ON pr.id = r.project_id
   WHERE r.client_id = p_client AND r.broker_id <> p_broker AND r.status = 'active' AND r.expires_at > now();
  same := EXISTS (SELECT 1 FROM public.app_broker_registrations r WHERE r.client_id = p_client AND r.broker_id = p_broker AND r.project_id = p_project
    AND r.status = 'active' AND r.expires_at > now());
  RETURN jsonb_build_object(
    'client', CASE WHEN c.id IS NULL THEN NULL ELSE jsonb_build_object('id', c.id, 'name', coalesce(c.data->>'client_name', c.data->>'name', c.data->>'name_en'),
      'created_at', c.created_at, 'owner', (SELECT coalesce(nullif(u.name_ar, ''), u.name_en) FROM public.users u WHERE u.id::text = c.data->>'client_owner')) END,
    'client_known_before', c.id IS NOT NULL AND p_since IS NOT NULL AND c.created_at < p_since,
    'phone_matches', p_phone IS NULL OR cphone IS NOT DISTINCT FROM p_phone,
    'other_brokers', others,
    'already_registered', same,
    'multiple_brokers', (app_private.broker_rules(app_private.workspace_of_kind('sales'))->>'multiple_brokers')::boolean);
END $$;

-- Requests to review, with each one's situation now.
CREATE FUNCTION public.app_broker_review_list(p_status text DEFAULT 'pending') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ws uuid := app_private.workspace_of_kind('sales'); cm uuid := (SELECT id FROM public.models WHERE name = 'clients');
BEGIN
  PERFORM app_private.commerce_require('brokers.registrations.review');
  RETURN jsonb_build_object('requests', coalesce((SELECT jsonb_agg(jsonb_build_object('id', q.id, 'status', q.status, 'origin', q.origin, 'created_at', q.created_at,
      'client_name', q.client_name, 'client_phone', q.client_phone, 'note', q.note,
      'broker', jsonb_build_object('id', b.id, 'name', b.name, 'company', b.company, 'status', b.status),
      'project', jsonb_build_object('id', q.project_id, 'name', pr.data->>'project_name'),
      'created_by', (SELECT coalesce(nullif(u.name_ar, ''), u.name_en) FROM public.users u WHERE u.id = q.created_by),
      'reviewed_at', q.reviewed_at, 'decision_reason', q.decision_reason, 'review', q.review,
      'reviewed_by', (SELECT coalesce(nullif(u.name_ar, ''), u.name_en) FROM public.users u WHERE u.id = q.reviewed_by),
      -- Clients with this phone, each with the situation the reviewer would decide on.
      'matches', coalesce((SELECT jsonb_agg(app_private.broker_conflicts(q.broker_id, c.id, q.project_id, q.client_phone, q.created_at) ORDER BY c.created_at, c.id)
         FROM public.records c WHERE c.model_id = cm AND q.status = 'pending'
          AND public.ksa_phone_canon(coalesce(c.data->>'phone_number', c.data->>'client_phone', c.data->>'phone', c.data->>'mobile')) = q.client_phone), '[]'))
    ORDER BY q.created_at DESC, q.id)
    FROM public.app_broker_registration_requests q JOIN public.app_brokers b ON b.id = q.broker_id LEFT JOIN public.records pr ON pr.id = q.project_id
    WHERE q.workspace_id = ws AND (p_status IS NULL OR q.status = p_status)), '[]'),
    'rules', app_private.broker_rules(ws));
END $$;

CREATE FUNCTION public.app_broker_review_action(p_action text, p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ws uuid := app_private.workspace_of_kind('sales'); p jsonb := coalesce(p_payload, '{}'::jsonb); actor uuid := app_private.sales_actor();
  rules jsonb := app_private.broker_rules(ws); q public.app_broker_registration_requests; b public.app_brokers; c public.records; r public.app_broker_registrations;
  situation jsonb; reason text; resolution text; flagged boolean; until timestamptz; ended int := 0; client uuid; project uuid;
  cm uuid := (SELECT id FROM public.models WHERE name = 'clients');
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  reason := nullif(left(btrim(coalesce(p->>'reason', '')), 500), '');

  IF p_action = 'request_file' THEN
    -- A person sends a registration the rules refuse (another broker has the client) to review.
    PERFORM app_private.commerce_require('brokers.registrations.manage');
    SELECT * INTO b FROM public.app_brokers WHERE id = app_private.lz_uuid(p->>'broker_id') AND workspace_id = ws;
    IF b.id IS NULL THEN RAISE EXCEPTION 'broker_not_found: This broker no longer exists' USING ERRCODE = 'WS404'; END IF;
    IF b.status <> 'active' THEN RAISE EXCEPTION 'broker_not_active: This broker is not active' USING ERRCODE = 'WS409'; END IF;
    client := app_private.lz_uuid(p->>'client_id');
    project := app_private.lz_uuid(p->>'project_id');
    SELECT * INTO c FROM public.records WHERE id = client AND model_id = cm;
    IF c.id IS NULL THEN RAISE EXCEPTION 'client_not_found: Choose an existing client' USING ERRCODE = 'WS404'; END IF;
    IF project IS NULL OR NOT EXISTS (SELECT 1 FROM public.records x JOIN public.models m ON m.id = x.model_id WHERE x.id = project AND m.name = 'all_projects') THEN
      RAISE EXCEPTION 'project_not_found: Choose a project' USING ERRCODE = 'WS404';
    END IF;
    IF NOT app_private.sales_client_scope(client, 'brokers.registrations.view') THEN
      RAISE EXCEPTION 'client_out_of_scope: This client is not one of yours' USING ERRCODE = 'WS403';
    END IF;
    IF reason IS NULL THEN RAISE EXCEPTION 'reason_required: Write why this should be reviewed' USING ERRCODE = 'WS422'; END IF;
    BEGIN
      INSERT INTO public.app_broker_registration_requests(workspace_id, broker_id, project_id, client_name, client_phone, note, origin, created_by, client_id)
      VALUES (ws, b.id, project, left(coalesce(c.data->>'client_name', c.data->>'name', c.data->>'name_en', 'Client'), 120),
        public.ksa_phone_canon(coalesce(c.data->>'phone_number', c.data->>'client_phone', c.data->>'phone', c.data->>'mobile')), reason, 'staff', actor, client)
      RETURNING * INTO q;
    EXCEPTION WHEN unique_violation THEN
      RAISE EXCEPTION 'request_pending: This broker already has a request waiting for this client and project' USING ERRCODE = 'WS409';
    WHEN check_violation OR not_null_violation THEN
      RAISE EXCEPTION 'client_phone: The client has no valid phone number' USING ERRCODE = 'WS422';
    END;
    PERFORM app_private.commerce_log('registration', q.id, 'registration_request_filed', NULL,
      jsonb_build_object('broker_id', b.id, 'client_id', client, 'project_id', project, 'reason', reason));
    RETURN jsonb_build_object('ok', true, 'id', q.id);
  END IF;

  PERFORM app_private.commerce_require('brokers.registrations.review');
  SELECT * INTO q FROM public.app_broker_registration_requests WHERE id = app_private.lz_uuid(p->>'id') AND workspace_id = ws FOR UPDATE;
  IF q.id IS NULL THEN RAISE EXCEPTION 'request_not_found: This request no longer exists' USING ERRCODE = 'WS404'; END IF;
  IF q.status <> 'pending' THEN RAISE EXCEPTION 'request_decided: This request has already been decided' USING ERRCODE = 'WS409'; END IF;

  IF p_action = 'request_reject' THEN
    IF reason IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
    UPDATE public.app_broker_registration_requests SET status = 'rejected', reviewed_by = actor, reviewed_at = now(), decision_reason = reason,
      review = jsonb_build_object('rules', rules) WHERE id = q.id;
    PERFORM app_private.commerce_log('registration', q.id, 'registration_request_rejected', NULL, jsonb_build_object('broker_id', q.broker_id, 'reason', reason));
    RETURN jsonb_build_object('ok', true);
  END IF;

  IF p_action <> 'request_approve' THEN RAISE EXCEPTION 'unknown_action: Unknown action' USING ERRCODE = 'WS422'; END IF;
  SELECT * INTO b FROM public.app_brokers WHERE id = q.broker_id;
  IF b.status <> 'active' THEN RAISE EXCEPTION 'broker_not_active: This broker is not active' USING ERRCODE = 'WS409'; END IF;
  client := coalesce(app_private.lz_uuid(p->>'client_id'), q.client_id);
  SELECT * INTO c FROM public.records WHERE id = client AND model_id = cm;
  IF c.id IS NULL THEN RAISE EXCEPTION 'client_not_found: Choose the client this request is for' USING ERRCODE = 'WS404'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('app-broker-client:' || client::text, 0));
  situation := app_private.broker_conflicts(q.broker_id, client, q.project_id, q.client_phone, q.created_at);
  IF (situation->>'already_registered')::boolean THEN
    RAISE EXCEPTION 'already_registered: This broker already has this client for this project' USING ERRCODE = 'WS409';
  END IF;
  flagged := (situation->>'client_known_before')::boolean OR NOT (situation->>'phone_matches')::boolean OR jsonb_array_length(situation->'other_brokers') > 0;
  IF flagged AND reason IS NULL THEN
    RAISE EXCEPTION 'reason_required: Write why you approve despite what the review shows' USING ERRCODE = 'WS422';
  END IF;
  resolution := nullif(p->>'resolution', '');
  IF jsonb_array_length(situation->'other_brokers') > 0 AND NOT (situation->>'multiple_brokers')::boolean THEN
    -- One broker per client: approving means replacing the earlier registration, said explicitly.
    IF resolution IS DISTINCT FROM 'replace' THEN
      RAISE EXCEPTION 'conflict_resolution_required: Another broker has this client; choose to replace that registration or reject this request' USING ERRCODE = 'WS409';
    END IF;
    UPDATE public.app_broker_registrations SET status = 'ended', ended_at = now(), ended_by = actor,
      end_reason = left('Replaced after review: ' || reason, 500)
     WHERE client_id = client AND broker_id <> q.broker_id AND status = 'active' AND expires_at > now();
    GET DIAGNOSTICS ended = ROW_COUNT;
  END IF;
  -- An expired registration of this broker makes way, as in registration_save.
  UPDATE public.app_broker_registrations SET status = 'ended', ended_at = now(), end_reason = 'expired'
   WHERE client_id = client AND project_id = q.project_id AND broker_id = q.broker_id AND status = 'active' AND expires_at <= now();
  until := ((app_private.commerce_today() + (rules->>'registration_valid_days')::int + 1)::timestamp AT TIME ZONE app_private.ws_tz(ws));
  INSERT INTO public.app_broker_registrations(workspace_id, broker_id, client_id, project_id, expires_at, note, created_by, request_id, reviewed_by, review_reason)
  VALUES (ws, q.broker_id, client, q.project_id, until, q.note, actor, q.id, actor, reason) RETURNING * INTO r;
  UPDATE public.app_broker_registration_requests SET status = 'approved', reviewed_by = actor, reviewed_at = now(), decision_reason = reason,
    review = situation || jsonb_build_object('resolution', resolution, 'ended_registrations', ended), client_id = client, registration_id = r.id
   WHERE id = q.id;
  PERFORM app_private.commerce_log('registration', r.id, 'registration_approved_from_request', NULL,
    jsonb_build_object('request_id', q.id, 'broker_id', q.broker_id, 'client_id', client, 'project_id', q.project_id, 'expires_at', until,
      'situation', situation, 'resolution', resolution, 'reason', reason));
  RETURN jsonb_build_object('ok', true, 'registration_id', r.id, 'expires_at', r.expires_at, 'ended_registrations', ended);
END $$;

-- ---------------------------------------------------------------- the commission basis
-- The evidence a reviewer decides on, as of now.
CREATE FUNCTION app_private.commission_basis(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE c public.app_commissions; reg public.app_broker_registrations; b public.app_brokers; tx public.records; signed timestamptz;
BEGIN
  SELECT * INTO c FROM public.app_commissions WHERE id = p_id;
  SELECT * INTO reg FROM public.app_broker_registrations WHERE id = c.registration_id;
  SELECT * INTO b FROM public.app_brokers WHERE id = c.broker_id;
  SELECT * INTO tx FROM public.records WHERE id = c.reservation_id;
  SELECT s.signed_at INTO signed FROM public.app_reservation_signatures s WHERE s.transaction_id = c.reservation_id AND s.party = 'client';
  RETURN jsonb_build_object(
    'registration', jsonb_build_object('id', reg.id, 'registered_at', reg.registered_at, 'expires_at', reg.expires_at, 'status', reg.status,
      'request_id', reg.request_id, 'created_by', reg.created_by, 'reviewed_by', reg.reviewed_by, 'review_reason', reg.review_reason),
    'reservation', jsonb_build_object('id', tx.id, 'number', tx.data->>'reservation_number', 'created_at', tx.created_at, 'status', tx.data->>'reservation_status',
      'agreed_price', app_private.commerce_num(tx.data->>'agreed_price'),
      'signed_at', coalesce(signed, public.try_timestamptz(tx.data->>'client_signed_at'), public.try_timestamptz(tx.data->>'signed_document_at'))),
    'registered_after_reservation_request', reg.registered_at > tx.created_at,
    'deal_value', c.deal_value, 'percent', c.percent, 'amount', c.amount,
    'percent_source', CASE WHEN b.commission_percent IS NOT NULL THEN 'broker' ELSE 'rules' END,
    'broker_percent_now', b.commission_percent,
    'rules_percent_now', (app_private.broker_rules(c.workspace_id)->>'default_commission_percent')::numeric,
    'other_brokers_now', coalesce((SELECT jsonb_agg(jsonb_build_object('broker', x.broker_id, 'registered_at', x.registered_at, 'project_id', x.project_id) ORDER BY x.registered_at)
       FROM public.app_broker_registrations x WHERE x.client_id = c.client_id AND x.broker_id <> c.broker_id AND x.status = 'active' AND x.expires_at > now()), '[]'));
END $$;

-- What the reviewer reads before deciding: the same evidence the review then keeps.
CREATE FUNCTION public.app_commission_basis(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE c public.app_commissions;
BEGIN
  PERFORM app_private.commerce_require('commissions.review');
  SELECT * INTO c FROM public.app_commissions WHERE id = p_id;
  IF c.id IS NULL OR NOT app_private.sales_client_scope(c.client_id, 'commissions.view') THEN
    RAISE EXCEPTION 'commission_not_found: This commission no longer exists' USING ERRCODE = 'WS404';
  END IF;
  RETURN app_private.commission_basis(c.id) || jsonb_build_object('status', c.status, 'reviewed_at', c.basis_reviewed_at,
    'broker', (SELECT jsonb_build_object('id', b.id, 'name', b.name, 'company', b.company) FROM public.app_brokers b WHERE b.id = c.broker_id));
END $$;

CREATE FUNCTION public.app_commission_review_action(p_action text, p_id uuid, p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE c public.app_commissions; p jsonb := coalesce(p_payload, '{}'::jsonb); actor uuid := app_private.sales_actor(); basis jsonb;
  reason text := nullif(left(btrim(coalesce(p->>'reason', '')), 500), ''); val numeric; pct numeric; changed boolean;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF p_action NOT IN ('basis_confirm', 'recovery_decide') THEN RAISE EXCEPTION 'unknown_action: Unknown action' USING ERRCODE = 'WS422'; END IF;
  PERFORM app_private.commerce_require(CASE p_action WHEN 'basis_confirm' THEN 'commissions.review' ELSE 'commissions.recovery' END);
  SELECT * INTO c FROM public.app_commissions WHERE id = p_id FOR UPDATE;
  IF c.id IS NULL OR NOT app_private.sales_client_scope(c.client_id, 'commissions.view') THEN
    RAISE EXCEPTION 'commission_not_found: This commission no longer exists' USING ERRCODE = 'WS404';
  END IF;

  IF p_action = 'basis_confirm' THEN
    IF c.status <> 'pending' THEN RAISE EXCEPTION 'commission_state: Only a pending commission''s basis can be reviewed' USING ERRCODE = 'WS409'; END IF;
    val := coalesce(app_private.commerce_num(p->>'deal_value'), c.deal_value);
    pct := coalesce(app_private.commerce_num(p->>'percent'), c.percent);
    IF val <= 0 OR val <> round(val, 2) THEN RAISE EXCEPTION 'basis_value: The deal value must be above zero' USING ERRCODE = 'WS422'; END IF;
    IF pct NOT BETWEEN 0 AND 100 OR pct <> round(pct, 3) THEN RAISE EXCEPTION 'basis_percent: The commission is 0 to 100 percent' USING ERRCODE = 'WS422'; END IF;
    changed := val <> c.deal_value OR pct <> c.percent;
    basis := app_private.commission_basis(c.id);
    IF (changed OR (basis->>'registered_after_reservation_request')::boolean OR jsonb_array_length(basis->'other_brokers_now') > 0) AND reason IS NULL THEN
      RAISE EXCEPTION 'reason_required: Write the reason for this basis' USING ERRCODE = 'WS422';
    END IF;
    UPDATE public.app_commissions SET
      original_deal_value = CASE WHEN changed THEN coalesce(original_deal_value, deal_value) ELSE original_deal_value END,
      original_percent = CASE WHEN changed THEN coalesce(original_percent, percent) ELSE original_percent END,
      deal_value = val, percent = pct, amount = round(val * pct / 100, 2),
      basis_reviewed_at = now(), basis_reviewed_by = actor,
      basis_review = basis || jsonb_build_object('reason', reason, 'corrected', changed, 'deal_value', val, 'percent', pct, 'amount', round(val * pct / 100, 2))
     WHERE id = c.id;
    PERFORM app_private.commerce_log('commission', c.id, 'commission_basis_reviewed', c.reservation_id,
      jsonb_build_object('corrected', changed, 'from', jsonb_build_object('deal_value', c.deal_value, 'percent', c.percent, 'amount', c.amount),
        'to', jsonb_build_object('deal_value', val, 'percent', pct, 'amount', round(val * pct / 100, 2)), 'reason', reason));
    RETURN jsonb_build_object('ok', true, 'amount', round(val * pct / 100, 2));
  END IF;

  IF c.recovery_status <> 'needed' THEN RAISE EXCEPTION 'recovery_state: This commission has no recovery decision waiting' USING ERRCODE = 'WS409'; END IF;
  IF coalesce(p->>'outcome', '') NOT IN ('recover_from_broker', 'keep_paid') THEN
    RAISE EXCEPTION 'recovery_outcome: Choose to recover it from the broker or keep it paid' USING ERRCODE = 'WS422';
  END IF;
  IF reason IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
  UPDATE public.app_commissions SET recovery_status = 'resolved', recovery_outcome = p->>'outcome', recovery_note = reason,
    recovery_reviewed_by = actor, recovery_reviewed_at = now() WHERE id = c.id;
  PERFORM app_private.commerce_log('commission', c.id, 'commission_recovery_decided', c.reservation_id,
    jsonb_build_object('outcome', p->>'outcome', 'reason', reason, 'amount', c.amount));
  RETURN jsonb_build_object('ok', true);
END $$;

-- ---------------------------------------------------------------- approve, pay, cancel
-- As 20261102200000, plus: approving needs a reviewed basis.
CREATE OR REPLACE FUNCTION public.app_commission_action(p_action text, p_id uuid, p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE c public.app_commissions; p jsonb := coalesce(p_payload, '{}'::jsonb); actor uuid := app_private.sales_actor(); paid date; txt text;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF p_action NOT IN ('approve', 'pay', 'cancel') THEN RAISE EXCEPTION 'unknown_action: Unknown action' USING ERRCODE = 'WS422'; END IF;
  -- Who approves and who marks paid are separate permissions.
  PERFORM app_private.commerce_require('commissions.' || p_action);
  SELECT * INTO c FROM public.app_commissions WHERE id = p_id FOR UPDATE;
  IF c.id IS NULL OR NOT app_private.sales_client_scope(c.client_id, 'commissions.view') THEN
    RAISE EXCEPTION 'commission_not_found: This commission no longer exists' USING ERRCODE = 'WS404';
  END IF;
  IF p_action = 'approve' THEN
    IF c.status <> 'pending' THEN RAISE EXCEPTION 'commission_state: Only a pending commission can be approved' USING ERRCODE = 'WS409'; END IF;
    IF c.basis_reviewed_at IS NULL THEN RAISE EXCEPTION 'basis_review_required: Review the commission''s basis first' USING ERRCODE = 'WS409'; END IF;
    UPDATE public.app_commissions SET status = 'approved', approved_at = now(), approved_by = actor WHERE id = c.id;
    PERFORM app_private.commerce_log('commission', c.id, 'commission_approved', c.reservation_id, jsonb_build_object('amount', c.amount));
  ELSIF p_action = 'pay' THEN
    IF c.status <> 'approved' THEN RAISE EXCEPTION 'commission_state: Only an approved commission can be marked as paid' USING ERRCODE = 'WS409'; END IF;
    paid := coalesce(app_private.commerce_date(p->>'paid_on'), app_private.commerce_today());
    IF paid > app_private.commerce_today() THEN RAISE EXCEPTION 'date_future: The date cannot be in the future' USING ERRCODE = 'WS422'; END IF;
    txt := nullif(left(btrim(coalesce(p->>'reference', '')), 120), '');
    UPDATE public.app_commissions SET status = 'paid', paid_at = now(), paid_by = actor, paid_on = paid, payment_reference = txt WHERE id = c.id;
    PERFORM app_private.commerce_log('commission', c.id, 'commission_paid', c.reservation_id, jsonb_build_object('amount', c.amount, 'paid_on', paid, 'reference', txt));
  ELSE
    IF c.status NOT IN ('pending', 'approved') THEN RAISE EXCEPTION 'commission_state: Only an unpaid commission can be cancelled' USING ERRCODE = 'WS409'; END IF;
    txt := nullif(left(btrim(coalesce(p->>'reason', '')), 500), '');
    IF txt IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
    UPDATE public.app_commissions SET status = 'cancelled', cancelled_at = now(), cancelled_by = actor, cancel_reason = txt WHERE id = c.id;
    PERFORM app_private.commerce_log('commission', c.id, 'commission_cancelled', c.reservation_id, jsonb_build_object('from', c.status, 'reason', txt));
  END IF;
  RETURN jsonb_build_object('ok', true);
END $$;

-- As 20261102200000, plus who reviewed, approved and paid, the basis review and the recovery
-- decision on each row, and the count waiting for a recovery decision.
CREATE OR REPLACE FUNCTION public.app_commission_list(p_status text DEFAULT NULL, p_project uuid DEFAULT NULL, p_broker uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ws uuid := app_private.workspace_of_kind('sales'); everyone boolean; out jsonb; totals jsonb; projects jsonb; brokers jsonb; recovery integer;
BEGIN
  PERFORM app_private.commerce_require('commissions.view');
  everyone := app_private.is_foundation_administrator() OR app_private.can('sales', 'commissions.view') = 'all';
  WITH seen AS (
    SELECT c.* FROM public.app_commissions c WHERE c.workspace_id = ws
       AND (everyone OR c.client_id::text IN (SELECT app_private.sales_scope_client_ids('commissions.view')))),
  filtered AS (SELECT * FROM seen WHERE (p_project IS NULL OR project_id = p_project) AND (p_broker IS NULL OR broker_id = p_broker))
  SELECT
    (SELECT jsonb_object_agg(s.status, jsonb_build_object('count', coalesce(n.cnt, 0), 'amount', coalesce(n.amt, 0)))
       FROM unnest(ARRAY['pending', 'approved', 'paid', 'cancelled']) s(status)
       LEFT JOIN (SELECT f.status, count(*) AS cnt, sum(f.amount) AS amt FROM filtered f GROUP BY f.status) n ON n.status = s.status),
    (SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name) ORDER BY x.name, x.id), '[]'::jsonb) FROM
      (SELECT DISTINCT r.id, r.data->>'project_name' AS name FROM seen s JOIN public.records r ON r.id = s.project_id) x),
    (SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name) ORDER BY x.name, x.id), '[]'::jsonb) FROM
      (SELECT DISTINCT b.id, b.name FROM seen s JOIN public.app_brokers b ON b.id = s.broker_id) x),
    (SELECT count(*) FROM filtered f WHERE f.recovery_status = 'needed'),
    (SELECT coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'status', f.status, 'created_at', f.created_at, 'reservation_id', f.reservation_id,
        'deal_value', f.deal_value, 'percent', f.percent, 'amount', f.amount, 'approved_at', f.approved_at, 'paid_at', f.paid_at, 'paid_on', f.paid_on,
        'payment_reference', f.payment_reference, 'cancelled_at', f.cancelled_at, 'cancel_reason', f.cancel_reason,
        'reservation_status', t.data->>'reservation_status', 'reservation_number', t.data->>'reservation_number',
        'broker', jsonb_build_object('id', b.id, 'name', b.name, 'company', b.company),
        'client', jsonb_build_object('id', c.id, 'name', coalesce(c.data->>'client_name', c.data->>'name', c.data->>'name_en')),
        'project', jsonb_build_object('id', p.id, 'name', p.data->>'project_name'),
        'unit', jsonb_build_object('id', u.id, 'number', u.data->>'unit_number'),
        'basis_reviewed_at', f.basis_reviewed_at, 'basis_review', f.basis_review,
        'original_deal_value', f.original_deal_value, 'original_percent', f.original_percent,
        'recovery_status', f.recovery_status, 'recovery_outcome', f.recovery_outcome, 'recovery_note', f.recovery_note, 'recovery_reviewed_at', f.recovery_reviewed_at,
        'basis_reviewed_by', (SELECT coalesce(nullif(x.name_ar, ''), x.name_en) FROM public.users x WHERE x.id = f.basis_reviewed_by),
        'approved_by', (SELECT coalesce(nullif(x.name_ar, ''), x.name_en) FROM public.users x WHERE x.id = f.approved_by),
        'paid_by', (SELECT coalesce(nullif(x.name_ar, ''), x.name_en) FROM public.users x WHERE x.id = f.paid_by),
        'recovery_reviewed_by', (SELECT coalesce(nullif(x.name_ar, ''), x.name_en) FROM public.users x WHERE x.id = f.recovery_reviewed_by))
      ORDER BY f.created_at DESC, f.id), '[]'::jsonb)
      FROM filtered f JOIN public.app_brokers b ON b.id = f.broker_id
      LEFT JOIN public.records t ON t.id = f.reservation_id LEFT JOIN public.records c ON c.id = f.client_id
      LEFT JOIN public.records p ON p.id = f.project_id LEFT JOIN public.records u ON u.id = f.unit_id
      WHERE p_status IS NULL OR f.status = p_status OR (p_status = 'recovery' AND f.recovery_status = 'needed'))
  INTO totals, projects, brokers, recovery, out;
  RETURN jsonb_build_object('totals', totals, 'projects', projects, 'brokers', brokers, 'commissions', out, 'recovery_needed', recovery);
END $$;

REVOKE ALL ON FUNCTION app_private.broker_conflicts(uuid, uuid, uuid, text, timestamptz), app_private.commission_basis(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_broker_review_list(text), public.app_broker_review_action(text, jsonb), public.app_commission_basis(uuid),
  public.app_commission_review_action(text, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_broker_review_list(text), public.app_broker_review_action(text, jsonb), public.app_commission_basis(uuid),
  public.app_commission_review_action(text, uuid, jsonb) TO authenticated;

COMMIT;

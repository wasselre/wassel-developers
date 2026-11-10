-- Property management fixes, part 2, corrections from the parent's review round R21 of 4062de1
-- (docs/property-management.md "Fixes of November 2026, part 2"; dispositions in
-- C:/Users/rayan/Claude/app-sessions/reviews/pm-fixes-4beb4c/round-r21-dispositions.md).
--
-- * R21-B-1: cancelling a repair takes what went to Procurement or Finance with it. A handoff still
--   waiting is withdrawn with the reason (which takes pm.repairs.route); one they already acted on
--   is cancelled there first, and the refusal names it; one recorded as done outside the app stays.
-- * R21-B-2: a routed handoff holds the repair while it waits, and once answered until Procurement
--   or Finance cancels or rejects what it made (its request or bill, read by name). Withdrawing or
--   changing who pays after they acted says so (route_acted_on, route_outside), not "withdraw".
-- * R21-B-6, R21-B-7: both ways start from an approved quote, and a send with another amount
--   (another VAT reading) is a new version.
-- * R21-B-4, R21-B-5: activation waits when terms were added after Legal saw the agreement, and
--   when Legal refused the review. Each send to Legal is the handoff's next version (the agreement's
--   version and terms are in the payload), so a review withdrawn or refused can be sent again.
-- * R21-B-10: the two lists share one scope function (pm_handoff_reach) and one row (pm_handoff_row).
--   Part 2's header said the handoffs go the evidence path until Procurement, Finance and Legal add
--   their receiving keys: they have, so the evidence path (and D-2) applies only where a receiver is off.
--
-- Additive and backward compatible: new internal functions; six functions replaced with the same
-- arguments (app_pm_maintenance_action, app_pm_route_action, app_pm_request_routing,
-- app_pm_agreement_review_action, app_pm_agreement_review, pm_request_routed) and the Legal gate's
-- trigger function. No table, column, key or company data.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- what still holds a repair
-- What Procurement or Finance made from a repair's handoff (the request or the bill it names as its
-- target), by its own state. Read by name, as Procurement reads Property's tables: either may not be
-- installed, and only these two tables are read.
CREATE FUNCTION app_private.pm_handoff_target_status(h public.app_handoffs) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s text;
BEGIN
  IF h.target_id IS NULL OR h.target_table IS NULL OR h.target_table NOT IN ('app_proc_requests', 'app_fin_bills')
     OR to_regclass('public.' || h.target_table) IS NULL THEN
    RETURN NULL;
  END IF;
  EXECUTE format('SELECT to_jsonb(x)->>''status'' FROM public.%I x WHERE x.id = $1', h.target_table) INTO s USING h.target_id;
  RETURN s;
END $$;

-- A routed handoff still holds the repair while it waits, and once answered until the receiver
-- cancels or rejects what it made (R21-B-2). One answered by evidence recorded outside the app
-- stays: nothing in the app undoes it.
CREATE FUNCTION app_private.pm_route_live(h public.app_handoffs) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT h.status IN ('open', 'accepted')
      OR (h.status = 'answered' AND (h.answered_mode = 'manual'
          OR coalesce(app_private.pm_handoff_target_status(h), '') NOT IN ('cancelled', 'rejected'))) $$;

-- The live way a repair has gone, now by the rule above (replaces part 2's).
CREATE OR REPLACE FUNCTION app_private.pm_request_routed(p_request uuid, p_type text DEFAULT NULL) RETURNS public.app_handoffs
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT h.* FROM public.app_handoffs h
   WHERE h.source_table = 'app_pm_requests' AND h.source_id = p_request AND h.type IN ('pm_repair_buying', 'pm_repair_cost')
     AND (p_type IS NULL OR h.type = p_type) AND h.status IN ('open', 'accepted', 'answered') AND app_private.pm_route_live(h)
   ORDER BY h.source_version DESC, h.opened_at DESC LIMIT 1 $$;

-- Once Procurement or Finance acted on a handoff, it is undone there, not withdrawn here: the
-- refusal says where (R21-B-1, R21-B-2).
CREATE FUNCTION app_private.pm_route_acted(h public.app_handoffs) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF h.answered_mode = 'manual' THEN
    RAISE EXCEPTION 'route_outside: It was recorded as done outside the app, so it stays as it is' USING ERRCODE = 'WS409';
  ELSIF h.type = 'pm_repair_buying' THEN
    RAISE EXCEPTION 'route_acted_on: Procurement already acted on it as %; ask them to cancel it there, then come back here',
      coalesce(nullif(h.answer->>'request_number', ''), 'a request') USING ERRCODE = 'WS409';
  ELSE
    RAISE EXCEPTION 'route_acted_on: Finance already acted on it with a bill; ask them to cancel the bill there, then come back here' USING ERRCODE = 'WS409';
  END IF;
END $$;

-- ---------------------------------------------------------------- the lists' scopes, once per call
-- The caller's scope on each type's sending, receiving and evidence keys, and their teams, worked
-- out once per call (docs/shared-groundwork.md; R21-B-10: the two lists shared this block).
CREATE FUNCTION app_private.pm_handoff_reach(p_types text[])
RETURNS TABLE (type text, s_from text, s_to text, s_manual text, team_from uuid[], team_to uuid[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH tr AS MATERIALIZED (
    SELECT t.key AS type, t.from_kind, t.to_kind,
           app_private.handoff_key_scope(t.from_kind, t.from_key) AS s_from,
           app_private.handoff_key_scope(t.to_kind, t.to_key) AS s_to,
           app_private.handoff_key_scope(t.from_kind, t.manual_key) AS s_manual
      FROM public.app_handoff_types t WHERE t.key = ANY (p_types))
  SELECT tr.type, tr.s_from, tr.s_to, tr.s_manual,
         CASE WHEN 'team' IN (tr.s_from, tr.s_manual) THEN app_private.handoff_team(tr.from_kind) END,
         CASE WHEN tr.s_to = 'team' THEN app_private.handoff_team(tr.to_kind) END
    FROM tr $$;

-- One handoff as Property's panels show it. A reader who does not see the handoff itself gets its
-- state and, for a repair, only the numbers the receiver gave. live and receiver_cancelled say
-- whether it still holds the repair (R21-B-2).
CREATE FUNCTION app_private.pm_handoff_row(h public.app_handoffs, p_visible boolean) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', h.id, 'status', h.status, 'outcome', h.outcome,
      'answer', CASE WHEN p_visible THEN h.answer WHEN h.type = 'pm_agreement_review' THEN '{}'::jsonb
        ELSE (SELECT coalesce(jsonb_object_agg(k, h.answer->k), '{}'::jsonb) FROM unnest(ARRAY['request_number', 'order_number', 'accepted']) k WHERE h.answer ? k) END,
      'answered_mode', h.answered_mode, 'source_version', h.source_version, 'opened_at', h.opened_at, 'opened_by', app_private.pm_user_name(h.opened_by),
      'evidence_date', h.evidence_date, 'evidence_by', app_private.pm_user_name(h.evidence_by), 'reason', h.reason, 'visible', p_visible)
    || CASE WHEN h.type = 'pm_agreement_review'
         THEN jsonb_build_object('agreement_version', coalesce((h.payload->>'version')::integer, h.source_version))
         ELSE jsonb_build_object('type', h.type, 'live', app_private.pm_route_live(h),
           'receiver_cancelled', h.status = 'answered' AND coalesce(app_private.pm_handoff_target_status(h), '') IN ('cancelled', 'rejected')) END $$;

-- ---------------------------------------------------------------- routing a repair
-- Ruling 1, with R21's corrections: both ways start from an approved quote, so Property approves
-- the work before Procurement records it as approved by Property (R21-B-6); a send with another
-- amount (another VAT reading) is a new version (R21-B-7); a way already acted on is undone there
-- (R21-B-2).
CREATE OR REPLACE FUNCTION public.app_pm_route_action(p_action text, p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); ws uuid := app_private.pm_ws(); actor uuid := app_private.pm_actor();
  r public.app_pm_requests; qt public.app_pm_quotes; h public.app_handoffs; other public.app_handoffs; t text; v integer; payload jsonb; proj uuid; bld uuid;
  rate numeric := coalesce(app_private.pm_num(p->>'vat_rate'), 15); includes boolean := coalesce(p->>'includes_vat', '') = 'true';
  c public.app_pm_parties; files jsonb; need date; amount_ jsonb;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  PERFORM app_private.pm_require('pm.repairs.route');
  SELECT * INTO r FROM public.app_pm_requests WHERE id = app_private.lz_uuid(coalesce(p->>'request_id', p->>'id')) AND workspace_id = ws FOR UPDATE;
  IF r.id IS NULL OR NOT app_private.pm_request_visible(r) THEN RAISE EXCEPTION 'request_not_found: This request is not available' USING ERRCODE = 'WS404'; END IF;

  IF p_action = 'withdraw' THEN
    -- A refusal outside the app, or a mistake: the handoff is withdrawn with its reason.
    SELECT * INTO h FROM public.app_handoffs x WHERE x.id = app_private.lz_uuid(p->>'handoff_id') AND x.source_table = 'app_pm_requests'
       AND x.source_id = r.id AND x.type IN ('pm_repair_buying', 'pm_repair_cost');
    IF h.id IS NULL THEN RAISE EXCEPTION 'handoff_not_found: This handoff is not available' USING ERRCODE = 'WS404'; END IF;
    IF h.status = 'answered' AND app_private.pm_route_live(h) THEN PERFORM app_private.pm_route_acted(h); END IF;
    h := app_private.handoff_withdraw(h.id, app_private.pm_text(p->>'reason', 500));
    PERFORM app_private.pm_log('request', r.id, 'route_withdrawn', r.pm_unit_id, jsonb_build_object('handoff_id', h.id, 'type', h.type), p->>'reason');
    RETURN jsonb_build_object('ok', true, 'handoff_id', h.id, 'status', h.status);
  END IF;
  IF p_action NOT IN ('send_buying', 'send_cost') THEN RAISE EXCEPTION 'unknown_action: Unknown action' USING ERRCODE = 'WS422'; END IF;

  IF r.cost_bearer IS DISTINCT FROM 'office' THEN
    RAISE EXCEPTION 'not_company_paid: Only a repair the company pays goes to Procurement or Finance' USING ERRCODE = 'WS409';
  END IF;
  IF r.status IN ('cancelled', 'closed') THEN RAISE EXCEPTION 'request_state: This request is closed' USING ERRCODE = 'WS409'; END IF;
  IF rate < 0 OR rate > 100 THEN RAISE EXCEPTION 'vat_rate: The VAT rate is 0 to 100 percent' USING ERRCODE = 'WS422'; END IF;
  t := CASE p_action WHEN 'send_buying' THEN 'pm_repair_buying' ELSE 'pm_repair_cost' END;
  -- One way only: bought through Procurement, or billed to Finance by its contractor.
  other := app_private.pm_request_routed(r.id);
  IF other.id IS NOT NULL AND other.type <> t THEN
    IF other.status = 'answered' THEN PERFORM app_private.pm_route_acted(other); END IF;
    RAISE EXCEPTION 'repair_routed: This repair already went the other way; withdraw that first' USING ERRCODE = 'WS409';
  END IF;
  SELECT * INTO qt FROM public.app_pm_quotes WHERE request_id = r.id AND status = 'approved';
  IF qt.id IS NULL THEN RAISE EXCEPTION 'quote_not_approved: Approve a quote first' USING ERRCODE = 'WS409'; END IF;
  amount_ := app_private.pm_amount(qt.amount, rate, includes);
  bld := coalesce(r.building_id, (SELECT u.building_id FROM public.app_pm_units u WHERE u.id = r.pm_unit_id));
  proj := coalesce((SELECT app_private.lz_uuid(app_private.pm_unit_facts(u)->'project'->>'id') FROM public.app_pm_units u WHERE u.id = r.pm_unit_id),
    (SELECT b.project_id FROM public.app_pm_buildings b WHERE b.id = bld));
  -- Sent already for this approved quote and amount: the same handoff.
  h := app_private.pm_request_routed(r.id, t);
  IF h.id IS NOT NULL AND h.payload->>'quote_version' = qt.version_no::text
     AND h.payload->(CASE t WHEN 'pm_repair_buying' THEN 'approved_cost' ELSE 'amount' END) = amount_ THEN
    RETURN jsonb_build_object('ok', true, 'handoff_id', h.id, 'status', h.status, 'repeated', true);
  END IF;

  IF t = 'pm_repair_buying' THEN
    need := coalesce(app_private.pm_date(p->>'need_by'), (r.due_by AT TIME ZONE 'Asia/Riyadh')::date);
    payload := jsonb_build_object('repair_id', r.id, 'unit_id', r.pm_unit_id, 'project_id', proj, 'building_id', bld,
      'scope', coalesce(app_private.pm_text(p->>'scope', 2000), r.title || coalesce(': ' || r.description, '')), 'need_by', need,
      'approved_cost', amount_, 'quote_version', qt.version_no);
  ELSE
    SELECT * INTO c FROM public.app_pm_parties z WHERE z.id = coalesce(qt.contractor_party_id, r.contractor_party_id);
    IF c.id IS NULL THEN RAISE EXCEPTION 'contractor_not_found: The quote names no contractor' USING ERRCODE = 'WS409'; END IF;
    IF c.party_id IS NULL OR NOT app_private.party_exists(c.party_id) THEN
      RAISE EXCEPTION 'contractor_not_linked: Link the contractor to the shared supplier list first' USING ERRCODE = 'WS409';
    END IF;
    files := (SELECT coalesce(jsonb_agg(x.file_id ORDER BY x.added_at, x.id), '[]'::jsonb) FROM public.app_pm_files x
      WHERE x.entity = 'request' AND x.entity_id = r.id AND x.removed_at IS NULL);
    payload := jsonb_build_object('repair_id', r.id, 'unit_id', r.pm_unit_id, 'project_id', proj, 'contractor_party_id', c.party_id,
      'amount', amount_, 'evidence_file_ids', files, 'quote_version', qt.version_no);
  END IF;
  -- Each send is a new version of the repair's handoff of that kind; a newer one replaces an
  -- older one still waiting.
  v := coalesce((SELECT max(x.source_version) FROM public.app_handoffs x WHERE x.source_id = r.id AND x.type = t), 0) + 1;
  h := app_private.handoff_open(t, 'app_pm_requests', r.id, v, payload);
  PERFORM app_private.pm_log('request', r.id, CASE t WHEN 'pm_repair_buying' THEN 'sent_for_buying' ELSE 'sent_to_finance' END, r.pm_unit_id,
    jsonb_build_object('handoff_id', h.id, 'version', v));
  RETURN jsonb_build_object('ok', true, 'handoff_id', h.id, 'status', h.status, 'repeated', false);
END $$;

-- What the repair's panel shows of where it went: its handoffs (each with whether it still holds
-- the repair), its warranty claims and a tenant charge.
CREATE OR REPLACE FUNCTION public.app_pm_request_routing(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE r public.app_pm_requests; rent boolean := coalesce((app_private.pm_settings()->>'rent_enabled')::boolean, false);
  me uuid := app_private.app_user_id(); everyone boolean := auth.uid() IS NULL OR app_private.is_system_owner();
BEGIN
  IF app_private.pm_actor() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  SELECT * INTO r FROM public.app_pm_requests WHERE id = p_id AND workspace_id = app_private.pm_ws();
  IF r.id IS NULL OR NOT app_private.pm_request_visible(r) THEN
    PERFORM app_private.pm_require('pm.maintenance.view');
    RAISE EXCEPTION 'request_not_found: This request is not available' USING ERRCODE = 'WS404';
  END IF;
  RETURN jsonb_build_object('cost_bearer', r.cost_bearer,
    -- Scopes once per call, plain lookups per row (docs/shared-groundwork.md, R11-B-1, R15-B-1).
    'handoffs', (WITH tk AS MATERIALIZED (SELECT * FROM app_private.pm_handoff_reach(ARRAY['pm_repair_buying', 'pm_repair_cost'])),
      seen AS (
        SELECT h, (everyone OR coalesce(app_private.handoff_reached(h, tk.s_from, me, tk.team_from)
               OR app_private.handoff_reached(h, tk.s_to, me, tk.team_to)
               OR app_private.handoff_reached(h, tk.s_manual, me, tk.team_from), false)) AS visible
          FROM public.app_handoffs h LEFT JOIN tk ON tk.type = h.type
         WHERE h.source_table = 'app_pm_requests' AND h.source_id = r.id AND h.type IN ('pm_repair_buying', 'pm_repair_cost'))
      SELECT coalesce(jsonb_agg(app_private.pm_handoff_row(s.h, s.visible) ORDER BY (s.h).opened_at DESC, (s.h).id), '[]'::jsonb) FROM seen s),
    'warranty', (SELECT coalesce(jsonb_agg((to_jsonb(c) - 'workspace_id') || jsonb_build_object('contractor',
        (SELECT app_private.pm_party_name(z) FROM public.app_pm_parties z WHERE z.id = c.contractor_party_id)) ORDER BY c.created_at DESC), '[]'::jsonb)
      FROM public.app_pm_warranty_claims c WHERE c.request_id = r.id),
    'tenant_charge', CASE WHEN rent AND (app_private.pm_holds('pm.rent.view') OR app_private.pm_holds('pm.finance.manage')) THEN
      (SELECT jsonb_build_object('id', d.id, 'amount', d.amount, 'allocated', d.allocated, 'due_on', d.due_on) FROM public.app_pm_dues d
        WHERE d.request_id = r.id AND d.cancelled_at IS NULL) END,
    'receiver_on', jsonb_build_object('procurement', app_private.handoff_receiver_live('pm_repair_buying'), 'finance', app_private.handoff_receiver_live('pm_repair_cost')),
    'can', jsonb_build_object('route', app_private.pm_holds('pm.repairs.route'), 'warranty', app_private.pm_holds('pm.warranty.manage'),
      'charge', rent AND app_private.pm_holds('pm.finance.manage')));
END $$;

-- ---------------------------------------------------------------- Legal's review of an agreement
-- The terms in force as Legal is shown them: the latest that are not rejected.
CREATE FUNCTION app_private.pm_agreement_terms_now(p_agreement uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT t.id FROM public.app_pm_agreement_terms t WHERE t.agreement_id = p_agreement AND t.status <> 'rejected'
   ORDER BY t.effective_from DESC, t.created_at DESC, t.id DESC LIMIT 1 $$;

-- Whether a review covers the agreement as it stands: its version and its terms (R21-B-4: terms
-- added after Legal saw it do not change the agreement's version).
CREATE FUNCTION app_private.pm_agreement_review_covers(a public.app_pm_agreements, h public.app_handoffs) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT coalesce((h.payload->>'version')::integer, h.source_version) >= a.version
     AND (h.payload->>'terms_id') IS NOT DISTINCT FROM app_private.pm_agreement_terms_now(a.id)::text $$;

-- Why activation waits for Legal, as a code (NULL when it does not): the latest review still
-- open, refused by Legal (R21-B-5), not covering the agreement as it stands (R21-B-4), asking for
-- changes, or answered by evidence the person (p_me) recorded (D-2). A review withdrawn by its
-- sender, or never sent, does not hold it.
CREATE FUNCTION app_private.pm_agreement_legal_hold(a public.app_pm_agreements, p_me uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE h public.app_handoffs;
BEGIN
  SELECT * INTO h FROM public.app_handoffs x WHERE x.type = 'pm_agreement_review' AND x.source_table = 'app_pm_agreements' AND x.source_id = a.id
     AND x.status IN ('open', 'accepted', 'answered', 'refused') ORDER BY x.source_version DESC, x.opened_at DESC LIMIT 1;
  IF h.id IS NULL THEN RETURN NULL; END IF;
  IF h.status = 'refused' THEN RETURN 'refused'; END IF;
  IF h.status IN ('open', 'accepted') THEN RETURN 'open'; END IF;
  IF NOT app_private.pm_agreement_review_covers(a, h) THEN RETURN 'stale'; END IF;
  IF h.outcome = 'changes_required' THEN RETURN 'changes_required'; END IF;
  IF h.answered_mode = 'manual' AND p_me IS NOT NULL AND h.evidence_by = p_me THEN RETURN 'recorder'; END IF;
  RETURN NULL;
END $$;

-- An agreement goes to Legal as it stands. Each send is the handoff's next version, so a review
-- withdrawn or refused can be sent again; the agreement's own version and terms are in the payload.
CREATE OR REPLACE FUNCTION public.app_pm_agreement_review_action(p_action text, p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); a public.app_pm_agreements; h public.app_handoffs; files jsonb; v integer;
BEGIN
  IF app_private.pm_actor() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  PERFORM app_private.pm_require('pm.agreements.manage');
  SELECT * INTO a FROM public.app_pm_agreements WHERE id = app_private.lz_uuid(coalesce(p->>'agreement_id', p->>'id')) AND workspace_id = app_private.pm_ws() FOR UPDATE;
  IF a.id IS NULL OR NOT app_private.pm_agreement_visible(a.id) THEN RAISE EXCEPTION 'agreement_not_found: This agreement is not available' USING ERRCODE = 'WS404'; END IF;
  IF p_action = 'withdraw' THEN
    SELECT * INTO h FROM public.app_handoffs x WHERE x.id = app_private.lz_uuid(p->>'handoff_id') AND x.type = 'pm_agreement_review'
       AND x.source_table = 'app_pm_agreements' AND x.source_id = a.id;
    IF h.id IS NULL THEN RAISE EXCEPTION 'handoff_not_found: This handoff is not available' USING ERRCODE = 'WS404'; END IF;
    h := app_private.handoff_withdraw(h.id, app_private.pm_text(p->>'reason', 500));
    PERFORM app_private.pm_log('agreement', a.id, 'legal_review_withdrawn', NULL, jsonb_build_object('handoff_id', h.id), p->>'reason');
    RETURN jsonb_build_object('ok', true, 'handoff_id', h.id, 'status', h.status);
  END IF;
  IF p_action <> 'send' THEN RAISE EXCEPTION 'unknown_action: Unknown action' USING ERRCODE = 'WS422'; END IF;
  IF a.status NOT IN ('draft', 'active') THEN RAISE EXCEPTION 'agreement_state: Only a draft or an active agreement is reviewed' USING ERRCODE = 'WS409'; END IF;
  -- A review still open or answered on the agreement as it stands is the one: sending again returns it,
  -- and one asking for changes waits for them.
  SELECT * INTO h FROM public.app_handoffs x WHERE x.type = 'pm_agreement_review' AND x.source_table = 'app_pm_agreements' AND x.source_id = a.id
     AND x.status IN ('open', 'accepted', 'answered') ORDER BY x.source_version DESC, x.opened_at DESC LIMIT 1;
  IF h.id IS NOT NULL AND app_private.pm_agreement_review_covers(a, h) THEN
    IF h.status = 'answered' AND h.outcome = 'changes_required' THEN
      RAISE EXCEPTION 'legal_changes_required: Legal asked for changes; change the agreement and send it again' USING ERRCODE = 'WS409';
    END IF;
    RETURN jsonb_build_object('ok', true, 'handoff_id', h.id, 'status', h.status, 'repeated', true);
  END IF;
  files := (SELECT coalesce(jsonb_agg(f ORDER BY f), '[]'::jsonb) FROM (
    SELECT x.file_id AS f FROM public.app_pm_files x WHERE x.entity = 'agreement' AND x.entity_id = a.id AND x.removed_at IS NULL
    UNION SELECT a.signed_file_id WHERE a.signed_file_id IS NOT NULL) z);
  v := greatest(a.version, coalesce((SELECT max(x.source_version) FROM public.app_handoffs x
    WHERE x.type = 'pm_agreement_review' AND x.source_table = 'app_pm_agreements' AND x.source_id = a.id), 0) + 1);
  h := app_private.handoff_open('pm_agreement_review', 'app_pm_agreements', a.id, v, jsonb_build_object('agreement_id', a.id, 'version', a.version,
    'number', a.number, 'owner_party_id', a.owner_party_id, 'starts_on', a.starts_on, 'ends_on', a.ends_on, 'agreement_file_ids', files,
    'terms_id', app_private.pm_agreement_terms_now(a.id)));
  PERFORM app_private.pm_log('agreement', a.id, 'sent_to_legal', NULL, jsonb_build_object('handoff_id', h.id, 'version', a.version, 'send', v));
  RETURN jsonb_build_object('ok', true, 'handoff_id', h.id, 'status', h.status, 'repeated', false);
END $$;

-- The agreement's reviews, with why activation waits (hold) and whether the latest live review
-- covers it as it stands (current: nothing to send again).
CREATE OR REPLACE FUNCTION public.app_pm_agreement_review(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE a public.app_pm_agreements; live public.app_handoffs;
  me uuid := app_private.app_user_id(); everyone boolean := auth.uid() IS NULL OR app_private.is_system_owner();
BEGIN
  PERFORM app_private.pm_require('pm.agreements.view');
  SELECT * INTO a FROM public.app_pm_agreements WHERE id = p_id AND workspace_id = app_private.pm_ws();
  IF a.id IS NULL OR NOT app_private.pm_agreement_visible(a.id) THEN RAISE EXCEPTION 'agreement_not_found: This agreement is not available' USING ERRCODE = 'WS404'; END IF;
  SELECT * INTO live FROM public.app_handoffs x WHERE x.type = 'pm_agreement_review' AND x.source_table = 'app_pm_agreements' AND x.source_id = a.id
     AND x.status IN ('open', 'accepted', 'answered') ORDER BY x.source_version DESC, x.opened_at DESC LIMIT 1;
  RETURN jsonb_build_object('version', a.version,
    -- Scopes once per call, plain lookups per row (docs/shared-groundwork.md, R11-B-1, R15-B-1).
    'handoffs', (WITH tk AS MATERIALIZED (SELECT * FROM app_private.pm_handoff_reach(ARRAY['pm_agreement_review'])),
      seen AS (
        SELECT h, (everyone OR coalesce(app_private.handoff_reached(h, tk.s_from, me, tk.team_from)
               OR app_private.handoff_reached(h, tk.s_to, me, tk.team_to)
               OR app_private.handoff_reached(h, tk.s_manual, me, tk.team_from), false)) AS visible
          FROM public.app_handoffs h LEFT JOIN tk ON tk.type = h.type
         WHERE h.type = 'pm_agreement_review' AND h.source_table = 'app_pm_agreements' AND h.source_id = a.id)
      SELECT coalesce(jsonb_agg(app_private.pm_handoff_row(s.h, s.visible) ORDER BY (s.h).opened_at DESC, (s.h).id), '[]'::jsonb) FROM seen s),
    'hold', app_private.pm_agreement_legal_hold(a, app_private.pm_actor()),
    'current', live.id IS NOT NULL AND app_private.pm_agreement_review_covers(a, live),
    'receiver_on', app_private.handoff_receiver_live('pm_agreement_review'),
    'can', jsonb_build_object('send', app_private.pm_holds('pm.agreements.manage')));
END $$;

-- Approving an agreement Legal was asked to review waits for Legal's answer on the agreement as it
-- stands, follows it, and is never done by the person who recorded that answer from outside the
-- app (owner decision D-2). R21: terms added after Legal saw it, and a review Legal refused, hold it too.
CREATE OR REPLACE FUNCTION app_private.pm_agreement_legal_gate() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE hold text;
BEGIN
  IF NEW.status IS DISTINCT FROM 'active' OR OLD.status = 'active' THEN RETURN NEW; END IF;
  hold := app_private.pm_agreement_legal_hold(OLD, app_private.pm_actor());
  IF hold = 'open' THEN
    RAISE EXCEPTION 'legal_review_open: Legal has not answered the review yet; wait for it or withdraw it' USING ERRCODE = 'WS409';
  ELSIF hold = 'refused' THEN
    RAISE EXCEPTION 'legal_review_refused: Legal refused to take the review on; send it again' USING ERRCODE = 'WS409';
  ELSIF hold = 'stale' THEN
    RAISE EXCEPTION 'legal_review_stale: The agreement changed after Legal saw it; send it to Legal again' USING ERRCODE = 'WS409';
  ELSIF hold = 'changes_required' THEN
    RAISE EXCEPTION 'legal_changes_required: Legal asked for changes; change the agreement and send it again' USING ERRCODE = 'WS409';
  ELSIF hold = 'recorder' THEN
    RAISE EXCEPTION 'evidence_recorder: You recorded Legal''s answer, so someone else activates the agreement' USING ERRCODE = 'WS403';
  END IF;
  RETURN NEW;
END $$;

-- ---------------------------------------------------------------- the maintenance action, with R21's cancel and who-pays rules
CREATE OR REPLACE FUNCTION public.app_pm_maintenance_action(p_action text, p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); ws uuid := app_private.pm_ws(); actor uuid := app_private.pm_actor();
  r public.app_pm_requests; qt public.app_pm_quotes; amt numeric; lim numeric; n integer; why text := app_private.pm_text(p->>'reason', 500); missing text[]; owner_ uuid;
  b jsonb; units jsonb; st text; assignee_step boolean; bill_step boolean := p_action IN ('bill_from_request', 'charge_tenant'); bl public.app_pm_bills; billed numeric;
  lease_ uuid; due_ uuid; on_ date; h public.app_handoffs; hw public.app_handoffs; withdrawn_ integer := 0; outside_ integer := 0;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  -- The person a repair is assigned to adds its after photo and completes it, key or not
  -- (rule 2). The supplier's bill and a tenant's charge are Finance's steps: pm.finance.manage alone makes them.
  -- Everything else needs the maintenance key, as before.
  assignee_step := p_action IN ('photo_link', 'complete') AND NOT app_private.pm_holds('pm.maintenance.manage');
  IF bill_step THEN PERFORM app_private.pm_require('pm.finance.manage');
  ELSIF NOT assignee_step THEN PERFORM app_private.pm_require('pm.maintenance.manage'); END IF;

  IF p_action = 'request_save' AND app_private.lz_uuid(p->>'id') IS NULL THEN
    IF app_private.lz_uuid(p->>'pm_unit_id') IS NOT NULL AND NOT app_private.pm_sees('pm.properties.view', NULL, app_private.lz_uuid(p->>'pm_unit_id')) THEN
      RAISE EXCEPTION 'unit_not_found: This unit is not available' USING ERRCODE = 'WS404';
    END IF;
    IF app_private.lz_uuid(p->>'assigned_to') IS NOT NULL AND NOT app_private.pm_is_staff(app_private.lz_uuid(p->>'assigned_to')) THEN
      RAISE EXCEPTION 'assignee_not_staff: Choose someone who works in property management' USING ERRCODE = 'WS422';
    END IF;
    r := app_private.pm_request_create(p, CASE WHEN p->>'source' IN ('tenant', 'owner', 'staff', 'inspection', 'call') THEN p->>'source' ELSE 'staff' END,
      app_private.lz_uuid(p->>'reported_by_party_id'));
    -- A repeat of the same request key returns the first repair (R9-B-5).
    RETURN jsonb_build_object('ok', true, 'id', r.id, 'repeated', r.created_at < now());
  END IF;

  SELECT * INTO r FROM public.app_pm_requests WHERE id = app_private.lz_uuid(coalesce(p->>'request_id', p->>'id')) AND workspace_id = ws FOR UPDATE;
  IF assignee_step AND r.assigned_to IS DISTINCT FROM actor THEN
    RAISE EXCEPTION 'permission_required: pm.maintenance.manage' USING ERRCODE = 'WS403';
  END IF;
  -- Finance sees every bill (pm.finance.manage has no scope), so it bills any repair.
  IF r.id IS NULL OR NOT (bill_step OR app_private.pm_request_visible(r)) THEN RAISE EXCEPTION 'request_not_found: This request is not available' USING ERRCODE = 'WS404'; END IF;
  -- A supplier's invoice often comes after the repair is closed: closed work can still be billed.
  IF (bill_step AND r.status = 'cancelled') OR (NOT bill_step AND p_action NOT IN ('reopen') AND r.status IN ('closed', 'cancelled')) THEN
    RAISE EXCEPTION 'request_state: This request is closed' USING ERRCODE = 'WS409';
  END IF;

  IF p_action = 'request_save' OR p_action = 'triage' THEN
    IF coalesce(p->>'category', r.category) NOT IN ('plumbing', 'electrical', 'ac', 'carpentry', 'painting', 'cleaning', 'appliance', 'structural', 'pest', 'other')
       OR coalesce(p->>'urgency', r.urgency) NOT IN ('emergency', 'high', 'normal', 'low')
       OR (p ? 'cost_bearer' AND coalesce(p->>'cost_bearer', '') NOT IN ('owner', 'tenant', 'office', 'warranty')) THEN
      RAISE EXCEPTION 'request_fields: Choose the kind of repair and how urgent it is' USING ERRCODE = 'WS422';
    END IF;
    IF app_private.lz_uuid(p->>'contractor_party_id') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.app_pm_parties z
        WHERE z.id = app_private.lz_uuid(p->>'contractor_party_id') AND z.workspace_id = ws AND z.is_contractor AND z.status = 'active') THEN
      RAISE EXCEPTION 'contractor_not_found: Choose a contractor' USING ERRCODE = 'WS404';
    END IF;
    IF app_private.lz_uuid(p->>'assigned_to') IS NOT NULL AND NOT app_private.pm_is_staff(app_private.lz_uuid(p->>'assigned_to')) THEN
      RAISE EXCEPTION 'assignee_not_staff: Choose someone who works in property management' USING ERRCODE = 'WS422';
    END IF;
    -- Who pays decides where a repair goes (ruling 1); once it has gone one way it changes only after that is settled.
    IF p ? 'cost_bearer' AND p->>'cost_bearer' IS DISTINCT FROM r.cost_bearer THEN
      h := app_private.pm_request_routed(r.id);
      IF h.id IS NOT NULL THEN
        IF h.status = 'answered' THEN PERFORM app_private.pm_route_acted(h); END IF;
        RAISE EXCEPTION 'repair_routed: This repair went to Procurement or Finance; withdraw that first' USING ERRCODE = 'WS409';
      END IF;
      IF EXISTS (SELECT 1 FROM public.app_pm_warranty_claims z WHERE z.request_id = r.id AND z.status IN ('open', 'accepted')) THEN
        RAISE EXCEPTION 'warranty_claim_open: The warranty claim is still open; it changes once the warranty refuses it' USING ERRCODE = 'WS409';
      END IF;
      IF p->>'cost_bearer' NOT IN ('owner', 'tenant') AND (EXISTS (SELECT 1 FROM public.app_pm_bills z WHERE z.request_id = r.id AND z.status <> 'cancelled')
          OR EXISTS (SELECT 1 FROM public.app_pm_dues z WHERE z.request_id = r.id AND z.cancelled_at IS NULL)) THEN
        RAISE EXCEPTION 'bearer_billed: This repair is billed through the owners'' account, so it does not become the company''s or the warranty''s' USING ERRCODE = 'WS409';
      END IF;
    END IF;
    UPDATE public.app_pm_requests SET category = coalesce(p->>'category', category), urgency = coalesce(p->>'urgency', urgency),
      title = coalesce(app_private.pm_text(p->>'title', 160), title), description = coalesce(app_private.pm_text(p->>'description', 4000), description),
      blocks_letting = coalesce((p->>'blocks_letting')::boolean, blocks_letting), assigned_to = coalesce(app_private.lz_uuid(p->>'assigned_to'), assigned_to),
      contractor_party_id = coalesce(app_private.lz_uuid(p->>'contractor_party_id'), contractor_party_id), cost_bearer = coalesce(p->>'cost_bearer', cost_bearer),
      due_by = coalesce(nullif(p->>'due_by', '')::timestamptz, due_by), status = CASE WHEN status = 'new' THEN 'triaged' ELSE status END,
      version = version + 1, updated_by = actor, updated_at = now() WHERE id = r.id;
    PERFORM app_private.pm_log('request', r.id, 'request_triaged', r.pm_unit_id, p - 'id' - 'request_id');

  ELSIF p_action = 'quote_add' THEN
    -- A new price or scope is a new version; whatever the last one had, approval included, stays with it.
    -- Finished work is reopened first, with its reason, before it takes a new quote (R13-B-2).
    IF r.status = 'completed' THEN RAISE EXCEPTION 'request_state: Reopen the finished work before a new quote' USING ERRCODE = 'WS409'; END IF;
    amt := app_private.pm_money(p->>'amount');
    IF amt IS NULL THEN RAISE EXCEPTION 'payment_amount: Write the amount in SAR, with at most two decimals' USING ERRCODE = 'WS422'; END IF;
    IF app_private.pm_text(p->>'scope', 2000) IS NULL THEN RAISE EXCEPTION 'quote_scope: Write what the work covers' USING ERRCODE = 'WS422'; END IF;
    -- A quote never goes under what the repair is already billed: the bills stay within the approval.
    SELECT coalesce(sum(z.amount), 0) INTO billed FROM public.app_pm_bills z WHERE z.request_id = r.id AND z.status <> 'cancelled';
    IF amt < billed THEN
      RAISE EXCEPTION 'quote_below_billed: The repair is already billed %; a quote cannot be less, cancel a draft bill first', billed USING ERRCODE = 'WS409';
    END IF;
    UPDATE public.app_pm_quotes SET status = 'superseded' WHERE request_id = r.id AND status IN ('submitted', 'approved');
    SELECT coalesce(max(version_no), 0) + 1 INTO n FROM public.app_pm_quotes WHERE request_id = r.id;
    INSERT INTO public.app_pm_quotes(request_id, version_no, contractor_party_id, amount, scope, created_by)
    VALUES (r.id, n, coalesce(app_private.lz_uuid(p->>'contractor_party_id'), r.contractor_party_id), amt, app_private.pm_text(p->>'scope', 2000), actor) RETURNING * INTO qt;
    UPDATE public.app_pm_requests SET status = 'awaiting_approval', version = version + 1, updated_by = actor, updated_at = now() WHERE id = r.id;
    PERFORM app_private.pm_log('request', r.id, 'quote_added', r.pm_unit_id, jsonb_build_object('version_no', n, 'amount', amt));
    RETURN jsonb_build_object('ok', true, 'id', qt.id, 'version_no', n);

  ELSIF p_action IN ('quote_approve', 'quote_reject') THEN
    PERFORM app_private.pm_require('pm.maintenance.approve');
    SELECT * INTO qt FROM public.app_pm_quotes WHERE request_id = r.id AND status = 'submitted' FOR UPDATE;
    IF qt.id IS NULL THEN RAISE EXCEPTION 'quote_state: There is no quote waiting for approval' USING ERRCODE = 'WS409'; END IF;
    IF p_action = 'quote_reject' THEN
      IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
      UPDATE public.app_pm_quotes SET status = 'rejected', approved_by = actor, approved_at = now(), decision_reason = why WHERE id = qt.id;
      UPDATE public.app_pm_requests SET status = 'quoting', version = version + 1 WHERE id = r.id;
      PERFORM app_private.pm_log('request', r.id, 'quote_rejected', r.pm_unit_id, jsonb_build_object('version_no', qt.version_no), why);
      RETURN jsonb_build_object('ok', true);
    END IF;
    SELECT coalesce(sum(z.amount), 0) INTO billed FROM public.app_pm_bills z WHERE z.request_id = r.id AND z.status <> 'cancelled';
    IF qt.amount < billed THEN
      RAISE EXCEPTION 'quote_below_billed: The repair is already billed %; a quote cannot be less, cancel a draft bill first', billed USING ERRCODE = 'WS409';
    END IF;
    lim := app_private.pm_request_limit(r);
    st := coalesce(p->>'route', 'office_limit');
    IF st = 'office_limit' THEN
      IF qt.amount > lim THEN RAISE EXCEPTION 'over_office_limit: The office approves up to %; the owner approves this one', lim USING ERRCODE = 'WS409'; END IF;
    ELSIF st = 'owner' THEN
      -- The owner said yes (by phone, message or in person): who, and what proves it.
      owner_ := app_private.lz_uuid(p->>'owner_party_id');
      IF owner_ IS NULL OR r.pm_unit_id IS NULL OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(app_private.pm_unit_owners(r.pm_unit_id)) o WHERE o->>'party_id' = owner_::text) THEN
        RAISE EXCEPTION 'owner_not_owner: Choose one of the unit''s owners' USING ERRCODE = 'WS422';
      END IF;
      IF app_private.pm_text(p->>'evidence', 500) IS NULL THEN RAISE EXCEPTION 'approval_evidence: Write how the owner approved, and when' USING ERRCODE = 'WS422'; END IF;
    ELSIF st = 'emergency' THEN
      IF r.urgency <> 'emergency' THEN RAISE EXCEPTION 'not_emergency: Only an emergency can go past the limit without the owner' USING ERRCODE = 'WS409'; END IF;
      IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write why it could not wait for the owner' USING ERRCODE = 'WS422'; END IF;
    ELSE
      RAISE EXCEPTION 'approval_route: Choose how the quote was approved' USING ERRCODE = 'WS422';
    END IF;
    UPDATE public.app_pm_quotes SET status = 'approved', approval_route = st, office_limit = lim, approved_by = actor, approved_by_party_id = owner_,
      approval_evidence = app_private.pm_text(p->>'evidence', 500), approved_at = now(), decision_reason = why WHERE id = qt.id;
    UPDATE public.app_pm_requests SET status = 'approved', version = version + 1, updated_by = actor, updated_at = now() WHERE id = r.id;
    PERFORM app_private.pm_log('request', r.id, 'quote_approved', r.pm_unit_id, jsonb_build_object('version_no', qt.version_no, 'amount', qt.amount,
      'route', st, 'limit', lim, 'owner', owner_, 'evidence', p->>'evidence'), why);

  ELSIF p_action = 'schedule' THEN
    IF nullif(p->>'scheduled_for', '') IS NULL THEN RAISE EXCEPTION 'request_time: Choose when the work happens' USING ERRCODE = 'WS422'; END IF;
    UPDATE public.app_pm_requests SET scheduled_for = (p->>'scheduled_for')::timestamptz, status = CASE WHEN status IN ('new', 'triaged', 'approved') THEN 'scheduled' ELSE status END,
      version = version + 1, updated_by = actor, updated_at = now() WHERE id = r.id;
    PERFORM app_private.pm_log('request', r.id, 'request_scheduled', r.pm_unit_id, jsonb_build_object('at', p->>'scheduled_for'));

  ELSIF p_action = 'photo_link' THEN
    IF coalesce(p->>'item_key', '') NOT IN ('before', 'after', 'evidence') THEN RAISE EXCEPTION 'photo_kind: Choose before, after or evidence' USING ERRCODE = 'WS422'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.files z WHERE z.id = app_private.lz_uuid(p->>'file_id')) THEN RAISE EXCEPTION 'file_not_found: Upload the photo again' USING ERRCODE = 'WS404'; END IF;
    INSERT INTO public.app_pm_files(workspace_id, entity, entity_id, file_id, kind, item_key, added_by)
    VALUES (ws, 'request', r.id, app_private.lz_uuid(p->>'file_id'), 'photo', p->>'item_key', actor) ON CONFLICT DO NOTHING;
    RETURN jsonb_build_object('ok', true, 'missing', to_jsonb(app_private.pm_request_missing(r.id)));

  ELSIF p_action = 'complete' THEN
    -- Done is not paid: the bill, if any, comes from the approved quote, separately.
    IF EXISTS (SELECT 1 FROM public.app_pm_quotes z WHERE z.request_id = r.id AND z.status = 'submitted') THEN
      RAISE EXCEPTION 'quote_pending: The current quote is not approved' USING ERRCODE = 'WS409';
    END IF;
    missing := app_private.pm_request_missing(r.id);
    IF app_private.pm_text(p->>'note', 2000) IS NULL THEN missing := array_append(missing, 'note'); END IF;
    IF cardinality(missing) > 0 THEN RAISE EXCEPTION 'completion_evidence: %', array_to_string(missing, ',') USING ERRCODE = 'WS409'; END IF;
    UPDATE public.app_pm_requests SET status = 'completed', completion_note = app_private.pm_text(p->>'note', 2000), completed_by = actor, completed_at = now(),
      version = version + 1, updated_by = actor, updated_at = now() WHERE id = r.id;
    PERFORM app_private.pm_log('request', r.id, 'request_completed', r.pm_unit_id, jsonb_build_object('note', p->>'note', 'as_assignee', assignee_step));

  ELSIF p_action = 'close' THEN
    IF r.status <> 'completed' THEN RAISE EXCEPTION 'request_state: Complete the work first' USING ERRCODE = 'WS409'; END IF;
    UPDATE public.app_pm_requests SET status = 'closed', closed_by = actor, closed_at = now(), version = version + 1 WHERE id = r.id;
    PERFORM app_private.pm_log('request', r.id, 'request_closed', r.pm_unit_id, '{}');

  ELSIF p_action = 'reopen' THEN
    -- The same fault again: the earlier evidence stays with the request.
    IF r.status NOT IN ('completed', 'closed') THEN RAISE EXCEPTION 'request_state: Only finished work can be reopened' USING ERRCODE = 'WS409'; END IF;
    IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write what is wrong again' USING ERRCODE = 'WS422'; END IF;
    UPDATE public.app_pm_requests SET status = 'triaged', reopened = reopened + 1, completed_at = NULL, completed_by = NULL, closed_at = NULL, closed_by = NULL,
      version = version + 1, updated_by = actor, updated_at = now() WHERE id = r.id;
    PERFORM app_private.pm_log('request', r.id, 'request_reopened', r.pm_unit_id, '{}', why);

  ELSIF p_action = 'cancel' THEN
    IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
    -- R21-B-1: what went to Procurement or Finance goes with the repair. One they already acted on
    -- is cancelled there first (the refusal names it); one still waiting is withdrawn with the
    -- reason, which takes the routing key; one recorded as done outside the app stays as a record.
    FOR h IN SELECT * FROM public.app_handoffs x WHERE x.source_table = 'app_pm_requests' AND x.source_id = r.id
               AND x.type IN ('pm_repair_buying', 'pm_repair_cost') AND x.status = 'answered' ORDER BY x.source_version DESC LOOP
      IF h.answered_mode = 'manual' THEN outside_ := outside_ + 1;
      ELSIF app_private.pm_route_live(h) THEN PERFORM app_private.pm_route_acted(h); END IF;
    END LOOP;
    IF EXISTS (SELECT 1 FROM public.app_handoffs x WHERE x.source_table = 'app_pm_requests' AND x.source_id = r.id
                 AND x.type IN ('pm_repair_buying', 'pm_repair_cost') AND x.status IN ('open', 'accepted'))
       AND NOT app_private.pm_holds('pm.repairs.route') THEN
      RAISE EXCEPTION 'route_withdraw_key: This repair went to Procurement or Finance; someone who sends repairs there cancels it' USING ERRCODE = 'WS403';
    END IF;
    FOR h IN SELECT * FROM public.app_handoffs x WHERE x.source_table = 'app_pm_requests' AND x.source_id = r.id
               AND x.type IN ('pm_repair_buying', 'pm_repair_cost') AND x.status IN ('open', 'accepted') ORDER BY x.opened_at, x.id LOOP
      hw := app_private.handoff_withdraw(h.id, left('Repair cancelled: ' || why, 500));
      PERFORM app_private.pm_log('request', r.id, 'route_withdrawn', r.pm_unit_id, jsonb_build_object('handoff_id', hw.id, 'type', hw.type, 'with_repair', true), why);
      withdrawn_ := withdrawn_ + 1;
    END LOOP;
    -- Work that will not happen is not charged: a draft bill goes with the repair. A posted bill is
    -- owed already; the repair is cancelled all the same, and the answer says so, so Property
    -- finance corrects that bill by reversing its entry (app_pm_bill_correct).
    FOR bl IN SELECT * FROM public.app_pm_bills z WHERE z.request_id = r.id AND z.status = 'draft' FOR UPDATE LOOP
      UPDATE public.app_pm_bills SET status = 'cancelled', cancel_reason = left('Repair cancelled: ' || why, 500) WHERE id = bl.id;
      PERFORM app_private.pm_log('bill', bl.id, 'bill_cancelled', r.pm_unit_id, jsonb_build_object('request_id', r.id, 'with_repair', true), left('Repair cancelled: ' || why, 500));
    END LOOP;
    n := (SELECT count(*) FROM public.app_pm_bills z WHERE z.request_id = r.id AND z.status = 'posted');
    UPDATE public.app_pm_quotes SET status = 'withdrawn' WHERE request_id = r.id AND status = 'submitted';
    UPDATE public.app_pm_requests SET status = 'cancelled', cancel_reason = why, version = version + 1, updated_by = actor, updated_at = now() WHERE id = r.id;
    PERFORM app_private.pm_log('request', r.id, 'request_cancelled', r.pm_unit_id, jsonb_build_object('posted_bills', n, 'withdrawn', withdrawn_, 'outside', outside_), why);
    RETURN jsonb_build_object('ok', true, 'posted_bills', n, 'withdrawn', withdrawn_, 'outside', outside_);

  ELSIF p_action = 'bill_from_request' THEN
    -- The supplier's bill from the approved quote. One bill is owed at a time: asking again
    -- returns it. All the repair's bills together never pass the approved quote.
    PERFORM app_private.pm_require('pm.finance.manage');
    SELECT * INTO qt FROM public.app_pm_quotes WHERE request_id = r.id AND status = 'approved';
    IF qt.id IS NULL THEN RAISE EXCEPTION 'quote_not_approved: Approve a quote first' USING ERRCODE = 'WS409'; END IF;
    SELECT * INTO bl FROM public.app_pm_bills WHERE request_id = r.id AND status IN ('draft', 'posted') ORDER BY created_at, id LIMIT 1;
    IF bl.id IS NOT NULL THEN
      RETURN jsonb_build_object('ok', true, 'bill_id', bl.id, 'repeated', true, 'status', bl.status, 'amount', bl.amount);
    END IF;
    SELECT coalesce(sum(z.amount), 0) INTO billed FROM public.app_pm_bills z WHERE z.request_id = r.id AND z.status <> 'cancelled';
    IF billed >= qt.amount THEN RAISE EXCEPTION 'repair_billed: Bills on this repair already come to the approved %', qt.amount USING ERRCODE = 'WS409'; END IF;
    amt := coalesce(app_private.pm_money(p->>'amount'), qt.amount - billed);
    IF billed + amt > qt.amount THEN
      RAISE EXCEPTION 'bill_over_approved: Bills on this repair would come to %, more than the approved %', billed + amt, qt.amount USING ERRCODE = 'WS409';
    END IF;
    IF qt.contractor_party_id IS NULL THEN RAISE EXCEPTION 'contractor_not_found: The quote names no contractor' USING ERRCODE = 'WS409'; END IF;
    -- The owner's account pays an owner- or tenant-paid repair; a tenant-paid one is then charged to the tenant.
    IF coalesce(r.cost_bearer, '') NOT IN ('owner', 'tenant') THEN RAISE EXCEPTION 'cost_bearer: Only a repair the owner or the tenant pays is billed through the owners'' account' USING ERRCODE = 'WS409'; END IF;
    units := CASE WHEN r.pm_unit_id IS NOT NULL THEN jsonb_build_array(r.pm_unit_id)
      ELSE (SELECT jsonb_agg(z.id) FROM public.app_pm_units z WHERE z.building_id = r.building_id AND z.status = 'active') END;
    b := public.app_pm_finance_action('bill_save', jsonb_build_object('supplier_party_id', qt.contractor_party_id, 'request_id', r.id, 'amount', amt,
      'bill_date', coalesce(p->>'bill_date', app_private.pm_today()::text), 'basis', CASE WHEN r.pm_unit_id IS NOT NULL THEN 'unit' ELSE 'equal' END,
      'units', units, 'number', p->>'number', 'description', r.title || ' (quote v' || qt.version_no || ')'));
    PERFORM app_private.pm_log('request', r.id, 'bill_made', r.pm_unit_id, jsonb_build_object('bill_id', b->>'id', 'amount', amt));
    RETURN jsonb_build_object('ok', true, 'bill_id', b->>'id', 'repeated', false, 'amount', amt);

  ELSIF p_action = 'charge_tenant' THEN
    -- A tenant-paid repair is charged to the tenant once money is on: a due on their lease that
    -- pays back the owners' account, up to what the repair was billed. One per repair.
    PERFORM app_private.pm_require('pm.finance.manage');
    PERFORM app_private.pm_money_on();
    IF r.cost_bearer IS DISTINCT FROM 'tenant' THEN RAISE EXCEPTION 'not_tenant_paid: Only a repair the tenant pays is charged to the tenant' USING ERRCODE = 'WS409'; END IF;
    SELECT z.id INTO due_ FROM public.app_pm_dues z WHERE z.request_id = r.id AND z.cancelled_at IS NULL;
    IF due_ IS NOT NULL THEN RETURN jsonb_build_object('ok', true, 'due_id', due_, 'repeated', true); END IF;
    lease_ := coalesce(r.lease_id, (SELECT l.id FROM public.app_pm_leases l WHERE l.pm_unit_id = r.pm_unit_id AND l.status = 'active' ORDER BY l.starts_on DESC LIMIT 1));
    IF lease_ IS NULL THEN RAISE EXCEPTION 'no_lease: The unit has no lease to charge' USING ERRCODE = 'WS409'; END IF;
    SELECT coalesce(sum(z.amount), 0) INTO billed FROM public.app_pm_bills z WHERE z.request_id = r.id AND z.status <> 'cancelled';
    IF billed <= 0 THEN RAISE EXCEPTION 'not_billed: Make the supplier bill first' USING ERRCODE = 'WS409'; END IF;
    amt := coalesce(app_private.pm_money(p->>'amount'), billed);
    IF amt <= 0 OR amt > billed THEN RAISE EXCEPTION 'charge_over: The charge is more than the repair was billed (%)', billed USING ERRCODE = 'WS409'; END IF;
    on_ := coalesce(app_private.pm_date(p->>'due_on'), app_private.pm_today());
    PERFORM app_private.pm_period_open(on_);
    INSERT INTO public.app_pm_dues(workspace_id, lease_id, kind, due_on, amount, request_id) VALUES (ws, lease_, 'service', on_, amt, r.id) RETURNING id INTO due_;
    PERFORM app_private.pm_post_due(due_, on_);
    PERFORM app_private.pm_log('request', r.id, 'tenant_charged', r.pm_unit_id, jsonb_build_object('due_id', due_, 'lease_id', lease_, 'amount', amt));
    RETURN jsonb_build_object('ok', true, 'due_id', due_, 'amount', amt, 'repeated', false);
  ELSE
    RAISE EXCEPTION 'unknown_action: Unknown action' USING ERRCODE = 'WS422';
  END IF;
  RETURN jsonb_build_object('ok', true);
END $$;

-- ---------------------------------------------------------------- grants
-- The replaced browser functions keep their grants; the new ones are internal.
REVOKE ALL ON FUNCTION app_private.pm_handoff_target_status(public.app_handoffs), app_private.pm_route_live(public.app_handoffs),
  app_private.pm_route_acted(public.app_handoffs), app_private.pm_handoff_reach(text[]), app_private.pm_handoff_row(public.app_handoffs, boolean),
  app_private.pm_agreement_terms_now(uuid), app_private.pm_agreement_review_covers(public.app_pm_agreements, public.app_handoffs),
  app_private.pm_agreement_legal_hold(public.app_pm_agreements, uuid) FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

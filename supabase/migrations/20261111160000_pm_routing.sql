-- Property management fixes, part 2: routing by cost bearer, warranty claims, shared contractors,
-- Legal's review (owner approved 2026-11-09; build plan https://claude.ai/artifact/XswjJHnCv4WRV2FAmhAeTY,
-- tab "Property Management", "Part 2"; docs/property-management.md "Fixes of November 2026, part 2").
--
-- * Ruling 1, the cost bearer routes a repair. Owner- and tenant-paid repairs stay on the quote,
--   approval and owner-bill path; a tenant-paid one is then charged to the tenant (charge_tenant,
--   money on). A company-paid repair goes to Procurement to be bought (pm_repair_buying) or to
--   Finance with its approved cost (pm_repair_cost), one way only, never also billed here. Once it
--   has gone, its cost bearer changes only after the handoff is withdrawn.
-- * A warranty repair records its claim (who gives the warranty, their reference, dates): no bill
--   and no payable unless the claim is refused.
-- * A contractor links to its party on the shared list (app_pm_parties.party_id), which the cost
--   handoff names.
-- * A management agreement goes to Legal (pm_agreement_review); approving it waits for Legal's
--   answer and is refused to whoever recorded that answer from outside the app (owner decision D-2).
-- * A new repair carries a request key (R9-B-5).
--
-- New keys pm.repairs.route and pm.warranty.manage, given to the Manager and the Maintenance
-- coordinator. Until Procurement, Finance and Legal add their receiving keys, the handoffs go the
-- evidence path (a holder of the evidence key other than the sender records what happened).
-- Additive and backward compatible: new columns, one table, new functions, and three functions
-- replaced with their earlier behaviour kept apart from the rules above (app_pm_maintenance_action,
-- pm_request_create, pm_party_row). No company data.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- permissions
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
 ('pm.repairs.route', 'property', false, false, 'Send a company-paid repair to Procurement or Finance', 'إحالة صيانة على حساب الشركة إلى المشتريات أو المالية', 33),
 ('pm.warranty.manage', 'property', false, false, 'Record and close warranty claims', 'تسجيل مطالبات الضمان وإغلاقها', 34)
ON CONFLICT (key) DO NOTHING;

-- The plan: both to the Manager and the Maintenance coordinator; approvals stay where they are.
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT r.id, k.key, 'all'
  FROM public.app_workspace_roles r
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'property'
  CROSS JOIN (VALUES ('pm.repairs.route'), ('pm.warranty.manage')) k(key)
 WHERE r.key IN ('manager', 'maintenance_coordinator')
ON CONFLICT (role_id, permission_key) DO NOTHING;

-- ---------------------------------------------------------------- new columns
-- A contractor here is a supplier on the one shared list (ruling 2), so Procurement and Finance
-- see the same party.
ALTER TABLE public.app_pm_parties ADD COLUMN IF NOT EXISTS party_id uuid REFERENCES public.app_parties(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS app_pm_parties_shared ON public.app_pm_parties(party_id) WHERE party_id IS NOT NULL;
-- A new repair carries a request key, so a repeated submit makes one repair (R9-B-5).
ALTER TABLE public.app_pm_requests ADD COLUMN IF NOT EXISTS request_key text CHECK (request_key IS NULL OR char_length(request_key) BETWEEN 8 AND 80);
CREATE UNIQUE INDEX IF NOT EXISTS app_pm_requests_key ON public.app_pm_requests(workspace_id, request_key) WHERE request_key IS NOT NULL;
-- A tenant-paid repair's charge on the tenant's lease: one per repair.
ALTER TABLE public.app_pm_dues ADD COLUMN IF NOT EXISTS request_id uuid REFERENCES public.app_pm_requests(id);
CREATE UNIQUE INDEX IF NOT EXISTS app_pm_dues_request ON public.app_pm_dues(request_id) WHERE request_id IS NOT NULL AND cancelled_at IS NULL;

-- ---------------------------------------------------------------- warranty claims
-- A repair under warranty: who gives it (the contractor, the developer's after-sales, a
-- supplier), their reference, and dates. No bill and no payable while the claim stands; once it
-- is refused, the cost bearer can change and the repair takes the ordinary path.
CREATE TABLE public.app_pm_warranty_claims (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.app_workspaces(id),
  request_id uuid NOT NULL REFERENCES public.app_pm_requests(id),
  against text NOT NULL CHECK (against IN ('contractor', 'developer', 'supplier')),
  contractor_party_id uuid REFERENCES public.app_pm_parties(id),
  reference text CHECK (char_length(reference) <= 120),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'accepted', 'refused', 'closed')),
  opened_on date NOT NULL,
  answered_on date,
  closed_on date,
  note text CHECK (char_length(note) <= 2000),
  answer_note text CHECK (char_length(answer_note) <= 2000),
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1,
  CHECK (answered_on IS NULL OR answered_on >= opened_on),
  CHECK (closed_on IS NULL OR closed_on >= opened_on));
CREATE UNIQUE INDEX app_pm_warranty_claims_live ON public.app_pm_warranty_claims(request_id) WHERE status IN ('open', 'accepted');
ALTER TABLE public.app_pm_warranty_claims ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_pm_warranty_claims FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_pm_warranty_claims TO service_role;

CREATE FUNCTION public.app_pm_warranty_action(p_action text, p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); ws uuid := app_private.pm_ws(); actor uuid := app_private.pm_actor();
  r public.app_pm_requests; c public.app_pm_warranty_claims; d date; note_ text := app_private.pm_text(p->>'note', 2000);
  who uuid := app_private.lz_uuid(p->>'contractor_party_id'); ref text := app_private.pm_text(p->>'reference', 120); st text;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  PERFORM app_private.pm_require('pm.warranty.manage');
  SELECT * INTO r FROM public.app_pm_requests WHERE id = app_private.lz_uuid(coalesce(p->>'request_id', p->>'id')) AND workspace_id = ws FOR UPDATE;
  IF r.id IS NULL OR NOT app_private.pm_request_visible(r) THEN RAISE EXCEPTION 'request_not_found: This request is not available' USING ERRCODE = 'WS404'; END IF;

  IF p_action = 'open' THEN
    IF r.cost_bearer IS DISTINCT FROM 'warranty' THEN RAISE EXCEPTION 'not_warranty: Set the cost to the warranty first' USING ERRCODE = 'WS409'; END IF;
    IF r.status = 'cancelled' THEN RAISE EXCEPTION 'request_state: This request is closed' USING ERRCODE = 'WS409'; END IF;
    SELECT * INTO c FROM public.app_pm_warranty_claims z WHERE z.request_id = r.id AND z.status IN ('open', 'accepted');
    IF c.id IS NOT NULL THEN RETURN jsonb_build_object('ok', true, 'id', c.id, 'repeated', true); END IF;
    IF coalesce(p->>'against', '') NOT IN ('contractor', 'developer', 'supplier') THEN
      RAISE EXCEPTION 'warranty_fields: Choose who gives the warranty' USING ERRCODE = 'WS422';
    END IF;
    IF who IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.app_pm_parties z WHERE z.id = who AND z.workspace_id = ws AND z.status = 'active') THEN
      RAISE EXCEPTION 'contractor_not_found: Choose a contractor' USING ERRCODE = 'WS404';
    END IF;
    IF who IS NULL AND ref IS NULL THEN RAISE EXCEPTION 'warranty_fields: Name who gives the warranty, or write their reference' USING ERRCODE = 'WS422'; END IF;
    d := coalesce(app_private.pm_date(p->>'opened_on'), app_private.pm_today());
    IF d > app_private.pm_today() THEN RAISE EXCEPTION 'date_future: The date cannot be in the future' USING ERRCODE = 'WS422'; END IF;
    INSERT INTO public.app_pm_warranty_claims(workspace_id, request_id, against, contractor_party_id, reference, opened_on, note, created_by, updated_by)
    VALUES (ws, r.id, p->>'against', who, ref, d, note_, actor, actor) RETURNING * INTO c;
    PERFORM app_private.pm_log('request', r.id, 'warranty_opened', r.pm_unit_id, jsonb_build_object('claim_id', c.id, 'against', c.against, 'reference', ref));
    RETURN jsonb_build_object('ok', true, 'id', c.id, 'repeated', false);
  END IF;

  SELECT * INTO c FROM public.app_pm_warranty_claims z WHERE z.id = app_private.lz_uuid(p->>'claim_id') AND z.request_id = r.id FOR UPDATE;
  IF c.id IS NULL THEN RAISE EXCEPTION 'warranty_not_found: This claim is not available' USING ERRCODE = 'WS404'; END IF;
  IF p_action = 'answer' THEN
    IF c.status <> 'open' THEN RAISE EXCEPTION 'warranty_state: This claim was already answered' USING ERRCODE = 'WS409'; END IF;
    st := p->>'status';
    IF coalesce(st, '') NOT IN ('accepted', 'refused') THEN RAISE EXCEPTION 'warranty_fields: Say whether the warranty covers it' USING ERRCODE = 'WS422'; END IF;
    d := coalesce(app_private.pm_date(p->>'answered_on'), app_private.pm_today());
    IF d > app_private.pm_today() THEN RAISE EXCEPTION 'date_future: The date cannot be in the future' USING ERRCODE = 'WS422'; END IF;
    IF d < c.opened_on THEN RAISE EXCEPTION 'date_order: The end comes before the start' USING ERRCODE = 'WS422'; END IF;
    IF st = 'refused' AND note_ IS NULL THEN RAISE EXCEPTION 'reason_required: Write why it was refused' USING ERRCODE = 'WS422'; END IF;
    UPDATE public.app_pm_warranty_claims SET status = st, answered_on = d, answer_note = note_, updated_by = actor, updated_at = now(), version = version + 1 WHERE id = c.id;
    PERFORM app_private.pm_log('request', r.id, 'warranty_' || st, r.pm_unit_id, jsonb_build_object('claim_id', c.id, 'on', d), note_);
  ELSIF p_action = 'close' THEN
    IF c.status <> 'accepted' THEN RAISE EXCEPTION 'warranty_state: Only a claim the warranty covers is closed this way' USING ERRCODE = 'WS409'; END IF;
    d := coalesce(app_private.pm_date(p->>'closed_on'), app_private.pm_today());
    IF d > app_private.pm_today() THEN RAISE EXCEPTION 'date_future: The date cannot be in the future' USING ERRCODE = 'WS422'; END IF;
    IF d < c.opened_on THEN RAISE EXCEPTION 'date_order: The end comes before the start' USING ERRCODE = 'WS422'; END IF;
    UPDATE public.app_pm_warranty_claims SET status = 'closed', closed_on = d, answer_note = coalesce(note_, answer_note), updated_by = actor, updated_at = now(),
      version = version + 1 WHERE id = c.id;
    PERFORM app_private.pm_log('request', r.id, 'warranty_closed', r.pm_unit_id, jsonb_build_object('claim_id', c.id, 'on', d), note_);
  ELSE
    RAISE EXCEPTION 'unknown_action: Unknown action' USING ERRCODE = 'WS422';
  END IF;
  RETURN jsonb_build_object('ok', true);
END $$;

-- ---------------------------------------------------------------- routing a company-paid repair
-- An amount as every handoff carries it: SAR strings with two decimals, before VAT, the rate,
-- the VAT and the total. The quote's amount is read as including VAT or not, as the sender says.
CREATE FUNCTION app_private.pm_amount(p_amount numeric, p_rate numeric, p_includes boolean) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE before_ numeric; vat_ numeric; total_ numeric;
BEGIN
  IF p_includes THEN
    total_ := round(p_amount, 2); before_ := round(total_ / (1 + p_rate / 100), 2); vat_ := total_ - before_;
  ELSE
    before_ := round(p_amount, 2); vat_ := round(before_ * p_rate / 100, 2); total_ := before_ + vat_;
  END IF;
  RETURN jsonb_build_object('before_vat', to_char(before_, 'FM999999999990.00'), 'vat_rate', to_char(p_rate, 'FM990.00'),
    'vat', to_char(vat_, 'FM999999999990.00'), 'total', to_char(total_, 'FM999999999990.00'));
END $$;

-- The live way a repair has gone: a buying or cost handoff still open, taken on or answered.
CREATE FUNCTION app_private.pm_request_routed(p_request uuid, p_type text DEFAULT NULL) RETURNS public.app_handoffs
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT h.* FROM public.app_handoffs h
   WHERE h.source_table = 'app_pm_requests' AND h.source_id = p_request AND h.type IN ('pm_repair_buying', 'pm_repair_cost')
     AND (p_type IS NULL OR h.type = p_type) AND h.status IN ('open', 'accepted', 'answered')
   ORDER BY h.source_version DESC, h.opened_at DESC LIMIT 1 $$;

-- Ruling 1: the cost bearer routes a repair. Only company-paid work goes out: to Procurement when it
-- must be bought (pm_repair_buying), or to Finance when a contractor bills the approved cost
-- (pm_repair_cost). Owner- and tenant-paid repairs stay on the quote, approval and owner-bill path,
-- so no repair is billed both ways (R9-B-6).
CREATE FUNCTION public.app_pm_route_action(p_action text, p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); ws uuid := app_private.pm_ws(); actor uuid := app_private.pm_actor();
  r public.app_pm_requests; qt public.app_pm_quotes; h public.app_handoffs; t text; v integer; payload jsonb; proj uuid; bld uuid;
  rate numeric := coalesce(app_private.pm_num(p->>'vat_rate'), 15); includes boolean := coalesce(p->>'includes_vat', '') = 'true';
  c public.app_pm_parties; files jsonb; need date;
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
  IF (app_private.pm_request_routed(r.id)).type IS DISTINCT FROM t AND (app_private.pm_request_routed(r.id)).id IS NOT NULL THEN
    RAISE EXCEPTION 'repair_routed: This repair already went the other way; withdraw that first' USING ERRCODE = 'WS409';
  END IF;
  SELECT * INTO qt FROM public.app_pm_quotes WHERE request_id = r.id AND status = 'approved';
  bld := coalesce(r.building_id, (SELECT u.building_id FROM public.app_pm_units u WHERE u.id = r.pm_unit_id));
  proj := coalesce((SELECT app_private.lz_uuid(app_private.pm_unit_facts(u)->'project'->>'id') FROM public.app_pm_units u WHERE u.id = r.pm_unit_id),
    (SELECT b.project_id FROM public.app_pm_buildings b WHERE b.id = bld));

  IF t = 'pm_repair_buying' THEN
    h := app_private.pm_request_routed(r.id, t);
    IF h.id IS NOT NULL THEN RETURN jsonb_build_object('ok', true, 'handoff_id', h.id, 'status', h.status, 'repeated', true); END IF;
    need := coalesce(app_private.pm_date(p->>'need_by'), (r.due_by AT TIME ZONE 'Asia/Riyadh')::date);
    payload := jsonb_build_object('repair_id', r.id, 'unit_id', r.pm_unit_id, 'project_id', proj, 'building_id', bld,
      'scope', coalesce(app_private.pm_text(p->>'scope', 2000), r.title || coalesce(': ' || r.description, '')), 'need_by', need)
      || CASE WHEN qt.id IS NOT NULL THEN jsonb_build_object('approved_cost', app_private.pm_amount(qt.amount, rate, includes)) ELSE '{}'::jsonb END;
  ELSE
    IF qt.id IS NULL THEN RAISE EXCEPTION 'quote_not_approved: Approve a quote first' USING ERRCODE = 'WS409'; END IF;
    -- Sent already for this approved quote: the same handoff.
    h := app_private.pm_request_routed(r.id, t);
    IF h.id IS NOT NULL AND h.payload->>'quote_version' = qt.version_no::text THEN
      RETURN jsonb_build_object('ok', true, 'handoff_id', h.id, 'status', h.status, 'repeated', true);
    END IF;
    SELECT * INTO c FROM public.app_pm_parties z WHERE z.id = coalesce(qt.contractor_party_id, r.contractor_party_id);
    IF c.id IS NULL THEN RAISE EXCEPTION 'contractor_not_found: The quote names no contractor' USING ERRCODE = 'WS409'; END IF;
    IF c.party_id IS NULL OR NOT app_private.party_exists(c.party_id) THEN
      RAISE EXCEPTION 'contractor_not_linked: Link the contractor to the shared supplier list first' USING ERRCODE = 'WS409';
    END IF;
    files := (SELECT coalesce(jsonb_agg(x.file_id ORDER BY x.added_at, x.id), '[]'::jsonb) FROM public.app_pm_files x
      WHERE x.entity = 'request' AND x.entity_id = r.id AND x.removed_at IS NULL);
    payload := jsonb_build_object('repair_id', r.id, 'unit_id', r.pm_unit_id, 'project_id', proj, 'contractor_party_id', c.party_id,
      'amount', app_private.pm_amount(qt.amount, rate, includes), 'evidence_file_ids', files, 'quote_version', qt.version_no);
  END IF;
  -- Each send is a new version of the repair's handoff of that kind; a newer one replaces an
  -- older one still waiting.
  v := coalesce((SELECT max(x.source_version) FROM public.app_handoffs x WHERE x.source_id = r.id AND x.type = t), 0) + 1;
  h := app_private.handoff_open(t, 'app_pm_requests', r.id, v, payload);
  PERFORM app_private.pm_log('request', r.id, CASE t WHEN 'pm_repair_buying' THEN 'sent_for_buying' ELSE 'sent_to_finance' END, r.pm_unit_id,
    jsonb_build_object('handoff_id', h.id, 'version', v));
  RETURN jsonb_build_object('ok', true, 'handoff_id', h.id, 'status', h.status, 'repeated', false);
END $$;

-- What the repair's panel shows of where it went: its handoffs, its warranty claims and a tenant
-- charge. A handoff's full answer shows to those who see the handoff; anyone else who sees the
-- repair sees its status and the numbers the receiver gave.
CREATE FUNCTION public.app_pm_request_routing(p_id uuid) RETURNS jsonb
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
    'handoffs', (WITH tr AS MATERIALIZED (
        SELECT t.key AS type, t.from_kind, t.to_kind,
               app_private.handoff_key_scope(t.from_kind, t.from_key) AS s_from,
               app_private.handoff_key_scope(t.to_kind, t.to_key) AS s_to,
               app_private.handoff_key_scope(t.from_kind, t.manual_key) AS s_manual
          FROM public.app_handoff_types t WHERE t.key IN ('pm_repair_buying', 'pm_repair_cost')),
      tk AS MATERIALIZED (
        SELECT tr.*, CASE WHEN 'team' IN (tr.s_from, tr.s_manual) THEN app_private.handoff_team(tr.from_kind) END AS team_from,
               CASE WHEN tr.s_to = 'team' THEN app_private.handoff_team(tr.to_kind) END AS team_to
          FROM tr),
      seen AS (
        SELECT h, (everyone OR coalesce(app_private.handoff_reached(h, tk.s_from, me, tk.team_from)
               OR app_private.handoff_reached(h, tk.s_to, me, tk.team_to)
               OR app_private.handoff_reached(h, tk.s_manual, me, tk.team_from), false)) AS visible
          FROM public.app_handoffs h LEFT JOIN tk ON tk.type = h.type
         WHERE h.source_table = 'app_pm_requests' AND h.source_id = r.id AND h.type IN ('pm_repair_buying', 'pm_repair_cost'))
      SELECT coalesce(jsonb_agg(jsonb_build_object('id', (s.h).id, 'type', (s.h).type, 'status', (s.h).status, 'outcome', (s.h).outcome,
        'answer', CASE WHEN s.visible THEN (s.h).answer
          ELSE (SELECT coalesce(jsonb_object_agg(k, (s.h).answer->k), '{}'::jsonb) FROM unnest(ARRAY['request_number', 'order_number', 'accepted']) k WHERE (s.h).answer ? k) END,
        'answered_mode', (s.h).answered_mode, 'source_version', (s.h).source_version, 'opened_at', (s.h).opened_at, 'opened_by', app_private.pm_user_name((s.h).opened_by),
        'evidence_date', (s.h).evidence_date, 'evidence_by', app_private.pm_user_name((s.h).evidence_by), 'reason', (s.h).reason, 'visible', s.visible)
        ORDER BY (s.h).opened_at DESC, (s.h).id), '[]'::jsonb)
      FROM seen s),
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

-- ---------------------------------------------------------------- the shared supplier list
-- A Property Management contractor linked to its party on the shared list. Only someone who may
-- read that list links (its own keys, docs/shared-groundwork.md), so the link reveals nothing new.
CREATE FUNCTION public.app_pm_contractor_link(p_party uuid, p_shared uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE x public.app_pm_parties;
BEGIN
  IF app_private.pm_actor() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  PERFORM app_private.pm_require('pm.parties.manage');
  SELECT * INTO x FROM public.app_pm_parties WHERE id = p_party AND workspace_id = app_private.pm_ws() FOR UPDATE;
  IF x.id IS NULL OR NOT app_private.pm_party_visible(x) THEN RAISE EXCEPTION 'party_not_found: This person is not available' USING ERRCODE = 'WS404'; END IF;
  IF p_shared IS NOT NULL THEN
    IF NOT (app_private.is_system_owner() OR app_private.party_reader()) THEN
      RAISE EXCEPTION 'permission_required: procurement.suppliers.view' USING ERRCODE = 'WS403';
    END IF;
    IF NOT app_private.party_exists(p_shared) THEN RAISE EXCEPTION 'shared_party_not_found: Choose an active party on the shared list' USING ERRCODE = 'WS404'; END IF;
  END IF;
  IF x.party_id IS NOT DISTINCT FROM p_shared THEN RETURN jsonb_build_object('ok', true, 'repeated', true); END IF;
  UPDATE public.app_pm_parties SET party_id = p_shared, version = version + 1, updated_by = app_private.pm_actor(), updated_at = now() WHERE id = x.id;
  PERFORM app_private.pm_log('party', x.id, CASE WHEN p_shared IS NULL THEN 'shared_party_unlinked' ELSE 'shared_party_linked' END, NULL,
    jsonb_build_object('party_id', coalesce(p_shared, x.party_id)));
  RETURN jsonb_build_object('ok', true, 'party', CASE WHEN p_shared IS NULL THEN NULL ELSE app_private.party_label(p_shared) END);
END $$;

-- ---------------------------------------------------------------- Legal's review of an agreement
-- A management agreement, the exact version, goes to Legal (pm_agreement_review). Only ids,
-- versions and the files go in the payload (agreement_file_ids, so the groundwork names them for
-- Legal to open); Legal reads the rest through its own functions.
CREATE FUNCTION public.app_pm_agreement_review_action(p_action text, p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); a public.app_pm_agreements; h public.app_handoffs; files jsonb;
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
  files := (SELECT coalesce(jsonb_agg(f ORDER BY f), '[]'::jsonb) FROM (
    SELECT x.file_id AS f FROM public.app_pm_files x WHERE x.entity = 'agreement' AND x.entity_id = a.id AND x.removed_at IS NULL
    UNION SELECT a.signed_file_id WHERE a.signed_file_id IS NOT NULL) z);
  h := app_private.handoff_open('pm_agreement_review', 'app_pm_agreements', a.id, a.version, jsonb_build_object('agreement_id', a.id, 'version', a.version,
    'number', a.number, 'owner_party_id', a.owner_party_id, 'starts_on', a.starts_on, 'ends_on', a.ends_on, 'agreement_file_ids', files,
    'terms_id', (SELECT t.id FROM public.app_pm_agreement_terms t WHERE t.agreement_id = a.id ORDER BY t.effective_from DESC, t.created_at DESC LIMIT 1)));
  PERFORM app_private.pm_log('agreement', a.id, 'sent_to_legal', NULL, jsonb_build_object('handoff_id', h.id, 'version', a.version));
  RETURN jsonb_build_object('ok', true, 'handoff_id', h.id, 'status', h.status);
END $$;

CREATE FUNCTION public.app_pm_agreement_review(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE a public.app_pm_agreements;
  me uuid := app_private.app_user_id(); everyone boolean := auth.uid() IS NULL OR app_private.is_system_owner();
BEGIN
  PERFORM app_private.pm_require('pm.agreements.view');
  SELECT * INTO a FROM public.app_pm_agreements WHERE id = p_id AND workspace_id = app_private.pm_ws();
  IF a.id IS NULL OR NOT app_private.pm_agreement_visible(a.id) THEN RAISE EXCEPTION 'agreement_not_found: This agreement is not available' USING ERRCODE = 'WS404'; END IF;
  RETURN jsonb_build_object('version', a.version,
    -- Scopes once per call, plain lookups per row (docs/shared-groundwork.md, R11-B-1, R15-B-1).
    'handoffs', (WITH tr AS MATERIALIZED (
        SELECT t.key AS type, t.from_kind, t.to_kind,
               app_private.handoff_key_scope(t.from_kind, t.from_key) AS s_from,
               app_private.handoff_key_scope(t.to_kind, t.to_key) AS s_to,
               app_private.handoff_key_scope(t.from_kind, t.manual_key) AS s_manual
          FROM public.app_handoff_types t WHERE t.key IN ('pm_agreement_review')),
      tk AS MATERIALIZED (
        SELECT tr.*, CASE WHEN 'team' IN (tr.s_from, tr.s_manual) THEN app_private.handoff_team(tr.from_kind) END AS team_from,
               CASE WHEN tr.s_to = 'team' THEN app_private.handoff_team(tr.to_kind) END AS team_to
          FROM tr),
      seen AS (
        SELECT h, (everyone OR coalesce(app_private.handoff_reached(h, tk.s_from, me, tk.team_from)
               OR app_private.handoff_reached(h, tk.s_to, me, tk.team_to)
               OR app_private.handoff_reached(h, tk.s_manual, me, tk.team_from), false)) AS visible
          FROM public.app_handoffs h LEFT JOIN tk ON tk.type = h.type
         WHERE h.type = 'pm_agreement_review' AND h.source_table = 'app_pm_agreements' AND h.source_id = a.id)
      SELECT coalesce(jsonb_agg(jsonb_build_object('id', (s.h).id, 'status', (s.h).status, 'outcome', (s.h).outcome, 'answered_mode', (s.h).answered_mode,
        'answer', CASE WHEN s.visible THEN (s.h).answer ELSE '{}'::jsonb END, 'source_version', (s.h).source_version,
        'opened_at', (s.h).opened_at, 'opened_by', app_private.pm_user_name((s.h).opened_by), 'evidence_date', (s.h).evidence_date,
        'evidence_by', app_private.pm_user_name((s.h).evidence_by), 'reason', (s.h).reason, 'visible', s.visible)
        ORDER BY (s.h).opened_at DESC, (s.h).id), '[]'::jsonb)
      FROM seen s),
    'receiver_on', app_private.handoff_receiver_live('pm_agreement_review'),
    'can', jsonb_build_object('send', app_private.pm_holds('pm.agreements.manage')));
END $$;

-- Approving an agreement Legal was asked to review waits for Legal's answer, follows it, and is
-- never done by the person who recorded that answer from outside the app (owner decision D-2).
-- An agreement never sent to Legal is approved as before.
CREATE FUNCTION app_private.pm_agreement_legal_gate() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE h public.app_handoffs; me uuid := app_private.pm_actor();
BEGIN
  IF NEW.status IS DISTINCT FROM 'active' OR OLD.status = 'active' THEN RETURN NEW; END IF;
  SELECT * INTO h FROM public.app_handoffs x WHERE x.type = 'pm_agreement_review' AND x.source_table = 'app_pm_agreements' AND x.source_id = NEW.id
     AND x.status IN ('open', 'accepted', 'answered') ORDER BY x.source_version DESC, x.opened_at DESC LIMIT 1;
  IF h.id IS NULL THEN RETURN NEW; END IF;
  IF h.status IN ('open', 'accepted') THEN
    RAISE EXCEPTION 'legal_review_open: Legal has not answered the review yet; wait for it or withdraw it' USING ERRCODE = 'WS409';
  END IF;
  IF h.source_version < OLD.version THEN
    RAISE EXCEPTION 'legal_review_stale: The agreement changed after Legal saw it; send it to Legal again' USING ERRCODE = 'WS409';
  END IF;
  IF h.outcome = 'changes_required' THEN
    RAISE EXCEPTION 'legal_changes_required: Legal asked for changes; change the agreement and send it again' USING ERRCODE = 'WS409';
  END IF;
  IF h.answered_mode = 'manual' AND me IS NOT NULL AND h.evidence_by = me THEN
    RAISE EXCEPTION 'evidence_recorder: You recorded Legal''s answer, so someone else approves the agreement' USING ERRCODE = 'WS403';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER app_pm_agreements_legal_gate BEFORE UPDATE OF status ON public.app_pm_agreements
  FOR EACH ROW EXECUTE FUNCTION app_private.pm_agreement_legal_gate();

-- ---------------------------------------------------------------- a posted bill on a cancelled repair, corrected
-- R13-B-1: a posted bill left on a cancelled repair is corrected in one step: its own entry is
-- reversed (the owners' account gets the amount back and the supplier is owed nothing), the bill is
-- marked corrected with the reason, and it leaves the list of bills to correct. A bill partly paid
-- is not corrected here: money already went to the supplier.
ALTER TABLE public.app_pm_bills
  ADD COLUMN IF NOT EXISTS corrected_at timestamptz,
  ADD COLUMN IF NOT EXISTS corrected_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS correction_journal_id uuid REFERENCES public.app_pm_journals(id),
  ADD COLUMN IF NOT EXISTS correction_note text CHECK (char_length(correction_note) <= 500);

CREATE FUNCTION public.app_pm_bill_correct(p_bill uuid, p_note text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ws uuid := app_private.pm_ws(); actor uuid := app_private.pm_actor(); b public.app_pm_bills; r public.app_pm_requests;
  j uuid; note_ text := app_private.pm_text(p_note, 400);
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  PERFORM app_private.pm_require('pm.finance.manage');
  PERFORM app_private.pm_money_on();
  SELECT * INTO b FROM public.app_pm_bills WHERE id = p_bill AND workspace_id = ws FOR UPDATE;
  IF b.id IS NULL THEN RAISE EXCEPTION 'bill_not_found: This bill is not available' USING ERRCODE = 'WS404'; END IF;
  IF b.corrected_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true, 'id', b.id, 'journal_id', b.correction_journal_id, 'repeated', true);
  END IF;
  SELECT * INTO r FROM public.app_pm_requests WHERE id = b.request_id;
  IF b.status <> 'posted' OR b.journal_id IS NULL OR r.status IS DISTINCT FROM 'cancelled' THEN
    RAISE EXCEPTION 'bill_not_correctable: Only a posted bill on a cancelled repair is corrected here' USING ERRCODE = 'WS409';
  END IF;
  IF b.paid > 0 THEN
    RAISE EXCEPTION 'bill_partly_paid: Part of this bill is paid already, so it is not corrected here (paid %)', b.paid USING ERRCODE = 'WS409';
  END IF;
  IF note_ IS NULL OR char_length(note_) < 3 THEN RAISE EXCEPTION 'reason_required: Write why the bill is no longer owed' USING ERRCODE = 'WS422'; END IF;
  j := app_private.pm_reverse(b.journal_id, app_private.pm_today(), 'Bill corrected, repair cancelled: ' || note_);
  UPDATE public.app_pm_bills SET corrected_at = now(), corrected_by = actor, correction_journal_id = j, correction_note = note_ WHERE id = b.id;
  PERFORM app_private.pm_log('bill', b.id, 'bill_corrected', r.pm_unit_id, jsonb_build_object('journal_id', j, 'request_id', r.id, 'amount', b.amount), note_);
  RETURN jsonb_build_object('ok', true, 'id', b.id, 'journal_id', j, 'repeated', false);
END $$;

-- A corrected bill is settled by its reversal: it is not paid, and its correction stays.
CREATE FUNCTION app_private.pm_bill_corrected_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NEW.paid IS DISTINCT FROM OLD.paid OR NEW.status IS DISTINCT FROM OLD.status
     OR NEW.corrected_at IS DISTINCT FROM OLD.corrected_at OR NEW.correction_journal_id IS DISTINCT FROM OLD.correction_journal_id THEN
    RAISE EXCEPTION 'bill_corrected: This bill was corrected and its entry reversed; it is not paid or changed' USING ERRCODE = 'WS409';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER app_pm_bills_corrected_guard BEFORE UPDATE ON public.app_pm_bills
  FOR EACH ROW WHEN (OLD.corrected_at IS NOT NULL) EXECUTE FUNCTION app_private.pm_bill_corrected_guard();

-- The list keeps corrected bills for 90 days, marked, so Property finance sees what is still to
-- correct and what was corrected, with its reversal.
CREATE OR REPLACE FUNCTION public.app_pm_cancelled_repair_bills() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NOT (app_private.pm_holds('pm.finance.view') OR app_private.pm_holds('pm.finance.manage')) THEN
    PERFORM app_private.pm_require('pm.finance.view');
  END IF;
  PERFORM app_private.pm_money_on();
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'amount', b.amount, 'paid', b.paid, 'bill_date', b.bill_date,
      'description', b.description, 'supplier', (SELECT app_private.pm_party_name(s) FROM public.app_pm_parties s WHERE s.id = b.supplier_party_id),
      'request_id', r.id, 'title', r.title, 'cancel_reason', r.cancel_reason, 'cancelled_at', r.updated_at,
      'unit', (SELECT app_private.pm_unit_facts(u)->>'label' FROM public.app_pm_units u WHERE u.id = r.pm_unit_id),
      'corrected_at', b.corrected_at, 'corrected_by', app_private.pm_user_name(b.corrected_by), 'correction_note', b.correction_note,
      'correction_journal_id', b.correction_journal_id)
      ORDER BY (b.corrected_at IS NOT NULL), r.updated_at DESC, b.id)
    FROM public.app_pm_bills b JOIN public.app_pm_requests r ON r.id = b.request_id
   WHERE b.workspace_id = app_private.pm_ws() AND b.status = 'posted' AND r.status = 'cancelled'
     AND (b.corrected_at IS NULL OR b.corrected_at > now() - interval '90 days')), '[]'::jsonb);
END $$;

-- ---------------------------------------------------------------- grants
REVOKE ALL ON FUNCTION app_private.pm_amount(numeric, numeric, boolean), app_private.pm_request_routed(uuid, text),
  app_private.pm_agreement_legal_gate(), app_private.pm_bill_corrected_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_pm_bill_correct(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_pm_bill_correct(uuid, text) TO authenticated;
REVOKE ALL ON FUNCTION public.app_pm_warranty_action(text, jsonb), public.app_pm_route_action(text, jsonb), public.app_pm_request_routing(uuid),
  public.app_pm_contractor_link(uuid, uuid), public.app_pm_agreement_review_action(text, jsonb), public.app_pm_agreement_review(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_pm_warranty_action(text, jsonb), public.app_pm_route_action(text, jsonb), public.app_pm_request_routing(uuid),
  public.app_pm_contractor_link(uuid, uuid), public.app_pm_agreement_review_action(text, jsonb), public.app_pm_agreement_review(uuid) TO authenticated;

-- ---------------------------------------------------------------- replaced: the maintenance door
CREATE OR REPLACE FUNCTION public.app_pm_maintenance_action(p_action text, p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); ws uuid := app_private.pm_ws(); actor uuid := app_private.pm_actor();
  r public.app_pm_requests; qt public.app_pm_quotes; amt numeric; lim numeric; n integer; why text := app_private.pm_text(p->>'reason', 500); missing text[]; owner_ uuid;
  b jsonb; units jsonb; st text; assignee_step boolean; bill_step boolean := p_action IN ('bill_from_request', 'charge_tenant'); bl public.app_pm_bills; billed numeric;
  lease_ uuid; due_ uuid; on_ date;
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
      IF (app_private.pm_request_routed(r.id)).id IS NOT NULL THEN
        RAISE EXCEPTION 'repair_routed: This repair went to Procurement or Finance; withdraw that first' USING ERRCODE = 'WS409';
      END IF;
      IF EXISTS (SELECT 1 FROM public.app_pm_warranty_claims z WHERE z.request_id = r.id AND z.status IN ('open', 'accepted')) THEN
        RAISE EXCEPTION 'warranty_claim_open: The warranty claim is still open; it changes once the warranty refuses it' USING ERRCODE = 'WS409';
      END IF;
      IF p->>'cost_bearer' NOT IN ('owner', 'tenant') AND (EXISTS (SELECT 1 FROM public.app_pm_bills z WHERE z.request_id = r.id AND z.status <> 'cancelled')
          OR EXISTS (SELECT 1 FROM public.app_pm_dues z WHERE z.request_id = r.id AND z.cancelled_at IS NULL)) THEN
        RAISE EXCEPTION 'bearer_billed: This repair is billed through the owner''s account; cancel that first' USING ERRCODE = 'WS409';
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
    -- Work that will not happen is not charged: a draft bill goes with the repair. A posted bill is
    -- owed already; the repair is cancelled all the same, and the answer says so, so Finance
    -- corrects that bill with an adjustment.
    FOR bl IN SELECT * FROM public.app_pm_bills z WHERE z.request_id = r.id AND z.status = 'draft' FOR UPDATE LOOP
      UPDATE public.app_pm_bills SET status = 'cancelled', cancel_reason = left('Repair cancelled: ' || why, 500) WHERE id = bl.id;
      PERFORM app_private.pm_log('bill', bl.id, 'bill_cancelled', r.pm_unit_id, jsonb_build_object('request_id', r.id, 'with_repair', true), left('Repair cancelled: ' || why, 500));
    END LOOP;
    n := (SELECT count(*) FROM public.app_pm_bills z WHERE z.request_id = r.id AND z.status = 'posted');
    UPDATE public.app_pm_quotes SET status = 'withdrawn' WHERE request_id = r.id AND status = 'submitted';
    UPDATE public.app_pm_requests SET status = 'cancelled', cancel_reason = why, version = version + 1, updated_by = actor, updated_at = now() WHERE id = r.id;
    PERFORM app_private.pm_log('request', r.id, 'request_cancelled', r.pm_unit_id, jsonb_build_object('posted_bills', n), why);
    RETURN jsonb_build_object('ok', true, 'posted_bills', n);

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
    IF coalesce(r.cost_bearer, '') NOT IN ('owner', 'tenant') THEN RAISE EXCEPTION 'cost_bearer: Only a cost the owner bears is billed to the owner' USING ERRCODE = 'WS409'; END IF;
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

-- ---------------------------------------------------------------- replaced: a new repair's request key
CREATE OR REPLACE FUNCTION app_private.pm_request_create(p jsonb, p_source text, p_reporter uuid) RETURNS public.app_pm_requests
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ws uuid := app_private.pm_ws(); r public.app_pm_requests; unit uuid := app_private.lz_uuid(p->>'pm_unit_id'); bld uuid := app_private.lz_uuid(p->>'building_id');
  rk text := nullif(btrim(coalesce(p->>'request_key', '')), '');
BEGIN
  -- A repeated submit with the same request key returns the first repair (R9-B-5).
  IF rk IS NOT NULL THEN
    IF char_length(rk) NOT BETWEEN 8 AND 80 THEN RAISE EXCEPTION 'request_key: A request key is 8 to 80 characters' USING ERRCODE = 'WS422'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('app-pm-request-key:' || rk, 0));
    SELECT * INTO r FROM public.app_pm_requests z WHERE z.workspace_id = ws AND z.request_key = rk;
    IF r.id IS NOT NULL THEN
      IF r.created_by IS DISTINCT FROM app_private.pm_actor() THEN RAISE EXCEPTION 'request_key_used: Someone else already sent this request' USING ERRCODE = 'WS409'; END IF;
      RETURN r;
    END IF;
  END IF;
  IF unit IS NULL AND bld IS NULL THEN RAISE EXCEPTION 'request_place: Choose the unit or the shared area' USING ERRCODE = 'WS422'; END IF;
  IF unit IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.app_pm_units u WHERE u.id = unit AND u.workspace_id = ws AND u.status = 'active') THEN
    RAISE EXCEPTION 'unit_not_found: This unit is not available' USING ERRCODE = 'WS404';
  END IF;
  IF bld IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.app_pm_buildings b WHERE b.id = bld AND b.workspace_id = ws AND b.status = 'active'
      AND (p->>'area_key' IS NULL OR b.common_areas @> jsonb_build_array(jsonb_build_object('key', p->>'area_key')))) THEN
    RAISE EXCEPTION 'request_place: Choose one of the building''s shared areas' USING ERRCODE = 'WS422';
  END IF;
  IF app_private.pm_text(p->>'title', 160) IS NULL OR char_length(app_private.pm_text(p->>'title', 160)) < 2 THEN RAISE EXCEPTION 'request_title: Say what needs fixing' USING ERRCODE = 'WS422'; END IF;
  IF coalesce(p->>'category', 'other') NOT IN ('plumbing', 'electrical', 'ac', 'carpentry', 'painting', 'cleaning', 'appliance', 'structural', 'pest', 'other')
     OR coalesce(p->>'urgency', 'normal') NOT IN ('emergency', 'high', 'normal', 'low') THEN
    RAISE EXCEPTION 'request_fields: Choose the kind of repair and how urgent it is' USING ERRCODE = 'WS422';
  END IF;
  INSERT INTO public.app_pm_requests(workspace_id, pm_unit_id, building_id, area_key, lease_id, inspection_id, source, reported_by_party_id, category, urgency,
    title, description, blocks_letting, assigned_to, due_by, created_by, updated_by, request_key)
  VALUES (ws, unit, CASE WHEN unit IS NULL THEN bld END, CASE WHEN unit IS NULL THEN nullif(p->>'area_key', '') END,
    (SELECT l.id FROM public.app_pm_leases l WHERE l.pm_unit_id = unit AND l.status = 'active' ORDER BY l.starts_on DESC LIMIT 1),
    app_private.lz_uuid(p->>'inspection_id'), p_source, p_reporter, coalesce(p->>'category', 'other'), coalesce(p->>'urgency', 'normal'),
    app_private.pm_text(p->>'title', 160), app_private.pm_text(p->>'description', 4000), coalesce((p->>'blocks_letting')::boolean, false),
    app_private.lz_uuid(p->>'assigned_to'), nullif(p->>'due_by', '')::timestamptz, app_private.pm_actor(), app_private.pm_actor(), rk) RETURNING * INTO r;
  PERFORM app_private.pm_log('request', r.id, 'request_created', unit, jsonb_build_object('title', r.title, 'urgency', r.urgency, 'source', p_source),
    NULL, CASE WHEN p_source = 'portal' THEN 'portal' ELSE 'app' END);
  RETURN r;
END $$;

-- ---------------------------------------------------------------- replaced: a person's row
CREATE OR REPLACE FUNCTION app_private.pm_party_row(p public.app_pm_parties) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', p.id, 'kind', p.kind, 'name', app_private.pm_party_name(p), 'name_ar', p.name_ar, 'name_en', p.name_en,
    'phone', p.phone, 'email', p.email, 'id_type', p.id_type,
    -- The number only for whoever holds pm.parties.identity; others see that one is on file.
    'id_number', CASE WHEN app_private.pm_holds('pm.parties.identity') THEN p.id_number
      WHEN p.id_number IS NOT NULL THEN '••••' || right(p.id_number, 2) END,
    'client_id', p.client_id, 'has_portal', p.user_id IS NOT NULL, 'is_contractor', p.is_contractor, 'trade', p.trade,
    'notes', p.notes, 'status', p.status, 'roles', to_jsonb(app_private.pm_party_roles(p.id)), 'version', p.version, 'updated_at', p.updated_at,
    -- Its party on the shared list: the name for everyone who sees the contractor; the registration
    -- and VAT numbers only for whoever may read that list.
    'shared_party', CASE WHEN p.party_id IS NULL THEN NULL
      WHEN app_private.is_system_owner() OR app_private.party_reader() THEN app_private.party_label(p.party_id)
      ELSE app_private.party_label(p.party_id) - 'cr_number' - 'vat_number' END,
    -- A contractor is linked to the shared list only by someone who may read that list.
    'can_link_shared', p.is_contractor AND app_private.pm_holds('pm.parties.manage')
      AND (app_private.is_system_owner() OR app_private.party_reader())) $$;

NOTIFY pgrst, 'reload schema';
COMMIT;

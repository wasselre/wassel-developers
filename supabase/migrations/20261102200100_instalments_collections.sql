-- Instalments and collections (owner, 2026-11-01; docs/sales/brokers-and-collections.md).
--
-- Additive. Once a reservation is confirmed, a person generates a dated schedule from the
-- unit's payment plan or enters one. Amounts are SAR, numeric, and the schedule belongs to
-- the reservation. Recording a payment settles its instalment: due, partly paid, paid,
-- overdue or waived. The status is always worked out from the amounts, the payments and
-- the date, in app_private.instalment_status. Overdue is never stored.
--
-- One SQL implementation of the money: app_private.instalment_lines gives each line's
-- paid, outstanding and status, and app_private.collection_totals adds them up. The
-- Collections list and the deal panel both read those, and the browser recomputes nothing.
--
-- Terms differ between developers, so the rules live in app_workspaces.settings->'collections':
-- grace days, whether the reservation fee comes off the schedule, whether the schedule must
-- add up to the deal, the payment methods and the reminder timing.
--
-- Every write goes through app_collection_action, refuses with WS4xx codes and is logged.
-- Nothing here sends anything to a customer.

BEGIN;
SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------- permissions
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('collections.view', 'sales', true, false, 'See instalments and collections', 'عرض الدفعات والتحصيل', 59),
  ('collections.schedule', 'sales', false, false, 'Generate or enter an instalment schedule', 'إنشاء جدول الدفعات أو إدخاله', 60),
  ('collections.record', 'sales', false, false, 'Record payments', 'تسجيل الدفعات المستلمة', 61),
  ('collections.void', 'sales', false, false, 'Reverse a recorded payment', 'عكس دفعة مسجلة', 62),
  ('collections.waive', 'sales', false, false, 'Waive an instalment', 'الإعفاء من دفعة', 63),
  ('collections.settings', 'sales', false, false, 'Change the collection rules and reminders', 'تعديل قواعد التحصيل والتذكيرات', 64)
ON CONFLICT (key) DO NOTHING;

-- The Sales Manager holds everything; agents follow their own clients' instalments, because
-- the reminders come to them. Recording money stays with whoever the owner gives it to.
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT r.id, g.key, g.scope
  FROM (VALUES
    ('manager', 'collections.view', 'all'), ('manager', 'collections.schedule', 'all'), ('manager', 'collections.record', 'all'),
    ('manager', 'collections.void', 'all'), ('manager', 'collections.waive', 'all'), ('manager', 'collections.settings', 'all'),
    ('agent', 'collections.view', 'own')
  ) g(role_key, key, scope)
  JOIN public.app_workspace_roles r ON r.key = g.role_key
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'sales'
ON CONFLICT (role_id, permission_key) DO NOTHING;

-- ---------------------------------------------------------------- tables
CREATE TABLE public.app_instalment_schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.app_workspaces(id),
  reservation_id uuid NOT NULL UNIQUE REFERENCES public.records(id),
  client_id uuid NOT NULL REFERENCES public.records(id),
  project_id uuid REFERENCES public.records(id),
  unit_id uuid REFERENCES public.records(id),
  source text NOT NULL CHECK (source IN ('plan', 'manual')),
  plan jsonb,
  -- As they stood when the schedule was last saved.
  deal_value numeric(14,2) NOT NULL CHECK (deal_value > 0),
  fee_deducted numeric(14,2) NOT NULL DEFAULT 0 CHECK (fee_deducted >= 0),
  version integer NOT NULL DEFAULT 1,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX app_instalment_schedules_client ON public.app_instalment_schedules(client_id);

CREATE TABLE public.app_instalments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  schedule_id uuid NOT NULL REFERENCES public.app_instalment_schedules(id),
  position integer NOT NULL,
  kind text NOT NULL DEFAULT 'custom' CHECK (kind IN ('down', 'during', 'handover', 'after', 'custom')),
  label_ar text NOT NULL CHECK (char_length(label_ar) BETWEEN 1 AND 120),
  label_en text NOT NULL CHECK (char_length(label_en) BETWEEN 1 AND 120),
  due_date date NOT NULL,
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  waived_at timestamptz,
  waived_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  waive_reason text CHECK (char_length(waive_reason) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX app_instalments_schedule ON public.app_instalments(schedule_id, position);
CREATE INDEX app_instalments_due ON public.app_instalments(due_date) WHERE waived_at IS NULL;

CREATE TABLE public.app_instalment_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  instalment_id uuid NOT NULL REFERENCES public.app_instalments(id),
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  paid_on date NOT NULL,
  method text NOT NULL CHECK (method ~ '^[a-z0-9_]{1,40}$'),
  reference text CHECK (char_length(reference) <= 120),
  receipt_file_id uuid REFERENCES public.files(id) ON DELETE RESTRICT,
  -- The same press twice records one payment.
  request_id uuid UNIQUE,
  recorded_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  voided_at timestamptz,
  voided_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  void_reason text CHECK (char_length(void_reason) <= 500));
CREATE INDEX app_instalment_payments_instalment ON public.app_instalment_payments(instalment_id) WHERE voided_at IS NULL;

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['app_instalment_schedules', 'app_instalments', 'app_instalment_payments'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
  END LOOP;
END $$;

-- ---------------------------------------------------------------- rules
CREATE FUNCTION app_private.collection_rules(p_ws uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT $rules${"grace_days": 0, "deduct_reservation_fee": true, "schedule_must_match_deal": true, "default_interval_months": 3,
    "reminders_enabled": true, "reminder_days_before": [3], "reminder_days_after": [1, 7, 14],
    "payment_methods": [
      {"value": "bank_transfer", "label_ar": "تحويل بنكي", "label_en": "Bank transfer", "needs_reference": true},
      {"value": "cheque", "label_ar": "شيك", "label_en": "Cheque", "needs_reference": true},
      {"value": "card", "label_ar": "بطاقة", "label_en": "Card", "needs_reference": false},
      {"value": "cash", "label_ar": "نقداً", "label_en": "Cash", "needs_reference": false}]}$rules$::jsonb
      || coalesce((SELECT w.settings->'collections' FROM public.app_workspaces w WHERE w.id = p_ws), '{}'::jsonb) $$;

-- A list of whole days, 0 to 365, at most six, sorted.
CREATE FUNCTION app_private.collection_days(p jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, app_private, pg_temp AS $$
DECLARE out_ jsonb;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'array' OR jsonb_array_length(p) > 6 THEN
    RAISE EXCEPTION 'rules_reminder_days: Reminders take up to six numbers of days' USING ERRCODE = 'WS422';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(p) v WHERE app_private.commerce_num(v) IS NULL OR app_private.commerce_num(v) NOT BETWEEN 0 AND 365
      OR app_private.commerce_num(v) <> trunc(app_private.commerce_num(v))) THEN
    RAISE EXCEPTION 'rules_reminder_days: Reminder days are whole numbers from 0 to 365' USING ERRCODE = 'WS422';
  END IF;
  SELECT coalesce(jsonb_agg(d ORDER BY d), '[]'::jsonb) INTO out_ FROM (SELECT DISTINCT app_private.commerce_num(v)::int AS d FROM jsonb_array_elements_text(p) v) x;
  RETURN out_;
END $$;

CREATE FUNCTION app_private.collection_rules_normalize(p jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, app_private, pg_temp AS $$
DECLARE grace numeric := app_private.commerce_num(p->>'grace_days'); months numeric := app_private.commerce_num(p->>'default_interval_months');
  m jsonb; methods jsonb := '[]'::jsonb; seen text[] := '{}'; k text;
BEGIN
  IF grace IS NULL OR grace <> trunc(grace) OR grace NOT BETWEEN 0 AND 90 THEN
    RAISE EXCEPTION 'rules_grace: Grace days are 0 to 90' USING ERRCODE = 'WS422';
  END IF;
  IF months IS NULL OR months <> trunc(months) OR months NOT BETWEEN 1 AND 24 THEN
    RAISE EXCEPTION 'rules_interval: The interval is 1 to 24 months' USING ERRCODE = 'WS422';
  END IF;
  FOREACH k IN ARRAY ARRAY['deduct_reservation_fee', 'schedule_must_match_deal', 'reminders_enabled'] LOOP
    IF jsonb_typeof(p->k) IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'rules_switch: Choose yes or no for %', k USING ERRCODE = 'WS422'; END IF;
  END LOOP;
  IF jsonb_typeof(p->'payment_methods') IS DISTINCT FROM 'array' OR jsonb_array_length(p->'payment_methods') NOT BETWEEN 1 AND 12 THEN
    RAISE EXCEPTION 'rules_methods: Keep 1 to 12 payment methods' USING ERRCODE = 'WS422';
  END IF;
  FOR m IN SELECT value FROM jsonb_array_elements(p->'payment_methods') LOOP
    k := m->>'value';
    IF k IS NULL OR k !~ '^[a-z0-9_]{1,40}$' OR k = ANY (seen) THEN RAISE EXCEPTION 'rules_methods: Every payment method needs its own key' USING ERRCODE = 'WS422'; END IF;
    IF char_length(btrim(coalesce(m->>'label_ar', ''))) NOT BETWEEN 1 AND 60 OR char_length(btrim(coalesce(m->>'label_en', ''))) NOT BETWEEN 1 AND 60 THEN
      RAISE EXCEPTION 'rules_methods: Every payment method needs an Arabic and an English name' USING ERRCODE = 'WS422';
    END IF;
    seen := seen || k;
    methods := methods || jsonb_build_array(jsonb_build_object('value', k, 'label_ar', btrim(m->>'label_ar'), 'label_en', btrim(m->>'label_en'),
      'needs_reference', coalesce((m->>'needs_reference')::boolean, false)));
  END LOOP;
  RETURN jsonb_build_object('grace_days', grace::int, 'default_interval_months', months::int, 'deduct_reservation_fee', p->'deduct_reservation_fee',
    'schedule_must_match_deal', p->'schedule_must_match_deal', 'reminders_enabled', p->'reminders_enabled',
    'reminder_days_before', app_private.collection_days(p->'reminder_days_before'), 'reminder_days_after', app_private.collection_days(p->'reminder_days_after'),
    'payment_methods', methods);
END $$;

-- ---------------------------------------------------------------- the one implementation
-- An instalment's status, from recorded facts and today's date. Precedence: a settled line
-- stays settled; a closed deal owes nothing; past the grace it is overdue even if part paid.
CREATE FUNCTION app_private.instalment_status(p_amount numeric, p_paid numeric, p_due date, p_waived boolean, p_active boolean, p_today date, p_grace integer) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN p_waived THEN 'waived'
    WHEN p_paid >= p_amount THEN 'paid'
    WHEN NOT p_active THEN 'closed'
    WHEN p_due + p_grace < p_today THEN 'overdue'
    WHEN p_paid > 0 THEN 'partly_paid'
    ELSE 'due' END $$;

CREATE TYPE app_private.instalment_line AS (
  id uuid, schedule_id uuid, reservation_id uuid, client_id uuid, project_id uuid, unit_id uuid, owner_id uuid,
  "position" integer, kind text, label_ar text, label_en text, due_date date,
  amount numeric, paid numeric, outstanding numeric, status text, days_late integer, active boolean);

-- Every line, or one deal's, as of p_today.
CREATE FUNCTION app_private.instalment_lines(p_ws uuid, p_today date, p_reservation uuid DEFAULT NULL) RETURNS SETOF app_private.instalment_line
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH rules AS (SELECT (app_private.collection_rules(p_ws)->>'grace_days')::int AS grace),
  base AS (
    SELECT i.id, s.id AS schedule_id, s.reservation_id, s.client_id, s.project_id, s.unit_id,
      coalesce(app_private.lz_uuid(app_private.sales_id(c.data->'client_owner')), app_private.lz_uuid(app_private.sales_id(t.data->'sales_rep'))) AS owner_id,
      i.position, i.kind, i.label_ar, i.label_en, i.due_date, i.amount, coalesce(p.paid, 0) AS paid, i.waived_at IS NOT NULL AS waived,
      coalesce(t.data->>'reservation_status', '') IN ('confirmed', 'sold') AS active
    FROM public.app_instalments i
    JOIN public.app_instalment_schedules s ON s.id = i.schedule_id
    JOIN public.records t ON t.id = s.reservation_id
    LEFT JOIN public.records c ON c.id = s.client_id
    LEFT JOIN LATERAL (SELECT sum(x.amount) AS paid FROM public.app_instalment_payments x WHERE x.instalment_id = i.id AND x.voided_at IS NULL) p ON true
    WHERE s.workspace_id = p_ws AND (p_reservation IS NULL OR s.reservation_id = p_reservation))
  SELECT b.id, b.schedule_id, b.reservation_id, b.client_id, b.project_id, b.unit_id, b.owner_id, b.position, b.kind, b.label_ar, b.label_en, b.due_date,
    b.amount, b.paid,
    CASE WHEN x.status IN ('due', 'partly_paid', 'overdue') THEN greatest(b.amount - b.paid, 0) ELSE 0 END,
    x.status, CASE WHEN x.status = 'overdue' THEN p_today - b.due_date ELSE 0 END, b.active
  FROM base b, rules r, LATERAL (SELECT app_private.instalment_status(b.amount, b.paid, b.due_date, b.waived, b.active, p_today, r.grace) AS status) x $$;

-- Every total on every screen.
CREATE FUNCTION app_private.collection_totals(p_lines app_private.instalment_line[]) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, app_private, pg_temp AS $$
  SELECT jsonb_build_object(
    'instalments', count(*),
    'scheduled', coalesce(sum(l.amount), 0),
    'paid', coalesce(sum(l.paid), 0),
    'waived', coalesce(sum(l.amount - l.paid) FILTER (WHERE l.status = 'waived'), 0),
    'outstanding', coalesce(sum(l.outstanding), 0),
    'due_count', count(*) FILTER (WHERE l.status IN ('due', 'partly_paid')),
    'due_amount', coalesce(sum(l.outstanding) FILTER (WHERE l.status IN ('due', 'partly_paid')), 0),
    'overdue_count', count(*) FILTER (WHERE l.status = 'overdue'),
    'overdue_amount', coalesce(sum(l.outstanding) FILTER (WHERE l.status = 'overdue'), 0),
    'next_due_date', min(l.due_date) FILTER (WHERE l.status IN ('due', 'partly_paid', 'overdue')))
  FROM unnest(coalesce(p_lines, '{}'::app_private.instalment_line[])) l $$;

-- ---------------------------------------------------------------- generating from a plan
-- A dated schedule from one of the unit's payment_plans rows (down, before_handover,
-- on_handover, after_handover are percentages of the deal). Rounding lands on the last line
-- of each part and of the whole, and the reservation fee comes off the first lines when the
-- rules say so, so the lines add up exactly. Nothing is saved here: a person checks and saves.
CREATE FUNCTION app_private.instalment_plan_preview(p_tx public.records, p jsonb, p_rules jsonb, p_today date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE unit uuid := app_private.inventory_id(p_tx.data->'unit_id'); plans jsonb; plan jsonb; idx numeric := coalesce(app_private.commerce_num(p->>'plan_index'), 0);
  deal numeric := app_private.commerce_num(p_tx.data->>'agreed_price');
  fee numeric := CASE WHEN (p_rules->>'deduct_reservation_fee')::boolean THEN coalesce(app_private.commerce_num(p_tx.data->>'reservation_amount'), 0) ELSE 0 END;
  dn numeric; du numeric; ho numeric; af numeric;
  start_on date := coalesce(app_private.commerce_date(p->>'start_date'), p_today);
  hand_on date := coalesce(app_private.commerce_date(p->>'handover_date'), app_private.commerce_date(p_tx.data->>'handover_planned_date'));
  months numeric := coalesce(app_private.commerce_num(p->>'interval_months'), (p_rules->>'default_interval_months')::numeric);
  nd numeric := coalesce(app_private.commerce_num(p->>'during_count'), 4);
  na numeric := coalesce(app_private.commerce_num(p->>'after_count'), 1);
  lines jsonb := '[]'::jsonb; kept jsonb := '[]'::jsonb; l jsonb; part numeric; each_ numeric; amt numeric; left_ numeric; cut numeric; i integer; total numeric;
BEGIN
  SELECT data->'payment_plans' INTO plans FROM public.records WHERE id = unit;
  IF jsonb_typeof(plans) IS DISTINCT FROM 'array' OR jsonb_array_length(plans) = 0 THEN
    RAISE EXCEPTION 'no_plan: This unit has no payment plan; enter the schedule by hand' USING ERRCODE = 'WS422';
  END IF;
  IF idx <> trunc(idx) OR idx < 0 OR idx >= jsonb_array_length(plans) THEN RAISE EXCEPTION 'plan_not_found: Choose one of the unit''s payment plans' USING ERRCODE = 'WS422'; END IF;
  plan := plans->(idx::int);
  dn := coalesce(app_private.commerce_num(plan->>'down'), 0);
  du := coalesce(app_private.commerce_num(plan->>'before_handover'), 0);
  ho := coalesce(app_private.commerce_num(plan->>'on_handover'), 0);
  af := coalesce(app_private.commerce_num(plan->>'after_handover'), 0);
  IF abs(dn + du + ho + af - 100) > 0.01 OR least(dn, du, ho, af) < 0 THEN
    RAISE EXCEPTION 'plan_not_100: The plan''s percentages must add up to 100' USING ERRCODE = 'WS422';
  END IF;
  IF months <> trunc(months) OR months NOT BETWEEN 1 AND 24 THEN RAISE EXCEPTION 'rules_interval: The interval is 1 to 24 months' USING ERRCODE = 'WS422'; END IF;
  IF nd <> trunc(nd) OR nd NOT BETWEEN 1 AND 120 OR na <> trunc(na) OR na NOT BETWEEN 1 AND 120 THEN
    RAISE EXCEPTION 'plan_counts: The number of instalments is 1 to 120' USING ERRCODE = 'WS422';
  END IF;
  IF (ho > 0 OR af > 0) AND hand_on IS NULL THEN RAISE EXCEPTION 'handover_date_required: Choose the handover date' USING ERRCODE = 'WS422'; END IF;
  IF fee >= deal THEN RAISE EXCEPTION 'fee_exceeds_deal: The reservation fee covers the whole deal' USING ERRCODE = 'WS422'; END IF;

  IF dn > 0 THEN
    lines := lines || jsonb_build_array(jsonb_build_object('kind', 'down', 'label_ar', 'الدفعة المقدمة', 'label_en', 'Down payment', 'due_date', start_on, 'amount', round(deal * dn / 100, 2)));
  END IF;
  IF du > 0 THEN
    part := round(deal * du / 100, 2); each_ := trunc(part / nd, 2);
    FOR i IN 1..nd::int LOOP
      lines := lines || jsonb_build_array(jsonb_build_object('kind', 'during', 'label_ar', 'دفعة أثناء الإنشاء ' || i, 'label_en', 'Construction instalment ' || i,
        'due_date', (start_on + make_interval(months => months::int * i))::date, 'amount', CASE WHEN i = nd::int THEN part - each_ * (nd - 1) ELSE each_ END));
    END LOOP;
  END IF;
  IF ho > 0 THEN
    lines := lines || jsonb_build_array(jsonb_build_object('kind', 'handover', 'label_ar', 'عند التسليم', 'label_en', 'On handover', 'due_date', hand_on, 'amount', round(deal * ho / 100, 2)));
  END IF;
  IF af > 0 THEN
    part := round(deal * af / 100, 2); each_ := trunc(part / na, 2);
    FOR i IN 1..na::int LOOP
      lines := lines || jsonb_build_array(jsonb_build_object('kind', 'after', 'label_ar', 'بعد التسليم ' || i, 'label_en', 'After handover ' || i,
        'due_date', (hand_on + make_interval(months => months::int * i))::date, 'amount', CASE WHEN i = na::int THEN part - each_ * (na - 1) ELSE each_ END));
    END LOOP;
  END IF;

  -- The parts rounded on their own; the last line takes any cent left, then the fee comes off.
  SELECT sum((x->>'amount')::numeric) INTO total FROM jsonb_array_elements(lines) x;
  lines := jsonb_set(lines, ARRAY[(jsonb_array_length(lines) - 1)::text, 'amount'],
    to_jsonb((lines->(jsonb_array_length(lines) - 1)->>'amount')::numeric + (deal - total)));
  left_ := fee;
  FOR l IN SELECT value FROM jsonb_array_elements(lines) LOOP
    amt := (l->>'amount')::numeric;
    cut := least(left_, amt);
    left_ := left_ - cut;
    IF amt - cut > 0 THEN kept := kept || jsonb_build_array(l || jsonb_build_object('amount', amt - cut)); END IF;
  END LOOP;
  RETURN jsonb_build_object('rows', kept, 'deal_value', deal, 'fee_deducted', fee, 'target', deal - fee,
    'plan', jsonb_build_object('index', idx::int, 'row', plan, 'start_date', start_on, 'handover_date', hand_on, 'interval_months', months::int,
      'during_count', nd::int, 'after_count', na::int));
END $$;

-- ---------------------------------------------------------------- reads
CREATE FUNCTION public.app_collection_rules() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NOT (app_private.is_foundation_administrator() OR app_private.has('sales', 'collections.settings') OR app_private.has('sales', 'collections.view')) THEN
    RAISE EXCEPTION 'permission_required: collections.settings' USING ERRCODE = 'WS403';
  END IF;
  RETURN app_private.collection_rules(app_private.workspace_of_kind('sales'));
END $$;

-- Everything due and overdue in the caller's scope. Filters narrow the rows and the totals
-- together; p_window narrows only the rows (the cards keep the whole picture). Paged, with
-- the full count, so nothing is dropped silently.
CREATE FUNCTION public.app_collection_list(p_project uuid DEFAULT NULL, p_owner uuid DEFAULT NULL, p_window text DEFAULT 'open',
  p_limit integer DEFAULT 200, p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ws uuid := app_private.workspace_of_kind('sales'); today date := app_private.commerce_today(); scope text; everyone boolean;
  seen app_private.instalment_line[]; filtered app_private.instalment_line[]; total integer; out jsonb;
BEGIN
  PERFORM app_private.commerce_require('collections.view');
  p_window := coalesce(p_window, 'open');
  IF p_window NOT IN ('open', 'overdue', 'next_30') THEN RAISE EXCEPTION 'unknown_window: Unknown view' USING ERRCODE = 'WS422'; END IF;
  scope := app_private.can('sales', 'collections.view');
  everyone := app_private.is_foundation_administrator() OR scope = 'all';
  SELECT array_agg(l) INTO seen FROM app_private.instalment_lines(ws, today) l
   WHERE l.active AND (everyone OR l.client_id::text IN (SELECT app_private.sales_scope_client_ids('collections.view')));
  SELECT array_agg(l) INTO filtered FROM unnest(coalesce(seen, '{}'::app_private.instalment_line[])) l
   WHERE (p_project IS NULL OR l.project_id = p_project) AND (p_owner IS NULL OR l.owner_id = p_owner);
  WITH picked AS (
    SELECT l.* FROM unnest(coalesce(filtered, '{}'::app_private.instalment_line[])) l
     WHERE l.status IN ('due', 'partly_paid', 'overdue')
       AND (p_window = 'open' OR (p_window = 'overdue' AND l.status = 'overdue') OR (p_window = 'next_30' AND l.due_date <= today + 30))),
  page AS (SELECT * FROM picked ORDER BY due_date, id LIMIT least(greatest(coalesce(p_limit, 200), 1), 500) OFFSET greatest(coalesce(p_offset, 0), 0))
  SELECT (SELECT count(*) FROM picked), coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'reservation_id', p.reservation_id, 'kind', p.kind,
      'label_ar', p.label_ar, 'label_en', p.label_en, 'due_date', p.due_date, 'amount', p.amount, 'paid', p.paid, 'outstanding', p.outstanding,
      'status', p.status, 'days_late', p.days_late, 'reservation_number', t.data->>'reservation_number',
      'client', jsonb_build_object('id', c.id, 'name', coalesce(c.data->>'client_name', c.data->>'name', c.data->>'name_en'),
        'phone', coalesce(c.data->>'phone_number', c.data->>'client_phone', c.data->>'phone', c.data->>'mobile')),
      'project', jsonb_build_object('id', pr.id, 'name', pr.data->>'project_name'),
      'unit', jsonb_build_object('id', u.id, 'number', u.data->>'unit_number'),
      'owner', jsonb_build_object('id', o.id, 'name_ar', o.name_ar, 'name_en', o.name_en))
    ORDER BY p.due_date, p.id), '[]'::jsonb)
    INTO total, out
    FROM page p
    LEFT JOIN public.records t ON t.id = p.reservation_id LEFT JOIN public.records c ON c.id = p.client_id
    LEFT JOIN public.records pr ON pr.id = p.project_id LEFT JOIN public.records u ON u.id = p.unit_id
    LEFT JOIN public.users o ON o.id = p.owner_id;
  RETURN jsonb_build_object('total', coalesce(total, 0), 'rows', out, 'totals', app_private.collection_totals(filtered),
    'scope', CASE WHEN everyone THEN 'all' ELSE scope END, 'rules', app_private.collection_rules(ws),
    'projects', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name) ORDER BY x.name, x.id) FROM
      (SELECT DISTINCT r.id, r.data->>'project_name' AS name FROM unnest(coalesce(seen, '{}'::app_private.instalment_line[])) l JOIN public.records r ON r.id = l.project_id) x), '[]'::jsonb),
    'owners', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'name_ar', x.name_ar, 'name_en', x.name_en) ORDER BY x.name_en, x.id) FROM
      (SELECT DISTINCT u.id, u.name_ar, u.name_en FROM unnest(coalesce(seen, '{}'::app_private.instalment_line[])) l JOIN public.users u ON u.id = l.owner_id) x), '[]'::jsonb));
END $$;

-- One deal's schedule for the deal panel: lines, payments and the same totals.
CREATE FUNCTION public.app_deal_schedule(p_tx uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ws uuid := app_private.workspace_of_kind('sales'); today date := app_private.commerce_today(); rules jsonb := app_private.collection_rules(ws);
  rm uuid := (SELECT id FROM public.models WHERE name = 'reservations'); tx public.records; s public.app_instalment_schedules;
  lines app_private.instalment_line[]; deal numeric; fee numeric; plans jsonb;
BEGIN
  PERFORM app_private.commerce_require('collections.view');
  SELECT * INTO tx FROM public.records WHERE id = p_tx AND model_id = rm;
  IF tx.id IS NULL OR NOT app_private.sales_client_scope(app_private.inventory_id(tx.data->'client_id'), 'collections.view') THEN
    RAISE EXCEPTION 'deal_not_found: This deal is not available' USING ERRCODE = 'WS404';
  END IF;
  SELECT * INTO s FROM public.app_instalment_schedules WHERE reservation_id = p_tx;
  SELECT array_agg(l ORDER BY l.position) INTO lines FROM app_private.instalment_lines(ws, today, p_tx) l;
  deal := app_private.commerce_num(tx.data->>'agreed_price');
  fee := CASE WHEN (rules->>'deduct_reservation_fee')::boolean THEN coalesce(app_private.commerce_num(tx.data->>'reservation_amount'), 0) ELSE 0 END;
  SELECT CASE WHEN jsonb_typeof(u.data->'payment_plans') = 'array' THEN u.data->'payment_plans' ELSE '[]'::jsonb END INTO plans
    FROM public.records u WHERE u.id = app_private.inventory_id(tx.data->'unit_id');
  RETURN jsonb_build_object(
    'reservation', jsonb_build_object('id', tx.id, 'status', tx.data->>'reservation_status', 'handover_planned_date', tx.data->>'handover_planned_date'),
    'deal_value', deal, 'fee_deducted', coalesce(s.fee_deducted, fee), 'target', coalesce(s.deal_value - s.fee_deducted, deal - fee),
    'schedule', CASE WHEN s.id IS NOT NULL THEN jsonb_build_object('id', s.id, 'source', s.source, 'version', s.version, 'updated_at', s.updated_at) END,
    'totals', app_private.collection_totals(lines),
    'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('id', l.id, 'kind', l.kind, 'label_ar', l.label_ar, 'label_en', l.label_en, 'due_date', l.due_date,
        'amount', l.amount, 'paid', l.paid, 'outstanding', l.outstanding, 'status', l.status, 'days_late', l.days_late,
        'waive_reason', (SELECT i.waive_reason FROM public.app_instalments i WHERE i.id = l.id),
        'payments', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'amount', x.amount, 'paid_on', x.paid_on, 'method', x.method, 'reference', x.reference,
            'receipt_file_id', x.receipt_file_id, 'recorded_at', x.recorded_at, 'voided_at', x.voided_at, 'void_reason', x.void_reason,
            'by_ar', u.name_ar, 'by_en', u.name_en) ORDER BY x.recorded_at, x.id)
          FROM public.app_instalment_payments x LEFT JOIN public.users u ON u.id = x.recorded_by WHERE x.instalment_id = l.id), '[]'::jsonb))
      ORDER BY l.position) FROM unnest(coalesce(lines, '{}'::app_private.instalment_line[])) l), '[]'::jsonb),
    'plans', coalesce(plans, '[]'::jsonb), 'rules', rules);
END $$;

-- ---------------------------------------------------------------- writes
CREATE FUNCTION public.app_collection_action(p_action text, p_reservation uuid, p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ws uuid := app_private.workspace_of_kind('sales'); p jsonb := coalesce(p_payload, '{}'::jsonb); rules jsonb := app_private.collection_rules(ws);
  today date := app_private.commerce_today(); actor uuid := app_private.sales_actor(); rm uuid := (SELECT id FROM public.models WHERE name = 'reservations');
  key_ text; tx public.records; client uuid; st text; s public.app_instalment_schedules; inst public.app_instalments; line app_private.instalment_line;
  pay public.app_instalment_payments; v jsonb; rows_ jsonb; total numeric := 0; deal numeric; fee numeric; amt numeric; due date; n integer := 0; rid uuid; prior uuid;
  paid_sum numeric; kept uuid[] := '{}'; source_ text; ver numeric; method_ text; method_row jsonb; ref text; file_ uuid; req uuid; on_ date; reason text;
  kind_ text; label_a text; label_e text;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  key_ := CASE p_action WHEN 'schedule_preview' THEN 'collections.schedule' WHEN 'schedule_save' THEN 'collections.schedule'
    WHEN 'payment_record' THEN 'collections.record' WHEN 'payment_void' THEN 'collections.void'
    WHEN 'waive' THEN 'collections.waive' WHEN 'unwaive' THEN 'collections.waive' END;
  IF key_ IS NULL THEN RAISE EXCEPTION 'unknown_action: Unknown action' USING ERRCODE = 'WS422'; END IF;
  PERFORM app_private.commerce_require(key_);
  -- Read, not locked: a lock here would cross the commercial lock order (unit, then
  -- reservation). A cancellation landing at this instant leaves the payment on record,
  -- on a closed schedule, for the refund.
  SELECT * INTO tx FROM public.records WHERE id = p_reservation AND model_id = rm;
  client := app_private.inventory_id(tx.data->'client_id');
  IF tx.id IS NULL OR NOT app_private.sales_client_scope(client, 'collections.view') THEN
    RAISE EXCEPTION 'deal_not_found: This deal is not available' USING ERRCODE = 'WS404';
  END IF;
  st := tx.data->>'reservation_status';
  IF st = 'draft' THEN RAISE EXCEPTION 'confirm_first: Confirm the reservation first' USING ERRCODE = 'WS409'; END IF;
  -- A closed schedule takes nothing new, but a wrong payment on it can still be put right.
  IF st NOT IN ('confirmed', 'sold') AND p_action <> 'payment_void' THEN
    RAISE EXCEPTION 'reservation_closed: This reservation is cancelled or expired' USING ERRCODE = 'WS409';
  END IF;

  IF p_action = 'schedule_preview' THEN
    RETURN app_private.instalment_plan_preview(tx, p, rules, today);

  ELSIF p_action = 'schedule_save' THEN
    rows_ := p->'rows';
    IF jsonb_typeof(rows_) IS DISTINCT FROM 'array' OR jsonb_array_length(rows_) NOT BETWEEN 1 AND 240 THEN
      RAISE EXCEPTION 'schedule_rows: A schedule has 1 to 240 instalments' USING ERRCODE = 'WS422';
    END IF;
    source_ := coalesce(nullif(p->>'source', ''), 'manual');
    IF source_ NOT IN ('plan', 'manual') THEN RAISE EXCEPTION 'schedule_source: Choose how the schedule was made' USING ERRCODE = 'WS422'; END IF;
    deal := app_private.commerce_num(tx.data->>'agreed_price');
    IF deal IS NULL OR deal <= 0 THEN RAISE EXCEPTION 'no_deal_value: The reservation has no deal value' USING ERRCODE = 'WS409'; END IF;
    fee := CASE WHEN (rules->>'deduct_reservation_fee')::boolean THEN coalesce(app_private.commerce_num(tx.data->>'reservation_amount'), 0) ELSE 0 END;
    FOR v IN SELECT value FROM jsonb_array_elements(rows_) LOOP
      amt := app_private.commerce_num(v->>'amount');
      due := app_private.commerce_date(v->>'due_date');
      IF amt IS NULL OR amt <= 0 OR amt >= 1e12 OR amt <> round(amt, 2) THEN RAISE EXCEPTION 'schedule_amount: Each instalment needs an amount in SAR, with at most two decimals' USING ERRCODE = 'WS422'; END IF;
      IF due IS NULL THEN RAISE EXCEPTION 'schedule_date: Each instalment needs a due date' USING ERRCODE = 'WS422'; END IF;
      IF coalesce(v->>'kind', 'custom') NOT IN ('down', 'during', 'handover', 'after', 'custom') THEN RAISE EXCEPTION 'schedule_rows: Unknown instalment kind' USING ERRCODE = 'WS422'; END IF;
      total := total + amt;
    END LOOP;
    IF (rules->>'schedule_must_match_deal')::boolean AND total <> deal - fee THEN
      RAISE EXCEPTION 'schedule_total: The instalments add up to %, and the deal needs %', total, deal - fee USING ERRCODE = 'WS422';
    END IF;

    SELECT * INTO s FROM public.app_instalment_schedules WHERE reservation_id = tx.id FOR UPDATE;
    IF s.id IS NULL THEN
      -- The row's references touch the unit and the reservation: the unit first.
      PERFORM 1 FROM public.records u WHERE u.id = app_private.inventory_id(tx.data->'unit_id') FOR KEY SHARE;
      INSERT INTO public.app_instalment_schedules(workspace_id, reservation_id, client_id, project_id, unit_id, source, plan, deal_value, fee_deducted, created_by, updated_by)
      VALUES (ws, tx.id, client, coalesce(app_private.inventory_id(tx.data->'project_master_id'), app_private.inventory_id(tx.data->'project_id')),
        app_private.inventory_id(tx.data->'unit_id'), source_, CASE WHEN jsonb_typeof(p->'plan') = 'object' THEN p->'plan' END, deal, fee, actor, actor)
      ON CONFLICT (reservation_id) DO NOTHING RETURNING * INTO s;
      IF s.id IS NULL THEN RAISE EXCEPTION 'stale: Someone else changed this; reload it first' USING ERRCODE = 'WS409'; END IF;
    ELSE
      ver := app_private.commerce_num(p->>'expected_version');
      IF ver IS NULL OR ver <> s.version THEN RAISE EXCEPTION 'stale: Someone else changed this; reload it first' USING ERRCODE = 'WS409'; END IF;
      UPDATE public.app_instalment_schedules SET source = source_, plan = CASE WHEN jsonb_typeof(p->'plan') = 'object' THEN p->'plan' END, deal_value = deal, fee_deducted = fee,
        version = version + 1, updated_by = actor, updated_at = now() WHERE id = s.id RETURNING * INTO s;
    END IF;

    -- Saved in date order. A line with money on it can move but never drop below what was paid.
    FOR v IN SELECT x.value FROM jsonb_array_elements(rows_) WITH ORDINALITY x(value, ord) ORDER BY (x.value->>'due_date')::date, x.ord LOOP
      n := n + 1;
      amt := app_private.commerce_num(v->>'amount');
      due := app_private.commerce_date(v->>'due_date');
      kind_ := coalesce(v->>'kind', 'custom');
      label_a := left(coalesce(nullif(btrim(coalesce(v->>'label_ar', '')), ''), nullif(btrim(coalesce(v->>'label_en', '')), ''), 'دفعة ' || n), 120);
      label_e := left(coalesce(nullif(btrim(coalesce(v->>'label_en', '')), ''), nullif(btrim(coalesce(v->>'label_ar', '')), ''), 'Instalment ' || n), 120);
      rid := app_private.lz_uuid(v->>'id');
      IF rid IS NOT NULL THEN
        SELECT * INTO inst FROM public.app_instalments WHERE id = rid AND schedule_id = s.id FOR UPDATE;
        IF inst.id IS NULL THEN RAISE EXCEPTION 'stale: Someone else changed this; reload it first' USING ERRCODE = 'WS409'; END IF;
        SELECT coalesce(sum(x.amount), 0) INTO paid_sum FROM public.app_instalment_payments x WHERE x.instalment_id = rid AND x.voided_at IS NULL;
        IF amt < paid_sum THEN RAISE EXCEPTION 'amount_below_paid: An instalment cannot be less than what was paid on it' USING ERRCODE = 'WS422'; END IF;
        UPDATE public.app_instalments SET position = n, kind = kind_, label_ar = label_a, label_en = label_e, due_date = due, amount = amt, updated_at = now() WHERE id = rid;
      ELSE
        INSERT INTO public.app_instalments(schedule_id, position, kind, label_ar, label_en, due_date, amount)
        VALUES (s.id, n, kind_, label_a, label_e, due, amt) RETURNING id INTO rid;
      END IF;
      kept := kept || rid;
    END LOOP;
    IF EXISTS (SELECT 1 FROM public.app_instalments i JOIN public.app_instalment_payments x ON x.instalment_id = i.id WHERE i.schedule_id = s.id AND NOT i.id = ANY (kept)) THEN
      RAISE EXCEPTION 'row_has_payments: An instalment with payments cannot be removed' USING ERRCODE = 'WS409';
    END IF;
    DELETE FROM public.app_instalments WHERE schedule_id = s.id AND NOT id = ANY (kept);
    PERFORM app_private.commerce_log('schedule', s.id, 'schedule_saved', tx.id, jsonb_build_object('source', source_, 'instalments', n, 'total', total,
      'deal_value', deal, 'fee_deducted', fee, 'version', s.version));
    RETURN jsonb_build_object('ok', true, 'schedule_id', s.id, 'version', s.version);
  END IF;

  -- The rest act on one line of this reservation's schedule.
  rid := app_private.lz_uuid(p->>'instalment_id');
  IF p_action = 'payment_void' THEN
    SELECT * INTO pay FROM public.app_instalment_payments WHERE id = app_private.lz_uuid(p->>'payment_id');
    rid := pay.instalment_id;
  END IF;
  SELECT i.* INTO inst FROM public.app_instalments i JOIN public.app_instalment_schedules h ON h.id = i.schedule_id
   WHERE i.id = rid AND h.reservation_id = tx.id FOR UPDATE OF i;
  IF inst.id IS NULL THEN RAISE EXCEPTION 'instalment_not_found: This instalment no longer exists' USING ERRCODE = 'WS404'; END IF;
  SELECT l.* INTO line FROM app_private.instalment_lines(ws, today, tx.id) l WHERE l.id = inst.id;

  IF p_action = 'payment_record' THEN
    req := app_private.lz_uuid(p->>'request_id');
    IF req IS NOT NULL THEN
      SELECT x.id INTO prior FROM public.app_instalment_payments x WHERE x.request_id = req;
      IF prior IS NOT NULL THEN RETURN jsonb_build_object('ok', true, 'payment_id', prior, 'replayed', true); END IF;
    END IF;
    IF line.status IN ('paid', 'waived') THEN RAISE EXCEPTION 'instalment_settled: This instalment is already settled' USING ERRCODE = 'WS409'; END IF;
    amt := app_private.commerce_num(p->>'amount');
    IF amt IS NULL OR amt <= 0 OR amt <> round(amt, 2) THEN RAISE EXCEPTION 'payment_amount: Write the amount in SAR, with at most two decimals' USING ERRCODE = 'WS422'; END IF;
    IF amt > line.outstanding THEN RAISE EXCEPTION 'payment_over: The payment is more than what is left on this instalment (%)', line.outstanding USING ERRCODE = 'WS422'; END IF;
    on_ := app_private.commerce_date(p->>'paid_on');
    IF on_ IS NULL THEN RAISE EXCEPTION 'payment_date: Choose the payment date' USING ERRCODE = 'WS422'; END IF;
    IF on_ > today THEN RAISE EXCEPTION 'date_future: The date cannot be in the future' USING ERRCODE = 'WS422'; END IF;
    method_ := p->>'method';
    SELECT m.value INTO method_row FROM jsonb_array_elements(rules->'payment_methods') m WHERE m.value->>'value' = method_;
    IF method_row IS NULL THEN RAISE EXCEPTION 'payment_method: Choose how it was paid' USING ERRCODE = 'WS422'; END IF;
    ref := nullif(left(btrim(coalesce(p->>'reference', '')), 120), '');
    IF ref IS NULL AND coalesce((method_row->>'needs_reference')::boolean, false) THEN
      RAISE EXCEPTION 'payment_reference: This payment method needs a reference' USING ERRCODE = 'WS422';
    END IF;
    IF nullif(p->>'receipt_file_id', '') IS NOT NULL THEN
      file_ := app_private.lz_uuid(p->>'receipt_file_id');
      IF file_ IS NULL OR NOT EXISTS (SELECT 1 FROM public.files f WHERE f.id = file_ AND f.record_id = tx.id) THEN
        RAISE EXCEPTION 'receipt_missing: Upload the receipt again' USING ERRCODE = 'WS422';
      END IF;
    END IF;
    INSERT INTO public.app_instalment_payments(instalment_id, amount, paid_on, method, reference, receipt_file_id, request_id, recorded_by)
    VALUES (inst.id, amt, on_, method_, ref, file_, req, actor) RETURNING * INTO pay;
    PERFORM app_private.commerce_log('payment', pay.id, 'payment_recorded', tx.id, jsonb_build_object('instalment_id', inst.id, 'amount', amt, 'paid_on', on_, 'method', method_, 'reference', ref, 'receipt_file_id', file_));
    RETURN jsonb_build_object('ok', true, 'payment_id', pay.id);

  ELSIF p_action = 'payment_void' THEN
    SELECT * INTO pay FROM public.app_instalment_payments WHERE id = pay.id FOR UPDATE;
    IF pay.voided_at IS NOT NULL THEN RAISE EXCEPTION 'payment_voided: This payment was already reversed' USING ERRCODE = 'WS409'; END IF;
    reason := nullif(left(btrim(coalesce(p->>'reason', '')), 500), '');
    IF reason IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
    UPDATE public.app_instalment_payments SET voided_at = now(), voided_by = actor, void_reason = reason WHERE id = pay.id;
    PERFORM app_private.commerce_log('payment', pay.id, 'payment_voided', tx.id, jsonb_build_object('instalment_id', inst.id, 'amount', pay.amount, 'reason', reason));
    RETURN jsonb_build_object('ok', true);

  ELSIF p_action = 'waive' THEN
    IF line.status IN ('paid', 'waived') THEN RAISE EXCEPTION 'instalment_settled: This instalment is already settled' USING ERRCODE = 'WS409'; END IF;
    reason := nullif(left(btrim(coalesce(p->>'reason', '')), 500), '');
    IF reason IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
    UPDATE public.app_instalments SET waived_at = now(), waived_by = actor, waive_reason = reason, updated_at = now() WHERE id = inst.id;
    PERFORM app_private.commerce_log('instalment', inst.id, 'instalment_waived', tx.id, jsonb_build_object('amount', inst.amount, 'paid', line.paid, 'reason', reason));
    RETURN jsonb_build_object('ok', true);

  ELSE -- unwaive
    IF inst.waived_at IS NULL THEN RAISE EXCEPTION 'instalment_not_waived: This instalment is not waived' USING ERRCODE = 'WS409'; END IF;
    UPDATE public.app_instalments SET waived_at = NULL, waived_by = NULL, waive_reason = NULL, updated_at = now() WHERE id = inst.id;
    PERFORM app_private.commerce_log('instalment', inst.id, 'instalment_unwaived', tx.id, jsonb_build_object('amount', inst.amount, 'reason_was', inst.waive_reason));
    RETURN jsonb_build_object('ok', true);
  END IF;
END $$;

CREATE FUNCTION public.app_collection_rules_save(p_rules jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ws uuid := app_private.workspace_of_kind('sales'); actor uuid := app_private.sales_actor(); rules jsonb;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  PERFORM app_private.commerce_require('collections.settings');
  rules := app_private.collection_rules_normalize(coalesce(p_rules, '{}'::jsonb));
  UPDATE public.app_workspaces SET settings = settings || jsonb_build_object('collections', rules), updated_at = now() WHERE id = ws;
  INSERT INTO public.app_access_audit(actor_user_id, workspace_id, action, payload) VALUES (actor, ws, 'collection_rules_save', rules);
  PERFORM app_private.commerce_log('rules', ws, 'collection_rules_saved', NULL, rules);
  RETURN rules;
END $$;

REVOKE ALL ON FUNCTION app_private.collection_rules(uuid), app_private.collection_days(jsonb), app_private.collection_rules_normalize(jsonb),
  app_private.instalment_status(numeric, numeric, date, boolean, boolean, date, integer), app_private.instalment_lines(uuid, date, uuid),
  app_private.collection_totals(app_private.instalment_line[]), app_private.instalment_plan_preview(public.records, jsonb, jsonb, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_collection_rules(), public.app_collection_list(uuid, uuid, text, integer, integer), public.app_deal_schedule(uuid),
  public.app_collection_action(text, uuid, jsonb), public.app_collection_rules_save(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_collection_rules(), public.app_collection_list(uuid, uuid, text, integer, integer), public.app_deal_schedule(uuid),
  public.app_collection_action(text, uuid, jsonb), public.app_collection_rules_save(jsonb) TO authenticated;

COMMIT;

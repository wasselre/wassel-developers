-- Broker registration and commission (owner, 2026-11-01; docs/sales/brokers-and-collections.md).
--
-- Additive. Staff keep a broker directory and register a client for a project on a
-- broker's behalf (a broker-facing portal is out of scope). When a reservation is
-- confirmed for a client registered for that project, a commission is created from the
-- deal value: pending → approved → paid, or cancelled. A cancelled or expired reservation
-- cancels an unpaid commission; a paid one stays paid and is shown as needing attention.
--
-- Rules are workspace settings (app_workspaces.settings->'brokers'), never code: how long
-- a registration stays valid, whether a client may have more than one broker, and the
-- default commission percent.
--
-- Every table is written only through the checked RPCs below, which refuse with WS4xx
-- codes and log to app_commerce_log. Who approves and who pays are separate permissions.
-- Commission steps stay off the deal's timeline: a person can see a deal without holding
-- commissions.view. That also keeps these writes from waiting on the unit's row, which a
-- cancellation holds while it comes to close the commission.

BEGIN;
SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------- permissions
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('brokers.view', 'sales', false, false, 'See the broker directory', 'عرض دليل الوسطاء', 50),
  ('brokers.manage', 'sales', false, false, 'Add and edit brokers', 'إضافة الوسطاء وتعديلهم', 51),
  ('brokers.registrations.view', 'sales', true, false, 'See broker registrations', 'عرض تسجيلات الوسطاء', 52),
  ('brokers.registrations.manage', 'sales', false, false, 'Register clients for brokers and end registrations', 'تسجيل العملاء للوسطاء وإنهاء التسجيل', 53),
  ('brokers.settings', 'sales', false, false, 'Change the broker and commission rules', 'تعديل قواعد الوسطاء والعمولات', 54),
  ('commissions.view', 'sales', true, false, 'See broker commissions', 'عرض عمولات الوسطاء', 55),
  ('commissions.approve', 'sales', false, false, 'Approve commissions', 'اعتماد العمولات', 56),
  ('commissions.pay', 'sales', false, false, 'Mark commissions as paid', 'تسجيل صرف العمولات', 57),
  ('commissions.cancel', 'sales', false, false, 'Cancel an unpaid commission', 'إلغاء عمولة لم تُصرف', 58)
ON CONFLICT (key) DO NOTHING;

-- The Sales Manager holds everything. Agents and customer service read the directory;
-- agents see and enter registrations for their own clients. Roles change this in settings.
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT r.id, g.key, g.scope
  FROM (VALUES
    ('manager', 'brokers.view', 'all'), ('manager', 'brokers.manage', 'all'),
    ('manager', 'brokers.registrations.view', 'all'), ('manager', 'brokers.registrations.manage', 'all'),
    ('manager', 'brokers.settings', 'all'), ('manager', 'commissions.view', 'all'),
    ('manager', 'commissions.approve', 'all'), ('manager', 'commissions.pay', 'all'), ('manager', 'commissions.cancel', 'all'),
    ('agent', 'brokers.view', 'all'), ('agent', 'brokers.registrations.view', 'own'), ('agent', 'brokers.registrations.manage', 'all'),
    ('customer_service', 'brokers.view', 'all'), ('customer_service', 'brokers.registrations.view', 'all')
  ) g(role_key, key, scope)
  JOIN public.app_workspace_roles r ON r.key = g.role_key
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'sales'
ON CONFLICT (role_id, permission_key) DO NOTHING;

-- ---------------------------------------------------------------- tables
CREATE TABLE public.app_brokers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.app_workspaces(id),
  name text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 160),
  company text CHECK (char_length(company) <= 160),
  phone text NOT NULL CHECK (phone ~ '^[0-9]{8,16}$'),
  fal_licence text CHECK (char_length(fal_licence) BETWEEN 1 AND 40),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'inactive')),
  -- NULL follows the workspace's default commission.
  commission_percent numeric(6,3) CHECK (commission_percent BETWEEN 0 AND 100),
  version integer NOT NULL DEFAULT 1,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX app_brokers_phone ON public.app_brokers(workspace_id, phone);
CREATE UNIQUE INDEX app_brokers_fal ON public.app_brokers(workspace_id, lower(fal_licence)) WHERE fal_licence IS NOT NULL;

CREATE TABLE public.app_broker_registrations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.app_workspaces(id),
  broker_id uuid NOT NULL REFERENCES public.app_brokers(id),
  client_id uuid NOT NULL REFERENCES public.records(id),
  project_id uuid NOT NULL REFERENCES public.records(id),
  -- Expiry is worked out from expires_at, never stored as a status.
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'ended')),
  registered_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  note text CHECK (char_length(note) <= 500),
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  ended_at timestamptz,
  ended_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  end_reason text CHECK (char_length(end_reason) <= 500));
CREATE UNIQUE INDEX app_broker_registrations_one_active ON public.app_broker_registrations(broker_id, client_id, project_id) WHERE status = 'active';
CREATE INDEX app_broker_registrations_client ON public.app_broker_registrations(client_id, project_id) WHERE status = 'active';
CREATE INDEX app_broker_registrations_broker ON public.app_broker_registrations(broker_id, registered_at DESC);

CREATE TABLE public.app_commissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.app_workspaces(id),
  reservation_id uuid NOT NULL UNIQUE REFERENCES public.records(id),
  registration_id uuid NOT NULL REFERENCES public.app_broker_registrations(id),
  broker_id uuid NOT NULL REFERENCES public.app_brokers(id),
  client_id uuid NOT NULL REFERENCES public.records(id),
  project_id uuid NOT NULL REFERENCES public.records(id),
  unit_id uuid REFERENCES public.records(id),
  -- Frozen at confirmation: later changes to the broker or the rules do not move it.
  deal_value numeric(14,2) NOT NULL CHECK (deal_value > 0),
  percent numeric(6,3) NOT NULL CHECK (percent BETWEEN 0 AND 100),
  amount numeric(14,2) NOT NULL CHECK (amount >= 0),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'paid', 'cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  approved_at timestamptz,
  approved_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  paid_at timestamptz,
  paid_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  paid_on date,
  payment_reference text CHECK (char_length(payment_reference) <= 120),
  cancelled_at timestamptz,
  cancelled_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  cancel_reason text CHECK (char_length(cancel_reason) <= 500));
CREATE INDEX app_commissions_status ON public.app_commissions(workspace_id, status, created_at DESC);
CREATE INDEX app_commissions_broker ON public.app_commissions(broker_id, created_at DESC);
CREATE INDEX app_commissions_registration ON public.app_commissions(registration_id);

-- Append-only: who did what to brokers, registrations, commissions, schedules and payments.
CREATE TABLE public.app_commerce_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  workspace_id uuid,
  actor_id uuid,
  entity text NOT NULL CHECK (entity IN ('broker', 'registration', 'commission', 'schedule', 'instalment', 'payment', 'rules')),
  entity_id uuid,
  action text NOT NULL,
  reservation_id uuid,
  details jsonb NOT NULL DEFAULT '{}');
CREATE INDEX app_commerce_log_entity ON public.app_commerce_log(entity, entity_id, at DESC);
CREATE INDEX app_commerce_log_reservation ON public.app_commerce_log(reservation_id, at DESC) WHERE reservation_id IS NOT NULL;

CREATE FUNCTION app_private.commerce_log_immutable() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN RAISE EXCEPTION 'commerce_log_immutable: The log cannot be changed' USING ERRCODE = 'WS403'; END $$;
CREATE TRIGGER app_commerce_log_immutable BEFORE UPDATE OR DELETE ON public.app_commerce_log
  FOR EACH ROW EXECUTE FUNCTION app_private.commerce_log_immutable();

-- Row security on, no grants: browsers read through the scoped RPCs and never write.
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['app_brokers', 'app_broker_registrations', 'app_commissions', 'app_commerce_log'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
  END LOOP;
  REVOKE ALL ON SEQUENCE public.app_commerce_log_id_seq FROM PUBLIC, anon, authenticated;
END $$;

-- ---------------------------------------------------------------- helpers
-- Refusals carry a stable code before the colon (src/lib/commerce/errors.ts words them).
CREATE FUNCTION app_private.commerce_require(p_key text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NOT (app_private.is_foundation_administrator() OR app_private.has('sales', p_key)) THEN
    RAISE EXCEPTION 'permission_required: %', p_key USING ERRCODE = 'WS403';
  END IF;
END $$;

-- A number or date from a payload; NULL when it is not one.
CREATE FUNCTION app_private.commerce_num(p text) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE v numeric;
BEGIN
  v := nullif(btrim(coalesce(p, '')), '')::numeric;
  IF v = 'NaN'::numeric THEN RETURN NULL; END IF;
  RETURN v;
EXCEPTION WHEN OTHERS THEN RETURN NULL;
END $$;

CREATE FUNCTION app_private.commerce_date(p text) RETURNS date
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF coalesce(p, '') !~ '^\d{4}-\d{2}-\d{2}' THEN RETURN NULL; END IF;
  RETURN left(p, 10)::date;
EXCEPTION WHEN OTHERS THEN RETURN NULL;
END $$;

CREATE FUNCTION app_private.commerce_today() RETURNS date
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT (now() AT TIME ZONE app_private.ws_tz(app_private.workspace_of_kind('sales')))::date $$;

-- The one log. A person's schedule or payment step also lands on the deal's timeline, by
-- name only. Commission steps do not (see the top), nor do the reminder step's: it runs
-- holding the sales lock, and a timeline row waits on the unit's row.
CREATE FUNCTION app_private.commerce_log(p_entity text, p_entity_id uuid, p_action text, p_reservation uuid DEFAULT NULL, p_details jsonb DEFAULT '{}', p_system boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE actor uuid := CASE WHEN p_system THEN NULL ELSE app_private.sales_actor() END; unit uuid; st text;
BEGIN
  INSERT INTO public.app_commerce_log(workspace_id, actor_id, entity, entity_id, action, reservation_id, details)
  VALUES (app_private.workspace_of_kind('sales'), actor, p_entity, p_entity_id, p_action, p_reservation, coalesce(p_details, '{}'));
  IF p_reservation IS NOT NULL AND NOT p_system AND p_entity IN ('schedule', 'instalment', 'payment') THEN
    SELECT app_private.inventory_id(r.data->'unit_id') INTO unit FROM public.records r WHERE r.id = p_reservation;
    IF unit IS NOT NULL THEN
      SELECT r.data->>'unit_status' INTO st FROM public.records r WHERE r.id = unit;
      INSERT INTO public.app_inventory_events(unit_id, transaction_id, action, before_status, after_status, actor_id)
      VALUES (unit, p_reservation, p_action, st, st, actor);
    END IF;
  END IF;
END $$;

-- The workspace's rules with the product defaults under them.
CREATE FUNCTION app_private.broker_rules(p_ws uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT '{"registration_valid_days": 90, "multiple_brokers": false, "default_commission_percent": 2.5}'::jsonb
      || coalesce((SELECT w.settings->'brokers' FROM public.app_workspaces w WHERE w.id = p_ws), '{}'::jsonb) $$;

CREATE FUNCTION app_private.broker_rules_normalize(p jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, app_private, pg_temp AS $$
DECLARE days numeric := app_private.commerce_num(p->>'registration_valid_days');
  pct numeric := app_private.commerce_num(p->>'default_commission_percent');
BEGIN
  IF days IS NULL OR days <> trunc(days) OR days NOT BETWEEN 1 AND 3650 THEN
    RAISE EXCEPTION 'rules_valid_days: A registration stays valid for 1 to 3650 days' USING ERRCODE = 'WS422';
  END IF;
  IF jsonb_typeof(p->'multiple_brokers') IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'rules_multiple_brokers: Choose whether a client can have more than one broker' USING ERRCODE = 'WS422';
  END IF;
  IF pct IS NULL OR pct NOT BETWEEN 0 AND 100 OR pct <> round(pct, 3) THEN
    RAISE EXCEPTION 'rules_commission: The default commission is 0 to 100 percent' USING ERRCODE = 'WS422';
  END IF;
  RETURN jsonb_build_object('registration_valid_days', days::int, 'multiple_brokers', p->'multiple_brokers', 'default_commission_percent', pct);
END $$;

-- ---------------------------------------------------------------- commissions follow the reservation
-- A registration counts when it was live as the reservation was requested or is live now,
-- so a broker does not lose a deal to the days between request and confirmation.
-- With several brokers allowed, the earliest registration earns the commission.
CREATE FUNCTION app_private.commission_create(p_tx public.records) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ws uuid := app_private.workspace_of_kind('sales');
  client uuid := app_private.inventory_id(p_tx.data->'client_id');
  project uuid := coalesce(app_private.inventory_id(p_tx.data->'project_master_id'), app_private.inventory_id(p_tx.data->'project_id'));
  base numeric := app_private.commerce_num(p_tx.data->>'agreed_price');
  reg public.app_broker_registrations; b public.app_brokers; pct numeric; made uuid;
BEGIN
  IF client IS NULL OR project IS NULL THEN RETURN NULL; END IF;
  SELECT r.* INTO reg FROM public.app_broker_registrations r
   WHERE r.workspace_id = ws AND r.client_id = client AND r.project_id = project AND r.status = 'active'
     AND r.expires_at > least(p_tx.created_at, now())
   ORDER BY r.registered_at, r.id LIMIT 1;
  IF reg.id IS NULL THEN RETURN NULL; END IF;
  IF base IS NULL OR base <= 0 THEN RAISE EXCEPTION 'The reservation has no deal value'; END IF;
  SELECT * INTO b FROM public.app_brokers WHERE id = reg.broker_id;
  pct := coalesce(b.commission_percent, (app_private.broker_rules(ws)->>'default_commission_percent')::numeric);
  INSERT INTO public.app_commissions(workspace_id, reservation_id, registration_id, broker_id, client_id, project_id, unit_id, deal_value, percent, amount)
  VALUES (ws, p_tx.id, reg.id, b.id, client, project, app_private.inventory_id(p_tx.data->'unit_id'), base, pct, round(base * pct / 100, 2))
  ON CONFLICT (reservation_id) DO NOTHING RETURNING id INTO made;
  IF made IS NOT NULL THEN
    PERFORM app_private.commerce_log('commission', made, 'commission_created', p_tx.id,
      jsonb_build_object('broker_id', b.id, 'registration_id', reg.id, 'deal_value', base, 'percent', pct, 'amount', round(base * pct / 100, 2)));
  END IF;
  RETURN made;
END $$;

-- A cancelled or expired reservation cancels what has not been paid. Money already paid is
-- a fact: it stays, the log records it and the list shows the reservation's status.
CREATE FUNCTION app_private.commission_close(p_tx public.records, p_status text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE c public.app_commissions;
BEGIN
  SELECT * INTO c FROM public.app_commissions WHERE reservation_id = p_tx.id FOR UPDATE;
  IF c.id IS NULL OR c.status = 'cancelled' THEN RETURN; END IF;
  IF c.status = 'paid' THEN
    PERFORM app_private.commerce_log('commission', c.id, 'commission_paid_reservation_closed', p_tx.id, jsonb_build_object('reservation_status', p_status));
    RETURN;
  END IF;
  UPDATE public.app_commissions SET status = 'cancelled', cancelled_at = now(), cancelled_by = app_private.sales_actor(),
    cancel_reason = 'reservation_' || p_status WHERE id = c.id;
  PERFORM app_private.commerce_log('commission', c.id, 'commission_cancelled', p_tx.id, jsonb_build_object('from', c.status, 'reason', 'reservation_' || p_status));
END $$;

-- Bookkeeping never fails the reservation: a failure is logged and raises a system alert.
CREATE FUNCTION app_private.commission_on_reservation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE st text := NEW.data->>'reservation_status';
BEGIN
  IF NEW.model_id IS DISTINCT FROM (SELECT id FROM public.models WHERE name = 'reservations') THEN RETURN NULL; END IF;
  BEGIN
    IF st = 'confirmed' THEN PERFORM app_private.commission_create(NEW);
    ELSE PERFORM app_private.commission_close(NEW, st); END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'Commission step failed for reservation %: %', NEW.id, SQLERRM;
    PERFORM app_private.lz_alert('commission_step_failed', 'error', jsonb_build_object('reservation_id', NEW.id, 'status', st, 'error', SQLERRM));
  END;
  RETURN NULL;
END $$;

CREATE TRIGGER zz_app_commission_reservation_insert AFTER INSERT ON public.records FOR EACH ROW
  WHEN (NEW.data->>'reservation_status' IN ('confirmed', 'cancelled', 'expired'))
  EXECUTE FUNCTION app_private.commission_on_reservation();
CREATE TRIGGER zz_app_commission_reservation_update AFTER UPDATE OF data ON public.records FOR EACH ROW
  WHEN ((OLD.data->>'reservation_status') IS DISTINCT FROM (NEW.data->>'reservation_status')
    AND NEW.data->>'reservation_status' IN ('confirmed', 'cancelled', 'expired'))
  EXECUTE FUNCTION app_private.commission_on_reservation();

-- ---------------------------------------------------------------- reads
-- Rules for whoever works with them, in their own settings panels.
CREATE FUNCTION public.app_broker_rules() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NOT (app_private.is_foundation_administrator() OR app_private.has('sales', 'brokers.settings') OR app_private.has('sales', 'brokers.view')
      OR app_private.has('sales', 'brokers.registrations.manage')) THEN
    RAISE EXCEPTION 'permission_required: brokers.settings' USING ERRCODE = 'WS403';
  END IF;
  RETURN app_private.broker_rules(app_private.workspace_of_kind('sales'));
END $$;

CREATE FUNCTION public.app_broker_directory() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ws uuid := app_private.workspace_of_kind('sales');
BEGIN
  PERFORM app_private.commerce_require('brokers.view');
  RETURN jsonb_build_object('rules', app_private.broker_rules(ws),
    'brokers', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'company', b.company, 'phone', b.phone,
        'fal_licence', b.fal_licence, 'status', b.status, 'commission_percent', b.commission_percent, 'version', b.version,
        'updated_at', b.updated_at,
        'live_registrations', (SELECT count(*) FROM public.app_broker_registrations r WHERE r.broker_id = b.id AND r.status = 'active' AND r.expires_at > now()))
      ORDER BY b.name, b.id) FROM public.app_brokers b WHERE b.workspace_id = ws), '[]'::jsonb));
END $$;

CREATE FUNCTION public.app_broker_registration_list(p_broker uuid DEFAULT NULL, p_project uuid DEFAULT NULL, p_state text DEFAULT NULL,
  p_limit integer DEFAULT 200, p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ws uuid := app_private.workspace_of_kind('sales');
  everyone boolean; can_manage boolean; out jsonb; total integer; pm uuid := (SELECT id FROM public.models WHERE name = 'all_projects');
BEGIN
  PERFORM app_private.commerce_require('brokers.registrations.view');
  everyone := app_private.is_foundation_administrator() OR app_private.can('sales', 'brokers.registrations.view') = 'all';
  can_manage := app_private.is_foundation_administrator() OR app_private.has('sales', 'brokers.registrations.manage');
  WITH seen AS (
    SELECT r.*, CASE WHEN r.status = 'ended' THEN 'ended' WHEN r.expires_at <= now() THEN 'expired' ELSE 'active' END AS state
      FROM public.app_broker_registrations r
     WHERE r.workspace_id = ws
       AND (everyone OR r.client_id::text IN (SELECT app_private.sales_scope_client_ids('brokers.registrations.view')))
       AND (p_broker IS NULL OR r.broker_id = p_broker) AND (p_project IS NULL OR r.project_id = p_project)),
  picked AS (SELECT * FROM seen WHERE p_state IS NULL OR state = p_state),
  page AS (SELECT * FROM picked ORDER BY registered_at DESC, id LIMIT least(greatest(coalesce(p_limit, 200), 1), 500) OFFSET greatest(coalesce(p_offset, 0), 0))
  SELECT (SELECT count(*) FROM picked), coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'state', p.state, 'registered_at', p.registered_at, 'expires_at', p.expires_at,
      'note', p.note, 'ended_at', p.ended_at, 'end_reason', p.end_reason,
      'broker', jsonb_build_object('id', b.id, 'name', b.name, 'company', b.company),
      'client', jsonb_build_object('id', c.id, 'name', coalesce(c.data->>'client_name', c.data->>'name', c.data->>'name_en'),
        'phone', coalesce(c.data->>'phone_number', c.data->>'client_phone', c.data->>'phone', c.data->>'mobile')),
      'project', jsonb_build_object('id', pr.id, 'name', pr.data->>'project_name'),
      'commission_status', (SELECT cm.status FROM public.app_commissions cm WHERE cm.registration_id = p.id ORDER BY cm.created_at DESC LIMIT 1))
    ORDER BY p.registered_at DESC, p.id), '[]'::jsonb)
    INTO total, out
    FROM page p JOIN public.app_brokers b ON b.id = p.broker_id
    LEFT JOIN public.records c ON c.id = p.client_id LEFT JOIN public.records pr ON pr.id = p.project_id;
  RETURN jsonb_build_object('total', coalesce(total, 0), 'registrations', out, 'rules', app_private.broker_rules(ws),
    'brokers', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'company', b.company) ORDER BY b.name, b.id)
      FROM public.app_brokers b WHERE b.workspace_id = ws AND b.status = 'active'), '[]'::jsonb),
    'projects', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'name', r.data->>'project_name') ORDER BY r.data->>'project_name', r.id)
      FROM public.records r WHERE r.model_id = pm), '[]'::jsonb),
    'can_manage', can_manage);
END $$;

-- Clients the caller may register, by name or phone.
CREATE FUNCTION public.app_broker_client_search(p_query text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE needle text := lower(btrim(coalesce(p_query, ''))); digits text; everyone boolean; cm uuid := (SELECT id FROM public.models WHERE name = 'clients');
BEGIN
  PERFORM app_private.commerce_require('brokers.registrations.manage');
  digits := regexp_replace(translate(needle, '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789'), '\D', '', 'g');
  IF char_length(needle) < 2 THEN RETURN '[]'::jsonb; END IF;
  everyone := app_private.is_foundation_administrator() OR app_private.can('sales', 'brokers.registrations.view') = 'all';
  RETURN coalesce((SELECT jsonb_agg(z.row ORDER BY z.name, z.id) FROM (
    SELECT r.id, coalesce(r.data->>'client_name', r.data->>'name', r.data->>'name_en') AS name,
      jsonb_build_object('id', r.id, 'name', coalesce(r.data->>'client_name', r.data->>'name', r.data->>'name_en'),
        'phone', coalesce(r.data->>'phone_number', r.data->>'client_phone', r.data->>'phone', r.data->>'mobile')) AS row
      FROM public.records r
     WHERE r.model_id = cm AND coalesce(r.data->>'is_retired', 'false') <> 'true'
       AND (everyone OR r.id::text IN (SELECT app_private.sales_scope_client_ids('brokers.registrations.view')))
       AND (position(needle IN lower(coalesce(r.data->>'client_name', r.data->>'name', r.data->>'name_en', ''))) > 0
         OR (char_length(digits) >= 4 AND public.ksa_phone_canon(coalesce(r.data->>'phone_number', r.data->>'client_phone', r.data->>'phone', r.data->>'mobile')) LIKE '%' || digits || '%'))
     ORDER BY 2, r.id LIMIT 20) z), '[]'::jsonb);
END $$;

-- The list with its totals. Both come from here; the browser adds nothing up.
CREATE FUNCTION public.app_commission_list(p_status text DEFAULT NULL, p_project uuid DEFAULT NULL, p_broker uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ws uuid := app_private.workspace_of_kind('sales'); everyone boolean; out jsonb; totals jsonb; projects jsonb; brokers jsonb;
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
    (SELECT coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'status', f.status, 'created_at', f.created_at, 'reservation_id', f.reservation_id,
        'deal_value', f.deal_value, 'percent', f.percent, 'amount', f.amount, 'approved_at', f.approved_at, 'paid_at', f.paid_at, 'paid_on', f.paid_on,
        'payment_reference', f.payment_reference, 'cancelled_at', f.cancelled_at, 'cancel_reason', f.cancel_reason,
        'reservation_status', t.data->>'reservation_status', 'reservation_number', t.data->>'reservation_number',
        'broker', jsonb_build_object('id', b.id, 'name', b.name, 'company', b.company),
        'client', jsonb_build_object('id', c.id, 'name', coalesce(c.data->>'client_name', c.data->>'name', c.data->>'name_en')),
        'project', jsonb_build_object('id', p.id, 'name', p.data->>'project_name'),
        'unit', jsonb_build_object('id', u.id, 'number', u.data->>'unit_number'))
      ORDER BY f.created_at DESC, f.id), '[]'::jsonb)
      FROM filtered f JOIN public.app_brokers b ON b.id = f.broker_id
      LEFT JOIN public.records t ON t.id = f.reservation_id LEFT JOIN public.records c ON c.id = f.client_id
      LEFT JOIN public.records p ON p.id = f.project_id LEFT JOIN public.records u ON u.id = f.unit_id
      WHERE p_status IS NULL OR f.status = p_status)
  INTO totals, projects, brokers, out;
  RETURN jsonb_build_object('totals', totals, 'projects', projects, 'brokers', brokers, 'commissions', out);
END $$;

-- ---------------------------------------------------------------- writes
CREATE FUNCTION public.app_broker_action(p_action text, p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ws uuid := app_private.workspace_of_kind('sales'); p jsonb := coalesce(p_payload, '{}'::jsonb); actor uuid := app_private.sales_actor();
  rules jsonb := app_private.broker_rules(ws); b public.app_brokers; r public.app_broker_registrations; rid uuid;
  name_ text; company_ text; phone_ text; licence text; st text; pct numeric; ver numeric; client uuid; project uuid; note_ text; until timestamptz;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;

  IF p_action = 'broker_save' THEN
    PERFORM app_private.commerce_require('brokers.manage');
    rid := app_private.lz_uuid(p->>'id');
    name_ := btrim(coalesce(p->>'name', ''));
    company_ := nullif(btrim(coalesce(p->>'company', '')), '');
    phone_ := public.ksa_phone_canon(translate(coalesce(p->>'phone', ''), '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789'));
    licence := nullif(btrim(coalesce(p->>'fal_licence', '')), '');
    st := coalesce(nullif(p->>'status', ''), 'active');
    pct := app_private.commerce_num(p->>'commission_percent');
    IF char_length(name_) NOT BETWEEN 2 AND 160 THEN RAISE EXCEPTION 'broker_name: Write the broker''s name' USING ERRCODE = 'WS422'; END IF;
    IF char_length(coalesce(company_, '')) > 160 THEN RAISE EXCEPTION 'broker_company: The company name is too long' USING ERRCODE = 'WS422'; END IF;
    IF phone_ IS NULL OR phone_ !~ '^[0-9]{8,16}$' THEN RAISE EXCEPTION 'broker_phone: Write a valid phone number' USING ERRCODE = 'WS422'; END IF;
    IF char_length(coalesce(licence, '')) > 40 THEN RAISE EXCEPTION 'broker_licence: The FAL licence number is too long' USING ERRCODE = 'WS422'; END IF;
    IF st NOT IN ('active', 'suspended', 'inactive') THEN RAISE EXCEPTION 'broker_status: Choose the broker''s status' USING ERRCODE = 'WS422'; END IF;
    IF nullif(btrim(coalesce(p->>'commission_percent', '')), '') IS NOT NULL
       AND (pct IS NULL OR pct NOT BETWEEN 0 AND 100 OR pct <> round(pct, 3)) THEN
      RAISE EXCEPTION 'broker_commission: The commission is 0 to 100 percent' USING ERRCODE = 'WS422';
    END IF;
    BEGIN
      IF rid IS NULL THEN
        INSERT INTO public.app_brokers(workspace_id, name, company, phone, fal_licence, status, commission_percent, created_by, updated_by)
        VALUES (ws, name_, company_, phone_, licence, st, pct, actor, actor) RETURNING * INTO b;
        PERFORM app_private.commerce_log('broker', b.id, 'broker_created', NULL, to_jsonb(b) - 'workspace_id');
      ELSE
        SELECT * INTO b FROM public.app_brokers WHERE id = rid AND workspace_id = ws FOR UPDATE;
        IF b.id IS NULL THEN RAISE EXCEPTION 'broker_not_found: This broker no longer exists' USING ERRCODE = 'WS404'; END IF;
        ver := app_private.commerce_num(p->>'expected_version');
        IF ver IS NOT NULL AND ver <> b.version THEN RAISE EXCEPTION 'stale: Someone else changed this; reload it first' USING ERRCODE = 'WS409'; END IF;
        UPDATE public.app_brokers SET name = name_, company = company_, phone = phone_, fal_licence = licence, status = st, commission_percent = pct,
          version = version + 1, updated_by = actor, updated_at = now() WHERE id = rid RETURNING * INTO b;
        PERFORM app_private.commerce_log('broker', b.id, 'broker_updated', NULL, to_jsonb(b) - 'workspace_id');
      END IF;
    EXCEPTION WHEN unique_violation THEN
      RAISE EXCEPTION 'broker_duplicate: Another broker has this phone or FAL licence number' USING ERRCODE = 'WS409';
    END;
    RETURN jsonb_build_object('ok', true, 'id', b.id, 'version', b.version);

  ELSIF p_action = 'registration_save' THEN
    PERFORM app_private.commerce_require('brokers.registrations.manage');
    SELECT * INTO b FROM public.app_brokers WHERE id = app_private.lz_uuid(p->>'broker_id') AND workspace_id = ws;
    IF b.id IS NULL THEN RAISE EXCEPTION 'broker_not_found: This broker no longer exists' USING ERRCODE = 'WS404'; END IF;
    IF b.status <> 'active' THEN RAISE EXCEPTION 'broker_not_active: This broker is not active' USING ERRCODE = 'WS409'; END IF;
    client := app_private.lz_uuid(p->>'client_id');
    project := app_private.lz_uuid(p->>'project_id');
    IF client IS NULL OR NOT EXISTS (SELECT 1 FROM public.records c JOIN public.models m ON m.id = c.model_id WHERE c.id = client AND m.name = 'clients') THEN
      RAISE EXCEPTION 'client_not_found: Choose an existing client' USING ERRCODE = 'WS404';
    END IF;
    IF project IS NULL OR NOT EXISTS (SELECT 1 FROM public.records x JOIN public.models m ON m.id = x.model_id WHERE x.id = project AND m.name = 'all_projects') THEN
      RAISE EXCEPTION 'project_not_found: Choose a project' USING ERRCODE = 'WS404';
    END IF;
    IF NOT app_private.sales_client_scope(client, 'brokers.registrations.view') THEN
      RAISE EXCEPTION 'client_out_of_scope: This client is not one of yours' USING ERRCODE = 'WS403';
    END IF;
    note_ := nullif(left(btrim(coalesce(p->>'note', '')), 500), '');
    PERFORM pg_advisory_xact_lock(hashtextextended('app-broker-client:' || client::text, 0));
    -- A registration that ran out makes way for a new one.
    UPDATE public.app_broker_registrations SET status = 'ended', ended_at = now(), end_reason = 'expired'
     WHERE client_id = client AND project_id = project AND broker_id = b.id AND status = 'active' AND expires_at <= now();
    IF EXISTS (SELECT 1 FROM public.app_broker_registrations x WHERE x.broker_id = b.id AND x.client_id = client AND x.project_id = project AND x.status = 'active') THEN
      RAISE EXCEPTION 'already_registered: This broker already has this client for this project' USING ERRCODE = 'WS409';
    END IF;
    IF NOT (rules->>'multiple_brokers')::boolean AND EXISTS (SELECT 1 FROM public.app_broker_registrations x
        WHERE x.client_id = client AND x.broker_id <> b.id AND x.status = 'active' AND x.expires_at > now()) THEN
      RAISE EXCEPTION 'client_has_broker: This client is already registered with another broker' USING ERRCODE = 'WS409';
    END IF;
    until := ((app_private.commerce_today() + (rules->>'registration_valid_days')::int + 1)::timestamp AT TIME ZONE app_private.ws_tz(ws));
    INSERT INTO public.app_broker_registrations(workspace_id, broker_id, client_id, project_id, expires_at, note, created_by)
    VALUES (ws, b.id, client, project, until, note_, actor) RETURNING * INTO r;
    PERFORM app_private.commerce_log('registration', r.id, 'registration_created', NULL,
      jsonb_build_object('broker_id', b.id, 'client_id', client, 'project_id', project, 'expires_at', until));
    RETURN jsonb_build_object('ok', true, 'id', r.id, 'expires_at', r.expires_at);

  ELSIF p_action = 'registration_end' THEN
    PERFORM app_private.commerce_require('brokers.registrations.manage');
    SELECT * INTO r FROM public.app_broker_registrations WHERE id = app_private.lz_uuid(p->>'id') AND workspace_id = ws FOR UPDATE;
    IF r.id IS NULL OR NOT app_private.sales_client_scope(r.client_id, 'brokers.registrations.view') THEN
      RAISE EXCEPTION 'registration_not_found: This registration no longer exists' USING ERRCODE = 'WS404';
    END IF;
    IF r.status <> 'active' THEN RAISE EXCEPTION 'registration_ended: This registration has already ended' USING ERRCODE = 'WS409'; END IF;
    note_ := nullif(left(btrim(coalesce(p->>'reason', '')), 500), '');
    IF note_ IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
    UPDATE public.app_broker_registrations SET status = 'ended', ended_at = now(), ended_by = actor, end_reason = note_ WHERE id = r.id;
    PERFORM app_private.commerce_log('registration', r.id, 'registration_ended', NULL, jsonb_build_object('reason', note_));
    RETURN jsonb_build_object('ok', true);

  ELSIF p_action = 'rules_save' THEN
    PERFORM app_private.commerce_require('brokers.settings');
    rules := app_private.broker_rules_normalize(p);
    UPDATE public.app_workspaces SET settings = settings || jsonb_build_object('brokers', rules), updated_at = now() WHERE id = ws;
    INSERT INTO public.app_access_audit(actor_user_id, workspace_id, action, payload) VALUES (actor, ws, 'broker_rules_save', rules);
    PERFORM app_private.commerce_log('rules', ws, 'broker_rules_saved', NULL, rules);
    RETURN rules;
  END IF;
  RAISE EXCEPTION 'unknown_action: Unknown action' USING ERRCODE = 'WS422';
END $$;

CREATE FUNCTION public.app_commission_action(p_action text, p_id uuid, p_payload jsonb DEFAULT '{}') RETURNS jsonb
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

REVOKE ALL ON FUNCTION app_private.commerce_require(text), app_private.commerce_num(text), app_private.commerce_date(text), app_private.commerce_today(),
  app_private.commerce_log(text, uuid, text, uuid, jsonb, boolean), app_private.commerce_log_immutable(),
  app_private.broker_rules(uuid), app_private.broker_rules_normalize(jsonb),
  app_private.commission_create(public.records), app_private.commission_close(public.records, text), app_private.commission_on_reservation()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_broker_rules(), public.app_broker_directory(), public.app_broker_registration_list(uuid, uuid, text, integer, integer),
  public.app_broker_client_search(text), public.app_commission_list(text, uuid, uuid), public.app_broker_action(text, jsonb),
  public.app_commission_action(text, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_broker_rules(), public.app_broker_directory(), public.app_broker_registration_list(uuid, uuid, text, integer, integer),
  public.app_broker_client_search(text), public.app_commission_list(text, uuid, uuid), public.app_broker_action(text, jsonb),
  public.app_commission_action(text, uuid, jsonb) TO authenticated;

COMMIT;

-- Wassel HQ, version 1: the catalogue Wassel sells (workspaces, AI features, products), the owner's prices,
-- each client's intended switches, read-backs of each client's wallet and switches, and support tickets.
-- This file belongs only to the control chain. Each company stays the source of truth for its own
-- switches and wallet; HQ records what Wassel intends and what it last read back. No client business rows.

SET LOCAL lock_timeout = '5s';

INSERT INTO public.fleet_permission_catalog(key, label_en, label_ar) VALUES
  ('hq.clients.view', 'See clients in Wassel HQ', 'عرض العملاء في مقر وصل'),
  ('hq.switches.manage', 'Switch workspaces and AI features for a client', 'تشغيل مساحات العمل وميزات الذكاء الاصطناعي للعميل'),
  ('hq.prices.view', 'See prices', 'عرض الأسعار'),
  ('hq.prices.manage', 'Set prices', 'تعديل الأسعار'),
  ('hq.wallet.view', 'See client wallets', 'عرض محافظ العملاء'),
  ('hq.tickets.view', 'See support tickets', 'عرض تذاكر الدعم'),
  ('hq.tickets.manage', 'Open and answer support tickets', 'فتح تذاكر الدعم والرد عليها'),
  ('hq.audit.view', 'See the HQ change log', 'عرض سجل تغييرات المقر')
ON CONFLICT (key) DO NOTHING;

-- Every HQ write asks for a second sign-in factor unless the owner has switched that off (before TOTP is set up).
INSERT INTO public.control_settings(key, value) VALUES ('hq_require_aal2', 'on') ON CONFLICT (key) DO NOTHING;

CREATE TABLE public.hq_catalogue (
  key text PRIMARY KEY CHECK (key ~ '^[a-z][a-z0-9_]*$'),
  kind text NOT NULL CHECK (kind IN ('workspace', 'ai_feature', 'product')),
  workspace text CHECK (workspace IS NULL OR workspace ~ '^[a-z][a-z0-9_]*$'),
  name_en text NOT NULL,
  name_ar text NOT NULL,
  sale text NOT NULL CHECK (sale IN ('base', 'addon', 'pilot', 'not_built')),
  sort integer NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (kind <> 'ai_feature' OR workspace IS NOT NULL)
);

CREATE TABLE public.hq_prices (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  item_key text NOT NULL REFERENCES public.hq_catalogue(key) ON DELETE RESTRICT,
  period text NOT NULL CHECK (period IN ('year', 'month', 'once')),
  amount_sar numeric(12,2) CHECK (amount_sar IS NULL OR amount_sar >= 0),
  effective_from date NOT NULL,
  note text CHECK (note IS NULL OR char_length(note) <= 500),
  set_by text NOT NULL,
  set_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (item_key, period, effective_from)
);

CREATE TABLE public.hq_client_switches (
  slug text NOT NULL REFERENCES public.fleet_companies(slug) ON DELETE RESTRICT,
  item_key text NOT NULL REFERENCES public.hq_catalogue(key) ON DELETE RESTRICT,
  enabled boolean NOT NULL,
  reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 3 AND 500),
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  pushed_at timestamptz,
  PRIMARY KEY (slug, item_key)
);

CREATE TABLE public.hq_client_snapshots (
  slug text NOT NULL REFERENCES public.fleet_companies(slug) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('wallet', 'modules')),
  at timestamptz NOT NULL DEFAULT now(),
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  PRIMARY KEY (slug, kind)
);

CREATE TABLE public.hq_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  slug text NOT NULL REFERENCES public.fleet_companies(slug) ON DELETE RESTRICT,
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 3 AND 200),
  priority text NOT NULL DEFAULT 'normal' CHECK (priority IN ('urgent', 'high', 'normal', 'low')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'waiting_client', 'waiting_wassel', 'closed')),
  channel text NOT NULL CHECK (channel IN ('phone', 'whatsapp', 'email', 'in_app', 'wassel')),
  requester_name text CHECK (requester_name IS NULL OR char_length(requester_name) <= 200),
  requester_contact text CHECK (requester_contact IS NULL OR char_length(requester_contact) <= 200),
  assigned_to uuid REFERENCES public.fleet_operators(user_id),
  opened_by text NOT NULL,
  opened_at timestamptz NOT NULL DEFAULT now(),
  first_answer_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz
);
CREATE INDEX hq_tickets_open ON public.hq_tickets(slug, opened_at) WHERE status <> 'closed';

CREATE TABLE public.hq_ticket_messages (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ticket_id uuid NOT NULL REFERENCES public.hq_tickets(id) ON DELETE CASCADE,
  at timestamptz NOT NULL DEFAULT now(),
  author text NOT NULL,
  from_client boolean NOT NULL DEFAULT false,
  internal boolean NOT NULL DEFAULT false,
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 10000)
);
CREATE INDEX hq_ticket_messages_ticket ON public.hq_ticket_messages(ticket_id, at);

ALTER TABLE public.hq_catalogue ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hq_prices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hq_client_switches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hq_client_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hq_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hq_ticket_messages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.hq_catalogue, public.hq_prices, public.hq_client_switches, public.hq_client_snapshots,
  public.hq_tickets, public.hq_ticket_messages FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.hq_catalogue, public.hq_prices, public.hq_client_switches, public.hq_client_snapshots,
  public.hq_tickets, public.hq_ticket_messages TO service_role;
REVOKE ALL ON SEQUENCE public.hq_prices_id_seq, public.hq_tickets_number_seq, public.hq_ticket_messages_id_seq
  FROM PUBLIC, anon, authenticated;

-- The audit trail is append-only from now on.
CREATE FUNCTION control_private.audit_append_only() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'The audit trail cannot be changed' USING ERRCODE = '42501';
END $$;
CREATE TRIGGER fleet_audit_append_only BEFORE UPDATE OR DELETE ON public.fleet_audit
  FOR EACH ROW EXECUTE FUNCTION control_private.audit_append_only();
CREATE TRIGGER fleet_audit_no_truncate BEFORE TRUNCATE ON public.fleet_audit
  FOR EACH STATEMENT EXECUTE FUNCTION control_private.audit_append_only();

CREATE FUNCTION control_private.hq_actor() RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(auth.uid()::text, 'service_role');
$$;

CREATE FUNCTION control_private.hq_audit(p_action text, p_slug text, p_detail jsonb) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  INSERT INTO public.fleet_audit(actor, action, slug, detail)
  VALUES (control_private.hq_actor(), p_action, p_slug, coalesce(p_detail, '{}'::jsonb));
$$;

-- One check for every HQ function: an active operator holding the key, and the second factor when required.
CREATE FUNCTION control_private.hq_guard(p_key text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  IF NOT control_private.can(p_key) THEN
    RAISE EXCEPTION 'permission_required' USING ERRCODE = '42501', DETAIL = p_key;
  END IF;
  IF coalesce((SELECT s.value FROM public.control_settings s WHERE s.key = 'hq_require_aal2'), 'on') = 'on'
     AND coalesce(auth.jwt() ->> 'aal', '') <> 'aal2' THEN
    RAISE EXCEPTION 'second_factor_required' USING ERRCODE = '42501', DETAIL = p_key;
  END IF;
END $$;

CREATE FUNCTION control_private.hq_today() RETURNS date
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT (now() AT TIME ZONE 'Asia/Riyadh')::date;
$$;

-- The price in force today for one item and period (NULL when unset or never set).
CREATE FUNCTION control_private.hq_price_now(p_item text, p_period text) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  SELECT p.amount_sar FROM public.hq_prices p
  WHERE p.item_key = p_item AND p.period = p_period AND p.effective_from <= control_private.hq_today()
  ORDER BY p.effective_from DESC LIMIT 1;
$$;

-- Service only: the fleet tool writes the catalogue from config/modules.json. Items it no longer sends become inactive.
CREATE FUNCTION control_private.hq_catalogue_sync(p_items jsonb) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v_count integer;
BEGIN
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'catalogue_items_must_be_a_list' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.hq_catalogue(key, kind, workspace, name_en, name_ar, sale, sort, active, updated_at)
  SELECT i.key, i.kind, i.workspace, i.name_en, i.name_ar, i.sale, coalesce(i.sort, 0), true, now()
  FROM jsonb_to_recordset(p_items) AS i(key text, kind text, workspace text, name_en text, name_ar text, sale text, sort integer)
  ON CONFLICT (key) DO UPDATE SET kind = excluded.kind, workspace = excluded.workspace, name_en = excluded.name_en,
    name_ar = excluded.name_ar, sale = excluded.sale, sort = excluded.sort, active = true, updated_at = now();
  GET DIAGNOSTICS v_count = ROW_COUNT;
  UPDATE public.hq_catalogue c SET active = false, updated_at = now()
  WHERE c.active AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_items) e WHERE e ->> 'key' = c.key);
  PERFORM control_private.hq_audit('hq_catalogue_sync', NULL, jsonb_build_object('items', v_count));
  RETURN v_count;
END $$;

-- Service only: a read-back from the company (its wallet or its module switches).
CREATE FUNCTION control_private.hq_snapshot_record(p_slug text, p_kind text, p_payload jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  INSERT INTO public.hq_client_snapshots(slug, kind, at, payload) VALUES (p_slug, p_kind, now(), p_payload)
  ON CONFLICT (slug, kind) DO UPDATE SET at = now(), payload = excluded.payload;
END $$;

-- Service only: switches the operator changed and the fleet tool has not pushed to the company yet.
CREATE FUNCTION control_private.hq_switches_pending(p_slug text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('slug', s.slug, 'item', s.item_key, 'enabled', s.enabled, 'reason', s.reason,
    'updatedAt', s.updated_at) ORDER BY s.item_key), '[]'::jsonb)
  FROM public.hq_client_switches s
  WHERE s.slug = p_slug AND (s.pushed_at IS NULL OR s.pushed_at < s.updated_at);
$$;

-- p_items is [{item, updatedAt}] exactly as the pending read returned them. A switch changed again after that read
-- keeps a newer updated_at, so it is not marked and stays pending for the next push.
CREATE FUNCTION control_private.hq_switches_mark_pushed(p_slug text, p_items jsonb) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v_count integer;
BEGIN
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN
    RAISE EXCEPTION 'pushed_items_must_be_a_list' USING ERRCODE = '22023';
  END IF;
  UPDATE public.hq_client_switches s SET pushed_at = now()
  FROM jsonb_to_recordset(p_items) AS i(item text, "updatedAt" timestamptz)
  WHERE s.slug = p_slug AND s.item_key = i.item AND s.updated_at = i."updatedAt"
    AND (s.pushed_at IS NULL OR s.pushed_at < s.updated_at);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  PERFORM control_private.hq_audit('hq_switches_pushed', p_slug, jsonb_build_object('items', p_items));
  RETURN v_count;
END $$;

-- Service only: set a switch from the fleet tool (connector) before operators can sign in. Audited like hq_switch_set.
CREATE FUNCTION control_private.hq_switch_set_service(p_slug text, p_item text, p_enabled boolean, p_reason text, p_actor text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v_before public.hq_client_switches; v_actor text := nullif(btrim(coalesce(p_actor, '')), '');
BEGIN
  IF v_actor IS NULL THEN RAISE EXCEPTION 'actor_required' USING ERRCODE = '22023'; END IF;
  IF p_enabled IS NULL THEN RAISE EXCEPTION 'enabled_required' USING ERRCODE = '22023'; END IF;
  IF char_length(btrim(coalesce(p_reason, ''))) < 3 THEN RAISE EXCEPTION 'reason_required' USING ERRCODE = '22023'; END IF;
  PERFORM 1 FROM public.fleet_companies WHERE slug = p_slug AND status IN ('active', 'suspended');
  IF NOT FOUND THEN RAISE EXCEPTION 'client_not_found' USING ERRCODE = 'P0002'; END IF;
  PERFORM 1 FROM public.hq_catalogue WHERE key = p_item AND active;
  IF NOT FOUND THEN RAISE EXCEPTION 'item_not_found' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO v_before FROM public.hq_client_switches WHERE slug = p_slug AND item_key = p_item FOR UPDATE;
  INSERT INTO public.hq_client_switches(slug, item_key, enabled, reason, updated_by, updated_at, pushed_at)
  VALUES (p_slug, p_item, p_enabled, btrim(p_reason), 'service:' || v_actor, now(), NULL)
  ON CONFLICT (slug, item_key) DO UPDATE SET enabled = excluded.enabled, reason = excluded.reason,
    updated_by = excluded.updated_by, updated_at = now();
  INSERT INTO public.fleet_audit(actor, action, slug, detail)
  VALUES ('service:' || v_actor, 'hq_switch_set', p_slug, jsonb_build_object('item', p_item,
    'nameAr', (SELECT name_ar FROM public.hq_catalogue WHERE key = p_item), 'nameEn', (SELECT name_en FROM public.hq_catalogue WHERE key = p_item),
    'before', v_before.enabled,
    'after', p_enabled, 'reason', btrim(p_reason), 'via', 'service'));
  RETURN jsonb_build_object('ok', true, 'item', p_item, 'enabled', p_enabled, 'pending', true);
END $$;

-- Clients: the registry with the latest read-backs and open tickets.
CREATE FUNCTION public.hq_clients() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v_wallet boolean;
BEGIN
  PERFORM control_private.hq_guard('hq.clients.view');
  v_wallet := control_private.can('hq.wallet.view');
  RETURN (
    SELECT coalesce(jsonb_agg(jsonb_build_object(
      'slug', c.slug, 'nameEn', c.name_en, 'nameAr', c.name_ar, 'status', c.status, 'ring', c.ring,
      'edition', c.edition, 'origin', c.origin,
      'healthOk', h.ok, 'healthAt', h.at,
      'openTickets', (SELECT count(*) FROM public.hq_tickets t WHERE t.slug = c.slug AND t.status <> 'closed'),
      'urgentTickets', (SELECT count(*) FROM public.hq_tickets t WHERE t.slug = c.slug AND t.status <> 'closed' AND t.priority = 'urgent'),
      'switchesOn', (SELECT count(*) FROM public.hq_client_switches s WHERE s.slug = c.slug AND s.enabled),
      'switchesPending', (SELECT count(*) FROM public.hq_client_switches s WHERE s.slug = c.slug AND (s.pushed_at IS NULL OR s.pushed_at < s.updated_at)),
      'switchesDiffer', (SELECT count(*) FROM public.hq_client_switches s
        JOIN public.hq_client_snapshots m ON m.slug = s.slug AND m.kind = 'modules'
        CROSS JOIN LATERAL jsonb_array_elements(coalesce(m.payload -> 'modules', '[]'::jsonb)) e
        WHERE s.slug = c.slug AND s.pushed_at IS NOT NULL AND s.pushed_at >= s.updated_at
          AND e ->> 'key' = s.item_key AND (e ->> 'on')::boolean IS DISTINCT FROM s.enabled),
      'wallet', CASE WHEN v_wallet THEN (
        SELECT jsonb_build_object('at', w.at, 'mode', w.payload ->> 'mode', 'state', w.payload ->> 'state',
          'availableSar', w.payload -> 'available_sar', 'owedSar', w.payload -> 'owed_sar')
        FROM public.hq_client_snapshots w WHERE w.slug = c.slug AND w.kind = 'wallet') END
    ) ORDER BY c.slug), '[]'::jsonb)
    FROM public.fleet_companies c
    LEFT JOIN LATERAL (
      SELECT r.ok, r.at FROM public.fleet_health_readings r WHERE r.slug = c.slug ORDER BY r.at DESC, r.id DESC LIMIT 1
    ) h ON true
    WHERE c.status <> 'removed'
  );
END $$;

-- One client: switches against the catalogue, read-backs, and recent tickets.
CREATE FUNCTION public.hq_client(p_slug text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE c public.fleet_companies; v_modules jsonb;
BEGIN
  PERFORM control_private.hq_guard('hq.clients.view');
  SELECT * INTO c FROM public.fleet_companies WHERE slug = p_slug AND status <> 'removed';
  IF NOT FOUND THEN RAISE EXCEPTION 'client_not_found' USING ERRCODE = 'P0002'; END IF;
  SELECT payload -> 'modules' INTO v_modules FROM public.hq_client_snapshots WHERE slug = p_slug AND kind = 'modules';
  RETURN jsonb_build_object(
    'client', jsonb_build_object('slug', c.slug, 'nameEn', c.name_en, 'nameAr', c.name_ar, 'status', c.status,
      'ring', c.ring, 'edition', c.edition, 'origin', c.origin, 'createdAt', c.created_at),
    'switches', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'item', k.key, 'kind', k.kind, 'workspace', k.workspace, 'nameEn', k.name_en, 'nameAr', k.name_ar, 'sale', k.sale,
        'enabled', s.enabled, 'reason', s.reason, 'updatedAt', s.updated_at, 'pushedAt', s.pushed_at,
        'pending', s.item_key IS NOT NULL AND (s.pushed_at IS NULL OR s.pushed_at < s.updated_at),
        'companyOn', (SELECT (m ->> 'on')::boolean FROM jsonb_array_elements(coalesce(v_modules, '[]'::jsonb)) m WHERE m ->> 'key' = k.key LIMIT 1)
      ) ORDER BY k.sort, k.key), '[]'::jsonb)
      FROM public.hq_catalogue k
      LEFT JOIN public.hq_client_switches s ON s.slug = p_slug AND s.item_key = k.key
      WHERE k.active
    ),
    'modulesAt', (SELECT at FROM public.hq_client_snapshots WHERE slug = p_slug AND kind = 'modules'),
    'wallet', CASE WHEN control_private.can('hq.wallet.view') THEN (
      SELECT jsonb_build_object('at', w.at, 'summary', w.payload) FROM public.hq_client_snapshots w
      WHERE w.slug = p_slug AND w.kind = 'wallet') END,
    'walletAllowed', control_private.can('hq.wallet.view'),
    'tickets', CASE WHEN control_private.can('hq.tickets.view') THEN (
      SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'number', t.number, 'title', t.title,
        'priority', t.priority, 'status', t.status, 'openedAt', t.opened_at, 'updatedAt', t.updated_at,
        'firstAnswerAt', t.first_answer_at)
        ORDER BY t.opened_at DESC), '[]'::jsonb)
      FROM (SELECT * FROM public.hq_tickets WHERE slug = p_slug ORDER BY opened_at DESC LIMIT 50) t) END
  );
END $$;

CREATE FUNCTION public.hq_switch_set(p_slug text, p_item text, p_enabled boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v_before public.hq_client_switches; v_item public.hq_catalogue;
BEGIN
  PERFORM control_private.hq_guard('hq.switches.manage');
  IF p_enabled IS NULL THEN RAISE EXCEPTION 'enabled_required' USING ERRCODE = '22023'; END IF;
  IF char_length(btrim(coalesce(p_reason, ''))) < 3 THEN RAISE EXCEPTION 'reason_required' USING ERRCODE = '22023'; END IF;
  PERFORM 1 FROM public.fleet_companies WHERE slug = p_slug AND status IN ('active', 'suspended');
  IF NOT FOUND THEN RAISE EXCEPTION 'client_not_found' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO v_item FROM public.hq_catalogue WHERE key = p_item AND active;
  IF NOT FOUND THEN RAISE EXCEPTION 'item_not_found' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO v_before FROM public.hq_client_switches WHERE slug = p_slug AND item_key = p_item FOR UPDATE;
  INSERT INTO public.hq_client_switches(slug, item_key, enabled, reason, updated_by, updated_at, pushed_at)
  VALUES (p_slug, p_item, p_enabled, btrim(p_reason), control_private.hq_actor(), now(), NULL)
  ON CONFLICT (slug, item_key) DO UPDATE SET enabled = excluded.enabled, reason = excluded.reason,
    updated_by = excluded.updated_by, updated_at = now();
  PERFORM control_private.hq_audit('hq_switch_set', p_slug, jsonb_build_object('item', p_item,
    'nameAr', v_item.name_ar, 'nameEn', v_item.name_en,
    'before', v_before.enabled, 'after', p_enabled, 'reason', btrim(p_reason)));
  RETURN jsonb_build_object('ok', true, 'item', p_item, 'enabled', p_enabled, 'pending', true);
END $$;

-- The catalogue with today's and upcoming prices. Prices are NULL until the owner sets them.
CREATE FUNCTION public.hq_catalogue() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  PERFORM control_private.hq_guard('hq.prices.view');
  RETURN (
    SELECT coalesce(jsonb_agg(jsonb_build_object(
      'item', k.key, 'kind', k.kind, 'workspace', k.workspace, 'nameEn', k.name_en, 'nameAr', k.name_ar, 'sale', k.sale,
      'prices', (SELECT jsonb_object_agg(p.period, control_private.hq_price_now(k.key, p.period))
        FROM (VALUES ('year'), ('month'), ('once')) p(period)),
      'upcoming', (SELECT coalesce(jsonb_agg(jsonb_build_object('period', f.period, 'amountSar', f.amount_sar,
        'from', f.effective_from) ORDER BY f.effective_from, f.period), '[]'::jsonb)
        FROM public.hq_prices f WHERE f.item_key = k.key AND f.effective_from > control_private.hq_today())
    ) ORDER BY CASE k.kind WHEN 'workspace' THEN 1 WHEN 'ai_feature' THEN 2 ELSE 3 END, k.workspace NULLS FIRST, k.sort, k.key), '[]'::jsonb)
    FROM public.hq_catalogue k WHERE k.active
  );
END $$;

-- Set or clear (NULL) a price from a date; never back-dated. A price starting today may be corrected the same day
-- (the change log keeps both values); prices that started on an earlier day are never rewritten.
CREATE FUNCTION public.hq_price_set(p_item text, p_period text, p_amount_sar numeric, p_from date, p_note text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v_before numeric;
BEGIN
  PERFORM control_private.hq_guard('hq.prices.manage');
  IF p_period NOT IN ('year', 'month', 'once') THEN RAISE EXCEPTION 'invalid_period' USING ERRCODE = '22023'; END IF;
  IF p_amount_sar IS NOT NULL AND (p_amount_sar < 0 OR p_amount_sar <> round(p_amount_sar, 2) OR p_amount_sar > 100000000) THEN
    RAISE EXCEPTION 'invalid_amount' USING ERRCODE = '22023';
  END IF;
  IF p_from IS NULL OR p_from < control_private.hq_today() THEN RAISE EXCEPTION 'from_in_past' USING ERRCODE = '22023'; END IF;
  PERFORM 1 FROM public.hq_catalogue WHERE key = p_item AND active;
  IF NOT FOUND THEN RAISE EXCEPTION 'item_not_found' USING ERRCODE = 'P0002'; END IF;
  v_before := control_private.hq_price_now(p_item, p_period);
  INSERT INTO public.hq_prices(item_key, period, amount_sar, effective_from, note, set_by)
  VALUES (p_item, p_period, p_amount_sar, p_from, nullif(btrim(coalesce(p_note, '')), ''), control_private.hq_actor())
  ON CONFLICT (item_key, period, effective_from) DO UPDATE SET amount_sar = excluded.amount_sar,
    note = excluded.note, set_by = excluded.set_by, set_at = now();
  PERFORM control_private.hq_audit('hq_price_set', NULL, jsonb_build_object('item', p_item, 'period', p_period,
    'nameAr', (SELECT name_ar FROM public.hq_catalogue WHERE key = p_item), 'nameEn', (SELECT name_en FROM public.hq_catalogue WHERE key = p_item),
    'before', v_before, 'after', p_amount_sar, 'from', p_from));
  RETURN jsonb_build_object('ok', true, 'item', p_item, 'period', p_period, 'amountSar', p_amount_sar, 'from', p_from);
END $$;

CREATE FUNCTION public.hq_tickets(p_status text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  PERFORM control_private.hq_guard('hq.tickets.view');
  IF p_status IS NOT NULL AND p_status NOT IN ('open', 'waiting_client', 'waiting_wassel', 'closed', 'active') THEN
    RAISE EXCEPTION 'invalid_status' USING ERRCODE = '22023';
  END IF;
  RETURN (
    SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', t.id, 'number', t.number, 'slug', t.slug, 'clientNameAr', c.name_ar, 'clientNameEn', c.name_en,
      'title', t.title, 'priority', t.priority, 'status', t.status, 'channel', t.channel,
      'assignedTo', t.assigned_to, 'openedAt', t.opened_at, 'firstAnswerAt', t.first_answer_at,
      'updatedAt', t.updated_at, 'closedAt', t.closed_at
    ) ORDER BY CASE t.priority WHEN 'urgent' THEN 1 WHEN 'high' THEN 2 WHEN 'normal' THEN 3 ELSE 4 END, t.opened_at), '[]'::jsonb)
    FROM (SELECT * FROM public.hq_tickets x
          WHERE p_status IS NULL AND x.status <> 'closed'
             OR p_status = 'active' AND x.status <> 'closed'
             OR x.status = p_status
          ORDER BY x.opened_at DESC LIMIT 500) t
    JOIN public.fleet_companies c ON c.slug = t.slug
  );
END $$;

CREATE FUNCTION public.hq_ticket(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE t public.hq_tickets;
BEGIN
  PERFORM control_private.hq_guard('hq.tickets.view');
  SELECT * INTO t FROM public.hq_tickets WHERE id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'ticket_not_found' USING ERRCODE = 'P0002'; END IF;
  RETURN jsonb_build_object(
    'ticket', to_jsonb(t) || jsonb_build_object('clientNameAr', (SELECT name_ar FROM public.fleet_companies WHERE slug = t.slug),
      'clientNameEn', (SELECT name_en FROM public.fleet_companies WHERE slug = t.slug)),
    'messages', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'at', m.at, 'author', m.author,
      'authorEmail', (SELECT o.email FROM public.fleet_operators o WHERE o.user_id::text = m.author),
      'fromClient', m.from_client, 'internal', m.internal, 'body', m.body) ORDER BY m.at, m.id), '[]'::jsonb)
      FROM public.hq_ticket_messages m WHERE m.ticket_id = p_id)
  );
END $$;

CREATE FUNCTION public.hq_ticket_open(p_slug text, p_title text, p_priority text, p_channel text,
  p_requester_name text, p_requester_contact text, p_body text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v_id uuid;
BEGIN
  PERFORM control_private.hq_guard('hq.tickets.manage');
  PERFORM 1 FROM public.fleet_companies WHERE slug = p_slug AND status <> 'removed';
  IF NOT FOUND THEN RAISE EXCEPTION 'client_not_found' USING ERRCODE = 'P0002'; END IF;
  IF char_length(btrim(coalesce(p_body, ''))) = 0 THEN RAISE EXCEPTION 'body_required' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.hq_tickets(slug, title, priority, channel, requester_name, requester_contact, opened_by)
  VALUES (p_slug, btrim(p_title), coalesce(p_priority, 'normal'), p_channel, nullif(btrim(coalesce(p_requester_name, '')), ''),
    nullif(btrim(coalesce(p_requester_contact, '')), ''), control_private.hq_actor())
  RETURNING id INTO v_id;
  INSERT INTO public.hq_ticket_messages(ticket_id, author, from_client, body)
  VALUES (v_id, control_private.hq_actor(), p_channel <> 'wassel', btrim(p_body));
  PERFORM control_private.hq_audit('hq_ticket_open', p_slug, jsonb_build_object('ticket', v_id, 'priority', coalesce(p_priority, 'normal')));
  RETURN v_id;
END $$;

CREATE FUNCTION public.hq_ticket_reply(p_id uuid, p_body text, p_internal boolean, p_from_client boolean DEFAULT false) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE t public.hq_tickets;
BEGIN
  PERFORM control_private.hq_guard('hq.tickets.manage');
  SELECT * INTO t FROM public.hq_tickets WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ticket_not_found' USING ERRCODE = 'P0002'; END IF;
  IF t.status = 'closed' THEN RAISE EXCEPTION 'ticket_closed' USING ERRCODE = '22023'; END IF;
  IF char_length(btrim(coalesce(p_body, ''))) = 0 THEN RAISE EXCEPTION 'body_required' USING ERRCODE = '22023'; END IF;
  IF coalesce(p_internal, false) AND coalesce(p_from_client, false) THEN
    RAISE EXCEPTION 'internal_note_is_wassel_only' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.hq_ticket_messages(ticket_id, author, from_client, internal, body)
  VALUES (p_id, control_private.hq_actor(), coalesce(p_from_client, false), coalesce(p_internal, false), btrim(p_body));
  UPDATE public.hq_tickets SET updated_at = now(),
    first_answer_at = CASE WHEN first_answer_at IS NULL AND NOT coalesce(p_internal, false) AND NOT coalesce(p_from_client, false)
      THEN now() ELSE first_answer_at END,
    status = CASE WHEN coalesce(p_internal, false) THEN status
      WHEN coalesce(p_from_client, false) THEN 'waiting_wassel' ELSE 'waiting_client' END
  WHERE id = p_id;
  PERFORM control_private.hq_audit('hq_ticket_reply', t.slug, jsonb_build_object('ticket', p_id,
    'internal', coalesce(p_internal, false), 'fromClient', coalesce(p_from_client, false)));
END $$;

CREATE FUNCTION public.hq_ticket_update(p_id uuid, p_status text, p_priority text, p_assigned_to uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE t public.hq_tickets;
BEGIN
  PERFORM control_private.hq_guard('hq.tickets.manage');
  SELECT * INTO t FROM public.hq_tickets WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ticket_not_found' USING ERRCODE = 'P0002'; END IF;
  IF p_assigned_to IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.fleet_operators o WHERE o.user_id = p_assigned_to AND o.active) THEN
    RAISE EXCEPTION 'assignee_not_operator' USING ERRCODE = '22023';
  END IF;
  UPDATE public.hq_tickets SET
    status = coalesce(p_status, status),
    priority = coalesce(p_priority, priority),
    assigned_to = CASE WHEN p_assigned_to IS NULL THEN assigned_to ELSE p_assigned_to END,
    closed_at = CASE WHEN coalesce(p_status, status) = 'closed' THEN coalesce(closed_at, now()) ELSE NULL END,
    updated_at = now()
  WHERE id = p_id;
  PERFORM control_private.hq_audit('hq_ticket_update', t.slug, jsonb_build_object('ticket', p_id,
    'before', jsonb_build_object('status', t.status, 'priority', t.priority, 'assignedTo', t.assigned_to),
    'after', jsonb_build_object('status', coalesce(p_status, t.status), 'priority', coalesce(p_priority, t.priority),
      'assignedTo', coalesce(p_assigned_to, t.assigned_to))));
END $$;

CREATE FUNCTION public.hq_audit_log(p_limit integer DEFAULT 200) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  PERFORM control_private.hq_guard('hq.audit.view');
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'at', a.at, 'actor', a.actor,
      'actorEmail', (SELECT o.email FROM public.fleet_operators o WHERE o.user_id::text = a.actor),
      'action', a.action, 'slug', a.slug,
      'clientNameAr', (SELECT c.name_ar FROM public.fleet_companies c WHERE c.slug = a.slug),
      'clientNameEn', (SELECT c.name_en FROM public.fleet_companies c WHERE c.slug = a.slug),
      'detail', a.detail) ORDER BY a.id DESC), '[]'::jsonb)
    FROM (SELECT * FROM public.fleet_audit ORDER BY id DESC LIMIT greatest(1, least(coalesce(p_limit, 200), 1000))) a);
END $$;

-- What the signed-in operator may do, so the app hides what the database would refuse.
CREATE FUNCTION public.hq_me() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  RETURN jsonb_build_object(
    'operator', control_private.is_operator(),
    'email', (SELECT o.email FROM public.fleet_operators o WHERE o.user_id = auth.uid()),
    'aal', coalesce(auth.jwt() ->> 'aal', ''),
    'secondFactorRequired', coalesce((SELECT s.value FROM public.control_settings s WHERE s.key = 'hq_require_aal2'), 'on') = 'on',
    'keys', CASE WHEN control_private.is_operator() THEN (
      SELECT coalesce(jsonb_agg(p.key ORDER BY p.key), '[]'::jsonb) FROM public.fleet_operator_permissions p
      WHERE p.user_id = auth.uid()) ELSE '[]'::jsonb END);
END $$;

REVOKE ALL ON FUNCTION control_private.audit_append_only(), control_private.hq_actor(),
  control_private.hq_audit(text, text, jsonb), control_private.hq_guard(text), control_private.hq_today(),
  control_private.hq_price_now(text, text), control_private.hq_catalogue_sync(jsonb),
  control_private.hq_snapshot_record(text, text, jsonb), control_private.hq_switches_pending(text),
  control_private.hq_switches_mark_pushed(text, jsonb),
  control_private.hq_switch_set_service(text, text, boolean, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION control_private.hq_catalogue_sync(jsonb), control_private.hq_snapshot_record(text, text, jsonb),
  control_private.hq_switches_pending(text), control_private.hq_switches_mark_pushed(text, jsonb),
  control_private.hq_switch_set_service(text, text, boolean, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.hq_clients(), public.hq_client(text), public.hq_switch_set(text, text, boolean, text),
  public.hq_catalogue(), public.hq_price_set(text, text, numeric, date, text), public.hq_tickets(text),
  public.hq_ticket(uuid), public.hq_ticket_open(text, text, text, text, text, text, text),
  public.hq_ticket_reply(uuid, text, boolean, boolean), public.hq_ticket_update(uuid, text, text, uuid),
  public.hq_audit_log(integer), public.hq_me() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.hq_clients(), public.hq_client(text), public.hq_switch_set(text, text, boolean, text),
  public.hq_catalogue(), public.hq_price_set(text, text, numeric, date, text), public.hq_tickets(text),
  public.hq_ticket(uuid), public.hq_ticket_open(text, text, text, text, text, text, text),
  public.hq_ticket_reply(uuid, text, boolean, boolean), public.hq_ticket_update(uuid, text, text, uuid),
  public.hq_audit_log(integer), public.hq_me() TO authenticated;

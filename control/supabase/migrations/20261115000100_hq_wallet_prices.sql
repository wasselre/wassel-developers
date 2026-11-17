-- Wassel HQ prices feed each client's wallet price list (owner decision, 15 November 2026): the owner types a monthly
-- price once in HQ, and the HQ sync tool writes it into every company's app_price_list as a fixed price.
-- A catalogue item names the company wallet service it feeds (wallet_service); items that are bought as wallet
-- subscriptions rather than switched on by HQ (storage pack, point-in-time recovery) are not switchable.
-- A wallet item's HQ price is monthly only, starts on the 1st of a future month and cannot be removed in HQ; each push
-- to a company is recorded in the change log (hq_wallet_prices_pushed).
-- 20261113000100_hq_core.sql is already applied and stays unchanged; this file replaces its functions in place,
-- with the same signatures, so existing grants are kept (and restated below).

SET LOCAL lock_timeout = '5s';

ALTER TABLE public.hq_catalogue ADD COLUMN wallet_service text
  CHECK (wallet_service IS NULL OR wallet_service ~ '^[a-z][a-z0-9_]*$');
ALTER TABLE public.hq_catalogue ADD COLUMN switchable boolean NOT NULL DEFAULT true;

-- Service only: the fleet tool writes the catalogue from config/modules.json plus the wallet-only products.
-- Items it no longer sends become inactive. switchable defaults to true when an item does not say.
CREATE OR REPLACE FUNCTION control_private.hq_catalogue_sync(p_items jsonb) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v_count integer;
BEGIN
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'catalogue_items_must_be_a_list' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_items) e
             WHERE nullif(e ->> 'wallet_service', '') IS NOT NULL
             GROUP BY e ->> 'wallet_service' HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'wallet_service_listed_twice' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.hq_catalogue(key, kind, workspace, name_en, name_ar, sale, sort, wallet_service, switchable, active, updated_at)
  SELECT i.key, i.kind, i.workspace, i.name_en, i.name_ar, i.sale, coalesce(i.sort, 0), nullif(i.wallet_service, ''),
    coalesce(i.switchable, true), true, now()
  FROM jsonb_to_recordset(p_items) AS i(key text, kind text, workspace text, name_en text, name_ar text, sale text, sort integer,
    wallet_service text, switchable boolean)
  ON CONFLICT (key) DO UPDATE SET kind = excluded.kind, workspace = excluded.workspace, name_en = excluded.name_en,
    name_ar = excluded.name_ar, sale = excluded.sale, sort = excluded.sort, wallet_service = excluded.wallet_service,
    switchable = excluded.switchable, active = true, updated_at = now();
  GET DIAGNOSTICS v_count = ROW_COUNT;
  UPDATE public.hq_catalogue c SET active = false, updated_at = now()
  WHERE c.active AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_items) e WHERE e ->> 'key' = c.key);
  PERFORM control_private.hq_audit('hq_catalogue_sync', NULL, jsonb_build_object('items', v_count));
  RETURN v_count;
END $$;

-- Service only: for each active item that feeds a wallet service, the 'month' HQ price in force today plus every
-- upcoming one (superseded past prices are not sent), for the sync tool to write into each company's app_price_list. A NULL amount is never sent: a wallet item has no "unset" in
-- HQ (hq_price_set refuses it), and without an HQ price each company keeps its own wallet price.
CREATE FUNCTION control_private.hq_wallet_prices() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('item', k.key, 'service', k.wallet_service, 'amountSar', p.amount_sar,
    'from', p.effective_from) ORDER BY k.wallet_service, p.effective_from), '[]'::jsonb)
  FROM public.hq_catalogue k
  JOIN public.hq_prices p ON p.item_key = k.key AND p.period = 'month'
  WHERE k.active AND k.wallet_service IS NOT NULL AND p.amount_sar IS NOT NULL
    AND (p.effective_from > control_private.hq_today()
      OR p.effective_from = (SELECT max(q.effective_from) FROM public.hq_prices q
        WHERE q.item_key = k.key AND q.period = 'month' AND q.amount_sar IS NOT NULL AND q.effective_from <= control_private.hq_today()));
$$;

-- Service only: the HQ change-log record of one wallet price push to one company. p_items is the company step's
-- result rows ([{service, from, amount_sar, outcome}]), so the log shows what was written, kept and replaced.
CREATE FUNCTION control_private.hq_wallet_prices_record_push(p_slug text, p_items jsonb, p_actor text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v_actor text := nullif(btrim(coalesce(p_actor, '')), ''); v_written integer; v_kept integer; v_replaced integer;
BEGIN
  IF v_actor IS NULL THEN RAISE EXCEPTION 'actor_required' USING ERRCODE = '22023'; END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN RAISE EXCEPTION 'pushed_items_must_be_a_list' USING ERRCODE = '22023'; END IF;
  PERFORM 1 FROM public.fleet_companies WHERE slug = p_slug AND status <> 'removed';
  IF NOT FOUND THEN RAISE EXCEPTION 'client_not_found' USING ERRCODE = 'P0002'; END IF;
  SELECT count(*) FILTER (WHERE e ->> 'outcome' = 'written'), count(*) FILTER (WHERE e ->> 'outcome' = 'kept_company_price'),
    count(*) FILTER (WHERE e ->> 'outcome' = 'replaced_company_price')
    INTO v_written, v_kept, v_replaced FROM jsonb_array_elements(p_items) e;
  INSERT INTO public.fleet_audit(actor, action, slug, detail)
  VALUES ('service:' || v_actor, 'hq_wallet_prices_pushed', p_slug,
    jsonb_build_object('items', p_items, 'written', v_written, 'kept', v_kept, 'replaced', v_replaced, 'via', 'service'));
  RETURN v_written + v_replaced;
END $$;

-- Prices: a wallet item's price is monthly only, and starts on the 1st of a future month, because subscriptions renew
-- on the 1st. It cannot be removed in HQ (each company would otherwise keep a price HQ no longer shows). Other items
-- keep the existing rules: any period, from today on, NULL clears.
CREATE OR REPLACE FUNCTION public.hq_price_set(p_item text, p_period text, p_amount_sar numeric, p_from date, p_note text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v_before numeric; v_item public.hq_catalogue;
BEGIN
  PERFORM control_private.hq_guard('hq.prices.manage');
  IF p_period NOT IN ('year', 'month', 'once') THEN RAISE EXCEPTION 'invalid_period' USING ERRCODE = '22023'; END IF;
  IF p_amount_sar IS NOT NULL AND (p_amount_sar < 0 OR p_amount_sar <> round(p_amount_sar, 2) OR p_amount_sar > 100000000) THEN
    RAISE EXCEPTION 'invalid_amount' USING ERRCODE = '22023';
  END IF;
  IF p_from IS NULL OR p_from < control_private.hq_today() THEN RAISE EXCEPTION 'from_in_past' USING ERRCODE = '22023'; END IF;
  SELECT * INTO v_item FROM public.hq_catalogue WHERE key = p_item AND active;
  IF NOT FOUND THEN RAISE EXCEPTION 'item_not_found' USING ERRCODE = 'P0002'; END IF;
  IF v_item.wallet_service IS NOT NULL THEN
    IF p_period <> 'month' THEN RAISE EXCEPTION 'wallet_price_monthly_only' USING ERRCODE = '22023'; END IF;
    IF extract(day FROM p_from) <> 1 OR p_from <= control_private.hq_today() THEN
      RAISE EXCEPTION 'wallet_price_starts_on_first' USING ERRCODE = '22023';
    END IF;
    IF p_amount_sar IS NULL THEN RAISE EXCEPTION 'wallet_price_required' USING ERRCODE = '22023'; END IF;
  END IF;
  v_before := control_private.hq_price_now(p_item, p_period);
  INSERT INTO public.hq_prices(item_key, period, amount_sar, effective_from, note, set_by)
  VALUES (p_item, p_period, p_amount_sar, p_from, nullif(btrim(coalesce(p_note, '')), ''), control_private.hq_actor())
  ON CONFLICT (item_key, period, effective_from) DO UPDATE SET amount_sar = excluded.amount_sar,
    note = excluded.note, set_by = excluded.set_by, set_at = now();
  PERFORM control_private.hq_audit('hq_price_set', NULL, jsonb_build_object('item', p_item, 'period', p_period,
    'nameAr', v_item.name_ar, 'nameEn', v_item.name_en,
    'before', v_before, 'after', p_amount_sar, 'from', p_from));
  RETURN jsonb_build_object('ok', true, 'item', p_item, 'period', p_period, 'amountSar', p_amount_sar, 'from', p_from);
END $$;

-- The catalogue with today's and upcoming prices, which wallet service each item feeds, and whether HQ switches it.
CREATE OR REPLACE FUNCTION public.hq_catalogue() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  PERFORM control_private.hq_guard('hq.prices.view');
  RETURN (
    SELECT coalesce(jsonb_agg(jsonb_build_object(
      'item', k.key, 'kind', k.kind, 'workspace', k.workspace, 'nameEn', k.name_en, 'nameAr', k.name_ar, 'sale', k.sale,
      'walletService', k.wallet_service, 'switchable', k.switchable,
      'prices', (SELECT jsonb_object_agg(p.period, control_private.hq_price_now(k.key, p.period))
        FROM (VALUES ('year'), ('month'), ('once')) p(period)),
      'upcoming', (SELECT coalesce(jsonb_agg(jsonb_build_object('period', f.period, 'amountSar', f.amount_sar,
        'from', f.effective_from) ORDER BY f.effective_from, f.period), '[]'::jsonb)
        FROM public.hq_prices f WHERE f.item_key = k.key AND f.effective_from > control_private.hq_today())
    ) ORDER BY CASE k.kind WHEN 'workspace' THEN 1 WHEN 'ai_feature' THEN 2 ELSE 3 END, k.workspace NULLS FIRST, k.sort, k.key), '[]'::jsonb)
    FROM public.hq_catalogue k WHERE k.active
  );
END $$;

-- One client: switches against the switchable catalogue, read-backs, and recent tickets.
CREATE OR REPLACE FUNCTION public.hq_client(p_slug text) RETURNS jsonb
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
      WHERE k.active AND k.switchable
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

-- A wallet-only product is bought by the client, not switched by HQ: both switch functions refuse it.
CREATE OR REPLACE FUNCTION public.hq_switch_set(p_slug text, p_item text, p_enabled boolean, p_reason text) RETURNS jsonb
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
  IF NOT v_item.switchable THEN RAISE EXCEPTION 'item_not_switchable' USING ERRCODE = '22023'; END IF;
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

CREATE OR REPLACE FUNCTION control_private.hq_switch_set_service(p_slug text, p_item text, p_enabled boolean, p_reason text, p_actor text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v_before public.hq_client_switches; v_actor text := nullif(btrim(coalesce(p_actor, '')), ''); v_item public.hq_catalogue;
BEGIN
  IF v_actor IS NULL THEN RAISE EXCEPTION 'actor_required' USING ERRCODE = '22023'; END IF;
  IF p_enabled IS NULL THEN RAISE EXCEPTION 'enabled_required' USING ERRCODE = '22023'; END IF;
  IF char_length(btrim(coalesce(p_reason, ''))) < 3 THEN RAISE EXCEPTION 'reason_required' USING ERRCODE = '22023'; END IF;
  PERFORM 1 FROM public.fleet_companies WHERE slug = p_slug AND status IN ('active', 'suspended');
  IF NOT FOUND THEN RAISE EXCEPTION 'client_not_found' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO v_item FROM public.hq_catalogue WHERE key = p_item AND active;
  IF NOT FOUND THEN RAISE EXCEPTION 'item_not_found' USING ERRCODE = 'P0002'; END IF;
  IF NOT v_item.switchable THEN RAISE EXCEPTION 'item_not_switchable' USING ERRCODE = '22023'; END IF;
  SELECT * INTO v_before FROM public.hq_client_switches WHERE slug = p_slug AND item_key = p_item FOR UPDATE;
  INSERT INTO public.hq_client_switches(slug, item_key, enabled, reason, updated_by, updated_at, pushed_at)
  VALUES (p_slug, p_item, p_enabled, btrim(p_reason), 'service:' || v_actor, now(), NULL)
  ON CONFLICT (slug, item_key) DO UPDATE SET enabled = excluded.enabled, reason = excluded.reason,
    updated_by = excluded.updated_by, updated_at = now();
  INSERT INTO public.fleet_audit(actor, action, slug, detail)
  VALUES ('service:' || v_actor, 'hq_switch_set', p_slug, jsonb_build_object('item', p_item,
    'nameAr', v_item.name_ar, 'nameEn', v_item.name_en,
    'before', v_before.enabled,
    'after', p_enabled, 'reason', btrim(p_reason), 'via', 'service'));
  RETURN jsonb_build_object('ok', true, 'item', p_item, 'enabled', p_enabled, 'pending', true);
END $$;

REVOKE ALL ON FUNCTION control_private.hq_catalogue_sync(jsonb), control_private.hq_wallet_prices(),
  control_private.hq_wallet_prices_record_push(text, jsonb, text),
  control_private.hq_switch_set_service(text, text, boolean, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION control_private.hq_catalogue_sync(jsonb), control_private.hq_wallet_prices(),
  control_private.hq_wallet_prices_record_push(text, jsonb, text),
  control_private.hq_switch_set_service(text, text, boolean, text, text) TO service_role;
REVOKE ALL ON FUNCTION public.hq_catalogue(), public.hq_client(text), public.hq_switch_set(text, text, boolean, text),
  public.hq_price_set(text, text, numeric, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.hq_catalogue(), public.hq_client(text), public.hq_switch_set(text, text, boolean, text),
  public.hq_price_set(text, text, numeric, date, text) TO authenticated;

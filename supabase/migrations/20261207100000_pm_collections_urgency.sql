-- Property management: Collections as a work list (docs/pm-daily-money.md, "Collections in order of urgency").
--
-- * Two keys, seeded so the release changes no one's access:
--     pm.rent.urgency   the urgency order, the "late on N of M payments" line and the work chips; to roles holding
--                       pm.rent.view
--     pm.rent.by_owner  the owner filter (the owners of each lease's unit); to roles holding pm.rent.view and
--                       pm.properties.view, the key that already shows owners on the unit
-- * app_private.pm_collections_rules(): the fixed thresholds in one place (30 days, 3 of 12, 12 months, 90 days to a
--   follow-up). A later change makes them PM rules settings beside rules_notice_days.
-- * app_pm_rent_accounts(uuid): same signature and rows. It adds, per key held:
--     pm.rent.urgency   rules, and per account days_late, promise_state (due | broken), follow_up_on, history {late, of}
--     pm.rent.by_owner  per account owners [{id, name, share}] (current ownership)
--   Without a key its fields are absent, so a person without it reads exactly what they read before.
-- * app_pm_rent_contact_log(jsonb): an optional follow_up_on (today to today + 90 days), kept in the log row's details.
--   Old callers are unchanged. Nothing is sent to anyone.
--
-- Additive and backward compatible: new keys, one new helper, two function bodies replaced with the same signatures.
-- No table changes and no company data.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- keys
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
 ('pm.rent.urgency', 'property', false, false, 'See collections in order of urgency, with late history and work filters',
  'عرض التحصيل حسب الأولوية مع سجل التأخر وعوامل تصفية المتابعة', 33),
 ('pm.rent.by_owner', 'property', false, false, 'Filter collections by owner', 'تصفية التحصيل حسب المالك', 34)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT DISTINCT m.role_id, k.key, 'all'
  FROM public.app_workspace_role_permissions m
  JOIN public.app_workspace_roles r ON r.id = m.role_id
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'property'
  CROSS JOIN (VALUES ('pm.rent.urgency'), ('pm.rent.by_owner')) k(key)
 WHERE m.permission_key = 'pm.rent.view'
   AND (k.key <> 'pm.rent.by_owner' OR EXISTS (SELECT 1 FROM public.app_workspace_role_permissions p
          WHERE p.role_id = m.role_id AND p.permission_key = 'pm.properties.view'))
ON CONFLICT (role_id, permission_key) DO NOTHING;

-- ---------------------------------------------------------------- the thresholds, in one place
CREATE FUNCTION app_private.pm_collections_rules() RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object(
    'late_days', 30,          -- the «متأخر أكثر من 30 يوماً» chip
    'repeat_late', 3,         -- «متكرر التأخر»: late on at least this many payments ...
    'history_months', 12,     -- ... in this many months; also the "late on N of M" window
    'follow_up_max_days', 90) $$;

-- Late on N of M: the instalments that fell due in the window (before today), and how many of them were paid after
-- their due date or are still unpaid. An instalment is one due day: its rent, service and VAT dues count once together,
-- and it is late when any of them is. A due's payment day is the latest of its live allocations: the receipt's received
-- date, or, for credit applied later, the day it was applied (in the workspace's time zone). Reversed allocations do
-- not count. Deposits and opening balances are left out.
CREATE FUNCTION app_private.pm_rent_late_history(p_lease uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH w AS (SELECT app_private.pm_today() AS t, (app_private.pm_collections_rules()->>'history_months')::int AS months,
                    coalesce(app_private.ws_tz(app_private.workspace_of_kind('sales')), 'Asia/Riyadh') AS tz),
  d AS (
    SELECT d.id, d.due_on, d.amount, d.allocated,
           (SELECT max(coalesce(r.received_on, (a.created_at AT TIME ZONE w.tz)::date)) FROM public.app_pm_allocations a
              LEFT JOIN public.app_pm_receipts r ON r.id = a.receipt_id
             WHERE a.due_id = d.id AND a.reversed_at IS NULL) AS paid_on
      FROM public.app_pm_dues d, w
     WHERE d.lease_id = p_lease AND d.cancelled_at IS NULL AND d.kind IN ('rent', 'service', 'vat')
       AND d.due_on < w.t AND d.due_on >= (w.t - make_interval(months => w.months))::date),
  i AS (SELECT d.due_on, bool_or(d.allocated < d.amount OR d.paid_on > d.due_on) AS late FROM d GROUP BY d.due_on)
  SELECT jsonb_build_object('of', count(*), 'late', count(*) FILTER (WHERE i.late)) FROM i $$;

-- ---------------------------------------------------------------- Collections accounts
CREATE OR REPLACE FUNCTION public.app_pm_rent_accounts(p_lease uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE t date := app_private.pm_today(); m date := date_trunc('month', app_private.pm_today())::date; m2 date;
  urgency boolean := app_private.pm_holds('pm.rent.urgency'); by_owner boolean := app_private.pm_holds('pm.rent.by_owner');
  out jsonb;
BEGIN
  PERFORM app_private.pm_require('pm.rent.view');
  PERFORM app_private.pm_money_on();
  m2 := (m + interval '1 month')::date;
  out := jsonb_build_object('today', t, 'accounts', (SELECT coalesce(jsonb_agg(x.account ORDER BY x.number), '[]'::jsonb) FROM (
    SELECT v.number, jsonb_build_object(
      'id', v.id,
      'tenant_id', app_private.pm_tenant_of(v.id),
      'unit_id', v.pm_unit_id,
      'building', (SELECT app_private.pm_unit_facts(u)->'building' FROM public.app_pm_units u WHERE u.id = v.pm_unit_id),
      'late_since', app_private.pm_rent_late_since(v.id),
      'partial', EXISTS (SELECT 1 FROM public.app_pm_dues d WHERE d.lease_id = v.id AND d.cancelled_at IS NULL
        AND d.allocated > 0 AND d.allocated < d.amount AND d.due_on <= t),
      'month_due', (SELECT coalesce(sum(d.amount), 0) FROM public.app_pm_dues d WHERE d.lease_id = v.id AND d.cancelled_at IS NULL AND d.due_on >= m AND d.due_on < m2),
      'month_paid', (SELECT coalesce(sum(d.allocated), 0) FROM public.app_pm_dues d WHERE d.lease_id = v.id AND d.cancelled_at IS NULL AND d.due_on >= m AND d.due_on < m2),
      'week_left', (SELECT coalesce(sum(d.amount - d.allocated), 0) FROM public.app_pm_dues d WHERE d.lease_id = v.id AND d.cancelled_at IS NULL
        AND d.due_on >= t AND d.due_on <= t + 6),
      'next_due_on', (SELECT min(d.due_on) FROM public.app_pm_dues d WHERE d.lease_id = v.id AND d.cancelled_at IS NULL AND d.allocated < d.amount AND d.due_on >= t),
      'next_due_left', (SELECT coalesce(sum(d.amount - d.allocated), 0) FROM public.app_pm_dues d WHERE d.lease_id = v.id AND d.cancelled_at IS NULL
        AND d.due_on = (SELECT min(e.due_on) FROM public.app_pm_dues e WHERE e.lease_id = v.id AND e.cancelled_at IS NULL AND e.allocated < e.amount AND e.due_on >= t)),
      'last_paid_on', (SELECT max(r.received_on) FROM public.app_pm_receipts r WHERE r.lease_id = v.id AND r.status = 'verified'),
      'pending_count', (SELECT count(*) FROM public.app_pm_receipts r WHERE r.lease_id = v.id AND r.status = 'pending'),
      'promise', (SELECT jsonb_build_object('id', x.id, 'amount', x.amount, 'promised_on', x.promised_on) FROM public.app_pm_promises x
        WHERE x.lease_id = v.id AND x.status = 'open' ORDER BY x.promised_on, x.id LIMIT 1))
      || CASE WHEN urgency THEN (
        WITH late AS (SELECT app_private.pm_rent_late_since(v.id) AS since,
               v.status IN ('active', 'ended', 'terminated') AND (v.balance->>'overdue')::numeric > 0 AS is_late),
        open_promise AS (SELECT min(x.promised_on) AS on_ FROM public.app_pm_promises x WHERE x.lease_id = v.id AND x.status = 'open'),
        last_promise AS (SELECT x.status, x.closed_at FROM public.app_pm_promises x WHERE x.lease_id = v.id
               ORDER BY x.created_at DESC, x.id DESC LIMIT 1),
        last_contact AS (SELECT max(g.at) AS at FROM public.app_pm_log g
               WHERE g.workspace_id = app_private.pm_ws() AND g.entity = 'lease' AND g.entity_id = v.id AND g.action = 'contact_logged'),
        next_contact AS (SELECT app_private.pm_date(g.details->>'follow_up_on') AS on_ FROM public.app_pm_log g
               WHERE g.workspace_id = app_private.pm_ws() AND g.entity = 'lease' AND g.entity_id = v.id AND g.action = 'contact_logged'
               ORDER BY g.at DESC, g.id DESC LIMIT 1)
        SELECT jsonb_build_object(
          'days_late', CASE WHEN late.is_late AND late.since IS NOT NULL THEN t - late.since END,
          -- due: an open promise whose day has come; broken: the latest promise was broken, the lease is still late and
          -- nobody has logged a contact since.
          'promise_state', CASE
            WHEN open_promise.on_ IS NOT NULL AND open_promise.on_ <= t THEN 'due'
            WHEN open_promise.on_ IS NULL AND late.is_late AND last_promise.status = 'broken'
             AND (last_contact.at IS NULL OR last_contact.at < coalesce(last_promise.closed_at, '-infinity'::timestamptz)) THEN 'broken' END,
          -- The next follow-up, only while the lease is late: the open promise's day or the day set on the latest logged
          -- contact, whichever comes first. A paid lease has none, so an old follow-up day never keeps it near the top.
          'follow_up_on', CASE WHEN NOT late.is_late THEN NULL
                               WHEN open_promise.on_ IS NULL THEN (SELECT on_ FROM next_contact)
                               WHEN (SELECT on_ FROM next_contact) IS NULL THEN open_promise.on_
                               ELSE least(open_promise.on_, (SELECT on_ FROM next_contact)) END,
          'history', app_private.pm_rent_late_history(v.id))
          FROM late, open_promise, last_contact LEFT JOIN last_promise ON true) ELSE '{}'::jsonb END
      || CASE WHEN by_owner THEN jsonb_build_object('owners', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', o->>'party_id', 'name', o->>'name', 'share', o->'share')), '[]'::jsonb)
          FROM jsonb_array_elements(app_private.pm_unit_owners(v.pm_unit_id)) o)) ELSE '{}'::jsonb END AS account
    FROM app_private.pm_rent_visible() v WHERE p_lease IS NULL OR v.id = p_lease) x));
  IF urgency THEN out := out || jsonb_build_object('rules', app_private.pm_collections_rules()); END IF;
  RETURN out;
END $$;

-- ---------------------------------------------------------------- log contact, with an optional next follow-up
CREATE OR REPLACE FUNCTION public.app_pm_rent_contact_log(p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); actor uuid := app_private.pm_actor(); l public.app_pm_leases;
  channel text := p->>'channel'; note text := app_private.pm_text(p->>'note', 500); req text := app_private.pm_text(p->>'request_id', 80); id_ bigint;
  follow date; t date := app_private.pm_today(); details jsonb;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  PERFORM app_private.pm_money_on();
  PERFORM app_private.pm_require('pm.rent.contact_log');
  SELECT * INTO l FROM public.app_pm_leases WHERE id = app_private.lz_uuid(p->>'lease_id') AND workspace_id = app_private.pm_ws();
  IF l.id IS NULL OR NOT app_private.pm_sees('pm.rent.view', l.created_by, l.pm_unit_id) THEN
    RAISE EXCEPTION 'lease_not_found: This lease is not available' USING ERRCODE = 'WS404';
  END IF;
  IF coalesce(channel, '') NOT IN ('call', 'whatsapp', 'sms', 'email', 'visit', 'other') THEN
    RAISE EXCEPTION 'contact_channel: Choose how you contacted the tenant' USING ERRCODE = 'WS422';
  END IF;
  IF note IS NULL THEN RAISE EXCEPTION 'contact_note: Write what was said' USING ERRCODE = 'WS422'; END IF;
  IF req IS NULL THEN RAISE EXCEPTION 'request_required: Try again from the screen' USING ERRCODE = 'WS422'; END IF;
  IF nullif(p->>'follow_up_on', '') IS NOT NULL THEN
    follow := app_private.pm_date(p->>'follow_up_on');
    IF follow IS NULL OR follow < t OR follow > t + (app_private.pm_collections_rules()->>'follow_up_max_days')::int THEN
      RAISE EXCEPTION 'contact_follow_up: Choose a follow-up day from today to 90 days ahead' USING ERRCODE = 'WS422';
    END IF;
  END IF;
  details := jsonb_build_object('channel', channel) || CASE WHEN follow IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('follow_up_on', follow) END;
  -- The same request again (a retry after a lost reply) returns the entry already on file.
  SELECT g.id INTO id_ FROM public.app_pm_log g WHERE g.workspace_id = app_private.pm_ws() AND g.entity = 'lease' AND g.entity_id = l.id
    AND g.action = 'contact_logged' AND g.request_id = req AND g.actor_id = actor;
  IF id_ IS NOT NULL THEN RETURN jsonb_build_object('ok', true, 'id', id_, 'duplicate', true); END IF;
  PERFORM pg_advisory_xact_lock(hashtext('pm_contact_log:' || req));
  SELECT g.id INTO id_ FROM public.app_pm_log g WHERE g.workspace_id = app_private.pm_ws() AND g.entity = 'lease' AND g.entity_id = l.id
    AND g.action = 'contact_logged' AND g.request_id = req AND g.actor_id = actor;
  IF id_ IS NOT NULL THEN RETURN jsonb_build_object('ok', true, 'id', id_, 'duplicate', true); END IF;
  INSERT INTO public.app_pm_log(workspace_id, actor_id, source, entity, entity_id, pm_unit_id, action, details, reason, request_id)
  VALUES (app_private.pm_ws(), actor, 'app', 'lease', l.id, l.pm_unit_id, 'contact_logged', details, note, req)
  RETURNING id INTO id_;
  RETURN jsonb_build_object('ok', true, 'id', id_, 'duplicate', false);
END $$;

REVOKE ALL ON FUNCTION app_private.pm_collections_rules(), app_private.pm_rent_late_history(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_pm_rent_accounts(uuid), public.app_pm_rent_contact_log(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_pm_rent_accounts(uuid), public.app_pm_rent_contact_log(jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

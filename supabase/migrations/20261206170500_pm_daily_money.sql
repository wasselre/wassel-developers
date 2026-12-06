-- Property management: daily money (Prototype 4 of the Osool study, changes 8, 9, 10 and 11;
-- owner approval 6 Dec 2026; docs/pm-daily-money.md).
--
-- Layout and steps only. Nothing here changes a payment, an allocation, a fee, a balance, an owner
-- payout or a verification: those stay in app_pm_rent_action and app_pm_finance_action as they are.
--
-- * New permission keys, one per new card, view, section or button, each seeded to the roles that
--   already had that access (so the release changes nobody's access):
--     pm.today.money, pm.today.late_rent, pm.today.receipts   -> roles with pm.today.view and pm.rent.view
--     pm.today.payouts                                        -> roles with pm.today.view and pm.finance.view
--     pm.rent.views, pm.rent.by_building, pm.rent.follow_up_log,
--     pm.rent.reminder_text, pm.rent.tenant_receipt           -> roles with pm.rent.view
--     pm.rent.contact_log                                     -> roles with pm.rent.record (as promises to pay)
--     pm.rent.payment_preview                                 -> roles with pm.rent.record or pm.rent.verify
--     pm.finance.bill_views                                   -> roles with pm.finance.view
--     pm.leasing.request_views                                -> roles with pm.leasing.view
-- * Read-only functions (STABLE; they write nothing):
--     app_pm_today_money()               Today's money figures and work cards. Lease rows follow the reader's
--                                         pm.rent.view scope (own / team / all), as Collections does.
--     app_pm_rent_accounts()             Each visible lease as an account: late since, this month's due and
--                                         paid, next due, last verified payment, open promise, building.
--     app_pm_rent_followups(uuid)        A lease's promises and logged contacts, newest first, from app_pm_log.
--     app_pm_rent_receipt_document(uuid) A verified receipt as the tenant's receipt: what it paid (its own
--                                         allocations, made at verification) and the lease's balance now.
--                                         Refused before verification.
-- * One write: app_pm_rent_contact_log(jsonb) records a contact with the tenant as one app_pm_log row
--   (entity lease, action contact_logged). No new table; it sends nothing to anyone.
--
-- Additive and backward compatible: new keys, new functions, no table or existing body changed. No company data.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- keys
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
 ('pm.today.money', 'property', false, false, 'See the money figures on Today', 'عرض أرقام التحصيل في صفحة اليوم', 2),
 ('pm.today.late_rent', 'property', false, false, 'See the late rent card on Today', 'عرض بطاقة الإيجار المتأخر في صفحة اليوم', 3),
 ('pm.today.receipts', 'property', false, false, 'See payments waiting for verification on Today', 'عرض الدفعات بانتظار التحقق في صفحة اليوم', 4),
 ('pm.today.payouts', 'property', false, false, 'See owner payouts on Today', 'عرض دفعات الملاك في صفحة اليوم', 5),
 ('pm.rent.views', 'property', false, false, 'See collections by status, with counts', 'عرض التحصيل حسب الحالة مع الأعداد', 24),
 ('pm.rent.by_building', 'property', false, false, 'See collections by building', 'عرض التحصيل حسب المبنى', 25),
 ('pm.rent.follow_up_log', 'property', false, false, 'See a lease''s follow-up log: promises and contacts', 'عرض سجل متابعة العقد: الوعود والتواصل', 26),
 ('pm.rent.contact_log', 'property', false, false, 'Log a contact with a tenant about rent', 'تسجيل تواصل مع المستأجر بشأن الإيجار', 27),
 ('pm.rent.reminder_text', 'property', false, false, 'Copy a reminder text (nothing is sent)', 'نسخ نص تذكير (لا يُرسل شيء)', 28),
 ('pm.rent.payment_preview', 'property', false, false, 'See where a payment goes before saving or verifying it', 'عرض توزيع الدفعة قبل تسجيلها أو التحقق منها', 29),
 ('pm.rent.tenant_receipt', 'property', false, false, 'Print the tenant''s receipt for a verified payment', 'طباعة سند قبض المستأجر لدفعة متحقق منها', 30),
 ('pm.finance.bill_views', 'property', false, false, 'See supplier bills by status, with counts', 'عرض فواتير الموردين حسب الحالة مع الأعداد', 31),
 ('pm.leasing.request_views', 'property', false, false, 'See enquiries and applications by status, with counts', 'عرض الاستفسارات والطلبات حسب الحالة مع الأعداد', 32)
ON CONFLICT (key) DO NOTHING;

-- Each new key goes to the property roles that already hold every key it depends on.
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT r.id, g.key, 'all'
  FROM (VALUES
    ('pm.today.money', ARRAY['pm.today.view', 'pm.rent.view']),
    ('pm.today.late_rent', ARRAY['pm.today.view', 'pm.rent.view']),
    ('pm.today.receipts', ARRAY['pm.today.view', 'pm.rent.view']),
    ('pm.today.payouts', ARRAY['pm.today.view', 'pm.finance.view']),
    ('pm.rent.views', ARRAY['pm.rent.view']),
    ('pm.rent.by_building', ARRAY['pm.rent.view']),
    ('pm.rent.follow_up_log', ARRAY['pm.rent.view']),
    ('pm.rent.reminder_text', ARRAY['pm.rent.view']),
    ('pm.rent.tenant_receipt', ARRAY['pm.rent.view']),
    ('pm.rent.contact_log', ARRAY['pm.rent.record']),
    ('pm.finance.bill_views', ARRAY['pm.finance.view']),
    ('pm.leasing.request_views', ARRAY['pm.leasing.view'])) g(key, needs)
  JOIN public.app_workspace_roles r ON true
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'property'
 WHERE (SELECT count(DISTINCT m.permission_key) FROM public.app_workspace_role_permissions m
         WHERE m.role_id = r.id AND m.permission_key = ANY (g.needs)) = cardinality(g.needs)
ON CONFLICT (role_id, permission_key) DO NOTHING;
-- The payment preview: whoever records receipts or verifies them.
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT DISTINCT m.role_id, 'pm.rent.payment_preview', 'all'
  FROM public.app_workspace_role_permissions m
  JOIN public.app_workspace_roles r ON r.id = m.role_id
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'property'
 WHERE m.permission_key IN ('pm.rent.record', 'pm.rent.verify')
ON CONFLICT (role_id, permission_key) DO NOTHING;

-- ---------------------------------------------------------------- shared read helpers
-- The leases Collections shows the signed-in person (app_pm_rent's own filter), with the balance.
CREATE FUNCTION app_private.pm_rent_visible() RETURNS TABLE (id uuid, number text, status text, pm_unit_id uuid, balance jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT l.id, l.number, l.status, l.pm_unit_id, app_private.pm_lease_balance(l.id)
    FROM public.app_pm_leases l
   WHERE l.workspace_id = app_private.pm_ws() AND l.status IN ('approved', 'active', 'ended', 'terminated')
     AND app_private.pm_sees('pm.rent.view', l.created_by, l.pm_unit_id) $$;

-- The earliest day an unpaid due on the lease fell overdue, or NULL.
CREATE FUNCTION app_private.pm_rent_late_since(p_lease uuid) RETURNS date
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT min(d.due_on) FROM public.app_pm_dues d
   WHERE d.lease_id = p_lease AND d.cancelled_at IS NULL AND d.allocated < d.amount AND d.due_on < app_private.pm_today() $$;

-- ---------------------------------------------------------------- Today: money figures and work cards
CREATE FUNCTION public.app_pm_today_money() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ws uuid := app_private.pm_ws(); t date := app_private.pm_today(); m date := date_trunc('month', app_private.pm_today())::date;
  m2 date; rent boolean := coalesce((app_private.pm_settings()->>'rent_enabled')::boolean, false);
  sees boolean := app_private.pm_holds('pm.rent.view'); out jsonb;
BEGIN
  PERFORM app_private.pm_require('pm.today.view');
  m2 := (m + interval '1 month')::date;
  out := jsonb_build_object('as_of', now(), 'today', t, 'rent_enabled', rent, 'money', NULL, 'late_rent', NULL, 'receipts', NULL, 'payouts', NULL);
  IF NOT rent THEN RETURN out; END IF;

  IF sees AND app_private.pm_holds('pm.today.money') THEN
    out := out || jsonb_build_object('money', (
      WITH v AS (SELECT * FROM app_private.pm_rent_visible()),
      month AS (SELECT coalesce(sum(d.amount), 0) AS due, coalesce(sum(d.allocated), 0) AS paid
        FROM public.app_pm_dues d JOIN v ON v.id = d.lease_id WHERE d.cancelled_at IS NULL AND d.due_on >= m AND d.due_on < m2)
      SELECT jsonb_build_object(
        'late_total', coalesce((SELECT sum((v.balance->>'overdue')::numeric) FROM v WHERE v.status IN ('active', 'ended', 'terminated')), 0),
        'late_leases', (SELECT count(*) FROM v WHERE v.status IN ('active', 'ended', 'terminated') AND (v.balance->>'overdue')::numeric > 0),
        'due_month', month.due, 'collected_month', month.paid,
        -- What can be paid to owners now, as Finance shows it ("Can be paid now"): each owner's position after uncollected
        -- rent, the reserve and payouts already proposed (app_private.pm_owner_position). A book balance is not cash.
        'payable_owners', CASE WHEN app_private.pm_holds('pm.finance.view') THEN coalesce((SELECT sum((app_private.pm_owner_position(o.party_id)->>'available')::numeric)
          FROM (SELECT DISTINCT jl.party_id FROM public.app_pm_journal_lines jl JOIN public.app_pm_journals j ON j.id = jl.journal_id
                 WHERE j.workspace_id = ws AND jl.account = 'owner_payable' AND jl.party_id IS NOT NULL) o), 0) END)
      FROM month));
  END IF;

  IF sees AND app_private.pm_holds('pm.today.late_rent') THEN
    out := out || jsonb_build_object('late_rent', (
      WITH late AS (SELECT v.*, (v.balance->>'overdue')::numeric AS overdue FROM app_private.pm_rent_visible() v
        WHERE v.status IN ('active', 'ended', 'terminated') AND (v.balance->>'overdue')::numeric > 0)
      SELECT jsonb_build_object('count', (SELECT count(*) FROM late),
        'total', coalesce((SELECT sum(overdue) FROM late), 0),
        'rows', coalesce((SELECT jsonb_agg(x.row ORDER BY x.overdue DESC, x.number) FROM (
          SELECT late.overdue, late.number, jsonb_build_object('lease_id', late.id, 'number', late.number, 'overdue', late.overdue,
            'since', app_private.pm_rent_late_since(late.id),
            'partial', EXISTS (SELECT 1 FROM public.app_pm_dues d WHERE d.lease_id = late.id AND d.cancelled_at IS NULL
              AND d.allocated > 0 AND d.allocated < d.amount AND d.due_on < t),
            'unit', (SELECT jsonb_build_object('id', u.id, 'label', app_private.pm_unit_facts(u)->>'label') FROM public.app_pm_units u WHERE u.id = late.pm_unit_id),
            'tenant', (SELECT jsonb_build_object('id', p.id, 'name', app_private.pm_party_name(p)) FROM public.app_pm_parties p
              WHERE p.id = app_private.pm_tenant_of(late.id))) AS row
          FROM late ORDER BY late.overdue DESC, late.number LIMIT 5) x), '[]'::jsonb))));
  END IF;

  IF sees AND app_private.pm_holds('pm.today.receipts') THEN
    out := out || jsonb_build_object('receipts', (
      SELECT jsonb_build_object('count', count(*), 'total', coalesce(sum(r.amount), 0), 'oldest_recorded_at', min(r.recorded_at))
        FROM public.app_pm_receipts r JOIN app_private.pm_rent_visible() v ON v.id = r.lease_id
       WHERE r.workspace_id = ws AND r.status = 'pending'));
  END IF;

  IF app_private.pm_holds('pm.today.payouts') AND app_private.pm_holds('pm.finance.view') THEN
    out := out || jsonb_build_object('payouts', (
      SELECT jsonb_build_object('count', (SELECT count(*) FROM public.app_pm_settlements s WHERE s.workspace_id = ws AND s.status IN ('proposed', 'approved')),
        'rows', coalesce((SELECT jsonb_agg(x.row ORDER BY x.proposed_at) FROM (
          SELECT s.proposed_at, jsonb_build_object('id', s.id, 'amount', s.amount, 'status', s.status, 'proposed_at', s.proposed_at,
            'owner', (SELECT jsonb_build_object('id', p.id, 'name', app_private.pm_party_name(p)) FROM public.app_pm_parties p WHERE p.id = s.owner_party_id)) AS row
            FROM public.app_pm_settlements s WHERE s.workspace_id = ws AND s.status IN ('proposed', 'approved')
           ORDER BY s.proposed_at LIMIT 5) x), '[]'::jsonb))));
  END IF;
  RETURN out;
END $$;

-- ---------------------------------------------------------------- Collections as an account
CREATE FUNCTION public.app_pm_rent_accounts(p_lease uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE t date := app_private.pm_today(); m date := date_trunc('month', app_private.pm_today())::date; m2 date;
BEGIN
  PERFORM app_private.pm_require('pm.rent.view');
  PERFORM app_private.pm_money_on();
  m2 := (m + interval '1 month')::date;
  RETURN jsonb_build_object('today', t, 'accounts', (SELECT coalesce(jsonb_agg(jsonb_build_object(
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
        WHERE x.lease_id = v.id AND x.status = 'open' ORDER BY x.promised_on, x.id LIMIT 1)) ORDER BY v.number), '[]'::jsonb)
    FROM app_private.pm_rent_visible() v WHERE p_lease IS NULL OR v.id = p_lease));
END $$;

-- ---------------------------------------------------------------- the lease's follow-up log
CREATE FUNCTION public.app_pm_rent_followups(p_lease uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.pm_require('pm.rent.view');
  PERFORM app_private.pm_require('pm.rent.follow_up_log');
  PERFORM app_private.pm_money_on();
  IF NOT EXISTS (SELECT 1 FROM app_private.pm_rent_visible() v WHERE v.id = p_lease) THEN
    RAISE EXCEPTION 'lease_not_found: This lease is not available' USING ERRCODE = 'WS404';
  END IF;
  RETURN jsonb_build_object('entries', (SELECT coalesce(jsonb_agg(x.row ORDER BY x.at DESC, x.id DESC), '[]'::jsonb) FROM (
    SELECT g.at, g.id, jsonb_build_object('id', g.id, 'at', g.at, 'action', g.action, 'details', g.details, 'reason', g.reason,
      'actor', app_private.pm_user_name(g.actor_id)) AS row
      FROM public.app_pm_log g
     WHERE g.workspace_id = app_private.pm_ws() AND g.entity = 'lease' AND g.entity_id = p_lease
       AND g.action IN ('promise_added', 'promise_kept', 'promise_broken', 'promise_cancelled', 'contact_logged')
     ORDER BY g.at DESC, g.id DESC LIMIT 100) x));
END $$;

-- ---------------------------------------------------------------- logging a contact (the one write)
CREATE FUNCTION public.app_pm_rent_contact_log(p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); actor uuid := app_private.pm_actor(); l public.app_pm_leases;
  channel text := p->>'channel'; note text := app_private.pm_text(p->>'note', 500); req text := app_private.pm_text(p->>'request_id', 80); id_ bigint;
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
  -- The same request again (a retry after a lost reply) returns the entry already on file.
  SELECT g.id INTO id_ FROM public.app_pm_log g WHERE g.workspace_id = app_private.pm_ws() AND g.entity = 'lease' AND g.entity_id = l.id
    AND g.action = 'contact_logged' AND g.request_id = req AND g.actor_id = actor;
  IF id_ IS NOT NULL THEN RETURN jsonb_build_object('ok', true, 'id', id_, 'duplicate', true); END IF;
  PERFORM pg_advisory_xact_lock(hashtext('pm_contact_log:' || req));
  SELECT g.id INTO id_ FROM public.app_pm_log g WHERE g.workspace_id = app_private.pm_ws() AND g.entity = 'lease' AND g.entity_id = l.id
    AND g.action = 'contact_logged' AND g.request_id = req AND g.actor_id = actor;
  IF id_ IS NOT NULL THEN RETURN jsonb_build_object('ok', true, 'id', id_, 'duplicate', true); END IF;
  INSERT INTO public.app_pm_log(workspace_id, actor_id, source, entity, entity_id, pm_unit_id, action, details, reason, request_id)
  VALUES (app_private.pm_ws(), actor, 'app', 'lease', l.id, l.pm_unit_id, 'contact_logged', jsonb_build_object('channel', channel), note, req)
  RETURNING id INTO id_;
  RETURN jsonb_build_object('ok', true, 'id', id_, 'duplicate', false);
END $$;

-- ---------------------------------------------------------------- the tenant's receipt
CREATE FUNCTION public.app_pm_rent_receipt_document(p_receipt uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE r public.app_pm_receipts; l public.app_pm_leases; allocs jsonb; used numeric;
BEGIN
  PERFORM app_private.pm_require('pm.rent.view');
  PERFORM app_private.pm_require('pm.rent.tenant_receipt');
  PERFORM app_private.pm_money_on();
  SELECT * INTO r FROM public.app_pm_receipts WHERE id = p_receipt AND workspace_id = app_private.pm_ws();
  IF r.id IS NOT NULL THEN SELECT * INTO l FROM public.app_pm_leases WHERE id = r.lease_id; END IF;
  IF r.id IS NULL OR l.id IS NULL OR NOT app_private.pm_sees('pm.rent.view', l.created_by, l.pm_unit_id) THEN
    RAISE EXCEPTION 'receipt_not_found: This receipt is not available' USING ERRCODE = 'WS404';
  END IF;
  IF r.status <> 'verified' THEN
    RAISE EXCEPTION 'receipt_not_verified: A receipt is issued only after the payment is verified' USING ERRCODE = 'WS409';
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('due_id', d.id, 'kind', d.kind, 'period_from', d.period_from, 'period_to', d.period_to,
      'due_on', d.due_on, 'amount', a.amount)
      ORDER BY d.due_on, CASE d.kind WHEN 'opening' THEN 0 WHEN 'deposit' THEN 1 WHEN 'rent' THEN 2 WHEN 'vat' THEN 3 ELSE 4 END, d.id), '[]'::jsonb),
    coalesce(sum(a.amount), 0)
    INTO allocs, used
    FROM public.app_pm_allocations a JOIN public.app_pm_dues d ON d.id = a.due_id
   WHERE a.receipt_id = r.id AND a.reversed_at IS NULL;
  RETURN jsonb_build_object(
    'receipt', jsonb_build_object('id', r.id, 'amount', r.amount, 'received_on', r.received_on, 'method', r.method, 'reference', r.reference,
      'decided_at', r.decided_at, 'decided_by', app_private.pm_user_name(r.decided_by)),
    'lease', jsonb_build_object('id', l.id, 'number', l.number),
    'unit', (SELECT app_private.pm_unit_facts(u) FROM public.app_pm_units u WHERE u.id = l.pm_unit_id),
    'tenant', (SELECT jsonb_build_object('id', p.id, 'name', app_private.pm_party_name(p)) FROM public.app_pm_parties p WHERE p.id = app_private.pm_tenant_of(l.id)),
    'allocations', allocs,
    'credit_added', r.amount - used,
    'balance_now', app_private.pm_lease_balance(l.id),
    'balance_on', app_private.pm_today());
END $$;

-- ---------------------------------------------------------------- grants
REVOKE ALL ON FUNCTION app_private.pm_rent_visible(), app_private.pm_rent_late_since(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_pm_today_money(), public.app_pm_rent_accounts(uuid), public.app_pm_rent_followups(uuid),
  public.app_pm_rent_contact_log(jsonb), public.app_pm_rent_receipt_document(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_pm_today_money(), public.app_pm_rent_accounts(uuid), public.app_pm_rent_followups(uuid),
  public.app_pm_rent_contact_log(jsonb), public.app_pm_rent_receipt_document(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

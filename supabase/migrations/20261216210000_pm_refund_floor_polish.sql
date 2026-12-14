-- Lease money polish (daily batch, 14 Dec 2026; coordinator go):
--   M1 (business review of 14 Dec): a refund for a due flagged by an early end can be dated from the lease's end day. Until now
--      the floor was the day the office entered the end, so a refund handed over at the move-out meeting and recorded later
--      could not carry its real date. The floor is the earlier of the end day and the day it was flagged (an end entered ahead
--      of its day does not hold the refund back), and never before the latest receipt day still applied to the due.
--   TEST check of 14 Dec: the refund picker's earliest day ignored a receipt recorded after the flag day; the server refused it
--      only on save. The decision's read (app_pm_due_fee_back) now returns the server's floor (refund_floor) for the picker.
--   M4 (business review of 14 Dec): an early end cut a VAT due by days with its own rounding, so it could differ by a halala
--      from the rent's VAT rate times the cut rent. The VAT due now follows its rent: the version's VAT rate times the cut rent.
-- Additive: one new private function and CREATE OR REPLACE of three functions with the same signatures and grants; no data
-- is changed (no backfill).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- The first day a flagged due's refund can be dated: the cancellation or early end, and after the money came in.
CREATE OR REPLACE FUNCTION app_private.pm_refund_floor(p_due uuid) RETURNS date
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT greatest(
    CASE WHEN d.refund_after_end IS NOT NULL AND l.ended_on IS NOT NULL
      THEN least(l.ended_on, (d.refund_review_at AT TIME ZONE 'Asia/Riyadh')::date)
      ELSE (d.refund_review_at AT TIME ZONE 'Asia/Riyadh')::date END,
    (SELECT max(r.received_on) FROM public.app_pm_allocations a JOIN public.app_pm_receipts r ON r.id = a.receipt_id
      WHERE a.due_id = d.id AND a.reversed_at IS NULL))
  FROM public.app_pm_dues d JOIN public.app_pm_leases l ON l.id = d.lease_id WHERE d.id = p_due
$$;
REVOKE ALL ON FUNCTION app_private.pm_refund_floor(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.app_pm_due_refund_decide(p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); d public.app_pm_dues; l public.app_pm_leases; note_ text := app_private.pm_text(p->>'note', 500);
  amt numeric; paid_on_ date; floor_ date; ref_ text := app_private.pm_text(p->>'reference', 80); cn text := app_private.pm_text(p->>'credit_note', 80);
  parts jsonb; share jsonb; lines jsonb := '[]'::jsonb; fl jsonb := '[]'::jsonb; o jsonb; x numeric; sum_ numeric := 0; big int; i int := 0;
  ratio numeric; fr numeric; fee_vat numeric := 0; fee_total numeric := 0; rent_vat numeric := 0; back jsonb := NULL; label_ text;
BEGIN
  PERFORM app_private.pm_require('pm.finance.manage');
  PERFORM app_private.pm_money_on();
  SELECT * INTO d FROM public.app_pm_dues WHERE id = app_private.lz_uuid(p->>'id') AND workspace_id = app_private.pm_ws() FOR UPDATE;
  SELECT * INTO l FROM public.app_pm_leases WHERE id = d.lease_id;
  IF d.id IS NULL OR NOT app_private.pm_sees('pm.rent.view', l.created_by, l.pm_unit_id) THEN RAISE EXCEPTION 'due_not_found: This due is not available' USING ERRCODE = 'WS404'; END IF;
  IF d.refund_review_at IS NULL THEN RAISE EXCEPTION 'refund_not_flagged: This due is not waiting for a refund decision' USING ERRCODE = 'WS409'; END IF;
  IF d.refund_decided_at IS NOT NULL THEN
    IF d.refund_decision = p->>'decision' THEN
      RETURN jsonb_build_object('ok', true, 'id', d.id, 'decision', d.refund_decision, 'repeated', true, 'refunded', d.refund_amount,
        'fee_returned', (SELECT z.details->'fee_returned' FROM public.app_pm_log z WHERE z.entity = 'due' AND z.entity_id = d.id AND z.action = 'due_fee_returned' ORDER BY z.id DESC LIMIT 1));
    END IF;
    RAISE EXCEPTION 'refund_decided: The refund was already decided' USING ERRCODE = 'WS409';
  END IF;
  IF coalesce(p->>'decision', '') NOT IN ('refunded', 'kept') THEN RAISE EXCEPTION 'refund_decision: Choose refunded or kept' USING ERRCODE = 'WS422'; END IF;
  IF note_ IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
  IF p->>'decision' = 'kept' THEN
    UPDATE public.app_pm_dues SET refund_decision = 'kept', refund_decided_at = now(), refund_decided_by = app_private.pm_actor(), refund_note = note_ WHERE id = d.id;
    PERFORM app_private.pm_log('due', d.id, 'due_refund_decided', l.pm_unit_id, jsonb_build_object('lease_id', l.id, 'decision', 'kept', 'paid', d.allocated), note_);
    RETURN jsonb_build_object('ok', true, 'id', d.id, 'decision', 'kept', 'repeated', false, 'refunded', NULL, 'fee_returned', NULL);
  END IF;

  -- «refunded»: what, when and how.
  amt := CASE WHEN nullif(p->>'amount', '') IS NULL THEN d.allocated ELSE app_private.pm_money(p->>'amount') END;
  IF amt IS NULL OR amt <= 0 OR amt > d.allocated THEN
    RAISE EXCEPTION 'refund_amount: The refund must be more than 0 and at most the % paid', d.allocated USING ERRCODE = 'WS422';
  END IF;
  paid_on_ := app_private.pm_date(p->>'paid_on');
  IF paid_on_ IS NULL OR paid_on_ > app_private.pm_today() THEN RAISE EXCEPTION 'refund_paid_on: Write the day the tenant was paid, not after today' USING ERRCODE = 'WS422'; END IF;
  -- RV-T20-1: the tenant is paid back after the money came in and after the lease was cancelled, never before.
  -- M1: after an early end, from the end day (when it is earlier than the day the end was entered).
  floor_ := app_private.pm_refund_floor(d.id);
  IF paid_on_ < floor_ THEN
    RAISE EXCEPTION 'refund_paid_on: The tenant cannot be paid back before % (the day the money came in or the lease was cancelled or ended)', floor_ USING ERRCODE = 'WS422';
  END IF;
  IF ref_ IS NULL THEN RAISE EXCEPTION 'refund_reference: Write the refund transfer''s reference' USING ERRCODE = 'WS422'; END IF;
  parts := app_private.pm_due_paid_parts(d.id);
  IF d.posted_journal_id IS NULL OR coalesce((parts->>'owed')::numeric, 0) <= 0 THEN
    RAISE EXCEPTION 'refund_not_posted: This due''s money is not in the books; correct it in Property finance first' USING ERRCODE = 'WS409';
  END IF;
  ratio := amt / (parts->>'owed')::numeric;
  fr := amt / d.allocated;
  share := app_private.pm_due_fee_share(d.id);
  rent_vat := round(coalesce((parts->>'vat')::numeric, 0) * ratio, 2);
  fee_vat := round((share->>'vat')::numeric * fr, 2);
  IF (rent_vat > 0 OR fee_vat > 0) AND cn IS NULL THEN
    RAISE EXCEPTION 'credit_note_required: VAT goes back with this refund; write the number of the credit note you issued' USING ERRCODE = 'WS422';
  END IF;
  label_ := l.number || ' ' || d.kind || ' ' || to_char(coalesce(d.period_from, d.due_on), 'YYYY-MM-DD');

  -- The refunded money out of what the due credited, against the office's cash.
  FOR o IN SELECT x_ FROM jsonb_array_elements(parts->'lines') x_ LOOP
    i := i + 1;
    x := round((o->>'net')::numeric * ratio, 2);
    IF x = 0 THEN CONTINUE; END IF;
    lines := lines || jsonb_build_array(jsonb_build_object('account', o->>'account', 'party_id', o->>'party_id', 'pm_unit_id', o->>'pm_unit_id',
      'lease_id', o->>'lease_id', CASE WHEN x > 0 THEN 'debit' ELSE 'credit' END, abs(x), 'basis', jsonb_build_object('due_id', d.id, 'refund', true)));
    sum_ := sum_ + x;
  END LOOP;
  IF sum_ <> amt THEN
    -- The rounding halala goes to the largest owner line (or the largest line when there is no owner line).
    SELECT k - 1 INTO big FROM jsonb_array_elements(lines) WITH ORDINALITY z(v, k)
     ORDER BY (v->>'account' = 'owner_payable') DESC, coalesce((v->>'debit')::numeric, 0) DESC LIMIT 1;
    lines := jsonb_set(lines, ARRAY[big::text, 'debit'], to_jsonb(round(coalesce((lines->big->>'debit')::numeric, 0) + amt - sum_, 2)));
  END IF;
  lines := lines || jsonb_build_array(jsonb_build_object('account', 'office_cash', 'pm_unit_id', l.pm_unit_id, 'lease_id', l.id, 'credit', amt,
    'basis', jsonb_build_object('due_id', d.id, 'refund', true, 'reference', ref_)));
  PERFORM app_private.pm_post('reversal', d.id, paid_on_, 'استرداد للمستأجر / Refund to the tenant: ' || label_ || ' (' || ref_ || ')', lines, d.posted_journal_id);

  -- The fee on that money back to the owners who paid it.
  FOR o IN SELECT x_ FROM jsonb_array_elements(share->'owners') x_ LOOP
    x := round((o->>'amount')::numeric * fr, 2);
    IF x <= 0 THEN CONTINUE; END IF;
    fl := fl || jsonb_build_array(jsonb_build_object('account', 'owner_payable', 'party_id', o->>'party_id', 'pm_unit_id', o->>'pm_unit_id',
      'lease_id', o->>'lease_id', 'credit', x, 'basis', jsonb_build_object('due_id', d.id, 'fee_returned', true)));
    fee_total := fee_total + x;
  END LOOP;
  fee_vat := least(fee_vat, fee_total);
  IF fee_total > 0 THEN
    IF fee_total - fee_vat > 0 THEN fl := fl || jsonb_build_array(jsonb_build_object('account', 'fee_income', 'pm_unit_id', l.pm_unit_id, 'lease_id', l.id, 'debit', fee_total - fee_vat)); END IF;
    IF fee_vat > 0 THEN fl := fl || jsonb_build_array(jsonb_build_object('account', 'vat_payable', 'pm_unit_id', l.pm_unit_id, 'lease_id', l.id, 'debit', fee_vat)); END IF;
    PERFORM app_private.pm_post('fee', d.id, paid_on_, 'أتعاب أُعيدت للمالك / Management fee returned to the owner: ' || label_
      || coalesce(' (' || cn || ')', ''), fl);
    UPDATE public.app_pm_fees SET refund_returned = true WHERE id IN (SELECT (z #>> '{}')::uuid FROM jsonb_array_elements(share->'fees') z);
  END IF;
  back := jsonb_build_object('fee', fee_total - fee_vat, 'vat', fee_vat, 'total', fee_total, 'fees', share->'fees',
    'owners', (SELECT coalesce(jsonb_agg(jsonb_build_object('party_id', z->>'party_id', 'amount', (z->>'credit')::numeric,
        'name', (SELECT app_private.pm_party_name(pp) FROM public.app_pm_parties pp WHERE pp.id = (z->>'party_id')::uuid))), '[]'::jsonb)
      FROM jsonb_array_elements(fl) z WHERE z->>'account' = 'owner_payable'));

  UPDATE public.app_pm_dues SET refund_decision = 'refunded', refund_decided_at = now(), refund_decided_by = app_private.pm_actor(), refund_note = note_,
    refund_amount = amt, refund_paid_on = paid_on_, refund_reference = ref_, refund_credit_note = cn WHERE id = d.id;
  PERFORM app_private.pm_log('due', d.id, 'due_refund_decided', l.pm_unit_id, jsonb_build_object('lease_id', l.id, 'decision', 'refunded', 'paid', d.allocated,
    'refunded', amt, 'kept', d.allocated - amt, 'paid_on', paid_on_, 'reference', ref_, 'credit_note', cn, 'vat_back', rent_vat + fee_vat), note_);
  PERFORM app_private.pm_log('due', d.id, 'due_fee_returned', l.pm_unit_id, jsonb_build_object('lease_id', l.id, 'fee_returned', back), NULL, 'system');
  RETURN jsonb_build_object('ok', true, 'id', d.id, 'decision', 'refunded', 'repeated', false, 'refunded', amt, 'fee_returned', back);
END $$;
REVOKE ALL ON FUNCTION public.app_pm_due_refund_decide(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_pm_due_refund_decide(jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION app_private.pm_lease_end_dues(p_lease uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE l public.app_pm_leases; d record; why text; n integer := 0; cut integer := 0; flagged integer := 0; paid numeric := 0;
  closed boolean; held boolean; days_kept integer; days_all integer; earned numeric; after_ numeric; off numeric; tenant uuid; lines jsonb; part jsonb;
  on_ date; rent_earned jsonb := '{}'::jsonb; pct numeric;
BEGIN
  SELECT * INTO l FROM public.app_pm_leases WHERE id = p_lease;
  IF l.id IS NULL OR l.status NOT IN ('ended', 'terminated') OR l.ended_on IS NULL OR l.ends_on IS NULL OR l.ended_on >= l.ends_on THEN
    RETURN jsonb_build_object('cancelled', 0, 'cut', 0, 'flagged', 0, 'paid', 0);
  END IF;
  why := left('Lease ended early on ' || l.ended_on::text || coalesce(': ' || nullif(btrim(l.end_reason), ''), ''), 500);
  tenant := app_private.pm_tenant_of(l.id);
  FOR d IN SELECT * FROM public.app_pm_dues
      WHERE lease_id = l.id AND cancelled_at IS NULL AND kind IN ('rent', 'service', 'vat') AND period_from IS NOT NULL
        AND coalesce(period_to, period_from) > l.ended_on
        -- Idempotent: a due already cut for this end is not cut again.
        AND NOT EXISTS (SELECT 1 FROM public.app_pm_log z WHERE z.entity = 'due' AND z.entity_id = app_pm_dues.id AND z.action = 'due_reduced_to_end')
      ORDER BY period_from, kind FOR UPDATE LOOP
    on_ := greatest(app_private.pm_today(), d.due_on);
    closed := EXISTS (SELECT 1 FROM public.app_pm_periods pp WHERE pp.workspace_id = d.workspace_id AND pp.status = 'closed'
      AND (pp.period = to_char(d.due_on, 'YYYY-MM')
        OR pp.period = (SELECT to_char(j.posted_on, 'YYYY-MM') FROM public.app_pm_journals j WHERE j.id = d.posted_journal_id)
        OR (d.posted_journal_id IS NOT NULL AND pp.period = to_char(on_, 'YYYY-MM'))));
    held := EXISTS (SELECT 1 FROM public.app_pm_disputes x WHERE x.due_id = d.id AND x.status = 'open');
    IF d.period_from > l.ended_on THEN
      -- Wholly after the end: dropped unless money, a dispute or a closed month keeps it.
      IF d.allocated = 0 AND NOT held AND NOT closed THEN
        IF d.posted_journal_id IS NOT NULL THEN PERFORM app_private.pm_reverse(d.posted_journal_id, on_, 'Lease ended early'); END IF;
        UPDATE public.app_pm_dues SET cancelled_at = now(), cancel_reason = why WHERE id = d.id;
        PERFORM app_private.pm_log('due', d.id, 'due_cancelled', l.pm_unit_id, jsonb_build_object('lease_id', l.id, 'kind', d.kind,
          'amount', d.amount, 'reversed_journal_id', d.posted_journal_id, 'ended_early', true), why, 'system');
        n := n + 1;
        CONTINUE;
      END IF;
      earned := 0;
    ELSE
      -- Spans the end day: it earns its days up to the end (the end day itself is kept).
      days_kept := l.ended_on - d.period_from + 1;
      days_all := coalesce(d.period_to, d.period_from) - d.period_from + 1;
      earned := round(d.amount * days_kept / days_all, 2);
      -- M4: the VAT due follows its rent's cut (15% of the cut rent), not its own rounding, so they never differ by a halala.
      IF d.kind = 'rent' THEN
        rent_earned := rent_earned || jsonb_build_object(d.period_from::text, earned);
      ELSIF d.kind = 'vat' AND rent_earned ? d.period_from::text THEN
        SELECT v.vat_percent INTO pct FROM public.app_pm_lease_versions v WHERE v.id = d.version_id;
        IF coalesce(pct, 0) > 0 THEN earned := least(d.amount, round((rent_earned->>d.period_from::text)::numeric * pct / 100, 2)); END IF;
      END IF;
    END IF;
    after_ := greatest(d.allocated - earned, 0);
    -- A closed month or an open dispute leaves the due as it is; otherwise it is cut to what it earns, never below what was paid.
    IF NOT closed AND NOT held AND earned < d.amount THEN
      off := d.amount - greatest(earned, d.allocated);
      IF off > 0 THEN
        IF d.posted_journal_id IS NOT NULL THEN
          lines := jsonb_build_array(jsonb_build_object('account', 'tenant_receivable', 'party_id', tenant, 'pm_unit_id', l.pm_unit_id, 'lease_id', l.id, 'credit', off));
          IF d.kind = 'vat' THEN
            lines := lines || jsonb_build_array(jsonb_build_object('account', 'vat_payable', 'pm_unit_id', l.pm_unit_id, 'lease_id', l.id, 'debit', off));
          ELSE
            FOR part IN SELECT x FROM jsonb_array_elements(app_private.pm_owner_split(l.pm_unit_id, coalesce(d.period_from, d.due_on), off)) x LOOP
              lines := lines || jsonb_build_array(jsonb_build_object('account', 'owner_payable', 'party_id', part->>'party_id', 'pm_unit_id', l.pm_unit_id,
                'lease_id', l.id, 'debit', part->>'amount', 'basis', part));
            END LOOP;
          END IF;
          PERFORM app_private.pm_post('adjustment', d.id, on_, 'Lease ended early: ' || d.kind || ' after ' || l.ended_on::text || ' dropped', lines);
        END IF;
        UPDATE public.app_pm_dues SET amount = d.amount - off WHERE id = d.id;
        PERFORM app_private.pm_log('due', d.id, 'due_reduced_to_end', l.pm_unit_id, jsonb_build_object('lease_id', l.id, 'kind', d.kind,
          'from', d.amount, 'to', d.amount - off, 'ended_on', l.ended_on), why, 'system');
        cut := cut + 1;
      END IF;
    END IF;
    -- Money paid for after the end, or a due a dispute or a closed month kept whole although it earns less: the office decides
    -- (refund review), starting from the money paid for after the end.
    IF d.refund_review_at IS NULL AND (after_ > 0 OR ((closed OR held) AND earned < d.amount)) THEN
      UPDATE public.app_pm_dues SET refund_review_at = now(), refund_after_end = after_ WHERE id = d.id;
      PERFORM app_private.pm_log('due', d.id, 'due_refund_review', l.pm_unit_id, jsonb_build_object('lease_id', l.id, 'kind', d.kind,
        'amount', d.amount, 'paid', d.allocated, 'earned', earned, 'paid_after_end', after_, 'ended_on', l.ended_on),
        CASE WHEN after_ > 0 THEN 'Lease ended early with money paid for after the end; the office decides the refund'
             ELSE 'Lease ended early; this due was kept whole for an open dispute or a closed month' END, 'system');
      flagged := flagged + 1;
      paid := paid + after_;
    END IF;
  END LOOP;
  IF n > 0 OR cut > 0 OR flagged > 0 THEN
    PERFORM app_private.pm_log('lease', l.id, 'lease_ended_dues', l.pm_unit_id,
      jsonb_build_object('cancelled', n, 'cut', cut, 'refund_review', flagged, 'paid_after_end', paid, 'ended_on', l.ended_on), why, 'system');
  END IF;
  RETURN jsonb_build_object('cancelled', n, 'cut', cut, 'flagged', flagged, 'paid', paid);
END $$;
REVOKE ALL ON FUNCTION app_private.pm_lease_end_dues(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.app_pm_due_fee_back(p_due uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE d public.app_pm_dues; l public.app_pm_leases; s jsonb; parts jsonb; ratio numeric;
BEGIN
  PERFORM app_private.pm_require('pm.rent.view');
  PERFORM app_private.pm_money_on();
  SELECT * INTO d FROM public.app_pm_dues WHERE id = p_due AND workspace_id = app_private.pm_ws();
  SELECT * INTO l FROM public.app_pm_leases WHERE id = d.lease_id;
  IF d.id IS NULL OR NOT app_private.pm_sees('pm.rent.view', l.created_by, l.pm_unit_id) THEN RAISE EXCEPTION 'due_not_found: This due is not available' USING ERRCODE = 'WS404'; END IF;
  s := app_private.pm_due_fee_share(d.id);
  parts := app_private.pm_due_paid_parts(d.id);
  ratio := CASE WHEN coalesce((parts->>'owed')::numeric, 0) > 0 THEN d.allocated / (parts->>'owed')::numeric ELSE 0 END;
  RETURN jsonb_build_object('paid', d.allocated, 'after_end', d.refund_after_end,
    'refund_floor', CASE WHEN d.refund_review_at IS NOT NULL THEN app_private.pm_refund_floor(d.id) END,
    'fee', round((s->>'total')::numeric - least((s->>'vat')::numeric, (s->>'total')::numeric), 2),
    'vat', round(least((s->>'vat')::numeric, (s->>'total')::numeric), 2), 'total', round((s->>'total')::numeric, 2),
    'rent_vat', round(coalesce((parts->>'vat')::numeric, 0) * ratio, 2),
    'owners', (SELECT coalesce(jsonb_agg(jsonb_build_object('party_id', pp.id, 'name', app_private.pm_party_name(pp),
        'rent', round(coalesce((SELECT sum((z->>'net')::numeric) FROM jsonb_array_elements(parts->'lines') z WHERE z->>'account' = 'owner_payable' AND z->>'party_id' = pp.id::text), 0) * ratio, 2),
        'fee', round(coalesce((SELECT sum((z->>'amount')::numeric) FROM jsonb_array_elements(s->'owners') z WHERE z->>'party_id' = pp.id::text), 0), 2))
        ORDER BY app_private.pm_party_name(pp)), '[]'::jsonb)
      FROM public.app_pm_parties pp WHERE pp.id IN (SELECT (z->>'party_id')::uuid FROM jsonb_array_elements(parts->'lines') z WHERE z->>'account' = 'owner_payable'
        UNION SELECT (z->>'party_id')::uuid FROM jsonb_array_elements(s->'owners') z)));
END $$;
REVOKE ALL ON FUNCTION public.app_pm_due_fee_back(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_pm_due_fee_back(uuid) TO authenticated;

COMMIT;

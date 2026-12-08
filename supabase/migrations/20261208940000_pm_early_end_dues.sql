-- A lease that ends before its last day leaves no rent to collect after it (RV-T17-2, train 17 TEST check: a terminated
-- SAMPLE lease kept its later rent dues open). Coordinator decision, 8 Dec 2026, with three conditions:
--   1. Only the rent after the end goes: dues whose period starts after the end day are dropped, and the due whose period
--      spans the end day is cut by days. Its VAT and service dues for the same period follow the same days. No early-end
--      compensation is decided here (Ejar contract terms vary); the end screen says an agreed one is added as its own charge.
--   2. A due in a closed month (its due month, its accrual's month, or the month the correction would post in) is not
--      changed, as cancelling a lease already does (20261208670000): it is kept and goes to the office's refund review.
--   3. No backfill: leases that already ended early are left as they are.
-- The same rule as a cancelled lease's dues: a due with money on it or an open dispute is kept and flagged for refund
-- review (refund_review_at), never refunded automatically; an accrued due that is dropped is reversed; an accrued due that is
-- cut gets one adjustment for the part taken off, mirroring pm_post_due's accrual for that amount. A cut due never goes
-- below what was paid on it; when more was paid than the cut leaves, it keeps what was paid and goes to refund review.
-- Done by a trigger on the lease's status (ended or terminated from approved or active), so every path that ends a lease
-- applies it; a lease that ends on or after its last day changes nothing (a renewal's continuation included). Never deletes
-- a row, logs each due it changes (source 'system', with the reason) and one line on the lease, and is idempotent. Additive:
-- one function and one trigger; no column or permission (the end action's own pm.leases.approve decides who may end).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

CREATE FUNCTION app_private.pm_lease_end_dues(p_lease uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE l public.app_pm_leases; d record; why text; n integer := 0; cut integer := 0; flagged integer := 0; paid numeric := 0;
  closed boolean; held boolean; days_kept integer; days_all integer; to_amount numeric; off numeric; tenant uuid; lines jsonb; part jsonb;
  on_ date;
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
      to_amount := d.allocated;
    ELSE
      -- Spans the end day: cut by days (the end day itself is kept).
      days_kept := l.ended_on - d.period_from + 1;
      days_all := coalesce(d.period_to, d.period_from) - d.period_from + 1;
      to_amount := round(d.amount * days_kept / days_all, 2);
    END IF;
    IF closed OR held THEN
      to_amount := d.amount;
    ELSIF to_amount < d.amount THEN
      off := d.amount - greatest(to_amount, d.allocated);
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
    -- Money paid past the end, or a due kept by a dispute or a closed month: the office decides (refund review).
    IF d.refund_review_at IS NULL AND (d.allocated > to_amount OR ((closed OR held) AND (d.period_from > l.ended_on OR to_amount < d.amount))) THEN
      UPDATE public.app_pm_dues SET refund_review_at = now() WHERE id = d.id;
      PERFORM app_private.pm_log('due', d.id, 'due_refund_review', l.pm_unit_id, jsonb_build_object('lease_id', l.id, 'kind', d.kind,
        'amount', d.amount, 'paid', d.allocated, 'ended_on', l.ended_on),
        CASE WHEN d.allocated > to_amount THEN 'Lease ended early with money paid for after the end; the office decides the refund'
             ELSE 'Lease ended early; this due was kept for an open dispute or a closed month' END, 'system');
      flagged := flagged + 1;
      paid := paid + greatest(d.allocated - least(to_amount, d.amount), 0);
    END IF;
  END LOOP;
  IF n > 0 OR cut > 0 OR flagged > 0 THEN
    PERFORM app_private.pm_log('lease', l.id, 'lease_ended_dues', l.pm_unit_id,
      jsonb_build_object('cancelled', n, 'cut', cut, 'refund_review', flagged, 'paid_after_end', paid, 'ended_on', l.ended_on), why, 'system');
  END IF;
  RETURN jsonb_build_object('cancelled', n, 'cut', cut, 'flagged', flagged, 'paid', paid);
END $$;

CREATE FUNCTION app_private.pm_lease_ended_trg() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.pm_lease_end_dues(NEW.id);
  RETURN NULL;
END $$;

CREATE TRIGGER app_pm_leases_ended_dues AFTER UPDATE OF status ON public.app_pm_leases
  FOR EACH ROW WHEN (NEW.status IN ('ended', 'terminated') AND OLD.status IN ('approved', 'active'))
  EXECUTE FUNCTION app_private.pm_lease_ended_trg();

REVOKE ALL ON FUNCTION app_private.pm_lease_end_dues(uuid), app_private.pm_lease_ended_trg() FROM PUBLIC, anon, authenticated;

COMMIT;

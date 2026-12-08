-- A cancelled lease leaves no rent to collect (coordinator, 8 Dec 2026, from the train-10 TEST check: a cancelled SAMPLE
-- lease kept two open rent dues). When a lease becomes cancelled (only a lease that never started can be), its dues with no
-- money on them are cancelled, and an accrued one is reversed, by the same rule as a superseded version's dues
-- (20261206200000_pm_lease_create_direct.sql): a due with money allocated and not reversed, an open dispute, or a closed
-- month (of the due or of its posting) is kept. A kept due with money on it is flagged for refund review
-- (refund_review_at) and the lease's history says how much, so the office decides what to refund; nothing is refunded
-- automatically. Done by a trigger on the lease's status, so every path that cancels a lease applies it.
-- It never deletes a row, touches only dues of cancelled leases, logs each due it cancels or flags (source 'system', with
-- the reason), and is idempotent: a due already cancelled or flagged is left as it is and a second run records nothing.
-- Also applies it once to leases already cancelled. Adds one nullable column; backward compatible; no permission is added
-- (the cancel action's own pm.leases.approve still decides who may cancel).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

ALTER TABLE public.app_pm_dues ADD COLUMN IF NOT EXISTS refund_review_at timestamptz,
  ADD COLUMN IF NOT EXISTS refund_decision text CHECK (refund_decision IN ('refunded', 'kept')),
  ADD COLUMN IF NOT EXISTS refund_decided_at timestamptz,
  ADD COLUMN IF NOT EXISTS refund_decided_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS refund_note text CHECK (char_length(refund_note) <= 500);

CREATE FUNCTION app_private.pm_lease_cancel_dues(p_lease uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE l public.app_pm_leases; d record; n integer := 0; kept integer := 0; flagged integer := 0; paid numeric := 0; why text;
  unpaid numeric; tenant uuid; lines jsonb; part jsonb;
BEGIN
  SELECT * INTO l FROM public.app_pm_leases WHERE id = p_lease;
  IF l.id IS NULL OR l.status <> 'cancelled' THEN RETURN jsonb_build_object('cancelled', 0, 'kept', 0, 'paid', 0); END IF;
  why := left('Lease cancelled' || coalesce(': ' || nullif(btrim(p_reason), ''), ''), 500);
  FOR d IN SELECT * FROM public.app_pm_dues WHERE lease_id = l.id AND cancelled_at IS NULL AND kind <> 'opening'
      AND NOT EXISTS (SELECT 1 FROM public.app_pm_allocations a WHERE a.due_id = app_pm_dues.id AND a.reversed_at IS NULL)
      AND NOT EXISTS (SELECT 1 FROM public.app_pm_disputes x WHERE x.due_id = app_pm_dues.id AND x.status = 'open')
      AND NOT EXISTS (SELECT 1 FROM public.app_pm_periods pp WHERE pp.workspace_id = app_pm_dues.workspace_id AND pp.status = 'closed'
        AND (pp.period = to_char(app_pm_dues.due_on, 'YYYY-MM')
          OR pp.period = (SELECT to_char(j.posted_on, 'YYYY-MM') FROM public.app_pm_journals j WHERE j.id = app_pm_dues.posted_journal_id)
          -- and the reversal's own month (RV-CD-4), so a closed current month keeps the due instead of failing the cancel.
          OR (app_pm_dues.posted_journal_id IS NOT NULL AND pp.period = to_char(greatest(app_private.pm_today(), app_pm_dues.due_on), 'YYYY-MM'))))
      FOR UPDATE LOOP
    IF d.posted_journal_id IS NOT NULL THEN PERFORM app_private.pm_reverse(d.posted_journal_id, greatest(app_private.pm_today(), d.due_on), 'Lease cancelled'); END IF;
    UPDATE public.app_pm_dues SET cancelled_at = now(), cancel_reason = why WHERE id = d.id;
    -- Each due the system changes says so in the history, with why (coordinator, 8 Dec 2026).
    PERFORM app_private.pm_log('due', d.id, 'due_cancelled', l.pm_unit_id, jsonb_build_object('lease_id', l.id, 'kind', d.kind,
      'amount', d.amount, 'reversed_journal_id', d.posted_journal_id), why, 'system');
    n := n + 1;
  END LOOP;
  -- What stays goes to the office's review (refund_reviews in app_pm_rent): a due with money on it, and one kept for an open
  -- dispute or a closed month (BW-CD-4). The unpaid part of a partly paid due that was never accrued is dropped, so nothing
  -- is left to collect on a lease that never started (BW-CD-3); an accrued one keeps its remainder for the office to decide.
  FOR d IN SELECT * FROM public.app_pm_dues WHERE lease_id = l.id AND cancelled_at IS NULL AND kind <> 'opening' FOR UPDATE LOOP
    kept := kept + 1;
    paid := paid + d.allocated;
    -- A partly paid due is always accrued (pm_allocate posts before it allocates, BW-CD-3 recheck): while its due month, its
    -- accrual's month and today's month are open, an adjustment takes back the unpaid part, so neither the
    -- tenant's balance nor the owner's uncollected share keeps the unpaid part. In a closed month it keeps its remainder for
    -- the office's review.
    IF d.allocated > 0 AND d.allocated < d.amount AND (d.posted_journal_id IS NULL OR NOT EXISTS (
        SELECT 1 FROM public.app_pm_periods pp WHERE pp.workspace_id = d.workspace_id AND pp.status = 'closed'
          AND (pp.period = to_char(d.due_on, 'YYYY-MM')
            OR pp.period = (SELECT to_char(j.posted_on, 'YYYY-MM') FROM public.app_pm_journals j WHERE j.id = d.posted_journal_id)
            OR pp.period = to_char(greatest(app_private.pm_today(), d.due_on), 'YYYY-MM')))) THEN
      IF d.posted_journal_id IS NOT NULL THEN
        -- One adjustment takes back the unpaid part, mirroring pm_post_due's accrual for that amount: the tenant no longer owes
        -- it, and the owners (or VAT, or the deposit account) are no longer owed it. The accrual itself stays as posted.
        unpaid := d.amount - d.allocated; tenant := app_private.pm_tenant_of(l.id);
        lines := jsonb_build_array(jsonb_build_object('account', 'tenant_receivable', 'party_id', tenant, 'pm_unit_id', l.pm_unit_id, 'lease_id', l.id, 'credit', unpaid));
        IF d.kind = 'deposit' THEN
          lines := lines || jsonb_build_array(jsonb_build_object('account', 'deposits_held', 'party_id', tenant, 'pm_unit_id', l.pm_unit_id, 'lease_id', l.id, 'debit', unpaid));
        ELSIF d.kind = 'vat' THEN
          lines := lines || jsonb_build_array(jsonb_build_object('account', 'vat_payable', 'pm_unit_id', l.pm_unit_id, 'lease_id', l.id, 'debit', unpaid));
        ELSE
          FOR part IN SELECT x FROM jsonb_array_elements(app_private.pm_owner_split(l.pm_unit_id, coalesce(d.period_from, d.due_on), unpaid)) x LOOP
            lines := lines || jsonb_build_array(jsonb_build_object('account', 'owner_payable', 'party_id', part->>'party_id', 'pm_unit_id', l.pm_unit_id,
              'lease_id', l.id, 'debit', part->>'amount', 'basis', part));
          END LOOP;
        END IF;
        PERFORM app_private.pm_post('adjustment', d.id, greatest(app_private.pm_today(), d.due_on), 'Lease cancelled: unpaid part of ' || d.kind || ' dropped', lines);
      END IF;
      UPDATE public.app_pm_dues SET amount = allocated WHERE id = d.id;
      PERFORM app_private.pm_log('due', d.id, 'due_reduced_to_paid', l.pm_unit_id, jsonb_build_object('lease_id', l.id, 'kind', d.kind,
        'from', d.amount, 'to', d.allocated), why, 'system');
      flagged := flagged + 1;
    END IF;
    IF d.refund_review_at IS NULL THEN
      UPDATE public.app_pm_dues SET refund_review_at = now() WHERE id = d.id;
      PERFORM app_private.pm_log('due', d.id, 'due_refund_review', l.pm_unit_id, jsonb_build_object('lease_id', l.id, 'kind', d.kind,
        'amount', d.amount, 'paid', d.allocated),
        CASE WHEN d.allocated > 0 THEN 'Lease cancelled with money paid on this due; the office decides the refund'
             ELSE 'Lease cancelled; this due was kept for an open dispute or a closed month' END, 'system');
      flagged := flagged + 1;
    END IF;
  END LOOP;
  -- Only when this run changed something, so running it again records nothing (idempotent).
  IF n > 0 OR flagged > 0 THEN
    PERFORM app_private.pm_log('lease', l.id, 'lease_cancelled_dues', l.pm_unit_id,
      jsonb_build_object('cancelled', n, 'kept', kept, 'refund_review', paid), why, 'system');
  END IF;
  RETURN jsonb_build_object('cancelled', n, 'kept', kept, 'paid', paid);
END $$;

CREATE FUNCTION app_private.pm_lease_cancelled_trg() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.pm_lease_cancel_dues(NEW.id, NEW.end_reason);
  RETURN NULL;
END $$;

CREATE TRIGGER app_pm_leases_cancelled_dues AFTER UPDATE OF status ON public.app_pm_leases
  FOR EACH ROW WHEN (NEW.status = 'cancelled' AND OLD.status IS DISTINCT FROM 'cancelled')
  EXECUTE FUNCTION app_private.pm_lease_cancelled_trg();

REVOKE ALL ON FUNCTION app_private.pm_lease_cancel_dues(uuid, text), app_private.pm_lease_cancelled_trg() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------- where the office sees and decides it (UI-CD-1)
-- The rent read (body of 20261103100300_property_management_money.sql) with each due's refund review, and the list of
-- paid dues of cancelled leases still waiting for a decision.
CREATE OR REPLACE FUNCTION public.app_pm_rent(p_filters jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE f jsonb := coalesce(p_filters, '{}'::jsonb); lease uuid := app_private.lz_uuid(f->>'lease');
BEGIN
  PERFORM app_private.pm_require('pm.rent.view');
  PERFORM app_private.pm_money_on();
  RETURN jsonb_build_object(
    'leases', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'number', l.number, 'status', l.status,
        'unit', (SELECT app_private.pm_unit_facts(u)->>'label' FROM public.app_pm_units u WHERE u.id = l.pm_unit_id),
        'tenant', (SELECT app_private.pm_party_name(p) FROM public.app_pm_parties p WHERE p.id = app_private.pm_tenant_of(l.id)),
        'has_schedule', EXISTS (SELECT 1 FROM public.app_pm_dues d WHERE d.lease_id = l.id AND d.cancelled_at IS NULL),
        'balance', app_private.pm_lease_balance(l.id)) ORDER BY l.number), '[]'::jsonb)
      FROM public.app_pm_leases l WHERE l.workspace_id = app_private.pm_ws() AND l.status IN ('approved', 'active', 'ended', 'terminated')
        AND (lease IS NULL OR l.id = lease) AND app_private.pm_sees('pm.rent.view', l.created_by, l.pm_unit_id)),
    'dues', CASE WHEN lease IS NULL THEN '[]'::jsonb ELSE (SELECT coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'kind', d.kind, 'period_from', d.period_from,
        'period_to', d.period_to, 'due_on', d.due_on, 'amount', d.amount, 'allocated', d.allocated, 'left', d.amount - d.allocated, 'posted', d.posted_journal_id IS NOT NULL,
        'cancelled', d.cancelled_at IS NOT NULL, 'cancel_reason', d.cancel_reason,
        'refund_review_at', d.refund_review_at, 'refund_decision', d.refund_decision, 'refund_decided_at', d.refund_decided_at) ORDER BY d.due_on, d.kind), '[]'::jsonb)
      FROM public.app_pm_dues d JOIN public.app_pm_leases l ON l.id = d.lease_id WHERE d.lease_id = lease AND app_private.pm_sees('pm.rent.view', l.created_by, l.pm_unit_id)) END,
    'receipts', CASE WHEN lease IS NULL THEN '[]'::jsonb ELSE (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'amount', r.amount, 'received_on', r.received_on,
        'method', r.method, 'reference', r.reference, 'status', r.status, 'source', r.source, 'decision_reason', r.decision_reason,
        'recorded_by', app_private.pm_user_name(r.recorded_by), 'decided_by', app_private.pm_user_name(r.decided_by),
        'fee', (SELECT jsonb_build_object('percent', fe.percent, 'fee', fe.fee, 'vat', fe.vat) FROM public.app_pm_fees fe WHERE fe.receipt_id = r.id AND fe.reversed_at IS NULL),
        'evidence', (SELECT count(*) FROM public.app_pm_files x WHERE x.entity = 'receipt' AND x.entity_id = r.id AND x.removed_at IS NULL)) ORDER BY r.received_on DESC, r.recorded_at DESC), '[]'::jsonb)
      FROM public.app_pm_receipts r JOIN public.app_pm_leases l ON l.id = r.lease_id WHERE r.lease_id = lease AND app_private.pm_sees('pm.rent.view', l.created_by, l.pm_unit_id)) END,
    'promises', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'lease_id', x.lease_id, 'amount', x.amount, 'promised_on', x.promised_on, 'note', x.note,
        'status', x.status) ORDER BY x.promised_on), '[]'::jsonb) FROM public.app_pm_promises x JOIN public.app_pm_leases l ON l.id = x.lease_id
      WHERE x.workspace_id = app_private.pm_ws() AND (lease IS NULL OR x.lease_id = lease) AND (lease IS NOT NULL OR x.status = 'open')
        AND app_private.pm_sees('pm.rent.view', l.created_by, l.pm_unit_id)),
    'disputes', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'lease_id', x.lease_id, 'due_id', x.due_id, 'amount', x.amount, 'reason', x.reason,
        'status', x.status, 'resolution', x.resolution) ORDER BY x.created_at), '[]'::jsonb) FROM public.app_pm_disputes x JOIN public.app_pm_leases l ON l.id = x.lease_id
      WHERE x.workspace_id = app_private.pm_ws() AND (lease IS NULL OR x.lease_id = lease) AND (lease IS NOT NULL OR x.status = 'open')
        AND app_private.pm_sees('pm.rent.view', l.created_by, l.pm_unit_id)),
    -- Paid dues of cancelled leases waiting for the office's refund decision (20261208670000), any lease status.
    'refund_reviews', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'lease_id', l.id, 'number', l.number, 'lease_status', l.status,
        'unit', (SELECT app_private.pm_unit_facts(u)->>'label' FROM public.app_pm_units u WHERE u.id = l.pm_unit_id),
        'tenant', (SELECT app_private.pm_party_name(p) FROM public.app_pm_parties p WHERE p.id = app_private.pm_tenant_of(l.id)),
        'kind', d.kind, 'due_on', d.due_on, 'amount', d.amount, 'paid', d.allocated, 'left', d.amount - d.allocated, 'flagged_at', d.refund_review_at) ORDER BY d.refund_review_at, d.due_on), '[]'::jsonb)
      FROM public.app_pm_dues d JOIN public.app_pm_leases l ON l.id = d.lease_id
      WHERE d.workspace_id = app_private.pm_ws() AND d.refund_review_at IS NOT NULL AND d.refund_decided_at IS NULL AND (lease IS NULL OR d.lease_id = lease)
        AND app_private.pm_sees('pm.rent.view', l.created_by, l.pm_unit_id)),
    'can', jsonb_build_object('record', app_private.pm_holds('pm.rent.record'), 'verify', app_private.pm_holds('pm.rent.verify'),
      'refund_decide', app_private.pm_holds('pm.finance.manage')));
END $$;

-- The office's decision on a flagged due: the money was refunded to the tenant (paid back through the office's usual
-- payment, recorded in Property finance) or kept (for example as agreed compensation), with a note. Finance's own key,
-- pm.finance.manage, as for every refund and payment decision. Recorded once; the due's money is not moved here.
CREATE FUNCTION public.app_pm_due_refund_decide(p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); d public.app_pm_dues; l public.app_pm_leases; note_ text := app_private.pm_text(p->>'note', 500);
BEGIN
  PERFORM app_private.pm_require('pm.finance.manage');
  PERFORM app_private.pm_money_on();
  SELECT * INTO d FROM public.app_pm_dues WHERE id = app_private.lz_uuid(p->>'id') AND workspace_id = app_private.pm_ws() FOR UPDATE;
  SELECT * INTO l FROM public.app_pm_leases WHERE id = d.lease_id;
  IF d.id IS NULL OR NOT app_private.pm_sees('pm.rent.view', l.created_by, l.pm_unit_id) THEN RAISE EXCEPTION 'due_not_found: This due is not available' USING ERRCODE = 'WS404'; END IF;
  IF d.refund_review_at IS NULL THEN RAISE EXCEPTION 'refund_not_flagged: This due is not waiting for a refund decision' USING ERRCODE = 'WS409'; END IF;
  IF d.refund_decided_at IS NOT NULL THEN
    IF d.refund_decision = p->>'decision' THEN RETURN jsonb_build_object('ok', true, 'id', d.id, 'decision', d.refund_decision, 'repeated', true); END IF;
    RAISE EXCEPTION 'refund_decided: The refund was already decided' USING ERRCODE = 'WS409';
  END IF;
  IF coalesce(p->>'decision', '') NOT IN ('refunded', 'kept') THEN RAISE EXCEPTION 'refund_decision: Choose refunded or kept' USING ERRCODE = 'WS422'; END IF;
  IF note_ IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
  UPDATE public.app_pm_dues SET refund_decision = p->>'decision', refund_decided_at = now(), refund_decided_by = app_private.pm_actor(), refund_note = note_ WHERE id = d.id;
  PERFORM app_private.pm_log('due', d.id, 'due_refund_decided', l.pm_unit_id, jsonb_build_object('lease_id', l.id, 'decision', p->>'decision', 'paid', d.allocated), note_);
  RETURN jsonb_build_object('ok', true, 'id', d.id, 'decision', p->>'decision', 'repeated', false);
END $$;

REVOKE ALL ON FUNCTION public.app_pm_due_refund_decide(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_pm_due_refund_decide(jsonb) TO authenticated;

-- ---------------------------------------------------------------- the owner is not paid a tenant's refund (BW-CD-2)
-- The owner's position (body of 20261103100300_property_management_money.sql) holds back the owner's share of money paid
-- on dues waiting for a refund decision, so a settlement cannot pay out what may go back to the tenant.
CREATE OR REPLACE FUNCTION app_private.pm_owner_position(p_owner uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH bal AS (SELECT coalesce(sum(credit - debit), 0) AS v FROM public.app_pm_journal_lines WHERE account = 'owner_payable' AND party_id = p_owner),
  -- Rent accrued to the owner that the tenant has not paid yet (by the owner's share of each open due).
  uncollected AS (SELECT coalesce(sum((b->>'amount')::numeric * (d.amount - d.allocated) / d.amount), 0) AS v
     FROM public.app_pm_dues d JOIN public.app_pm_journal_lines jl ON jl.journal_id = d.posted_journal_id AND jl.account = 'owner_payable' AND jl.party_id = p_owner
     CROSS JOIN LATERAL (SELECT jl.basis AS b) z
    WHERE d.cancelled_at IS NULL AND d.allocated < d.amount),
  -- Paid on a cancelled lease's due and not yet decided: the owner's share waits for the refund decision.
  -- Read from the due's own journals (its accrual and any adjustment that took back the unpaid part, BW-CD-7): the owner's net
  -- share times what was paid over what the tenant still owes on those journals, so a due cut to what was paid holds its whole
  -- net share and one kept whole in a closed month holds only the paid part (uncollected holds the rest).
  refund_hold AS (SELECT coalesce(sum(CASE WHEN x.owed > 0 THEN x.share * d.allocated / x.owed ELSE 0 END), 0) AS v
     FROM public.app_pm_dues d
     CROSS JOIN LATERAL (SELECT
         coalesce(sum(CASE WHEN jl.account = 'owner_payable' AND jl.party_id = p_owner THEN jl.credit - jl.debit END), 0) AS share,
         coalesce(sum(CASE WHEN jl.account = 'tenant_receivable' THEN jl.debit - jl.credit END), 0) AS owed
       FROM public.app_pm_journals j JOIN public.app_pm_journal_lines jl ON jl.journal_id = j.id
      WHERE j.id = d.posted_journal_id OR (j.source = 'adjustment' AND j.source_id = d.id)) x
    WHERE d.cancelled_at IS NULL AND d.refund_review_at IS NOT NULL AND d.refund_decided_at IS NULL AND d.allocated > 0
      AND d.posted_journal_id IS NOT NULL),
  reserve AS (SELECT coalesce(sum((app_private.pm_unit_agreement(o.pm_unit_id)->'terms'->>'reserve_amount')::numeric * o.share / 100), 0) AS v
     FROM public.app_pm_ownership o WHERE o.party_id = p_owner AND (o.effective_to IS NULL OR o.effective_to >= app_private.pm_today())),
  pending AS (SELECT coalesce(sum(amount), 0) AS v FROM public.app_pm_settlements WHERE owner_party_id = p_owner AND status IN ('proposed', 'approved'))
  SELECT jsonb_build_object('payable', bal.v, 'uncollected', round(uncollected.v, 2), 'reserve', round(reserve.v, 2), 'settlements_pending', pending.v,
    'refund_hold', round(refund_hold.v, 2),
    'available', greatest(round(bal.v - uncollected.v - refund_hold.v - reserve.v - pending.v, 2), 0))
    FROM bal, uncollected, refund_hold, reserve, pending $$;

-- ---------------------------------------------------------------- no money taken on a cancelled lease (BW-CD-6)
CREATE FUNCTION app_private.pm_receipt_lease_open_trg() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.app_pm_leases l WHERE l.id = NEW.lease_id AND l.status = 'cancelled') THEN
    RAISE EXCEPTION 'lease_cancelled: This lease is cancelled; no payment is recorded on it' USING ERRCODE = 'WS409';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER app_pm_receipts_lease_open BEFORE INSERT ON public.app_pm_receipts FOR EACH ROW EXECUTE FUNCTION app_private.pm_receipt_lease_open_trg();
REVOKE ALL ON FUNCTION app_private.pm_receipt_lease_open_trg() FROM PUBLIC, anon, authenticated;

-- Leases cancelled before this release.
SELECT app_private.pm_lease_cancel_dues(l.id, l.end_reason) FROM public.app_pm_leases l
 WHERE l.status = 'cancelled' AND EXISTS (SELECT 1 FROM public.app_pm_dues d WHERE d.lease_id = l.id AND d.cancelled_at IS NULL AND d.kind <> 'opening');

NOTIFY pgrst, 'reload schema';
COMMIT;

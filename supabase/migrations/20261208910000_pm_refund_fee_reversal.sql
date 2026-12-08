-- When the office decides a cancelled lease's paid due was refunded to the tenant (20261208670000), the decision now records the
-- refund itself, and with it the management fee goes back to the owners:
--   * the amount refunded (all of the paid money or part of it; the rest stays with the owner as «kept»), the day it was paid,
--     the transfer reference and, where VAT goes back, the credit note the office issued (BW-FR-1/2/3);
--   * one journal takes the refunded money back out of what the due credited (each owner's share, VAT, a deposit) against the
--     office's cash, so a settlement cannot pay the owners money the tenant got back (BW-FR-1);
--   * one fee journal returns the fee and its VAT charged on that money to the owners who paid it, shown under the owner
--     statement's «الأتعاب» (BW-FR-4).
-- Also: a partial move-out save is recorded as part of the move-out, not as the unit handed back (RV-MI-2).
BEGIN;

-- What the decision recorded about the refund.
ALTER TABLE public.app_pm_dues ADD COLUMN IF NOT EXISTS refund_amount numeric(14,2) CHECK (refund_amount > 0),
  ADD COLUMN IF NOT EXISTS refund_paid_on date,
  ADD COLUMN IF NOT EXISTS refund_reference text CHECK (char_length(refund_reference) <= 80),
  ADD COLUMN IF NOT EXISTS refund_credit_note text CHECK (char_length(refund_credit_note) <= 80);
-- Marks a receipt's fee that was partly returned to the owner on a refund (the guard below).
ALTER TABLE public.app_pm_fees ADD COLUMN IF NOT EXISTS refund_returned boolean NOT NULL DEFAULT false;

-- ---------------------------------------------------------------- what the due's money went to
-- The due's own journals (its accrual and any adjustment that took back an unpaid part, 20261208670000), netted per account and
-- party, without the tenant's side: 'owed' is what the tenant was charged on them (the paid amount once the lease is
-- cancelled), and each line what that charge credited (each owner's share, VAT, a deposit held). A refund of R takes R/owed of
-- each line back.
CREATE FUNCTION app_private.pm_due_paid_parts(p_due uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH n AS (
    SELECT jl.account, jl.party_id, max(jl.pm_unit_id::text)::uuid AS pm_unit_id, max(jl.lease_id::text)::uuid AS lease_id, sum(jl.credit - jl.debit) AS net
      FROM public.app_pm_dues d JOIN public.app_pm_journals j ON j.id = d.posted_journal_id OR (j.source = 'adjustment' AND j.source_id = d.id)
      JOIN public.app_pm_journal_lines jl ON jl.journal_id = j.id
     WHERE d.id = p_due GROUP BY jl.account, jl.party_id)
  SELECT jsonb_build_object(
    'owed', (SELECT coalesce(-sum(net), 0) FROM n WHERE account = 'tenant_receivable'),
    'vat', (SELECT coalesce(sum(net), 0) FROM n WHERE account = 'vat_payable'),
    'lines', (SELECT coalesce(jsonb_agg(jsonb_build_object('account', account, 'party_id', party_id, 'pm_unit_id', pm_unit_id, 'lease_id', lease_id, 'net', net)
        ORDER BY account, net DESC), '[]'::jsonb) FROM n WHERE account <> 'tenant_receivable' AND net <> 0)) $$;
REVOKE ALL ON FUNCTION app_private.pm_due_paid_parts(uuid) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------- the fee charged on one due's money
-- The office charges its fee per verified receipt on the rent part of it (app_pm_fees, 20261103100300). The share of each
-- receipt's fee that came from this due is fee × allocation / fee base, with its VAT in the same share; the owner's part of it
-- is read from that fee's own journal, so the owners who paid the fee get it back whatever the ownership is today. Money
-- applied from the tenant's credit carried no fee and gives none back. For the whole paid amount; a part refund takes its share.
CREATE FUNCTION app_private.pm_due_fee_share(p_due uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH part AS (
    SELECT f.id AS fee_id, f.journal_id, a.amount / f.base AS ratio, f.fee, f.vat
      FROM public.app_pm_dues d
      JOIN public.app_pm_allocations a ON a.due_id = d.id AND a.reversed_at IS NULL AND a.receipt_id IS NOT NULL
      JOIN public.app_pm_fees f ON f.receipt_id = a.receipt_id AND f.reversed_at IS NULL AND f.base > 0 AND f.journal_id IS NOT NULL
     WHERE d.id = p_due AND d.kind IN ('rent', 'opening')),
  owners AS (
    SELECT jl.party_id, max(jl.pm_unit_id::text)::uuid AS pm_unit_id, max(jl.lease_id::text)::uuid AS lease_id, sum(jl.debit * p.ratio) AS amount
      FROM part p JOIN public.app_pm_journal_lines jl ON jl.journal_id = p.journal_id AND jl.account = 'owner_payable' AND jl.debit > 0
     GROUP BY jl.party_id)
  SELECT jsonb_build_object(
    'fees', (SELECT coalesce(jsonb_agg(DISTINCT p.fee_id), '[]'::jsonb) FROM part p),
    'vat', (SELECT coalesce(sum(p.vat * p.ratio), 0) FROM part p),
    'total', (SELECT coalesce(sum(o.amount), 0) FROM owners o),
    'owners', (SELECT coalesce(jsonb_agg(jsonb_build_object('party_id', o.party_id, 'pm_unit_id', o.pm_unit_id, 'lease_id', o.lease_id,
        'amount', o.amount)), '[]'::jsonb) FROM owners o WHERE o.amount > 0)) $$;
REVOKE ALL ON FUNCTION app_private.pm_due_fee_share(uuid) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------- the decision
-- p_payload: id, decision ('refunded' | 'kept'), note, and for 'refunded': amount (default: all that was paid; at most that),
-- paid_on (the day the tenant was paid, not after today), reference (the transfer), credit_note (required when VAT goes back:
-- the credit note the office issued for that VAT, BW-FR-2). As 20261208670000 otherwise. «refunded» posts, on paid_on and in the
-- same transaction as the decision:
--   'reversal' (source_id the due, reversing its accrual): debit each line the due credited by amount/owed of it, credit the
--     office's cash the amount; the last halala goes to the largest owner line so it balances;
--   'fee' (source_id the due): debit fee income and VAT, credit each owner what they paid of the fee on that money.
-- A closed month refuses the whole decision (pm_post), so nothing half-done is saved. «kept» posts nothing.
CREATE OR REPLACE FUNCTION public.app_pm_due_refund_decide(p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); d public.app_pm_dues; l public.app_pm_leases; note_ text := app_private.pm_text(p->>'note', 500);
  amt numeric; paid_on_ date; ref_ text := app_private.pm_text(p->>'reference', 80); cn text := app_private.pm_text(p->>'credit_note', 80);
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

-- A receipt whose fee was partly given back on a refund is not reversed whole: that would return the same fee twice.
CREATE FUNCTION app_private.pm_fee_refund_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF OLD.reversed_at IS NULL AND NEW.reversed_at IS NOT NULL AND OLD.refund_returned THEN
    RAISE EXCEPTION 'fee_refund_returned: This receipt was refunded to the tenant, so it cannot be reversed; ask whoever manages Property finance to correct it' USING ERRCODE = 'WS409';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION app_private.pm_fee_refund_guard() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER app_pm_fees_refund_guard BEFORE UPDATE OF reversed_at ON public.app_pm_fees
  FOR EACH ROW EXECUTE FUNCTION app_private.pm_fee_refund_guard();

-- What «refunded» does with all of a flagged due's paid money, for the decision to show before it is made (a part refund takes
-- its share): what each owner gives back of the rent and gets back of the fee, and the VAT that goes back (rent and fee), which
-- asks for a credit note. Same reach as the refund review.
CREATE FUNCTION public.app_pm_due_fee_back(p_due uuid) RETURNS jsonb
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
  RETURN jsonb_build_object('paid', d.allocated,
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

-- ---------------------------------------------------------------- move-out history on a partial save (RV-MI-2)
-- As 20261208660000, but a save that stops before the end is logged 'move_out_task_part', as move-in does; the repeat lookup
-- accepts both.
CREATE OR REPLACE FUNCTION app_private.pm_move_out_done(p_lease uuid, p_key text, p_next text, p_repairs jsonb, p_deposit jsonb, p_inspection uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE out_ jsonb;
BEGIN
  SELECT jsonb_build_object('ok', true, 'lease_id', z.id, 'status', z.status, 'moved_out_at', z.moved_out_at,
      'inspection_id', coalesce(p_inspection, (SELECT i.id FROM public.app_pm_inspections i WHERE i.lease_id = z.id AND i.kind = 'move_out'
        AND i.status IN ('open', 'completed') ORDER BY (i.status = 'completed') DESC, i.started_at DESC LIMIT 1)),
      'next', p_next, 'repairs', coalesce(p_repairs, '{}'::jsonb), 'deposit_id', p_deposit->>'id', 'held', p_deposit->'held', 'refund', p_deposit->'refund')
    INTO out_ FROM public.app_pm_leases z WHERE z.id = p_lease;
  PERFORM app_private.pm_log('lease', p_lease, CASE WHEN p_next IS NULL THEN 'move_out_task' ELSE 'move_out_task_part' END,
    (SELECT pm_unit_id FROM public.app_pm_leases WHERE id = p_lease), out_, NULL, 'app', p_key);
  RETURN out_ || jsonb_build_object('repeated', false);
END $$;

CREATE OR REPLACE FUNCTION public.app_pm_move_out(p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); key_ text := app_private.pm_text(p->>'request_key', 80);
  l public.app_pm_leases; i public.app_pm_inspections; done jsonb; e jsonb := p->'end'; ins jsonb := p->'inspection'; x jsonb;
  repairs jsonb := '{}'::jsonb; rid uuid; deds jsonb := '[]'::jsonb; dep jsonb; out_ jsonb; kind_ text;
BEGIN
  IF app_private.pm_actor() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF key_ IS NULL THEN RAISE EXCEPTION 'request_key: The save has no key; open the task again' USING ERRCODE = 'WS422'; END IF;
  PERFORM app_private.pm_require('pm.leasing.view');
  SELECT * INTO l FROM public.app_pm_leases WHERE id = app_private.lz_uuid(p->>'lease_id') AND workspace_id = app_private.pm_ws() FOR UPDATE;
  IF l.id IS NULL OR NOT app_private.pm_lease_visible(l) THEN RAISE EXCEPTION 'lease_not_found: This lease is not available' USING ERRCODE = 'WS404'; END IF;
  SELECT z.details INTO done FROM public.app_pm_log z
   WHERE z.entity = 'lease' AND z.entity_id = l.id AND z.action IN ('move_out_task', 'move_out_task_part') AND z.request_id = key_ ORDER BY z.id LIMIT 1;
  IF done IS NOT NULL THEN RETURN done || jsonb_build_object('repeated', true); END IF;
  IF jsonb_typeof(coalesce(ins, 'null'::jsonb)) NOT IN ('object', 'null') OR jsonb_typeof(coalesce(e, 'null'::jsonb)) NOT IN ('object', 'null')
     OR jsonb_typeof(coalesce(p->'deposit', 'null'::jsonb)) NOT IN ('object', 'null') THEN
    RAISE EXCEPTION 'move_out_fields: Unknown move-out step' USING ERRCODE = 'WS422';
  END IF;

  IF l.moved_in_at IS NULL THEN
    RAISE EXCEPTION 'not_moved_in: The tenant never moved in; cancel or terminate the lease instead' USING ERRCODE = 'WS409';
  END IF;

  -- 1. The lease ends: early (terminate) or at its end (end), each under pm.leases.approve, on a day from its start to today.
  IF l.status IN ('approved', 'active') THEN
    kind_ := e->>'kind';
    IF e IS NULL THEN RETURN app_private.pm_move_out_done(l.id, key_, 'end', repairs, dep, NULL); END IF;
    IF coalesce(kind_, '') NOT IN ('end', 'terminate') THEN RAISE EXCEPTION 'move_out_fields: Choose how the lease ends' USING ERRCODE = 'WS422'; END IF;
    IF app_private.pm_date(e->>'ended_on') IS NULL OR app_private.pm_date(e->>'ended_on') > app_private.pm_today()
       OR app_private.pm_date(e->>'ended_on') < (SELECT v.starts_on FROM public.app_pm_lease_versions v WHERE v.id = l.current_version_id) THEN
      RAISE EXCEPTION 'end_day: The end day is from the lease''s start to today' USING ERRCODE = 'WS422';
    END IF;
    PERFORM public.app_pm_leasing_action(kind_, jsonb_strip_nulls(jsonb_build_object('lease_id', l.id, 'reason', e->>'reason', 'ended_on', e->>'ended_on')));
  END IF;

  -- 2. The keys are back: the unit is vacant, keys with the office (pm.leasing.manage).
  SELECT * INTO l FROM public.app_pm_leases WHERE id = l.id;
  IF l.moved_out_at IS NULL THEN
    IF jsonb_typeof(p->'keys') IS DISTINCT FROM 'object' THEN RETURN app_private.pm_move_out_done(l.id, key_, 'keys', repairs, dep, NULL); END IF;
    PERFORM public.app_pm_leasing_action('move_out', jsonb_build_object('lease_id', l.id, 'keys_returned', coalesce((p->'keys'->>'returned')::boolean, false)));
  END IF;

  -- 3. The move-out inspection, unless one is already completed (pm.inspections.manage).
  SELECT * INTO i FROM public.app_pm_inspections WHERE lease_id = l.id AND kind = 'move_out' AND status IN ('open', 'completed')
   ORDER BY (status = 'completed') DESC, started_at DESC LIMIT 1;
  IF i.id IS NULL OR i.status = 'open' THEN
    IF ins IS NULL THEN RETURN app_private.pm_move_out_done(l.id, key_, 'inspection', repairs, dep, i.id); END IF;
    IF jsonb_array_length(coalesce(ins->'repairs', '[]'::jsonb)) > 0 THEN PERFORM app_private.pm_require('pm.maintenance.manage'); END IF;
    IF i.id IS NULL THEN
      -- Started in its own statement, so the read after it sees the new row.
      rid := (public.app_pm_inspection_action('start', jsonb_build_object('pm_unit_id', l.pm_unit_id, 'kind', 'move_out', 'lease_id', l.id))->>'id')::uuid;
      SELECT * INTO i FROM public.app_pm_inspections WHERE id = rid;
    END IF;
    FOR x IN SELECT v FROM jsonb_array_elements(coalesce(ins->'photos', '[]'::jsonb)) v LOOP
      PERFORM public.app_pm_inspection_action('photo_link', jsonb_build_object('id', i.id, 'item_key', x->>'item_key', 'file_id', x->>'file_id'));
    END LOOP;
    PERFORM public.app_pm_inspection_action('save', jsonb_strip_nulls(jsonb_build_object('id', i.id, 'results', coalesce(ins->'results', '{}'::jsonb),
      'keys_count', p->'keys'->>'count', 'notes', ins->>'notes')));
    -- A damaged or missing item sent to maintenance becomes one repair, whoever records it again.
    FOR x IN SELECT v FROM jsonb_array_elements(coalesce(ins->'repairs', '[]'::jsonb)) v LOOP
      IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(i.items) it WHERE it->>'key' = x->>'item_key')
         OR app_private.pm_text(x->>'title', 200) IS NULL THEN
        RAISE EXCEPTION 'request_fields: Say which inspection item needs the repair and what it is' USING ERRCODE = 'WS422';
      END IF;
      rid := app_private.pm_inspection_repair(l.pm_unit_id, l.id, i.id, x->>'item_key', app_private.pm_text(x->>'title', 200),
        app_private.pm_text(x->>'description', 2000), x->>'category');
      repairs := repairs || jsonb_build_object(x->>'item_key', rid);
    END LOOP;
    PERFORM public.app_pm_inspection_action('complete', jsonb_build_object('id', i.id, 'outcome', ins->>'outcome'));
  END IF;

  -- 4. The deposit proposal (pm.rent.record); approval and settlement stay with a second person.
  IF jsonb_typeof(p->'deposit') = 'object' THEN
    IF jsonb_typeof(coalesce(p->'deposit'->'deductions', '[]'::jsonb)) <> 'array' THEN RAISE EXCEPTION 'deposit_deductions: Unknown deductions' USING ERRCODE = 'WS422'; END IF;
    FOR x IN SELECT v FROM jsonb_array_elements(coalesce(p->'deposit'->'deductions', '[]'::jsonb)) v LOOP
      rid := NULL;
      IF x ? 'item_key' THEN
        rid := coalesce(app_private.lz_uuid(repairs->>(x->>'item_key')),
          (SELECT r.id FROM public.app_pm_requests r WHERE r.inspection_id = i.id AND r.workspace_id = l.workspace_id
            AND r.request_key = 'inspection:' || i.id || ':' || (x->>'item_key') LIMIT 1));
      END IF;
      deds := deds || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('reason', x->>'reason', 'amount', x->>'amount',
        'evidence', coalesce(x->'evidence', '[]'::jsonb), 'request_id', rid)));
    END LOOP;
    dep := public.app_pm_deposit_action('propose', jsonb_build_object('lease_id', l.id, 'deductions', deds));
  END IF;

  RETURN app_private.pm_move_out_done(l.id, key_, NULL, repairs, dep, i.id);
END $$;


COMMIT;

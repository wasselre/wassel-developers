-- When the office decides a cancelled lease's paid due was refunded to the tenant (20261208670000), the management fee the
-- office charged on that money goes back to the owner: the tenant no longer pays that rent, so the office earned no fee on it.
-- Also: a partial move-out save is recorded as part of the move-out, not as the unit handed back (RV-MI-2).
BEGIN;

-- Marks a receipt's fee that was partly returned to the owner on a refund (the guard below).
ALTER TABLE public.app_pm_fees ADD COLUMN IF NOT EXISTS refund_returned boolean NOT NULL DEFAULT false;

-- ---------------------------------------------------------------- the fee charged on one due's money
-- The office charges its fee per verified receipt on the rent part of it (app_pm_fees, 20261103100300). The share of each
-- receipt's fee that came from this due is fee × allocation / fee base, with its VAT in the same share; the owner's part of it
-- is read from that fee's own journal, so the owners who paid the fee get it back whatever the ownership is today. Money
-- applied from the tenant's credit carried no fee and gives none back. Rounded per owner; the VAT is rounded once and the fee
-- is the rest, so the journal balances.
CREATE FUNCTION app_private.pm_due_fee_share(p_due uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH part AS (
    SELECT f.id AS fee_id, f.journal_id, a.amount / f.base AS ratio, f.fee, f.vat
      FROM public.app_pm_dues d
      JOIN public.app_pm_allocations a ON a.due_id = d.id AND a.reversed_at IS NULL AND a.receipt_id IS NOT NULL
      JOIN public.app_pm_fees f ON f.receipt_id = a.receipt_id AND f.reversed_at IS NULL AND f.base > 0 AND f.journal_id IS NOT NULL
     WHERE d.id = p_due AND d.kind IN ('rent', 'opening')),
  owners AS (
    SELECT jl.party_id, max(jl.pm_unit_id::text)::uuid AS pm_unit_id, max(jl.lease_id::text)::uuid AS lease_id,
           round(sum(jl.debit * p.ratio), 2) AS amount
      FROM part p JOIN public.app_pm_journal_lines jl ON jl.journal_id = p.journal_id AND jl.account = 'owner_payable' AND jl.debit > 0
     GROUP BY jl.party_id)
  SELECT jsonb_build_object(
    'fees', (SELECT coalesce(jsonb_agg(DISTINCT p.fee_id), '[]'::jsonb) FROM part p),
    'vat', (SELECT coalesce(round(sum(p.vat * p.ratio), 2), 0) FROM part p),
    'total', (SELECT coalesce(sum(o.amount), 0) FROM owners o),
    'owners', (SELECT coalesce(jsonb_agg(jsonb_build_object('party_id', o.party_id, 'pm_unit_id', o.pm_unit_id, 'lease_id', o.lease_id,
        'amount', o.amount)), '[]'::jsonb) FROM owners o WHERE o.amount > 0)) $$;
REVOKE ALL ON FUNCTION app_private.pm_due_fee_share(uuid) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------- the decision
-- As 20261208670000, plus: «refunded» posts one balanced adjustment (debit the fee income and its VAT, credit each owner what
-- they paid) on today's date, in the same transaction as the decision, and logs it on the due. Nothing is posted when no fee
-- was charged on the due's money; «kept» posts nothing. A closed month refuses the whole decision (pm_post), so nothing half-done
-- is saved.
CREATE OR REPLACE FUNCTION public.app_pm_due_refund_decide(p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); d public.app_pm_dues; l public.app_pm_leases; note_ text := app_private.pm_text(p->>'note', 500);
  share jsonb; lines jsonb := '[]'::jsonb; o jsonb; vat_ numeric; total_ numeric; back jsonb := NULL;
BEGIN
  PERFORM app_private.pm_require('pm.finance.manage');
  PERFORM app_private.pm_money_on();
  SELECT * INTO d FROM public.app_pm_dues WHERE id = app_private.lz_uuid(p->>'id') AND workspace_id = app_private.pm_ws() FOR UPDATE;
  SELECT * INTO l FROM public.app_pm_leases WHERE id = d.lease_id;
  IF d.id IS NULL OR NOT app_private.pm_sees('pm.rent.view', l.created_by, l.pm_unit_id) THEN RAISE EXCEPTION 'due_not_found: This due is not available' USING ERRCODE = 'WS404'; END IF;
  IF d.refund_review_at IS NULL THEN RAISE EXCEPTION 'refund_not_flagged: This due is not waiting for a refund decision' USING ERRCODE = 'WS409'; END IF;
  IF d.refund_decided_at IS NOT NULL THEN
    IF d.refund_decision = p->>'decision' THEN
      RETURN jsonb_build_object('ok', true, 'id', d.id, 'decision', d.refund_decision, 'repeated', true,
        'fee_returned', (SELECT z.details->'fee_returned' FROM public.app_pm_log z WHERE z.entity = 'due' AND z.entity_id = d.id AND z.action = 'due_fee_returned' ORDER BY z.id DESC LIMIT 1));
    END IF;
    RAISE EXCEPTION 'refund_decided: The refund was already decided' USING ERRCODE = 'WS409';
  END IF;
  IF coalesce(p->>'decision', '') NOT IN ('refunded', 'kept') THEN RAISE EXCEPTION 'refund_decision: Choose refunded or kept' USING ERRCODE = 'WS422'; END IF;
  IF note_ IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
  UPDATE public.app_pm_dues SET refund_decision = p->>'decision', refund_decided_at = now(), refund_decided_by = app_private.pm_actor(), refund_note = note_ WHERE id = d.id;
  PERFORM app_private.pm_log('due', d.id, 'due_refund_decided', l.pm_unit_id, jsonb_build_object('lease_id', l.id, 'decision', p->>'decision', 'paid', d.allocated), note_);
  IF p->>'decision' = 'refunded' THEN
    share := app_private.pm_due_fee_share(d.id);
    total_ := (share->>'total')::numeric; vat_ := least((share->>'vat')::numeric, total_);
    IF total_ > 0 THEN
      FOR o IN SELECT x FROM jsonb_array_elements(share->'owners') x LOOP
        lines := lines || jsonb_build_array(jsonb_build_object('account', 'owner_payable', 'party_id', o->>'party_id', 'pm_unit_id', o->>'pm_unit_id',
          'lease_id', o->>'lease_id', 'credit', o->>'amount', 'basis', jsonb_build_object('due_id', d.id, 'fee_returned', true)));
      END LOOP;
      IF total_ - vat_ > 0 THEN lines := lines || jsonb_build_array(jsonb_build_object('account', 'fee_income', 'pm_unit_id', l.pm_unit_id, 'lease_id', l.id, 'debit', total_ - vat_)); END IF;
      IF vat_ > 0 THEN lines := lines || jsonb_build_array(jsonb_build_object('account', 'vat_payable', 'pm_unit_id', l.pm_unit_id, 'lease_id', l.id, 'debit', vat_)); END IF;
      PERFORM app_private.pm_post('adjustment', d.id, app_private.pm_today(), 'Refunded to the tenant: management fee on ' || d.kind || ' returned to the owner', lines);
      UPDATE public.app_pm_fees SET refund_returned = true WHERE id IN (SELECT (x #>> '{}')::uuid FROM jsonb_array_elements(share->'fees') x);
      back := jsonb_build_object('fee', total_ - vat_, 'vat', vat_, 'total', total_, 'fees', share->'fees');
    ELSE
      back := jsonb_build_object('fee', 0, 'vat', 0, 'total', 0, 'fees', '[]'::jsonb);
    END IF;
    PERFORM app_private.pm_log('due', d.id, 'due_fee_returned', l.pm_unit_id, jsonb_build_object('lease_id', l.id, 'fee_returned', back), NULL, 'system');
  END IF;
  RETURN jsonb_build_object('ok', true, 'id', d.id, 'decision', p->>'decision', 'repeated', false, 'fee_returned', back);
END $$;

-- A receipt whose fee was partly given back on a refund is not reversed whole: that would return the same fee twice. The
-- office corrects it with an adjustment instead.
CREATE FUNCTION app_private.pm_fee_refund_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF OLD.reversed_at IS NULL AND NEW.reversed_at IS NOT NULL AND OLD.refund_returned THEN
    RAISE EXCEPTION 'fee_refund_returned: Part of this receipt''s fee was already returned to the owner on a refund; correct it with an adjustment' USING ERRCODE = 'WS409';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION app_private.pm_fee_refund_guard() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER app_pm_fees_refund_guard BEFORE UPDATE OF reversed_at ON public.app_pm_fees
  FOR EACH ROW EXECUTE FUNCTION app_private.pm_fee_refund_guard();

-- What «refunded» will give back to the owner, for the refund review to show before the decision. Same reach as the review.
CREATE FUNCTION public.app_pm_due_fee_back(p_due uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE d public.app_pm_dues; l public.app_pm_leases; s jsonb;
BEGIN
  PERFORM app_private.pm_require('pm.rent.view');
  PERFORM app_private.pm_money_on();
  SELECT * INTO d FROM public.app_pm_dues WHERE id = p_due AND workspace_id = app_private.pm_ws();
  SELECT * INTO l FROM public.app_pm_leases WHERE id = d.lease_id;
  IF d.id IS NULL OR NOT app_private.pm_sees('pm.rent.view', l.created_by, l.pm_unit_id) THEN RAISE EXCEPTION 'due_not_found: This due is not available' USING ERRCODE = 'WS404'; END IF;
  s := app_private.pm_due_fee_share(d.id);
  RETURN jsonb_build_object('fee', (s->>'total')::numeric - least((s->>'vat')::numeric, (s->>'total')::numeric),
    'vat', least((s->>'vat')::numeric, (s->>'total')::numeric), 'total', (s->>'total')::numeric);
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

-- From lead to keys, part 2 (wave 4, docs/sales/lead-to-keys.md; Nuzul audit D01, D03, I03):
-- each step from confirmation to the keys carries its own evidence, and a receipt alone can never
-- make a sale.
--
-- 1. One sale, everywhere: reservation_sale_complete records the title transfer (الإفراغ) and the
--    sale together. The deal's transfer step ("completed") and the unit drawer's "Mark as sold" both
--    go through it, under the same rules: a confirmed reservation, the payment method chosen, bank
--    financing completed when the client finances, and the evidence: the deed or sale-contract number,
--    or the transfer document uploaded to the reservation. Who sold it, when and on what evidence is
--    kept on the reservation (sold_by, sold_at, sale_evidence) and in the transfer's steps.
-- 2. A guard on the reservation rows: no reservation becomes sold unless it was confirmed and carries
--    that evidence, whatever path writes it. A receipt, a signature or a payment never sells a unit.
-- 3. Bank financing is completed only with the bank's name and a reference to its approval or
--    contract, or the bank's letter uploaded to the reservation.
-- 4. app_deal_action locks the unit before the reservation, the order every other path keeps, so a
--    deal step and a unit action on the same deal can no longer deadlock.
--
-- Function bodies are patched in place from their current text; a patch whose text is not found
-- exactly once stops the migration.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION pg_temp.lk_patch(p_sig text, VARIADIC p_pairs text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE def text; i int; n int;
BEGIN
  def := pg_get_functiondef(p_sig::regprocedure);
  FOR i IN 1 .. array_length(p_pairs, 1) BY 2 LOOP
    n := (length(def) - length(replace(def, p_pairs[i], ''))) / greatest(length(p_pairs[i]), 1);
    IF n <> 1 THEN RAISE EXCEPTION '%: expected this text once, found it % times: %', p_sig, n, left(p_pairs[i], 200); END IF;
    def := replace(def, p_pairs[i], p_pairs[i + 1]);
  END LOOP;
  EXECUTE def;
END $$;

CREATE OR REPLACE FUNCTION pg_temp.lk_patch_between(p_sig text, p_from text, p_to text, p_with text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE def text; a int; b int;
BEGIN
  def := pg_get_functiondef(p_sig::regprocedure);
  a := position(p_from IN def);
  IF a = 0 OR position(p_from IN substr(def, a + 1)) > 0 THEN RAISE EXCEPTION '%: expected this text once: %', p_sig, left(p_from, 200); END IF;
  b := position(p_to IN substr(def, a));
  IF b = 0 THEN RAISE EXCEPTION '%: no end after: %', p_sig, left(p_from, 200); END IF;
  EXECUTE substr(def, 1, a - 1) || p_with || substr(def, a + b - 1 + length(p_to));
END $$;

-- ---------------------------------------------------------------- the sale
-- Records the title transfer as completed and, for a confirmed reservation, the sale of the
-- reservation and its unit, in one step. The caller holds the unit lock, then the reservation's, and
-- has app.inventory_action on. p_payload: deed_number, file_id (uploaded to the reservation), date
-- (YYYY-MM-DD, Riyadh), note. Returns the transfer record's id.
CREATE FUNCTION app_private.reservation_sale_complete(p_tx uuid, p_payload jsonb, p_actor uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE rm uuid := (SELECT id FROM public.models WHERE name = 'reservations'); om uuid := (SELECT id FROM public.models WHERE name = 'ownership_transfer');
  tx public.records; tr public.records; fin public.records; unit uuid; method text; deed text; file uuid; dt date; note text; step jsonb; d jsonb; tid uuid;
BEGIN
  SELECT * INTO tx FROM public.records WHERE id = p_tx AND model_id = rm;
  IF tx.id IS NULL OR coalesce(tx.data->>'reservation_status', '') NOT IN ('confirmed', 'sold') THEN
    RAISE EXCEPTION 'A confirmed reservation is required to record the sale';
  END IF;
  -- A hold that has ended waits for a manager, as every deal step does (docs/sales/deals.md).
  IF tx.data->>'reservation_status' = 'confirmed' AND (tx.data->>'expires_at')::timestamptz <= now() THEN
    RAISE EXCEPTION 'The reservation hold has ended; a sales manager extends it first';
  END IF;
  unit := app_private.inventory_id(tx.data->'unit_id');
  method := nullif(tx.data->>'payment_method', '');
  fin := app_private.deal_record('financing', tx.id);
  tr := app_private.deal_record('ownership_transfer', tx.id);
  IF tr.data->>'transfer_status' = 'completed' THEN RAISE EXCEPTION 'The ownership transfer is already done'; END IF;
  IF method IS NULL THEN RAISE EXCEPTION 'Choose the payment method first'; END IF;
  IF method = 'financing' AND fin.data->>'financing_status' IS DISTINCT FROM 'completed' THEN
    RAISE EXCEPTION 'Finish the bank financing first (financing completed)';
  END IF;
  deed := nullif(left(btrim(coalesce(nullif(p_payload->>'deed_number', ''), tr.data->>'deed_number', '')), 60), '');
  IF nullif(p_payload->>'file_id', '') IS NOT NULL THEN
    file := app_private.lz_uuid(p_payload->>'file_id');
    IF file IS NULL OR NOT EXISTS (SELECT 1 FROM public.files f WHERE f.id = file AND f.record_id = tx.id) THEN
      RAISE EXCEPTION 'evidence_file: Upload the transfer document to this deal first' USING ERRCODE = 'WS422';
    END IF;
  END IF;
  IF deed IS NULL AND file IS NULL THEN
    RAISE EXCEPTION 'evidence_required: Write the deed or sale contract number, or attach the transfer document' USING ERRCODE = 'WS422';
  END IF;
  BEGIN dt := nullif(p_payload->>'date', '')::date; EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'Choose a valid date'; END;
  dt := coalesce(dt, (now() AT TIME ZONE 'Asia/Riyadh')::date);
  note := nullif(left(btrim(coalesce(p_payload->>'note', p_payload->>'notes', '')), 1000), '');
  step := jsonb_strip_nulls(jsonb_build_object('status', 'completed', 'date', dt, 'at', now(), 'by', p_actor, 'note', note, 'deed_number', deed, 'file_id', file));
  d := jsonb_build_object('transfer_status', 'completed', 'last_step_at', now(), 'transfer_date', dt,
      'steps', coalesce(tr.data->'steps', '[]'::jsonb) || jsonb_build_array(step))
    || jsonb_strip_nulls(jsonb_build_object('deed_number', deed, 'transfer_file_id', file));
  IF tr.id IS NULL THEN
    tid := gen_random_uuid();
    INSERT INTO public.records(id, model_id, data, created_by_user_id) VALUES (tid, om,
      jsonb_strip_nulls(jsonb_build_object('client_id', tx.data->'client_id', 'project_id', coalesce(tx.data->'project_master_id', tx.data->'project_id'),
        'unit_id', tx.data->'unit_id', 'sales_rep', tx.data->'sales_rep', 'reservation_id', tx.id::text)) || d, p_actor);
  ELSE
    tid := tr.id;
    UPDATE public.records SET data = data || d, updated_at = now(), version = version + 1 WHERE id = tr.id;
  END IF;
  IF tx.data->>'reservation_status' = 'confirmed' THEN
    UPDATE public.records SET data = data || jsonb_build_object('reservation_status', 'sold', 'sold_at', now(), 'sold_by', p_actor,
        'sale_evidence', jsonb_strip_nulls(jsonb_build_object('transfer_id', tid, 'deed_number', deed, 'file_id', file, 'date', dt))),
      updated_at = now(), version = version + 1 WHERE id = tx.id;
    UPDATE public.records SET data = data || '{"unit_status":"sold"}', updated_at = now(), version = version + 1 WHERE id = unit;
  END IF;
  RETURN tid;
END $$;

-- No reservation becomes sold without a confirmation before it and the transfer's evidence on it.
CREATE FUNCTION app_private.reservation_sale_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NEW.model_id IS DISTINCT FROM (SELECT id FROM public.models WHERE name = 'reservations') THEN RETURN NEW; END IF;
  IF coalesce(OLD.data->>'reservation_status', '') <> 'confirmed' OR jsonb_typeof(NEW.data->'sale_evidence') IS DISTINCT FROM 'object'
     OR (nullif(NEW.data->'sale_evidence'->>'deed_number', '') IS NULL AND nullif(NEW.data->'sale_evidence'->>'file_id', '') IS NULL) THEN
    RAISE EXCEPTION 'sale_needs_evidence: Only a confirmed reservation with the title transfer''s evidence can be sold' USING ERRCODE = 'WS409';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER a1_app_reservation_sale_guard BEFORE UPDATE OF data ON public.records FOR EACH ROW
  WHEN (NEW.data->>'reservation_status' = 'sold' AND (OLD.data->>'reservation_status') IS DISTINCT FROM 'sold')
  EXECUTE FUNCTION app_private.reservation_sale_guard();

-- ---------------------------------------------------------------- the unit drawer's sale
SELECT pg_temp.lk_patch('app_private.inventory_action(text,uuid,uuid,jsonb)',
  $old$   new_tx_id:=tx.id; UPDATE public.records SET data=data||jsonb_build_object('reservation_status','sold','sold_at',now()),updated_at=now(),version=version+1 WHERE records.id=new_tx_id;
   UPDATE public.records SET data=data||'{"unit_status":"sold"}',updated_at=now(),version=version+1 WHERE records.id=p_unit;$old$,
  $new$   -- One sale everywhere: the title transfer with its evidence (reservation_sale_complete).
   new_tx_id:=tx.id; PERFORM app_private.reservation_sale_complete(tx.id, p_payload, actor);$new$,
  $old$'channel',p_payload->>'channel','reason',why)));$old$,
  $new$'channel',p_payload->>'channel','reason',why,'deed_number',p_payload->>'deed_number')));$new$);

-- ---------------------------------------------------------------- the deal's steps
SELECT pg_temp.lk_patch('public.app_deal_action(text,uuid,jsonb)',
  $old$    SELECT * INTO tx FROM public.records WHERE id = p_tx AND model_id = rm FOR UPDATE;$old$,
  $new$    -- The unit first, then the reservation: the commercial lock order every other path keeps.
    PERFORM 1 FROM public.records u WHERE u.id = (SELECT app_private.inventory_id(r.data->'unit_id') FROM public.records r WHERE r.id = p_tx AND r.model_id = rm) FOR UPDATE;
    SELECT * INTO tx FROM public.records WHERE id = p_tx AND model_id = rm FOR UPDATE;$new$,
  $old$  can_extend boolean; file uuid; amount numeric; until timestamptz; step jsonb;$old$,
  $new$  can_extend boolean; file uuid; amount numeric; until timestamptz; step jsonb; ref text;$new$,
  -- Financing completed: the bank, and its approval or contract reference or letter.
  $old$    IF amount IS NOT NULL AND amount <= 0 THEN RAISE EXCEPTION 'The financing amount must be more than 0'; END IF;
    step := jsonb_build_object('status', s, 'date', dt, 'at', now(), 'by', actor, 'note', note);$old$,
  $new$    IF amount IS NOT NULL AND amount <= 0 THEN RAISE EXCEPTION 'The financing amount must be more than 0'; END IF;
    ref := nullif(left(btrim(coalesce(p_payload->>'reference', '')), 120), '');
    IF nullif(p_payload->>'file_id', '') IS NOT NULL THEN
      file := app_private.lz_uuid(p_payload->>'file_id');
      IF file IS NULL OR NOT EXISTS (SELECT 1 FROM public.files f WHERE f.id = file AND f.record_id = tx.id) THEN
        RAISE EXCEPTION 'evidence_file: Upload the bank''s letter to this deal first' USING ERRCODE = 'WS422';
      END IF;
    END IF;
    IF s = 'completed' AND nullif(btrim(coalesce(p_payload->>'bank_name', fin.data->>'bank_name', '')), '') IS NULL THEN
      RAISE EXCEPTION 'evidence_required: Write the bank''s name' USING ERRCODE = 'WS422';
    END IF;
    IF s = 'completed' AND ref IS NULL AND file IS NULL THEN
      RAISE EXCEPTION 'evidence_required: Write the bank''s approval or contract reference, or attach the bank''s letter' USING ERRCODE = 'WS422';
    END IF;
    step := jsonb_strip_nulls(jsonb_build_object('status', s, 'date', dt, 'at', now(), 'by', actor, 'note', note, 'reference', ref, 'file_id', file));$new$,
  $old$      || CASE s WHEN 'bank_submitted' THEN jsonb_build_object('submitted_date', dt) WHEN 'approval' THEN jsonb_build_object('approval_date', dt) ELSE '{}' END;$old$,
  $new$      || CASE s WHEN 'bank_submitted' THEN jsonb_build_object('submitted_date', dt) WHEN 'approval' THEN jsonb_build_object('approval_date', dt) ELSE '{}' END
      || CASE WHEN s = 'completed' THEN jsonb_strip_nulls(jsonb_build_object('completion_reference', ref, 'completion_file_id', file)) ELSE '{}' END;$new$);

SELECT pg_temp.lk_patch_between('public.app_deal_action(text,uuid,jsonb)',
  $old$  ELSIF p_action = 'transfer_step' THEN$old$,
  $old$    details := jsonb_strip_nulls(jsonb_build_object('status', s, 'date', dt, 'deed_number', d->>'deed_number', 'note', note));$old$,
  $new$  ELSIF p_action = 'transfer_step' THEN
    s := p_payload->>'status';
    IF s IS NULL OR s NOT IN ('form_issued', 'scheduled', 'completed') THEN RAISE EXCEPTION 'Choose a transfer step'; END IF;
    IF s = 'completed' THEN
      -- The transfer records the sale, with its evidence: one implementation with the unit drawer's.
      PERFORM app_private.reservation_sale_complete(tx.id, p_payload || jsonb_build_object('date', dt, 'note', note), actor);
      tr := app_private.deal_record('ownership_transfer', tx.id);
      d := tr.data;
    ELSE
      IF method IS NULL THEN RAISE EXCEPTION 'Choose the payment method first'; END IF;
      IF method = 'financing' AND fin.data->>'financing_status' IS DISTINCT FROM 'completed' THEN
        RAISE EXCEPTION 'Finish the bank financing first (financing completed)';
      END IF;
      IF tr.data->>'transfer_status' = 'completed' THEN RAISE EXCEPTION 'The ownership transfer is already done'; END IF;
      step := jsonb_build_object('status', s, 'date', dt, 'at', now(), 'by', actor, 'note', note);
      d := jsonb_build_object('transfer_status', s, 'last_step_at', now(),
          'steps', coalesce(tr.data->'steps', '[]') || jsonb_build_array(jsonb_strip_nulls(step)))
        || CASE WHEN s = 'scheduled' THEN jsonb_build_object('transfer_date', dt) ELSE '{}' END
        || CASE WHEN nullif(btrim(p_payload->>'deed_number'), '') IS NOT NULL THEN jsonb_build_object('deed_number', left(btrim(p_payload->>'deed_number'), 60)) ELSE '{}' END;
      IF tr.id IS NULL THEN
        INSERT INTO public.records(id, model_id, data, created_by_user_id) VALUES (gen_random_uuid(), om,
          jsonb_strip_nulls(jsonb_build_object('client_id', tx.data->'client_id', 'project_id', coalesce(tx.data->'project_master_id', tx.data->'project_id'),
            'unit_id', tx.data->'unit_id', 'sales_rep', tx.data->'sales_rep', 'reservation_id', tx.id::text)) || d, actor);
      ELSE
        UPDATE public.records SET data = data || d, updated_at = now(), version = version + 1 WHERE id = tr.id;
      END IF;
    END IF;
    details := jsonb_strip_nulls(jsonb_build_object('status', s, 'date', dt, 'deed_number', d->>'deed_number', 'file_id', d->>'transfer_file_id', 'note', note));$new$);

REVOKE ALL ON FUNCTION app_private.reservation_sale_complete(uuid, jsonb, uuid), app_private.reservation_sale_guard() FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

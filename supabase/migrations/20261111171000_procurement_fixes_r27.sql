-- Procurement: the last small fixes after the final rechecks (round R27, owner approval 2026-11-11;
-- docs/procurement.md).
--
-- * R25-U-3: a repair's cost note keeps each figure and its currency together (a no-break space before
--   ر.س and after SAR), so the currency does not wrap away from its figure on a phone.
-- * R25-R-2: sending a version again returns the requests it was sent with (20261111165000) only while they
--   still say what the version says now. Everything is compared but `line_no` (which requests sent before
--   20261111165000 do not carry). A difference is refused with `sent_content_changed`, as the groundwork's
--   own check did before.
--
-- Replaces two functions and adds one. No table, data or read rule changes.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- A funding payload without its lines' line numbers, to compare a request sent before they existed.
CREATE FUNCTION app_private.proc_without_line_no(p jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN jsonb_typeof(p->'lines') = 'array'
              THEN jsonb_set(p, '{lines}', coalesce((SELECT jsonb_agg(x.l - 'line_no' ORDER BY x.n)
                                                       FROM jsonb_array_elements(p->'lines') WITH ORDINALITY x(l, n)), '[]'::jsonb))
              ELSE p END $$;

-- R25-U-3: figures and their currency stay together.
CREATE OR REPLACE FUNCTION app_private.proc_cost_note(p jsonb) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, app_private, pg_temp AS $$
DECLARE t text; b text; v text; r text; nb constant text := chr(160);
BEGIN
  IF p IS NULL OR jsonb_typeof(p) = 'null' THEN RETURN NULL; END IF;
  IF jsonb_typeof(p) = 'object' THEN
    t := app_private.proc_money_text(p->>'total');
    b := app_private.proc_money_text(p->>'before_vat');
    v := app_private.proc_money_text(p->>'vat');
    r := coalesce(rtrim(rtrim(to_char(app_private.proc_num(p->>'vat_rate'), 'FM990.00'), '0'), '.'), '—');
    RETURN 'التكلفة المعتمدة في إدارة الأملاك: ' || t || nb || 'ر.س شامل الضريبة (' || b || nb || 'ر.س قبل الضريبة، والضريبة ' || v || nb || 'ر.س بنسبة ' || r || '%)'
      || E'\n' || 'Approved cost in Property management: SAR' || nb || t || ' with VAT (SAR' || nb || b || ' before VAT, VAT SAR' || nb || v || ' at ' || r || '%)';
  END IF;
  t := app_private.proc_money_text(p #>> '{}');
  RETURN 'التكلفة المعتمدة في إدارة الأملاك: ' || t || nb || 'ر.س' || E'\n' || 'Approved cost in Property management: SAR' || nb || t;
END $$;

-- R25-R-2: a version sent again is still the version that was sent.
CREATE OR REPLACE FUNCTION app_private.proc_order_send(p jsonb) RETURNS public.app_proc_orders
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE o public.app_proc_orders := app_private.proc_order_lock(p); a public.app_proc_awards; snap jsonb; hf public.app_handoffs; hl public.app_handoffs;
  pf jsonb; pl jsonb;
BEGIN
  IF NOT (o.status = 'draft' OR (o.status = 'issued' AND o.version > o.issued_version)) THEN
    RAISE EXCEPTION 'order_issued: this version is already issued' USING ERRCODE = 'WS409';
  END IF;
  SELECT * INTO a FROM public.app_proc_awards WHERE id = o.award_id;
  IF a.status <> 'approved' OR (o.status = 'draft' AND NOT app_private.proc_award_current(a)) THEN
    RAISE EXCEPTION 'award_not_current: approve an award on the current scope and quote first' USING ERRCODE = 'WS409';
  END IF;
  PERFORM app_private.proc_supplier_usable(o.supplier_party_id);
  IF o.cost_code IS NULL THEN RAISE EXCEPTION 'cost_code_required: %', o.number USING ERRCODE = 'WS422'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.app_proc_order_lines WHERE order_id = o.id AND qty > 0) THEN RAISE EXCEPTION 'order_empty: the order has no lines' USING ERRCODE = 'WS422'; END IF;
  IF o.terms_mode = 'custom' AND o.terms_file_id IS NULL THEN RAISE EXCEPTION 'terms_file_required: attach the order''s terms' USING ERRCODE = 'WS422'; END IF;
  snap := app_private.proc_order_snapshot(o);
  pf := jsonb_build_object('order_id', o.id, 'order_number', o.number, 'order_version', o.version, 'project_id', o.project_id, 'cost_code', o.cost_code,
    'supplier_party_id', o.supplier_party_id, 'amount', snap->'amount', 'lines', snap->'lines');
  -- A version already sent keeps the requests it was sent with: sending it again returns them, even when
  -- the lines' shape has gained a field since (R22-U-6 added line_no). They must still say what the version
  -- says now (R25-R-2): everything but line_no is compared, and a difference is refused in words.
  hf := app_private.proc_order_handoff(o.id, o.version, 'proc_funding');
  IF hf.id IS NULL THEN
    hf := app_private.handoff_open('proc_funding', 'app_proc_orders', o.id, o.version, pf);
  ELSIF app_private.proc_without_line_no(hf.payload) IS DISTINCT FROM app_private.proc_without_line_no(pf) THEN
    RAISE EXCEPTION 'sent_content_changed: version % was sent to Finance with other content; make a new version to send it', o.version USING ERRCODE = 'WS409';
  END IF;
  IF NOT (app_private.proc_order_exempt(o)->>'exempt')::boolean THEN
    pl := jsonb_build_object('order_id', o.id, 'order_number', o.number, 'version', o.version, 'supplier_party_id', o.supplier_party_id,
      'total', snap->'amount'->>'total', 'amount', snap->'amount', 'terms_mode', o.terms_mode, 'terms_file_id', o.terms_file_id,
      'standard_terms_version', o.standard_terms->>'version');
    hl := app_private.proc_order_handoff(o.id, o.version, 'proc_legal');
    IF hl.id IS NULL THEN
      hl := app_private.handoff_open('proc_legal', 'app_proc_orders', o.id, o.version, pl);
    ELSIF hl.payload IS DISTINCT FROM pl THEN
      RAISE EXCEPTION 'sent_content_changed: version % was sent to Legal with other content; make a new version to send it', o.version USING ERRCODE = 'WS409';
    END IF;
  END IF;
  UPDATE public.app_proc_orders SET funding_handoff_id = CASE WHEN o.status = 'draft' THEN hf.id ELSE funding_handoff_id END,
    legal_handoff_id = CASE WHEN o.status = 'draft' THEN hl.id ELSE legal_handoff_id END WHERE id = o.id RETURNING * INTO o;
  PERFORM app_private.proc_log('order', o.id, 'sent', jsonb_build_object('version', o.version, 'funding_handoff_id', hf.id, 'legal_handoff_id', hl.id));
  RETURN o;
END $$;

REVOKE ALL ON FUNCTION app_private.proc_without_line_no(jsonb) FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

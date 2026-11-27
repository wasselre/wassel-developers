import { text, json } from './sql.mjs';
import {
  ACTORS, COST_CODES, costCode, costCodesSql, fileSql, freeProjectsSql, helperSql, procWith, projectsSql, ranges, textArray, financeSetupRemove, uniqueNameSql,
} from './procurement.mjs';

/**
 * Finance («المالية») for the TEST seed, through Finance's own checked functions. "Review · System
 * owner" prepares and registers; "Review · finance Finance controller" is the second person who
 * approves (Finance's four-eyes rule: never the one who prepared, registered or corrected it).
 * - the cost code list (this run's codes, the same ones Procurement's requests carry, two retired);
 * - payees: service providers on the shared party list, each with a name no other party has (no
 *   bank details, see below; no commercial registration or VAT number, by owner decision);
 * - project budgets: a budget in force gets a revision (approved, waiting or discarded); a project
 *   without one gets drafts (discarded, reworked), approved or waiting for approval;
 * - Procurement's deliveries taken into Finance, and the suppliers' bills on committed orders, matched
 *   against the accepted quantities and order prices: ready, on a price hold (resolved or open), on a
 *   quantity hold (corrected with a new copy, or open), part-billed, cancelled;
 * - bills outside any order on this run's payees and suppliers: on hold (no order, possible
 *   duplicate), resolved, corrected, cancelled;
 * - ready bills approved by the controller; some approved bills posted with the accounting system's
 *   number, typed in (Finance's typed posting needs no export).
 * Every bill links an existing TEST sample PDF as its copy (a corrected bill links another one);
 * nothing is uploaded, and a missing file skips the bills.
 *
 * Not seeded, and why:
 * - Exports: Finance records an export only with the file the browser builds from it and uploads; this
 *   seed makes no new file.
 * - Bank details, payment requests and payments: a payment needs the payee's verified bank account.
 *   The owner allowed only the all-zero placeholder IBAN documented in docs/test-seed.md (check digits
 *   00, never a real account), and app_party_bank_save refuses it (iban_valid checks the mod-97 checksum). A
 *   checksum-valid IBAN is never used, so app_party_bank stays empty and Finance → Payments stays empty.
 *
 * Kept after remove (counted under kept_*): payees (their append-only party log) and Finance's own
 * append-only history (app_fin_log). Removing Finance before Procurement (the runner removes in
 * reverse order) frees the commitments Procurement's remove then deletes.
 */

const OWNER = ACTORS.owner;
const CONTROLLER = ACTORS.controller;
const READ = 'pg_temp.finance_read';

const PAYEE_KINDS = [
  ['للاستشارات الهندسية', 'Engineering Consultants', 'إشراف واستشارات هندسية'],
  ['للأمن والحراسة', 'Security Services', 'حراسة المواقع'],
  ['لخدمات النظافة', 'Cleaning Services', 'نظافة المواقع والمكاتب'],
  ['للتأمين التعاوني', 'Cooperative Insurance', 'تأمين المشاريع والمعدات'],
  ['لتأجير المعدات', 'Equipment Rental', 'تأجير معدات ثقيلة'],
  ['للدعاية والإعلان', 'Advertising', 'حملات تسويق المشاريع'],
  ['للمساحة والخرائط', 'Surveying', 'أعمال المساحة'],
  ['للاتصالات وتقنية المعلومات', 'IT and Telecom', 'خدمات تقنية واتصالات'],
];

const activeCodes = (ctx) => COST_CODES.map((c) => costCode(ctx, c.key));
const procCodes = (ctx) => COST_CODES.filter((c) => c.proc).map((c) => costCode(ctx, c.key));
const counts = (ctx) => ({ projects: Math.min(12, ctx.n(12)), payees: Math.min(199, ctx.n(30)), bills: Math.min(999, ctx.n(160)) });

/** This run's parties as a query: payees (Finance) and suppliers (Procurement), found through the marker. */
function partiesSql(tag, which) {
  const keys = which.map((w) => `${tag}-${w}-`);
  return `SELECT p.id FROM public.app_parties p WHERE p.status = 'active' AND strpos(coalesce(p.email, ''), ${text(`${tag}@example.com`)}) > 0
    AND (${keys.map((k) => `left(coalesce(p.request_key, ''), ${k.length}) = ${text(k)}`).join(' OR ')}) ORDER BY p.created_at, p.id`;
}

/** Approves a ready bill as the controller, then posts some as the owner. Expects b, v_seq, v_post_prefix, v_today in scope. */
const approveAndPost = (approveShare, postShare) => `
    IF b->>'status' = 'ready' AND random() < ${approveShare} THEN
      PERFORM pg_temp.finance_as(${text(CONTROLLER)});
      BEGIN
        b := public.app_fin_bill_approve((b->>'id')::uuid, (b->>'version')::integer);
      EXCEPTION WHEN SQLSTATE 'WS403' OR SQLSTATE 'WS422' THEN
        IF SQLERRM NOT LIKE 'over_limit%' AND SQLERRM NOT LIKE 'holds_open%' THEN RAISE; END IF;   -- above the limit, or a hold came back
      END;
      PERFORM pg_temp.finance_as(${text(OWNER)});
      IF b->>'status' = 'approved' AND random() < ${postShare} THEN
        b := public.app_fin_posting_record((b->>'id')::uuid, v_post_prefix || lpad(v_seq::text, 5, '0'), v_today);
      END IF;
    END IF;`;

function setupPart(ctx) {
  const n = counts(ctx).payees;
  return `${helperSql('finance')}
${costCodesSql(ctx, 'finance')}
DO $fin_payees$
DECLARE
  v_tag text := pg_temp.seed_tag();
  v_kinds jsonb := ${json(PAYEE_KINDS)};
  i integer; c jsonb; v_city jsonb; r jsonb;
BEGIN
  PERFORM pg_temp.finance_as(${text(OWNER)});
  FOR i IN 1..${n} LOOP
    v_city := pg_temp.seed_pool('city');
${uniqueNameSql('finance', `(SELECT jsonb_build_object('name_ar', 'شركة ' || (s.w->>'ar') || ' ' || (s.pk->>0), 'name_en', (s.w->>'en') || ' ' || (s.pk->>1) || ' Co.',
        'word', s.w->>'en', 'service', s.pk->>2)
        FROM (SELECT pg_temp.seed_pool('company_word') AS w, v_kinds->(floor(random() * jsonb_array_length(v_kinds))::integer) AS pk) s)`)}
    r := public.app_party_save(NULL, NULL, jsonb_build_object('kind', 'company', 'name_ar', c->>'name_ar', 'name_en', c->>'name_en',
      'email', 'accounts.' || lower(c->>'word') || '.' || (3400 + i) || '.' || v_tag || '@example.com', 'phone', pg_temp.seed_phone(3400 + i),
      'city', v_city->>'ar', 'address', 'حي ' || (pg_temp.seed_pool('district')->>'ar') || '، شارع ' || pg_temp.seed_int(1, 60),
      'notes', pg_temp.seed_note_ar('جهة مستفيدة: ' || (c->>'service'))), v_tag || '-payee-' || i);
  END LOOP;
END
$fin_payees$;`;
}

function budgetsPart(ctx) {
  return `${helperSql('finance')}
DO $fin_budgets$
DECLARE
  v_tag text := pg_temp.seed_tag();
  v_codes text[] := ${textArray(activeCodes(ctx))};
  v_proc text[] := ${textArray(procCodes(ctx))};
  p jsonb; b jsonb; d jsonb; v_lines jsonb; roll float8; nd integer; j integer;
BEGIN
  -- Only projects whose budget (if any) is this run's: an existing budget is never touched.
  FOR p IN SELECT x FROM ${READ}($q$${freeProjectsSql(ctx.tag, counts(ctx).projects)}$q$) x LOOP
    roll := random();
    b := (SELECT x FROM ${READ}(format($q$SELECT id, approved_version_id FROM public.app_fin_budgets WHERE project_id = %L$q$, p->>'id')) x);
    PERFORM pg_temp.finance_as(${text(OWNER)});
    IF b->>'approved_version_id' IS NOT NULL THEN
      -- A budget in force: a revision on the updated cost plan, approved, waiting or dropped.
      IF roll >= 0.75 THEN CONTINUE; END IF;
      SELECT jsonb_agg(jsonb_build_object('cost_code', x->>'code', 'vat_rate', '15',
          'before_vat', to_char(round((x->>'before_vat')::numeric * (1 + random()::numeric * 0.08), -3), 'FM999999999990.00')))
        INTO v_lines FROM ${READ}(format($q$SELECT c.code, l.before_vat FROM public.app_fin_budget_lines l JOIN public.app_fin_cost_codes c ON c.id = l.cost_code_id
          WHERE l.version_id = %L ORDER BY c.code$q$, b->>'approved_version_id')) x;
      d := public.app_fin_budget_draft_save((p->>'id')::uuid, NULL, NULL, v_lines,
        pg_temp.seed_note_ar(pg_temp.seed_pick(ARRAY['مراجعة الميزانية بعد تحديث التكاليف', 'إضافة احتياطي لارتفاع أسعار المواد'])), v_tag || '-bud-' || (p->>'id') || '-r');
      IF roll < 0.30 THEN
        PERFORM pg_temp.finance_as(${text(CONTROLLER)});
        d := public.app_fin_budget_approve((d->>'id')::uuid, (d->>'version')::integer);
      ELSIF roll < 0.40 THEN
        d := public.app_fin_budget_discard((d->>'id')::uuid, 'أجلت المراجعة إلى نهاية الربع');
      END IF;
      CONTINUE;
    END IF;
    nd := pg_temp.seed_int(0, 1);
    FOR j IN 0..nd LOOP
      SELECT jsonb_agg(jsonb_build_object('cost_code', c, 'vat_rate', '15',
          'before_vat', to_char(CASE WHEN c = ANY (v_proc) THEN pg_temp.seed_amount(5000000, 40000000, 100000) ELSE pg_temp.seed_amount(500000, 4000000, 50000) END, 'FM999999999990.00'),
          'note', CASE WHEN random() < 0.2 THEN pg_temp.seed_pick(ARRAY['حسب دراسة الجدوى المحدثة', 'Includes 5% contingency']) END))
        INTO v_lines FROM (SELECT c FROM unnest(v_codes) c ORDER BY random() LIMIT pg_temp.seed_int(6, cardinality(v_codes))) s;
      d := public.app_fin_budget_draft_save((p->>'id')::uuid, NULL, NULL, v_lines,
        pg_temp.seed_note_ar(CASE WHEN j = nd THEN 'ميزانية المشروع' ELSE 'نسخة أولى من الميزانية' END), v_tag || '-bud-' || (p->>'id') || '-' || j);
      IF j < nd THEN
        d := public.app_fin_budget_discard((d->>'id')::uuid,
          pg_temp.seed_pick(ARRAY['أعيدت صياغة البنود بعد مراجعة التكاليف', 'تغير نطاق المرحلة الأولى', 'Replaced by a draft on the revised cost plan']));
      END IF;
    END LOOP;
    IF random() < 0.35 THEN
      SELECT jsonb_agg(e || jsonb_build_object('before_vat', to_char(round((e->>'before_vat')::numeric * 1.05, 2), 'FM999999999990.00'))) INTO v_lines
        FROM jsonb_array_elements(v_lines) e;
      d := public.app_fin_budget_draft_save((p->>'id')::uuid, (d->>'id')::uuid, (d->>'version')::integer, v_lines,
        pg_temp.seed_note_ar('مسودة معدلة بعد ملاحظات الإدارة'), NULL);
    END IF;
    IF roll < 0.55 THEN
      PERFORM pg_temp.finance_as(${text(CONTROLLER)});
      d := public.app_fin_budget_approve((d->>'id')::uuid, (d->>'version')::integer);
    END IF;
  END LOOP;
END
$fin_budgets$;`;
}

/** Procurement's deliveries taken into Finance, and the suppliers' bills on this run's committed orders. */
function orderBillsPart(ctx) {
  const run = ctx.run.toUpperCase();
  return `${helperSql('finance')}
DO $fin_order_bills$
DECLARE
  v_tag text := pg_temp.seed_tag();
  v_bill_file uuid := ${fileSql('bill', READ)};
  v_fixed_file uuid := ${fileSql('corrected', READ)};
  v_today date := (now() AT TIME ZONE 'Asia/Riyadh')::date;
  v_post_prefix text := ${text(`GL-${run}-P`)};
  v_seq integer := 0;
  h jsonb; c jsonb; b jsonb; hd jsonb; v_acc jsonb; v_exact jsonb; v_lines jsonb; v_date date; roll float8; v_kind text;
BEGIN
  IF v_bill_file IS NULL OR v_fixed_file IS NULL THEN RAISE NOTICE 'seed-test finance: a sample bill PDF is missing, no order bills'; RETURN; END IF;
  PERFORM pg_temp.finance_as(${text(OWNER)});
  -- Most deliveries are taken into Finance; the rest wait in its inbox.
  FOR h IN SELECT x FROM ${READ}($q$SELECT h.id FROM public.app_handoffs h WHERE h.type = 'proc_receipt' AND h.status = 'open'
      AND h.payload->>'order_id' IN (SELECT f.payload->>'order_id' FROM public.app_handoffs f WHERE f.type = 'proc_funding'
        AND f.payload->>'supplier_party_id' IN (SELECT y.id::text FROM (${partiesSql(ctx.tag, ['sup'])}) y)) ORDER BY h.id$q$) x LOOP
    IF random() < 0.85 THEN PERFORM public.app_fin_receipt_take((h->>'id')::uuid); END IF;
  END LOOP;
  FOR c IN SELECT x FROM ${READ}($q$SELECT c.order_id, c.order_number, c.supplier_party_id, c.lines FROM public.app_fin_commitments c
      WHERE c.status = 'open' AND c.supplier_party_id IN (SELECT y.id FROM (${partiesSql(ctx.tag, ['sup'])}) y)
        AND NOT EXISTS (SELECT 1 FROM public.app_fin_bills b WHERE b.order_id = c.order_id AND b.status <> 'cancelled')
      ORDER BY c.order_number, c.order_version DESC$q$) x LIMIT 100000
  LOOP
    -- What Procurement accepted on each order line, at the order's price.
    SELECT jsonb_agg(x ORDER BY x->>'line_id') INTO v_acc FROM ${READ}(format($q$SELECT l->>'line_id' AS line_id, l->>'unit_price' AS price,
        trim_scale(app_private.fin_accepted_qty(%L::uuid, l->>'line_id')) AS accepted FROM jsonb_array_elements(%L::jsonb) l$q$, c->>'order_id', c->'lines')) x
      WHERE (x->>'accepted')::numeric > 0;
    IF v_acc IS NULL THEN CONTINUE; END IF;                                 -- nothing accepted yet
    roll := random();
    IF roll < 0.12 THEN CONTINUE; END IF;                                   -- the supplier's bill has not arrived
    v_kind := CASE WHEN roll < 0.62 THEN 'exact' WHEN roll < 0.74 THEN 'price' WHEN roll < 0.84 THEN 'quantity' WHEN roll < 0.90 THEN 'cancel' ELSE 'part' END;
    v_seq := v_seq + 1;
    -- Order prices can carry more than two decimals (from a VAT-inclusive quote); a bill's are cut to two, never above the order.
    SELECT jsonb_agg(jsonb_build_object('order_line_id', e->>'line_id', 'qty', e->>'accepted',
        'unit_price', to_char(trunc((e->>'price')::numeric, 2), 'FM999999999990.00'))) INTO v_exact FROM jsonb_array_elements(v_acc) e;
    v_lines := CASE v_kind
      WHEN 'price' THEN jsonb_set(v_exact, '{0,unit_price}', to_jsonb(to_char(round((v_acc->0->>'price')::numeric * 1.06, 2), 'FM999999990.00')))
      WHEN 'quantity' THEN jsonb_set(v_exact, '{0,qty}', to_jsonb(((v_acc->0->>'accepted')::numeric + greatest(1, round((v_acc->0->>'accepted')::numeric * 0.1)))::text))
      WHEN 'part' THEN jsonb_build_array(jsonb_set(v_exact->0, '{qty}', to_jsonb(greatest(1, floor((v_acc->0->>'accepted')::numeric / 2))::text)))
      ELSE v_exact END;
    v_date := v_today - pg_temp.seed_int(0, 6);
    b := public.app_fin_bill_register(jsonb_build_object('source', 'order', 'order_id', c->>'order_id', 'party_id', c->>'supplier_party_id',
      'bill_number', ${text(`INV-${run}-P`)} || lpad(v_seq::text, 5, '0'), 'bill_date', v_date::text,
      'due_date', (v_date + pg_temp.seed_pick(ARRAY[30, 45, 60]))::text, 'file_id', v_bill_file, 'vat_rate', '15', 'lines', v_lines,
      'note', pg_temp.seed_note_ar('فاتورة المورد على أمر الشراء ' || coalesce(c->>'order_number', ''))), v_tag || '-bill-p' || v_seq);
    IF v_kind = 'cancel' THEN
      b := public.app_fin_bill_cancel((b->>'id')::uuid, (b->>'version')::integer, 'الفاتورة صادرة باسم مشروع آخر، أعيدت إلى المورد');
      CONTINUE;
    ELSIF v_kind = 'price' AND random() < 0.6 THEN
      FOR hd IN SELECT x FROM jsonb_array_elements(b->'holds') x WHERE x->>'status' = 'open' AND x->>'kind' = 'price' LOOP
        b := public.app_fin_hold_resolve((hd->>'id')::uuid, pg_temp.seed_note_ar('فرق السعر متفق عليه مع المورد كتابياً'));
      END LOOP;
    ELSIF v_kind = 'quantity' AND random() < 0.5 THEN
      -- The supplier sends a corrected bill for the accepted quantities: a new version, matched again.
      b := public.app_fin_bill_correct((b->>'id')::uuid, (b->>'version')::integer, jsonb_build_object('file_id', v_fixed_file, 'vat_rate', '15',
        'lines', v_exact, 'note', pg_temp.seed_note_ar('فاتورة مصححة بالكميات المستلمة')));
    END IF;
${approveAndPost(0.75, 0.6)}
  END LOOP;
END
$fin_order_bills$;`;
}

/** Bills outside any order, on this run's payees and suppliers. */
function otherBillsPart(ctx, from, to) {
  const run = ctx.run.toUpperCase();
  const cat = {};
  for (const c of COST_CODES) cat[costCode(ctx, c.key)] = c.items;
  return `${helperSql('finance')}
DO $fin_bills$
DECLARE
  v_tag text := pg_temp.seed_tag();
  v_bill_file uuid := ${fileSql('bill', READ)};
  v_fixed_file uuid := ${fileSql('corrected', READ)};
  v_cat jsonb := ${json(cat)};
  v_codes text[] := ${textArray(activeCodes(ctx))};
  v_today date := (now() AT TIME ZONE 'Asia/Riyadh')::date;
  v_post_prefix text := ${text(`GL-${run}-`)};
  v_parties uuid[]; v_projects uuid[];
  i integer; v_seq integer; b jsonb; b2 jsonb; f jsonb; hd jsonb; v_code text; v_lines jsonb; v_date date; roll float8;
BEGIN
  IF v_bill_file IS NULL OR v_fixed_file IS NULL THEN RAISE NOTICE 'seed-test finance: a sample bill PDF is missing, no bills'; RETURN; END IF;
  PERFORM pg_temp.finance_as(${text(OWNER)});
  v_parties := ARRAY(SELECT (x->>'id')::uuid FROM ${READ}($q$${partiesSql(ctx.tag, ['payee', 'sup'])}$q$) x);
  IF cardinality(v_parties) = 0 THEN RAISE NOTICE 'seed-test finance: no payee of this run to bill'; RETURN; END IF;
  v_projects := ARRAY(SELECT (x->>'id')::uuid FROM ${READ}($q$${projectsSql(ctx.tag, 8)}$q$) x);
  FOR i IN ${from}..${to} LOOP
    v_seq := i;
    v_code := v_codes[1 + floor(random() * cardinality(v_codes))::integer];
    v_date := least(pg_temp.seed_day(-pg_temp.seed_int(0, 240)), v_today);
    f := jsonb_build_object('source', 'other', 'party_id', v_parties[1 + floor(random() * cardinality(v_parties))::integer],
      'bill_number', ${text(`INV-${run}-`)} || lpad(i::text, 5, '0'), 'bill_date', v_date::text,
      'due_date', (v_date + pg_temp.seed_pick(ARRAY[30, 45, 60, 90]))::text, 'cost_code', v_code,
      'project_id', CASE WHEN cardinality(v_projects) > 0 AND random() < 0.75 THEN v_projects[1 + floor(random() * cardinality(v_projects))::integer] END,
      'file_id', v_bill_file, 'vat_rate', CASE WHEN random() < 0.05 THEN '0' ELSE '15' END,
      'note', pg_temp.seed_note_ar(pg_temp.seed_pick(ARRAY['فاتورة خدمات شهرية', 'مطالبة مورد خارج أوامر الشراء', 'Invoice received by e-mail'])));
    IF random() < 0.65 THEN
      SELECT jsonb_agg(jsonb_build_object('description', e->>0, 'unit', e->>2,
          'qty', greatest(1, round(((e->>4)::numeric + random()::numeric * ((e->>5)::numeric - (e->>4)::numeric)) / 4))::text,
          'unit_price', to_char(round((e->>6)::numeric + random()::numeric * ((e->>7)::numeric - (e->>6)::numeric), 2), 'FM999999990.00')))
        INTO v_lines FROM (SELECT e FROM jsonb_array_elements(v_cat->v_code) e ORDER BY random() LIMIT pg_temp.seed_int(1, 3)) s;
      f := f || jsonb_build_object('lines', v_lines);
    ELSE
      f := f || jsonb_build_object('before_vat', to_char(pg_temp.seed_amount(2000, 250000, 50), 'FM999999990.00'));
    END IF;
    b := public.app_fin_bill_register(f, v_tag || '-bill-' || i);
    roll := random();
    IF roll < 0.06 THEN
      -- The same paper registered twice under another number: both show a possible duplicate.
      b2 := public.app_fin_bill_register(f || jsonb_build_object('bill_number', (f->>'bill_number') || '-B',
        'note', pg_temp.seed_note_ar('تسجيل ثان للفاتورة نفسها')), v_tag || '-bill-' || i || '-dup');
      b := public.app_fin_bill_rematch((b->>'id')::uuid);
      IF random() < 0.6 THEN
        b2 := public.app_fin_bill_cancel((b2->>'id')::uuid, (b2->>'version')::integer, 'تسجيل مكرر للفاتورة نفسها');
        b := public.app_fin_bill_rematch((b->>'id')::uuid);
      END IF;
      CONTINUE;
    ELSIF roll < 0.12 THEN
      b := public.app_fin_bill_cancel((b->>'id')::uuid, (b->>'version')::integer,
        pg_temp.seed_pick(ARRAY['أعيدت الفاتورة إلى المورد لتصحيح الرقم الضريبي', 'Registered against the wrong supplier']));
      CONTINUE;
    ELSIF roll < 0.22 THEN
      -- The supplier sends a corrected bill: a new version with its own copy, matched again.
      b := public.app_fin_bill_correct((b->>'id')::uuid, (b->>'version')::integer, jsonb_build_object('file_id', v_fixed_file, 'vat_rate', '15',
        'before_vat', to_char(round((b->'amount'->>'before_vat')::numeric * 0.92, 2), 'FM999999990.00'),
        'note', pg_temp.seed_note_ar('فاتورة مصححة من المورد بعد خصم متفق عليه')));
    END IF;
    -- Finance resolves the no-order hold (what was checked, in words) on most of them.
    IF random() < 0.7 THEN
      FOR hd IN SELECT x FROM jsonb_array_elements(b->'holds') x WHERE x->>'status' = 'open' AND x->>'kind' IN ('no_order', 'duplicate') LOOP
        b := public.app_fin_hold_resolve((hd->>'id')::uuid, pg_temp.seed_note_ar(CASE WHEN hd->>'kind' = 'no_order'
          THEN pg_temp.seed_pick(ARRAY['خدمة متعاقد عليها خارج أوامر الشراء', 'رسوم حكومية لا تتطلب أمر شراء', 'Utility bill, no purchase order expected'])
          ELSE 'تم التحقق: فاتورتان مختلفتان' END));
      END LOOP;
    END IF;
${approveAndPost(0.7, 0.55)}
  END LOOP;
END
$fin_bills$;`;
}

/**
 * The id sets of one run's Finance rows as WITH entries (Procurement's sets come first). Payees,
 * cost codes, budget versions and bills carry the marker (request key, name, note); f_reg finds the
 * bills again in Finance's kept history by their run-numbered bill numbers once they are removed.
 */
function finWith(ctx) {
  const t = text(ctx.tag); const tNote = text(`${ctx.tag})`); const tMail = text(`${ctx.tag}@example.com`);
  const payee = `${ctx.tag}-payee-`;
  const bill = `${ctx.tag}-bill-`;
  const inv = `INV-${ctx.run.toUpperCase()}-`;
  const code = `${ctx.run.toUpperCase()}-`;
  return `${procWith(ctx.tag)},
  f_payee AS (SELECT id FROM public.app_parties WHERE left(coalesce(request_key, ''), ${payee.length}) = ${text(payee)} AND strpos(coalesce(email, ''), ${tMail}) > 0),
  f_code AS (SELECT id FROM public.app_fin_cost_codes WHERE strpos(coalesce(name_en, ''), ${tNote}) > 0),
  f_bver AS (SELECT id, budget_id FROM public.app_fin_budget_versions WHERE strpos(coalesce(note, ''), ${tNote}) > 0),
  f_bill AS (SELECT id FROM public.app_fin_bills WHERE left(coalesce(request_key, ''), ${bill.length}) = ${text(bill)}
    UNION SELECT bill_id FROM public.app_fin_bill_versions WHERE strpos(coalesce(note, ''), ${tNote}) > 0),
  f_hold AS (SELECT id FROM public.app_fin_holds WHERE bill_id IN (SELECT id FROM f_bill)),
  f_reg AS (SELECT entity_id AS id FROM public.app_fin_log WHERE entity = 'bill' AND action = 'registered'
    AND left(coalesce(details->>'bill_number', ''), ${inv.length}) = ${text(inv)} UNION SELECT id FROM f_bill),
  f_codelog AS (SELECT entity_id AS id FROM public.app_fin_log WHERE entity = 'cost_code' AND action = 'created'
    AND left(coalesce(details->>'code', ''), ${code.length}) = ${text(code)} UNION SELECT id FROM f_code)`;
}

function finCount(ctx) {
  const n = (sql) => `(SELECT count(*) FROM ${sql})`;
  return `WITH ${finWith(ctx)}
SELECT jsonb_build_object(
  'cost_codes', ${n('f_code')},
  'budgets', (SELECT count(DISTINCT budget_id) FROM f_bver),
  'budget_versions', ${n('f_bver')},
  'budget_lines', ${n('public.app_fin_budget_lines WHERE version_id IN (SELECT id FROM f_bver)')},
  'bills', ${n('f_bill')},
  'bill_versions', ${n('public.app_fin_bill_versions WHERE bill_id IN (SELECT id FROM f_bill)')},
  'bill_lines', ${n('public.app_fin_bill_lines WHERE version_id IN (SELECT v.id FROM public.app_fin_bill_versions v WHERE v.bill_id IN (SELECT id FROM f_bill))')},
  'holds', ${n('f_hold')},
  'approvals', ${n('public.app_fin_approvals WHERE bill_id IN (SELECT id FROM f_bill)')},
  'postings', ${n('public.app_fin_postings WHERE bill_id IN (SELECT id FROM f_bill)')},
  'bill_files', ${n("public.app_fin_files WHERE entity = 'bill' AND entity_id IN (SELECT id FROM f_bill)")},
  'kept_payees', ${n('f_payee')},
  'kept_payee_log', ${n('public.app_party_log WHERE party_id IN (SELECT id FROM f_payee)')},
  'kept_finance_log', ${n(`public.app_fin_log WHERE (entity = 'bill' AND entity_id IN (SELECT id FROM f_reg))
    OR (entity = 'hold' AND (entity_id IN (SELECT id FROM f_hold) OR details->>'bill_id' IN (SELECT id::text FROM f_reg)))
    OR (entity = 'budget_version' AND entity_id IN (SELECT id FROM f_bver)) OR (entity = 'cost_code' AND entity_id IN (SELECT id FROM f_codelog))
    OR (entity = 'handoff' AND entity_id IN (SELECT id FROM k_hand))
    OR (entity IN ('reservation', 'commitment') AND (details->>'order_id' IN (SELECT order_id FROM k_fund)
      OR entity_id IN (SELECT id FROM public.app_fin_reservations WHERE handoff_id IN (SELECT id FROM k_hand))
      OR entity_id IN (SELECT id FROM public.app_fin_commitments WHERE handoff_id IN (SELECT id FROM k_hand))))`)})`;
}

/**
 * Takes the run out of Finance, children first, without disabling any trigger: postings, bill files,
 * approvals, holds, bill versions (their lines go with them), bills; then budget versions, emptied
 * budgets and unused cost codes (shared with Procurement's remove). A budget holding a version that
 * is not this run's is never touched. Payees and Finance's append-only history stay.
 */
function finRemove(tag) {
  const t = text(tag); const tNote = text(`${tag})`); const tMail = text(`${tag}@example.com`);
  const bill = `${tag}-bill-`;
  return `DROP TABLE IF EXISTS pg_temp.finance_rm_bill, pg_temp.finance_rm_bud;
CREATE TEMP TABLE finance_rm_bill ON COMMIT DROP AS SELECT id FROM public.app_fin_bills WHERE left(coalesce(request_key, ''), ${bill.length}) = ${text(bill)}
  UNION SELECT bill_id FROM public.app_fin_bill_versions WHERE strpos(coalesce(note, ''), ${tNote}) > 0;
DELETE FROM public.app_fin_postings WHERE bill_id IN (SELECT id FROM finance_rm_bill);
DELETE FROM public.app_fin_files WHERE entity = 'bill' AND entity_id IN (SELECT id FROM finance_rm_bill);
DELETE FROM public.app_fin_approvals WHERE bill_id IN (SELECT id FROM finance_rm_bill);
DELETE FROM public.app_fin_holds WHERE bill_id IN (SELECT id FROM finance_rm_bill);
DELETE FROM public.app_fin_bill_versions WHERE bill_id IN (SELECT id FROM finance_rm_bill);
DELETE FROM public.app_fin_bills WHERE id IN (SELECT id FROM finance_rm_bill);
${financeSetupRemove(tag, 'finance')}`;
}

function summary(ctx) {
  const by = (table, set) => `(SELECT coalesce(jsonb_object_agg(status, n), '{}'::jsonb) FROM (SELECT status, count(*) AS n FROM public.${table} WHERE id IN (SELECT id FROM ${set}) GROUP BY status) x)`;
  return `WITH ${finWith(ctx)}
SELECT jsonb_build_object('cost_codes', ${by('app_fin_cost_codes', 'f_code')}, 'payees', (SELECT count(*) FROM f_payee),
  'budget_versions', ${by('app_fin_budget_versions', 'f_bver')}, 'bills', ${by('app_fin_bills', 'f_bill')},
  'order_bills', (SELECT count(*) FROM public.app_fin_bills WHERE id IN (SELECT id FROM f_bill) AND source = 'order'),
  'postings', (SELECT count(*) FROM public.app_fin_postings WHERE bill_id IN (SELECT id FROM f_bill)),
  'holds', (SELECT coalesce(jsonb_object_agg(kind || ':' || status, n), '{}'::jsonb) FROM (SELECT kind, status, count(*) AS n FROM public.app_fin_holds WHERE id IN (SELECT id FROM f_hold) GROUP BY kind, status) x),
  'deliveries', (SELECT coalesce(jsonb_object_agg(status, n), '{}'::jsonb) FROM (SELECT status, count(*) AS n FROM public.app_handoffs WHERE type = 'proc_receipt' AND id IN (SELECT id FROM k_hand) GROUP BY status) x))`;
}

export default {
  name: 'finance',
  workspace: 'finance',
  order: 70,
  phoneBase: 3400,
  plan: (ctx) => {
    const c = counts(ctx);
    return `${COST_CODES.length + 2} cost codes (2 retired, shared with Procurement), ${c.payees} payees (kept), budgets for up to ${c.projects} projects `
      + '(revisions of budgets in force; drafts discarded, reworked, approved by the Finance controller or waiting), '
      + 'Procurement\'s deliveries taken and bills on its committed orders (ready, price and quantity holds, corrected, part-billed, cancelled), '
      + `${c.bills} bills outside orders (no-order and duplicate holds, resolved, corrected, cancelled); ready bills approved by the Finance controller, `
      + 'some posted with a typed accounting number; every bill links an existing sample PDF; no exports (need a file the app builds) and no payments (need verified bank details)';
  },
  parts: (ctx) => {
    const sum = summary(ctx);
    const out = [
      { label: 'cost codes and payees', body: setupPart(ctx), summary: sum },
      { label: 'budgets', body: budgetsPart(ctx), summary: sum },
      { label: 'deliveries and order bills', body: orderBillsPart(ctx), summary: sum },
    ];
    for (const [from, to] of ranges(counts(ctx).bills, 80)) out.push({ label: `bills ${from}-${to}`, body: otherBillsPart(ctx, from, to), summary: sum });
    return out;
  },
  remove: (ctx) => finRemove(ctx.tag),
  count: (ctx) => finCount(ctx),
};

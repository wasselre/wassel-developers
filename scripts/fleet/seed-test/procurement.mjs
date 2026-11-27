import { text, json } from './sql.mjs';

/**
 * Procurement («المشتريات») for the TEST seed, through Procurement's own checked functions as the
 * reviewer accounts in their seeded roles (the database's second-person rules apply):
 * - suppliers on the shared party list with trade details (approved, provisional, suspended, archived),
 *   each with a name no other party has (no commercial registration or VAT number, by owner decision);
 * - purchase requests through every status (Site requester raises, Project approver decides);
 * - packages with supplier quotes (revised, withdrawn, adjusted, re-scoped), awards (recommended,
 *   approved, rejected, withdrawn, voided by a late revision) and draft orders (Buyer, Approver);
 * - orders sent to Finance and Legal with an existing sample PDF as their terms, Finance's answer by
 *   "Review · finance Finance controller" (reserved or held), Legal's review through Legal's own
 *   functions (cleared, cleared with conditions, changes required), issue with an existing sample PDF
 *   as the signed order, and Finance's commitment;
 * - deliveries (full, partial, over-delivered, part rejected, draft, discarded, corrected) with an
 *   existing sample image as the delivery note, and priced changes (proposed, approved, rejected),
 *   an approved change sent to Finance again.
 * The approved budgets Finance reserves against are set up first (prepared by the system owner,
 * approved by the Finance controller), on projects that had no budget.
 *
 * Owner decisions (round 2): permanent rows are allowed. Suppliers (append-only party log), quotes
 * (frozen lines) with their packages and requests, handoffs (append-only events) and Legal's review
 * rows stay after remove and are counted under kept_* keys; everything else is removed. Existing TEST
 * files are only linked (no upload); a missing file skips the step that needs it.
 */

export const ACTORS = {
  owner: 'Review · System owner',
  requester: 'Review · procurement Site requester',
  buyer: 'Review · procurement Buyer',
  approver: 'Review · procurement Project approver',
  controller: 'Review · finance Finance controller',
};

/** Existing TEST files this seed links (never uploads): resolved by id at run time. */
export const FILES = {
  terms: '0304d5cf-b6b8-434c-9d43-ed8075185f23',
  issued: '10ab72b1-bb59-4ce7-b842-ace4680158c6',
  delivery: '0d756288-c098-42fa-8a52-46d7785d7314',
  bill: '452c3e07-cdd4-45f3-b136-7f4e4d354d6a',
  corrected: 'ec2a3b0c-fe64-4e0e-ab21-dd2a016655f1',
};

/** A uuid expression: that existing file when it is still active, else NULL. */
export function fileSql(key, reader) {
  return `(SELECT (x->>'id')::uuid FROM ${reader}($q$SELECT id FROM public.files WHERE id = ${text(FILES[key])} AND status = 'active'$q$) x)`;
}

export const COST_CODES = [
  { key: 'CIV-01', ar: 'أعمال خرسانية', en: 'Concrete works', proc: true, items: [
    ['خرسانة جاهزة C35', 'Ready-mix concrete C35', 'م³', 'm3', 20, 400, 230, 290],
    ['حديد تسليح 16 مم', 'Rebar 16 mm', 'طن', 'ton', 5, 80, 2300, 2750],
    ['حديد تسليح 12 مم', 'Rebar 12 mm', 'طن', 'ton', 3, 50, 2350, 2800],
    ['شدات خشبية', 'Timber formwork', 'م²', 'm2', 100, 1800, 25, 45],
    ['بلوك أسمنتي 20 سم', 'Concrete block 20 cm', 'حبة', 'pcs', 2000, 30000, 2.6, 3.6]] },
  { key: 'STL-01', ar: 'حديد إنشائي', en: 'Structural steel', proc: true, items: [
    ['مقاطع حديد IPE', 'IPE steel sections', 'طن', 'ton', 4, 60, 3900, 4800],
    ['صفائح حديد مجلفن', 'Galvanised steel sheets', 'طن', 'ton', 2, 25, 4200, 5200],
    ['براغي إنشائية', 'Structural bolts', 'صندوق', 'box', 20, 300, 140, 260]] },
  { key: 'ELE-01', ar: 'أعمال كهربائية', en: 'Electrical works', proc: true, items: [
    ['كابلات نحاس 4×16 مم²', 'Copper cable 4x16 mm2', 'متر', 'm', 200, 5000, 38, 62],
    ['لوحة توزيع رئيسية', 'Main distribution board', 'قطعة', 'pcs', 1, 12, 6500, 14500],
    ['وحدات إنارة LED', 'LED light fittings', 'قطعة', 'pcs', 50, 1200, 45, 140],
    ['قواطع كهربائية', 'Circuit breakers', 'قطعة', 'pcs', 40, 600, 28, 95]] },
  { key: 'PLB-01', ar: 'أعمال سباكة', en: 'Plumbing works', proc: true, items: [
    ['مواسير PPR مقاس 32', 'PPR pipe 32 mm', 'متر', 'm', 300, 6000, 9, 17],
    ['خزانات مياه 2000 لتر', 'Water tanks 2,000 L', 'قطعة', 'pcs', 2, 40, 1450, 2600],
    ['أطقم أدوات صحية', 'Sanitary ware sets', 'طقم', 'set', 10, 240, 950, 2400],
    ['سخانات مياه 80 لتر', 'Water heaters 80 L', 'قطعة', 'pcs', 10, 220, 520, 980]] },
  { key: 'HVA-01', ar: 'تكييف وتهوية', en: 'HVAC', proc: true, items: [
    ['وحدات تكييف سبليت 24 ألف', 'Split AC units 24k BTU', 'قطعة', 'pcs', 10, 300, 2300, 3600],
    ['مجاري هواء معزولة', 'Insulated ductwork', 'م²', 'm2', 100, 2500, 85, 160],
    ['مراوح شفط', 'Exhaust fans', 'قطعة', 'pcs', 10, 200, 180, 520]] },
  { key: 'FIN-01', ar: 'تشطيبات داخلية', en: 'Interior finishes', proc: true, items: [
    ['بلاط بورسلان 60×60', 'Porcelain tiles 60x60', 'م²', 'm2', 200, 6000, 38, 95],
    ['دهان داخلي', 'Interior paint', 'جالون', 'gal', 50, 1500, 65, 140],
    ['ألواح جبس بورد', 'Gypsum board', 'م²', 'm2', 150, 4000, 28, 55],
    ['أبواب خشبية داخلية', 'Interior timber doors', 'قطعة', 'pcs', 10, 300, 850, 2200]] },
  { key: 'FAC-01', ar: 'واجهات وألمنيوم', en: 'Facades and aluminium', proc: true, items: [
    ['نوافذ ألمنيوم', 'Aluminium windows', 'م²', 'm2', 40, 1500, 420, 780],
    ['زجاج مزدوج عاكس', 'Double-glazed reflective glass', 'م²', 'm2', 40, 1500, 260, 520],
    ['كلادينج ألمنيوم مركب', 'Aluminium composite cladding', 'م²', 'm2', 100, 3000, 180, 340]] },
  { key: 'INS-01', ar: 'عزل مائي وحراري', en: 'Waterproofing and insulation', proc: true, items: [
    ['لفائف عزل مائي', 'Bituminous membrane rolls', 'لفة', 'roll', 30, 900, 140, 260],
    ['ألواح عزل حراري', 'Thermal insulation boards', 'م²', 'm2', 200, 5000, 22, 48]] },
  { key: 'LND-01', ar: 'أعمال خارجية وتنسيق', en: 'External works and landscaping', proc: true, items: [
    ['بلاط انترلوك', 'Interlock paving', 'م²', 'm2', 200, 6000, 38, 70],
    ['أشجار ونخيل', 'Trees and palms', 'قطعة', 'pcs', 10, 250, 280, 1800],
    ['إنارة خارجية', 'External lighting', 'قطعة', 'pcs', 10, 200, 380, 1200]] },
  { key: 'ELV-01', ar: 'أنظمة التيار الخفيف', en: 'Low-current systems', proc: true, items: [
    ['كاميرات مراقبة', 'CCTV cameras', 'قطعة', 'pcs', 8, 200, 420, 1300],
    ['نظام انتركم للشقق', 'Apartment intercom system', 'طقم', 'set', 1, 30, 3500, 9800],
    ['كابلات شبكة Cat6', 'Cat6 network cable', 'متر', 'm', 300, 8000, 2.5, 5.5]] },
  { key: 'FIR-01', ar: 'أنظمة الحريق', en: 'Fire systems', proc: true, items: [
    ['رشاشات حريق', 'Fire sprinklers', 'قطعة', 'pcs', 50, 1500, 38, 85],
    ['مضخة حريق', 'Fire pump set', 'قطعة', 'pcs', 1, 4, 38000, 72000],
    ['كواشف دخان', 'Smoke detectors', 'قطعة', 'pcs', 30, 800, 75, 190]] },
  { key: 'LFT-01', ar: 'المصاعد', en: 'Elevators', proc: true, items: [
    ['مصعد ركاب 8 أشخاص', 'Passenger lift, 8 persons', 'وحدة', 'unit', 1, 6, 115000, 185000],
    ['تركيب وتشغيل المصاعد', 'Lift installation and commissioning', 'وحدة', 'unit', 1, 6, 14000, 26000]] },
  { key: 'SIT-01', ar: 'مصاريف الموقع', en: 'Site overheads', proc: true, items: [
    ['تأجير رافعة برجية', 'Tower crane hire', 'يوم', 'day', 10, 120, 1800, 3200],
    ['سياج موقع مؤقت', 'Temporary site hoarding', 'متر', 'm', 100, 1500, 45, 95],
    ['توريد مياه للموقع', 'Site water supply', 'نقلة', 'trip', 10, 200, 160, 320]] },
  { key: 'DES-01', ar: 'تصميم واستشارات', en: 'Design and consultancy', proc: false, items: [
    ['أعمال التصميم المعماري', 'Architectural design services', 'دفعة', 'stage', 1, 4, 45000, 180000],
    ['إشراف هندسي شهري', 'Monthly site supervision', 'شهر', 'month', 1, 12, 18000, 42000]] },
  { key: 'MKT-01', ar: 'تسويق المشروع', en: 'Project marketing', proc: false, items: [
    ['حملة إعلانية رقمية', 'Digital advertising campaign', 'شهر', 'month', 1, 6, 15000, 60000],
    ['تصوير ومحتوى المشروع', 'Project photography and content', 'دفعة', 'stage', 1, 3, 8000, 35000]] },
  { key: 'GOV-01', ar: 'رسوم ورخص حكومية', en: 'Government fees and permits', proc: false, items: [
    ['رسوم رخصة البناء', 'Building permit fees', 'دفعة', 'stage', 1, 2, 12000, 90000],
    ['رسوم إيصال الخدمات', 'Utility connection fees', 'دفعة', 'stage', 1, 3, 6000, 45000]] },
];

export const RETIRED = [
  { key: 'OLD-01', ar: 'أعمال عامة (القائمة القديمة)', en: 'General works (old list)', retire: 'استبدل بالبنود التفصيلية في القائمة الجديدة' },
  { key: 'OLD-02', ar: 'مصاريف متنوعة', en: 'Miscellaneous costs', retire: 'Too broad: costs are booked to a trade code' },
];

/** The full code of a cost code key in this run: DEV1-CIV-01. */
export function costCode(ctx, key) {
  return `${ctx.run.toUpperCase()}-${key}`;
}

/**
 * Session-only helpers, made by the connection's own role and dropped at commit or rollback:
 * <prefix>_as(name) continues as another existing "Review · ..." account (role stays
 * authenticated), and <prefix>_read(query) runs a read-only query so a part can find the rows it
 * seeded earlier (Procurement's and Finance's tables are not readable by the browser role).
 */
export function helperSql(prefix) {
  return `RESET ROLE;
CREATE OR REPLACE FUNCTION pg_temp.${prefix}_as(p_name text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $f$
DECLARE v_sub uuid; v_id uuid;
BEGIN
  IF p_name NOT LIKE 'Review · %' THEN RAISE EXCEPTION 'seed-test: only "Review · ..." accounts act in the seed (%)', p_name; END IF;
  SELECT u.auth_uid, u.id INTO v_sub, v_id FROM public.users u WHERE u.name_en = p_name AND u.is_active AND u.auth_uid IS NOT NULL;
  IF v_sub IS NULL THEN RAISE EXCEPTION 'seed-test: the acting account % is missing or inactive', p_name; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_sub, 'role', 'authenticated')::text, true);
  RETURN v_id;
END $f$;
CREATE OR REPLACE FUNCTION pg_temp.${prefix}_read(p_sql text) RETURNS SETOF jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $f$
BEGIN
  IF p_sql !~* '^\\s*(select|with)\\s' THEN RAISE EXCEPTION 'seed-test: the read helper takes a query'; END IF;
  RETURN QUERY EXECUTE format('SELECT to_jsonb(x) FROM (%s) x', p_sql);
END $f$;
SET LOCAL ROLE authenticated;`;
}

/**
 * Projects a seed may budget and buy for: this run's own projects (an earlier module's) first, then
 * the company's sample projects; review fixtures ("delete me", "TEST ONLY") are left alone.
 */
export function projectsSql(tag, limit) {
  const t = text(tag); const tNote = text(`${tag})`); const tMail = text(`${tag}@example.com`);
  return `SELECT r.id, coalesce(nullif(btrim(r.data->>'project_name'), ''), 'Project') AS name
  FROM public.records r JOIN public.models m ON m.id = r.model_id
 WHERE m.name = 'all_projects' AND (strpos(r.data::text, ${tNote}) > 0 OR coalesce(r.data->>'project_name', '') !~* '(delete me|test only|review)')
 ORDER BY (strpos(r.data::text, ${tNote}) > 0) DESC, r.created_at, r.id
 LIMIT ${Number(limit)}`;
}

/** Projects whose budget is this run's own (every version carries the marker), or that have none. */
export function freeProjectsSql(tag, limit) {
  const t = text(tag); const tNote = text(`${tag})`); const tMail = text(`${tag}@example.com`);
  return `SELECT y.id, y.name FROM (${projectsSql(tag, 1000)}) y
 WHERE NOT EXISTS (SELECT 1 FROM public.app_fin_budgets b JOIN public.app_fin_budget_versions v ON v.budget_id = b.id
                    WHERE b.project_id = y.id AND strpos(coalesce(v.note, ''), ${tNote}) = 0)
 LIMIT ${Number(limit)}`;
}

/** A SQL text[] literal of plain strings (no double quotes or backslashes in them). */
export function textArray(list) {
  if (list.some((s) => /["\\]/.test(s))) throw new Error('textArray takes plain strings.');
  return `${text(`{${list.map((s) => `"${s}"`).join(',')}}`)}::text[]`;
}

/** Splits [1..total] into ranges of at most `size`. */
export function ranges(total, size) {
  const out = [];
  for (let from = 1; from <= total; from += size) out.push([from, Math.min(total, from + size - 1)]);
  return out;
}

/** The cost code list, created by the system owner; the same request keys make Finance's run of it a no-op. */
export function costCodesSql(ctx, prefix) {
  const list = [...COST_CODES, ...RETIRED].map((c) => ({ code: costCode(ctx, c.key), ar: c.ar, en: c.en, retire: c.retire ?? null }));
  return `DO $seed_codes$
DECLARE v_tag text := pg_temp.seed_tag(); v_codes jsonb := ${json(list)}; c jsonb; r jsonb;
BEGIN
  PERFORM pg_temp.${prefix}_as(${text(ACTORS.owner)});
  FOR c IN SELECT * FROM jsonb_array_elements(v_codes) LOOP
    r := public.app_fin_cost_code_save(NULL, NULL, jsonb_build_object('code', c->>'code', 'name_ar', c->>'ar',
      'name_en', (c->>'en') || ' (test data ' || v_tag || ')'), v_tag || '-cc-' || (c->>'code'));
    IF c->>'retire' IS NOT NULL AND r->>'status' = 'active' THEN
      r := public.app_fin_cost_code_save((r->>'id')::uuid, (r->>'version')::integer, jsonb_build_object('status', 'retired', 'retire_reason', c->>'retire'), NULL);
    END IF;
  END LOOP;
END
$seed_codes$;`;
}

/**
 * The id sets of one run's rows in Procurement as WITH entries. While the run is in place:
 * p_req, p_pkg, p_quote, p_award, p_ord, p_var, p_rcpt, p_hand, p_ids. Found through the marker
 * even after remove (the kept rows): p_sup (suppliers), k_req/k_pkg (requests and packages that
 * quotes pin), k_hand (handoffs, through the suppliers their payloads name).
 */
export function procWith(tag) {
  const t = text(tag); const tNote = text(`${tag})`); const tMail = text(`${tag}@example.com`);
  const sup = `${tag}-sup-`;
  return `p_sup AS (SELECT id FROM public.app_parties WHERE left(coalesce(request_key, ''), ${sup.length}) = ${text(sup)} AND strpos(coalesce(email, ''), ${tMail}) > 0),
  p_req AS (SELECT id FROM public.app_proc_requests WHERE strpos(coalesce(notes, ''), ${tNote}) > 0),
  p_pkg AS (SELECT DISTINCT package_id AS id FROM public.app_proc_package_requests WHERE request_id IN (SELECT id FROM p_req)
    UNION SELECT package_id FROM public.app_proc_package_scopes WHERE strpos(coalesce(note, ''), ${tNote}) > 0),
  p_quote AS (SELECT id FROM public.app_proc_quotes WHERE package_id IN (SELECT id FROM p_pkg)),
  p_award AS (SELECT id FROM public.app_proc_awards WHERE package_id IN (SELECT id FROM p_pkg)),
  p_ord AS (SELECT id FROM public.app_proc_orders WHERE package_id IN (SELECT id FROM p_pkg)),
  p_var AS (SELECT id FROM public.app_proc_variations WHERE order_id IN (SELECT id FROM p_ord)),
  p_rcpt AS (SELECT id FROM public.app_proc_receipts WHERE order_id IN (SELECT id FROM p_ord)),
  p_hand AS (SELECT id FROM public.app_handoffs WHERE type IN ('proc_funding', 'proc_legal', 'proc_order_issued', 'proc_receipt')
    AND (source_id IN (SELECT id FROM p_ord) OR source_id IN (SELECT id FROM p_rcpt))),
  p_ids AS (SELECT id FROM p_req UNION ALL SELECT id FROM p_pkg UNION ALL SELECT id FROM p_quote UNION ALL SELECT id FROM p_award
    UNION ALL SELECT id FROM p_ord UNION ALL SELECT id FROM p_var UNION ALL SELECT id FROM p_rcpt),
  k_pkg AS (SELECT DISTINCT package_id AS id FROM public.app_proc_quotes WHERE package_id IN (SELECT id FROM p_pkg)),
  k_req AS (SELECT DISTINCT rl.request_id AS id FROM public.app_proc_request_lines rl JOIN public.app_proc_quote_lines ql ON ql.request_line_id = rl.id
    WHERE rl.request_id IN (SELECT id FROM p_req)),
  k_fund AS (SELECT id, payload->>'order_id' AS order_id FROM public.app_handoffs WHERE type IN ('proc_funding', 'proc_legal')
    AND payload->>'supplier_party_id' IN (SELECT id::text FROM p_sup)),
  k_hand AS (SELECT id FROM k_fund
    UNION SELECT h.id FROM public.app_handoffs h WHERE h.type IN ('proc_order_issued', 'proc_receipt') AND h.payload->>'order_id' IN (SELECT order_id FROM k_fund))`;
}

const REQUEST_NOTES = ['مطلوب قبل بدء أعمال الدور التالي', 'حسب المخططات المعتمدة', 'التوريد على دفعات حسب تقدم العمل',
  'يرجى التنسيق مع مهندس الموقع قبل التوريد', 'الكميات حسب جدول الكميات المعتمد', 'استبدال مواد تالفة في الموقع',
  'Deliver to the site store, gate 2', 'Quantities per the approved shop drawings'];
const BUILDINGS = [['مبنى A', 'Building A'], ['مبنى B', 'Building B'], ['البرج 1', 'Tower 1'], ['البرج 2', 'Tower 2'],
  ['الفلل - المرحلة 1', 'Villas phase 1'], ['الفلل - المرحلة 2', 'Villas phase 2'], ['المواقف', 'Car park'], ['المرافق العامة', 'Amenities']];
const SUSPEND_REASONS = ['تأخر متكرر في التوريد', 'ملاحظات جودة على آخر شحنة', 'انتهاء السجل التجاري وبانتظار التجديد'];

/** {code: {ar, en, i: [[ar, en, unit ar, unit en, qty low, qty high], ...]}} or, with names only, {code: [ar, en]}. */
export function catalog(ctx, { procOnly = false, namesOnly = false } = {}) {
  const cat = {};
  for (const c of COST_CODES.filter((x) => !procOnly || x.proc)) {
    cat[costCode(ctx, c.key)] = namesOnly ? [c.ar, c.en] : { ar: c.ar, en: c.en, i: c.items.map((it) => it.slice(0, 6)) };
  }
  return cat;
}

function priceMap() {
  const m = {};
  for (const c of COST_CODES) for (const [ar, en, , , , , pl, ph] of c.items) { m[ar] = [pl, ph]; m[en] = [pl, ph]; }
  return m;
}

const counts = (ctx) => {
  const suppliers = Math.min(199, ctx.n(150));
  const requests = ctx.n(300);
  // About 58% of requests end approved, and a package holds one to three of them.
  const packages = Math.max(1, Math.round((requests * 0.58) / 1.6));
  return { suppliers, requests, packages, projects: Math.min(8, ctx.n(8)), orders: Math.max(1, Math.round(packages * 0.55)) };
};

/** Finance set-up the orders need: the cost codes and an approved budget per project (two people). */
function budgetsPart(ctx) {
  return `${helperSql('procurement')}
${costCodesSql(ctx, 'procurement')}
DO $proc_budgets$
DECLARE
  v_tag text := pg_temp.seed_tag();
  v_proc text[] := ${textArray(COST_CODES.filter((c) => c.proc).map((c) => costCode(ctx, c.key)))};
  v_other text[] := ${textArray(COST_CODES.filter((c) => !c.proc).map((c) => costCode(ctx, c.key)))};
  p jsonb; d jsonb; v_lines jsonb;
BEGIN
  FOR p IN SELECT x FROM pg_temp.procurement_read($q$${freeProjectsSql(ctx.tag, counts(ctx).projects)}$q$) x LOOP
    IF EXISTS (SELECT 1 FROM pg_temp.procurement_read(format($q$SELECT 1 FROM public.app_fin_budgets WHERE project_id = %L AND approved_version_id IS NOT NULL$q$, p->>'id'))) THEN CONTINUE; END IF;
    SELECT jsonb_agg(jsonb_build_object('cost_code', c, 'vat_rate', '15', 'before_vat',
        to_char(CASE WHEN c = ANY (v_proc) THEN pg_temp.seed_amount(20000000, 60000000, 100000) ELSE pg_temp.seed_amount(1000000, 5000000, 50000) END, 'FM999999999990.00')))
      INTO v_lines FROM unnest(v_proc || v_other) c;
    PERFORM pg_temp.procurement_as(${text(ACTORS.owner)});
    d := public.app_fin_budget_draft_save((p->>'id')::uuid, NULL, NULL, v_lines, pg_temp.seed_note_ar('الميزانية المعتمدة للمشروع'), v_tag || '-bud-' || (p->>'id') || '-0');
    PERFORM pg_temp.procurement_as(${text(ACTORS.controller)});
    d := public.app_fin_budget_approve((d->>'id')::uuid, (d->>'version')::integer);
  END LOOP;
END
$proc_budgets$;`;
}

/**
 * PL/pgSQL that sets c to a party whose name no party on the shared list has yet, so suppliers,
 * payees, bills and agreements can be told apart: a fresh draw of `draw`, else the draw's branch in
 * v_city, else a branch numbered with i (unique in the run). Expects c, v_city and i in scope.
 * Commercial registration and VAT numbers stay empty (owner decision: no made-up government numbers).
 */
export function uniqueNameSql(prefix, draw) {
  return `    FOR v_try IN 0..11 LOOP
      c := ${draw};
      IF v_try >= 6 THEN
        c := c || jsonb_build_object('name_ar', (c->>'name_ar') || ' – فرع ' || (v_city->>'ar') || CASE WHEN v_try >= 9 THEN ' ' || i ELSE '' END,
          'name_en', (c->>'name_en') || ' – ' || (v_city->>'en') || ' branch' || CASE WHEN v_try >= 9 THEN ' ' || i ELSE '' END);
      END IF;
      EXIT WHEN NOT EXISTS (SELECT 1 FROM pg_temp.${prefix}_read(format($q$SELECT 1 FROM public.app_parties
        WHERE lower(name_en) = lower(%L) OR name_ar = %L$q$, c->>'name_en', c->>'name_ar')));
    END LOOP;`;
}

function suppliersPart(from, to) {
  return `${helperSql('procurement')}
DO $proc_suppliers$
DECLARE
  v_tag text := pg_temp.seed_tag();
  v_trades text[] := ${textArray(COST_CODES.filter((c) => c.proc).map((c) => c.ar))};
  v_reasons text[] := ${textArray(SUSPEND_REASONS)};
  i integer; c jsonb; who jsonb; r jsonb; v_city jsonb; v_person boolean; roll float8; v_status text; v_cats jsonb;
BEGIN
  PERFORM pg_temp.procurement_as(${text(ACTORS.buyer)});
  FOR i IN ${from}..${to} LOOP
    v_person := random() < 0.12;
    v_city := pg_temp.seed_pool('city');
${uniqueNameSql('procurement', 'CASE WHEN v_person THEN pg_temp.seed_person(3000 + i) ELSE pg_temp.seed_company(3000 + i) END')}
    SELECT coalesce(jsonb_agg(t), '[]'::jsonb) INTO v_cats FROM (SELECT t FROM unnest(v_trades) t ORDER BY random() LIMIT pg_temp.seed_int(1, 3)) s;
    r := public.app_party_save(NULL, NULL, jsonb_build_object('kind', CASE WHEN v_person THEN 'person' ELSE 'company' END,
      'name_ar', c->>'name_ar', 'name_en', c->>'name_en', 'email', c->>'email', 'phone', c->>'phone', 'city', v_city->>'ar',
      'address', 'حي ' || (pg_temp.seed_pool('district')->>'ar') || '، شارع ' || pg_temp.seed_int(1, 60),
      'notes', pg_temp.seed_note_ar('مورد ' || (v_cats->>0))), v_tag || '-sup-' || i);
    roll := random();
    v_status := CASE WHEN roll < 0.60 THEN 'approved' WHEN roll < 0.92 THEN 'provisional' ELSE 'suspended' END;
    who := pg_temp.seed_person(3200 + i);
    r := public.app_proc_supplier_trade_save((r->>'id')::uuid, (r->>'version')::integer, jsonb_build_object('status', v_status,
      'status_reason', CASE WHEN v_status = 'suspended' THEN pg_temp.seed_pick(v_reasons) END,
      'categories', v_cats, 'lead_time_days', pg_temp.seed_int(3, 60), 'payment_terms_days', pg_temp.seed_pick(ARRAY[0, 30, 45, 60, 90]),
      'contact_name', who->>'name_ar', 'contact_phone', who->>'phone',
      'notes', CASE WHEN random() < 0.4 THEN pg_temp.seed_pick(ARRAY['يورد من المستودع المركزي', 'أسعار ثابتة لمدة ربع سنة', 'Delivers within Riyadh only']) END));
    -- A few are archived on the shared list: they get no new quote, award or order.
    IF v_status <> 'suspended' AND random() < 0.05 THEN
      r := public.app_party_save((r->>'id')::uuid, (r->>'version')::integer, jsonb_build_object('status', 'archived'), NULL);
    END IF;
  END LOOP;
END
$proc_suppliers$;`;
}

function requestsPart(ctx, from, to) {
  return `${helperSql('procurement')}
DO $proc_requests$
DECLARE
  v_tag text := pg_temp.seed_tag();
  v_cat jsonb := ${json(catalog(ctx, { procOnly: true }))};
  v_bld jsonb := ${json(BUILDINGS)};
  v_notes text[] := ${textArray(REQUEST_NOTES)};
  v_codes text[];
  v_projects jsonb;
  i integer; k integer; v_en boolean; v_code text; v_items jsonb; v_lines jsonb; v_p jsonb; v_b jsonb; r jsonb; roll float8;
BEGIN
  v_codes := ARRAY(SELECT jsonb_object_keys(v_cat) ORDER BY 1);
  -- Projects with this run's approved budget first (Finance reserves against it), else sample projects.
  SELECT coalesce(jsonb_agg(x), '[]'::jsonb) INTO v_projects FROM pg_temp.procurement_read($q$SELECT y.id, y.name FROM (${freeProjectsSql(ctx.tag, 8)}) y
    WHERE EXISTS (SELECT 1 FROM public.app_fin_budgets b WHERE b.project_id = y.id AND b.approved_version_id IS NOT NULL)$q$) x;
  IF jsonb_array_length(v_projects) = 0 THEN
    SELECT coalesce(jsonb_agg(x), '[]'::jsonb) INTO v_projects FROM pg_temp.procurement_read($q$${projectsSql(ctx.tag, 8)}$q$) x;
  END IF;
  FOR i IN ${from}..${to} LOOP
    PERFORM pg_temp.procurement_as(CASE WHEN random() < 0.8 THEN ${text(ACTORS.requester)} ELSE ${text(ACTORS.owner)} END);
    v_en := random() < 0.3;
    v_code := v_codes[1 + floor(random() * cardinality(v_codes))::integer];
    v_items := v_cat->v_code->'i';
    k := pg_temp.seed_int(1, least(4, jsonb_array_length(v_items)));
    SELECT jsonb_agg(jsonb_build_object('description', CASE WHEN v_en THEN e->>1 ELSE e->>0 END,
        'qty', round((e->>4)::numeric + random() * ((e->>5)::numeric - (e->>4)::numeric))::text,
        'unit', CASE WHEN v_en THEN e->>3 ELSE e->>2 END))
      INTO v_lines FROM (SELECT e FROM jsonb_array_elements(v_items) e ORDER BY random() LIMIT k) s;
    v_p := CASE WHEN jsonb_array_length(v_projects) > 0 THEN v_projects->(floor(random() * jsonb_array_length(v_projects))::integer) END;
    v_b := v_bld->(floor(random() * jsonb_array_length(v_bld))::integer);
    r := public.app_proc_request_action('save', jsonb_build_object(
      'title', left(CASE WHEN v_en THEN (v_cat->v_code->>'en') || ' — ' || (v_b->>1) ELSE (v_cat->v_code->>'ar') || ' — ' || (v_b->>0) END, 160),
      'project_id', v_p->>'id', 'building', CASE WHEN v_en THEN v_b->>1 ELSE v_b->>0 END,
      'unit_label', CASE WHEN random() < 0.25 THEN 'الدور ' || pg_temp.seed_int(1, 12) END,
      'cost_code', v_code, 'need_by', pg_temp.seed_day(pg_temp.seed_int(-45, 90))::text,
      'notes', pg_temp.seed_note_ar(pg_temp.seed_pick(v_notes)), 'lines', v_lines, 'request_key', v_tag || '-pr-' || i));
    roll := random();
    IF roll < 0.10 THEN CONTINUE; END IF;                                   -- draft
    IF roll < 0.14 THEN                                                     -- cancelled while a draft
      r := public.app_proc_request_action('cancel', jsonb_build_object('id', r->>'id', 'reason', 'أدرج في طلب آخر'));
      CONTINUE;
    END IF;
    r := public.app_proc_request_action('submit', jsonb_build_object('id', r->>'id', 'version', (r->>'version')::integer));
    IF roll < 0.28 THEN CONTINUE; END IF;                                   -- waiting for approval
    IF roll < 0.31 THEN                                                     -- withdrawn by its requester
      r := public.app_proc_request_action('cancel', jsonb_build_object('id', r->>'id', 'reason', 'تغيرت الحاجة بعد مراجعة المخططات'));
      CONTINUE;
    END IF;
    PERFORM pg_temp.procurement_as(${text(ACTORS.approver)});
    IF roll < 0.40 THEN                                                     -- rejected
      r := public.app_proc_request_action('reject', jsonb_build_object('id', r->>'id', 'version', (r->>'version')::integer,
        'note', pg_temp.seed_pick(ARRAY['الكميات أعلى من جدول الكميات المعتمد', 'يغطيه عقد المقاول الرئيسي', 'Duplicate of an approved request'])));
      CONTINUE;
    END IF;
    r := public.app_proc_request_action('approve', jsonb_build_object('id', r->>'id', 'version', (r->>'version')::integer,
      'note', CASE WHEN random() < 0.3 THEN 'معتمد حسب الميزانية' END));
    IF roll < 0.42 THEN                                                     -- approved, then cancelled before packaging
      PERFORM pg_temp.procurement_as(${text(ACTORS.buyer)});
      r := public.app_proc_request_action('cancel', jsonb_build_object('id', r->>'id', 'reason', 'تم توفيرها من مخزون مشروع آخر'));
    END IF;
  END LOOP;
END
$proc_requests$;`;
}

function packagesPart(ctx, cap) {
  const t = text(ctx.tag); const tNote = text(`${ctx.tag})`); const tMail = text(`${ctx.tag}@example.com`);
  const sup = `${ctx.tag}-sup-`;
  return `${helperSql('procurement')}
DO $proc_packages$
DECLARE
  v_tag text := pg_temp.seed_tag();
  v_buyer text := ${text(ACTORS.buyer)};
  v_approver text := ${text(ACTORS.approver)};
  v_cat jsonb := ${json(catalog(ctx, { namesOnly: true }))};
  v_prices jsonb := ${json(priceMap())};
  v_today date := (now() AT TIME ZONE 'Asia/Riyadh')::date;
  v_sups uuid[];
  g jsonb; k jsonb; o jsonb; v_cands jsonb; v_pick jsonb;
  v_pkg uuid; v_sup uuid; v_quote uuid; v_order uuid; v_award uuid;
  v_lines jsonb; v_ql jsonb; v_base jsonb; v_factor numeric; v_incl boolean; v_skip integer; v_recv date;
  v_nq integer; v_j integer; v_single integer; roll float8; v_trade jsonb; v_title text; v_en boolean;
BEGIN
  v_sups := ARRAY(SELECT (x->>'id')::uuid FROM pg_temp.procurement_read($q$SELECT p.id FROM public.app_parties p
    WHERE left(coalesce(p.request_key, ''), ${sup.length}) = ${text(sup)} AND strpos(coalesce(p.notes, ''), ${tNote}) > 0
      AND p.status = 'active' AND coalesce(p.trade->>'status', 'provisional') <> 'suspended' ORDER BY p.created_at, p.id$q$) x);
  IF cardinality(v_sups) = 0 THEN
    v_sups := ARRAY(SELECT (x->>'id')::uuid FROM pg_temp.procurement_read($q$SELECT p.id FROM public.app_parties p
      WHERE p.status = 'active' AND coalesce(p.trade->>'status', 'provisional') <> 'suspended' ORDER BY p.created_at, p.id LIMIT 20$q$) x);
  END IF;
  IF cardinality(v_sups) = 0 THEN RAISE NOTICE 'seed-test procurement: no supplier to quote'; RETURN; END IF;

  -- Approved requests of this run never packaged yet; one to three of one project and cost code per package.
  FOR g IN SELECT x FROM pg_temp.procurement_read($q$
      WITH free AS (
        SELECT r.id, r.project_id, r.cost_code, r.number FROM public.app_proc_requests r
         WHERE strpos(coalesce(r.notes, ''), ${tNote}) > 0 AND r.status = 'approved' AND r.cost_code IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM public.app_proc_package_requests pr WHERE pr.request_id = r.id)),
      numbered AS (SELECT f.*, row_number() OVER (PARTITION BY f.project_id, f.cost_code ORDER BY f.number) AS rn FROM free f)
      SELECT n.project_id, n.cost_code, max(coalesce(p.data->>'project_name', '')) AS project_name, jsonb_agg(n.id ORDER BY n.number) AS ids
        FROM numbered n LEFT JOIN public.records p ON p.id = n.project_id
       GROUP BY n.project_id, n.cost_code, (n.rn - 1) / (1 + abs(hashtext(n.cost_code || coalesce(n.project_id::text, ''))::bigint) % 3)
       ORDER BY min(n.number)$q$) x LIMIT ${cap}
  LOOP
    PERFORM pg_temp.procurement_as(v_buyer);
    v_trade := v_cat->(g->>'cost_code');
    v_en := random() < 0.3;
    v_title := left(CASE WHEN v_en THEN coalesce(v_trade->>1, 'Supplies') || ' — ' || coalesce(nullif(g->>'project_name', ''), 'project')
                         ELSE 'عروض ' || coalesce(v_trade->>0, 'توريدات') || ' — ' || coalesce(nullif(g->>'project_name', ''), 'المشروع') END, 160);
    k := public.app_proc_package_action('save', jsonb_build_object('title', v_title, 'request_ids', g->'ids',
      'scope_note', pg_temp.seed_note_ar('النطاق حسب الطلبات المرفقة والمواصفات المعتمدة'), 'request_key', v_tag || '-pk-' || (g->'ids'->>0)));
    v_pkg := (k->>'id')::uuid;
    v_lines := k->'comparison'->'lines';
    SELECT jsonb_object_agg(s.l->>'request_line_id', round(s.lo + random()::numeric * (s.hi - s.lo), 2)) INTO v_base
      FROM (SELECT l, coalesce((v_prices->(l->>'description')->>0)::numeric, 100) AS lo, coalesce((v_prices->(l->>'description')->>1)::numeric, 500) AS hi
              FROM jsonb_array_elements(v_lines) l) s;

    -- Supplier quotes: none yet, one (single source) or a competition of up to four.
    roll := random();
    v_nq := CASE WHEN roll < 0.06 THEN 0 WHEN roll < 0.22 THEN 1 WHEN roll < 0.56 THEN 2 WHEN roll < 0.86 THEN 3 ELSE 4 END;
    v_j := 0;
    FOREACH v_sup IN ARRAY ARRAY(SELECT s FROM unnest(v_sups) s ORDER BY random() LIMIT v_nq) LOOP
      v_j := v_j + 1;
      v_factor := 0.85 + random() * 0.35;
      v_incl := random() < 0.15;
      v_skip := CASE WHEN jsonb_array_length(v_lines) > 1 AND random() < 0.10 THEN 1 + floor(random() * jsonb_array_length(v_lines))::integer ELSE 0 END;
      v_recv := least(pg_temp.seed_day(-pg_temp.seed_int(2, 150)), v_today);
      SELECT jsonb_agg(jsonb_build_object('request_line_id', t.l->>'request_line_id', 'unit_price', CASE WHEN t.ord = v_skip THEN NULL
          ELSE to_char(round((v_base->>(t.l->>'request_line_id'))::numeric * v_factor * (0.96 + random()::numeric * 0.08)
            * CASE WHEN v_incl THEN 1.15 ELSE 1 END, 2), 'FM999999990.00') END))
        INTO v_ql FROM jsonb_array_elements(v_lines) WITH ORDINALITY AS t(l, ord);
      k := public.app_proc_package_action('quote_save', jsonb_build_object('package_id', v_pkg, 'supplier_party_id', v_sup,
        'vat_basis', CASE WHEN v_incl THEN 'inclusive' ELSE 'exclusive' END, 'vat_rate', '15', 'received_on', v_recv::text,
        'valid_until', (v_recv + pg_temp.seed_int(30, 90))::text, 'lead_time_days', pg_temp.seed_int(3, 75),
        'reference', 'Q-' || pg_temp.seed_int(10000, 99999),
        'exclusions', CASE WHEN random() < 0.3 THEN pg_temp.seed_pick(ARRAY['لا يشمل النقل إلى الموقع', 'لا يشمل التركيب', 'Excludes crane hire on site']) END,
        'lines', v_ql, 'request_key', v_tag || '-q-' || v_pkg || '-' || v_j));
      v_quote := (SELECT (x->>'id')::uuid FROM pg_temp.procurement_read(format($q$SELECT id FROM public.app_proc_quotes
        WHERE package_id = %L AND supplier_party_id = %L AND status = 'current'$q$, v_pkg, v_sup)) x);
      -- The comparison's own corrections, each with a reason; a few are taken back.
      IF random() < 0.15 THEN
        k := public.app_proc_package_action('adjust', jsonb_build_object('quote_id', v_quote,
          'amount', (CASE WHEN random() < 0.6 THEN pg_temp.seed_amount(500, 6000, 50) ELSE -pg_temp.seed_amount(300, 4000, 50) END)::text,
          'reason', pg_temp.seed_pick(ARRAY['أجور نقل غير مشمولة في العرض', 'خصم كمية حسب مراسلة المورد', 'Delivery to site priced separately'])));
        IF random() < 0.2 THEN
          k := public.app_proc_package_action('adjust', jsonb_build_object('adjustment_id',
            (SELECT x->>'id' FROM pg_temp.procurement_read(format($q$SELECT id FROM public.app_proc_quote_adjustments WHERE quote_id = %L
               AND withdrawn_at IS NULL ORDER BY added_at DESC LIMIT 1$q$, v_quote)) x), 'reason', 'المورد أكد أن النقل مشمول'));
        END IF;
      END IF;
      -- A revised price is a new version of the supplier's quote.
      IF random() < 0.12 THEN
        SELECT jsonb_agg(jsonb_build_object('request_line_id', e->>'request_line_id',
            'unit_price', CASE WHEN e->>'unit_price' IS NULL THEN NULL ELSE to_char(round((e->>'unit_price')::numeric * 0.95, 2), 'FM999999990.00') END))
          INTO v_ql FROM jsonb_array_elements(v_ql) e;
        k := public.app_proc_package_action('quote_save', jsonb_build_object('package_id', v_pkg, 'supplier_party_id', v_sup,
          'replaces_quote_id', v_quote, 'vat_basis', CASE WHEN v_incl THEN 'inclusive' ELSE 'exclusive' END, 'vat_rate', '15',
          'received_on', least(v_recv + pg_temp.seed_int(1, 10), v_today)::text, 'valid_until', (v_recv + 60)::text,
          'lead_time_days', pg_temp.seed_int(3, 60), 'reference', 'Q-' || pg_temp.seed_int(10000, 99999) || '-R1',
          'lines', v_ql, 'request_key', v_tag || '-q-' || v_pkg || '-' || v_j || '-r'));
      END IF;
    END LOOP;

    -- One supplier withdraws its quote.
    IF v_nq >= 3 AND random() < 0.10 THEN
      k := public.app_proc_package_action('quote_withdraw', jsonb_build_object('quote_id',
        (SELECT x->>'id' FROM pg_temp.procurement_read(format($q$SELECT id FROM public.app_proc_quotes WHERE package_id = %L AND status = 'current'
          ORDER BY recorded_at DESC LIMIT 1$q$, v_pkg)) x), 'reason', 'المورد اعتذر عن التوريد في الموعد المطلوب'));
    END IF;
    -- A changed scope is a new scope version; one supplier quotes again on it.
    IF v_nq >= 2 AND random() < 0.07 THEN
      k := public.app_proc_package_action('save', jsonb_build_object('id', v_pkg, 'version', (k->>'version')::integer,
        'scope_note', pg_temp.seed_note_ar('تعديل النطاق: إضافة التوريد والتركيب في الموقع'), 'reason', 'إضافة التركيب إلى النطاق'));
      v_sup := v_sups[1 + floor(random() * cardinality(v_sups))::integer];
      SELECT jsonb_agg(jsonb_build_object('request_line_id', l->>'request_line_id',
          'unit_price', to_char(round((v_base->>(l->>'request_line_id'))::numeric * (1.02 + random()::numeric * 0.12), 2), 'FM999999990.00')))
        INTO v_ql FROM jsonb_array_elements(v_lines) l;
      k := public.app_proc_package_action('quote_save', jsonb_build_object('package_id', v_pkg, 'supplier_party_id', v_sup,
        'vat_basis', 'exclusive', 'vat_rate', '15', 'received_on', least(pg_temp.seed_day(-pg_temp.seed_int(1, 20)), v_today)::text,
        'lead_time_days', pg_temp.seed_int(7, 45), 'reference', 'Q-' || pg_temp.seed_int(10000, 99999) || '-S2',
        'lines', v_ql, 'request_key', v_tag || '-q-' || v_pkg || '-s2'));
    END IF;
    -- Cancelled before any award: its requests go back to waiting for a package.
    IF random() < 0.07 THEN
      k := public.app_proc_package_action('cancel', jsonb_build_object('id', v_pkg, 'version', (k->>'version')::integer,
        'reason', pg_temp.seed_pick(ARRAY['سيعاد الطرح مع طلبات المرحلة القادمة', 'Requirement moved to the main contractor'])));
      CONTINUE;
    END IF;

    -- The buyer recommends the lowest complete quote on the current scope (sometimes another, with a reason).
    k := public.app_proc_package(v_pkg);
    SELECT jsonb_agg(e ORDER BY (e->>'compared_before_vat')::numeric) INTO v_cands FROM jsonb_array_elements(k->'comparison'->'quotes') e
     WHERE (e->>'on_current_scope')::boolean AND (e->>'missing_lines')::integer = 0;
    IF v_cands IS NULL OR random() < 0.12 THEN CONTINUE; END IF;            -- still comparing
    SELECT count(*) INTO v_single FROM jsonb_array_elements(k->'comparison'->'quotes') e WHERE (e->>'on_current_scope')::boolean;
    v_pick := CASE WHEN jsonb_array_length(v_cands) > 1 AND random() < 0.15 THEN v_cands->1 ELSE v_cands->0 END;
    k := public.app_proc_package_action('recommend', jsonb_build_object('package_id', v_pkg, 'quote_id', v_pick->>'quote_id',
      'reason', CASE WHEN (v_pick->>'lowest')::boolean THEN 'أقل عرض مكتمل على النطاق الحالي' ELSE 'مدة توريد أقصر وسجل أداء أفضل رغم فرق السعر' END,
      'single_source_reason', CASE WHEN v_single = 1 THEN 'المورد الوحيد المعتمد القادر على التوريد هذا الشهر' END));
    v_award := (k->'award'->>'id')::uuid;
    PERFORM pg_temp.procurement_as(v_approver);
    roll := random();
    IF roll < 0.10 THEN CONTINUE; END IF;                                   -- waiting for the approver
    IF roll < 0.18 THEN
      k := public.app_proc_package_action('award_decide', jsonb_build_object('award_id', v_award, 'approve', false,
        'note', pg_temp.seed_pick(ARRAY['يرجى طلب عرض ثالث للمقارنة', 'السعر أعلى من الميزانية المعتمدة للبند'])));
      CONTINUE;
    END IF;
    k := public.app_proc_package_action('award_decide', jsonb_build_object('award_id', v_award, 'approve', true));
    PERFORM pg_temp.procurement_as(v_buyer);
    IF random() < 0.04 THEN
      k := public.app_proc_package_action('award_withdraw', jsonb_build_object('award_id', v_award, 'reason', 'المورد طلب تعديل شروط الدفع'));
      CONTINUE;
    END IF;
    IF random() < 0.08 THEN CONTINUE; END IF;                               -- awarded, order not drafted yet

    o := public.app_proc_order_action('draft', jsonb_build_object('package_id', v_pkg, 'request_key', v_tag || '-po-' || v_pkg));
    v_order := (o->>'id')::uuid;
    IF random() < 0.7 THEN
      o := public.app_proc_order_action('update', jsonb_build_object('order_id', v_order, 'version', (o->>'version')::integer,
        'deliver_by', pg_temp.seed_day(pg_temp.seed_int(7, 120))::text,
        'delivery_note', pg_temp.seed_pick(ARRAY['التسليم في مستودع الموقع خلال ساعات الدوام', 'التوريد على ثلاث دفعات', 'Deliver to gate 2, call the site engineer first'])));
    END IF;
    roll := random();
    IF roll < 0.05 THEN
      -- The awarded supplier revises its price after the order was drafted: the award is void and the
      -- draft waits on a current award; half are recommended and approved again, which rebases the draft.
      SELECT jsonb_agg(jsonb_build_object('request_line_id', l->>'request_line_id',
          'unit_price', to_char(round((v_base->>(l->>'request_line_id'))::numeric * 1.04, 2), 'FM999999990.00'))) INTO v_ql FROM jsonb_array_elements(v_lines) l;
      k := public.app_proc_package_action('quote_save', jsonb_build_object('package_id', v_pkg, 'supplier_party_id', v_pick->'supplier'->>'id',
        'replaces_quote_id', v_pick->>'quote_id', 'vat_basis', 'exclusive', 'vat_rate', '15', 'received_on', v_today::text,
        'lead_time_days', pg_temp.seed_int(5, 40), 'reference', 'Q-' || pg_temp.seed_int(10000, 99999) || '-R2',
        'lines', v_ql, 'request_key', v_tag || '-q-' || v_pkg || '-late'));
      IF random() < 0.5 THEN
        v_quote := (SELECT (x->>'id')::uuid FROM pg_temp.procurement_read(format($q$SELECT id FROM public.app_proc_quotes
          WHERE package_id = %L AND supplier_party_id = %L AND status = 'current'$q$, v_pkg, v_pick->'supplier'->>'id')) x);
        k := public.app_proc_package_action('recommend', jsonb_build_object('package_id', v_pkg, 'quote_id', v_quote,
          'reason', 'العرض المعدل ما زال الأنسب', 'single_source_reason', CASE WHEN v_single = 1 THEN 'المورد الوحيد المعتمد لهذا البند' END));
        PERFORM pg_temp.procurement_as(v_approver);
        k := public.app_proc_package_action('award_decide', jsonb_build_object('award_id', k->'award'->>'id', 'approve', true));
        PERFORM pg_temp.procurement_as(v_buyer);
        o := public.app_proc_order_action('draft', jsonb_build_object('package_id', v_pkg));
      END IF;
    ELSIF roll < 0.10 THEN
      o := public.app_proc_order_action('cancel', jsonb_build_object('order_id', v_order, 'version', (o->>'version')::integer,
        'reason', pg_temp.seed_pick(ARRAY['تم دمج البند في أمر شراء آخر', 'Supplier could not hold the price'])));
    ELSIF roll < 0.16 THEN
      o := public.app_proc_order_action('revise', jsonb_build_object('order_id', v_order, 'version', (o->>'version')::integer,
        'reason', 'تحديث بيانات التسليم قبل الإرسال'));
    END IF;
  END LOOP;
END
$proc_packages$;`;
}

/** This run's orders (through its packages), as SQL for the read helper. */
function ordersOf(tag) {
  const t = text(tag); const tNote = text(`${tag})`); const tMail = text(`${tag}@example.com`);
  return `public.app_proc_orders o WHERE o.package_id IN (SELECT pr.package_id FROM public.app_proc_package_requests pr
    JOIN public.app_proc_requests r ON r.id = pr.request_id WHERE strpos(coalesce(r.notes, ''), ${tNote}) > 0)`;
}

const handoffOf = (type) => `(SELECT (x->>'id')::uuid FROM pg_temp.procurement_read(format($q$SELECT id FROM public.app_handoffs
      WHERE type = '${type}' AND source_id = %L AND source_version = %s$q$, v_order, (o->>'version')::integer)) x)`;

/** Drafts go to Finance and Legal; Finance reserves or holds, Legal clears or asks for changes; cleared and reserved orders are issued and committed. */
function ordersPart(ctx, cap) {
  return `${helperSql('procurement')}
DO $proc_orders$
DECLARE
  v_tag text := pg_temp.seed_tag();
  v_owner text := ${text(ACTORS.owner)}; v_buyer text := ${text(ACTORS.buyer)}; v_controller text := ${text(ACTORS.controller)};
  v_terms uuid := ${fileSql('terms', 'pg_temp.procurement_read')};
  v_issued uuid := ${fileSql('issued', 'pg_temp.procurement_read')};
  v_sha text; g jsonb; o jsonb; a jsonb; v_order uuid; v_hf uuid; v_hl uuid; v_ag uuid; v_reserved boolean; roll float8; v_dec text;
BEGIN
  IF v_terms IS NULL OR v_issued IS NULL THEN RAISE NOTICE 'seed-test procurement: a sample PDF is missing, orders stay drafts'; RETURN; END IF;
  -- Legal records the terms paper's fingerprint: the file's own, else one made from its id.
  v_sha := lower(coalesce((SELECT x->>'checksum_sha256' FROM pg_temp.procurement_read(format($q$SELECT checksum_sha256 FROM public.files WHERE id = %L$q$, v_terms)) x), ''));
  IF v_sha !~ '^[0-9a-f]{64}$' THEN v_sha := encode(sha256(convert_to(v_terms::text, 'UTF8')), 'hex'); END IF;
  FOR g IN SELECT x FROM pg_temp.procurement_read($q$SELECT o.id FROM ${ordersOf(ctx.tag)} AND o.status = 'draft'
      AND EXISTS (SELECT 1 FROM public.app_proc_awards a WHERE a.id = o.award_id AND a.status = 'approved')
      AND NOT EXISTS (SELECT 1 FROM public.app_handoffs h WHERE h.type = 'proc_funding' AND h.source_id = o.id) ORDER BY o.number$q$) x LIMIT ${cap}
  LOOP
    v_order := (g->>'id')::uuid;
    IF random() < 0.10 THEN CONTINUE; END IF;                              -- a draft: funding and Legal not asked yet
    -- The order's terms paper and the signed copy are existing sample files, linked to the order.
    PERFORM pg_temp.procurement_as(v_owner);
    o := public.app_proc_order(v_order);
    o := public.app_proc_order_action('update', jsonb_build_object('order_id', v_order, 'version', (o->>'version')::integer,
      'terms_mode', 'custom', 'terms_file_id', v_terms));
    PERFORM public.app_proc_file_action('attach', jsonb_build_object('entity', 'order', 'entity_id', v_order, 'file_id', v_issued, 'kind', 'document'));
    PERFORM pg_temp.procurement_as(v_buyer);
    o := public.app_proc_order_action('send', jsonb_build_object('order_id', v_order, 'version', (o->>'version')::integer));
    roll := random();
    IF roll < 0.05 THEN
      o := public.app_proc_order_action('cancel', jsonb_build_object('order_id', v_order, 'version', (o->>'version')::integer,
        'reason', 'ألغي بعد الإرسال: تغير المورد المعتمد'));
      CONTINUE;
    ELSIF roll < 0.10 THEN
      o := public.app_proc_order_action('revise', jsonb_build_object('order_id', v_order, 'version', (o->>'version')::integer,
        'reason', 'تعديل موعد التسليم بطلب من الموقع'));
      IF random() < 0.5 THEN o := public.app_proc_order_action('send', jsonb_build_object('order_id', v_order, 'version', (o->>'version')::integer)); END IF;
      CONTINUE;
    ELSIF roll < 0.16 THEN CONTINUE;                                        -- awaiting Finance and Legal
    END IF;
    -- Finance: the controller reserves against the approved budget, or holds with a reason.
    v_hf := ${handoffOf('proc_funding')};
    PERFORM pg_temp.procurement_as(v_controller);
    v_reserved := false;
    IF random() < 0.15 THEN
      PERFORM public.app_fin_funding_decide(v_hf, 'hold', pg_temp.seed_pick(ARRAY['بانتظار تأكيد الكميات من مهندس الموقع', 'Waiting for the revised cost plan']), NULL);
    ELSE
      BEGIN
        PERFORM public.app_fin_funding_decide(v_hf, 'reserve', NULL, NULL);
        v_reserved := true;
      EXCEPTION WHEN SQLSTATE 'WS422' THEN
        PERFORM public.app_fin_funding_decide(v_hf, 'hold', 'المبلغ يتجاوز المتاح في الميزانية المعتمدة لهذا البند', NULL);
      END;
    END IF;
    -- Legal: taken on, the terms paper reviewed as the agreement's version, then decided.
    IF random() < 0.10 THEN CONTINUE; END IF;                              -- awaiting Legal
    PERFORM pg_temp.procurement_as(v_owner);
    v_hl := ${handoffOf('proc_legal')};
    a := public.app_legal_intake(v_hl);
    v_ag := (a->>'agreement_id')::uuid;
    a := public.app_legal_version_add(v_ag, (SELECT (x->>'version')::integer FROM pg_temp.procurement_read(format($q$SELECT version FROM public.app_legal_agreements WHERE id = %L$q$, v_ag)) x),
      jsonb_build_object('file_id', v_terms, 'sha256', v_sha, 'note', 'شروط أمر الشراء كما أرسلتها المشتريات'));
    roll := random();
    v_dec := CASE WHEN roll < 0.08 THEN 'changes_required' WHEN roll < 0.28 THEN 'cleared_with_conditions' ELSE 'cleared' END;
    a := public.app_legal_clear(v_ag, (a->>'version')::integer, a->>'pack_sha256', v_dec,
      CASE WHEN v_dec = 'cleared_with_conditions' THEN 'يلتزم المورد بضمان لمدة سنة على المواد الموردة' END,
      CASE WHEN v_dec = 'changes_required' THEN 'يرجى إضافة بند غرامة التأخير في التوريد' END);
    IF v_dec = 'changes_required' OR NOT v_reserved OR random() < 0.08 THEN CONTINUE; END IF;  -- blocked, or ready for its file
    -- Issued with the signed copy, then committed by Finance (a few wait for Finance).
    PERFORM pg_temp.procurement_as(v_buyer);
    o := public.app_proc_order_action('issue', jsonb_build_object('order_id', v_order, 'version', (o->>'version')::integer, 'file_id', v_issued,
      'request_key', v_tag || '-iss-' || v_order));
    IF random() < 0.88 THEN
      PERFORM pg_temp.procurement_as(v_controller);
      PERFORM public.app_fin_commit((o->'issued_handoff'->>'id')::uuid);
    END IF;
  END LOOP;
END
$proc_orders$;`;
}

/** Deliveries against issued orders (with an existing sample image as the delivery note) and priced changes. */
function deliveriesPart(ctx, cap) {
  return `${helperSql('procurement')}
DO $proc_deliveries$
DECLARE
  v_tag text := pg_temp.seed_tag();
  v_owner text := ${text(ACTORS.owner)}; v_buyer text := ${text(ACTORS.buyer)}; v_approver text := ${text(ACTORS.approver)}; v_controller text := ${text(ACTORS.controller)};
  v_note uuid := ${fileSql('delivery', 'pg_temp.procurement_read')};
  v_today date := (now() AT TIME ZONE 'Asia/Riyadh')::date;
  g jsonb; o jsonb; r jsonb; rl jsonb; v_lines jsonb; v_order uuid; v_frac numeric; roll float8; v_day integer; v_hf uuid; v_var uuid;
BEGIN
  IF v_note IS NULL THEN RAISE NOTICE 'seed-test procurement: the sample delivery note is missing, nothing is received'; RETURN; END IF;
  FOR g IN SELECT x FROM pg_temp.procurement_read($q$SELECT o.id FROM ${ordersOf(ctx.tag)} AND o.status = 'issued' AND o.version = o.issued_version
      AND NOT EXISTS (SELECT 1 FROM public.app_proc_receipts r WHERE r.order_id = o.id) ORDER BY o.number$q$) x LIMIT ${cap}
  LOOP
    v_order := (g->>'id')::uuid;
    SELECT jsonb_agg(x) INTO v_lines FROM pg_temp.procurement_read(format($q$SELECT id, issued_qty FROM public.app_proc_order_lines
      WHERE order_id = %L AND issued_qty > 0 ORDER BY line_no$q$, v_order)) x;
    roll := random();
    IF roll >= 0.12 THEN                                                    -- the rest wait for their first delivery
      PERFORM pg_temp.procurement_as(v_owner);                              -- the receiving inspector's role
      v_frac := CASE WHEN roll < 0.55 THEN 1 WHEN roll < 0.62 THEN 1.1 ELSE round(0.3 + random()::numeric * 0.5, 2) END;
      v_day := pg_temp.seed_int(8, 60);
      r := public.app_proc_receipt_action('save', jsonb_build_object('order_id', v_order, 'delivered_on', least(pg_temp.seed_day(-v_day), v_today)::text,
        'delivery_ref', 'DN-' || pg_temp.seed_int(10000, 99999), 'note', pg_temp.seed_note_ar('استلام في مستودع الموقع'), 'request_key', v_tag || '-gr-' || v_order,
        'lines', (SELECT jsonb_agg(jsonb_build_object('order_line_id', s.id, 'delivered', s.d::text, 'rejected', s.rj::text,
            'reason', CASE WHEN s.rj > 0 THEN 'تلف في التغليف عند الاستلام' END))
          FROM (SELECT l->>'id' AS id, greatest(1, round((l->>'issued_qty')::numeric * v_frac)) AS d, CASE WHEN random() < 0.1 THEN 1 ELSE 0 END AS rj
                  FROM jsonb_array_elements(v_lines) l) s)));
      PERFORM public.app_proc_file_action('attach', jsonb_build_object('entity', 'receipt', 'entity_id', r->>'id', 'file_id', v_note, 'kind', 'delivery'));
      roll := random();
      IF roll < 0.06 THEN NULL;                                             -- recorded, not final yet
      ELSIF roll < 0.10 THEN
        r := public.app_proc_receipt_action('discard', jsonb_build_object('id', r->>'id'));
      ELSE
        r := public.app_proc_receipt_action('finalise', jsonb_build_object('id', r->>'id', 'version', (r->>'version')::integer));
        IF random() < 0.10 THEN
          -- A holder of receiving.correct corrects it with a reason: one accepted unit rejected after all.
          SELECT x INTO rl FROM pg_temp.procurement_read(format($q$SELECT order_line_id, accepted, held, rejected FROM public.app_proc_receipt_lines
            WHERE receipt_id = %L AND accepted >= 2 ORDER BY order_line_id LIMIT 1$q$, r->>'id')) x;
          IF rl IS NOT NULL THEN
            r := public.app_proc_receipt_action('correct', jsonb_build_object('id', r->>'id', 'version', (r->>'version')::integer,
              'reason', 'اكتشاف عيب تصنيع بعد الاستلام', 'lines', jsonb_build_array(jsonb_build_object('order_line_id', rl->>'order_line_id',
                'accepted', ((rl->>'accepted')::numeric - 1)::text, 'held', rl->>'held', 'rejected', ((rl->>'rejected')::numeric + 1)::text,
                'reason', 'عيب تصنيع'))));
          END IF;
        END IF;
        -- The rest of a part delivery arrives later.
        SELECT jsonb_agg(jsonb_build_object('order_line_id', l->>'id', 'delivered', ((l->>'issued_qty')::numeric - greatest(1, round((l->>'issued_qty')::numeric * v_frac)))::text))
          INTO rl FROM jsonb_array_elements(v_lines) l WHERE (l->>'issued_qty')::numeric > greatest(1, round((l->>'issued_qty')::numeric * v_frac));
        IF v_frac < 1 AND rl IS NOT NULL AND random() < 0.5 THEN
          r := public.app_proc_receipt_action('save', jsonb_build_object('order_id', v_order, 'delivered_on', least(pg_temp.seed_day(-pg_temp.seed_int(0, v_day - 1)), v_today)::text,
            'delivery_ref', 'DN-' || pg_temp.seed_int(10000, 99999), 'note', pg_temp.seed_note_ar('الدفعة الثانية'), 'request_key', v_tag || '-gr2-' || v_order,
            'lines', rl));
          PERFORM public.app_proc_file_action('attach', jsonb_build_object('entity', 'receipt', 'entity_id', r->>'id', 'file_id', v_note, 'kind', 'delivery'));
          r := public.app_proc_receipt_action('finalise', jsonb_build_object('id', r->>'id', 'version', (r->>'version')::integer));
        END IF;
      END IF;
    END IF;
    -- A priced change: proposed by the buyer, decided by the approver; an approved one goes to Finance again.
    IF random() < 0.25 THEN
      PERFORM pg_temp.procurement_as(v_buyer);
      o := public.app_proc_order(v_order);
      o := public.app_proc_order_action('variation_propose', jsonb_build_object('order_id', v_order, 'version', (o->>'version')::integer,
        'reason', pg_temp.seed_pick(ARRAY['زيادة الكميات حسب المخططات المعدلة', 'Extra quantity for the second phase']), 'request_key', v_tag || '-var-' || v_order,
        'changes', CASE WHEN random() < 0.7
          THEN jsonb_build_array(jsonb_build_object('order_line_id', v_lines->0->>'id', 'qty', ceil((v_lines->0->>'issued_qty')::numeric * 1.1 + 1)::text))
          ELSE jsonb_build_array(jsonb_build_object('new', jsonb_build_object('description', 'أعمال إضافية في الموقع', 'qty', '1', 'unit', 'دفعة',
            'unit_price', to_char(pg_temp.seed_amount(2000, 40000, 100), 'FM999999990.00')))) END));
      v_var := (o->'variations'->0->>'id')::uuid;
      PERFORM pg_temp.procurement_as(v_approver);
      roll := random();
      IF roll < 0.20 THEN CONTINUE; END IF;                                 -- waiting for the approver
      IF roll < 0.45 THEN
        o := public.app_proc_order_action('variation_decide', jsonb_build_object('variation_id', v_var, 'decision', 'reject', 'note', 'التغيير غير مبرر في هذه المرحلة'));
        CONTINUE;
      END IF;
      o := public.app_proc_order_action('variation_decide', jsonb_build_object('variation_id', v_var, 'decision', 'approve'));
      IF random() < 0.3 THEN CONTINUE; END IF;                              -- the new version waits to be sent
      PERFORM pg_temp.procurement_as(v_buyer);
      o := public.app_proc_order_action('send', jsonb_build_object('order_id', v_order, 'version', (o->>'version')::integer));
      IF random() < 0.3 THEN CONTINUE; END IF;
      v_hf := ${handoffOf('proc_funding')};
      PERFORM pg_temp.procurement_as(v_controller);
      BEGIN
        PERFORM public.app_fin_funding_decide(v_hf, 'reserve', NULL, NULL);
      EXCEPTION WHEN SQLSTATE 'WS422' THEN
        PERFORM public.app_fin_funding_decide(v_hf, 'hold', 'المبلغ يتجاوز المتاح في الميزانية المعتمدة لهذا البند', NULL);
      END;
    END IF;
  END LOOP;
END
$proc_deliveries$;`;
}

function summary(ctx) {
  const by = (table, set) => `(SELECT coalesce(jsonb_object_agg(status, n), '{}'::jsonb) FROM (SELECT status, count(*) AS n FROM public.${table} WHERE id IN (SELECT id FROM ${set}) GROUP BY status) x)`;
  return `WITH ${procWith(ctx.tag)}
SELECT jsonb_build_object('suppliers', (SELECT count(*) FROM p_sup), 'requests', ${by('app_proc_requests', 'p_req')}, 'packages', ${by('app_proc_packages', 'p_pkg')},
  'quotes', ${by('app_proc_quotes', 'p_quote')}, 'awards', ${by('app_proc_awards', 'p_award')}, 'orders', ${by('app_proc_orders', 'p_ord')},
  'receipts', ${by('app_proc_receipts', 'p_rcpt')}, 'variations', ${by('app_proc_variations', 'p_var')},
  'handoffs', (SELECT coalesce(jsonb_object_agg(type || ':' || coalesce(outcome, status), n), '{}'::jsonb)
    FROM (SELECT type, outcome, status, count(*) AS n FROM public.app_handoffs WHERE id IN (SELECT id FROM p_hand) GROUP BY 1, 2, 3) x))`;
}

/** Every row of the run in Procurement; kept_ keys are the rows the app never lets anyone delete, found through the marker. */
export function procCount(tag) {
  const n = (sql) => `(SELECT count(*) FROM ${sql})`;
  return `WITH ${procWith(tag)}
SELECT jsonb_build_object(
  'requests_unquoted', ${n('p_req WHERE id NOT IN (SELECT id FROM k_req)')},
  'packages_unquoted', ${n('p_pkg WHERE id NOT IN (SELECT id FROM k_pkg)')},
  'quote_adjustments', ${n('public.app_proc_quote_adjustments WHERE quote_id IN (SELECT id FROM p_quote)')},
  'awards', ${n('p_award')}, 'orders', ${n('p_ord')},
  'order_lines', ${n('public.app_proc_order_lines WHERE order_id IN (SELECT id FROM p_ord)')},
  'order_versions', ${n('public.app_proc_order_versions WHERE order_id IN (SELECT id FROM p_ord)')},
  'variations', ${n('p_var')}, 'receipts', ${n('p_rcpt')},
  'receipt_lines', ${n('public.app_proc_receipt_lines WHERE receipt_id IN (SELECT id FROM p_rcpt)')},
  'proc_files', ${n('public.app_proc_files WHERE entity_id IN (SELECT id FROM p_ids)')},
  'handoff_files', ${n('public.app_handoff_files WHERE handoff_id IN (SELECT id FROM k_hand)')},
  'finance_reservations', ${n('public.app_fin_reservations WHERE handoff_id IN (SELECT id FROM k_hand)')},
  'finance_commitments', ${n('public.app_fin_commitments WHERE handoff_id IN (SELECT id FROM k_hand)')},
  'finance_budget_versions', ${n(`public.app_fin_budget_versions WHERE strpos(coalesce(note, ''), ${text(`${tag})`)}) > 0`)},
  'finance_cost_codes', ${n(`public.app_fin_cost_codes WHERE strpos(coalesce(name_en, ''), ${text(`${tag})`)}) > 0`)},
  'kept_suppliers', ${n('p_sup')},
  'kept_supplier_log', ${n('public.app_party_log WHERE party_id IN (SELECT id FROM p_sup)')},
  'kept_requests', ${n('k_req')},
  'kept_packages', ${n('k_pkg')},
  'kept_quotes', ${n('public.app_proc_quotes WHERE package_id IN (SELECT id FROM k_pkg)')},
  'kept_quote_lines', ${n('public.app_proc_quote_lines WHERE quote_id IN (SELECT q.id FROM public.app_proc_quotes q WHERE q.package_id IN (SELECT id FROM k_pkg))')},
  'kept_handoffs', ${n('k_hand')},
  'kept_handoff_events', ${n('public.app_handoff_events WHERE handoff_id IN (SELECT id FROM k_hand)')},
  'kept_legal_agreements', ${n('public.app_legal_agreements WHERE handoff_id IN (SELECT id FROM k_hand)')},
  'kept_legal_versions', ${n('public.app_legal_versions WHERE agreement_id IN (SELECT a.id FROM public.app_legal_agreements a WHERE a.handoff_id IN (SELECT id FROM k_hand))')},
  'kept_legal_clearances', ${n('public.app_legal_clearances WHERE agreement_id IN (SELECT a.id FROM public.app_legal_agreements a WHERE a.handoff_id IN (SELECT id FROM k_hand))')},
  'kept_proc_log', ${n('public.app_proc_log WHERE entity_id IN (SELECT id FROM p_ids)')})`;
}

/**
 * Takes the run out of Procurement without disabling a trigger: everything the app lets go, children
 * first. Kept by design: suppliers and their log, quotes with the packages, requests and lines they
 * pin, handoffs and their events, Legal's review of them, and the history logs. Finance rows on this
 * run's handoffs go too unless a bill still uses them (Finance's remove takes the bills first).
 */
export function procRemove(tag) {
  const t = text(tag); const tNote = text(`${tag})`); const tMail = text(`${tag}@example.com`);
  const tables = ['req', 'pkg', 'kpkg', 'kreq', 'quote', 'award', 'ord', 'var', 'rcpt', 'hand', 'ids', 'bud'];
  return `DROP TABLE IF EXISTS ${tables.map((x) => `pg_temp.procurement_rm_${x}`).join(', ')};
CREATE TEMP TABLE procurement_rm_req ON COMMIT DROP AS SELECT id FROM public.app_proc_requests WHERE strpos(coalesce(notes, ''), ${tNote}) > 0;
CREATE TEMP TABLE procurement_rm_pkg ON COMMIT DROP AS SELECT package_id AS id FROM public.app_proc_package_requests WHERE request_id IN (SELECT id FROM procurement_rm_req)
  UNION SELECT package_id FROM public.app_proc_package_scopes WHERE strpos(coalesce(note, ''), ${tNote}) > 0;
CREATE TEMP TABLE procurement_rm_quote ON COMMIT DROP AS SELECT id FROM public.app_proc_quotes WHERE package_id IN (SELECT id FROM procurement_rm_pkg);
CREATE TEMP TABLE procurement_rm_kpkg ON COMMIT DROP AS SELECT DISTINCT package_id AS id FROM public.app_proc_quotes WHERE id IN (SELECT id FROM procurement_rm_quote);
CREATE TEMP TABLE procurement_rm_kreq ON COMMIT DROP AS SELECT DISTINCT rl.request_id AS id FROM public.app_proc_request_lines rl
  JOIN public.app_proc_quote_lines ql ON ql.request_line_id = rl.id WHERE ql.quote_id IN (SELECT id FROM procurement_rm_quote);
CREATE TEMP TABLE procurement_rm_award ON COMMIT DROP AS SELECT id FROM public.app_proc_awards WHERE package_id IN (SELECT id FROM procurement_rm_pkg);
CREATE TEMP TABLE procurement_rm_ord ON COMMIT DROP AS SELECT id FROM public.app_proc_orders WHERE package_id IN (SELECT id FROM procurement_rm_pkg);
CREATE TEMP TABLE procurement_rm_var ON COMMIT DROP AS SELECT id FROM public.app_proc_variations WHERE order_id IN (SELECT id FROM procurement_rm_ord);
CREATE TEMP TABLE procurement_rm_rcpt ON COMMIT DROP AS SELECT id FROM public.app_proc_receipts WHERE order_id IN (SELECT id FROM procurement_rm_ord);
CREATE TEMP TABLE procurement_rm_hand ON COMMIT DROP AS SELECT id FROM public.app_handoffs WHERE type IN ('proc_funding', 'proc_legal', 'proc_order_issued', 'proc_receipt')
  AND (source_id IN (SELECT id FROM procurement_rm_ord) OR source_id IN (SELECT id FROM procurement_rm_rcpt));
CREATE TEMP TABLE procurement_rm_ids ON COMMIT DROP AS SELECT id FROM procurement_rm_req UNION SELECT id FROM procurement_rm_pkg UNION SELECT id FROM procurement_rm_quote
  UNION SELECT id FROM procurement_rm_award UNION SELECT id FROM procurement_rm_ord UNION SELECT id FROM procurement_rm_var UNION SELECT id FROM procurement_rm_rcpt;
DELETE FROM public.app_fin_commitments c WHERE c.handoff_id IN (SELECT id FROM procurement_rm_hand)
  AND NOT EXISTS (SELECT 1 FROM public.app_fin_bills b WHERE b.commitment_id = c.id);
DELETE FROM public.app_fin_reservations r WHERE r.handoff_id IN (SELECT id FROM procurement_rm_hand)
  AND NOT EXISTS (SELECT 1 FROM public.app_fin_commitments c WHERE c.reservation_id = r.id);
DELETE FROM public.app_handoff_files WHERE handoff_id IN (SELECT id FROM procurement_rm_hand);
DELETE FROM public.app_proc_files WHERE entity_id IN (SELECT id FROM procurement_rm_ids);
DELETE FROM public.app_proc_receipt_lines WHERE receipt_id IN (SELECT id FROM procurement_rm_rcpt);
DELETE FROM public.app_proc_receipt_versions WHERE receipt_id IN (SELECT id FROM procurement_rm_rcpt);
DELETE FROM public.app_proc_receipts WHERE id IN (SELECT id FROM procurement_rm_rcpt);
DELETE FROM public.app_proc_variations WHERE id IN (SELECT id FROM procurement_rm_var);
DELETE FROM public.app_proc_order_lines WHERE order_id IN (SELECT id FROM procurement_rm_ord);
DELETE FROM public.app_proc_order_versions WHERE order_id IN (SELECT id FROM procurement_rm_ord);
DELETE FROM public.app_proc_orders WHERE id IN (SELECT id FROM procurement_rm_ord);
DELETE FROM public.app_proc_awards WHERE id IN (SELECT id FROM procurement_rm_award);
DELETE FROM public.app_proc_quote_adjustments WHERE quote_id IN (SELECT id FROM procurement_rm_quote);
DELETE FROM public.app_proc_package_scopes WHERE package_id IN (SELECT id FROM procurement_rm_pkg) AND package_id NOT IN (SELECT id FROM procurement_rm_kpkg);
DELETE FROM public.app_proc_package_requests WHERE package_id IN (SELECT id FROM procurement_rm_pkg) AND package_id NOT IN (SELECT id FROM procurement_rm_kpkg);
DELETE FROM public.app_proc_packages WHERE id IN (SELECT id FROM procurement_rm_pkg) AND id NOT IN (SELECT id FROM procurement_rm_kpkg);
DELETE FROM public.app_proc_request_lines WHERE request_id IN (SELECT id FROM procurement_rm_req) AND request_id NOT IN (SELECT id FROM procurement_rm_kreq)
  AND NOT EXISTS (SELECT 1 FROM public.app_proc_package_requests pr WHERE pr.request_id = app_proc_request_lines.request_id);
DELETE FROM public.app_proc_requests r WHERE r.id IN (SELECT id FROM procurement_rm_req) AND r.id NOT IN (SELECT id FROM procurement_rm_kreq)
  AND NOT EXISTS (SELECT 1 FROM public.app_proc_package_requests pr WHERE pr.request_id = r.id)
  AND NOT EXISTS (SELECT 1 FROM public.app_proc_request_lines l WHERE l.request_id = r.id);
${financeSetupRemove(tag, 'procurement')}`;
}

/**
 * Removes this run's budgets and cost codes once nothing uses them: a version the marker names is
 * deleted (its lines go with it) unless it is the approved version of a budget that also holds other
 * people's versions; a budget goes once it has no version left; a cost code once nothing refers to it.
 */
export function financeSetupRemove(tag, prefix) {
  const t = text(tag); const tNote = text(`${tag})`); const tMail = text(`${tag}@example.com`);
  return `CREATE TEMP TABLE IF NOT EXISTS ${prefix}_rm_bud ON COMMIT DROP AS SELECT DISTINCT budget_id AS id FROM public.app_fin_budget_versions WHERE strpos(coalesce(note, ''), ${tNote}) > 0;
DELETE FROM public.app_fin_budget_versions v WHERE strpos(coalesce(v.note, ''), ${tNote}) > 0
  AND NOT EXISTS (SELECT 1 FROM public.app_fin_budgets b WHERE b.approved_version_id = v.id
    AND EXISTS (SELECT 1 FROM public.app_fin_budget_versions o WHERE o.budget_id = b.id AND strpos(coalesce(o.note, ''), ${tNote}) = 0));
DELETE FROM public.app_fin_budgets b WHERE b.id IN (SELECT id FROM ${prefix}_rm_bud) AND NOT EXISTS (SELECT 1 FROM public.app_fin_budget_versions v WHERE v.budget_id = b.id);
DELETE FROM public.app_fin_cost_codes c WHERE strpos(coalesce(c.name_en, ''), ${tNote}) > 0
  AND NOT EXISTS (SELECT 1 FROM public.app_fin_budget_lines l WHERE l.cost_code_id = c.id) AND NOT EXISTS (SELECT 1 FROM public.app_fin_reservations r WHERE r.cost_code_id = c.id)
  AND NOT EXISTS (SELECT 1 FROM public.app_fin_commitments x WHERE x.cost_code_id = c.id) AND NOT EXISTS (SELECT 1 FROM public.app_fin_bills b WHERE b.cost_code_id = c.id);`;
}

export default {
  name: 'procurement',
  workspace: 'procurement',
  order: 60,
  phoneBase: 3000,
  plan: (ctx) => {
    const c = counts(ctx);
    return `approved budgets for up to ${c.projects} projects (two people), ${c.suppliers} suppliers, ${c.requests} requests (every status), about ${c.packages} packages with 0-4 quotes, `
      + 'awards (recommended, approved, rejected, withdrawn, void), orders (draft, cancelled, revised, sent, held or reserved by Finance, cleared or sent back by Legal, issued, committed), '
      + 'deliveries (draft, final, discarded, corrected, partial, over-delivered) and priced changes; kept after remove: suppliers, quotes, handoffs, Legal reviews, history';
  },
  parts: (ctx) => {
    const c = counts(ctx);
    const sum = summary(ctx);
    const out = [{ label: 'cost codes and approved budgets', body: budgetsPart(ctx), summary: sum }];
    for (const [from, to] of ranges(c.suppliers, 80)) out.push({ label: `suppliers ${from}-${to}`, body: suppliersPart(from, to), summary: sum });
    for (const [from, to] of ranges(c.requests, 100)) out.push({ label: `requests ${from}-${to}`, body: requestsPart(ctx, from, to), summary: sum });
    const packageParts = Math.max(1, Math.ceil(c.packages / 45));
    for (let i = 0; i < packageParts; i += 1) {
      out.push({ label: `packages, quotes, awards, drafts ${i + 1}/${packageParts}`, body: packagesPart(ctx, i === packageParts - 1 ? 100000 : 45), summary: sum });
    }
    const orderParts = Math.max(1, Math.ceil(c.orders / 35));
    for (let i = 0; i < orderParts; i += 1) {
      out.push({ label: `orders to Finance and Legal ${i + 1}/${orderParts}`, body: ordersPart(ctx, i === orderParts - 1 ? 100000 : 35), summary: sum });
    }
    out.push({ label: 'deliveries and priced changes', body: deliveriesPart(ctx, 100000), summary: sum });
    return out;
  },
  remove: (ctx) => procRemove(ctx.tag),
  count: (ctx) => procCount(ctx.tag),
};

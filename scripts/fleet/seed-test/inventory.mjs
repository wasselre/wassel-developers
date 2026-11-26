import { json, text, switchActor } from './sql.mjs';
import { PROJECT_WORDS } from './fake.mjs';

/**
 * Projects & Inventory («المشاريع والمخزون», workspace kind `inventory`).
 *
 * What the workspace's pages read and how the browser writes it:
 *   - projects: record model `all_projects` through `record_save` (the project form). A project's
 *     unit counts, price and area ranges and payment-plan summary are filled by the app's own
 *     triggers (inventory_rollup_trigger, tg_records_fill_project_rollups) from its units.
 *   - buildings and project payment plans: `app_project_building_save` and
 *     `app_project_payment_plans_save` (the project page's two panels).
 *   - units: record model `units` through `record_save`; a new unit always starts «متاحة».
 *   - management holds («موقوفة»): `app_inventory_action('block' | 'unblock')` with a reason, as
 *     the inventory manager; this writes the unit's `app_inventory_events` history.
 *   - partner inventory: `app_partner_inventory_save`.
 * Auto IDs («رقم المشروع», «كود الوحدة») are taken one per record from `record_assign_auto_id`,
 * the function the browser calls before every new record's save. It advances the shared counter in
 * `auto_id_counters`, so later saves in the browser continue after the seeded codes. `remove` does
 * not wind the counter back: after it, numbering continues after the removed codes, leaving a gap.
 *
 * Not seeded here: price offers and reservations (Sales models; an issued offer freezes an
 * inventory document and a confirmed reservation or sale needs uploaded files, so «تحت العرض»,
 * «حجز مؤكد» and «مباعة» cannot be reached without files), project type plans (an uploaded
 * drawing), developers (their trigger creates marketing organisations), our_projects and
 * project_details (website publication), unit_updates (old update-source settings, not on the
 * workspace's page), the discount limit (a setting) and the reader (AI).
 *
 * Markers: a project's `source_notes`, a unit's `notes` and a partner row's `source_note` end in
 * `(… <tag>)`, and a partner's supplier code starts with `<tag>.`; buildings, payment plans and
 * unit history are found through their project or unit.
 */

const NAME = 'inventory';
const PHONE_BASE = 4200;
const HOLD_ACTOR = 'Review · Inventory manager';
const UNITS_PER_PART = 100;
const PARTNER_PER_PART = 100;
const PROJECTS_PER_PART = 60;

const CITIES = [['Riyadh', 62], ['Jeddah', 14], ['Dammam', 8], ['Al Khobar', 8], ['Makkah', 8]];
const PRICE_PER_M2 = { Riyadh: [5600, 9400], Jeddah: [5000, 8600], Dammam: [4000, 6400], 'Al Khobar': [4400, 7000], Makkah: [6200, 10800] };
const LETTERS = 'ABCDEFGH';

/** Unit types are the units model's own option values; project unit_types are the projects model's. */
const KINDS = {
  apartments: {
    weight: 42, per: [9, 16], unitTypes: ['apartment', 'penthouse', 'duplex'], mix: [['شقة', 84], ['بنتهاوس', 8], ['دبلكس', 8]],
    desc: 'مشروع سكني يضم شققاً عائلية بمساحات متنوعة ومواقف في القبو وخدمات مشتركة للسكان',
  },
  villas: {
    weight: 18, per: [5, 10], unitTypes: ['villa'], mix: [['فيلا', 100]],
    desc: 'مجمع فلل مستقلة بحدائق خاصة وتصاميم عصرية تناسب العائلات',
  },
  townhouses: {
    weight: 12, per: [6, 12], unitTypes: ['townhouse'], mix: [['تاون هاوس', 100]],
    desc: 'تاون هاوس متلاصقة بمداخل مستقلة وأفنية خاصة',
  },
  floors: {
    weight: 16, per: [4, 9], unitTypes: ['floor'], mix: [['دور', 100]],
    desc: 'أدوار سكنية مستقلة بمداخل خاصة في عمائر من ثلاثة أدوار',
  },
  mixed: {
    weight: 12, per: [10, 16], unitTypes: ['apartment', 'townhouse', 'villa'], mix: [['شقة', 60], ['تاون هاوس', 25], ['فيلا', 15]],
    desc: 'مشروع متعدد المنتجات يجمع الشقق والتاون هاوس والفلل حول ممشى ومساحات خضراء',
  },
};

/** Construction stage: its progress range and handover (days from the anchor). */
const STAGES = {
  ready: { progress: [100, 100], handover: [-420, -30] },
  finishing: { progress: [72, 94], handover: [30, 200] },
  facade_installation: { progress: [58, 72], handover: [120, 360] },
  structure: { progress: [28, 56], handover: [240, 600] },
  foundations: { progress: [10, 26], handover: [360, 800] },
  excavation: { progress: [2, 9], handover: [500, 1000] },
};
const STATUS_STAGES = {
  available: [['ready', 60], ['finishing', 40]],
  under_construction: [['facade_installation', 35], ['structure', 45], ['foundations', 20]],
  available_on_map: [['foundations', 45], ['excavation', 55]],
};

/** Plan shares add up to 100, as app_project_payment_plans_save requires. */
const PLANS = {
  cash: { plan: 'الدفعة الواحدة', down: 100, before_handover: 0, on_handover: 0, after_handover: 0, schedule: 'سداد كامل القيمة عند توقيع العقد' },
  build: { plan: 'خطة البناء', down: 10, before_handover: 60, on_handover: 30, after_handover: 0, schedule: 'دفعات ربع سنوية حسب مراحل الإنشاء' },
  handover: { plan: 'مقدم وتسليم', down: 20, before_handover: 0, on_handover: 80, after_handover: 0, schedule: '20% عند الحجز والباقي عند الاستلام' },
  after: { plan: 'تقسيط بعد التسليم', down: 10, before_handover: 30, on_handover: 20, after_handover: 40, schedule: 'أقساط شهرية لمدة 24 شهراً بعد التسليم' },
  mortgage: { plan: 'التمويل العقاري', down: 10, before_handover: 0, on_handover: 90, after_handover: 0, schedule: 'الدفعة الأولى 10% والباقي عبر جهة التمويل' },
};

const AMENITIES = ['prayer_room', 'mosque', 'swimming_pool', 'sports_club', 'lounge', 'mini_market', 'garden', 'green_spaces',
  'basement_parking', 'children_play_area', 'padel_court', 'football_pitch', 'jacuzzi'];
const SALES_NOTES = ['الطلب مرتفع على وحدات الزاوية.', 'العملاء يسألون عن موعد التسليم.', 'يفضل عرض خطة التمويل العقاري أولاً.',
  'متاح زيارة الموقع بموعد مسبق.', 'الوحدات الأرضية تُباع أسرع.', 'يوجد اهتمام من مستثمرين بالوحدات الصغيرة.'];
const UNIT_NOTES = ['إطلالة مفتوحة على الحديقة.', 'قريبة من المصاعد.', 'واجهة رئيسية على الشارع.', 'تشطيب فاخر وجاهزة للسكن.',
  'مناسبة للعائلات الكبيرة.', 'مدخل مستقل.', 'تم تحديث المخطط من المطور.', 'وحدة زاوية بإضاءة طبيعية.'];
const HOLD_REASONS = ['محجوزة لمالك الأرض حسب الاتفاقية.', 'قيد الصيانة بعد فحص التسليم.', 'بانتظار تعديل المخطط من المطور.',
  'مخصصة كوحدة عرض نموذجية.', 'موقوفة لمراجعة السعر مع الإدارة.'];
const RELEASE_REASONS = ['انتهت أعمال الصيانة وأعيدت للبيع.', 'اعتمد المخطط المعدل.', 'انتهى استخدامها كوحدة عرض.'];
const PARTNER_AVAILABILITY = [['available', 50], ['reserved', 22], ['sold', 22], ['unknown', 6]];

function pgArray(list) {
  return `ARRAY[${list.map(text).join(', ')}]`;
}

// ── This run's rows, by marker (plain SQL: remove, count and summaries run without the helpers) ──

function marker(tag) {
  return text(`% ${tag})%`);
}
function projectIds(tag) {
  return `SELECT r.id FROM public.records r JOIN public.models m ON m.id = r.model_id
    WHERE m.name = 'all_projects' AND r.data->>'source_notes' LIKE ${marker(tag)}`;
}
function unitIds(tag) {
  return `SELECT r.id FROM public.records r JOIN public.models m ON m.id = r.model_id
    WHERE m.name = 'units' AND r.data->>'notes' LIKE ${marker(tag)}`;
}
function partnerWhere(tag) {
  return `a.supplier_key LIKE ${text(`${tag}.%`)} AND a.source_note LIKE ${marker(tag)}`;
}

// ── The run's design, decided in JS from its own seeded random source ──

/** Same run, anchor and volume give the same design, however often it is asked for. */
function design(ctx) {
  const r = ctx.fake.rng(`${ctx.run}:${NAME}:design`);
  const nProjects = ctx.n(32);
  const nUnits = ctx.n(280);
  const nPartner = ctx.n(150);
  const words = r.some(PROJECT_WORDS, PROJECT_WORDS.length, PROJECT_WORDS.length);
  const kindKeys = Object.keys(KINDS);
  const upcoming = nProjects >= 10 ? 2 : 0;
  const projects = [];
  for (let i = 1; i <= nProjects; i += 1) {
    const [wordAr, wordEn] = words[(i - 1) % words.length];
    const repeat = Math.floor((i - 1) / words.length);
    const city = r.weighted(CITIES);
    const kind = i === 1 ? 'apartments' : i === 2 ? 'villas' : r.weighted(kindKeys.map((k) => [k, KINDS[k].weight]));
    const status = i > nProjects - upcoming ? 'upcoming'
      : r.weighted([['available', 55], ['under_construction', 28], ['available_on_map', 17]]);
    // An upcoming project has no construction stage or progress yet and hands over later.
    const stage = status === 'upcoming' ? null : r.weighted(STATUS_STAGES[status]);
    const handover = stage ? r.int(...STAGES[stage].handover) : r.int(800, 1200);
    const [lo, hi] = PRICE_PER_M2[city];
    const planKeys = stage === 'ready' ? r.some(['cash', 'handover', 'mortgage'], 1, 3) : r.some(['build', 'after', 'mortgage', 'handover'], 1, 3);
    projects.push({
      i,
      word_ar: wordAr,
      suffix: repeat ? ` ${repeat + 1}` : '',
      code: `${wordEn.replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase()}${repeat ? repeat + 1 : ''}`,
      city,
      kind,
      unit_types: KINDS[kind].unitTypes,
      mix: KINDS[kind].mix,
      desc: KINDS[kind].desc,
      status,
      stage,
      // An upcoming project has not started; every other one started in the past.
      progress: stage ? r.int(...STAGES[stage].progress) : null,
      handover,
      start: stage ? Math.min(handover - r.int(540, 900), -r.int(15, 120)) : r.int(60, 240),
      ppm: Math.round(r.int(lo, hi) / 50) * 50,
      priority: r.weighted([['high', 25], ['normal', 55], ['low', 20]]),
      exclusive: r.weighted([['exclusive', 40], ['shared', 35], ['open_market', 25]]),
      amenities: r.some(AMENITIES, 2, 6),
      sales_note: r.pick(SALES_NOTES),
      checked: -r.int(1, 60),
      per_floor: r.int(2, 4),
      plans: planKeys.map((k) => PLANS[k]),
      weight: status === 'upcoming' ? 0 : r.int(...KINDS[kind].per),
      units: 0,
    });
  }
  // Units: the volume spread across projects by size; "upcoming" projects have none yet.
  const total = projects.reduce((sum, p) => sum + p.weight, 0);
  for (const p of projects) p.units = p.weight ? Math.max(2, Math.round((nUnits * p.weight) / total)) : 0;
  let diff = nUnits - projects.reduce((sum, p) => sum + p.units, 0);
  for (let step = 0; diff !== 0 && step < 100000; step += 1) {
    const p = projects[step % projects.length];
    if (!p.weight) continue;
    if (diff > 0) { p.units += 1; diff -= 1; } else if (p.units > 2) { p.units -= 1; diff += 1; }
  }
  // Buildings and phases, from each project's size.
  for (const p of projects) {
    const n = Math.max(p.units, KINDS[p.kind].per[0]);
    const buildings = [];
    if (p.kind === 'floors') {
      const count = Math.min(6, Math.max(1, Math.ceil(n / 3)));
      for (let b = 0; b < count; b += 1) buildings.push({ name: `عمارة ${b + 1}`, code: `B${b + 1}`, floors: 3 });
    } else if (p.kind === 'villas' || p.kind === 'townhouses') {
      const count = n > 8 ? 2 : 1;
      for (let b = 0; b < count; b += 1) buildings.push({ name: `المجموعة ${b + 1}`, code: `G${b + 1}`, floors: 2 });
    } else {
      const count = Math.min(4, Math.max(1, Math.ceil(n / r.int(6, 10))));
      for (let b = 0; b < count; b += 1) buildings.push({ name: `مبنى ${LETTERS[b]}`, code: LETTERS[b], floors: r.int(4, 9) });
    }
    const firstPhase = Math.ceil(buildings.length / 2);
    buildings.forEach((b, index) => {
      b.phase = index < firstPhase ? 'المرحلة الأولى' : 'المرحلة الثانية';
      b.handover = p.handover + (index < firstPhase ? 0 : r.int(60, 180));
    });
    p.buildings = buildings;
  }
  // Units parts: whole projects, about UNITS_PER_PART units each.
  const unitParts = [];
  for (const p of projects.filter((x) => x.units > 0)) {
    const last = unitParts[unitParts.length - 1];
    if (!last || last.units + p.units > UNITS_PER_PART) unitParts.push({ units: p.units, projects: [p.i] });
    else { last.units += p.units; last.projects.push(p.i); }
  }
  // Partner inventory: other marketers' weekly availability sheets, 12 units per partner project.
  const suppliers = [];
  const nSuppliers = Math.max(2, Math.min(6, Math.round(nPartner / 25)));
  const names = new Set();
  for (let k = 1; suppliers.length < nSuppliers && k < 500; k += 1) {
    const c = ctx.fake.company(r, PHONE_BASE + k, ctx.tag);
    if (names.has(c.name_ar)) continue;
    names.add(c.name_ar);
    suppliers.push({ key: `${ctx.tag}.${suppliers.length + 1}`, name: c.name_ar });
  }
  const partner = [];
  for (let n = 0; n < nPartner; n += 1) {
    const s = n % suppliers.length;
    const local = Math.floor(n / suppliers.length);
    const block = Math.floor(local / 12);
    const [, wordEn] = PROJECT_WORDS[(s * 3 + block) % PROJECT_WORDS.length];
    const availability = r.weighted(PARTNER_AVAILABILITY);
    partner.push({
      supplier: suppliers[s].name,
      key: suppliers[s].key,
      project: `${wordEn.toUpperCase().slice(0, 3)}-${s + 1}${block + 1}`,
      unit: `${LETTERS[local % 4]}-${101 + (local % 12)}`,
      availability,
      price: availability === 'unknown' ? null : Math.round(r.int(650000, 3400000) / 5000) * 5000,
      days: r.int(1, 75),
      hour: r.int(8, 18),
    });
  }
  const unitsTotal = projects.reduce((sum, p) => sum + p.units, 0);
  return {
    projects,
    unitParts,
    partner,
    holds: Math.max(1, Math.round(unitsTotal * 0.08)),
    releases: Math.max(1, Math.round(unitsTotal * 0.04)),
    unitsTotal,
  };
}

function chunk(list, size) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

// ── Part bodies (run as the acting account, with the pg_temp.seed_* helpers) ──

/**
 * Reads an auto-ID field's settings into `id_field`, `prefix`, `pad` and `id_start`, as the browser's
 * assigner does (src/lib/autoIdAssigner.ts). `autoIdNext` then takes each code exactly as a browser
 * save does: `record_assign_auto_id` advances the shared counter in `auto_id_counters` atomically
 * and never hands out a number at or below the highest code in use, so no later save can collide.
 */
function autoIdField(modelVar, fieldName, defaultPad) {
  return `  SELECT f->>'id', f->>'auto_id_prefix', coalesce(nullif(f->>'auto_id_padding', '')::int, ${defaultPad}), coalesce(nullif(f->>'auto_id_start_value', '')::int, 1),
         nullif(f->>'auto_id_scope_field_id', '')
    INTO id_field, prefix, pad, id_start, id_scope
    FROM public.models m, jsonb_array_elements(m.schema->'sections') sec, jsonb_array_elements(sec->'fields') f
   WHERE m.id = ${modelVar} AND f->>'name' = ${text(fieldName)} AND f->>'type' = 'auto_id';
  -- The browser numbers a scoped field per value of another field; this module only knows the global scope.
  IF id_scope IS NOT NULL THEN RAISE EXCEPTION 'seed-test inventory: ${fieldName} is now numbered per field %; update the module', id_scope; END IF;`;
}
/** Statements that set `code` to the next code (global scope, as every auto-ID field here is), padded like formatAutoId and never cut. */
function autoIdNext(modelVar, indent) {
  return [
    'code := NULL;',
    'IF id_field IS NOT NULL THEN',
    `  code_no := public.record_assign_auto_id(${modelVar}, id_field::uuid, '__global__', id_start);`,
    "  code := coalesce(prefix, '') || lpad(code_no::text, greatest(pad, length(code_no::text)), '0');",
    'END IF;',
  ].map((line) => indent + line).join('\n');
}

/** Projects with their buildings and payment plans, through the project form's and panels' functions. */
function projectsBody(projects) {
  return `DO $inventory_projects$
DECLARE
  spec jsonb := ${json(projects)};
  tag text := pg_temp.seed_tag();
  actor uuid := (SELECT id FROM public.users WHERE auth_uid = auth.uid() AND is_active);
  pm uuid := (SELECT id FROM public.models WHERE name = 'all_projects');
  p jsonb; b jsonb; pid uuid; d jsonb; city record; dist record; area_ar text; summary text; id_field text; id_scope text; prefix text; pad int; id_start int; code_no int; code text;
BEGIN
  IF actor IS NULL OR pm IS NULL THEN RAISE EXCEPTION 'seed-test inventory: acting account or projects model missing'; END IF;
${autoIdField('pm', 'project_id', 3)}
  FOR p IN SELECT value FROM jsonb_array_elements(spec) ORDER BY (value->>'i')::int LOOP
    pid := md5(tag || ':inventory:project:' || (p->>'i'))::uuid;
    SELECT c.id, c.name_ar INTO city FROM public.cities c WHERE c.name_en = p->>'city' ORDER BY c.id LIMIT 1;
    SELECT x.id, x.name_ar, coalesce(x.center_lat, x.centroid_lat) AS lat, coalesce(x.center_lng, x.centroid_lng) AS lng INTO dist
      FROM public.districts x
     WHERE x.city_lookup = city.id::text AND x.is_active AND coalesce(x.center_lat, x.centroid_lat) IS NOT NULL AND coalesce(x.center_lng, x.centroid_lng) IS NOT NULL
     ORDER BY md5(x.id::text || tag || (p->>'i')) LIMIT 1;
    area_ar := coalesce(regexp_replace(dist.name_ar, '^حي\\s+', ''), city.name_ar, '');
${autoIdNext('pm', '    ')}
    summary := (p->>'desc') || ' في ' || area_ar || CASE WHEN city.name_ar IS NOT NULL THEN '، ' || city.name_ar ELSE '' END || '.';
    d := jsonb_strip_nulls(jsonb_build_object(
      'project_name', btrim((p->>'word_ar') || ' ' || area_ar) || (p->>'suffix'),
      'project_id', code,
      'project_type', 'general',
      'project_classification', 'general_project',
      'project_status', p->>'status',
      'status_checked_at', pg_temp.seed_day((p->>'checked')::int),
      'construction_status', p->>'stage',
      'construction_progress', (p->>'progress')::int,
      'construction_start_date', pg_temp.seed_day((p->>'start')::int),
      'handover_date', pg_temp.seed_day((p->>'handover')::int),
      'planned_delivery_date', pg_temp.seed_day((p->>'handover')::int),
      'unit_types', p->'unit_types',
      'preferred_amenities', p->'amenities',
      'location', CASE WHEN city.id IS NOT NULL THEN jsonb_strip_nulls(jsonb_build_object('city', city.id::text, 'district', dist.id::text)) END,
      'latitude', CASE WHEN dist.lat IS NOT NULL THEN round(dist.lat + ((random() - 0.5) * 0.01)::numeric, 6) END,
      'longitude', CASE WHEN dist.lng IS NOT NULL THEN round(dist.lng + ((random() - 0.5) * 0.01)::numeric, 6) END,
      'geo_source', CASE WHEN dist.lat IS NOT NULL THEN 'district_centroid' END,
      'geo_confidence', CASE WHEN dist.lat IS NOT NULL THEN 'medium' END,
      'developer_currency', 'SAR',
      'sales_priority', p->>'priority',
      'exclusive_status', p->>'exclusive',
      'is_targeted', false,
      'data_sources', jsonb_build_array('units_table'),
      'description', summary,
      'project_analysis', summary,
      'internal_sales_notes', p->>'sales_note',
      'source_notes', pg_temp.seed_note_ar('مشروع تجريبي لمساحة المشاريع والمخزون.')));
    PERFORM public.record_save(pm, pid, d, actor, NULL);
    FOR b IN SELECT value FROM jsonb_array_elements(p->'buildings') LOOP
      PERFORM public.app_project_building_save(pid, NULL, b->>'name', b->>'phase', (b->>'floors')::int, pg_temp.seed_day((b->>'handover')::int));
    END LOOP;
    PERFORM public.app_project_payment_plans_save(pid, p->'plans');
  END LOOP;
END
$inventory_projects$;`;
}

/** Units of whole projects; every new unit starts «متاحة», as the inventory guard requires. */
function unitsBody(projects) {
  return `DO $inventory_units$
DECLARE
  spec jsonb := ${json(projects)};
  tag text := pg_temp.seed_tag();
  actor uuid := (SELECT id FROM public.users WHERE auth_uid = auth.uid() AND is_active);
  pm uuid := (SELECT id FROM public.models WHERE name = 'all_projects');
  um uuid := (SELECT id FROM public.models WHERE name = 'units');
  p jsonb; bld jsonb; mx jsonb; pid uuid; uid uuid; d jsonb; id_field text; id_scope text; prefix text; pad int; id_start int; code_no int; code text;
  j int; nb int; bi int; s int; per_floor int; floor_no int; floor_text text; levels jsonb; utype text; roll numeric;
  bed int; area int; balcony int; terrace int; yard int; mult numeric; price numeric; plans jsonb; comps text[]; parking jsonb; elevator text;
BEGIN
  IF actor IS NULL OR um IS NULL THEN RAISE EXCEPTION 'seed-test inventory: acting account or units model missing'; END IF;
  -- A dry run sends each part alone and rolls it back, so no project of this run exists yet: say so and add nothing.
  -- Some but not all of them missing is a broken run and stops below.
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(spec) e JOIN public.records r ON r.id = md5(tag || ':inventory:project:' || (e.value->>'i'))::uuid AND r.model_id = pm) THEN
    RAISE NOTICE 'seed-test inventory: no project of this run exists yet (the projects part has not run here); no units added';
    RETURN;
  END IF;
${autoIdField('um', 'unit_code', 4)}
  FOR p IN SELECT value FROM jsonb_array_elements(spec) ORDER BY (value->>'i')::int LOOP
    pid := md5(tag || ':inventory:project:' || (p->>'i'))::uuid;
    IF NOT EXISTS (SELECT 1 FROM public.records WHERE id = pid AND model_id = pm) THEN
      RAISE EXCEPTION 'seed-test inventory: project % of this run is missing; run the projects part first', p->>'i';
    END IF;
    nb := jsonb_array_length(p->'buildings');
    per_floor := (p->>'per_floor')::int;
    FOR j IN 1..(p->>'units')::int LOOP
      uid := md5(tag || ':inventory:unit:' || (p->>'i') || ':' || j)::uuid;
      bi := (j - 1) % nb;
      s := (j - 1) / nb;
      bld := p->'buildings'->bi;
      roll := (random() * (SELECT sum((x->>1)::numeric) FROM jsonb_array_elements(p->'mix') x)::float8)::numeric;
      utype := NULL;
      FOR mx IN SELECT value FROM jsonb_array_elements(p->'mix') LOOP
        roll := roll - (mx->>1)::numeric;
        IF roll < 0 AND utype IS NULL THEN utype := mx->>0; END IF;
      END LOOP;
      utype := coalesce(utype, p->'mix'->0->>0);
      balcony := 0; terrace := 0; yard := 0; parking := '["basement"]'; elevator := 'جاهز';
      comps := ARRAY['صالة جلوس', 'مطبخ', 'غرفة غسيل', 'بلكونة', 'غرفة خادمة', 'مستودع', 'ملابس'];
      IF utype IN ('شقة', 'بنتهاوس', 'دبلكس') THEN
        floor_no := least(greatest((bld->>'floors')::int - 1, 0), s / per_floor);
        IF utype = 'بنتهاوس' THEN
          floor_text := 'الروف'; levels := '["الروف"]';
          bed := pg_temp.seed_int(3, 5); area := pg_temp.seed_int(220, 380); terrace := pg_temp.seed_int(40, 120); mult := 1.15;
        ELSE
          floor_text := CASE WHEN floor_no = 0 THEN 'ارضي' ELSE floor_no::text END;
          IF utype = 'دبلكس' THEN
            levels := jsonb_build_array(floor_text, (floor_no + 1)::text);
            bed := pg_temp.seed_int(3, 5); area := pg_temp.seed_int(200, 320); mult := 1.05;
          ELSE
            levels := jsonb_build_array(floor_text);
            bed := pg_temp.seed_pick(ARRAY[1, 2, 2, 2, 3, 3, 3, 3, 4, 4]); area := 55 + bed * 35 + pg_temp.seed_int(0, 25); mult := 1 + floor_no * 0.01;
          END IF;
          balcony := CASE WHEN floor_no > 0 AND pg_temp.seed_chance(0.7) THEN pg_temp.seed_int(6, 16) ELSE 0 END;
          yard := CASE WHEN floor_no = 0 AND pg_temp.seed_chance(0.5) THEN pg_temp.seed_int(15, 40) ELSE 0 END;
        END IF;
        parking := CASE WHEN pg_temp.seed_chance(0.8) THEN '["basement"]'::jsonb ELSE '["external"]'::jsonb END;
      ELSIF utype = 'فيلا' THEN
        floor_text := 'ارضي'; levels := CASE WHEN pg_temp.seed_chance(0.4) THEN '["ارضي", "اول", "الروف"]'::jsonb ELSE '["ارضي", "اول"]'::jsonb END;
        bed := pg_temp.seed_int(4, 7); area := pg_temp.seed_int(300, 480); yard := pg_temp.seed_int(40, 150); mult := 0.82;
        parking := '["internal", "external"]'; elevator := CASE WHEN pg_temp.seed_chance(0.5) THEN 'مؤسس' ELSE 'لا يوجد' END;
        comps := ARRAY['مجلس', 'صالة جلوس', 'صالة طعام', 'مطبخ', 'غرفة سائق', 'غرفة خادمة', 'حديقة', 'سطح', 'غرفة غسيل', 'مصعد'];
      ELSIF utype = 'تاون هاوس' THEN
        floor_text := 'ارضي'; levels := '["ارضي", "اول"]';
        bed := pg_temp.seed_int(3, 5); area := pg_temp.seed_int(190, 300); yard := pg_temp.seed_int(20, 60); mult := 0.88;
        parking := '["internal"]'; elevator := 'لا يوجد';
        comps := ARRAY['مجلس', 'صالة جلوس', 'مطبخ', 'غرفة خادمة', 'فناء خارجي', 'سطح', 'غرفة غسيل'];
      ELSE
        floor_text := (ARRAY['ارضي', 'اول', 'ثاني'])[1 + s % 3]; levels := jsonb_build_array(floor_text);
        bed := pg_temp.seed_int(3, 6); area := pg_temp.seed_int(170, 320); mult := 0.9;
        yard := CASE WHEN floor_text = 'ارضي' THEN pg_temp.seed_int(20, 70) ELSE 0 END;
        parking := '["external"]'; elevator := CASE WHEN pg_temp.seed_chance(0.3) THEN 'جاهز' ELSE 'لا يوجد' END;
        comps := ARRAY['مجلس', 'صالة جلوس', 'مطبخ', 'غرفة خادمة', 'غرفة غسيل', 'مدخل-خاص'];
      END IF;
${autoIdNext('um', '      ')}
      price := round(area * (p->>'ppm')::numeric * mult * (0.95 + random() * 0.1)::numeric / 5000) * 5000;
      -- A quarter of the units carry their own plans at their own price; the rest offer the project's plans.
      plans := CASE WHEN pg_temp.seed_chance(0.25)
        THEN (SELECT jsonb_agg(pl || jsonb_build_object('price_sar', price)) FROM jsonb_array_elements(p->'plans') pl) END;
      d := jsonb_strip_nulls(jsonb_build_object(
        'project_id', pid::text,
        'unit_code', code,
        'unit_number', (bi + 1) * 100 + s + 1,
        'developer_unit_code', (p->>'code') || '-' || (bld->>'code') || lpad((s + 1)::text, 2, '0'),
        'unit_model', CASE WHEN utype IN ('شقة', 'دبلكس') THEN 'نموذج ' || chr(64 + least(bed, 4)) ELSE utype || ' ' || bed || ' غرف' END,
        'building_number', bld->>'name',
        'block', bld->>'phase',
        'unit_source', 'project',
        'unit_status', 'available',
        'unit_type', utype,
        'bedrooms', bed,
        'bathrooms', bed + CASE WHEN pg_temp.seed_chance(0.6) THEN 1 ELSE 0 END,
        'floor', floor_text,
        'unit_levels', levels,
        'unit_area', area,
        'private_area', round(area * 0.92),
        'balcony_area', balcony,
        'terrace_area', CASE WHEN terrace > 0 THEN terrace END,
        'yard_area', yard,
        'total_area', area + balcony + terrace,
        'total_price', price,
        'price_with_tax', round(price * 1.05),
        'payment_plans', plans,
        'facade', (SELECT jsonb_agg(f.x) FROM (SELECT x FROM unnest(ARRAY['شمالية', 'جنوبية', 'شرقية', 'غربية']) x ORDER BY random() LIMIT pg_temp.seed_int(1, 2)) f),
        'parking_space', parking,
        'elevator_status', elevator,
        'unit_components', (SELECT coalesce(jsonb_agg(c.x), '[]'::jsonb) FROM unnest(comps) c(x) WHERE random() < 0.6),
        'view', pg_temp.seed_pick(ARRAY['إطلالة على الحديقة', 'إطلالة على الشارع الرئيسي', 'إطلالة داخلية', 'إطلالة على المسبح', 'إطلالة على الحي']),
        'street_width', CASE WHEN utype IN ('فيلا', 'تاون هاوس', 'دور') THEN pg_temp.seed_pick(ARRAY['15 م', '20 م', '30 م']) END,
        'notes', pg_temp.seed_note_ar(pg_temp.seed_pick(${pgArray(UNIT_NOTES)}))));
      PERFORM public.record_save(um, uid, d, actor, NULL);
    END LOOP;
  END LOOP;
END
$inventory_units$;`;
}

/** Partner inventory rows, through the partner sheet's save function. An observation is never in the future. */
function partnerBody(rows) {
  return `DO $inventory_partners$
DECLARE
  spec jsonb := ${json(rows)};
  o jsonb; seen timestamptz;
BEGIN
  FOR o IN SELECT value FROM jsonb_array_elements(spec) LOOP
    seen := least(pg_temp.seed_at(-(o->>'days')::int, (o->>'hour')::int), now() - interval '10 minutes');
    PERFORM public.app_partner_inventory_save(jsonb_strip_nulls(jsonb_build_object(
      'supplier', o->>'supplier',
      'supplier_key', o->>'key',
      'project_code', o->>'project',
      'unit_code', o->>'unit',
      'source_note', pg_temp.seed_note_en('Weekly availability sheet from the partner.'),
      'observed_at', to_char(seen AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
      'availability', o->>'availability',
      'price_sar', o->'price')));
  END LOOP;
END
$inventory_partners$;`;
}

/** Management holds placed by the inventory manager: some units stay «موقوفة», some were held and released. */
function holdsBody(plan) {
  const want = plan.holds + plan.releases;
  return `${switchActor(HOLD_ACTOR)}
DO $inventory_holds$
DECLARE
  tag text := pg_temp.seed_tag();
  um uuid := (SELECT id FROM public.models WHERE name = 'units');
  u record; k int := 0;
BEGIN
  FOR u IN SELECT r.id FROM public.records r WHERE r.model_id = um AND r.data->>'notes' LIKE '% ' || tag || ')%'
      ORDER BY md5(r.id::text || ':hold') LIMIT ${want} LOOP
    k := k + 1;
    PERFORM public.app_inventory_action('block', u.id, NULL, jsonb_build_object('notes', pg_temp.seed_pick(${pgArray(HOLD_REASONS)})));
    IF k > ${plan.holds} THEN
      PERFORM public.app_inventory_action('unblock', u.id, NULL, jsonb_build_object('notes', pg_temp.seed_pick(${pgArray(RELEASE_REASONS)})));
    END IF;
  END LOOP;
  -- Alone in a dry run there are no units of this run yet; fewer than planned is a broken run.
  IF k = 0 THEN
    RAISE NOTICE 'seed-test inventory: no unit of this run exists yet (the units parts have not run here); no holds placed';
  ELSIF k < ${want} THEN
    RAISE EXCEPTION 'seed-test inventory: found % of this run''s units for % holds', k, ${want};
  END IF;
END
$inventory_holds$;`;
}

/** For a part's report: this run's code range and where the shared counter now stands. */
function codeSummary(modelName, fieldName, ids) {
  return `${text(`${fieldName}s`)}, (SELECT min(r.data->>${text(fieldName)}) || ' .. ' || max(r.data->>${text(fieldName)}) FROM public.records r WHERE r.id IN (${ids})),
    ${text(`${fieldName}_counter`)}, (SELECT max(c.current_value) FROM public.auto_id_counters c JOIN public.models m ON m.id = c.model_id
      WHERE m.name = ${text(modelName)} AND c.scope_key IN ('', '__global__') AND c.field_id::text IN (SELECT f->>'id' FROM public.models m2,
        jsonb_array_elements(m2.schema->'sections') sec, jsonb_array_elements(sec->'fields') f WHERE m2.name = ${text(modelName)} AND f->>'name' = ${text(fieldName)}))`;
}
function summaryProjects(tag) {
  return `SELECT jsonb_build_object(
    'projects', (SELECT count(*) FROM (${projectIds(tag)}) p),
    ${codeSummary('all_projects', 'project_id', projectIds(tag))},
    'buildings', (SELECT count(*) FROM public.app_project_buildings b WHERE b.project_id IN (${projectIds(tag)})),
    'payment_plans', (SELECT count(*) FROM public.app_project_payment_plans x WHERE x.project_id IN (${projectIds(tag)})))`;
}
function summaryUnits(tag) {
  return `SELECT coalesce((SELECT jsonb_object_agg(st, n) FROM (SELECT coalesce(r.data->>'unit_status', 'none') AS st, count(*) AS n
    FROM public.records r WHERE r.id IN (${unitIds(tag)}) GROUP BY 1) s), '{}'::jsonb)
    || jsonb_build_object('projects', (SELECT count(*) FROM (${projectIds(tag)}) p),
      ${codeSummary('units', 'unit_code', unitIds(tag))},
      'events', (SELECT count(*) FROM public.app_inventory_events e WHERE e.unit_id IN (${unitIds(tag)})))`;
}

export default {
  name: NAME,
  workspace: 'inventory',
  order: 10,
  phoneBase: PHONE_BASE,
  plan: (ctx) => {
    const plan = design(ctx);
    const buildings = plan.projects.reduce((sum, p) => sum + p.buildings.length, 0);
    return `${plan.projects.length} projects (${buildings} buildings, ${plan.projects.length} payment-plan sets), ${plan.unitsTotal} units `
      + `(${plan.holds} held «موقوفة», ${plan.releases} held then released, the rest «متاحة»), ${plan.partner.length} partner inventory rows`;
  },
  parts: (ctx) => {
    const plan = design(ctx);
    const parts = chunk(plan.projects, PROJECTS_PER_PART).map((projects, index) => ({
      label: `projects ${index + 1}`,
      body: projectsBody(projects),
      summary: summaryProjects(ctx.tag),
    }));
    plan.unitParts.forEach((group, index) => {
      parts.push({
        label: `units ${index + 1}`,
        body: unitsBody(plan.projects.filter((p) => group.projects.includes(p.i))),
        summary: summaryUnits(ctx.tag),
      });
    });
    chunk(plan.partner, PARTNER_PER_PART).forEach((rows, index) => {
      parts.push({
        label: `partner inventory ${index + 1}`,
        body: partnerBody(rows),
        summary: `SELECT jsonb_build_object('partner_rows', (SELECT count(*) FROM public.app_partner_inventory a WHERE ${partnerWhere(ctx.tag)}))`,
      });
    });
    // Last: it continues as the inventory manager.
    parts.push({ label: 'holds', body: holdsBody(plan), summary: summaryUnits(ctx.tag) });
    return parts;
  },
  // Children first. A unit's history goes before the unit (the inventory guard keeps units that have history).
  remove: (ctx) => `DELETE FROM public.app_inventory_events e WHERE e.unit_id IN (${unitIds(ctx.tag)});
DELETE FROM public.app_record_history h WHERE h.record_id IN (${unitIds(ctx.tag)}) OR h.record_id IN (${projectIds(ctx.tag)});
DELETE FROM public.app_project_buildings b WHERE b.project_id IN (${projectIds(ctx.tag)});
DELETE FROM public.app_project_payment_plans x WHERE x.project_id IN (${projectIds(ctx.tag)});
DELETE FROM public.records r WHERE r.id IN (${unitIds(ctx.tag)});
DELETE FROM public.records r WHERE r.id IN (${projectIds(ctx.tag)});
DELETE FROM public.app_partner_inventory a WHERE ${partnerWhere(ctx.tag)};`,
  count: (ctx) => `SELECT jsonb_build_object(
  'projects', (SELECT count(*) FROM (${projectIds(ctx.tag)}) p),
  'units', (SELECT count(*) FROM (${unitIds(ctx.tag)}) u),
  'buildings', (SELECT count(*) FROM public.app_project_buildings b WHERE b.project_id IN (${projectIds(ctx.tag)})),
  'payment_plans', (SELECT count(*) FROM public.app_project_payment_plans x WHERE x.project_id IN (${projectIds(ctx.tag)})),
  'inventory_events', (SELECT count(*) FROM public.app_inventory_events e WHERE e.unit_id IN (${unitIds(ctx.tag)})),
  'project_points', (SELECT count(*) FROM public.project_points pp WHERE pp.record_id IN (${projectIds(ctx.tag)})),
  'record_history', (SELECT count(*) FROM public.app_record_history h WHERE h.record_id IN (${unitIds(ctx.tag)}) OR h.record_id IN (${projectIds(ctx.tag)})),
  'unit_transactions', (SELECT count(*) FROM public.records t JOIN public.models m ON m.id = t.model_id
    WHERE m.name IN ('offer_prices', 'reservations') AND app_private.inventory_id(t.data->'unit_id') IN (${unitIds(ctx.tag)})),
  'partner_rows', (SELECT count(*) FROM public.app_partner_inventory a WHERE ${partnerWhere(ctx.tag)}))`,
};

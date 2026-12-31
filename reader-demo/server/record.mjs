// Turns the Reader's own result of each kind into the one record the pages use. It only translates; there is no reading rule here.
const known = (v) => (v === undefined || v === '' || v === 'unknown' ? null : v), KIND = { apartment: 'flat', flat: 'flat', villa: 'villa', townhouse: 'townhouse' };
const type = (...w) => { const v = w.map(known).find((x) => x != null) ?? null; return v && (KIND[String(v).toLowerCase()] ?? v); };
const val = (key, value, from, unsure = false) => ({ key, value: known(value), from, unsure: !!unsure });
const uniq = (c) => c.filter((x, i) => known(x.value) != null && c.findIndex((y) => y.value === x.value) === i);
const spotOf = (b) => { if (!b) return null; const c = (n) => Math.min(1, Math.max(0, n)), x = c(b.x0), y = c(b.y0), w = c(b.x1) - x, h = c(b.y1) - y; return w > 0 && h > 0 ? { x, y, w, h } : null; };
/** a stable code, the field and the choices of one sentence of the Reader */
export function sort(text) {
  let m; const F = { 'unit number': 'number' };
  if ((m = /^no (unit number|area|price|status|bedrooms|bathrooms|floor|building)\b/.exec(text))) return { code: 'missing', field: F[m[1]] ?? m[1], choices: [] };
  if (/^status: shown only/.test(text)) return { code: 'status_by_mark', field: 'status', choices: [] };
  if (/^cannot match a plan/.test(text)) return { code: 'no_plan', field: 'plan_page', choices: [] };
  if (/currency/.test(text)) return { code: 'currency', field: 'currency', choices: [{ value: 'yes', from: '' }, { value: 'no', from: '' }] };
  if (/size: not sure/.test(text)) return { code: 'room_size', field: 'rooms', choices: [] };
  if ((m = /^name: the room printed "(.+?)" is drawn with (.+?): which/.exec(text))) return { code: 'room_name', field: 'rooms', choices: [{ value: m[1], from: 'text on the plan' }, { value: m[2], from: 'drawing' }] };
  if (/^names:/.test(text)) return { code: 'rooms_without_name', field: 'rooms', choices: [] };
  if ((m = /^(\w+): (\d+) in the drawing, (\d+) in the printed list/.exec(text))) return { code: 'two_counts', field: m[1], choices: [{ value: +m[2], from: 'drawing' }, { value: +m[3], from: 'text on the plan' }] };
  m = /^(area|price|status|bedrooms|bathrooms|floor|building|number|type)\b/.exec(text); return { code: m ? 'check' : 'other', field: m?.[1] ?? null, choices: [] };
}
const ask = (text, more = {}) => { const s = sort(text); return { code: s.code, field: s.field, text, choices: s.choices, ...more }; };
function home(i, label, page, picture, spot, values, rooms, asks) {
  const questions = asks.map((q, n) => ({ id: `q${n + 1}`, ...q })); for (const q of questions) { let v = values.find((x) => x.key === q.field); if (!v && q.field && q.field !== 'rooms') values.push((v = val(q.field, null, ''))); if (v) v.unsure = true; }
  return { id: `h${i + 1}`, label: known(label) == null ? String(i + 1) : String(label), numbered: known(label) != null, page, picture, spot, values, rooms, questions, checker: [] };
}
const textAsks = (list, status) => (list ?? []).map((t) => { const q = ask(String(t)); if (q.code === 'status_by_mark') q.choices = uniq([{ value: status, from: 'colour or mark' }]); return q; });
const listValues = (u, from) => [val('number', u.unit, from), val('building', u.building, from), val('floor', u.floor, from), val('type', type(u.unit_kind, u.unit_model), from), val('area', u.area_m2, from), val('price', u.price_sar, from), val('status', u.status, from), val('bedrooms', u.bedrooms, from), val('bathrooms', u.bathrooms, from)];
const roomsOf = (r) => (r?.rooms ?? []).map((x) => ({ name: x.name || x.type, floor: x.floor, length: x.size?.[0] ?? null, width: x.size?.[1] ?? null, area: x.area_printed ?? null, from: x.from === 'legend' ? 'table of sizes' : 'drawing', unsure: !!(x.size_unsure || x.size_asked) }));
const fileAsks = (list) => { const t = (list ?? []).map(String); return { file_questions: t.filter((x) => /\?\s*$/.test(x)).map((x, i) => ({ id: `f${i + 1}`, ...ask(x) })), file_notes: t.filter((x) => !/\?\s*$/.test(x)).map((x) => ({ code: sort(x).code, text: x })) }; };

/** price list. pic(n) = address of page picture n; checked = the answer of checker/check.mjs or null */
export function fromList(r, pic, checked = null, nk = String) {
  const homes = r.units.map((u, i) => home(i, u.unit, u.page, pic(u.page), spotOf(u.box), listValues(u, `list, page ${u.page}`), [], textAsks(u.ask, u.status_read)));
  for (const c of checked?.homes ?? []) for (const [i, u] of r.units.entries()) if (c.flags.length && c.pages.includes(u.page) && nk(c.unit) === nk(u.unit) && nk(c.building) === nk(u.building ?? '') && nk(c.floor) === nk(u.floor ?? '')) for (const text of c.flags) if (!homes[i].checker.some((x) => x.text === text)) homes[i].checker.push({ field: /(price|area|status|floor|building|number)/.exec(text)?.[1] ?? null, text });
  const f = fileAsks(r.file); return { kind: 'price_list', ...f, file_notes: [...f.file_notes, ...(checked?.file ?? []).map((text) => ({ code: 'checker', text }))], homes };
}
/** unit plan: one home. Its number is not read by the Reader, so the label is the name of the file */
export function fromUnit(r, pic, label) {
  const said = (k) => r.warnings.some((w) => w.startsWith(k + ': ') && sort(w).code === 'two_counts'), t = r.totals ?? {}, ak = ['total', 'private', 'built'].find((k) => t[k] != null);
  const values = [val('number', null, ''), val('area', t[ak], 'text on the plan', r.totals_unsure?.[ak]), ...Object.keys(r.counts_drawing).map((k) => { const l = r.counts_list?.[k]; return said(k) ? val(k, null, '', true) : val(k, l ?? r.counts_drawing[k], l != null ? 'text on the plan' : 'drawing', r.counts_unsure?.[k]); })];
  return { kind: 'unit_plan', file_questions: [], file_notes: [], homes: [{ ...home(0, label, 1, pic(1), null, values, roomsOf(r), textAsks([...r.warnings, ...(r.counts_asked ?? []), ...(r.counts_list_asked ?? []), ...(r.totals_asked ?? [])].map((x) => (typeof x === 'string' ? x : JSON.stringify(x))))) }] };
}
/** floor plan. The Reader gives the middle of each flat in pixels, not its walls: the spot is a small square around it (point: true) */
export function fromFloors(r, pic) {
  const homes = []; for (const [n, f] of Object.values(r).entries()) for (const a of f.flats) {
    const asks = [], count = (k) => { const c = a[k], from = 'text on the plan'; for (const w of c.why) { const m = /(\d+) or (\d+)\?$/.exec(w); asks.push({ code: /^unsure/.test(w) ? 'unsure_count' : 'two_counts', field: k, text: `${k}: ${w}`, choices: uniq([{ value: c.printed, from }, { value: c.listed, from }, { value: c.drawn, from: 'drawing' }, ...(m ? [{ value: +m[1], from: 'drawing' }, { value: +m[2], from: 'drawing' }] : [])]) }); } const p = c.printed ?? c.listed; return c.why.length ? val(k, null, '', true) : val(k, p ?? c.drawn, p != null ? from : 'drawing'); };
    const values = [val('number', a.number, 'drawing'), val('type', a.studio ? 'studio' : a.letter, 'text on the plan'), count('bedrooms'), count('bathrooms')], s = 0.06, x = a.x / f.w, y = a.y / f.h, spot = spotOf({ x0: x - s, x1: x + s, y0: y - s, y1: y + s });
    homes.push(home(homes.length, a.number || a.letter, n + 1, pic(n + 1), spot && { ...spot, point: true }, values, [], asks)); }
  return { kind: 'floor_plan', file_questions: [], file_notes: [], homes };
}
/** whole project: the homes of the price list, each with the page of its plan (value plan_page). plans = the addresses of all plan pages, in order */
export function fromProject(r, pic, plans = []) {
  const units = (Array.isArray(r.list) ? r.list : r.list?.pages ?? []).flatMap((p) => (p.units ?? []).map((u) => ({ ...u, page: u.page ?? p.page }))), P = r.project, row = (h) => units.find((u) => u.page === h.page && u.unit === h.unit && (u.building ?? '') === (h.building ?? '')) ?? units.find((u) => u.page === h.page && u.unit === h.unit);
  const homes = P.homes.map((h, i) => { const u = row(h), from = `list, page ${h.page}`; return home(i, h.unit, h.page, pic(h.page), spotOf(u?.box), [...listValues({ unit: h.unit, building: h.building, floor: h.floor_printed || h.floor, unit_kind: h.type, area_m2: h.area, price_sar: h.price, status: h.status, bedrooms: h.bedrooms, bathrooms: h.bathrooms }, from), val('plan_page', h.plan_page, h.plan_by ?? '')], roomsOf(r.rooms?.[h.plan_page]), textAsks(h.ask, u?.status_read)); });
  const f = fileAsks(P.file); return { kind: 'project', plan_pictures: plans, ...f, file_notes: [...f.file_notes, ...(P.plans_asked ?? []).map((x) => ({ code: 'plan_asked', text: `plan page ${x.page}: ${x.ask.join(', ')}` }))], homes };
}
const NUM = new Set(['area', 'price', 'bedrooms', 'bathrooms', 'majlis', 'living', 'dining', 'kitchen', 'maid', 'driver', 'laundry', 'store', 'dressing', 'plan_page']);
/** a value the person typed or picked, made clean; undefined = not a value for this field */
export function clean(key, v) {
  if (v === null || v === '') return null; if (!['string', 'number', 'boolean'].includes(typeof v)) return undefined;
  if (key === 'status') return ['available', 'reserved', 'sold'].includes(v) ? v : undefined; if (!NUM.has(key)) return String(v).slice(0, 500);
  const n = Number(String(v).replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[,٬\s]/g, '').replace('٫', '.')); return Number.isFinite(n) && n >= 0 ? n : undefined;
}
/** the record as the person left it. review = {file: {question: value}, homes: {home: {state, answers, values}}} */
export function withReview(record, review) {
  const R = structuredClone(record), set = (h, key, value) => { const v = h.values.find((x) => x.key === key); if (v) Object.assign(v, { value, from: 'person', unsure: false }); };
  for (const h of R.homes) { for (const v of h.values) v.read = v.value; const w = review.homes[h.id] ?? {}; h.state = w.state ?? 'open'; for (const q of R.file_questions) if (q.id in review.file) set(h, q.field, review.file[q.id]); for (const q of h.questions) if (q.id in (w.answers ?? {})) { q.answer = w.answers[q.id]; set(h, q.field, q.answer); } for (const [k, v] of Object.entries(w.values ?? {})) set(h, k, v); const p = R.plan_pictures && h.values.find((v) => v.key === 'plan_page'); if (p) p.picture = R.plan_pictures[p.value - 1] ?? null; } // the picture follows the page the person picks
  for (const q of R.file_questions) if (q.id in review.file) q.answer = review.file[q.id]; return R;
}
export const openAsks = (h) => h.questions.filter((q) => q.answer === undefined).length;

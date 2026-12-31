// After the AI, by code, on ALL pages of ONE price file (27 Dec 2026). Free: no AI, no network. Three rules:
//   CUT     a card or row cut by the page end is ONE home. What one half does not show comes from the other half; two different values are both shown and asked (fix 3)
//   MODELS  a page that prints a model with its price but no home number is kept as a record of kind "model". A home number is never invented (fix 1)
//   EMPTY   a value the other homes print and this one does not may be covered: it is asked, never left empty without a word (fix 4)
// afterPages(pages) -> pages        listOut({file: pages}) -> what lists.json holds        The raw answers stay as they are; running it twice changes nothing.
import { statusRule, currencyRule, floorCheck } from './rules.mjs'; import { plain, building, key, floorOf } from '../project/match.lib.mjs';

const none = (v) => v == null || v === '', cut = (s, n) => { const t = plain(s).replace(/\s+/g, ' '); return t.length > n ? t.slice(0, n - 1) + '…' : t; }, show = (v) => (typeof v === 'number' ? v.toLocaleString('en-US', { maximumFractionDigits: 2 }) : `"${v}"`);
const add = (u, text) => { u.ask ??= []; if (!u.ask.some((a) => a === text || /stands twice/.test(a) && /stands twice/.test(text))) u.ask.push(text); };
/** names compared without marks, spaces and the word "model" */
const flat = (s) => plain(s).replace(/[\u0640\u064b-\u0652]/g, '').replace(/[أإآ]/g, 'ا').replace(/(^|\s)(?:ال)?نموذج(?=\s|$)|\b(?:model|type)\b/gi, ' ').replace(/[\s"'«»:.]/g, '').toUpperCase();
const VALUES = [['unit_model', 'model'], ['unit_kind', 'kind'], ['floor', 'floor'], ['bedrooms', 'bedrooms'], ['bathrooms', 'bathrooms'], ['area_m2', 'area'], ['price_sar', 'price']];
const decimals = (v) => (String(v).split('.')[1] ?? '').length;
/** the same value, but for rounding (109 and 109.4) or another way to write it ("الدور 1" and "1") */
const same = (g, x, y) => { if (typeof x === 'number' && typeof y === 'number') { const d = Math.min(decimals(x), decimals(y)); return g === 'area_m2' ? x.toFixed(d) === y.toFixed(d) : x === y; } return flat(x) === flat(y) || (g === 'floor' && floorOf(x) !== null && floorOf(x) === floorOf(y)); };
/** the status that counts: rules.mjs empties a status without printed words */
const statusOf = (u) => { const c = { ...u }; statusRule(c); return !c.status || c.status === 'unknown' ? null : c.status; };

// ---------- CUT: one home on two pages ----------
const box = (u) => (u.box && u.box.y1 > u.box.y0 ? u.box : null), fits = (a, b) => none(a) || none(b) || a === b;
/** same number, no other building and no other kind of home printed */
const sameHome = (a, b) => flat(a.unit) !== '' && key('', a.unit) === key('', b.unit) && fits(building(a.building), building(b.building)) && fits(flat(a.unit_kind), flat(b.unit_kind));
const inLastLine = (a, L) => (box(a) ? !L.some((r) => box(r) && r.box.y0 >= a.box.y1 - 0.005) : L.indexOf(a) >= L.length - 4), inFirstLine = (b, L) => (box(b) ? !L.some((r) => box(r) && r.box.y1 <= b.box.y0 + 0.005) : L.indexOf(b) < 4);
const both = (a, b) => VALUES.filter(([g]) => !none(a[g]) && !none(b[g])), differ = (a, b) => both(a, b).filter(([g]) => !same(g, a[g], b[g]));
/** two copies of one home (or one model) -> one record. p, q: their pages. why: how the question explains the two copies */
function join(a, b, p, q, why) {
  const filled = (u) => VALUES.filter(([g]) => !none(u[g])).length, [r, o] = filled(b) > filled(a) ? [{ ...b }, a] : [{ ...a }, b], other = {}; r.ask = [...new Set([...(a.ask ?? []), ...(b.ask ?? [])])];
  if (none(r.building)) r.building = o.building;
  for (const [g, word] of VALUES) {
    if (none(r[g])) { if (!none(o[g])) r[g] = o[g]; } else if (!none(o[g]) && !same(g, r[g], o[g])) { other[g] = [a[g], b[g]]; add(r, `${word}: page ${p} reads ${show(a[g])}, page ${q} reads ${show(b[g])} for the same ${why}. Which is right?`); r[g] = typeof r[g] === 'number' ? null : ''; } // nobody chooses between two values
  }
  const s = statusOf(r), t = statusOf(o), take = (x) => { for (const g of ['status', 'status_basis', 'status_words', 'status_mark']) r[g] = x[g]; };
  if (s && t && s !== t) { const [x, y] = r.status === a.status ? [r, o] : [o, r]; add(r, `status: page ${p} reads "${x.status_words}" (${x.status}), page ${q} reads "${y.status_words}" (${y.status}) for the same ${why}. Which is right?`); other.status = [x.status, y.status]; take({ status: 'unknown', status_basis: 'none', status_words: '', status_mark: '' }); } else if (!s && t) take(o);
  if (r.price_includes_tax == null) r.price_includes_tax = o.price_includes_tax ?? null;
  r.pages = [p, q]; r.also_read = [{ page: r.printed_row === a.printed_row ? q : p, printed_row: o.printed_row ?? '', ...(Object.keys(other).length ? { differs: other } : {}) }]; return r;
}
function cutCards(P) {
  for (let i = 0; i + 1 < P.length; i++) {
    const A = P[i].units ?? [], B = P[i + 1].units ?? [], p = P[i].page, q = P[i + 1].page; if (q !== p + 1) continue;
    for (const b of B.filter((x) => inFirstLine(x, B))) {
      const M = A.filter((a) => sameHome(a, b) && inLastLine(a, A)); if (M.length !== 1) continue; const a = M[0];
      // two or more values differ and neither area nor price agrees: more likely two homes with one number, so both stay (and are asked below)
      if (differ(a, b).length > 1 && !both(a, b).some(([g]) => /area|price/.test(g) && same(g, a[g], b[g]))) continue;
      A[A.indexOf(a)] = join(a, b, p, q, 'home (its card is cut by the page end)'); B.splice(B.indexOf(b), 1);
    }
  }
  // the same number anywhere else in the file: nobody joins it, but it is asked
  const all = P.flatMap((x) => (x.units ?? []).map((u) => ({ u, page: x.page }))); for (const x of all) { const L = all.filter((y) => y.u === x.u || sameHome(x.u, y.u)); if (x.u.unit && L.length > 1) add(x.u, `this number stands twice in the list (page ${[...new Set(L.map((y) => y.page))].join(' and page ')}). Is it one home or are they ${L.length} homes?`); }
}

// ---------- MODELS: a price for a model, no home number ----------
const NOW = /الآن|الان(?![\u0621-\u064a])|حالي|اليوم|\bnow\b|\bcurrent|\btoday/i, FROM = /يبد[أا]|ابتداء|تبد[أا]|starting|\bfrom\b|per[_ ]|range|_min|_max|minimum|maximum|حتى|للمتر|المتر/i;
/** the one number of a printed value ("488,000", "178م.", "730 ألف"), null when there is none or more than one */
const one = (s) => { const t = plain(s).replace(/م\s*[²2]|m\s*[²2]|\^2/gi, ' ').replace(/(\d)[,٬،](?=\d{3}(?!\d))/g, '$1').replace(/٫/g, '.'), n = t.match(/\d+(?:\.\d+)?/g) ?? []; return n.length === 1 ? Math.round(Number(n[0]) * (/ألف|الف|\bk\b|thousand/i.test(t) ? 1000 : /مليون|million/i.test(t) ? 1e6 : 1) * 100) / 100 : null; };
/** "3", "3 غرف نوم", "غرفتين نوم" -> how many */
const WORDS = [[1, /واحد|\bone\b/i], [2, /غرفت[يا]ن|دورت[يا]ن?|حمام[يا]ن|اثن|\btwo\b/i], [3, /ثلاث|\bthree\b/i], [4, /[أا]ربع|\bfour\b/i], [5, /خمس|\bfive\b/i], [6, /\bست|\bsix\b/i]];
const count = (s) => { const n = one(s); if (n !== null) return Number.isInteger(n) && n < 20 ? n : null; const m = WORDS.filter(([, r]) => r.test(plain(s))); return /\d/.test(plain(s)) || m.length !== 1 ? null : m[0][0]; };
/** what a page without homes says about its model(s) */
function modelsOf(page) {
  const F = page.fields ?? [], by = (re) => F.filter((f) => re.test(f.field_name ?? '') && !none(f.value)), text = (f) => `${f.printed_label ?? ''} ${f.value ?? ''} ${f.field_name}`, words = (f) => cut([f.printed_label, f.value].filter(Boolean).join(' '), 90);
  const names = [...new Map(by(/^(?:unit_|home_|villa_|apartment_)?(?:model|type)(?:_name|_code|_letter)?$/).map((f) => [flat(f.value), cut(plain(f.value).replace(/^(?:ال)?نموذج\s*|^(?:model|type)\s*/i, ''), 30)])).values()].filter(Boolean);
  const prices = by(/(?:^|_)price(?:_|$)/).map((f) => ({ price: one(f.value), words: words(f), now: NOW.test(text(f)), exact: !FROM.test(text(f)) })).filter((x) => x.price === null || x.price >= 1000); // a page note such as "price includes tax" is no price
  if (!names.length || !prices.some((x) => x.price !== null)) return null; if (names.length > 1) return { names };
  const u = { kind: 'model', building: '', unit: '', unit_model: names[0], unit_kind: '', floor: '', bedrooms: null, bathrooms: null, area_m2: null, price_sar: null, price_includes_tax: null, status: 'unknown', status_basis: 'none', status_words: '', status_mark: '', printed_row: cut([names[0], ...by(/area|bed|bath|price/).map(words)].join(' | '), 300), ask: [] };
  const name = `model ${names[0]}`; add(u, `no unit number: the page prints ${name} with its price, but no home number. It is kept as a model, not as a home. Which homes are of this model?`);
  // the price: the only one, or the only one marked as today's. Otherwise nobody chooses
  const E = prices.filter((x) => x.exact && x.price !== null), now = E.filter((x) => x.now), best = now.length === 1 ? now[0] : E.length === 1 && prices.length === 1 ? E[0] : null; u.price_sar = best?.price ?? null; u.prices = prices.map(({ price, words, now }) => ({ price, words, now }));
  if (!best) add(u, `price: ${prices.length > 1 ? `${prices.length} prices are printed for ${name} and ${now.length ? 'more than one is' : 'none is'} marked as today's` : `no exact price is printed for ${name}`} (${cut(prices.map((x) => x.words).join(' / '), 200)}). Which one counts?`);
  // the area of the home itself, never the roof, garden or land beside it
  const areas = by(/^(?:unit_|home_|villa_|apartment_|model_|total_|net_|gross_|built_|built_up_|floor_)?area(?:_m2|_sqm)?$/), A = [...new Set(areas.map((f) => one(f.value)).filter((v) => v !== null && v > 0))]; if (A.length === 1) u.area_m2 = A[0]; else if (A.length || areas.length) add(u, `area: ${areas.map(words).join(' / ')} is printed for ${name}. Which one is the area of the home?`); else add(u, `no area: none is printed for ${name}`);
  for (const [g, re, w] of [['bedrooms', /^(?:number_of_|no_of_)?bed_?rooms?(?:_count)?$/, 'bedrooms'], ['bathrooms', /^(?:number_of_|no_of_)?(?:bath_?rooms?|toilets?)(?:_count)?$/, 'bathrooms']]) { const L = by(re), N = [...new Set(L.map((f) => count(f.value)))]; if (N.length === 1 && N[0] !== null) u[g] = N[0]; else if (L.length) add(u, `${w}: please check the words "${cut(L.map((f) => f.value).join(' / '), 80)}"`); }
  const K = by(/^(?:unit_|home_)?kind$/); if (K.length === 1) u.unit_kind = plain(K[0].value); const f = by(/^floor$/); if (f.length === 1) u.floor = plain(f[0].value); add(u, `no status: none is printed for ${name}`); return { u };
}
function keepModels(P) {
  const homes = P.flatMap((p) => (p.units ?? []).filter((u) => u.kind !== 'model')), found = [];
  for (const p of P) if (!p.error && !(p.units ?? []).length) { const m = modelsOf(p); if (!m) continue; if (m.names) { p.ask = [`page ${p.page} prints prices for more than one model (${m.names.join(', ')}) and no home number: they could not be kept`]; continue; }
    const twin = found.find((x) => flat(x.u.unit_model) === flat(m.u.unit_model)); if (twin) { const i = twin.list.indexOf(twin.u); twin.u = twin.list[i] = join(twin.u, m.u, twin.page, p.page, 'model'); continue; } // the same model on two pages is one record
    // homes with a number that name this model: the price belongs to the model and stands beside them, it is no home of its own
    const of = homes.filter((u) => !none(u.unit) && !none(u.unit_model) && flat(u.unit_model) === flat(m.u.unit_model)).map((u) => key(u.building, u.unit)); if (of.length) { const { ask: _, ...rest } = m.u; p.models = [{ page: p.page, ...rest, homes: of }]; continue; }
    p.units = [m.u]; found.push({ u: m.u, list: p.units, page: p.page }); }
}

// ---------- EMPTY: a value that others print ----------
function askEmpty(P) {
  const H = P.flatMap((p) => (p.units ?? []).filter((u) => u.kind !== 'model')), status = new Map(H.map((u) => [u, statusOf(u)]));
  for (const u of H) {
    const row = cut(u.printed_row, 90), asked = (w) => (u.ask ?? []).some((a) => a.startsWith(w + ':') || a.startsWith(`no ${w}`)), kin = H.filter((x) => x !== u && fits(flat(x.unit_kind), flat(u.unit_kind)));
    let seen = row ? ` (the row reads "${row}")` : ''; // the printed row stands in the first question only
    const ask = (text) => { add(u, text.replace('#', seen)); seen = ''; };
    if (none(u.unit) && !asked('unit number')) ask('no unit number: none could be read#. Is something covering it?');
    for (const [g, w] of [['area_m2', 'area'], ['price_sar', 'price'], ['bedrooms', 'bedrooms'], ['bathrooms', 'bathrooms'], ['floor', 'floor']]) {
      if (!none(u[g]) || asked(w)) continue;
      // a price is compared with homes of the same status: many lists print none for sold homes
      let peers = kin; if (g === 'price_sar' && status.get(u)) { const S = kin.filter((x) => status.get(x) === status.get(u)); if (S.length) peers = S; else if (status.get(u) === 'sold') continue; }
      const have = peers.filter((x) => !none(x[g])).length; if (peers.length > 1 && have > peers.length / 2) ask(`no ${w}: ${have} of the ${peers.length} other homes${peers === kin ? '' : ` that are ${status.get(u)}`} print it, this one does not#. Is it covered, or on the page before?`);
    }
    if (!status.get(u) && !asked('status') && !statusRule({ ...u }).length) ask('no status: no printed word gives it#');
  }
}

/** pages of ONE file, as the AI read them -> the same pages after the three rules */
export function afterPages(pages) { const P = structuredClone(pages ?? []); cutCards(P); keepModels(P); askEmpty(P); return P; }

/** {file: pages} -> {file: {pages, file: questions on the file, floor_check, units with their questions, models}} */
export function listOut(R) {
  return Object.fromEntries(Object.entries(R).map(([id, pages]) => {
    const P = afterPages(pages), u = P.flatMap((p) => (p.units ?? []).map((x) => ({ page: p.page, ...x }))), models = P.flatMap((p) => p.models ?? []), cur = currencyRule(P.map((p) => p.currency), u.some((x) => x.price_sar != null) || models.some((x) => x.price_sar != null));
    for (const x of u) { const was = x.status; x.ask = [...(x.ask ?? []), ...statusRule(x)]; x.status_read = was; }
    const fc = floorCheck(u.map((x, i) => ({ row: i, code: x.unit, floor: x.floor }))); for (const b of fc.bad) u[b.row].ask.push(b.ask);
    return [id, { pages: P.map(({ units: _, models: __, ...p }) => p), file: [...cur.file, ...P.flatMap((p) => p.ask ?? [])], floor_check: { used: fc.used, why: fc.why }, units: u, ...(models.length ? { models } : {}) }];
  }));
}

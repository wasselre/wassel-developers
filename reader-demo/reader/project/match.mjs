// free: node project/match.mjs    price list + brochure floors + plan titles -> one project, by the 6 rules of PLAN.md. Then rooms.mjs reads the plans it used.
// 27 Dec 2026: the plan of a home is found by findPlan (match.lib.mjs): printed number, then type, then floor with area; exactly one page or a question. The price pages pass lists/after.mjs first.
import fs from 'node:fs'; import { read, write } from '../lib/ai.mjs'; import { typ } from './lib.mjs'; import { statusRule, currencyRule } from '../lists/rules.mjs'; import { afterPages } from '../lists/after.mjs'; import { key, floorOf, near, number, findPlan, settled } from './match.lib.mjs';
const P = afterPages(read('project/read-price.json')[process.env.SET]), F = read('project/read-floors.json').homes, D = read('project/read-plans.json').filter((p) => !p.no_plan);
const bro = new Map(); for (const h of F) if (h.tag) bro.set(h.tag, [...(bro.get(h.tag) ?? []), h]);
const file = []; for (const p of P) if (p.error) file.push(`price page ${p.page} not read`);
const U = P.flatMap((p) => (p.units ?? []).map((u) => ({ u, p: p.page }))), models = P.flatMap((p) => p.models ?? []), cur = currencyRule(P.map((p) => p.currency), U.some((x) => x.u.price_sar != null)); file.push(...cur.file); for (const h of F) if (!h.tag) file.push(h.ask[0]);
if (!F.length && U.some((x) => x.u.unit)) file.push('no floor page of the brochure prints home numbers, so the numbers of the price list could not be checked against it'); // once, not on every home
// pictures of the PDF that could not be drawn (render.mjs and lib.mjs write these files): a question on the file, and on every home whose plan page is hit
const lost = fs.existsSync('project/pages') ? fs.readdirSync('project/pages').filter((f) => f.endsWith('-warnings.json')).flatMap((f) => read('project/pages/' + f).map((w) => ({ ...w, plan: f.startsWith('draw-') ? w.page : null }))) : []; file.push(...new Set(lost.map((w) => w.ask)));
const bare = {}; for (const { u } of U) if (u.unit) (bare[number(u.unit)] ??= new Set()).add(key(u.building, u.unit));

const homes = U.map(({ u, p }) => {
  const model = u.kind === 'model', ask = [...(u.ask ?? []), ...statusRule(u)], k = u.unit ? key(u.building, u.unit) : null;
  const h = { key: k, ...(model ? { kind: 'model', prices: u.prices } : {}), building: u.building, unit: u.unit, page: p, floor: floorOf(u.floor), floor_printed: u.floor, type: typ(u.unit_model), area: u.area_m2, bedrooms: u.bedrooms ?? null, bathrooms: u.bathrooms ?? null, price: u.price_sar, status: u.status === 'unknown' ? null : u.status, plan_page: null, no_plan: null, ask };
  for (const [f, w] of [['unit', 'unit number'], ['area', 'area'], ['price', 'price'], ['status', 'status']]) if ((h[f] == null || h[f] === '') && !ask.some((a) => a.startsWith(`no ${w}`) || a.startsWith(`${w}:`))) ask.push(`no ${w}`); // asked once
  // the brochure floor of this home. A model has no home number, so it cannot stand there
  const L = bro.get(k) ?? [], b = L.length === 1 ? L[0] : null; h.brochure = b && { floor: b.floor, type: b.type, area: b.area, ask: b.ask };
  if (F.length && !L.length && !model) ask.push('this number is not on the brochure floors'); if (L.length > 1) ask.push('this number stands on more than one brochure floor');
  let clash = false; if (b) {
    if (b.type && h.type && b.type !== h.type) { clash = true; ask.push(`type: price list ${h.type}, brochure ${b.type}`); }
    if (h.floor && b.floor !== 'unknown' && b.floor !== h.floor) { clash = true; ask.push(`floor: price list ${h.floor}, brochure ${b.floor}`); }
    if (b.area != null && h.area != null && !near(b.area, h.area)) ask.push(`area: price list ${h.area}, brochure ${b.area}`);
    if (!b.type && h.type && b.ask.length) ask.push('the type could not be checked against the brochure');
  }
  // the plan of this home
  const m = clash ? { no: 'price list and brochure disagree' } : findPlan({ unit: u.unit, building: u.building, onlyOne: !!u.unit && bare[number(u.unit)].size === 1, type: h.type ?? b?.type ?? null, floor: h.floor ?? (b?.floor !== 'unknown' ? b?.floor : null) ?? null, area: h.area ?? b?.area ?? null }, D);
  if (m.no) { h.no_plan = m.no; ask.push(`cannot match a plan: ${m.no}`); return h; }
  const on = D.find((p) => p.page === m.page), quiet = { type: ['no floor printed'], 'floor and area': ['no type printed'], 'home number': ['no floor printed', 'no type printed'] }[m.by] ?? [], asks = on.ask.filter((a) => !quiet.includes(a) && !settled(a, h)); // what the match did not need is no question for this home
  h.plan_page = m.page; h.plan_by = m.by; if (on.area != null && h.area != null && !near(on.area, h.area)) ask.push(`area: price list ${h.area}, plan ${on.area}`);
  if (asks.length) ask.push(`plan page ${m.page}: ${asks.join('; ')}`); for (const w of lost) if (w.plan === m.page) ask.push(`plan page ${m.page}: ${w.ask}`); return h;
});
const n = {}; for (const h of homes) if (h.key) n[h.key] = (n[h.key] ?? 0) + 1; for (const h of homes) if (n[h.key] > 1 && !h.ask.some((a) => /stands twice/.test(a))) h.ask.push('this number stands twice in the price list');
const priced = new Set(homes.map((h) => h.key)), used = new Set(homes.map((h) => h.plan_page));
const o = {
  homes, ...(models.length ? { models } : {}), file, cannot_match: homes.filter((h) => h.no_plan).map((h) => ({ home: h.key ?? (h.kind === 'model' ? `model ${h.type}` : null), reason: h.no_plan })),
  brochure_no_price: F.filter((h) => h.tag && !priced.has(h.tag)).map((h) => ({ home: h.tag, floor: h.floor, type: h.type, area: h.area, price: null, status: null, ask: ['no price or status given', ...h.ask] })),
  plans_unused: D.filter((p) => !used.has(p.page)).map((p) => ({ page: p.page, type: p.type, floors: p.floors })), plans_asked: D.filter((p) => p.ask.length).map((p) => ({ page: p.page, ask: p.ask })),
};
write('project/project.json', o);
console.log(homes.length, 'priced homes,', homes.filter((h) => h.plan_page).length, 'with a plan,', o.cannot_match.length, 'cannot match,', homes.filter((h) => h.ask.length).length, 'asked;', o.brochure_no_price.length, 'brochure homes without a price;', o.plans_unused.length, 'plans unused;', o.plans_asked.length, 'plan pages asked; file:', file.join(' / '));

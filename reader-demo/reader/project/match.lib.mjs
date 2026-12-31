// Small shared rules for home numbers, floors and plan pages. No AI, no files. Used by match.mjs and lists/after.mjs.
/** any printed text -> the same letters and digits (Arabic digits become 0-9) */
export const plain = (s) => String(s ?? '').normalize('NFKC').replace(/[٠-٩]/g, (c) => c.charCodeAt(0) - 0x660).trim();
/** "عمارة B", "Building B", "B" -> "B" */
export const building = (s) => plain(s).replace(/building|block|bldg|tower|مبنى|المبنى|عمارة|العمارة|برج|بلوك|رقم|no\.?|#/gi, '').replace(/[\s:.\-]/g, '').toUpperCase();
/** the full number of a home: building and unit number in one form */
export const key = (b, u) => { const t = plain(u).replace(/\s/g, '').replace(/[–—_/]/g, '-').toUpperCase(), B = building(b); return t.includes('-') ? t : B ? `${B}-${t}` : t; };
const FL = [['basement', /basement|قبو|بدروم/i], ['ground', /ground|رضي|^G$/i], ['roof_or_annex', /roof|annex|penthouse|ملحق|سطح|روف|بنتهاوس/i], ['first', /first|(?:^|\s)(?:ال)?[اأ]ول|^1(st)?$/i], ['second', /second|ثاني|^2(nd)?$/i], ['third', /third|ثالث|^3(rd)?$/i], ['fourth_or_higher', /fourth|fifth|sixth|seventh|eighth|ninth|tenth|رابع|خامس|سادس|سابع|ثامن|تاسع|عاشر|^[4-9]|^\d\d/i]];
/** a printed floor -> one of the floor names of the reader, null when no word (or more than one) fits. "الدور 1" is read as "1"; the 12th floor ("الثاني عشر") is not the second (27 Dec 2026) */
export const floorOf = (s) => { const t = plain(s).replace(/^(?:ال)?(?:دور|طابق)\s*(?=\d)|^(?:floor|level)\s*(?=\d)/i, ''), m = FL.filter(([, r]) => r.test(t)); return /عشر/.test(t) ? 'fourth_or_higher' : m.length === 1 ? m[0][0] : null; };
/** a home number as it stands on a plan or in a list, without plain words, "05" = "5", "B-1" = "B1" ("1-1" stays apart from "11") */
export const number = (u) => key('', plain(u).replace(/unit|villa|apartment|apt|flat|house|home|الوحدة|وحدة|فيلا|شقة|شقه|منزل|رقم|\bno\.?|#/gi, '').replace(/[:.]/g, '')).replace(/([^\d-])-(?=\d)/g, '$1').replace(/^0+(?=\d)/, '');
/** two areas that are the same but for rounding or 1% */
export const near = (a, b) => Math.abs(a - b) <= 0.01 * Math.max(a, b);

/**
 * Fix 2 (27 Dec 2026). Which plan page shows this home? Only PRINTED values count, in this order:
 *   1. the plan page prints the number of the home    2. the type (with the floor, when the plan names one)    3. the floor together with the area
 * Exactly ONE page must fit. Two pages, no page or a value that contradicts = no match, with the reason and both values. Never the order of the pages, never a guess.
 * h: {unit, building, onlyOne: no other home of the list has this number, type, floor, area}
 * D: the plan pages {page, type, floors[], area, units[]}   ->  {page, by} or {no: reason}
 */
export function findPlan(h, D) {
  const L = (P) => P.map((p) => p.page).join(', '), list = (p) => p.floors.join('+') || 'no floor', off = (p) => h.area != null && p.area != null && !near(h.area, p.area), prints = (p) => (p.units ?? []).flatMap((u) => [u, ...String(u).split(/[,،;&+]|\s[–-]\s/)]).map(number).filter(Boolean);
  // 1. the home number
  const own = h.unit ? [number(key(h.building, h.unit)), ...(h.onlyOne ? [number(h.unit)] : [])] : [], N = D.filter((p) => prints(p).some((u) => own.includes(u)));
  if (N.length > 1) return { no: `this home number stands on ${N.length} plans (pages ${L(N)})` };
  if (N.length) {
    const p = N[0], c = [h.type && p.type && h.type !== p.type && `type: price list ${h.type}, plan ${p.type}`, h.floor && p.floors.length && !p.floors.includes(h.floor) && `floor: price list ${h.floor}, plan ${list(p)}`].filter(Boolean);
    return c.length ? { no: `plan page ${p.page} prints this home number, but not the same ${c.join(' and ')}` } : { page: p.page, by: 'home number' };
  }
  // a plan that prints other home numbers is not the plan of this home
  const O = D.filter((p) => !h.unit || !prints(p).length), others = D.filter((p) => !O.includes(p));
  // 2. the type
  const same = h.type ? O.filter((p) => p.type === h.type) : [];
  if (same.length) {
    const on = h.floor ? same.filter((p) => p.floors.includes(h.floor)) : [];
    if (on.length === 1) return { page: on[0].page, by: 'type and floor' };
    if (on.length) return { no: `${on.length} plans carry type ${h.type} on this floor (pages ${L(on)})` };
    if (h.floor && same.every((p) => p.floors.length)) return { no: `type ${h.type} has a plan only for ${same.map(list).join(', ')} (page ${L(same)}), this home is on the ${h.floor} floor` };
    // no floor to compare: the type alone is enough only when one single plan carries it and its area does not say no
    if (same.length > 1) return { no: `${same.length} plans carry type ${h.type} (pages ${L(same)}) and no floor tells them apart` };
    return off(same[0]) ? { no: `the only plan of type ${h.type} (page ${same[0].page}) prints another area: price list ${h.area}, plan ${same[0].area}` } : { page: same[0].page, by: 'type' };
  }
  // 3. the floor together with the printed area. A plan of another printed type is out
  const F = h.floor && h.area != null ? O.filter((p) => p.floors.includes(h.floor) && p.area != null && !off(p) && !(h.type && p.type)) : [], exact = F.filter((p) => p.area === h.area), fit = exact.length ? exact : F;
  if (fit.length === 1) return { page: fit[0].page, by: 'floor and area' };
  if (fit.length) return { no: `${fit.length} plans have this floor and area (pages ${L(fit)})` };
  if (h.type) return { no: `no plan page of type ${h.type}${others.some((p) => p.type === h.type) ? ` for this home number (page ${L(others.filter((p) => p.type === h.type))} prints other home numbers)` : ''}` };
  const missing = [!h.floor && 'floor', h.area == null && 'area'].filter(Boolean);
  return { no: missing.length ? `no type printed anywhere, and no ${missing.join(' and no ')} to compare` : `no type printed anywhere, and no plan has this floor (${h.floor}) with this area (${h.area})` };
}
/** a doubt about the title of a plan that is no question for this home: only one of the two readings saw the area and the price list prints the same one, or the doubt is about a floor and the home names none (or the same one) */
export function settled(ask, h) {
  const area = ask.match(/^area: the readings differ \((\S+) \/ (\S+)\)$/), fl = ask.match(/^floors: the readings differ \((.*) \/ (.*)\)$/);
  if (area) { const n = area.slice(1).filter((x) => x !== 'null').map(Number); return n.length === 1 && h.area != null && near(n[0], h.area); }
  return fl ? fl.slice(1).join(',').split(',').filter((x) => x.trim()).every((x) => !h.floor || x.trim() === h.floor) : false;
}
/** Fix 5 (27 Dec 2026): a number of bedrooms or bathrooms that the price list prints and the plan of the home does not show is asked with both numbers. plan = the answer of the unit plan reader for the plan page of this home */
export const roomsAgainst = (h, plan) => ['bedrooms', 'bathrooms'].filter((k) => h[k] != null && Number.isInteger(plan?.counts_drawing[k]) && plan.counts_drawing[k] !== h[k]).map((k) => `${k}: price list ${h[k]}, plan ${plan.counts_drawing[k]}`);

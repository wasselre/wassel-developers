// The decision, in code only: what is saved, what goes on the missing list, and which warnings the employee sees.
const show = (c) => `${c.main}+${c.maid}`;
const same = (a, b) => a.main === b.main && a.maid === b.maid;
const BASIN_NAME = /powder|wash\s?-?(basin|area|stand|lobby)|basin|vanity|lavabo|مغسل|مغاسل/i, TOILET_NAME = /bath|toilet|\bw\.?\s?c\b|t\s?&\s?b|حمام|دور[ةه]\s*(ال)?مي|د\.\s?م/i;

/** One count of one floor: the toilet makes the bathroom, a washbasin room never does. */
export function tally(answer, size) {
  if (!answer) return null;
  const s = answer.spaces, toilet = (x) => x.bowl === 'seen' || x.bowl === 'covered';
  const list = s.map((x, i) => {
    const to = x.way_to >= 1 && x.way_to !== i + 1 ? s[x.way_to - 1] : null, basinRoom = BASIN_NAME.test(x.name) && !/bath|toilet|w\.?c|حمام|دور/i.test(x.name);
    let is = 'no';
    if (to && toilet(to) && to.way_to !== i + 1) is = x.bowl === 'seen' && !basinRoom ? 'unsure' : 'no'; // the washbasin room of that toilet
    else if (x.bowl === 'seen') is = 'yes';
    else if (x.bowl === 'covered') is = basinRoom ? 'no' : 'yes';
    else if (x.bowl === 'unsure') is = TOILET_NAME.test(x.name) && !basinRoom && !to ? 'yes' : 'unsure'; // the printed name settles a shape that is hard to see
    else if (TOILET_NAME.test(x.name) && !basinRoom) is = 'unsure'; // printed as a toilet, none seen
    // a toilet with no washbasin, and no washbasin room leading to it, is often a washbasin taken for a toilet
    // fix 3 (26 Dec 2026): a room PRINTED as a bathroom or toilet ends that doubt
    const odd = x.bowl === 'seen' && is === 'yes' && !x.basin && !(TOILET_NAME.test(x.name) && !basinRoom) && !s.some((k) => k.way_to === i + 1);
    return { x: x.x, y: x.y, name: x.name, staff: x.staff, is, odd };
  });
  // two counted bathrooms very close together: one of them may be the washbasin room of the other
  if (size) for (const p of list) for (const q of list) if (p !== q && p.is === 'yes' && q.is === 'yes' && Math.hypot(p.x - q.x, p.y - q.y) < 0.065 * Math.max(size.width, size.height)) p.close = true;
  const n = (f) => list.filter(f).length;
  return { main: n((q) => q.is === 'yes' && !q.staff), maid: n((q) => q.is === 'yes' && q.staff), unsure: n((q) => q.is === 'unsure'), odd: n((q) => q.odd), close: n((q) => q.close), cut_off: answer.cut_off, poor: answer.drawing_too_poor, list };
}
export const needsThird = (A, B) => A && B && (!same(A, B) || A.unsure > 0 || B.unsure > 0 || A.odd > 0 || B.odd > 0 || A.close > 0 || B.close > 0);

/** The places the two counts see differently, for the zoomed windows of the third count. size = the floor picture. */
export function disputed(A, B, size) {
  const far = 0.07 * Math.max(size.width, size.height), out = [];
  const put = (p) => { if (!out.some((q) => Math.hypot(p.x - q.x, p.y - q.y) < 1.5 * far)) out.push({ x: p.x, y: p.y }); };
  for (const [P, Q] of [[A, B], [B, A]]) for (const p of P.list) {
    if (p.is === 'no') continue;
    const q = Q.list.filter((k) => Math.hypot(p.x - k.x, p.y - k.y) < far).sort((m, n) => (n.is === p.is) - (m.is === p.is) || Math.hypot(p.x - m.x, p.y - m.y) - Math.hypot(p.x - n.x, p.y - n.y))[0];
    if (p.is === 'unsure' || p.odd || p.close || !q || q.is !== p.is || q.staff !== p.staff) put(p);
  }
  if (!out.length) for (const p of [...A.list, ...B.list]) if (p.is !== 'no') put(p);
  return out.slice(0, 3);
}

/** One floor from two or three counts. */
export function settle(A, B, C) {
  if (!A || !B) return { n: null, block: 'a count is missing' };
  if (A.cut_off && B.cut_off) return { n: null, block: 'the cut-out does not hold the whole drawing' };
  const poor = A.poor || B.poor, edge = A.cut_off || B.cut_off ? 'one count thinks the drawing is cut off' : null;
  if (poor) return { n: null, block: 'the drawing is too poor to read' };
  if (!needsThird(A, B)) return { n: { main: A.main, maid: A.maid }, warn: edge };
  if (!C || C.poor) return { n: null, block: `the two counts differ or are unsure, ${show(A)} and ${show(B)}` };
  const said = `${show(A)}, ${show(B)}, ${show(C)}`;
  const agree = [A, B].filter((x) => same(x, C)).length;
  if (same(A, B) && agree === 2) return { n: { main: C.main, maid: C.maid }, warn: C.unsure ? 'a place that may be one more bathroom' : A.odd && B.odd && C.odd ? 'a toilet is counted in a room without a washbasin; it may be the washbasin itself' : edge };
  if (C.unsure) return { n: null, block: `three counts do not settle it: ${said}, and a place may be one more bathroom` };
  if (agree === 1) return { n: { main: C.main, maid: C.maid }, warn: `two of three counts agree: ${said}` };
  // A and B left the same place open and the third count, with the enlarged windows, settled it
  const open = (x) => x.unsure >= C.main + C.maid - x.main - x.maid && C.main >= x.main && C.maid >= x.maid;
  if (open(A) && open(B)) return { n: { main: C.main, maid: C.maid }, warn: `the first two counts were unsure, the third settled it: ${said}` };
  return { n: null, block: `three counts do not agree: ${said}` };
}

const STAFF = /maid|driver|servant|housekeep|عامل|خادم|سائق/i, listedBaths = (t) => t.split(/[,،;؛|\n]/).filter((w) => TOILET_NAME.test(w) && !(BASIN_NAME.test(w) && !/bath|toilet|w\.?c|حمام|دور/i.test(w)));

export function decide(loc, levels, problems = []) {
  const blocks = [...problems], warnings = [], notes = [];
  const lv = (l, i) => `drawing ${i + 1} (${l.title || l.level})`;
  if (!loc.home_found || !loc.floors.length) blocks.push('no floor plan of this home was found on the page');
  if (loc.choices_drawn) warnings.push('the page offers more than one layout for the same level; the first one was counted');
  if (loc.later_change_drawn) notes.push('the page also shows a possible later extension; it was not counted');
  if (loc.floors.some((f) => f.several_homes)) warnings.push('the drawing shows several homes; check that only this home was counted');
  if (loc.levels_without_drawing.length) blocks.push(`no plan for: ${loc.levels_without_drawing.join(', ')}`);
  const named = loc.floors.map((f) => f.level).filter((x) => !['unknown', 'annex_or_roof'].includes(x));
  if (new Set(named).size < named.length) blocks.push('two drawings carry the same level');
  const has = (x) => loc.floors.some((f) => f.level === x);
  if (has('ground') && !has('first') && (has('second') || has('third'))) blocks.push('no plan for the first floor');
  if (loc.floors.filter((f) => f.level === 'annex_or_roof').length > 1 || (has('single_floor') && loc.floors.length > 1) || (has('unknown') && loc.floors.length > 1)) warnings.push('check that no level was counted twice');
  let total = levels.length ? { main: 0, maid: 0 } : null;
  levels.forEach((l, i) => {
    const s = settle(l.A, l.B, l.C); l.settled = s.n;
    if (s.block) { blocks.push(`${lv(l, i)}: ${s.block}`); total = null; } else if (s.warn) warnings.push(`${lv(l, i)}: ${s.warn}`);
    if (total && s.n) { total.main += s.n.main; total.maid += s.n.maid; }
    if (s.n) {
      if (STAFF.test(l.printed_rooms ?? '') && !s.n.maid) l.staffRoomNoBath = true;
    }
  });
  // over the whole home: brochures sometimes print a room under another level's list
  const listed = levels.reduce((n, l) => n + listedBaths(l.printed_rooms ?? '').length, 0);
  if (total && listed > total.main + total.maid) warnings.push(`the printed room lists name ${listed} bathrooms, ${total.main + total.maid} counted`);
  if (total && !total.maid && levels.some((l) => l.staffRoomNoBath)) warnings.push("a maid's or driver's room is printed, but no bathroom of its own was counted");
  const T = loc.written_total.number;
  if (T !== null && T > 0) {
    // A written total may leave the maid's or driver's bathroom out (T = main) or hold it (T = main + maid).
    if (!Number.isInteger(T)) return { saved: null, drawn: total, blocks: [...blocks, `the written total ${T} is not a whole number`], warnings, notes };
    const fits = total && (total.main === T || total.main + total.maid === T);
    const saved = fits ? { ...total } : { main: T, maid: total ? total.maid : 0 };
    if (!fits) warnings.push(`written total ${T}, but the drawing count is ${total ? show(total) : 'not settled'}`);
    else if (saved.maid && saved.main === T) notes.push(`the written total ${T} leaves out ${saved.maid} maid or driver bathroom`);
    for (const x of blocks) warnings.push(`check: ${x}`);
    return { saved, drawn: total, blocks: [], warnings, notes };
  }
  if (total && total.main + total.maid === 0) blocks.push('no bathroom was counted');
  return { saved: blocks.length ? null : total, drawn: total, blocks, warnings, notes };
}

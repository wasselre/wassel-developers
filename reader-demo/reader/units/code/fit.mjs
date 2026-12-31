// Fix 1, unit plans (26 Dec 2026). Pure arithmetic and word rules, no AI call.
// 1. Does a printed size fit what is drawn? The AI only marks the inner walls in pixels; the scale and the comparison are done here.
// 2. Does the title's bedroom number ("3 Bedroom Floor Plan") fit the counted bedrooms?   3. Do the printed m2 and ft2 go together?
import { SETTINGS_V2 as S } from '../../settings.mjs';
const med = (v) => { const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const wide = (b) => b[2] - b[0], high = (b) => b[3] - b[1], area = (b) => wide(b) * high(b), r1 = (x) => Math.round(x * 10) / 10;
export const okBox = (b) => Array.isArray(b) && b.length === 4 && b.every((x) => Number.isFinite(x)) && wide(b) > 4 && high(b) > 4;
/** how far a printed number lies outside the drawn range, as a share of the smaller one: 0.35 = one is 35% larger than the other */
const off = (p, lo, hi, half = 0) => (p + half < lo ? lo / (p + half) - 1 : p - half > hi ? (p - half) / hi - 1 : 0); // half: the print is rounded, 2 m2 may be 1.5 to 2.5
/** The drawn reach of a room in pixels. A room that is no plain rectangle has a range: from its main part to its full reach (both widths of an
 *  L-shape, a bedroom with or without its wardrobe niche, a majlis with or without the hall it is open to). */
function reach(mark) {
  const w = mark.whole, m = okBox(mark.main) && mark.shape !== 'rectangle' ? mark.main : w;
  if (mark.shape === 'niche' && S.NICHE_SIDE === 'longest') return { x: [wide(w), wide(w)], y: [high(w), high(w)], a: [area(w), area(w)] };
  if (mark.shape === 'niche' && S.NICHE_SIDE === 'bed') return { x: [wide(m), wide(m)], y: [high(m), high(m)], a: [area(m), area(m)] };
  const s = (p, q) => [Math.min(p, q), Math.max(p, q)];
  return { x: s(wide(w), wide(m)), y: s(high(w), high(m)), a: s(area(w), area(m)) };
}
/** pixels per metre as this one room gives it, or null. print = {size: [long, short] | null, m2} */
function scaleOfRoom(print, mark) {
  const w = wide(mark.whole), h = high(mark.whole);
  if (print.size) { const [a, b] = print.size, k = [[w / a, h / b], [w / b, h / a]].sort((p, q) => Math.abs(Math.log(p[0] / p[1])) - Math.abs(Math.log(q[0] / q[1])))[0]; return Math.sqrt(k[0] * k[1]); }
  return print.m2 > 0 ? Math.sqrt((w * h) / print.m2) : null;
}
/** The floor's scale: the middle value over its rooms. ok only with 3 rooms or more, most of them close to it.
 *  Tried in this order: sure plain rectangles, all plain rectangles, then L-shapes and niches too, then open rooms by their main part. */
export function floorScale(list) {
  const use = list.filter((q) => q.mark && okBox(q.mark.whole) && (q.print.size || q.print.m2 > 0)), is = (...t) => (q) => t.includes(q.mark.shape);
  const main = (q) => (q.mark.shape === 'open' && okBox(q.mark.main) ? { ...q, mark: { ...q.mark, whole: q.mark.main } } : q);
  let best = { ok: false, n: 0, px: null, close: 0 };
  for (const set of [use.filter((q) => is('rectangle')(q) && !q.mark.unsure), use.filter(is('rectangle')), use.filter(is('rectangle', 'l_shape', 'niche')), use.map(main)]) {
    const v = set.map((q) => scaleOfRoom(q.print, q.mark)).filter((x) => x > 0); if (v.length < 3) { if (v.length > best.n) best = { ok: false, n: v.length, px: null, close: 0 }; continue; }
    const px = med(v), close = v.filter((x) => Math.abs(Math.log(x / px)) < 0.16).length, got = { ok: close >= 3 && close * 2 >= v.length, n: v.length, px, close }; // 0.16: about 17% per side
    if (got.ok) return got; best = got;
  }
  return best;
}
/** printed against drawn for one room: {off, drawn: 'about 4.0 x 2.9 m'} */
export function fit(print, mark, px) {
  if (!mark || !okBox(mark.whole) || !(px > 0)) return null;
  const r = reach(mark), X = r.x.map((v) => v / px), Y = r.y.map((v) => v / px), A = r.a.map((v) => v / px / px);
  const w = r1(X[1]), h = r1(Y[1]), drawn = `about ${Math.max(w, h)} x ${Math.min(w, h)} m (${r1(A[1])} m2)`;
  // the room itself, without the open space or the leg round it: only for the question to the employee
  const pw = r1(X[0]), ph = r1(Y[0]), part = A[0] < 0.97 * A[1] ? `about ${Math.max(pw, ph)} x ${Math.min(pw, ph)} m (${r1(A[0])} m2)` : null;
  const said = print.size ? print.size[0] * print.size[1] : print.m2, near = part && Math.abs(said - A[0]) < Math.abs(said - A[1]) ? `the room itself is drawn ${part}` : `it is drawn ${drawn}`; // fix 5: the drawn size that is nearest to the print
  if (print.size) { const [a, b] = print.size, d = [Math.max(off(a, ...X), off(b, ...Y)), Math.max(off(b, ...X), off(a, ...Y))]; return { off: Math.min(...d), drawn, part, near, metres: [Math.max(X[1], Y[1]), Math.min(X[1], Y[1])], m2: A[1] }; }
  return print.m2 > 0 ? { off: off(print.m2, ...A, print.whole_m2 ? 0.5 : 0), drawn, part, near, metres: [Math.max(X[1], Y[1]), Math.min(X[1], Y[1])], m2: A[1] } : null;
}

// the title's own number of bedrooms. "Bedroom 3" is a room, not a number; Arabic counts only "غرف نوم" (a flat of "5 غرف" counts its living rooms too)
const NUM = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, 'ثلاث': 3, 'أربع': 4, 'اربع': 4, 'خمس': 5, 'ست': 6, 'سبع': 7 };
const EN = /(?<!(?:level|floor|type|unit|villa|block|building|phase|model)\s*[-:]?\s*)\b(\d{1,2}|one|two|three|four|five|six|seven|eight)\s*[- ]?\s*(?:bed\s?-?rooms?|beds?|b\/?r|bhk)\b/i, AR = /(\d{1,2}|ثلاث|أربع|اربع|خمس|ست|سبع)\s*غرف\s*(?:ال)?نوم/, STUDIO = /\bstudio\b|[اإ]ستوديو|ستوديو|[اإ]ستديو/i;
export function titleBedrooms(titles) {
  const got = []; for (const t of new Set(titles.filter(Boolean))) {
    if (STUDIO.test(t)) { got.push({ n: 0, words: t.trim(), studio: true }); continue; }
    const m = EN.exec(t) ?? AR.exec(t); if (m) got.push({ n: /^\d/.test(m[1]) ? Number(m[1]) : NUM[m[1].toLowerCase()], words: t.trim() });
    else if (/غرفتي(?:ن)?\s*(?:ال)?نوم/.test(t)) got.push({ n: 2, words: t.trim() }); else if (/غرفة\s*نوم\s*واحدة/.test(t)) got.push({ n: 1, words: t.trim() });
  }
  return got;
}
/** printed m2 against printed ft2, only rounding allowed: both numbers are rounded to their last printed digit */
export function m2AgainstFt2(m2, ft2) {
  if (!(m2 > 0) || !(ft2 > 0)) return null;
  const step = (x) => 0.5 * 10 ** -(String(x).split('.')[1]?.length ?? 0), k = 0.09290304, lo = (ft2 - step(ft2)) * k, hi = (ft2 + step(ft2)) * k;
  const gap = Math.max(0, lo - (m2 + step(m2)), m2 - step(m2) - hi);
  return { as_m2: r1(ft2 * k), fits: gap <= S.FT2_SLACK * m2 + 1e-9 };
}
/** rooms without any printed name (nothing, or only a number the reader could not look up) */
export const unnamed = (rooms) => { const no = rooms.filter((r) => /^[\s\d.,#()-]*$/.test(r.name ?? '') && !['bathroom', 'balcony'].includes(r.type)); return { no: no.length, of: rooms.length, share: rooms.length ? no.length / rooms.length : 0 }; };

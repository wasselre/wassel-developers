// Fix 5, unit plans (27 Dec 2026): two numbers for one thing are never chosen in silence. Pure rules and words, no AI call: only numbers the readings already hold.
// a) a room's label against its measuring lines   b) printed square metres against length x width, and against the printed list   c) one reading against another
// d) printed against drawn: a doubted size, and several places that share one open space
// Not here: two drawings of the same floor. Our instruction LOCATE gives each level once, so the second drawing is in no saved answer (0 of 326); that needs another instruction, not code.
import { SETTINGS_V2 as S } from '../../settings.mjs';
const r1 = (x) => Math.round(x * 10) / 10, digit = (x) => 0.5 * 10 ** -(String(x).split('.')[1]?.length ?? 0); // half of the last printed digit
const m = (size) => `${size.join(' x ')} m`, PLACE = { written: 'in its label', legend: 'in the list', lines: 'at its measuring lines' };
/** The same size: 1 or 2 cm is rounding. Both sizes stand long side first, so 4 x 5 and 5 x 4 are the same. */
export const sameSize = (a, b) => [0, 1].every((i) => Math.abs(a[i] - b[i]) < 0.025);
/** The same square metres: 24 may be 23.6 or 24.4 */
export const sameM2 = (a, b) => Math.abs(a - b) <= Math.max(digit(a), digit(b)) + 1e-9;

/** The room as the question names it. When several rooms of the floor carry the same name, its place in the drawing says which one is meant. size: the floor picture */
export function roomWords(r, rooms, size) {
  const n = r.name || r.type; if (rooms.filter((x) => (x.name || x.type) === n).length < 2) return n;
  const part = (v, all, words) => words[v < all / 3 ? 0 : v > (2 * all) / 3 ? 2 : 1], at = [part(r.y, size.height, ['top', '', 'bottom']), part(r.x, size.width, ['left', '', 'right'])].filter(Boolean).join(' ');
  return `the ${n} ${at ? `at the ${at}` : 'in the middle'}`;
}
/** a and c: what the readings copied for one room, when it is not all the same. reads: [{size: [long, short] | null, m2, from}]. doubt: the size is asked already.
 *  Without a doubt (two readings agree) another number counts only when it was copied from ANOTHER place of the page: that is a second print and not a slip of one reading.
 *  Gives {text, places}; places = true: the page itself prints two sizes. null = nothing to show. */
export function twoReads(reads, doubt) {
  const different = (of, same) => reads.reduce((L, q) => (of(q) && !L.some((x) => same(of(x), of(q))) ? [...L, q] : L), []);
  const sizes = different((q) => q.size, sameSize), areas = different((q) => (q.m2 > 0 ? q.m2 : null), sameM2), places = new Set(sizes.map((q) => q.from)).size > 1;
  if (sizes.length > 1 && (doubt || places)) return { places, text: places ? `prints ${sizes.map((q) => `${m(q.size)} ${PLACE[q.from] ?? ''}`.trim()).join(' and ')}` : `was read ${sizes.map((q) => m(q.size)).join(' and ')}` };
  return areas.length > 1 && doubt ? { places: false, text: `was read ${areas.map((q) => `${q.m2} m2`).join(' and ')}` } : null;
}
/** Fix 7: sizes a reading was not sure of, in one question. list: [[words for the room, [long, short] or null, square metres], ...]; rooms with the same words and the same size are named once */
export const doubtText = (list) => {
  const rooms = new Map(); for (const [what, size, m2] of list) { const t = `${what.replace(/^(the )?other(?= |$)/, (_, the) => `${the ?? 'a '}space without a name`)} (${size ? m(size) : `${m2} m2`}`; rooms.set(t, (rooms.get(t) ?? 0) + 1); }
  const L = [...rooms].map(([t, n]) => `${t}${n > 1 ? `, ${n} rooms` : ''})`), one = list.length === 1;
  return `size: not sure of the printed size${one ? '' : 's'} of ${L.length > 1 ? `${L.slice(0, -1).join(', ')} and ` : ''}${L.at(-1)}: ${one ? 'is it' : 'are they'} right?`;
};
/** b: length x width and square metres that do not go together */
export const sidesAndM2 = (size, m2) => `prints ${m(size)} (= ${r1(size[0] * size[1])} m2) and ${m2} m2`;

/** b: the one balcony or terrace of a home and the one balcony area of the printed panel. Gives the question, null when they agree (or one of them is not printed) */
export function balconyPanel(r, panel, farApart) {
  if (r.area_printed > 0) return sameM2(r.area_printed, panel) ? null : `prints ${r.area_printed} m2 on the drawing and ${panel} m2 in the printed list`;
  return r.size && farApart(r.size, panel) ? sidesAndM2(r.size, panel) : null;
}

/** d: places that are named in ONE open space cannot print more square metres together than the whole space has. list: the rooms of the size check with their marks, px: pixels per metre */
export function tooMuchForOneSpace(list, px, limit = S.OPEN_SPACE_LIMIT) {
  if (typeof limit !== 'number' || !(px > 0)) return []; // null = this check is switched off
  const groups = [], near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 0.6 * px); // the same space, marked twice: every wall within 60 cm
  for (const q of list) { if (q.mark?.shape !== 'open' || !q.mark.whole) continue; const g = groups.find((x) => near(x[0].mark.whole, q.mark.whole)); if (g) g.push(q); else groups.push([q]); }
  return groups.filter((g) => g.length > 1).map((g) => {
    const b = g[0].mark.whole, w = (b[2] - b[0]) / px, h = (b[3] - b[1]) / px, printed = g.reduce((a, q) => a + (q.print.m2 > 0 ? q.print.m2 : q.print.size[0] * q.print.size[1]), 0);
    return { rooms: g, printed: r1(printed), drawn: `about ${r1(Math.max(w, h))} x ${r1(Math.min(w, h))} m (${r1(w * h)} m2)`, over: printed / (w * h) - 1 };
  }).filter((x) => x.over > limit);
}

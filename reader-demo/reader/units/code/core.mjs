import { draw, darken } from './render.mjs';
const { LOCATE, TEXT, FLOOR_A, FLOOR_B, FLOOR_C, SIZES, MEASURE, TYPES, COUNTED } = await import(process.env.OLD_PROMPTS === '1' ? './prompts-old.mjs' : './prompts.mjs');
import { tally, needsThird, disputed, settle } from './rule.mjs';
import { sizeCheck, printText } from './sizecheck.mjs';
import { titleBedrooms, m2AgainstFt2, unnamed } from './fit.mjs';
import { roomWords, twoReads, sidesAndM2, balconyPanel, doubtText } from './both.mjs';
import { SETTINGS_V2 as S2, INSTR } from '../../settings.mjs';
const clamp = (x) => Math.max(0, Math.min(1, x)), r2 = (x) => Math.round(x * 100) / 100;
const PLURAL = { bedroom: 'bedrooms', bathroom: 'bathrooms' }, countKey = (t) => PLURAL[t] ?? t;
const bathNote = (r) => (r.has_list && r.list.bathrooms !== null ? r.bathrooms_hold : null);
const typesCounted = TYPES.filter((t) => !['balcony', 'studio', 'other'].includes(t));
const onlyRoom = (r) => r.type === 'other' && r.type_unsure && /^\s*(room|غرفة|غرفه)\s*$/i.test(r.name ?? ''); // a yard room called only ROOM: not a bedroom, but ask
const clash = (r) => (r?.drawn_as ?? '').trim();
const all = async (list) => { const r = await Promise.allSettled(list); const bad = r.find((x) => x.status === 'rejected'); if (bad) throw bad.reason; return r.map((x) => x.value); };

/** Value of two or three readings: {value, unsure, asked}. eq works on JSON text. */
function vote(vals, flagged = [], both = false) {
  const s = vals.map((v) => JSON.stringify(v ?? null));
  if (s[0] === s[1]) return { value: vals[0] ?? null, unsure: both ? !!(flagged[0] && flagged[1]) : !!(flagged[0] || flagged[1]), asked: false, why: flagged[0] && flagged[1] ? 'both_flag' : flagged[0] || flagged[1] ? 'one_flag' : 'clean' };
  if (s.length > 2) for (const i of [0, 1]) if (s[i] === s[2]) return { value: vals[i] ?? null, unsure: true, asked: false, why: flagged[i] || flagged[2] ? '2of3_flag' : '2of3' };
  return { value: null, unsure: true, asked: true, why: 'differ' };
}
/** Length x width against the printed m2. A room with a passage or niche has MORE m2 than its main lines, so the two sides of the limit differ. */
export const OVER = 0.15, UNDER = 0.35;
export const farApart = (size, area) => { if (!size || !(area > 0)) return false; const d = (size[0] * size[1]) / area - 1; return d > OVER || d < -UNDER; };
const sizeOf = (r) => (r && r.length > 0 && r.width > 0 ? [r2(Math.max(r.length, r.width)), r2(Math.min(r.length, r.width))] : null);
const areaOf = (r) => (r && r.area > 0 ? r2(r.area) : null);
const doubted = (q) => (S2.KEEP_SIZE_DOUBTS === 'any' ? [q.a, q.b, q.c].some((g) => g?.size_unsure) : !!(q.a?.size_unsure && q.b?.size_unsure)); // fix 7: did a reading doubt this size?

/** One reading of one floor in plain form. */
function plain(ans, size) {
  const t = tally({ spaces: ans.wash.map((w) => ({ ...w, staff: false })), cut_off: ans.cut_off, drawing_too_poor: ans.drawing_too_poor }, size);
  const rooms = [...ans.rooms.map((r) => ({ ...r })), ...ans.wash.map((w, i) => ({ ...w, type: t.list[i].is === 'no' ? 'other' : 'bathroom', type_unsure: t.list[i].is === 'unsure', washroom: true, no_toilet: t.list[i].is === 'no' }))];
  const counts = Object.fromEntries(typesCounted.map((k) => [k, rooms.filter((r) => r.type === k && !r.washroom).length]));
  return { t, rooms, counts, doubt: Object.fromEntries(typesCounted.map((k) => [k, rooms.some((r) => (r.type === k && r.type_unsure && !r.washroom) || (k === 'bedroom' && onlyRoom(r)))])), balconies: rooms.filter((r) => r.type === 'balcony').length };
}
/** Pairs the rooms of two readings: same type, nearest first. */
function pairs(A, B, size) {
  const far = 0.16 * Math.max(size.width, size.height), c = [];
  A.forEach((a, i) => B.forEach((b, j) => { const d = Math.hypot(a.x - b.x, a.y - b.y); if (a.type === b.type && d < far) c.push([d, i, j]); }));
  const pa = new Map(), used = new Set();
  for (const [, i, j] of c.sort((p, q) => p[0] - q[0])) if (!pa.has(i) && !used.has(j)) { pa.set(i, j); used.add(j); }
  return { pa, lone: B.map((_, j) => j).filter((j) => !used.has(j)) };
}

async function windows(file, box, cut, places, halfShare = 0.13) {
  const half = halfShare * Math.max(cut.width, cut.height), wins = [];
  for (const p of places) {
    const w = [p.x - half, p.y - half, p.x + half, p.y + half].map((v, j) => clamp(v / (j % 2 ? cut.height : cut.width)));
    if (w[2] - w[0] < 0.02 || w[3] - w[1] < 0.02) continue;
    const g = await darken(await draw(file, [box[0] + w[0] * (box[2] - box[0]), box[1] + w[1] * (box[3] - box[1]), box[0] + w[2] * (box[2] - box[0]), box[1] + w[3] * (box[3] - box[1])], 900, 1000));
    wins.push({ ...g, label: `Window${p.no ? ` for room ${p.no}` : ''}, picture 1 from x ${Math.round(w[0] * cut.width)} to ${Math.round(w[2] * cut.width)}, y ${Math.round(w[1] * cut.height)} to ${Math.round(w[3] * cut.height)}:` });
  }
  return wins;
}

async function readFloor(ask, h, f, i, n, page, file, pages, files) {
  const lp = f.legend_picture >= 1 && pages?.[f.legend_picture - 1] ? f.legend_picture - 1 : null, own = lp === null || files[lp] === file;
  const share = (b, m, pg = page) => { const mx = Math.max(m * (b[2] - b[0]), 0.01 * pg.width), my = Math.max(m * (b[3] - b[1]), 0.01 * pg.height); return [clamp((b[0] - mx) / pg.width), clamp((b[1] - my) / pg.height), clamp((b[2] + mx) / pg.width), clamp((b[3] + my) / pg.height)]; };
  const box = share(f.box, 0.03), cut = await draw(file, box, 2300, 3300), pic = { ...cut, label: `Picture 1, ${cut.width} x ${cut.height} pixels:` };
  const extra = [];
  if (f.legend_box?.length === 4 && f.legend_box[2] - f.legend_box[0] > 10 && f.legend_box[3] - f.legend_box[1] > 10) extra.push({ ...(await draw(own ? file : files[lp], share(f.legend_box, 0.05, own ? page : pages[lp]), own ? 1100 : 1500, own ? 900 : 1800)), label: own ? 'The printed list or legend beside this drawing (it gives names and sizes only; the rooms that count are those in the drawing):' : 'The printed list or legend for this drawing, from another page of the same home (it gives names and sizes only; the rooms that count are those in the drawing; it may also hold the rooms of other floors):' });
  const text = `Floor ${i + 1} of ${n} of this home: ${f.title || f.level.replaceAll('_', ' ')}.`;
  const dark = await darken(cut);
  const [a, b] = await all([ask(`f${i + 1}A`, h.id, FLOOR_A, [pic, ...extra], text), ask(`f${i + 1}B`, h.id, FLOOR_B, [{ ...dark, label: pic.label }, ...extra], text)]);
  let cost = a.cost + b.cost; const out = { level: f.level, title: f.title, notes: [], cost: 0 };
  if (!a.answer || !b.answer) { // one reading missing: one more try as the third reading, never a single reading on its own
    const c = await ask(`f${i + 1}C`, h.id, FLOOR_C, [pic, ...extra], text); cost += c.cost;
    const ok = [a, b, c].filter((x) => x.answer);
    if (ok.length < 2) return { ...out, failed: true, cost };
    a.answer = ok[0].answer; b.answer = ok[1].answer; out.notes.push('one reading gave no answer');
  }
  const A = plain(a.answer, cut), B = plain(b.answer, cut); let C = null;
  if (A.t.poor && B.t.poor) return { ...out, failed: true, cost, notes: ['the drawing is too poor to read'] };
  const diff = typesCounted.filter((k) => A.counts[k] !== B.counts[k]), bathThird = needsThird(A.t, B.t);
  const P = pairs(A.rooms, B.rooms, cut); let c3 = null;
  const clashDiff = A.rooms.filter((r, k) => P.pa.has(k) && !!clash(r) !== !!clash(B.rooms[P.pa.get(k)])), balDiff = A.balconies !== B.balconies && A.rooms.concat(B.rooms).some((r) => r.drawn_as !== undefined); // (answers of 25 Dec have no drawn_as: no extra step in a free replay)
  if (diff.length || bathThird || clashDiff.length || balDiff) {
    const places = []; const put = (p) => { if (!places.some((q) => Math.hypot(p.x - q.x, p.y - q.y) < 0.1 * Math.max(cut.width, cut.height))) places.push({ x: p.x, y: p.y }); };
    A.rooms.forEach((r, k) => { if (diff.includes(r.type) && !P.pa.has(k)) put(r); });
    P.lone.forEach((k) => { if (diff.includes(B.rooms[k].type)) put(B.rooms[k]); }); clashDiff.forEach(put);
    if (balDiff) { A.rooms.forEach((r, k) => { if (r.type === 'balcony' && !P.pa.has(k)) put(r); }); P.lone.forEach((k) => { if (B.rooms[k].type === 'balcony') put(B.rooms[k]); }); }
    if (bathThird) disputed(A.t, B.t, cut).forEach(put);
    const c = await ask(`f${i + 1}C`, h.id, FLOOR_C, [pic, ...extra, ...(await windows(file, box, cut, places.slice(0, 4)))], text); cost += c.cost;
    if (c.answer) { C = plain(c.answer, cut); c3 = c.answer; }
  }
  out.counts = Object.fromEntries(typesCounted.map((k) => [countKey(k), vote([A.counts[k], B.counts[k], ...(C ? [C.counts[k]] : [])], [A.doubt[k], B.doubt[k]])]));
  out.balconies = vote([A.balconies, B.balconies, ...(C ? [C.balconies] : [])]);
  const say = [a.answer, b.answer].map((x) => x.dining_words ?? 'none'), dw = say[0] === say[1] ? say[0] : C ? c3.dining_words : say.includes('unreadable') ? 'unreadable' : 'printed';
  out.dining = { words: dw, kind: [a.answer, b.answer].map((x) => x.dining_kind).find((x) => x && x !== 'none') ?? 'none', differ: say[0] !== say[1] };
  const s = settle(A.t, B.t, C?.t ?? null), reads = [A.t, B.t, ...(C ? [C.t] : [])], places = reads.map((t) => t.main + t.unsure);
  // the toilets are too faint to be seen in any reading: count the washing rooms two readings agree on, always with a warning
  const faint = reads.every((t) => t.main === 0) && [0, 1].map((i) => places[i]).find((v, i) => v > 0 && places.some((w, j) => j !== i && w === v));
  if (faint) { out.counts.bathrooms = { value: faint, unsure: true, asked: false }; s.n = null; s.block = null; s.warn = 'the toilets are too faint to see; the washing rooms were counted'; }
  else out.counts.bathrooms = s.n ? { value: s.n.main + s.n.maid, unsure: !!s.warn, asked: false } : { value: null, unsure: true, asked: true };
  if (s.block || s.warn) out.notes.push(`bathrooms: ${s.block ?? s.warn}`);

  // rooms and sizes
  const CP = C ? pairs(A.rooms, C.rooms, cut) : null, CB = C ? pairs(B.rooms, C.rooms, cut) : null;
  const list = A.rooms.map((r, k) => ({ a: r, b: P.pa.has(k) ? B.rooms[P.pa.get(k)] : null, c: CP?.pa.has(k) ? C.rooms[CP.pa.get(k)] : null }));
  P.lone.forEach((k) => list.push({ a: null, b: B.rooms[k], c: CB?.pa.has(k) ? C.rooms[CB.pa.get(k)] : null }));
  const keep = list.filter((q) => [q.a, q.b, q.c].filter(Boolean).length >= 2 && !(q.a ?? q.b).no_toilet || (q.a && q.b));
  const open = keep.filter((q) => q.a && q.b && !q.c && (JSON.stringify(sizeOf(q.a)) !== JSON.stringify(sizeOf(q.b)) || areaOf(q.a) !== areaOf(q.b) || (sizeOf(q.a) && q.a.size_unsure && q.b.size_unsure))); // also a size both readings doubt gets an enlarged look
  if (open.length) {
    open.forEach((q, k) => { q.no = k + 1; });
    const wins = await windows(file, box, cut, open.slice(0, 8).map((q) => ({ ...q.a, no: q.no })), 0.17);
    const d = await ask(`f${i + 1}S`, h.id, SIZES, [pic, ...extra, ...wins], `${text}\nRooms:\n${open.map((q) => `${q.no}. ${q.a.name || q.a.type}, at x ${Math.round(q.a.x)}, y ${Math.round(q.a.y)}`).join('\n')}`); cost += d.cost;
    for (const q of open) q.c = d.answer?.answers.find((z) => z.no === q.no) ?? null;
  }
  // the printed m2 does not fit the lines: one more look with both numbers named; what still does not fit is asked, never saved
  const settled = (q) => { const got = [q.a, q.b, q.c].filter(Boolean); return { got, sz: vote(got.map(sizeOf), got.map((g) => g.size_unsure), true), ar: vote(got.map(areaOf), got.map((g) => g.size_unsure), true) }; };
  const far = keep.filter((q) => { const v = settled(q); return farApart(v.sz.value, v.ar.value); });
  if (far.length) {
    const wins = await windows(file, box, cut, far.slice(0, 6).map((q, k) => ({ ...(q.a ?? q.b), no: k + 1 })), 0.2);
    const d = await ask(`f${i + 1}Q`, h.id, SIZES, [pic, ...extra, ...wins], `${text}\nFor these rooms the lines read so far do not fit the printed square metres, so a line was probably taken that runs past the room, or that measures only a part of it. Find the room's own lines; if they cannot be found give null.\nRooms:\n${far.map((q, k) => { const v = settled(q), z = q.a ?? q.b; return `${k + 1}. ${z.name || z.type}, at x ${Math.round(z.x)}, y ${Math.round(z.y)}: read ${v.sz.value.join(' x ')} m, printed ${v.ar.value} m2`; }).join('\n')}`); cost += d.cost;
    far.forEach((q, k) => { const z = d.answer?.answers.find((y) => y.no === k + 1), v = settled(q), n = sizeOf(z), fits = n && Math.abs((n[0] * n[1]) / v.ar.value - 1) <= 0.05; q.check = { read: v.sz.value, m2: v.ar.value, second: n, size: fits ? n : null }; });
  }
  const firsts = keep.map((q) => q.a ?? q.b), called = (r) => roomWords(r, firsts, cut), said = new Set(); // fix 5: a question says which of several rooms with one name it means; said = rooms that have a question in words
  out.rooms = keep.map((q, k) => {
    const got = [q.a, q.b, q.c].filter(Boolean), z = got[0], what = called(z), sz = vote(got.map(sizeOf), got.map((g) => g.size_unsure), true), ar = vote(got.map(areaOf), got.map((g) => g.size_unsure), true);
    if (sz.value && ar.value && !ar.asked && Math.abs((sz.value[0] * sz.value[1]) / ar.value - 1) <= 0.02) sz.unsure = false; // the printed m2 proves the sides
    else if (sz.value && doubted(q)) sz.unsure = true; // fix 7 (27 Dec 2026): any other doubt stays, also when a later look was sure: a sure look can be a guess (a cushion covers the digits)
    if (!sz.value && ar.value && z.size_from !== 'written') { if (sz.unsure) sz.asked = true; sz.unsure = false; } // the doubt is about the sides, not about the m2 both readings copied
    if (q.check) { sz.value = q.check.size; sz.unsure = !q.check.size || Math.abs((q.check.size[0] * q.check.size[1]) / q.check.m2 - 1) > 0.02; sz.asked = !q.check.size; ar.value = q.check.m2; }
    const both = (g) => { const v = got.map(g), n = v.filter((x) => x !== null), top = n.find((x) => n.filter((y) => y === x).length >= 2); return top ?? null; }; // saved only when two readings say the same
    const w2 = both((g) => (g.width_2 > 0 ? r2(g.width_2) : null)), ft2 = both((g) => (g.area_ft2 > 0 ? g.area_ft2 : null)), shared = got.map((g) => (g.shared_with ?? '').trim()).filter(Boolean), cl = got.map(clash).filter(Boolean);
    const more = { ...(w2 && sz.value && !sz.value.includes(w2) ? { width_2: w2 } : {}), ...(shared.length * 2 > got.length ? { shared_with: shared[0] } : {}), ...(ft2 ? { area_ft2: ft2 } : {}), ...(cl.length * 2 > got.length ? { drawn_as: cl[0] } : {}) };
    const f2 = ft2 && ar.value && !ar.asked ? m2AgainstFt2(ar.value, ft2) : null; if (f2 && !f2.fits) { sz.unsure = true; more.m2_ft2 = { m2: ar.value, ft2, as_m2: f2.as_m2 }; out.notes.push(`size: ${what} prints ${ar.value} m2 and ${ft2} ft2 (= ${f2.as_m2} m2): which is right?`); said.add(k); }
    // fix 5 (27 Dec 2026): two numbers for one room are both shown; a value that is asked already gets its two numbers, and two sizes printed in two places are always asked
    const two = q.check ? null : twoReads(got.map((g) => ({ size: sizeOf(g), m2: areaOf(g), from: g.size_from })), sz.unsure || sz.asked || ar.asked || (got.length === 2 && !(q.a && q.b)));
    if (two) { if (two.places) sz.unsure = true; out.notes.push(`size: ${what} ${two.text}: which is right?`); said.add(k); }
    if (q.check && sz.unsure) { out.notes.push(`size: ${what} ${sidesAndM2(q.check.size ?? q.check.read, q.check.m2)}: which is right?`); said.add(k); }
    return { ...more, floor: f.level, type: z.no_toilet ? 'other' : z.type, name: z.name, x: Math.round(z.x), y: Math.round(z.y), size: sz.value, ...(q.check ? { m2_check: q.check } : {}), why: sz.why, readings: got.map((g) => [sizeOf(g), areaOf(g), !!g.size_unsure]), size_unsure: sz.unsure || (sz.value && got.length === 2 && !(q.a && q.b)) || false, size_asked: sz.asked || (!sz.value && got.some((g) => g.size_unsure)), area_printed: ar.value, area_asked: ar.asked, from: z.size_from };
  });
  // fix 1 (26 Dec 2026): the printed size against the drawn size; a misfit both looks agree on is asked with both values
  if (S2.SIZE_CHECK) {
    const z = await sizeCheck(ask, { id: h.id, step: `f${i + 1}`, file, box, cut, extra, text }, out.rooms); cost += z.cost; out.fit = z;
    for (const m of z.rooms.filter((m) => m.ask)) {
      const r = out.rooms[m.i], what = called(r); r.size_unsure = true; said.add(m.i);
      r.fit_check = { printed: m.print, drawn: m.second.drawn, second_print: m.second.other_print ? m.second.print : undefined, why: m.second.why };
      out.notes.push(m.ask === 'print' ? `size: ${what} was read ${printText(m.print)}, an enlarged look reads ${printText(m.second.print) || 'nothing'}: which is right?` : `size: ${what} prints ${printText(m.print)}, but ${m.second.part ? `the room itself is drawn ${m.second.part}` : `it is drawn ${m.second.drawn}`}: which is right?`);
    }
    // fix 5: a size that is marked unsure anyway and is drawn clearly larger or smaller gets both numbers; no new question comes from this
    for (const m of z.rooms.filter((m) => !m.ask && m.first?.off >= S2.SIZE_SHOW_FROM && !(m.second && (m.second.fits === 'yes' || m.second.off < S2.SIZE_SHOW_FROM)))) {
      const r = out.rooms[m.i], what = called(r); if (r.size_unsure && !out.notes.some((n) => n.startsWith(`size: ${what} `))) { out.notes.push(`size: ${what} prints ${printText(m.print)}, but ${m.first.near}: which is right?`); said.add(m.i); }
    }
    for (const g of z.spaces ?? []) { // several places in one open space print more than the space holds: all of them are asked, the largest first
      const L = [...g.rooms].sort((a, b) => (b.print.m2 || b.print.size[0] * b.print.size[1]) - (a.print.m2 || a.print.size[0] * a.print.size[1])), say = L.map((m) => `${called(out.rooms[m.i])} ${printText(m.print)}`);
      for (const m of L) { out.rooms[m.i].size_unsure = true; said.add(m.i); }
      out.notes.push(`size: ${say.slice(0, -1).join(', ')} and ${say.at(-1)} stand in one open space: together they print ${g.printed} m2, but the whole space is drawn ${g.drawn}: which size is right?`);
    }
  }
  // fix 7: a doubt that has no question in words yet gets one, all rooms of the floor together; it names the room and the size that was read
  const open7 = out.rooms.filter((r, k) => (r.size || r.area_printed) && r.size_unsure && !said.has(k) && r.readings.some((x) => x[2])); if (open7.length) out.notes.push(doubtText(open7.map((r) => [called(r), r.size, r.area_printed])));
  // measuring test: only floors whose sizes all stand in the legend, so the cut-out itself shows none
  const sized = out.rooms.filter((r) => r.size && r.name);
  out.measure = sized.length >= 3 && sized.every((r) => r.from === 'legend') ? { cut, sized } : null;
  out.cost = cost;
  return out;
}

export async function measureFloor(ask, h, f, i) {
  const { cut, sized } = f.measure, ref = [...sized].filter((r) => !r.size_unsure).sort((a, b) => b.size[0] * b.size[1] - a.size[0] * a.size[1])[0] ?? sized[0], rest = sized.filter((r) => r !== ref);
  const say = (r) => `${r.name} (${r.type}), about x ${r.x}, y ${r.y}`;
  const r = await ask(`f${i + 1}M`, h.id, MEASURE, [{ ...cut, label: `The floor, ${cut.width} x ${cut.height} pixels:` }], `Known room: ${say(ref)} is ${ref.size[0]} x ${ref.size[1]} m.\nWork out these rooms:\n${rest.map((q, k) => `${k + 1}. ${say(q)}`).join('\n')}`);
  if (!r.answer) return null;
  return { floor: f.level, given: { name: ref.name, type: ref.type, size: ref.size }, numbers_visible: r.answer.numbers_visible, cost: r.cost, rooms: rest.map((q, k) => { const z = r.answer.rooms.find((y) => y.no === k + 1); return { name: q.name, type: q.type, calculated: z ? { length: z.length, width: z.width, area: z.area, unsure: z.unsure } : null, printed_size_read_by_ai: q.size }; }) };
}

export async function one(ask, h, root) {
  const files = h.images.map((x) => root + x), pages = [];
  for (const [i, f] of files.entries()) { const p = await draw(f, undefined, 2200, h.images.length > 1 ? 2600 : 3300); pages.push({ ...p, label: `Picture ${i + 1}, ${p.width} x ${p.height} pixels:` }); }
  const [L, T] = await all([ask('locate', h.id, LOCATE, pages, 'Find the floors of this home and copy what is printed beside them.'), ask('text', h.id, TEXT, pages, 'Copy what is printed beside the drawing of this home.')]);
  let cost = L.cost + T.cost; const warnings = [];
  if (!L.answer) throw new Error('locate gave no answer');
  // printed list and totals
  const reads = [L.answer, ...(T.answer ? [T.answer] : [])], val = (r, k) => (COUNTED.includes(k) ? (r.has_list ? r.list[k] : null) : k === 'balcony_or_terrace' ? [...new Set(r.totals[k])].sort((a, b) => a - b) : r.totals[k]);
  const fields = [...COUNTED, 'total', 'built', 'private', 'balcony_or_terrace'], differ = fields.filter((k) => reads.length < 2 || JSON.stringify(val(reads[0], k)) !== JSON.stringify(val(reads[1], k)));
  if (differ.length) { const X = await ask('text3', h.id, { ...TEXT, effort: 'medium' }, pages, 'Copy what is printed beside the drawing of this home.'); cost += X.cost; if (X.answer) reads.push(X.answer); }
  const got = Object.fromEntries(fields.map((k) => [k, reads.length > 1 ? vote(reads.map((r) => val(r, k)), reads.map((r) => r.unsure.includes(k))) : { value: null, unsure: true, asked: true }]));
  const hasList = reads.filter((r) => r.has_list).length * 2 > reads.length;
  // floors
  const good = L.answer.floors.filter((f) => { const p = pages[f.picture - 1], b = f.box; const ok = p && b.length === 4 && b[2] - b[0] > 0.03 * p.width && b[3] - b[1] > 0.03 * p.height; if (!ok) warnings.push(`the box of ${f.title || f.level} is not usable`); return ok; });
  const floors = await all(good.map((f, i) => readFloor(ask, h, f, i, good.length, pages[f.picture - 1], files[f.picture - 1], pages, files)));
  const lost = !floors.length || good.length < L.answer.floors.length || floors.some((f) => f.failed);
  cost += floors.reduce((s, f) => s + f.cost, 0);
  const counts = {}, unsure = {}, asked = [];
  for (const k of COUNTED) {
    const v = floors.map((f) => f.counts?.[k]);
    if (lost || v.some((x) => !x || x.asked)) { counts[k] = null; unsure[k] = true; asked.push(k); continue; }
    counts[k] = v.reduce((s, x) => s + x.value, 0); unsure[k] = v.some((x) => x.unsure);
    if (hasList && got[k].value !== null && got[k].value !== counts[k]) { unsure[k] = true; warnings.push(`${k}: ${counts[k]} in the drawing, ${got[k].value} in the printed list`); }
  }
  // dining: the brochure's words decide, on the drawing or in the list; furniture never does; a label that cannot be read is asked
  const d = got.dining.value, ds = floors.map((f) => f.dining).filter(Boolean); let dining_kind = ds.map((x) => x.kind).find((x) => x !== 'none') ?? 'none';
  if (hasList && got.dining.asked) { counts.dining = null; unsure.dining = true; if (!asked.includes('dining')) asked.push('dining'); }
  else if (!lost && hasList && d > 0 && counts.dining === 0) { counts.dining = d; unsure.dining = got.dining.unsure; dining_kind = 'in the list only'; const w = warnings.findIndex((x) => x.startsWith('dining:')); if (w >= 0) warnings.splice(w, 1); }
  else if (!counts.dining && ds.some((x) => x.words === 'unreadable')) { counts.dining = null; unsure.dining = true; if (!asked.includes('dining')) asked.push('dining'); warnings.push('dining: a room label or number on the drawing cannot be read; is it a dining place?'); }
  // fix 1 (26 Dec 2026): what the page says against what is drawn; always both values, never a choice
  const mark = (k) => { if (counts[k] !== null && counts[k] !== undefined) unsure[k] = true; };
  const every = floors.flatMap((f) => f.rooms ?? []), T2 = S2.TITLE_BEDROOMS ? titleBedrooms(L.answer.floors.map((f) => f.title)) : [], tn = [...new Set(T2.map((x) => x.n))], studio = counts.bedrooms === 0 && (every.some((r) => r.type === 'studio') || T2.some((x) => x.studio));
  if (tn.length > 1) { mark('bedrooms'); warnings.push(`bedrooms: the titles do not agree, ${T2.map((x) => `"${x.words}"`).join(' and ')}; ${counts.bedrooms ?? 'not settled'} in the drawing`); }
  else if (tn.length === 1 && tn[0] !== counts.bedrooms) { mark('bedrooms'); warnings.push(`bedrooms: ${counts.bedrooms ?? 'not settled'} in the drawing, ${tn[0] || 'a studio'} in the title "${T2[0].words}"`); }
  const un = unnamed(INSTR['5a'] || INSTR['5b'] ? every.filter((r) => !(r.type === 'other' && !(r.name ?? '').trim() && (r.size || r.area_printed))) : every); if (every.length >= 5 && un.share >= S2.UNNAMED_SHARE) { for (const k of ['majlis', 'living', 'dining', 'maid', 'driver', 'laundry', 'store', 'dressing']) mark(k); warnings.push(`names: ${un.no} of ${un.of} rooms carry only a number or no name on the drawing: which of them is the dining room, the maid's or driver's room, the store?`); }
  for (const r of every.filter((r) => r.drawn_as)) { const k = countKey(r.type); if (COUNTED.includes(k)) mark(k); if (/bed|سرير/i.test(r.drawn_as) && r.type !== 'bedroom') mark('maid'); warnings.push(`${COUNTED.includes(k) ? k : 'name'}: the room printed "${r.name}" is drawn with ${r.drawn_as}: which is right, the name or the drawing?`); }
  // one balcony or terrace, one printed balcony or terrace area: they belong together
  const out = floors.flatMap((f) => f.rooms ?? []).filter((r) => r.type === 'balcony' || (r.type === 'other' && /terrace|roof|شرفة|سطح|تراس/i.test(r.name))), oa = got.balcony_or_terrace.value ?? [];
  if (out.length === 1 && oa.length === 1) {
    const [r] = out, two = r.area_asked ? null : balconyPanel(r, oa[0], farApart); if (two) { r.size_unsure = true; warnings.push(`size: ${r.name || r.type} ${two}: which is right?`); } // fix 5
    if (!r.area_printed) { r.area_printed = oa[0]; r.area_asked = false; }
  }
  floors.forEach((f) => f.notes.forEach((n) => warnings.push(`${f.title || f.level}: ${n}`)));
  // printed count against drawing: which toilets does the printed number hold?
  const bn = reads.map(bathNote).filter(Boolean), pick = (k) => { const v = bn.map((x) => x[k]); return v.length && v.every((x) => x === v[0]) ? v[0] : 'cannot_tell'; };
  const bath_scope = bn.length ? { maid: pick('maid'), guest: pick('guest') } : null;
  const listOf = (g) => Object.fromEntries(COUNTED.map((k) => [k, g(got[k])])), totalsOf = (g) => Object.fromEntries(['total', 'built', 'private', 'balcony_or_terrace'].map((k) => [k, g(got[k])]));
  return { pred: { id: h.id, project: h.project, images: h.images, floors_drawn: good.length, counts_drawing: counts, dining_kind: counts.dining > 0 ? dining_kind : 'none', counts_unsure: unsure, counts_asked: asked, bath_scope, has_printed_list: hasList, counts_list: hasList ? { ...listOf((g) => g.value), ...(got.bedrooms.value === null && tn.length === 1 ? { bedrooms: tn[0] } : {}) } : tn.length === 1 ? { ...Object.fromEntries(COUNTED.map((k) => [k, null])), bedrooms: tn[0] } : null, title_bedrooms: T2, studio, balconies: floors.some((f) => !f.balconies || f.balconies.value === null) ? null : floors.reduce((s, f) => s + f.balconies.value, 0), counts_list_unsure: listOf((g) => g.unsure), counts_list_asked: COUNTED.filter((k) => hasList && got[k].asked), totals: totalsOf((g) => (Array.isArray(g.value) ? (g.value.length ? g.value : null) : g.value)), totals_unsure: totalsOf((g) => g.unsure), totals_asked: ['total', 'built', 'private', 'balcony_or_terrace'].filter((k) => got[k].asked), rooms: floors.flatMap((f) => f.rooms ?? []), warnings, cost: r2(cost) }, floors };
}

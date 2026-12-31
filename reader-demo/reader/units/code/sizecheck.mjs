// Fix 1, unit plans: printed size against drawn size, one floor. Step W marks the walls (one call); the code finds the scale; what is more than
// SIZE_LOOK_FROM apart gets an enlarged second look (step V) with both numbers. Only when that look agrees is the size asked, with both values.
import { draw } from './render.mjs'; import { WALLS, FITS } from './prompts.mjs'; import { floorScale, fit, okBox } from './fit.mjs'; import { tooMuchForOneSpace } from './both.mjs'; import { SETTINGS_V2 as S } from '../../settings.mjs';
const clamp = (x) => Math.max(0, Math.min(1, x)), r2 = (x) => Math.round(x * 100) / 100, near = (a, b) => Math.abs(a - b) < 0.006;
export const printText = (p) => (p.size ? `${p.size.join(' x ')} m` : '') + (p.m2 > 0 ? `${p.size ? ', ' : ''}${p.m2} m2` : '');
/** rooms: [{name, type, x, y, size, area_printed}], ctx: {id, step 'f1', file, box (share of the page), cut (picture 1), extra, text}. Gives {cost, scale, rooms: [...]} */
export async function sizeCheck(ask, ctx, rooms) {
  const list = rooms.map((r, i) => ({ i, r, print: { size: r.size ?? null, m2: r.area_printed ?? null } })).filter((q) => (q.print.size || q.print.m2 > 0) && !['balcony', 'other'].includes(q.r.type));
  const out = { cost: 0, checked: 0, scale: null, rooms: [] }; if (list.length < 3) return { ...out, why: 'fewer than 3 rooms with a printed size: no scale' };
  const whole = list.filter((q) => q.print.m2 > 0).every((q) => Number.isInteger(q.print.m2)); // this page prints whole square metres only: 2 m2 may be 1.5 to 2.5
  list.forEach((q, k) => { q.no = k + 1; if (whole) q.print.whole_m2 = true; });
  const { cut } = ctx, w = await ask(`${ctx.step}W`, ctx.id, WALLS, [{ ...cut, label: `Picture 1, ${cut.width} x ${cut.height} pixels:` }], `${ctx.text}\nRooms:\n${list.map((q) => `${q.no}. ${q.r.name || q.r.type}, at x ${Math.round(q.r.x)}, y ${Math.round(q.r.y)}`).join('\n')}`);
  out.cost += w.cost; if (!w.answer) return { ...out, why: 'no answer' };
  for (const q of list) { const m = w.answer.rooms.find((z) => z.no === q.no); q.mark = m && okBox(m.whole) ? { ...m, main: okBox(m.main) ? m.main : null } : null; }
  const sc = floorScale(list); out.scale = { ...sc, px: sc.px && r2(sc.px) };
  if (!sc.ok) return { ...out, why: 'the rooms do not agree on one scale' };
  for (const q of list) { q.first = fit(q.print, q.mark, sc.px); out.checked += q.first ? 1 : 0; }
  const far = list.filter((q) => q.first && q.first.off >= S.SIZE_LOOK_FROM).sort((a, b) => b.first.off - a.first.off).slice(0, 8);
  if (far.length) {
    const wins = []; for (const [k, q] of far.entries()) { // the window holds the marked room with a wide border
      const b = q.mark.whole, mx = Math.max(0.45 * (b[2] - b[0]), 0.05 * cut.width), my = Math.max(0.45 * (b[3] - b[1]), 0.05 * cut.height);
      const s = [clamp((b[0] - mx) / cut.width), clamp((b[1] - my) / cut.height), clamp((b[2] + mx) / cut.width), clamp((b[3] + my) / cut.height)], B = ctx.box;
      const g = await draw(ctx.file, [B[0] + s[0] * (B[2] - B[0]), B[1] + s[1] * (B[3] - B[1]), B[0] + s[2] * (B[2] - B[0]), B[1] + s[3] * (B[3] - B[1])], 1000, 1200);
      q.win = { left: s[0] * cut.width, top: s[1] * cut.height, k: ((s[2] - s[0]) * cut.width) / g.width }; // window pixel -> picture 1 pixel
      wins.push({ ...g, label: `Window for room ${k + 1}, ${g.width} x ${g.height} pixels:` });
    }
    const v = await ask(`${ctx.step}V`, ctx.id, FITS, [{ ...cut, label: `Picture 1, ${cut.width} x ${cut.height} pixels:` }, ...(ctx.extra ?? []), ...wins], `${ctx.text}\nRooms:\n${far.map((q, k) => `${k + 1}. ${q.r.name || q.r.type}, in picture 1 at x ${Math.round(q.r.x)}, y ${Math.round(q.r.y)}: printed ${printText(q.print)}, drawn ${q.first.drawn} by the scale of the other rooms`).join('\n')}`);
    out.cost += v.cost;
    far.forEach((q, k) => { const z = v.answer?.answers.find((y) => y.no === k + 1); if (!z) return; const back = (b) => (okBox(b) ? [q.win.left + b[0] * q.win.k, q.win.top + b[1] * q.win.k, q.win.left + b[2] * q.win.k, q.win.top + b[3] * q.win.k] : null);
      const whole = back(z.whole), size2 = z.length > 0 && z.width > 0 ? [Math.max(z.length, z.width), Math.min(z.length, z.width)] : null;
      q.second = { print: { size: size2, m2: z.area ?? null }, is_for: z.size_is_for, fits: z.fits, why: z.why, see: whole ? fit(q.print, { shape: z.shape, whole, main: back(z.main) }, sc.px) : null };
      q.second.other_print = (q.print.size && size2 && !(near(q.print.size[0], size2[0]) && near(q.print.size[1], size2[1]))) || (q.print.m2 > 0 && z.area > 0 && !near(q.print.m2, z.area)) || false; });
  }
  out.rooms = list.map((q) => ({ i: q.i, name: q.r.name, type: q.r.type, print: q.print, shape: q.mark?.shape ?? null, unsure: q.mark?.unsure ?? null, first: q.first && { off: r2(q.first.off), drawn: q.first.drawn, near: q.first.near },
    second: q.second ? { off: q.second.see && r2(q.second.see.off), drawn: q.second.see?.drawn ?? null, part: q.second.see?.part ?? null, fits: q.second.fits, is_for: q.second.is_for, print: q.second.print, other_print: q.second.other_print, why: q.second.why } : null, ask: verdict(q) }));
  const at = new Map(out.rooms.map((x) => [x.i, x])); // fix 5: one open space, several printed places; a place that is asked already explains the misfit
  out.spaces = tooMuchForOneSpace(list, sc.px).filter((g) => !g.rooms.some((q) => at.get(q.i).ask)).map((g) => ({ ...g, over: r2(g.over), rooms: g.rooms.map((q) => at.get(q.i)) }));
  return out;
}
/** 'misfit' = ask with both numbers; 'print' = the second look copied another number: also ask; null = nothing to say */
export function verdict(q, limit = S.SIZE_MISFIT_LIMIT) {
  if (!q.second) return null; if (q.second.other_print) return 'print';
  // the second look must agree: it says "no", its own walls are still clearly off, and one of the two looks passes the limit (set 26 Dec before any clean home was seen)
  const a = q.first.off, b = (q.second.see ?? q.second).off ?? 0; return q.second.fits === 'no' && Math.min(a, b) >= S.SIZE_LOOK_FROM && Math.max(a, b) >= limit ? 'misfit' : null;
}

// Opens PDFs and draws their pages for the files of this folder (lib, render, zoom). One place, so that every picture is drawn the same way.
// Same PDF program (pdf.js) and canvas as before, and two things more:
// 1. it gets its decoder files. Without them a picture packed as fax, JBIG2 or JPEG 2000 disappears without a word (a project, page 4: the upper floor).
// 2. it says so when a page lists a picture that was not drawn, or cannot be drawn at all.
import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module'; import { pathToFileURL } from 'node:url';
const rq = createRequire(import.meta.url), { createCanvas, DOMMatrix, ImageData, Path2D } = rq('@napi-rs/canvas');
Object.assign(globalThis, { DOMMatrix, ImageData, Path2D }); // pdf.js looks for them there
const LIB = path.dirname(rq.resolve('pdfjs-dist/package.json')).replace(/\\/g, '/') + '/', { getDocument, OPS, Util } = await import(pathToFileURL(LIB + 'legacy/build/pdf.mjs').href);

// pdf.js tells on the console what it leaves out. We listen, keep it, and print our own sentence instead.
let heard = []; const say = console.warn; console.warn = (...a) => (/^Warning: /.test(a[0]) ? heard.push(a[0]) : say(...a));

/** opens a PDF. `more` = other options, only for the tests (for example without the decoder files) */
export const openPdf = (f, more) => getDocument({ data: new Uint8Array(fs.readFileSync(f)), verbosity: 1, wasmUrl: LIB + 'wasm/', cMapUrl: LIB + 'cmaps/', standardFontDataUrl: LIB + 'standard_fonts/', ...more }).promise;

// The drawing orders that paint pictures, and what they paint: [name of the picture (or the picture itself), its own width and height, its places]
const two = (at) => Array.from({ length: at.length / 2 }, (_, i) => [at[2 * i], at[2 * i + 1]]);
const PICTURES = {
  [OPS.paintImageXObject]: ([id, w, h]) => [[id, w, h]], [OPS.paintImageMaskXObject]: ([p]) => [[p.data, p.width, p.height]], [OPS.paintInlineImageXObject]: ([p]) => [[p, p.width, p.height]],
  [OPS.paintImageXObjectRepeat]: ([id, a, d, at]) => [[id, 0, 0, two(at).map((p) => [a, 0, 0, d, ...p])]],
  [OPS.paintImageMaskXObjectRepeat]: ([p, a, b, c, d, at]) => [[p.data, p.width, p.height, two(at).map((q) => [a, b, c, d, ...q])]],
  [OPS.paintImageMaskXObjectGroup]: ([l]) => l.map((p) => [p.data, p.width, p.height, [p.transform]]), [OPS.paintInlineImageXObjectGroup]: ([p, l]) => l.map((q) => [q, q.w, q.h, [q.transform]]),
};
const overlap = (A, B) => [Math.max(A[0], B[0]), Math.max(A[1], B[1]), Math.min(A[2], B[2]), Math.min(A[3], B[3])];
const place = (m, [x0, y0, x1, y1]) => { const P = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]], X = P.map(([x, y]) => m[0] * x + m[2] * y + m[4]), Y = P.map(([x, y]) => m[1] * x + m[3] * y + m[5]); return [Math.min(...X), Math.min(...Y), Math.max(...X), Math.max(...Y)]; };

/** walks through the drawing orders and gives {picture: drawn or not} for every picture that can be seen in the drawn part */
function pictures(ops, view, size, there, shown) {
  const out = new Map(), stack = [], layers = []; let m = view, box = size, clip = false; // m = the measure in force, box = the window through which something can be seen
  const walk = (fn, a, inPattern) => {
    for (const [id, w, h, places = [[1, 0, 0, 1, 0, 0]]] of PICTURES[fn]?.(a) ?? []) {
      if (w * h === 1 || !layers.every(Boolean)) continue; // a single point of colour, or a layer that is switched off, is no drawing
      const seen = inPattern || places.some((p) => { const b = overlap(box, place(Util.transform(m, p), [0, 0, 1, 1])); return b[2] - b[0] >= 1 && b[3] - b[1] >= 1; }); // at least one point of it falls into the window
      if (seen) out.set(id, typeof id !== 'string' || there(id));
    }
    if (a?.[0] === 'TilingPattern') a[2].fnArray.forEach((f, i) => walk(f, a[2].argsArray[i], true)); // a pattern has its own small list of orders
  };
  ops.fnArray.forEach((fn, i) => {
    const a = ops.argsArray[i]; walk(fn, a);
    if (fn === OPS.save || fn === OPS.beginGroup || fn === OPS.paintFormXObjectBegin) stack.push([m, box]);
    if (fn === OPS.restore || fn === OPS.endGroup || fn === OPS.paintFormXObjectEnd) [m, box] = stack.pop() ?? [m, box];
    if (fn === OPS.transform) m = Util.transform(m, a);
    if (fn === OPS.paintFormXObjectBegin) { if (a[0]) m = Util.transform(m, a[0]); if (a[1]) box = overlap(box, place(m, a[1])); }
    if (fn === OPS.beginAnnotation) { box = overlap(size, place(view, a[1])); m = Util.transform(Util.transform(view, a[2]), a[3]); }
    if (fn === OPS.clip || fn === OPS.eoClip) clip = true;
    if (fn === OPS.constructPath && clip) { box = a[2] ? overlap(box, place(m, a[2])) : [0, 0, 0, 0]; clip = false; }
    if (fn === OPS.beginMarkedContent) layers.push(true);
    if (fn === OPS.beginMarkedContentProps) layers.push(a[0] !== 'OC' || shown(a[1]));
    if (fn === OPS.endMarkedContent) layers.pop();
  });
  return out;
}
// Thrown away by pdf.js before it reaches the list (a mask that cannot be unpacked, a picture that is not in the file): only its message tells, so the place is not known and we always warn.
const LEFT_OUT = /ignoring XObject|ignoring errors during|ignoring pattern|Unable to decode inline image|Image dimensions are missing/;

/** draws one picture into the file `out`: page p of the open PDF d. size(page) = [view, width, height]. A lost picture is noted in the file `list` and on the console.
 * part = an enlarged part: all parts of a page give the same sentence, so that it is asked once. */
export async function drawJpeg(d, p, size, quality, out, pdf, list, part) {
  const w = { pdf, page: p, picture: path.basename(out) }; let ops = { fnArray: [], argsArray: [] }; heard = [];
  try {
    const g = await d.getPage(p), [v, W, H] = size(g), c = createCanvas(W, H), x = c.getContext('2d'), layers = await d.getOptionalContentConfig();
    x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); await g.render({ canvasContext: x, viewport: v, canvas: c, operationsFilter: (_, o) => ((ops = o), true) }).promise;
    fs.writeFileSync(out, c.toBuffer('image/jpeg', quality));
    const has = (id) => { const o = id.startsWith('g_') ? g.commonObjs : g.objs; return o.has(id) && !!o.get(id); }, P = [...pictures(ops, v.transform, [0, 0, W, H], has, (l) => layers.isVisible(l)).values()], left = heard.filter((m) => LEFT_OUT.test(m)).length;
    w.listed = P.length + left; w.drawn = P.filter(Boolean).length;
    if (w.drawn < w.listed) w.ask = `page ${p} of ${pdf}${part ? ", enlarged part: a picture" : `: ${w.listed - w.drawn} of ${w.listed} pictures`} could not be drawn, a drawing may be missing`;
    note(list, w); return c;
  } catch (e) { note(list, { ...w, listed: null, drawn: 0, ask: `page ${p} of ${pdf} could not be drawn at all, nothing on it was read` }); throw e; }
}
// one entry for each drawn picture: a new one replaces the old one, and a file without entries goes away
function note(list, w) {
  if (w.ask) console.log('WARNING', w.ask); if (!list) return;
  const L = fs.existsSync(list) ? JSON.parse(fs.readFileSync(list, 'utf8')).filter((o) => o.picture !== w.picture) : []; if (w.ask) L.push(w);
  if (L.length) fs.writeFileSync(list, JSON.stringify(L, null, 1)); else fs.rmSync(list, { force: true });
}

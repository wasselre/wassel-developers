/**
 * Opens a PDF with pdf.js and turns a page into plain data: text with positions,
 * every straight line with its AutoCAD layer and colour, and where images sit.
 *
 * pdf.js is the deliberate choice (Apache-2.0, already used by the developer
 * app). PyMuPDF reads these files equally well but is AGPL, and it could not
 * decode one AutoCAD export whose text pdf.js reads cleanly.
 */
import { getDocument, GlobalWorkerOptions, OPS, Util, type PDFDocumentProxy, type PageViewport } from 'pdfjs-dist';
import type { Box, ImageBox, PageData, TextItem, VectorData } from '../types.ts';

// The worker is bundled as a Vite asset, the same way the app's PdfView loads it (pdf.js v6, ESM worker).
if (typeof window !== 'undefined' && !GlobalWorkerOptions.workerSrc) {
  GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
}

/** Path codes inside a pdf.js constructPath operation. */
const MOVE = 0;
const LINE = 1;
const CURVE = 2;
const QUAD = 3;
const CLOSE = 4;
/** Straight pieces a curve becomes. Door swings need no more. */
const CURVE_STEPS = 6;

type Matrix = [number, number, number, number, number, number];

export async function openPdf(bytes: Uint8Array): Promise<PDFDocumentProxy> {
  return getDocument({
    // pdf.js takes ownership of the buffer it is given.
    data: bytes.slice(),
    disableFontFace: true,
    verbosity: 0,
  }).promise;
}

/** AutoCAD layer ids to names. Compressed copies of a file carry none. */
export async function layerNames(doc: PDFDocumentProxy): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  const config = await doc.getOptionalContentConfig();
  for (const [id, group] of config as unknown as Iterable<[string, { name: string | null }]>) {
    names.set(id, group.name ?? id);
  }
  return names;
}

export async function documentInfo(doc: PDFDocumentProxy): Promise<{ producer: string | null; creator: string | null }> {
  const meta = await doc.getMetadata();
  const info = meta.info as { Producer?: string; Creator?: string };
  return { producer: info.Producer ?? null, creator: info.Creator ?? null };
}

const multiply = (m: Matrix, n: readonly number[]): Matrix => [
  m[0] * n[0]! + m[2] * n[1]!,
  m[1] * n[0]! + m[3] * n[1]!,
  m[0] * n[2]! + m[2] * n[3]!,
  m[1] * n[2]! + m[3] * n[3]!,
  m[0] * n[4]! + m[2] * n[5]! + m[4],
  m[1] * n[4]! + m[3] * n[5]! + m[5],
];

/** A growable flat store, so a heavy page does not build 170,000 objects. */
class SegmentStore {
  xy = new Float32Array(4096);
  layer = new Uint16Array(1024);
  color = new Uint16Array(1024);
  width = new Float32Array(1024);
  count = 0;

  add(x0: number, y0: number, x1: number, y1: number, layer: number, color: number, width: number): void {
    if (this.count === this.layer.length) {
      const grow = (a: Float32Array, n: number): Float32Array => { const b = new Float32Array(n); b.set(a); return b; };
      const growU = (a: Uint16Array, n: number): Uint16Array => { const b = new Uint16Array(n); b.set(a); return b; };
      this.xy = grow(this.xy, this.xy.length * 2);
      this.layer = growU(this.layer, this.layer.length * 2);
      this.color = growU(this.color, this.color.length * 2);
      this.width = grow(this.width, this.width.length * 2);
    }
    const i = this.count++;
    this.xy[i * 4] = x0;
    this.xy[i * 4 + 1] = y0;
    this.xy[i * 4 + 2] = x1;
    this.xy[i * 4 + 3] = y1;
    this.layer[i] = layer;
    this.color[i] = color;
    this.width[i] = width;
  }
}

function indexer(start: string[]): { list: string[]; of: (name: string) => number } {
  const list = [...start];
  const seen = new Map(list.map((v, i) => [v, i]));
  return {
    list,
    of(name) {
      const hit = seen.get(name);
      if (hit !== undefined) return hit;
      seen.set(name, list.length);
      list.push(name);
      return list.length - 1;
    },
  };
}

function textItems(raw: readonly unknown[], viewport: readonly number[]): TextItem[] {
  const out: TextItem[] = [];
  for (const entry of raw) {
    const item = entry as { str?: string; transform?: number[]; width?: number; height?: number };
    if (!item.str?.trim() || !item.transform) continue;
    const t = Util.transform(viewport as number[], item.transform) as number[];
    const [a, b, , , e, f] = t as [number, number, number, number, number, number];
    const size = Math.hypot(a, b) || 1;
    const ux = a / size;
    const uy = b / size;
    const w = item.width ?? 0;
    const h = item.height || size;
    // The baseline runs from (e, f) along u; the glyphs rise perpendicular to it.
    const corners: Array<[number, number]> = [
      [e, f],
      [e + ux * w, f + uy * w],
      [e + uy * h, f - ux * h],
      [e + ux * w + uy * h, f + uy * w - ux * h],
    ];
    const xs = corners.map((c) => c[0]);
    const ys = corners.map((c) => c[1]);
    const box: Box = { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
    // Page space runs downwards, so an upward baseline has a negative uy.
    const angle = Math.round((Math.atan2(-uy, ux) * 180) / Math.PI);
    out.push({ str: item.str, box, angle, size, source: 'page' });
  }
  return out;
}

/** Notes typed on top of the drawing in a PDF editor. On real price sheets this
 *  is where availability, area and price live, and their text is cleaner than
 *  anything drawn on the page. Each line of a note becomes one text item. */
function noteLines(annotations: readonly unknown[], viewport: PageViewport): TextItem[] {
  const out: TextItem[] = [];
  for (const entry of annotations) {
    const note = entry as { subtype?: string; rect?: number[]; contentsObj?: { str?: string } };
    const body = note.contentsObj?.str;
    if (note.subtype !== 'FreeText' || !body || !note.rect) continue;
    const lines = body.split(/\r?\n/).filter((l) => l.trim());
    if (!lines.length) continue;
    const [left, bottom, right, top] = note.rect as [number, number, number, number];
    const t = viewport.transform as unknown as Matrix;
    const ax = t[0] * left + t[2] * bottom + t[4];
    const ay = t[1] * left + t[3] * bottom + t[5];
    const bx = t[0] * right + t[2] * top + t[4];
    const by = t[1] * right + t[3] * top + t[5];
    const x0 = Math.min(ax, bx);
    const x1 = Math.max(ax, bx);
    const y0 = Math.min(ay, by);
    const lineHeight = Math.abs(by - ay) / lines.length;
    lines.forEach((str, i) => {
      const box: Box = { x0, x1, y0: y0 + i * lineHeight, y1: y0 + (i + 1) * lineHeight };
      out.push({ str, box, angle: 0, size: lineHeight, source: 'note' });
    });
  }
  return out;
}

export async function extractPage(
  doc: PDFDocumentProxy,
  pageNumber: number,
  layers: ReadonlyMap<string, string>,
): Promise<PageData> {
  const page = await doc.getPage(pageNumber);
  const viewport = page.getViewport({ scale: 1 });
  const width = viewport.width;
  const height = viewport.height;
  const pageArea = width * height;
  const ops = await page.getOperatorList();

  const store = new SegmentStore();
  const layerIndex = indexer(['']);
  const colorIndex = indexer(['']);
  const images: ImageBox[] = [];

  let ctm = viewport.transform as unknown as Matrix;
  let stroke = 0;
  let fill = 0;
  /** The pen's width in user units; PDF starts every page at 1. */
  let lineWidth = 1;
  const stack: Array<{ ctm: Matrix; stroke: number; fill: number; lineWidth: number }> = [];
  /** Marked-content nesting; only optional-content marks name a layer. */
  const marks: number[] = [];
  const currentLayer = (): number => {
    for (let i = marks.length - 1; i >= 0; i--) if (marks[i]! > 0) return marks[i]!;
    return 0;
  };

  const point = (x: number, y: number): [number, number] => [
    ctm[0] * x + ctm[2] * y + ctm[4],
    ctm[1] * x + ctm[3] * y + ctm[5],
  ];

  /** The pen's width in page points: the user width scaled by the current matrix. */
  const penWidth = (): number => lineWidth * Math.sqrt(Math.abs(ctm[0] * ctm[3] - ctm[1] * ctm[2]));

  const addPath = (data: ArrayLike<number>, color: number, width: number): void => {
    const layer = currentLayer();
    let cx = 0;
    let cy = 0;
    let sx = 0;
    let sy = 0;
    let i = 0;
    while (i < data.length) {
      const code = data[i++];
      if (code === MOVE) {
        [cx, cy] = point(data[i]!, data[i + 1]!);
        sx = cx;
        sy = cy;
        i += 2;
      } else if (code === LINE) {
        const [x, y] = point(data[i]!, data[i + 1]!);
        store.add(cx, cy, x, y, layer, color, width);
        cx = x;
        cy = y;
        i += 2;
      } else if (code === CURVE || code === QUAD) {
        const n = code === CURVE ? 6 : 4;
        const raw = [data[i]!, data[i + 1]!, data[i + 2]!, data[i + 3]!, data[i + 4] ?? 0, data[i + 5] ?? 0];
        const c1 = point(raw[0]!, raw[1]!);
        const c2 = code === CURVE ? point(raw[2]!, raw[3]!) : c1;
        const end = code === CURVE ? point(raw[4]!, raw[5]!) : point(raw[2]!, raw[3]!);
        let px = cx;
        let py = cy;
        for (let s = 1; s <= CURVE_STEPS; s++) {
          const t = s / CURVE_STEPS;
          const u = 1 - t;
          const x = u * u * u * cx + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t * t * t * end[0];
          const y = u * u * u * cy + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t * t * t * end[1];
          store.add(px, py, x, y, layer, color, width);
          px = x;
          py = y;
        }
        cx = end[0];
        cy = end[1];
        i += n;
      } else if (code === CLOSE) {
        if (cx !== sx || cy !== sy) store.add(cx, cy, sx, sy, layer, color, width);
        cx = sx;
        cy = sy;
      } else {
        // An unknown code means the path format changed; stop rather than misread it.
        throw new Error(`Unknown path code ${String(code)} on page ${pageNumber}`);
      }
    }
  };

  const { fnArray, argsArray } = ops;
  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i];
    const args = argsArray[i] as unknown[];
    switch (fn) {
      case OPS.save:
        stack.push({ ctm, stroke, fill, lineWidth });
        break;
      case OPS.restore: {
        const top = stack.pop();
        if (top) ({ ctm, stroke, fill, lineWidth } = top);
        break;
      }
      case OPS.setLineWidth:
        lineWidth = Number(args[0]);
        break;
      case OPS.transform:
        ctm = multiply(ctm, args as number[]);
        break;
      case OPS.paintFormXObjectBegin:
        stack.push({ ctm, stroke, fill, lineWidth });
        if (Array.isArray(args[0])) ctm = multiply(ctm, args[0] as number[]);
        break;
      case OPS.beginAnnotation:
        // A note or pen stamp is drawn in its own space: [id, rect, transform, matrix].
        stack.push({ ctm, stroke, fill, lineWidth });
        if (Array.isArray(args[2])) ctm = multiply(ctm, args[2] as number[]);
        if (Array.isArray(args[3])) ctm = multiply(ctm, args[3] as number[]);
        break;
      case OPS.endAnnotation:
      case OPS.paintFormXObjectEnd: {
        const top = stack.pop();
        if (top) ({ ctm, stroke, fill, lineWidth } = top);
        break;
      }
      case OPS.setStrokeRGBColor:
        stroke = colorIndex.of(String(args[0]));
        break;
      case OPS.setFillRGBColor:
        fill = colorIndex.of(String(args[0]));
        break;
      case OPS.beginMarkedContent:
        marks.push(0);
        break;
      case OPS.beginMarkedContentProps: {
        const props = args[1] as { id?: string } | null;
        const name = args[0] === 'OC' && props?.id ? layers.get(props.id) ?? '' : '';
        marks.push(name ? layerIndex.of(name) : 0);
        break;
      }
      case OPS.endMarkedContent:
        marks.pop();
        break;
      case OPS.constructPath: {
        const paint = args[0] as number;
        if (paint === OPS.endPath) break;
        const data = (args[1] as ArrayLike<number>[] | null)?.[0];
        if (!data) break;
        const filled = paint === OPS.fill || paint === OPS.eoFill;
        // A filled shape has no pen: its outline is recorded with width -1.
        addPath(data, filled ? fill : stroke, filled ? -1 : penWidth());
        break;
      }
      case OPS.paintImageXObject:
      case OPS.paintImageMaskXObject:
      case OPS.paintInlineImageXObject: {
        // Every image is drawn into the unit square of the current matrix.
        const corners = [point(0, 0), point(1, 0), point(0, 1), point(1, 1)];
        const xs = corners.map((c) => c[0]);
        const ys = corners.map((c) => c[1]);
        const box: Box = { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
        images.push({ box, cover: Math.min(1, ((box.x1 - box.x0) * (box.y1 - box.y0)) / pageArea) });
        break;
      }
      default:
        break;
    }
  }

  const content = await page.getTextContent();
  const vector: VectorData = {
    layers: layerIndex.list,
    colors: colorIndex.list,
    xy: store.xy.subarray(0, store.count * 4),
    layer: store.layer.subarray(0, store.count),
    color: store.color.subarray(0, store.count),
    width: store.width.subarray(0, store.count),
    count: store.count,
  };
  const text = [...textItems(content.items, viewport.transform), ...noteLines(await page.getAnnotations(), viewport)];
  page.cleanup();
  return { pageNumber, width, height, text, vector, images };
}

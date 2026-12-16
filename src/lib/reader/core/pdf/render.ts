/** Draws a PDF page to an image in the browser: for people to check values against, for the AI
 *  route, and to see marks that exist only as ink (a red scribble over a row). */
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { Box } from '../types.ts';

/** Whether the PDF's layers (optional content) show differently on screen and in print, once per document: a layer
 *  shown on screen but not printed (CAD exports) must stay in the page image (release verifier F2). */
const layersCache = new WeakMap<object, Promise<boolean>>();
function layersDiffer(doc: { getOptionalContentConfig: (o?: { intent?: string }) => Promise<unknown> }): Promise<boolean> {
  let p = layersCache.get(doc);
  if (!p) {
    p = (async () => {
      try {
        const [screen, print] = await Promise.all([doc.getOptionalContentConfig({ intent: 'display' }), doc.getOptionalContentConfig({ intent: 'print' })]);
        const groups = (c: unknown): Array<[string, { visible?: boolean }]> => [...((c as { [Symbol.iterator]?: () => Iterator<[string, { visible?: boolean }]> })?.[Symbol.iterator] ? (c as Iterable<[string, { visible?: boolean }]>) : [])];
        const printed = new Map(groups(print).map(([id, g]) => [id, !!g?.visible]));
        return groups(screen).some(([id, g]) => printed.get(id) !== !!g?.visible);
      } catch {
        return true; // unsure: keep the screen drawing
      }
    })();
    layersCache.set(doc, p);
  }
  return p;
}

export interface RenderedPage {
  /** Pixels per PDF point. */
  scale: number;
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
  /** The page as a PNG, for the AI route and the evidence pictures. */
  png: () => Promise<Blob>;
}

function canvasOf(width: number, height: number): OffscreenCanvas | HTMLCanvasElement {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

export async function renderPage(doc: PDFDocumentProxy, pageNumber: number, scale: number): Promise<RenderedPage> {
  const page = await doc.getPage(pageNumber);
  const viewport = page.getViewport({ scale });
  const canvas = canvasOf(Math.ceil(viewport.width), Math.ceil(viewport.height));
  const context = canvas.getContext('2d') as CanvasRenderingContext2D | null;
  if (!context) throw new Error('This browser cannot draw the page');
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  // 'print' renders without waiting for screen frames (requestAnimationFrame), which a browser stops in a hidden tab:
  // with the default intent a reading stood still whenever the person switched tabs (real test, 16 Dec).
  // A markup shown on screen but set not to print (a red line through a sold row) would vanish with 'print': such a page
  // keeps the screen intent (gap review r2, S3).
  // Comment pop-ups and links never draw ink; form fields (widgets) set not to print would vanish, so they count.
  const annotations = await page.getAnnotations().catch(() => [] as { annotationFlags?: number; subtype?: string }[]);
  const screenOnly = annotations.some((a: { annotationFlags?: number; subtype?: string }) => a.subtype !== 'Link' && a.subtype !== 'Popup' && !((a.annotationFlags ?? 0) & 4) && !((a.annotationFlags ?? 0) & 2));
  await page.render({ canvas: canvas as HTMLCanvasElement, canvasContext: context, viewport, intent: screenOnly || (await layersDiffer(doc)) ? 'display' : 'print' }).promise;
  page.cleanup();
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  const png = (): Promise<Blob> => ('convertToBlob' in canvas
    ? canvas.convertToBlob({ type: 'image/png' })
    : new Promise<Blob>((resolve, reject) => (canvas as HTMLCanvasElement).toBlob((b) => (b ? resolve(b) : reject(new Error('The page could not be saved as a picture'))), 'image/png')));
  return { scale, width: canvas.width, height: canvas.height, rgba: data, png };
}

/** Share of a box that is painted strong red, 0 to 1. */
export function redShare(image: RenderedPage, box: Box): number {
  const x0 = Math.max(0, Math.floor(box.x0 * image.scale));
  const y0 = Math.max(0, Math.floor(box.y0 * image.scale));
  const x1 = Math.min(image.width, Math.ceil(box.x1 * image.scale));
  const y1 = Math.min(image.height, Math.ceil(box.y1 * image.scale));
  if (x1 <= x0 || y1 <= y0) return 0;
  let red = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * image.width + x) * 4;
      const r = image.rgba[i]!;
      const g = image.rgba[i + 1]!;
      const b = image.rgba[i + 2]!;
      if (r > 170 && g < 110 && b < 110) red++;
    }
  }
  return red / ((x1 - x0) * (y1 - y0));
}

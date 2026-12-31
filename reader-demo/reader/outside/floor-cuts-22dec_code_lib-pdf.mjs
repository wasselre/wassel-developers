import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url'; import { createRequire } from 'node:module';
const NM = createRequire(import.meta.url).resolve('pdfjs-dist/package.json').replace(/\\/g, '/').replace('pdfjs-dist/package.json', '');
export const pdfjs = await import(pathToFileURL(NM + 'pdfjs-dist/legacy/build/pdf.mjs').href);
export const { createCanvas, loadImage } = await import(pathToFileURL(NM + '@napi-rs/canvas/index.js').href);
export const open = f => pdfjs.getDocument({ data: new Uint8Array(readFileSync(f)), verbosity: 0, isEvalSupported:false,
  standardFontDataUrl: NM+'pdfjs-dist/standard_fonts/', cMapUrl: NM+'pdfjs-dist/cmaps/', cMapPacked:true, wasmUrl: NM+'pdfjs-dist/wasm/' }).promise;
export async function draw(doc, p, width, limitMs=60000){
  const page = await doc.getPage(p), v0 = page.getViewport({scale:1}), vp = page.getViewport({scale: width/v0.width});
  const c = createCanvas(Math.round(vp.width), Math.round(vp.height)), g = c.getContext('2d');
  g.fillStyle='#fff'; g.fillRect(0,0,c.width,c.height);
  const t = page.render({canvasContext:g, viewport:vp, canvas:c}); let late=false;
  const to=setTimeout(()=>{late=true;t.cancel()},limitMs);
  try{ await t.promise }catch(e){ if(!late) throw e } finally{clearTimeout(to)}
  page.cleanup(); return {c, late, page};
}

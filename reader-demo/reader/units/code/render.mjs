// Pictures and enlarged cut-outs (copied from c-baths-reader-v2-22dec, PDF part removed).
import { readFileSync } from 'node:fs';
import { createCanvas, loadImage } from '@napi-rs/canvas';
let chain = Promise.resolve();
const alone = (f) => { const p = chain.then(f); chain = p.catch(() => {}); return p; };
const paper = (w, h) => { const c = createCanvas(w, h), x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high'; return [c, x]; };
const dims = new Map(), size = (file) => { // FAST replay only: picture size without drawing
  if (dims.has(file)) return dims.get(file); const b = readFileSync(file); let i = 2, r;
  if (b[0] === 0x89) r = [b.readUInt32BE(16), b.readUInt32BE(20)];
  else while (i < b.length) { const m = b[i + 1]; if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) { r = [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)]; break; } i += 2 + b.readUInt16BE(i + 2); }
  dims.set(file, r); return r; };
export const draw = (file, box = [0, 0, 1, 1], long = 1600, maxTokens = 3000) => process.env.FAST === '1' ? (() => { const [W, H] = size(file), w = (box[2] - box[0]) * W, h = (box[3] - box[1]) * H, s = Math.min(long / Math.max(w, h), Math.sqrt((maxTokens * 784) / (w * h)) * 0.985, 5); return Promise.resolve({ width: Math.max(1, Math.round(w * s)), height: Math.max(1, Math.round(h * s)), jpeg: Buffer.alloc(0) }); })() : alone(async () => {
  const pic = await loadImage(readFileSync(file)), W = pic.width, H = pic.height;
  const w = (box[2] - box[0]) * W, h = (box[3] - box[1]) * H;
  const s = Math.min(long / Math.max(w, h), Math.sqrt((maxTokens * 784) / (w * h)) * 0.985, 5);
  const cw = Math.max(1, Math.round(w * s)), ch = Math.max(1, Math.round(h * s)), [c, x] = paper(cw, ch);
  x.drawImage(pic, box[0] * W, box[1] * H, w, h, 0, 0, cw, ch);
  return { width: cw, height: ch, jpeg: c.toBuffer('image/jpeg', 90) };
});
export async function darken(pic) {
  if (process.env.FAST === '1') return pic;
  const m = await loadImage(pic.jpeg), [c, x] = paper(m.width, m.height); x.drawImage(m, 0, 0);
  const im = x.getImageData(0, 0, c.width, c.height), d = im.data, grey = [];
  for (let i = 0; i < d.length; i += 4 * 13) grey.push((d[i] + d[i + 1] + d[i + 2]) / 3);
  grey.sort((a, b) => a - b); const mid = grey[grey.length >> 1], power = mid > 240 ? 4 : mid > 205 ? 2 : 1;
  for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) d[i + k] = 255 * (d[i + k] / 255) ** power;
  x.putImageData(im, 0, 0);
  return { ...pic, jpeg: c.toBuffer('image/jpeg', 90) };
}

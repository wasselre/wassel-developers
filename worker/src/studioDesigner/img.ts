/**
 * Image helpers on sharp, loaded lazily like the rest of the worker does (a
 * native module that fails to load must fail the job, not the whole worker).
 */
type SharpFn = typeof import('sharp').default;

let cached: SharpFn | null = null;

export async function getSharp(): Promise<SharpFn> {
  if (cached) return cached;
  const mod = (await import('sharp')) as unknown as { default?: SharpFn } & SharpFn;
  cached = (mod.default ?? mod) as SharpFn;
  return cached;
}

export async function smallJpeg(bytes: Buffer, max = 1024): Promise<{ base64: string; mime: 'image/jpeg' }> {
  const sharp = await getSharp();
  const out = await sharp(bytes).rotate().resize({ width: max, height: max, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();
  return { base64: out.toString('base64'), mime: 'image/jpeg' };
}

export async function toJpeg(bytes: Buffer, quality = 92, maxSide = 2400): Promise<Buffer> {
  const sharp = await getSharp();
  return sharp(bytes).rotate().resize({ width: maxSide, height: maxSide, fit: 'inside', withoutEnlargement: true }).jpeg({ quality }).toBuffer();
}

export async function imageSize(bytes: Buffer): Promise<{ w: number; h: number }> {
  const sharp = await getSharp();
  const m = await sharp(bytes).metadata();
  return { w: m.width ?? 0, h: m.height ?? 0 };
}

/** 64-bit difference hash (hex) — near-duplicate designs have a small Hamming distance. */
export async function dHash(bytes: Buffer): Promise<string> {
  const sharp = await getSharp();
  const px = await sharp(bytes).greyscale().resize(9, 8, { fit: 'fill' }).raw().toBuffer();
  let bits = '';
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) bits += px[y * 9 + x] > px[y * 9 + x + 1] ? '1' : '0';
  }
  let hex = '';
  for (let i = 0; i < 64; i += 4) hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
  return hex;
}

export function hamming(a: string, b: string): number {
  let d = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    let x = parseInt(a[i], 16) ^ parseInt(b[i], 16);
    while (x) { d += x & 1; x >>= 1; }
  }
  return d;
}

/**
 * Median colour of a rectangle (the background a text sits on, roughly — text
 * covers a minority of the box's pixels). Returns #RRGGBB.
 */
export async function medianColor(png: Buffer, box: { x: number; y: number; w: number; h: number }, canvas: { w: number; h: number }): Promise<string | null> {
  const left = Math.max(0, Math.floor(box.x));
  const top = Math.max(0, Math.floor(box.y));
  const width = Math.min(canvas.w - left, Math.ceil(box.w));
  const height = Math.min(canvas.h - top, Math.ceil(box.h));
  if (width < 2 || height < 2) return null;
  const sharp = await getSharp();
  const raw = await sharp(png).extract({ left, top, width, height }).resize(Math.min(width, 64), Math.min(height, 32), { fit: 'fill' }).removeAlpha().raw().toBuffer();
  const rs: number[] = [], gs: number[] = [], bs: number[] = [];
  for (let i = 0; i + 2 < raw.length; i += 3) { rs.push(raw[i]); gs.push(raw[i + 1]); bs.push(raw[i + 2]); }
  const med = (a: number[]) => a.sort((p, q) => p - q)[Math.floor(a.length / 2)] ?? 0;
  const hex = (n: number) => n.toString(16).padStart(2, '0');
  return `#${hex(med(rs))}${hex(med(gs))}${hex(med(bs))}`;
}

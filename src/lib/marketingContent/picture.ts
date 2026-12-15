/**
 * The picture editor's arithmetic (docs/marketing/content.md, "Picture edits"). Every edit is a classical adjustment
 * of the original's own pixels — light, contrast, warmth, saturation and a straightening turn — so the property in the
 * picture stays as it is: nothing is painted in, moved or removed. A turn crops to the largest same-shaped picture
 * inside the turned one, so no empty corner is ever filled. Pure functions, run on a canvas's pixels.
 */
import type { PictureEdit } from './api';

export const NO_EDIT: PictureEdit = { light: 0, contrast: 0, warmth: 0, saturation: 0, angle: 0 };
export const LIMITS = { light: 100, contrast: 100, warmth: 100, saturation: 100, angle: 15 } as const;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function cleanEdit(e: Partial<PictureEdit>): PictureEdit {
  const n = (v: unknown, limit: number) => (typeof v === 'number' && Number.isFinite(v) ? clamp(Math.round(v * 100) / 100, -limit, limit) : 0);
  return {
    light: n(e.light, LIMITS.light), contrast: n(e.contrast, LIMITS.contrast), warmth: n(e.warmth, LIMITS.warmth),
    saturation: n(e.saturation, LIMITS.saturation), angle: n(e.angle, LIMITS.angle), ...(e.auto ? { auto: true } : {}),
  };
}

export const isNoEdit = (e: PictureEdit) => !e.light && !e.contrast && !e.warmth && !e.saturation && !e.angle;

/** Applies light, contrast, warmth and saturation in place to RGBA pixels. Alpha is kept. */
export function adjustPixels(px: Uint8ClampedArray, e: PictureEdit): void {
  const light = e.light * 1.28;                       // ±100 → about half the range
  const c = e.contrast * 1.275;                        // ±100 → ±127.5
  const k = (259 * (c + 255)) / (255 * (259 - c));     // the usual contrast curve around the middle grey
  const warm = e.warmth * 0.3;                         // reds up, blues down
  const sat = 1 + e.saturation / 100;                  // 0 grey … 2 twice as vivid
  for (let i = 0; i < px.length; i += 4) {
    let r = px[i] ?? 0, g = px[i + 1] ?? 0, b = px[i + 2] ?? 0;
    r = k * (r + light - 128) + 128; g = k * (g + light - 128) + 128; b = k * (b + light - 128) + 128;
    r += warm; b -= warm;
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    px[i] = y + (r - y) * sat; px[i + 1] = y + (g - y) * sat; px[i + 2] = y + (b - y) * sat;
  }
}

/**
 * The share of the picture kept after turning it by `degrees`: the largest picture of the same shape inside the turned
 * one, centred. 1 at no turn.
 */
export function keptScale(width: number, height: number, degrees: number): number {
  const a = Math.abs((degrees * Math.PI) / 180);
  if (!a) return 1;
  const cos = Math.cos(a), sin = Math.sin(a);
  return Math.min(width / (width * cos + height * sin), height / (width * sin + height * cos));
}

/** A first suggestion from the picture itself: light toward a middle mean, contrast toward a healthy spread. */
export function autoEdit(px: Uint8ClampedArray): PictureEdit {
  let n = 0, sum = 0, sq = 0, rs = 0, bs = 0;
  for (let i = 0; i < px.length; i += 16) {          // every fourth pixel is enough
    const r = px[i] ?? 0, g = px[i + 1] ?? 0, b = px[i + 2] ?? 0;
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    n += 1; sum += y; sq += y * y; rs += r; bs += b;
  }
  if (!n) return { ...NO_EDIT, auto: true };
  const mean = sum / n, sd = Math.sqrt(Math.max(0, sq / n - mean * mean));
  const light = clamp((122 - mean) / 1.28, -40, 40);
  const contrast = clamp((56 - sd) * 1.2, -20, 40);
  const cast = (rs - bs) / n;                          // a blue cast warms a little, a red one cools
  const warmth = clamp(-cast / 3, -15, 15);
  return cleanEdit({ light, contrast, warmth, saturation: 0, angle: 0, auto: true });
}

/** «فاتح +12 · مستقيم −2°»: what an edit did, in a few words. */
export function editWords(e: Partial<PictureEdit> | null | undefined, ar: boolean): string {
  if (!e) return '';
  const sign = (v: number) => (v > 0 ? `+${v}` : `${v}`.replace('-', '−'));
  const parts: string[] = [];
  const add = (v: unknown, a: string, en: string, unit = '') => { if (typeof v === 'number' && v) parts.push(`${ar ? a : en} ${sign(Math.round(v))}${unit}`); };
  add(e.light, 'الإضاءة', 'Light'); add(e.contrast, 'التباين', 'Contrast'); add(e.warmth, 'الدفء', 'Warmth');
  add(e.saturation, 'تشبّع الألوان', 'Saturation'); add(e.angle, 'الاستقامة', 'Straighten', '°');
  if (e.auto) parts.push(ar ? 'تحسين تلقائي' : 'Auto');
  return parts.join(' · ');
}

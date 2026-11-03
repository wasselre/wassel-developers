// GENERATED from src/lib/studioDesigner/core/formats.ts by scripts/sync-designer-core.mjs. Edit that file and re-run the script.
import type { BrandColor, ColorValue, Composition, FormatKey, LogoVariant } from './types.js';

export interface FormatSpec {
  key: FormatKey;
  width: number;
  height: number;
  label_ar: string;
  label_en: string;
  /** Meta accepts it as an ad placement asset. 16:19 is organic/library only. */
  adPlacement: 'story' | 'feed' | null;
  /**
   * Areas Meta's own buttons and captions cover — text and logo must stay out.
   * px from the top and bottom edge, and a side margin.
   */
  safe: { top: number; bottom: number; side: number };
  /**
   * An organic post never runs as an ad, so Meta's buttons never cover it
   * (2026-11-02): only an edge margin, as Riva's 87 vertical building posts keep
   * their logo and contact in the last 3 to 8 percent of the height. Unset = `safe`.
   */
  organicSafe?: { top: number; bottom: number; side: number };
  /** Smallest text a phone can read at this canvas size (px). */
  minTextPx: number;
}

export const FORMATS: Record<FormatKey, FormatSpec> = {
  '9x16': {
    key: '9x16', width: 1080, height: 1920, label_ar: '٩:١٦ قصص وريلز', label_en: '9:16 Stories & Reels',
    adPlacement: 'story', safe: { top: 250, bottom: 340, side: 60 }, organicSafe: { top: 60, bottom: 50, side: 60 }, minTextPx: 22,
  },
  '4x5': {
    key: '4x5', width: 1080, height: 1350, label_ar: '٤:٥ الموجز', label_en: '4:5 Feed',
    adPlacement: 'feed', safe: { top: 40, bottom: 40, side: 50 }, minTextPx: 20,
  },
  '16x19': {
    key: '16x19', width: 1280, height: 1520, label_ar: '١٦:١٩ (ليس للإعلانات)', label_en: '16:19 (not for ads)',
    adPlacement: null, safe: { top: 40, bottom: 40, side: 56 }, minTextPx: 22,
  },
};

/**
 * Where text and logo may not go on this composition, and whether going there is
 * an error (a paid story: Meta's buttons cover it) or a warning (only too close to the edge).
 */
export function safeArea(comp: Pick<Composition, 'format' | 'purpose'>): { top: number; bottom: number; side: number; strict: boolean } {
  const spec = FORMATS[comp.format];
  const organic = comp.purpose === 'organic';
  return { ...(organic && spec.organicSafe ? spec.organicSafe : spec.safe), strict: spec.adPlacement === 'story' && !organic };
}

export const FORMAT_KEYS: FormatKey[] = ['9x16', '4x5', '16x19'];
export const AD_FORMATS: FormatKey[] = ['9x16', '4x5'];

export function isFormatKey(v: unknown): v is FormatKey {
  return v === '9x16' || v === '4x5' || v === '16x19';
}

/** The product's neutral palette: what each role is until a company sets its own colours in Brand. */
export const BRAND_COLORS: Record<BrandColor, string> = {
  light: '#F6F4EF',
  soft: '#E4DED4',
  accent: '#9C7651',
  dark: '#2F2A25',
  shade: '#1E1B18',
  white: '#FFFFFF',
  black: '#000000',
};

/** One company's colour for every role. */
export type Palette = Record<BrandColor, string>;

const HEX6 = /^#[0-9a-f]{6}$/i;
const channels = (hex: string): [number, number, number] => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
function hexLuminance(hex: string): number {
  const lin = (v: number) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const [r, g, b] = channels(hex);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}
function saturation(hex: string): number {
  const [r, g, b] = channels(hex).map((v) => v / 255) as [number, number, number];
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  return max === 0 ? 0 : (max - min) / max;
}

/**
 * The roles filled from a company's Brand colours: its lightest colour is light, its darkest is dark, its most
 * saturated other colour is the accent, and the next lightest is soft. A role no colour suits keeps the product's
 * neutral value (a "light" that is not light would break contrast), and shade stays a deep version of dark.
 */
export function paletteFromBrand(colors: readonly { hex?: string | null }[] | null | undefined): Palette {
  const hexes = [...new Set((colors ?? []).map((c) => (typeof c?.hex === 'string' ? c.hex.trim() : '')).filter((h) => HEX6.test(h)).map((h) => h.toUpperCase()))];
  const out: Palette = { ...BRAND_COLORS };
  if (!hexes.length) return out;
  const byLum = [...hexes].sort((a, b) => hexLuminance(b) - hexLuminance(a));
  const lightest = byLum[0]!, darkest = byLum[byLum.length - 1]!;
  if (hexLuminance(lightest) >= 0.6) out.light = lightest;
  if (hexLuminance(darkest) <= 0.12) {
    out.dark = darkest;
    const [r, g, b] = channels(darkest);
    out.shade = `#${[r, g, b].map((v) => Math.round(v * 0.6).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
  }
  const rest = hexes.filter((h) => h !== out.light && h !== out.dark);
  const accent = [...rest].sort((a, b) => saturation(b) - saturation(a))[0];
  if (accent && saturation(accent) >= 0.25) out.accent = accent;
  const soft = rest.filter((h) => h !== out.accent && hexLuminance(h) >= 0.45).sort((a, b) => hexLuminance(b) - hexLuminance(a))[0];
  if (soft) out.soft = soft;
  return out;
}

export const BRAND_COLOR_KEYS = Object.keys(BRAND_COLORS) as BrandColor[];

export function isBrandColor(v: unknown): v is BrandColor {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(BRAND_COLORS, v);
}

const HEX = /^#[0-9a-fA-F]{6}$/;

export function isColorValue(v: unknown): v is ColorValue {
  return isBrandColor(v) || (typeof v === 'string' && HEX.test(v));
}

export function colorHex(c: ColorValue | undefined, fallback = '#000000'): string {
  if (!c) return fallback;
  if (isBrandColor(c)) return BRAND_COLORS[c];
  return HEX.test(c) ? c : fallback;
}

export function rgba(c: ColorValue, alpha: number): string {
  const hex = colorHex(c);
  const n = parseInt(hex.slice(1), 16);
  const a = Math.max(0, Math.min(1, alpha));
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${Number(a.toFixed(3))})`;
}

/** Relative luminance (WCAG) of a hex colour. */
export function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (ch[0] ?? 0) + 0.7152 * (ch[1] ?? 0) + 0.0722 * (ch[2] ?? 0);
}

export function contrastRatio(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  const [hi, lo] = la > lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

/** The aspect (width / height) a logo is given when its file's own size is not known. */
export const LOGO_ASPECT: Record<LogoVariant, number> = { logo: 2.5 };

/** Clear space around the logo: one quarter of its height. */
export function logoClearSpace(width: number, aspect: number = LOGO_ASPECT.logo): number {
  return Math.round((width / aspect) * 0.25);
}

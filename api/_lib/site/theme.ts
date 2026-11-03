/**
 * A site's design as CSS variables: the template's look with the company's choices on
 * top (src/lib/site/blocks.ts, Theme). Colours come from the theme, else the company's
 * own colour from its profile; text on a colour is black or white, whichever reads.
 */
import { FONTS, type FontKey, type Theme } from '../../../src/lib/site/blocks.js';

const HEX = /^#[0-9a-f]{6}$/i;

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

/** Text that reads on this colour. */
export const inkOn = (hex: string): string => (luminance(hex) > 0.45 ? '#111827' : '#ffffff');

/** The company colour, or a quiet slate when none is set. */
export function brandColors(primary: string): { brand: string; ink: string } {
  const brand = HEX.test(primary) ? primary : '#374151';
  return { brand, ink: inkOn(brand) };
}

const SURFACES: Record<Theme['surface'], Record<string, string>> = {
  light: { bg: '#fafaf9', surface: '#ffffff', surface2: '#f4f4f5', ink: '#111827', soft: '#6b7280', line: '#e5e7eb', field: '#d1d5db', shadow: '0 1px 2px rgba(17,24,39,.06),0 8px 24px rgba(17,24,39,.06)' },
  warm: { bg: '#faf7f2', surface: '#fffdf9', surface2: '#f3ede4', ink: '#1c1917', soft: '#78716c', line: '#e7e0d6', field: '#d6cfc4', shadow: '0 1px 2px rgba(28,25,23,.06),0 8px 24px rgba(28,25,23,.07)' },
  cool: { bg: '#f5f7fa', surface: '#ffffff', surface2: '#eef2f7', ink: '#0f172a', soft: '#64748b', line: '#e2e8f0', field: '#cbd5e1', shadow: '0 1px 2px rgba(15,23,42,.06),0 8px 24px rgba(15,23,42,.07)' },
  dark: { bg: '#0b0d12', surface: '#141821', surface2: '#1c2230', ink: '#f3f4f6', soft: '#9ca3af', line: '#2a3140', field: '#3a4254', shadow: '0 1px 2px rgba(0,0,0,.4),0 10px 30px rgba(0,0,0,.35)' },
};

const RADII: Record<Theme['radius'], [string, string]> = { sharp: ['4px', '4px'], soft: ['10px', '10px'], round: ['18px', '14px'] };

const family = (key: FontKey) => `"${FONTS[key].family}"`;
const STACK = 'system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans Arabic",Arial,sans-serif';

export interface ThemeOutput {
  /** :root variables and the template's own rules. */
  css: string;
  /** <link> elements for fonts served by Google Fonts; '' for the app's own fonts. */
  fontLinks: string;
  /** The font file to preload, when it is the app's own. */
  preload: string;
  brand: string;
  classes: string;
}

export function themeCss(theme: Theme, companyColor: string): ThemeOutput {
  const { brand, ink } = brandColors(HEX.test(theme.primary) ? theme.primary : companyColor);
  const accent = HEX.test(theme.accent) ? theme.accent : brand;
  const s = SURFACES[theme.surface];
  const [r, rb] = RADII[theme.radius];
  const body = theme.font;
  const head = theme.heading_font || theme.font;
  const vars = [
    `--brand:${brand}`, `--brand-ink:${ink}`, `--accent:${accent}`, `--accent-ink:${inkOn(accent)}`,
    `--bg:${s.bg}`, `--surface:${s.surface}`, `--surface2:${s.surface2}`, `--ink:${s.ink}`, `--soft:${s.soft}`, `--line:${s.line}`, `--field:${s.field}`,
    `--shadow:${s.shadow}`, `--r:${r}`, `--rb:${theme.buttons === 'pill' ? '999px' : rb}`,
    `--font:${family(body)},${STACK}`, `--font-h:${family(head)},${family(body)},${STACK}`,
  ].join(';');
  const google = [...new Set([body, head])].map((k) => FONTS[k].google).filter((g): g is NonNullable<typeof g> => !!g);
  const fontLinks = google.length
    ? `<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="https://fonts.googleapis.com/css2?${google.map((g) => `family=${g}`).join('&')}&display=swap">`
    : '';
  const preload = body === 'tajawal' ? '/brand/fonts/Tajawal-Medium.woff2' : '';
  const classes = [`t-${theme.template}`, `sf-${theme.surface}`, `hd-${theme.header}`, `ft-${theme.footer}`, `bt-${theme.buttons}`].join(' ');
  return { css: `:root{${vars}}`, fontLinks, preload, brand, classes };
}

/** The app's own font files; the others come from Google Fonts. */
export const LOCAL_FONTS_CSS = `@font-face{font-family:Tajawal;src:url(/brand/fonts/Tajawal-Medium.woff2) format('woff2');font-weight:400 500;font-display:swap}
@font-face{font-family:Tajawal;src:url(/brand/fonts/Tajawal-Bold.woff2) format('woff2');font-weight:600 800;font-display:swap}
@font-face{font-family:Amiri;src:url(/brand/fonts/Amiri-Regular.woff2) format('woff2');font-weight:400 800;font-display:swap}`;

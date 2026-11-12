/**
 * The brochure designer's page layouts (plan AI-24, ported from the source system through
 * scripts/product/neutralize.mjs): pure HTML builders drawn by Chromium into a vector PDF (render.ts), in the
 * COMPANY's brand (product rule 4): its colours (four page tones made from its Brand palette, palettesFor), its
 * logo, or its name when Brand has no logo yet. A brochure profile picks a layout and its settings for each
 * page; the writer fills the words; the picker fills the pictures. Learned from other brochures: the STRUCTURE
 * (which pages, how a page is built, how pictures are used); never their brand: fonts are Amiri and Tajawal.
 *
 * Pages are A4 at 96 dpi (794 × 1123 portrait, 1123 × 794 landscape). Every text box that can overflow is
 * a `.fit` box: the fit script shrinks its type (down to 72%) and reports what still does not fit.
 */
import { BRAND_COLORS, iconSvg, isIconKey, type IconKey, type Palette } from '../studioDesigner/core/index.js';
import { FONT_AMIRI_400_WOFF2, FONT_TAJAWAL_500_WOFF2, FONT_TAJAWAL_700_WOFF2 } from '../studioDesigner/core/fontData.js';

export const LAYOUT_KEYS = ['cover', 'statement', 'split', 'full_picture', 'gallery', 'features', 'numbers', 'location', 'unit', 'units_table', 'payment', 'closing'] as const;
export type LayoutKey = (typeof LAYOUT_KEYS)[number];
export const isLayoutKey = (v: unknown): v is LayoutKey => typeof v === 'string' && (LAYOUT_KEYS as readonly string[]).includes(v);

/** What each layout is for, how many pictures it takes and which words it carries: the writer and the profile builder read this. */
export const LAYOUTS: Record<LayoutKey, { ar: string; en: string; use: string; pictures: [number, number]; words: string }> = {
  cover: { ar: 'غلاف', en: 'Cover', use: 'the first page: one strong picture of the building, the project name, a short line', pictures: [1, 1], words: 'eyebrow (status or district, 2-5 words), headline (a selling line, 3-8 words; the project name is added by the code)' },
  statement: { ar: 'صفحة نص', en: 'Statement', use: 'an idea in words: the project story, the developer, the vision, a promise', pictures: [0, 1], words: 'eyebrow, headline (3-10 words), body (30-110 words)' },
  split: { ar: 'صورة ونص', en: 'Picture and text', use: 'one picture beside a block of words: a part of the project, a lifestyle idea, an amenity', pictures: [1, 1], words: 'eyebrow, headline (3-9 words), body (20-80 words), bullets (0-6 short lines)' },
  full_picture: { ar: 'صورة كاملة', en: 'Full picture', use: 'a mood page: one picture fills the page with a short caption', pictures: [1, 1], words: 'headline (2-7 words), body (0-25 words)' },
  gallery: { ar: 'معرض صور', en: 'Gallery', use: 'two to four pictures together: interiors, exteriors, details', pictures: [2, 4], words: 'headline (2-7 words), captions (one 1-4 word caption per picture, optional)' },
  features: { ar: 'المميزات', en: 'Features', use: 'the project or unit features as icons with short labels', pictures: [0, 1], words: 'headline (2-6 words), body (0-30 words), items (4-12, each a label of 1-5 words and an icon)' },
  numbers: { ar: 'أرقام', en: 'Numbers', use: 'the project in big numbers: units, areas, floors, handover', pictures: [0, 1], words: 'headline (2-6 words), body (0-40 words), items (2-6, each a value from the facts and a 1-4 word label)' },
  location: { ar: 'الموقع', en: 'Location', use: 'where the project is: district, city, what is near and how far (only distances the facts give)', pictures: [0, 1], words: 'eyebrow, headline (2-7 words), body (15-60 words), items (0-8 places, each a label and a distance from the facts)' },
  unit: { ar: 'نموذج وحدة', en: 'Unit type', use: 'one unit type: its floor plan, its numbers and what is in it', pictures: [0, 2], words: 'eyebrow (the unit type), headline (2-6 words), items (area, bedrooms, bathrooms, price from the facts), bullets (the components, up to 10)' },
  units_table: { ar: 'جدول الوحدات', en: 'Units table', use: 'every unit type side by side in one table', pictures: [0, 0], words: 'headline (2-6 words), table (one row per unit type from the facts), body (0-25 words)' },
  payment: { ar: 'خطة الدفع', en: 'Payment plan', use: 'how the price is paid, only when the facts give a payment plan', pictures: [0, 0], words: 'headline (2-6 words), items (2-5 steps, each a percent or amount from the facts and a label), body (0-30 words)' },
  closing: { ar: 'الغلاف الأخير', en: 'Back cover', use: 'the last page: an invitation to visit or call and how to reach us', pictures: [0, 1], words: 'headline (an invitation, 3-9 words), body (0-25 words)' },
};

export interface PageColors { bg: string; bg2: string; fg: string; muted: string; accent: string; rule: string }
export const PALETTE_KEYS = ['light', 'dark', 'warm', 'sand'] as const;
export type PaletteKey = (typeof PALETTE_KEYS)[number];
export const isPalette = (v: unknown): v is PaletteKey => typeof v === 'string' && (PALETTE_KEYS as readonly string[]).includes(v);
/** What each page tone is, for the profile builder. */
export const PALETTE_NOTES: Record<PaletteKey, string> = {
  light: "the company's lightest colour with its dark colour for the words",
  dark: "the company's deepest colour with light words",
  warm: "the company's dark colour with light words and a soft accent",
  sand: "the company's soft colour with dark words",
};

const hex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
/** a moved toward b by t (0 to 1). */
export function mix(a: string, b: string, t: number): string {
  const x = hex(a), y = hex(b);
  return `#${x.map((v, i) => Math.round(v + (y[i]! - v) * t).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}

/** The four page tones made from one company's palette (studioDesigner/core paletteFromBrand). */
export function palettesFor(p: Palette = BRAND_COLORS): Record<PaletteKey, PageColors> {
  return {
    light: { bg: p.light, bg2: mix(p.light, p.soft, 0.6), fg: p.dark, muted: mix(p.dark, p.light, 0.3), accent: p.accent, rule: mix(p.soft, p.dark, 0.12) },
    dark: { bg: p.shade, bg2: p.dark, fg: p.light, muted: mix(p.light, p.shade, 0.22), accent: mix(p.accent, p.light, 0.25), rule: mix(p.dark, p.light, 0.18) },
    warm: { bg: p.dark, bg2: mix(p.dark, p.shade, 0.5), fg: p.light, muted: mix(p.light, p.dark, 0.15), accent: p.soft, rule: mix(p.dark, p.light, 0.25) },
    sand: { bg: p.soft, bg2: p.light, fg: p.dark, muted: mix(p.dark, p.soft, 0.25), accent: mix(p.accent, p.dark, 0.35), rule: mix(p.soft, p.dark, 0.18) },
  };
}

/** Who the brochure is for: the company's tones, its logo (or its name) and the shade under words on pictures. */
export interface BrochureLook {
  palettes: Record<PaletteKey, PageColors>;
  logo: { dataUri: string; aspect: number } | null;
  company: string;
  /** Light words on a picture, and their softer second colour. */
  on: string;
  on2: string;
  /** The shade under words on a picture, as r,g,b. */
  shade: string;
}
export function lookFor(p: Palette = BRAND_COLORS, logo: BrochureLook['logo'] = null, company = ''): BrochureLook {
  return { palettes: palettesFor(p), logo, company, on: p.light, on2: mix(p.soft, p.light, 0.3), shade: hex(p.shade).join(',') };
}

export interface BrochureTheme {
  palette: PaletteKey;
  headline_font: 'Amiri' | 'Tajawal';
  decoration: 'none' | 'rule' | 'triangles';
  page_numbers: boolean;
  margins: 'airy' | 'tight';
}
export const DEFAULT_THEME: BrochureTheme = { palette: 'light', headline_font: 'Amiri', decoration: 'rule', page_numbers: true, margins: 'airy' };

export interface PageItem { icon?: string; value?: string; label: string }
export interface PageCopy {
  eyebrow?: string; headline?: string; headline_en?: string; body?: string; body_en?: string;
  bullets?: string[]; items?: PageItem[]; captions?: string[];
  table?: { head: string[]; rows: string[][] };
}
export interface PageParams {
  /** The page's own colours, else the brochure's. */
  tone?: PaletteKey;
  /** cover / full_picture: where the words sit. */
  words_at?: 'top' | 'bottom' | 'center';
  /** split / features / numbers / location / statement: where the picture sits. */
  picture?: 'none' | 'start' | 'end' | 'top' | 'bottom' | 'background' | 'strip';
  /** split: the picture's share of the page (0.35 to 0.65). */
  picture_share?: number;
  /** features: how the items are drawn. */
  items_style?: 'grid' | 'pills' | 'list';
  align?: 'start' | 'center';
}
export interface RenderPage {
  layout: LayoutKey;
  params: PageParams;
  copy: PageCopy;
  /** data: URIs, in the order the layout uses them. */
  pictures: string[];
  /** What each picture is (plan, exterior, interior…), parallel to pictures. */
  kinds?: string[];
  /** Fixed by code from the company profile, never by the writer: the back cover's credit and contact lines. */
  fixed: { project: string; domain: string; credit?: string | null; contact?: string[]; locationLabel?: string | null };
}

export const PAGE_PX = { portrait: { w: 794, h: 1123 }, landscape: { w: 1123, h: 794 } } as const;

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));
const isEn = (s: string) => !/[؀-ۿ]/.test(s) && /[A-Za-z]/.test(s);
const dirOf = (s: string) => (isEn(s) ? 'ltr' : 'rtl');
const clean = (s: string | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
const svgAsImg = (svg: string) => `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;

export const FONT_CSS = [
  `@font-face{font-family:'Tajawal';font-weight:500;font-style:normal;font-display:block;src:url(data:font/woff2;base64,${FONT_TAJAWAL_500_WOFF2}) format('woff2')}`,
  `@font-face{font-family:'Tajawal';font-weight:700;font-style:normal;font-display:block;src:url(data:font/woff2;base64,${FONT_TAJAWAL_700_WOFF2}) format('woff2')}`,
  `@font-face{font-family:'Amiri';font-weight:400;font-style:normal;font-display:block;src:url(data:font/woff2;base64,${FONT_AMIRI_400_WOFF2}) format('woff2')}`,
].join('\n');

/** A band of small triangles in the accent colour (the triangles decoration). */
const triangles = (color: string) => svgAsImg(`<svg xmlns="http://www.w3.org/2000/svg" width="44" height="22" viewBox="0 0 44 22"><path d="M0 22 11 0 22 22ZM22 22 33 6 44 22Z" fill="${color}"/></svg>`);

function baseCss(theme: BrochureTheme, w: number, h: number, landscape: boolean, look: BrochureLook): string {
  const m = theme.margins === 'tight' ? (landscape ? 44 : 40) : (landscape ? 64 : 56);
  const hf = theme.headline_font === 'Amiri' ? `'Amiri', 'Tajawal', serif` : `'Tajawal', sans-serif`;
  const hw = theme.headline_font === 'Amiri' ? 400 : 700;
  return `${FONT_CSS}
*{box-sizing:border-box;margin:0;padding:0}
html,body{background:#fff}
@page{size:${w}px ${h}px;margin:0}
.page{width:${w}px;height:${h}px;position:relative;overflow:hidden;direction:rtl;font-family:'Tajawal',sans-serif;font-weight:500;color:var(--fg);background:var(--bg);break-after:page;page-break-after:always;--m:${m}px}
.page:last-child{break-after:auto;page-break-after:auto}
.h{font-family:${hf};font-weight:${hw};line-height:1.25;color:var(--fg);font-size:calc(var(--fs,1) * var(--hs,40px))}
.h.big{--hs:${landscape ? 60 : 56}px}
.h.mid{--hs:${landscape ? 40 : 36}px}
.h.sm{--hs:${landscape ? 30 : 28}px}
.en{direction:ltr;text-align:start;font-family:'Tajawal',sans-serif;font-weight:500;color:var(--muted);font-size:calc(var(--fs,1) * 15px);line-height:1.5;margin-top:6px}
.eye{font-weight:700;color:var(--accent);font-size:calc(var(--fs,1) * 14px);line-height:1.4;margin-bottom:12px}
.body{font-size:calc(var(--fs,1) * ${landscape ? 16 : 15.5}px);line-height:1.85;color:var(--fg);opacity:.92}
.body + .body{margin-top:10px}
.rule{width:56px;height:3px;background:var(--accent);margin:18px 0}
.tri{height:22px;background-image:url("${triangles(look.palettes[theme.palette].accent)}");background-size:auto 22px;background-repeat:repeat-x;opacity:.55}
.fit{overflow:hidden;min-height:0}
/* Amiri's ink can extend beyond the final line box, especially on the cover's oversized project name. */
.cover-words{padding-block-end:32px;overflow-wrap:anywhere}
.unit-title{padding-block-end:14px;overflow-wrap:anywhere}
.unit-details{overflow-wrap:anywhere}
.pic{position:absolute;overflow:hidden;background:var(--bg2)}
.pic img{width:100%;height:100%;object-fit:cover;display:block}
.pic.contain img{object-fit:contain;background:#fff}
.logo{position:absolute;width:${landscape ? 120 : 108}px}
.logo img{width:100%;display:block}
.pn{position:absolute;bottom:22px;left:var(--m);font-size:11px;color:var(--muted);letter-spacing:.04em;direction:ltr}
.pt{position:absolute;bottom:22px;right:var(--m);font-size:11px;color:var(--muted)}
ul.bul{list-style:none;margin-top:14px;display:grid;gap:8px}
ul.bul li{position:relative;padding-inline-start:18px;font-size:calc(var(--fs,1) * 15px);line-height:1.6}
ul.bul li::before{content:'';position:absolute;inset-inline-start:0;top:.62em;width:7px;height:7px;border-radius:50%;background:var(--accent)}
.items{display:grid;gap:14px}
.item{display:flex;align-items:center;gap:12px;min-width:0}
.item .ic{flex:none;width:44px;height:44px;border-radius:50%;border:1.5px solid var(--accent);display:grid;place-items:center}
.item .ic img{width:22px;height:22px}
.item .lb{font-size:calc(var(--fs,1) * 15px);line-height:1.4;min-width:0}
.item .vl{font-weight:700;font-size:calc(var(--fs,1) * 17px);line-height:1.3}
.pill{display:inline-flex;align-items:center;gap:10px;border:1.5px solid var(--accent);border-radius:999px;padding:10px 18px;font-size:calc(var(--fs,1) * 15px)}
.pill img{width:20px;height:20px}
.card{background:var(--bg2);border-radius:14px;padding:18px;display:flex;flex-direction:column;gap:10px;align-items:flex-start;min-width:0}
.card .ic{width:40px;height:40px;border-radius:12px;background:var(--bg);display:grid;place-items:center}
.card .ic img{width:22px;height:22px}
.num .v{font-family:${hf};font-weight:${hw};font-size:calc(var(--fs,1) * ${landscape ? 50 : 44}px);line-height:1.1;color:var(--accent);direction:ltr;unicode-bidi:plaintext}
.num .l{font-size:calc(var(--fs,1) * 14px);line-height:1.45;color:var(--muted);margin-top:6px}
table.tb{width:100%;border-collapse:collapse;font-size:calc(var(--fs,1) * 14.5px)}
table.tb th{font-weight:700;text-align:start;color:var(--accent);padding:12px 10px;border-bottom:2px solid var(--accent)}
table.tb td{padding:12px 10px;border-bottom:1px solid var(--rule);vertical-align:top}
.shade-b{position:absolute;inset:0;background:linear-gradient(to top, rgba(${look.shade},.88) 0%, rgba(${look.shade},.55) 35%, rgba(${look.shade},0) 68%)}
.shade-t{position:absolute;inset:0;background:linear-gradient(to bottom, rgba(${look.shade},.82) 0%, rgba(${look.shade},.45) 34%, rgba(${look.shade},0) 64%)}
.shade-c{position:absolute;inset:0;background:rgba(${look.shade},.48)}
.shade-all{position:absolute;inset:0;background:rgba(${look.shade},.72)}
.on{color:${look.on}}
.on .h,.on .body,.on .lb,.on .vl{color:${look.on}}
.on .eye{color:${look.on2}}
.on .en{color:${look.on2}}
.logo-name{font-family:'Amiri','Tajawal',serif;font-size:26px;line-height:1.2;white-space:nowrap}
`;
}

const vars = (c: PageColors) => `--bg:${c.bg};--bg2:${c.bg2};--fg:${c.fg};--muted:${c.muted};--accent:${c.accent};--rule:${c.rule}`;
const iconImg = (key: string | undefined, color: string) => {
  const k: IconKey = isIconKey(key) ? key : 'feature';
  return `<img src="${svgAsImg(iconSvg(k, color, 1.6))}" alt="">`;
};
/** The company's logo as its file is, or its name in the headline type when Brand has no logo yet. */
function logoHtml(look: BrochureLook, color: string, widthPx: number): string {
  if (look.logo) return `<img src="${look.logo.dataUri}" alt="" style="width:100%;max-height:${Math.round(widthPx * 0.9)}px;object-fit:contain;display:block">`;
  return look.company ? `<div class="logo-name" style="color:${color}">${esc(look.company)}</div>` : '';
}

function heading(c: PageCopy, size: 'big' | 'mid' | 'sm', theme: BrochureTheme, opts: { rule?: boolean } = {}): string {
  const parts: string[] = [];
  if (clean(c.eyebrow)) parts.push(`<div class="eye" dir="${dirOf(clean(c.eyebrow))}">${esc(clean(c.eyebrow))}</div>`);
  if (clean(c.headline)) parts.push(`<div class="h ${size}" dir="${dirOf(clean(c.headline))}">${esc(clean(c.headline))}</div>`);
  if (clean(c.headline_en)) parts.push(`<div class="en">${esc(clean(c.headline_en))}</div>`);
  if (opts.rule !== false && theme.decoration === 'rule' && clean(c.headline)) parts.push('<div class="rule"></div>');
  return parts.join('');
}
function bodyHtml(c: PageCopy): string {
  const out: string[] = [];
  for (const para of clean(c.body) ? (c.body ?? '').split(/\n+/).map((x) => x.trim()).filter(Boolean) : []) out.push(`<p class="body" dir="${dirOf(para)}">${esc(para)}</p>`);
  if (clean(c.body_en)) out.push(`<p class="en">${esc(clean(c.body_en))}</p>`);
  return out.join('');
}
function bullets(c: PageCopy): string {
  const b = (c.bullets ?? []).map(clean).filter(Boolean);
  return b.length ? `<ul class="bul">${b.map((x) => `<li dir="${dirOf(x)}">${esc(x)}</li>`).join('')}</ul>` : '';
}
function pic(src: string | undefined, style: string, extra = ''): string {
  return src ? `<div class="pic ${extra}" style="${style}"><img src="${src}" alt=""></div>` : '';
}
function chrome(n: number, total: number, theme: BrochureTheme, fixed: RenderPage['fixed'], light: boolean, look: BrochureLook): string {
  if (!theme.page_numbers || n === 1 || n === total) return '';
  const color = light ? `color:${look.on2}` : '';
  return `<div class="pn" style="${color}">${String(n).padStart(2, '0')}</div><div class="pt" style="${color}">${esc(fixed.project)}</div>`;
}

/* ── layouts ──────────────────────────────────────────────────────────── */

type Ctx = { w: number; h: number; landscape: boolean; theme: BrochureTheme; n: number; total: number; look: BrochureLook };

function cover(p: RenderPage, x: Ctx): string {
  const at = p.params.words_at ?? 'bottom';
  const shade = at === 'top' ? 'shade-t' : at === 'center' ? 'shade-c' : 'shade-b';
  const pos = at === 'top' ? 'top:var(--m)' : at === 'center' ? 'top:50%;transform:translateY(-50%)' : 'bottom:calc(var(--m) + 10px)';
  const align = p.params.align === 'center' || at === 'center' ? 'text-align:center;align-items:safe center;' : '';
  const logoTop = at === 'top' ? 'bottom:var(--m)' : 'top:var(--m)';
  return `${pic(p.pictures[0], 'inset:0')}<div class="${shade}"></div>
<div class="logo" style="${logoTop};inset-inline-start:var(--m)">${logoHtml(x.look, x.look.on, x.landscape ? 120 : 108)}</div>
<div class="on fit cover-words" style="position:absolute;inset-inline:var(--m);${pos};display:flex;flex-direction:column;${align}max-height:${Math.round(x.h * 0.46)}px">
${clean(p.copy.eyebrow) ? `<div class="eye">${esc(clean(p.copy.eyebrow))}</div>` : ''}
<div class="h" style="--hs:${x.landscape ? 92 : 84}px;line-height:1.1">${esc(p.fixed.project)}</div>
${clean(p.copy.headline) ? `<div class="h" style="--hs:${x.landscape ? 30 : 28}px;margin-top:14px;opacity:.95">${esc(clean(p.copy.headline))}</div>` : ''}
${clean(p.copy.headline_en) ? `<div class="en">${esc(clean(p.copy.headline_en))}</div>` : ''}
</div>`;
}

function statement(p: RenderPage, x: Ctx): string {
  const where = p.params.picture ?? (p.pictures[0] ? 'strip' : 'none');
  const src = p.pictures[0];
  const center = p.params.align === 'center';
  let picHtml = '';
  let box = `inset:var(--m);top:${Math.round(x.h * 0.16)}px;bottom:calc(var(--m) + 30px)`;
  if (src && (where === 'strip' || where === 'bottom')) {
    const ph = Math.round(x.h * (x.landscape ? 0.42 : 0.38));
    picHtml = pic(src, `inset-inline:0;bottom:0;height:${ph}px`);
    box = `inset-inline:var(--m);top:${Math.round(x.h * 0.12)}px;bottom:${ph + 40}px`;
  } else if (src && (where === 'start' || where === 'end' || where === 'top')) {
    const pw = Math.round(x.w * 0.4);
    const side = where === 'end' ? 'inset-inline-end:0' : 'inset-inline-start:0';
    picHtml = pic(src, `top:0;bottom:0;${side};width:${pw}px`);
    box = `top:${Math.round(x.h * 0.14)}px;bottom:calc(var(--m) + 30px);${where === 'end' ? 'inset-inline-start:var(--m);inset-inline-end:' + (pw + 48) + 'px' : 'inset-inline-end:var(--m);inset-inline-start:' + (pw + 48) + 'px'}`;
  }
  return `${picHtml}<div class="fit" style="position:absolute;${box};display:flex;flex-direction:column;${center ? 'text-align:center;align-items:center' : ''};max-width:${x.landscape ? 760 : 680}px">
${heading(p.copy, 'big', x.theme)}${bodyHtml(p.copy)}${bullets(p.copy)}</div>
${x.theme.decoration === 'triangles' && !(src && where === 'strip') ? '<div class="tri" style="position:absolute;inset-inline:0;bottom:56px"></div>' : ''}`;
}

function split(p: RenderPage, x: Ctx): string {
  const share = Math.min(0.65, Math.max(0.35, p.params.picture_share ?? 0.52));
  let where = p.params.picture ?? (x.landscape ? 'start' : 'top');
  if (!x.landscape && (where === 'start' || where === 'end')) where = 'top';
  if (x.landscape && (where === 'top' || where === 'bottom')) where = 'start';
  let picStyle: string, textStyle: string;
  if (where === 'top' || where === 'bottom') {
    const ph = Math.round(x.h * share);
    picStyle = `inset-inline:0;${where}:0;height:${ph}px`;
    textStyle = `inset-inline:var(--m);${where === 'top' ? `top:${ph + 44}px;bottom:calc(var(--m) + 30px)` : `top:var(--m);bottom:${ph + 40}px`};justify-content:center`;
  } else {
    const pw = Math.round(x.w * share);
    picStyle = `top:0;bottom:0;${where === 'end' ? 'inset-inline-end:0' : 'inset-inline-start:0'};width:${pw}px`;
    textStyle = `top:var(--m);bottom:calc(var(--m) + 30px);${where === 'end' ? `inset-inline-start:var(--m);inset-inline-end:${pw + 52}px` : `inset-inline-end:var(--m);inset-inline-start:${pw + 52}px`};justify-content:center`;
  }
  return `${pic(p.pictures[0], picStyle)}<div class="fit" style="position:absolute;${textStyle};display:flex;flex-direction:column">
${heading(p.copy, 'mid', x.theme)}${bodyHtml(p.copy)}${bullets(p.copy)}</div>`;
}

function fullPicture(p: RenderPage, x: Ctx): string {
  const at = p.params.words_at ?? 'bottom';
  const shade = at === 'top' ? 'shade-t' : 'shade-b';
  const pos = at === 'top' ? 'top:var(--m)' : 'bottom:calc(var(--m) + 6px)';
  const has = clean(p.copy.headline) || clean(p.copy.body);
  return `${pic(p.pictures[0], 'inset:0')}${has ? `<div class="${shade}"></div>` : ''}
${has ? `<div class="on fit" style="position:absolute;inset-inline:var(--m);${pos};max-width:${Math.round(x.w * 0.62)}px;max-height:${Math.round(x.h * 0.34)}px;display:flex;flex-direction:column">${heading(p.copy, 'mid', x.theme, { rule: false })}${bodyHtml(p.copy)}</div>` : ''}`;
}

function gallery(p: RenderPage, x: Ctx): string {
  const pics = p.pictures.slice(0, 4);
  const head = Math.round(x.h * (x.landscape ? 0.2 : 0.17));
  const g = 10;
  const top = head, left = 0, W = x.w, H = x.h - head;
  const cells: [number, number, number, number][] = [];
  if (pics.length <= 2) {
    if (x.landscape) { const cw = (W - g) / 2; cells.push([top, left, cw, H], [top, left + cw + g, cw, H]); }
    else { const ch = (H - g) / 2; cells.push([top, left, W, ch], [top + ch + g, left, W, ch]); }
  } else if (pics.length === 3) {
    if (x.landscape) { const big = W * 0.58; const sw = W - big - g; const sh = (H - g) / 2; cells.push([top, left, big, H], [top, left + big + g, sw, sh], [top + sh + g, left + big + g, sw, sh]); }
    else { const bh = H * 0.56; const sh = H - bh - g; const sw = (W - g) / 2; cells.push([top, left, W, bh], [top + bh + g, left, sw, sh], [top + bh + g, left + sw + g, sw, sh]); }
  } else { const cw = (W - g) / 2, ch = (H - g) / 2; cells.push([top, left, cw, ch], [top, left + cw + g, cw, ch], [top + ch + g, left, cw, ch], [top + ch + g, left + cw + g, cw, ch]); }
  const caps = (p.copy.captions ?? []).map(clean);
  const tiles = pics.map((src, i) => {
    const [t, l, w, h] = cells[i]!;
    const cap = caps[i];
    return `<div class="pic" style="top:${Math.round(t)}px;inset-inline-start:${Math.round(l)}px;width:${Math.round(w)}px;height:${Math.round(h)}px"><img src="${src}" alt="">${cap ? `<div style="position:absolute;inset-inline-start:14px;bottom:12px;background:rgba(${x.look.shade},.62);color:${x.look.on};font-size:13px;padding:6px 12px;border-radius:999px">${esc(cap)}</div>` : ''}</div>`;
  }).join('');
  return `<div class="fit" style="position:absolute;inset-inline:var(--m);top:${Math.round(head * 0.28)}px;height:${Math.round(head * 0.66)}px;display:flex;flex-direction:column;justify-content:center">${heading(p.copy, 'sm', x.theme, { rule: false })}</div>${tiles}`;
}

function itemsHtml(items: PageItem[], style: 'grid' | 'pills' | 'list', accent: string, cols: number, roomy = false): string {
  if (style === 'pills') return `<div style="display:flex;flex-wrap:wrap;gap:12px">${items.map((it) => `<span class="pill">${iconImg(it.icon, accent)}<span dir="${dirOf(it.label)}">${esc(it.value ? `${it.value} ${it.label}` : it.label)}</span></span>`).join('')}</div>`;
  if (style === 'list') return `<div class="items" style="grid-template-columns:repeat(${cols},minmax(0,1fr))">${items.map((it) => `<div class="item"><span class="ic">${iconImg(it.icon, accent)}</span><span>${it.value ? `<div class="vl">${esc(it.value)}</div>` : ''}<div class="lb" dir="${dirOf(it.label)}">${esc(it.label)}</div></span></div>`).join('')}</div>`;
  // Fixed pixel cards ignored --fs and silently lost their last row. Every vertical dimension now follows it.
  const compact = items.length >= 8 && !roomy;
  const pad = compact ? 8 : roomy ? 26 : 18;
  const gap = compact ? 6 : roomy ? 14 : 10;
  const gridGap = compact ? 8 : roomy ? 18 : 14;
  const icon = compact ? 28 : roomy ? 52 : 40;
  const glyph = compact ? 18 : roomy ? 26 : 22;
  const label = compact ? 14 : roomy ? 17 : 15;
  return `<div style="display:grid;grid-template-columns:repeat(${cols},minmax(0,1fr));gap:calc(var(--fs,1) * ${gridGap}px)">${items.map((it) => `<div class="card" style="padding:calc(var(--fs,1) * ${pad}px);gap:calc(var(--fs,1) * ${gap}px)"><span class="ic" style="width:calc(var(--fs,1) * ${icon}px);height:calc(var(--fs,1) * ${icon}px)">${iconImg(it.icon, accent).replace('<img', `<img style="width:calc(var(--fs,1) * ${glyph}px);height:calc(var(--fs,1) * ${glyph}px)"`)}</span>${it.value ? `<div class="vl" style="font-weight:700;font-size:calc(var(--fs,1) * 18px)">${esc(it.value)}</div>` : ''}<div class="lb" dir="${dirOf(it.label)}" style="font-size:calc(var(--fs,1) * ${label}px);line-height:1.45">${esc(it.label)}</div></div>`).join('')}</div>`;
}

function features(p: RenderPage, x: Ctx, palette: PaletteKey): string {
  const items = (p.copy.items ?? []).filter((it) => clean(it.label));
  const where = p.params.picture ?? 'none';
  const src = p.pictures[0];
  const style = p.params.items_style ?? 'grid';
  if (src && where === 'background') {
    return `${pic(src, 'inset:0')}<div class="shade-all"></div><div class="on fit" style="position:absolute;inset:var(--m);top:${Math.round(x.h * 0.12)}px;bottom:calc(var(--m) + 30px);display:flex;flex-direction:column;gap:22px">
${heading(p.copy, 'mid', x.theme)}${bodyHtml(p.copy)}${itemsHtml(items, style === 'grid' ? 'list' : style, x.look.on2, x.landscape ? 3 : 2)}</div>`;
  }
  if (src && where !== 'none') {
    // Eight or more bilingual cards need the text side, not the photograph, to own most of a landscape page.
    // Three columns also keep eight cards to three rows; the old two-column grid spent a fourth row on two cards.
    const dense = items.length >= 8;
    const pw = Math.round(x.w * (x.landscape ? (dense ? 0.22 : 0.36) : 1));
    if (x.landscape) {
      return `${pic(src, `top:0;bottom:0;inset-inline-start:0;width:${pw}px`)}<div class="fit" style="position:absolute;top:var(--m);bottom:calc(var(--m) + 30px);inset-inline-end:var(--m);inset-inline-start:${pw + (dense ? 36 : 52)}px;display:flex;flex-direction:column;gap:${dense ? 12 : 20}px;justify-content:center">${heading(p.copy, dense ? 'sm' : 'mid', x.theme)}${bodyHtml(p.copy)}${itemsHtml(items, style, x.look.palettes[palette].accent, dense ? Math.min(4, Math.ceil(items.length / 3)) : 2)}</div>`;
    }
    const ph = Math.round(x.h * (items.length > 8 ? 0.24 : items.length > 6 ? 0.28 : 0.32));
    return `${pic(src, `inset-inline:0;top:0;height:${ph}px`)}<div class="fit" style="position:absolute;inset-inline:var(--m);top:${ph + 40}px;bottom:calc(var(--m) + 30px);display:flex;flex-direction:column;gap:18px">${heading(p.copy, 'mid', x.theme)}${bodyHtml(p.copy)}${itemsHtml(items, style, x.look.palettes[palette].accent, items.length > 6 ? 3 : 2)}</div>`;
  }
  return `<div class="fit" style="position:absolute;inset-inline:var(--m);top:${Math.round(x.h * 0.09)}px;bottom:calc(var(--m) + 30px);display:flex;flex-direction:column;justify-content:center;gap:28px">
${heading(p.copy, 'big', x.theme)}${bodyHtml(p.copy)}${itemsHtml(items, style, x.look.palettes[palette].accent, x.landscape ? 4 : 3, true)}</div>`;
}

function numbers(p: RenderPage, x: Ctx): string {
  const items = (p.copy.items ?? []).filter((it) => clean(it.value) || clean(it.label)).slice(0, 6);
  const src = p.pictures[0];
  const where = p.params.picture ?? (src ? (x.landscape ? 'start' : 'top') : 'none');
  const cols = items.length <= 3 ? items.length : x.landscape ? 3 : 2;
  const grid = `<div style="display:grid;grid-template-columns:repeat(${Math.max(1, cols)},minmax(0,1fr));gap:28px 32px;margin-top:10px">${items.map((it) => `<div class="num"><div class="v">${esc(clean(it.value))}</div><div class="l">${esc(clean(it.label))}</div></div>`).join('')}</div>`;
  if (src && where !== 'none') {
    if (x.landscape) {
      const pw = Math.round(x.w * 0.42);
      return `${pic(src, `top:0;bottom:0;inset-inline-start:0;width:${pw}px`)}<div class="fit" style="position:absolute;top:var(--m);bottom:calc(var(--m) + 30px);inset-inline-end:var(--m);inset-inline-start:${pw + 56}px;display:flex;flex-direction:column;justify-content:center;gap:18px">${heading(p.copy, 'mid', x.theme)}${bodyHtml(p.copy)}${grid}</div>`;
    }
    const ph = Math.round(x.h * 0.38);
    return `${pic(src, `inset-inline:0;top:0;height:${ph}px`)}<div class="fit" style="position:absolute;inset-inline:var(--m);top:${ph + 44}px;bottom:calc(var(--m) + 30px);display:flex;flex-direction:column;gap:16px">${heading(p.copy, 'mid', x.theme)}${bodyHtml(p.copy)}${grid}</div>`;
  }
  return `<div class="fit" style="position:absolute;inset-inline:var(--m);top:${Math.round(x.h * 0.14)}px;bottom:calc(var(--m) + 30px);display:flex;flex-direction:column;gap:20px">${heading(p.copy, 'big', x.theme)}${bodyHtml(p.copy)}${grid}</div>`;
}

function location(p: RenderPage, x: Ctx, palette: PaletteKey): string {
  const items = (p.copy.items ?? []).filter((it) => clean(it.label)).slice(0, 8);
  const src = p.pictures[0];
  // The ring starts 4px inside the outer text box (10px list margin + 2px border + 30px padding − 38px),
  // so the whole 14px ring and its 3px border survive the box's overflow clipping.
  const list = items.length ? `<div style="display:grid;gap:0;margin-top:12px;margin-inline-start:10px;border-inline-start:2px solid var(--rule);padding-inline-start:30px">${items.map((it) => `<div style="position:relative;display:flex;justify-content:space-between;gap:16px;padding:11px 0;border-bottom:1px solid var(--rule)"><span style="position:absolute;inset-inline-start:-38px;top:16px;width:14px;height:14px;border-radius:50%;background:var(--bg);border:3px solid ${x.look.palettes[palette].accent}"></span><span class="lb" style="font-size:15.5px">${esc(clean(it.label))}</span>${clean(it.value) ? `<span style="font-weight:700;color:var(--accent);white-space:nowrap">${esc(clean(it.value))}</span>` : ''}</div>`).join('')}</div>` : '';
  if (src) {
    if (x.landscape) {
      const pw = Math.round(x.w * 0.5);
      return `<div style="position:absolute;top:0;bottom:0;inset-inline-end:0;width:${pw}px">${pic(src, 'inset:0')}</div><div class="fit" style="position:absolute;top:var(--m);bottom:calc(var(--m) + 30px);inset-inline-start:var(--m);inset-inline-end:${pw + 52}px;display:flex;flex-direction:column;justify-content:center">${heading(p.copy, 'mid', x.theme)}${bodyHtml(p.copy)}${list}</div>`;
    }
    // A map takes half the page (its names must read); a photo takes 40%.
    const ph = Math.round(x.h * 0.4);
    return `<div style="position:absolute;inset-inline:0;top:0;height:${ph}px">${pic(src, 'inset:0')}</div><div class="fit" style="position:absolute;inset-inline:var(--m);top:${ph + 40}px;bottom:calc(var(--m) + 30px);display:flex;flex-direction:column">${heading(p.copy, 'mid', x.theme)}${bodyHtml(p.copy)}${list}</div>`;
  }
  return `<div style="position:absolute;inset-inline-end:var(--m);top:var(--m);width:${Math.round(x.w * 0.3)}px;opacity:.12">${iconImg('location', x.look.palettes[palette].accent).replace('<img', `<img style="width:100%;height:auto"`)}</div>
<div class="fit" style="position:absolute;inset-inline:var(--m);top:${Math.round(x.h * 0.16)}px;bottom:calc(var(--m) + 30px);display:flex;flex-direction:column;max-width:${x.landscape ? 720 : 680}px">${heading(p.copy, 'big', x.theme)}${bodyHtml(p.copy)}${list}</div>`;
}

function unit(p: RenderPage, x: Ctx, palette: PaletteKey): string {
  // The first picture is the type's floor plan when it has a clean one (make.ts puts it first), else a photo.
  const kinds = p.kinds ?? [];
  const plan = kinds[0] === 'plan' ? p.pictures[0] : undefined;
  const photo = p.pictures.find((_, i) => kinds[i] !== 'plan');
  const items = (p.copy.items ?? []).filter((it) => clean(it.value) || clean(it.label)).slice(0, 5);
  const specs = items.length ? `<div style="display:grid;grid-template-columns:repeat(${Math.min(items.length, x.landscape ? 2 : 5)},minmax(0,1fr));gap:12px;margin:14px 0 6px">${items.map((it) => `<div style="border-top:2px solid var(--accent);padding-top:10px"><div style="display:flex;align-items:center;gap:8px">${iconImg(it.icon, x.look.palettes[palette].accent).replace('<img', '<img style="width:20px;height:20px;flex:none"')}<span class="l" style="font-size:calc(var(--fs,1) * 13px);color:var(--muted)">${esc(clean(it.label))}</span></div><div style="font-weight:700;font-size:calc(var(--fs,1) * 17px);margin-top:6px;direction:rtl;unicode-bidi:plaintext">${esc(clean(it.value))}</div></div>`).join('')}</div>` : '';
  const comps = (p.copy.bullets ?? []).map(clean).filter(Boolean).slice(0, 10);
  const compHtml = comps.length ? `<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px 18px;margin-top:12px">${comps.map((c) => `<div style="font-size:calc(var(--fs,1) * 14px);line-height:1.5;padding-inline-start:14px;position:relative"><span style="position:absolute;inset-inline-start:0;top:.55em;width:6px;height:6px;background:var(--accent);border-radius:50%"></span>${esc(c)}</div>`).join('')}</div>` : '';
  // No plan and no picture: the numbers and the components carry the page, centred, never an empty frame.
  if (!plan && !photo) {
    const big = items.length ? `<div style="display:grid;grid-template-columns:repeat(${Math.min(items.length, x.landscape ? 4 : 2)},minmax(0,1fr));gap:26px 30px;margin:22px 0 10px">${items.map((it) => `<div class="num"><div style="display:flex;align-items:center;gap:8px">${iconImg(it.icon, x.look.palettes[palette].accent).replace('<img', '<img style="width:22px;height:22px"')}<span class="l" style="margin:0">${esc(clean(it.label))}</span></div><div class="v" style="--fs:1;font-size:calc(var(--fs,1) * ${x.landscape ? 38 : 34}px);margin-top:8px;direction:rtl">${esc(clean(it.value))}</div></div>`).join('')}</div>` : '';
    return `<div class="fit unit-details" style="position:absolute;inset-inline:var(--m);top:${Math.round(x.h * 0.12)}px;bottom:calc(var(--m) + 30px);display:flex;flex-direction:column;justify-content:safe center;max-width:${x.landscape ? 880 : 700}px">${heading(p.copy, 'big', x.theme)}${big}${compHtml}</div>`;
  }
  if (x.landscape) {
    const pw = Math.round(x.w * 0.5);
    return `<div class="pic contain" style="top:var(--m);bottom:var(--m);inset-inline-start:var(--m);width:${pw - 40}px;border-radius:10px;background:#fff">${plan ? `<img src="${plan}" alt="">` : photo ? `<img src="${photo}" alt="" style="object-fit:cover">` : ''}</div>
<div class="fit unit-details" style="position:absolute;top:var(--m);bottom:calc(var(--m) + 30px);inset-inline-end:var(--m);inset-inline-start:${pw + 32}px;display:flex;flex-direction:column;justify-content:safe center">${heading(p.copy, 'mid', x.theme)}${specs}${compHtml}</div>`;
  }
  const ph = Math.round(x.h * (comps.length > 4 ? 0.42 : 0.47));
  return `<div class="fit unit-title" style="position:absolute;inset-inline:var(--m);top:var(--m);height:${Math.round(x.h * 0.12)}px;display:flex;flex-direction:column;justify-content:safe flex-end">${heading(p.copy, 'mid', x.theme, { rule: false })}</div>
<div class="pic contain" style="inset-inline:var(--m);top:${Math.round(x.h * 0.12) + 70}px;height:${ph}px;border-radius:10px;background:#fff">${plan ? `<img src="${plan}" alt="">` : photo ? `<img src="${photo}" alt="" style="object-fit:cover">` : ''}</div>
<div class="fit unit-details" style="position:absolute;inset-inline:var(--m);top:${Math.round(x.h * 0.12) + 70 + ph + 8}px;bottom:calc(var(--m) + 26px)">${specs}${compHtml}</div>`;
}

function unitsTable(p: RenderPage, x: Ctx): string {
  const t = p.copy.table;
  const table = t && t.rows.length ? `<table class="tb"><thead><tr>${t.head.map((hd) => `<th>${esc(clean(hd))}</th>`).join('')}</tr></thead><tbody>${t.rows.map((r) => `<tr>${r.map((cell) => `<td style="direction:rtl;unicode-bidi:plaintext">${esc(clean(cell))}</td>`).join('')}</tr>`).join('')}</tbody></table>` : '';
  return `<div class="fit" style="position:absolute;inset-inline:var(--m);top:${Math.round(x.h * 0.12)}px;bottom:calc(var(--m) + 30px);display:flex;flex-direction:column;gap:18px">${heading(p.copy, 'big', x.theme)}${table}${bodyHtml(p.copy)}</div>`;
}

function payment(p: RenderPage, x: Ctx, palette: PaletteKey): string {
  const items = (p.copy.items ?? []).filter((it) => clean(it.value) || clean(it.label)).slice(0, 5);
  const steps = `<div style="position:relative;display:grid;grid-template-columns:repeat(${Math.max(1, items.length)},minmax(0,1fr));gap:18px;margin-top:26px">
<div style="position:absolute;inset-inline:6%;top:38px;height:2px;background:var(--rule)"></div>
${items.map((it, i) => `<div style="position:relative;display:flex;flex-direction:column;align-items:center;text-align:center;gap:10px"><div style="width:78px;height:78px;border-radius:50%;background:var(--bg);border:2px solid ${x.look.palettes[palette].accent};display:grid;place-items:center;font-weight:700;font-size:20px;color:var(--accent);direction:ltr">${esc(clean(it.value) || String(i + 1))}</div><div style="font-size:14.5px;line-height:1.5">${esc(clean(it.label))}</div></div>`).join('')}</div>`;
  return `<div class="fit" style="position:absolute;inset-inline:var(--m);top:${Math.round(x.h * 0.16)}px;bottom:calc(var(--m) + 30px);display:flex;flex-direction:column">${heading(p.copy, 'big', x.theme)}${bodyHtml(p.copy)}${steps}</div>`;
}

function closing(p: RenderPage, x: Ctx): string {
  const src = p.pictures[0];
  return `${src ? `${pic(src, 'inset:0')}<div class="shade-all"></div>` : ''}
<div class="${src ? 'on ' : ''}fit" style="position:absolute;inset-inline:var(--m);top:${Math.round(x.h * 0.3)}px;bottom:${Math.round(x.h * 0.28)}px;display:flex;flex-direction:column;align-items:center;text-align:center;justify-content:center">
${heading({ headline: p.copy.headline, headline_en: p.copy.headline_en }, 'big', x.theme, { rule: false })}${bodyHtml({ body: p.copy.body, body_en: p.copy.body_en })}</div>
<div style="position:absolute;inset-inline:0;bottom:${Math.round(x.h * 0.1)}px;display:flex;flex-direction:column;align-items:center;gap:14px">
<div style="width:${x.landscape ? 170 : 160}px;display:flex;justify-content:center">${logoHtml(x.look, src ? x.look.on : 'var(--fg)', x.landscape ? 170 : 160)}</div>
${(p.fixed.contact ?? []).filter((c) => clean(c)).map((c) => `<div style="font-size:15px;line-height:1.5;${src ? `color:${x.look.on}` : 'color:var(--fg)'}" dir="auto">${esc(clean(c))}</div>`).join('')}
<div style="font-size:15px;letter-spacing:.06em;direction:ltr;${src ? `color:${x.look.on2}` : 'color:var(--muted)'}">${esc(p.fixed.domain)}</div>
${clean(p.fixed.credit ?? undefined) ? `<div style="font-size:12.5px;margin-top:6px;${src ? `color:${x.look.on2}` : 'color:var(--muted)'}">${esc(clean(p.fixed.credit ?? undefined))}</div>` : ''}</div>
${x.theme.decoration === 'triangles' ? '<div class="tri" style="position:absolute;inset-inline:0;bottom:30px"></div>' : ''}`;
}

/** One page's inner HTML. */
function pageHtml(p: RenderPage, x: Ctx): { html: string; palette: PaletteKey; onPicture: boolean } {
  const palette = p.params.tone && isPalette(p.params.tone) ? p.params.tone : x.theme.palette;
  const pics = p.pictures.length > 0;
  switch (p.layout) {
    case 'cover': return { html: cover(p, x), palette, onPicture: true };
    case 'statement': return { html: statement(p, x), palette, onPicture: false };
    case 'split': return { html: split(p, x), palette, onPicture: false };
    case 'full_picture': return { html: fullPicture(p, x), palette, onPicture: true };
    case 'gallery': return { html: gallery(p, x), palette, onPicture: false };
    case 'features': return { html: features(p, x, palette), palette, onPicture: pics && p.params.picture === 'background' };
    case 'numbers': return { html: numbers(p, x), palette, onPicture: false };
    case 'location': return { html: location(p, x, palette), palette, onPicture: false };
    case 'unit': return { html: unit(p, x, palette), palette, onPicture: false };
    case 'units_table': return { html: unitsTable(p, x), palette, onPicture: false };
    case 'payment': return { html: payment(p, x, palette), palette, onPicture: false };
    case 'closing': return { html: closing(p, x), palette, onPicture: pics };
  }
}

/** The fit script: shrink each overflowing box's type down to 72%, then report what still overflows. */
export const FIT_SCRIPT = `(() => {
  const out = [];
  document.querySelectorAll('.page').forEach((pg, i) => {
    pg.querySelectorAll('.fit').forEach((el) => {
      let s = 1;
      while (el.scrollHeight > el.clientHeight + 1 && s > 0.72) { s = Math.round((s - 0.04) * 100) / 100; el.style.setProperty('--fs', String(s)); }
      if (el.scrollHeight > el.clientHeight + 1) out.push({ page: i + 1, over: el.scrollHeight - el.clientHeight });
      else if (s < 1) out.push({ page: i + 1, shrunk: s });
    });
  });
  return out;
})()`;

/** The whole brochure as one HTML document, one `.page` per page. */
export function brochureHtml(pages: RenderPage[], theme: BrochureTheme, orientation: 'portrait' | 'landscape', look: BrochureLook = lookFor()): string {
  const { w, h } = PAGE_PX[orientation];
  const landscape = orientation === 'landscape';
  const body = pages.map((p, i) => {
    const x: Ctx = { w, h, landscape, theme, n: i + 1, total: pages.length, look };
    const { html, palette, onPicture } = pageHtml(p, x);
    return `<section class="page" id="p${i + 1}" style="${vars(look.palettes[palette])}">${html}${chrome(i + 1, pages.length, theme, p.fixed, onPicture, look)}</section>`;
  }).join('\n');
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><style>${baseCss(theme, w, h, landscape, look)}</style></head><body>${body}</body></html>`;
}

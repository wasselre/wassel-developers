// GENERATED from src/lib/studioDesigner/core/renderHtml.ts by scripts/sync-designer-core.mjs. Edit that file and re-run the script.
/**
 * Composition → HTML. The ONE renderer: the editor preview (iframe srcdoc), the
 * worker export (Playwright screenshot) and the checks all call it, so what a
 * person sees while editing is byte-for-byte what is exported.
 *
 * No model-generated markup ever reaches this function: it only reads a
 * validated Composition and escapes every string it prints.
 */
import { colorHex, LOGO_ASPECT, rgba } from './formats.js';
import { iconSvg, isIconKey } from './icons.js';
import type {
  Composition, CompositionElement, FactItem, FactsElement, ImageElement, ImageSource, LogoElement, LogoVariant,
  ShadeElement, ShapeElement, TextElement,
} from './types.js';

export interface RenderAssets {
  /** @font-face rules for Tajawal 500/700 and Amiri 400 (URLs or data URIs). */
  fontFaceCss: string;
  /** A URL the renderer can load for the company's logo, or null when it has none. */
  logoUrl: (variant: LogoVariant) => string | null;
  /** A URL the renderer can load for a picture, or null when unknown. */
  imageUrl: (src: ImageSource) => string | null;
}

export interface RenderOptions {
  /** 'editor' keeps hidden elements out but marks ids for the overlay. */
  mode?: 'export' | 'editor';
  /** Document title (not drawn). */
  title?: string;
}

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const num = (n: number): string => String(Math.round(n * 100) / 100);

/** Digit runs (with grouping separators) kept left-to-right inside Arabic text. */
const DIGIT_RUN = /([0-9٠-٩]+(?:[.,٫٬][0-9٠-٩]+)*)/g;

function textHtml(text: string, isolate: boolean): string {
  const lines = text.split('\n');
  return lines
    .map((line) => {
      const safe = esc(line);
      return isolate ? safe.replace(DIGIT_RUN, '<bdi dir="ltr">$1</bdi>') : safe;
    })
    .join('<br>');
}

function boxStyle(el: CompositionElement): string {
  const parts = [
    'position:absolute',
    `left:${num(el.x)}px`,
    `top:${num(el.y)}px`,
    `width:${num(el.w)}px`,
    `height:${num(el.h)}px`,
  ];
  if (el.rotation) parts.push(`transform:rotate(${num(el.rotation)}deg)`, 'transform-origin:center center');
  if (el.opacity !== undefined && el.opacity < 1) parts.push(`opacity:${num(Math.max(0, el.opacity))}`);
  return parts.join(';');
}

function attrs(el: CompositionElement): string {
  return `data-el-id="${esc(el.id)}" data-kind="${el.kind}"`;
}

function renderImage(el: ImageElement, assets: RenderAssets): string {
  const url = assets.imageUrl(el.src);
  const fx = Math.max(0, Math.min(100, el.focusX));
  const fy = Math.max(0, Math.min(100, el.focusY));
  const zoom = Math.max(1, el.zoom || 1);
  const imgStyle = [
    'width:100%', 'height:100%', 'display:block',
    `object-fit:${el.fit === 'contain' ? 'contain' : 'cover'}`,
    `object-position:${num(fx)}% ${num(fy)}%`,
    zoom !== 1 ? `transform:scale(${num(zoom)})` : '',
    zoom !== 1 ? `transform-origin:${num(fx)}% ${num(fy)}%` : '',
    el.blend === 'multiply' ? 'mix-blend-mode:multiply' : '',
  ].filter(Boolean).join(';');
  const border = el.border
    ? (el.border.sides ?? ['top', 'right', 'bottom', 'left'])
        .map((s) => `border-${s}:${num(el.border!.width)}px solid ${colorHex(el.border!.color)}`)
        .join(';')
    : '';
  const inner = url
    ? `<img src="${esc(url)}" alt="" style="${imgStyle}" decoding="sync">`
    : `<div class="missing-image" style="width:100%;height:100%;background:#2F2A25"></div>`;
  return `<div ${attrs(el)} style="${boxStyle(el)};overflow:hidden;box-sizing:border-box;${border}">${inner}</div>`;
}

function fontStack(font: TextElement['font']): string {
  return font === 'Amiri' ? "'Amiri', serif" : "'Tajawal', sans-serif";
}

function renderText(el: TextElement): string {
  const justify = el.valign === 'middle' ? 'center' : el.valign === 'bottom' ? 'flex-end' : 'flex-start';
  const outer = `${boxStyle(el)};display:flex;flex-direction:column;justify-content:${justify}`;
  const inner = [
    `font-family:${fontStack(el.font)}`,
    `font-weight:${el.weight}`,
    `font-size:${num(el.size)}px`,
    `line-height:${num(el.lineHeight)}`,
    `color:${colorHex(el.color)}`,
    `text-align:${el.align}`,
    `direction:${el.dir}`,
    'white-space:pre-wrap',
    'overflow-wrap:break-word',
    el.balance ? 'text-wrap:balance' : '',
    el.letterSpacing ? `letter-spacing:${num(el.letterSpacing)}px` : '',
  ].filter(Boolean).join(';');
  let body = textHtml(el.text, Boolean(el.isolateNumbers));
  if (el.suffix && el.suffix.text) {
    const s = el.suffix;
    const sStyle = [
      `font-size:${num(s.size)}px`,
      s.weight ? `font-weight:${s.weight}` : '',
      s.color ? `color:${colorHex(s.color)}` : '',
      `margin-inline-start:${num(s.gap ?? 12)}px`,
    ].filter(Boolean).join(';');
    body += `<span class="sfx" style="${sStyle}">${esc(s.text)}</span>`;
  }
  const content = el.underline
    ? `<span class="ink" style="display:inline-block;border-bottom:${num(el.underline.width)}px solid ${colorHex(el.underline.color)};padding-bottom:${num(el.underline.offset)}px">${body}</span>`
    : `<span class="ink">${body}</span>`;
  return `<div ${attrs(el)} data-role="${esc(el.role)}" style="${outer}"><div class="t" style="${inner}">${content}</div></div>`;
}

function renderLogo(el: LogoElement, assets: RenderAssets): string {
  const h = el.w / (el.aspect > 0 ? el.aspect : LOGO_ASPECT[el.variant]);
  const style = boxStyle({ ...el, h });
  const url = assets.logoUrl(el.variant);
  // A company with no logo yet draws an empty box: the checks report it, nothing is invented.
  if (!url) return `<div ${attrs(el)} style="${style}"></div>`;
  return `<div ${attrs(el)} style="${style}"><img src="${esc(url)}" alt="" style="width:100%;height:100%;display:block;object-fit:contain"></div>`;
}

function renderShape(el: ShapeElement): string {
  const fill = el.fill ? rgba(el.fill, el.fillOpacity ?? 1) : 'transparent';
  const strokeW = el.strokeWidth ?? 0;
  const stroke = el.stroke ? rgba(el.stroke, el.strokeOpacity ?? 1) : 'transparent';
  let css: string;
  if (el.shape === 'line') {
    css = `background:${el.stroke ? stroke : fill}`;
  } else if (el.shape === 'frame') {
    css = `border:${num(strokeW || 1)}px solid ${stroke};background:transparent;box-sizing:border-box`;
  } else {
    css = `background:${fill};${strokeW ? `border:${num(strokeW)}px solid ${stroke};` : ''}box-sizing:border-box`;
  }
  if (el.radius) css += `;border-radius:${num(el.radius)}px`;
  return `<div ${attrs(el)} style="${boxStyle(el)};${css}"></div>`;
}

function renderShade(el: ShadeElement): string {
  const strength = Math.max(0, Math.min(1.5, el.strength ?? 1));
  const stops = [...el.stops]
    .sort((a, b) => a.at - b.at)
    .map((s) => `${rgba(s.color, Math.min(1, s.alpha * strength))} ${num(s.at)}%`)
    .join(',');
  return `<div ${attrs(el)} style="${boxStyle(el)};background:linear-gradient(${num(el.angle)}deg,${stops});pointer-events:none"></div>`;
}

/**
 * Details as pieces (2026-11-03). One element holds the whole group so it
 * stacks and re-flows like a text block: `.t` is the laid-out block the
 * measure script reads, `.ink` the drawn part (an inline box, so its width is
 * the details' own width, not the column's).
 */
function renderFacts(el: FactsElement): string {
  const size = el.size, ls = el.labelSize, is = el.iconSize;
  const gap = el.gap ?? size * 0.8;
  const valueC = colorHex(el.color), labelC = colorHex(el.labelColor ?? el.color), iconC = colorHex(el.iconColor ?? el.color);
  const fill = el.fill ? rgba(el.fill, el.fillOpacity ?? 1) : 'transparent';
  const border = el.stroke ? `border:${num(Math.max(1, size * 0.05))}px solid ${colorHex(el.stroke)};` : '';
  const radius = el.radius ?? size * 0.5;
  const rtl = el.dir === 'rtl';
  const justify = el.align === 'center' ? 'center' : (el.align === 'right') === rtl ? 'flex-start' : 'flex-end';
  const divider = `border-inline-start:${num(Math.max(1, size * 0.045))}px solid ${rgba(el.labelColor ?? el.color, 0.45)};padding-inline-start:${num(gap / 2)}px`;
  const icon = (it: FactItem) => (it.icon && is > 0 && isIconKey(it.icon)
    ? `<span class="fic" style="width:${num(is)}px;height:${num(is)}px">${iconSvg(it.icon, iconC, 1.5)}</span>` : '');
  const value = (it: FactItem, s = size) => `<span class="fv" style="font-size:${num(s)}px;font-weight:${el.weight};color:${valueC};line-height:1.2">${textHtml(it.value, true)}</span>`;
  const label = (it: FactItem) => (it.label ? `<span class="fl" style="font-size:${num(ls)}px;font-weight:500;color:${labelC};line-height:1.3">${textHtml(it.label, true)}</span>` : '');
  const sep = (i: number) => (el.dividers && i > 0 ? `;${divider}` : '');
  const stacked = (it: FactItem, i: number) =>
    `<span class="fi" style="display:inline-flex;flex-direction:column;align-items:center;text-align:center;gap:${num(size * 0.18)}px${sep(i)}">${icon(it)}${value(it)}${label(it)}</span>`;
  let ink: string;
  const cells = (f: (it: FactItem, i: number) => string) => el.items.map(f).join('');
  const cols = Math.max(1, el.columns ?? 3);
  switch (el.style) {
    case 'grid':
    case 'card': {
      const box = el.style === 'card' ? `background:${fill};${border}border-radius:${num(radius)}px;padding:${num(size * 0.9)}px ${num(size * 1.1)}px;` : '';
      ink = `<span class="ink" style="display:inline-grid;grid-template-columns:repeat(${cols},auto);gap:${num(gap)}px ${num(gap * 1.3)}px;justify-items:center;align-items:start;${box}">${cells(stacked)}</span>`;
      break;
    }
    case 'pills':
      ink = `<span class="ink" style="display:inline-flex;flex-wrap:wrap;justify-content:${justify};gap:${num(gap * 0.6)}px">${cells((it) =>
        `<span class="fi" style="display:inline-flex;align-items:center;gap:${num(size * 0.35)}px;padding:${num(size * 0.32)}px ${num(size * 0.8)}px;border-radius:999px;background:${fill};${border}">${icon(it)}${value(it)}${it.label ? `<span style="width:${num(size * 0.15)}px"></span>${label(it)}` : ''}</span>`)}</span>`;
      break;
    case 'band':
      ink = `<span class="ink" style="display:inline-flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:${num(gap / 2)}px;background:${fill};${border}border-radius:${num(radius)}px;padding:${num(size * 0.42)}px ${num(size * 0.9)}px">${cells((it, i) =>
        `<span class="fi" style="display:inline-flex;align-items:center;gap:${num(size * 0.35)}px${sep(i)}">${icon(it)}${it.label ? `${label(it)}<span style="width:${num(size * 0.1)}px"></span>` : ''}${value(it)}</span>`)}</span>`;
      break;
    case 'big':
      ink = `<span class="ink" style="display:inline-flex;flex-wrap:wrap;justify-content:${justify};align-items:flex-start;gap:${num(gap)}px ${num(gap * 1.4)}px">${cells((it, i) =>
        `<span class="fi" style="display:inline-flex;flex-direction:column;align-items:${el.align === 'center' ? 'center' : 'flex-start'};gap:${num(size * 0.06)}px${sep(i)}">${icon(it)}${value(it)}${label(it)}</span>`)}</span>`;
      break;
    case 'list':
      ink = `<span class="ink" style="display:inline-grid;grid-template-columns:repeat(${Math.max(1, el.columns ?? 2)},auto);gap:${num(gap)}px ${num(gap * 2)}px;justify-items:start;align-items:center;text-align:start">${cells((it) =>
        `<span class="fi" style="display:inline-flex;align-items:center;gap:${num(size * 0.5)}px">${icon(it)}<span style="display:inline-flex;flex-direction:column">${value(it)}${label(it)}</span></span>`)}</span>`;
      break;
    default:
      ink = `<span class="ink" style="display:inline-flex;flex-wrap:wrap;justify-content:${justify};align-items:flex-start;gap:${num(gap)}px ${num(el.dividers ? gap / 2 : gap)}px">${cells(stacked)}</span>`;
  }
  const font = `font-family:${fontStack(el.font)};direction:${el.dir};text-align:${el.align}`;
  return `<div ${attrs(el)} data-role="facts" style="${boxStyle(el)};display:flex;flex-direction:column;justify-content:flex-start"><div class="t" style="${font}">${ink}</div></div>`;
}

export function renderElement(el: CompositionElement, assets: RenderAssets): string {
  switch (el.kind) {
    case 'image': return renderImage(el, assets);
    case 'text': return renderText(el);
    case 'logo': return renderLogo(el, assets);
    case 'shape': return renderShape(el);
    case 'shade': return renderShade(el);
    case 'facts': return renderFacts(el);
    default: return '';
  }
}

export function renderCompositionHtml(comp: Composition, assets: RenderAssets, opts: RenderOptions = {}): string {
  const elements = comp.elements.filter((e) => !e.hidden).map((e) => renderElement(e, assets)).join('\n');
  const base = [
    '*{box-sizing:border-box}',
    `html,body{margin:0;padding:0;width:${comp.width}px;height:${comp.height}px;overflow:hidden;background:${colorHex(comp.background, '#302820')}}`,
    "body{font-family:'Tajawal',sans-serif;font-synthesis:none;font-kerning:normal;-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility}",
    `.ad{position:relative;width:${comp.width}px;height:${comp.height}px;overflow:hidden;isolation:isolate}`,
    '.t{margin:0}',
    '.ink{max-width:100%;vertical-align:top}',
    '.fic{display:inline-block;flex:none}',
    '.fic svg{display:block;width:100%;height:100%}',
    'bdi{unicode-bidi:isolate}',
  ].join('\n');
  const title = esc(opts.title ?? `${comp.format}`);
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${title}</title><style>${assets.fontFaceCss}\n${base}</style></head><body><main class="ad" data-format="${comp.format}">${elements}</main></body></html>`;
}

/**
 * Evaluated inside the rendered page (Playwright `page.evaluate` or the editor's
 * iframe). Returns every element's box, text overflow and whether the brand
 * fonts and pictures actually loaded. A string so it can cross into the page.
 */
export const MEASURE_SCRIPT = `(() => {
  const out = { fonts: false, images: false, elements: [] };
  try {
    out.fonts = document.fonts.check("500 30px Tajawal") && document.fonts.check("700 30px Tajawal") && document.fonts.check("400 30px Amiri");
  } catch (e) { out.fonts = false; }
  out.images = Array.from(document.images).every((i) => i.complete && i.naturalWidth > 0);
  document.querySelectorAll('[data-el-id]').forEach((node) => {
    const r = node.getBoundingClientRect();
    const entry = { id: node.getAttribute('data-el-id'), kind: node.getAttribute('data-kind'), role: node.getAttribute('data-role'),
      x: r.left, y: r.top, w: r.width, h: r.height, overflow: false, textBox: null, lines: null };
    const t = node.querySelector('.t');
    if (t) {
      const tr = t.getBoundingClientRect();
      const ink = node.querySelector('.ink');
      let ib = null;
      if (ink) {
        const rects = Array.from(ink.getClientRects());
        if (rects.length) {
          const x0 = Math.min(...rects.map((q) => q.left)), y0 = Math.min(...rects.map((q) => q.top));
          const x1 = Math.max(...rects.map((q) => q.right)), y1 = Math.max(...rects.map((q) => q.bottom));
          ib = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
        }
      }
      // Ink horizontally, laid-out lines vertically: Arabic glyphs (Amiri most of
      // all) paint above and below their line box, which is not a collision.
      entry.textBox = ib ? { x: ib.x, y: tr.top, w: ib.w, h: tr.height } : { x: tr.left, y: tr.top, w: tr.width, h: tr.height };
      entry.blockH = tr.height;
      // Overflow = the laid-out lines need more room than the box, or a word cannot wrap.
      entry.overflow = tr.height > r.height + 2 || t.scrollWidth > t.clientWidth + 4;
      const lh = parseFloat(getComputedStyle(t).lineHeight) || 1;
      entry.lines = Math.max(1, Math.round(tr.height / lh));
    }
    out.elements.push(entry);
  });
  return out;
})()`;

export interface MeasuredElement {
  id: string;
  kind: string;
  role: string | null;
  x: number;
  y: number;
  w: number;
  h: number;
  overflow: boolean;
  /** The painted text (ink), not the whole box. */
  textBox: { x: number; y: number; w: number; h: number } | null;
  /** Height of the laid-out text block (what re-flow stacks). */
  blockH?: number;
  lines: number | null;
}

export interface MeasureResult {
  fonts: boolean;
  images: boolean;
  elements: MeasuredElement[];
}

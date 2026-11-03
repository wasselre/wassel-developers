/**
 * Words on the building (2026-11-02). Riva never puts its words or logo on the
 * building (0 of 87 verticals); our tall towers ran into the headline. The AI
 * finds the building in each picture once; code maps it onto the design through
 * the picture's crop and compares it with the measured ink of every text line
 * and the logo. A panel or a fade drawn over the picture counts where it hides
 * the building. Main words on the building fail an AI design whose style card
 * says where the building goes (`building_zone`), so it waits for a person.
 * Everything else only warns: the footer (contact, domain, logo), a person's own
 * edit, and the older cards, which put words on the building in 42 of 62 renders.
 */
import {
  FORMATS, type Composition, type CompositionElement, type FormatKey, type GradientStop, type ImageElement, type Issue,
  type MeasureResult, type ShadeElement,
} from './core/index.js';
import type { RoleImage } from '../ai/index.js';
import type { BuildingSpot } from './ai.js';
import { imageSize, smallJpeg } from './img.js';
import type { ImageCache } from './render.js';
import { cardZone } from './zone.js';

export interface Rect { x: number; y: number; w: number; h: number }
/** Shares of the picture: top/base of its height, left/right of its width; whether sky is above it and its top is cut off. */
export interface Spot { top: number; base: number; left: number; right: number; skyAbove?: boolean; cutTop?: boolean }
/** The building of one picture element, in canvas pixels. */
export interface PlacedBuilding { elementId: string; rect: Rect; skyAbove?: boolean; cutTop?: boolean }

/** Smaller overlaps are within the locator's error (about two percent either way). */
const SLACK = 0.025;
/** A picture smaller than this share of the canvas is an inset, not the background. */
const MIN_PICTURE_SHARE = 0.2;
const FOOTER_ROLES = new Set(['cta', 'domain']);
/** The contact, the domain and the logo: they only ever warn, and no fix moves the picture for them. */
export const isFooter = (el: CompositionElement): boolean => el.kind === 'logo' || (el.kind === 'text' && FOOTER_ROLES.has(el.role));
/** A panel or fade this opaque hides the building: words there are on the panel or the fade. */
const HIDDEN = 0.75;
/** Points sampled across each overlap, per side. */
const GRID = 16;

/**
 * A card that keeps the words off the building: its designs stop for a person when they are not. A design profile
 * says so in its settings (`words_off_building`, 2026-11-03); an older card by saying where the building goes.
 */
export function cardKeepsWordsOff(imagerySettings: unknown): boolean {
  const set = (imagerySettings ?? {}) as { words_off_building?: unknown };
  if (set.words_off_building === 'stop') return true;
  if (set.words_off_building === 'warn') return false;
  return (Object.keys(FORMATS) as FormatKey[]).some((f) => cardZone(imagerySettings, f) !== null);
}

/** Whether a card lets the designer give a picture more sky, and how small the building may become (design profile settings). */
export function cardSkyRules(imagerySettings: unknown): { allowed: boolean; minScale: number | undefined } {
  const set = (imagerySettings ?? {}) as { more_sky?: unknown; min_building?: unknown };
  const min = typeof set.min_building === 'number' && set.min_building >= 0.5 && set.min_building <= 0.95 ? set.min_building : undefined;
  return { allowed: set.more_sky !== false, minScale: min };
}

/** A spot the locator returned, or null when it is not a usable box. */
export function spotOf(r: { found: boolean; top: number; base: number; left: number; right: number; sky_above?: boolean; cut_top?: boolean }): Spot | null {
  const { top, base, left, right } = r;
  if (!r.found || ![top, base, left, right].every(Number.isFinite)) return null;
  if (!(top >= 0 && base <= 1 && base - top > 0.03 && left >= 0 && right <= 1 && right - left > 0.03)) return null;
  return {
    top, base, left, right,
    ...(typeof r.sky_above === 'boolean' ? { skyAbove: r.sky_above } : {}),
    ...(typeof r.cut_top === 'boolean' ? { cutTop: r.cut_top } : {}),
  };
}

/** Where a spot of the picture lands on the canvas: object-fit, object-position and the zoom, as renderHtml draws them; clipped to the element. */
export function placeSpot(el: ImageElement, natural: { w: number; h: number }, spot: Spot): Rect | null {
  if (!natural.w || !natural.h || !el.w || !el.h || el.rotation) return null;
  const scale = el.fit === 'contain' ? Math.min(el.w / natural.w, el.h / natural.h) : Math.max(el.w / natural.w, el.h / natural.h);
  const sw = natural.w * scale, sh = natural.h * scale;
  const fx = Math.max(0, Math.min(100, el.focusX)) / 100, fy = Math.max(0, Math.min(100, el.focusY)) / 100;
  const zoom = Math.max(1, el.zoom || 1);
  // object-position puts the focal share of the picture on the same share of the box; the zoom scales around that point.
  const ox = (el.w - sw) * fx, oy = (el.h - sh) * fy;
  const cx = el.w * fx, cy = el.h * fy;
  const at = (u: number, v: number): [number, number] => [el.x + cx + (ox + u * sw - cx) * zoom, el.y + cy + (oy + v * sh - cy) * zoom];
  const [x1, y1] = at(spot.left, spot.top);
  const [x2, y2] = at(spot.right, spot.base);
  const left = Math.max(el.x, x1), top = Math.max(el.y, y1);
  const right = Math.min(el.x + el.w, x2), bottom = Math.min(el.y + el.h, y2);
  return right - left > 1 && bottom - top > 1 ? { x: left, y: top, w: right - left, h: bottom - top } : null;
}

function overlap(a: Rect, b: Rect): Rect | null {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
  const w = Math.min(a.x + a.w, b.x + b.w) - x, h = Math.min(a.y + a.h, b.y + b.h) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}

/** A shade's alpha at a canvas point, as renderHtml's CSS linear-gradient draws it (strength included, opacity not). */
export function shadeAlpha(el: ShadeElement, x: number, y: number): number {
  const stops = [...el.stops].sort((p, q) => p.at - q.at);
  if (!stops.length) return 0;
  const a = (el.angle * Math.PI) / 180;
  const sin = Math.sin(a), cos = Math.cos(a);
  const len = Math.abs(el.w * sin) + Math.abs(el.h * cos);
  if (!len) return 0;
  const t = (0.5 + ((x - (el.x + el.w / 2)) * sin - (y - (el.y + el.h / 2)) * cos) / len) * 100;
  const strength = Math.max(0, Math.min(1.5, el.strength ?? 1));
  const alpha = (s: GradientStop) => Math.min(1, s.alpha * strength);
  if (t <= stops[0].at) return alpha(stops[0]);
  for (let k = 1; k < stops.length; k++) {
    const p = stops[k - 1], q = stops[k];
    if (t <= q.at) return alpha(p) + (alpha(q) - alpha(p)) * (q.at === p.at ? 1 : (t - p.at) / (q.at - p.at));
  }
  return alpha(stops[stops.length - 1]);
}

/** How much the layers drawn between the picture and the words hide the picture at a point (0..1). */
export function hiddenAt(layers: CompositionElement[], x: number, y: number): number {
  let through = 1;
  for (const p of layers) {
    if (p.hidden || p.rotation || x < p.x || y < p.y || x > p.x + p.w || y > p.y + p.h) continue;
    const op = Math.max(0, Math.min(1, p.opacity ?? 1));
    let a = 0;
    if (p.kind === 'shape' && p.shape === 'rect' && p.fill !== undefined) a = (p.fillOpacity ?? 1) * op;
    else if (p.kind === 'shade') a = shadeAlpha(p, x, y) * op;
    else if (p.kind === 'image' && p.fit === 'cover' && p.blend !== 'multiply') a = op;
    through *= 1 - Math.max(0, Math.min(1, a));
  }
  return 1 - through;
}

/** The part of an overlap where the building still shows through the layers above it, or null. */
function showing(o: Rect, layers: CompositionElement[]): Rect | null {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  const sx = o.w / GRID, sy = o.h / GRID;
  for (let gx = 0; gx < GRID; gx++) {
    for (let gy = 0; gy < GRID; gy++) {
      const x = o.x + (gx + 0.5) * sx, y = o.y + (gy + 0.5) * sy;
      if (hiddenAt(layers, x, y) >= HIDDEN) continue;
      x1 = Math.min(x1, x - sx / 2); y1 = Math.min(y1, y - sy / 2);
      x2 = Math.max(x2, x + sx / 2); y2 = Math.max(y2, y + sy / 2);
    }
  }
  return x2 > x1 ? { x: x1, y: y1, w: x2 - x1, h: y2 - y1 } : null;
}

/** Text and logo that sit on a building. `strict`: the AI's design for a card that keeps words off it; main words there are an error. */
export function wordsOnBuilding(comp: Composition, measure: MeasureResult, buildings: PlacedBuilding[], strict: boolean): { issues: Issue[]; ids: string[] } {
  const issues: Issue[] = [];
  const ids: string[] = [];
  if (!buildings.length) return { issues, ids };
  const minW = comp.width * SLACK, minH = comp.height * SLACK;
  const order = new Map(comp.elements.map((e, i) => [e.id, i]));
  for (const [i, el] of comp.elements.entries()) {
    if (el.hidden || (el.kind !== 'text' && el.kind !== 'logo' && el.kind !== 'facts')) continue;
    const m = measure.elements.find((x) => x.id === el.id);
    const ink: Rect | null = el.kind !== 'logo' ? (m?.textBox ?? null) : m ? { x: m.x, y: m.y, w: m.w, h: m.h } : { x: el.x, y: el.y, w: el.w, h: el.h };
    if (!ink) continue;
    // Details on their own card, band or pills count too: the card itself covers the building (owner, 2026-11-03).
    // A small line (the contact is about 40 px) counts once half of it is on the building.
    const big = (r: Rect | null): r is Rect => !!r && r.w >= Math.min(minW, ink.w / 2) && r.h >= Math.min(minH, ink.h / 2);
    const hit = buildings.some((b) => {
      const below = order.get(b.elementId) ?? Infinity;
      if (below > i) return false;
      const o = overlap(ink, b.rect);
      return big(o) && big(showing(o, comp.elements.slice(below + 1, i)));
    });
    if (!hit) continue;
    ids.push(el.id);
    const footer = isFooter(el);
    const severity = strict && !footer ? 'error' : 'warning';
    issues.push(el.kind === 'logo'
      ? { code: 'logo_on_building', severity, elementId: el.id, format: comp.format, message_ar: 'الشعار فوق المبنى.', message_en: 'The logo sits on the building.' }
      : { code: 'text_on_building', severity, elementId: el.id, format: comp.format, message_ar: `نص فوق المبنى (${el.id}).`, message_en: `Text sits on the building (${el.id}).` });
  }
  return { issues, ids };
}

/** Finds the building once per picture of a design and places it on each composition. */
export class BuildingFinder {
  private spots = new Map<string, Promise<{ spot: Spot | null; natural: { w: number; h: number } } | null>>();
  /** `look` asks the AI where the building is (./ai.ts locateBuilding); tests pass their own. */
  constructor(private look: (image: RoleImage) => Promise<BuildingSpot>, private images: ImageCache) {}

  /** The buildings under a composition, and an issue when a picture could not be looked at. Call after the images are cached. */
  async place(comp: Composition): Promise<{ buildings: PlacedBuilding[]; issues: Issue[] }> {
    const buildings: PlacedBuilding[] = [];
    const issues: Issue[] = [];
    for (const el of comp.elements) {
      if (el.kind !== 'image' || el.hidden || el.src.provenance === 'plan') continue;
      if (el.w * el.h < comp.width * comp.height * MIN_PICTURE_SHARE) continue;
      const found = await this.locate(el.src.fileId);
      if (!found) {
        issues.push({ code: 'building_check_skipped', severity: 'warning', format: comp.format, elementId: el.id,
          message_ar: 'تعذّر فحص موضع الكلام من المبنى — راجعه بالعين.', message_en: 'Could not check whether the words sit on the building; check it by eye.' });
        continue;
      }
      const rect = found.spot ? placeSpot(el, found.natural, found.spot) : null;
      if (rect && found.spot) {
        const { skyAbove, cutTop } = found.spot;
        buildings.push({ elementId: el.id, rect, ...(skyAbove !== undefined ? { skyAbove } : {}), ...(cutTop !== undefined ? { cutTop } : {}) });
      }
    }
    return { buildings, issues };
  }

  /** A picture whose building is already known (more sky moves it by a known amount), so it is not looked at again. */
  know(fileId: string, spot: Spot, natural: { w: number; h: number }): void {
    this.spots.set(fileId, Promise.resolve({ spot, natural }));
  }

  private locate(fileId: string): Promise<{ spot: Spot | null; natural: { w: number; h: number } } | null> {
    let p = this.spots.get(fileId);
    if (!p) {
      p = (async () => {
        const bytes = this.images.bytes(fileId);
        if (!bytes) {
          console.error(`[studio-designer] building check: picture ${fileId} is not in the image cache`);
          return null;
        }
        try {
          const natural = await imageSize(bytes);
          return { spot: spotOf(await this.look(await smallJpeg(bytes))), natural };
        } catch (e) {
          // The design is still checked for everything else; the issue tells the reviewer this one was not.
          console.error(`[studio-designer] building check failed for picture ${fileId}`, e);
          return null;
        }
      })();
      this.spots.set(fileId, p);
    }
    return p;
  }
}

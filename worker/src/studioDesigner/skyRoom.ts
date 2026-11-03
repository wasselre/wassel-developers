/**
 * Review, then fix: more sky (2026-11-03). Nobody can know before a design is
 * drawn whether its words will land on the building, so the owner's rule is to
 * draw it, check it, and fix the one thing that is wrong instead of rejecting
 * the design or making a new one. Riva keeps the highest point of its building
 * at a median of 43% of the height, its words ending just above it (79 designs
 * measured, Al Ramz 26 more). When our main words run onto the building, the
 * picture gets more sky: the part the design shows moves down onto spare ground
 * and, when that is not enough, shrinks from its bottom edge. fal's Bria Expand
 * paints only the new sky and sides, and the original pixels are put back on
 * top, so the building itself is never redrawn. One fix per picture; when it
 * would shrink the building too far, the design waits for a person as before.
 */
import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Composition, FormatKey, ImageElement, Issue, MeasureResult } from './core/index.js';
import { isFooter, type PlacedBuilding, type Spot } from './buildingCheck.js';
import { putPicture, type Spend } from './context.js';
import { EXPAND_MODEL as FAL_EXPAND_MODEL, expandWithFal } from './fal.js';
import { getSharp, imageSize } from './img.js';
import type { ImageCache } from './render.js';
import { cardZone } from './zone.js';

/** Space kept between the last line of words and the top of the building, as a share of the picture's height. */
export const SKY_GAP = 0.03;
/**
 * The building keeps at least this share of its size; a bigger change is a person's call. 60% is the smallest that
 * looked right by eye on the active cards' designs (16 fixed at 60 to 84%, 2026-11-03); 72% left most of them as they were.
 */
export const MIN_SKY_SCALE = 0.6;
/** Without a card zone, the base of the building may move down to here; below it the footer covers it. */
const BASE_LIMIT = 0.9;
/** Words that end this low leave no picture to move. */
const WORDS_LIMIT = 0.8;
/** fal's list price for one Bria Expand picture (its pricing service, 2026-11-03). */
export const EXPAND_COST_USD = 0.04;
const EXPAND_MODEL = FAL_EXPAND_MODEL;
/** The new picture's longest side. */
const MAX_SIDE = 2400;
/** Pixels over which the kept picture blends into the painted sky. */
const FEATHER = 12;
const PROMPT = 'Open clear sky that continues the sky colours and light of the photograph, and at the sides the same street, ground and surroundings';
const NEGATIVE = 'text, letters, numbers, logo, watermark, people, birds, aircraft, new building, tower, crane, frame, border, panel';

/**
 * Where the words end and where the building is, as shares of the picture element's height. `floor`: where the main
 * words under the building begin (a price at the bottom), so moving the building down never puts it under them.
 */
export interface SkyNeed {
  elementId: string; top: number; base: number; wordsEnd: number; floor: number; ids: string[];
  /** From the building check: open sky above the building, and the building running off the top edge. */
  skyAbove?: boolean; cutTop?: boolean;
}
/** Move the shown part down by `shift` of the height, then shrink it to `scale` from the bottom edge. */
export interface SkyPlan { shift: number; scale: number }

/**
 * What the check found: main words (not the contact, the domain or the logo) on the building of a full picture, on
 * any card, the error of a card that keeps words off the building or the warning of any other. Only words above the
 * building's middle count: more sky cannot clear a price at the bottom. Null when nothing calls for more sky.
 */
export function skyNeed(comp: Composition, measure: MeasureResult, placed: PlacedBuilding[], issues: Issue[]): SkyNeed | null {
  const ids = issues.filter((i) => i.code === 'text_on_building' && i.elementId).map((i) => i.elementId!);
  if (!ids.length) return null;
  const hits: SkyNeed[] = [];
  for (const id of ids) {
    const word = comp.elements.find((e) => e.id === id);
    const ink = measure.elements.find((m) => m.id === id)?.textBox;
    if (!word || isFooter(word) || !ink) continue;
    const b = placed.find((p) => ink.x < p.rect.x + p.rect.w && p.rect.x < ink.x + ink.w);
    const el = b && comp.elements.find((e): e is ImageElement => e.id === b.elementId && e.kind === 'image');
    if (!b || !el || ink.y + ink.h / 2 > b.rect.y + b.rect.h / 2) continue;
    hits.push({
      elementId: el.id, top: (b.rect.y - el.y) / el.h, base: (b.rect.y + b.rect.h - el.y) / el.h, wordsEnd: (ink.y + ink.h - el.y) / el.h + SKY_GAP, floor: 1, ids: [id],
      ...(b.skyAbove !== undefined ? { skyAbove: b.skyAbove } : {}), ...(b.cutTop !== undefined ? { cutTop: b.cutTop } : {}),
    });
  }
  // One picture per fix: the first one the words hit, with the lowest of its words.
  const same = hits.filter((h) => h.elementId === hits[0]?.elementId);
  if (!same.length) return null;
  const el = comp.elements.find((e): e is ImageElement => e.id === same[0].elementId && e.kind === 'image')!;
  const b = placed.find((p) => p.elementId === el.id)!.rect;
  // Main words under the building's middle that are clear of it today (a price on the ground) must stay clear.
  let floor = 1;
  for (const m of measure.elements) {
    const word = comp.elements.find((e) => e.id === m.id);
    if (!m.textBox || !word || (word.kind !== 'text' && word.kind !== 'facts') || word.hidden || isFooter(word) || ids.includes(word.id)) continue;
    if (m.textBox.y + m.textBox.h / 2 <= b.y + b.h / 2) continue;
    floor = Math.min(floor, (m.textBox.y - el.y) / el.h - SKY_GAP);
  }
  return { ...same[0], wordsEnd: Math.max(...same.map((h) => h.wordsEnd)), floor, ids: same.map((h) => h.ids[0]) };
}

/** How far to move and shrink the shown part so the building's top lands under the words; null when it cannot. */
export function skyPlan(need: Pick<SkyNeed, 'top' | 'base' | 'wordsEnd'> & { floor?: number }, baseLimit = BASE_LIMIT, minScale = MIN_SKY_SCALE): SkyPlan | null {
  const { top: t, base: b, wordsEnd: w } = need;
  if (!(Number.isFinite(t) && Number.isFinite(b) && Number.isFinite(w)) || w <= t || w >= WORDS_LIMIT || b <= t) return null;
  const limit = Math.min(baseLimit, need.floor ?? 1);
  if (w >= limit) return null;
  let shift: number, scale: number;
  if (b - t + w <= limit) {
    // Spare ground below the building is enough: it only moves down.
    shift = w - t; scale = 1;
  } else if (b > limit) {
    // The building already runs under the limit (the footer, a price on its base): shrink from the bottom edge only.
    shift = 0; scale = (1 - w) / (1 - t);
  } else {
    // Move down and shrink from the bottom edge (p -> 1 - (1 - p - shift) * scale) so the building fills the room
    // between the words and the limit exactly; less shrinking would push its base past the limit.
    scale = (limit - w) / (b - t);
    shift = 1 - t - (1 - w) / scale;
    if (shift < 0) { shift = 0; scale = (1 - w) / (1 - t); }
  }
  if (scale < minScale) return null;
  return { shift: Math.round(shift * 1000) / 1000, scale: Math.round(scale * 1000) / 1000 };
}

/** Where a share (u, v) of the picture element lands after the plan, as a share of the element. */
export function moved(plan: SkyPlan, u: number, v: number): [number, number] {
  return [0.5 + (u - 0.5) * plan.scale, 1 - (1 - v - plan.shift) * plan.scale];
}

/** The building's new spot on the new picture, which fills the element exactly. */
export function movedSpot(plan: SkyPlan, el: ImageElement, rect: { x: number; y: number; w: number; h: number }): Spot {
  const [left, top] = moved(plan, (rect.x - el.x) / el.w, (rect.y - el.y) / el.h);
  const [right, base] = moved(plan, (rect.x + rect.w - el.x) / el.w, (rect.y + rect.h - el.y) / el.h);
  return { top, base: Math.min(1, base), left, right };
}

/**
 * The new picture's canvas, and where the old picture goes on it (cropped to the
 * canvas). Draws the old picture as renderHtml does (cover or contain, focus,
 * zoom), then applies the plan; pixels outside the element were never shown
 * and may return where the shrink opens room.
 */
export function expandGeometry(el: ImageElement, natural: { w: number; h: number }, plan: SkyPlan): {
  canvas: { w: number; h: number }; drawn: { x: number; y: number; w: number; h: number }; keep: { x: number; y: number; w: number; h: number };
} | null {
  if (!natural.w || !natural.h || !el.w || !el.h || el.rotation) return null;
  const fit = el.fit === 'contain' ? Math.min(el.w / natural.w, el.h / natural.h) : Math.max(el.w / natural.w, el.h / natural.h);
  const zoom = Math.max(1, el.zoom || 1);
  const fx = Math.max(0, Math.min(100, el.focusX)) / 100, fy = Math.max(0, Math.min(100, el.focusY)) / 100;
  const sw = natural.w * fit, sh = natural.h * fit;
  // The picture's top-left corner in element shares, as placeSpot maps it.
  const u0 = (el.w * fx + ((el.w - sw) * fx - el.w * fx) * zoom) / el.w;
  const v0 = (el.h * fy + ((el.h - sh) * fy - el.h * fy) * zoom) / el.h;
  // New canvas pixels per element pixel: the source's own resolution, within MAX_SIDE.
  let r = 1 / (plan.scale * zoom * fit);
  r = Math.min(r, MAX_SIDE / Math.max(el.w, el.h));
  const canvas = { w: Math.round(el.w * r), h: Math.round(el.h * r) };
  const [nu, nv] = moved(plan, u0, v0);
  const k = r * plan.scale * zoom * fit;
  // Whole pixels throughout: the kept area is cut from the picture scaled to exactly drawn.w x drawn.h.
  const drawn = { x: Math.round(nu * canvas.w), y: Math.round(nv * canvas.h), w: Math.round(natural.w * k), h: Math.round(natural.h * k) };
  const x1 = Math.max(0, drawn.x), y1 = Math.max(0, drawn.y);
  const x2 = Math.min(canvas.w, drawn.x + drawn.w), y2 = Math.min(canvas.h, drawn.y + drawn.h);
  if (x2 - x1 < 16 || y2 - y1 < 16) return null;
  return { canvas, drawn, keep: { x: x1, y: y1, w: x2 - x1, h: y2 - y1 } };
}

/** The old picture scaled and cut to what stays on the new canvas. */
export async function keptPiece(source: Buffer, geo: NonNullable<ReturnType<typeof expandGeometry>>): Promise<Buffer> {
  const sharp = await getSharp();
  const { drawn, keep } = geo;
  const scaled = await sharp(source).rotate().resize(drawn.w, drawn.h, { fit: 'fill', kernel: 'lanczos3' }).toBuffer();
  return sharp(scaled).extract({ left: keep.x - drawn.x, top: keep.y - drawn.y, width: keep.w, height: keep.h }).jpeg({ quality: 95 }).toBuffer();
}

/** An alpha mask that fades the kept picture in over FEATHER pixels along every edge that meets painted sky. */
export function featherMask(keep: { x: number; y: number; w: number; h: number }, canvas: { w: number; h: number }): Buffer {
  const m = Buffer.alloc(keep.w * keep.h, 255);
  const open = { top: keep.y > 0, left: keep.x > 0, right: keep.x + keep.w < canvas.w, bottom: keep.y + keep.h < canvas.h };
  for (let y = 0; y < keep.h; y++) {
    for (let x = 0; x < keep.w; x++) {
      const d = Math.min(open.top ? y : FEATHER, open.bottom ? keep.h - 1 - y : FEATHER, open.left ? x : FEATHER, open.right ? keep.w - 1 - x : FEATHER);
      if (d < FEATHER) m[y * keep.w + x] = Math.round((255 * (d + 1)) / (FEATHER + 1));
    }
  }
  return m;
}

/** The painted canvas with the kept picture put back on top: the building's pixels are the original ones. */
export async function putBack(painted: Buffer, piece: Buffer, geo: NonNullable<ReturnType<typeof expandGeometry>>): Promise<{ jpeg: Buffer; drift: number }> {
  const sharp = await getSharp();
  const { canvas, keep } = geo;
  const base = await sharp(painted).resize(canvas.w, canvas.h, { fit: 'fill' }).removeAlpha().toBuffer();
  // How much the painter changed the kept area (mean difference, 0..255): logged so a drifting model shows.
  const a = await sharp(base).extract({ left: keep.x, top: keep.y, width: keep.w, height: keep.h }).resize(64, 64, { fit: 'fill' }).raw().toBuffer();
  const b = await sharp(piece).resize(64, 64, { fit: 'fill' }).removeAlpha().raw().toBuffer();
  let sum = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) sum += Math.abs(a[i] - b[i]);
  const drift = sum / Math.min(a.length, b.length);
  const rgba = await sharp(piece).removeAlpha().joinChannel(featherMask(keep, canvas), { raw: { width: keep.w, height: keep.h, channels: 1 } }).png().toBuffer();
  const jpeg = await sharp(base).composite([{ input: rgba, left: keep.x, top: keep.y }]).jpeg({ quality: 92 }).toBuffer();
  return { jpeg, drift: Math.round(drift * 10) / 10 };
}

/** Paints the new area of a canvas around a kept picture; the default asks fal. */
export type ExpandFn = (piece: Buffer, geo: NonNullable<ReturnType<typeof expandGeometry>>, prompt: string, negative: string) => Promise<Buffer>;

export function falExpand(entity: { kind: string; id: string }): ExpandFn {
  return (piece, geo, prompt, negative) => expandWithFal({
    imageUrl: `data:image/jpeg;base64,${piece.toString('base64')}`, canvas: geo.canvas, at: geo.keep, prompt, negativePrompt: negative,
    entityKind: entity.kind, entityId: entity.id,
  });
}

/** Saves the new picture and returns the id the composition draws it by. */
export type SaveFn = (jpeg: Buffer, size: { w: number; h: number }, parentFileId: string, f: FormatKey, plan: SkyPlan) => Promise<string>;

/** A picture the designer made is drawn by its place in the designer's bucket, never as a project file. */
export const SKY_PREFIX = 'sky:';

export interface SkyResult { comp: Composition; fileId: string; spot: Spot; natural: { w: number; h: number }; plan: SkyPlan; drift: number }

/** Gives a design's picture more sky when its words sit on the building. One per job; records what it made. */
export class SkyFixer {
  readonly made: { file_id: string; provenance: 'ai_edit'; parent_file_id: string; model: string; prompt: string; format: FormatKey }[] = [];

  constructor(private spend: Spend, private capUsd: number, private images: ImageCache, private imagery: unknown,
    private deps: { expand: ExpandFn; save: SaveFn }, private minScale = MIN_SKY_SCALE) {}

  /** The production fixer: fal paints, the result is kept in the designer's bucket by its bytes' hash. */
  static forDesign(sb: SupabaseClient, spend: Spend, capUsd: number, images: ImageCache, imagery: unknown,
    entity: { kind: string; id: string }, minScale = MIN_SKY_SCALE): SkyFixer {
    return new SkyFixer(spend, capUsd, images, imagery, {
      expand: falExpand(entity),
      save: async (jpeg) => `${SKY_PREFIX}${await putPicture(sb, `sky/${createHash('sha1').update(jpeg).digest('hex')}.jpg`, jpeg)}`,
    }, minScale);
  }

  /** The fixed composition, or the reason there is none (the words then stay an error for a person). */
  async give(comp: Composition, need: SkyNeed, buildingRect: { x: number; y: number; w: number; h: number }): Promise<SkyResult | { reason: string }> {
    const el = comp.elements.find((e): e is ImageElement => e.id === need.elementId && e.kind === 'image');
    if (!el) return { reason: 'the picture under the words was not found' };
    if (el.w < comp.width * 0.9 || el.h < comp.height * 0.9) return { reason: 'the picture does not fill the design' };
    // More sky only continues sky that is there: it never draws a building's missing top or more of a city (an aerial
    // view of Aknan 25 grew invented rows of houses, 2026-11-03).
    if (need.cutTop) return { reason: 'the building runs off the top of the picture, so more sky would mean drawing its missing top' };
    if (need.skyAbove === false) return { reason: 'there is no open sky above the building in this picture, so more sky would mean inventing what is above it' };
    const plan = skyPlan(need, cardZone(this.imagery, comp.format)?.[1] ?? BASE_LIMIT, this.minScale);
    if (!plan) return { reason: `the building would have to move from ${Math.round(need.top * 100)}% to below ${Math.round(need.wordsEnd * 100)}% of the height${need.floor < 1 ? ` and stay above ${Math.round(need.floor * 100)}%` : ''}, more than a ${Math.round((1 - this.minScale) * 100)}% shrink allows` };
    if (this.spend.usd + EXPAND_COST_USD > this.capUsd) return { reason: 'the design reached its cost cap' };
    const source = this.images.bytes(el.src.fileId);
    if (!source) return { reason: 'the picture is not in the image cache' };
    const natural = await imageSize(source);
    const geo = expandGeometry(el, natural, plan);
    if (!geo) return { reason: 'the picture could not be placed on a new canvas' };
    const piece = await keptPiece(source, geo);
    this.spend.usd += EXPAND_COST_USD;
    const painted = await this.deps.expand(piece, geo, PROMPT, NEGATIVE);
    const { jpeg, drift } = await putBack(painted, piece, geo);
    const fileId = await this.deps.save(jpeg, geo.canvas, el.src.fileId, comp.format, plan);
    this.images.put(fileId, jpeg);
    this.made.push({ file_id: fileId, provenance: 'ai_edit', parent_file_id: el.src.fileId, model: EXPAND_MODEL, prompt: PROMPT, format: comp.format });
    const next: ImageElement = { ...el, src: { fileId, provenance: 'ai_edit' }, fit: 'cover', focusX: 50, focusY: 50, zoom: 1 };
    return {
      comp: { ...comp, elements: comp.elements.map((e) => (e.id === el.id ? next : e)) },
      fileId, spot: movedSpot(plan, el, buildingRect), natural: geo.canvas, plan, drift,
    };
  }
}

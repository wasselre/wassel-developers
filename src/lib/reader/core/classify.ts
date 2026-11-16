/** Decides what each page is, and which readers can prove values on it. The
 *  rules look at content only: real file names say "farz" on unit layouts. */
import type { PageData, PageInventory, PageKind, PageRoute } from './types.ts';
import { normalizeText } from './text/normalize.ts';
import { roomLabels } from './geometry/rooms.ts';

const ARABIC = /[؀-ۿ]/g;
const MM_PER_POINT = 25.4 / 72;
/** Text this short is a title block, not a text layer to read. */
const USABLE_CHARS = 40;
const VECTOR_SEGMENTS = 300;
/** A photo or scan fills most of its page. */
const SCAN_COVER = 0.55;
/** A drawing scanned onto a portrait page sits in its middle third. */
const SCANNED_SHEET_COVER = 0.2;
/** Plans without a measurable drawing carry 270 to 620 characters of labels in the test corpus;
 *  pages of prose that name rooms carry 1,877 and more. */
const PROSE_CHARS = 1500;

export function inventoryOf(page: PageData): PageInventory {
  const joined = page.text.map((t) => t.str).join(' ');
  const chars = joined.replace(/\s/g, '').length;
  const arabicChars = normalizeText(joined).match(ARABIC)?.length ?? 0;
  const imageCover = page.images.reduce((sum, image) => sum + image.cover, 0);
  const routes: PageRoute[] = [];
  if (chars >= USABLE_CHARS) routes.push('text');
  if (page.vector.count >= VECTOR_SEGMENTS) routes.push('vector');
  if (imageCover >= SCAN_COVER || !routes.length) routes.push('vision');
  return {
    pageNumber: page.pageNumber,
    widthMm: page.width * MM_PER_POINT,
    heightMm: page.height * MM_PER_POINT,
    chars,
    arabicChars,
    segments: page.vector.count,
    imageCover: Math.min(1, imageCover),
    layerCount: page.vector.layers.length - 1,
    routes,
  };
}

const TYPE_WORD = /\bTYPE\b/;
const STREET = /STREET|SIDEWALK|شارع/;
const PRICE_NOTE = /السعر|سعر/;
const AREA_NOTE = /المساحة|المساحه/;
const ROW_NOTE = /(عمارة|عماره|مبنى|برج|بلوك|بلك)\s*\d+/;

/** The kinds of room a plan of a home always has some of; a map with "parking" and "garden" has none. */
const ROOM_KIND: Readonly<Record<string, string>> = {
  BEDROOM: 'bed', BED: 'bed', MASTER: 'bed', 'W.C': 'bath', WC: 'bath', BATH: 'bath', BATHROOM: 'bath', TOI: 'bath', TOILET: 'bath', POWDER: 'bath', 'P.R': 'bath',
  KITCHEN: 'kitchen', LIVING: 'living', HALL: 'living', MAJLIS: 'living', DINING: 'living', FAMILY: 'living', GREAT: 'living',
};
/** An elevation or a section drawing names its rooms too, but is not a plan. */
const NOT_A_PLAN = /\b(?:ELEVATION|SECTION)\b\s*(?:[A-Z0-9-]+\s*)?$|^(?:FRONT|REAR|SIDE|LEFT|RIGHT|NORTH|SOUTH|EAST|WEST)\s+ELEVATION/;

export function classifyPage(page: PageData, inventory: PageInventory): PageKind {
  const text = page.text.map((t) => normalizeText(t.str));
  const upper = text.map((t) => t.toUpperCase());
  const typeCount = upper.filter((t) => TYPE_WORD.test(t)).length;
  const streets = upper.filter((t) => STREET.test(t)).length;
  const labels = roomLabels(page.text);
  const roomWords = labels.length;
  const roomKinds = new Set(labels.map((l) => ROOM_KIND[l.word]).filter(Boolean)).size;
  const hasPriceNote = text.some((t) => PRICE_NOTE.test(t));
  const hasAreaNote = text.some((t) => AREA_NOTE.test(t));
  const hasRows = text.some((t) => ROW_NOTE.test(t));
  const isElevation = upper.some((t) => NOT_A_PLAN.test(t)) && !upper.some((t) => /\bPLAN\b/.test(t));

  if (hasRows && (hasPriceNote || hasAreaNote)) return 'unit_layout';
  // Room labels on a drawing make a plan; a brochure plan may label only its bedrooms and balconies.
  const drawn = inventory.segments >= VECTOR_SEGMENTS || inventory.imageCover >= 0.3;
  // A page of text with no drawing on it (a finishes schedule headed "BEDROOM / غرفة النوم", a
  // zoning sheet's tables) names rooms without showing any: its units are still read as a list.
  const prose = !drawn && inventory.chars >= PROSE_CHARS;
  if (roomWords >= 4 && (roomKinds >= 2 || drawn) && !isElevation) return prose ? 'info' : 'floor_plan';
  if (typeCount >= 3 && streets >= 1) return 'site_plan';
  // A page that is nothing but a picture is a scanned sheet for the AI to read, however much paper is left around it.
  if (inventory.chars === 0 && inventory.segments < VECTOR_SEGMENTS) return inventory.imageCover >= (inventory.segments ? SCAN_COVER : SCANNED_SHEET_COVER) ? 'unknown' : 'cover';
  if (inventory.chars < USABLE_CHARS * 3 && inventory.segments < VECTOR_SEGMENTS) return inventory.imageCover >= SCAN_COVER ? 'unknown' : 'info';
  return 'unknown';
}

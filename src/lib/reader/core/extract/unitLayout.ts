/**
 * Reads a "layout per unit" page: one apartment type with its plan, its area and
 * price, and the list of apartments it is available in. On the real sets this
 * text is typed as notes over the drawing.
 */
import type { Box, PageData, TextItem } from '../types.ts';
import { normalizeText, parseAmount, parseNumber, readLabel } from '../text/normalize.ts';
import { ROOM_COMPONENTS } from '../shared/model.ts';
import { groupLabels, ROOM_WORDS, TOILET_WORDS } from '../geometry/rooms.ts';

export interface AvailabilityRow {
  building: string;
  unit: string;
  box: Box;
  printed: string;
  /** Set later from the rendered page: a red mark runs through this row. */
  struck: boolean;
}

export interface RoomCounts {
  bedrooms: number;
  toilets: number;
  components: string[];
}

export interface UnitLayoutFacts {
  typeCode: string;
  typeBox: Box;
  areaM2: number | null;
  areaBox: Box | null;
  areaPrinted: string | null;
  priceSar: number | null;
  priceBox: Box | null;
  pricePrinted: string | null;
  rows: AvailabilityRow[];
  rooms: RoomCounts;
  listHeader: boolean;
}

/** "APARTMENT TYPE . AB-1", "TYPE - H", "VILLA TYPE A". */
const TYPE_TITLE = /\bTYPE\s*[.:\-]?\s*([A-Z]{1,3}(?:\s*-\s*\d+|\d+)?)\b/;
/** Brochure prose: "the type of home", "types on offer". A word is never a type code. */
export const NOT_A_TYPE: ReadonlySet<string> = new Set(['OF', 'ON', 'IN', 'TO', 'AT', 'BY', 'IS', 'AS', 'OR', 'AN', 'UP', 'NO', 'SO', 'DO', 'GO', 'WE', 'ME', 'IT', 'HE', 'BE', 'IF', 'US', 'MY', 'ALL', 'AND', 'ARE', 'FOR', 'THE', 'NOT', 'YOU', 'CAN', 'OUR', 'ONE', 'TWO', 'NEW', 'PER', 'SEE', 'HAS', 'WAS', 'ANY']);
/** "عمارة 4 شقة 8", in either order of the two parts. */
const ROW = /(?:عمارة|عماره|مبنى|برج|بلوك|بلك)\s*(\d+)\s*(?:شقة|شقه|وحدة|وحده|فيلا)\s*(\d+)/;
const ROW_FLIPPED = /(\d+)\s*(?:شقة|شقه|وحدة|وحده|فيلا)\s*(\d+)\s*(?:عمارة|عماره|مبنى|برج|بلوك|بلك)/;
const AREA = /(?:المساحة|المساحه)\s*:?\s*([\d.,]+)/;
const PRICE = /(?:السعر|سعر)\s*:?\s*([\d.,]+)/;
const AVAILABLE_HEADER = /متوفر|متاح/;

/** The title is the largest TYPE line on the page. */
export function findTypeTitle(items: readonly TextItem[]): { code: string; box: Box } | null {
  let best: { code: string; box: Box; size: number } | null = null;
  for (const item of items) {
    const match = TYPE_TITLE.exec(normalizeText(item.str).toUpperCase());
    if (match && !NOT_A_TYPE.has(match[1]!) && (!best || item.size > best.size)) {
      best = { code: match[1]!.replace(/\s+/g, ''), box: item.box, size: item.size };
    }
  }
  return best;
}

/** Counts rooms by label group, so a bilingual pair ("غرفة نوم" over "BEDROOM") or a label
 *  written twice on one spot ("BED ROOM" beside "BEDROOM") counts its room once. */
export function countRooms(page: PageData): RoomCounts {
  // Counted per script: a bilingual plan labels each room in English and in Arabic, often apart,
  // so where a kind is labelled in both, the larger count is the number of rooms, not their sum.
  const tally = { bedrooms: { latin: 0, ar: 0 }, toilets: { latin: 0, ar: 0 } };
  const components = new Set<string>();
  for (const group of groupLabels(page.text)) {
    const bedroom = group.words.some((word) => word === 'BEDROOM' || word === 'BED');
    const toilet = group.words.some((word) => TOILET_WORDS.has(word));
    for (const script of group.scripts) {
      if (bedroom) tally.bedrooms[script]++;
      if (toilet) tally.toilets[script]++;
    }
    for (const word of group.words) {
      const component = ROOM_COMPONENTS[word];
      if (component) components.add(component);
    }
  }
  const rooms = (t: { latin: number; ar: number }): number => (t.latin && t.ar ? Math.max(t.latin, t.ar) : t.latin + t.ar);
  return { bedrooms: rooms(tally.bedrooms), toilets: rooms(tally.toilets), components: [...components] };
}

export function readUnitLayout(page: PageData): UnitLayoutFacts | null {
  const title = findTypeTitle(page.text);
  if (!title) return null;
  const facts: UnitLayoutFacts = {
    typeCode: title.code,
    typeBox: title.box,
    areaM2: null,
    areaBox: null,
    areaPrinted: null,
    priceSar: null,
    priceBox: null,
    pricePrinted: null,
    rows: [],
    rooms: countRooms(page),
    listHeader: false,
  };
  for (const item of page.text) {
    // Dimension numbers and room labels are never availability text.
    if (readLabel(item.str, ROOM_WORDS)) continue;
    const line = normalizeText(item.str);
    if (AVAILABLE_HEADER.test(line)) facts.listHeader = true;
    const row = ROW.exec(line);
    if (row) {
      facts.rows.push({ building: row[1]!, unit: row[2]!, box: item.box, printed: line, struck: false });
      continue;
    }
    const flipped = ROW_FLIPPED.exec(line);
    if (flipped) {
      facts.rows.push({ building: flipped[2]!, unit: flipped[1]!, box: item.box, printed: line, struck: false });
      continue;
    }
    const area = AREA.exec(line);
    if (area && facts.areaM2 === null) {
      facts.areaM2 = parseNumber(area[1]!.replace(/[.,]$/, ''));
      facts.areaBox = item.box;
      facts.areaPrinted = line;
    }
    const price = PRICE.exec(line);
    if (price && facts.priceSar === null) {
      facts.priceSar = parseAmount(price[1]!);
      facts.priceBox = item.box;
      facts.pricePrinted = line;
    }
  }
  return facts;
}

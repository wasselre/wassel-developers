/**
 * Reads the units a page enumerates, from its text alone.
 *
 * Big projects name their units in three ways the text layer carries:
 *
 * - a type page with a list of stacks per tower ("Units in Tower A: 108*,
 *   109*, 314* to 1914*"), where "314 to 1914" is the same stack on every
 *   floor from the 3rd to the 19th;
 * - a floor plate whose unit boxes carry their numbers ("425-525" on a sheet
 *   titled "TYPICAL LEVEL 04 & 05"), tinted by type with a legend, or a key
 *   plan whose tinted stacks ("X01") belong to the type the page describes;
 * - a schedule beside a plate ("OFFICE TYPE 2B | 202, 203, 206, 207" with its
 *   areas below).
 *
 * Nothing here guesses a unit: every code is printed, and the floor is either
 * printed on the same sheet or inside the code itself.
 */
import type { Box, Explanation, PageData, TextItem } from '../types.ts';
import type { RenderedPage } from '../pdf/render.ts';
import { normalizeText } from '../text/normalize.ts';
import { areaFigures, bedroomsOnLine, floorOfNumber, floorsOnLine, isTitle, kindOnLine, readUnitSheet, textLines, type PrintedArea, type TextLine, type UnitSheetFacts } from './unitSheet.ts';
import { readUnitTables } from './unitTable.ts';
import type { Room } from '../geometry/rooms.ts';

export type UnitSource = 'stack_list' | 'plate_label' | 'schedule' | 'table' | 'panel' | 'unit_line';

/** Homes a page shows that the reader could not propose, so a person knows they are missing. */
export interface UnproposedHomes {
  /** 'same_number': several homes printed with one number ("UNIT-01" on every flat); 'unplaced':
   *  numbers with no floor, type or area beside them; 'no_numbers': a floor of several homes that
   *  prints no unit numbers; 'several_areas': a sheet that prints several homes' areas and no
   *  unit numbers. */
  reason: 'same_number' | 'unplaced' | 'no_numbers' | 'several_areas';
  /** How many homes, when the page says. */
  homes: number | null;
  /** Their labels as the page prints them ("UNIT-01"), or the areas printed. */
  printed: string[];
  /** For 'unplaced': each label's unit code, beside `printed`, so a label another sheet of the
   *  file already proposed (a shop's mezzanine level) is not reported missing. */
  codes?: string[];
  bedrooms?: number;
  /** The floor the sheet's title names, as the app's value. */
  floor?: string;
  /** Rooms labelled kitchen on the floor: a count of homes the page shows without saying it. */
  kitchens?: number;
  /** A digest of the page's text: copies of one drawing share it, two floors alike in rooms do not. */
  sheet?: string;
}

/** What a plate's walls say about one of its units, once its rooms are split from the others'. */

export interface MeasuredUnit {
  /** Indoor floor area of its rooms, net of walls. */
  areaM2: number;
  /** Roofs, decks, terraces and balconies it opens onto. */
  outsideM2: number;
  bedrooms: number;
  toilets: number;
  /** Its rooms' labels, for the evidence panel ('?' for an unlabelled one). */
  rooms: string[];
  /** Only this unit's source geometry, kept even when the split is untrusted or continues elsewhere.
   *  Optional for legacy persisted splits; new readings always set the unit's actual rooms. */
  roomGeometry?: Room[];
  /** False when where the unit ends is in doubt: then none of this is used. */
  trusted: boolean;
  /** A stair inside it goes to another storey: these rooms are only part of the home. */
  continues?: boolean;
}

export interface NamedUnit {
  building: string | null;
  code: string;
  /** The app's floor value, from the sheet or from the code's own leading digits. */
  floor: string | null;
  model: string | null;
  kind: string | null;
  bedrooms: number | null;
  bathrooms?: number | null;
  areaM2: number | null;
  areaPrinted: string | null;
  /** Where the unit's area is printed, when it is its own line. */
  areaBox?: Box;
  price?: number | null;
  status?: 'available' | 'reserved' | 'sold' | null;
  /** What named this unit, for the evidence panel. */
  printed: string;
  /** The same in the reader's words, for the person's language ("UNIT-02" on "GROUND FLOOR PLAN"). */
  explain?: Explanation[];
  box: Box;
  source: UnitSource;
  notes: string[];
  /** The same code stands on every floor it is listed for, so the floor is part of its identity. */
  perFloor: boolean;
  /** Every floor the sheet lists for this unit ("Levels: L02-L21"), for one proposal per floor. */
  floors?: string[];
  /** The unit's rooms measured off the plate's walls, when the plate has a scale. */
  measured?: MeasuredUnit;
}

/** "425", "G01", "X01", "A-101" as a box label; "425-525" names one unit per listed level. */
/** "425", "A-1203", "UNIT 202", "425-525" (two units on a typical plate); an American "UNIT 3A" has one digit, so a one-digit code needs the word. */
const PLATE_LABEL = /^(?:(UNIT|APT|APARTMENT|FLAT|SHOP|SHOWROOM|OFFICE|شقه|وحده|محل|مكتب)\.?\s*(?:NO\.?|#|رقم)?\s*[-–:]?\s*([A-Z]{0,2}\d{1,4}[A-Z]?)|([A-Z]{0,2}\d{2,4}[A-Z]?))(?:\s*[-–/]\s*([A-Z]{0,2}\d{2,4}[A-Z]?))?[*#]?$/;
/** The word before a box's number says what the box is: a shop or an office is its own kind of unit. */
const LABEL_KIND: Readonly<Record<string, string>> = { SHOP: 'محل', SHOWROOM: 'محل', محل: 'محل', OFFICE: 'مكتب', مكتب: 'مكتب', APT: 'شقة', APARTMENT: 'شقة', FLAT: 'شقة', شقه: 'شقة' };
/** Words whose numbers are not the plain unit numbers: kept in the code, so "SHOP 01" and "UNIT-01" stay apart. */
const LABEL_PREFIX: Readonly<Record<string, string>> = { SHOP: 'SHOP', SHOWROOM: 'SHOWROOM', محل: 'SHOP', OFFICE: 'OFFICE', مكتب: 'OFFICE' };
const LARGEST_LABEL_PT = 14;
const MIN_PLATE_LABELS = 3;
/** The share of a cluster's labels that must be explained (by the legend, a tint, a type beside
 *  them or the floor in their digits) before any of them count as unit boxes: a drawing's
 *  dimensions are numbers too, and nothing explains those. */
const EXPLAINED_SHARE = 0.5;

const TYPE_PHRASE = /\bSTUDIO\b|\b\d(?:\.\d)?\s*-?\s*(?:BED(?:ROOM)?S?|BR|B\/R|BHK)\b|\b(?:ONE|TWO|THREE|FOUR|FIVE)\s+BED(?:ROOM)?\b|\bPENT\s*HOUSE\b|\bDUPLEX\b|\bTOWN\s*HOUSE\b|\bVILLA\b|\bTYPE\s*[-.:]?\s*[A-Z0-9]{1,4}\b|\bEFFICIENCY\b|\bRETAIL\b|\bOFFICE\b|\bSHOP\b|\bSHOWROOM\b|استوديو|غرف(?:ه|ة|تي|تين|تان)?\s*نوم|شقه|فيلا|دوبلكس|محل|مكتب/;
/** Legend rows that mark what is not a unit. */
const NOT_A_UNIT = /CIRCULATION|SERVICES?|AMENIT|LOBBY|\bCORE\b|PARKING|PLANT|STAIR|LIFT|ELEVATOR|CORRIDOR|TERRACE|GARDEN|POOL|GYM|خدمات|ممرات|مرافق|مواقف/;
const COMMERCIAL = /\b(RETAIL|OFFICE|SHOP|SHOWROOM)\b|محل|مكتب/;
const LIST_HEADER = /^(?:UNITS?|APARTMENTS?|FLATS?)\s+(?:IN|OF|-)\s*(?:TOWER|BUILDING|BLOCK|BLDG|WING)?\s*[:.]?\s*([A-Z0-9]{1,3})\b|^(?:ال)?(?:وحدات|شقق)\s+(?:في|ب)\s*(?:برج|مبني|عماره|بلوك)?\s*([A-Z0-9]{1,3})(?![؀-ۿ\w])/;
/** "108*, 109*", "303* to 1903*", "311 # to 1911 #" once the footnote marks are gone. */
const LIST_ENTRY = /^\d{2,5}(?:(?:,\d{2,5})*|(?:TO|-|–)\d{2,5})$/;
const MAX_STACK_FLOORS = 80;
/** A code list beside a schedule title: "201", "202,203,206,207". */
const CODE_LIST = /^[A-Z]?\d{2,4}[A-Z]?(?:,[A-Z]?\d{2,4}[A-Z]?)*$/;

const upright = (item: TextItem): boolean => Math.abs(item.angle) < 10 || Math.abs(Math.abs(item.angle) - 180) < 10;
const centre = (box: Box): [number, number] => [(box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2];
const height = (box: Box): number => box.y1 - box.y0;

/** The floor a numbered code carries in its leading digits: "425" is on the 4th, "1903" on the 19th, "G01" on the ground. */
export function floorOfCode(code: string): string | null {
  const numbered = /^(\d{1,2})\d{2}$/.exec(code);
  if (numbered) return floorOfNumber(Number(numbered[1]));
  if (/^G\d{2}$/.test(code)) return 'ارضي';
  return null;
}

interface Tint {
  r: number;
  g: number;
  b: number;
}

/** The colour that fills the paper around a box, if one does: the most common
 *  tint that is neither the white page nor the dark ink of the label itself. */
export function tintAround(image: RenderedPage, box: Box, pad: number): Tint | null {
  const x0 = Math.max(0, Math.floor((box.x0 - pad) * image.scale));
  const y0 = Math.max(0, Math.floor((box.y0 - pad) * image.scale));
  const x1 = Math.min(image.width, Math.ceil((box.x1 + pad) * image.scale));
  const y1 = Math.min(image.height, Math.ceil((box.y1 + pad) * image.scale));
  const buckets = new Map<number, { n: number; r: number; g: number; b: number }>();
  let total = 0;
  let coloured = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * image.width + x) * 4;
      const r = image.rgba[i]!;
      const g = image.rgba[i + 1]!;
      const b = image.rgba[i + 2]!;
      total++;
      if (Math.min(r, g, b) > 232 || Math.max(r, g, b) < 90) continue;
      coloured++;
      const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      const bucket = buckets.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
      bucket.n++;
      bucket.r += r;
      bucket.g += g;
      bucket.b += b;
      buckets.set(key, bucket);
    }
  }
  if (!total || !coloured) return null;
  const top = [...buckets.values()].sort((a, b) => b.n - a.n)[0]!;
  if (top.n < coloured * 0.4 || top.n < total * 0.12) return null;
  return { r: top.r / top.n, g: top.g / top.n, b: top.b / top.n };
}

const tintDistance = (a: Tint, b: Tint): number => Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b);
/** A box tint this close to a legend swatch is that swatch, allowing for anti-aliasing and the label's ink. */
const SAME_TINT = 24;
/** Legend swatches closer than this cannot be told apart. */
const INDISTINCT_TINT = 12;

interface LegendEntry {
  tint: Tint;
  text: string;
  isUnit: boolean;
  model: string | null;
  kind: string | null;
  bedrooms: number | null;
}

/** The kind of home a type phrase names, with commercial units kept as printed. */
function kindOfPhrase(line: TextLine): string | null {
  const kind = kindOnLine(line);
  if (kind) return kind;
  const commercial = COMMERCIAL.exec(line.folded)?.[1];
  return commercial ? commercial.charAt(0) + commercial.slice(1).toLowerCase() : null;
}

/** The legend of a plate: short type names, each with a colour swatch beside
 *  it, standing in a row or a column. One tinted word on its own is no legend. */
export function readLegend(lines: readonly TextLine[], image: RenderedPage): LegendEntry[] {
  const found: Array<LegendEntry & { box: Box }> = [];
  for (const line of lines) {
    if (!isTitle(line) || line.text.length > 28 || line.size > 24) continue;
    const isUnit = TYPE_PHRASE.test(line.folded);
    if (!isUnit && !NOT_A_UNIT.test(line.folded)) continue;
    const h = height(line.box);
    const left = tintAround(image, { x0: line.box.x0 - 3.2 * h, x1: line.box.x0 - 0.3 * h, y0: line.box.y0, y1: line.box.y1 }, 0);
    const right = tintAround(image, { x0: line.box.x1 + 0.3 * h, x1: line.box.x1 + 3.2 * h, y0: line.box.y0, y1: line.box.y1 }, 0);
    const tint = left ?? right;
    if (!tint) continue;
    found.push({
      tint,
      text: line.text,
      isUnit: isUnit && !NOT_A_UNIT.test(line.folded),
      model: isUnit ? line.text : null,
      kind: isUnit ? kindOfPhrase(line) : null,
      bedrooms: isUnit ? bedroomsOnLine(line) : null,
      box: line.box,
    });
  }
  // Legend rows line up with one another; a tinted label somewhere on a key plan does not.
  const aligned = found.filter((entry) => found.some((other) => other !== entry && (Math.abs(other.box.x0 - entry.box.x0) < 10 || Math.abs(centre(other.box)[1] - centre(entry.box)[1]) < 6)));
  if (aligned.length < 2 || !aligned.some((entry) => entry.isUnit)) return [];
  // Two legend rows of one colour would make every label ambiguous: keep none of them.
  return aligned
    .filter((entry) => !aligned.some((other) => other !== entry && tintDistance(other.tint, entry.tint) < INDISTINCT_TINT))
    .map(({ box: _box, ...entry }) => entry);
}

/** Lines of a table of areas, and the figures under a "Sq.ft." / "Sq.m." header: never unit boxes. */
export function tableItems(page: PageData, lines: readonly TextLine[]): Set<TextItem> {
  const out = new Set<TextItem>();
  const areaLine = (line: TextLine): boolean => /AREA|SQ\.?\s*M|SQM|SQ\.?\s*FT|SQFT|\bM2\b|M²|مساحه|TOTAL\b/.test(line.folded);
  const rows = lines.filter(areaLine);
  const headers = lines.filter((line) => /^(?:SQ\.?\s*M\.?|SQM|SQ\.?\s*FT\.?|SQFT|M2|M²|م2|قدم\s*مربع|متر\s*مربع)$/.test(line.folded.trim()));
  for (const item of page.text) {
    const cy = centre(item.box)[1];
    const h = height(item.box);
    // On the row of an area line and within its span: a label elsewhere on the page at the same height is not in the table.
    const cx = centre(item.box)[0];
    if (rows.some((line) => Math.abs(centre(line.box)[1] - cy) <= Math.max(h, height(line.box)) * 0.6 && cx >= line.box.x0 - 20 && cx <= line.box.x1 + 20)) out.add(item);
    for (const header of headers) {
      const hx = centre(header.box)[0];
      if (item.box.y0 >= header.box.y1 - 2 && item.box.y0 - header.box.y1 < 240 && Math.abs(centre(item.box)[0] - hx) < (header.box.x1 - header.box.x0) / 2 + 16) out.add(item);
    }
  }
  return out;
}

/** The pattern a label follows ("ddd", "Xdd"): a plate numbers its boxes one way. */
const shapeOf = (code: string): string => code.replace(/\d/g, 'd').replace(/[A-Z]/g, 'X');

/** Groups boxes whose centres lie within reach of each other. */
function clusters<T extends { box: Box }>(items: readonly T[], reach: number): T[][] {
  const parent = items.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
  for (let i = 0; i < items.length; i++) {
    const [ax, ay] = centre(items[i]!.box);
    for (let j = i + 1; j < items.length; j++) {
      const [bx, by] = centre(items[j]!.box);
      if (Math.hypot(ax - bx, ay - by) <= reach) parent[find(i)] = find(j);
    }
  }
  const groups = new Map<number, T[]>();
  items.forEach((item, i) => groups.set(find(i), [...(groups.get(find(i)) ?? []), item]));
  return [...groups.values()];
}

const bounds = (boxes: readonly Box[]): Box => ({
  x0: Math.min(...boxes.map((b) => b.x0)),
  y0: Math.min(...boxes.map((b) => b.y0)),
  x1: Math.max(...boxes.map((b) => b.x1)),
  y1: Math.max(...boxes.map((b) => b.y1)),
});

/** How far a line stands from a box: zero when they overlap. */
function distance(line: Box, box: Box): number {
  const dx = Math.max(0, line.x0 - box.x1, box.x0 - line.x1);
  const dy = Math.max(0, line.y0 - box.y1, box.y0 - line.y1);
  return Math.hypot(dx, dy);
}

interface FloorLine {
  line: TextLine;
  floors: string[];
}

/** "شقة 07 ، برج 1 ، الطوابق: L02-L21", "Unit 02, Tower 1": a line that identifies a unit is not its type's name. */
const IDENTITY_LINE = /\b(?:UNIT|APT|TOWER|LEVELS?|BUILDING)\b\s*[:.]?\s*[A-Z0-9]|برج|الطوابق|الطابق|الدور|شقه\s*[A-Z0-9]|\bL?\d{1,2}\s*[-–]\s*L?\d{1,2}\b/;

/** "BATH (TYPE A)", "TYPE (A)" beside a fixture: a bathroom or closet variant, never a unit type. */
const FIXTURE_TYPE = /\(\s*TYPE\b[^)]*\)|\bTYPE\s*\([A-Z0-9]{1,2}\)/g;
const FIXTURE_WORD = /^(?:BATH|BATHROOM|UTILITY|KITCHEN|TOILET|W\.?C|CLOSET|STAIRS?|DOORS?|WINDOWS?|SHOWER|LAUNDRY|CL)\b/;
/** "BEDROOM 2 BEDROOM 1" is two room labels on one line; "RETAIL TENANT A" a shop's lease, not a unit type. */
const NOT_A_TYPE_TITLE = /^(?:BEDROOM|BED|BATH|BATHROOM|KITCHEN|LIVING|DINING|CLOSET|CL)\s*\d|\bTENANTS?\b|^(?:(?:SHOP|SHOWROOM|OFFICE|KIOSK)\s*[-#]?\s*\d{1,4}[A-Z]?\s*(?:UP|DN)?\s*)+$/;
export const isUnitTypeTitle = (line: TextLine): boolean => {
  const stripped = line.folded.replace(FIXTURE_TYPE, '').trim();
  return TYPE_PHRASE.test(stripped) && !FIXTURE_WORD.test(stripped) && !NOT_A_TYPE_TITLE.test(stripped);
};

/** The one type title a page gives, or the one nearest a point when it gives several side by side. */
export function typeTitles(lines: readonly TextLine[]): TextLine[] {
  const titled = lines.filter((line) => isTitle(line) && line.text.length <= 40 && isUnitTypeTitle(line) && !floorsOnLine(line).length && !IDENTITY_LINE.test(line.folded));
  if (!titled.length) return [];
  const largest = Math.max(...titled.map((l) => l.size));
  return titled.filter((l) => l.size >= largest - 2);
}

/** The title of the panel a box belongs to: the nearest type title by horizontal position. */
function titleFor(titles: readonly TextLine[], box: Box): TextLine | null {
  if (!titles.length) return null;
  const [cx] = centre(box);
  return [...titles].sort((a, b) => Math.abs(centre(a.box)[0] - cx) - Math.abs(centre(b.box)[0] - cx))[0]!;
}

/** The sheet facts of the panel around a title: the items nearer to it than to any other title. */
export function panelFacts(page: PageData, titles: readonly TextLine[], title: TextLine | null): UnitSheetFacts {
  if (!title || titles.length < 2) return readUnitSheet(page.text);
  const mine = page.text.filter((item) => titleFor(titles, item.box) === title);
  return readUnitSheet(mine);
}

/** "STUDIO" over "Type A" reads as one model name. */
function modelOf(lines: readonly TextLine[], title: TextLine): string {
  const below = lines.find((line) => line !== title && /^TYPE\s*[-.:]?\s*[A-Z0-9]{1,4}$/.test(line.folded) && line.box.y0 >= title.box.y0 && line.box.y0 - title.box.y1 < height(title.box) * 1.5 && Math.abs(centre(line.box)[0] - centre(title.box)[0]) < title.box.x1 - title.box.x0);
  return below ? `${title.text} ${below.text}` : title.text;
}

/** "314 to 1914": the same stack on every floor from the 3rd to the 19th. "201 to 208": the units of one floor. */
export function expandStack(from: string, to: string): string[] | null {
  const a = Number(from);
  const b = Number(to);
  if (!(a < b)) return null;
  const width = from.length;
  const pad = (n: number): string => String(n).padStart(width, '0');
  if (a >= 100 && a % 100 === b % 100) {
    const stack = a % 100;
    const first = Math.floor(a / 100);
    const last = Math.floor(b / 100);
    if (last - first > MAX_STACK_FLOORS) return null;
    const out: string[] = [];
    for (let floor = first; floor <= last; floor++) out.push(pad(floor * 100 + stack));
    return out;
  }
  if (Math.floor(a / 100) === Math.floor(b / 100) && b - a < 100) {
    const out: string[] = [];
    for (let n = a; n <= b; n++) out.push(pad(n));
    return out;
  }
  return null;
}

function fromStackLists(lines: readonly TextLine[], page: PageData, titles: readonly TextLine[]): NamedUnit[] {
  const out: NamedUnit[] = [];
  // Two towers' headings stand side by side closer than a line split allows, so each heading is its own item.
  const headers: TextLine[] = page.text
    .filter((item) => upright(item))
    .map((item) => {
      const text = normalizeText(item.str);
      return { text, folded: text.toUpperCase(), box: item.box, size: item.size };
    })
    .filter((line) => LIST_HEADER.test(line.folded) && isTitle(line));
  for (const header of headers) {
    const match = LIST_HEADER.exec(header.folded)!;
    const building = match[1] ?? match[2] ?? null;
    const title = titleFor(titles, header.box);
    const facts = panelFacts(page, titles, title);
    const model = title ? modelOf(lines, title) : facts.model?.value ?? null;
    const bedrooms = title ? bedroomsOnLine(title) : facts.bedrooms?.value ?? null;
    const kind = title ? kindOfPhrase(title) : facts.kind?.value ?? null;
    // The column under the heading, row by row: two towers' lists stand side by
    // side closer than a line split allows, so the rows are rebuilt from the items.
    const [hx] = centre(header.box);
    const half = (header.box.x1 - header.box.x0) / 2 + 12;
    const column = page.text
      .filter((item) => upright(item) && item.box.y0 >= header.box.y1 - 2 && item.box.y0 - header.box.y1 < 400 && Math.abs(centre(item.box)[0] - hx) < half && item.box.x0 > header.box.x0 - half && item.box.x1 < header.box.x1 + half)
      .sort((a, b) => centre(a.box)[1] - centre(b.box)[1] || a.box.x0 - b.box.x0);
    const entries: TextLine[] = [];
    for (const item of column) {
      const last = entries[entries.length - 1];
      if (last && Math.abs(centre(item.box)[1] - centre(last.box)[1]) < Math.max(height(item.box), height(last.box)) * 0.6) {
        last.text += ` ${normalizeText(item.str)}`;
        last.folded = last.text.toUpperCase();
        last.box = bounds([last.box, item.box]);
        continue;
      }
      const text = normalizeText(item.str);
      entries.push({ text, folded: text.toUpperCase(), box: { ...item.box }, size: item.size });
    }
    for (const entry of entries) {
      const cleaned = entry.folded.replace(/[*#†‡]/g, '').replace(/\s+/g, '');
      if (!LIST_ENTRY.test(cleaned)) continue;
      const codes: string[] = [];
      const notes: string[] = [];
      const range = /^(\d{2,5})(?:TO|-|–)(\d{2,5})$/.exec(cleaned);
      if (range) {
        const expanded = expandStack(range[1]!, range[2]!);
        if (!expanded) continue;
        codes.push(...expanded);
        if (expanded.length > 1) notes.push('stack_range_expanded');
      } else codes.push(...cleaned.split(','));
      for (const code of codes) {
        out.push({
          building,
          code,
          floor: floorOfCode(code),
          model,
          kind,
          bedrooms,
          areaM2: facts.area?.value ?? null,
          areaPrinted: facts.area?.printed ?? null,
          printed: `${header.text}: ${entry.text}`,
          box: entry.box,
          source: 'stack_list',
          notes: [...notes, ...areaNotes(facts.area)],
          perFloor: false,
        });
      }
    }
  }
  return out;
}

const areaNotes = (area: PrintedArea | null): string[] => [
  ...(area?.convertedFrom === 'sqft' ? ['area_converted_from_sqft'] : []),
  ...(area?.range ? ['area_range_printed'] : []),
];

interface Label {
  item: TextItem;
  box: Box;
  codes: string[];
  /** Printed with the word ("UNIT 3A"): unmistakable even when it stands alone. */
  explicit: boolean;
  /** What the label's word says the unit is ("SHOP 2" is a shop). */
  kind?: string;
}

/** "AREA = 91.26 SQM", "مساحة الشقة 120 م2": a line that says it is an area, not a bare figure. */
const AREA_WORD = /\bAREA\b|مساح/;

/** The area printed beside a label ("UNIT 3A" over "696 SF"), when no type phrase stands there: the
 *  figure right beside it, or an "AREA = ..." line a little farther (a room name printed between)
 *  when no other unit's number is nearer to that line. */
function areaNear(lines: readonly TextLine[], box: Box, others: readonly Box[] = [], bareMetres = false): { line: TextLine; figure: ReturnType<typeof areaFigures>[number] } | null {
  const h = height(box);
  let best: { line: TextLine; figure: ReturnType<typeof areaFigures>[number] } | null = null;
  let bestDistance = Infinity;
  for (const line of lines) {
    if (line.text.length > 32 || floorsOnLine(line).length) continue;
    const figures = areaFigures(line.folded).filter((f) => f.value >= 10 && f.value <= 5000);
    // A figure needs its unit, unless the line says it is an area ("AREA #234.94M": the drafter's
    // font drew the square sign, the file kept a "#") on a page that prints no square feet.
    const said = AREA_WORD.test(line.folded);
    const figure = figures.find((f) => f.unit !== null) ?? (said && bareMetres ? figures[0] : undefined);
    if (!figure) continue;
    const d = distance(line.box, box);
    const beside = d <= 2.5 * h;
    const named = d <= 5 * h && said && others.every((other) => other === box || distance(line.box, other) > d);
    if ((beside || named) && d < bestDistance) {
      best = { line, figure };
      bestDistance = d;
    }
  }
  return best;
}

/** The nearest type phrase printed beside a label ("201" next to "Small One Bedroom"), if any. */
function phraseNear(lines: readonly TextLine[], box: Box): TextLine | null {
  const h = height(box);
  let best: TextLine | null = null;
  let bestDistance = Infinity;
  for (const line of lines) {
    if (!isUnitTypeTitle(line) || line.text.length > 32 || floorsOnLine(line).length) continue;
    const d = distance(line.box, box);
    if (d <= 2.5 * h && d < bestDistance) {
      best = line;
      bestDistance = d;
    }
  }
  return best;
}

/** `explicitOnly`: on a drawing whose dimensions print bare numbers, only boxes marked with a word ("UNIT-08", "SHOP 2") count. */
export function fromPlateLabels(page: PageData, lines: readonly TextLine[], image: RenderedPage | null, titles: readonly TextLine[], used: ReadonlySet<TextItem>, explicitOnly = false, skipped: UnproposedHomes[] = []): NamedUnit[] {
  const found: Label[] = [];
  const tabular = tableItems(page, lines);
  for (const item of page.text) {
    if (item.source !== 'page' || !upright(item) || used.has(item) || tabular.has(item)) continue;
    const match = PLATE_LABEL.exec(normalizeText(item.str).toUpperCase().replace(/ة/g, 'ه'));
    if (!match || item.size > LARGEST_LABEL_PT) continue;
    const word = match[1];
    if (explicitOnly && !word) continue;
    const prefix = word ? LABEL_PREFIX[word] : undefined;
    const number = (match[2] ?? match[3])!;
    const code = prefix ? `${prefix}-${number}` : number;
    const kind = word ? LABEL_KIND[word] : undefined;
    found.push({ item, box: item.box, codes: match[4] ? [code, match[4]] : [code], explicit: word !== undefined, ...(kind ? { kind } : {}) });
  }
  // A page that marks its boxes with a word ("UNIT-08", "SHOP 2") numbers its units that way: its bare
  // numbers are something else (parking bays, door sizes). Otherwise a bare number printed again and
  // again is a tag (a door's "3480" is its size), not a box.
  const marked = found.filter((label) => label.explicit).length >= 2;
  const printedTimes = new Map<string, number>();
  for (const label of found) if (!label.explicit) for (const code of label.codes) printedTimes.set(code, (printedTimes.get(code) ?? 0) + 1);
  const kept = found.filter((label) => label.explicit || (!marked && label.codes.every((code) => (printedTimes.get(code) ?? 0) <= 2)));
  // One marked number on three boxes or more is several homes sharing a number, which cannot be keyed.
  const markedTimes = new Map<string, { times: number; printed: string }>();
  for (const label of kept) {
    if (!label.explicit) continue;
    const code = label.codes.join('|');
    const seen = markedTimes.get(code);
    markedTimes.set(code, { times: (seen?.times ?? 0) + 1, printed: seen?.printed ?? normalizeText(label.item.str).trim() });
  }
  for (const { times, printed } of markedTimes.values()) if (times >= 3) skipped.push({ reason: 'same_number', homes: times, printed: [printed] });
  // A unit marked twice ("UNIT 2B" in its room and again in a callout) is one box: the larger print names it.
  const byCode = new Map<string, Label>();
  for (const label of [...kept].sort((a, b) => b.item.size - a.item.size)) {
    const code = label.codes.join('|');
    if (label.explicit && byCode.has(code)) continue;
    byCode.set(label.explicit ? code : `${code}#${byCode.size}`, label);
  }
  const labels = [...byCode.values()];
  // Bare numbers need company before they are a plate; two boxes each marked "UNIT" are one already.
  if (labels.length < (labels.every((l) => l.explicit) ? 2 : MIN_PLATE_LABELS)) return [];
  const floorLines: FloorLine[] = lines.map((line) => ({ line, floors: floorsOnLine(line) })).filter((f) => f.floors.length);
  const legend = image ? readLegend(lines, image) : [];
  const unique = new Set(labels.flatMap((l) => l.codes));
  if (unique.size < labels.length * 0.7) return [];

  const labelBoxes = labels.map((l) => l.box);
  // A bare figure on an "AREA" line is square metres only where the page prints no square feet.
  const bareMetres = !lines.some((line) => areaFigures(line.folded).some((f) => f.unit === 'ft2'));
  const heights = labels.map((l) => height(l.box)).sort((a, b) => a - b);
  const reach = Math.max(45, heights[Math.floor(heights.length / 2)]! * 6);
  const out: NamedUnit[] = [];
  /** Marked numbers that stood alone: no floor, type or area to make them a unit anyone could check.
   *  Each label as printed, with its code. */
  const unplaced = new Map<string, string>();
  // The page's floor, when its title and its level marks all name the same one.
  const pageFloor = floorLines.length === 1 || (floorLines.length && new Set(floorLines.flatMap((f) => f.floors)).size === 1) ? floorLines[0]! : null;
  for (const cluster of clusters(labels, reach)) {
    // A box marked "UNIT" or with its type beside it stands on its own; a bare number needs neighbours before it is a plate.
    if (cluster.length < MIN_PLATE_LABELS && !cluster.some((label) => label.explicit || phraseNear(lines, label.box))) continue;
    // A plate numbers its boxes one way; a table of figures mixes two-, three- and four-digit numbers.
    const shapes = new Map<string, number>();
    for (const label of cluster) for (const code of label.codes) shapes.set(shapeOf(code), (shapes.get(shapeOf(code)) ?? 0) + 1);
    const commonest = Math.max(...shapes.values());
    if (commonest < cluster.flatMap((l) => l.codes).length * 0.7) continue;
    const area = bounds(cluster.map((l) => l.box));
    const near = floorLines
      .map((f) => ({ f, d: distance(f.line.box, area) }))
      .filter(({ d }) => d < 160)
      .sort((a, b) => a.d - b.d)[0]?.f ?? pageFloor;
    const levels = near?.floors ?? [];
    // One type title names the page's type, and the key plan tints that type's boxes; a plate
    // with a type phrase beside every box ("201" under "Small One Bedroom") has no page type.
    const title = titles.length === 1 ? titleFor(titles, area) : null;
    const facts = title ? panelFacts(page, titles, title) : null;
    const found: NamedUnit[] = [];
    let explained = 0;
    const tints = cluster.map((label) => (image ? tintAround(image, label.box, height(label.box)) : null));
    // A key plan that tints every box tells nothing about which boxes are this type's.
    if (!legend.length && title && facts && tints.filter(Boolean).length > cluster.length * 0.6) continue;
    for (const [index, label] of cluster.entries()) {
      const tint = tints[index]!;
      let model: string | null = null;
      let kind: string | null = null;
      let bedrooms: number | null = null;
      let ownArea: { value: number; printed: string; box: Box; notes: string[] } | null = null;
      const notes: string[] = [];
      let typed = false;
      /** Typed by the sheet's own title, so the sheet's printed area is this box's. */
      let sheetType = false;
      if (legend.length) {
        const entry = tint ? legend.map((e) => ({ e, d: tintDistance(e.tint, tint) })).filter(({ d }) => d < SAME_TINT).sort((a, b) => a.d - b.d)[0]?.e ?? null : null;
        if (entry && !entry.isUnit) {
          explained++;
          continue;
        }
        if (entry) {
          ({ model, kind, bedrooms } = entry);
          notes.push('unit_type_from_tint');
          typed = true;
        } else if (title && facts) {
          // On a type sheet, a box the legend does not claim is another type's unit.
          explained++;
          continue;
        } else notes.push('unit_type_unknown');
      } else if (title && facts) {
        // A key plan tints the stacks this type occupies; the rest are other types' units.
        if (!tint) {
          explained++;
          continue;
        }
        model = modelOf(lines, title);
        kind = kindOfPhrase(title);
        bedrooms = bedroomsOnLine(title);
        notes.push('unit_type_from_tint');
        typed = true;
        sheetType = true;
      } else {
        const phrase = phraseNear(lines, label.box);
        if (phrase) {
          model = phrase.text;
          kind = kindOfPhrase(phrase);
          bedrooms = bedroomsOnLine(phrase);
          typed = true;
          // "2 BR: 1,131 sq ft" beside the number states the unit's own area; "STUDIO" over "UNIT 404" leaves it to the "440 SF" line.
          const figure = areaFigures(phrase.folded).find((f) => f.unit !== null && f.value >= 10 && f.value <= 5000);
          const near = figure ? null : areaNear(lines, label.box, labelBoxes, bareMetres);
          if (figure) {
            ownArea = { value: figure.value, printed: phrase.text, box: phrase.box, notes: [...(figure.unit === 'ft2' ? ['area_converted_from_sqft'] : []), ...(figure.range ? ['area_range_printed'] : [])] };
          } else if (near) {
            ownArea = { value: near.figure.value, printed: near.line.text, box: near.line.box, notes: [...(near.figure.unit === 'ft2' ? ['area_converted_from_sqft'] : []), ...(near.figure.range ? ['area_range_printed'] : [])] };
          }
        } else {
          // An American plate prints each unit's area under its number ("UNIT 3A" over "696 SF") and no type at all.
          const area = areaNear(lines, label.box, labelBoxes, bareMetres);
          if (area) {
            ownArea = { value: area.figure.value, printed: area.line.text, box: area.line.box, notes: [...(area.figure.unit === 'ft2' ? ['area_converted_from_sqft'] : []), ...(area.figure.range ? ['area_range_printed'] : [])] };
          }
          notes.push('unit_type_unknown');
        }
      }
      // "SHOP 2" says what it is: a shop, whatever else the plate tells.
      if (label.kind && !kind) {
        kind = label.kind;
        const unknown = notes.indexOf('unit_type_unknown');
        if (unknown >= 0) notes.splice(unknown, 1);
      }
      // A box number whose leading digits name a listed floor is explained by the floor itself.
      const floorFits = label.codes.some((code) => {
        const own = floorOfCode(code);
        return own !== null && levels.includes(own);
      });
      // An area beside a bare number explains it only when the word "UNIT" already does.
      if (typed || floorFits || label.explicit) explained++;
      const printed = near ? `${label.item.str} on ${near.line.text}` : label.item.str;
      const explain: Explanation[] | undefined = near ? [{ key: 'labelOnTitle', values: { label: label.item.str.trim(), title: near.line.text.trim() } }] : undefined;
      const emit = (code: string, floor: string | null, perFloor: boolean): void => {
        // A number with neither a floor nor a type nor an area is not yet a unit anyone could check.
        if (floor === null && !typed && !ownArea) {
          if (label.explicit) unplaced.set(normalizeText(label.item.str).trim(), code);
          return;
        }
        found.push({
          building: null,
          code,
          floor,
          model,
          kind,
          bedrooms,
          areaM2: ownArea?.value ?? (sheetType ? facts?.area?.value ?? null : null),
          areaPrinted: ownArea?.printed ?? (sheetType ? facts?.area?.printed ?? null : null),
          ...(ownArea ? { areaBox: ownArea.box } : {}),
          printed,
          ...(explain ? { explain } : {}),
          box: label.box,
          source: 'plate_label',
          notes: [...notes, ...(ownArea ? ownArea.notes : sheetType ? areaNotes(facts?.area ?? null) : [])],
          perFloor,
        });
      };
      if (label.codes.length === 2 && levels.length === 2) {
        emit(label.codes[0]!, levels[0]!, false);
        emit(label.codes[1]!, levels[1]!, false);
      } else if (label.codes.length === 1 && levels.length > 1 && /[A-Z]/.test(label.codes[0]!) && !floorOfCode(label.codes[0]!)) {
        // A stack code ("X01") stands on every listed level; a bare number carries its own floor or none.
        for (const floor of levels) emit(label.codes[0]!, floor, true);
      } else {
        for (const code of label.codes) emit(code, floorOfCode(code) ?? (levels.length === 1 ? levels[0]! : null), false);
      }
    }
    if (explained >= cluster.length * EXPLAINED_SHARE) out.push(...found);
  }
  if (unplaced.size) skipped.push({ reason: 'unplaced', homes: unplaced.size, printed: [...unplaced.keys()], codes: [...unplaced.values()] });
  return out;
}

/** A detail sheet's title ("RCP BLDG 1 - 2 BED", "ELEVATION - 2BR ADA KITCHEN") beside a drawing tag is no schedule. */
const NOT_A_SCHEDULE_TITLE = /\bRCP\b|CEILING|ELEVATION|SECTION|DETAIL|PLUMBING|ELECTRICAL|MECHANICAL|KITCHEN|BATH\s*TUB|BATHROOM|FINISH|SCHEDULE OF|\bREFER\b/;

function fromSchedules(lines: readonly TextLine[], page: PageData, facts: UnitSheetFacts, used: Set<TextItem>): NamedUnit[] {
  const out: NamedUnit[] = [];
  const titles = lines.filter((line) => isTitle(line) && line.size >= 10 && isUnitTypeTitle(line) && !floorsOnLine(line).length && !NOT_A_SCHEDULE_TITLE.test(line.folded));
  const lists: Array<{ title: TextLine; list: TextLine; codes: string[] }> = [];
  // A number printed again and again across the page is a tag (a door's "3680" is its size), not a unit's code.
  const printedTimes = new Map<string, number>();
  for (const line of lines) {
    const bare = line.folded.replace(/\s+/g, '');
    if (/^\d{2,4}[A-Z]?$/.test(bare)) printedTimes.set(bare, (printedTimes.get(bare) ?? 0) + 1);
  }
  for (const title of titles) {
    const [, cy] = centre(title.box);
    const h = height(title.box);
    const list = lines.find((line) => line !== title && line.box.x0 >= title.box.x1 && Math.abs(centre(line.box)[1] - cy) <= h && CODE_LIST.test(line.folded.replace(/\s+/g, '')));
    if (!list) continue;
    // A cell a unit table already read is that table's: a type column ("2BR") beside a price
    // ("845,000") is no title over a list of codes (board B9).
    const inList = (item: TextItem): boolean => item.box.x0 >= list.box.x0 - 1 && item.box.x1 <= list.box.x1 + 1 && Math.abs(centre(item.box)[1] - cy) <= h;
    if (page.text.some((item) => used.has(item) && inList(item))) continue;
    const bare = list.folded.replace(/\s+/g, '');
    // "845,000" is an amount: no unit is numbered "000".
    if (bare.split(',').some((code) => /^0+$/.test(code))) continue;
    if (!bare.includes(',') && (printedTimes.get(bare) ?? 0) > 2) continue;
    for (const item of page.text) if (inList(item)) used.add(item);
    lists.push({ title, list, codes: list.folded.replace(/\s+/g, '').split(',') });
  }
  // "20 ,205" and "4" overlapping on one row read as "20" and "2054": codes of another length than
  // the page's usual one are a garbled row, dropped and noted rather than proposed.
  const lengths = new Map<number, number>();
  for (const { codes } of lists) for (const code of codes) lengths.set(code.length, (lengths.get(code.length) ?? 0) + 1);
  const usual = [...lengths].sort((a, b) => b[1] - a[1])[0]?.[0];
  for (const { title, list, codes } of lists) {
    // The rows under the title down to the next title are its areas.
    const next = titles.filter((t) => t.box.y0 > title.box.y1).sort((a, b) => a.box.y0 - b.box.y0)[0];
    const block = lines.filter((line) => line.box.y0 >= title.box.y1 && (!next || line.box.y1 <= next.box.y0) && line.box.x0 < list.box.x1 + 60);
    const area = readUnitSheet(page.text.filter((item) => block.some((line) => item.box.y0 >= line.box.y0 - 1 && item.box.y1 <= line.box.y1 + 1 && item.box.x0 >= line.box.x0 - 1 && item.box.x1 <= line.box.x1 + 1))).area;
    const kept = codes.filter((code) => code.length === usual);
    const garbled = kept.length < codes.length;
    for (const code of kept) {
      out.push({
        building: facts.building?.value ?? null,
        code,
        floor: floorOfCode(code) ?? facts.floor?.value ?? null,
        model: title.text,
        kind: kindOfPhrase(title),
        bedrooms: bedroomsOnLine(title),
        areaM2: area?.value ?? null,
        areaPrinted: area?.printed ?? null,
        printed: `${title.text} | ${list.text}`,
        box: list.box,
        source: 'schedule',
        notes: [...areaNotes(area), ...(garbled ? ['unit_list_garbled'] : [])],
        perFloor: false,
      });
    }
  }
  return out;
}

/** "RESIDENTIAL UNIT 406 742 SF", "UNIT 405 830 SF": a unit and its area on one line, as a building program or a plate's boxes print them. */
const UNIT_LINE = /^(?:(?:RESIDENTIAL|APARTMENT|APT\.?|RES\.?)\s+)?UNIT\s*[#:.]?\s*([A-Z]{0,2}\d{1,4}[A-Z]?)\s*[:\-–]?\s+(?=\d)/;

/** Lines that each name a unit with its area: two or more make a list. */
function fromUnitLines(lines: readonly TextLine[], facts: UnitSheetFacts): NamedUnit[] {
  const out: NamedUnit[] = [];
  for (const line of lines) {
    const match = UNIT_LINE.exec(line.folded);
    if (!match || floorsOnLine(line).length) continue;
    const figure = areaFigures(line.folded.slice(match[0].length)).find((f) => f.unit !== null && f.value >= 10 && f.value <= 5000);
    if (!figure) continue;
    const code = match[1]!;
    out.push({
      building: facts.building?.value ?? null,
      code,
      floor: floorOfCode(code) ?? facts.floor?.value ?? null,
      model: null,
      kind: null,
      bedrooms: null,
      areaM2: figure.value,
      areaPrinted: line.text,
      printed: line.text,
      box: line.box,
      source: 'unit_line',
      notes: [...(figure.unit === 'ft2' ? ['area_converted_from_sqft'] : []), ...(figure.range ? ['area_range_printed'] : [])],
      perFloor: false,
    });
  }
  return out.length >= 2 ? out : [];
}

/**
 * A page that sets two or more unit sheets side by side ("Unit 07, Tower 1,
 * Levels: L02-L21" on the left, "Unit 05" on the right) names a unit per
 * panel, each with its own code, floors and area.
 */
function fromPanels(page: PageData, lines: readonly TextLine[], titles: readonly TextLine[]): NamedUnit[] {
  if (titles.length < 2) return [];
  // A plate marks more boxes "UNIT 404" than it has type titles; a sheet of panels names one unit per title.
  const marked = page.text.filter((item) => /^UNIT\s*[A-Z]{0,2}\d{1,4}[A-Z]?$/.test(normalizeText(item.str).toUpperCase())).length;
  if (marked > titles.length) return [];
  const out: NamedUnit[] = [];
  for (const title of titles) {
    const facts = panelFacts(page, titles, title);
    const code = facts.code?.value;
    if (!code) continue;
    const codeFloor = floorOfCode(code);
    const listed = facts.floors?.value ?? null;
    const floors = listed ? (codeFloor && listed.includes(codeFloor) ? [codeFloor] : listed) : null;
    const line = facts.code!;
    // A bilingual sheet names the type in both scripts: the Latin line names the model, the Arabic one is its translation.
    const latin = /[؀-ۿ]/.test(title.text)
      ? lines.find((l) => l !== title && isTitle(l) && TYPE_PHRASE.test(l.folded) && !/[؀-ۿ]/.test(l.text) && !IDENTITY_LINE.test(l.folded) && Math.abs(l.size - title.size) < title.size * 0.35 && titleFor(titles, l.box) === title)
      : null;
    const named = latin ?? title;
    // "2 BR: 1,131 sq ft" as the panel's title states the unit's own area.
    const own = areaFigures(named.folded).find((f) => f.unit !== null && f.value >= 10 && f.value <= 5000) ?? null;
    out.push({
      building: facts.building?.value ?? null,
      code,
      floor: facts.floor?.value ?? codeFloor ?? (floors?.length === 1 ? floors[0]! : null),
      model: modelOf(lines, named),
      kind: kindOfPhrase(named) ?? facts.kind?.value ?? null,
      bedrooms: bedroomsOnLine(named) ?? facts.bedrooms?.value ?? null,
      areaM2: facts.area?.value ?? own?.value ?? null,
      areaPrinted: facts.area?.printed ?? (own ? named.text : null),
      printed: line.printed,
      box: line.box,
      source: 'panel',
      notes: facts.area ? areaNotes(facts.area) : own ? [...(own.unit === 'ft2' ? ['area_converted_from_sqft'] : []), ...(own.range ? ['area_range_printed'] : [])] : [],
      perFloor: false,
      ...(floors && floors.length > 1 ? { floors } : {}),
    });
  }
  return out;
}

/** Every unit the page names, each once. */
/** `skipped` gathers the homes the page shows that could not be proposed. */
export function readNamedUnits(page: PageData, image: RenderedPage | null, facts: UnitSheetFacts, hasScale: boolean, skipped: UnproposedHomes[] = []): NamedUnit[] {
  const lines = textLines(page.text);
  const used = new Set<TextItem>();
  const titles = typeTitles(lines);
  const found = [...readUnitTables(page, used), ...fromSchedules(lines, page, facts, used), ...fromStackLists(lines, page, titles), ...fromUnitLines(lines, facts), ...fromPanels(page, lines, titles)];
  // A measured drawing prints dimensions in the same digits as unit numbers.
  found.push(...fromPlateLabels(page, lines, image, titles, used, hasScale, skipped));
  // One unit per code: the first reading stays, and a later one fills only what it left empty.
  const byKey = new Map<string, NamedUnit>();
  for (const unit of found) {
    const key = `${unit.building ?? ''}|${unit.code}|${unit.perFloor ? unit.floor ?? '' : ''}`;
    const kept = byKey.get(key);
    if (!kept) {
      byKey.set(key, unit);
      continue;
    }
    if (kept.model === null && unit.model !== null) kept.model = unit.model;
    if (kept.kind === null && unit.kind !== null) kept.kind = unit.kind;
    if (kept.bedrooms === null && unit.bedrooms !== null) kept.bedrooms = unit.bedrooms;
    if (kept.bathrooms === undefined && unit.bathrooms !== undefined) kept.bathrooms = unit.bathrooms;
    if (kept.floor === null && unit.floor !== null) kept.floor = unit.floor;
    if (kept.areaM2 === null && unit.areaM2 !== null) {
      kept.areaM2 = unit.areaM2;
      kept.areaPrinted = unit.areaPrinted;
      if (unit.areaBox) kept.areaBox = unit.areaBox;
      for (const note of unit.notes) if (!kept.notes.includes(note)) kept.notes.push(note);
    }
  }
  return [...byKey.values()];
}

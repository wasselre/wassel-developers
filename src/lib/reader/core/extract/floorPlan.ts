/**
 * Reads a floor plan sheet: which type it belongs to, which level it shows, its
 * rooms with measured areas, and the wall layout for the 3D view.
 *
 * Villa sets mark the type on a small key plan in the sheet's corner: the plots
 * this sheet applies to are tinted. The tint is an ink fact, so it is read from
 * the rendered page around each key-plan label.
 */
import type { Box, PageData, TextItem } from '../types.ts';
import type { RenderedPage } from '../pdf/render.ts';
import { normalizeText } from '../text/normalize.ts';
import { labelRegions, type Mask } from '../geometry/mask.ts';
import { findRooms, type Room } from '../geometry/rooms.ts';
import { splitPlate, STAIR_MARK } from '../geometry/units.ts';
import { countRooms, NOT_A_TYPE, type RoomCounts } from './unitLayout.ts';
import { FLOOR_OUTLINE_NOTE } from './unitSheet.ts';

/** 'upper' is a numbered floor above the second (a tower's 19th), which no villa logic applies to. */
export type FloorLevel = 'ground' | 'first' | 'second' | 'roof' | 'all' | 'unit' | 'upper';

export interface WallModel {
  /** Rectangles in metres from the plan's top-left corner: x, y, w, h, repeated. */
  rects: number[];
  widthM: number;
  depthM: number;
  /** Where the plan sits on the page, so the page image can lie under the walls. */
  pageBox: Box;
}

export interface FloorFacts {
  typeCode: string | null;
  level: FloorLevel;
  /** True when the sheet's title states the level, so its order never moves it. */
  levelPrinted?: boolean;
  /** The floor number a title states (ground is 0), when it states one. */
  floorNumber?: number;
  counts: RoomCounts;
  rooms: Room[];
  enclosedM2: number;
  /** Null when the measured rooms fail the sanity check against printed area. */
  walls: WallModel | null;
  /** On a plate that names its units: each unit's rooms, by the index of its label (moved onto the units by the reader). */
  /** How many stair marks ("UP", "DN") the sheet prints: a sheet with one may be one storey of a home. */
  stairs?: number;
  unitRooms?: Array<{ index: number; trusted: boolean; continues: boolean; areaM2: number; outsideM2: number; bedrooms: number; toilets: number; rooms: string[]; roomGeometry: Room[] }>;
}

const TYPE_LABEL = /TYPE\s*[.:\-]?\s*-?\s*([A-Z]{1,3}\d?)\b/;
const VILLA_MARK = /VILLA\s*-?\s*([A-Z]{1,2}\d?)\b/;
const TYPE_TITLE = /\b(?:TYPE|VILLA)\b\s*[.:\-]?\s*-?\s*([A-Za-z]{1,3}\d?)\b\s*(?:\(\s*([A-Za-z][A-Za-z ]*?)\s*\))?/i;

/** "TYPE - A ( Right Corner )" names type "A (Right Corner)": a mirrored or
 *  corner variant is its own set of sheets. Brochure prose ("villas on", "type of") names none. */
export function typeFromTitle(text: string): string | null {
  const match = TYPE_TITLE.exec(normalizeText(text));
  if (!match) return null;
  const code = match[1]!.toUpperCase();
  if (NOT_A_TYPE.has(code)) return null;
  return match[2] ? `${code} (${match[2].replace(/\s+/g, ' ')})` : code;
}
const LEVEL_TITLE = /\b(GROUND|FIRST|SECOND|THIRD|FOURTH|FIFTH|SIXTH|SEVENTH|EIGHTH|NINTH|TENTH|ROOF|ANNEX|PENTHOUSE)\b[\s-]*(FLOOR|FL\.?|LEVEL)?\s*PLAN\b/;
/** "19th FLOOR PLAN", "LEVEL 07 PLAN", "FLOOR 3". */
const LEVEL_NUMBER_TITLE = /\b(\d{1,2})(?:ST|ND|RD|TH)\s*(?:FLOOR|FL\.?|LEVEL)\b|\b(?:FLOOR|LEVEL|LVL)\s*[(:.]?\s*L?(\d{1,2})\b(?!\s*(?:,|&|AND|-|–|TO)\s*L?\d)/;
const LEVEL_TITLE_AR = /(?:مخطط|مسقط)?\s*(?:ال)?دور\s*(الأرضي|الارضي|الأول|الاول|الثاني|الثالث|الرابع|الخامس|السادس|السابع|الثامن|التاسع|العاشر|الملحق|السطح|\d{1,2})(?![؀-ۿ\w])/;
const LEVEL_OF: Record<string, FloorLevel> = {
  GROUND: 'ground', FIRST: 'first', SECOND: 'second', ROOF: 'roof', ANNEX: 'roof', PENTHOUSE: 'roof',
  'الأرضي': 'ground', 'الارضي': 'ground', 'الأول': 'first', 'الاول': 'first', 'الثاني': 'second', 'الملحق': 'roof', 'السطح': 'roof',
};
const NUMBER_OF_WORD: Record<string, number> = {
  GROUND: 0, FIRST: 1, SECOND: 2, THIRD: 3, FOURTH: 4, FIFTH: 5, SIXTH: 6, SEVENTH: 7, EIGHTH: 8, NINTH: 9, TENTH: 10,
  'الأرضي': 0, 'الارضي': 0, 'الأول': 1, 'الاول': 1, 'الثاني': 2, 'الثالث': 3, 'الرابع': 4, 'الخامس': 5, 'السادس': 6, 'السابع': 7, 'الثامن': 8, 'التاسع': 9, 'العاشر': 10,
};

export interface SheetLevel {
  level: FloorLevel;
  /** The floor's number when the title gives one: 0 for the ground floor. */
  number?: number;
}

const levelOfNumber = (n: number): SheetLevel => ({ level: n === 0 ? 'ground' : n === 1 ? 'first' : n === 2 ? 'second' : 'upper', number: n });

/** The level a sheet's title states ("GROUND FLOOR PLAN", "مخطط الدور الأول",
 *  "19th FLOOR PLAN"). Two different titles mean the sheet holds several
 *  plans, and say nothing. */
export function sheetLevel(items: readonly TextItem[]): SheetLevel | null {
  const found = new Map<string, SheetLevel>();
  const add = (entry: SheetLevel): void => {
    found.set(entry.number === undefined ? entry.level : `n${entry.number}`, entry);
  };
  for (const item of items) {
    const text = normalizeText(item.str);
    const upper = text.toUpperCase();
    // An outline's reference note ("GROUND FLOOR EDGES") names a floor the sheet does not show.
    if (FLOOR_OUTLINE_NOTE.test(upper)) continue;
    const word = LEVEL_TITLE.exec(upper)?.[1] ?? LEVEL_TITLE_AR.exec(text)?.[1];
    if (word) {
      if (/^\d+$/.test(word)) add(levelOfNumber(Number(word)));
      else if (word in NUMBER_OF_WORD) add(levelOfNumber(NUMBER_OF_WORD[word]!));
      else if (LEVEL_OF[word]) add({ level: LEVEL_OF[word]! });
      continue;
    }
    const numbered = LEVEL_NUMBER_TITLE.exec(upper);
    if (numbered) add(levelOfNumber(Number(numbered[1] ?? numbered[2])));
  }
  return found.size === 1 ? [...found.values()][0]! : null;
}

/** Share of pixels around a box carrying the salmon key-plan tint or red. */
function tintAround(image: RenderedPage, box: Box): number {
  const pad = (box.y1 - box.y0) * 2.5;
  const x0 = Math.max(0, Math.floor((box.x0 - pad) * image.scale));
  const y0 = Math.max(0, Math.floor((box.y0 - pad) * image.scale));
  const x1 = Math.min(image.width, Math.ceil((box.x1 + pad) * image.scale));
  const y1 = Math.min(image.height, Math.ceil((box.y1 + pad) * image.scale));
  let tinted = 0;
  let total = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * image.width + x) * 4;
      const r = image.rgba[i]!;
      const g = image.rgba[i + 1]!;
      const b = image.rgba[i + 2]!;
      total++;
      if (r > 190 && r - g > 35 && r - b > 35) tinted++;
    }
  }
  return total ? tinted / total : 0;
}

/** The type a sheet applies to: a printed "VILLA-H", or the tinted key-plan labels. */
export function sheetType(items: readonly TextItem[], image: RenderedPage | null): string | null {
  for (const item of items) {
    const mark = VILLA_MARK.exec(normalizeText(item.str).toUpperCase());
    if (mark) return mark[1]!;
  }
  // A sheet titled with one type, as CAD exports are, is that type's sheet.
  const titles = items.map((item) => typeFromTitle(item.str)).filter((code): code is string => !!code);
  if (new Set(titles).size === 1 && titles.length <= 2) return titles[0]!;
  if (!image) return null;
  const labels: Array<{ code: string; tint: number }> = [];
  for (const item of items) {
    const match = TYPE_LABEL.exec(normalizeText(item.str).toUpperCase());
    if (match) labels.push({ code: match[1]!, tint: tintAround(image, item.box) });
  }
  if (labels.length < 3) return null;
  const top = Math.max(...labels.map((l) => l.tint));
  if (top < 0.03) return null;
  const hits = labels.filter((l) => l.tint > top * 0.6);
  // A whole key plan tinted the same says nothing about this sheet.
  if (hits.length > labels.length * 0.8) return null;
  const tally = new Map<string, number>();
  for (const hit of hits) tally.set(hit.code, (tally.get(hit.code) ?? 0) + 1);
  return [...tally].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

/** A sheet with this many bedrooms, or this many toilets, shows several homes: a whole floor, or a set's every level. */
const PLATE_BEDROOMS = 6;
const PLATE_TOILETS = 10;
const isPlate = (counts: RoomCounts): boolean => counts.bedrooms >= PLATE_BEDROOMS || counts.toilets >= PLATE_TOILETS;

/** A sheet with several plans repeats its labels; one level has each once.
 *  Single sheets start as 'first' and take their real level from their order. */
function levelOf(counts: RoomCounts): FloorLevel {
  return isPlate(counts) ? 'all' : 'first';
}

/** Sets print a type's levels in order: ground, first, roof. */
export function assignLevels(sheets: ReadonlyArray<{ floor: FloorFacts }>): void {
  const seen = new Map<string, number>();
  const order: FloorLevel[] = ['ground', 'first', 'roof'];
  for (const { floor } of sheets) {
    if (floor.level === 'all' || floor.level === 'unit' || floor.level === 'upper' || floor.levelPrinted) continue;
    const key = floor.typeCode ?? '';
    const index = seen.get(key) ?? 0;
    seen.set(key, index + 1);
    floor.level = order[Math.min(index, order.length - 1)]!;
  }
}

/** Packs solid walls into rectangles for the 3D view. The plan's extent comes
 *  from its rooms, or from the largest run of walls: a corner key plan is drawn
 *  on the same layers and must stay out. */
export function wallRectangles(walls: Mask, rooms: readonly Room[], metersPerPoint: number): WallModel | null {
  const { labels, count } = labelRegions(walls.width, walls.height, (i) => walls.data[i] === 1);
  if (!count) return null;
  const sizes = new Int32Array(count + 1);
  for (let i = 0; i < labels.length; i++) sizes[labels[i]!]!++;
  const metersPerPixel = metersPerPoint / walls.scale;
  // Specks left from fixtures are not walls.
  const minPixels = 0.03 / (metersPerPixel * metersPerPixel);
  let extent: Box;
  if (rooms.length) {
    extent = {
      x0: Math.min(...rooms.map((r) => r.box.x0)) * walls.scale,
      y0: Math.min(...rooms.map((r) => r.box.y0)) * walls.scale,
      x1: Math.max(...rooms.map((r) => r.box.x1)) * walls.scale,
      y1: Math.max(...rooms.map((r) => r.box.y1)) * walls.scale,
    };
  } else {
    let biggest = 1;
    for (let r = 2; r <= count; r++) if (sizes[r]! > sizes[biggest]!) biggest = r;
    extent = { x0: walls.width, y0: walls.height, x1: 0, y1: 0 };
    for (let y = 0; y < walls.height; y++) {
      for (let x = 0; x < walls.width; x++) {
        if (labels[y * walls.width + x] !== biggest) continue;
        if (x < extent.x0) extent.x0 = x;
        if (x > extent.x1) extent.x1 = x;
        if (y < extent.y0) extent.y0 = y;
        if (y > extent.y1) extent.y1 = y;
      }
    }
  }
  const pad = Math.ceil(0.4 / metersPerPixel);
  const x0 = Math.max(0, Math.floor(extent.x0) - pad);
  const y0 = Math.max(0, Math.floor(extent.y0) - pad);
  const x1 = Math.min(walls.width, Math.ceil(extent.x1) + pad);
  const y1 = Math.min(walls.height, Math.ceil(extent.y1) + pad);
  const keep = (x: number, y: number): boolean => {
    const i = y * walls.width + x;
    return walls.data[i] === 1 && sizes[labels[i]!]! >= minPixels;
  };

  // Run-length rows, merged downwards while the run stays the same.
  const rects: number[] = [];
  const open = new Map<string, { x: number; y: number; w: number; h: number }>();
  for (let y = y0; y <= y1; y++) {
    const runs = new Set<string>();
    if (y < y1) {
      let x = x0;
      while (x < x1) {
        if (!keep(x, y)) { x++; continue; }
        const start = x;
        while (x < x1 && keep(x, y)) x++;
        const key = `${start}:${x - start}`;
        runs.add(key);
        const hit = open.get(key);
        if (hit) hit.h++;
        else open.set(key, { x: start, y, w: x - start, h: 1 });
      }
    }
    for (const [key, r] of open) {
      if (runs.has(key)) continue;
      rects.push(
        Number(((r.x - x0) * metersPerPixel).toFixed(3)),
        Number(((r.y - y0) * metersPerPixel).toFixed(3)),
        Number((r.w * metersPerPixel).toFixed(3)),
        Number((r.h * metersPerPixel).toFixed(3)),
      );
      open.delete(key);
    }
  }
  return {
    rects,
    widthM: (x1 - x0) * metersPerPixel,
    depthM: (y1 - y0) * metersPerPixel,
    pageBox: { x0: x0 / walls.scale, y0: y0 / walls.scale, x1: x1 / walls.scale, y1: y1 / walls.scale },
  };
}

export interface FloorPlanOptions {
  /** The area a "layout per unit" sheet states for its type: such a sheet shows one unit, not a level. */
  layoutArea?: number | null;
  /** Any area the sheet prints for what it shows. Measured rooms that disagree
   *  badly with it are dropped: copies without layers can leak outdoors, and a
   *  wrong number is worse than none. */
  printedArea?: number | null;
  /** A type named beside the sheet rather than on it (a CAD row's title), used when the sheet names none. */
  typeHint?: string | null;
  /** Ground drawn at another scale (an enlarged detail beside the plan), which holds no room of this plan. */
  exclude?: readonly Box[];
  /** The ground the measured drawing covers, when its dimensions say so. */
  within?: Box;
  /** The units a plate names, by their labels: its rooms are split between them. */
  unitLabels?: ReadonlyArray<{ box: Box }>;
}

export function readFloorPlan(
  page: PageData,
  metersPerPoint: number | null,
  image: RenderedPage | null,
  options: FloorPlanOptions = {},
): FloorFacts {
  const { layoutArea = null, typeHint = null } = options;
  const printedArea = options.printedArea ?? layoutArea;
  const counts = countRooms(page);
  const titled = layoutArea ? null : sheetLevel(page.text);
  const facts: FloorFacts = {
    typeCode: sheetType(page.text, image) ?? typeHint,
    // A sheet with a building's worth of bedrooms is a whole floor's plate, whatever its title says.
    level: layoutArea ? 'unit' : isPlate(counts) ? 'all' : titled?.level ?? levelOf(counts),
    levelPrinted: titled !== null,
    ...(titled?.number !== undefined ? { floorNumber: titled.number } : {}),
    counts,
    rooms: [],
    enclosedM2: 0,
    walls: null,
  };
  const stairMarks = page.text.filter((item) => STAIR_MARK.test(normalizeText(item.str).trim().toUpperCase())).map((item) => item.box);
  if (stairMarks.length) facts.stairs = stairMarks.length;
  // A sheet of several homes is measured only when it names them, to split its rooms between them.
  const plate = (options.unitLabels?.length ?? 0) > 1;
  if (!metersPerPoint || (facts.level === 'all' && !plate)) return facts;
  const found = findRooms(page, metersPerPoint, { exclude: options.exclude ?? [], ...(options.within ? { within: options.within } : {}) });
  if (!found) return facts;
  // A plate's rooms are many homes': no one home's printed area checks them.
  const plausible = plate || (printedArea ? Math.abs(found.enclosedM2 - printedArea) / printedArea < 0.35 : true);
  if (plausible) {
    facts.rooms = found.rooms;
    facts.enclosedM2 = found.enclosedM2;
  }
  // Walls stand on their own: a room sum that fails the check does not move them.
  facts.walls = wallRectangles(found.walls, facts.rooms, metersPerPoint);
  if (plate) {
    facts.unitRooms = splitPlate(found, options.unitLabels!, metersPerPoint, stairMarks).units.map((unit) => ({
      index: unit.index,
      trusted: unit.trusted,
      continues: unit.continues,
      areaM2: unit.areaM2,
      outsideM2: unit.outsideM2,
      bedrooms: unit.bedrooms,
      toilets: unit.toilets,
      rooms: unit.rooms.map((room) => room.label ?? '?'),
      roomGeometry: unit.rooms,
    }));
  }
  return facts;
}

/**
 * Finds the spaces of a floor plan: walls are burned into a grid, the free space
 * is split wherever it narrows below a door's width, an open space holding
 * several labels is shared out between them, and each piece takes the label
 * printed inside it. The areas are measured, not read.
 */
import type { Box, PageData, TextItem, VectorData } from '../types.ts';
import { readLabel } from '../text/normalize.ts';
import { closeMask, distanceTransform, drawLine, drawSegments, emptyMask, growSeeds, labelRegions, openMask, type Mask } from './mask.ts';
import { ink } from './ink.ts';

export interface Room {
  id: number;
  label: string | null;
  areaM2: number;
  widthM: number;
  depthM: number;
  box: Box;
}

export interface FloorRooms {
  rooms: Room[];
  /** Interior area enclosed by the walls, in square metres: yards and car
   *  ports inside a boundary wall are listed as rooms but left out of it. */
  enclosedM2: number;
  /** Walls as the grid they were read from, for the 3D view. */
  walls: Mask;
  /** Walls with windows and door openings closed: what bounds the spaces. */
  bounds: Mask;
  /** Door lines alone, when the drawing names a door layer; null when doors and windows share a pen. */
  doors: Mask | null;
  /** The space each grid cell belongs to (a room id, or 0), for checking. */
  regions: Int32Array;
}

/** Pixels per PDF point. About 2 cm a pixel at the scales seen so far. */
const GRID_SCALE = 2;
/** Half a door's width: spaces joined by less than twice this are separate. */
const DOOR_RADIUS_M = 0.5;
const MIN_ROOM_M2 = 0.8;

export const ROOM_WORDS: ReadonlySet<string> = new Set([
  'BEDROOM', 'MASTER', 'W.C', 'WC', 'WA', 'WASH', 'BATH', 'BATHROOM', 'TOI', 'TOILET', 'P.R', 'POWDER',
  'KITCHEN', 'LIVING', 'HALL', 'DINING', 'MAJLIS', 'MAIDS', 'MAID',
  'DRIVER', 'BALCONY', 'LAUNDRY', 'LAUN', 'DRESS', 'ROOF', 'TERRACE', 'STORAGE', 'STORE', 'LIFT', 'AIRWELL', 'OPEN',
  'ROOM', 'FLOOR', 'CAR', 'PARKING', 'IRONING', 'GARDEN', 'OUTDOOR', 'SEATING', 'PRIVATE', 'ENTRANCE',
  // American plans: "BED 1", "W.I.C", "DEN", "CL" for a closet, "MECH", "FOYER".
  'BED', 'DEN', 'W.I.C', 'WIC', 'CLOSET', 'CLO', 'CL', 'ENTRY', 'FOYER', 'VESTIBULE', 'CORRIDOR', 'CORR', 'MECH', 'MECHANICAL',
  'UTILITY', 'UTIL', 'PANTRY', 'OFFICE', 'STUDY', 'FAMILY', 'GREAT', 'NOOK', 'PORCH', 'PATIO', 'DECK', 'GARAGE', 'LOBBY',
  'STAIR', 'STAIRS', 'ELEV', 'ELEVATOR', 'BALC', 'SLEEPING', 'TRASH', 'BIKE', 'MAIL', 'ELEC', 'ELECTRICAL', 'JANITOR',
]);

/** Arabic room labels, by their head word ("حمام غرفة النوم" is the bedroom's bathroom: a
 *  bathroom). A generic "غرفة" takes its kind from the word after it ("غرفة النوم"). */
export const ARABIC_ROOM_WORDS: Readonly<Record<string, string>> = {
  'نوم': 'BEDROOM', 'النوم': 'BEDROOM', 'حمام': 'BATH', 'دوره مياه': 'W.C', 'مطبخ': 'KITCHEN', 'صاله': 'LIVING', 'صالون': 'LIVING',
  'معيشه': 'LIVING', 'جلوس': 'LIVING', 'مجلس': 'MAJLIS', 'طعام': 'DINING', 'سفره': 'DINING', 'مدخل': 'ENTRANCE', 'موزع': 'HALL', 'ممر': 'HALL',
  'تراس': 'TERRACE', 'مغسله': 'WASH', 'سلم': 'STAIR', 'درج': 'STAIR', 'مستودع': 'STORE', 'مخزن': 'STORE', 'غسيل': 'LAUNDRY', 'خادمه': 'MAID',
  'سائق': 'DRIVER', 'سطح': 'ROOF', 'جلسه': 'SEATING', 'ملابس': 'DRESS', 'بلكونه': 'BALCONY', 'شرفه': 'BALCONY', 'حديقه': 'GARDEN',
  'مواقف': 'PARKING', 'موقف': 'PARKING', 'مكتب': 'OFFICE', 'فناء': 'OUTDOOR',
};
const ARABIC_ROOM = /[؀-ۿ]/;
/** Folds the letter forms Arabic labels vary in, and drops the article. */
const arabicKey = (word: string): string =>
  word.replace(/[إأآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/[ًٌٍَُِّْ]/g, '').replace(/^ال/, '');

/** The room an Arabic label names: its head word, or the word after a generic "غرفة". */
export function arabicRoom(label: string): string | null {
  const words = label.split(/\s+/).map(arabicKey).filter((w) => w && !/^\d+$/.test(w));
  if (!words.length) return null;
  const head = /^غرف[هت]?$/.test(words[0]!) && words[1] ? words[1] : words[0]!;
  return ARABIC_ROOM_WORDS[head] ?? null;
}

/** Labels that each prove one toilet. A powder room ("P.R") sits beside a
 *  "TOI." as one guest washroom, so it is a room but not a second toilet. */
export const TOILET_WORDS: ReadonlySet<string> = new Set(['W.C', 'WC', 'BATH', 'BATHROOM', 'TOI', 'TOILET']);

/** Wall faces, plaster faces, columns and partition materials (American sets name
 *  the gypsum-board partitions and the masonry): CAD draws a wall's two faces on
 *  different layers, and a face left out leaves a wall one line thin. */
const WALL_LAYER = /(^|[$\-_ @])(WALLS?|COLS?|COLUMNS?|PLASTER|GYPSUM|GYP|PARTITIONS?|PARTN|CMU|MASONRY|BRICK)($|[$\-_ ])|WALL[- ]?(HAT|PATT)/i;
/** A space labelled "OPEN" and nothing else ("OPEN TO BELOW", "OPEN ABOVE": its other words are no
 *  rooms) is a void over a lower floor, not floor area: Block G's H roof counted three, 7.9 m². */
export const isVoidLabel = (label: string | null | undefined): boolean => !!label && label.split(' ').every((word) => word === 'OPEN');

/** Spaces a boundary wall encloses that are not floor area: a yard, a car port, a deck. */
const OUTDOOR_WORDS: ReadonlySet<string> = new Set(['OUTDOOR', 'GARDEN', 'PARKING', 'CAR', 'PATIO', 'DECK', 'PORCH', 'GARAGE']);
/** Windows and glazing: they bound a room without being walls. */
const GLASS_LAYER = /GLASS|GLAZ|WIND/i;
/** Door symbols: the leaf and its swing seal the opening on the room's side, so
 *  a wide door no longer joins a room to the corridor or the outdoors. */
const DOOR_LAYER = /DOOR/i;
/** Compressed copies have no layer names left, only the colours they were
 *  plotted in. Furniture shares the wall colour; thickness tells them apart. */
const WALL_COLORS = new Set([ink(0x636466), ink(0xbababa), ink(0xcccccc)]);
const GLASS_COLOR = ink(0xaab6da);
/** Wall hatching is closed into solid bands across gaps of up to twice this. */
const HATCH_GAP_M = 0.07;
/** The thickest wall drawn as two bare faces (a CAD file) that is closed solid. */
const HOLLOW_WALL_M = 0.35;
/** Half the thinnest wall kept: lone furniture lines are thinner and vanish. */
const THIN_LINE_M = 0.035;
/** How far from the nearest labelled room an unlabelled space may lie and still be one. */
const STRAY_ROOM_M = 2;
/** The share of a room that must lie on the measured ground. */
const INSIDE_SHARE = 0.7;

/**
 * The pens of an export that names no layers and plots no wall colour (Revit, an
 * AutoCAD plot style): walls are cut with the heavy pens and furniture, hatching
 * and dimensions with the fine ones. `wall` is the lightest pen still taken for a
 * wall face, `bound` the lightest that still bounds a room (doors and glazing).
 * Null when the page draws nothing heavier than its ordinary line.
 */
export function penWeights(vector: VectorData): { wall: number; bound: number } | null {
  const lengthBy = new Map<number, number>();
  let total = 0;
  for (let i = 0; i < vector.count; i++) {
    const w = vector.width[i]!;
    if (!(w > 0)) continue;
    const length = Math.hypot(vector.xy[i * 4 + 2]! - vector.xy[i * 4]!, vector.xy[i * 4 + 3]! - vector.xy[i * 4 + 1]!);
    const key = Math.round(w * 20) / 20;
    lengthBy.set(key, (lengthBy.get(key) ?? 0) + length);
    total += length;
  }
  if (!total) return null;
  const dominant = [...lengthBy].sort((a, b) => b[1] - a[1])[0]![0];
  // The heaviest pen that draws a real share of the page anchors the wall pens.
  const heavy = [...lengthBy].filter(([w, length]) => length >= total * 0.02 && w >= Math.max(0.6, dominant * 2)).map(([w]) => w);
  if (!heavy.length) return null;
  const top = Math.max(...heavy);
  return { wall: top * 0.6, bound: Math.max(dominant * 1.5, 0.3) };
}

/** A fill that is not a mask: white (and near-white) fills hide what lies under text. */
const isInk = (color: string): boolean => {
  if (color.length !== 7) return false;
  return parseInt(color.slice(1, 3), 16) < 240 || parseInt(color.slice(3, 5), 16) < 240 || parseInt(color.slice(5, 7), 16) < 240;
};

/** Burns every stroke at or above the pen weight, and every inked fill's outline. */
function drawHeavy(mask: Mask, vector: VectorData, minWidth: number, fills: boolean, radius: number): number {
  let drawn = 0;
  for (let i = 0; i < vector.count; i++) {
    const w = vector.width[i]!;
    const take = w < 0 ? fills && isInk(vector.colors[vector.color[i]!]!) : w >= minWidth;
    if (!take) continue;
    drawLine(mask, vector.xy[i * 4]!, vector.xy[i * 4 + 1]!, vector.xy[i * 4 + 2]!, vector.xy[i * 4 + 3]!, radius);
    drawn++;
  }
  return drawn;
}

/** How a page tells its walls apart: by layer name, by plotted colour, or by pen weight. */
export function wallSource(page: PageData): 'layers' | 'colors' | 'pens' | null {
  const { vector } = page;
  if (vector.layers.some((name) => WALL_LAYER.test(name))) return 'layers';
  if (vector.colors.some((color) => WALL_COLORS.has(color))) return 'colors';
  return penWeights(vector) ? 'pens' : null;
}

/** Another floor's walls brought into a sheet by reference are plotted in red over the floor's own
 *  (Block G's and Rabwa's first floors show the ground floor's outline that way, on the same wall
 *  layer): read as walls, the strip between the two outlines became a room. */
const REFERENCE_RED = ink(0xff0000);
/** Red that is less than this share of the wall lines, while one other colour draws most of them,
 *  is that reference. A sheet whose walls are mostly red keeps them. */
const REFERENCE_SHARE = 0.25;

/** The colour a sheet's wall layers use only for another floor's outline, if any. */
function referenceColor(vector: VectorData): string | null {
  const byColor = new Map<string, number>();
  let total = 0;
  for (let i = 0; i < vector.count; i++) {
    if (!WALL_LAYER.test(vector.layers[vector.layer[i]!] ?? '')) continue;
    const length = Math.hypot(vector.xy[i * 4 + 2]! - vector.xy[i * 4]!, vector.xy[i * 4 + 3]! - vector.xy[i * 4 + 1]!);
    const color = vector.colors[vector.color[i]!] ?? '';
    byColor.set(color, (byColor.get(color) ?? 0) + length);
    total += length;
  }
  const red = byColor.get(REFERENCE_RED) ?? 0;
  const main = Math.max(0, ...[...byColor].filter(([color]) => color !== REFERENCE_RED).map(([, length]) => length));
  return red > 0 && red < total * REFERENCE_SHARE && main > total * 0.5 ? REFERENCE_RED : null;
}

/** The walls of a plan as solid bands, whether layers survive or not. */
export function solidWalls(page: PageData, metersPerPoint: number): Mask {
  const source = wallSource(page);
  const lines = emptyMask(page.width, page.height, GRID_SCALE);
  const reference = source === 'layers' ? referenceColor(page.vector) : null;
  if (source === 'layers') drawSegments(lines, page.vector, (layer, color) => WALL_LAYER.test(layer) && color !== reference, 0);
  else if (source === 'colors') drawSegments(lines, page.vector, (_layer, color) => WALL_COLORS.has(color), 0);
  else if (source === 'pens') drawHeavy(lines, page.vector, penWeights(page.vector)!.wall, true, 0);
  const metersPerPixel = metersPerPoint / GRID_SCALE;
  // On wall layers every line is wall, hatched or drawn as two bare faces, so
  // closing across a wall's thickness makes either one solid band; so are the
  // heavy pens and the poché outlines. On a coloured copy only hatching is
  // closed: furniture shares the colour.
  const gap = source === 'colors' ? HATCH_GAP_M : HOLLOW_WALL_M / 2;
  return openMask(closeMask(lines, gap / metersPerPixel), THIN_LINE_M / metersPerPixel);
}

/** A room label is a few words on its own ("TOI.", "MASTER BEDROOM", a bilingual pair); a sentence that mentions a kitchen is prose. */
const LABEL_WORDS = 8;
const LABEL_CHARS = 56;
const isLabel = (text: string): boolean => {
  const words = text.split(/\s+/).length;
  return text.length <= LABEL_CHARS && words <= LABEL_WORDS && !(words >= 4 && /[.。]$/.test(text));
};

/** Words a room label may carry beside its room words: a number, a joiner, "OPEN TO BELOW", "WALK-IN". */
const CONNECTOR = /^(?:[-–/&+.]|TO|AND|OR|W\/|OF|BELOW|ABOVE|NO\.?|#?\d+[A-Z]?|\d+[-–]\w+|WALK[-–]?IN|AREA|RM\.?|ROOM)$/i;

/** "1 BEDROOM", "3 BEDROOM + STUDY": a legend or a title counting rooms, not a room's label. */
const COUNT_PHRASE = /^\d+(?:\.\d)?\s*-?\s*(?:BED|BATH|BR\b|B\/R)/i;

/** Reads the words of a plan as room labels, in reading order within each space. */
export function roomLabels(items: readonly TextItem[]): Array<{ word: string; item: TextItem }> {
  const out: Array<{ word: string; item: TextItem }> = [];
  for (const item of items) {
    if (item.source !== 'page' || !isLabel(item.str.trim()) || COUNT_PHRASE.test(item.str.trim())) continue;
    if (ARABIC_ROOM.test(item.str)) {
      // An Arabic label is one room, named by its head word; a room-size table prints the figures beside it.
      const word = arabicRoom(item.str.replace(/[\d.,=x×\-]+/g, ' ').trim());
      if (word) out.push({ word, item });
      continue;
    }
    // "KITCHEN/DINING" names two rooms sharing one space. A keynote that mentions a room
    // ("TOILET PAPER DISPENSER", "BATH TOWEL HOLDER") has words a label never has.
    const parts = item.str.split(/[\s/]+/).filter(Boolean);
    const words = parts.map((part) => readLabel(part, ROOM_WORDS));
    const strangers = parts.filter((part, i) => !words[i] && !CONNECTOR.test(part)).length;
    if (strangers >= 2) continue;
    for (const word of words) if (word) out.push({ word, item });
  }
  return out;
}

export interface LabelGroup {
  words: string[];
  /** Centre in page points. */
  cx: number;
  cy: number;
  /** The scripts its labels are written in: a bilingual plan names each room twice, once in each. */
  scripts: ReadonlySet<'ar' | 'latin'>;
}

/** Words that say which room a label names, folded so twins match: "BED ROOM" and "غرفة نوم" both name a bedroom. */
const TWIN_KIND: Readonly<Record<string, string>> = {
  BED: 'BEDROOM', BEDROOM: 'BEDROOM', MASTER: 'BEDROOM', BATH: 'BATH', BATHROOM: 'BATH', TOILET: 'BATH', TOI: 'BATH', 'W.C': 'BATH', WC: 'BATH',
  KITCHEN: 'KITCHEN', LIVING: 'LIVING', DINING: 'DINING', MAJLIS: 'MAJLIS', HALL: 'HALL', STORE: 'STORE', STORAGE: 'STORE', LAUNDRY: 'LAUNDRY', LAUN: 'LAUNDRY',
  MAID: 'MAID', MAIDS: 'MAID', DRIVER: 'DRIVER', DRESS: 'DRESS', BALCONY: 'BALCONY', TERRACE: 'TERRACE', STAIR: 'STAIR', STAIRS: 'STAIR', ENTRANCE: 'ENTRANCE',
  WASH: 'WASH', OFFICE: 'OFFICE', LIFT: 'LIFT', ROOF: 'ROOF', GARDEN: 'GARDEN', PARKING: 'PARKING',
};

/** The rooms a label group names, folded: what twins share. */
export function twinKinds(group: Pick<LabelGroup, 'words'>): Set<string> {
  return new Set(group.words.map((word) => TWIN_KIND[word]).filter((kind): kind is string => !!kind));
}

/** Two label groups name the same room in two scripts ("Bed Room" and "غرفة نوم"). Two labels of
 *  one kind in one script ("BEDROOM" twice in a space a missing wall line joined) are two rooms. */
export const areTwins = (a: Pick<LabelGroup, 'words' | 'scripts'>, b: Pick<LabelGroup, 'words' | 'scripts'>): boolean => {
  if ([...a.scripts].some((script) => b.scripts.has(script))) return false;
  const kinds = twinKinds(a);
  return [...twinKinds(b)].some((kind) => kinds.has(kind));
};

/** The lines of one label ("OPEN" over "KITCHEN") make one group; labels that
 *  stand apart stay apart, so each names its own space. */
export function groupLabels(items: readonly TextItem[]): LabelGroup[] {
  const labels = roomLabels(items);
  const parent = labels.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
  const centre = (box: Box): [number, number] => [(box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2];
  // A label turned a quarter is a line running down the sheet: its height is its text's size, and
  // its lines stand side by side. Measured by its length, two bedrooms stacked a few metres apart
  // read as one label's two lines.
  const turned = (item: TextItem): boolean => {
    const angle = ((((item.angle ?? 0) % 180) + 180) % 180);
    return Math.abs(angle - 90) < 20;
  };
  const textHeight = (item: TextItem): number => (turned(item) ? item.box.x1 - item.box.x0 : item.box.y1 - item.box.y0);
  for (let i = 0; i < labels.length; i++) {
    for (let j = i + 1; j < labels.length; j++) {
      const ia = labels[i]!.item;
      const ib = labels[j]!.item;
      const vertical = turned(ia);
      // An upright label and a turned one are two labels.
      if (vertical !== turned(ib)) continue;
      const a = ia.box;
      const b = ib.box;
      const height = Math.max(textHeight(ia), textHeight(ib));
      const [ax, ay] = centre(a);
      const [bx, by] = centre(b);
      const across = vertical ? Math.abs(ax - bx) : Math.abs(ay - by);
      const along = vertical ? Math.abs(ay - by) : Math.abs(ax - bx);
      const lengths = vertical ? a.y1 - a.y0 + b.y1 - b.y0 : a.x1 - a.x0 + b.x1 - b.x0;
      if (across < height * 1.7 && along < lengths / 2 + 4) parent[find(i)] = find(j);
    }
  }
  const members = new Map<number, number[]>();
  labels.forEach((_, i) => {
    const root = find(i);
    members.set(root, [...(members.get(root) ?? []), i]);
  });
  const groups: LabelGroup[] = [];
  for (const list of members.values()) {
    // The sheet's own text order reads "MASTER BEDROOM", whichever way it is turned.
    list.sort((i, j) => i - j);
    const words: string[] = [];
    for (const i of list) if (!words.includes(labels[i]!.word)) words.push(labels[i]!.word);
    const xs = list.map((i) => centre(labels[i]!.item.box)[0]);
    const ys = list.map((i) => centre(labels[i]!.item.box)[1]);
    const scripts = new Set<'ar' | 'latin'>(list.map((i) => (ARABIC_ROOM.test(labels[i]!.item.str) ? 'ar' : 'latin')));
    groups.push({ words, cx: xs.reduce((s, v) => s + v, 0) / xs.length, cy: ys.reduce((s, v) => s + v, 0) / ys.length, scripts });
  }
  return groups;
}

export interface RoomBounds {
  /** Ground drawn at another scale (an enlarged detail beside the plan): no room may lie on it. */
  exclude?: readonly Box[];
  /** The ground the measured drawing covers. On an export whose walls are told by pen
   *  weight, the sheet's own rules enclose its notes and title block too, so a room
   *  there is a box of keynotes: only rooms within this ground count. */
  within?: Box;
}

export function findRooms(page: PageData, metersPerPoint: number, bounds: RoomBounds = {}): FloorRooms | null {
  const solid = solidWalls(page, metersPerPoint);
  if (!solid.data.includes(1)) return null;
  // Windows and doors close a room but are not walls: they bound the spaces, then step aside.
  const walls: Mask = { ...solid, data: solid.data.slice() };
  const source = wallSource(page);
  let doors: Mask | null = null;
  if (source === 'layers') {
    drawSegments(walls, page.vector, (layer) => GLASS_LAYER.test(layer) || DOOR_LAYER.test(layer), 1);
    doors = { ...solid, data: new Uint8Array(solid.data.length) };
    if (!drawSegments(doors, page.vector, (layer) => DOOR_LAYER.test(layer), 1)) doors = null;
  }
  else if (source === 'colors') drawSegments(walls, page.vector, (_layer, color) => color === GLASS_COLOR, 1);
  else if (source === 'pens') drawHeavy(walls, page.vector, penWeights(page.vector)!.bound, false, 1);
  const metersPerPixel = metersPerPoint / GRID_SCALE;
  const depth = distanceTransform(walls);
  const free = new Uint8Array(walls.data.length);
  for (let i = 0; i < free.length; i++) free[i] = walls.data[i] ? 0 : 1;
  const minDepth = DOOR_RADIUS_M / metersPerPixel;
  const { labels: seeds, count } = labelRegions(walls.width, walls.height, (i) => depth[i]! > minDepth);
  const regions = growSeeds(seeds, depth, free, walls.width);
  const width = walls.width;

  // Which space each label group sits in. A label printed on a wall line belongs
  // to the space around it.
  const regionAt = (cx: number, cy: number): number => {
    const px = Math.floor(cx * GRID_SCALE);
    const py = Math.floor(cy * GRID_SCALE);
    let region = regions[py * width + px] ?? 0;
    for (let r = 2; !region && r < 24; r += 2) {
      region = regions[(py + r) * width + px] || regions[(py - r) * width + px]
        || regions[py * width + px + r] || regions[py * width + px - r] || 0;
    }
    return region;
  };
  const groupsByRegion = new Map<number, Array<LabelGroup & { id: number }>>();
  let nextId = count + 1;
  for (const group of groupLabels(page.text)) {
    const region = regionAt(group.cx, group.cy);
    if (!region) continue;
    const list = groupsByRegion.get(region) ?? [];
    // A bilingual plan names a room twice, in each script: the twin joins the label already there.
    const twin = list.find((other) => areTwins(other, group));
    if (twin) {
      for (const word of group.words) if (!twin.words.includes(word)) twin.words.push(word);
      twin.scripts = new Set([...twin.scripts, ...group.scripts]);
      continue;
    }
    list.push({ ...group, id: list.length ? nextId++ : region });
    groupsByRegion.set(region, list);
  }
  // An open space with several labels is shared out by the nearest label.
  for (let i = 0; i < regions.length; i++) {
    const list = groupsByRegion.get(regions[i]!);
    if (!list || list.length < 2) continue;
    const x = (i % width) / GRID_SCALE;
    const y = Math.floor(i / width) / GRID_SCALE;
    let best = list[0]!;
    let bestDistance = Infinity;
    for (const group of list) {
      const distance = (group.cx - x) ** 2 + (group.cy - y) ** 2;
      if (distance < bestDistance) {
        best = group;
        bestDistance = distance;
      }
    }
    regions[i] = best.id;
  }
  const labelOf = new Map<number, string>();
  for (const list of groupsByRegion.values()) for (const group of list) labelOf.set(group.id, group.words.join(' '));

  const total = nextId;
  const pixels = new Float64Array(total);
  const minX = new Int32Array(total).fill(width);
  const minY = new Int32Array(total).fill(walls.height);
  const maxX = new Int32Array(total).fill(-1);
  const maxY = new Int32Array(total).fill(-1);
  const touchesEdge = new Uint8Array(total);
  for (let y = 0; y < walls.height; y++) {
    for (let x = 0; x < width; x++) {
      const r = regions[y * width + x]!;
      if (!r) continue;
      pixels[r]!++;
      if (x < minX[r]!) minX[r] = x;
      if (x > maxX[r]!) maxX[r] = x;
      if (y < minY[r]!) minY[r] = y;
      if (y > maxY[r]!) maxY[r] = y;
      if (x === 0 || y === 0 || x === width - 1 || y === walls.height - 1) touchesEdge[r] = 1;
    }
  }

  const areaOf = (r: number): number => pixels[r]! * metersPerPixel * metersPerPixel;
  const rooms: Room[] = [];
  for (let r = 1; r < total; r++) {
    if (!pixels[r]) continue;
    // A frame around the sheet can keep the outdoors from touching the edge.
    const spansSheet = maxX[r]! - minX[r]! > width * 0.8 || maxY[r]! - minY[r]! > walls.height * 0.8;
    if (touchesEdge[r] || spansSheet || areaOf(r) < MIN_ROOM_M2) continue;
    rooms.push({
      id: r,
      label: labelOf.get(r) ?? null,
      areaM2: areaOf(r),
      widthM: (maxX[r]! - minX[r]!) * metersPerPixel,
      depthM: (maxY[r]! - minY[r]!) * metersPerPixel,
      box: { x0: minX[r]! / GRID_SCALE, y0: minY[r]! / GRID_SCALE, x1: maxX[r]! / GRID_SCALE, y1: maxY[r]! / GRID_SCALE },
    });
  }
  rooms.sort((a, b) => b.areaM2 - a.areaM2);
  const overlaps = (a: Box, b: Box): boolean => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
  const exclude = bounds.exclude ?? [];
  const within = source === 'pens' ? bounds.within : undefined;
  // Most of a room must lie on the measured ground: one that straddles its edge is the
  // leftover between the plan's last wall and the notes beside it.
  const inside = (room: Room): boolean => {
    if (!within) return true;
    const w = Math.max(0, Math.min(room.box.x1, within.x1) - Math.max(room.box.x0, within.x0));
    const h = Math.max(0, Math.min(room.box.y1, within.y1) - Math.max(room.box.y0, within.y0));
    return w * h >= INSIDE_SHARE * (room.box.x1 - room.box.x0) * (room.box.y1 - room.box.y0);
  };
  const onPage = rooms.filter((room) => inside(room) && !exclude.some((ground) => overlaps(room.box, ground)));
  // A box the sheet's own frame encloses (a title block, a revision table) is no
  // room: an unlabelled space counts only within a few metres of a labelled one.
  const labelled = onPage.filter((room) => room.label);
  const reach = STRAY_ROOM_M / metersPerPoint;
  const near = (a: Box, b: Box): boolean => a.x0 - reach <= b.x1 && b.x0 - reach <= a.x1 && a.y0 - reach <= b.y1 && b.y0 - reach <= a.y1;
  const kept = labelled.length ? onPage.filter((room) => room.label || labelled.some((other) => near(room.box, other.box))) : onPage;
  const indoors = kept.filter((room) => !room.label?.split(' ').some((word) => OUTDOOR_WORDS.has(word)) && !isVoidLabel(room.label));
  return { rooms: kept, enclosedM2: indoors.reduce((sum, room) => sum + room.areaM2, 0), walls: solid, bounds: walls, doors, regions };
}

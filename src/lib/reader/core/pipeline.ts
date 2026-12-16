/** Reads one PDF or DWG, page by page, into plain facts. Nothing here writes
 *  anywhere: the server decides what becomes a proposal, and a person confirms it. */
import { extractPage, documentInfo, layerNames, openPdf } from './pdf/open.ts';
import { redShare, renderPage, type RenderedPage } from './pdf/render.ts';
import { classifyPage, inventoryOf } from './classify.ts';
import { detectScale, type PageScale } from './geometry/scale.ts';
import { findPlots, type Plot } from './geometry/plots.ts';
import { readUnitLayout, type AvailabilityRow, type UnitLayoutFacts } from './extract/unitLayout.ts';
import { FLOOR_OUTLINE_NOTE, readUnitSheet, textLines, type UnitSheetFacts } from './extract/unitSheet.ts';
import { readNamedUnits, type NamedUnit, type UnproposedHomes } from './extract/unitList.ts';
import { assignLevels, readFloorPlan, type FloorFacts } from './extract/floorPlan.ts';
import { roomLabels } from './geometry/rooms.ts';

/** One turn of the event loop that browsers do not slow in background tabs (MessageChannel), timer elsewhere. */
const yieldTurn = (): Promise<void> => new Promise((resolve) => {
  if (typeof MessageChannel === 'undefined') { setTimeout(resolve, 0); return; }
  const channel = new MessageChannel();
  channel.port1.onmessage = () => { channel.port1.close(); resolve(); };
  channel.port2.postMessage(null);
});
import type { FileInventory, PageData, PageInventory, PageKind } from './types.ts';

export interface SiteFacts {
  plots: Plot[];
  width: number;
  height: number;
}

export interface PageResult {
  pageNumber: number;
  inventory: PageInventory;
  kind: PageKind;
  scale: PageScale | null;
  layout: UnitLayoutFacts | null;
  floor: FloorFacts | null;
  /** What a plan sheet prints about the one home it shows: number, floor, kind, area. */
  unit?: UnitSheetFacts | null;
  /** The units the page names in its text: a tower's stack lists, a plate's numbered boxes, a schedule. */
  units?: NamedUnit[];
  site: SiteFacts | null;
  /** True when the rules could not tell what this page is, so AI must read it. */
  needsVision: boolean;
  /** Why the AI must read a page the rules did classify: its unit numbers sit inside a picture. */
  visionReason?: 'unknown_page' | 'plate_in_image';
  /** Rows the AI read off a price list or availability sheet. */
  visionUnits?: VisionUnit[];
  /** Rooms the AI counted on this plan, as a check on the labels. */
  visionCounts?: VisionCounts | null;
  /** Homes the page shows that could not be proposed, so a person knows they are missing. */
  unproposed?: UnproposedHomes[];
  /** Short printed labels with a number and where they sit (page points): the check on the AI's areas (core/areaCheck.ts). */
  textMarks?: TextMark[];
}

export interface TextMark { text: string; x: number; y: number }

export interface VisionCounts {
  bedrooms: number;
  bathrooms: number;
  kitchens: number;
  living_rooms: number;
  maid_rooms: number;
  balconies: number;
  notes: string;
}

export interface VisionUnit {
  building: string;
  unit: string;
  unit_model: string;
  floor: string;
  unit_kind: string;
  bedrooms: number | null;
  bathrooms: number | null;
  area_m2: number | null;
  price_sar: number | null;
  status: 'available' | 'reserved' | 'sold' | 'unknown';
  printed_row: string;
  /** Where the AI saw the row, as shares of the page (0 to 1); absent from Studio's own reads. */
  box?: { x0: number; y0: number; x1: number; y1: number } | null;
  /** True when the row's price column says it includes tax. */
  price_includes_tax?: boolean | null;
  /** Set when the price was taken from the table's price column, not given by the AI for this row
   *  (core/priceColumn.ts): 'checked' when area × the printed price per m² gives it, else 'unchecked'. */
  price_from_column?: 'checked' | 'unchecked';
  /** Set by core/areaCheck.ts: 'from_text' when the area was replaced by the one printed next to the unit's code,
   *  'not_in_text' when the page prints areas but not this one and none sits next to the code. */
  area_check?: 'from_text' | 'not_in_text';
  /** The area the AI read, kept when the printed one replaced it; the person picks between the two. */
  area_read_by_ai?: number | null;
  /** The printed label the replacing area came from ("52 sqm"). */
  area_printed?: string;
}

export interface FileResult {
  inventory: FileInventory;
  pages: PageResult[];
}

/** How much of a row must be red before it counts as struck through. */
const STRIKE_SHARE = 0.03;
/** Where a note's text sits inside its line, as shares of the line's height. */
const TEXT_BAND = [0.05, 0.65] as const;
/** Largest image edge the vision model keeps at full detail. */
const MAX_IMAGE_EDGE = 2576;

/** Page images are 2x, or less on sheets too large for the vision model. */
function pageImageScale(width: number, height: number): number {
  return Math.min(2, MAX_IMAGE_EDGE / Math.max(width, height));
}

/** A plate whose unit boxes are a picture: a floor title, a legend at most, and the numbers inside the image. */
const PLATE_TEXT_ITEMS = 20;
const PLATE_IMAGE_COVER = 0.2;
const COMMERCIAL_KIND = /^(?:Retail|Office|Shop|Showroom)$/;
/** A title that names a whole floor, whatever the floor is called ("PODIUM 3 FLOOR PLAN", "TYPICAL LEVEL"). */
const PLATE_TITLE = /\b(?:FLOOR|LEVEL|PODIUM|STOREY)\b[^.]{0,30}\bPLAN\b|\bTYPICAL\s+(?:FLOOR|LEVEL)\b|مخطط\s+(?:ال)?(?:دور|طابق)/i;
const hasPlateTitle = (page: PageData): boolean => page.text.some((item) => item.str.length <= 60 && PLATE_TITLE.test(item.str));

/**
 * A red scribble means the row is gone, and a wrong "sold" is a costly mistake.
 * Row boxes are only estimated from the note's height, and the text sits in their
 * upper part, so ink is measured on that band alone. A row must also carry most
 * of the red on its list: one scribble can graze the row above it.
 */
export function markStruckRows(rows: AvailabilityRow[], ink: RenderedPage): void {
  const shares = rows.map((row) => {
    const height = row.box.y1 - row.box.y0;
    return redShare(ink, { ...row.box, y0: row.box.y0 + height * TEXT_BAND[0], y1: row.box.y0 + height * TEXT_BAND[1] });
  });
  const most = Math.max(0, ...shares);
  rows.forEach((row, i) => {
    row.struck = shares[i]! > STRIKE_SHARE && shares[i]! >= most * 0.5;
  });
}

export interface ReadHooks {
  onPage?: (done: number, total: number) => Promise<void> | void;
  /** Gets each page's image, so a person can check values against the original. */
  onImage?: (pageNumber: number, png: Blob) => Promise<void> | void;
  /** Only these pages (1-based, inclusive) are read: for sampling a drawing set of hundreds of sheets. */
  pageRange?: [number, number];
}

/** Reads one page's facts. The page's origin decides its scale and image; what
 *  is read off it is the same for a plotted PDF and a drawing read directly. */
function readPage(page: PageData, scale: PageScale | null, ink: RenderedPage, typeHint: string | null = null): PageResult {
  const inventory = inventoryOf(page);
  const kind = classifyPage(page, inventory);
  const result: PageResult = {
    pageNumber: page.pageNumber,
    inventory,
    kind,
    scale,
    layout: null,
    floor: null,
    site: null,
    needsVision: kind === 'unknown',
  };
  // The page's own printed numbers, kept so an area the AI reads off the picture can be checked against them.
  // Only short labels: unit codes and areas ("3.2.1", "52 sqm"); no cap, so a unit's own code is never cut off (review 7).
  const marks = page.text.filter((t) => t.source === 'page' && /\d/.test(t.str) && t.str.trim().length <= 16);
  if (marks.length) result.textMarks = marks.map((t) => ({ text: t.str.trim(), x: (t.box.x0 + t.box.x1) / 2, y: (t.box.y0 + t.box.y1) / 2 }));
  if (kind === 'unit_layout') {
    result.layout = readUnitLayout(page);
    markStruckRows(result.layout?.rows ?? [], ink);
  }
  // The units a page names are read first: a measured plate's rooms are split between them.
  const named = kind !== 'cover' && kind !== 'site_plan' && page.text.length > 0;
  const sheet = named || kind === 'unit_layout' || kind === 'floor_plan' ? readUnitSheet(page.text) : null;
  // Bare dimension numbers ("3425") look like unit codes, so a page whose scale came
  // from such labels, or a DWG, reads only boxes marked with a word ("UNIT-08").
  const bareNumbers = scale !== null && (scale.source === 'file_units' || scale.labelUnit === 'mm');
  const skipped: UnproposedHomes[] = [];
  const units = named && sheet ? readNamedUnits(page, ink, sheet, bareNumbers, skipped) : [];
  if (kind === 'unit_layout' || kind === 'floor_plan') {
    result.unit = sheet!;
    result.floor = readFloorPlan(page, scale?.metersPerPoint ?? null, ink, {
      layoutArea: result.layout?.areaM2 ?? null,
      // A printed area is the developer's figure: measured rooms are checked against it.
      printedArea: result.layout?.areaM2 ?? result.unit.area?.value ?? null,
      typeHint,
      ...(scale?.foreign ? { exclude: scale.foreign } : {}),
      ...(scale?.extent ? { within: scale.extent } : {}),
      ...(units.length > 1 ? { unitLabels: units } : {}),
    });
    // Each unit's rooms go onto the unit; the floor keeps the plate's rooms for the 3D view.
    for (const split of result.floor.unitRooms ?? []) {
      const { index, ...measured } = split;
      units[index]!.measured = measured;
    }
    delete result.floor.unitRooms;
  }
  if (kind === 'site_plan') {
    result.site = { plots: findPlots(page, scale?.metersPerPoint ?? null), width: page.width, height: page.height };
  }
  if (named && sheet) {
    // Pages that name their units are read whatever they were taken for: a
    // type page with stack lists has no room labels and would stay "unknown".
    if (units.length) {
      result.units = units;
      result.unit ??= sheet;
      if (kind === 'unknown' || kind === 'info') {
        result.kind = 'unit_list';
        result.needsVision = false;
      }
      // A plate of several homes is not one home's plan: its rooms are not one unit's.
      if (result.floor && units.filter((u) => !COMMERCIAL_KIND.test(u.kind ?? '')).length > 1) result.floor.level = 'all';
    } else if ((kind === 'unknown' || kind === 'info' || kind === 'brochure') && sheet.model && !sheet.code && (sheet.area || sheet.bedrooms)) {
      // A brochure page about one type ("Villa Type A1", 476 m², 4 bedrooms, 40 units) states the type's facts; the plan beside them is a picture.
      result.unit = sheet;
      result.kind = 'type_sheet';
      result.needsVision = false;
    } else if (kind === 'floor_plan' && (sheet.floor || sheet.floors || hasPlateTitle(page)) && page.text.length < PLATE_TEXT_ITEMS && inventory.imageCover >= PLATE_IMAGE_COVER) {
      // A floor plate drawn as a picture keeps its unit numbers in the image, where only the AI can read them.
      result.unit ??= sheet;
      result.needsVision = true;
      result.visionReason = 'plate_in_image';
      if (result.floor) result.floor.level = 'all';
    }
  }
  if (result.needsVision && !result.visionReason) result.visionReason = 'unknown_page';
  // A whole floor of homes with no unit numbers on it (and no type set to propose it from) gives no
  // unit; the AI reads a picture's numbers, so only a page it will not see is reported.
  const floor = result.floor;
  const areas = result.unit?.areasPrinted;
  if (areas && !result.units?.length && !result.unit?.code && !skipped.length) {
    // Several homes' areas and no numbers: a floor of homes, never one home whatever area comes first.
    skipped.push({ reason: 'several_areas', homes: areas.length, printed: areas.map(String), ...(floor ? { bedrooms: floor.counts.bedrooms } : {}), ...(result.unit?.floor?.value ? { floor: result.unit.floor.value } : {}), sheet: sheetDigest(page) });
  } else if (floor && floor.level === 'all' && !result.units?.length && !skipped.length && !floor.typeCode && floor.counts.bedrooms >= 2 && !result.needsVision) {
    // Kitchens by their labels, per script: a bilingual plan names each kitchen twice.
    const labels = roomLabels(page.text).filter((label) => label.word === 'KITCHEN');
    const arabic = labels.filter((label) => ARABIC.test(label.item.str)).length;
    const kitchens = Math.max(arabic, labels.length - arabic);
    skipped.push({ reason: 'no_numbers', homes: null, printed: [], bedrooms: floor.counts.bedrooms, ...(result.unit?.floor?.value ? { floor: result.unit.floor.value } : {}), ...(kitchens ? { kitchens } : {}), sheet: sheetDigest(page) });
  }
  if (skipped.length) result.unproposed = skipped;
  return result;
}

const ARABIC = /[؀-ۿ]/;

/** A short digest of a page's room names and outline notes: copies of one floor (one with a title
 *  block, one without) share it, two floors alike in rooms differ by the other floor's outline they
 *  show. Groups the pages a report lists, nothing more. */
function sheetDigest(page: PageData): string {
  const rooms = [...new Set(roomLabels(page.text).map((label) => label.word))].sort();
  const outlines = [...new Set(textLines(page.text).filter((line) => line.text.length <= 60 && FLOOR_OUTLINE_NOTE.test(line.folded)).map((line) => line.text))].sort();
  const words = [...rooms, ...outlines].join('\n');
  let hash = 2166136261;
  for (let i = 0; i < words.length; i++) hash = Math.imul(hash ^ words.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(36);
}

export async function readPdf(bytes: Uint8Array, hooks: ReadHooks = {}): Promise<FileResult> {
  const doc = await openPdf(bytes);
  try {
    const layers = await layerNames(doc);
    const info = await documentInfo(doc);
    const pages: PageResult[] = [];
    const [first, last] = hooks.pageRange ?? [1, doc.numPages];
    for (let n = Math.max(1, first); n <= Math.min(doc.numPages, last); n++) {
      const page = await extractPage(doc, n, layers);
      const ink: RenderedPage = await renderPage(doc, n, pageImageScale(page.width, page.height));
      if (hooks.onImage) await hooks.onImage(n, await ink.png());
      pages.push(readPage(page, detectScale(page), ink));
      await hooks.onPage?.(n, doc.numPages);
      // Long files must not freeze the page: give the browser a turn between pages. A message, not a timer: a hidden
      // tab slows timers to one a second or less, which stalled long readings in the background (real test, 16 Dec).
      await yieldTurn();
    }
    assignLevels(pages.flatMap((p) => (p.floor ? [{ floor: p.floor }] : [])));
    return {
      inventory: {
        pageCount: doc.numPages,
        producer: info.producer,
        creator: info.creator,
        layerCount: layers.size,
        pages: pages.map((p) => p.inventory),
      },
      pages,
    };
  } finally {
    await doc.loadingTask.destroy();
  }
}

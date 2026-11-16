/**
 * Reads what a plan sheet prints about the one home it shows: its number or
 * code, its building, its floor, the kind of home, a model name, its area as
 * a stated figure, and room counts stated in words.
 *
 * Developers who sell through a sales system export one such sheet per unit
 * (a JPEG, or a CAD PDF with millimetre dimensions), with no type set and no
 * site plan around it, so these printed facts are what identifies the unit.
 * A printed area beats a measured one: it is the developer's own figure.
 *
 * Text is read in lines. A label and its figure are often separate items on
 * one baseline, and on a right-to-left sheet the figure sits to the left of
 * its label, so a figure is looked for on either side.
 */
import type { Box, TextItem } from '../types.ts';
import type { AreaReadingKind, AreaReadingScope } from '../shared/areas.ts';
import { foldArabic, normalizeText, parseArea, unmirrorArabic } from '../text/normalize.ts';
import { floorOption } from '../shared/model.ts';

export type AreaKind = AreaReadingKind;

export interface PrintedValue<T> {
  value: T;
  /** The line as printed, for the evidence panel. */
  printed: string;
  box: Box;
}

export interface PrintedArea extends PrintedValue<number> {
  kind: AreaKind;
  /** A plot is a separate fact; a private/shared reading describes only what its label states.
   *  Optional for facts persisted before scopes were recorded; new readings always set it. */
  scope?: AreaReadingScope;
  /** Set when the sheet printed square feet and the value was converted. */
  convertedFrom?: 'sqft';
  /** Set when the sheet printed a range ("404 to 454"): the value is its lower end. */
  range?: boolean;
}

export interface UnitSheetFacts {
  /** The unit's number or code as printed, without the words around it. */
  code: PrintedValue<string> | null;
  building: PrintedValue<string> | null;
  /** The unit's own area: total built-up beats gross floor beats a bare "area". */
  area: PrintedArea | null;
  plotArea: PrintedValue<number> | null;
  /** Every unit-scoped stated area, including readings the legacy priority does not select. */
  statedAreas?: PrintedArea[];
  /** The app's floor option, when the sheet names exactly one floor. */
  floor: PrintedValue<string> | null;
  /** Every floor one line of the sheet names, when it names several at once
   *  ("Levels: L02-L21", "LEVEL 10, 12 & 14"): the sheet applies to each. */
  floors: PrintedValue<string[]> | null;
  /** The app's unit_type option, when the sheet names the kind of home. */
  kind: PrintedValue<string> | null;
  model: PrintedValue<string> | null;
  bedrooms: PrintedValue<number> | null;
  bathrooms: PrintedValue<number> | null;
  /** How many units of this type the sheet says there are ("Number of Units" over "40"). */
  unitCount: PrintedValue<number> | null;
  /** Every home-sized figure the sheet prints under a bare "area" label, when it prints two or
   *  more: a floor of several homes, each with its own area (building 3's "area 140.18",
   *  "area-154.24", "area 147.77"), never one home's. */
  areasPrinted?: number[];
}

export interface TextLine {
  /** The items' text in left-to-right order, Arabic put the right way round. */
  text: string;
  /** The same, folded for matching: Latin upper-cased, hamza and taa marbuta folded. */
  folded: string;
  box: Box;
  /** The largest font size on the line: titles are read first. */
  size: number;
}

const upright = (item: TextItem): boolean => Math.abs(item.angle) < 10 || Math.abs(Math.abs(item.angle) - 180) < 10;

/** The page's text as lines: items on one baseline, left to right. */
export function textLines(items: readonly TextItem[]): TextLine[] {
  const sorted = items
    .filter(upright)
    .map((item) => ({ item, cy: (item.box.y0 + item.box.y1) / 2, h: item.box.y1 - item.box.y0 }))
    .sort((a, b) => a.cy - b.cy || a.item.box.x0 - b.item.box.x0);
  const rows: Array<{ cy: number; h: number; items: TextItem[] }> = [];
  for (const entry of sorted) {
    const last = rows[rows.length - 1];
    if (last && Math.abs(entry.cy - last.cy) < Math.max(entry.h, last.h) * 0.6) {
      last.items.push(entry.item);
      continue;
    }
    rows.push({ cy: entry.cy, h: entry.h, items: [entry.item] });
  }
  // A row of the page can hold several lines side by side (a title and a
  // table's column headers), so a wide gap starts a new line.
  const groups: TextItem[][] = [];
  for (const row of rows) {
    const ordered = [...row.items].sort((a, b) => a.box.x0 - b.box.x0);
    let line: TextItem[] = [];
    for (const item of ordered) {
      const previous = line[line.length - 1];
      if (previous) {
        const height = Math.min(previous.box.y1 - previous.box.y0, item.box.y1 - item.box.y0);
        if (item.box.x0 - previous.box.x1 > Math.max(6 * height, 30)) {
          groups.push(line);
          line = [];
        }
      }
      line.push(item);
    }
    if (line.length) groups.push(line);
  }
  return groups.map((ordered) => {
    // Kept readable for the evidence panel: digits Western and mirrored Arabic restored, nothing else folded.
    const text = ordered.map((item) => unmirrorArabic(normalizeText(item.str))).join(' ');
    return {
      text,
      folded: foldArabic(text).toUpperCase(),
      box: {
        x0: Math.min(...ordered.map((i) => i.box.x0)),
        y0: Math.min(...ordered.map((i) => i.box.y0)),
        x1: Math.max(...ordered.map((i) => i.box.x1)),
        y1: Math.max(...ordered.map((i) => i.box.y1)),
      },
      size: Math.max(...ordered.map((i) => i.size)),
    };
  });
}

/** Square feet to square metres, exactly. */
export const SQFT_TO_M2 = 0.09290304;
/** Square feet per square metre: two bare figures in this ratio are one area printed both ways. */
const SQFT_PER_M2 = 1 / SQFT_TO_M2;

/** "310 مترا ً مربعا": the accusative alef and its tanween come out as separate marks. */
const AREA_UNIT = String.raw`(?:SQ\.?\s*M(?:ETRES?|ETERS?|TRS?|TS)?\.?(?![A-Z])|SQM\b|M\s?2\b|M²|م\s?2|م(?:تر|رت)(?:ا|اً)?\s*ً?\s*مربع(?:ا|اً)?|مترمربع|م\.م|مم(?![؀-ۿ]))`;
/** "SQ. FT.", "SF", and the American gross, net and rentable square feet ("1,420 GSF"). */
const FT_UNIT = String.raw`(?:SQ\.?\s*F(?:EE)?T\.?|SQFT\b|FT\s?2\b|FT²|\b[GNR]?S\.?F\.?(?![A-Z])|قدم\s*مربع)`;
/** A figure as layout tools leave it before its unit: "1,022.89", "40 0 sqm", "216. 24 SQM", "2 , 327.6 SQF". */
const FIGURE = String.raw`\d{1,3}(?:\s?,\s?\d{3})+(?:\s?\.\s?\d{1,3})?|\d{1,3}(?:\s\d{1,3})?(?:\s?[.,]\s?\d{1,3})?|\d+`;
/** A figure on its own, where a space separates two figures ("878 81.55"). */
const TIGHT_FIGURE = String.raw`\d{1,3}(?:,\d{3})+(?:\.\d{1,3})?|\d+(?:[.,]\d{1,3})?`;
const RANGE_WORD = String.raw`(?:TO|-|–|الى|إلي|حتى)`;
const ANY_UNIT = String.raw`(?:${AREA_UNIT}|${FT_UNIT})`;
/** A figure starts after a space, a colon or a bracket, never inside a tag ("E-2 696 SF" is 696). */
const FIGURE_START = String.raw`(?<![\w.\-–/])`;
const FIGURE_RANGE_WITH_UNIT = new RegExp(String.raw`${FIGURE_START}(${FIGURE})\s*(?:${ANY_UNIT})?\s*${RANGE_WORD}\s*(${FIGURE})\s*(${ANY_UNIT})`, 'g');
const FIGURE_WITH_UNIT = new RegExp(String.raw`${FIGURE_START}(${FIGURE})\s*(${ANY_UNIT})`, 'g');
const BARE_FIGURE = new RegExp(TIGHT_FIGURE, 'g');
const IS_FT_UNIT = new RegExp(`^${FT_UNIT}`);

const AREA_LABELS: ReadonlyArray<{ kind: AreaKind | 'plot'; re: RegExp }> = [
  { kind: 'plot', re: /PLOT\s*AREA|LAND\s*AREA|مساحه\s*(?:قطعه\s*)?(?:ال)?ارض(?![؀-ۿ])|مساحه\s*القطعه/ },
  // Only an explicit registered label carries registered/legal semantics.
  { kind: 'registered_private_area', re: /REGISTERED\s+PRIVATE\s+AREA/ },
  { kind: 'registered_common_area', re: /REGISTERED\s+COMMON\s+AREA/ },
  { kind: 'registered_unit_area', re: /REGISTERED\s+UNIT\s+AREA|TOTAL\s+REGISTERED\s+AREA|المساحه\s+المسجله/ },
  { kind: 'private', re: /PRIVATE\s+(?:UNIT\s+)?AREA|NET\s+PRIVATE\s+AREA|المساحه\s+الخاصه|صافي\s+المساحه/ },
  { kind: 'shared', re: /COMMON\s+(?:AREA|SHARE)|SHARED\s+AREA|المساحه\s+المشتركه/ },
  { kind: 'interior', re: /INTERIOR\s+AREA|INDOOR\s+AREA/ },
  { kind: 'outdoor', re: /OUTDOOR\s+AREA|(?:BALCONY|TERRACE|ROOF|GARDEN|PARKING)\s+AREA/ },
  { kind: 'built_up', re: /TOTAL\s*BUILT[\s-]*UP|BUILT[\s-]*UP\s*AREA|\bBUA\b|SALE?ABLE\s*AREA|SELLABLE\s*AREA|المساحه\s*الاجماليه|اجما(?:لي|يل)\s*(?:ال)?مساحه(?!\s*الطابقيه)|مساحه\s*البناء|مساحه\s*الوحده|المساحه\s*الكليه/ },
  { kind: 'total', re: /TOTAL\s*(?:UNIT\s*)?AREA/ },
  { kind: 'gross_floor', re: /GROSS\s*FLOOR\s*AREA|\bGFA\b|المساحه\s*الطابقيه/ },
  { kind: 'area', re: /\bAREA\b|المساحه|مساحه\s*(?:النموذج|الشقه|الفيلا|الدور)/ },
];
/** "TOTAL : 404 to 454 SQ. FT." under an AREA heading: a total with an area unit on its line is the unit's total. */
const TOTAL_LABEL = /^(?:TOTAL|الاجمالي|المجموع)\b/;
/** An area that is not the unit's own, however it is labelled. */
const NOT_UNIT_AREA = /BALCON|TERRACE|ROOF|GARDEN|PARKING|CARPET|\bCOMM?\.|\bNET\b|SUITE|COMMON|SHARED|COVERED|SHOP|OFFICE|INDOOR|TRASH|REFUSE|LOBBY|CORRIDOR|STAIR|MECH|ELEC|BIKE|STORAGE|AMENIT|RETAIL|COMMERCIAL|GROSS\s+BUILDING|BUILDING\s+AREA|\bLOT\b|\bSITE\b|FOOTPRINT|STAFF|SERVANT|UTILITY|LAUNDRY|STORE|DECK|PATIO|POOL|بلكون|شرفه|سطح|حديقه|مواقف|مشتركه|مخازن|خادمه/;
/** A total of a floor or a block ("Total Gross Area of Ground Floor: 643.05", "TOTAL AREAS - BLOCK D1"), whatever it is called. */
const SUMMARY_AREA = /AREAS?\s+OF\s+(?:THE\s+)?[A-Z]+\s+FLOOR|TOTAL\s+(?:GROSS\s+|NET\s+)?AREAS?\s*(?:-|OF|FOR|:)?\s*(?:BLOCK|BUILDING|TOWER|FLOOR|LEVEL|SITE|PHASE|SCHEME)\b|\b(?:BLOCK|BUILDING|TOWER|FLOOR)\s+\S+\s*-\s*TOTAL|GRAND\s+TOTAL|اجمالي\s+(?:مساحه\s+)?(?:الدور|المبني|العماره|البرج|الموقع)/;
// Legacy selection remains total/built-up > gross > generic. Registered readings are preserved
// independently and never silently replace that baseline with a different legal meaning.
const AREA_RANK: Record<AreaKind, number> = {
  built_up: 3, total: 3, gross_floor: 2, area: 1,
  private: 0, shared: 0, interior: 0, plot: 0, outdoor: 0,
  registered_unit_area: 0, registered_private_area: 0, registered_common_area: 0,
};

interface Figure {
  /** In square metres, converted when printed in square feet. */
  value: number;
  at: number;
  unit: 'm2' | 'ft2' | null;
  range: boolean;
}

const parseFigure = (raw: string): number | null => parseArea(raw.replace(/\s+/g, ''));
const toM2 = (value: number, unit: 'm2' | 'ft2' | null): number => (unit === 'ft2' ? Math.round(value * SQFT_TO_M2 * 100) / 100 : value);

/** Every figure on a line with the unit it is printed in, ranges as their lower end. */
export function areaFigures(folded: string): Figure[] {
  const out: Figure[] = [];
  const covered: Array<[number, number]> = [];
  const taken = (at: number): boolean => covered.some(([a, b]) => at >= a && at < b);
  for (const match of folded.matchAll(FIGURE_RANGE_WITH_UNIT)) {
    const low = parseFigure(match[1]!);
    if (low === null) continue;
    const unit = IS_FT_UNIT.test(match[3]!) ? 'ft2' : 'm2';
    out.push({ value: toM2(low, unit), at: match.index, unit, range: true });
    covered.push([match.index, match.index + match[0].length]);
  }
  for (const match of folded.matchAll(FIGURE_WITH_UNIT)) {
    if (taken(match.index)) continue;
    const value = parseFigure(match[1]!);
    if (value === null) continue;
    const unit = IS_FT_UNIT.test(match[2]!) ? 'ft2' : 'm2';
    out.push({ value: toM2(value, unit), at: match.index, unit, range: false });
    covered.push([match.index, match.index + match[0].length]);
  }
  for (const match of folded.matchAll(BARE_FIGURE)) {
    if (taken(match.index)) continue;
    const value = parseFigure(match[0]);
    if (value === null) continue;
    out.push({ value, at: match.index, unit: null, range: false });
  }
  // A sheet that prints an area both ways ("878 | 81.55" under Sq.ft. | Sq.m.)
  // leaves two bare figures in the feet-per-metre ratio: the smaller is the metres.
  const bare = out.filter((f) => f.unit === null);
  for (const a of bare) {
    for (const b of bare) {
      if (a.value <= b.value || b.value <= 0) continue;
      // Printed pairs agree to the hundredth ("878 | 81.55"); a balcony that happens to be a tenth of a suite does not.
      if (Math.abs(a.value / b.value - SQFT_PER_M2) / SQFT_PER_M2 < 0.005) {
        a.unit = 'ft2';
        a.value = toM2(a.value, 'ft2');
        b.unit = 'm2';
      }
    }
  }
  return out;
}

/** The figure nearest a label on its line, in square metres. A figure printed
 *  in square metres beats one printed in feet, which beats a bare number. */
function figureNear(line: TextLine, labelAt: number, min: number, max: number): Figure | null {
  const rank = (f: Figure): number => (f.unit === 'm2' ? 2 : f.unit === 'ft2' ? 1 : 0);
  const usable = areaFigures(line.folded).filter((f) => f.value >= min && f.value <= max);
  if (!usable.length) return null;
  usable.sort((a, b) => rank(b) - rank(a) || Math.abs(a.at - labelAt) - Math.abs(b.at - labelAt));
  return usable[0]!;
}

const printed = (line: TextLine): string => line.text.slice(0, 120);
const FIGURE_WITH_ANY_UNIT = new RegExp(`(?:${FIGURE})\\s*${ANY_UNIT}`);

/**
 * A table prints its label in one column and its figure in the next ("Total
 * Area | 1,766 sq.ft."), or the figure on the line below ("Total :" over "404
 * to 454 SQ. FT."). The figure line must carry a unit: a bare number a line
 * away could be anything.
 */
function figureBeside(lines: readonly TextLine[], line: TextLine, min: number, max: number): { figure: Figure; line: TextLine } | null {
  const h = line.box.y1 - line.box.y0;
  const cy = (line.box.y0 + line.box.y1) / 2;
  const candidates = lines
    .filter((other) => other !== line)
    .map((other) => {
      const ocy = (other.box.y0 + other.box.y1) / 2;
      // Right of the label in a Latin table, left of it in an Arabic one ("310 مترا مربعا" before "المساحة").
      const sameRow = Math.abs(ocy - cy) <= 0.6 * h;
      const right = sameRow && other.box.x0 >= line.box.x1 - 2;
      const left = sameRow && other.box.x1 <= line.box.x0 + 2;
      const beside = right || left;
      const overlapping = other.box.x0 < line.box.x1 + 4 && other.box.x1 > line.box.x0 - 4;
      const below = other.box.y0 >= line.box.y1 - 2 && other.box.y0 - line.box.y1 <= 1.6 * h && overlapping;
      // An Arabic brochure sets the figure over its label ("310 مترا مربعا" above "المساحة").
      const above = other.box.y1 <= line.box.y0 + 2 && line.box.y0 - other.box.y1 <= 1.6 * h && overlapping;
      if (!beside && !below && !above) return null;
      return { other, distance: right ? other.box.x0 - line.box.x1 : left ? line.box.x0 - other.box.x1 : 1000 + (below ? other.box.y0 - line.box.y1 : line.box.y0 - other.box.y1) };
    })
    .filter((c): c is { other: TextLine; distance: number } => c !== null)
    .sort((a, b) => a.distance - b.distance);
  for (const { other } of candidates) {
    if (!FIGURE_WITH_ANY_UNIT.test(other.folded)) continue;
    const figure = areaFigures(other.folded).find((f) => f.unit !== null && f.value >= min && f.value <= max);
    if (figure) return { figure, line: other };
  }
  return null;
}

/** "5 GROUND FLOOR AREA", "ADD'L ROOM ROOF DECK AREA", "4 LOT AREA": the rows of a building's area schedule. */
const FLOOR_AREA_ROW = /^(?:\d{1,2}[.)]?\s+)?(?:ADD'?L\.?|ADDITIONAL)\s+(?:[A-Z]+\s+){0,2}AREA\b|^(?:\d{1,2}[.)]?\s+)?(?:(?:ADD'?L\.?|ADDITIONAL)\s+)?(?:ROOM\s+)?(?:BASEMENT|GROUND|FIRST|SECOND|THIRD|FOURTH|FIFTH|MEZZANINE|TYPICAL|REPEATED|ROOF|ANNEX|PENTHOUSE|UPPER)\b[A-Z' ]*\bAREA\b|^(?:\d{1,2}[.)]?\s+)?(?:LOT|PLOT|SITE|LAND)\s+AREA\b|مساحه\s+(?:ال)?(?:دور|طابق|ملحق|قبو|بدروم)|مسطح\s+(?:ال)?(?:دور|طابق|ملحق)/;

/** A building's area schedule (two floors' areas or more, often with the lot's) describes the
 *  building, not a home in it: none of its rows is a unit's area, and neither is any other area
 *  row between them ("SERVICE AREA 32.00 sq.m." under "GROUND FLOOR AREA"). */
function scheduleRows(lines: readonly TextLine[]): Set<TextLine> {
  const rows = lines.filter((line) => FLOOR_AREA_ROW.test(line.folded.trim()));
  const floors = rows.filter((line) => !/^(?:\d{1,2}[.)]?\s+)?(?:LOT|PLOT|SITE|LAND)\b/.test(line.folded.trim()));
  if (floors.length < 2) return new Set();
  const x0 = Math.min(...rows.map((line) => line.box.x0));
  const x1 = Math.max(...rows.map((line) => line.box.x1));
  const y0 = Math.min(...rows.map((line) => line.box.y0));
  const y1 = Math.max(...rows.map((line) => line.box.y1));
  const inside = (line: TextLine): boolean => {
    const cy = (line.box.y0 + line.box.y1) / 2;
    return line.box.x0 < x1 && line.box.x1 > x0 && cy >= y0 && cy <= y1;
  };
  return new Set([...rows, ...lines.filter((line) => inside(line) && AREA_LABELS.some((label) => label.re.test(line.folded)))]);
}

/** The smallest figure under a bare "area" label that is a home's, not a store's or a duct's. */
const HOME_AREA_M2 = 20;

function readAreas(lines: readonly TextLine[]): Pick<UnitSheetFacts, 'area' | 'plotArea' | 'statedAreas' | 'areasPrinted'> {
  let area: UnitSheetFacts['area'] = null;
  let plotArea: UnitSheetFacts['plotArea'] = null;
  const statedAreas: PrintedArea[] = [];
  const bare = new Set<number>();
  const schedule = scheduleRows(lines);
  for (const line of lines) {
    if (schedule.has(line)) continue;
    let label = AREA_LABELS.map((l) => ({ kind: l.kind, match: l.re.exec(line.folded) })).find((l) => l.match);
    if (!label?.match && TOTAL_LABEL.test(line.folded) && (FIGURE_WITH_ANY_UNIT.test(line.folded) || !/\d/.test(line.folded))) {
      label = { kind: 'built_up', match: TOTAL_LABEL.exec(line.folded) };
    }
    if (!label?.match) continue;
    if (label.kind === 'plot') {
      const figure = figureNear(line, label.match.index, 50, 100_000) ?? figureBeside(lines, line, 50, 100_000)?.figure ?? null;
      if (figure && !plotArea) plotArea = { value: figure.value, printed: printed(line), box: line.box };
      continue;
    }
    if (SUMMARY_AREA.test(line.folded)) continue;
    if ((label.kind === 'area' || label.kind === 'total') && NOT_UNIT_AREA.test(line.folded)) continue;
    const own = figureNear(line, label.match.index, 10, 5000);
    const beside = own ? null : figureBeside(lines, line, 10, 5000);
    const figure = own ?? beside?.figure ?? null;
    if (!figure) continue;
    // One area printed twice, or in square feet and metres, is one figure.
    if (label.kind === 'area' && figure.value >= HOME_AREA_M2 && ![...bare].some((v) => Math.abs(v - figure.value) <= 0.015 * v)) bare.add(figure.value);
    const shown = beside ? `${printed(line)} ${printed(beside.line)}`.slice(0, 120) : printed(line);
    const box = beside ? { x0: Math.min(line.box.x0, beside.line.box.x0), y0: Math.min(line.box.y0, beside.line.box.y0), x1: Math.max(line.box.x1, beside.line.box.x1), y1: Math.max(line.box.y1, beside.line.box.y1) } : line.box;
    const reading: PrintedArea = { value: figure.value, kind: label.kind, scope: 'unit', printed: shown, box };
    if (figure.unit === 'ft2') reading.convertedFrom = 'sqft';
    if (figure.range) reading.range = true;
    statedAreas.push(reading);
    if (!area || AREA_RANK[label.kind] > AREA_RANK[area.kind]) area = reading;
  }
  return { area, plotArea, statedAreas, ...(bare.size > 1 ? { areasPrinted: [...bare] } : {}) };
}

/** Titles are short and stand on their own. A long line, a line that ends a
 *  sentence, starts mid-sentence or opens with a footnote mark is prose or a
 *  table row, where these words mean nothing ("balcony leading from the first floor.", "*No pool in unit 205"). */
const MAX_TITLE_CHARS = 60;
export const isTitle = (line: TextLine): boolean =>
  line.text.length <= MAX_TITLE_CHARS && !/[.。]\s*$/.test(line.text) && !/^[a-z]/.test(line.text) && !/^[*#•·\-–(]/.test(line.text) && !/^\d{1,2}[.)]+\s/.test(line.text);

/** "APT(0301)", "APT R.0301", "UNIT NO. 104-A-A1-1-1", "رقم الشقة TY01-H-0-1". */
const CODE_EN = /\b(?:APT|APARTMENT|UNIT|FLAT|VILLA|TOWN\s*HOUSE|PENTHOUSE|DUPLEX)\.?\s*(?:NO\.?|NUMBER|#|ID)?\s*[(:.\-]?\s*([A-Z]{0,2}\.?\d{1,5}[A-Z]?(?:[-/.][A-Z0-9]{1,6}){0,5})(?![A-Z0-9])\)?/;
const CODE_AR = /رقم\s*(?:ال)?(?:شقه|وحده|فيلا|دور)\s*:?\s*([A-Z0-9][A-Z0-9.\-/]*)|(?:ال)?(?:شقه|وحده|فيلا)\s*رقم\s*:?\s*([A-Z0-9][A-Z0-9.\-/]*)/;
/** "TH1", "C20", "V2B": a letter or two, a digit or two and a letter at most name a type, never a unit. */
const TYPE_LIKE = /^[A-Z]{1,2}\d{1,2}[A-Z]?$/;
/** "APARTMENT 60.88 SQ.M", "VILLA 4 BEDROOMS": the figure after the word is not its number. */
const NOT_A_CODE = /^\d+[.,]\d+$/;
const COUNT_FOLLOWS = /^\s*(?:BED|BATH|ROOM|SQ|M2\b|M\b|غرف|حمام|متر)/;
const BUILDING_EN = /\b(?:BUILDING|BLDG|BLOCK|TOWER)\.?\s*(?:NO\.?|#)?\s*:?\s*(?!(?:NO|ID|OF|IN|ON|AT|TO|IS)\b)([A-Z]?\d{1,4}[A-Z]?|[A-Z]{1,2})\b/;
const BUILDING_AR = /(?:عماره|مبني|برج|بلوك|بلك)\s*(?:رقم)?\s*:?\s*([A-Z]?\d{1,4}[A-Z]?|[A-Z]{1,2})\b/;
/** "Units in Tower A": a list's heading names the tower of every unit under it, not this sheet's building. */
const UNITS_IN = /\bUNITS?\s+(?:IN|OF)\s+/;

function readCodes(lines: readonly TextLine[]): Pick<UnitSheetFacts, 'code' | 'building'> {
  let code: UnitSheetFacts['code'] = null;
  let building: UnitSheetFacts['building'] = null;
  for (const line of lines) {
    if (!isTitle(line)) continue;
    if (!code) {
      const en = CODE_EN.exec(line.folded);
      const ar = CODE_AR.exec(line.folded);
      const match = en ?? ar;
      const value = (en?.[1] ?? ar?.[1] ?? ar?.[2])?.replace(/[.\-/]+$/, '');
      const rest = match ? line.folded.slice(match.index + match[0].length) : '';
      if (value && !TYPE_LIKE.test(value) && !NOT_A_CODE.test(value) && !COUNT_FOLLOWS.test(rest)) {
        code = { value, printed: printed(line), box: line.box };
      }
    }
    if (!building && !UNITS_IN.test(line.folded)) {
      const match = BUILDING_EN.exec(line.folded) ?? BUILDING_AR.exec(line.folded);
      if (match) building = { value: match[1]!, printed: printed(line), box: line.box };
    }
  }
  return { code, building };
}

const FLOOR_WORDS: Readonly<Record<string, string>> = {
  GROUND: 'ارضي', FIRST: 'اول', SECOND: 'ثاني', THIRD: 'ثالث', FOURTH: '4', FIFTH: '5', SIXTH: '6', SEVENTH: '7', EIGHTH: '8', NINTH: '9', TENTH: '10',
  ROOF: 'الروف', ANNEX: 'الروف', PENTHOUSE: 'الروف',
  // Not among the product's floors yet: kept in Arabic, so the person reads it in their language.
  MEZZANINE: 'ميزانين', BASEMENT: 'قبو',
};
const FLOOR_EN = /\b(GROUND|FIRST|SECOND|THIRD|FOURTH|FIFTH|SIXTH|SEVENTH|EIGHTH|NINTH|TENTH|ROOF|ANNEX|PENTHOUSE|MEZZANINE|BASEMENT)\s*(?:FLOOR|FL\.?|LEVEL)\b/;
/** "SECOND FOURTH AND SIXTH FLOOR PLAN", "GROUND & FIRST FLOOR PLANS": every word in the run names a floor. */
const FLOOR_WORD_RUN = /\b((?:(?:GROUND|FIRST|SECOND|THIRD|FOURTH|FIFTH|SIXTH|SEVENTH|EIGHTH|NINTH|TENTH)\s*(?:,|&|AND)?\s*){2,})(?:FLOOR|FL\.?|LEVEL)S?\b/;
const FLOOR_WORD = /GROUND|FIRST|SECOND|THIRD|FOURTH|FIFTH|SIXTH|SEVENTH|EIGHTH|NINTH|TENTH/g;
const FLOOR_ORDINAL = /\b(\d{1,2})(?:ST|ND|RD|TH)\s*(?:FLOOR|FL\.?|LEVEL)\b/;
/** "TYPICAL FLOORS(L02-L28)", "FLOOR 3", "LEVEL 12", "LEVELS: L02-L21", "LEVEL 07, 08 & 09", "LEVEL 10, 12, 14 ... 34". */
const FLOOR_NUMBERED = /\b(?:TYPICAL\s+)?(?:FLOORS?|LEVELS?|LVL|الطوابق|الادوار)\s*[(:.]?\s*(L?\d{1,2}(?:\s*(?:,|&|AND|و|-|–|TO|الى)\s*L?\d{1,2})*)\)?/;
const FLOOR_AR = /(?:ال)?(?:دور|طابق)\s*(الارضي|الاول|الثاني|الثالث|الرابع|الخامس|السادس|السابع|الثامن|التاسع|العاشر|الملحق|الروف|السطح|\d{1,2})(?![؀-ۿ\w])/;
const NUMBER_FLOORS: readonly string[] = ['ارضي', 'اول', 'ثاني', 'ثالث'];

/** The app's floor value for a numbered floor: the first four have names, the rest are numbers. */
export const floorOfNumber = (n: number): string => NUMBER_FLOORS[n] ?? String(n);

/** "1st, 3rd, 5th & 7th Floor Plan": every ordinal on a floor line is a floor it names. */
const ORDINAL = /\b(\d{1,2})(?:ST|ND|RD|TH)\b/g;
/** "PODIUM 3 FLOOR PLAN", "3 FLOOR PLAN", "Block D - 02 Floor Level": the number before the word. */
const FLOOR_BEFORE = /(?<![\dL.])\b(\d{1,2})\s+(?:FLOOR|LEVEL)\b(?!\s*PLANS\b)/g;
/** "PODIUM 3", "PODIUM 4 - 5": podium levels keep their own name, since the app's floors are the tower's. */
const PODIUM = /\bPODIUM\s*(\d{1,2}(?:\s*(?:-|–|TO|&|,)\s*\d{1,2})*)/g;
/** The most floors one line may name by a range: a tower, not a misprint. */
const MAX_RANGE = 80;

/** "L02-L21" → 2…21; "07, 08 & 09" → 7, 8, 9; "3" → 3. Null when the text is not floors. */
export function expandFloorList(text: string): number[] | null {
  const out: number[] = [];
  for (const part of text.toUpperCase().split(/\s*(?:,|&|AND|و)\s*/)) {
    const range = /^L?(\d{1,2})\s*(?:-|–|TO|الى)\s*L?(\d{1,2})$/.exec(part.trim());
    if (range) {
      const from = Number(range[1]);
      const to = Number(range[2]);
      if (to < from || to - from > MAX_RANGE) return null;
      for (let n = from; n <= to; n++) out.push(n);
      continue;
    }
    const single = /^L?(\d{1,2})$/.exec(part.trim());
    if (!single) return null;
    out.push(Number(single[1]));
  }
  return out.length ? out : null;
}

/** "GROUND FLOOR LINE", "GROUND FLOOR EDGES", "حدود الدور الأرضي": a drawing's reference outline, not its title. */
export const FLOOR_OUTLINE_NOTE = /\b(?:FLOOR|LEVEL)\s+(?:LINE|EDGES?|LIMITS?|OUTLINE|BOUNDAR(?:Y|IES))\b|حدود/;

/** Every floor a line names: a table's column headers name several on one line. */
export function floorsOnLine(line: TextLine): string[] {
  const found: string[] = [];
  if (!isTitle(line) || FLOOR_OUTLINE_NOTE.test(line.folded)) return found;
  const run = FLOOR_WORD_RUN.exec(line.folded);
  if (run) for (const word of run[1]!.match(FLOOR_WORD) ?? []) found.push(FLOOR_WORDS[word]!);
  else for (const match of line.folded.matchAll(new RegExp(FLOOR_EN, 'g'))) found.push(FLOOR_WORDS[match[1]!] ?? match[1]!.toLowerCase());
  if (FLOOR_ORDINAL.test(line.folded)) for (const match of line.folded.matchAll(ORDINAL)) found.push(floorOfNumber(Number(match[1])));
  for (const match of line.folded.matchAll(new RegExp(FLOOR_NUMBERED, 'g'))) {
    const numbers = expandFloorList(match[1]!);
    if (numbers) for (const n of numbers) found.push(floorOfNumber(n));
  }
  // "LEVEL 03 (PODIUM 03)" names one level twice; "PODIUM 3 FLOOR PLAN" names a podium level.
  if (!found.length) {
    const podiums = [...line.folded.matchAll(PODIUM)];
    for (const match of podiums) {
      const numbers = expandFloorList(match[1]!);
      if (numbers) for (const n of numbers) found.push(`PODIUM ${n}`);
    }
    if (!podiums.length) for (const match of line.folded.matchAll(FLOOR_BEFORE)) found.push(floorOfNumber(Number(match[1])));
  }
  for (const match of line.folded.matchAll(new RegExp(FLOOR_AR, 'g'))) {
    const token = match[1]!;
    if (/^\d+$/.test(token)) found.push(floorOfNumber(Number(token)));
    else found.push(token === 'السطح' ? 'الروف' : floorOption(token));
  }
  return [...new Set(found)];
}

/** "L02-L21", "07, 08 & 09", "1st, 3rd & 5th": floors listed as one set, as
 *  against two column headers that happen to share a line ("Ground Floor First Floor"). */
const FLOOR_LIST = /(?:,|&|\bAND\b|و|-|–|\bTO\b|الى)\s*(?:L?\d{1,2}(?:ST|ND|RD|TH)?\b|GROUND|FIRST|SECOND|THIRD|FOURTH|FIFTH|SIXTH|SEVENTH|EIGHTH|NINTH|TENTH)/;

/** The sheet's floor when it names exactly one, and the list when one line
 *  names several at once; a sheet whose lines name different floors names none. */
function readFloors(lines: readonly TextLine[]): Pick<UnitSheetFacts, 'floor' | 'floors'> {
  const found = new Map<string, TextLine>();
  let list: PrintedValue<string[]> | null = null;
  for (const line of lines) {
    const floors = floorsOnLine(line);
    for (const floor of floors) if (!found.has(floor)) found.set(floor, line);
    if (floors.length > 1 && FLOOR_LIST.test(line.folded) && (!list || floors.length > list.value.length)) list = { value: floors, printed: printed(line), box: line.box };
  }
  if (found.size === 1) {
    const [value, line] = [...found][0]!;
    return { floor: { value, printed: printed(line), box: line.box }, floors: null };
  }
  // Several lines naming one floor each (a column header per floor) say nothing; one line naming several applies to each.
  return { floor: null, floors: list && list.value.length === found.size ? list : null };
}

const KINDS: ReadonlyArray<[RegExp, string]> = [
  [/TOWN\s*HOUSE|تاون\s*هاوس/, 'تاون هاوس'],
  [/PENT\s*HOUSE|بنت\s*هاوس/, 'بنتهاوس'],
  [/DUPLEX|دوبلكس|دبلكس/, 'دبلكس'],
  [/\bVILLAS?\b|فيلا|(?<![؀-ۿ])فله(?![؀-ۿ])/, 'فيلا'],
  [/\bAPARTMENTS?\b|\bAPT\b|\bFLATS?\b|شقه/, 'شقة'],
];

const MODEL_AR = /(?:ال)?نموذج\s*(?:رقم\s*)?\(?\s*(الاول|الثاني|الثالث|الرابع|الخامس|السادس|[A-Z]{1,3}\d{0,2}|\d{1,2})\s*\)?(?![؀-ۿ\w])/;
const MODEL_EN = /\bMODEL\s*[.:\-]?\s*([A-Z]{1,3}\d{0,2}(?:-\d+)?)\b/;

const WORD_NUMBERS: Readonly<Record<string, number>> = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5, SIX: 6, SEVEN: 7, EIGHT: 8 };
const BEDS_EN = /(?<![.\d])\b(\d{1,2}|ONE|TWO|THREE|FOUR|FIVE|SIX|SEVEN|EIGHT)\s*-?\s*(?:BED(?:ROOM)?S?|BR|B\/R|BHK)\b/;
const BEDS_AR = /(?<![A-Z0-9\-.]\s*)(\d{1,2})\s*غرف?(?:ه)?\s*نوم(?!\s*واحده)|(غرفتين|غرفتان|غرفتي)\s*نوم|(ثلاث|اربع|خمس|ست|سبع)\s*غرف\s*نوم|(غرفه\s*نوم\s*واحده)/;
const BATHS_EN = /(?<![.\d])\b(\d{1,2}|ONE|TWO|THREE|FOUR|FIVE|SIX|SEVEN)\s*-?\s*(?:BATH(?:ROOM)?S?|TOILETS?|WC)\b(?!\s*TUB)/;
/** "1 . 8 حمام ضيوف" is a room size beside a label, not eight bathrooms: a figure's last digit counts nothing. */
const BATHS_AR = /(?<![A-Z0-9\-.]\s*)(\d{1,2})\s*(?:دورات?\s*مياه|حمام(?:ات)?)|(حمامين|حمامان|دورتي\s*مياه)/;
const ARABIC_COUNTS: Readonly<Record<string, number>> = { غرفتين: 2, غرفتان: 2, غرفتي: 2, حمامين: 2, حمامان: 2, 'دورتي مياه': 2, ثلاث: 3, اربع: 4, خمس: 5, ست: 6, سبع: 7, 'غرفه نوم واحده': 1 };
/** A studio has no separate bedroom; "1.5 BEDROOM", "3.5 BHK" state no whole count. */
const STUDIO = /\bSTUDIO\b|استوديو|ستوديو/;
const HALF_COUNT = /\d\.\d\s*-?\s*(?:BED|BHK|BR\b|غرف)/;

/** A plan's key numbers its rooms ("13 Dressing Room 24 Bathroom", "3 TOILET 1"): no count is stated there. */
const KEY_LIST = /\b\d{1,2}\s+[A-Z][A-Z' ]+\s+\d{1,2}\s+[A-Z]|^\d{1,2}\s+[A-Z][A-Z' ]+\s+\d{1,2}$/;
/** A bilingual legend row ("Bedroom 4 غرفة نوم", "G. Toilet 2 حمام الضيوف") numbers a room; it states no count. */
const LEGEND_ROW = /^[A-Z. ]*\b(?:BED(?:ROOM)?|BATH(?:ROOM)?|TOILET|ROOM)\b[A-Z. ]*\s+\d{1,2}\s+[؀-ۿ]/;
/** Room labels that landed on one line ("غرفة نوم 2 غرفة نوم 3") state no count either. */
const LABEL_ROW = /(?:غرف[هة]?\s*نوم.*){2}|(?:\bBED(?:ROOM)?S?\b.*){2}|(?:\bBATH(?:ROOM)?S?\b.*){2}/;
/** "3 غرف نوم - طراز - 01" reads back to front off a right-to-left sheet, so a
 *  model line's figures are ambiguous unless the count is spelt out in words. */
const MODEL_WORDS = /طراز|نموذج|\bTYPE\b|\bMODEL\b/;
const MAX_STATED_ROOMS = 10;

/** The room count a line states, or null when it states none. */
export function countOnLine(line: TextLine, en: RegExp, ar: RegExp): number | null {
  if (!isTitle(line) || KEY_LIST.test(line.folded) || LEGEND_ROW.test(line.folded) || LABEL_ROW.test(line.folded)) return null;
  if (HALF_COUNT.test(line.folded)) return null;
  const latin = en.exec(line.folded)?.[1];
  let count: number | null = null;
  if (latin) count = WORD_NUMBERS[latin] ?? Number(latin);
  else {
    const arabic = ar.exec(line.folded);
    if (arabic?.[1]) count = MODEL_WORDS.test(line.folded) ? null : Number(arabic[1]);
    else if (arabic) count = ARABIC_COUNTS[(arabic[2] ?? arabic[3] ?? arabic[4] ?? '').replace(/\s+/g, ' ')] ?? null;
  }
  return count !== null && count <= MAX_STATED_ROOMS ? count : null;
}

/** The bedrooms a title states: a studio states none at all. */
export const bedroomsOnLine = (line: TextLine): number | null => (STUDIO.test(line.folded) && !BEDS_EN.test(line.folded) ? 0 : countOnLine(line, BEDS_EN, BEDS_AR));

/** Titles first: the largest short line that states a value wins. Prose is never a title. */
export function readByTitle<T>(lines: readonly TextLine[], read: (line: TextLine) => T | null): PrintedValue<T> | null {
  for (const line of [...lines].filter(isTitle).sort((a, b) => b.size - a.size)) {
    const value = read(line);
    if (value !== null) return { value, printed: printed(line), box: line.box };
  }
  return null;
}

/** The app's unit_type option a line names, if any. */
export const kindOnLine = (line: TextLine): string | null => KINDS.find(([re]) => re.test(line.folded))?.[1] ?? null;

/** A line that is nothing but a figure with an area unit ("1,420 GSF"). */
const BARE_AREA_LINE = new RegExp(`^(?:${FIGURE})\\s*${ANY_UNIT}$`);

/** Brochure cards: a label over a big figure. "Villa Type" over "A1", "Number of Units" over "40",
 *  "Total Area" over "476" with "Square Meter" under it, "Plot Area" over "520". */
const CARD_TYPE = /^(?:(?:VILLA|UNIT|APARTMENT|HOUSE|FLAT)\s+)?TYPE$|^(?:نوع|طراز)\s*(?:ال)?(?:فيلا|فله|وحده|شقه)$|^(?:ال)?نموذج$/;
const CARD_COUNT = /^(?:NUMBER|NO\.?|TOTAL\s+NUMBER)\s+OF\s+(?:UNITS?|VILLAS?|APARTMENTS?|HOMES?)$|^(?:UNITS?|VILLAS?)\s+COUNT$|^عدد\s+(?:ال)?(?:وحدات|فلل|شقق)$/;
const CARD_UNIT_LINE = /^(?:SQUARE\s+METERS?|SQ\.?\s*M\.?|SQM|M2|M²|متر\s*مربع|م2|م²)$/;
const CARD_CODE = /^[A-Z]{1,3}\d{0,3}$|^\d{1,2}[A-Z]{1,2}$/;
/** A card's figure stands alone on its line: "0 1883" is two cells of a table row, not one figure. */
const CARD_FIGURE = new RegExp(`^(?:${TIGHT_FIGURE})$`);

/** The line that sits right under a card's label: the big figure starts a little to the right of its small label. */
const CARD_SIDE_PT = 60;
function cardBelow(lines: readonly TextLine[], label: TextLine): TextLine | null {
  const h = label.box.y1 - label.box.y0;
  return lines
    .filter((line) => line !== label && line.box.y0 >= label.box.y1 - 2 && line.box.y0 - label.box.y1 <= 2 * h)
    .filter((line) => line.box.x0 <= label.box.x1 + CARD_SIDE_PT && line.box.x1 >= label.box.x0 - CARD_SIDE_PT)
    .sort((a, b) => a.box.y0 - b.box.y0)[0] ?? null;
}

interface StatCards {
  model: PrintedValue<string> | null;
  unitCount: PrintedValue<number> | null;
  area: PrintedArea | null;
  plotArea: PrintedValue<number> | null;
}

export function readStatCards(lines: readonly TextLine[]): StatCards {
  const cards: StatCards = { model: null, unitCount: null, area: null, plotArea: null };
  for (const label of lines) {
    // A bilingual card sets the Arabic label on the same line ("Number of Units عدد الوحدات").
    const text = label.folded.replace(/[؀-ۿ][؀-ۿ\s]*$/, '').trim();
    const below = cardBelow(lines, label);
    if (!below) continue;
    const value = below.folded.trim();
    const printed = `${label.text} ${below.text}`.slice(0, 120);
    if (CARD_TYPE.test(text) && CARD_CODE.test(value) && !cards.model) cards.model = { value, printed, box: below.box };
    else if (CARD_COUNT.test(text) && /^\d{1,4}$/.test(value) && !cards.unitCount) cards.unitCount = { value: Number(value), printed, box: below.box };
    else if (CARD_FIGURE.test(value)) {
      // A bare figure counts as an area only with its unit printed under it (a range's other
      // end may stand between: "520" over "to" over "760" over "Square Meter") or in the label.
      const underneath: TextLine[] = [];
      for (let line = cardBelow(lines, below); line && underneath.length < 3; line = cardBelow(lines, line)) underneath.push(line);
      const unitUnder = underneath.some((line) => CARD_UNIT_LINE.test(line.folded.trim()));
      const labelUnit = new RegExp(ANY_UNIT).exec(text)?.[0] ?? null;
      if (!unitUnder && !labelUnit) continue;
      const printedFigure = parseFigure(value);
      if (printedFigure === null) continue;
      // "Total Area (Sq.ft)" over "1,883": square feet, converted.
      const sqft = !unitUnder && labelUnit !== null && IS_FT_UNIT.test(labelUnit);
      const figure = sqft ? toM2(printedFigure, 'ft2') : printedFigure;
      if (figure < 10 || figure > 100_000) continue;
      const kind = AREA_LABELS.find((l) => l.re.test(text))?.kind;
      if (kind === 'plot' && !cards.plotArea) cards.plotArea = { value: figure, printed, box: below.box };
      else if (kind && kind !== 'plot' && !cards.area && !SUMMARY_AREA.test(text) && !NOT_UNIT_AREA.test(text)) {
        cards.area = { value: figure, kind, scope: 'unit', printed, box: below.box, ...(sqft ? { convertedFrom: 'sqft' as const } : {}) };
      }
    }
  }
  return cards;
}

/** An American sheet writes the unit's area under its number with no label at all:
 *  "UNIT 2" over "1,420 GSF". Only a line holding nothing but that figure counts. */
function areaUnderCode(lines: readonly TextLine[], code: UnitSheetFacts['code']): PrintedArea | null {
  const line = code ? lines.find((l) => l.box === code.box) : undefined;
  if (!line) return null;
  const beside = figureBeside(lines, line, 10, 5000);
  if (!beside || !BARE_AREA_LINE.test(beside.line.folded.trim())) return null;
  const area: PrintedArea = { value: beside.figure.value, kind: 'area', scope: 'unit', printed: `${printed(line)} ${printed(beside.line)}`.slice(0, 120), box: beside.line.box };
  if (beside.figure.unit === 'ft2') area.convertedFrom = 'sqft';
  if (beside.figure.range) area.range = true;
  return area;
}

export function readUnitSheet(items: readonly TextItem[]): UnitSheetFacts {
  const lines = textLines(items);
  const areaLines = new Set(lines.filter((line) => AREA_LABELS.some((l) => l.re.test(line.folded))));
  const codes = readCodes(lines);
  const areas = readAreas(lines);
  const cards = readStatCards(lines);
  if (!areas.area) areas.area = areaUnderCode(lines, codes.code) ?? cards.area;
  if (!areas.plotArea) areas.plotArea = cards.plotArea;
  const statedAreas = areas.statedAreas ?? [];
  if (areas.area && !statedAreas.includes(areas.area)) statedAreas.push(areas.area);
  return {
    ...codes,
    ...areas,
    statedAreas,
    ...readFloors(lines),
    kind: readByTitle(lines, kindOnLine),
    model: readByTitle(lines, (line) => {
      if (areaLines.has(line)) return null;
      const arabic = MODEL_AR.exec(line.folded)?.[0];
      if (arabic) return arabic;
      return MODEL_EN.exec(line.folded)?.[1] ?? null;
    }) ?? cards.model,
    bedrooms: readByTitle(lines, bedroomsOnLine),
    bathrooms: readByTitle(lines, (line) => countOnLine(line, BATHS_EN, BATHS_AR)),
    unitCount: cards.unitCount,
  };
}

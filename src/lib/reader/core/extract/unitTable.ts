/**
 * Reads a table of units from a page's text: a schedule of accommodation, a
 * housing quality assessment, a developer's unit list, a price list typed as
 * text. A header row names the columns (unit number, type, floor, area,
 * bedrooms, price, status) and every row below with a unit number is a unit.
 *
 * Cells are placed by position: each item on a row belongs to the column
 * whose header stands over it. Nothing is read from a column the header does
 * not name, and an area column that states a required minimum rather than the
 * unit's own figure is left alone.
 */
import type { Box, PageData, TextItem } from '../types.ts';
import { normalizeText, parseAmount } from '../text/normalize.ts';
import { areaFigures, bedroomsOnLine, floorOfNumber, floorsOnLine, type TextLine } from './unitSheet.ts';
import { floorOfCode, type NamedUnit } from './unitList.ts';
import { floorOption, kindOption } from '../shared/model.ts';

type Role = 'code' | 'type' | 'floor' | 'block' | 'area' | 'bedrooms' | 'bathrooms' | 'price' | 'status';

/** What a header cell means, by its words. Order matters: the first match wins. */
const ROLES: ReadonlyArray<[Role, RegExp]> = [
  ['code', /UNIT\s*(?:NUMBER|NO\.?|#|REF|CODE|ID)|^UNIT$|^(?:APT|APARTMENT|FLAT|VILLA|PLOT)\.?\s*(?:NUMBER|NO\.?|#)?$|رقم\s*(?:الوحده|الشقه|الفيلا)|^(?:الوحده|الشقه|الفيلا)$/],
  ['type', /UNIT\s*(?:NAME|TYPE)|^TYPE$|^MODEL$|UNIT\s*MODEL|^(?:ال)?نموذج$|^(?:ال)?نوع$|نوع\s*الوحده|^DESCRIPTION$|^BED(?:ROOM)?\s*TYPE$|^USE$|^USAGE$|^CATEGORY$|^(?:ال)?استخدام$/],
  ['floor', /^FLOOR(?:\s*(?:LEVEL|NO\.?))?$|^LEVEL$|^STOREY$|^(?:ال)?دور$|^(?:ال)?طابق$/],
  ['block', /^BLOCK$|^BUILDING$|^TOWER$|^BLDG\.?$|^(?:ال)?عماره$|^(?:ال)?مبني$|^(?:ال)?برج$/],
  ['bedrooms', /^(?:NO\.?\s*OF\s*)?BED(?:ROOM)?S?$|^BR$|^BEDS?\s*\/?\s*BR$|غرف\s*(?:ال)?نوم/],
  ['bathrooms', /^(?:NO\.?\s*OF\s*)?BATH(?:ROOM)?S?$|^WC$|^TOILETS?$|دورات\s*(?:ال)?مياه|^حمامات$/],
  // «الأسعار» (prices) comes out of PDFs as «األسعار» (the lam-alef ligature split), folded «االسعار».
  ['price', /PRICE|^SAR$|^AED$|^(?:ال)?سعر|^(?:ا?ال)?اسعار$|ريال/],
  ['status', /^STATUS$|AVAILABILITY|^(?:ال)?حاله$/],
  ['area', /AREA|^GIA$|^NIA$|SQ\.?\s*M|SQM|SQ\.?\s*FT|^(?:ال)?مساحه/],
];
/** An area column that is not the unit's own area: a standard's minimum, one room, the balcony. */
const NOT_UNIT_AREA_HEADER = /REQUIRED|MINIMUM|\bMIN\b|STANDARD|BALCON|TERRACE|AMENITY|GARDEN|PRIVATE|COMMUNAL|PLOT|LAND|CARPET|BUILT[\s-]*UP\s*%|BEDROOM|LIVING|KITCHEN|DINING|STORAGE|STORE|\bAGG\b|مطلوب|حد\s*ادني|بلكون|شرفه|حديقه|غرفه|مطبخ|تخزين/;
/** Header words printed one item at a time ("Apt." "No.") are one cell when this close, in heights;
 *  neighbouring columns ("Required" | "Achieved") stand at least a height apart. */
const HEADER_WORD_GAP = 0.6;
/** The unit a column header states for its bare figures ("Area (sq.ft.)"). */
const HEADER_FT = /SQ\.?\s*F(?:EE)?T|SQFT|\bS\.?F\.?\b|FT2|FT²|قدم/;
const HEADER_M = /SQ\.?\s*M(?:TRS?|TS|ETRES?|ETERS?)?\b|SQM|\bM2\b|M²|متر/;
/** A header cell must be short: a sentence with "area" in it heads nothing. */
const HEADER_CHARS = 36;
const MIN_ROWS = 2;
/** Rows further apart than this many row heights belong to another table. */
const ROW_GAP = 4;
/** A line over a table that titles the sheet rather than a column. */
const TITLE_ROW = /\bPLANS?\b|SCHEDULE|ASSESSMENT|DRAWING|SHEET|مخطط|جدول/;
/** A unit number or code: letters, digits and the usual separators, never a list marker like "1." nor a cut "2-". */
const CODE_TOKEN = /^[A-Z0-9](?:[A-Z0-9_.\-/()*]{0,18}[A-Z0-9)*])?$/;
/** A column that counts units ("UNITS", "NO. OF SHOPS") heads a building program, not a unit list. */
const COUNT_HEADER = /^(?:NO\.?|NUMBER|#|TOTAL)?\s*(?:OF\s*)?(?:UNITS|APARTMENTS|FLATS|VILLAS|SHOPS|OFFICES|HOMES)$|^عدد\s/;
const LIST_MARKER = /^\d{1,2}[.)]$/;
const STATUS_WORDS: ReadonlyArray<[RegExp, 'available' | 'reserved' | 'sold']> = [
  [/SOLD|مباع|تم\s*البيع/, 'sold'],
  [/RESERVED|BOOKED|\bON\s*HOLD\b|^HOLD$|محجوز/, 'reserved'],
  [/AVAILABLE|متاح|متوفر/, 'available'],
];
/** "2B4P" (two bedrooms, four persons), the type code of Irish and British schedules. */
const BED_PERSON = /^(\d)B\d{1,2}P/;
/** "Block D - 02 Floor Level", "01 Floor Level": the number before the word. */
const FLOOR_BEFORE = /(?<![\d.])(\d{1,2})\s+FLOOR\s+LEVEL\b|(?<![\d.])(\d{1,2})\s+FLOOR$/;

interface Column {
  role: Role;
  x0: number;
  x1: number;
  header: string;
}

interface Cell {
  text: string;
  folded: string;
  box: Box;
}

const upright = (item: TextItem): boolean => Math.abs(item.angle) < 10 || Math.abs(Math.abs(item.angle) - 180) < 10;
const centreX = (box: Box): number => (box.x0 + box.x1) / 2;
const centreY = (box: Box): number => (box.y0 + box.y1) / 2;
const height = (box: Box): number => box.y1 - box.y0;

const fold = (text: string): string => normalizeText(text).toUpperCase().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');

function roleOf(text: string): Role | null {
  if (COUNT_HEADER.test(text.trim())) return null;
  const folded = fold(text).replace(/\s+/g, ' ').trim();
  if (folded.length > HEADER_CHARS) return null;
  for (const [role, re] of ROLES) {
    if (!re.test(folded)) continue;
    if (role === 'area' && NOT_UNIT_AREA_HEADER.test(folded)) return null;
    if (role === 'bedrooms' && /SPACES?/.test(folded)) return null;
    return role;
  }
  return null;
}

/** Items grouped into rows by baseline, each row's cells left to right. */
export function rowsOf(items: readonly TextItem[]): Cell[][] {
  const sorted = items.filter(upright).map((item) => ({ item, cy: centreY(item.box), h: height(item.box) })).sort((a, b) => a.cy - b.cy || a.item.box.x0 - b.item.box.x0);
  const rows: Array<{ cy: number; h: number; cells: Cell[] }> = [];
  for (const { item, cy, h } of sorted) {
    const last = rows[rows.length - 1];
    const text = normalizeText(item.str);
    const cell: Cell = { text, folded: fold(text), box: item.box };
    if (last && Math.abs(cy - last.cy) < Math.max(h, last.h) * 0.6) last.cells.push(cell);
    else rows.push({ cy, h, cells: [cell] });
  }
  return rows.map((row) => row.cells.sort((a, b) => a.box.x0 - b.box.x0));
}

/** The header cells of a table: wrapped headers ("Unit Area" over "Achieved") read as one cell per column. */
export function headerColumns(rows: readonly Cell[][], start: number): { columns: Column[]; bottom: number; end: number } | null {
  const band: Cell[] = [];
  let bottom = -Infinity;
  let end = start;
  const h = Math.max(...rows[start]!.map((c) => height(c.box)));
  // A wrapped header runs to five rows ("Unit Area" over "Achieved", under a title).
  for (let i = start; i < rows.length && i < start + 6; i++) {
    const row = rows[i]!;
    const top = Math.min(...row.map((c) => c.box.y0));
    if (band.length && top - bottom > h * 1.2) break;
    // Words of one header printed as separate items are joined back into their cell.
    const cells: Cell[] = [];
    let cell: Cell | null = null;
    for (const next of row) {
      if (cell && next.box.x0 - cell.box.x1 <= HEADER_WORD_GAP * Math.max(height(cell.box), height(next.box))) {
        cell = { text: `${cell.text} ${next.text}`, folded: `${cell.folded} ${next.folded}`, box: { x0: cell.box.x0, y0: Math.min(cell.box.y0, next.box.y0), x1: next.box.x1, y1: Math.max(cell.box.y1, next.box.y1) } };
        continue;
      }
      if (cell) cells.push(cell);
      cell = { ...next };
    }
    if (cell) cells.push(cell);
    // A row of figures is the table's first data row, not more of its header.
    if (cells.some((c) => /^\d+(?:[.,]\d+)?$/.test(c.text.trim()))) break;
    // A sheet title over the header ("5th FLOOR PLAN", "BLOCK D1 - HOUSING QUALITY ASSESSMENT
    // SCHEDULE") spans several columns and would merge them: it is left out of the band.
    if (cells.length === 1 && (TITLE_ROW.test(cells[0]!.folded) || cells[0]!.text.length >= 25)) {
      bottom = Math.max(bottom, ...row.map((c) => c.box.y1));
      end = i;
      continue;
    }
    band.push(...cells);
    bottom = Math.max(bottom, ...row.map((c) => c.box.y1));
    end = i;
  }
  if (!band.length) return null;
  // Cells stacked over one another are one column header.
  const stacks: Array<{ cells: Cell[]; x0: number; x1: number }> = [];
  for (const cell of band.sort((a, b) => a.box.x0 - b.box.x0)) {
    const stack = stacks.find((s) => Math.min(s.x1, cell.box.x1) - Math.max(s.x0, cell.box.x0) > Math.min(s.x1 - s.x0, cell.box.x1 - cell.box.x0) * 0.4);
    if (stack) {
      stack.cells.push(cell);
      stack.x0 = Math.min(stack.x0, cell.box.x0);
      stack.x1 = Math.max(stack.x1, cell.box.x1);
    } else stacks.push({ cells: [cell], x0: cell.box.x0, x1: cell.box.x1 });
  }
  const headed = stacks.map((stack) => {
    const text = stack.cells.sort((a, b) => a.box.y0 - b.box.y0).map((c) => c.text).join(' ');
    return { stack, text, role: roleOf(text) };
  });
  const roles = new Set(headed.map((s) => s.role).filter((r): r is Role => r !== null));
  // A unit number beside an area, a type, a price or a bedroom count is a list of units; a number alone is not.
  if (!roles.has('code') || roles.size < 2 || !['area', 'type', 'price', 'bedrooms'].some((r) => roles.has(r as Role))) return null;
  // Column edges fall halfway between neighbouring headers. A header that means
  // nothing to the reader still keeps its column, so its cells go nowhere.
  const ordered = [...headed].sort((a, b) => a.stack.x0 - b.stack.x0);
  const columns: Column[] = [];
  ordered.forEach((s, i) => {
    if (!s.role) return;
    const previous = ordered[i - 1];
    const next = ordered[i + 1];
    columns.push({
      role: s.role,
      header: s.text,
      x0: previous ? (previous.stack.x1 + s.stack.x0) / 2 : s.stack.x0 - 40,
      x1: next ? (s.stack.x1 + next.stack.x0) / 2 : s.stack.x1 + 40,
    });
  });
  return { columns, bottom, end };
}

function cellsByRole(row: readonly Cell[], columns: readonly Column[]): Map<Role, Cell[]> {
  const out = new Map<Role, Cell[]>();
  for (const cell of row) {
    const x = centreX(cell.box);
    const column = columns.find((c) => x >= c.x0 && x < c.x1);
    if (!column) continue;
    out.set(column.role, [...(out.get(column.role) ?? []), cell]);
  }
  return out;
}

const joined = (cells: readonly Cell[] | undefined): string | null => (cells?.length ? cells.map((c) => c.text).join(' ').trim() || null : null);

function floorOfCell(text: string | null): string | null {
  if (!text) return null;
  const line: TextLine = { text, folded: fold(text), box: { x0: 0, y0: 0, x1: 1, y1: 1 }, size: 10 };
  const named = floorsOnLine(line);
  if (named.length === 1) return named[0]!;
  const before = FLOOR_BEFORE.exec(line.folded);
  if (before) return floorOfNumber(Number(before[1] ?? before[2]));
  const bare = /^L?(\d{1,2})$/.exec(line.folded.trim());
  if (bare) return floorOfNumber(Number(bare[1]));
  const word = /^(GROUND|FIRST|SECOND|THIRD|G|GF|LG|UG|MEZZ(?:ANINE)?|ROOF|PENTHOUSE)$/.exec(line.folded.trim())?.[1];
  const words: Record<string, string> = { GROUND: 'ارضي', G: 'ارضي', GF: 'ارضي', FIRST: 'اول', SECOND: 'ثاني', THIRD: 'ثالث', ROOF: 'الروف', PENTHOUSE: 'الروف', MEZZ: 'ميزانين', MEZZANINE: 'ميزانين' };
  if (word && words[word]) return words[word]!;
  // A floor the app does not know is kept as printed, so the row is flagged rather than left without one (release review RV-5).
  return floorOption(text.trim());
}

function bedroomsOfCell(text: string | null, typeText: string | null): number | null {
  const whole = text ? /^\s*(\d{1,2})(?:\s|$)/.exec(text)?.[1] : null;
  if (whole) return Number(whole);
  if (text && /^(?:STUDIO|استوديو)$/i.test(text.trim())) return 0;
  if (typeText) {
    const persons = BED_PERSON.exec(fold(typeText));
    if (persons) return Number(persons[1]);
    const line: TextLine = { text: typeText, folded: fold(typeText), box: { x0: 0, y0: 0, x1: 1, y1: 1 }, size: 10 };
    return bedroomsOnLine(line);
  }
  return null;
}

function statusOfCell(text: string | null): NamedUnit['status'] {
  if (!text) return null;
  const folded = fold(text);
  // "Not available" / «غير متاح» says only that it is not for sale: no status is guessed (business review M1).
  if (/غير\s*(?:متاح|متوفر)|NOT\s*AVAILABLE|UNAVAILABLE/.test(folded)) return null;
  return STATUS_WORDS.find(([re]) => re.test(folded))?.[1] ?? null;
}

/** Every unit a page's tables list, with the row it came from. */
export function readUnitTables(page: PageData, used: Set<TextItem>): NamedUnit[] {
  const out: NamedUnit[] = [];
  const rows = rowsOf(page.text);
  let i = 0;
  while (i < rows.length) {
    const header = headerColumns(rows, i);
    if (!header) {
      i++;
      continue;
    }
    const { columns, bottom, end } = header;
    const units: NamedUnit[] = [];
    let last = bottom;
    let j = end + 1;
    for (; j < rows.length; j++) {
      const row = rows[j]!;
      const top = Math.min(...row.map((c) => c.box.y0));
      const h = Math.max(...row.map((c) => height(c.box)));
      if (top - last > h * ROW_GAP) break;
      last = Math.max(...row.map((c) => c.box.y1));
      // A header repeated further down restarts the table with the same columns.
      if (row.some((c) => roleOf(c.text) === 'code' && !/\d/.test(c.text))) continue;
      const cells = cellsByRole(row, columns);
      const code = joined(cells.get('code'))?.replace(/\s+/g, '').replace(/\*+$/, '');
      if (!code || !CODE_TOKEN.test(code) || !/\d/.test(code) || LIST_MARKER.test(code)) continue;
      const typeText = joined(cells.get('type'));
      const areaText = joined(cells.get('area'));
      const areaHeader = columns.find((c) => c.role === 'area')?.header ?? '';
      // A bare figure takes the unit its column header states.
      const headerUnit: 'ft2' | 'm2' | null = HEADER_FT.test(fold(areaHeader)) ? 'ft2' : HEADER_M.test(fold(areaHeader)) ? 'm2' : null;
      const figures = areaText ? areaFigures(fold(areaText)).map((f) => (f.unit === null && headerUnit ? { ...f, unit: headerUnit, value: headerUnit === 'ft2' ? Math.round(f.value * 0.09290304 * 100) / 100 : f.value } : f)) : [];
      const area = figures.find((f) => f.value >= 10 && f.value <= 5000) ?? null;
      const priceText = joined(cells.get('price'));
      const price = priceText ? parseAmount(priceText.replace(/[^\d.,]/g, '')) : null;
      const kindText = typeText ?? joined(cells.get('code')) ?? '';
      const kindLine: TextLine = { text: kindText, folded: fold(kindText), box: { x0: 0, y0: 0, x1: 1, y1: 1 }, size: 10 };
      const kind = /APARTMENT|APT|FLAT|VILLA|TOWNHOUSE|DUPLEX|PENTHOUSE|STUDIO|شقه|فيلا|دوبلكس|تاون/.test(kindLine.folded) ? kindOption(kindText) : null;
      const bathroomsText = joined(cells.get('bathrooms'));
      const bathrooms = bathroomsText ? /^\s*(\d{1,2})(?:\s|$)/.exec(bathroomsText)?.[1] : null;
      units.push({
        building: joined(cells.get('block'))?.replace(/^(?:BLOCK|BUILDING|TOWER|BLDG\.?)\s*/i, '') ?? null,
        code,
        floor: floorOfCell(joined(cells.get('floor'))) ?? floorOfCode(code),
        model: typeText,
        kind,
        bedrooms: bedroomsOfCell(joined(cells.get('bedrooms')), typeText),
        bathrooms: bathrooms ? Number(bathrooms) : null,
        areaM2: area?.value ?? null,
        areaPrinted: area ? `${columns.find((c) => c.role === 'area')?.header ?? 'Area'}: ${areaText}` : null,
        price: price !== null && price > 0 ? price : null,
        // Price lists without a status column write the status in the price cell («الوحدة مباعة», "SOLD").
        status: statusOfCell(joined(cells.get('status'))) ?? (price === null ? statusOfCell(priceText) : null),
        printed: row.map((c) => c.text).join(' | ').slice(0, 160),
        box: { x0: Math.min(...row.map((c) => c.box.x0)), y0: Math.min(...row.map((c) => c.box.y0)), x1: Math.max(...row.map((c) => c.box.x1)), y1: Math.max(...row.map((c) => c.box.y1)) },
        source: 'table',
        notes: [...(area?.unit === 'ft2' ? ['area_converted_from_sqft'] : []), ...(area?.range ? ['area_range_printed'] : [])],
        perFloor: false,
      });
    }
    // A table that prints the same unit number on several floors ("Floor 40 | Unit 1", "Floor 39 | Unit 1",
    // as some tower price lists do) numbers each floor from 1 again: those are different homes, so their
    // floor becomes part of who they are. A code printed once keeps matching other files by the code alone.
    // Only a table numbered that way throughout counts: when most rows share their number with another floor.
    // One number on two floors in an otherwise unique list may be one duplex, so it stays one row, flagged.
    const idOf = (u: NamedUnit) => `${u.building ?? ''}|${u.code}`;
    const floorsOf = new Map<string, Set<string>>();
    for (const u of units) if (u.floor) floorsOf.set(idOf(u), (floorsOf.get(idOf(u)) ?? new Set()).add(u.floor));
    const repeats = (u: NamedUnit) => (floorsOf.get(idOf(u))?.size ?? 0) > 1;
    const byFloor = units.filter(repeats).length * 2 > units.length;
    for (const u of units) {
      if (!repeats(u)) continue;
      // A repeated number without its floor cannot be told apart: a person decides which floor it is.
      if (byFloor && u.floor) u.perFloor = true;
      else u.notes.push('number_repeats_by_floor');
    }
    if (units.length >= MIN_ROWS) {
      out.push(...units);
      for (const row of rows.slice(end + 1, j)) for (const cell of row) for (const item of page.text) if (item.box === cell.box) used.add(item);
    }
    i = Math.max(j, i + 1);
  }
  return out;
}

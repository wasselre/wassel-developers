/**
 * Turns what was read from every page into proposed units.
 *
 * Four shapes of source exist so far: a "layout per unit" sheet lists the exact
 * apartments of a type; a site plan with floor sheets gives plots and what
 * stands on each; a sheet of one home with no type set around it (a developer's
 * per-unit export) is that unit; and rows the AI read off a list or a picture.
 * Values keep their evidence; gaps stay empty and are flagged, because legal
 * papers alone never carry a price, and nothing is guessed.
 */
import type { Evidence, Explanation, PageRoute } from './types.ts';
import { differs } from './shared/disagree.ts';
import type { AreaEvidence, AreaReading, RoomMeasurement } from './shared/areas.ts';
import { isVoidLabel, twinKinds, type Room } from './geometry/rooms.ts';
import type { PageResult, VisionCounts, VisionUnit } from './pipeline.ts';

/** A price taken from the table's price column (core/priceColumn.ts): a note when area × price per m² confirms it,
 *  a flag for a person when it does not. */
const priceColumnNotes = (row: VisionUnit): string[] => [
  ...(row.price_from_column === 'checked' ? ['price_from_column'] : row.price_from_column === 'unchecked' ? ['price_column_unchecked'] : []),
  // the area checked against the page text (core/areaCheck.ts): replaced = a note, not printed = a flag
  ...(row.area_check === 'from_text' ? ['area_page_vs_ai'] : row.area_check === 'not_in_text' ? ['area_not_in_page_text'] : []),
];
import type { FloorFacts } from './extract/floorPlan.ts';
import { floorOfNumber, type PrintedValue, type UnitSheetFacts } from './extract/unitSheet.ts';
import { floorOfCode } from './extract/unitList.ts';
import { fileOfPlan, floorOption, kindOption, ROOM_COMPONENTS, type UnitData } from './shared/model.ts';

export interface SourcePage {
  fileId: string;
  page: PageResult;
  /** The file's name as uploaded: a developer's per-unit export is named after its unit. */
  fileName?: string;
  pageCount?: number;
}

export interface Proposal {
  naturalKey: string;
  data: UnitData;
  evidence: Record<string, Evidence[]>;
  conflicts: string[];
}

interface Levels {
  ground?: SourceFloor;
  first?: SourceFloor;
  second?: SourceFloor;
  roof?: SourceFloor;
}

interface SourceFloor {
  fileId: string;
  pageNumber: number;
  floor: FloorFacts;
  counted: Counted;
  /** The area the sheet prints for what it shows, which beats a measured one. */
  printedArea: PrintedValue<number> | null;
}

const LEVEL_FLOOR = { ground: 'ارضي', first: 'اول', second: 'ثاني', roof: 'الروف' } as const;
const LEVELS = ['ground', 'first', 'second', 'roof'] as const;

const round2 = (value: number): number => Math.round(value * 100) / 100;

interface Counted {
  bedrooms: number;
  toilets: number;
  bedsPrinted: string;
  toiletsPrinted: string;
  /** The same lines in the app's words, for the screen. */
  bedsExplain: Explanation[];
  toiletsExplain: Explanation[];
  route: PageRoute;
  notes: string[];
}

/** Where a base room count came from, for its evidence line. */
type CountSource = 'labels' | 'stated';

const COUNT_WORDING: Record<CountSource, { beds: (n: number) => string; toilets: (n: number) => string }> = {
  labels: { beds: (n) => `${n} bedroom labels on the plan`, toilets: (n) => `${n} W.C labels on the plan` },
  stated: { beds: (n) => `${n} bedrooms as the sheet states`, toilets: (n) => `${n} bathrooms as the sheet states` },
};
const COUNT_EXPLAIN: Record<CountSource, { beds: (n: number) => Explanation[]; toilets: (n: number) => Explanation[] }> = {
  labels: { beds: (n) => [{ key: 'bedroomLabels', values: { n } }], toilets: (n) => [{ key: 'toiletLabels', values: { n } }] },
  stated: { beds: (n) => [{ key: 'bedroomsStated', values: { n } }], toilets: (n) => [{ key: 'bathroomsStated', values: { n } }] },
};
/** What the AI's count was compared with, in its evidence line. */
const baseWording = (n: number, source: CountSource): string =>
  (source === 'labels' ? (n ? `${n} labelled` : 'none labelled') : n ? `${n} stated` : 'none stated');
const baseExplain = (n: number, source: CountSource): Explanation =>
  ({ key: source === 'labels' ? (n ? 'labelled' : 'noneLabelled') : n ? 'stated' : 'noneStated', values: { n } });

/**
 * A label proves a room, but rooms can go unlabelled, so the AI's count fills
 * the gap when it is higher. A lower AI count never removes a labelled room;
 * it is noted for a person instead.
 */
export function countedRooms(labels: { bedrooms: number; toilets: number }, ai: VisionCounts | null | undefined, source: CountSource = 'labels'): Counted {
  const wording = COUNT_WORDING[source];
  const out: Counted = {
    bedrooms: labels.bedrooms,
    toilets: labels.toilets,
    bedsPrinted: wording.beds(labels.bedrooms),
    toiletsPrinted: wording.toilets(labels.toilets),
    bedsExplain: COUNT_EXPLAIN[source].beds(labels.bedrooms),
    toiletsExplain: COUNT_EXPLAIN[source].toilets(labels.toilets),
    route: source === 'labels' ? 'vector' : 'text',
    notes: [],
  };
  if (!ai) {
    // Plans label some toilets and draw others, so a low count needs a look.
    if (source === 'labels' && labels.bedrooms >= 2 && labels.toilets <= 1) out.notes.push('few_toilet_labels');
    return out;
  }
  if (ai.bathrooms > labels.toilets) {
    out.toilets = ai.bathrooms;
    out.toiletsPrinted = `${ai.bathrooms} bathrooms counted by AI on the plan (${baseWording(labels.toilets, source)})`;
    out.toiletsExplain = [{ key: 'bathroomsByAi', values: { n: ai.bathrooms } }, baseExplain(labels.toilets, source)];
    out.route = 'vision';
    out.notes.push('rooms_counted_by_ai');
  } else if (ai.bathrooms < labels.toilets) {
    out.notes.push('room_count_disagrees');
  }
  if (ai.bedrooms > labels.bedrooms) {
    out.bedrooms = ai.bedrooms;
    out.bedsPrinted = `${ai.bedrooms} bedrooms counted by AI on the plan (${baseWording(labels.bedrooms, source)})`;
    out.bedsExplain = [{ key: 'bedroomsByAi', values: { n: ai.bedrooms } }, baseExplain(labels.bedrooms, source)];
    out.route = 'vision';
    if (!out.notes.includes('rooms_counted_by_ai')) out.notes.push('rooms_counted_by_ai');
  } else if (ai.bedrooms < labels.bedrooms && !out.notes.includes('room_count_disagrees')) {
    out.notes.push('room_count_disagrees');
  }
  return out;
}

/**
 * Labels and a count stated in words on the sheet ("Three Bedroom Villa") are
 * both lower bounds: the higher one is the base the AI's count may raise. A
 * stated number below the labels is noted, never silently dropped.
 */
function sheetRooms(floor: FloorFacts, unit: UnitSheetFacts | null | undefined, ai: VisionCounts | null | undefined): Counted {
  const labels = floor.counts;
  const stated = { bedrooms: unit?.bedrooms?.value ?? null, toilets: unit?.bathrooms?.value ?? null };
  const base = { bedrooms: Math.max(labels.bedrooms, stated.bedrooms ?? 0), toilets: Math.max(labels.toilets, stated.toilets ?? 0) };
  const fromStated = (stated.bedrooms ?? -1) > labels.bedrooms || (stated.toilets ?? -1) > labels.toilets;
  const counted = countedRooms(base, ai, fromStated ? 'stated' : 'labels');
  if (fromStated) {
    if ((stated.bedrooms ?? -1) <= labels.bedrooms) {
      counted.bedsPrinted = COUNT_WORDING.labels.beds(labels.bedrooms);
      counted.bedsExplain = COUNT_EXPLAIN.labels.beds(labels.bedrooms);
    }
    if ((stated.toilets ?? -1) <= labels.toilets) {
      counted.toiletsPrinted = COUNT_WORDING.labels.toilets(labels.toilets);
      counted.toiletsExplain = COUNT_EXPLAIN.labels.toilets(labels.toilets);
    }
  }
  const understated = (stated.bedrooms !== null && stated.bedrooms < labels.bedrooms) || (stated.toilets !== null && stated.toilets < labels.toilets);
  if (understated && !counted.notes.includes('room_count_disagrees')) counted.notes.push('room_count_disagrees');
  return counted;
}

const pageSize = (page: PageResult): { pageWidth: number; pageHeight: number } => ({
  pageWidth: (page.inventory.widthMm * 72) / 25.4,
  pageHeight: (page.inventory.heightMm * 72) / 25.4,
});

/** Enriched source facts are separate from the legacy scalar and retain their own provenance. */
const AREA_EXPLAIN = 'sourceAreaReading';
const ROOM_EXPLAIN = 'measuredRoomGeometry';

function enrichSourceFacts(proposal: Proposal, source: SourcePage): void {
  const fileId = source.fileId;
  const page = source.page.pageNumber;
  const facts = source.page.unit;
  const key = proposal.naturalKey;
  const sourceId = `${fileId}-p${page}`;
  const readings = new Map<string, AreaReading>();
  const addReading = (reading: AreaReading): void => {
    const previous = readings.get(reading.id);
    if (!previous) readings.set(reading.id, reading);
    else if (previous.method === 'stated' && reading.method === 'measured') readings.set(reading.id, reading);
  };
  for (const [index, area] of (facts?.statedAreas ?? []).entries()) {
    addReading({
      // statedAreas held only unit-scoped readings before scope was added to persisted facts.
      id: `${key}-area-${sourceId}-${area.kind}-${index}`, unitId: key, kind: area.kind, scope: area.scope ?? 'unit', method: 'stated', value: area.value,
      printed: area.printed, fileId, page, box: area.box,
      evidence: [{ key: AREA_EXPLAIN, values: { method: 'stated', kind: area.kind } }],
    });
  }
  if (!facts?.area && source.page.layout?.areaM2 !== null && source.page.layout?.areaM2 !== undefined) addReading({
    id: `${key}-area-${sourceId}-layout`, unitId: key, kind: 'area', scope: 'unit', method: 'stated', value: source.page.layout.areaM2,
    printed: source.page.layout.areaPrinted ?? `${source.page.layout.areaM2} m²`, fileId, page, box: source.page.layout.areaBox ?? null,
    evidence: [{ key: AREA_EXPLAIN, values: { method: 'stated', kind: 'area' } }],
  });
  if (facts?.plotArea) addReading({
    id: `${key}-area-${sourceId}-plot`, unitId: key, kind: 'plot', scope: 'plot', method: 'stated', value: facts.plotArea.value,
    printed: facts.plotArea.printed, fileId, page, box: facts.plotArea.box,
    evidence: [{ key: AREA_EXPLAIN, values: { method: 'stated', kind: 'plot', scope: 'plot' } }],
  });
  const split = source.page.units?.find((unit) => (
    // A unit listed once per floor is its own floor's row only: floor 40's area never fills floor 39 (business review).
    unitKey(unit.building, unit.code, unit.perFloor ? (unit.floors?.length ? proposal.data.floor : unit.floor) ?? null : null) === key
    || (unit.building === proposal.data.building_number && unit.code === String(proposal.data.developer_unit_code ?? proposal.data.unit_number ?? unit.code)
      && (!unit.perFloor || unit.floor === proposal.data.floor))
  ));
  if (split?.areaM2 !== null && split?.areaM2 !== undefined) addReading({
    id: `${key}-area-${sourceId}-named-stated`, unitId: key, kind: 'area', scope: 'unit', method: 'stated', value: split.areaM2,
    printed: split.areaPrinted, fileId, page, box: split.areaBox ?? split.box,
    evidence: [{ key: AREA_EXPLAIN, values: { method: 'stated', kind: 'area' } }],
  });
  const measuredInterior = split?.measured?.areaM2 ?? (source.page.units?.length ? 0 : source.page.floor?.enclosedM2 ?? 0);
  if (measuredInterior > 0) addReading({
    // A measured net interior is not a legal private area or a printed total/gross figure.
    id: `${key}-area-${sourceId}-measured-interior`, unitId: key, kind: 'interior', scope: 'unit', method: 'measured', value: round2(measuredInterior),
    printed: `${round2(measuredInterior)} m² measured from the walls`, fileId, page, box: null,
    evidence: [{ key: AREA_EXPLAIN, values: { method: 'measured', kind: 'interior' } }],
  });
  if (readings.size) proposal.data.area_readings = [...(proposal.data.area_readings as AreaReading[] | undefined ?? []), ...readings.values()];

  if (!source.page.floor) return;
  const own = split;
  const rooms = own?.measured?.roomGeometry ?? (source.page.units?.length ? [] : source.page.floor.rooms);
  if (!rooms.length) return;
  const floor = own?.floor ?? proposal.data.floor ?? null;
  const counts = new Map<string, number>();
  const rows: RoomMeasurement[] = rooms.map((room: Room, index) => {
    const variable = room.label?.toLowerCase().replace(/[^a-z0-9؀-ۿ]+/g, '_').replace(/^_|_$/g, '') || null;
    const base = variable ?? 'room';
    const number = (counts.get(base) ?? 0) + 1;
    counts.set(base, number);
    const evidence: AreaEvidence[] = [{ key: ROOM_EXPLAIN, values: { approximate: true, roomId: room.id } }];
    const outdoor = !!room.label?.split(' ').some((word) => ['OUTDOOR', 'GARDEN', 'PARKING', 'CAR', 'PATIO', 'DECK', 'PORCH', 'GARAGE', 'ROOF', 'TERRACE', 'BALCONY', 'BALC'].includes(word));
    const voidRoom = isVoidLabel(room.label);
    const trusted = own ? own.measured!.trusted : true;
    // Later sheets can prove that this unit continues elsewhere, after this sheet was read.
    const continuingUnit = proposal.conflicts.includes('unit_continues_on_another_floor')
      || (own ? !!own.measured!.continues : !!source.page.floor!.stairs);
    return {
      id: `${key}-room-${sourceId}-${room.id}-${index}`, unitId: key, variable: variable ? `${variable}_${number}` : null,
      floor, roomKey: `${sourceId}-room-${room.id}`, label: room.label,
      // Only dimensions printed in the source belong here; a bounding box is never one.
      statedWidthM: null, statedDepthM: null, statedAreaM2: null,
      measuredAreaM2: round2(room.areaM2), measuredApproximate: true,
      outdoor, common: false, void: voidRoom, trusted, continuingUnit,
      indoorSumEligible: trusted && !continuingUnit && !outdoor && !voidRoom,
      fileId, page, measuredPageExtents: room.box,
      measuredExtentXM: room.widthM, measuredExtentYM: room.depthM, measuredExtentSourceBox: room.box,
      evidence,
    };
  });
  proposal.data.room_measurements = [...(proposal.data.room_measurements as RoomMeasurement[] | undefined ?? []), ...rows];
}

function fromLayouts(sources: readonly SourcePage[]): Map<string, Proposal> {
  const out = new Map<string, Proposal>();
  for (const { fileId, page } of sources) {
    const layout = page.layout;
    if (!layout) continue;
    const n = page.pageNumber;
    const size = pageSize(page);
    const evidenceOf = (printed: string, box?: Evidence['box'], route: PageRoute = 'text', explain?: Explanation[]): Evidence => ({
      fileId, page: n, printed, route, ...size, ...(box ? { box } : {}), ...(explain ? { explain } : {}),
    });
    const counted = countedRooms(layout.rooms, page.visionCounts);
    for (const row of layout.rows) {
      const naturalKey = `b${row.building}-u${row.unit}`;
      const data: UnitData = {
        building_number: row.building,
        unit_number: Number(row.unit),
        unit_model: layout.typeCode,
        unit_type: 'شقة',
        // A row that is not struck is not thereby stated to be available.
        unit_status: row.struck ? 'sold' : null,
        bedrooms: counted.bedrooms || null,
        bathrooms: counted.toilets || null,
        unit_area: layout.areaM2,
        total_price: layout.priceSar,
        unit_components: layout.rooms.components,
        unit_plan_ref: `${fileId}:${n}`,
      };
      const evidence: Record<string, Evidence[]> = {
        building_number: [evidenceOf(row.printed, row.box)],
        unit_number: [evidenceOf(row.printed, row.box)],
        unit_model: [evidenceOf(`TYPE ${layout.typeCode}`, layout.typeBox)],
        unit_type: [evidenceOf('APARTMENT TYPE', layout.typeBox)],
        ...(row.struck ? { unit_status: [evidenceOf('red mark through this row', row.box, 'vision', [{ key: 'redMark' }])] } : {}),
      };
      // A count of none fills nothing, so it proves nothing either.
      if (counted.bedrooms) evidence.bedrooms = [evidenceOf(counted.bedsPrinted, undefined, counted.route, counted.bedsExplain)];
      if (counted.toilets) evidence.bathrooms = [evidenceOf(counted.toiletsPrinted, undefined, counted.route, counted.toiletsExplain)];
      if (layout.areaPrinted) evidence.unit_area = [evidenceOf(layout.areaPrinted, layout.areaBox ?? undefined)];
      if (layout.pricePrinted) evidence.total_price = [evidenceOf(layout.pricePrinted, layout.priceBox ?? undefined)];
      const conflicts: string[] = [...counted.notes];
      if (row.struck) conflicts.push('status_from_red_mark');
      const existing = out.get(naturalKey);
      if (existing) {
        // The same apartment listed twice must agree, or a person decides.
        if (existing.data.unit_model !== data.unit_model) existing.conflicts.push('listed_under_two_types');
        if (existing.data.total_price !== data.total_price) {
          existing.conflicts.push('two_prices');
          // The second price is kept with its source, so the person sees both and picks one (business re-review 2).
          if (data.total_price != null && evidence.total_price?.[0]) existing.evidence.total_price = [...(existing.evidence.total_price ?? []), { ...evidence.total_price[0], value: data.total_price }];
        }
        continue;
      }
      out.set(naturalKey, { naturalKey, data, evidence, conflicts });
    }
  }
  return out;
}

const hasKitchen = (floor?: SourceFloor): boolean =>
  !!floor && floor.floor.counts.components.includes(ROOM_COMPONENTS.KITCHEN!);

/**
 * A building is sold floor by floor when its ground floor is a complete home
 * (a kitchen and two bedrooms) and the first floor has a kitchen of its own. A
 * villa keeps its one kitchen downstairs, with a guest bedroom at most, and its
 * bedrooms upstairs, so it stays one home whatever its upper floors are called.
 */
function isSoldByFloor(levels: Levels): boolean {
  const ground = levels.ground?.floor.counts;
  return !!ground && ground.bedrooms >= 2 && hasKitchen(levels.ground) && hasKitchen(levels.first);
}

/** One home a type's floor sheets describe: a floor, a duplex of floors, or the whole building. */
interface HomeFloors {
  /** The floor the home is entered on; null for a whole building. */
  level: keyof Levels | null;
  floors: SourceFloor[];
  notes: string[];
}

/**
 * Groups a type's floors into the homes they describe. In a building sold by
 * floor, a floor with a kitchen starts a home, and a floor without one (the
 * bedrooms of a duplex, a private roof) belongs to the home below it.
 */
function homesOf(levels: Levels): HomeFloors[] {
  const all = LEVELS.map((level) => levels[level]).filter((f): f is SourceFloor => !!f);
  if (!all.length) return [];
  if (!isSoldByFloor(levels)) return [{ level: null, floors: all, notes: [] }];
  const homes: HomeFloors[] = [];
  for (const level of LEVELS) {
    const floor = levels[level];
    if (!floor) continue;
    const below = homes[homes.length - 1];
    if (below && !hasKitchen(floor)) {
      below.floors.push(floor);
      if (!below.notes.includes('floor_joined_below')) below.notes.push('floor_joined_below');
    } else {
      homes.push({ level, floors: [floor], notes: ['sold_by_floor'] });
    }
  }
  return homes;
}

/** A whole building is a villa, one floor is a floor unit, and a floor with bedrooms on the floor above it is a duplex. */
function unitTypeOf(home: HomeFloors): string {
  if (home.level === null) return 'فيلا';
  return home.floors.slice(1).some((f) => f.floor.counts.bedrooms > 0) ? 'دبلكس' : 'دور';
}

/** What the sheets showed, as the unit_type evidence. */
function unitTypeExplain(home: HomeFloors): Explanation[] {
  if (home.level === null) return [{ key: 'floorsAsOneHome', values: { n: home.floors.length } }];
  const joined = home.floors.slice(1).map((f) => f.floor.level);
  return joined.length
    ? [{ key: 'kitchenOnFloor', values: { level: home.level } }, ...joined.map((level) => ({ key: 'floorWithoutKitchen', values: { level } }))]
    : [{ key: 'kitchenAndBedroomsOnFloor', values: { level: home.level } }];
}

function unitTypePrinted(home: HomeFloors): string {
  if (home.level === null) return `${home.floors.length} floor sheet(s) read as one home`;
  const joined = home.floors.slice(1).map((f) => f.floor.level);
  return joined.length
    ? `KITCHEN on the ${home.level} floor; the ${joined.join(' and ')} floor has none of its own`
    : `KITCHEN and bedrooms on the ${home.level} floor itself`;
}

function sourceFloor({ fileId, page }: SourcePage, floor: FloorFacts): SourceFloor {
  return { fileId, pageNumber: page.pageNumber, floor, counted: sheetRooms(floor, page.unit, page.visionCounts), printedArea: page.unit?.area ?? null };
}

function plansByType(sources: readonly SourcePage[]): Map<string, Levels> {
  const types = new Map<string, Levels>();
  for (const source of sources) {
    const floor = source.page.floor;
    if (!floor?.typeCode || source.page.layout) continue;
    const level = floor.level as keyof Levels;
    if (!LEVELS.includes(level)) continue;
    // A sheet titled with a type but with no room and no area on it (a structural detail beside a
    // "TYPE W" label), or whose walls hold less than a home's floor and no bedroom or toilet, is no
    // floor of that type.
    const counts = floor.counts;
    const roomless = counts.bedrooms + counts.toilets + counts.components.length === 0 && !floor.rooms.some((room) => room.label);
    const detail = counts.bedrooms + counts.toilets === 0 && floor.enclosedM2 > 0 && floor.enclosedM2 < MIN_HOME_M2;
    if (!source.page.unit?.area && (roomless || detail)) continue;
    const levels = types.get(floor.typeCode) ?? {};
    levels[level] = sourceFloor(source, floor);
    types.set(floor.typeCode, levels);
  }
  return types;
}

/** What a set of floor sheets says about the home they describe. */
interface Home {
  bedrooms: number;
  toilets: number;
  notes: string[];
  measured: number;
  /** The sum of the sheets' printed areas, when every sheet prints one. */
  printed: number | null;
  components: string[];
}

function homeOf(all: readonly SourceFloor[]): Home {
  const printedAreas = all.map((f) => f.printedArea?.value ?? null);
  return {
    bedrooms: all.reduce((sum, f) => sum + f.counted.bedrooms, 0),
    toilets: all.reduce((sum, f) => sum + f.counted.toilets, 0),
    notes: [...new Set(all.flatMap((f) => f.counted.notes))],
    measured: all.reduce((sum, f) => sum + f.floor.enclosedM2, 0),
    printed: printedAreas.every((a): a is number => a !== null) ? round2(printedAreas.reduce((sum, a) => sum + a, 0)) : null,
    components: [...new Set(all.flatMap((f) => f.floor.counts.components))],
  };
}

/**
 * The unit a home's floor sheets propose: what they count, print and measure,
 * with the sheet each value came from. The plot or type it belongs to adds its
 * own fields. A printed area beats a measured one.
 */
function homeProposal(key: string, type: string | null, home: HomeFloors, extraNotes: readonly string[]): Proposal {
  const { bedrooms, toilets, notes, measured, printed, components } = homeOf(home.floors);
  const sheet = home.floors[0]!;
  const sheetEvidence = (printed: string, route: PageRoute = 'vector', explain?: Explanation[], measuredValue = false): Evidence[] =>
    [{ fileId: sheet.fileId, page: sheet.pageNumber, printed, route, ...(explain ? { explain } : {}), ...(measuredValue ? { measured: true } : {}) }];
  const area = printed ?? (measured ? round2(measured) : null);
  return {
    naturalKey: key,
    data: {
      building_number: null,
      unit_number: null,
      unit_model: type,
      unit_type: unitTypeOf(home),
      // A plan describes a home; it does not state that the home is available.
      unit_status: null,
      floor: home.level ? LEVEL_FLOOR[home.level] : null,
      bedrooms: bedrooms || null,
      bathrooms: toilets || null,
      unit_area: area,
      total_price: null,
      unit_components: components,
      unit_plan_ref: `${sheet.fileId}:${sheet.pageNumber}`,
    },
    evidence: {
      ...(type ? { unit_model: sheetEvidence(`TYPE ${type}, ${home.floors.length} floor sheet(s)`, 'vector', [{ key: 'typeSheets', values: { type, n: home.floors.length } }]) } : {}),
      unit_type: sheetEvidence(unitTypePrinted(home), 'vector', unitTypeExplain(home)),
      ...(home.level ? { floor: sheetEvidence(`sheet read as the ${home.level} floor`, 'vector', [{ key: 'sheetReadAsFloor', values: { level: home.level } }]) } : {}),
      ...(bedrooms ? { bedrooms: sheetEvidence(home.floors.map((f) => f.counted.bedsPrinted).join('; '), 'vector', home.floors.flatMap((f) => f.counted.bedsExplain)) } : {}),
      ...(toilets ? { bathrooms: sheetEvidence(home.floors.map((f) => f.counted.toiletsPrinted).join('; '), 'vector', home.floors.flatMap((f) => f.counted.toiletsExplain)) } : {}),
      ...(area !== null
        ? { unit_area: printed !== null ? sheetEvidence(home.floors.map((f) => f.printedArea!.printed).join(' + '), 'text') : sheetEvidence(`${round2(measured)} m² measured from the walls`, 'vector', [{ key: 'measuredWalls', values: { area: round2(measured) } }], true) }
        : {}),
    },
    conflicts: [...(printed === null ? ['area_measured_not_printed'] : []), ...extraNotes, ...home.notes, ...notes],
  };
}

function fromSitePlans(sources: readonly SourcePage[]): { proposals: Map<string, Proposal>; usedTypes: Set<string> } {
  const out = new Map<string, Proposal>();
  const usedTypes = new Set<string>();
  const types = plansByType(sources);
  for (const { fileId, page } of sources) {
    if (!page.site) continue;
    for (const plot of page.site.plots) {
      const type = plot.typeCode ?? '';
      const levels = types.get(type);
      if (!levels) continue;
      usedTypes.add(type);
      const number = plot.plotNumber ?? String(plot.id);
      const base = `plot-${type}-${number}`;
      const plotEvidence: Evidence = { fileId, page: page.pageNumber, box: plot.box, printed: `TYPE ${type}`, route: 'vector', ...pageSize(page) };
      for (const home of homesOf(levels)) {
        const proposal = homeProposal(home.level ? `${base}-${home.level}` : base, type, home, []);
        proposal.data.building_number = number;
        proposal.data.unit_number = Number(number) || null;
        proposal.data.plot_area_m2 = plot.areaM2 ? round2(plot.areaM2) : null;
        proposal.evidence.building_number = [{ ...plotEvidence, printed: `Plot ${number}`, explain: [{ key: 'plot', values: { n: number } }] }];
        proposal.evidence.unit_model = [plotEvidence];
        if (plot.numberSource === 'nearby') proposal.conflicts.push('plot_number_nearby');
        if (plot.numberSource === 'none') proposal.conflicts.push('plot_number_assumed');
        out.set(proposal.naturalKey, proposal);
      }
    }
  }
  return { proposals: out, usedTypes };
}

/**
 * A type whose floor sheets are read but whose plots are not yet known (no site
 * plan so far) is proposed once per home its sheets describe (one villa, or a
 * unit per floor), so what was read is reviewed now; the site plan later turns
 * each into one unit per plot.
 */
function fromTypesWithoutPlots(sources: readonly SourcePage[], usedTypes: ReadonlySet<string>): Map<string, Proposal> {
  const out = new Map<string, Proposal>();
  for (const [type, levels] of plansByType(sources)) {
    if (usedTypes.has(type)) continue;
    for (const home of homesOf(levels)) {
      const key = home.level ? `type-${type}-${home.level}` : `type-${type}`;
      out.set(key, homeProposal(key, type, home, ['no_site_plan_count_unknown']));
    }
  }
  return out;
}

/**
 * "0301" is unit 301. "R.0201" and "L0204" are unit 201 and 204 in a wing the
 * letter names, so both the number and the code are kept. "TY01-H-0-1" is the
 * developer's own code for a unit with no plain number.
 */
function unitIdentity(code: string): Pick<UnitData, 'unit_number' | 'developer_unit_code'> {
  if (/^\d+$/.test(code)) return { unit_number: Number(code), developer_unit_code: null };
  const winged = /^[A-Z]{1,2}\.?(\d{1,5})$/.exec(code);
  return { unit_number: winged ? Number(winged[1]) : null, developer_unit_code: code };
}

/** A second file that gives a known unit another value for one of these raises this flag (person decides). */
const DISAGREES: Readonly<Record<string, string>> = {
  floor: 'listed_on_two_floors', unit_area: 'listed_with_two_areas', bedrooms: 'two_room_counts', bathrooms: 'two_room_counts',
  // Two files in one reading that name the model, kind or status differently (business review of the gaps, S4).
  unit_model: 'two_models', unit_type: 'two_kinds', unit_status: 'two_statuses', // unit-status-ok: names the files' status word to compare two sources, not a sale-status read
};
/** The flag a value disagreement raises, or null: bathrooms the AI counted on a plan are replaced by the project's
 *  washroom rule anyway, so they never block a unit (business review S1). */
const disagreementFlag = (key: string, counted: boolean): string | null => (key === 'bathrooms' && counted ? null : DISAGREES[key] ?? null);

/** Two model names for one type: one is the other with more words ("1 BEDROOM" and "1 BEDROOM - TYPE 3"), word for
 *  word, so "A" and "A1" stay two models (gap review r3, 2). */
const GENERIC_MODEL_WORDS = new Set(['TYPE', 'MODEL', 'UNIT', 'نموذج', 'النموذج']);
function sameModel(a: unknown, b: unknown): boolean {
  // Joined parts of one name ("A-1", "A.1") are one word, as the app's name comparison has them (gap review r4).
  const words = (v: unknown): string[] => String(v ?? '').toUpperCase().replace(/([A-Z0-9\u0600-\u06FF])[-_./]([A-Z0-9\u0600-\u06FF])/g, '$1$2')
    .split(/[^A-Z0-9\u0600-\u06FF]+/).filter(Boolean);
  const [x, y] = [words(a), words(b)];
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  if (!short.length) return false;
  for (let i = 0; i + short.length <= long.length; i++) {
    if (!short.every((w, k) => long[i + k] === w)) continue;
    // A one-word name joins a longer one only when the other words are labels ("Type A" and "A"); "2" and
    // "TYPE 3 - 2 BR" stay two models.
    const extra = [...long.slice(0, i), ...long.slice(i + short.length)];
    return short.length >= 2 || extra.every((w) => GENERIC_MODEL_WORDS.has(w));
  }
  return false;
}

const unitKey = (building: string | null, code: string, floor: string | null = null): string =>
  `${building ? `b${building}-` : ''}${floor ? `f${floor}-` : ''}u${code}`;

const fileStem = (name: string): string => name.replace(/\.[^.]+$/, '');

/** The sheets of one file that show one home each and belong to no typed set.
 *  A page that names several units, in its text or to the AI, is a plate or a
 *  list, never one home; and a sheet with no room, no area and no number on
 *  it (a floor title over a picture) shows no home anyone could check. */
/** A plate unit's rooms measured inside its walls, as a share of its printed (gross) area: net of walls
 *  they are a little less, never more; outside this band one of the two is wrong. */
const MEASURED_SHARE: readonly [number, number] = [0.7, 1.05];

/** A home measured off a drawing with nothing printed about it is at least this big; a smaller
 *  enclosed space is a detail (a bathroom drawn large) or a stray cluster of a DWG. */
const MIN_HOME_M2 = 20;

/** A home's floor without a bedroom (a villa's guest floor) has a few toilets; one with this many
 *  is a shop or office floor's toilet cores. */
const COMMERCIAL_TOILETS = 5;

function isLoneSheet(page: PageResult): page is PageResult & { floor: FloorFacts } {
  if (!page.floor || page.layout || page.floor.typeCode || page.floor.level === 'all') return false;
  if (page.units?.length || (page.visionUnits?.length ?? 0) > 1) return false;
  const counts = page.floor.counts;
  // No bedroom and five toilets or more: the toilet cores of a commercial floor, whatever area it prints.
  if (counts.bedrooms === 0 && counts.toilets >= COMMERCIAL_TOILETS) return false;
  // Several homes' areas on one sheet with no number: a floor of homes, reported for a person.
  if (page.unit?.areasPrinted && !page.unit.code) return false;
  // A sheet that prints other units' labels it could not place ("SHOP 1" to "SHOP 8" on building 5's
  // sheet 6) shows a floor of several units, never one home.
  if (page.unproposed?.some((item) => item.reason === 'unplaced' || item.reason === 'same_number')) return false;
  // A printed area alone, on a sheet with no room on it (a title block's area table, a site
  // plan), describes no home anyone could check.
  const roomless = counts.bedrooms + counts.toilets + counts.components.length === 0 && !page.floor.rooms.some((room) => room.label);
  if (roomless && !page.unit?.code && !page.visionCounts) return false;
  const stated = !!page.unit?.area || !!page.unit?.code || !!page.visionCounts;
  if (stated) return true;
  // Measured alone, a drawing is a home only with a bedroom on it and a home's worth of floor:
  // a plate's toilets, a site's outline or a bathroom detail are not one.
  return counts.bedrooms > 0 && (page.floor.enclosedM2 === 0 || page.floor.enclosedM2 >= MIN_HOME_M2);
}

/** The floor a titled sheet stands for, as the app's value. */
function titledFloor(floor: FloorFacts): string | null {
  if (!floor.levelPrinted || floor.level === 'all' || floor.level === 'unit') return null;
  if (floor.floorNumber !== undefined) return floorOfNumber(floor.floorNumber);
  return floor.level === 'upper' ? null : LEVEL_FLOOR[floor.level];
}

/** The notes a printed area carries: converted from square feet, or the low end of a printed range. */
function areaNotes(area: UnitSheetFacts['area']): string[] {
  return [...(area?.convertedFrom === 'sqft' ? ['area_converted_from_sqft'] : []), ...(area?.range ? ['area_range_printed'] : [])];
}

/**
 * The proposals for one sheet that shows one home. A sheet that lists the
 * floors it applies to ("Unit 07, Levels: L02-L21") is one unit per floor,
 * unless its code already carries its floor ("0301" among floors 2 to 28),
 * when it is that floor's unit alone.
 */
function loneSheetProposals(source: SourcePage, floor: FloorFacts): Proposal[] {
  const { fileId, page, fileName, pageCount } = source;
  const unit = page.unit ?? null;
  const n = page.pageNumber;
  const size = pageSize(page);
  const evidenceOf = (printed: string, route: PageRoute, box?: Evidence['box'], explain?: Explanation[], measuredValue = false): Evidence[] =>
    [{ fileId, page: n, printed, route, ...size, ...(box ? { box } : {}), ...(explain ? { explain } : {}), ...(measuredValue ? { measured: true } : {}) }];
  const counted = sheetRooms(floor, unit, page.visionCounts);
  const conflicts: string[] = [];
  const printedCode = unit?.code?.value ?? null;
  // A developer's per-unit export is one sheet per file, named after the unit.
  const fileCode = !printedCode && pageCount === 1 && fileName ? fileStem(fileName) : null;
  const code = printedCode ?? fileCode;
  if (fileCode) conflicts.push('unit_code_from_file_name');
  if (!code) conflicts.push('no_site_plan_count_unknown');
  const building = unit?.building?.value ?? null;
  const measured = floor.enclosedM2 ? round2(floor.enclosedM2) : null;
  const printedLevel = titledFloor(floor);
  const codeFloor = code ? floorOfCode(code) : null;
  const listed = unit?.floors?.value ?? null;
  // The floors this sheet stands for: one, or each of a listed range.
  const floors: Array<string | null> = listed
    ? codeFloor && listed.includes(codeFloor) ? [codeFloor] : listed
    : [unit?.floor?.value ?? printedLevel ?? codeFloor];
  const perFloor = floors.length > 1;
  if (perFloor) conflicts.push('unit_repeated_on_levels');
  const data: UnitData = {
    building_number: building,
    ...(code ? unitIdentity(code) : { unit_number: null, developer_unit_code: null }),
    unit_model: unit?.model?.value ?? null,
    unit_type: unit?.kind?.value ?? null,
    floor: null,
    bedrooms: counted.bedrooms || null,
    bathrooms: counted.toilets || null,
    unit_area: unit?.area?.value ?? measured,
    total_price: null,
    unit_components: floor.counts.components,
    unit_plan_ref: `${fileId}:${n}`,
  };
  if (unit?.plotArea) data.plot_area_m2 = unit.plotArea.value;
  const evidence: Record<string, Evidence[]> = {};
  // A count of none fills nothing, so it proves nothing either.
  if (counted.bedrooms) evidence.bedrooms = evidenceOf(counted.bedsPrinted, counted.route, undefined, counted.bedsExplain);
  if (counted.toilets) evidence.bathrooms = evidenceOf(counted.toiletsPrinted, counted.route, undefined, counted.toiletsExplain);
  if (printedCode && unit?.code) evidence[data.unit_number !== null ? 'unit_number' : 'developer_unit_code'] = evidenceOf(unit.code.printed, 'text', unit.code.box);
  if (fileCode) evidence.developer_unit_code = evidenceOf(`file named ${fileName}`, 'text', undefined, [{ key: 'fileNamed', values: { name: fileName ?? '' } }]);
  if (unit?.building) evidence.building_number = evidenceOf(unit.building.printed, 'text', unit.building.box);
  if (unit?.model) evidence.unit_model = evidenceOf(unit.model.printed, 'text', unit.model.box);
  if (unit?.kind) evidence.unit_type = evidenceOf(unit.kind.printed, 'text', unit.kind.box);
  if (unit?.area) {
    evidence.unit_area = evidenceOf(unit.area.printed, 'text', unit.area.box);
    conflicts.push(...areaNotes(unit.area));
  } else if (measured !== null) {
    evidence.unit_area = evidenceOf(`${measured} m² measured from the walls`, 'vector', undefined, [{ key: 'measuredWalls', values: { area: measured } }], true);
    conflicts.push('area_measured_not_printed');
  }
  if (unit?.plotArea) evidence.plot_area_m2 = evidenceOf(unit.plotArea.printed, 'text', unit.plotArea.box);
  conflicts.push(...counted.notes);
  if (looksLikeTwoHomes(floor)) conflicts.push('sheet_may_show_two_homes');
  // A stair up or down on a sheet of one home: it may be one storey of a home whose other floors are
  // on other sheets, or a floor several units share. A person decides; its values stay as read.
  if (floor.stairs) conflicts.push('sheet_has_stair');
  return floors.map((level) => {
    const floorEvidence: Evidence[] | null = listed && unit?.floors
      ? evidenceOf(codeFloor && level === codeFloor ? `${unit.floors.printed}; the code's own floor` : unit.floors.printed, 'text', unit.floors.box)
      : unit?.floor ? evidenceOf(unit.floor.printed, 'text', unit.floor.box)
        : printedLevel ? evidenceOf(floor.floorNumber ? `sheet titled as floor ${floor.floorNumber}` : `sheet titled as the ${floor.level} floor`, 'text', undefined,
          [floor.floorNumber ? { key: 'sheetTitledFloorNumber', values: { n: floor.floorNumber } } : { key: 'sheetTitledFloor', values: { level: floor.level } }])
          : codeFloor ? evidenceOf(`floor ${level} from the unit number's leading digits`, 'text', undefined, [{ key: 'floorFromCode', values: { floor: level ?? '' } }]) : null;
    return {
      naturalKey: code ? unitKey(building, code, perFloor ? level : null) : `sheet-${fileId}-p${n}${perFloor ? `-f${level}` : ''}`,
      data: { ...data, floor: level, unit_components: [...(data.unit_components ?? [])] },
      evidence: { ...evidence, ...(level && floorEvidence ? { floor: floorEvidence } : {}) },
      conflicts: [...conflicts],
    };
  });
}

/**
 * The units a page names in its text, each a proposal of its own. What a
 * stack list, a tinted plate or a schedule states is copied as printed; a
 * unit already proposed from a sheet takes only what it was missing.
 */
function fromNamedUnits(sources: readonly SourcePage[], units: Map<string, Proposal>, firstFile: ReadonlyMap<string, string>): void {
  for (const { fileId, page } of sources) {
    for (const named of page.units ?? []) {
      const baseKey = unitKey(named.building, named.code);
      const first = firstFile.get(baseKey);
      const inTwoFiles = !named.building && first !== undefined && first !== fileId;
      // A sheet that lists the floors its unit stands on is one unit per floor.
      const floors: Array<string | null> = named.floors && named.floors.length > 1 ? named.floors : [named.floor];
      for (const floor of floors) {
      const perFloor = named.perFloor || floors.length > 1;
      // Resolve the owning file before comparing floors: another file's floor says nothing about
      // whether this file has already proposed the same unit from a lone sheet.
      const filePrefix = inTwoFiles ? `x${fileId.slice(0, 8)}-` : '';
      let key = `${filePrefix}${unitKey(named.building, named.code, perFloor ? floor : null)}`;
      // The same number printed on another floor is another unit (each floor numbered from 01, as
      // Irish schedules and many Saudi buildings do), not a second reading of this one: it is keyed
      // by its floor and both are noted, in case they are one duplex. The unit first read keeps its
      // key, so a person's decisions on it survive a later file that repeats the number.
      const sameNumber = perFloor ? undefined : units.get(key);
      const anotherFloor = !!floor && !!sameNumber?.data.floor && sameNumber.data.floor !== floor;
      const sameNumberFile = sameNumber ? fileOfPlan(sameNumber.data) : null;
      const repeatedAcrossFiles = anotherFloor && sameNumberFile !== null && sameNumberFile !== fileId;
      if (anotherFloor) {
        if (!sameNumber!.conflicts.includes('number_repeats_by_floor')) sameNumber!.conflicts.push('number_repeats_by_floor');
        if (repeatedAcrossFiles && !sameNumber!.conflicts.includes('number_in_two_files')) sameNumber!.conflicts.push('number_in_two_files');
        key = `${filePrefix}${unitKey(named.building, named.code, floor)}`;
      }
      const size = pageSize(page);
      const evidence: Evidence = { fileId, page: page.pageNumber, printed: named.printed, route: 'text', box: named.box, ...size, ...(named.explain ? { explain: named.explain } : {}) };
      // The area's own line is its evidence, in the document's words: the label's sentence is not about it.
      const areaEvidence: Evidence = named.areaPrinted ? { ...evidence, printed: named.areaPrinted, box: named.areaBox ?? evidence.box, explain: undefined } : evidence;
      const incoming: UnitData = {
        building_number: named.building,
        ...unitIdentity(named.code),
        unit_model: named.model,
        unit_type: named.kind ? kindOption(named.kind) : null,
        floor,
        bedrooms: named.bedrooms,
        bathrooms: named.bathrooms ?? null,
        unit_area: named.areaM2,
        total_price: named.price ?? null,
        ...(named.status ? { unit_status: named.status } : {}),
        unit_plan_ref: `${fileId}:${page.pageNumber}`,
      };
      const notes = [...named.notes, ...(floors.length > 1 ? ['unit_repeated_on_levels'] : []), ...(anotherFloor ? ['number_repeats_by_floor'] : []), ...(inTwoFiles || repeatedAcrossFiles ? ['number_in_two_files'] : [])];
      // What the plate's walls say about the unit fills what its labels leave out, and checks what they print.
      // A unit with its own stair is a duplex or a villa: the rooms on this sheet are one storey of
      // it, so they fill nothing and check nothing, and the person is told where the rest may be.
      const continues = !!named.measured?.continues;
      if (continues) notes.push('unit_continues_on_another_floor');
      const measured = named.measured?.trusted && !continues ? named.measured : null;
      const measuredEvidence: Partial<Record<string, Evidence>> = {};
      // The note each value measured from the walls carries: it joins the unit only with its value.
      const wallNotes: Partial<Record<string, string>> = {};
      /** What the walls measured against a printed area they cannot fit, for the person to weigh. */
      let disagreement: Evidence | null = null;
      if (measured) {
        const rooms = measured.rooms.filter((room) => room !== '?').join(', ');
        const area = round2(measured.areaM2);
        const insideWalls = rooms ? `${area} m² measured inside its walls (${rooms})` : `${area} m² measured inside its walls`;
        const insideExplain: Explanation = rooms ? { key: 'measuredInsideRooms', values: { area, rooms } } : { key: 'measuredInside', values: { area } };
        const printedArea = incoming.unit_area ?? null;
        // A split whose rooms cannot add up to the printed area lost rooms or took a neighbour's:
        // its counts are no better than its area, so they fill nothing.
        let agrees = true;
        if (printedArea === null && measured.areaM2 > 0) {
          incoming.unit_area = area;
          measuredEvidence.unit_area = { ...evidence, printed: insideWalls, route: 'vector', measured: true, explain: [insideExplain] };
          wallNotes.unit_area = 'area_measured_not_printed';
        } else if (printedArea !== null && printedArea > 0) {
          // A printed area is gross (to the walls' far faces); the rooms inside them are a little less, never more.
          const ratio = measured.areaM2 / printedArea;
          if (ratio < MEASURED_SHARE[0] || ratio > MEASURED_SHARE[1]) {
            notes.push('measured_area_disagrees');
            agrees = false;
            disagreement = {
              ...evidence,
              printed: `${insideWalls}, against the printed ${printedArea} m²`,
              route: 'vector',
              measured: true,
              explain: [insideExplain, { key: 'againstPrinted', values: { printed: printedArea } }],
            };
          }
        }
        if (agrees && incoming.bedrooms === null && measured.bedrooms > 0) {
          incoming.bedrooms = measured.bedrooms;
          measuredEvidence.bedrooms = { ...evidence, printed: `${measured.bedrooms} room(s) labelled bedroom inside its walls`, route: 'vector', measured: true, explain: [{ key: 'bedroomsInside', values: { n: measured.bedrooms } }] };
          wallNotes.bedrooms = 'rooms_counted_from_plate';
        }
        if (agrees && incoming.bathrooms === null && measured.toilets > 0) {
          incoming.bathrooms = measured.toilets;
          measuredEvidence.bathrooms = { ...evidence, printed: `${measured.toilets} room(s) labelled bath or toilet inside its walls`, route: 'vector', measured: true, explain: [{ key: 'toiletsInside', values: { n: measured.toilets } }] };
          wallNotes.bathrooms = 'rooms_counted_from_plate';
        }
      }
      let known = units.get(key);
      const areasDiffer = (proposal: Proposal | undefined): boolean => {
        const knownArea = proposal && !proposal.conflicts.includes('area_measured_not_printed') ? proposal.data.unit_area : null;
        return !!proposal && typeof knownArea === 'number' && named.areaM2 !== null && Math.abs(knownArea - named.areaM2) > 0.02 * Math.max(knownArea, named.areaM2);
      };
      let twoAreas = areasDiffer(known);
      let sameFloor = !!floor && known?.data.floor === floor;
      if (twoAreas && known && !sameFloor && fileOfPlan(known.data) === fileId && sheetOf(known) !== page.pageNumber) {
        // Two floorless readings on different sheets may be one unit per floor, not one unit listed
        // twice. The second sheet gets its own key; a repeated reading on that sheet still joins it below.
        if (!known.conflicts.includes('number_on_two_sheets')) known.conflicts.push('number_on_two_sheets');
        key = `${key}-p${page.pageNumber}`;
        if (!notes.includes('number_on_two_sheets')) notes.push('number_on_two_sheets');
        known = units.get(key);
        twoAreas = areasDiffer(known);
        sameFloor = !!floor && known?.data.floor === floor;
      }
      // A plate's legend and a type page both name the unit: the same bedrooms, or a person decides.
      if (known && known.data.bedrooms != null && named.bedrooms !== null && known.data.bedrooms !== named.bedrooms && !known.conflicts.includes('listed_under_two_types')) {
        known.conflicts.push('listed_under_two_types');
        known.evidence.bedrooms = [...(known.evidence.bedrooms ?? []), evidence];
      }
      // Two areas on one sheet, or on sheets that print the same floor, are one unit with a conflict.
      if (twoAreas && known && !known.conflicts.includes('listed_with_two_areas')) {
        known.conflicts.push('listed_with_two_areas');
        known.evidence.unit_area = [...(known.evidence.unit_area ?? []), { ...areaEvidence, value: incoming.unit_area }];
      }
      // The more specific model name ("1 BEDROOM - TYPE 3" over "1 BEDROOM") is kept.
      // Whole words only: "A" is not "A1" (gap review r3).
      if (known && named.model && known.data.unit_model && named.model.length > String(known.data.unit_model).length && sameModel(named.model, known.data.unit_model)) {
        known.data.unit_model = named.model;
        known.evidence.unit_model = [evidence];
      }
      if (!known) {
        const fields = Object.entries(incoming)
          .filter(([field, value]) => field !== 'unit_plan_ref' && value !== null && value !== undefined)
          .map(([field]) => field);
        const fieldEvidence = Object.fromEntries(fields.map((field) => [field, [measuredEvidence[field] ?? (field === 'unit_area' ? areaEvidence : evidence)]]));
        const measuredNotes = [...new Set(Object.values(wallNotes).filter((note): note is string => !!note))];
        if (disagreement) fieldEvidence.unit_area = [...(fieldEvidence.unit_area ?? []), disagreement];
        units.set(key, { naturalKey: key, data: incoming, evidence: fieldEvidence, conflicts: ['unit_listed_on_sheet', ...notes, ...measuredNotes] });
        continue;
      }
      for (const [field, value] of Object.entries(incoming)) {
        if (value === null || value === undefined || field === 'unit_plan_ref') continue;
        const current = known.data[field];
        // A printed area beats one measured from a sheet's walls.
        const measured = field === 'unit_area' && known.conflicts.includes('area_measured_not_printed');
        // A measured value does not replace another measured one; a printed one does.
        const fromWalls = !!measuredEvidence[field];
        // A reading that prints another area may be another unit with this number (building 5's
        // ground-floor UNIT-01 and its typical-floor 01, neither floor printed): its walls fill
        // nothing in this one. The same floor printed on both makes it this unit (a cover's list
        // and the plate of Massachusetts Avenue), and its walls count.
        if (fromWalls && twoAreas && !sameFloor) continue;
        if (current === null || current === undefined || current === '' || (measured && !fromWalls)) {
          known.data[field] = value;
          known.evidence[field] = [measuredEvidence[field] ?? (field === 'unit_area' ? areaEvidence : evidence)];
          if (measured && !fromWalls) known.conflicts = known.conflicts.filter((c) => c !== 'area_measured_not_printed');
          const wallNote = fromWalls ? wallNotes[field] : undefined;
          if (wallNote && !known.conflicts.includes(wallNote)) known.conflicts.push(wallNote);
        } else if (field === 'bathrooms' && !fromWalls && (known.evidence.bathrooms ?? []).some((e) => e.measured)) {
          // A printed bathroom count replaces one counted on a plan, in either page order, with no flag (gap review r3, 1).
          known.data.bathrooms = value as number;
          known.evidence.bathrooms = [evidence];
          // The note that rooms were counted on the plan goes when no counted value is left (gap review r4, minor).
          if (!(known.evidence.bedrooms ?? []).some((e) => e.measured)) known.conflicts = known.conflicts.filter((c) => c !== 'rooms_counted_from_plate');
        } else if (!fromWalls && field !== 'unit_area' && field !== 'bedrooms' && !(field === 'unit_model' && sameModel(value, current))) {
          // Two text-read files in one reading that give this unit another printed price, status, model, kind, floor or
          // bathroom count: both are shown and the person picks (gap review r2, blocker; areas and bedrooms have their
          // own checks above).
          const flag = field === 'total_price' ? (Number(current) !== Number(value) ? 'two_prices' : null) : DISAGREES[field] && differs(field, current, value) ? DISAGREES[field]! : null;
          if (flag) {
            if (!known.conflicts.includes(flag)) known.conflicts.push(flag);
            known.evidence[field] = [...(known.evidence[field] ?? []), { ...evidence, value }];
          }
        }
      }
      if (disagreement && (!twoAreas || sameFloor)) known.evidence.unit_area = [...(known.evidence.unit_area ?? []), disagreement];
      for (const note of notes) if (!known.conflicts.includes(note)) known.conflicts.push(note);
      }
    }
  }
  leaveContinuingUnits(units);
}

/** The values a sheet's walls give a unit, and the notes that say so. */
const MEASURED_FIELDS = ['unit_area', 'bedrooms', 'bathrooms'] as const;
const WALL_NOTES: ReadonlySet<string> = new Set(['area_measured_not_printed', 'rooms_counted_from_plate', 'measured_area_disagrees']);

/**
 * A unit with its own stair is more than any one sheet's rooms, whichever of its sheets showed the
 * stair (Boston's 601 shows it only on the roof plate, its rooms on the sixth floor's): nothing
 * measured on any of its sheets fills or checks it. The figures stay listed under their fields,
 * marked as one storey's, for the person to weigh.
 */
function leaveContinuingUnits(units: Map<string, Proposal>): void {
  for (const proposal of units.values()) {
    if (!proposal.conflicts.includes('unit_continues_on_another_floor')) continue;
    for (const field of MEASURED_FIELDS) {
      const evidence = proposal.evidence[field];
      if (!evidence?.length) continue;
      if (evidence[0]!.measured) {
        proposal.data[field] = null;
        proposal.evidence[field] = evidence.map((e) => (e.measured
          ? { ...e, measured: undefined, printed: `${e.printed}; one storey only, not used`, explain: [...(e.explain ?? []), { key: 'oneStoreyOnly' }] }
          : e));
      } else {
        // A printed value stays; what one storey measured against it says nothing.
        proposal.evidence[field] = evidence.filter((e) => !e.measured);
      }
    }
    proposal.conflicts = proposal.conflicts.filter((c) => !WALL_NOTES.has(c));
  }
}

/**
 * Sheets that show one home and belong to no typed set. Developers who sell
 * through a sales system export one plan per unit, so each such sheet is a
 * unit, keyed by its printed number, else by its file when the file holds that
 * one sheet, else by its page. Inside one file, a run of sheets titled with
 * rising levels (ground, first, roof) describes one home and is grouped the
 * way a type's sheets are. What a sheet prints (area, floor, kind) beats what
 * is measured or inferred from sheet order.
 */
function fromLoneSheets(sources: readonly SourcePage[], firstFile: ReadonlyMap<string, string>): Map<string, Proposal> {
  const out = new Map<string, Proposal>();
  /** Upload order owns a printed number's plain key, whichever pass reads the other file's unit. */
  const place = (proposal: Proposal, source: SourcePage): void => {
    const { fileId, page } = source;
    const unit = page.unit;
    const first = unit?.code ? firstFile.get(unitKey(unit.building?.value ?? null, unit.code.value)) : undefined;
    if (unit?.code && !unit.building && first !== undefined && first !== fileId) {
      proposal.naturalKey = `x${fileId.slice(0, 8)}-${proposal.naturalKey}`;
      proposal.conflicts.push('number_in_two_files');
    }
    out.set(proposal.naturalKey, proposal);
  };
  const byFile = new Map<string, SourcePage[]>();
  for (const source of sources) {
    if (!isLoneSheet(source.page)) continue;
    byFile.set(source.fileId, [...(byFile.get(source.fileId) ?? []), source]);
  }
  for (const [fileId, pages] of byFile) {
    const before = new Set(out.keys());
    pages.sort((a, b) => a.page.pageNumber - b.page.pageNumber);
    let run: Array<{ source: SourcePage; floor: FloorFacts }> = [];
    const flush = (): void => {
      if (run.length === 1) {
        const only = run[0]!;
        for (const proposal of loneSheetProposals(only.source, only.floor)) place(proposal, only.source);
      } else if (run.length > 1) {
        const levels: Levels = {};
        for (const { source, floor } of run) levels[floor.level as keyof Levels] = sourceFloor(source, floor);
        const first = run[0]!.source.page.pageNumber;
        for (const home of homesOf(levels)) {
          const key = `sheet-${fileId}-p${first}${home.level ? `-${home.level}` : ''}`;
          out.set(key, homeProposal(key, null, home, ['no_site_plan_count_unknown']));
        }
      }
      run = [];
    };
    for (const source of pages) {
      const floor = source.page.floor!;
      // A numbered floor above the second belongs to a tower's book of plates, never to a villa's run of levels.
      const titled = floor.levelPrinted && floor.level !== 'upper' && LEVELS.includes(floor.level as keyof Levels);
      const last = run[run.length - 1];
      const rises = !!last && titled && LEVELS.indexOf(floor.level as keyof Levels) > LEVELS.indexOf(last.floor.level as keyof Levels);
      if (!rises) flush();
      if (titled) run.push({ source, floor });
      else {
        for (const proposal of loneSheetProposals(source, floor)) place(proposal, source);
      }
    }
    flush();
    collapseRepeatedPlans(out, [...out.keys()].filter((key) => !before.has(key) && key.startsWith('sheet-')));
  }
  return out;
}

/** Copies of one plan in one file (the architect's sheet, then the electrical and plumbing sets drawn
 *  over it) measure within this share of each other. */
const SAME_PLAN_SHARE = 0.02;

/**
 * A file's numberless sheets that show the same home again (the same floor, model, kind, bedrooms
 * and toilets, and an area within 2%) are one plan drawn for each trade: proposed once, from the
 * first sheet, with the others cited beside its area.
 */
function collapseRepeatedPlans(out: Map<string, Proposal>, keys: readonly string[]): void {
  const kept: Proposal[] = [];
  for (const key of keys) {
    const proposal = out.get(key)!;
    const first = kept.find((other) => sameShape(other, proposal) && within(other.data.unit_area, proposal.data.unit_area, SAME_PLAN_SHARE));
    if (!first) {
      kept.push(proposal);
      continue;
    }
    out.delete(key);
    const repeat = proposal.evidence.unit_area?.[0];
    const page = sheetOf(proposal);
    if (repeat) {
      first.evidence.unit_area = [...(first.evidence.unit_area ?? []), {
        // A reference to the copy, not this unit's value: it carries no measured mark of its own.
        ...repeat, measured: undefined, printed: `the same plan again on sheet ${page} (${proposal.data.unit_area} m²)`, explain: [{ key: 'samePlanAgain', values: { page, area: Number(proposal.data.unit_area) } }],
      }];
    }
    if (!first.conflicts.includes('plan_repeated_on_sheets')) first.conflicts.push('plan_repeated_on_sheets');
  }
  // Alike in every count and room kind but further apart than a copy (one sheet drawn with its
  // furniture or roof deck on): maybe one home drawn twice, for a person to decide.
  for (let i = 0; i < kept.length; i++) {
    for (let j = i + 1; j < kept.length; j++) {
      const a = kept[i]!;
      const b = kept[j]!;
      if (!sameShape(a, b) || !componentsOf(a) || componentsOf(a) !== componentsOf(b) || !within(a.data.unit_area, b.data.unit_area, LIKE_PLAN_SHARE)) continue;
      for (const [proposal, other] of [[a, b], [b, a]] as const) {
        if (!proposal.conflicts.includes('possibly_same_plan')) proposal.conflicts.push('possibly_same_plan');
        const shown = other.evidence.unit_area?.[0];
        const page = sheetOf(other);
        if (shown) {
          proposal.evidence.unit_area = [...(proposal.evidence.unit_area ?? []), {
            ...shown, measured: undefined, printed: `the plan on sheet ${page} has the same rooms (${other.data.unit_area} m²)`, explain: [{ key: 'samePlanAlike', values: { page, area: Number(other.data.unit_area) } }],
          }];
        }
      }
    }
  }
}

/** Two numberless sheets of one file alike in floor, model, kind, bedrooms and toilets. */
const sameShape = (a: Proposal, b: Proposal): boolean =>
  a.data.floor === b.data.floor && a.data.bedrooms === b.data.bedrooms && a.data.bathrooms === b.data.bathrooms
  && a.data.unit_model === b.data.unit_model && a.data.unit_type === b.data.unit_type;

const within = (a: unknown, b: unknown, share: number): boolean =>
  typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= share * Math.max(a, b);

const componentsOf = (p: Proposal): string => [...(p.data.unit_components ?? [])].sort().join('|');

const sheetOf = (p: Proposal): number => Number(String(p.data.unit_plan_ref ?? '').split(':')[1]);

/** Two copies of a plan drawn with other layers on (the furniture, a door schedule, the roof
 *  deck) can measure this far apart. */
const LIKE_PLAN_SHARE = 0.2;

/** Rooms a home has once. Two pairs of these are two homes even when the other rooms do not all pair;
 *  otherwise, one pair with every labelled room paired shows two mirrored homes side by side. */
const ONCE_PER_HOME: ReadonlySet<string> = new Set(['KITCHEN', 'LAUNDRY', 'MAJLIS', 'DINING']);

function looksLikeTwoHomes(floor: FloorFacts): boolean {
  const kinds = new Map<string, number>();
  for (const room of floor.rooms) {
    if (!room.label) continue;
    const kind = [...twinKinds({ words: room.label.split(' ') })][0];
    if (kind) kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
  }
  const homePairs = [...kinds].filter(([kind, n]) => ONCE_PER_HOME.has(kind) && n === 2);
  if (homePairs.length >= 2) return true;
  if (kinds.size < 2 || ![...kinds.values()].every((n) => n % 2 === 0)) return false;
  return homePairs.length > 0;
}

/** The rooms the AI counted, as the app's component options. */
function countedComponents(counts: VisionCounts): string[] {
  const out: string[] = [];
  if (counts.kitchens > 0) out.push(ROOM_COMPONENTS.KITCHEN!);
  if (counts.living_rooms > 0) out.push(ROOM_COMPONENTS.LIVING!);
  if (counts.maid_rooms > 0) out.push(ROOM_COMPONENTS.MAID!);
  if (counts.balconies > 0) out.push(ROOM_COMPONENTS.BALCONY!);
  return out;
}

/** "APT R.0302", "Unit 12": the AI is asked for the code alone, and any word left around it is dropped. */
const CODE_WORDS = /^(?:APT|APARTMENT|UNIT|FLAT|VILLA|TOWNHOUSE|شقة|شقه|وحدة|وحده|فيلا)\.?\s*(?:NO\.?|#|رقم)?\s*[:.]?\s*/i;

/** "6th to 17th", "L20-L28", "20th to 28th floors": the floors a typical plate stands for. */
function floorRange(printed: string): number[] | null {
  const match = /(?<![\d.])L?(\d{1,2})(?:ST|ND|RD|TH)?\s*(?:-|–|TO|الى)\s*L?(\d{1,2})(?:ST|ND|RD|TH)?\b/i.exec(printed);
  if (!match) return null;
  const from = Number(match[1]);
  const to = Number(match[2]);
  if (to <= from || to - from > 80) return null;
  const out: number[] = [];
  for (let n = from; n <= to; n++) out.push(n);
  return out;
}

/**
 * A typical plate the AI read lists its first floor's numbers ("601" on the
 * "6th to 17th" floors): the same stack stands on every floor of the range,
 * so the row is one unit per floor, numbered floor by floor.
 */
function visionRowUnits(code: string, floor: string): Array<{ code: string; floor: string | null; expanded: boolean }> {
  const range = floorRange(floor);
  const numbered = /^(\d{1,2})(\d{2})$/.exec(code);
  if (range && numbered && Number(numbered[1]) === range[0]) {
    return range.map((n) => ({ code: `${n}${numbered[2]}`.padStart(code.length, '0'), floor: floorOfNumber(n), expanded: true }));
  }
  return [{ code, floor: floor ? floorOption(floor) : null, expanded: false }];
}

/** The first uploaded file that names each floor-independent key owns it, whatever reader pass runs first. */
function firstFileByBaseKey(sources: readonly SourcePage[]): Map<string, string> {
  const firstFile = new Map<string, string>();
  const name = (fileId: string, building: string | null, code: string): void => {
    const key = unitKey(building, code);
    if (!firstFile.has(key)) firstFile.set(key, fileId);
  };
  for (const { fileId, page } of sources) {
    if (page.unit?.code) name(fileId, page.unit.building?.value ?? null, page.unit.code.value);
    for (const named of page.units ?? []) name(fileId, named.building, named.code);
    for (const row of page.visionUnits ?? []) {
      const rowCode = row.unit.trim().replace(CODE_WORDS, '');
      if (!rowCode) continue;
      const building = row.building.trim() || null;
      for (const { code } of visionRowUnits(rowCode, row.floor.trim())) name(fileId, building, code);
    }
  }
  return firstFile;
}

/**
 * Rows the AI read off price lists and plan pictures. A unit already known from
 * a plan sheet takes what it was missing; where both state a value and differ,
 * a person decides. A picture of one unit's plan is that unit, keyed by its
 * printed number or by its page, with its rooms counted by the AI as well.
 */
function mergeVisionRows(sources: readonly SourcePage[], units: Map<string, Proposal>, firstFile: ReadonlyMap<string, string>): void {
  for (const { fileId, page } of sources) {
    const onePlan = page.kind === 'floor_plan' && (page.visionUnits?.length ?? 0) === 1;
    // A list the AI read that numbers each floor from 1 again (most rows share their number with another
    // floor) keys its rows by floor too, the same rule as a typed table (extract/unitTable.ts).
    const seen = new Map<string, Set<string>>();
    let listed = 0;
    for (const row of page.visionUnits ?? []) {
      const rowCode = row.unit.trim().replace(CODE_WORDS, '');
      if (!rowCode) continue;
      for (const { code, floor } of visionRowUnits(rowCode, row.floor.trim())) {
        listed++;
        const id = unitKey(row.building.trim() || null, code);
        if (floor) seen.set(id, (seen.get(id) ?? new Set()).add(floor));
      }
    }
    const repeated = [...seen.values()].filter((floors) => floors.size > 1).reduce((n, floors) => n + floors.size, 0);
    const pageByFloor = repeated * 2 > listed;
    for (const row of page.visionUnits ?? []) {
      const rowCode = row.unit.trim().replace(CODE_WORDS, '');
      if (!rowCode && !onePlan) continue;
      const building = row.building.trim() || null;
      for (const { code, floor, expanded } of rowCode ? visionRowUnits(rowCode, row.floor.trim()) : [{ code: '', floor: row.floor.trim() ? floorOption(row.floor.trim()) : null, expanded: false }]) {
      const baseKey = code ? unitKey(building, code) : null;
      const first = baseKey ? firstFile.get(baseKey) : undefined;
      const inTwoFiles = onePlan && !building && first !== undefined && first !== fileId;
      // List rows still fill plans from other files; whether a separate buildingless price list may
      // do so is the owner's decision. A one-unit plan follows the same file-ownership rule as text.
      const byFloor = pageByFloor && !!code && !!floor && (seen.get(unitKey(building, code))?.size ?? 0) > 1;
      let naturalKey = code ? unitKey(building, code, byFloor ? floor : null) : `sheet-${fileId}-p${page.pageNumber}`;
      if (inTwoFiles) naturalKey = `x${fileId.slice(0, 8)}-${naturalKey}`;
      // The AI gives each row's box as shares of the page (Wassel for Developers' reader); evidence keeps points.
      const size = pageSize(page);
      const shareBox = row.box && size.pageWidth > 0 ? { x0: row.box.x0 * size.pageWidth, y0: row.box.y0 * size.pageHeight, x1: row.box.x1 * size.pageWidth, y1: row.box.y1 * size.pageHeight } : null;
      const evidence: Evidence = { fileId, page: page.pageNumber, printed: row.printed_row, route: 'vision', ...size, ...(shareBox ? { box: shareBox } : {}) };
      // An area the page prints next to the code that differs from the AI's: both are kept, the printed one first, and
      // the person picks (core/areaCheck.ts; business recheck 4: "AI read 57, page prints 52").
      const areaEvidence: Evidence[] | null = row.area_check === 'from_text'
        ? [{ fileId, page: page.pageNumber, printed: row.area_printed ?? String(row.area_m2), route: 'text', ...size, value: row.area_m2 }, { ...evidence, value: row.area_read_by_ai }]
        : null;
      const counted = onePlan ? countedRooms({ bedrooms: row.bedrooms ?? 0, toilets: row.bathrooms ?? 0 }, page.visionCounts, 'stated') : null;
      const incoming: UnitData = {
        building_number: building,
        ...(code ? unitIdentity(code) : { unit_number: null, developer_unit_code: null }),
        unit_model: row.unit_model || null,
        unit_type: row.unit_kind ? kindOption(row.unit_kind) : null,
        floor,
        bedrooms: counted ? counted.bedrooms || null : row.bedrooms,
        bathrooms: counted ? counted.toilets || null : row.bathrooms,
        unit_area: row.area_m2,
        total_price: row.price_sar,
        ...(row.status === 'unknown' ? {} : { unit_status: row.status }),
        ...(onePlan ? { unit_plan_ref: `${fileId}:${page.pageNumber}` } : {}),
        ...(page.visionCounts ? { unit_components: countedComponents(page.visionCounts) } : {}),
      };
      const roomEvidence: Record<string, Evidence[]> = counted
        ? { bedrooms: [{ ...evidence, printed: counted.bedsPrinted }], bathrooms: [{ ...evidence, printed: counted.toiletsPrinted }] }
        : {};
      const known = units.get(naturalKey);
      if (!known) {
        // Every value the row gave points at the row; the plan reference is a pointer, not a value read.
        const fields = Object.entries(incoming)
          .filter(([key, value]) => key !== 'unit_plan_ref' && value !== null && value !== undefined && !(Array.isArray(value) && !value.length))
          .map(([key]) => key);
        units.set(naturalKey, {
          naturalKey,
          data: incoming,
          evidence: { ...Object.fromEntries(fields.map((key) => [key, [evidence]])), ...roomEvidence, ...(areaEvidence ? { unit_area: areaEvidence } : {}) },
          conflicts: ['read_by_ai', ...(expanded ? ['stack_range_expanded'] : []), ...(counted?.notes ?? []), ...(inTwoFiles ? ['number_in_two_files'] : []), ...priceColumnNotes(row)],
        });
        continue;
      }
      if (inTwoFiles && !known.conflicts.includes('number_in_two_files')) known.conflicts.push('number_in_two_files');
      for (const [key, value] of Object.entries(incoming)) {
        if (value === null || value === undefined || (Array.isArray(value) && !value.length)) continue;
        const current = known.data[key];
        if (current === null || current === undefined || current === '' || (Array.isArray(current) && !current.length)) {
          known.data[key] = value;
          known.evidence[key] = roomEvidence[key] ?? (key === 'unit_area' && areaEvidence ? areaEvidence : [evidence]);
          if (key === 'total_price' || key === 'unit_area') for (const n of priceColumnNotes(row)) if (!known.conflicts.includes(n) && (key === 'unit_area') === n.startsWith('area_')) known.conflicts.push(n);
        } else if (key === 'total_price' && current !== value && !known.conflicts.includes('two_prices')) {
          known.conflicts.push('two_prices');
          known.evidence[key] = [...(known.evidence[key] ?? []), { ...evidence, value }];
        } else if (disagreementFlag(key, !!counted || (key === 'bathrooms' && !!known.data.unit_plan_ref)) && differs(key, current, value)) {
          // Two sources give the same unit different values: the first is kept, the other is shown beside it with its
          // value, and the flag holds the unit until a person picks one (owner's rule, 15 Dec: never silently pick).
          const flag = DISAGREES[key]!;
          if (!known.conflicts.includes(flag)) known.conflicts.push(flag);
          known.evidence[key] = [...(known.evidence[key] ?? []), { ...(roomEvidence[key]?.[0] ?? evidence), value }];
        }
      }
      }
    }
  }
}

/** All proposals for a project from every page read so far. */
/**
 * A brochure page about one type states what the developer sells: the type's code,
 * area, bedrooms, and how many units of it there are. It is proposed once, as a
 * model, with the count noted for the person who numbers them; a type whose floor
 * sheets or plots were read is left to those.
 */
function fromTypeSheets(sources: readonly SourcePage[], taken: ReadonlySet<string>): Map<string, Proposal> {
  const out = new Map<string, Proposal>();
  for (const { fileId, page } of sources) {
    const unit = page.unit;
    if (page.kind !== 'type_sheet' || !unit?.model) continue;
    const model = unit.model.value;
    const key = `type-${model}`;
    if (taken.has(model) || out.has(key)) continue;
    const n = page.pageNumber;
    const size = pageSize(page);
    const ev = (printed: string, box?: Evidence['box']): Evidence[] => [{ fileId, page: n, printed, route: 'text', ...size, ...(box ? { box } : {}) }];
    const data: UnitData = {
      building_number: null,
      unit_number: null,
      developer_unit_code: null,
      unit_model: model,
      unit_type: unit.kind?.value ?? null,
      // A type card's model and area are not an availability statement.
      unit_status: null,
      floor: null,
      bedrooms: unit.bedrooms?.value ?? null,
      bathrooms: unit.bathrooms?.value ?? null,
      unit_area: unit.area?.value ?? null,
      total_price: null,
      unit_components: [],
      unit_plan_ref: `${fileId}:${n}`,
    };
    if (unit.plotArea) data.plot_area_m2 = unit.plotArea.value;
    const evidence: Record<string, Evidence[]> = {
      unit_model: ev(unit.unitCount ? `${unit.model.printed} · ${unit.unitCount.printed}` : unit.model.printed, unit.model.box),
    };
    if (unit.kind) evidence.unit_type = ev(unit.kind.printed, unit.kind.box);
    if (unit.bedrooms) evidence.bedrooms = ev(unit.bedrooms.printed, unit.bedrooms.box);
    if (unit.bathrooms) evidence.bathrooms = ev(unit.bathrooms.printed, unit.bathrooms.box);
    if (unit.area) evidence.unit_area = ev(unit.area.printed, unit.area.box);
    if (unit.plotArea) evidence.plot_area_m2 = ev(unit.plotArea.printed, unit.plotArea.box);
    out.set(key, {
      naturalKey: key,
      data,
      evidence,
      conflicts: [unit.unitCount ? 'type_count_printed' : 'no_site_plan_count_unknown', ...areaNotes(unit.area)],
    });
  }
  return out;
}

/** A list row has no plan reference; its number's evidence still says which file named it first. */
const identityFileOf = (proposal: Proposal): string | null => fileOfPlan(proposal.data)
  ?? proposal.evidence.developer_unit_code?.[0]?.fileId
  ?? proposal.evidence.unit_number?.[0]?.fileId
  ?? null;

/** The number's key without the file, floor or extra-sheet disambiguators. */
function baseKeyOf(proposal: Proposal): string {
  let key = proposal.naturalKey;
  const fileId = identityFileOf(proposal);
  if (fileId) {
    const filePrefix = `x${fileId.slice(0, 8)}-`;
    if (key.startsWith(filePrefix)) key = key.slice(filePrefix.length);
  }
  const pageSuffix = `-p${sheetOf(proposal)}`;
  if ((key.startsWith('u') || key.startsWith('b')) && key.endsWith(pageSuffix)) key = key.slice(0, -pageSuffix.length);
  const building = proposal.data.building_number ? `b${proposal.data.building_number}-` : '';
  const floor = proposal.data.floor ? `f${proposal.data.floor}-` : '';
  if (floor && key.startsWith(`${building}${floor}`)) key = `${building}${key.slice(building.length + floor.length)}`;
  return key;
}

/** A file-prefixed reading also flags every proposal from the first uploaded file with that base key. */
function flagFirstFileDuplicates(proposals: readonly Proposal[], firstFile: ReadonlyMap<string, string>): void {
  const foreignBases = new Set(proposals.filter((proposal) => proposal.naturalKey.startsWith('x')).map(baseKeyOf));
  for (const proposal of proposals) {
    if (proposal.naturalKey.startsWith('x')) continue;
    const base = baseKeyOf(proposal);
    const fileId = identityFileOf(proposal);
    if (!foreignBases.has(base) || fileId === null || firstFile.get(base) !== fileId) continue;
    if (!proposal.conflicts.includes('number_in_two_files')) proposal.conflicts.push('number_in_two_files');
  }
}

export function fuse(sources: readonly SourcePage[]): Proposal[] {
  const firstFile = firstFileByBaseKey(sources);
  const units = fromLayouts(sources);
  for (const [key, proposal] of fromLoneSheets(sources, firstFile)) if (!units.has(key)) units.set(key, proposal);
  fromNamedUnits(sources, units, firstFile);
  mergeVisionRows(sources, units, firstFile);
  const plots = fromSitePlans(sources);
  const types = fromTypesWithoutPlots(sources, plots.usedTypes);
  const taken = new Set([...plots.usedTypes, ...plansByType(sources).keys()]);
  const proposals = [...units.values(), ...plots.proposals.values(), ...types.values(), ...fromTypeSheets(sources, taken).values()];
  for (const proposal of proposals) {
    const fileId = identityFileOf(proposal);
    const source = sources.find((candidate) => candidate.fileId === fileId && candidate.page.pageNumber === sheetOf(proposal));
    if (source) enrichSourceFacts(proposal, source);
    // A home assembled from several sheets keeps every sheet's area and room evidence.
    for (const item of proposal.evidence.unit_area ?? []) {
      if (!item.fileId || (source && item.fileId === fileId && item.page === sheetOf(proposal))) continue;
      const extra = sources.find((candidate) => candidate.fileId === item.fileId && candidate.page.pageNumber === item.page);
      if (extra) enrichSourceFacts(proposal, extra);
    }
    // Undefined and null are equally unanswered, but null makes the persisted contract explicit.
    proposal.data.unit_status ??= null;
  }
  flagFirstFileDuplicates(proposals, firstFile);
  return proposals;
}

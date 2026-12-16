import { describe, expect, it } from 'vitest';
import { countedRooms, fuse, type SourcePage } from '../fuse.ts';
import type { PageResult } from '../pipeline.ts';
import type { FloorFacts, FloorLevel } from '../extract/floorPlan.ts';
import type { Plot } from '../geometry/plots.ts';
import type { UnitLayoutFacts } from '../extract/unitLayout.ts';
import { box } from './helpers.ts';

const inventory = { pageNumber: 1, widthMm: 420, heightMm: 297, chars: 100, arabicChars: 0, segments: 1000, imageCover: 0, layerCount: 0, routes: [] };

const page = (pageNumber: number, partial: Partial<PageResult>): PageResult => ({
  pageNumber, inventory, kind: 'unknown', scale: null, layout: null, floor: null, site: null, needsVision: false, ...partial,
});

const layout = (overrides: Partial<UnitLayoutFacts> = {}): UnitLayoutFacts => ({
  typeCode: 'B', typeBox: box(0, 0, 1, 1), areaM2: 118.49, areaBox: box(0, 0, 1, 1), areaPrinted: 'المساحة 118.49',
  priceSar: 758336, priceBox: box(0, 0, 1, 1), pricePrinted: 'السعر 758,336',
  rows: [{ building: '4', unit: '8', box: box(0, 0, 1, 1), printed: 'عمارة 4 شقة 8', struck: false }],
  rooms: { bedrooms: 3, toilets: 4, components: ['مطبخ'] }, listHeader: true, ...overrides,
});

const floor = (level: FloorLevel, bedrooms: number, kitchen: boolean, typeCode = 'G'): FloorFacts => ({
  typeCode, level, counts: { bedrooms, toilets: 2, components: kitchen ? ['مطبخ'] : [] }, rooms: [], enclosedM2: 150, walls: null,
});

const plot = (plotNumber: string, typeCode: string): Plot => ({
  id: Number(plotNumber), polygon: [], box: box(0, 0, 10, 10), typeCode, plotNumber, areaM2: 287, numberSource: 'inside',
});

const source = (fileId: string, p: PageResult): SourcePage => ({ fileId, page: p });

describe('fuse: a price list numbered again on every floor', () => {
  const unit = (floor: string, areaM2: number, price: number) => ({
    building: 'A', code: '1', floor, model: null, kind: null, bedrooms: null, areaM2, areaPrinted: `Area: ${areaM2}`, price,
    printed: `${floor} | 1 | ${areaM2}`, box: box(0, 0, 1, 1), source: 'table' as const, notes: [], perFloor: true,
  });

  it('keeps one unit per floor, each with its own floor\'s area', () => {
    const list = fuse([source('f', page(1, { units: [unit('12', 40.5, 1000000), unit('11', 38, 990000)] }))]);
    expect(list.map((u) => u.data.floor).sort()).toEqual(['11', '12']);
    const eleven = list.find((u) => u.data.floor === '11');
    expect(eleven?.data.unit_area).toBe(38);
    expect(eleven?.evidence.unit_area?.every((e) => !String(e.printed).includes('40.5'))).toBe(true);
    // The area readings kept with the unit come from its own row only.
    const readings = (eleven?.data.area_readings ?? []) as Array<{ value: number }>;
    expect(readings.length).toBeGreaterThan(0);
    expect(readings.every((r) => r.value === 38)).toBe(true);
  });
});

describe('fuse: unit layout sheets', () => {
  it('proposes one unit per listed apartment, with evidence', () => {
    const [unit] = fuse([source('f', page(4, { layout: layout() }))]);
    expect(unit?.naturalKey).toBe('b4-u8');
    // A plan and price do not establish availability; an unstruck layout states no status.
    expect(unit?.data).toMatchObject({ building_number: '4', unit_number: 8, unit_model: 'B', unit_area: 118.49, total_price: 758336, bedrooms: 3, unit_status: null });
    expect(unit?.evidence.total_price?.[0]).toMatchObject({ fileId: 'f', page: 4 });
  });

  it('proposes sold for a struck row, and flags it for a person', () => {
    const rows = [{ building: '5', unit: '7', box: box(0, 0, 1, 1), printed: 'عمارة 5 شقة 7', struck: true }];
    const [unit] = fuse([source('f', page(14, { layout: layout({ rows }) }))]);
    expect(unit?.data.unit_status).toBe('sold');
    expect(unit?.conflicts).toContain('status_from_red_mark');
  });

  it('flags the same apartment listed under two types', () => {
    const list = fuse([
      source('f', page(4, { layout: layout() })),
      source('f', page(5, { layout: layout({ typeCode: 'C' }) })),
    ]);
    expect(list).toHaveLength(1);
    expect(list[0]?.conflicts).toContain('listed_under_two_types');
  });

  it('flags a plan with bedrooms but almost no toilet labels', () => {
    const [unit] = fuse([source('f', page(25, { layout: layout({ rooms: { bedrooms: 3, toilets: 1, components: [] } }) }))]);
    expect(unit?.conflicts).toContain('few_toilet_labels');
  });

  it('never invents a price the page does not state', () => {
    const [unit] = fuse([source('f', page(4, { layout: layout({ priceSar: null, pricePrinted: null }) }))]);
    expect(unit?.data.total_price).toBeNull();
    expect(unit?.evidence.total_price).toBeUndefined();
  });
});

describe('fuse: rows the AI read from a price list', () => {
  const row = (overrides = {}) => ({
    building: '4', unit: '8', unit_model: '', floor: '', unit_kind: 'شقة', bedrooms: null, bathrooms: null,
    area_m2: 118.49, price_sar: 758336, status: 'available' as const, printed_row: '4 8 118.49 758,336', ...overrides,
  });

  it('proposes a unit that only the price list knows, marked as read by AI', () => {
    const [unit] = fuse([source('f', page(1, { visionUnits: [row()] }))]);
    expect(unit?.naturalKey).toBe('b4-u8');
    expect(unit?.conflicts).toContain('read_by_ai');
  });

  it('fills what a plan sheet left empty', () => {
    const [unit] = fuse([
      source('f', page(4, { layout: layout({ priceSar: null, pricePrinted: null }) })),
      source('g', page(1, { visionUnits: [row()] })),
    ]);
    expect(unit?.data.total_price).toBe(758336);
    expect(unit?.evidence.total_price?.[0]?.fileId).toBe('g');
  });

  it('flags two different prices instead of choosing one', () => {
    const [unit] = fuse([
      source('f', page(4, { layout: layout() })),
      source('g', page(1, { visionUnits: [row({ price_sar: 700000 })] })),
    ]);
    expect(unit?.data.total_price).toBe(758336);
    expect(unit?.conflicts).toContain('two_prices');
  });

  it('flags two files that give one unit two floors, two areas or two room counts, keeping both sources', () => {
    const [unit] = fuse([
      source('f', page(1, { visionUnits: [row({ floor: '2', bedrooms: 2 })] })),
      source('g', page(3, { visionUnits: [row({ floor: 'الأول', area_m2: 121, bedrooms: 3, price_sar: null })] })),
    ]);
    expect(unit?.conflicts).toEqual(expect.arrayContaining(['listed_on_two_floors', 'listed_with_two_areas', 'two_room_counts']));
    expect(unit?.evidence.floor?.map((e) => e.fileId)).toEqual(['f', 'g']);
    expect(unit?.data.unit_area).toBe(118.49);
  });

  it('does not flag the same floor written two ways', () => {
    const [unit] = fuse([
      source('f', page(1, { visionUnits: [row({ floor: '0' })] })),
      source('g', page(3, { visionUnits: [row({ floor: 'الأرضي', price_sar: null })] })),
    ]);
    expect(unit?.conflicts).not.toContain('listed_on_two_floors');
  });

  it('stores floors as the app stores them', () => {
    const list = fuse([source('f', page(1, { visionUnits: [row({ floor: 'الأرضي' }), row({ unit: '9', floor: 'الملحق' })] }))]);
    expect(list.map((p) => p.data.floor)).toEqual(['ارضي', 'الروف']);
  });

  it('skips a row with no unit number', () => {
    expect(fuse([source('f', page(1, { visionUnits: [row({ unit: '' })] }))])).toEqual([]);
  });
});

describe('fuse: site plans with floor sheets', () => {
  const site = (plots: Plot[]) => page(2, { kind: 'site_plan', site: { plots, width: 1190, height: 842 } });

  it('makes one unit per level when every level is its own home', () => {
    const list = fuse([
      source('f', site([plot('06', 'G')])),
      source('f', page(4, { floor: floor('ground', 3, true) })),
      source('f', page(5, { floor: floor('first', 3, true) })),
      source('f', page(6, { floor: floor('roof', 2, true) })),
    ]);
    expect(list.map((p) => p.naturalKey).sort()).toEqual(['plot-G-06-first', 'plot-G-06-ground', 'plot-G-06-roof']);
    expect(list.every((p) => p.data.unit_type === 'دور')).toBe(true);
  });

  it('makes one villa when only the ground floor has a kitchen', () => {
    const list = fuse([
      source('f', site([plot('01', 'A')])),
      source('f', page(4, { floor: floor('ground', 1, true, 'A') })),
      source('f', page(5, { floor: floor('first', 4, false, 'A') })),
    ]);
    expect(list).toHaveLength(1);
    expect(list[0]?.data).toMatchObject({ unit_type: 'فيلا', bedrooms: 5, unit_area: 300 });
  });

  it('joins a floor without a kitchen to the home below it, as a duplex', () => {
    const list = fuse([
      source('f', site([plot('06', 'B')])),
      source('f', page(4, { floor: floor('ground', 2, true, 'B') })),
      source('f', page(5, { floor: floor('first', 1, true, 'B') })),
      source('f', page(6, { floor: floor('second', 3, false, 'B') })),
    ]);
    expect(list.map((p) => p.naturalKey).sort()).toEqual(['plot-B-06-first', 'plot-B-06-ground']);
    const duplex = list.find((p) => p.naturalKey === 'plot-B-06-first');
    expect(duplex?.data).toMatchObject({ unit_type: 'دبلكس', floor: 'اول', bedrooms: 4, unit_area: 300, unit_plan_ref: 'f:5' });
    expect(duplex?.conflicts).toEqual(expect.arrayContaining(['sold_by_floor', 'floor_joined_below']));
    expect(list.find((p) => p.naturalKey === 'plot-B-06-ground')?.data).toMatchObject({ unit_type: 'دور', floor: 'ارضي', bedrooms: 2, unit_area: 150 });
  });

  it('keeps a villa whole when its ground floor has one bedroom, whatever is labelled upstairs', () => {
    const list = fuse([
      source('f', site([plot('01', 'A')])),
      source('f', page(4, { floor: floor('ground', 1, true, 'A') })),
      source('f', page(5, { floor: floor('first', 4, true, 'A') })),
    ]);
    expect(list).toHaveLength(1);
    expect(list[0]?.data).toMatchObject({ unit_type: 'فيلا', floor: null, bedrooms: 5 });
    expect(list[0]?.conflicts).not.toContain('sold_by_floor');
  });

  it('gives a floor unit its private roof without calling it a duplex', () => {
    const list = fuse([
      source('f', site([plot('06', 'G')])),
      source('f', page(4, { floor: floor('ground', 3, true) })),
      source('f', page(5, { floor: floor('first', 3, true) })),
      source('f', page(6, { floor: floor('roof', 0, false) })),
    ]);
    expect(list.map((p) => p.naturalKey).sort()).toEqual(['plot-G-06-first', 'plot-G-06-ground']);
    expect(list.find((p) => p.naturalKey === 'plot-G-06-first')?.data).toMatchObject({ unit_type: 'دور', bedrooms: 3, unit_area: 300 });
  });

  it('marks a measured area as measured and leaves the price empty', () => {
    const [unit] = fuse([
      source('f', site([plot('01', 'A')])),
      source('f', page(4, { floor: floor('ground', 3, false, 'A') })),
    ]);
    expect(unit?.conflicts).toContain('area_measured_not_printed');
    expect(unit?.data.total_price).toBeNull();
  });

  it('proposes nothing for a plot whose type has no sheet', () => {
    expect(fuse([source('f', site([plot('01', 'Z')]))])).toEqual([]);
  });
});

describe('fuse: floor sheets without a site plan', () => {
  it('proposes each floor of a type as its own unit when every floor is a home', () => {
    const list = fuse([
      source('f', page(1, { floor: floor('ground', 3, true, 'A') })),
      source('f', page(2, { floor: floor('first', 3, true, 'A') })),
      source('f', page(3, { floor: floor('second', 2, true, 'A') })),
    ]);
    expect(list.map((p) => p.naturalKey)).toEqual(['type-A-ground', 'type-A-first', 'type-A-second']);
    expect(list.map((p) => [p.data.floor, p.data.unit_type, p.data.bedrooms, p.data.unit_area, p.data.unit_plan_ref])).toEqual([
      ['ارضي', 'دور', 3, 150, 'f:1'],
      ['اول', 'دور', 3, 150, 'f:2'],
      ['ثاني', 'دور', 2, 150, 'f:3'],
    ]);
    expect(list.every((p) => p.conflicts.includes('sold_by_floor') && p.conflicts.includes('no_site_plan_count_unknown'))).toBe(true);
    expect(list[1]?.evidence.floor?.[0]).toMatchObject({ fileId: 'f', page: 2 });
  });

  it('proposes a villa once, over all its floors', () => {
    const list = fuse([
      source('f', page(1, { floor: floor('ground', 1, true, 'V') })),
      source('f', page(2, { floor: floor('first', 4, false, 'V') })),
    ]);
    expect(list.map((p) => p.naturalKey)).toEqual(['type-V']);
    expect(list[0]?.data).toMatchObject({ unit_type: 'فيلا', floor: null, bedrooms: 5, unit_area: 300 });
  });
});

describe('countedRooms', () => {
  it('keeps the labels when there is no AI count, and asks for a look at one toilet', () => {
    const counted = countedRooms({ bedrooms: 3, toilets: 1 }, null);
    expect(counted.toilets).toBe(1);
    expect(counted.notes).toEqual(['few_toilet_labels']);
  });

  it('takes a higher AI count, because rooms can go unlabelled', () => {
    const ai = { bedrooms: 3, bathrooms: 3, kitchens: 1, living_rooms: 1, maid_rooms: 1, balconies: 0, notes: '' };
    const counted = countedRooms({ bedrooms: 3, toilets: 1 }, ai);
    expect(counted.toilets).toBe(3);
    expect(counted.route).toBe('vision');
    expect(counted.notes).toEqual(['rooms_counted_by_ai']);
  });

  it('never lets a lower AI count remove a labelled room', () => {
    const ai = { bedrooms: 2, bathrooms: 4, kitchens: 1, living_rooms: 1, maid_rooms: 0, balconies: 0, notes: '' };
    const counted = countedRooms({ bedrooms: 3, toilets: 4 }, ai);
    expect(counted.bedrooms).toBe(3);
    expect(counted.notes).toEqual(['room_count_disagrees']);
  });
});

describe('fuse: disagreements a person settles (business review B1, B2, S1, S3)', () => {
  const row = (overrides = {}) => ({
    building: '4', unit: '8', unit_model: '', floor: '', unit_kind: 'شقة', bedrooms: null, bathrooms: null,
    area_m2: 118.49, price_sar: 758336, status: 'available' as const, printed_row: '4 8 118.49 758,336', ...overrides,
  });
  it('keeps the second value with its source, so the review can show both', () => {
    const [unit] = fuse([
      source('f', page(1, { visionUnits: [row({ floor: '2' })] })),
      source('g', page(3, { visionUnits: [row({ floor: '1', price_sar: null })] })),
    ]);
    expect(unit?.evidence.floor?.[1]?.value).toBe('اول');
  });
  it('never flags a basement against the first floor as the same, nor a roof at all', () => {
    const [a] = fuse([source('f', page(1, { visionUnits: [row({ floor: 'B1' })] })), source('g', page(3, { visionUnits: [row({ floor: '1', price_sar: null })] }))]);
    expect(a?.conflicts).toContain('listed_on_two_floors');
    const [b] = fuse([source('f', page(1, { visionUnits: [row({ floor: 'الروف' })] })), source('g', page(3, { visionUnits: [row({ floor: '3', price_sar: null })] }))]);
    expect(b?.conflicts).not.toContain('listed_on_two_floors');
  });
});

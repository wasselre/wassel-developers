import { describe, expect, it } from 'vitest';
import { fuse, type SourcePage } from '../fuse.ts';
import { readUnitSheet } from '../extract/unitSheet.ts';
import type { FloorFacts } from '../extract/floorPlan.ts';
import type { NamedUnit } from '../extract/unitList.ts';
import type { Room } from '../geometry/rooms.ts';
import type { PageResult } from '../pipeline.ts';
import type { AreaReading, RoomMeasurement } from '../shared/areas.ts';
import { collectAreaSources } from '../shared/areas.ts';
import { box, text } from './helpers.ts';

const inventory: PageResult['inventory'] = {
  pageNumber: 1, widthMm: 420, heightMm: 297, chars: 100, arabicChars: 0,
  segments: 1000, imageCover: 0, layerCount: 0, routes: [],
};
const page = (pageNumber: number, partial: Partial<PageResult>): PageResult => ({
  pageNumber, inventory, kind: 'unknown', scale: null, layout: null, floor: null,
  site: null, needsVision: false, ...partial,
});
const source = (p: PageResult): SourcePage => ({ fileId: 'synthetic', page: p });
const readings = (p: ReturnType<typeof fuse>[number]): AreaReading[] => (p.data.area_readings ?? []) as AreaReading[];
const rooms = (p: ReturnType<typeof fuse>[number]): RoomMeasurement[] => (p.data.room_measurements ?? []) as RoomMeasurement[];
const room = (id: number, label: string, areaM2: number): Room => ({
  id, label, areaM2, widthM: id + 1, depthM: 4,
  box: box(id * 20, 10, id * 20 + 15, 30),
});
const measured = (roomGeometry: Room[], trusted = true, continues = false): NonNullable<NamedUnit['measured']> => ({
  areaM2: roomGeometry.filter((r) => !/TERRACE|OPEN/.test(r.label ?? '')).reduce((sum, r) => sum + r.areaM2, 0),
  outsideM2: roomGeometry.filter((r) => /TERRACE/.test(r.label ?? '')).reduce((sum, r) => sum + r.areaM2, 0),
  bedrooms: 1, toilets: 1, rooms: roomGeometry.map((r) => r.label ?? '?'), roomGeometry, trusted, continues,
});
const named = (code: string, geometry: Room[], trusted = true, continues = false): NamedUnit => ({
  building: null, code, floor: '4', model: 'A', kind: 'شقة', bedrooms: null,
  areaM2: null, areaPrinted: null, printed: `UNIT ${code}`, box: box(0, 0, 30, 12),
  source: 'plate_label', notes: [], perFloor: false, measured: measured(geometry, trusted, continues),
});

describe('area and room source facts', () => {
  it('keeps absent availability null while retaining explicit status readings', () => {
    const [unstruck] = fuse([source(page(1, {
      layout: {
        typeCode: 'A', typeBox: box(0, 0, 1, 1), areaM2: 100, areaBox: box(0, 0, 1, 1),
        areaPrinted: 'TOTAL AREA 100 m²', priceSar: 500000, priceBox: box(0, 0, 1, 1),
        pricePrinted: '500000', rows: [{ building: '1', unit: '2', box: box(0, 0, 1, 1), printed: '1 2', struck: false }],
        rooms: { bedrooms: 2, toilets: 2, components: [] }, listHeader: true,
      },
    }))]);
    expect(unstruck?.data.unit_status).toBeNull();
    expect(unstruck?.evidence.unit_status).toBeUndefined();

    const [explicit, unknown] = fuse([source(page(2, {
      visionUnits: [
        { building: '1', unit: '3', unit_model: '', floor: '', unit_kind: 'شقة', bedrooms: 2, bathrooms: 2, area_m2: 100, price_sar: 500000, status: 'reserved', printed_row: 'UNIT 3 RESERVED' },
        { building: '1', unit: '4', unit_model: '', floor: '', unit_kind: 'شقة', bedrooms: 2, bathrooms: 2, area_m2: 100, price_sar: 500000, status: 'unknown', printed_row: 'UNIT 4 500000' },
      ],
    }))]);
    expect(explicit?.data.unit_status).toBe('reserved');
    expect(unknown?.data.unit_status).toBeNull();
  });

  it('distinguishes ordinary total/private/shared without inventing registered meanings', () => {
    const facts = readUnitSheet([
      text('TOTAL AREA 240 m²', box(10, 10, 180, 25)),
      text('PRIVATE AREA 190 m²', box(10, 35, 190, 50)),
      text('SHARED AREA 50 m²', box(10, 60, 180, 75)),
    ]);
    expect(facts.statedAreas?.map((area) => area.kind)).toEqual(['total', 'private', 'shared']);
    expect(facts.area).toMatchObject({ kind: 'total', value: 240 });
    expect(facts.statedAreas?.some((area) => area.kind.startsWith('registered_'))).toBe(false);
  });

  it('enriches without reinterpreting the scalar area or measured interior', () => {
    const unit = readUnitSheet([
      text('UNIT 7', box(10, 10, 70, 25)),
      text('TOTAL BUILT-UP 200 m²', box(10, 35, 190, 50)),
      text('PRIVATE AREA 170 m²', box(10, 60, 190, 75)),
    ]);
    const floor: FloorFacts = {
      typeCode: null, level: 'unit', counts: { bedrooms: 2, toilets: 2, components: [] },
      rooms: [room(1, 'BEDROOM', 20)], enclosedM2: 180, walls: null,
    };
    const [proposal] = fuse([source(page(1, { kind: 'floor_plan', unit, floor }))]);
    expect(proposal?.data).toMatchObject({ unit_area: 200, unit_status: null, bedrooms: 2, bathrooms: 2 });
    expect(readings(proposal!).map((reading) => [reading.kind, reading.method, reading.value])).toEqual(expect.arrayContaining([
      ['built_up', 'stated', 200], ['private', 'stated', 170], ['interior', 'measured', 180],
    ]));
    expect(rooms(proposal!)[0]).toMatchObject({
      unitId: 'u7', roomKey: 'synthetic-p1-room-1', statedWidthM: null, statedDepthM: null,
      measuredAreaM2: 20, measuredApproximate: true, measuredExtentXM: 2, measuredExtentYM: 4,
      measuredPageExtents: box(20, 10, 35, 30), indoorSumEligible: true,
    });
  });

  it('retains only each plate unit’s own rooms and excludes outdoor/untrusted/continuing sums', () => {
    const [a, b] = fuse([source(page(8, {
      kind: 'floor_plan',
      floor: { typeCode: null, level: 'all', counts: { bedrooms: 2, toilets: 2, components: [] }, rooms: [room(1, 'BEDROOM', 20), room(2, 'KITCHEN', 10)], enclosedM2: 65, walls: null },
      units: [
        named('101', [room(1, 'BEDROOM', 20), room(2, 'TERRACE', 8)]),
        named('102', [room(3, 'BEDROOM', 25), room(4, 'OPEN', 5)], false, true),
      ],
    }))]);
    expect(a?.naturalKey).toBe('u101');
    expect(b?.naturalKey).toBe('u102');
    expect(rooms(a!).map((r) => r.roomKey)).toEqual(['synthetic-p8-room-1', 'synthetic-p8-room-2']);
    expect(rooms(b!).map((r) => r.roomKey)).toEqual(['synthetic-p8-room-3', 'synthetic-p8-room-4']);
    expect(rooms(a!).every((r) => r.unitId === 'u101')).toBe(true);
    expect(rooms(b!).every((r) => r.unitId === 'u102')).toBe(true);
    expect(rooms(a!).find((r) => r.label === 'TERRACE')).toMatchObject({ outdoor: true, indoorSumEligible: false });
    expect(rooms(b!).every((r) => r.trusted === false && r.continuingUnit === true && !r.indoorSumEligible)).toBe(true);
    expect(readings(a!).find((r) => r.kind === 'interior')).toMatchObject({ method: 'measured', value: 20, unitId: 'u101' });
    const sums = collectAreaSources({ unitId: 'u101', unitArea: a!.data.unit_area ?? null, rooms: rooms(a!) });
    expect(sums.values.room_measured_area).toBe(20);
    expect(collectAreaSources({ unitId: 'u102', unitArea: null, rooms: rooms(b!) }).values.room_measured_area).toBeNull();
  });
});

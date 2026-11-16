import { describe, expect, it, vi } from 'vitest';

// Measuring drawn plates is heavy; Studio ran these with a 60-second limit.
vi.setConfig({ testTimeout: 60_000 });
import { findRooms } from '../geometry/rooms.ts';
import { splitPlate } from '../geometry/units.ts';
import { readFloorPlan } from '../extract/floorPlan.ts';
import { fuse, type SourcePage } from '../fuse.ts';
import type { NamedUnit } from '../extract/unitList.ts';
import type { PageResult } from '../pipeline.ts';
import type { PageInventory, TextItem } from '../types.ts';
import { box, pageOf, text, vectorOf } from './helpers.ts';

type Segment = [number, number, number, number, string, string, number?];
/** 1 m is 50 pt, the building starts 50 pt into the page. */
const M = 50;
const O = 50;
const pt = (m: number): number => O + m * M;
const metersPerPoint = 1 / M;
const FACE = 0.1;

/** A wall between two points along one axis as its two faces, with openings (in metres along it) left out
 *  unless `threshold` runs the faces straight across them. */
function wall(x0: number, y0: number, x1: number, y1: number, gaps: Array<[number, number]> = [], threshold = false): Segment[] {
  const horizontal = y0 === y1;
  const out: Segment[] = [];
  const from = horizontal ? x0 : y0;
  const to = horizontal ? x1 : y1;
  const pieces: Array<[number, number]> = [];
  let start = from;
  for (const [a, b] of threshold ? [] : gaps) {
    pieces.push([start, a]);
    start = b;
  }
  pieces.push([start, to]);
  for (const [a, b] of pieces) {
    for (const side of [-FACE, FACE]) {
      out.push(horizontal ? [pt(a), pt(y0 + side), pt(b), pt(y0 + side), 'WALL', ''] : [pt(x0 + side), pt(a), pt(x0 + side), pt(b), 'WALL', '']);
    }
  }
  return out;
}

/** A door hinged at (hx, hy), swinging `dir` (+1 or -1) off a horizontal wall: a leaf and a quarter arc. */
function door(hx: number, hy: number, width: number, dir: 1 | -1): Segment[] {
  const out: Segment[] = [[pt(hx), pt(hy), pt(hx), pt(hy + dir * width), 'DOOR', '']];
  const steps = 8;
  for (let i = 0; i < steps; i++) {
    const a0 = (Math.PI / 2) * (i / steps);
    const a1 = (Math.PI / 2) * ((i + 1) / steps);
    out.push([pt(hx + width * Math.cos(a0)), pt(hy + dir * width * Math.sin(a0)), pt(hx + width * Math.cos(a1)), pt(hy + dir * width * Math.sin(a1)), 'DOOR', '']);
  }
  return out;
}

const at = (str: string, xm: number, ym: number): TextItem => text(str, box(pt(xm), pt(ym), pt(xm) + str.length * 5, pt(ym) + 10));

/**
 * Four units around a corridor (y 5 to 7). Units 101 and 102 open through gaps in the corridor wall,
 * 103 through a doorway whose wall lines run straight across it, 104 has no door to the corridor.
 * Each unit is a living room and a bedroom joined by an opening; 101's bedroom backs onto 102's
 * living room through a plain wall.
 */
function plate(livingOf104 = 'LIVING') {
  const segments: Segment[] = [
    ...wall(0, 0, 20, 0), ...wall(0, 12, 20, 12), ...wall(0, 0, 0, 12), ...wall(20, 0, 20, 12),
    ...wall(0, 5, 20, 5, [[3, 3.9], [13, 13.9]]), ...door(3, 5, 0.9, -1), ...door(13, 5, 0.9, -1),
    ...wall(0, 7, 20, 7, [[3, 3.9]], true), ...door(3, 7, 0.9, 1),
    ...wall(10, 0, 10, 5), ...wall(10, 7, 10, 12),
    ...wall(6, 0, 6, 5, [[1, 2]]), ...wall(16, 0, 16, 5, [[1, 2]]), ...wall(6, 7, 6, 12, [[9, 10]]), ...wall(16, 7, 16, 12, [[9, 10]]),
  ];
  const labels = [at('UNIT 101', 1, 2.6), at('UNIT 102', 11, 2.6), at('UNIT 103', 1, 9.6), at('UNIT 104', 11, 9.6)];
  const rooms = [
    at('LIVING', 2, 1), at('BEDROOM', 7.5, 2.5), at('LIVING', 12, 1), at('BEDROOM', 17.5, 2.5),
    at('LIVING', 2, 11), at('BEDROOM', 7.5, 9.5), at(livingOf104, 12, 11), at('BEDROOM', 17.5, 9.5), at('CORRIDOR', 9, 5.8),
  ];
  // A sheet holds its plate with room to spare: a space spanning most of the sheet is taken for its frame.
  return { page: pageOf({ width: pt(20) + 8 * O, height: pt(12) + 8 * O, text: [...labels, ...rooms], vector: vectorOf(segments) }), labels };
}

describe('splitting a measured plate between the units it names', () => {
  const { page, labels } = plate();
  const found = findRooms(page, metersPerPoint)!;
  const split = splitPlate(found, labels, metersPerPoint);
  const unit = (code: string) => split.units.find((u) => labels[u.index]!.str === `UNIT ${code}`);

  it('gives every unit its living room and bedroom, and leaves the corridor common', () => {
    expect(split.units).toHaveLength(4);
    for (const code of ['101', '102', '103', '104']) {
      const u = unit(code)!;
      expect(u.trusted).toBe(true);
      expect(u.bedrooms).toBe(1);
      expect(u.rooms.map((r) => r.label).sort()).toEqual(['BEDROOM', 'LIVING']);
      // 10 m x 5 m less the walls: about 45 m² of rooms.
      expect(u.areaM2).toBeGreaterThan(40);
      expect(u.areaM2).toBeLessThan(50);
    }
    expect(split.common.map((r) => r.label)).toEqual(['CORRIDOR']);
  });

  it('links a unit through a doorway its wall lines run across, never through a plain wall', () => {
    // 103's door to the corridor is drawn over a closed wall; 101's bedroom and 102's living room share a plain wall.
    expect(unit('103')!.rooms).toHaveLength(2);
    expect(unit('101')!.rooms.some((r) => unit('102')!.rooms.includes(r))).toBe(false);
  });

  it('doubts a unit with a room too big for its label', () => {
    // 104's living room labelled "BATH": 27 m² of bath is open ground the walls let in.
    const leaky = plate('BATH');
    const leakySplit = splitPlate(findRooms(leaky.page, metersPerPoint)!, leaky.labels, metersPerPoint);
    const u104 = leakySplit.units.find((u) => leaky.labels[u.index]!.str === 'UNIT 104')!;
    expect(u104.trusted).toBe(false);
    expect(leakySplit.units.filter((u) => u.trusted)).toHaveLength(3);
  });

  it("marks a unit whose own room holds a stair's UP as continuing", () => {
    // An "UP" printed in 101's living room: its stair goes to another storey.
    const withStair = plate();
    const up = at('UP', 3, 2);
    const stairPage = { ...withStair.page, text: [...withStair.page.text, up] };
    const split2 = splitPlate(findRooms(stairPage, metersPerPoint)!, withStair.labels, metersPerPoint, [up.box]);
    expect(split2.units.find((u) => withStair.labels[u.index]!.str === 'UNIT 101')!.continues).toBe(true);
    expect(split2.units.filter((u) => u.continues)).toHaveLength(1);
    const facts = readFloorPlan(stairPage, metersPerPoint, null, { unitLabels: withStair.labels });
    expect(facts.unitRooms!.filter((u) => u.continues)).toHaveLength(1);
  });

  it('is read by the floor-plan reader when the plate names its units', () => {
    const facts = readFloorPlan(page, metersPerPoint, null, { unitLabels: labels });
    expect(facts.unitRooms).toHaveLength(4);
    expect(facts.unitRooms!.every((u) => u.trusted && u.bedrooms === 1)).toBe(true);
  });
});

describe('a plate unit measured inside its walls', () => {
  const inventory: PageInventory = { pageNumber: 3, widthMm: 594, heightMm: 420, chars: 400, arabicChars: 0, segments: 5000, imageCover: 0, layerCount: 3, routes: ['text', 'vector'] };
  const named = (code: string, overrides: Partial<NamedUnit>): NamedUnit => ({
    building: null, code, floor: 'اول', model: null, kind: null, bedrooms: null, areaM2: null, areaPrinted: null,
    printed: `UNIT ${code}`, box: box(10, 10, 40, 20), source: 'plate_label', notes: [], perFloor: false, ...overrides,
  });
  const measured = { areaM2: 46.2, outsideM2: 0, bedrooms: 1, toilets: 1, rooms: ['LIVING', 'BEDROOM', 'BATH'], trusted: true };
  const page = (units: NamedUnit[]): PageResult => ({ pageNumber: 3, inventory, kind: 'floor_plan', scale: null, layout: null, floor: null, site: null, needsVision: false, units });
  const source = (units: NamedUnit[]): SourcePage => ({ fileId: 'f', page: page(units), fileName: 'plate.pdf', pageCount: 4 });

  it('takes its area and counts from its walls when the plate prints none, and says so', () => {
    const [p] = fuse([source([named('101', { measured })])]);
    expect(p!.data).toMatchObject({ unit_number: 101, unit_area: 46.2, bedrooms: 1, bathrooms: 1 });
    expect(p!.conflicts).toEqual(expect.arrayContaining(['area_measured_not_printed', 'rooms_counted_from_plate']));
    expect(p!.evidence.unit_area?.[0]?.printed).toContain('measured inside its walls');
  });

  it('fills nothing from a unit whose own stair goes to another storey', () => {
    const [duplex] = fuse([source([named('108', { measured: { ...measured, continues: true } })])]);
    expect(duplex!.data.unit_area).toBeNull();
    expect(duplex!.data.bedrooms).toBeNull();
    expect(duplex!.conflicts).toContain('unit_continues_on_another_floor');
    expect(duplex!.conflicts).not.toContain('measured_area_disagrees');
  });

  it('leaves what any sheet measured on a unit another of its sheets shows going on to another floor', () => {
    // Boston's 601: the sixth-floor plate prints its area and measures a bath; its own stair shows only on the roof plate.
    const sixth = source([named('601', { areaM2: 128.3, areaPrinted: 'UNIT 601 1,381 SF', bedrooms: 2, measured: { ...measured, areaM2: 108, bedrooms: 2, toilets: 1 } })]);
    const roof = source([named('601', { measured: { ...measured, areaM2: 71.2, bedrooms: 0, toilets: 0, rooms: ['DECK'], continues: true } })]);
    for (const order of [[sixth, roof], [roof, sixth]]) {
      const [unit] = fuse(order);
      expect(unit!.data).toMatchObject({ unit_area: 128.3, bedrooms: 2, bathrooms: null });
      expect(unit!.conflicts).toContain('unit_continues_on_another_floor');
      expect(unit!.conflicts).not.toContain('rooms_counted_from_plate');
      // The bath counted on one storey stays listed, as that storey's, for the person to weigh.
      expect(unit!.evidence.bathrooms?.[0]?.measured).toBeUndefined();
      expect(unit!.evidence.bathrooms?.[0]?.explain?.at(-1)).toEqual({ key: 'oneStoreyOnly' });
    }
  });

  it('notes a measured value only where it is used', () => {
    // Unit 601 prints its area on the sixth-floor plate; the roof plate measures its deck share with nothing printed.
    const sixth = source([named('601', { areaM2: 128.3, areaPrinted: 'UNIT 601 1,381 SF' })]);
    const roof = source([named('601', { measured: { ...measured, areaM2: 71.2, bedrooms: 0, toilets: 0, rooms: ['DECK'] } })]);
    const [unit] = fuse([sixth, roof]);
    expect(unit!.data.unit_area).toBe(128.3);
    expect(unit!.conflicts).not.toContain('area_measured_not_printed');
    expect(unit!.conflicts).not.toContain('rooms_counted_from_plate');
  });

  it('keeps a printed area and flags one its rooms cannot fit, and uses nothing from a doubtful split', () => {
    const [fits] = fuse([source([named('102', { areaM2: 55, areaPrinted: 'UNIT 102 592 SF', measured })])]);
    expect(fits!.data.unit_area).toBe(55);
    expect(fits!.conflicts).not.toContain('measured_area_disagrees');
    const [bigger] = fuse([source([named('103', { areaM2: 40, areaPrinted: '430 SF', measured })])]);
    expect(bigger!.conflicts).toContain('measured_area_disagrees');
    // A split that cannot fit the printed area vouches for no count either.
    expect(bigger!.data.bedrooms).toBeNull();
    expect(bigger!.data.bathrooms).toBeNull();
    const [lost] = fuse([source([named('105', { areaM2: 106.5, areaPrinted: 'AREA = 106.53 SQM', measured: { ...measured, areaM2: 66.6 } })])]);
    expect(lost!.conflicts).toContain('measured_area_disagrees');
    expect(lost!.data.bathrooms).toBeNull();
    // The printed area stays, and the measured figure stands beside it for the person to weigh.
    expect(lost!.data.unit_area).toBe(106.5);
    expect(lost!.evidence.unit_area?.[1]).toMatchObject({ measured: true, explain: [{ key: 'measuredInsideRooms', values: { area: 66.6 } }, { key: 'againstPrinted', values: { printed: 106.5 } }] });
    expect(fits!.data.bedrooms).toBe(1);
    const [doubtful] = fuse([source([named('104', { measured: { ...measured, trusted: false } })])]);
    expect(doubtful!.data.unit_area).toBeNull();
    expect(doubtful!.data.bedrooms).toBeNull();
  });
});

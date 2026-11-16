import { describe, expect, it, vi } from 'vitest';

// Measuring drawn plates is heavy; Studio ran these with a 60-second limit.
vi.setConfig({ testTimeout: 60_000 });
import { detectScale, dimensionValue, fitScale, pairDimensions } from '../geometry/scale.ts';
import { findRooms, penWeights, roomLabels, wallSource } from '../geometry/rooms.ts';
import { countRooms } from '../extract/unitLayout.ts';
import { isUnitTypeTitle, readNamedUnits, typeTitles } from '../extract/unitList.ts';
import { readUnitSheet, textLines } from '../extract/unitSheet.ts';
import { classifyPage, inventoryOf } from '../classify.ts';
import type { TextItem } from '../types.ts';
import { box, pageOf, text, vectorOf } from './helpers.ts';
import { ink } from '../geometry/ink.ts';

type Segment = [number, number, number, number, string, string, number?];
const METERS_PER_FOOT = 0.3048;
const feet = (ft: number, inches = 0): number => (ft + inches / 12) * METERS_PER_FOOT;
/** An item placed by its top-left corner. */
const at = (str: string, x: number, y: number, w = str.length * 5, h = 10, size = 10, angle = 0): TextItem => text(str, box(x, y, x + w, y + h), 'page', size, angle);

/**
 * A dimension the way Revit plots it in black on no layer: the line overshoots its
 * two extension lines by 7 pt, a tick crosses it at each of them, and the label sits
 * centred 12 pt above. `k` is points per metre.
 */
function revitDimension(label: string, metres: number, x0: number, y: number, k: number, extra: Segment[] = []): { lines: Segment[]; label: TextItem } {
  const length = metres * k;
  const x1 = x0 + length;
  const lines: Segment[] = [
    [x0 - 7, y, x1 + 7, y, '', ink(0x000000), 0.5],
    [x0, y - 4, x0, y + 4, '', ink(0x000000), 0.5],
    [x1, y - 4, x1, y + 4, '', ink(0x000000), 0.5],
    ...extra,
  ];
  return { lines, label: at(label, (x0 + x1) / 2 - 16, y - 17, 32, 10, 10) };
}

describe('dimensions in feet and inches', () => {
  it('reads every way American drawings print them, and refuses what is not a length', () => {
    expect(dimensionValue(`12'-6"`)).toEqual({ value: feet(12, 6), unit: 'ft' });
    expect(dimensionValue(`14' - 1 1/2"`)?.value).toBeCloseTo(feet(14, 1.5), 6);
    expect(dimensionValue(`27'-11`)?.value).toBeCloseTo(feet(27, 11), 6);
    expect(dimensionValue(`12'`)?.value).toBeCloseTo(feet(12), 6);
    expect(dimensionValue(`12′-6″`)?.value).toBeCloseTo(feet(12, 6), 6);
    expect(dimensionValue(`6"`)?.value).toBeCloseTo(feet(0, 6), 6);
    expect(dimensionValue(`25' - 9" +/-`)?.value).toBeCloseTo(feet(25, 9), 6);
    expect(dimensionValue(`23' - 10 3/4" V.I.F.`)?.value).toBeCloseTo(feet(23, 10.75), 6);
    expect(dimensionValue(`16'+/-`)?.value).toBeCloseTo(feet(16), 6);
    expect(dimensionValue(`6'-8" MIN.`)?.value).toBeCloseTo(feet(6, 8), 6);
    // A label cut in two, two labels run together, and notes that only mention a length.
    expect(dimensionValue(`109'-`)).toBeNull();
    expect(dimensionValue(`8'12'`)).toBeNull();
    expect(dimensionValue(`12' CURB CUT`)).toBeNull();
    expect(dimensionValue(`4'-0" x 4'-0"`)).toBeNull();
    expect(dimensionValue(`2'x2' CONC. PAVERS`)).toBeNull();
    expect(dimensionValue(`0' (5'+2'+2')`)).toBeNull();
    // Metric labels still read as before.
    expect(dimensionValue('4.00')).toEqual({ value: 4, unit: 'm' });
    expect(dimensionValue('3425')).toEqual({ value: 3.425, unit: 'mm' });
  });
});

describe('a scale from black Revit dimension lines', () => {
  const k = 44;
  const dims = [
    revitDimension(`10' - 0"`, feet(10), 100, 100, k),
    revitDimension(`12' - 6"`, feet(12, 6), 100, 160, k),
    revitDimension(`8' - 4"`, feet(8, 4), 100, 220, k),
    revitDimension(`20' - 0"`, feet(20), 100, 280, k),
    // The neighbour's extension line stands a wall's width inside this one's end.
    revitDimension(`6' - 2 1/2"`, feet(6, 2.5), 100, 340, k, [[100 + feet(6, 2.5) * k - 5, 336, 100 + feet(6, 2.5) * k - 5, 344, '', ink(0x000000), 0.5]]),
  ];
  const page = pageOf({ text: dims.map((d) => d.label), vector: vectorOf(dims.flatMap((d) => d.lines)) });

  it('measures each line between its extension lines, whatever the overshoot', () => {
    const scale = detectScale(page);
    expect(scale?.labelUnit).toBe('ft');
    expect(scale?.agreeing).toBe(5);
    expect(scale!.metersPerPoint * k).toBeCloseTo(1, 3);
    expect(scale?.foreign).toBeUndefined();
    expect(scale?.extent).toBeDefined();
  });

  it('pairs a label with the black line under it, never with the white mask behind it', () => {
    const masked = pageOf({
      text: dims.map((d) => d.label),
      vector: vectorOf([...dims.flatMap((d) => d.lines), ...dims.map((d): Segment => [d.label.box.x0, d.label.box.y1 + 2, d.label.box.x1, d.label.box.y1 + 2, '', ink(0xffffff), 0.5])]),
    });
    expect(detectScale(masked)!.metersPerPoint * k).toBeCloseTo(1, 3);
  });

  it('leaves a label turned with a diagonal wall unpaired', () => {
    const turned = pageOf({ text: dims.map((d) => ({ ...d.label, angle: 45 })), vector: vectorOf(dims.flatMap((d) => d.lines)) });
    expect(pairDimensions(turned)).toHaveLength(0);
  });

  it('trusts four tick-measured pairs that share one ratio, but not four that only have lines', () => {
    const four = [dims[0]!, dims[1]!, { ...dims[0]!, label: at(`10' - 0"`, 300, 500) }, { ...dims[1]!, label: at(`12' - 6"`, 300, 560) }];
    const ticked = [
      revitDimension(`80' - 4"`, feet(80, 4), 50, 100, 30), revitDimension(`80' - 4"`, feet(80, 4), 50, 500, 30),
      revitDimension(`22' - 9 1/2"`, feet(22, 9.5), 50, 200, 30), revitDimension(`22' - 9 1/2"`, feet(22, 9.5), 50, 300, 30),
    ];
    const withTicks = pageOf({ text: ticked.map((d) => d.label), vector: vectorOf(ticked.flatMap((d) => d.lines)) });
    expect(detectScale(withTicks)!.metersPerPoint * 30).toBeCloseTo(1, 3);
    const linesOnly = pageOf({ text: ticked.map((d) => d.label), vector: vectorOf(ticked.flatMap((d) => d.lines.slice(0, 1))) });
    expect(detectScale(linesOnly)).toBeNull();
    expect(four).toHaveLength(4);
  });

  it('refuses ceiling-height notes that each sit by a light fixture of the same size', () => {
    // Six notes, four of them "8' - 6"", each above a 30 pt fixture edge with ticks at its ends.
    const notes = [`8' - 6"`, `8' - 6"`, `8' - 6"`, `8' - 6"`, `5' - 0"`, `10' - 0"`].map((label, i) => {
      const y = 100 + i * 60;
      const lines: Segment[] = [[100, y, 130, y, '', ink(0x000000), 0.5], [100, y - 4, 100, y + 4, '', ink(0x000000), 0.5], [130, y - 4, 130, y + 4, '', ink(0x000000), 0.5]];
      return { lines, label: at(label, 99, y - 17, 32, 10, 10) };
    });
    expect(detectScale(pageOf({ text: notes.map((n) => n.label), vector: vectorOf(notes.flatMap((n) => n.lines)) }))).toBeNull();
  });
});

describe('a sheet drawn at two scales', () => {
  const plan = [10, 12.5, 8, 20, 6, 15, 9, 11].map((ft, i) => revitDimension(`${Math.floor(ft)}' - ${Math.round((ft % 1) * 12)}"`, feet(ft), 100, 100 + i * 50, 59));
  // An enlarged bathroom beside the plan, at a scale half as fine again.
  const detail = [3, 2, 2.5, 3, 4].map((ft, i) => revitDimension(`${ft}' - 0"`, feet(ft), 1500, 100 + i * 50, 88));
  const page = pageOf({ width: 2000, height: 600, text: [...plan, ...detail].map((d) => d.label), vector: vectorOf([...plan, ...detail].flatMap((d) => d.lines)) });
  const scale = detectScale(page)!;

  it('takes the drawing with more dimensions and marks the other as foreign ground', () => {
    expect(scale.metersPerPoint * 59).toBeCloseTo(1, 3);
    expect(scale.foreign).toHaveLength(1);
    const ground = scale.foreign![0]!;
    // The foreign ground is where that drawing's labels stand.
    expect(ground.x0).toBeLessThan(1540);
    expect(ground.x1).toBeGreaterThan(1570);
    expect(scale.extent!.x1).toBeLessThan(1400);
  });

  it('fits a plain line when the pairs agree', () => {
    expect(fitScale(pairDimensions(pageOf({ text: plan.map((d) => d.label), vector: vectorOf(plan.flatMap((d) => d.lines)) })))?.foreign).toBeUndefined();
  });
});

describe('walls told apart by pen weight', () => {
  // A 4 m by 3 m room drawn as two faces 8 pt apart with the heavy pen, furniture and
  // hatching with the fine one, a title-block box with the heavy pen far to the right.
  const heavy = 1.2;
  const fine = 0.25;
  const rect = (x0: number, y0: number, x1: number, y1: number, pen: number): Segment[] => [
    [x0, y0, x1, y0, '', ink(0x000000), pen], [x1, y0, x1, y1, '', ink(0x000000), pen], [x1, y1, x0, y1, '', ink(0x000000), pen], [x0, y1, x0, y0, '', ink(0x000000), pen],
  ];
  const hatch: Segment[] = Array.from({ length: 30 }, (_, i): Segment => [120, 120 + i * 4, 280, 120 + i * 4, '', ink(0x000000), fine]);
  const segments: Segment[] = [...rect(100, 100, 300, 250, heavy), ...rect(108, 108, 292, 242, heavy), ...hatch, ...rect(150, 150, 190, 180, fine), ...rect(450, 300, 550, 380, heavy)];
  const page = pageOf({ width: 600, height: 400, text: [at('LIVING', 185, 170, 30, 10)], vector: vectorOf(segments) });
  const metersPerPoint = 0.02;

  it('takes the heavy pen for walls once the fine pen draws most of the page', () => {
    expect(wallSource(page)).toBe('pens');
    expect(penWeights(page.vector)?.wall).toBeCloseTo(0.72, 5);
  });

  it('finds the labelled room and drops the title block box far from any label', () => {
    const found = findRooms(page, metersPerPoint)!;
    expect(found.rooms.map((r) => r.label)).toEqual(['LIVING']);
    expect(found.rooms[0]!.areaM2).toBeCloseTo((184 * 0.02) * (134 * 0.02), 0);
  });

  it('keeps only rooms that lie on the measured ground, and none on foreign ground', () => {
    expect(findRooms(page, metersPerPoint, { within: box(90, 90, 310, 260) })!.rooms).toHaveLength(1);
    expect(findRooms(page, metersPerPoint, { within: box(400, 0, 440, 400) })!.rooms).toHaveLength(0);
    expect(findRooms(page, metersPerPoint, { exclude: [box(0, 0, 320, 300)] })!.rooms.map((r) => r.label)).not.toContain('LIVING');
  });
});

describe("another floor's outline drawn in red on the wall layer", () => {
  // Block G's first floor: its walls in grey, the ground floor's outline brought in by reference in
  // red on the same layer, 1.6 m out from the building. The strip between them is no room.
  const rect = (x0: number, y0: number, x1: number, y1: number, color: string): Segment[] => [
    [x0, y0, x1, y0, 'A-WALL', color], [x1, y0, x1, y1, 'A-WALL', color], [x1, y1, x0, y1, 'A-WALL', color], [x0, y1, x0, y0, 'A-WALL', color],
  ];
  // Two rooms, each wall drawn as two faces; the outline is drawn the same way, 6 pt thick.
  const walls = [...rect(100, 100, 300, 250, ink(0x636466)), ...rect(108, 108, 292, 242, ink(0x636466)), ...rect(300, 100, 500, 250, ink(0x636466)), ...rect(308, 108, 492, 242, ink(0x636466))];
  const red = ink(0xff0000);
  const outline: Segment[] = [
    [20, 100, 100, 100, 'A-WALL', red], [26, 106, 100, 106, 'A-WALL', red], [20, 250, 100, 250, 'A-WALL', red], [26, 244, 100, 244, 'A-WALL', red],
    [20, 100, 20, 250, 'A-WALL', red], [26, 106, 26, 244, 'A-WALL', red],
  ];
  const sheet = (segments: Segment[]) => pageOf({ width: 600, height: 400, text: [at('BEDROOM', 175, 170, 40, 10), at('LIVING', 380, 170, 30, 10)], vector: vectorOf(segments) });

  it('bounds no room, while a sheet drawn all in red keeps its walls', () => {
    const found = findRooms(sheet([...walls, ...outline]), 0.02)!;
    expect(found.rooms.map((r) => r.label).sort()).toEqual(['BEDROOM', 'LIVING']);
    expect(found.enclosedM2).toBeCloseTo(2 * 184 * 0.02 * 134 * 0.02, 0);
    // Read as a wall, the outline closes the strip into a third space beside the bedroom.
    const allRed = [...walls, ...outline].map((s): Segment => [s[0], s[1], s[2], s[3], s[4], red]);
    expect(findRooms(sheet(allRed), 0.02)!.rooms).toHaveLength(3);
  });

  it('lists a void labelled OPEN but leaves it out of the enclosed area', () => {
    const open = pageOf({
      width: 600,
      height: 400,
      text: [at('BEDROOM', 175, 170, 40, 10), at('OPEN TO BELOW', 380, 170, 30, 10)],
      vector: vectorOf(walls),
    });
    const found = findRooms(open, 0.02)!;
    expect(found.rooms.map((room) => room.label)).toEqual(['BEDROOM', 'OPEN']);
    // Measured off a raster: whole square metres, as the other room tests compare.
    expect(found.enclosedM2).toBeCloseTo(184 * 0.02 * 134 * 0.02, 0);
  });
});

describe('American room labels', () => {
  it('reads "BED 1", "W.I.C", "DEN", "CL" and a shared "KITCHEN/DINING"', () => {
    const items = [at('BED 1', 10, 10), at('W.I.C', 10, 30), at('DEN', 10, 50), at('CL', 10, 70), at('KITCHEN/DINING', 10, 90), at('BED 2', 10, 110), at('BATH', 10, 130)];
    expect(roomLabels(items).map((l) => l.word)).toEqual(['BED', 'W.I.C', 'DEN', 'CL', 'KITCHEN', 'DINING', 'BED', 'BATH']);
    const counts = countRooms(pageOf({ text: items }));
    expect(counts.bedrooms).toBe(2);
    expect(counts.toilets).toBe(1);
  });

  it('reads no room out of a keynote that mentions one', () => {
    const notes = [at('TOILET PAPER DISPENSER (BY OWNER)', 10, 10), at('BATH TOWEL HOLDER', 10, 30), at('BATHROOM FAN. BOTH VISUAL AND AUDIBLE', 10, 50), at('BLDG 1 - 1 BED CORNER UNIT', 10, 70)];
    expect(roomLabels(notes)).toHaveLength(0);
    expect(roomLabels([at('OPEN TO BELOW', 10, 10), at('WALK-IN CLOSET', 10, 30), at('MASTER BEDROOM 2', 10, 50)]).map((l) => l.word)).toEqual(['OPEN', 'CLOSET', 'MASTER', 'BEDROOM']);
  });
});

describe('an American plate with "UNIT 3A" over "696 SF" in each box', () => {
  const items = [
    at('THIRD FLOOR', 1200, 1600, 80, 14, 14),
    at('UNIT 3A', 300, 500, 40, 12, 12.5), at('696 SF', 302, 516, 36, 12, 12.5),
    at('UNIT 3B', 1300, 500, 40, 12, 12.5), at('785 SF', 1302, 516, 36, 12, 12.5),
    at('UNIT 3C', 800, 1200, 40, 12, 12.5), at('860 SF', 802, 1216, 36, 12, 12.5),
    at('BATH', 330, 700, 20, 7, 6.5), at('(TYPE A)', 326, 709, 30, 7, 6.5), at('UTILITY 6 (TYPE B)', 820, 760, 70, 9, 9.5), at('TYPE (A)', 1320, 700, 30, 7, 6.6),
  ];
  const page = pageOf({ width: 2592, height: 1728, text: items });

  it('names each unit with its area in metres and the page floor, and takes no bathroom type for a unit type', () => {
    expect(typeTitles(textLines(items))).toHaveLength(0);
    const units = readNamedUnits(page, null, readUnitSheet(items), false);
    expect(units.map((u) => `${u.code}@${u.floor}`).sort()).toEqual(['3A@ثالث', '3B@ثالث', '3C@ثالث']);
    expect(units.find((u) => u.code === '3A')).toMatchObject({ source: 'plate_label', bedrooms: null });
    expect(units.find((u) => u.code === '3A')!.areaM2).toBeCloseTo(696 * 0.09290304, 2);
    expect(units.find((u) => u.code === '3A')!.notes).toContain('area_converted_from_sqft');
  });

  it('accepts two boxes marked UNIT where bare numbers would need three', () => {
    const two = items.filter((i) => !/3C|860/.test(i.str));
    expect(readNamedUnits(pageOf({ width: 2592, height: 1728, text: two }), null, readUnitSheet(two), false)).toHaveLength(2);
  });
});

describe('a building program and a plate that print "UNIT 405 830 SF" on one line', () => {
  const program = [
    at('BUILDING PROGRAM', 100, 100, 100, 14, 14),
    at('RESIDENTIAL UNIT 406 742 SF', 100, 130, 150, 10), at('RESIDENTIAL UNIT 201 650 SF', 100, 150, 150, 10), at('RESIDENTIAL UNIT 305 1,020 SF', 100, 170, 160, 10),
    at('RETAIL TENANT A 2730 SF', 100, 220, 130, 15, 15.1), at('RETAIL TENANT B 1542 SF', 100, 250, 130, 15, 15.1), at('TOTAL 5822 SF', 100, 300, 80, 10),
  ];

  it('reads a unit per line with its area, and no shop tenant as a unit type', () => {
    const lines = textLines(program);
    expect(lines.filter(isUnitTypeTitle)).toHaveLength(0);
    const units = readNamedUnits(pageOf({ width: 2592, height: 1728, text: program }), null, readUnitSheet(program), false);
    expect(units.map((u) => `${u.code}@${u.floor}`).sort()).toEqual(['201@ثاني', '305@ثالث', '406@4']);
    expect(units.find((u) => u.code === '305')!.areaM2).toBeCloseTo(1020 * 0.09290304, 2);
    expect(units.every((u) => u.source === 'unit_line')).toBe(true);
  });

  it('types each box by the phrase over it, takes the area line under it, and no door size for a schedule or a box', () => {
    // Door tags "3680" and "3480B" outnumber the unit boxes on such a plate.
    const tags = [[600, 480], [420, 700], [500, 900], [700, 1100], [1300, 700], [1700, 900]].map(([x, y]) => at('3680', x!, y!, 20, 8, 7.9));
    const plate = [
      at('4TH LEVEL FLOOR PLAN', 1200, 1600, 150, 14, 14),
      at('STUDIO', 300, 480, 40, 10, 10.4), at('UNIT 404', 300, 500, 44, 10, 10.4), at('440 SF', 304, 525, 36, 10, 10.4),
      at('BEDROOM 2 BEDROOM 1', 900, 480, 110, 10, 10.4), at('UNIT 405', 900, 500, 44, 10, 10.4), at('830 SF', 904, 525, 36, 10, 10.4),
      at('STUDIO', 1500, 480, 40, 10, 10.4), at('UNIT 406', 1500, 500, 44, 10, 10.4), at('743 SF', 1504, 525, 36, 10, 10.4),
      at('3480B', 1100, 1200, 24, 8, 7.9), at('3480B', 1150, 1300, 24, 8, 7.9), at('3480B', 1250, 1400, 24, 8, 7.9),
      ...tags,
    ];
    const units = readNamedUnits(pageOf({ width: 2592, height: 1728, text: plate }), null, readUnitSheet(plate), false);
    expect(units.map((u) => u.code).sort()).toEqual(['404', '405', '406']);
    expect(units.every((u) => u.source === 'plate_label' && u.floor === '4')).toBe(true);
    expect(units.find((u) => u.code === '404')).toMatchObject({ bedrooms: 0, model: 'STUDIO' });
    expect(units.find((u) => u.code === '404')!.areaM2).toBeCloseTo(440 * 0.09290304, 2);
    expect(units.find((u) => u.code === '405')).toMatchObject({ model: null, bedrooms: null });
    expect(units.find((u) => u.code === '405')!.areaM2).toBeCloseTo(830 * 0.09290304, 2);
  });
});

describe('an American concept sheet of one unit', () => {
  const items = [at('UNIT 2', 500, 300, 30, 9, 9), at('1,420 GSF', 500, 312, 45, 9, 9), at('SECOND FOURTH AND SIXTH FLOOR PLAN', 400, 700, 240, 16, 15.8)];
  const facts = readUnitSheet(items);

  it('takes the gross square feet under the unit number as its area, converted', () => {
    expect(facts.area?.value).toBeCloseTo(1420 * 0.09290304, 2);
    expect(facts.area?.convertedFrom).toBe('sqft');
  });

  it('reads a run of floor words as the floors the plan applies to', () => {
    expect(facts.floor).toBeNull();
    expect(facts.floors?.value).toEqual(['ثاني', '4', '6']);
  });
});

describe('a scanned drawing set', () => {
  it('sends a page that is nothing but a picture in the middle of the paper to the AI', () => {
    const page = pageOf({ width: 595, height: 842, images: [{ box: box(0, 250, 595, 550), cover: 0.36 }] });
    expect(classifyPage(page, inventoryOf(page))).toBe('unknown');
    expect(inventoryOf(page).routes).toContain('vision');
  });
});

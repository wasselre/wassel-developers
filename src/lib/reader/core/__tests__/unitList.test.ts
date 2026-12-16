import { describe, expect, it } from 'vitest';
import { expandStack, floorOfCode, readNamedUnits, tintAround } from '../extract/unitList.ts';
import { areaFigures, readUnitSheet, textLines } from '../extract/unitSheet.ts';
import { classifyPage, inventoryOf } from '../classify.ts';
import type { RenderedPage } from '../pdf/render.ts';
import type { TextItem } from '../types.ts';
import { box, pageOf, text } from './helpers.ts';

/** An item placed by its top-left corner, the way inspect-page prints them. */
const at = (str: string, x: number, y: number, w = str.length * 5, h = 10, size = 10): TextItem => text(str, box(x, y, x + w, y + h), 'page', size);

const facts = (items: TextItem[]) => readUnitSheet(items);

describe('a type page with stack lists per tower', () => {
  const items = [
    at('STUDIO', 630, 118, 112, 30, 30), at('Type A', 655, 152, 61, 18, 18),
    at('AREA', 973, 651, 37, 14, 14),
    at('Apartment', 973, 681, 55), at('341 to 350 SQ. FT.', 973, 693, 86),
    at('Balcony', 973, 711, 40), at(':', 1013, 711, 2), at('62 to 107 SQ. FT.', 973, 723, 78),
    at('Total', 973, 741, 25), at(':', 998, 741, 2), at('404 to 454 SQ. FT.', 973, 753, 90),
    at('Units in Tower A', 597, 643, 79), at('Units in Tower B', 696, 643, 79),
    at('108*, 109*', 612, 661, 49), at('303* to 1903*', 702, 661, 66),
    at('201*, 202*, 203*', 597, 680, 78), at('304* to 1904*', 702, 680, 68),
    at('314* to 1914*', 605, 698, 62),
    at('* Balcony Area is 63 to 77 SQ. FT.', 583, 824, 97, 6, 6),
  ];
  const page = pageOf({ width: 2381, height: 850, text: items });
  const units = readNamedUnits(page, null, facts(items), false);

  it('names every listed unit, expanding a stack range floor by floor', () => {
    const towerA = units.filter((u) => u.building === 'A').map((u) => u.code);
    expect(towerA.slice(0, 5)).toEqual(['108', '109', '201', '202', '203']);
    expect(towerA).toHaveLength(5 + 17);
    expect(towerA).toContain('314');
    expect(towerA).toContain('1914');
    expect(towerA).not.toContain('2014');
    const towerB = units.filter((u) => u.building === 'B').map((u) => u.code);
    expect(towerB).toHaveLength(34);
    expect(towerB[0]).toBe('303');
  });

  it('gives each unit its floor from its number, and the type from the page', () => {
    const unit = units.find((u) => u.code === '314')!;
    expect(unit.floor).toBe('ثالث');
    expect(units.find((u) => u.code === '1914')?.floor).toBe('19');
    expect(unit.model).toBe('STUDIO Type A');
    expect(unit.bedrooms).toBe(0);
    expect(unit.areaM2).toBe(37.53);
    expect(unit.notes).toEqual(expect.arrayContaining(['stack_range_expanded', 'area_converted_from_sqft', 'area_range_printed']));
    expect(units.find((u) => u.code === '108')?.notes).not.toContain('stack_range_expanded');
    expect(unit.printed).toBe('Units in Tower A: 314* to 1914*');
  });

  it('turns a type page with no room labels into a unit list', () => {
    expect(classifyPage(page, inventoryOf(page))).not.toBe('floor_plan');
  });
});

describe('expandStack', () => {
  it('expands the same stack across floors, a run on one floor, and nothing unclear', () => {
    expect(expandStack('303', '603')).toEqual(['303', '403', '503', '603']);
    expect(expandStack('0301', '0601')).toEqual(['0301', '0401', '0501', '0601']);
    expect(expandStack('201', '204')).toEqual(['201', '202', '203', '204']);
    expect(expandStack('201', '1905')).toBeNull();
    expect(expandStack('500', '400')).toBeNull();
  });

  it('reads the floor inside a code', () => {
    expect(floorOfCode('425')).toBe('4');
    expect(floorOfCode('1903')).toBe('19');
    expect(floorOfCode('0301')).toBe('ثالث');
    expect(floorOfCode('G01')).toBe('ارضي');
    expect(floorOfCode('X01')).toBeNull();
    expect(floorOfCode('07')).toBeNull();
  });
});

/** A white page with filled rectangles, for the tint reader. */
function paint(width: number, height: number, fills: Array<[number, number, number, number, [number, number, number]]>): RenderedPage {
  const rgba = new Uint8ClampedArray(width * height * 4).fill(255);
  for (const [x0, y0, x1, y1, [r, g, b]] of fills) {
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = (y * width + x) * 4;
        rgba[i] = r;
        rgba[i + 1] = g;
        rgba[i + 2] = b;
      }
    }
  }
  return { scale: 1, width, height, rgba, png: () => Buffer.alloc(0) };
}

describe('a typical-level plate with tinted unit boxes', () => {
  const studio: [number, number, number] = [184, 131, 44];
  const oneBed: [number, number, number] = [237, 218, 197];
  const grey: [number, number, number] = [207, 205, 203];
  const items = [
    at('TYPICAL LEVEL 04 & 05', 245, 358, 106, 9, 9.7),
    at('425-525', 227, 203, 13, 4, 3.5), at('426-526', 230, 191, 13, 4, 3.5), at('424-524', 227, 212, 13, 4, 3.5), at('431-531', 269, 277, 13, 4, 3.5),
    at('FLOOR PLANS', 225, 42, 139, 22, 21.2),
    at('STUDIO', 83, 752, 23, 7, 6.2), at('1 BEDROOM', 83, 771, 37, 7, 6.2), at('CIRCULATION', 322, 752, 41, 7, 6.2),
    at('Disclaimer: 1. All Areas have been provided by our consultant architects. 2. Actual suite area may vary from the stated area.', 27, 802, 539, 4, 3.7),
  ];
  const image = paint(600, 842, [
    [220, 198, 250, 210, studio], [222, 186, 254, 198, studio], [220, 208, 250, 220, oneBed], [262, 272, 292, 286, grey],
    [60, 752, 80, 759, studio], [60, 771, 80, 778, oneBed], [300, 752, 320, 759, grey],
  ]);
  const page = pageOf({ width: 595, height: 842, text: items });
  const units = readNamedUnits(page, image, facts(items), false);

  it('names one unit per level for a two-level label, typed by the legend colour', () => {
    const codes = units.map((u) => `${u.code}@${u.floor}`);
    expect(codes).toEqual(expect.arrayContaining(['425@4', '525@5', '426@4', '526@5', '424@4', '524@5']));
    const u425 = units.find((u) => u.code === '425')!;
    expect(u425).toMatchObject({ model: 'STUDIO', bedrooms: 0, kind: null, perFloor: false, source: 'plate_label' });
    expect(u425.notes).toContain('unit_type_from_tint');
    expect(units.find((u) => u.code === '424')).toMatchObject({ model: '1 BEDROOM', bedrooms: 1 });
    expect(u425.printed).toBe('425-525 on TYPICAL LEVEL 04 & 05');
  });

  it('skips a box tinted as circulation', () => {
    expect(units.some((u) => u.code === '431')).toBe(false);
  });

  it('reads the legend swatches as tints', () => {
    expect(tintAround(image, box(83, 752, 106, 759), 0)).toBeNull();
    const swatch = tintAround(image, box(60, 752, 80, 759), 0)!;
    expect(Math.round(swatch.r)).toBe(184);
  });
});

describe('a key plan whose tinted stacks belong to the page type', () => {
  const tint: [number, number, number] = [160, 200, 220];
  const items = [
    at('1 BEDROOM APARTMENT', 50, 52, 159, 13, 13), at('TYPE A (with balcony)', 51, 71, 96, 9, 9),
    at('TOTAL SALEABLE AREA', 412, 54, 94, 8, 7.7), at('TOTAL = 713.00 SQ.FT. to 717.85 SQ.FT.', 412, 88, 121, 7, 7.2),
    at('LEVEL 07, 08 & 09', 171, 227, 41, 6, 5.9),
    at('X11', 176, 195, 5, 4, 4), at('X12', 181, 187, 5, 4, 4), at('X13', 189, 178, 5, 4, 4), at('X01', 195, 169, 6, 4, 4), at('X02', 201, 160, 6, 4, 4),
    at('BED ROOM', 197, 566, 26, 5, 4.8), at('3600 x 3150', 197, 572, 26, 5, 4.8), at('KITCHEN', 352, 675, 21, 5, 4.8), at('TOILET', 195, 701, 17, 5, 4.8),
  ];
  const image = paint(595, 842, [[174, 193, 184, 201, tint], [179, 185, 189, 193, tint]]);
  const page = pageOf({ width: 595, height: 842, text: items });
  const units = readNamedUnits(page, image, facts(items), false);

  it('proposes the tinted stacks on every listed level and leaves the others', () => {
    expect(units.map((u) => `${u.code}@${u.floor}`).sort()).toEqual(['X11@7', 'X11@8', 'X11@9', 'X12@7', 'X12@8', 'X12@9']);
    expect(units[0]).toMatchObject({ model: '1 BEDROOM APARTMENT', bedrooms: 1, kind: 'شقة', perFloor: true, areaM2: 66.24 });
    expect(units[0]?.notes).toEqual(expect.arrayContaining(['unit_type_from_tint', 'area_converted_from_sqft', 'area_range_printed']));
  });
});

describe('a schedule beside a floor plate', () => {
  const items = [
    at('SECOND FLOOR PLAN', 40, 753, 253, 25, 25),
    at('OFFICE TYPE 2A', 40, 141, 104, 13, 13), at('201', 306, 141, 21, 13, 13),
    at('Indoor Area', 40, 165, 64, 12, 12), at('1,766', 261, 164, 26, 12, 12), at('sq.ft.', 301, 165, 25, 12, 12),
    at('Terrace Area', 40, 189, 68, 12, 12), at('0', 280, 188, 8, 12, 12), at('sq.ft.', 301, 189, 25, 12, 12),
    at('Total Area', 40, 213, 53, 12, 12), at('1,766', 261, 212, 26, 12, 12), at('sq.ft.', 301, 213, 25, 12, 12),
    at('OFFICE TYPE 2B', 40, 252, 103, 13, 13), at('202,203,206,207', 223, 252, 104, 13, 13),
    at('Indoor Area', 40, 276, 64, 12, 12), at('1,801', 264, 276, 24, 12, 12), at('sq.ft.', 301, 276, 25, 12, 12),
    at('Total Area', 40, 324, 53, 12, 12), at('1,801', 264, 324, 24, 12, 12), at('sq.ft.', 301, 324, 25, 12, 12),
    at('Floor layouts must only be referred for locating the unit type on a floor.', 26, 818, 809, 12, 12),
  ];
  const page = pageOf({ width: 1191, height: 842, text: items });
  const units = readNamedUnits(page, null, facts(items), false);

  it('names each listed unit with its type and the total area of the block', () => {
    expect(units.map((u) => u.code)).toEqual(['201', '202', '203', '206', '207']);
    expect(units[0]).toMatchObject({ model: 'OFFICE TYPE 2A', kind: 'Office', floor: 'ثاني', areaM2: 164.07, source: 'schedule', bedrooms: null });
    expect(units[1]).toMatchObject({ model: 'OFFICE TYPE 2B', areaM2: 167.32 });
    expect(units[1]?.notes).toContain('area_converted_from_sqft');
    expect(units[1]?.printed).toBe('OFFICE TYPE 2B | 202,203,206,207');
  });
});

describe('a measured drawing keeps its dimensions out of the unit list', () => {
  it('reads no units off a sheet with a scale', () => {
    const items = [at('FIRST FLOOR PLAN', 40, 40, 200, 20, 20), at('3425', 100, 100, 20, 5, 5), at('6725', 150, 100, 20, 5, 5), at('1200', 200, 100, 20, 5, 5), at('4150', 250, 100, 20, 5, 5)];
    const page = pageOf({ text: items });
    expect(readNamedUnits(page, null, facts(items), true)).toEqual([]);
  });
});

describe('areas printed in feet, both ways, and as ranges', () => {
  const line = (str: string) => textLines([at(str, 0, 0)])[0]!;

  it('converts square feet, takes the metres of a pair, and the low end of a range', () => {
    expect(facts([at('AVERAGE AREA - 1,022.89 SQ.FT.', 0, 0)]).area).toMatchObject({ value: 95.03, convertedFrom: 'sqft' });
    expect(facts([at('Total Area', 62, 404, 40, 9, 9), at('878', 143, 404, 15, 9, 9), at('81.55', 193, 404, 23, 9, 9), at('المساحة الكلية', 239, 405, 53, 7, 7.5)]).area).toMatchObject({ value: 81.55, kind: 'built_up' });
    expect(facts([at('TOTAL AREA : 216. 24 SQM / 2 , 327.6 SQF', 0, 0)]).area?.value).toBe(216.24);
    expect(facts([at('AREA - 122.82 SQM / 1,322.02 SQFT', 0, 0)]).area?.value).toBe(122.82);
    expect(facts([at('TOTAL = 713.00 SQ.FT. to 717.85 SQ.FT.', 0, 0)]).area).toMatchObject({ value: 66.24, convertedFrom: 'sqft', range: true });
    expect(facts([at('SUITE = 649.17 SQ.FT. to 651.86 SQ.FT.', 0, 0)]).area).toBeNull();
    expect(areaFigures(line('878 81.55').folded).map((f) => f.unit)).toEqual(['ft2', 'm2']);
  });
});

describe('floors a sheet lists', () => {
  it('reads a range, a list and a podium level', () => {
    expect(facts([at('Unit 07, Tower 1, Levels: L02-L21', 0, 0)]).floors?.value).toHaveLength(20);
    expect(facts([at('LEVEL 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30, 32, 34', 0, 0)]).floors?.value).toHaveLength(13);
    expect(facts([at('LEVEL 03 (PODIUM 03)', 0, 0)]).floor?.value).toBe('ثالث');
    expect(facts([at('Unit 01, Tower 1, Level: L23', 0, 0)])).toMatchObject({ code: { value: '01' }, building: { value: '1' }, floor: { value: '23' } });
    expect(facts([at('Ground Floor', 754, 85, 43, 9, 9), at('First Floor', 849, 85, 33, 9, 9)]).floors).toBeNull();
  });
});

describe('counts stated beside a model name, in legends and for studios', () => {
  it('reads a spelt-out single bedroom and refuses an ambiguous model line', () => {
    expect(facts([at('08 غرفة نوم واحدة - طراز -', 0, 0)]).bedrooms?.value).toBe(1);
    expect(facts([at('01 غرف نوم - طراز - 3', 0, 0)]).bedrooms).toBeNull();
    expect(facts([at('3 Bedroom - Type - 01', 0, 0, 140, 14, 14), at('01 غرف نوم - طراز - 3', 0, 30)]).bedrooms?.value).toBe(3);
    expect(facts([at('Bedroom 4 غرفة نوم', 0, 0)]).bedrooms).toBeNull();
    expect(facts([at('G. Toilet 2 حمام الضيوف', 0, 0)]).bathrooms).toBeNull();
    expect(facts([at('1.5 BEDROOM APARTMENT', 0, 0)]).bedrooms).toBeNull();
    expect(facts([at('STUDIO', 0, 0)]).bedrooms?.value).toBe(0);
    expect(facts([at('*No pool in unit 205 of tower A', 0, 0)]).code).toBeNull();
    expect(facts([at('Units in Tower A', 0, 0)]).building).toBeNull();
  });
});

describe('prose and elevations are not plans', () => {
  it('ignores room words inside sentences and elevation sheets', () => {
    const prose = pageOf({ text: [
      at('432 grand apartments with views of the water, each with a living room, a balcony and a terrace for outdoor dining.', 0, 0, 600),
      at('A host of units to choose from including studios and one-bedroom homes with a kitchen island.', 0, 20, 600),
    ] });
    expect(classifyPage(prose, inventoryOf(prose))).not.toBe('floor_plan');
    const elevation = pageOf({ text: [at('FRONT ELEVATION', 0, 0), at('BEDROOM', 10, 10), at('KITCHEN', 20, 20), at('BATH', 30, 30), at('LIVING', 40, 40)] });
    expect(classifyPage(elevation, inventoryOf(elevation))).not.toBe('floor_plan');
    const plan = pageOf({ text: [at('FIRST FLOOR PLAN', 0, 0), at('BEDROOM', 10, 10), at('KITCHEN', 20, 20), at('BATH', 30, 30), at('LIVING', 40, 40)] });
    expect(classifyPage(plan, inventoryOf(plan))).toBe('floor_plan');
  });

  it('reads a page of text headed by room names, with no drawing, as text', () => {
    // A finishes schedule: "BEDROOMS / غرف النوم", "KITCHEN / المطبخ" over paragraphs of materials.
    const paragraph = 'Porcelain tiles to the floors, painted gypsum board to the ceilings and walls, solid core doors with ironmongery to the client\'s choice. '.repeat(3);
    const headings = ['BEDROOMS', 'غرف النوم', 'KITCHEN', 'المطبخ', 'BATHROOMS', 'حمام الضيوف', 'LIVING', 'المعيشة'].map((word, i) => at(word, 10 + (i % 2) * 300, 10 + Math.floor(i / 2) * 150));
    const spec = pageOf({ text: [...headings, ...[0, 1, 2, 3, 4].map((i) => at(paragraph, 10, 40 + i * 150, 600))] });
    expect(inventoryOf(spec).chars).toBeGreaterThan(1500);
    expect(classifyPage(spec, inventoryOf(spec))).toBe('info');
  });
});

describe('a schedule of accommodation read as a table', () => {
  const h = (str: string, x: number, y: number) => at(str, x, y, str.length * 6, 14, 14.4);
  const r = (str: string, x: number, y: number) => at(str, x, y, str.length * 5, 10, 10);
  const items = [
    h('Block', 73, 286), h('Floor Level', 162, 286), h('Unit', 285, 270), h('Name', 280, 286), h('Unit Number', 340, 286),
    h('Unit Area', 438, 270), h('Required', 438, 286), h('Unit Area', 514, 270), h('Achieved', 514, 286), h('Aspect', 595, 286),
    h('No. of', 929, 270), h('Bedrooms', 915, 286), h('No. of Bed', 998, 270), h('Spaces', 1008, 286), h('Compliant', 1560, 286),
    r('BLOCK D1', 52, 333), r('Block D - 01 Floor Level', 137, 333), r('2B4P_D81', 265, 333), r('D1_0108(1/2)*', 337, 333), r('73 m²', 456, 333), r('43.84 m²', 525, 333), r('W', 614, 333), r('2', 946, 333), r('2', 1030, 333), r('Yes', 1586, 333),
    r('BLOCK D1', 52, 346), r('Block D - 01 Floor Level', 137, 346), r('3B5P_D82', 265, 346), r('D1_0107(1/2)*', 337, 346), r('90 m²', 456, 346), r('57.35 m²', 525, 346), r('E', 615, 346), r('3', 946, 346), r('3', 1030, 346), r('Yes', 1586, 346),
    r('163 m²', 453, 360), r('101.19 m²', 522, 360), r('5', 946, 360), r('5', 1030, 360),
    r('BLOCK D1', 52, 387), r('Block D - 02 Floor Level', 137, 387), r('2B4P_D46', 265, 387), r('D1_0201', 337, 387), r('73 m²', 456, 387), r('87.51 m²', 525, 387), r('SW', 610, 387), r('2', 946, 387), r('2', 1030, 387), r('Yes', 1586, 387),
  ];
  const page = pageOf({ width: 1684, height: 2384, text: items });
  const units = readNamedUnits(page, null, facts(items), false);

  it('reads one unit per row with the achieved area, never the required minimum', () => {
    expect(units.map((u) => u.code)).toEqual(['D1_0108(1/2)', 'D1_0107(1/2)', 'D1_0201']);
    expect(units[0]).toMatchObject({ building: 'D1', floor: 'اول', model: '2B4P_D81', bedrooms: 2, areaM2: 43.84, source: 'table' });
    expect(units[2]).toMatchObject({ floor: 'ثاني', bedrooms: 2, areaM2: 87.51 });
    expect(units[0]?.areaPrinted).toBe('Unit Area Achieved: 43.84 m2');
    expect(units[0]?.printed).toContain('D1_0108(1/2)* | 73 m2 | 43.84 m2');
  });

  it('keeps a subtotal row out', () => {
    expect(units.some((u) => u.areaM2 === 101.19)).toBe(false);
  });
});

describe('a schedule whose header words come one item at a time', () => {
  const w = (str: string, x: number, y: number) => at(str, x, y, str.length * 3, 6, 5.9);
  const items = [
    w('Block', 60, 118), w('Location', 93, 118), w('No.', 115, 118), w('Apt.', 152, 118), w('No.', 163, 118), w('Type', 207, 118), w('Floor', 250, 118), w('Level', 264, 118),
    w('Area', 354, 118), w('(sq.m)', 366, 118), w('Bedroom', 448, 118), w('1', 472, 118), w('(sq.m)', 476, 118), w('Balcony/Terrace', 653, 111), w('area', 659, 118), w('(sq.m)', 671, 118),
    w('A', 62, 130), w('1', 118, 130), w('A.0.1', 152, 130), w('1B2P', 207, 130), w('Ground', 252, 130), w('45.1', 356, 130), w('11.4', 450, 130), w('5.0', 660, 130),
    w('A', 62, 138), w('2', 118, 138), w('A.0.2', 152, 138), w('2B4P', 207, 138), w('Ground', 252, 138), w('73.2', 356, 138), w('13.0', 450, 138), w('7.0', 660, 138),
    w('A', 62, 146), w('3', 118, 146), w('A.1.1', 152, 146), w('2B3P', 207, 146), w('First', 252, 146), w('63.4', 356, 146), w('12.1', 450, 146), w('6.0', 660, 146),
  ];
  const page = pageOf({ width: 842, height: 595, text: items });
  const units = readNamedUnits(page, null, facts(items), false);

  it('joins the header words, reads bedrooms out of the type code and the area column alone', () => {
    expect(units.map((u) => u.code)).toEqual(['A.0.1', 'A.0.2', 'A.1.1']);
    expect(units[0]).toMatchObject({ building: 'A', model: '1B2P', bedrooms: 1, floor: 'ارضي', areaM2: 45.1 });
    expect(units[2]).toMatchObject({ bedrooms: 2, floor: 'اول', areaM2: 63.4 });
  });
});

describe('a price list whose flats are numbered again on every floor', () => {
  const h = (str: string, x: number) => at(str, x, 100, str.length * 6, 10, 10);
  const r = (str: string, x: number, y: number) => at(str, x, y, str.length * 5, 9, 9);
  // Fake figures in the layout of a tower price list: Floor | Flat | Area (sq.m) | Price.
  const items = [
    h('Floor', 40), h('Flat', 100), h('Area (sq.m)', 160), h('Price', 280),
    r('12', 40, 120), r('1', 100, 120), r('40.5', 160, 120), r('1,000,000', 280, 120),
    r('11', 40, 135), r('1', 100, 135), r('40.5', 160, 135), r('990,000', 280, 135),
    r('11', 40, 150), r('2', 100, 150), r('38.0', 160, 150), r('950,000', 280, 150),
  ];
  const units = readNamedUnits(pageOf({ text: items }), null, facts(items), false);

  it('keeps flat 1 of floor 12 and flat 1 of floor 11 as two homes', () => {
    expect(units.map((u) => `${u.floor}/${u.code}`)).toEqual(['12/1', '11/1', '11/2']);
    expect(units.map((u) => u.perFloor)).toEqual([true, true, false]);
  });

  it('keeps a single number on two floors in an otherwise unique list as one flagged row (a duplex?)', () => {
    const duplex = [
      h('Floor', 40), h('Unit', 100), h('Area (sq.m)', 160),
      r('1', 40, 120), r('D1', 100, 120), r('150', 160, 120),
      r('2', 40, 135), r('D1', 100, 135), r('150', 160, 135),
      r('1', 40, 150), r('D2', 100, 150), r('90', 160, 150),
      r('1', 40, 165), r('D3', 100, 165), r('90', 160, 165),
      r('1', 40, 180), r('D4', 100, 180), r('90', 160, 180),
    ];
    const read = readNamedUnits(pageOf({ text: duplex }), null, facts(duplex), false);
    expect(read.filter((u) => u.code === 'D1')).toHaveLength(1);
    expect(read.find((u) => u.code === 'D1')?.notes).toContain('number_repeats_by_floor');
    expect(read.some((u) => u.perFloor)).toBe(false);
  });

  it('leaves a code that already carries its floor keyed by the code alone', () => {
    const coded = [
      h('Floor', 40), h('Unit', 100), h('Area (sq.m)', 160),
      r('1', 40, 120), r('A101', 100, 120), r('80', 160, 120),
      r('2', 40, 135), r('A201', 100, 135), r('80', 160, 135),
      r('3', 40, 150), r('A301', 100, 150), r('80', 160, 150),
    ];
    const read = readNamedUnits(pageOf({ text: coded }), null, facts(coded), false);
    expect(read.map((u) => u.code)).toEqual(['A101', 'A201', 'A301']);
    expect(read.some((u) => u.perFloor)).toBe(false);
  });
});

describe('floor titles written number first', () => {
  it('reads podium levels by name and a number before the word', () => {
    expect(facts([at('PODIUM 3 FLOOR PLAN', 0, 0, 200, 20, 20)]).floor?.value).toBe('PODIUM 3');
    expect(facts([at('PODIUM 4 - 5 FLOOR PLAN', 0, 0, 200, 20, 20)]).floors?.value).toEqual(['PODIUM 4', 'PODIUM 5']);
    expect(facts([at('Block D - 02 Floor Level', 0, 0)]).floor?.value).toBe('ثاني');
    expect(facts([at('3 FLOOR PLANS', 0, 0)]).floor).toBeNull();
  });
});

describe('totals of a floor or a block are not a unit area', () => {
  it('skips floor and block totals however they are labelled', () => {
    expect(facts([at('Total Gross Area of Ground Floor: 643.05', 0, 0)]).area).toBeNull();
    expect(facts([at('TOTAL AREAS - BLOCK D1', 0, 0), at('82 m2', 150, 0)]).area).toBeNull();
    expect(facts([at('2. existing 2nd Floor has been removed', 0, 0)]).floor).toBeNull();
    expect(facts([at('TOTAL AREA 118.49 m2', 0, 0)]).area?.value).toBe(118.49);
  });
});

describe('units and figures as Indian and American books print them', () => {
  it('reads "Sq. Mts." as square metres and a tower label without a number as none', () => {
    expect(facts([at('SALEABLE AREA 112.98 Sq. Mts. (1216.06 Sq. Ft.)', 0, 0)]).area?.value).toBe(112.98);
    expect(facts([at('TOWER NO', 0, 0)]).building).toBeNull();
    expect(facts([at('TOWER NO. 3', 0, 0)]).building?.value).toBe('3');
  });

  it('converts a table column headed in square feet, and skips list markers', () => {
    const h = (str: string, x: number) => at(str, x, 100, str.length * 6, 10, 10);
    const r = (str: string, x: number, y: number) => at(str, x, y, str.length * 5, 9, 9);
    const items = [
      h('UNIT NO.', 40), h('USE', 140), h('AREA (SQ.FT.)', 240),
      r('001', 40, 120), r('Retail', 140, 120), r('1883', 240, 120),
      r('002', 40, 135), r('Retail', 140, 135), r('952', 240, 135),
      r('1.', 40, 200), r('All areas are approximate.', 140, 200),
    ];
    const page = pageOf({ text: items });
    const units = readNamedUnits(page, null, facts(items), false);
    expect(units.map((u) => u.code)).toEqual(['001', '002']);
    expect(units[0]).toMatchObject({ areaM2: 174.94, model: 'Retail' });
    expect(units[0]?.notes).toContain('area_converted_from_sqft');
  });
});

describe('half counts, key rows and service areas', () => {
  it('states no count for "3.5 BHK", a numbered key row or a staff area', () => {
    expect(facts([at('3.5 BHK', 0, 0)]).bedrooms).toBeNull();
    expect(facts([at('4BHK', 0, 0)]).bedrooms?.value).toBe(4);
    expect(facts([at('3 TOILET 1', 0, 0)]).bathrooms).toBeNull();
    expect(facts([at("12 STAFF AREA 6'3” x 6'9”", 0, 0)]).area).toBeNull();
  });
});

describe('detail sheets of a drawing set', () => {
  it('reads no count out of a specification note and no schedule off a detail title', () => {
    expect(facts([at('22.10 BATH TUB UNIT - REFER TO PLUMBING', 0, 0)]).bathrooms).toBeNull();
    expect(facts([at('2 BR TYPE B2 KITCHEN', 0, 0)]).bedrooms?.value).toBe(2);
    const items = [at('ELEVATION - 2BR ADA KITCHEN', 40, 100, 200, 12, 12), at('A990', 300, 100, 30, 12, 12), at('LEVEL 1 PLAN', 40, 300, 100, 12, 12)];
    expect(readNamedUnits(pageOf({ text: items }), null, facts(items), false)).toEqual([]);
  });
});

describe('a bilingual sheet with two units side by side', () => {
  const items = [
    at('01 غرفتي نوم - طراز -', 122, 258, 128, 17, 16.8), at('08 غرفة نوم واحدة - طراز -', 1715, 258, 157, 17, 16.8),
    at('2 Bedroom - Type - 01', 106, 310, 140, 14, 14.5), at('1 Bedroom - Type - 08', 1714, 310, 140, 14, 14.5),
    at('Unit 02, Tower 1, Levels: L02-L21', 71, 326, 210, 14, 14.5), at('Unit 2B, Tower 2, Levels: L01', 1693, 326, 182, 14, 14.5),
    at('Total Area', 62, 404, 40, 9, 9), at('1296', 141, 404, 20, 9, 9), at('120.42', 190, 404, 28, 9, 9),
    at('Total Area', 1669, 404, 40, 9, 9), at('1415', 1749, 404, 20, 9, 9), at('131.45', 1798, 404, 28, 9, 9),
  ];
  const page = pageOf({ width: 1928, height: 680, text: items });
  const units = readNamedUnits(page, null, facts(items), false);

  it('names both units, each with the Latin model name, its floors and the metres column', () => {
    expect(units.map((u) => `${u.building}/${u.code}`)).toEqual(['1/02', '2/2B']);
    expect(units[0]).toMatchObject({ model: '2 Bedroom - Type - 01', bedrooms: 2, areaM2: 120.42, source: 'panel' });
    expect(units[0]?.floors).toHaveLength(20);
    expect(units[1]).toMatchObject({ model: '1 Bedroom - Type - 08', bedrooms: 1, areaM2: 131.45, floor: 'اول' });
  });
});

describe('a US plate with a type phrase beside every number', () => {
  const items = [
    at('Second Floor Plan', 2390, 1320, 128, 19, 15.8),
    at('201', 225, 627, 13, 9, 7.7), at('Small One Bedroom', 206, 616, 70, 9, 7.7), at('T1', 249, 627, 9, 9, 7.7),
    at('203', 580, 609, 13, 9, 7.7), at('Large One Bedroom', 560, 597, 70, 9, 7.7),
    at('202', 225, 247, 13, 9, 7.7), at('Small One Bedroom', 206, 235, 70, 9, 7.7),
    at('214', 1326, 260, 13, 9, 7.7), at('UFAS Two Bedroom', 1306, 248, 71, 9, 7.7),
  ];
  const page = pageOf({ width: 2592, height: 1728, text: items });
  const units = readNamedUnits(page, null, facts(items), false);

  it('names every numbered box with the bedrooms its phrase states and the floor in its digits', () => {
    expect(units.map((u) => `${u.code}@${u.floor}`).sort()).toEqual(['201@ثاني', '202@ثاني', '203@ثاني', '214@ثاني']);
    expect(units.find((u) => u.code === '214')).toMatchObject({ model: 'UFAS Two Bedroom', bedrooms: 2, source: 'plate_label' });
    expect(units.find((u) => u.code === '201')?.bedrooms).toBe(1);
  });
});

describe('a typed price list whose type column sits beside the price (board B9)', () => {
  // Page 1 of the 29 Nov live-test file ("Palm Grove Residences", fictional), boxes as pdf.js gives them.
  const items = [
    at('Palm Grove Residences (fictional test) - Price list', 50, 44, 372.58, 16, 16),
    at('Building A - Floor 1', 50, 71, 93.53, 11, 11),
    at('Unit No', 50, 110, 35.55, 10, 10), at('Type', 130, 110, 23.34, 10, 10), at('Floor', 220, 110, 25, 10, 10), at('Area (sq m)', 290, 110, 55.01, 10, 10), at('Price (SAR)', 390, 110, 55.01, 10, 10), at('Status', 490, 110, 30.56, 10, 10),
    at('A-101', 50, 132, 26.68, 10, 10), at('2BR', 130, 132, 19.45, 10, 10), at('1', 220, 132, 5.56, 10, 10), at('112.5', 290, 132, 25.02, 10, 10), at('845,000', 390, 132, 36.14, 10, 10), at('Available', 490, 132, 40.57, 10, 10),
    at('A-102', 50, 154, 26.68, 10, 10), at('3BR', 130, 154, 19.45, 10, 10), at('1', 220, 154, 5.56, 10, 10), at('138.0', 290, 154, 25.02, 10, 10), at('1,020,000', 390, 154, 44.48, 10, 10), at('Available', 490, 154, 40.57, 10, 10),
    at('A-103', 50, 176, 26.68, 10, 10), at('2BR', 130, 176, 19.45, 10, 10), at('1', 220, 176, 5.56, 10, 10), at('110.0', 290, 176, 25.02, 10, 10), at('830,000', 390, 176, 36.14, 10, 10), at('Available', 490, 176, 40.57, 10, 10),
    at('A-104', 50, 198, 26.68, 10, 10), at('1BR', 130, 198, 19.45, 10, 10), at('1', 220, 198, 5.56, 10, 10), at('78.4', 290, 198, 19.46, 10, 10), at('590,000', 390, 198, 36.14, 10, 10), at('Available', 490, 198, 40.57, 10, 10),
  ];
  const page = pageOf({ width: 595.28, height: 841.89, text: items });

  it('reads the four units and never a price as unit codes', () => {
    const units = readNamedUnits(page, null, facts(items), false);
    expect(units.map((u) => u.code)).toEqual(['A-101', 'A-102', 'A-103', 'A-104']);
    expect(units.map((u) => u.price)).toEqual([845000, 1020000, 830000, 590000]);
  });

  it('takes no price beside a type title as a list of codes, even with no table header', () => {
    const noHeader = items.filter((item) => !['Unit No', 'Type', 'Floor', 'Area (sq m)', 'Price (SAR)', 'Status'].includes(item.str));
    const codes = readNamedUnits(pageOf({ width: 595.28, height: 841.89, text: noHeader }), null, facts(noHeader), false).map((u) => u.code);
    for (const junk of ['845', '000', '830', '590', '020']) expect(codes).not.toContain(junk);
  });
});

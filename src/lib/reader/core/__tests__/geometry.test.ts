import { describe, expect, it, vi } from 'vitest';

// Measuring drawn plates is heavy; Studio ran these with a 60-second limit.
vi.setConfig({ testTimeout: 60_000 });
import { closeMask, distanceTransform, drawLine, emptyMask, growSeeds, labelRegions, openMask } from '../geometry/mask.ts';
import { detectScale } from '../geometry/scale.ts';
import { groupLabels } from '../geometry/rooms.ts';
import { findPlots } from '../geometry/plots.ts';
import { assignLevels, sheetType, type FloorFacts } from '../extract/floorPlan.ts';
import { box, pageOf, text, vectorOf } from './helpers.ts';
import { ink } from '../geometry/ink.ts';

describe('distanceTransform', () => {
  it('measures straight-line distance to the nearest set pixel', () => {
    const mask = emptyMask(20, 20, 1);
    mask.data[10 * 20 + 10] = 1;
    const distance = distanceTransform(mask);
    expect(distance[10 * 20 + 10]).toBe(0);
    expect(distance[10 * 20 + 13]).toBeCloseTo(3);
    expect(distance[14 * 20 + 13]).toBeCloseTo(5);
  });
});

describe('closeMask and openMask', () => {
  it('turns hatching into a solid band and drops a lone line', () => {
    const mask = emptyMask(100, 100, 1);
    // A wall: a 12 px band drawn as hatching 3 px apart.
    for (let y = 40; y < 52; y += 3) drawLine(mask, 0, y, 99, y, 0);
    // A furniture outline: one thin line far from the wall.
    drawLine(mask, 0, 80, 99, 80, 0);
    const solid = openMask(closeMask(mask, 2), 2);
    expect(solid.data[46 * 100 + 50]).toBe(1);
    expect(solid.data[80 * 100 + 50]).toBe(0);
  });
});

describe('growSeeds', () => {
  it('splits two rooms at the door between them', () => {
    const width = 60;
    const mask = emptyMask(width, 30, 1);
    // A dividing wall at x=30 with a 6 px door in it.
    for (let y = 0; y < 30; y++) if (y < 12 || y > 17) mask.data[y * width + 30] = 1;
    for (let x = 0; x < width; x++) {
      mask.data[x] = 1;
      mask.data[29 * width + x] = 1;
    }
    for (let y = 0; y < 30; y++) {
      mask.data[y * width] = 1;
      mask.data[y * width + width - 1] = 1;
    }
    const depth = distanceTransform(mask);
    const free = mask.data.map((v) => (v ? 0 : 1));
    const { labels, count } = labelRegions(width, 30, (i) => depth[i]! > 4);
    expect(count).toBe(2);
    const rooms = growSeeds(labels, depth, free, width);
    expect(rooms[15 * width + 10]).not.toBe(rooms[15 * width + 50]);
    expect(rooms[15 * width + 10]).toBeGreaterThan(0);
  });
});

describe('detectScale', () => {
  const dimension = (y: number, x0: number, x1: number, value: string) => ({
    line: [x0, y, x1, y, 'DIM', ink(0xff0000)] as [number, number, number, number, string, string],
    label: text(value, box((x0 + x1) / 2 - 8, y - 12, (x0 + x1) / 2 + 8, y - 2)),
  });

  it('finds metres per point from labels and their dimension lines', () => {
    const dims = [dimension(100, 100, 200, '4.00'), dimension(150, 100, 250, '6.00'), dimension(200, 100, 175, '3.00'), dimension(250, 100, 300, '8.00'), dimension(300, 100, 225, '5.00')];
    const scale = detectScale(pageOf({ text: dims.map((d) => d.label), vector: vectorOf(dims.map((d) => d.line)) }));
    expect(scale?.metersPerPoint).toBeCloseTo(0.04);
    expect(scale?.agreeing).toBe(5);
  });

  it('refuses to guess when labels disagree', () => {
    const dims = [dimension(100, 100, 200, '4.00'), dimension(150, 100, 250, '9.00'), dimension(200, 100, 175, '1.00'), dimension(250, 100, 300, '2.00'), dimension(300, 100, 225, '12.00')];
    expect(detectScale(pageOf({ text: dims.map((d) => d.label), vector: vectorOf(dims.map((d) => d.line)) }))).toBeNull();
  });

  it('returns nothing without enough dimensions', () => {
    expect(detectScale(pageOf({}))).toBeNull();
  });

  it('reads millimetre labels on a colourless dimension layer, allowing the line to overshoot by a constant', () => {
    // As on a real CAD unit sheet: 58 pt per metre, with 12 pt of tick overshoot on every line.
    const mm = (y: number, x0: number, value: number) => {
      const x1 = x0 + value * 0.058 + 12;
      return {
        line: [x0, y, x1, y, 'G-ANNO-DIMS', ''] as [number, number, number, number, string, string],
        label: text(String(value), box((x0 + x1) / 2 - 8, y - 12, (x0 + x1) / 2 + 8, y - 2)),
      };
    };
    const dims = [mm(100, 50, 3425), mm(150, 50, 6725), mm(200, 50, 3700), mm(250, 50, 1600), mm(300, 50, 1200), mm(350, 50, 2400)];
    const scale = detectScale(pageOf({ text: dims.map((d) => d.label), vector: vectorOf(dims.map((d) => d.line)) }));
    expect(scale?.metersPerPoint).toBeCloseTo(1 / 58, 5);
    expect(scale?.labelUnit).toBe('mm');
    expect(scale?.agreeing).toBe(6);
  });
});

describe('findPlots', () => {
  it('turns closed outlines with type labels into plots', () => {
    const outline: Array<[number, number, number, number, string, string]> = [];
    const edge = (x0: number, y0: number, x1: number, y1: number): void => {
      outline.push([x0, y0, x1, y1, 'WALL-HAT', ink(0xc2c2c2)]);
    };
    // Three plots side by side, each 100 wide and 200 deep.
    edge(100, 100, 400, 100);
    edge(100, 300, 400, 300);
    for (const x of [100, 200, 300, 400]) edge(x, 100, x, 300);
    const labels = [150, 250, 350].map((x, i) => text(`TYPE - ${'ABC'[i]}`, box(x - 15, 195, x + 15, 205)));
    const numbers = [150, 250, 350].map((x, i) => text(String(i + 1), box(x - 3, 150, x + 3, 156)));
    const plots = findPlots(pageOf({ text: [...labels, ...numbers], vector: vectorOf(outline) }), 0.1);
    expect(plots.map((p) => `${p.plotNumber}:${p.typeCode}`).sort()).toEqual(['1:A', '2:B', '3:C']);
    expect(plots[0]!.areaM2).toBeGreaterThan(180);
    expect(plots[0]!.areaM2).toBeLessThan(205);
  });

  it('finds nothing on a page with no type labels', () => {
    expect(findPlots(pageOf({}), 0.1)).toEqual([]);
  });
});

describe('assignLevels', () => {
  it('gives each type its levels in the order the set prints them', () => {
    const floor = (typeCode: string): FloorFacts => ({
      typeCode, level: 'first', counts: { bedrooms: 3, toilets: 2, components: [] }, rooms: [], enclosedM2: 0, walls: null,
    });
    const sheets = [floor('G'), floor('G'), floor('G'), floor('H')].map((f) => ({ floor: f }));
    assignLevels(sheets);
    expect(sheets.map((s) => s.floor.level)).toEqual(['ground', 'first', 'roof', 'ground']);
  });
});

describe('sheetType', () => {
  it('prefers a printed villa mark over the key plan', () => {
    expect(sheetType([text('VILLA-H', box(0, 0, 40, 10))], null)).toBe('H');
  });
});

describe('groupLabels', () => {
  it('joins the lines of one label and keeps separate labels apart', () => {
    const items = [
      text('OPEN', box(100, 100, 128, 110)),
      text('KITCHEN', box(96, 112, 138, 122)),
      text('LIVING', box(300, 100, 334, 110)),
      text('W.C', box(100, 300, 120, 310)),
    ];
    const groups = groupLabels(items).map((g) => g.words.join(' ')).sort();
    expect(groups).toEqual(['LIVING', 'OPEN KITCHEN', 'W.C']);
  });

  it('reads labels turned a quarter by their text height, not their length', () => {
    // Rabwa's type G: two bedrooms labelled down the sheet, 57.6 pt apart, each label 39 pt long.
    const stacked = [
      text('BEDROOM', box(200, 100, 209, 139), 'page', 9, 90),
      text('BEDROOM', box(200, 157.6, 209, 196.6), 'page', 9, 90),
    ];
    expect(groupLabels(stacked)).toHaveLength(2);
    // One turned label in two lines, side by side, is still one label.
    const twoLines = [
      text('MASTER', box(300, 100, 309, 130), 'page', 9, 90),
      text('BEDROOM', box(311, 96, 320, 135), 'page', 9, 90),
    ];
    expect(groupLabels(twoLines).map((g) => g.words.join(' '))).toEqual(['MASTER BEDROOM']);
  });
});

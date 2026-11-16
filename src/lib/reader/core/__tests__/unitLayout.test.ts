import { describe, expect, it } from 'vitest';
import { readUnitLayout } from '../extract/unitLayout.ts';
import { markStruckRows } from '../pipeline.ts';
import type { RenderedPage } from '../pdf/render.ts';
import { box, pageOf, text } from './helpers.ts';

const sheet = () =>
  pageOf({
    text: [
      text('APARTMENT TYPE . AB-1', box(400, 750, 720, 780), 'page', 33),
      text('MASTER', box(400, 300, 440, 310)),
      text('BEDROOM', box(400, 312, 450, 322)),
      text('BEDROOM', box(500, 300, 550, 310)),
      text('MOORDEB', box(600, 300, 650, 310)),
      text('W.C', box(400, 400, 420, 410)),
      text('C.W', box(450, 400, 470, 410)),
      text('MAIDS', box(500, 400, 530, 410)),
      text('ROOM', box(500, 412, 530, 422)),
      text('4.40', box(350, 330, 362, 346)),
      text('متوفر في', box(60, 100, 250, 140), 'note'),
      text('عمارة 2 شقة 2', box(60, 140, 250, 180), 'note'),
      text('عمارة 3 شقة 8', box(60, 180, 250, 220), 'note'),
      text('المساحة 128.8م', box(40, 340, 260, 380), 'note'),
      text('السعر 888,720﷼', box(40, 380, 260, 420), 'note'),
    ],
  });

describe('readUnitLayout', () => {
  const facts = readUnitLayout(sheet())!;

  it('reads the type from the page title', () => {
    expect(facts.typeCode).toBe('AB-1');
  });

  it('reads area and price from the notes', () => {
    expect(facts.areaM2).toBe(128.8);
    expect(facts.priceSar).toBe(888720);
  });

  it('reads every available unit with its building', () => {
    expect(facts.rows.map((r) => `${r.building}/${r.unit}`)).toEqual(['2/2', '3/8']);
  });

  it('counts labels, including backwards ones from mirrored blocks', () => {
    expect(facts.rooms.bedrooms).toBe(3);
    expect(facts.rooms.toilets).toBe(2);
    expect(facts.rooms.components).toContain('غرفة خادمة');
  });

  it('returns nothing for a page with no type title', () => {
    expect(readUnitLayout(pageOf({ text: [text('COVER', box(0, 0, 10, 10))] }))).toBeNull();
  });
});

describe('markStruckRows', () => {
  /** A white page image with red painted across a band of rows. */
  function inkPage(redFrom: number, redTo: number): RenderedPage {
    const width = 400;
    const height = 500;
    const rgba = new Uint8ClampedArray(width * height * 4).fill(255);
    for (let y = redFrom; y < redTo; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        rgba[i + 1] = 0;
        rgba[i + 2] = 0;
      }
    }
    return { scale: 1, width, height, rgba, png: () => Buffer.alloc(0) };
  }
  const rows = () => [
    { building: '4', unit: '11', box: box(0, 300, 300, 346), printed: '', struck: false },
    { building: '4', unit: '20', box: box(0, 346, 300, 392), printed: '', struck: false },
  ];

  it('marks the row the scribble runs through', () => {
    const list = rows();
    markStruckRows(list, inkPage(350, 370));
    expect(list.map((r) => r.struck)).toEqual([false, true]);
  });

  it('does not mark the row above when a scribble only grazes it', () => {
    // The real case: red reaching 5 points into the bottom of the row above.
    const list = rows();
    markStruckRows(list, inkPage(341, 370));
    expect(list.map((r) => r.struck)).toEqual([false, true]);
  });

  it('leaves a clean list alone', () => {
    const list = rows();
    markStruckRows(list, inkPage(0, 0));
    expect(list.every((r) => !r.struck)).toBe(true);
  });
});

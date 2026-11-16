import { describe, expect, it } from 'vitest';
import { readUnitSheet, textLines } from '../extract/unitSheet.ts';
import type { TextItem } from '../types.ts';
import { box, text } from './helpers.ts';

/** An item placed by its top-left corner, the way inspect-page prints them. */
const at = (str: string, x: number, y: number, w = str.length * 5, h = 13, size = 12): TextItem => text(str, box(x, y, x + w, y + h), 'page', size);

describe('readUnitSheet', () => {
  it('reads a mirrored Arabic area title off a CAD unit sheet', () => {
    const facts = readUnitSheet([
      at('ةحاسملا: 135.15', 281, 752, 371, 61, 61),
      at('BEDROOM', 393, 516),
      at('12.38 m²', 397, 532),
      at('3425', 417, 587),
    ]);
    expect(facts.area).toMatchObject({ value: 135.15, kind: 'area', printed: 'المساحة: 135.15' });
    expect(facts.code).toBeNull();
    expect(facts.floor).toBeNull();
  });

  it('reads the area rows of a right-to-left brochure sheet, figures left of their labels', () => {
    const facts = readUnitSheet([
      at('PLOT A R E A', 873, 790, 65), at('40 0 sqm', 963, 790, 46), at('مرت مربع', 1032, 790, 31), at('400', 1065, 790, 19), at('مساحة قطعة األرض', 1131, 790, 79),
      at('GFA', 873, 805, 22), at('407 sqm', 964, 805, 45), at('مرت مربع', 1032, 805, 31), at('407', 1065, 805, 18), at('إجمايل المساحة الطابقية', 1114, 805, 96),
      at('TOTA L BUA', 873, 820, 65), at('499 sqm', 963, 820, 46), at('مرت مربع', 1032, 820, 31), at('499', 1065, 820, 18), at('مساحة البناء اإلجمالية', 1124, 819, 85),
      at('Five Bedroom Villa', 80, 76, 170, 24, 24),
      at('Ground Floor', 754, 85, 43, 9, 9), at('First Floor', 849, 85, 33, 9, 9), at('Second Floor', 955, 85, 43, 9, 9),
    ]);
    expect(facts.area).toMatchObject({ value: 499, kind: 'built_up' });
    expect(facts.plotArea?.value).toBe(400);
    expect(facts.kind?.value).toBe('فيلا');
    expect(facts.bedrooms?.value).toBe(5);
    expect(facts.floor).toBeNull();
  });

  it('prefers the total built-up figure to a suite area, and reads the stated bedrooms', () => {
    const facts = readUnitSheet([
      at('1 Bedroom', 45, 40, 109, 26, 26), at('Unit Type A', 164, 50, 69, 16, 16),
      at('AREA', 73, 91, 18, 7, 7),
      at('SUITE', 73, 106, 19, 7, 7), at('55.91 Sq.m / 601.81Sq.ft', 136, 106, 75, 7, 7),
      at('BALCONY', 67, 120, 31, 7, 7), at('4.97 Sq.m / 53.50 Sq.ft', 139, 120, 69, 7, 7),
      at('TOTAL BUILT-UP', 57, 135, 50, 7, 7), at('60.88 Sq.m / 655.31 Sq.ft', 135, 135, 76, 7, 7),
    ]);
    expect(facts.area).toMatchObject({ value: 60.88, kind: 'built_up' });
    expect(facts.bedrooms?.value).toBe(1);
    expect(facts.code).toBeNull();
  });

  it('reads the unit number and floors from a tower sheet title, but no unlabelled area', () => {
    const facts = readUnitSheet([at('MAKANA TYPICAL FLOORS(L02-L28) APT(0301).(98m²)', 100, 40, 400, 20, 20)]);
    expect(facts.code?.value).toBe('0301');
    expect(facts.floor).toBeNull();
    expect(facts.floors?.value).toHaveLength(27);
    expect(facts.floors?.value.slice(0, 3)).toEqual(['ثاني', 'ثالث', '4']);
    expect(facts.area).toBeNull();
  });

  it('reads an Arabic unit code, a model area with a decimal comma, and a model name', () => {
    const facts = readUnitSheet([
      at('رقم الشقة TY01-H-0-1', 600, 40, 150, 16, 16),
      at('مساحة النموذج ٢٣٨,٨ م٢', 600, 70, 150, 16, 16),
      at('النموذج الاول', 600, 100, 100, 16, 16),
    ]);
    expect(facts.code?.value).toBe('TY01-H-0-1');
    expect(facts.area?.value).toBe(238.8);
    expect(facts.model?.value).toBe('النموذج الاول');
  });

  it('never takes a type code, an area or a room count for a unit number', () => {
    expect(readUnitSheet([at('Three Bedroom Townhouse (TH1) + Maid’s Room', 804, 77, 433, 24, 24)])).toMatchObject({
      code: null, kind: { value: 'تاون هاوس' }, bedrooms: { value: 3 },
    });
    expect(readUnitSheet([at('APARTMENT 60.88 SQ.M', 10, 10)]).code).toBeNull();
    expect(readUnitSheet([at('VILLA 4 BEDROOMS', 10, 10)])).toMatchObject({ code: null, bedrooms: { value: 4 } });
  });

  it('reads a building and an English floor word, and an Arabic floor title', () => {
    expect(readUnitSheet([at('BUILDING 4 - SECOND FLOOR PLAN', 10, 10)])).toMatchObject({ building: { value: '4' }, floor: { value: 'ثاني' } });
    expect(readUnitSheet([at('مخطط الدور الأول', 10, 10)]).floor?.value).toBe('اول');
  });

  it('ignores a plan key that numbers its rooms', () => {
    expect(readUnitSheet([at('2 Hallway 13 Dressing Room 24 Bathroom', 10, 10)]).bathrooms).toBeNull();
  });

  it('reads nothing out of prose, a typical-floor title or a row of room labels', () => {
    expect(readUnitSheet([at('A wide range of villas, townhouses, and duplexes, each with a balcony leading from the first floor.', 10, 10, 500)])).toMatchObject({ floor: null, kind: null, bedrooms: null });
    expect(readUnitSheet([at('1st, 3rd, 5th & 7th Floor Plan', 10, 10)]).floor).toBeNull();
    expect(readUnitSheet([at('balcony leading from the first floor.', 10, 10)]).floor).toBeNull();
    expect(readUnitSheet([at('غرفة نوم 2 غرفة نوم 3', 10, 10)]).bedrooms).toBeNull();
    expect(readUnitSheet([at('FOUR BEDROOM VILLA (V2B) + MAID’S ROOM', 10, 10)]).code).toBeNull();
    expect(readUnitSheet([at('see unit 1BR-A-1 on the plan', 10, 10)]).code).toBeNull();
  });
});

describe('textLines', () => {
  it('keeps a title apart from column headers that share its row', () => {
    const lines = textLines([at('Ground Floor', 72, 86, 43, 9, 9), at('First Floor', 167, 86, 33, 9, 9), at('Three Bedroom Townhouse', 804, 77, 300, 24, 24)]);
    expect(lines.map((l) => l.text)).toEqual(['Ground Floor First Floor', 'Three Bedroom Townhouse']);
  });

  it('joins a label and its figure on one baseline', () => {
    const [line] = textLines([at('TOTAL BUILT-UP', 57, 135, 50, 7, 7), at('60.88 Sq.m', 135, 135, 40, 7, 7)]);
    expect(line?.text).toBe('TOTAL BUILT-UP 60.88 Sq.m');
  });
});

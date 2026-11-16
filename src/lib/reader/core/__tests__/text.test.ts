import { describe, expect, it } from 'vitest';
import { foldArabic, normalizeText, parseAmount, parseArea, parseNumber, readLabel, unmirrorArabic } from '../text/normalize.ts';

describe('parseAmount', () => {
  it('reads a comma between thousands', () => {
    expect(parseAmount('758,336')).toBe(758336);
  });

  it('reads a dot between thousands, as one real price list prints it', () => {
    expect(parseAmount('767.920')).toBe(767920);
  });

  it('keeps a real decimal', () => {
    expect(parseAmount('118.49')).toBe(118.49);
  });

  it('refuses what is not a number', () => {
    expect(parseAmount('تواصل معنا')).toBeNull();
  });
});

describe('parseNumber', () => {
  it('drops thousands commas and refuses words', () => {
    expect(parseNumber('1,250')).toBe(1250);
    expect(parseNumber('abc')).toBeNull();
  });
});

describe('normalizeText', () => {
  it('turns Arabic digits into ASCII', () => {
    expect(normalizeText('عمارة ٤ شقة ٨')).toBe('عمارة 4 شقة 8');
  });

  it('folds presentation forms to normal letters', () => {
    expect(normalizeText('ﻋﻤﺎرة')).toBe('عمارة');
  });
});

describe('readLabel', () => {
  const known = new Set(['BEDROOM', 'W.C']);

  it('reads a normal label', () => {
    expect(readLabel('Bedroom', known)).toBe('BEDROOM');
  });

  it('reads a label printed backwards by a mirrored AutoCAD block', () => {
    expect(readLabel('MOORDEB', known)).toBe('BEDROOM');
    expect(readLabel('C.W', known)).toBe('W.C');
  });

  it('ignores a word it does not know', () => {
    expect(readLabel('GARAGE', known)).toBeNull();
  });
});

describe('parseArea', () => {
  it('reads a decimal comma, a decimal point and thousands', () => {
    expect(parseArea('٢٣٨,٨')).toBe(238.8);
    expect(parseArea('135.15')).toBe(135.15);
    expect(parseArea('1,250')).toBe(1250);
  });
});

describe('unmirrorArabic', () => {
  it('turns a word AutoCAD printed backwards the right way round, digits untouched', () => {
    expect(unmirrorArabic('ةحاسملا: 135.15')).toBe('المساحة: 135.15');
  });

  it('leaves text that reads correctly alone', () => {
    expect(unmirrorArabic('المساحة: 135.15')).toBe('المساحة: 135.15');
  });
});

describe('foldArabic', () => {
  it('repairs a swapped lam-alef and folds hamza and taa marbuta', () => {
    expect(foldArabic('مساحة قطعة األرض')).toBe('مساحه قطعه الارض');
    expect(foldArabic('مساحة البناء اإلجمالية')).toBe('مساحه البناء الاجماليه');
  });
});

describe('swapped lam-alef ligatures', () => {
  it('restores the ground and first floors as some price lists export them', async () => {
    const { normalizeText } = await import('../text/normalize.ts');
    const { floorOption } = await import('../shared/model.ts');
    expect(normalizeText('األرضي')).toBe('الأرضي');
    expect(normalizeText('الدور األول')).toBe('الدور الأول');
    expect(floorOption(normalizeText('األرضي'))).toBe('ارضي');
    expect(floorOption(normalizeText('األول'))).toBe('اول');
  });
});

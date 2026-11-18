import { describe, expect, it } from 'vitest';
import {
  districtSearchNames,
  elementSearchNames,
  makeMapSearchMatcher,
  mapSearchTokens,
  normalizeMapSearch,
} from '../mapSearch';

const must = (q: string) => {
  const m = makeMapSearchMatcher(q);
  if (!m) throw new Error(`expected a matcher for "${q}"`);
  return m;
};

const ezdihar = { name: 'الازدهار', name_en: 'Al Ezdihar' };

describe('districtSearchNames + matcher (BW-GEO-1)', () => {
  it('keeps the raw Arabic name when the UI displays English', () => {
    const names = districtSearchNames(ezdihar, 'Al Ezdihar');
    expect(names).toContain('الازدهار');
    expect(names).toContain('Al Ezdihar');
  });

  it('finds an English-displayed district by its Arabic name', () => {
    const names = districtSearchNames(ezdihar, 'Al Ezdihar');
    expect(must('الازدهار')(names)).toBe(true);
    expect(must('ازدهار')(names)).toBe(true);
  });

  it('finds an Arabic-displayed district by its English name', () => {
    const names = districtSearchNames(ezdihar, 'الازدهار');
    expect(must('Ezdihar')(names)).toBe(true);
    expect(must('al ezdihar')(names)).toBe(true);
  });

  it('matches supplied active aliases in both languages', () => {
    const names = districtSearchNames(ezdihar, 'Al Ezdihar', [
      { alias_ar: 'حي الإزدهار', alias_en: 'Izdihar' },
    ]);
    expect(must('izdihar')(names)).toBe(true);
    expect(must('حي ازدهار')(names)).toBe(true);
    // without the alias the English spelling variant is not invented
    expect(must('izdihar')(districtSearchNames(ezdihar, 'Al Ezdihar'))).toBe(false);
  });

  it('ignores diacritics, tatweel and letter variants', () => {
    const names = districtSearchNames({ name: 'النرجس', name_en: 'Al Narjis' }, 'Al Narjis');
    expect(must('النَّرْجِس')(names)).toBe(true);
    expect(must('نرجـس')(names)).toBe(true);
    expect(normalizeMapSearch('مدينة')).toBe(normalizeMapSearch('مدينه'));
    expect(normalizeMapSearch('أإآ')).toBe('ااا');
  });

  it('does not falsely match another district', () => {
    const names = districtSearchNames(ezdihar, 'Al Ezdihar');
    expect(must('النرجس')(names)).toBe(false);
    expect(must('narjis')(names)).toBe(false);
  });
});

describe('elementSearchNames + all-word matching', () => {
  const road = {
    display_name: 'طريق الأمير تركي بن عبدالعزيز الأول',
    name_ar: 'طريق الأمير تركي بن عبدالعزيز الأول',
    name_en: 'Prince Turki bin Abdulaziz Al Awwal Road',
  };

  it('matches every query word in any order', () => {
    const names = elementSearchNames(road, road.name_en);
    expect(must('طريق تركي')(names)).toBe(true);
    expect(must('تركي طريق')(names)).toBe(true);
    expect(must('turki road')(names)).toBe(true);
  });

  it('finds an English-displayed road by its Arabic name', () => {
    expect(must('الأمير تركي')(elementSearchNames(road, road.name_en))).toBe(true);
  });

  it('requires all words', () => {
    expect(must('تركي فيصل')(elementSearchNames(road, road.name_ar))).toBe(false);
  });
});

describe('blank queries', () => {
  it('returns no matcher and no tokens', () => {
    expect(makeMapSearchMatcher('')).toBeNull();
    expect(makeMapSearchMatcher('   ')).toBeNull();
    expect(makeMapSearchMatcher(null)).toBeNull();
    expect(mapSearchTokens('  ')).toEqual([]);
  });

  it('never matches empty names', () => {
    expect(must('x')([null, undefined, ''])).toBe(false);
  });
});

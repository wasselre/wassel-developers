import { describe, expect, it } from 'vitest';
import { normalizeArabicSearch, searchMatches } from './search';

describe('Arabic search matching', () => {
  it('ignores diacritics, tatweel and letter presentation differences', () => {
    expect(normalizeArabicSearch('  إِسْـكَان  ')).toBe('اسكان');
    expect(searchMatches('اسكان', 'إِسْـكَان')).toBe(true);
  });

  it('treats alef variants alike', () => {
    for (const variant of ['أفق', 'إفق', 'آفق', 'افق']) {
      expect(searchMatches('افق', variant)).toBe(true);
      expect(searchMatches(variant, 'أفق الملقا')).toBe(true);
    }
  });

  it('treats teh marbuta and alef maqsura like their matching letters', () => {
    expect(searchMatches('واحه', 'واحة النرجس')).toBe(true);
    expect(searchMatches('واحة', 'واحه النرجس')).toBe(true);
    expect(searchMatches('ريم', 'رِيم')).toBe(true);
    expect(searchMatches('هدي', 'هدى')).toBe(true);
    expect(searchMatches('هدى', 'هدي')).toBe(true);
  });

  it('matches every query word across the label and description', () => {
    expect(searchMatches('النرجس واحة', 'واحة النرجس', 'حي النرجس')).toBe(true);
    expect(searchMatches('الملقا', 'واحة النرجس', 'حي النرجس')).toBe(false);
    expect(searchMatches('', 'أي قيمة')).toBe(true);
  });
});

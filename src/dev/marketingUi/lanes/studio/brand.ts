/**
 * Studio → Brand. Without `?brand=…` it is the full sample: a logo, four colours, rules and calls to action. `brand=` shows it in
 * another state: empty (the first day), dark, light, long (long names), rules (thirty of them), or fail (every
 * save refused), or base for marketingPreview.tsx's own sample. `brand=…&role=viewer` reads it as someone who may not change it. Invented sample names only.
 */
import type { WriterApi } from '@/lib/studioWriter/client';
import { EMPTY_BRAND, type BrandColor, type BrandSettings, type CompanyFacts } from '@/lib/studioWriter/core';
import artwork from '../../artwork.json';
import { sampleFile } from '../../base';

const mood = artwork.moods[0]!;
/** The sample company's colours are the sample artwork's own, so no new colour is written here. */
const COLOURS: BrandColor[] = [{ name: 'Night', hex: artwork.moods[2]!.sky }, { name: 'Sun', hex: mood.sun }, { name: 'Ground', hex: mood.ground }, { name: 'Wall', hex: mood.wall }];
const shade = (digit: string): BrandColor => ({ name: digit === '0' ? 'Black' : 'White', hex: `#${digit.repeat(6)}` });

const full = (): BrandSettings => ({
  ...EMPTY_BRAND, version: 4, name_ar: 'شركة تجريبية', name_en: 'Sample Homes', website: 'https://example.com', logo_file_id: sampleFile(960, 0, '1:1', 'sample-logo.png'),
  colors: COLOURS, fonts: { heading: 'IBM Plex Sans Arabic', body: 'Tajawal' },
  house_rules: [
    { ar: 'نقول «بيت» لا «وحدة».', en: 'We say home, not unit.' },
    { ar: 'جمل قصيرة، فكرة واحدة في كل جملة.', en: 'Short sentences, one idea in each.' },
    { ar: 'لا نكتب كلمات بأحرف كبيرة للفت النظر.', en: '' },
  ],
  goals: [{ key: 'investment', on: false }, { key: 'price', on: true, label_ar: 'يبدأ من', label_en: 'Starting from' }],
  ctas: [{ ar: 'احجز زيارتك', en: 'Book your visit' }, { ar: 'اتصل بنا', en: 'Call us' }, { ar: 'راسلنا', en: 'Write to us' }],
});
const LONG = { ar: 'شركة تجريبية ذات اسم طويل جدًا للتطوير العقاري والاستثمار والتشغيل وإدارة الأملاك المحدودة', en: 'A Sample Company With A Very Long Registered Name For Property Development And Operations Limited' };

const STATES: Record<string, () => BrandSettings> = {
  full,
  fail: full,
  empty: () => ({ ...EMPTY_BRAND }),
  dark: () => ({ ...full(), colors: [shade('0'), ...COLOURS] }),
  light: () => ({ ...full(), colors: [shade('f'), ...COLOURS] }),
  long: () => ({ ...full(), name_ar: LONG.ar, name_en: LONG.en, website: 'https://a-very-long-sample-address.example.com/about/the-company',
    colors: COLOURS.map((c) => ({ ...c, name: `${c.name} over the garden in the evening` })),
    ctas: [{ ar: 'احجز زيارتك إلى المعرض اليوم الآن', en: 'Book your visit to us today now' }, ...full().ctas] }),
  rules: () => ({ ...full(), house_rules: Array.from({ length: 30 }, (_, i) => ({ ar: `قاعدة نموذجية رقم ${i + 1}: نكتب بوضوح ونذكر ما في الملف فقط.`, en: `Sample rule ${i + 1}: write plainly and say only what is in the file.` })) }),
};

export const withBrand = (api: WriterApi): WriterApi => {
  const state = new URLSearchParams(window.location.search).get('brand') ?? 'full';
  const start = STATES[state];
  if (!start) return api;
  let brand = start();
  const company: CompanyFacts | null = state === 'empty' ? null : { display_name_ar: 'شركة تجريبية', display_name_en: 'Sample Homes Company', website: 'https://example.com' };
  return {
    ...api,
    brand: async () => brand,
    company: async () => company,
    saveBrand: async (next) => {
      if (state === 'fail') throw new Error('Sample refusal');
      brand = { ...next, version: next.version + 1 };
      return brand;
    },
  };
};

import { describe, expect, it } from 'vitest';
import { isPriceList, priceListFiles, sendFileIds } from './priceList';

const file = (id: string, name: string) => ({ id, name, mime: 'application/pdf', category: 'brochure', size_bytes: 1 });
const sama = {
  file_ids: ['brochure'],
  files: [file('brochure', 'سما_الخيول_العربية_-_الملف_التعريفي'), file('prices', 'قائمة الاسعار المعتمدة'), file('hero', 'Samma hero.png')],
};

describe('price list', () => {
  it('recognises price lists by name, with or without the hamza, in English too', () => {
    expect(isPriceList({ name: 'قائمة الاسعار المعتمدة' })).toBe(true);
    expect(isPriceList({ name: 'قائمة الأسعار' })).toBe(true);
    expect(isPriceList({ name: 'Samma price list.pdf' })).toBe(true);
    expect(isPriceList({ name: 'Samma brochure.pdf' })).toBe(false);
    expect(isPriceList({ name: null })).toBe(false);
    expect(priceListFiles(sama).map((f) => f.id)).toEqual(['prices']);
  });

  it('sends the saved files, and the price list only on yes', () => {
    expect(sendFileIds(sama, false)).toEqual(['brochure']);
    expect(sendFileIds(sama, true)).toEqual(['brochure', 'prices']);
  });

  it('never sends a price list saved in Project messages unless the answer is yes', () => {
    const saved = { ...sama, file_ids: ['prices', 'brochure'] };
    expect(sendFileIds(saved, false)).toEqual(['brochure']);
    expect(sendFileIds(saved, true)).toEqual(['brochure', 'prices']);
  });

  it('keeps to six files, the price list included when asked for', () => {
    const many = { file_ids: ['1', '2', '3', '4', '5', '6'], files: [...'123456'].map((n) => file(n, `img ${n}`)).concat(file('p', 'price list')) };
    expect(sendFileIds(many, true)).toEqual(['1', '2', '3', '4', '5', 'p']);
    expect(sendFileIds(many, false)).toEqual(['1', '2', '3', '4', '5', '6']);
  });
});

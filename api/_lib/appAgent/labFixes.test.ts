import { describe, expect, it } from 'vitest';
import { groundedNumbers } from '../salesAgent/guard.js';
import { placeKey } from './catalog.js';
import { quoteParts } from './tools.js';

// Fixes from the local AI lab, 9 Dec 2026.
describe('lab fixes', () => {
  it('grounds a percentage of a listed price and the gap between two amounts', () => {
    const g = groundedNumbers([{ price: 740000 }, 'خطة الدفع: 10% دفعة أولى، 40% أثناء الإنشاء', 'ميزانيتي 650000']);
    expect(g.has(74000)).toBe(true);
    expect(g.has(296000)).toBe(true);
    expect(g.has(90000)).toBe(true);
    expect(g.has(81000)).toBe(false);
  });

  it('matches cities written in English or Arabic', () => {
    expect(placeKey('Jeddah')).toBe(placeKey('جدة'));
    expect(placeKey('الرياض')).toBe(placeKey('Riyadh'));
    expect(placeKey('حي النرجس')).toBe(placeKey('النرجس'));
  });

  it('strips quotation marks the model adds around a customer quote', () => {
    expect(quoteParts('"أبي أكلم موظف"')).toEqual(['أبي أكلم موظف']);
    expect(quoteParts('«السعر غالي» / “I want a discount.”')).toEqual(['السعر غالي', 'I want a discount']);
  });
});

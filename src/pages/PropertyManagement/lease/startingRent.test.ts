import { describe, expect, it } from 'vitest';
import { startingRent, startingRentHint } from './startingRent';

describe('startingRent', () => {
  it('takes the asking rent before the last lease rent', () => {
    expect(startingRent({ asking_rent: 130000, last_rent: 120000 })).toBe('130000');
    expect(startingRent({ asking_rent: '130000.00', asking_rent_set_at: '2026-06-01T10:00:00Z', last_rent: 120000, last_starts_on: '2026-01-01' })).toBe('130000');
  });
  it('takes the latest lease rent when the asking rent was set before that lease started', () => {
    expect(startingRent({ asking_rent: 130000, asking_rent_set_at: '2026-03-03T09:00:00Z', last_rent: 118000, last_starts_on: '2026-05-01' })).toBe('118000');
  });
  it('falls back to the last lease rent, and is null when neither is known', () => {
    expect(startingRent({ asking_rent: null, last_rent: 120000 })).toBe('120000');
    expect(startingRent({ asking_rent: null, last_rent: null })).toBeNull();
    expect(startingRent(null)).toBeNull();
  });
});

describe('startingRentHint', () => {
  const unit = { asking_rent: 130000, last_rent: 120000 };
  it('names the asking rent and keeps the latest lease rent beside it', () => {
    expect(startingRentHint(unit, '130000', 'en')).toBe('From the unit’s asking rent; latest lease SAR 120,000; you can change it.');
    expect(startingRentHint(unit, '130000', 'ar')).toMatch(/^من الإيجار المطلوب للوحدة؛ إيجار آخر عقد .+؛ يمكنك تغييره\.$/);
  });
  it('says nothing more when both are the same, names the last lease for its value, and nothing for another value', () => {
    expect(startingRentHint({ asking_rent: 120000, last_rent: 120000 }, '120000', 'en')).toBe('From the unit’s asking rent; you can change it.');
    expect(startingRentHint(unit, '120000', 'en')).toBe('From the unit’s latest lease; you can change it.');
    expect(startingRentHint(unit, '125000', 'en')).toBeUndefined();
    expect(startingRentHint(unit, '', 'en')).toBeUndefined();
  });
});

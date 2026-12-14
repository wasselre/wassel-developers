import { describe, expect, it } from 'vitest';
import { rentCeilingNote, startingRent, startingRentHint, unitForStart } from './startingRent';

describe('unitForStart (RV-T17-3)', () => {
  const unit = { last_starts_on: '2027-01-01', rent_ceiling: { applies: true, ceiling: 100 } };
  it('keeps the rule for a lease that starts after the latest one, as approval does', () => {
    expect(unitForStart(unit, '2027-02-01')).toBe(unit);
  });
  it('drops it for a lease that starts on or before the latest one', () => {
    expect(unitForStart(unit, '2027-01-01')?.rent_ceiling).toBeNull();
    expect(unitForStart(unit, '2026-12-20')?.rent_ceiling).toBeNull();
  });
});

describe('startingRent', () => {
  it('takes the asking rent before the last lease rent', () => {
    expect(startingRent({ asking_rent: 130000, last_rent: 120000 })).toBe('130000');
    expect(startingRent({ asking_rent: '130000.00', asking_rent_set_at: '2026-06-01T10:00:00Z', last_rent: 120000, last_starts_on: '2026-01-01' })).toBe('130000');
  });
  it('takes the latest lease rent when the asking rent was set before that lease started', () => {
    expect(startingRent({ asking_rent: 130000, asking_rent_set_at: '2026-03-03T09:00:00Z', last_rent: 118000, last_starts_on: '2026-05-01' })).toBe('118000');
  });
  it('judges by when the latest lease was approved, not when it starts (RV-ASK-1)', () => {
    const base = { asking_rent: 130000, asking_rent_set_at: '2026-12-08T09:00:00Z', last_rent: 118000, last_starts_on: '2027-01-01' };
    expect(startingRent({ ...base, last_approved_at: '2026-12-01T12:00:00Z' })).toBe('130000');
    expect(startingRent({ ...base, last_approved_at: null })).toBe('130000');
    expect(startingRent({ ...base, last_approved_at: '2026-12-08T09:30:00Z' })).toBe('118000');
    expect(startingRent({ ...base, last_approved_at: '2026-12-08T09:00:00Z' })).toBe('130000');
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
    expect(startingRentHint(unit, '130000', 'en')).toBe('From the unit’s asking rent; latest lease SAR\u00a0120,000.00; you can change it.');
    expect(startingRentHint(unit, '130000', 'ar')).toMatch(/^من الإيجار المطلوب للوحدة؛ إيجار آخر عقد .+؛ يمكنك تغييره\.$/);
  });
  it('says nothing more when both are the same, names the last lease for its value, and nothing for another value', () => {
    expect(startingRentHint({ asking_rent: 120000, last_rent: 120000 }, '120000', 'en')).toBe('From the unit’s asking rent; you can change it.');
    expect(startingRentHint(unit, '120000', 'en')).toBe('From the unit’s latest lease; you can change it.');
    expect(startingRentHint(unit, '125000', 'en')).toBeUndefined();
    expect(startingRentHint(unit, '', 'en')).toBeUndefined();
  });
});

describe('rentCeilingNote', () => {
  const unit = (mode: string, applies = true, ceiling: number | null = 120000) => ({ rent_ceiling: { mode, applies, ceiling, refuses: mode === 'refuse' } });
  it('warns above the last lease rent, and says approval is refused in refuse mode', () => {
    expect(rentCeilingNote(unit('warn'), '130000', 'en')).toBe('Above the unit’s last lease rent (SAR\u00a0120,000.00). Riyadh’s rent rule does not allow a higher rent; check the amount before approval.');
    expect(rentCeilingNote(unit('refuse'), '130000', 'en')).toMatch(/the lease will not be approved at this rent\.$/);
    expect(rentCeilingNote(unit('refuse'), '130000', 'ar')).toMatch(/^أعلى من إيجار آخر عقد للوحدة .+لن يُعتمد العقد بهذا الإيجار\.$/);
  });
  it('says nothing at or below the ceiling, outside the rule, with no ceiling, or for an empty value', () => {
    expect(rentCeilingNote(unit('warn'), '120000', 'en')).toBeUndefined();
    expect(rentCeilingNote(unit('warn'), '110000', 'en')).toBeUndefined();
    expect(rentCeilingNote(unit('refuse', false), '130000', 'en')).toBeUndefined();
    expect(rentCeilingNote(unit('warn', true, null), '130000', 'en')).toBeUndefined();
    expect(rentCeilingNote(unit('warn'), '', 'en')).toBeUndefined();
    expect(rentCeilingNote({}, '130000', 'en')).toBeUndefined();
  });
});

describe('the rent rule in the starting rent and its hint (UI-RC-4, UI-RC-5, UI-RC-6, BW-RC-6)', () => {
  const rule = (extra: Record<string, unknown> = {}) => ({ mode: 'refuse', scope: 'riyadh', applies: true, refuses: true, ceiling: 120000, ...extra });
  const unit = { asking_rent: 130000, last_rent: 120000, rent_ceiling: rule() };
  it('starts at the ceiling, not an asking rent above it, and says why', () => {
    expect(startingRent(unit)).toBe('120000');
    expect(startingRentHint(unit, '120000', 'en')).toBe('The unit’s last lease rent, the rent rule’s limit; the asking rent SAR\u00a0130,000.00 is above it. You can change it.');
    expect(rentCeilingNote(unit, '120000', 'en')).toBeUndefined();
  });
  it('keeps an asking rent at or below the ceiling, and starts as before when the rule does not apply', () => {
    expect(startingRent({ ...unit, asking_rent: 110000 })).toBe('110000');
    expect(startingRent({ ...unit, rent_ceiling: rule({ applies: false }) })).toBe('130000');
  });
  it('typed above the ceiling: the hint names the asking rent once and the rule line names the last lease rent', () => {
    expect(startingRentHint(unit, '130000', 'en')).toBe('From the unit’s asking rent; you can change it.');
    expect(rentCeilingNote(unit, '130000', 'en')).toMatch(/^Above the unit’s last lease rent \(SAR\u00a0120,000.00\)\. Riyadh’s rent rule/);
  });
  it('asks for the city when it is not written, and never says refused', () => {
    expect(rentCeilingNote({ rent_ceiling: rule({ city_unknown: true, refuses: false }) }, '130000', 'en')).toBe('Above the unit’s last lease rent (SAR\u00a0120,000.00). The building’s city is not written; if it is in Riyadh, Riyadh’s rent rule does not allow a higher rent. Write the building’s city.');
  });
  it('a rule for every unit does not cite Riyadh', () => {
    expect(rentCeilingNote({ rent_ceiling: rule({ scope: 'all' }) }, '130000', 'en')).toMatch(/The company’s rent rule does not allow a higher rent; the lease will not be approved at this rent\.$/);
  });
});

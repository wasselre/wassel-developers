import { describe, expect, it } from 'vitest';
import { bathroomBreakdown, bathroomsFrom, bothPrices, codeKey, DEFAULT_RULES, floorToken, latinDigits, matchUnit, numberUnits } from './rules';

describe('unit codes', () => {
  it('matches each project the way the owner test set needed', () => {
    // Mashriqiya 2 prints its list's own codes.
    expect(codeKey('TY01-H-0-1', 'exact')).toBe('TY01-H-0-1');
    // Makanah prints R.0201 and L0204 for units 201 and 204.
    expect(codeKey('R.0201', 'ignore_letters_zeros')).toBe('201');
    expect(codeKey('L0204', 'ignore_letters_zeros')).toBe('204');
    expect(codeKey('0303', 'ignore_letters_zeros')).toBe('303');
    // Majdiah 178 prints A-A04 for unit 4.
    expect(codeKey('A-A04', 'last_number')).toBe('4');
    expect(codeKey('B1-B09', 'last_number')).toBe('9');
    expect(codeKey('B1-203', 'pattern', '{building}-{number}')).toBe('203');
  });

  it('reads Arabic-Indic digits', () => {
    expect(latinDigits('٢٣٨٫٨')).toBe('238.8');
    expect(codeKey('ش-٠١٢', 'last_number')).toBe('12');
  });

  it('flags a printed code two units could mean instead of guessing', () => {
    const units = [{ id: 'a', code: '4', building: 'A' }, { id: 'b', code: '4', building: 'B' }];
    expect(matchUnit('A-A04', null, units, { codeMatch: 'last_number', codePattern: null })).toEqual({ unit: null, ambiguous: true });
    expect(matchUnit('A-A04', 'B', units, { codeMatch: 'last_number', codePattern: null }).unit?.id).toBe('b');
    expect(matchUnit('R.0201', null, [{ id: 'x', code: '201', building: null }], { codeMatch: 'ignore_letters_zeros', codePattern: null }).unit?.id).toBe('x');
  });
});

describe('numbering units with no code', () => {
  it('fills the template per building and skips codes already taken', () => {
    const units = [{ building: 'B1', floor: 'الأرضي', model: null }, { building: 'B1', floor: 'الأول', model: null }, { building: 'B2', floor: '2', model: null }];
    expect(numberUnits(units, DEFAULT_RULES)).toEqual(['B1-G01', 'B1-102', 'B2-201']);
    expect(numberUnits([{ building: 'B1', floor: null, model: null }], { ...DEFAULT_RULES, numberingTemplate: '{building}-{seq:03}' }, new Set(['B1-001']))).toEqual(['B1-002']);
  });

  it('turns floor names into short tokens', () => {
    expect(floorToken('الملحق')).toBe('R');
    expect(floorToken('L02')).toBe('2');
    expect(floorToken('الدور الثالث')).toBe('3');
  });
});

describe('bathrooms', () => {
  it('counts the kinds the project chose; the default leaves the maid bathroom out', () => {
    // Majdiah 163: 2 full, 1 guest, 1 maid; the developer lists 3.
    expect(bathroomsFrom({ full: 2, guest: 1, maid: 1 }, DEFAULT_RULES.bathroomKinds)).toBe(3);
    // Mashriqiya 2 counts the maid's bathroom too.
    expect(bathroomsFrom({ full: 2, guest: 1, maid: 1 }, ['full', 'guest', 'maid'])).toBe(4);
    expect(bathroomBreakdown({ full: 3, guest: 1, maid: 1 }, DEFAULT_RULES.bathroomKinds, false)).toBe("4 bathrooms (3 full · 1 guest) + maid's bathroom");
  });
});

describe('prices', () => {
  it('keeps both, working out the missing one with the tax rate', () => {
    expect(bothPrices(663724, 696910, 5)).toEqual({ beforeTax: 663724, withTax: 696910, calculated: null });
    expect(bothPrices(1000000, null, 5)).toEqual({ beforeTax: 1000000, withTax: 1050000, calculated: 'with' });
    expect(bothPrices(null, 1050000, 5)).toEqual({ beforeTax: 1000000, withTax: 1050000, calculated: 'before' });
  });
});

describe('numbering per model (owner, 17 Nov)', () => {
  it('counts each model on its own', () => {
    const codes = numberUnits([{ building: 'B', floor: '1', model: 'A' }, { building: 'B', floor: '1', model: 'C' }, { building: 'B', floor: '2', model: 'A' }],
      { numberingTemplate: '{model}-{seq:02}', numberingReset: 'model', numberingStart: 1 });
    expect(codes).toEqual(['A-01', 'C-01', 'A-02']);
  });
});

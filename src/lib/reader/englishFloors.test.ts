import { describe, expect, it } from 'vitest';
import { appFloor, applyRules, blockingFlags, unitDataOf } from './apply';
import { DEFAULT_RULES } from './rules';
import type { ReaderRow } from './rows';

describe('English floor words (CEO, 16 Dec)', () => {
  it.each([
    ['Second Floor', '2'], ['second floor', '2'], ['Floor 2', '2'], ['Level 3', '3'], ['L3', '3'], ['3rd floor', '3'], ['Level 12', '12'],
    ['Twelfth Floor', '12'], ['The Ground Floor', 'ارضي'], ['Ground', 'ارضي'], ['G', 'ارضي'], ['GF', 'ارضي'], ['Roof', 'الروف'],
  ])('%s is floor %s', (word, floor) => {
    expect(appFloor(word)).toEqual({ value: floor, known: true });
  });
  it.each(['B1', 'Basement 2', 'LG1', 'P1', 'M1', 'Podium 2', 'Level -1', 'Floor 23+'])('%s is not taken as a floor number (business review 1)', (word) => {
    expect(appFloor(word).known).toBe(false);
  });
  it('a penthouse is the top floor, worked out (review 2)', () => {
    expect(appFloor('Penthouse').top).toBe(true);
  });
  it.each([['دور3', '3'], ['ط3', '3'], ['ط 3', '3'], ['الدور رقم 3', '3'], ['3F', '3'], ['3/F', '3'], ['Floor-3', '3'], ['الطابق ٣', '3']])('the short form %s is still floor %s (release verifier)', (word, floor) => {
    expect(appFloor(word).value).toBe(floor);
  });
  it('still reads G+2 and Arabic numbered floors', () => {
    expect(appFloor('G+2').value).toBe('2');
    expect(appFloor('الدور 3').value).toBe('3');
  });
  it('keeps floors the app has no number for as read, to be flagged', () => {
    expect(appFloor('Lower Ground').known).toBe(false);
    expect(appFloor('Mezzanine').known).toBe(false);
    expect(appFloor('Podium').known).toBe(false);
  });
  it('still reads the Arabic words', () => {
    expect(appFloor('الدور الثاني').value).toBe('2');
    expect(appFloor('ارضي').value).toBe('ارضي');
  });
});

const row = (floor: string, edits: Partial<ReaderRow['edits']> = {}): ReaderRow => ({
  key: 'k', values: { code: '1.2.4', building: null, floor, model: '2B4P', kind: 'شقة', bedrooms: 2, bathrooms: 1, area: 78, priceBeforeTax: 900000, priceWithTax: null, status: null },
  calculated: [], sources: {}, notes: [], flags: [], unitId: null, ambiguousMatch: false, changes: {}, include: true, edits,
});

describe('a floor the person types (business recheck, finding 3)', () => {
  it('is checked like a read one: a floor the app cannot place blocks the save', () => {
    const [r] = applyRules([row('2', { floor: 'Podium' })], DEFAULT_RULES, []);
    expect(blockingFlags(r!)).toContain('floor_not_in_list');
  });
  it('is saved in the app spelling', () => {
    const [r] = applyRules([row('2', { floor: '04' })], DEFAULT_RULES, []);
    expect(r!.flags).not.toContain('floor_not_in_list');
    expect(unitDataOf(r!, 'p1').floor).toBe('4');
    const [s] = applyRules([row('2', { floor: 'Second Floor' })], DEFAULT_RULES, []);
    expect(unitDataOf(s!, 'p1').floor).toBe('2');
  });
  it('a typed correction clears the flag on an unknown read floor', () => {
    const [r] = applyRules([row('Podium', { floor: '1' })], DEFAULT_RULES, []);
    expect(r!.flags).not.toContain('floor_not_in_list');
  });
  it('a typed «الأخير» asks for the number', () => {
    const [, r] = applyRules([{ ...row('3'), key: 'a', values: { ...row('3').values, code: 'x', building: 'A' } }, { ...row('2', { floor: 'الأخير' }), values: { ...row('2').values, building: 'A' } }], DEFAULT_RULES, []);
    expect(r!.flags).toContain('floor_needs_number');
  });
  it('is checked while typing, before Apply (UI review 1)', () => {
    const [r] = applyRules([row('2')], DEFAULT_RULES, []);
    expect(blockingFlags({ ...r!, edits: { floor: 'Podium' } })).toContain('floor_not_in_list');
    expect(blockingFlags({ ...r!, edits: { floor: 'الأخير' } })).toContain('floor_needs_number');
    const [bad] = applyRules([row('Podium')], DEFAULT_RULES, []);
    expect(blockingFlags({ ...bad!, edits: { floor: '2' } })).not.toContain('floor_not_in_list');
  });
});

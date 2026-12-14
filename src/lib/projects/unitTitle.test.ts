import { describe, expect, it } from 'vitest';
import type { AppRecord } from '@/types';
import { unitDeveloperLine, unitListLine, unitNames, unitNumberText, unitRecordTitle, unitRefSearch, unitRefTitle, unitSearchText, unitTells, unitTitle } from './unitTitle';

const unit = (id: string, data: Record<string, unknown>) => ({ id, model_id: 'units', data: { project_id: 'p1', ...data } }) as unknown as AppRecord;
const BUILDING = { building: true, code: null } as const;
const full = { unit_number: 105, building_number: 'A', developer_unit_code: 'JAW2-A05', unit_code: 'U-0200' };

describe('a unit has one name', () => {
  it('two buildings with the same number: the building tells them apart', () => {
    const a = unit('a', full), b = unit('b', { ...full, building_number: 'B' }), units = [a, b];
    expect(unitRecordTitle(units, a, false)).toBe('Unit 105 · Building A');
    expect(unitRecordTitle(units, b, false)).toBe('Unit 105 · Building B');
    expect(unitRecordTitle(units, a, true)).toBe('وحدة 105 · مبنى A');
  });
  it('one building, or the same one written two ways: no building', () => {
    const units = [unit('a', full), unit('b', { ...full, unit_number: 106, building_number: 'building a' }), unit('c', { ...full, unit_number: 107, building_number: '' })];
    expect(unitRecordTitle(units, units[0]!, false)).toBe('Unit 105');
  });
  it('another project’s buildings do not count', () => {
    const units = [unit('a', full), unit('b', { ...full, project_id: ['p2'], building_number: 'B' })];
    expect(unitRecordTitle(units, units[0]!, true)).toBe('وحدة 105');
  });
  it('without a number: the developer’s code, then ours, always after "Unit"', () => {
    expect(unitTitle(unitNames({ ...full, unit_number: ' ' }), false)).toBe('Unit JAW2-A05');
    expect(unitTitle(unitNames({ unit_code: 'N-103' }), false)).toBe('Unit N-103');
    expect(unitTitle(unitNames({ unit_code: 'N-103' }), true)).toBe('وحدة N-103');
    expect(unitTitle(unitNames({}), true, BUILDING)).toBe('وحدة بلا رقم');
  });
  it('words typed into the fields are not said twice', () => {
    expect(unitTitle(unitNames({ unit_number: 'Unit 12', building_number: 'مبنى ب' }), true, BUILDING)).toBe('وحدة 12 · مبنى ب');
    expect(unitTitle(unitNames({ unit_number: '12', building_number: 'Tower 2' }), false, BUILDING)).toBe('Unit 12 · Tower 2');
  });
  it('a code that starts with a digit keeps its order inside Arabic', () => {
    expect(unitTitle(unitNames({ unit_number: '12-A' }), true)).toBe('وحدة \u206812-A\u2069');
    expect(unitTitle(unitNames({ unit_number: '12-A' }), false)).toBe('Unit 12-A');
  });
  it('the developer’s code stands under the number, and not under itself', () => {
    expect(unitDeveloperLine(unitNames(full), true)).toBe('رمز المطور: JAW2-A05');
    expect(unitDeveloperLine(unitNames({ ...full, unit_number: null }), true)).toBeNull();
    expect(unitDeveloperLine(unitNames({ unit_number: 'A05', developer_unit_code: 'A05' }), false)).toBeNull();
    expect(unitDeveloperLine(unitNames({ unit_number: 105, unit_code: 'U-0200' }), false)).toBeNull();
  });
  it('a column headed "Unit number" has the number alone', () => {
    expect(unitNumberText(unitNames(full), true)).toBe('105');
    expect(unitNumberText(unitNames({ unit_code: 'N-103' }), false)).toBe('N-103');
    expect(unitNumberText(unitNames({}), false)).toBe('—');
  });
  it('in a list, the line under the number says the building where there are several', () => {
    expect(unitListLine(unitNames(full), false, BUILDING)).toBe('Building A · JAW2-A05');
    expect(unitListLine(unitNames(full), true, BUILDING)).toBe('مبنى A · JAW2-A05');
    expect(unitListLine(unitNames({ ...full, unit_number: null }), false, BUILDING)).toBe('Building A');
    expect(unitListLine(unitNames(full), true, { building: false, code: null })).toBe('رمز المطور: JAW2-A05');
    expect(unitListLine(unitNames({ unit_number: 105 }), true, BUILDING)).toBeNull();
  });
  it('two units of a project never look the same in a list, whatever the records hold', () => {
    const seen = (...rows: Array<Record<string, unknown>>) => {
      const units = rows.map((data, n) => unit(`u${n}`, data));
      return units.map((u) => { const names = unitNames(u.data); return [unitRecordTitle(units, u, false), [unitNumberText(names, false), unitListLine(names, false, unitTells(units, u.id))].filter(Boolean).join(' / ')]; });
    };
    // Two buildings.
    expect(seen({ ...full }, { ...full, building_number: 'B', developer_unit_code: 'JAW2-B05' })).toEqual([['Unit 105 · Building A', '105 / Building A · JAW2-A05'], ['Unit 105 · Building B', '105 / Building B · JAW2-B05']]);
    // One building, the same number twice; and no building at all: the developer's codes.
    for (const building_number of ['A', null]) expect(seen({ ...full, building_number }, { ...full, building_number, developer_unit_code: 'JAW2-A06' })).toEqual([['Unit 105 · JAW2-A05', '105 / JAW2-A05'], ['Unit 105 · JAW2-A06', '105 / JAW2-A06']]);
    // Nothing else, or the same developer's code twice: our own code.
    expect(seen({ unit_number: 105, unit_code: 'U-0200' }, { unit_number: 105, unit_code: 'U-0201' })).toEqual([['Unit 105 · U-0200', '105 / U-0200'], ['Unit 105 · U-0201', '105 / U-0201']]);
    expect(seen(full, { ...full, unit_code: 'U-0201' }).map(([, row]) => row)).toEqual(['105 / U-0200 · JAW2-A05', '105 / U-0201 · JAW2-A05']);
    // Two in one building, one in another; and one whose building nobody wrote down.
    expect(seen(full, { ...full, developer_unit_code: 'JAW2-A06' }, { ...full, building_number: 'B' }, { unit_number: 105, unit_code: 'U-0203' }).map(([name]) => name))
      .toEqual(['Unit 105 · Building A · JAW2-A05', 'Unit 105 · Building A · JAW2-A06', 'Unit 105 · Building B', 'Unit 105']);
    // The same number in another project is no reason.
    expect(seen(full, { ...full, project_id: 'p2' }).map(([name]) => name)).toEqual(['Unit 105', 'Unit 105']);
  });
  it('search has all three numbers', () => {
    expect(unitSearchText(unitNames(full))).toBe('105 JAW2-A05 U-0200');
  });
});

it('never says the name\'s own code a second time', () => {
  const only = unitNames({ unit_code: 'U-0203' });
  expect(unitTitle(only, false, { building: false, code: 'internal' })).toBe('Unit U-0203');
});

describe('a unit that a deal, an instalment or a commission names', () => {
  const units = [unit('a', full), unit('b', { ...full, building_number: 'B', developer_unit_code: 'JAW2-B05' })];
  it('has its one name, looked up by its id', () => {
    expect(unitRefTitle(units, { id: 'b', number: '105' }, false)).toBe('Unit 105 · Building B');
    expect(unitRefTitle(units, { id: 'b', number: '105' }, true)).toBe('وحدة 105 · مبنى B');
    expect(unitRefSearch(units, { id: 'b', number: '105' })).toBe('105 JAW2-B05 U-0200');
  });
  it('keeps the server’s number when the unit is not in this person’s list, and says nothing without one', () => {
    for (const list of [undefined, [], units]) expect(unitRefTitle(list, { id: 'x', number: '105' }, false)).toBe('Unit 105');
    expect(unitRefSearch(undefined, { id: 'x', number: '105' })).toBe('105');
    expect(unitRefTitle(units, { id: 'x', number: null }, false)).toBeNull();
    expect(unitRefTitle(units, { id: null }, false)).toBeNull();
  });
});

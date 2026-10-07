import { expect, it } from 'vitest';
import type { ModelField } from '@/types';
import { bookingSingleOptions, bookingSinglePreference, bookingSingleValue } from './bookingSimpleFields';
import { draftToMatchRequirements } from '@/lib/matching/requirements';

it('turns a legacy budget into a maximum-only amount, removing the hidden lower limit', () => {
  const budget = bookingSinglePreference('budget', { min: 1000000, max: 1500000 });
  expect(budget).toEqual({ max: 1500000 });
  const req = draftToMatchRequirements({ clientsModel: null, prefDraft: { budget }, savedClientData: null });
  expect(req.budget_max).toBe(1500000);
  expect(req.budget_min).toBeUndefined();
});
it('stores one desired bedroom value compatibly with the existing matcher', () => {
  expect(bookingSinglePreference('preferred_bedrooms', { min: 3, max: 4 })).toEqual({ min: 3 });
  expect(bookingSinglePreference('preferred_bedrooms', 5)).toEqual({ min: 5 });
});
it('retains a legacy single bound and handles clearing without inventing a budget', () => {
  expect(bookingSingleValue('budget', { min: 1250000 })).toBe(1250000);
  expect(bookingSinglePreference('budget', '')).toBeUndefined();
  expect(bookingSinglePreference('preferred_bedrooms', { max: 4 })).toEqual({ min: 4 });
});
it('uses schema bedroom bounds and keeps a saved value outside those bounds', () => {
  expect(bookingSingleOptions({ range_min: 1, range_max: 5, range_step: 1 } as ModelField, 7)).toEqual([1, 2, 3, 4, 5, 7]);
});
it('uses the schema budget ladder and includes custom saved amounts', () => {
  expect(bookingSingleOptions({ options: [{ value: '1000000' }, { value: '1500000' }] } as ModelField, 1250000)).toEqual([1000000, 1250000, 1500000]);
});

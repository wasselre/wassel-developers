import { expect, it } from 'vitest';
import { firstMapService } from './mapEngine';

it('uses Esri only with our own key, and Google otherwise', () => {
  expect(firstMapService(true, false, '')).toBe('esri');
  expect(firstMapService(false, false, '')).toBe('google');
});
it('never lets a built app open Esri without a key, whatever its address says', () => {
  expect(firstMapService(false, false, '?map=esri')).toBe('google');
  expect(firstMapService(false, true, '?map=esri')).toBe('esri');
});

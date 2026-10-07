import { expect, it } from 'vitest';
import type { UnitView } from '@/lib/projects/unitView';
import { matchingUnits, scoreUnit } from './unitScore';

it('keeps requested reservations offerable until confirmation', () => {
  const unit = (status: string) => ({
    id: status, status: { value: status }, totalPrice: 1_000_000,
  } as UnitView);
  const requested = unit('requested_reservation');
  expect(scoreUnit(requested, {}).score).toBe(100);
  expect(matchingUnits([
    requested, unit('reserved'), unit('sold'), unit('blocked'),
  ], {})).toEqual([requested]);
});

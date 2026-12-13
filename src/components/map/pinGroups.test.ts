import { expect, it } from 'vitest';
import { groupPins } from './pinGroups';

const at = (id: string, lng: number, lat: number) => ({ id, lng, lat });
it('gathers pins that would lie on each other and leaves the others alone', () => {
  const groups = groupPins([at('a', 0, 0), at('b', 30, 10), at('c', 300, 0), at('d', 0, 60)], (pin) => ({ x: pin.lng, y: pin.lat }));
  expect(groups.map((group) => group.pins.map((pin) => pin.id))).toEqual([['a', 'b'], ['c'], ['d']]);
});

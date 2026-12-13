import { expect, it } from 'vitest';
import { groupPins, nameHidden } from './pinGroups';

const at = (id: string, lng: number, lat: number) => ({ id, lng, lat });
it('gathers pins that would lie on each other and leaves the others alone', () => {
  const groups = groupPins([at('a', 0, 0), at('b', 30, 10), at('c', 300, 0), at('d', 0, 60)], (pin) => ({ x: pin.lng, y: pin.lat }));
  expect(groups.map((group) => group.pins.map((pin) => pin.id))).toEqual([['a', 'b'], ['c'], ['d']]);
});

it('gathers named pins when one name would cover the other, not when they only touch', () => {
  const name = 'مشروع الشمال';
  const of = (dx: number, dy: number) => groupPins([{ ...at('a', 0, 0), name }, { ...at('b', dx, dy), name }], (pin) => ({ x: pin.lng, y: pin.lat }), nameHidden).length;
  expect([of(0, 16), of(40, 25), of(0, 34), of(90, 5), of(300, 0)]).toEqual([1, 1, 2, 2, 2]);
});

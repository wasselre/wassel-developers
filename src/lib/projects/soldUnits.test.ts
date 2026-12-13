import { expect, it } from 'vitest';
import { soldSentence } from './soldUnits';

it('names the units that were sold, one or several, in both languages', () => {
  expect(soldSentence(['101'], true, true)).toBe('الوحدة 101 بيعت بعد اختيارها، فأُزيلت من الاختيار.');
  expect(soldSentence(['101', '102'], false, true)).toBe('Units 101, 102 were sold after you chose them, so they are no longer chosen.');
  expect(soldSentence(['101'], false, false)).toBe('Unit 101 is sold. Remove it from the choice.');
  expect(soldSentence(['101'], true, false)).toBe('الوحدة 101 مباعة. أزلها من الاختيار.');
});

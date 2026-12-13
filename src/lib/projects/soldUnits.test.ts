import { expect, it } from 'vitest';
import { soldSentence } from './soldUnits';

it('names the units that were sold, one or several, in both languages', () => {
  expect(soldSentence(['وحدة 101'], true, true)).toBe('وحدة 101 بيعت بعد اختيارها، فأُزيلت من الاختيار.');
  expect(soldSentence(['Unit 101', 'Unit 102'], false, true)).toBe('Unit 101, Unit 102 were sold after you chose them, so they are no longer chosen.');
  expect(soldSentence(['Unit 101'], false, false)).toBe('Unit 101 is sold. Remove it from the choice.');
  expect(soldSentence(['وحدة 101'], true, false)).toBe('وحدة 101 مباعة. أزلها من الاختيار.');
});

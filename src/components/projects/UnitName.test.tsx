import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { UnitName } from './UnitName';

it('a number or code stays in one piece, the text around it may break', () => {
  const html = renderToStaticMarkup(<UnitName text="North project — Unit 105 · Building A · JAW2-A05" />);
  expect([...html.matchAll(/unit-name-part">([^<]+)</g)].map((m) => m[1])).toEqual(['Unit 105', 'Building A', 'JAW2-A05']);
  expect(html.replace(/<[^>]+>/g, '')).toBe('North project — Unit 105 · Building A · JAW2-A05');
});

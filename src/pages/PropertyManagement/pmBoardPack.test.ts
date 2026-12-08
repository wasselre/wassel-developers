import { describe, expect, it } from 'vitest';
import { itemFor, packRows, placeCards, PACK_GAP, PACK_ROW, type PackItem, type Placement } from './pmBoardPack';

const small = itemFor('small', 12);
const medium = itemFor('medium', 12);
const wide = itemFor('wide', 12);
const full = itemFor(undefined, 12);

/** Rows that do not depend on the card's width, so the places are easy to read. */
const fixed = (rows: number[]) => (index: number) => rows[index];

/** Columns of a place, for overlap and "under" checks. */
const cols = (place: Placement) => Array.from({ length: place.span }, (_, at) => place.column + at);

function expectSound(places: Placement[], rowsAt: (index: number, span: number) => number) {
  places.forEach((place, index) => {
    // Never stretched: a card spans exactly the rows its own height takes at its width.
    expect(place.rows).toBe(rowsAt(index, place.span));
    // Page order: a later card never starts above an earlier one.
    if (index > 0) expect(place.row).toBeGreaterThanOrEqual(places[index - 1].row);
    places.slice(0, index).forEach((other) => {
      const shared = cols(place).some((column) => cols(other).includes(column));
      const apart = place.row >= other.row + other.rows || other.row >= place.row + place.rows;
      expect(shared && !apart).toBe(false);
    });
  });
}

describe('record board packing (owner, 8 Dec 2026: no empty areas between boxes)', () => {
  it('spans enough 4 px rows for the card and 16 to 19 px under it', () => {
    for (const height of [1, 44, 133, 142, 186, 275, 504]) {
      const space = packRows(height) * PACK_ROW - height;
      expect(space).toBeGreaterThanOrEqual(PACK_GAP);
      expect(space).toBeLessThan(PACK_GAP + PACK_ROW);
    }
    expect(packRows(0)).toBe(1);
  });

  it('gives each size its width, and lets only sized cards narrow to a small card', () => {
    expect([small, medium, wide, full]).toEqual([
      { width: 4, narrowest: 4 }, { width: 6, narrowest: 4 }, { width: 8, narrowest: 4 }, { width: 12, narrowest: 12 }]);
    expect(itemFor('medium', 6)).toEqual({ width: 3, narrowest: 3 });
    expect(itemFor('small', 6)).toEqual({ width: 6, narrowest: 3 });
  });

  it('sends the next card down into the short column beside a tall card instead of leaving a hole (owner example)', () => {
    // A tall wide card, two small cards beside it, then medium cards.
    const items: PackItem[] = [wide, small, small, medium, medium, medium];
    const rowsAt = fixed([130, 30, 40, 40, 40, 30]);
    const places = placeCards(12, items, rowsAt);
    expectSound(places, rowsAt);
    expect(places[1]).toMatchObject({ column: 8, row: 0 });
    expect(places[2]).toMatchObject({ column: 8, row: 30 });
    // The first medium card goes under the small ones, at their width, not under the tall card 60 rows lower.
    expect(places[3]).toMatchObject({ column: 8, span: 4, row: 70 });
    expect(places[4]).toMatchObject({ column: 8, span: 4, row: 110 });
    // The next one fits under the tall card again at its own width plus the strip beside it nothing else could use.
    expect(places[5]).toMatchObject({ column: 0, row: 130, span: 8 });
  });

  it('widens a card over a strip narrower than a small card (UI-BP-2)', () => {
    // The wide card ends first; the medium under it would leave two empty columns between it and the long small stack.
    const items: PackItem[] = [wide, small, medium, medium];
    const rowsAt = fixed([40, 200, 30, 30]);
    const places = placeCards(12, items, rowsAt);
    expectSound(places, rowsAt);
    expect(places[2]).toMatchObject({ column: 0, span: 8, row: 40 });
    expect(places[3]).toMatchObject({ column: 0, span: 8, row: 70 });
  });

  it('widens a half-width card that a full-width card follows, and the last card, over the free space beside it (UI-BP-3)', () => {
    const items: PackItem[] = [full, medium, full, medium];
    const rowsAt = fixed([20, 30, 50, 10]);
    const places = placeCards(12, items, rowsAt);
    expectSound(places, rowsAt);
    expect(places.map((place) => [place.column, place.span])).toEqual([[0, 12], [0, 12], [0, 12], [0, 12]]);
  });

  it('keeps cards that share a row at their own widths, and an empty card at its own one line', () => {
    const items: PackItem[] = [medium, medium, small, small, small];
    const rowsAt = fixed([60, 6, 20, 20, 20]);
    const places = placeCards(12, items, rowsAt);
    expectSound(places, rowsAt);
    expect(places[0]).toMatchObject({ column: 0, span: 6, rows: 60 });
    expect(places[1]).toMatchObject({ column: 6, span: 6, rows: 6 });
    // The small cards fill the space under the one-line card, beside the tall one.
    expect(places[2]).toMatchObject({ column: 6, row: 6 });
    expect(places[3]).toMatchObject({ column: 6, row: 26 });
  });

  it('never narrows a full-width card', () => {
    const items: PackItem[] = [medium, medium, full];
    const rowsAt = fixed([60, 10, 20]);
    const places = placeCards(12, items, rowsAt);
    expectSound(places, rowsAt);
    expect(places[2]).toMatchObject({ column: 0, span: 12, row: 60 });
  });

  it('measures a card again at the width it is given', () => {
    const items: PackItem[] = [wide, small, small, medium];
    const rowsAt = (index: number, span: number) => [100, 30, 30, 0][index] || (span === 4 ? 45 : 30);
    const places = placeCards(12, items, rowsAt);
    expectSound(places, rowsAt);
    expect(places[3]).toMatchObject({ column: 8, span: 4, rows: 45 });
  });

  it('keeps a card on its side when two places are equally high', () => {
    const items: PackItem[] = [small, small, small, small, small];
    const rowsAt = fixed([20, 20, 20, 20, 20]);
    const first = placeCards(12, items, rowsAt);
    expect(first[3]).toMatchObject({ column: 0, span: 4, row: 20 });
    const kept = placeCards(12, items, rowsAt, [undefined, undefined, undefined, { column: 4, span: 4, row: 20, rows: 20 }]);
    expect(kept[3]).toMatchObject({ column: 4, span: 4, row: 20 });
  });
});

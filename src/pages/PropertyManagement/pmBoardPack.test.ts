import { describe, expect, it } from 'vitest';
import { fillRows, packRows, PACK_GAP, PACK_ROW } from './pmBoardPack';

const box = (left: number, right: number, top: number, bottom: number) => ({ left, right, top, bottom });

describe('record board packing (owner, 8 Dec 2026: no empty areas between boxes)', () => {
  it('spans enough 4 px rows for the card and 16 to 19 px under it', () => {
    for (const height of [1, 44, 133, 142, 186, 275, 504]) {
      const space = packRows(height) * PACK_ROW - height;
      expect(space).toBeGreaterThanOrEqual(PACK_GAP);
      expect(space).toBeLessThan(PACK_GAP + PACK_ROW);
    }
    expect(packRows(0)).toBe(1);
  });

  it('lets the last card of a short stack reach the wider card under it, and leaves the others alone', () => {
    // A tall card on the start side (0–600), two small cards stacked beside it (600–900), a full-width card below.
    const tall = box(0, 600, 0, 504);
    const first = box(600, 900, 0, 186);
    const second = box(600, 900, 204, 476);
    const wide = box(0, 900, 520, 660);
    const rows = fillRows([tall, first, second, wide]);
    expect(rows[0]).toBeNull(); // 16 px above the wide card already
    expect(rows[1]).toBeNull(); // 18 px above the card under it
    expect(rows[2]).toBe((520 - 204) / PACK_ROW); // reaches the wide card, 16 px above it once its margin is kept
    expect(rows[3]).toBeNull(); // nothing under it
  });

  it('never fills across a card that does not share its columns', () => {
    const left = box(0, 400, 0, 100);
    const right = box(500, 900, 300, 400);
    expect(fillRows([left, right])).toEqual([null, null]);
  });
});

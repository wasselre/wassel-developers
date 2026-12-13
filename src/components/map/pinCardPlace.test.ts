import { describe, expect, it } from 'vitest';
import { placePinCard } from './pinCardPlace';

const map = { width: 1200, height: 700 };
const pin = (x: number, top: number) => ({ x, top, bottom: top + 32, halfWidth: 60 });

describe('placePinCard', () => {
  it('opens straight above the pin, centred, with the arrow in the middle', () => {
    expect(placePinCard(map, pin(600, 400), 240)).toMatchObject({ side: 'above', left: 320, top: 150, width: 560, arrow: 280 });
  });
  it('goes below the pin when there is no room above', () => {
    expect(placePinCard(map, pin(600, 120), 240)).toMatchObject({ side: 'below', top: 162, arrow: 280 });
  });
  it.each([[30, 8, 22], [100, 8, 92], [1170, 632, 538]])('shifts at a side edge and the arrow stays on the pin at %i', (x, left, arrow) => {
    expect(placePinCard(map, pin(x, 400), 240)).toMatchObject({ left, arrow });
  });
  it('stays inside a map with no room on either side, and scrolls', () => {
    const short = { width: 800, height: 380 };
    for (const top of [60, 170, 300]) {
      const box = placePinCard(short, pin(400, top), 300);
      expect(box.top).toBeGreaterThanOrEqual(8);
      expect(box.top + Math.min(300, box.maxHeight)).toBeLessThanOrEqual(short.height - 8);
    }
  });
  it.each([[400, 240, 'right', 470], [900, 240, 'left', 270]] as const)('goes beside the pin at full size when the map is too short for either (%i)', (x, top, side, left) => {
    const box = placePinCard({ width: 1214, height: 520 }, pin(x, top), 288);
    expect(box).toMatchObject({ side, left, top: 112, arrow: 144 });
    expect(box.maxHeight).toBeGreaterThanOrEqual(288);
  });
  it('narrows a little beside a long name in the middle rather than cut the card', () => {
    const box = placePinCard({ width: 1207, height: 520 }, { x: 607, top: 240, bottom: 276, halfWidth: 114 }, 288);
    expect(box).toMatchObject({ side: 'left', width: 475, left: 8 });
  });
  it('narrows to a small map', () => {
    expect(placePinCard({ width: 400 + 170, height: 700 }, pin(285, 400), 240, 640)).toMatchObject({ left: 8, width: 554 });
  });
  it('sits at the bottom on a phone', () => {
    expect(placePinCard({ width: 364, height: 600 }, pin(180, 200), 900)).toMatchObject({ side: 'sheet', left: 8, width: 348, maxHeight: 480, top: 112 });
  });
});

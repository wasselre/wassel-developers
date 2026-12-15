import { describe, expect, it } from 'vitest';
import { adjustPixels, autoEdit, cleanEdit, editWords, isNoEdit, keptScale, NO_EDIT } from './picture';

const pixel = (r: number, g: number, b: number) => new Uint8ClampedArray([r, g, b, 200]);

describe('picture edits', () => {
  it('no edit leaves every pixel as it was', () => {
    const px = pixel(10, 128, 240);
    adjustPixels(px, NO_EDIT);
    expect([...px]).toEqual([10, 128, 240, 200]);
  });
  it('light, warmth and saturation move the pixels the way they say, and keep alpha', () => {
    const lit = pixel(100, 100, 100); adjustPixels(lit, { ...NO_EDIT, light: 50 });
    expect(lit[0]).toBeGreaterThan(100); expect(lit[3]).toBe(200);
    const warm = pixel(100, 100, 100); adjustPixels(warm, { ...NO_EDIT, warmth: 50 });
    expect(warm[0]).toBeGreaterThan(warm[2]);
    const grey = pixel(200, 50, 50); adjustPixels(grey, { ...NO_EDIT, saturation: -100 });
    expect(grey[0]).toBe(grey[1]); expect(grey[1]).toBe(grey[2]);
  });
  it('a turn keeps the largest same-shaped picture inside, never an empty corner', () => {
    expect(keptScale(1600, 900, 0)).toBe(1);
    const s = keptScale(1600, 900, 5);
    expect(s).toBeLessThan(1); expect(s).toBeGreaterThan(0.8);
    expect(keptScale(1600, 900, -5)).toBeCloseTo(s);
  });
  it('cleans edits to the editor\'s own ranges', () => {
    expect(cleanEdit({ light: 400, angle: -40, warmth: 3.14159 })).toEqual({ light: 100, contrast: 0, warmth: 3.14, saturation: 0, angle: -15 });
    expect(isNoEdit(cleanEdit({}))).toBe(true);
  });
  it('the automatic suggestion brightens a dark picture', () => {
    const dark = new Uint8ClampedArray(4 * 64).map((_, i) => (i % 4 === 3 ? 255 : 40));
    const e = autoEdit(dark);
    expect(e.light).toBeGreaterThan(0); expect(e.auto).toBe(true); expect(e.angle).toBe(0);
  });
  it('says what an edit did', () => {
    expect(editWords({ light: 12, angle: -2 }, true)).toBe('الإضاءة +12 · الاستقامة −2°');
    expect(editWords(null, true)).toBe('');
  });
});

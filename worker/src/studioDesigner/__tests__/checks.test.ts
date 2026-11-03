import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { checkRendered, repairStep, scrimBands } from '../checks.js';
import { parseComposition, type MeasureResult } from '../core/index.js';

describe('the rendered check and Meta button areas', () => {
  const comp = (purpose?: 'paid' | 'organic') => parseComposition({
    schema: 1, format: '9x16', width: 1080, height: 1920, background: 'shade', ...(purpose ? { purpose } : {}),
    elements: [
      { id: 'logo', kind: 'logo', variant: 'logo', aspect: 238 / 80, x: 70, y: 1760, w: 238, h: 0 },
      { id: 'cta', kind: 'text', role: 'cta', text: 'راسلنا على واتساب', font: 'Tajawal', weight: 700, size: 30, lineHeight: 1.3, color: 'light', x: 486, y: 1738, w: 524, h: 58 },
    ],
  });
  const measure: MeasureResult = {
    fonts: true, images: true,
    elements: [{ id: 'cta', kind: 'text', role: 'cta', x: 486, y: 1738, w: 524, h: 58, overflow: false, textBox: { x: 700, y: 1745, w: 300, h: 40 }, lines: 1 }],
  };

  it('lets an organic vertical keep its contact at the bottom edge', async () => {
    const png = await sharp({ create: { width: 1080, height: 1920, channels: 3, background: '#141210' } }).png().toBuffer();
    const organic = await checkRendered(comp('organic'), measure, png);
    expect(organic.issues.filter((i) => i.code.startsWith('safe_area'))).toEqual([]);
    const paid = await checkRendered(comp('paid'), measure, png);
    expect(paid.issues.some((i) => i.code === 'safe_area_ink' && i.severity === 'error')).toBe(true);
    const unset = await checkRendered(comp(), measure, png);
    expect(unset.issues.some((i) => i.code === 'safe_area_ink')).toBe(true);
  });
});

describe('faint lines on a bright sky', () => {
  const text = (id: string, role: string, y: number, color: string) => ({
    id, kind: 'text', role, text: 'x', font: 'Tajawal', weight: 500, size: 25, lineHeight: 1.4, color, x: 80, y, w: 920, h: 40,
  });
  const comp = parseComposition({
    schema: 1, format: '4x5', width: 1080, height: 1350, background: 'shade',
    elements: [
      { id: 'photo', kind: 'image', src: { fileId: 'f1', provenance: 'cgi' }, fit: 'cover', focusX: 50, focusY: 50, zoom: 1, x: 0, y: 0, w: 1080, h: 1350 },
      { id: 'shade-top', kind: 'shade', angle: 180, strength: 1, stops: [{ color: 'shade', alpha: 0.45, at: 0 }, { color: 'shade', alpha: 0, at: 50 }], x: 0, y: 0, w: 1080, h: 1350 },
      text('headline', 'headline', 200, 'light'),
      text('price_label', 'price_label', 520, 'light'),
      text('price', 'price', 566, 'light'),
      text('cta', 'cta', 1200, 'dark'),
    ],
  });
  const low = [
    { id: 'price_label', ratio: 1.6, box: { x: 700, y: 524, w: 300, h: 34 } },
    { id: 'price', ratio: 2.1, box: { x: 760, y: 570, w: 240, h: 60 } },
  ];

  it('get one soft band behind lines that sit together, under the first of them', () => {
    const r = repairStep(comp, { issues: [], overflow: [], collisions: [], lowContrast: low, contrast: {} })!;
    const ids = r.comp.elements.map((e) => e.id);
    expect(ids.indexOf('scrim-price_label')).toBe(ids.indexOf('price_label') - 1);
    expect(ids.filter((id) => id.startsWith('scrim-'))).toHaveLength(1);
    const band = r.comp.elements.find((e) => e.id === 'scrim-price_label')!;
    expect(band.kind).toBe('shade');
    expect(band.y).toBeLessThan(524);
    expect(band.y + band.h).toBeGreaterThan(630);
    expect(band.w).toBe(1080);
    expect(r.did.join(' ')).toContain('band scrim-price_label behind price_label, price');
    // The next round darkens the band like any other shade, and never adds a second one.
    const again = repairStep(r.comp, { issues: [], overflow: [], collisions: [], lowContrast: low, contrast: {} })!;
    expect(again.comp.elements.filter((e) => e.id.startsWith('scrim-'))).toHaveLength(1);
    expect((again.comp.elements.find((e) => e.id === 'scrim-price_label') as { strength: number }).strength).toBeCloseTo(1.2, 5);
  });

  it('use a light band under dark words and keep far-apart lines apart', () => {
    const bands = scrimBands(comp.elements, [...low, { id: 'cta', ratio: 2, box: { x: 80, y: 1204, w: 300, h: 34 } }], 1080);
    expect(bands.map((b) => b.id)).toEqual(['scrim-price_label', 'scrim-cta']);
    expect(bands[0].el.stops[1].color).toBe('shade');
    expect(bands[1].el.stops[1].color).toBe('light');
  });
});

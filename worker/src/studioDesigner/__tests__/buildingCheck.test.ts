import { describe, expect, it } from 'vitest';
import { cardKeepsWordsOff, placeSpot, shadeAlpha, spotOf, wordsOnBuilding, type PlacedBuilding } from '../buildingCheck.js';
import { parseComposition, type ImageElement, type MeasureResult, type ShadeElement } from '../core/index.js';

const picture = (over: Partial<ImageElement> = {}): ImageElement => ({
  id: 'photo', kind: 'image', src: { fileId: 'f1', provenance: 'ai_edit' }, fit: 'cover', focusX: 50, focusY: 50, zoom: 1,
  x: 0, y: 0, w: 1080, h: 1920, ...over,
});

describe('placing the building on the design', () => {
  it('maps a picture of the same shape one to one', () => {
    const r = placeSpot(picture(), { w: 1080, h: 1920 }, { top: 0.44, base: 0.75, left: 0.2, right: 0.8 })!;
    expect(r.y).toBeCloseTo(0.44 * 1920, 0);
    expect(r.y + r.h).toBeCloseTo(0.75 * 1920, 0);
    expect(r.x).toBeCloseTo(216, 0);
    expect(r.x + r.w).toBeCloseTo(864, 0);
  });

  it('follows a cover crop and its focus', () => {
    // A square picture in a tall box: scaled to 1920 px, 840 px cut off the sides, the focus at the left keeps the left edge.
    const left = placeSpot(picture({ focusX: 0 }), { w: 1000, h: 1000 }, { top: 0.5, base: 1, left: 0.1, right: 0.3 })!;
    expect(left.x).toBeCloseTo(192, 0);
    expect(left.x + left.w).toBeCloseTo(576, 0);
    const centre = placeSpot(picture(), { w: 1000, h: 1000 }, { top: 0.5, base: 1, left: 0.05, right: 0.2 });
    // Centred, 420 px is cut from each side and this part of the picture is out of the frame.
    expect(centre).toBeNull();
  });

  it('follows the zoom around the focal point and stays inside the picture', () => {
    const r = placeSpot(picture({ zoom: 2, focusY: 100 }), { w: 1080, h: 1920 }, { top: 0.6, base: 0.9, left: 0.4, right: 0.6 })!;
    // Zoomed from the bottom centre: 1920 - (1920 - 1152) * 2 = 384 for the top, 1920 - 192 * 2 = 1536 for the base.
    expect(r.y).toBeCloseTo(384, 0);
    expect(r.y + r.h).toBeCloseTo(1536, 0);
    expect(r.x).toBeCloseTo(540 - 108 * 2, 0);
    const clipped = placeSpot(picture({ zoom: 2, focusY: 100 }), { w: 1080, h: 1920 }, { top: 0.2, base: 0.9, left: 0, right: 1 })!;
    expect([clipped.x, clipped.y, clipped.w]).toEqual([0, 0, 1080]);
  });

  it('places a letterboxed picture inside its box', () => {
    const r = placeSpot(picture({ fit: 'contain' }), { w: 1000, h: 1000 }, { top: 0, base: 1, left: 0, right: 1 })!;
    expect(r).toEqual({ x: 0, y: 420, w: 1080, h: 1080 });
  });

  it('holds to it only the cards that say where the building goes', () => {
    expect(cardKeepsWordsOff({ building_zone: { '9x16': [0.43, 0.75] } })).toBe(true);
    expect(cardKeepsWordsOff({ plate_prompt: 'x' })).toBe(false);
    expect(cardKeepsWordsOff({ building_zone: { '9x16': [0.75, 0.43] } })).toBe(false);
    expect(cardKeepsWordsOff(undefined)).toBe(false);
  });

  it('uses only a sensible reading', () => {
    expect(spotOf({ found: true, top: 0.4, base: 0.75, left: 0.2, right: 0.8 })).toEqual({ top: 0.4, base: 0.75, left: 0.2, right: 0.8 });
    expect(spotOf({ found: true, top: 0.4, base: 0.75, left: 0.2, right: 0.8, sky_above: false, cut_top: true }))
      .toEqual({ top: 0.4, base: 0.75, left: 0.2, right: 0.8, skyAbove: false, cutTop: true });
    expect(spotOf({ found: false, top: 0, base: 1, left: 0, right: 1 })).toBeNull();
    expect(spotOf({ found: true, top: 0.8, base: 0.4, left: 0.2, right: 0.8 })).toBeNull();
    expect(spotOf({ found: true, top: 0.4, base: 0.75, left: Number.NaN, right: 0.8 })).toBeNull();
    expect(spotOf({ found: true, top: -0.1, base: 0.75, left: 0.2, right: 0.8 })).toBeNull();
  });
});

describe('words on the building', () => {
  const text = (id: string, role: string, y: number, h: number) => ({
    id, kind: 'text', role, text: 'كلام', font: 'Tajawal', weight: 700, size: 60, lineHeight: 1.2, color: 'light',
    align: 'center', valign: 'top', dir: 'rtl', x: 90, y, w: 900, h,
  });
  const comp = (extra: unknown[] = []) => parseComposition({
    schema: 1, format: '9x16', width: 1080, height: 1920, background: 'shade', purpose: 'organic',
    elements: [
      { ...picture() },
      ...extra,
      text('headline', 'headline', 190, 400),
      text('contact', 'cta', 1738, 58),
      { id: 'logo', kind: 'logo', variant: 'logo', aspect: 238 / 80, x: 70, y: 1730, w: 238, h: 80 },
    ],
  });
  const measure = (headlineBottom: number): MeasureResult => ({
    fonts: true, images: true,
    elements: [
      { id: 'headline', kind: 'text', role: 'headline', x: 90, y: 190, w: 900, h: 400, overflow: false, textBox: { x: 140, y: 200, w: 800, h: headlineBottom - 200 }, lines: 3 },
      { id: 'contact', kind: 'text', role: 'cta', x: 90, y: 1738, w: 900, h: 58, overflow: false, textBox: { x: 640, y: 1745, w: 350, h: 40 }, lines: 1 },
      { id: 'logo', kind: 'logo', role: null, x: 70, y: 1730, w: 238, h: 80, overflow: false, textBox: null, lines: null },
    ],
  });
  // A tower from 25% of the height down to the bottom edge, across the middle of the picture.
  const tower: PlacedBuilding[] = [{ elementId: 'photo', rect: { x: 200, y: 480, w: 680, h: 1440 } }];

  it('fails an AI design whose headline runs into the tower', () => {
    const r = wordsOnBuilding(comp(), measure(690), tower, true);
    expect(r.issues.find((i) => i.elementId === 'headline')).toMatchObject({ code: 'text_on_building', severity: 'error' });
    expect(r.ids).toContain('headline');
  });

  it('only warns for the footer, and for a person’s own layout', () => {
    const r = wordsOnBuilding(comp(), measure(690), tower, true);
    expect(r.issues.find((i) => i.elementId === 'contact')).toMatchObject({ severity: 'warning' });
    expect(r.issues.find((i) => i.elementId === 'logo')).toMatchObject({ code: 'logo_on_building', severity: 'warning' });
    const person = wordsOnBuilding(comp(), measure(690), tower, false);
    expect(person.issues.every((i) => i.severity === 'warning')).toBe(true);
  });

  it('allows a touch within the measuring error, and words above the roof', () => {
    const slim: PlacedBuilding[] = [{ elementId: 'photo', rect: { x: 300, y: 480, w: 480, h: 1270 } }];
    // The footer only grazes a tower that ends above it.
    expect(wordsOnBuilding(comp(), measure(690), slim, true).ids).toEqual(['headline']);
    // 30 px into the roof is under 2.5% of 1920.
    expect(wordsOnBuilding(comp(), measure(510), tower, true).ids).not.toContain('headline');
    expect(wordsOnBuilding(comp(), measure(470), tower, true).ids).not.toContain('headline');
  });

  it('counts a fade where it hides the building', () => {
    const fade = (alpha: number) => ({ id: 'fade', kind: 'shade', angle: 180, strength: 1, x: 0, y: 0, w: 1080, h: 1920,
      stops: [{ color: 'dark', alpha, at: 0 }, { color: 'dark', alpha, at: 40 }, { color: 'dark', alpha: 0, at: 60 }] });
    // Dark enough over the words: they sit on the fade.
    expect(wordsOnBuilding(comp([fade(0.9)]), measure(690), tower, true).ids).not.toContain('headline');
    // Too light: the tower shows through.
    expect(wordsOnBuilding(comp([fade(0.5)]), measure(690), tower, true).ids).toContain('headline');
    // A headline that runs below where the fade ends is on the building again.
    expect(wordsOnBuilding(comp([fade(0.9)]), measure(1100), tower, true).ids).toContain('headline');
  });

  it('ignores words on an opaque panel and a building that is not there', () => {
    const panel = { id: 'band', kind: 'shape', shape: 'rect', fill: 'dark', fillOpacity: 1, x: 0, y: 150, w: 1080, h: 600 };
    expect(wordsOnBuilding(comp([panel]), measure(690), tower, true).ids).not.toContain('headline');
    const seeThrough = { ...panel, fillOpacity: 0.5 };
    expect(wordsOnBuilding(comp([seeThrough]), measure(690), tower, true).ids).toContain('headline');
    expect(wordsOnBuilding(comp(), measure(690), [], true).issues).toEqual([]);
  });
});

describe('reading a fade', () => {
  const shade = (over: Partial<ShadeElement> = {}): ShadeElement => ({
    id: 's', kind: 'shade', angle: 180, strength: 1, x: 0, y: 0, w: 1080, h: 1000,
    stops: [{ color: 'dark', alpha: 0.8, at: 0 }, { color: 'dark', alpha: 0, at: 100 }], ...over,
  });
  it('follows the gradient from top to bottom, and its strength', () => {
    expect(shadeAlpha(shade(), 540, 0)).toBeCloseTo(0.8, 2);
    expect(shadeAlpha(shade(), 540, 500)).toBeCloseTo(0.4, 2);
    expect(shadeAlpha(shade(), 540, 1000)).toBeCloseTo(0, 2);
    expect(shadeAlpha(shade({ strength: 1.5 }), 540, 0)).toBe(1);
  });
  it('follows the angle', () => {
    // 0 degrees runs bottom to top: the first stop is at the bottom.
    expect(shadeAlpha(shade({ angle: 0 }), 540, 1000)).toBeCloseTo(0.8, 2);
    // 90 degrees runs left to right.
    expect(shadeAlpha(shade({ angle: 90 }), 0, 500)).toBeCloseTo(0.8, 2);
    expect(shadeAlpha(shade({ angle: 90 }), 1080, 500)).toBeCloseTo(0, 2);
  });
});

describe('details on their own card', () => {
  it('count as covering the building', () => {
    const comp = parseComposition({
      schema: 1, format: '4x5', width: 1080, height: 1350, background: 'shade', purpose: 'organic',
      elements: [
        { ...picture({ h: 1350 }) },
        { id: 'details', kind: 'facts', style: 'card', items: [{ kind: 'area', icon: 'area', value: '86 - 389', label: 'x' }, { kind: 'bedrooms', value: '2 - 5' }],
          font: 'Tajawal', weight: 700, size: 27, labelSize: 21, iconSize: 40, color: 'dark', fill: 'light', fillOpacity: 0.9, align: 'center', dir: 'rtl',
          x: 90, y: 560, w: 900, h: 160 },
      ],
    });
    const measure = { fonts: true, images: true, elements: [
      { id: 'details', kind: 'facts', role: null, x: 90, y: 560, w: 900, h: 160, overflow: false, textBox: { x: 200, y: 570, w: 680, h: 140 }, lines: 1 },
    ] } as unknown as MeasureResult;
    const building: PlacedBuilding[] = [{ elementId: 'photo', rect: { x: 100, y: 594, w: 880, h: 500 } }];
    const r = wordsOnBuilding(comp, measure, building, true);
    expect(r.ids).toEqual(['details']);
    expect(r.issues[0]).toMatchObject({ code: 'text_on_building', severity: 'error' });
  });
});

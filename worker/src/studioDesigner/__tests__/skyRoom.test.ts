import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  expandGeometry, featherMask, keptPiece, moved, movedSpot, putBack, skyNeed, skyPlan, SkyFixer, SKY_GAP, type SkyPlan,
} from '../skyRoom.js';
import { ImageCache } from '../render.js';
import type { Composition, ImageElement, Issue, MeasureResult } from '../core/index.js';

const picture = (over: Partial<ImageElement> = {}): ImageElement => ({
  id: 'photo', kind: 'image', src: { fileId: 'f1', provenance: 'ai_edit' }, fit: 'cover', focusX: 50, focusY: 50, zoom: 1,
  x: 0, y: 0, w: 1080, h: 1350, ...over,
});
const solid = (w: number, h: number, rgb: [number, number, number]) =>
  sharp({ create: { width: w, height: h, channels: 3, background: { r: rgb[0], g: rgb[1], b: rgb[2] } } }).jpeg({ quality: 95 }).toBuffer();

describe('how much sky a design needs', () => {
  it('moves the picture down onto spare ground when that is enough', () => {
    // Building top at 44%, base at 78%, words end at 56%: the base may go to 90%, so a 12% move is all it takes.
    expect(skyPlan({ top: 0.44, base: 0.78, wordsEnd: 0.56 })).toEqual({ shift: 0.12, scale: 1 });
  });

  it('shrinks from the bottom edge for what the ground cannot give', () => {
    const plan = skyPlan({ top: 0.44, base: 0.82, wordsEnd: 0.56 })!;
    expect(plan.shift).toBeCloseTo(0.068, 3);
    expect(plan.scale).toBeCloseTo(0.895, 3);
    // The building's top lands where the words end and its base exactly on the 90% line.
    expect(moved(plan, 0.5, 0.44)[1]).toBeCloseTo(0.56, 2);
    expect(moved(plan, 0.5, 0.82)[1]).toBeCloseTo(0.9, 2);
    expect(moved({ shift: 0, scale: plan.scale }, 0.5, 1)[1]).toBeCloseTo(1, 6);
  });

  it('keeps the card zone for the base', () => {
    expect(skyPlan({ top: 0.4, base: 0.7, wordsEnd: 0.46 }, 0.75)).toEqual({ shift: 0.041, scale: 0.967 });
  });

  it('never moves the building under a price at the bottom', () => {
    const plan = skyPlan({ top: 0.44, base: 0.7, wordsEnd: 0.56, floor: 0.8 })!;
    expect(moved(plan, 0.5, 0.7)[1]).toBeLessThanOrEqual(0.801);
    expect(moved(plan, 0.5, 0.44)[1]).toBeCloseTo(0.56, 2);
    expect(skyPlan({ top: 0.44, base: 0.7, wordsEnd: 0.56, floor: 0.55 })).toBeNull();
  });

  it('only shrinks from the bottom edge when the building already runs under the footer', () => {
    expect(skyPlan({ top: 0.44, base: 0.95, wordsEnd: 0.56 })).toEqual({ shift: 0, scale: 0.786 });
  });

  it('leaves to a person what would shrink the building too far, and does nothing when the words are clear', () => {
    // A tower that starts at 25% under words ending at 56% would keep 59% of its size.
    expect(skyPlan({ top: 0.25, base: 0.95, wordsEnd: 0.56 })).toBeNull();
    expect(skyPlan({ top: 0.5, base: 0.85, wordsEnd: 0.45 })).toBeNull();
    expect(skyPlan({ top: 0.5, base: 0.85, wordsEnd: 0.82 })).toBeNull();
    expect(skyPlan({ top: Number.NaN, base: 0.85, wordsEnd: 0.6 })).toBeNull();
  });
});

describe('what the check found', () => {
  const comp = { format: '4x5', width: 1080, height: 1350, elements: [
    picture(),
    { id: 'headline', kind: 'text', role: 'headline' },
    { id: 'details', kind: 'facts' },
    { id: 'price', kind: 'text', role: 'price' },
    { id: 'cta', kind: 'text', role: 'cta' },
  ] } as unknown as Composition;
  const measure = { elements: [
    { id: 'headline', textBox: { x: 100, y: 100, w: 880, h: 200 } },
    { id: 'details', textBox: { x: 150, y: 560, w: 780, h: 120 } },
    { id: 'price', textBox: { x: 300, y: 1000, w: 480, h: 90 } },
    { id: 'cta', textBox: { x: 600, y: 600, w: 300, h: 40 } },
  ] } as unknown as MeasureResult;
  const placed = [{ elementId: 'photo', rect: { x: 0, y: 594, w: 1080, h: 513 } }];
  const err = (id: string, severity: Issue['severity'] = 'error'): Issue => ({ code: 'text_on_building', severity, elementId: id, message_ar: '', message_en: '' });

  it('takes the lowest main words on the building', () => {
    const need = skyNeed(comp, measure, placed, [err('details'), err('headline')])!;
    expect(need.elementId).toBe('photo');
    expect(need.top).toBeCloseTo(0.44, 2);
    expect(need.wordsEnd).toBeCloseTo(680 / 1350 + SKY_GAP, 3);
    expect(need.ids).toEqual(['details', 'headline']);
    // The price under the building is clear of it today, so the building must stay above it.
    expect(need.floor).toBeCloseTo(1000 / 1350 - SKY_GAP, 3);
    const told = skyNeed(comp, measure, [{ ...placed[0], skyAbove: true, cutTop: false }], [err('details')])!;
    expect([told.skyAbove, told.cutTop]).toEqual([true, false]);
  });

  it('counts main words on any card, but never the footer, words under the building or other checks', () => {
    // An older card only warns, and its design is fixed all the same.
    expect(skyNeed(comp, measure, placed, [err('details', 'warning')])!.ids).toEqual(['details']);
    expect(skyNeed(comp, measure, placed, [err('cta', 'warning')])).toBeNull();
    // A price at the bottom sits under the building's middle: more sky would only make it worse.
    expect(skyNeed(comp, measure, placed, [err('price')])).toBeNull();
    expect(skyNeed(comp, measure, placed, [err('price'), err('details')])!.ids).toEqual(['details']);
    expect(skyNeed(comp, measure, placed, [{ ...err('details'), code: 'low_contrast' }])).toBeNull();
  });
});

describe('the new picture', () => {
  it('keeps the shown part at its own resolution, lower and smaller', () => {
    const plan: SkyPlan = { shift: 0, scale: 0.8 };
    const geo = expandGeometry(picture(), { w: 1080, h: 1350 }, plan)!;
    expect(geo.canvas).toEqual({ w: 1350, h: 1688 });
    expect(geo.drawn.w).toBeCloseTo(1080, 0);
    expect(geo.drawn.x).toBeCloseTo(135, 0);
    expect(geo.drawn.y + geo.drawn.h).toBeCloseTo(1688, 0);
    expect(geo.keep).toEqual({ x: 135, y: 338, w: 1080, h: 1350 });
  });

  it('cuts what moves below the bottom edge', () => {
    const geo = expandGeometry(picture(), { w: 1080, h: 1350 }, { shift: 0.1, scale: 1 })!;
    expect(geo.canvas).toEqual({ w: 1080, h: 1350 });
    expect(geo.keep).toEqual({ x: 0, y: 135, w: 1080, h: 1215 });
  });

  it('brings back the part of the picture the crop had hidden', () => {
    // A 3:4 plate in a 4:5 design loses 90 px top and bottom; shrinking to 80% opens room above it.
    const geo = expandGeometry(picture(), { w: 1800, h: 2400 }, { shift: 0, scale: 0.8 })!;
    expect(geo.drawn.y).toBeLessThan(geo.canvas.h * 0.2);
    expect(geo.keep.y).toBe(geo.drawn.y);
    expect(geo.keep.y + geo.keep.h).toBe(geo.canvas.h);
  });

  it('cuts the kept part in whole pixels for every plan', async () => {
    // Fractional placements once cut a pixel more than the scaled picture had (sharp: bad extract area).
    const source = await solid(597, 800, [120, 90, 60]);
    for (const scale of [0.75, 0.83, 0.917]) {
      for (const shift of [0, 0.033]) {
        for (const el of [picture(), picture({ w: 1080, h: 1920 }), picture({ zoom: 1.13, focusY: 100 })]) {
          const geo = expandGeometry(el, { w: 597, h: 800 }, { shift, scale })!;
          const piece = await sharp(await keptPiece(source, geo)).metadata();
          expect([piece.width, piece.height]).toEqual([geo.keep.w, geo.keep.h]);
        }
      }
    }
  });

  it('puts the building where the plan says', () => {
    const plan = { shift: 0.08, scale: 0.917 };
    const spot = movedSpot(plan, picture(), { x: 108, y: 594, w: 864, h: 513 });
    expect(spot.top).toBeCloseTo(0.56, 2);
    expect(spot.left).toBeCloseTo(0.5 - 0.4 * 0.917, 3);
  });

  it('fades the kept picture in only where it meets painted sky', () => {
    const m = featherMask({ x: 10, y: 20, w: 40, h: 30 }, { w: 60, h: 50 });
    expect(m[0]).toBeLessThan(40);
    expect(m[29 * 40 + 20]).toBe(255);
    expect(m[15 * 40 + 20]).toBe(255);
  });

  it('puts the original pixels back over the painted canvas', async () => {
    const geo = { canvas: { w: 100, h: 120 }, drawn: { x: 20, y: 40, w: 60, h: 80 }, keep: { x: 20, y: 40, w: 60, h: 80 } };
    const { jpeg, drift } = await putBack(await solid(100, 120, [128, 128, 128]), await solid(60, 80, [200, 30, 30]), geo);
    const px = await sharp(jpeg).raw().toBuffer();
    const at = (x: number, y: number) => [px[(y * 100 + x) * 3], px[(y * 100 + x) * 3 + 1]];
    expect(at(50, 90)[0]).toBeGreaterThan(180);
    expect(at(50, 90)[1]).toBeLessThan(60);
    expect(at(50, 10)[0]).toBeLessThan(140);
    expect(drift).toBeGreaterThan(40);
  });
});

describe('fixing a design', () => {
  const comp = { format: '4x5', width: 1080, height: 1350, elements: [picture()] } as unknown as Composition;
  const need = { elementId: 'photo', top: 0.44, base: 0.82, wordsEnd: 0.56, floor: 1, ids: ['details'] };

  it('swaps in the new picture and records it', async () => {
    const cache = new ImageCache({} as SupabaseClient);
    cache.put('f1', await solid(1080, 1350, [90, 60, 40]));
    const spend = { usd: 0, unknown: 0 };
    const saved: string[] = [];
    const fixer = new SkyFixer(spend, 1, cache, {}, {
      expand: async (_piece, geo) => solid(geo.canvas.w, geo.canvas.h, [240, 200, 160]),
      save: async (_jpeg, _size, parent) => { saved.push(parent); return 'sky1'; },
    });
    const r = await fixer.give(comp, need, { x: 0, y: 594, w: 1080, h: 513 });
    if ('reason' in r) throw new Error(r.reason);
    const el = r.comp.elements[0] as ImageElement;
    expect([el.src.fileId, el.focusX, el.focusY, el.zoom]).toEqual(['sky1', 50, 50, 1]);
    expect(r.spot.top).toBeCloseTo(0.56, 2);
    expect(saved).toEqual(['f1']);
    expect(fixer.made).toEqual([expect.objectContaining({ file_id: 'sky1', parent_file_id: 'f1', model: 'fal-ai/bria/expand', format: '4x5' })]);
    expect(cache.bytes('sky1')).not.toBeNull();
    expect(spend.usd).toBeCloseTo(0.04, 6);
  });

  it('says why when it cannot', async () => {
    const cache = new ImageCache({} as SupabaseClient);
    cache.put('f1', await solid(1080, 1350, [90, 60, 40]));
    const fail = async () => { throw new Error('not called'); };
    const fixer = new SkyFixer({ usd: 0, unknown: 0 }, 0.01, cache, {}, { expand: fail, save: fail });
    expect(await fixer.give(comp, need, { x: 0, y: 594, w: 1080, h: 513 })).toEqual({ reason: 'the design reached its cost cap' });
    expect(await fixer.give(comp, { ...need, top: 0.25 }, { x: 0, y: 338, w: 1080, h: 900 })).toEqual({ reason: expect.stringContaining('shrink') });
  });

  it('never invents what the picture does not show above the building', async () => {
    const cache = new ImageCache({} as SupabaseClient);
    cache.put('f1', await solid(1080, 1350, [90, 60, 40]));
    const fail = async () => { throw new Error('not called'); };
    const fixer = new SkyFixer({ usd: 0, unknown: 0 }, 1, cache, {}, { expand: fail, save: fail });
    expect(await fixer.give(comp, { ...need, cutTop: true }, { x: 0, y: 594, w: 1080, h: 513 })).toEqual({ reason: expect.stringContaining('missing top') });
    expect(await fixer.give(comp, { ...need, skyAbove: false }, { x: 0, y: 594, w: 1080, h: 513 })).toEqual({ reason: expect.stringContaining('no open sky') });
  });
});

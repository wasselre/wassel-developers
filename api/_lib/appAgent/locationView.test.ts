import { describe, expect, it } from 'vitest';
import { checkReply } from '../salesAgent/guard.js';
import { facingKey, fittingUnits } from './catalog.js';
import { registryTool } from './registry.js';
import type { AgentContext } from '../../../src/lib/whatsappAgent/types.js';

const LINK = 'https://www.google.com/maps?q=24.7136,46.6753';
const ctx = {
  projects: [
    { id: 'p1', name: 'تلال السعادة', city: 'الرياض', district: 'حي الملقا', readiness: null, handover: null, knowledge: {}, revision: '1', location_link: LINK },
    { id: 'p2', name: 'مرسى', city: 'الدمام', district: null, readiness: null, handover: null, knowledge: {}, revision: '1', location_link: null },
  ],
  units: [
    { id: 'u1', project_id: 'p1', code: 'A1', type: 'شقة', bedrooms: 3, area: 120, price: 900000, floor: '2', view: 'إطلالة على الحديقة', facing: 'شمالي شرقي', components: [], component_counts: [], revision: '1' },
    { id: 'u2', project_id: 'p1', code: 'A2', type: 'شقة', bedrooms: 3, area: 120, price: 950000, floor: '3', view: 'شارع', facing: 'جنوبي', components: [], component_counts: [], revision: '1' },
    { id: 'u3', project_id: 'p1', code: 'A3', type: 'شقة', bedrooms: 3, area: 120, price: 990000, floor: '4', view: null, facing: null, components: [], component_counts: [], revision: '1' },
  ],
  profiles: [],
} as unknown as AgentContext;

describe('project location', () => {
  it('returns the saved map link, or says there is none', () => {
    const tool = registryTool('project_location')!;
    expect(tool.run(ctx, { project_id: 'p1' })).toMatchObject({ location_link: LINK, name: 'تلال السعادة' });
    expect(tool.run(ctx, { project_id: 'p2' })).toMatchObject({ location_link: null });
  });

  it('lets a reply carry only the exact link the tools returned', () => {
    const reply = `هذا موقع مشروع تلال السعادة:\n${LINK}`;
    expect(checkReply(reply, { lang: 'ar', grounded: new Set(), allowedLinks: [LINK] }).ok).toBe(true);
    expect(checkReply(`${reply}.`, { lang: 'ar', grounded: new Set(), allowedLinks: [LINK] }).ok).toBe(true);
    expect(checkReply('هذا الموقع:\nhttps://evil.example/x', { lang: 'ar', grounded: new Set(), allowedLinks: [LINK] }).problems.join()).toMatch(/only the exact link/);
    expect(checkReply(reply, { lang: 'ar', grounded: new Set() }).problems.join()).toMatch(/no links/);
  });
});

describe('view and facing', () => {
  it('reads directions in Arabic and English', () => {
    expect([...facingKey('شمالي شرقي')].sort()).toEqual(['e', 'n']);
    expect([...facingKey('north-east')].sort()).toEqual(['e', 'n']);
    expect([...facingKey('NE')].sort()).toEqual(['e', 'n']);
    expect([...facingKey('جنوبية')]).toEqual(['s']);
    expect(facingKey(null).size).toBe(0);
  });

  it('keeps only units with the asked view and every asked direction', () => {
    expect(fittingUnits(ctx, { facing: 'north' }).matched.map((u) => u.id)).toEqual(['u1']);
    expect(fittingUnits(ctx, { facing: 'north east' }).matched.map((u) => u.id)).toEqual(['u1']);
    expect(fittingUnits(ctx, { facing: 'west' }).matched).toEqual([]);
    expect(fittingUnits(ctx, { view: 'الحديقه' }).matched.map((u) => u.id)).toEqual(['u1']);
  });
});

describe('Stage 3 real-data fixes (9 Dec)', () => {
  it('matches readiness in Arabic or English', async () => {
    const { readinessKey } = await import('./catalog.js');
    expect(readinessKey('ready')).toBe(readinessKey('جاهز'));
    expect(readinessKey('جاهزة')).toBe('ready');
    expect(readinessKey('تحت الإنشاء')).toBe(readinessKey('under construction'));
    expect(readinessKey('على الخارطة')).toBe(readinessKey('off plan'));
    expect(readinessKey('ready')).not.toBe(readinessKey('تحت الإنشاء'));
  });
  it('gives project facts with the ranges of all offered units and the cheapest first', async () => {
    const { projectFacts } = await import('./tools.js');
    const units = Array.from({ length: 40 }, (_, i) => ({ id: `u${i}`, project_id: 'p1', code: `C${i}`, type: 'شقة', bedrooms: 2 + (i % 3), area: 100 + i, price: 2_000_000 - i * 10_000, floor: '1', components: [], component_counts: [], revision: '1' }));
    const ctx = { projects: [{ id: 'p1', name: 'Synthetic', city: null, district: null, readiness: 'جاهز', handover: null, knowledge: {}, revision: '1' }], units, profiles: [] } as never;
    const facts = projectFacts(ctx, (ctx as { projects: never[] }).projects[0]!) as { available_units: number; ranges: { price: { min: number; max: number } }; units: Array<{ price: number }> };
    expect(facts.available_units).toBe(40);
    expect(facts.ranges.price).toEqual({ min: 1_610_000, max: 2_000_000 });
    expect(facts.units).toHaveLength(30);
    expect(facts.units[0]!.price).toBe(1_610_000);
  });
});

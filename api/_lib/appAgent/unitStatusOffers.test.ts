import { describe, expect, it } from 'vitest';
import { TurnTools } from './tools.js';
import { registryTool } from './registry.js';
import type { AgentContext } from '../../../src/lib/whatsappAgent/types.js';

// Board step 4-6: a reserved or sold unit asked for by its code, and the customer's own approved offers.
const unit = (id: string, area: number, price: number, bedrooms = 3, type = 'شقة') => ({ id, project_id: 'p1', code: id.toUpperCase(), type, bedrooms, area, price, floor: '2', components: [], component_counts: [], revision: 'r-' + id });
const ctx = (extra: Partial<AgentContext> = {}) => ({
  now: '2026-12-09T12:00:00Z', messages: [{ id: 'm1', role: 'customer', text: 'هل فيه خصم؟', at: '2026-12-09T12:00:00Z' }], profiles: [], calls: [], sent_projects: [], pending_questions: [], colleague_answers: [], commitments: [], asked: [],
  projects: [{ id: 'p1', name: 'تلال', city: 'الرياض', district: null, readiness: null, handover: null, knowledge: {}, revision: 'p-rev' }, { id: 'p2', name: 'بلا', city: null, district: null, readiness: null, handover: null, knowledge: {}, revision: 'p2' }],
  units: [unit('u1', 200, 1_200_000), unit('u2', 150, 950_000), unit('u3', 140, 900_000), unit('u4', 300, 2_000_000, 5, 'فيلا')],
  unavailable_units: [
    { project_id: 'p1', code: 'U-0049682', status: 'reserved', type: 'شقة', bedrooms: 3, area: 148 },
    { project_id: 'p1', code: 'U-2131', status: 'sold', type: 'دوبلكس', bedrooms: 4, area: 220 },
    { project_id: 'p9', code: 'U-777', status: 'sold', type: 'شقة', bedrooms: 3, area: 100 },
  ],
  ...extra,
} as unknown as AgentContext);

describe('search by a unit code that is not offered', () => {
  it('says reserved, with similar available units closest in area, and lets send_units send them', async () => {
    const tools = new TurnTools(ctx());
    const out = await tools.execute('search', { project_id: 'p1', unit_code: 'U-49682' }) as Record<string, any>;
    expect(out.total_units).toBe(0);
    expect(out.unit_status).toMatchObject({ code: 'U-0049682', status: 'reserved', available: false });
    expect(out.unit_status.similar_available.map((u: { id: string }) => u.id)).toEqual(['u2', 'u3', 'u1']);
    expect(out.unit_status.next).toMatch(/never who has it/);
    expect(JSON.stringify(out.unit_status)).not.toMatch(/client|customer_id|reserved_by/);
    await expect(tools.execute('send_units', { project_id: 'p1', unit_ids: ['u2', 'u3'] })).resolves.toMatchObject({ status: 'staged', unit_ids: ['u2', 'u3'] });
  });

  it('says sold with no similar unit when no offered unit has the same type, and finds it without a project', async () => {
    const out = await new TurnTools(ctx()).execute('search', { unit_code: 'u-2131' }) as Record<string, any>;
    expect(out.unit_status).toMatchObject({ code: 'U-2131', status: 'sold', similar_available: [] });
    expect(out.unit_status.next).toMatch(/no similar unit/);
  });

  it('stays silent for an offered unit, an unknown code and a unit in a project the assistant does not know', async () => {
    const tools = new TurnTools(ctx());
    expect(await tools.execute('search', { project_id: 'p1', unit_code: 'U2' })).not.toHaveProperty('unit_status');
    expect(await tools.execute('search', { unit_code: 'U-5555' })).not.toHaveProperty('unit_status');
    expect(await tools.execute('search', { unit_code: 'U-777' })).not.toHaveProperty('unit_status');
  });

  it('points to the customer own offer when the unit is held for them', async () => {
    const offers = [{ project_id: 'p1', unit_id: 'x', unit_code: 'U-2131', amount: 1_500_000, list_price: 1_600_000, discount_percent: 6.25, valid_until: '2026-12-20', status: 'sent' }];
    const out = await new TurnTools(ctx({ offers } as Partial<AgentContext>)).execute('search', { unit_code: 'U-2131' }) as Record<string, any>;
    expect(out.unit_status).toMatchObject({ status: 'held_for_you', next: expect.stringMatching(/project_offers/) });
  });
});

describe('project_offers', () => {
  const offer = (over: Record<string, unknown> = {}) => ({ project_id: 'p1', unit_id: 'x', unit_code: 'U-9', amount: 850_000, list_price: 900_000, discount_percent: 5.56, valid_until: '2026-12-20', status: 'sent', ...over });
  const run = (offers: unknown[], input: Record<string, unknown> = { project_id: 'p1' }) => registryTool('project_offers')!.run(ctx({ offers } as Partial<AgentContext>), input) as Record<string, any>;

  it('returns the customer own approved offer with amount, discount and end date', () => {
    expect(run([offer()])).toEqual({ project_id: 'p1', scope: 'this_customer_only', offers: [{ project_id: 'p1', project: 'تلال', unit_code: 'U-9', amount: 850_000, list_price: 900_000, discount_percent: 5.56, valid_until: '2026-12-20' }], how_to_use: expect.stringMatching(/Never offer a lower amount/) });
    expect(run([offer()], {}).offers).toHaveLength(1);
  });

  it('says unknown when there is none, it expired, it is for another project or has no amount', () => {
    for (const offers of [[], [offer({ valid_until: '2026-12-08' })], [offer({ project_id: 'p2' })], [offer({ amount: null })], [offer({ project_id: 'p9' })]])
      expect(run(offers)).toMatchObject({ offers: [], status: 'unknown', next: expect.stringMatching(/do not invent/) });
  });

  it('is still valid on its last day, and refuses a project the assistant does not know', async () => {
    expect(run([offer({ valid_until: '2026-12-09' })]).offers).toHaveLength(1);
    await expect(new TurnTools(ctx()).execute('project_offers', { project_id: 'nope' })).rejects.toThrow(/approved project id/);
  });
});

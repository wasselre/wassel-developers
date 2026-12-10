import { describe, expect, it } from 'vitest';
import { MEMORY_WINDOW, messagesToFold, parseMemory, projectCard, readMemory } from './memory.js';
import type { AgentContext } from '../../../src/lib/whatsappAgent/types.js';

const msg = (i: number) => ({ id: `m${i}`, role: i % 2 ? 'agent' : 'customer', text: `message ${i}`, at: new Date(Date.UTC(2026, 11, 9, 10, i)).toISOString() }) as AgentContext['messages'][number];

describe('chat memory', () => {
  it('folds only messages older than the window and newer than the summary', () => {
    const messages = Array.from({ length: 14 }, (_, i) => msg(i));
    expect(messagesToFold(messages, null).map((m) => m.id)).toEqual(['m0', 'm1', 'm2', 'm3', 'm4', 'm5']);
    const memory = { summary: 's', facts: {}, covered_until: messages[3].at! };
    expect(messagesToFold(messages, memory).map((m) => m.id)).toEqual(['m4', 'm5']);
    expect(messagesToFold(messages.slice(0, MEMORY_WINDOW), null)).toEqual([]);
  });

  it('reads a model answer into a memory, and refuses an empty one', () => {
    const fold = [msg(0), msg(1)];
    const m = parseMemory('here: {"summary":"Wants a villa","facts":{"budget":"3 مليون"}}', fold);
    expect(m).toEqual({ summary: 'Wants a villa', facts: { budget: '3 مليون' }, covered_until: fold[1].at });
    expect(parseMemory('{"summary":""}', fold)).toBeNull();
    expect(parseMemory('not json', fold)).toBeNull();
    expect(readMemory({ summary: '  ' })).toBeNull();
  });

  it('builds a project card with from-prices per type and the features it has', () => {
    const ctx = {
      projects: [{ id: 'p1', name: 'P', city: 'الرياض', district: null, readiness: null, handover: null, knowledge: {}, revision: '1', payment_plans: [{ plan: 'x', down: 10 }], buildings: [], approved_message: null }],
      units: [
        { id: 'u1', project_id: 'p1', code: 'A', type: 'شقة', bedrooms: 2, area: 100, price: 800000, floor: '1', components: [], component_counts: [], revision: '1' },
        { id: 'u2', project_id: 'p1', code: 'B', type: 'شقة', bedrooms: 2, area: 110, price: 750000, floor: '2', components: [], component_counts: [], revision: '1' },
        { id: 'u3', project_id: 'p1', code: 'C', type: 'شقة', bedrooms: 3, area: 140, price: null, floor: '3', components: [], component_counts: [], revision: '1' },
      ],
      profiles: [],
    } as unknown as AgentContext;
    const card = projectCard(ctx, ctx.projects[0]);
    expect(card.available_units).toBe(3);
    expect(card.by_type).toEqual([
      { type: 'شقة', bedrooms: 2, count: 2, from_price: 750000, to_price: 800000 },
      { type: 'شقة', bedrooms: 3, count: 1, from_price: null, to_price: null },
    ]);
    expect(card.has).toEqual({ payment_plans: true, buildings: false, material: false });
  });
});

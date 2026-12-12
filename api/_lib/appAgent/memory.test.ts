import { describe, expect, it } from 'vitest';
import { FOLD_CHARS, historyFor, MEMORY_SYSTEM, MemoryFailure, memoryInput, messagesToFold, nextPiece, parseMemory, projectCard, readMemory } from './memory.js';
import type { AgentContext } from '../../../src/lib/whatsappAgent/types.js';

const msg = (i: number) => ({ id: `m${i}`, role: i % 2 ? 'agent' : 'customer', text: `message ${i}`, at: new Date(Date.UTC(2026, 11, 9, 10, i)).toISOString() }) as AgentContext['messages'][number];

describe('chat memory', () => {
  const all = (n: number) => Array.from({ length: n }, (_, i) => msg(i));
  const folded = (messages: ReturnType<typeof all>, before: Parameters<typeof parseMemory>[2] = null, raw = '{"summary":"s","facts":{}}') => parseMemory(raw, messages, before).memory;
  /** As the database gives it back. */
  const stored = (m: unknown) => readMemory(JSON.parse(JSON.stringify(m)))!;

  it('folds up to the six newest, so the next turn (one reply and one message later) starts its eight where the summary ends', () => {
    expect(messagesToFold(all(8), null)).toEqual([]);
    expect(messagesToFold(all(9), null).map((m) => m.id)).toEqual(['m0', 'm1', 'm2']);
    const memory = stored(folded(all(9).slice(0, 3)));
    expect(historyFor(all(11), memory)).toEqual({ history: all(11).slice(3), cut: 0, gap: false });
    expect(messagesToFold(all(11), memory).map((m) => m.id)).toEqual(['m3', 'm4']);
  });

  it('reads the last eight and everything older the summary does not hold, newest first when there are too many, and counts what is cut', () => {
    const memory = stored(folded(all(4)));
    expect(historyFor(all(30), memory).history.map((m) => m.id)).toEqual(all(30).slice(4).map((m) => m.id));
    expect(historyFor(all(30), memory, 12)).toEqual({ history: all(30).slice(18), cut: 14, gap: false });
    expect(historyFor(all(40), memory).gap).toBe(false);
    expect(historyFor(all(60).slice(20), memory).gap).toBe(true);
    // Without a summary: as always.
    expect(historyFor(all(12), null)).toEqual({ history: all(12), cut: 0, gap: false });
  });

  it('counts a message as read only when its own id was folded: equal, missing and late timestamps', () => {
    const same = all(12).map((m) => ({ ...m, at: msg(0).at }));
    expect(historyFor(same, stored(folded(same.slice(0, 3)))).history.map((m) => m.id)).toEqual(same.slice(3).map((m) => m.id));
    const missing = all(12).map((m, i) => (i === 1 || i === 2 ? { ...m, at: undefined as unknown as string } : m));
    const memory = stored(folded([missing[0]!, missing[1]!]));
    expect(historyFor(missing, memory).history.map((m) => m.id)).toEqual(missing.slice(2).map((m) => m.id));
    const late = { ...msg(0), id: 'late', at: '2026-12-09T09:00:00.000Z' };
    expect(historyFor([late, ...all(12)], stored(folded(all(5)))).history[0]!.id).toBe('late');
  });

  it('loads a memory saved before the ids existed: its time counts, and that very second is read again', () => {
    const memory = readMemory({ summary: 'old', facts: { budget: '5' }, covered_until: msg(3).at });
    expect(messagesToFold(all(14), memory).map((m) => m.id)).toEqual(['m3', 'm4', 'm5', 'm6', 'm7']);
    expect(readMemory({ summary: 'old', facts: {} })).toMatchObject({ covered_until: null, covered_from: null });
  });

  it('keeps the marker small over a very long chat, and still knows what it read', () => {
    let memory = stored(folded(all(24)));
    for (let from = 24; from < 600; from += 24) memory = stored(folded(all(600).slice(from, from + 24), memory));
    expect(memory.covered_ids).toHaveLength(40);
    expect(memory.covered_until).toBe(msg(599).at);
    expect(historyFor(all(620).slice(-40), memory).history.map((m) => m.id)).toEqual(all(620).slice(600).map((m) => m.id));
  });

  it('folds a large backlog in pieces, by count and by length, at least one message at a time', () => {
    expect(nextPiece(all(60))).toHaveLength(24);
    expect(nextPiece(all(60), 5)).toHaveLength(5);
    const long = all(6).map((m) => ({ ...m, text: 'x'.repeat(FOLD_CHARS / 3) }));
    expect(nextPiece(long)).toHaveLength(3);
    expect(nextPiece(long.map((m) => ({ ...m, text: 'x'.repeat(FOLD_CHARS * 2) })))).toHaveLength(1);
    expect(JSON.parse(memoryInput(null, all(2))).messages_to_fold[1]).toEqual({ role: 'agent', at: msg(1).at, text: 'message 1' });
  });

  it('reads a model answer into a memory, and says why it refuses one', () => {
    const fold = [msg(0), msg(1)];
    const m = parseMemory('here: {"summary":"Wants a villa","facts":{"budget":"3 مليون"}}', fold);
    expect(m).toMatchObject({ trimmed: 0, memory: { summary: 'Wants a villa', facts: { budget: '3 مليون' }, covered_until: fold[1]!.at } });
    for (const [raw, reason] of [['{"summary":""}', 'empty_summary'], ['{"summary":"cut', 'bad_json'], ['not json', 'bad_json']] as const)
      expect(() => parseMemory(raw, fold)).toThrow(new MemoryFailure(reason));
    expect(readMemory({ summary: '  ' })).toBeNull();
  });

  it('holds the facts inside the limits: the oldest entries go first, and the budget, prices, visits and "do not" last', () => {
    const many = (name: string, n = 40) => Array.from({ length: n }, (_, i) => `${name} ${i} ${'"س😀\\'.repeat(60)}`);
    const facts = { budget: 'B'.repeat(900), wishes: many('wish'), projects_discussed: many('project'), prices_quoted: many('price'), visit_requests: many('visit'), open_questions: many('question'), promises: many('promise'), do_not: many('no'), invented: 'x' };
    const { memory, trimmed } = parseMemory(JSON.stringify({ summary: 'ا'.repeat(1499) + '😀😀', facts }), all(24), stored(folded(all(60))));
    const f = memory.facts as Record<string, string[]>;
    expect(trimmed).toBeGreaterThan(200);
    expect(JSON.stringify(memory).length).toBeLessThan(9_000);
    expect(JSON.stringify(memory)).not.toMatch(/\\ud[89a-f]/i); // no half emoji
    expect(memory.facts.budget).toHaveLength(160);
    expect(f.invented).toBeUndefined();
    expect([f.projects_discussed, f.open_questions, f.wishes, f.promises].map((l) => l!.length)).toEqual([0, 0, 0, 0]);
    expect(f.prices_quoted).toHaveLength(12);
    expect(f.prices_quoted!.at(-1)).toMatch(/^price 39 /);
    // Ordinary lists are kept whole.
    const normal = { budget: '1,150,000', wishes: ['a', 'b'], projects_discussed: ['p'], prices_quoted: ['U-1: 1,085,000', 'U-1 cash 2%'], visit_requests: ['Sat 4:30'], open_questions: ['fees'], promises: ['plan'], do_not: ['no calls'] };
    expect(parseMemory(JSON.stringify({ summary: 's', facts: normal }), all(2))).toMatchObject({ trimmed: 0, memory: { facts: normal } });
    for (const n of [12, 10, 8]) expect(MEMORY_SYSTEM).toContain(String(n));
  });

  it('does not let one careless answer wipe the budget, the prices or the "do not" list', () => {
    const before = folded(all(3), null, JSON.stringify({ summary: 's', facts: { budget: '900,000', prices_quoted: ['U-1: 1,085,000'], do_not: ['no calls'], open_questions: ['fees'] } }));
    const after = folded(all(6).slice(3), before, '{"summary":"s2","facts":{"budget":null,"prices_quoted":[],"open_questions":[]}}');
    expect(after.facts).toEqual({ budget: '900,000', prices_quoted: ['U-1: 1,085,000'], do_not: ['no calls'], open_questions: [] });
    expect(folded(all(6).slice(3), before, '{"summary":"s2","facts":{"budget":"1,000,000"}}').facts.budget).toBe('1,000,000');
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

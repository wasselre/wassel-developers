import { describe, expect, it } from 'vitest';
import { fitFacts } from './timelineFacts';

describe('fitFacts', () => {
  const big = (n: number) => 'x'.repeat(n);
  const facts = () => ({
    calls: [{ transcript: big(4000), summary: 'new' }, { transcript: big(4000), summary: 'old' }],
    whatsapp: Array.from({ length: 30 }, (_, i) => ({ text: big(500), i })),
    followups: [{ notes: 'newest' }],
  });
  it('leaves small facts alone', () => {
    expect(fitFacts(facts(), 100_000)).toEqual(facts());
  });
  it('drops old transcripts first, then the oldest messages', () => {
    const f = fitFacts(facts(), 12_000);
    expect(f.calls.map((c) => c.summary)).toEqual(['new', 'old']);
    expect(f.calls[1]!.transcript).toBe('');
    expect(JSON.stringify(f).length).toBeLessThanOrEqual(12_000);
    expect(f.whatsapp.at(-1)).toEqual(facts().whatsapp.at(-1));
    expect(f.followups).toEqual([{ notes: 'newest' }]);
  });
});

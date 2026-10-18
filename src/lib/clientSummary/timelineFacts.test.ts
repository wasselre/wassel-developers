import { describe, expect, it } from 'vitest';
import { MAX_MANYCHAT, fitFacts, unifiedNumberFacts } from './timelineFacts';

const ev = (at: string, kind: string, detail: Record<string, unknown> = {}, by: string | null = null) => ({ at, kind, detail, by });

describe('unifiedNumberFacts', () => {
  it('keeps who wrote each unified-number message, oldest first', () => {
    const f = unifiedNumberFacts([
      ev('2026-10-13T17:02:00Z', 'whatsapp_staff', { text: 'أهلاً، معك أحمد' }, 'أحمد'),
      ev('2026-10-13T17:01:10Z', 'whatsapp_out', { text: 'مشروع سما' }),
      ev('2026-10-13T17:01:04Z', 'whatsapp_in', { text: 'بيانات المشروع' }),
      ev('2026-10-13T17:00:11Z', 'whatsapp_out', { template: 'sama_launch' }),
    ]);
    expect(f.manychat.map((m) => m.from)).toEqual(['bot', 'client', 'bot', 'staff']);
    expect(f.manychat[0]!.text).toBe('[template: sama_launch]');
    expect(f.manychat[3]!.staff).toBe('أحمد');
  });

  it('collects bot taps and broadcasts, and ignores other events', () => {
    const f = unifiedNumberFacts([
      ev('2026-10-13T17:02:46Z', 'bot_signal', { label: 'فتح موقع المشروع', campaign: 'سما' }),
      ev('2026-10-13T17:00:11Z', 'broadcast', { label: 'إطلاق سما', tag: 'b-sama' }),
      ev('2026-10-13T17:24:00Z', 'task_done', { type: 'appointment_booking_call' }),
      ev('2026-10-13T17:03:00Z', 'call_out', { connected: true }),
    ]);
    expect(f.botTaps).toEqual([{ date: '2026-10-13T17:02:46Z', action: 'فتح موقع المشروع', campaign: 'سما' }]);
    expect(f.broadcasts).toEqual([{ date: '2026-10-13T17:00:11Z', name: 'إطلاق سما' }]);
    expect(f.manychat).toEqual([]);
  });

  it('keeps only the newest messages when there are many', () => {
    const many = Array.from({ length: MAX_MANYCHAT + 20 }, (_, i) => ev(new Date(Date.UTC(2026, 9, 1, 0, i)).toISOString(), 'whatsapp_in', { text: `m${i}` }));
    const f = unifiedNumberFacts(many);
    expect(f.manychat).toHaveLength(MAX_MANYCHAT);
    expect(f.manychat.at(-1)!.text).toBe(`m${MAX_MANYCHAT + 19}`);
    expect(f.manychat[0]!.text).toBe('m20');
  });
});

describe('fitFacts', () => {
  const big = (n: number) => 'x'.repeat(n);
  const facts = () => ({
    calls: [{ transcript: big(4000), summary: 'new' }, { transcript: big(4000), summary: 'old' }],
    whatsapp: Array.from({ length: 10 }, (_, i) => ({ text: big(500), i })),
    manychat: Array.from({ length: 30 }, (_, i) => ({ text: big(500), i })),
    followups: [{ notes: 'newest' }], botTaps: [{ action: 'tap' }],
  });
  it('leaves small facts alone', () => {
    expect(fitFacts(facts(), 100_000)).toEqual(facts());
  });
  it('drops old transcripts first, then the oldest messages of the longer history', () => {
    const f = fitFacts(facts(), 18_000);
    expect(f.calls.map((c) => c.summary)).toEqual(['new', 'old']);
    expect(f.calls[1]!.transcript).toBe('');
    expect(JSON.stringify(f).length).toBeLessThanOrEqual(18_000);
    expect(f.manychat.at(-1)).toEqual(facts().manychat.at(-1));
    expect(f.followups).toEqual([{ notes: 'newest' }]);
  });
});

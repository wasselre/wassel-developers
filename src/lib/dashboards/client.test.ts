import { describe, expect, it } from 'vitest';
import { STALE, cardRequest, fewAtATime, periodRange, type CardSpec } from './client';
import { BREAKDOWNS_FOR, VIEWS_FOR, groupMembersLabel, outcomeLabel, resultLabel, rowLabel } from './labels';
import { CATALOG, TABS, cardPeriod, cardsFor, copyCards, parsePeriod, periodDays, periodTimes, rangePeriod } from './catalog';

const now = new Date('2026-10-15T12:00:00Z');
const card: CardSpec = { id: 'c', title: 't', group: { kind: 'new_arrivals', channel: 'any' }, period: { preset: '7d' }, measure: 'tasks', breakdown: 'status', view: 'bars' };

describe('dashboard cards', () => {
  it('counts up to three cards at once and skips a waiting card no longer on screen', async () => {
    const log: string[] = [];
    let now = 0, peak = 0;
    const job = (name: string, ms: number) => async () => {
      log.push(`start ${name}`); peak = Math.max(peak, ++now);
      await new Promise((r) => setTimeout(r, ms));
      now--; log.push(`end ${name}`); return name;
    };
    const gone = { cancelled: false };
    const a = fewAtATime(job('a', 5)), b = fewAtATime(job('b', 30)), c = fewAtATime(job('c', 30));
    const d = fewAtATime(job('d', 5), gone), e = fewAtATime(job('e', 5));
    const f = fewAtATime(() => Promise.reject(new Error('boom')));
    gone.cancelled = true;
    await expect(a).resolves.toBe('a');
    await expect(d).rejects.toThrow(STALE);
    await expect(f).rejects.toThrow('boom');
    await expect(Promise.all([b, c, e])).resolves.toEqual(['b', 'c', 'e']);
    expect(peak).toBe(3);
    expect(log.slice(0, 5)).toEqual(['start a', 'start b', 'start c', 'end a', 'start e']);
    await expect(fewAtATime(async () => 'next')).resolves.toBe('next'); // a failed card frees its place
  });
  it('turns a period preset into dates', () => {
    expect(periodRange({ preset: '7d' }, now)).toEqual({ from: '2026-10-08T12:00:00.000Z', to: '2026-10-15T12:00:00.000Z' });
    expect(periodRange({ preset: 'custom', from: '2026-10-01T00:00:00+03:00' }, now).from).toBe('2026-10-01T00:00:00+03:00');
  });
  it('sends only what the database reads', () => {
    expect(cardRequest(card, now)).toEqual({ group: card.group, filters: {}, period: periodRange(card.period, now), measure: 'tasks', breakdown: 'status' });
  });
  it('names rows in the reader’s language', () => {
    expect(rowLabel(card, 'overdue', null, true)).toBe('متأخرة');
    expect(resultLabel('no_answer', false)).toBe('No Answer');
    expect(rowLabel({ measure: 'funnel', breakdown: 'none' }, '5_booked', null, false)).toBe('Booked');
    expect(rowLabel({ measure: 'journey', breakdown: 'none' }, 'none|none', null, false)).toBe('No task');
    expect(rowLabel({ measure: 'tasks', breakdown: 'person' }, 'u1', 'أحمد', true)).toBe('أحمد');
  });
  it('names the funnel’s first step after the group, not “in the group”', () => {
    expect(groupMembersLabel({ kind: 'all', active: true }, true)).toBe('العملاء النشطون في الفترة');
    expect(groupMembersLabel({ kind: 'broadcasts', in_period: true }, true)).toBe('عملاء البث في الفترة');
    expect(groupMembersLabel({ kind: 'campaigns', campaigns: ['x'] }, false)).toBe('Campaign clients');
  });
  it('names a report’s lines: buttons, tasks and how they ended', () => {
    const report = { measure: 'report', breakdown: 'none' } as const;
    expect(rowLabel(report, 'tap:visit_request', null, true)).toBe('حجز موعد زيارة');
    expect(rowLabel(report, 'tapped_no_task', null, false)).toBe('Tapped, but no task');
    expect(rowLabel(report, 'out:overdue', null, true)).toBe('متأخرة');
    expect(outcomeLabel('done:no_answer', false)).toBe('Done · No Answer');
  });
  it('every ready-made dashboard sits in a tab, uses allowed breakdowns and views, and has ids that never change', () => {
    const ids = CATALOG.flatMap((d) => [d.id, ...(d.cards ?? []).map((c) => c.id)]);
    expect(new Set(ids).size).toBe(ids.length);
    expect(TABS.map((x) => x.ar)).toEqual(['الأهم', 'لوحاتي', 'المبيعات', 'البث', 'التسويق', 'خدمة العملاء']);
    expect(CATALOG.filter((d) => d.overview).map((d) => d.id)).toEqual(['key-service', 'key-sales', 'key-marketing']); // «الأهم», in the owner's order
    expect(CATALOG.filter((d) => d.tab === 'sales').map((d) => d.ar)).toEqual(['أهم أرقام المبيعات', 'ملخص اليوم', 'مسار المبيعات', 'متابعة العملاء الجدد', 'أداء الفريق', 'نتائج المبيعات وتقدم العملاء']);
    expect(CATALOG.filter((d) => d.tab === 'service').map((d) => d.component)).toEqual(['key_service', 'waiting', 'calls', 'whatsapp']);
    expect(CATALOG.filter((d) => d.tab === 'marketing').map((d) => d.id)).toEqual(['key-marketing', 'mk-ads-overview', 'mk-ads-per-ad', 'mk-ads-funnel', 'mk-ads-daily', 'mk-campaigns', 'mk-paid', 'mk-organic']);
    for (const d of CATALOG) {
      expect(!!d.cards !== !!d.component).toBe(true); // either cards or an existing report
      for (const c of d.cards ?? []) {
        expect(BREAKDOWNS_FOR[c.measure]).toContain(c.breakdown);
        expect(VIEWS_FOR[c.measure]).toContain(c.view);
        if (c.group.kind === 'broadcasts' || c.group.kind === 'campaigns') expect(c.group.in_period).toBe(true); // stays current without edits
      }
    }
  });
  it('the tab period sets every card’s period; today starts at midnight in Riyadh', () => {
    const at = new Date('2026-10-18T22:30:00Z'); // 01:30 on the 19th in Riyadh
    expect(cardPeriod('today', at)).toEqual({ preset: 'custom', from: '2026-10-19T00:00:00+03:00' });
    const pipeline = CATALOG.find((d) => d.id === 'sales-pipeline')!;
    expect(cardsFor(pipeline, '7d').every((c) => c.period.preset === '7d')).toBe(true);
    expect(pipeline.cards!.every((c) => c.period.preset === '30d')).toBe(true); // the catalog itself is untouched
  });
  it('an exact date range: valid days in order, at most 400 days, both days included', () => {
    expect(rangePeriod('2026-10-01', '2026-10-15')).toBe('range:2026-10-01:2026-10-15');
    expect(rangePeriod('2026-10-15', '2026-10-01')).toBeNull(); // backwards
    expect(rangePeriod('2026-10-01', '')).toBeNull();
    expect(rangePeriod('2025-01-01', '2026-10-01')).toBeNull(); // over 400 days
    expect(parsePeriod('range:2026-10-01:2026-10-15')).toBe('range:2026-10-01:2026-10-15');
    expect(parsePeriod('range:2026-10-15:2026-10-01')).toBeNull();
    expect(parsePeriod('7d')).toBe('7d');
    expect(parsePeriod('junk')).toBeNull();
    const p = rangePeriod('2026-10-01', '2026-10-15')!;
    expect(periodDays(p)).toEqual({ from: '2026-10-01', to: '2026-10-15' });
    expect(periodTimes(p)).toEqual({ from: '2026-10-01T00:00:00+03:00', to: '2026-10-15T23:59:59+03:00' });
    expect(cardPeriod(p)).toEqual({ preset: 'custom', from: '2026-10-01T00:00:00+03:00', to: '2026-10-15T23:59:59+03:00' });
    const at = new Date('2026-10-20T09:00:00Z');
    expect(periodDays('7d', at)).toEqual({ from: '2026-10-14', to: '2026-10-20' });
    expect(periodDays('today', at)).toEqual({ from: '2026-10-20', to: '2026-10-20' });
  });
  it('a copy gets its own card ids, leaving the ready-made dashboard untouched', () => {
    const source = CATALOG.find((d) => d.id === 'bc-report')!.cards!;
    const copy = copyCards(source);
    expect(copy.map((c) => c.id)).not.toContain(source[0]!.id);
    copy[0]!.group.in_period = false;
    expect(source[0]!.group.in_period).toBe(true);
  });
});

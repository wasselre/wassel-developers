import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Attention } from './client';
import { alarmLink, attentionCount, attentionState, BUCKET_ORDER, METRIC_LABEL, rateText, rowStatusLabel, RULES, ruleTitle, stageDrill, STAGE_METRIC, STAGE_TITLE } from './labels';
import { rangeFor } from '@/lib/levelZero/report';

const NOW = Date.parse('2026-11-02T09:00:00Z');
const quiet: Attention = {
  generated_at: '2026-11-02T09:00:00Z', last_sweep_at: '2026-11-02T08:55:00Z', answers_enabled: false, capture_enabled: true, escalation_mode: 'log_only', scope: 'all',
  rulings: [], escalations: [], overdue: [], faults: { channels: [], alerts: [] },
};

describe('What needs the manager', () => {
  it('says "Nothing needs you" only when the checks really ran', () => {
    expect(attentionState(quiet, NOW)).toBe('nothing');
    expect(attentionState({ ...quiet, last_sweep_at: null }, NOW)).toBe('not_checked');
    expect(attentionState({ ...quiet, last_sweep_at: '2026-11-02T07:00:00Z' }, NOW)).toBe('not_checked');
  });
  it('counts every kind of item', () => {
    const fault = { channel_key: 'whatsapp', label_en: 'WhatsApp', label_ar: 'واتساب', status: 'error' as const, last_ok_at: null, error: 'x' };
    const busy = { ...quiet, faults: { channels: [fault], alerts: [] }, overdue: [{ task_id: 't', client_id: null, client_name: null, type: 'x', due_at: '', age_minutes: 300, assignee: null }] };
    expect(attentionCount(busy)).toBe(2);
    expect(attentionState(busy, NOW)).toBe('needs_you');
  });
});

describe('No data', () => {
  it('never turns nothing measured into 0 or 100', () => {
    expect(rateText(null, 0, 0, false)).toBe('No data');
    expect(rateText(null, 0, 0, true)).toBe('لا توجد بيانات');
    expect(rateText(100, 0, 0, false)).toBe('No data');
  });
  it('says a small sample as a count, never a bare percentage', () => {
    expect(rateText(100, 3, 3, false)).toBe('3 of 3');
    expect(rateText(95, 19, 20, false)).toBe('95%');
  });
});

describe('Wording follows the database', () => {
  const sql = readFileSync('supabase/migrations/20261102250000_sales_board_access.sql', 'utf8');
  const seeded = [...sql.matchAll(/^\s+\('([a-z_]+)', \d+, '(?:minutes|hours|days|times)'/gm)].map((m) => m[1]!);
  it('names every seeded alarm rule, in both languages', () => {
    expect(seeded.length).toBe(17);
    for (const rule of seeded) {
      expect(RULES[rule], rule).toBeDefined();
      expect(RULES[rule]!.title[0]).not.toBe(RULES[rule]!.title[1]);
      expect(RULES[rule]!.why[1].length).toBeGreaterThan(0);
    }
  });
  it('shows an unknown rule as its key, never a blank', () => {
    expect(ruleTitle('rule_added_later', true)).toBe('rule_added_later');
  });
  it('labels every metric the settings save accepts', () => {
    const reads = readFileSync('supabase/migrations/20261102250300_sales_board_reads.sql', 'utf8');
    const block = reads.slice(reads.indexOf('board_metrics() RETURNS TABLE'), reads.indexOf('v(metric, kind)'));
    const metrics = [...block.matchAll(/\('([a-z_]+)', '(?:count|pct)'\)/g)].map((m) => m[1]!);
    expect(metrics.length).toBe(11);
    for (const m of metrics) expect(METRIC_LABEL[m], m).toBeDefined();
  });
  it('labels every where-now bucket and pipeline stage', () => {
    const reads = readFileSync('supabase/migrations/20261102250300_sales_board_reads.sql', 'utf8');
    const block = reads.slice(reads.indexOf('board_client_bucket(p_data jsonb)'), reads.indexOf('board_events(p_ws uuid'));
    for (const [, b] of block.matchAll(/THEN '([a-z_]+)'/g)) expect(BUCKET_ORDER, b).toContain(b);
    expect(Object.keys(STAGE_TITLE).sort()).toEqual(Object.keys(STAGE_METRIC).sort());
  });
});

describe('Every figure opens a list the database knows (Nuzul audit R01)', () => {
  const drill = readFileSync('supabase/migrations/20261103300400_board_rows.sql', 'utf8');
  it('names the pipeline lists as the drill reads them', () => {
    expect(stageDrill('visit')).toBe('stage:visit');
    expect(stageDrill('visit', { moved: true })).toBe('stage:visit:moved');
    expect(stageDrill('sale', { now: 'won' })).toBe('stage:sale:now:won');
    for (const k of Object.keys(STAGE_TITLE)) expect(drill, k).toContain(`'${k}'`);
  });
  it('opens a rate on its denominator', () => {
    expect(drill).toContain("status_key = 'decided' THEN ARRAY['attended', 'no_show']");
    expect(drill).toContain("status_key = 'counted' THEN ARRAY['on_time', 'late', 'not_done']");
  });
  it('labels every status a list row carries, and shows a new one as it is', () => {
    const events = readFileSync('supabase/migrations/20261102250300_sales_board_reads.sql', 'utf8');
    for (const s of ['attended', 'no_show', 'awaiting', 'on_time', 'late', 'not_done', 'pending']) {
      expect(events, s).toContain(`'${s}'`);
      expect(rowStatusLabel(s, false)).not.toBe(s);
      expect(rowStatusLabel(s, true)).not.toBe(s);
    }
    expect(rowStatusLabel('won', false)).toBe('Sold');
    expect(rowStatusLabel('something_new', false)).toBe('something_new');
    expect(rowStatusLabel(null, true)).toBe('');
  });
});

describe('Links', () => {
  it('sends each alarm to the one place that fixes it', () => {
    expect(alarmLink({ subject_type: 'task', subject_id: 't1', client_id: 'c1' })).toBe('/model/followups/t1');
    expect(alarmLink({ subject_type: 'reservation', subject_id: 'r1', client_id: 'c1' })).toBe('/sales-workspace/overview?view=deals&deal=r1');
    expect(alarmLink({ subject_type: 'appointment', subject_id: 'a1', client_id: 'c1' })).toBe('/model/clients/c1');
    expect(alarmLink({ subject_type: 'contact', subject_id: 'x', client_id: null })).toBeNull();
  });
});

describe('The period', () => {
  const at = new Date('2026-11-02T21:30:00Z');   // Already 3 November in Riyadh.
  it('counts days in the workspace time zone', () => {
    expect(rangeFor('yesterday', at, 'Asia/Riyadh')).toMatchObject({ fromDate: '2026-11-02', toDate: '2026-11-02' });
    expect(rangeFor('last_30_days', at, 'Asia/Riyadh')).toMatchObject({ fromDate: '2026-10-05', toDate: '2026-11-03' });
    expect(rangeFor('today', at, 'Asia/Riyadh').from).toBe('2026-11-02T21:00:00.000Z');
  });
});

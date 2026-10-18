import { describe, expect, it } from 'vitest';
import type { ClientView } from '@/pages/Clients/lib/clientView';
import { EMPTY_RELATED, type SalesClient } from './salesClients';
import { emptyFollowupSummary, type ClientFollowupSummary } from './myWork';
import {
  actionBucket,
  ageBucket,
  budgetBand,
  buildBoard,
  hasNoNextStep,
  NO_STAGE_KEY,
  UNKNOWN_STAGE_KEY,
  type BoardGrouping,
  type BoardInput,
} from './clientBoard';

function client(id: string, view: Partial<ClientView> = {}, followup: Partial<ClientFollowupSummary> = {}): SalesClient {
  return {
    view: {
      id, name: id, stage: null, lifecycleHealth: null, ownerId: null, ownerName: null, budget: null,
      preferredProjects: [], counts: { followups: 0, visits: 0, appointments: 0, calls: 0 }, ...view,
    } as ClientView,
    code: null,
    related: EMPTY_RELATED,
    followup: { ...emptyFollowupSummary(), ...followup },
  };
}

const next = (bucket: 'late' | 'today' | 'future' | 'none'): ClientFollowupSummary['next'] =>
  ({ typeKey: 'appointment_booking_call', scheduledISO: bucket === 'none' ? null : '2026-10-18T09:00:00+03:00', bucket });

const STAGES = [
  { value: 'جديد', label: 'New' },
  { value: 'مهتم', label: 'Interested' },
  { value: 'موعد زيارة', label: 'Appointment Booked' },
  { value: 'مغلق ناجح', label: 'Closed Won' },
  { value: 'غير مؤهل', label: 'Unqualified' },
  { value: 'خاسر', label: 'Lost' },
  { value: 'طلب غير مجاب', label: 'Unanswered Request' },
];
const NOW = new Date(2026, 9, 18, 12, 0, 0).getTime();

function input(rows: SalesClient[], extra: Partial<BoardInput> = {}): BoardInput {
  return {
    rows,
    stageOptions: STAGES,
    sourceOptions: [{ value: 'ترويج', label: 'Ads' }],
    projectsOf: () => [],
    createdAt: () => null,
    sourcesOf: () => [],
    now: NOW,
    isAr: false,
    ...extra,
  };
}

const total = (grouping: BoardGrouping, inp: BoardInput) =>
  buildBoard(grouping, inp).reduce((n, c) => n + c.rows.length, 0);

describe('buildBoard — stage', () => {
  it('orders forward stages first, folds off-pipeline stages, keeps every client', () => {
    const rows = [
      client('a', { stage: 'جديد' }),
      client('b', { stage: 'خاسر' }),
      client('c', { stage: 'موعد زيارة' }),
      client('d', { stage: null }),
      client('e', { stage: 'مرحلة محذوفة' }),
    ];
    const cols = buildBoard('stage', input(rows));
    expect(cols.map((c) => c.key)).toEqual([
      NO_STAGE_KEY, 'جديد', 'مهتم', 'موعد زيارة', 'مغلق ناجح', 'غير مؤهل', 'خاسر', 'طلب غير مجاب', UNKNOWN_STAGE_KEY,
    ]);
    expect(cols.filter((c) => c.folded).map((c) => c.key)).toEqual(['غير مؤهل', 'خاسر', 'طلب غير مجاب', UNKNOWN_STAGE_KEY]);
    expect(cols.find((c) => c.key === 'مغلق ناجح')!.tone).toBe('success');
    expect(total('stage', input(rows))).toBe(rows.length);
  });

  it('drops the «no stage» and «unknown» columns when nobody is in them', () => {
    const cols = buildBoard('stage', input([client('a', { stage: 'جديد' })]));
    expect(cols.map((c) => c.key)).not.toContain(NO_STAGE_KEY);
    expect(cols.map((c) => c.key)).not.toContain(UNKNOWN_STAGE_KEY);
  });

  it('shows a leftover schema stage only while a client is in it', () => {
    const stageOptions = [...STAGES, { value: 'الاتصال لحجز موعد', label: 'Booking call', optional: true }];
    const empty = buildBoard('stage', input([client('a', { stage: 'جديد' })], { stageOptions }));
    expect(empty.map((c) => c.key)).not.toContain('الاتصال لحجز موعد');
    const used = buildBoard('stage', input([client('a', { stage: 'الاتصال لحجز موعد' })], { stageOptions }));
    expect(used.find((c) => c.key === 'الاتصال لحجز موعد')!.rows).toHaveLength(1);
  });
});

describe('buildBoard — what needs doing', () => {
  it('puts each client in exactly one column, first match wins', () => {
    const rows = [
      client('late', { stage: 'مهتم' }, { late: true, next: next('late') }),
      client('today', { stage: 'مهتم' }, { next: next('today') }),
      client('soon', { stage: 'مهتم' }, { next: next('future') }),
      client('idle', { stage: 'مهتم' }),
      client('search', { stage: 'طلب غير مجاب' }, { late: true }),
      client('won', { stage: 'مغلق ناجح' }, { late: true }),
    ];
    expect(rows.map(actionBucket)).toEqual(['late', 'today', 'upcoming', 'nothing', 'searching', 'closed']);
    const cols = buildBoard('action', input(rows));
    expect(cols.filter((c) => c.folded).map((c) => c.key)).toEqual(['searching', 'closed']);
    expect(total('action', input(rows))).toBe(rows.length);
  });

  it('counts late and nothing-scheduled clients in play only', () => {
    const rows = [
      client('a', { stage: 'مهتم' }, { late: true, next: next('late') }),
      client('b', { stage: 'مهتم' }),
      client('c', { stage: 'خاسر' }, { late: true }),
    ];
    const cols = buildBoard('stage', input(rows));
    const interested = cols.find((c) => c.key === 'مهتم')!;
    expect(interested.late).toBe(1);
    expect(interested.noNextStep).toBe(1);
    const lost = cols.find((c) => c.key === 'خاسر')!;
    expect(lost.late).toBe(0);
    expect(lost.noNextStep).toBe(0);
  });
});

describe('hasNoNextStep', () => {
  it('trusts lifecycle_health, else reads the follow-ups', () => {
    expect(hasNoNextStep(client('a', { lifecycleHealth: 'no_next_action' }, { next: next('future') }))).toBe(true);
    expect(hasNoNextStep(client('b', { lifecycleHealth: 'on_track' }))).toBe(false);
    expect(hasNoNextStep(client('c'))).toBe(true);
    expect(hasNoNextStep(client('d', {}, { next: next('none') }))).toBe(true);
    expect(hasNoNextStep(client('e', {}, { next: next('future') }))).toBe(false);
    expect(hasNoNextStep(client('f', { stage: 'خاسر' }))).toBe(false);
    expect(hasNoNextStep(client('g', { lifecycleHealth: 'searching' }))).toBe(false);
  });
});

describe('buildBoard — multi-membership groupings', () => {
  it('lists a client under every project, biggest column first, closed clients folded', () => {
    const projects: Record<string, { key: string; label: string }[]> = {
      a: [{ key: 'p1', label: 'Sama' }, { key: 'p2', label: 'Rawda' }],
      b: [{ key: 'p2', label: 'Rawda' }],
      c: [],
      d: [{ key: 'p1', label: 'Sama' }],
    };
    const rows = [client('a'), client('b'), client('c'), client('d', { stage: 'خاسر' })];
    const cols = buildBoard('project', input(rows, { projectsOf: (id) => projects[id] ?? [] }));
    expect(cols.map((c) => [c.key, c.rows.map((r) => r.view.id)])).toEqual([
      ['p2', ['a', 'b']],
      ['p1', ['a']],
      ['__none__', ['c']],
      ['__closed__', ['d']],
    ]);
    expect(cols.at(-1)!.folded).toBe(true);
  });

  it('labels sources from the schema and keeps unknown values as written', () => {
    const sources: Record<string, string[]> = { a: ['ترويج', 'ترويج'], b: ['معرض'] };
    const cols = buildBoard('source', input([client('a'), client('b'), client('c')], { sourcesOf: (id) => sources[id] ?? [] }));
    expect(cols.map((c) => [c.label, c.rows.length])).toEqual([['Ads', 1], ['معرض', 1], ['Source not recorded', 1]]);
  });
});

describe('buildBoard — rep, budget, age', () => {
  it('gives each rep with a client in play a column, biggest first', () => {
    const rows = [
      client('a', { ownerId: 'u1', ownerName: 'Ahmed' }),
      client('b', { ownerId: 'u2', ownerName: 'Sara' }),
      client('c', { ownerId: 'u2', ownerName: 'Sara' }),
      client('d', { ownerId: 'u3', ownerName: 'Old', stage: 'خاسر' }),
      client('e'),
    ];
    const cols = buildBoard('rep', input(rows));
    expect(cols.map((c) => c.label)).toEqual(['Sara', 'Ahmed', 'No rep', 'Out of the sale']);
    expect(total('rep', input(rows))).toBe(rows.length);
  });

  it('bands budgets by the top of the range', () => {
    expect(budgetBand(null)).toBe('none');
    expect(budgetBand({ min: 800_000, max: null })).toBe('lt1');
    expect(budgetBand({ min: 900_000, max: 1_500_000 })).toBe('1to2');
    expect(budgetBand({ min: null, max: 5_000_000 })).toBe('5plus');
    expect(budgetBand({ min: 0, max: 0 })).toBe('none');
  });

  it('buckets ages by calendar day', () => {
    expect(ageBucket(null, NOW)).toBe('never');
    expect(ageBucket(new Date(2026, 9, 18, 0, 30).toISOString(), NOW)).toBe('today');
    expect(ageBucket(new Date(2026, 9, 12, 9, 0).toISOString(), NOW)).toBe('week');
    expect(ageBucket(new Date(2026, 9, 1).toISOString(), NOW)).toBe('month');
    expect(ageBucket(new Date(2026, 7, 1).toISOString(), NOW)).toBe('older');
    const created: Record<string, string> = { a: new Date(2026, 9, 18, 8).toISOString() };
    const cols = buildBoard('age', input([client('a'), client('b')], { createdAt: (id) => created[id] ?? null }));
    expect(cols.map((c) => [c.key, c.rows.length])).toEqual([['today', 1], ['week', 0], ['month', 0], ['older', 1]]);
  });
});

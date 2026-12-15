import { describe, expect, it } from 'vitest';
import { barOf, currentStage, lanes, monthWeeks, monthsOf, plannedBudget } from './timeline';
import { changeText, planName, warningText } from './words';
import type { PlanSummary } from './api';

const plan = (x: Partial<PlanSummary>): PlanSummary => ({
  id: 'p', kind: 'launch', name: 'x', status: 'draft', starts_on: '2027-01-01', ends_on: '2027-01-31', month: null, parent_id: null,
  project_id: null, project_ids: [], project_name: null, goal: {}, budget: null, idea: null, cadence: {}, themes: [], version: 1,
  approved_version: null, drafted_by_agent: false, mkt_client_id: 'c', mkt_identity_id: null, created_at: '', updated_at: '',
  approved_at: null, archived_at: null, committed: 0, allocated: null, spent: null, counts: { posts: 0, campaigns: 0, items: 0 }, request: null, ...x,
});

describe('plans timeline', () => {
  it('splits a period into months', () => {
    const m = monthsOf('2027-01-15', '2027-03-10');
    expect(m.map((x) => x.start)).toEqual(['2027-01-01', '2027-02-01', '2027-03-01']);
    expect(m[0]!.days).toBe(17);
    expect(m[0]!.offset).toBe(0);
  });
  it('places and cuts a bar', () => {
    expect(barOf({ starts_on: '2027-02-01', ends_on: '2027-02-28' }, '2027-01-01', '2027-12-31')!.cutStart).toBe(false);
    const cut = barOf({ starts_on: '2026-12-01', ends_on: '2027-01-10' }, '2027-01-01', '2027-12-31')!;
    expect(cut.cutStart).toBe(true);
    expect(cut.start).toBe(0);
    expect(barOf({ starts_on: '2026-01-01', ends_on: '2026-02-01' }, '2027-01-01', '2027-12-31')).toBeNull();
  });
  it('packs plans of a kind into few rows', () => {
    const l = lanes([plan({ id: 'a', starts_on: '2027-01-01', ends_on: '2027-02-01' }), plan({ id: 'b', starts_on: '2027-01-15', ends_on: '2027-03-01' }),
      plan({ id: 'c', starts_on: '2027-02-10', ends_on: '2027-03-01' }), plan({ id: 'y', kind: 'annual', starts_on: '2027-01-01', ends_on: '2027-12-31' })]);
    expect(l.map((x) => x.kind)).toEqual(['annual', 'launch']);
    expect(l[1]!.rows.map((r) => r.map((p) => p.id))).toEqual([['a', 'c'], ['b']]);
  });
  it('starts weeks on Sunday', () => {
    const w = monthWeeks('2027-03-01'); // 1 March 2027 is a Monday
    expect(w[0]![0]).toBeNull();
    expect(w[0]![1]).toBe('2027-03-01');
    expect(w.flat().filter(Boolean)).toHaveLength(31);
  });
  it('counts a budget once', () => {
    expect(plannedBudget([plan({ id: 'y', kind: 'annual', budget: 1000 }), plan({ id: 'l', parent_id: 'y', budget: 400 }), plan({ id: 's', budget: 50 })])).toBe(1050);
    expect(plannedBudget([plan({})])).toBeNull();
  });
  it('finds the stage of today', () => {
    const st = [{ starts_on: '2027-01-01', ends_on: '2027-01-10' }, { starts_on: '2027-01-11', ends_on: '2027-02-01' }];
    expect(currentStage(st, '2027-01-12')).toBe(st[1]);
    expect(currentStage(st, '2026-12-01')).toBe(st[0]);
    expect(currentStage(st, '2027-05-01')).toBe(st[1]);
  });
});

describe('plans words', () => {
  it('names a monthly plan by its month', () => {
    expect(planName({ kind: 'monthly', name: null, month: '2027-03-01' }, true)).toBe('خطة مارس 2027');
    expect(planName({ kind: 'monthly', name: null, month: '2027-03-01' }, false)).toBe('March 2027 plan');
  });
  it('reads change codes', () => {
    expect(changeText({ kind: 'edited', summary: 'dates,budget' }, true)).toBe('عُدّل التواريخ والميزانية');
    expect(changeText({ kind: 'moved', summary: 'dates:-14' }, true)).toBe('قُدّمت 14 يومًا');
    expect(changeText({ kind: 'gathered', summary: 'posts:3' }, true)).toBe('ضُمّ إليها 3 منشورات');
  });
  it('words a clash with Latin digits and the suggested date', () => {
    const w = warningText({ kind: 'date_clash', plan_id: 'a', client_id: 'c', plan_name: 'إطلاق', other_name: 'رمضان', date: '2027-03-01', suggested: '2027-02-15' }, true);
    expect(w.advice).toContain('15\u00a0فبراير');
    expect(w.advice).not.toMatch(/[٠-٩]/);
  });
});

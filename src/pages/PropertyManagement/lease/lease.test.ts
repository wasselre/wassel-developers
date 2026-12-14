import { describe, expect, it } from 'vitest';
import type { Row } from '@/lib/propertyManagement/api';

const { MOVE_IN_SINGLE_STEPS, leaseEndingAction, leaseMainAction, leaseStageIndex, leaseStageMain, leaseStages } = await import('./leaseStages');
const { dueState } = await import('./LeaseRentSchedule');
const { leaseEndDay } = await import('./VacantLeaseTask');
const { leaseFromUnitHref, personHref, rentLeaseHref } = await import('./links');

const all = { manage: true, approve: true, ejar: true, inspect: true };
const lease = (over: Row): Row => ({ id: 'l1', status: 'draft', versions: [], inspections: [], can: all, ...over });

describe('lease stages (change 3)', () => {
  it('places each status on its stage and a cancelled lease on none', () => {
    expect(leaseStageIndex(lease({ status: 'draft' }))).toBe(0);
    expect(leaseStageIndex(lease({ status: 'approved' }))).toBe(1);
    expect(leaseStageIndex(lease({ status: 'active' }))).toBe(2);
    expect(leaseStageIndex(lease({ status: 'ended' }))).toBe(3);
    expect(leaseStageIndex(lease({ status: 'terminated', moved_out_at: '2026-12-01' }))).toBe(4);
    expect(leaseStageIndex(lease({ status: 'cancelled' }))).toBeNull();
  });

  it('always lays out all five stages', () => {
    for (const status of ['draft', 'approved', 'active', 'ended']) expect(leaseStages(lease({ status })).map((s) => s.key)).toEqual(['draft', 'approved', 'active', 'moveout', 'settlement']);
  });

  it('makes the first usable command of the current stage the one main command', () => {
    expect(leaseMainAction(lease({ versions: [{ id: 'v', status: 'draft' }] }))).toBe('version_submit');
    expect(leaseMainAction(lease({ versions: [{ id: 'v', status: 'submitted' }] }))).toBe('version_approve');
    expect(leaseMainAction(lease({ status: 'approved' }))).toBe('ejar_record');
    expect(leaseMainAction(lease({ status: 'approved', ejar: { number: 'EJ-1' } }))).toBe('activate');
    expect(leaseMainAction(lease({ status: 'active' }))).toBe('inspection_in');
    expect(leaseMainAction(lease({ status: 'ended', moved_in_at: '2026-01-01T00:00:00Z' }))).toBe('move_out');
    // A lease nobody moved into has no move-out to record (RV-MO-6).
    expect(leaseMainAction(lease({ status: 'ended' }))).not.toBe('move_out');
    expect(leaseMainAction(lease({ status: 'ended', moved_out_at: '2026-12-01' }))).toBe('inspection_out');
  });

  it('makes «استلام الوحدة» the main command while it is offered, and «تسليم الوحدة» once the lease has ended', () => {
    // Approved, with or without the Ejar number, and running before the move-in: the one-task move-in is main.
    expect(leaseStageMain(lease({ status: 'approved' }), { moveIn: true })).toBe('move_in_task');
    expect(leaseStageMain(lease({ status: 'approved', ejar: { number: 'EJ-1' } }), { moveIn: true })).toBe('move_in_task');
    expect(leaseStageMain(lease({ status: 'active' }), { moveIn: true })).toBe('move_in_task');
    // Greyed (no Ejar number, too early, a step this person may not do): typing the Ejar number is main beside it (UI-MI-1).
    expect(leaseStageMain(lease({ status: 'approved' }), { moveIn: true, moveInWaits: true })).toBe('ejar_record');
    // With the number typed (too early), correcting it is never main.
    expect(leaseStageMain(lease({ status: 'approved', ejar: { number: 'EJ-1' } }), { moveIn: true, moveInWaits: true })).toBeNull();
    expect(leaseStageMain(lease({ status: 'approved', ejar: { number: 'EJ-1' }, can: { ...all, ejar: false } }), { moveIn: true, moveInWaits: true })).toBeNull();
    expect(leaseStageMain(lease({ status: 'active', ejar: { number: 'EJ-1' } }), { moveIn: true, moveInWaits: true })).toBeNull();
    // Where the one-task move-in is not served, the single steps keep their main command.
    expect(leaseStageMain(lease({ status: 'approved', ejar: { number: 'EJ-1' } }), {})).toBe('activate');
    expect(leaseStageMain(lease({ status: 'active' }), {})).toBe('inspection_in');
    // Move-out: secondary on a running lease (collecting rent is the job there), main once the lease has ended.
    const moved = { moved_in_at: '2026-01-01T00:00:00Z' };
    expect(leaseStageMain(lease({ status: 'active', ejar: { number: 'EJ-1' }, ...moved }), { moveOut: true })).toBeNull();
    expect(leaseStageMain(lease({ status: 'ended', ...moved }), { moveOut: true })).toBe('move_out_task');
    expect(leaseStageMain(lease({ status: 'cancelled' }), { moveIn: true })).toBeNull();
    // The single steps «استلام الوحدة» replaces move to «إجراءات أخرى».
    expect(MOVE_IN_SINGLE_STEPS).toEqual(['activate', 'inspection_in', 'move_in']);
  });

  it('never makes ending a running lease, or correcting its Ejar number, the main command', () => {
    const running = lease({ status: 'active', ejar: { number: 'EJ-1' }, moved_in_at: '2026-11-02', inspections: [{ kind: 'move_in', status: 'completed' }] });
    expect(leaseMainAction(running)).toBeNull();
    const active = leaseStages(running)[2].actions;
    expect(active.find((a) => a.kind === 'end')?.available).toBe(true);
    // The Ejar number stays typed or corrected on a running lease, as LeaseDecision allows.
    expect(active.find((a) => a.kind === 'ejar_record')?.available).toBe(true);
  });

  it('says what a command waits for instead of hiding it (W7)', () => {
    const approved = leaseStages(lease({ status: 'approved' }))[1];
    expect(approved.actions.find((a) => a.kind === 'activate')).toMatchObject({ available: false, waiting: ['ينتظر رقم إيجار.', 'Waits for the Ejar number.'] });
    const later = leaseStages(lease({ status: 'draft', moved_in_at: '2026-01-01T00:00:00Z' }))[3];
    expect(later.actions[0]).toMatchObject({ kind: 'move_out', available: false });
    const moveIn = leaseStages(lease({ status: 'active', inspections: [{ kind: 'move_in', status: 'started' }] }))[2].actions.find((a) => a.kind === 'move_in');
    expect(moveIn?.waiting?.[1]).toBe('Waits for the move-in inspection to be completed.');
  });

  it('keeps the same permissions: without approval rights nothing approves', () => {
    const row = lease({ status: 'approved', ejar: { number: 'EJ-1' }, can: { manage: true, approve: false, ejar: false, inspect: false } });
    expect(leaseMainAction(row)).toBeNull();
    expect(leaseStages(row)[1].actions.find((a) => a.kind === 'activate')?.waiting?.[1]).toBe('Needs the lease approval permission.');
  });

  it('ends with cancel before the start and terminate once running', () => {
    expect(leaseEndingAction(lease({ status: 'draft' })).kind).toBe('cancel');
    expect(leaseEndingAction(lease({ status: 'active' }))).toMatchObject({ kind: 'terminate', available: true });
    expect(leaseEndingAction(lease({ status: 'ended' }))).toMatchObject({ kind: 'terminate', available: false });
  });
});

describe('an approved renewal keeps its move-in steps in view (M5, owner UI rule 3)', () => {
  it('shows move-in inspection and move-in greyed with why, never the main command', () => {
    const renewal = lease({ status: 'approved', ejar: 'E-1', renewal_of: { number: 'L-1' } });
    const actions = leaseStages(renewal)[2].actions;
    for (const kind of ['inspection_in', 'move_in']) {
      const a = actions.find((x) => x.kind === kind);
      expect(a?.available).toBe(false);
      expect(a?.waiting?.[1]).toMatch(/renewal continues the tenant/);
    }
    expect(leaseMainAction(renewal)).not.toBe('inspection_in');
    expect(leaseMainAction(renewal)).not.toBe('move_in');
  });
});

describe('rent schedule rows (change 5)', () => {
  it('reads paid, part paid, late with days and upcoming from the server figures', () => {
    expect(dueState({ amount: 100, left: 0, due_on: '2026-11-01' }, '2026-12-06').label[1]).toBe('Paid');
    expect(dueState({ amount: 100, left: 40, due_on: '2026-12-20' }, '2026-12-06').label[1]).toBe('Part paid');
    expect(dueState({ amount: 100, left: 100, due_on: '2026-12-01' }, '2026-12-06')).toMatchObject({ tone: 'danger', late: 5 });
    expect(dueState({ amount: 100, left: 100, due_on: '2027-01-01' }, '2026-12-06').label[1]).toBe('Upcoming');
    expect(dueState({ amount: 100, left: 100, cancelled: true }, '2026-12-06').label[1]).toBe('Cancelled');
  });
});

describe('lease from a vacant unit (change 7) and links', () => {
  it('shows the end date as start plus months', () => {
    expect(leaseEndDay('2026-12-10', '12')).toBe('2027-12-09');
    // Like Postgres: 31 Jan + 1 month is 28 Feb, so the last day is 27 Feb.
    expect(leaseEndDay('2026-01-31', '1')).toBe('2026-02-27');
    expect(leaseEndDay('2026-03-01', '12')).toBe('2027-02-28');
    expect(leaseEndDay('2026-12-10', '0')).toBe('');
    expect(leaseEndDay('', '12')).toBe('');
  });
  it('builds real addresses', () => {
    expect(leaseFromUnitHref('u 1')).toBe('/property-management/leasing?pm-leasing-x-from_unit=u%201');
    expect(personHref('p1', 'tenant')).toBe('/property-management/people?pm-people-x-record=p1&pm-people-x-role=tenant');
    expect(personHref('p1')).toBe('/property-management/people?pm-people-x-record=p1');
    expect(rentLeaseHref('l1', 'r1')).toBe('/property-management/rent?pm-rent-x-lease=l1&pm-rent-x-receipt=r1');
  });
});

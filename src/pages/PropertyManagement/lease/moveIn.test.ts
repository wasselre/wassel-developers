import { describe, expect, it } from 'vitest';
import type { Row } from '@/lib/propertyManagement/api';
import {
  blankMoveInEntry, moveInBlocked, moveInDone, moveInGaps, moveInMoney, moveInNeedsEjar, moveInOpen, moveInPayload, moveInPlan, moveInRefusal,
  moveInRemaining, moveInRemainingWords, moveInWaits, moveInWaitsFor, prefillMoveIn, type MoveInDraft,
} from './moveIn';

const items = [
  { key: 'kitchen', label_ar: 'المطبخ', label_en: 'Kitchen', photo_required: true },
  { key: 'meter', label_ar: 'العداد', label_en: 'Meter', reading: true },
  { key: 'walls', label_ar: 'الجدران', label_en: 'Walls' },
];
const options = (patch: Row = {}, lease: Row = {}): Row => ({
  lease: { id: 'l1', number: 'L-1', status: 'approved', unit: 'U 101', starts_on: '2026-12-10', ends_on: '2027-12-09', ejar_number: 'EJ-1',
    too_early: false, moved_in_at: null, unit_occupied: false, ...lease },
  inspection: null, items, template_missing: false,
  money: { money_on: true, due_now: 0, deposit_unpaid: 0, has_schedule: true },
  can: { start: true, inspect: true, keys: true, collect: true },
  ...patch,
});
const draft = (patch: Partial<MoveInDraft> = {}): MoveInDraft => ({
  at: 'start', keys: true, keysCount: '2', notes: 'All clean',
  entries: {
    kitchen: { ...blankMoveInEntry(), condition: 'good', photo: { id: 'f-1', name: 'k.jpg' } },
    meter: { ...blankMoveInEntry(), condition: 'good', reading: '04512' },
    walls: { ...blankMoveInEntry(), condition: 'fair', note: 'Marks' },
  },
  prefilled: true, receipt: null, ...patch,
});

describe('move-in in one task', () => {
  it('is offered while the lease is approved or running and nobody has moved in', () => {
    expect(moveInOpen({ status: 'approved' })).toBe(true);
    expect(moveInOpen({ status: 'active' })).toBe(true);
    expect(moveInOpen({ status: 'active', moved_in_at: '2026-12-01' })).toBe(false);
    expect(moveInOpen({ status: 'draft' })).toBe(false);
    expect(moveInOpen({ status: 'ended' })).toBe(false);
  });

  it('lists only the steps still to do and names the ones already done', () => {
    expect(moveInRemaining(options())).toEqual(['start', 'inspection', 'keys']);
    const resumed = options({ inspection: { id: 'i', status: 'completed' } }, { status: 'active' });
    expect(moveInRemaining(resumed)).toEqual(['keys']);
    expect(moveInDone(resumed)).toEqual(['start', 'inspection']);
    expect(moveInPlan(options())).toEqual({ steps: ['start', 'inspection', 'keys', 'review'], blocked: null });
  });

  it('saves only the parts this person holds, up to the first left to someone else (BW-MO-3)', () => {
    expect(moveInPlan(options({ can: { start: true, inspect: false, keys: true } }))).toEqual({ steps: ['start'], blocked: 'inspection' });
    expect(moveInPlan(options({ can: { start: true, inspect: true, keys: false } }))).toEqual({ steps: ['start', 'inspection'], blocked: 'keys' });
    expect(moveInPlan(options({ can: { start: false, inspect: true, keys: true } }))).toEqual({ steps: [], blocked: 'start' });
    expect(moveInRemainingWords(options(), 'inspection')[1]).toMatch(/Manage inspections/);
    expect(moveInRemainingWords(options(), 'keys')[1]).toMatch(/Manage leasing/);
  });

  it('stops the start without an Ejar number, pointing to typing it only for its holder', () => {
    const o = options({}, { ejar_number: null });
    expect(moveInPlan(o)).toEqual({ steps: [], blocked: 'start' });
    expect(moveInBlocked(o, 'start', true)?.[1]).toMatch(/Type it/);
    expect(moveInBlocked(o, 'start', false)?.[1]).toMatch(/Record the Ejar number/);
    expect(moveInNeedsEjar(o, true)).toBe(true);
    expect(moveInNeedsEjar(o, false)).toBe(false);
    expect(moveInRemainingWords(o, 'start')[1]).toMatch(/typing the Ejar number/);
    // Without the start key, the permission is said first: the Ejar number is not this person's job then.
    expect(moveInBlocked(options({ can: { start: false } }, { ejar_number: null }), 'start')?.[1]).toMatch(/Approve leases/);
  });

  it('stops the start more than 30 days early, the keys while another tenant is in, the inspection without a checklist', () => {
    expect(moveInBlocked(options({}, { too_early: true }), 'start')?.[1]).toMatch(/more than 30 days/);
    const occupied = options({}, { unit_occupied: true });
    expect(moveInPlan(occupied)).toEqual({ steps: ['start', 'inspection'], blocked: 'keys' });
    expect(moveInBlocked(occupied, 'keys')?.[1]).toMatch(/Another tenant is still living/);
    expect(moveInRemainingWords(occupied, 'keys')[1]).toMatch(/once the tenant still in the unit has moved out/);
    expect(moveInPlan(options({ template_missing: true }))).toEqual({ steps: ['start'], blocked: 'inspection' });
  });

  it('greys the lease page button with who must act on the first remaining step', () => {
    expect(moveInWaitsFor({ status: 'approved' }, { start: false, inspect: true, keys: true })?.[1]).toMatch(/Approve leases/);
    expect(moveInWaitsFor({ status: 'approved' }, { start: true, inspect: false, keys: false })).toBeUndefined();
    expect(moveInWaitsFor({ status: 'active', inspections: [] }, { start: true, inspect: false, keys: true })?.[1]).toMatch(/Manage inspections/);
    expect(moveInWaitsFor({ status: 'active', inspections: [{ kind: 'move_in', status: 'completed' }] }, { start: true, inspect: false, keys: false })?.[1]).toMatch(/Manage leasing/);
  });

  it('finds what the inspection lacks, as the database does', () => {
    const o = options();
    expect(moveInGaps(o, draft().entries)).toEqual([]);
    const gaps = moveInGaps(o, { kitchen: { ...blankMoveInEntry(), condition: 'good' }, meter: { ...blankMoveInEntry(), condition: 'good' } });
    expect(gaps).toEqual([{ item: 'kitchen', need: 'photo' }, { item: 'meter', need: 'reading' }, { item: 'walls', need: 'condition' }]);
    // Not applicable needs neither a photo nor a reading.
    expect(moveInGaps(o, { kitchen: { ...blankMoveInEntry(), condition: 'not_applicable' }, meter: { ...blankMoveInEntry(), condition: 'not_applicable' }, walls: { ...blankMoveInEntry(), condition: 'good' } })).toEqual([]);
    expect(moveInWaits(o, draft({ keys: false }), 'keys', false)).toMatch(/keys are handed/);
    expect(moveInWaits(o, draft({ keysCount: '100' }), 'keys', false)).toMatch(/0 to 99/);
    expect(moveInWaits(o, draft(), 'review', false)).toBeUndefined();
  });

  it('builds one payload with only this person’s steps under the opening’s key', () => {
    const o = options();
    expect(moveInPayload(o, draft(), 'pm-key-1')).toEqual({
      lease_id: 'l1', request_key: 'pm-key-1', start: {},
      inspection: { results: { kitchen: { condition: 'good' }, meter: { condition: 'good', reading: '04512' }, walls: { condition: 'fair', note: 'Marks' } },
        photos: [{ item_key: 'kitchen', file_id: 'f-1' }], notes: 'All clean' },
      keys: { handed: true, count: 2 },
    });
    // A holder of the start and inspection only: the database stops at the keys.
    const partial = moveInPayload(options({ can: { start: true, inspect: true, keys: false } }), draft(), 'k');
    expect(partial.start).toEqual({});
    expect(partial.inspection).toBeDefined();
    expect(partial.keys).toBeUndefined();
    // A running lease with its inspection completed: only the keys, and no count (it lives on the inspection).
    const keysOnly = moveInPayload(options({ inspection: { id: 'i', status: 'completed' } }, { status: 'active' }), draft(), 'k');
    expect(keysOnly).toEqual({ lease_id: 'l1', request_key: 'k', keys: { handed: true } });
  });

  it('keeps an open inspection’s saved results', () => {
    const o = options({ inspection: { id: 'i', status: 'open', results: { meter: { condition: 'good', reading: '9' } }, photos: [{ item_key: 'kitchen', file_id: 'f-old' }] } });
    expect(prefillMoveIn(o).meter).toEqual({ ...blankMoveInEntry(), condition: 'good', reading: '9' });
    expect(moveInGaps(o, { ...prefillMoveIn(o), kitchen: { ...blankMoveInEntry(), condition: 'good' }, walls: { ...blankMoveInEntry(), condition: 'good' } })).toEqual([]);
  });

  it('shows what is unpaid only above zero, and never blocks on it', () => {
    expect(moveInMoney(options())).toBeNull();
    expect(moveInMoney(options({ money: { money_on: true, due_now: 8000, deposit_unpaid: 5000 } }))).toEqual({ dueNow: 8000, deposit: 5000 });
    expect(moveInMoney(options({ money: { money_on: true } }))).toBeNull();
    expect(moveInMoney(options({ money: { money_on: false } }))).toBeNull();
    const due = options({ money: { money_on: true, due_now: 8000, deposit_unpaid: 5000 } });
    expect(moveInPlan(due).blocked).toBeNull();
    expect(moveInWaits(due, draft(), 'review', false)).toBeUndefined();
  });

  it('says the refusals in plain words and takes the person to their step', () => {
    expect(moveInRefusal(new Error('unit_occupied: Another tenant is still in this unit'), null, false)).toMatchObject({ step: 'keys', message: [expect.stringContaining('مستأجر آخر'), expect.stringContaining('Another tenant')] });
    expect(moveInRefusal(new Error('move_in_fields: Unknown move-in step'), null, false)?.message[1]).toMatch(/incomplete/);
    expect(moveInRefusal(new Error('lease_too_early: x'), null, false)?.step).toBe('start');
    expect(moveInRefusal(new Error('ejar_number_required: x'), null, false)?.step).toBe('start');
    const incomplete = moveInRefusal(new Error('inspection_incomplete: photo:kitchen,reading:meter'), options(), false);
    expect(incomplete?.items).toEqual(['kitchen', 'meter']);
    expect(incomplete?.message[1]).toMatch(/Kitchen: add a photo; Meter: write the reading/);
    expect(moveInRefusal(new Error('something_else: x'), null, false)).toBeUndefined();
  });
});

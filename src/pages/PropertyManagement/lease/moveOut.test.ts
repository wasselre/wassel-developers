import { describe, expect, it } from 'vitest';
import type { Row } from '@/lib/propertyManagement/api';
import {
  blankEntry, depositOffered, depositSums, endKind, inspectionGaps, moveOutDone, moveOutOpen, moveOutPayload, moveOutRefusal,
  moveOutSteps, prefillEntries, stepBlocked, stepWaits, suggestedOutcome, type MoveOutDraft,
} from './moveOut';

const items = [
  { key: 'kitchen', label_ar: 'المطبخ', label_en: 'Kitchen', photo_required: true },
  { key: 'meter', label_ar: 'العداد', label_en: 'Meter', reading: true },
  { key: 'walls', label_ar: 'الجدران', label_en: 'Walls' },
];
const options = (patch: Row = {}): Row => ({
  lease: { id: 'l1', number: 'L-1', status: 'active', unit: 'U 101', ends_on: '2027-06-30', moved_out_at: null },
  inspection: null, items, template_missing: false,
  deposit: { money_on: true, held: 5000, settlement: null },
  can: { end: true, keys: true, inspect: true, deposit: true },
  ...patch,
});
const draft = (patch: Partial<MoveOutDraft> = {}): MoveOutDraft => ({
  at: 'end', requestKey: 'pm-key-1', endedOn: '2026-12-08', reason: 'Leaving early', keys: true, keysCount: '2',
  entries: {
    kitchen: { ...blankEntry(), condition: 'damaged', photo: { id: 'f-1', name: 'k.jpg' }, repair: true, title: 'Kitchen — damaged', category: 'carpentry', deduct: '1,200' },
    meter: { ...blankEntry(), condition: 'good', reading: '04512' },
    walls: { ...blankEntry(), condition: 'fair', note: 'Marks' },
  },
  notes: '', outcome: '', propose: true, extras: [], prefilled: true, receipt: null, ...patch,
});

describe('move-out in one task', () => {
  it('ends on or after the last day, terminates before it, and a lease that never started is terminated', () => {
    expect(endKind('active', '2027-06-30', '2027-06-30')).toBe('end');
    expect(endKind('active', '2027-07-02', '2027-06-30')).toBe('end');
    expect(endKind('active', '2026-12-08', '2027-06-30')).toBe('terminate');
    expect(endKind('approved', '2027-07-02', '2027-06-30')).toBe('terminate');
    expect(endKind('active', '2026-12-08', null)).toBe('terminate');
  });

  it('is open while the lease runs or the keys or the move-out inspection are still open', () => {
    expect(moveOutOpen({ status: 'active' })).toBe(true);
    expect(moveOutOpen({ status: 'approved' })).toBe(true);
    expect(moveOutOpen({ status: 'draft' })).toBe(false);
    expect(moveOutOpen({ status: 'ended', moved_out_at: null })).toBe(true);
    expect(moveOutOpen({ status: 'terminated', moved_out_at: '2026-12-01', inspections: [{ kind: 'move_out', status: 'open' }] })).toBe(true);
    expect(moveOutOpen({ status: 'terminated', moved_out_at: '2026-12-01', inspections: [{ kind: 'move_out', status: 'completed' }] })).toBe(false);
  });

  it('lists only the steps still to do, and the deposit only with money on, something held and no live proposal', () => {
    expect(moveOutSteps(options())).toEqual(['end', 'keys', 'inspection', 'deposit', 'review']);
    const resumed = options({ lease: { id: 'l1', status: 'terminated', ended_on: '2026-12-01', moved_out_at: '2026-12-02' } });
    expect(moveOutSteps(resumed)).toEqual(['inspection', 'deposit', 'review']);
    expect(moveOutDone(resumed)).toEqual(['end', 'keys']);
    expect(depositOffered(options({ deposit: { money_on: false, held: null } }))).toBe(false);
    expect(depositOffered(options({ deposit: { money_on: true, held: 0 } }))).toBe(false);
    expect(depositOffered(options({ deposit: { money_on: true, held: 5000, settlement: { id: 's', status: 'proposed' } } }))).toBe(false);
    expect(depositOffered(options({ can: { deposit: false } }))).toBe(false);
    expect(moveOutSteps(options({ inspection: { status: 'completed' } }))).not.toContain('inspection');
  });

  it('says who must do a step this person may not do, and waits there', () => {
    const o = options({ can: { end: false, keys: true, inspect: true, deposit: true } });
    expect(stepBlocked(o, 'end')?.[1]).toMatch(/Approve leases/);
    expect(stepWaits(o, draft(), 'end', false)).toMatch(/Approve leases/);
    expect(stepWaits(o, draft(), 'review', false)).toMatch(/Approve leases/);
    expect(stepBlocked(options({ template_missing: true }), 'inspection')?.[1]).toMatch(/checklist/);
  });

  it('suggests repair when an item goes to maintenance, else ready', () => {
    expect(suggestedOutcome(draft().entries)).toBe('repair');
    expect(suggestedOutcome({ walls: { ...blankEntry(), condition: 'damaged', repair: false } })).toBe('ready');
  });

  it('finds what the inspection lacks, as the database does', () => {
    const o = options();
    expect(inspectionGaps(o, draft().entries, true)).toEqual([]);
    const gaps = inspectionGaps(o, { kitchen: { ...blankEntry(), condition: 'good' }, meter: { ...blankEntry(), condition: 'good' } }, true);
    expect(gaps).toEqual([{ item: 'kitchen', need: 'photo' }, { item: 'meter', need: 'reading' }, { item: 'walls', need: 'condition' }]);
    // Not applicable needs no photo or reading; a deduction without a repair needs a photo as evidence.
    expect(inspectionGaps(o, { kitchen: { ...blankEntry(), condition: 'not_applicable' }, meter: { ...blankEntry(), condition: 'not_applicable' },
      walls: { ...blankEntry(), condition: 'missing', deduct: '300' } }, true)).toEqual([{ item: 'walls', need: 'evidence' }]);
    expect(prefillEntries(options({ inspection: { status: 'open', results: { meter: { condition: 'good', reading: '7' } }, photos: [] } })).meter).toMatchObject({ condition: 'good', reading: '7' });
  });

  it('totals the deductions in halalas and refuses more than is held', () => {
    expect(depositSums(5000, [{ reason: 'a', amount: '1200', evidence: [] }, { reason: 'b', amount: '0.10', evidence: [] }])).toMatchObject({ held: 500000n, total: 120010n, refund: 379990n, over: false });
    expect(depositSums(5000, [{ reason: 'a', amount: '5000.01', evidence: [] }]).over).toBe(true);
    expect(depositSums(5000, [{ reason: 'a', amount: '1.001', evidence: [] }]).total).toBeNull();
    const o = options();
    expect(stepWaits(o, draft({ entries: { ...draft().entries, kitchen: { ...draft().entries.kitchen!, deduct: '6000' } } }), 'deposit', false)).toMatch(/more than the deposit/);
    expect(stepWaits(o, draft({ extras: [{ id: 'x', reason: 'Cleaning', amount: '200', file: null }] }), 'deposit', false)).toMatch(/file that proves/);
  });

  it('builds one payload with only the steps still to do', () => {
    const body = moveOutPayload(options(), draft({ extras: [{ id: 'x', reason: 'Cleaning', amount: '200', file: { id: 'f-2', name: 'r.pdf' } }] }), false);
    expect(body).toEqual({
      lease_id: 'l1', request_key: 'pm-key-1',
      end: { kind: 'terminate', ended_on: '2026-12-08', reason: 'Leaving early' },
      keys: { returned: true, count: 2 },
      inspection: {
        results: { kitchen: { condition: 'damaged' }, meter: { condition: 'good', reading: '04512' }, walls: { condition: 'fair', note: 'Marks' } },
        photos: [{ item_key: 'kitchen', file_id: 'f-1' }], outcome: 'repair',
        repairs: [{ item_key: 'kitchen', title: 'Kitchen — damaged', category: 'carpentry' }],
      },
      deposit: { deductions: [{ reason: 'Kitchen', amount: '1200', evidence: ['f-1'], item_key: 'kitchen' }, { reason: 'Cleaning', amount: '200', evidence: ['f-2'] }] },
    });
    const resumed = options({ lease: { id: 'l1', status: 'ended', moved_out_at: '2026-12-02' } });
    const later = moveOutPayload(resumed, draft({ propose: false, outcome: 'cleaning' }), false);
    expect(Object.keys(later)).toEqual(['lease_id', 'request_key', 'inspection']);
    expect((later.inspection as Row).outcome).toBe('cleaning');
  });

  it('turns refusals into plain words and points at the inspection items', () => {
    const r = moveOutRefusal(new Error('inspection_incomplete: photo:kitchen,reading:meter'), options(), false);
    expect(r?.step).toBe('inspection');
    expect(r?.items).toEqual(['kitchen', 'meter']);
    expect(r?.message[1]).toMatch(/Kitchen: add a photo; Meter: write the reading/);
    expect(moveOutRefusal(new Error('deduction_over: The deductions are more than the 5000 held'), null, true)?.message[0]).toMatch(/أكبر من التأمين/);
    expect(moveOutRefusal(new Error('keys_required: x'), null, false)?.step).toBe('keys');
    expect(moveOutRefusal(new Error('permission_required: pm.leases.approve'), null, false)?.message[1]).not.toMatch(/pm\./);
    expect(moveOutRefusal(new Error('something_else: x'), null, false)).toBeUndefined();
  });
});

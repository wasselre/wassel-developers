import { describe, expect, it } from 'vitest';
import { bulkEditOutcome } from './bulkEditOutcome';

const none = { saved: 0, queued: 0, refused: 0, edited: 0, reason: '' };
const why = 'You do not have permission for this.';

describe('the end of a bulk edit', () => {
  it('stays open, keeps the values and shows no "updated" toast when nothing was saved', () => {
    const allRefused = bulkEditOutcome({ ...none, refused: 3, reason: why }, false);
    expect(allRefused).toEqual({ applied: 0, keepOpen: true, toast: { message: `3 records were not saved: ${why}`, tone: 'error' } });
    const allEdited = bulkEditOutcome({ ...none, edited: 2 }, false);
    expect(allEdited.keepOpen).toBe(true);
    expect(allEdited.applied).toBe(0);
    expect(allEdited.toast?.message).toMatch(/^No records were updated: another user just changed 2/);
    expect(bulkEditOutcome({ ...none, refused: 1, reason: 'ليست لديك صلاحية لهذا الإجراء.' }, true).toast?.message)
      .toBe('لم يُحفظ 1 سجل: ليست لديك صلاحية لهذا الإجراء.');
  });

  it('gives the reason once, without saying "the record was not saved" again', () => {
    const some = bulkEditOutcome({ ...none, saved: 2, refused: 3, edited: 1, reason: why }, false);
    expect(some.keepOpen).toBe(false);
    expect(some.applied).toBe(2);
    expect(some.toast).toEqual({
      message: `Updated 2 records. 3 records were not saved: ${why} 1 skipped because another user changed them; reload to see their edits.`,
      tone: 'error',
    });
    expect(some.toast?.message).not.toMatch(/The record was not saved/);
    const ar = bulkEditOutcome({ ...none, saved: 1, refused: 1, reason: 'ليست لديك صلاحية لهذا الإجراء.' }, true).toast?.message;
    expect(ar).toBe('تم تحديث 1 سجل. لم يُحفظ 1 سجل: ليست لديك صلاحية لهذا الإجراء.');
    expect(ar).not.toMatch(/لم يُحفظ السجل/);
  });

  it('leaves a clean run to the list\'s own "N updated", and tells about records waiting to sync', () => {
    expect(bulkEditOutcome({ ...none, saved: 4 }, false)).toEqual({ applied: 4, keepOpen: false, toast: null });
    expect(bulkEditOutcome({ ...none, saved: 1, queued: 2 }, false)).toEqual({
      applied: 3, keepOpen: false, toast: { message: 'Updated 1 records, 2 queued for sync.', tone: 'info' },
    });
  });
});

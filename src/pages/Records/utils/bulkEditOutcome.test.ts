import { describe, expect, it } from 'vitest';
import { arRecords, bulkEditOutcome, enRecords } from './bulkEditOutcome';

const none = { saved: 0, queued: 0, refused: 0, edited: 0, reason: '' };
const why = 'You do not have permission for this.';
const whyAr = 'ليست لديك صلاحية لهذا الإجراء.';

describe('counting records', () => {
  it('counts in Arabic as Arabic counts', () => {
    expect([1, 2, 3, 10, 11, 99, 100, 103, 111].map((n) => arRecords(n)))
      .toEqual(['سجل واحد', 'سجلان', '3 سجلات', '10 سجلات', '11 سجلاً', '99 سجلاً', '100 سجل', '103 سجلات', '111 سجلاً']);
    expect(arRecords(2, true)).toBe('سجلين');
  });

  it('says "1 record" in English', () => {
    expect([enRecords(1), enRecords(2)]).toEqual(['1 record', '2 records']);
  });
});

describe('the end of a bulk edit', () => {
  it('stays open, keeps the values and shows no "updated" toast when nothing was saved', () => {
    expect(bulkEditOutcome({ ...none, refused: 3, reason: why }, false))
      .toEqual({ applied: 0, keepOpen: true, toast: { message: `3 records were not saved: ${why}`, tone: 'error' } });
    expect(bulkEditOutcome({ ...none, refused: 1, reason: whyAr }, true).toast?.message).toBe(`لم يُحفظ سجل واحد: ${whyAr}`);
    expect(bulkEditOutcome({ ...none, refused: 5, reason: whyAr }, true).toast?.message).toBe(`لم يُحفظ 5 سجلات: ${whyAr}`);
  });

  it('when another user changed every selected record, keeps the values and says what applying again does', () => {
    const allEdited = bulkEditOutcome({ ...none, edited: 2 }, false);
    expect(allEdited.keepOpen).toBe(true);
    expect(allEdited.toast?.message).toBe('No records were updated: another user just changed what you selected. Your values are kept here: apply again to replace their change, or cancel to review it first.');
    expect(bulkEditOutcome({ ...none, edited: 2 }, true).toast?.message).toMatch(/^لم يُحدَّث أي سجل: .*القيم باقية هنا/);
  });

  it('gives the reason once, without saying "the record was not saved" again, and keeps the rest selected', () => {
    const some = bulkEditOutcome({ ...none, saved: 2, refused: 3, edited: 1, reason: why }, false);
    expect(some.keepOpen).toBe(false);
    expect(some.applied).toBe(2);
    expect(some.toast).toEqual({
      message: `Updated 2 records. 3 records were not saved: ${why} 1 record was skipped because another user just changed it; reload to see the changes. The records that were not updated stay selected.`,
      tone: 'error',
    });
    expect(some.toast?.message).not.toMatch(/The record was not saved/);
    const ar = bulkEditOutcome({ ...none, saved: 1, refused: 2, reason: whyAr }, true).toast?.message;
    expect(ar).toBe(`تم تحديث سجل واحد. لم يُحفظ سجلان: ${whyAr} بقيت السجلات التي لم تُحدَّث محددة.`);
    expect(ar).not.toMatch(/لم يُحفظ السجل/);
    expect(bulkEditOutcome({ ...none, saved: 1, edited: 1 }, false).toast?.message)
      .toBe('Updated 1 record. 1 record was skipped because another user just changed it; reload to see the changes. The records that were not updated stay selected.');
  });

  it("leaves a clean run to the list's own \"N updated\", and tells about records waiting to sync", () => {
    expect(bulkEditOutcome({ ...none, saved: 4 }, false)).toEqual({ applied: 4, keepOpen: false, toast: null });
    expect(bulkEditOutcome({ ...none, saved: 1, queued: 2 }, false)).toEqual({
      applied: 3, keepOpen: false, toast: { message: 'Updated 1 record; 2 records are queued for sync.', tone: 'info' },
    });
    expect(bulkEditOutcome({ ...none, queued: 3 }, false).toast?.message).toBe('3 records are saved on this device and queued for sync.');
    expect(bulkEditOutcome({ ...none, queued: 3 }, true).toast?.message).toBe('حُفظ 3 سجلات على الجهاز، وينتظر المزامنة عند توفر الاتصال.');
  });
});

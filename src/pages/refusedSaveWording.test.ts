import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Screens that save records word a save that did not go through with `saveConflictText`, or with
 * `saveRefusalReason` after a subject of their own (src/lib/parties/errors.ts): only a version
 * conflict speaks of another user's edit, and a
 * refusal says why in the person's language. These screens used to call every conflict an edit
 * made elsewhere, or showed the database's English, or asked to try again.
 */
const SCREENS: Record<string, string[]> = {
  'src/components/PreferenceProfileBar.tsx': ['Client was edited elsewhere'],
  'src/pages/Clients/components/tabs/SalesNotesTab.tsx': ['Client was edited elsewhere'],
  'src/lib/clients/preferences.ts': ['Client was edited elsewhere'],
  'src/pages/Chats/components/ProjectsUnitsBrowser.tsx': ['The client was edited elsewhere'],
  'src/pages/Followups/components/CallResultConfirmHost.tsx': ['just edited elsewhere'],
  'src/pages/Followups/FollowUpWorkspacePage.tsx': ['edited by someone else'],
  'src/pages/Followups/components/SuggestedProjectsView.tsx': ['Edited elsewhere — reload and retry'],
  'src/pages/Sales/ManualClientPage.tsx': ["result.message ?? 'Could not create client'"],
  'src/pages/Chats/components/ContactIntakeModal.tsx': ['Could not save the contact — try again'],
  'src/pages/Chats/components/OfficerIntakeModal.tsx': ['Could not save the officer — try again'],
  'src/pages/Clients/components/LogUnansweredRequestModal.tsx': ['Could not save — reload and try again'],
  'src/pages/Chats/components/CompleteWhatsAppFollowupModal.tsx': [],
  'src/pages/Chats/components/LogInteractionModal.tsx': [],
  'src/pages/Followups/components/QuickVisitModal.tsx': ["res.status === 'conflict' && res.message ? res.message"],
  'src/pages/Chats/components/LeadIntakeModal.tsx': ['addToast(result.message ??'],
  'src/pages/Clients/components/AddOptionModal.tsx': [],
  'src/pages/Followups/components/BookingProjectPreferences.tsx': ['or save conflict'],
  'src/pages/Projects/components/UnitsInventory.tsx': ['const { unit } = await saveUnitToClient'],
  'src/pages/Followups/components/QuickAppointmentModal.tsx': ["addToast(isAr ? 'لم يُحفظ الموعد — أعد المحاولة'"],
};

describe('record screens tell a refusal from another user\'s edit', () => {
  for (const [file, retired] of Object.entries(SCREENS)) {
    it(file, () => {
      const source = readFileSync(file, 'utf8');
      expect(source).toMatch(/saveConflictText\(|saveRefusalReason\(/);
      for (const text of retired) expect(source, text).not.toContain(text);
      // A screen that keeps its own words for another user's edit says them only for a version conflict.
      for (const line of source.split('\n').filter((l) => /edited elsewhere|مكان آخر|مستخدم آخر/.test(l))) {
        expect(line, line.trim()).toMatch(/version_mismatch/);
      }
    });
  }

  it('the record form stops a save whose linked create was refused, and says why', () => {
    const form = readFileSync('src/pages/Records/RecordFormPage.tsx', 'utf8');
    const stop = form.indexOf('if (linkedFailure) {');
    expect(stop).toBeGreaterThan(0);
    expect(form.slice(stop, stop + 700)).toMatch(/linkedCreateFailureText\(linkedFailure, createdLinked, isAr\)[\s\S]*return false;/);
    // A client the Save created is named when the record's own save then stops (refused, or changed by another user).
    // The form says it in the standard in-view failure (fail -> FailureInView) rather than a toast.
    expect(form).toContain('fail(saveConflictText(result, isAr) + linkedCreatedClause(createdLinked, isAr));');
    const sameFields = form.indexOf('reload to see their changes before saving.');
    expect(form.slice(sameFields, sameFields + 250)).toContain('+ linkedCreatedClause(createdLinked, isAr)');
    // The stop comes before the record itself is saved.
    expect(stop).toBeLessThan(form.indexOf('const result = await saveRecord(record, { expectedVersion });'));
  });

  it('bulk edit gives the reason once, keeps the modal when nothing was saved, and the list adds no "0 updated"', () => {
    const modal = readFileSync('src/pages/Records/components/BulkEditModal.tsx', 'utf8');
    expect(modal).toContain('saveRefusalReason(firstRefusal, isAr)');
    expect(modal).not.toContain('saveConflictText(');
    expect(modal).toMatch(/if \(outcome\.keepOpen\) \{[\s\S]*?return;/);
    const list = readFileSync('src/pages/Records/RecordListPage.tsx', 'utf8');
    expect(list).toContain("if (count > 0 && !reported) addToast(t('records.bulk_edit_updated', { count }), 'success');");
    // After a partly refused run, the records that were not updated stay selected.
    expect(list).toContain('setSelectedIds(new Set(notUpdatedIds));');
    expect(modal).toContain('[...refused, ...conflicts].map((r) => r.id)');
  });

  it('the follow-up completion and the option saves hand the store\'s outcome to the screen', () => {
    expect(readFileSync('src/pages/Followups/lib/completeFollowup.ts', 'utf8')).toContain("reason: 'conflict', conflict: saveResult");
    const options = readFileSync('src/lib/matching/clientOptions.ts', 'utf8');
    expect(options).not.toContain("reason: 'version_mismatch'");
    expect(options).toContain('conflict: res');
  });
});

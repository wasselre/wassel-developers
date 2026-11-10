import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GROUNDWORK_ERRORS, groundworkError, refusalCode, saveConflictText, saveRefusalReason } from './errors';

const migrations = readdirSync('supabase/migrations').filter((n) => /_shared_groundwork(_[a-z0-9_]+)?\.sql$/.test(n));

describe('shared groundwork refusals', () => {
  it('words every code the migration raises, in Arabic and English', () => {
    // Every groundwork migration, however many later fixes add (seven on 2026-11-10).
    expect(migrations.length).toBeGreaterThanOrEqual(7);
    const sql = migrations.map((m) => readFileSync(`supabase/migrations/${m}`, 'utf8')).join('\n');
    // A code ends at its colon, or at the closing quote when no detail follows (phone_invalid).
    const codes = new Set([...sql.matchAll(/RAISE EXCEPTION '([a-z][a-z0-9_]*)(?::|')/g)].map((m) => m[1]));
    expect(codes.has('phone_invalid') && codes.has('own_handoff') && codes.has('receiver_off') && codes.has('evidence_by_sender')).toBe(true);
    expect(codes.size).toBeGreaterThan(20);
    for (const code of codes) {
      expect(GROUNDWORK_ERRORS[code], code).toBeDefined();
      expect(GROUNDWORK_ERRORS[code][0]).toMatch(/[؀-ۿ]/);
      expect(GROUNDWORK_ERRORS[code][1]).toMatch(/[A-Za-z]/);
    }
  });

  it('reads the code before the colon and leaves other messages as they are', () => {
    expect(refusalCode(new Error('party_duplicate_cr: 1234'))).toBe('party_duplicate_cr');
    expect(groundworkError(new Error('four_eyes_required: x'), false)).toMatch(/a colleague with bank-details permission/);
    expect(groundworkError(new Error('four_eyes_required: x'), true)).toMatch(/زميل لديه صلاحية/);
    expect(groundworkError(new Error('Something else'), false)).toBe('Something else');
    expect(groundworkError(new TypeError('Failed to fetch'), true)).toMatch(/تعذّر الاتصال/);
    expect(groundworkError(new Error('new row for relation "app_parties" violates check constraint "app_parties_city_check"'), false)).toMatch(/too long or not allowed/);
    expect(groundworkError(new Error('duplicate key value violates unique constraint "app_parties_cr"'), false)).toBe('One already exists. Refresh, then open it instead of adding it again.');
    expect(groundworkError(new Error('duplicate key value violates unique constraint "app_parties_cr"'), true)).toMatch(/^يوجد مثله مسبقاً/);
  });
});

describe('a record save that did not go through', () => {
  const refused = (message: string) => ({ kind: 'hard_stop', message });

  it('speaks of another user only for a version conflict', () => {
    expect(saveConflictText({ kind: 'version_mismatch', message: 'version_mismatch: record was edited' }, false)).toMatch(/edited by another user/);
    expect(saveConflictText({ kind: 'version_mismatch' }, true, true)).toMatch(/سجل مرتبط من مستخدم آخر/);
    for (const message of ['Permission required to save this record', 'Permission required: clients.edit', 'Sales record access denied',
      'Active account required', 'file_not_yours: Attach a file you uploaded or can already open', 'Appointment time is required']) {
      expect(saveConflictText(refused(message), false), message).not.toMatch(/another user|elsewhere/);
      expect(saveConflictText(refused(message), true), message).not.toMatch(/مستخدم آخر/);
    }
  });

  it("says why, in the person's language", () => {
    expect(saveConflictText(refused('Permission required to save this record'), false)).toBe('The record was not saved: You do not have permission for this.');
    expect(saveConflictText(refused('Permission required to save this record'), true)).toBe('لم يُحفظ السجل: ليست لديك صلاحية لهذا الإجراء.');
    expect(saveConflictText(refused('Active account required'), false)).toMatch(/account is not active/);
    expect(saveConflictText(refused('file_not_yours: Attach a file you uploaded or can already open'), true)).toMatch(/أرفق ملفاً رفعته بنفسك/);
    expect(saveConflictText(refused('TypeError: Failed to fetch'), false)).toMatch(/Could not connect/);
    expect(saveConflictText(refused('A required update is loading — reload to continue. Your changes are kept in the form.'), true)).toMatch(/يُحمَّل تحديث مطلوب/);
    expect(saveConflictText(refused('The data this save depends on is still loading — try again in a moment.'), false)).toMatch(/still loading/);
    expect(saveConflictText({ kind: 'wedged', message: 'save paused after repeated version conflicts — reload the page to continue' }, true)).toMatch(/توقّف الحفظ/);
  });

  it("keeps a rule's own sentence, inside a sentence in the person's language", () => {
    const ar = saveConflictText(refused('Appointment time is required'), true);
    expect(ar).toMatch(/^لم يُحفظ السجل؛ رفضه النظام\. السبب: /);
    expect(ar).toContain('⁨Appointment time is required⁩');
    expect(saveConflictText(refused('Appointment time is required'), false)).toBe('The record was not saved: the system refused it. Reason: ⁨Appointment time is required⁩');
    expect(saveConflictText(refused(''), false)).toBe('The record was not saved: the system refused it.');
    // A code of another area that has no words yet: its sentence, without the code.
    expect(saveConflictText(refused('sale_needs_evidence: Only a confirmed reservation can be sold'), false))
      .toBe('The record was not saved: the system refused it. Reason: ⁨Only a confirmed reservation can be sold⁩');
  });

  it("words the sales rules a record form can meet, and a hidden client's phone on a linked create", () => {
    const phone = refused('This phone already belongs to a client; open the existing record');
    expect(saveConflictText(phone, false)).toBe("The record was not saved: This phone already belongs to a client; open that record, or ask its owner or a manager if you can't.");
    expect(saveConflictText(phone, false, true)).toBe('A linked record was not saved: This phone belongs to a client who is not in your list; ask their owner or a manager.');
    expect(saveRefusalReason(phone, true, true)).toBe('هذا الرقم مسجّل لعميل ليس في قائمتك؛ اطلب من مسؤوله أو المدير.');
    expect(saveRefusalReason(refused('Choose the appointment project'), false)).toBe("Choose the appointment's project.");
    expect(saveConflictText(refused('Choose the appointment project'), true)).toBe('لم يُحفظ السجل: اختر مشروع الموعد.');
    expect(saveRefusalReason(refused('Choose the appointment client'), true)).toBe('اختر عميل الموعد.');
    expect(saveRefusalReason(refused('Choose the appointment date and time'), false)).toBe("Choose the appointment's date and time.");
    expect(saveRefusalReason(refused('Choose the manual client initial action'), false)).toBe("Choose the client's first action.");
  });

  it('gives the reason alone for a line that already names what was not saved', () => {
    expect(saveRefusalReason(refused('Permission required to save this record'), false)).toBe('You do not have permission for this.');
    expect(saveRefusalReason(refused('Permission required to save this record'), true)).toBe('ليست لديك صلاحية لهذا الإجراء.');
    // It follows a count ("3 records were not saved: …"), so it names no single record.
    expect(saveRefusalReason(refused('Appointment time is required'), false)).toBe('The system refused the save. Reason: ⁨Appointment time is required⁩');
    expect(saveRefusalReason(refused('Appointment time is required'), true)).toBe('رفض النظام الحفظ. السبب: ⁨Appointment time is required⁩');
    expect(saveRefusalReason(refused(''), false)).toBe('The system refused the save.');
    expect(saveRefusalReason({ kind: 'storm_blocked', message: 'conflict_storm_blocked' }, false)).toMatch(/Saving paused/);
    for (const message of ['Permission required to save this record', 'Appointment time is required']) {
      expect(saveRefusalReason(refused(message), false)).not.toMatch(/The record was not saved/);
      expect(saveRefusalReason(refused(message), true)).not.toMatch(/لم يُحفظ السجل/);
    }
  });
});

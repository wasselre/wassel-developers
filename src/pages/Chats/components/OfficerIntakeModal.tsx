import { useState } from 'react';
import { v4 as uuid } from 'uuid';
import { useAppStore } from '@/stores/appStore';
import { StandardForm, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { Overlay } from '@/components/ui/standard/Overlay';
import { saveConflictText } from '@/lib/parties/errors';
import { matchRecordByPhone, phoneFieldSlugs } from '@/lib/haberchat/normalize';

/**
 * "Add as project officer" from an UNLINKED WhatsApp chat (2026-09-02).
 *
 * The counterpart to LeadIntakeModal (a prospect) and ContactIntakeModal (a
 * plain address-book entry). This one is for a PROJECT OFFICER — a developer's
 * or marketer's coordinator we message about client visits (the phone on the
 * receiving end of "Notify officer"). It creates a `project_officers` record
 * with just the name + number; the developer / marketer / projects coverage
 * that makes the officer resolvable for a project is filled in later on the
 * officer's own record page (open it from the «مسؤول مشروع» chip in the chat).
 *
 * Like contacts and advertisers, the chat is linked back by live phone matching
 * — nothing is written onto the chat record here.
 */
export default function OfficerIntakeModal({
  phone,
  suggestedName,
  onClose,
}: {
  phone: string;
  suggestedName: string;
  onClose: () => void;
}) {
  const isAr = useAppStore((s) => s.language === 'ar');
  const models = useAppStore((s) => s.models);
  const records = useAppStore((s) => s.records);
  const saveRecord = useAppStore((s) => s.saveRecord);
  const addToast = useAppStore((s) => s.addToast);

  const [name, setName] = useState(suggestedName);
  const [phoneVal, setPhoneVal] = useState(phone);
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const form = useStandardForm();

  const officersModel = models.find((m) => m.name === 'project_officers') ?? null;

  // Same number already an officer? Say so up front rather than creating a
  // duplicate officer card for the same person.
  const existing = officersModel
    ? matchRecordByPhone(phoneVal, records[officersModel.id] ?? [], phoneFieldSlugs(officersModel))
    : null;
  const existingName = existing ? ((existing.data as Record<string, unknown>).name as string | null) ?? null : null;

  const save = async () => {
    if (!officersModel) {
      addToast(isAr ? 'نموذج مسؤولي المشاريع غير متاح' : 'The Project Officers model is unavailable', 'error');
      return;
    }
    if (!name.trim() || !phoneVal.trim()) {
      addToast(isAr ? 'الاسم ورقم الجوال مطلوبان' : 'Name and phone are required', 'error');
      return;
    }
    setSaving(true);
    const now = new Date().toISOString();
    const res = await saveRecord({
      id: uuid(),
      model_id: officersModel.id,
      data: {
        name: name.trim(),
        phone: phoneVal.trim(),
        notes: notes.trim() || null,
        is_active: true,
      },
      created_at: now,
      updated_at: now,
    });
    setSaving(false);
    if (res.status === 'conflict') {
      addToast(saveConflictText(res, isAr), 'error');
      return;
    }
    addToast(isAr ? 'تمت إضافة مسؤول المشروع' : 'Project officer added', 'success');
    onClose();
  };

  return (
    <Overlay open onClose={onClose} title={isAr ? 'إضافة كمسؤول مشروع' : 'Add as a project officer'} closeBlocked={saving}
      primary={{ label: isAr ? 'حفظ المسؤول' : 'Save officer', busy: saving, onClick: async () => { if (form.check()) await save(); } }}
      secondary={{ label: isAr ? 'إلغاء' : 'Cancel', onClick: onClose, disabledReason: saving ? (isAr ? 'جارٍ الحفظ' : 'Saving') : undefined }}>
      <StandardForm form={form} className="flex flex-col gap-4" onSubmit={() => { void save(); }}>
        <p className="text-sm text-brand-earth">
          {isAr
            ? 'لمسؤول من مطوّر أو مسوّق ننسّق معه زيارات العملاء. سيُحفظ الاسم والرقم الآن؛ المطوّر/المسوّق والمشاريع تُضاف لاحقًا من بطاقة المسؤول.'
            : 'For a developer’s or marketer’s coordinator we arrange client visits with. Saves the name and number now; link the developer/marketer and projects later from the officer’s record.'}
        </p>
        {existing && (
          <p className="rounded-xl bg-(--standard-cream) px-4 py-3 text-base text-brand-shade" role="status">
            {isAr
              ? `هذا الرقم محفوظ بالفعل كمسؤول باسم «${existingName ?? 'بدون اسم'}» — الحفظ سينشئ بطاقة ثانية.`
              : `This number is already an officer named "${existingName ?? 'unnamed'}" — saving will create a second card.`}
          </p>
        )}
        <TextField label={isAr ? 'الاسم' : 'Name'} value={name} onChange={setName} dir="auto" required validate={(value) => (value.trim() ? undefined : isAr ? 'اكتب الاسم' : 'Enter the name')} />
        <TextField label={isAr ? 'رقم الجوال' : 'Phone'} type="tel" dir="ltr" value={phoneVal} onChange={setPhoneVal} required validate={(value) => (value.trim() ? undefined : isAr ? 'اكتب رقم الجوال' : 'Enter the phone number')} />
        <TextField label={isAr ? 'ملاحظات' : 'Notes'} value={notes} onChange={setNotes} dir="auto" textarea rows={2} placeholder={isAr ? 'اختياري — أي مشروع/مطوّر يتبع له' : 'Optional — which project/developer they belong to'} />
      </StandardForm>
    </Overlay>
  );
}

import { useState } from 'react';
import { v4 as uuid } from 'uuid';
import { useAppStore } from '@/stores/appStore';
import { FormRow, StandardForm, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { Overlay } from '@/components/ui/standard/Overlay';
import { saveConflictText } from '@/lib/parties/errors';
import { matchRecordByPhone, phoneFieldSlugs } from '@/lib/haberchat/normalize';

/**
 * "Add new contact" from an UNLINKED WhatsApp chat (2026-08-10).
 *
 * The counterpart to LeadIntakeModal: that one is for a PROSPECT (creates a
 * client and starts the sales follow-up machinery). This one is for everybody
 * else — a supplier, a government contact, a friend of the office — someone we
 * just want the name and number of. It deliberately creates NO follow-up, no
 * task, and no sales-process state: a contact is an address-book entry, not a
 * lead.
 *
 * The chat is linked back by live phone matching (same as advertisers), so
 * nothing is written onto the chat record here.
 */
export default function ContactIntakeModal({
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
  const [company, setCompany] = useState('');
  const [position, setPosition] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const form = useStandardForm();

  const contactsModel = models.find((m) => m.name === 'contacts') ?? null;

  // Same number already in the address book? Say so up front rather than
  // letting the rep create a second card for the same person.
  const existing = contactsModel
    ? matchRecordByPhone(phoneVal, records[contactsModel.id] ?? [], phoneFieldSlugs(contactsModel))
    : null;
  const existingName = existing ? ((existing.data as Record<string, unknown>).name as string | null) ?? null : null;

  const save = async () => {
    if (!contactsModel) {
      addToast(isAr ? 'نموذج جهات الاتصال غير متاح' : 'The Contacts model is unavailable', 'error');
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
      model_id: contactsModel.id,
      data: {
        name: name.trim(),
        phone: phoneVal.trim(),
        company: company.trim() || null,
        position: position.trim() || null,
        notes: notes.trim() || null,
      },
      created_at: now,
      updated_at: now,
    });
    setSaving(false);
    if (res.status === 'conflict') {
      addToast(saveConflictText(res, isAr), 'error');
      return;
    }
    addToast(isAr ? 'تمت إضافة جهة الاتصال' : 'Contact added', 'success');
    onClose();
  };

  return (
    <Overlay open onClose={onClose} title={isAr ? 'إضافة جهة اتصال جديدة' : 'Add a new contact'} closeBlocked={saving}
      primary={{ label: isAr ? 'حفظ جهة الاتصال' : 'Save contact', busy: saving, onClick: async () => { if (form.check()) await save(); } }}
      secondary={{ label: isAr ? 'إلغاء' : 'Cancel', onClick: onClose, disabledReason: saving ? (isAr ? 'جارٍ الحفظ' : 'Saving') : undefined }}>
      <StandardForm form={form} className="flex flex-col gap-4" onSubmit={() => { void save(); }}>
        <p className="text-sm text-brand-earth">
          {isAr
            ? 'لحفظ الاسم والرقم فقط — لشخص ليس عميلاً ولا مكتب عقاري. لن تُنشأ أي مهمة متابعة.'
            : 'Just a name and a number — for someone who is neither a client nor a real-estate office. No follow-up task is created.'}
        </p>
        {existing && (
          <p className="rounded-xl bg-(--standard-cream) px-4 py-3 text-base text-brand-shade" role="status">
            {isAr
              ? `هذا الرقم محفوظ بالفعل باسم «${existingName ?? 'بدون اسم'}» — الحفظ سينشئ بطاقة ثانية.`
              : `This number is already saved as "${existingName ?? 'unnamed'}" — saving will create a second card.`}
          </p>
        )}
        {/* Two boxes a row on a computer (P7.5, owner rule 10); one column on a phone. */}
        <FormRow>
          <TextField label={isAr ? 'الاسم' : 'Name'} value={name} onChange={setName} dir="auto" required validate={(value) => (value.trim() ? undefined : isAr ? 'اكتب الاسم' : 'Enter the name')} />
          <TextField label={isAr ? 'رقم الجوال' : 'Phone'} type="tel" dir="ltr" value={phoneVal} onChange={setPhoneVal} required validate={(value) => (value.trim() ? undefined : isAr ? 'اكتب رقم الجوال' : 'Enter the phone number')} />
        </FormRow>
        <FormRow>
          <TextField label={isAr ? 'الجهة / الشركة' : 'Company'} value={company} onChange={setCompany} dir="auto" optional />
          <TextField label={isAr ? 'المنصب' : 'Position'} value={position} onChange={setPosition} dir="auto" optional />
        </FormRow>
        <TextField label={isAr ? 'ملاحظات' : 'Notes'} value={notes} onChange={setNotes} dir="auto" textarea rows={2} placeholder={isAr ? 'اختياري — من هو ولماذا نحفظ رقمه' : 'Optional — who they are and why we keep the number'} />
      </StandardForm>
    </Overlay>
  );
}

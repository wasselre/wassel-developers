import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/standard/Button';
import { EmptyLine } from '@/components/ui/standard/EmptyLine';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { PhoneField, StandardForm, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { phone as formatPhone } from '@/components/ui/standard/format';
import { icons } from '@/components/ui/standard/icons';
import { Num } from '@/components/ui/standard/Num';
import { Overlay } from '@/components/ui/standard/Overlay';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { useUndoableAction } from '@/components/ui/standard/useUndoableAction';
import { fullPhone } from '@/lib/appSales/colleagueClient';
import { RELATIONSHIPS, personRefusal, personTaken, relationshipLabel, removePerson, savePerson, useClientPeople, type LinkedPerson } from '@/lib/appSales/linkedPeople';
import { ResultNote, TabCard, requestFailureText, useResultLine } from './tabs/tabParts';

const TEXT = {
  ar: {
    title: 'الأشخاص المرتبطون', add: 'إضافة شخص', none: 'لا يوجد أشخاص مرتبطون بهذا العميل.',
    note: 'يرد عليهم موظف، ولا يرد المساعد في محادثاتهم. إن أخفى واتساب الرقم فلن يُعرف الشخص.',
    edit: 'تعديل', remove: 'إزالة', open: 'فتح ملفه', own: 'له ملف خاص به',
    addTitle: 'إضافة شخص مرتبط', editTitle: 'تعديل شخص مرتبط', name: 'الاسم', nameError: 'اكتب اسم الشخص', phone: 'رقم الجوال', phoneError: 'اكتب رقم الجوال كاملاً',
    relation: 'صلته بالعميل', relationError: 'اختر صلته بالعميل', choose: 'اختر', search: 'ابحث عن الصلة', save: 'حفظ الشخص', cancel: 'إلغاء',
    removed: (name: string) => `أزلنا ${name} من الأشخاص المرتبطين`, failed: 'تعذّر تحميل الأشخاص المرتبطين.', retry: 'إعادة المحاولة', close: 'إغلاق',
  },
  en: {
    title: 'Linked people', add: 'Add a person', none: 'No people are linked to this client.',
    note: 'An employee answers them; the assistant stays off in their chats. If WhatsApp hides the number, the person is not recognised.',
    edit: 'Edit', remove: 'Remove', open: 'Open their profile', own: 'Has their own profile',
    addTitle: 'Add a linked person', editTitle: 'Edit a linked person', name: 'Name', nameError: "Enter the person's name", phone: 'Mobile number', phoneError: 'Enter the whole mobile number',
    relation: 'Relationship to the client', relationError: 'Choose the relationship', choose: 'Choose', search: 'Search relationships', save: 'Save person', cancel: 'Cancel',
    removed: (name: string) => `Removed ${name} from the linked people`, failed: 'The linked people could not be loaded.', retry: 'Try again', close: 'Close',
  },
} as const;

/** A choice stands alone, so it starts with a capital; the same word inside a sentence does not. */
const capital = (label: string) => label.charAt(0).toUpperCase() + label.slice(1);

type Editing = { id: string; version: number | null; name: string; phone: string; relationship: string };

/** «الأشخاص المرتبطون» on the client's Profile tab. Reading follows the client; `canEdit` is who may edit the client. */
export default function LinkedPeople({ clientId, isAr, canEdit }: { clientId: string; isAr: boolean; canEdit: boolean }) {
  const t = TEXT[isAr ? 'ar' : 'en'];
  const { status, people, reload } = useClientPeople(clientId);
  const { run } = useUndoableAction();
  const { line, say, clear } = useResultLine();
  const [editing, setEditing] = useState<Editing | null>(null);
  if (status === 'absent' || status === 'loading') return null;

  const words = (error: unknown) => personRefusal(error, isAr) ?? requestFailureText(error, isAr);
  const add = () => setEditing({ id: crypto.randomUUID(), version: null, name: '', phone: '', relationship: '' });
  const remove = async (person: LinkedPerson) => {
    try {
      await run({
        action: async () => { await removePerson(person.id, person.version); reload(); },
        // The removed row stays as history, so taking it back is a new one.
        undo: async () => { try { await savePerson(clientId, crypto.randomUUID(), { name: person.name, phone: `+${person.phone}`, relationship: person.relationship }, null); } catch (error) { say(words(error), 'failed'); } reload(); },
        message: t.removed(person.name),
      });
      clear();
    } catch (error) { say(words(error), 'failed'); reload(); }
  };

  return (
    <TabCard
      id="profile-linked-people"
      className="client-tab__wide"
      title={t.title}
      titleId="linked-people-title"
      actions={canEdit && people.length > 0 ? <Button tone="secondary" icon={<icons.plus />} onClick={add}>{t.add}</Button> : undefined}
    >
      <ResultNote line={line} onClose={clear} closeLabel={t.close} />
      {status === 'failed' ? <EmptyLine message={t.failed} action={{ label: t.retry, onClick: reload }} />
        : people.length === 0 ? <EmptyLine message={t.none} action={canEdit ? { label: t.add, onClick: add } : undefined} />
          : (
            <>
              <p className="client-tab__note">{t.note}</p>
              <ul className="client-tab__list client-tab__divided" data-linked-people={people.length}>
                {people.map((person) => (
                  <li key={person.id} className="flex flex-wrap items-center gap-3">
                    <div className="min-w-[200px] flex-1">
                      <p className="client-tab__text"><b><bdi>{person.name}</bdi></b> · {relationshipLabel(person.relationship, isAr)}</p>
                      <p className="client-tab__meta"><Num>{formatPhone(`+${person.phone}`)}</Num>{person.has_profile && <> · {t.own}</>}</p>
                    </div>
                    <div className="client-tab__card-actions">
                      {person.own_client_id && <Link className="standard-button standard-button--quiet" to={`/model/clients/${person.own_client_id}`}>{t.open}</Link>}
                      {canEdit && <Button tone="quiet" aria-label={`${t.edit}: ${person.name}`} onClick={() => setEditing({ ...person, phone: `+${person.phone}` })}>{t.edit}</Button>}
                      {canEdit && <Button tone="quiet" aria-label={`${t.remove}: ${person.name}`} onClick={() => { void remove(person); }}>{t.remove}</Button>}
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}
      {editing && <PersonForm key={editing.id} clientId={clientId} person={editing} isAr={isAr} words={words} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); clear(); reload(); }} />}
    </TabCard>
  );
}

function PersonForm({ clientId, person, isAr, words, onClose, onSaved }: {
  clientId: string; person: Editing; isAr: boolean; words: (error: unknown) => string; onClose: () => void; onSaved: () => void;
}) {
  const t = TEXT[isAr ? 'ar' : 'en'];
  const form = useStandardForm();
  const [name, setName] = useState(person.name);
  const [phone, setPhone] = useState(person.phone);
  const [relationship, setRelationship] = useState(person.relationship);
  const [relationError, setRelationError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<{ message: string; attempt: number; taken: boolean } | null>(null);
  const save = async (): Promise<boolean> => {
    if (saving) return false;
    setRelationError(relationship ? undefined : t.relationError);
    const number = fullPhone(phone);
    if (!form.check() || !relationship || !number) return false;
    setSaving(true);
    try { await savePerson(clientId, person.id, { name: name.trim(), phone: number, relationship }, person.version); onSaved(); return true; }
    catch (error) { const message = words(error); setFailure((now) => ({ message, attempt: (now?.attempt ?? 0) + 1, taken: personTaken(error) })); return false; }
    finally { setSaving(false); }
  };
  return (
    <Overlay open onClose={onClose} title={person.version === null ? t.addTitle : t.editTitle} closeBlocked={saving}
      primary={{ label: t.save, busy: saving, onClick: async () => { await save(); } }} secondary={{ label: t.cancel, onClick: () => { if (!saving) onClose(); } }}>
      <StandardForm form={form} className="flex flex-col gap-4" onSubmit={() => { void save(); }}>
        {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onRetry={failure.taken ? undefined : async () => { if (!await save()) throw new Error(failure.message); }} onClose={() => setFailure(null)} />}
        <TextField label={t.name} value={name} onChange={setName} maxLength={120} dir="auto" validate={(value) => (value.trim() ? undefined : t.nameError)} required />
        <PhoneField label={t.phone} value={phone} onChange={setPhone} validate={(value) => (fullPhone(value) ? undefined : t.phoneError)} required />
        <div className="flex flex-col gap-1">
          <SearchPicker label={t.relation} options={RELATIONSHIPS.map((value) => ({ value, label: capital(relationshipLabel(value, isAr)) }))} value={relationship}
            onChange={(value) => { setRelationship(value); setRelationError(undefined); }} noRecent placeholder={t.choose} searchPlaceholder={t.search} required />
          {relationError && <p className="standard-field__error" role="alert">{relationError}</p>}
        </div>
      </StandardForm>
    </Overlay>
  );
}

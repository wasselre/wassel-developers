// WhatsApp workspace → Lines → «الخطوط الرسمية»: the business profile customers see on the chosen official number
// (photo, about, description, address, email, websites, category), read from Meta and saved back in place
// (docs/whatsapp/workspace.md "Business profile"). WhatsApp `whatsapp.lines.profile`.
import { useEffect, useState } from 'react';
import { RefreshCw, Save, Undo2 } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { TextField } from '@/components/ui/standard/Field';
import { SelectField } from '@/components/ui/standard/SelectField';
import { FileAdder } from '@/components/ui/standard/FileAdder';
import { LoadingShapes } from '@/components/ui/standard/States';
import { CloudRequestError, loadBusinessProfile, saveBusinessProfile, type CloudBusinessProfile } from '@/lib/whatsappCloud/client';
import { profileFailure, profileProblem, profileVerticals, PROFILE_PICTURE_MAX_BYTES, PROFILE_PICTURE_MIN_PX, type ProfileFailure } from './format';

export interface BusinessProfileServices {
  load: (session: string) => Promise<CloudBusinessProfile>;
  save: (session: string, profile: CloudBusinessProfile, picture: { type: string; data: string } | null) => Promise<CloudBusinessProfile>;
}
const liveServices: BusinessProfileServices = { load: loadBusinessProfile, save: saveBusinessProfile };

/** Two website boxes always, so typing in the second never moves it to the first. */
const padded = (profile: CloudBusinessProfile): CloudBusinessProfile => ({ ...profile, websites: [profile.websites[0] ?? '', profile.websites[1] ?? ''] });
const codeOf = (cause: unknown) => cause instanceof CloudRequestError ? cause.code : null;

function readPicture(file: File): Promise<{ type: string; data: string; url: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const url = String(reader.result ?? '');
      resolve({ type: file.type, data: url.slice(url.indexOf(',') + 1), url });
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/** The picture's size in pixels where the browser can tell; null where it cannot (Meta then judges it). */
async function pictureSize(file: File): Promise<{ width: number; height: number } | null> {
  if (typeof createImageBitmap !== 'function') return null;
  try {
    const bitmap = await createImageBitmap(file);
    const size = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return size;
  } catch {
    return null;
  }
}

export default function BusinessProfileCard({ ar, session, services = liveServices }: { ar: boolean; session: string; services?: BusinessProfileServices }) {
  const t = (en: string, arText: string) => ar ? arText : en;
  const [stored, setStored] = useState<CloudBusinessProfile | null>(null);
  const [draft, setDraft] = useState<CloudBusinessProfile | null>(null);
  const [picture, setPicture] = useState<{ type: string; data: string; url: string } | null>(null);
  const [failure, setFailure] = useState<ProfileFailure | null>(null);
  const [justSaved, setJustSaved] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = async () => {
    setFailure(null); setStored(null); setDraft(null);
    try {
      const profile = await services.load(session);
      setStored(padded(profile)); setDraft(padded(profile));
    } catch (cause) {
      setFailure(profileFailure(codeOf(cause), ar, 'read'));
    }
  };
  useEffect(() => { setPicture(null); setJustSaved(false); void load(); }, [session]); // eslint-disable-line react-hooks/exhaustive-deps

  const change = (patch: Partial<CloudBusinessProfile>) => { setJustSaved(false); setDraft((current) => current ? { ...current, ...patch } : current); };
  const changed = !!draft && !!stored && (picture !== null || JSON.stringify({ ...draft, profile_picture_url: null }) !== JSON.stringify({ ...stored, profile_picture_url: null }));
  const problem = draft ? profileProblem(draft, ar) : null;
  const pictureFailure = (text: string): ProfileFailure => ({ text, retry: false, picture: true });

  const addPicture = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    setJustSaved(false);
    if (!['image/jpeg', 'image/png'].includes(file.type)) { setFailure(pictureFailure(t('Choose a JPG or PNG picture.', 'اختر صورة JPG أو PNG.'))); return; }
    if (file.size > PROFILE_PICTURE_MAX_BYTES) { setFailure(pictureFailure(t('Choose a picture of 3 MB or less.', 'اختر صورة لا يزيد حجمها على 3 ميجابايت.'))); return; }
    const size = await pictureSize(file);
    if (size && (size.width !== size.height || size.width < PROFILE_PICTURE_MIN_PX)) {
      setFailure(pictureFailure(t(`Choose a square picture at least ${PROFILE_PICTURE_MIN_PX} px wide; this one is ${size.width} × ${size.height}.`,
        `اختر صورة مربعة لا يقل عرضها عن ${PROFILE_PICTURE_MIN_PX} بكسل، فهذه ${size.width} × ${size.height}.`)));
      return;
    }
    try {
      setPicture(await readPicture(file));
      setFailure(null);
    } catch {
      setFailure(pictureFailure(t('The picture could not be read. Choose it again.', 'تعذّرت قراءة الصورة. اخترها من جديد.')));
    }
  };

  const undo = () => { if (stored) { setDraft(stored); setPicture(null); setFailure(null); } };

  // Returned to the button, which shows its own spinner and «تم الحفظ» (P1.4, P5.1); a refusal rejects so it shows none.
  const save = async () => {
    if (!draft || problem || !changed) return;
    setSaving(true); setFailure(null);
    try {
      const saved = await services.save(session, draft, picture ? { type: picture.type, data: picture.data } : null);
      setStored(padded(saved)); setDraft(padded(saved)); setPicture(null); setJustSaved(true);
    } catch (cause) {
      setFailure(profileFailure(codeOf(cause), ar, 'save', picture !== null));
      throw cause;
    } finally {
      setSaving(false);
    }
  };

  const shown = picture?.url ?? draft?.profile_picture_url ?? null;
  const blocked = !changed && !justSaved ? t('Nothing has changed', 'لا تغييرات') : changed ? problem ?? undefined : undefined;
  const cardFailure = failure && !failure.picture ? failure : null;
  return <article className="wa-card wa-profile" aria-labelledby="wa-profile-title">
    <div className="wa-card__head">
      <div>
        <h3 id="wa-profile-title" className="wa-card__title">{t('Business profile on WhatsApp', 'ملف النشاط على واتساب')}</h3>
        <p className="wa-card__line">{t('What customers see when they open this number on WhatsApp.', 'ما يراه العملاء حين يفتحون هذا الرقم على واتساب.')}</p>
      </div>
      {draft && <div className="wa-profile__actions">
        {changed && <Button tone="quiet" icon={<Undo2 />} disabled={saving} onClick={undo}>{t('Undo changes', 'تراجع عن التغييرات')}</Button>}
        <Button icon={<Save />} savable disabledReason={blocked} onClick={save}>{t('Save at Meta', 'حفظ لدى ميتا')}</Button>
      </div>}
    </div>
    {cardFailure && <div className="wa-card__head"><p role="alert" className="wa-banner wa-banner--danger">{cardFailure.text}</p>{!draft && cardFailure.retry && <Button tone="secondary" icon={<RefreshCw />} onClick={() => void load()}>{t('Try again', 'إعادة المحاولة')}</Button>}</div>}
    {justSaved && <p role="status" className="wa-card__line">{t('Customers see the change on WhatsApp within minutes.', 'يرى العملاء التغيير على واتساب خلال دقائق.')}</p>}
    {!draft && !failure && <LoadingShapes variant="form" rows={3} label={t("Reading the profile from Meta", 'جارٍ قراءة الملف من ميتا')} />}
    {draft && <div className="wa-profile__body">
      <div className="wa-profile__picture">
        {shown ? <img src={shown} alt={t('Profile picture', 'صورة الملف')} className="wa-profile__image" /> : <span className="wa-profile__image wa-profile__image--empty" aria-hidden="true" />}
        <FileAdder multiple={false} accept="image/jpeg,image/png" label={t('Profile picture', 'صورة الملف')}
          hint={t('JPG or PNG · up to 3 MB · square, at least 640 px', 'JPG أو PNG · حتى 3 ميجابايت · مربعة بعرض 640 بكسل على الأقل')}
          disabledReason={saving ? t('Saving', 'جارٍ الحفظ') : undefined} onAdd={(files) => void addPicture(files)} />
        {picture && <Button tone="quiet" disabled={saving} onClick={() => { setPicture(null); setFailure(null); }}>{t('Keep the current picture', 'إبقاء الصورة الحالية')}</Button>}
        {failure?.picture && <p role="alert" className="wa-profile__error">{failure.text}</p>}
      </div>
      <div className="wa-fields">
        <div className="wa-fields__wide">
          <TextField label={t('About', 'النبذة')} required maxLength={139} value={draft.about} disabled={saving}
            hint={t(`${draft.about.length} of 139 · shown under the name`, `${draft.about.length} من 139 · تظهر تحت الاسم`)} onChange={(value) => change({ about: value })} />
        </div>
        <div className="wa-fields__wide">
          <TextField label={t('Description', 'الوصف')} textarea rows={3} maxLength={512} optional value={draft.description} disabled={saving} onChange={(value) => change({ description: value })} />
        </div>
        <TextField label={t('Address', 'العنوان')} maxLength={256} optional value={draft.address} disabled={saving} onChange={(value) => change({ address: value })} />
        <TextField label={t('Email', 'البريد الإلكتروني')} type="email" dir="ltr" maxLength={128} optional value={draft.email} disabled={saving} onChange={(value) => change({ email: value })} />
        {[0, 1].map((i) => <TextField key={i} label={i === 0 ? t('Website', 'الموقع الإلكتروني') : t('Second website', 'موقع إلكتروني آخر')} type="url" dir="ltr" maxLength={256} optional
          placeholder="https://" value={draft.websites[i] ?? ''} disabled={saving}
          onChange={(value) => change({ websites: draft.websites.map((w, n) => n === i ? value : w) })} />)}
        <SelectField label={t('Category', 'التصنيف')} value={draft.vertical} disabled={saving} options={profileVerticals(ar, stored?.vertical ?? '')} onChange={(value) => change({ vertical: value })} />
      </div>
    </div>}
  </article>;
}

// WhatsApp workspace → Lines → «الخطوط الرسمية»: the business profile customers see on the chosen official number
// (photo, about, description, address, email, websites, category), read from Meta and saved back in place
// (docs/whatsapp/workspace.md "Business profile"). WhatsApp `whatsapp.lines.profile`.
import { useEffect, useState } from 'react';
import { RefreshCw, Save } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { TextField } from '@/components/ui/standard/Field';
import { SelectField } from '@/components/ui/standard/SelectField';
import { FileAdder } from '@/components/ui/standard/FileAdder';
import { LoadingShapes } from '@/components/ui/standard/States';
import { loadBusinessProfile, saveBusinessProfile, type CloudBusinessProfile } from '@/lib/whatsappCloud/client';
import { profileProblem, profileVerticals, PROFILE_PICTURE_MAX_BYTES } from './format';

export interface BusinessProfileServices {
  load: (session: string) => Promise<CloudBusinessProfile>;
  save: (session: string, profile: CloudBusinessProfile, picture: { type: string; data: string } | null) => Promise<CloudBusinessProfile>;
}
const liveServices: BusinessProfileServices = { load: loadBusinessProfile, save: saveBusinessProfile };

/** Two website boxes always, so typing in the second never moves it to the first. */
const padded = (profile: CloudBusinessProfile): CloudBusinessProfile => ({ ...profile, websites: [profile.websites[0] ?? '', profile.websites[1] ?? ''] });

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

export default function BusinessProfileCard({ ar, session, services = liveServices }: { ar: boolean; session: string; services?: BusinessProfileServices }) {
  const t = (en: string, arText: string) => ar ? arText : en;
  const [stored, setStored] = useState<CloudBusinessProfile | null>(null);
  const [draft, setDraft] = useState<CloudBusinessProfile | null>(null);
  const [picture, setPicture] = useState<{ type: string; data: string; url: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = async () => {
    setError(null); setStored(null); setDraft(null);
    try {
      const profile = await services.load(session);
      setStored(padded(profile)); setDraft(padded(profile));
    } catch (cause) {
      setError(cause instanceof Error && cause.message ? t(`Meta's profile could not be read: ${cause.message}`, 'تعذّرت قراءة الملف من ميتا. أعد المحاولة بعد قليل.') : t("Meta's profile could not be read.", 'تعذّرت قراءة الملف من ميتا.'));
    }
  };
  useEffect(() => { setPicture(null); setNotice(null); void load(); }, [session]); // eslint-disable-line react-hooks/exhaustive-deps

  const change = (patch: Partial<CloudBusinessProfile>) => { setNotice(null); setDraft((current) => current ? { ...current, ...patch } : current); };
  const changed = !!draft && !!stored && (picture !== null || JSON.stringify({ ...draft, profile_picture_url: null }) !== JSON.stringify({ ...stored, profile_picture_url: null }));
  const problem = draft ? profileProblem(draft, ar) : null;

  const addPicture = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    if (!['image/jpeg', 'image/png'].includes(file.type)) { setError(t('The picture must be JPG or PNG.', 'الصورة يجب أن تكون JPG أو PNG.')); return; }
    if (file.size > PROFILE_PICTURE_MAX_BYTES) { setError(t('The picture must be at most 3 MB.', 'حجم الصورة يجب ألا يزيد على 3 ميجابايت.')); return; }
    setError(null); setNotice(null);
    setPicture(await readPicture(file));
  };

  const save = async () => {
    if (!draft || problem) return;
    setSaving(true); setError(null); setNotice(null);
    try {
      const saved = await services.save(session, draft, picture ? { type: picture.type, data: picture.data } : null);
      setStored(padded(saved)); setDraft(padded(saved)); setPicture(null);
      setNotice(t('Saved at Meta. Customers see it on WhatsApp within minutes.', 'حُفظ لدى ميتا، ويظهر للعملاء على واتساب خلال دقائق.'));
    } catch (cause) {
      setError(cause instanceof Error && cause.message ? t(`Meta did not save the profile: ${cause.message}`, 'لم تحفظ ميتا الملف. راجع الحقول ثم أعد المحاولة.') : t('Meta did not save the profile.', 'لم تحفظ ميتا الملف.'));
    } finally {
      setSaving(false);
    }
  };

  const shown = picture?.url ?? draft?.profile_picture_url ?? null;
  return <article className="wa-card wa-profile" aria-labelledby="wa-profile-title">
    <div className="wa-card__head">
      <div>
        <h3 id="wa-profile-title" className="wa-card__title">{t('Business profile on WhatsApp', 'ملف النشاط على واتساب')}</h3>
        <p className="wa-card__line">{t('What customers see when they open this number on WhatsApp.', 'ما يراه العملاء حين يفتحون هذا الرقم على واتساب.')}</p>
      </div>
      {draft && <Button icon={<Save />} disabledReason={saving ? t('Saving', 'جارٍ الحفظ') : !changed ? t('Nothing has changed', 'لا تغييرات') : problem ?? undefined} onClick={() => void save()}>{t('Save at Meta', 'حفظ لدى ميتا')}</Button>}
    </div>
    {error && <div className="wa-card__head"><p role="alert" className="wa-banner wa-banner--danger">{error}</p>{!draft && <Button tone="secondary" icon={<RefreshCw />} onClick={() => void load()}>{t('Try again', 'إعادة المحاولة')}</Button>}</div>}
    {notice && <p role="status" className="wa-banner wa-banner--done">{notice}</p>}
    {!draft && !error && <LoadingShapes variant="form" rows={3} label={t("Reading the profile from Meta", 'جارٍ قراءة الملف من ميتا')} />}
    {draft && <div className="wa-profile__body">
      <div className="wa-profile__picture">
        {shown ? <img src={shown} alt={t('Profile picture', 'صورة الملف')} className="wa-profile__image" /> : <span className="wa-profile__image wa-profile__image--empty" aria-hidden="true" />}
        <FileAdder multiple={false} accept="image/jpeg,image/png" label={t('Profile picture', 'صورة الملف')}
          hint={t('JPG or PNG · up to 3 MB · square, at least 640 px', 'JPG أو PNG · حتى 3 ميجابايت · مربعة بعرض 640 بكسل على الأقل')}
          disabledReason={saving ? t('Saving', 'جارٍ الحفظ') : undefined} onAdd={(files) => void addPicture(files)} />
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
        <SelectField label={t('Category', 'التصنيف')} value={draft.vertical} disabled={saving} options={profileVerticals(ar)} onChange={(value) => change({ vertical: value })} />
      </div>
      {problem && changed && <p className="wa-card__line" role="note">{problem}</p>}
    </div>}
  </article>;
}

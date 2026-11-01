/**
 * Settings → Company profile. The facts every customer-facing page and document
 * reads: names, logo, stamp, contact details, commercial registration and brand
 * colour. Opened by company.profile.manage (PAGE_GRANTS, the route and the database
 * all check that one key); the rest of the app reads the row, never edits it.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { Building2, ImageUp, RefreshCw, Save, Trash2 } from 'lucide-react';
import { Button, Field, Panel, inputClass, useIsAr } from '@/pages/Settings/Workspaces/ui';
import {
  COMPANY_FILE_MAX_BYTES, companyLogoUrl, companyStampUrl, getCompanyProfile, saveCompanyProfile, uploadCompanyFile,
} from '@/lib/companyProfile/client';
import { companyDisplayName, companyPrimaryColor, type CompanyProfile } from '@/lib/companyProfile/format';

export interface CompanyProfileApi {
  get: () => Promise<CompanyProfile>;
  save: (profile: CompanyProfile) => Promise<CompanyProfile>;
  upload: (kind: 'logo' | 'stamp', file: File) => Promise<string>;
  stampUrl: (path: string) => Promise<string>;
  logoUrl: (profile: Pick<CompanyProfile, 'logo_path'>) => string | null;
}
/** The live calls; local QA injects synthetic ones. */
const realApi: CompanyProfileApi = { get: getCompanyProfile, save: saveCompanyProfile, upload: uploadCompanyFile, stampUrl: companyStampUrl, logoUrl: companyLogoUrl };

type TextKey = 'display_name_ar' | 'display_name_en' | 'legal_name_ar' | 'legal_name_en' | 'website' | 'support_phone'
  | 'support_email' | 'address_ar' | 'address_en' | 'commercial_registration' | 'primary_color';

export default function CompanyProfilePage({ api = realApi }: { api?: CompanyProfileApi }) {
  const isAr = useIsAr();
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const [saved, setSaved] = useState<CompanyProfile | null>(null);
  const [form, setForm] = useState<CompanyProfile | null>(null);
  const [stampUrl, setStampUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = async () => {
    setError('');
    try { const row = await api.get(); setSaved(row); setForm(row); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const stampPath = form?.stamp_path ?? null;
  useEffect(() => {
    setStampUrl(null);
    if (!stampPath) return;
    let live = true;
    api.stampUrl(stampPath)
      .then((url) => { if (live) setStampUrl(url); })
      .catch((e: unknown) => { console.error('[companyProfile] could not open the stamp', e); });
    return () => { live = false; };
  }, [stampPath, api]);

  const header = (
    <div className="flex items-center gap-3 mb-6">
      <div className="w-12 h-12 rounded-2xl bg-charcoal/5 flex items-center justify-center"><Building2 size={24} className="text-charcoal/60" /></div>
      <div>
        <h1 className="text-2xl font-bold text-chocolate">{t('ملف الشركة', 'Company profile')}</h1>
        <p className="text-sm text-charcoal/50">{t('ما يراه عملاؤكم في الروابط والنماذج والمستندات والرسائل.', 'What your customers see on links, forms, documents and messages.')}</p>
      </div>
    </div>
  );

  if (!form || !saved) {
    return <div className="max-w-4xl">{header}
      {error ? <><p role="alert" className="text-sm text-red-700 mb-3">{error}</p>
        <Button tone="secondary" onClick={() => void load()}><RefreshCw size={15} />{t('إعادة المحاولة', 'Retry')}</Button></>
        : <p className="text-sm text-charcoal/50">{t('جارٍ التحميل…', 'Loading…')}</p>}
    </div>;
  }

  const canEdit = form.can_edit;
  const dirty = JSON.stringify(form) !== JSON.stringify(saved);
  const set = (patch: Partial<CompanyProfile>) => { setForm({ ...form, ...patch }); setNotice(''); };
  const text = (key: TextKey, label: string, props: { dir?: 'ltr' | 'rtl'; maxLength: number; inputMode?: 'email' | 'tel' | 'url'; placeholder?: string }): ReactNode => (
    <Field label={label}>
      <input className={inputClass} value={form[key]} disabled={!canEdit} {...props} onChange={(e) => set({ [key]: e.target.value } as Partial<CompanyProfile>)} />
    </Field>
  );
  const upload = async (kind: 'logo' | 'stamp', file: File | undefined) => {
    if (!file) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const path = await api.upload(kind, file);
      set(kind === 'logo' ? { logo_path: path } : { stamp_path: path });
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e);
      const limit = Math.round(COMPANY_FILE_MAX_BYTES / (1024 * 1024));
      setError(reason === 'unsupported_type' ? t('اختر صورة PNG أو JPEG.', 'Choose a PNG or JPEG image.')
        : reason === 'too_large' ? t(`الحد الأقصى لحجم الصورة ${limit} ميجابايت.`, `The image must be under ${limit} MB.`) : reason);
    } finally { setBusy(false); }
  };
  const save = async () => {
    setBusy(true); setError(''); setNotice('');
    try { const row = await api.save(form); setSaved(row); setForm(row); setNotice(t('تم حفظ ملف الشركة.', 'Company profile saved.')); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };

  const logoUrl = api.logoUrl(form);
  const previewName = companyDisplayName(form, isAr ? 'ar' : 'en');
  const fileButton = (label: string, accept: string, kind: 'logo' | 'stamp') => (
    <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-semibold bg-white border border-sand cursor-pointer">
      <ImageUp size={15} />{label}
      <input type="file" accept={accept} className="sr-only" disabled={busy} onChange={(e) => { void upload(kind, e.target.files?.[0]); e.target.value = ''; }} />
    </label>
  );

  return <div className="max-w-4xl">
    {header}
    {error && <p role="alert" className="text-sm bg-red-50 border border-red-200 text-red-700 rounded-xl px-4 py-3 mb-4">{error}</p>}
    {notice && !error && <p role="status" className="text-sm text-copper mb-4">{notice}</p>}
    {!canEdit && <p className="text-xs text-charcoal/55 mb-4">{t('للاطلاع فقط.', 'Read only.')}</p>}

    <Panel title={t('الاسم', 'Names')} hint={t('الاسم التجاري يظهر للعملاء، والاسم النظامي في السياسات والمستندات.', 'Customers see the display name; policies and documents use the legal name.')}>
      <div className="grid md:grid-cols-2 gap-3">
        {text('display_name_ar', t('الاسم التجاري بالعربية', 'Display name in Arabic'), { maxLength: 120 })}
        {text('display_name_en', t('الاسم التجاري بالإنجليزية', 'Display name in English'), { dir: 'ltr', maxLength: 120 })}
        {text('legal_name_ar', t('الاسم النظامي بالعربية', 'Legal name in Arabic'), { maxLength: 250 })}
        {text('legal_name_en', t('الاسم النظامي بالإنجليزية', 'Legal name in English'), { dir: 'ltr', maxLength: 250 })}
      </div>
    </Panel>

    <Panel title={t('الشعار والختم', 'Logo and stamp')} hint={t('الشعار عام ويظهر في صفحات العملاء. الختم خاص بفريقكم ولا يصل إليه أحد دون تسجيل الدخول.', 'The logo is public and shows on customer pages. The stamp stays private to your team.')}>
      <div className="grid md:grid-cols-2 gap-4">
        <div>
          <p className="text-xs font-semibold text-charcoal/70 mb-1.5">{t('الشعار', 'Logo')}</p>
          {logoUrl
            ? <div className="rounded-xl border border-sand bg-white p-3 flex items-center justify-center h-28"><img src={logoUrl} alt={t('الشعار', 'Logo')} className="max-h-24 max-w-full object-contain" /></div>
            : <p className="text-xs text-charcoal/50 h-28 flex items-center justify-center rounded-xl border border-dashed border-sand">{t('لا يوجد شعار', 'No logo')}</p>}
          {canEdit && <div className="flex flex-wrap gap-2 mt-2">
            {fileButton(t('رفع الشعار', 'Upload logo'), 'image/png,image/jpeg,image/webp', 'logo')}
            {form.logo_path && <Button tone="danger" onClick={() => set({ logo_path: null })}><Trash2 size={15} />{t('إزالة', 'Remove')}</Button>}
          </div>}
        </div>
        <div>
          <p className="text-xs font-semibold text-charcoal/70 mb-1.5">{t('الختم', 'Stamp')}</p>
          {stampUrl
            ? <div className="rounded-xl border border-sand bg-white p-3 flex items-center justify-center h-28"><img src={stampUrl} alt={t('الختم', 'Stamp')} className="max-h-24 max-w-full object-contain" /></div>
            : <p className="text-xs text-charcoal/50 h-28 flex items-center justify-center rounded-xl border border-dashed border-sand">{t('لا يوجد ختم', 'No stamp')}</p>}
          {canEdit && <div className="flex flex-wrap gap-2 mt-2">
            {fileButton(t('رفع الختم', 'Upload stamp'), 'image/png,image/jpeg', 'stamp')}
            {form.stamp_path && <Button tone="danger" onClick={() => set({ stamp_path: null })}><Trash2 size={15} />{t('إزالة', 'Remove')}</Button>}
          </div>}
        </div>
      </div>
    </Panel>

    <Panel title={t('بيانات التواصل', 'Contact details')} hint={t('تظهر في سياسة الخصوصية وتذييل المستندات.', 'Shown on the privacy policy and in document footers.')}>
      <div className="grid md:grid-cols-3 gap-3 mb-3">
        {text('website', t('الموقع الإلكتروني', 'Website'), { dir: 'ltr', maxLength: 200, inputMode: 'url', placeholder: 'https://' })}
        {text('support_phone', t('هاتف الدعم', 'Support phone'), { dir: 'ltr', maxLength: 40, inputMode: 'tel' })}
        {text('support_email', t('بريد الدعم', 'Support email'), { dir: 'ltr', maxLength: 200, inputMode: 'email' })}
      </div>
      <div className="grid md:grid-cols-2 gap-3">
        {text('address_ar', t('العنوان بالعربية', 'Address in Arabic'), { maxLength: 500 })}
        {text('address_en', t('العنوان بالإنجليزية', 'Address in English'), { dir: 'ltr', maxLength: 500 })}
      </div>
    </Panel>

    <Panel title={t('البيانات النظامية والهوية', 'Legal facts and identity')}>
      <div className="grid md:grid-cols-2 gap-3 items-end">
        {text('commercial_registration', t('السجل التجاري', 'Commercial registration'), { dir: 'ltr', maxLength: 40 })}
        <div className="grid gap-1.5 text-xs font-semibold text-charcoal/70">
          <span>{t('اللون الأساسي للهوية', 'Primary brand colour')}</span>
          <div className="flex gap-2 items-center">
            <input type="color" aria-label={t('اختيار اللون', 'Pick a colour')} className="h-10 w-12 rounded-lg border border-sand bg-white p-1" disabled={!canEdit}
              value={companyPrimaryColor(form)} onChange={(e) => set({ primary_color: e.target.value.toUpperCase() })} />
            <input className={inputClass} dir="ltr" maxLength={7} placeholder="#000000" aria-label={t('رمز اللون', 'Colour code')} disabled={!canEdit}
              value={form.primary_color} onChange={(e) => set({ primary_color: e.target.value })} />
          </div>
        </div>
      </div>
      <div className="mt-4 rounded-xl border border-sand bg-white p-4 flex items-center gap-3" aria-label={t('معاينة', 'Preview')}>
        {logoUrl && <img src={logoUrl} alt="" className="h-10 max-w-40 object-contain" />}
        <span className="font-bold" style={{ color: companyPrimaryColor(form) }}>{previewName || t('اسم الشركة', 'Company name')}</span>
      </div>
    </Panel>

    {canEdit && <div className="sticky bottom-3 flex gap-2 justify-end">
      <Button tone="secondary" disabled={!dirty || busy} onClick={() => { setForm(saved); setNotice(''); setError(''); }}>{t('تراجع', 'Discard')}</Button>
      <Button disabled={!dirty || busy} onClick={() => void save()}><Save size={15} />{busy ? t('جارٍ الحفظ…', 'Saving…') : t('حفظ', 'Save')}</Button>
    </div>}
  </div>;
}

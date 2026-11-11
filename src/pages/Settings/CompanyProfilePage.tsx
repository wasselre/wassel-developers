/**
 * Settings → Company profile. The facts every customer-facing page and document
 * reads: names, logo, stamp, contact details, commercial registration and brand
 * colour. Opened by company.profile.manage (PAGE_GRANTS, the route and the database
 * all check that one key); the rest of the app reads the row, never edits it.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { Building2, ImageUp, LoaderCircle, RefreshCw, Save, Trash2 } from 'lucide-react';
import { useIsAr } from '@/pages/Settings/Workspaces/ui';
import {
  COMPANY_FILE_MAX_BYTES, companyLogoUrl, companyStampUrl, getCompanyProfile, uploadCompanyFile,
} from '@/lib/companyProfile/client';
import { saveCompanyBilling } from '@/lib/setup/client';
import { companyDisplayName, companyPrimaryColor, type CompanyProfile } from '@/lib/companyProfile/format';
import { SetupField, setupButtonClass, setupPanelClass, setupSecondaryButtonClass } from '@/pages/Setup/ui';

export interface CompanyProfileApi {
  get: () => Promise<CompanyProfile>;
  save: (profile: CompanyProfile) => Promise<CompanyProfile>;
  upload: (kind: 'logo' | 'stamp', file: File) => Promise<string>;
  stampUrl: (path: string) => Promise<string>;
  logoUrl: (profile: Pick<CompanyProfile, 'logo_path'>) => string | null;
}
/** The live calls; local QA injects synthetic ones. */
const realApi: CompanyProfileApi = { get: getCompanyProfile, save: saveCompanyBilling, upload: uploadCompanyFile, stampUrl: companyStampUrl, logoUrl: companyLogoUrl };

type TextKey = 'display_name_ar' | 'display_name_en' | 'legal_name_ar' | 'legal_name_en' | 'website' | 'support_phone'
  | 'support_email' | 'address_ar' | 'address_en' | 'commercial_registration' | 'vat_number' | 'primary_color';

function Panel({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return <section className={`${setupPanelClass} mb-5`}>
    <h2 className="text-xl font-bold text-[#302820]">{title}</h2>
    {hint && <p className="mt-1 text-base leading-7 text-[#6B4226]">{hint}</p>}
    <div className="mt-4">{children}</div>
  </section>;
}

function Button({ children, onClick, disabled, tone = 'primary', live = false }: {
  children: ReactNode; onClick: () => void; disabled?: boolean; tone?: 'primary' | 'secondary'; live?: boolean;
}) {
  return <button type="button" onClick={onClick} disabled={disabled} aria-live={live ? 'polite' : undefined}
    className={`${tone === 'primary' ? `${setupButtonClass} bg-[#6B4226] text-[#F8F5E9] shadow-none hover:bg-[#302820]` : setupSecondaryButtonClass} w-full sm:w-auto`}>
    {children}
  </button>;
}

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

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 2000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const header = (
    <div className="mb-6 flex items-center gap-3">
      <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#E8D9C0]"><Building2 size={24} className="text-[#B8734F]" aria-hidden="true" /></div>
      <div>
        <h1 className="text-2xl font-bold text-[#302820] sm:text-3xl">{t('ملف الشركة', 'Company profile')}</h1>
        <p className="text-base leading-7 text-[#6B4226]">{t('ما يراه عملاؤكم في الروابط والنماذج والمستندات والرسائل.', 'What your customers see on links, forms, documents and messages.')}</p>
      </div>
    </div>
  );

  if (!form || !saved) {
    return <div className="max-w-4xl">{header}
      {error ? <><p role="alert" className="mb-3 rounded-xl border border-[#8E2F22] bg-[#F6DED8] p-4 text-base text-[#8E2F22]">{error}</p>
        <Button tone="secondary" onClick={() => void load()}><RefreshCw size={20} aria-hidden="true" />{t('إعادة المحاولة', 'Retry')}</Button></>
        : <div className={setupPanelClass} aria-label={t('جارٍ التحميل…', 'Loading…')}><div className="h-7 w-48 rounded-lg bg-[#E8D9C0]" /><div className="mt-6 h-16 rounded-xl bg-[#E8D9C0]" /></div>}
    </div>;
  }

  const canEdit = form.can_edit;
  const dirty = JSON.stringify(form) !== JSON.stringify(saved);
  const set = (patch: Partial<CompanyProfile>) => { setForm({ ...form, ...patch }); setNotice(''); };
  const text = (key: TextKey, label: string, props: { dir?: 'ltr' | 'rtl'; maxLength: number; inputMode?: 'email' | 'tel' | 'url' | 'numeric'; placeholder?: string }): ReactNode => (
    <SetupField id={`company-profile-${key}`} label={label} value={form[key]} disabled={!canEdit || busy} {...props}
      onChange={(e) => set({ [key]: e.target.value } as Partial<CompanyProfile>)} />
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
      setError(reason === 'unsupported_type' ? t('اختر صورة PNG أو JPEG. لم يتغير الملف؛ أعد المحاولة بصورة مناسبة.', 'Choose a PNG or JPEG image. The file was not changed; try a suitable image.')
        : reason === 'too_large' ? t(`حجم الصورة أكبر من ${limit} ميجابايت. لم يتغير الملف؛ اختر صورة أصغر.`, `The image is over ${limit} MB. The file was not changed; choose a smaller image.`)
          : t('لم يُرفع الملف. بياناتك ما زالت هنا؛ أعد المحاولة.', 'The file was not uploaded. Your details are still here; try again.'));
    } finally { setBusy(false); }
  };
  const save = async () => {
    setBusy(true); setError(''); setNotice('');
    try { const row = await api.save(form); setSaved(row); setForm(row); setNotice(t('تم حفظ ملف الشركة.', 'Company profile saved.')); }
    catch { setError(t('لم يُحفظ ملف الشركة. راجع البيانات والاتصال؛ ما كتبته ما زال هنا.', 'The company profile was not saved. Check the details and your connection; your entries are still here.')); }
    finally { setBusy(false); }
  };

  const logoUrl = api.logoUrl(form);
  const previewName = companyDisplayName(form, isAr ? 'ar' : 'en');
  const fileButton = (label: string, accept: string, kind: 'logo' | 'stamp') => (
    <label className={setupSecondaryButtonClass}>
      {busy ? <LoaderCircle size={20} className="animate-spin" aria-hidden="true" /> : <ImageUp size={20} aria-hidden="true" />}{label}
      <input type="file" accept={accept} className="sr-only" disabled={busy} onChange={(e) => { void upload(kind, e.target.files?.[0]); e.target.value = ''; }} />
    </label>
  );

  return <div className="max-w-4xl">
    {header}
    {error && <div className="mb-4 rounded-xl border border-[#8E2F22] bg-[#F6DED8] p-4 text-base text-[#8E2F22]" role="alert"><p>{error}</p><Button tone="secondary" onClick={() => void save()}>{t('إعادة المحاولة', 'Try again')}</Button></div>}
    {!canEdit && <p className="mb-4 text-base text-[#6B4226]">{t('للاطلاع فقط. اطلب من مدير النظام صلاحية التعديل.', 'Read only. Ask a system administrator for edit access.')}</p>}

    <Panel title={t('الاسم', 'Names')} hint={t('الاسم التجاري يظهر للعملاء، والاسم النظامي في السياسات والمستندات.', 'Customers see the display name; policies and documents use the legal name.')}>
      <div className="grid gap-3 md:grid-cols-2">
        {text('display_name_ar', t('الاسم التجاري بالعربية', 'Display name in Arabic'), { maxLength: 120 })}
        {text('display_name_en', t('الاسم التجاري بالإنجليزية', 'Display name in English'), { dir: 'ltr', maxLength: 120 })}
        {text('legal_name_ar', t('الاسم النظامي بالعربية', 'Legal name in Arabic'), { maxLength: 250 })}
        {text('legal_name_en', t('الاسم النظامي بالإنجليزية', 'Legal name in English'), { dir: 'ltr', maxLength: 250 })}
      </div>
    </Panel>

    <Panel title={t('الشعار والختم', 'Logo and stamp')} hint={t('الشعار عام ويظهر في صفحات العملاء. الختم خاص بفريقكم ولا يصل إليه أحد دون تسجيل الدخول.', 'The logo is public and shows on customer pages. The stamp stays private to your team.')}>
      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <p className="mb-2 text-base font-medium text-[#6B4226]">{t('الشعار', 'Logo')}</p>
          {logoUrl
            ? <div className="flex h-28 items-center justify-center rounded-xl border border-[rgba(107,66,38,0.20)] bg-white p-3"><img src={logoUrl} alt={t('الشعار', 'Logo')} className="max-h-24 max-w-full object-contain" /></div>
            : <p className="flex h-28 items-center justify-center rounded-xl border border-dashed border-[rgba(107,66,38,0.30)] p-3 text-base text-[#6B4226]">{t('لا يوجد شعار. ارفع شعار الشركة ليظهر هنا.', 'No logo yet. Upload the company logo to see it here.')}</p>}
          {canEdit && <div className="mt-2 flex flex-wrap gap-2">
            {fileButton(t('رفع الشعار', 'Upload logo'), 'image/png,image/jpeg,image/webp', 'logo')}
            {form.logo_path && <Button tone="secondary" onClick={() => set({ logo_path: null })}><Trash2 size={20} aria-hidden="true" />{t('إزالة الشعار', 'Remove logo')}</Button>}
          </div>}
        </div>
        <div>
          <p className="mb-2 text-base font-medium text-[#6B4226]">{t('الختم', 'Stamp')}</p>
          {stampUrl
            ? <div className="flex h-28 items-center justify-center rounded-xl border border-[rgba(107,66,38,0.20)] bg-white p-3"><img src={stampUrl} alt={t('الختم', 'Stamp')} className="max-h-24 max-w-full object-contain" /></div>
            : <p className="flex h-28 items-center justify-center rounded-xl border border-dashed border-[rgba(107,66,38,0.30)] p-3 text-base text-[#6B4226]">{t('لا يوجد ختم. ارفع ختم الشركة ليظهر هنا.', 'No stamp yet. Upload the company stamp to see it here.')}</p>}
          {canEdit && <div className="mt-2 flex flex-wrap gap-2">
            {fileButton(t('رفع الختم', 'Upload stamp'), 'image/png,image/jpeg', 'stamp')}
            {form.stamp_path && <Button tone="secondary" onClick={() => set({ stamp_path: null })}><Trash2 size={20} aria-hidden="true" />{t('إزالة الختم', 'Remove stamp')}</Button>}
          </div>}
        </div>
      </div>
    </Panel>

    <Panel title={t('بيانات التواصل', 'Contact details')} hint={t('تظهر في سياسة الخصوصية وتذييل المستندات.', 'Shown on the privacy policy and in document footers.')}>
      <div className="mb-3 grid gap-3 md:grid-cols-3">
        {text('website', t('الموقع الإلكتروني', 'Website'), { dir: 'ltr', maxLength: 200, inputMode: 'url', placeholder: 'https://' })}
        {text('support_phone', t('هاتف الدعم', 'Support phone'), { dir: 'ltr', maxLength: 40, inputMode: 'tel' })}
        {text('support_email', t('بريد الدعم', 'Support email'), { dir: 'ltr', maxLength: 200, inputMode: 'email' })}
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {text('address_ar', t('العنوان بالعربية', 'Address in Arabic'), { maxLength: 500 })}
        {text('address_en', t('العنوان بالإنجليزية', 'Address in English'), { dir: 'ltr', maxLength: 500 })}
      </div>
    </Panel>

    <Panel title={t('البيانات النظامية والهوية', 'Legal facts and identity')}>
      <div className="grid items-end gap-3 md:grid-cols-3">
        {text('commercial_registration', t('السجل التجاري (10 أرقام)', 'Commercial registration (10 digits)'), { dir: 'ltr', maxLength: 10, inputMode: 'numeric' })}
        {text('vat_number', t('الرقم الضريبي (15 رقماً)', 'VAT number (15 digits)'), { dir: 'ltr', maxLength: 15, inputMode: 'numeric' })}
        <div className="grid grid-cols-[64px_minmax(0,1fr)] items-end gap-2">
          <div>
            <label htmlFor="company-brand-color" className="mb-1 block text-base font-medium text-[#6B4226]">{t('لون الهوية', 'Brand colour')}</label>
            <input id="company-brand-color" type="color" className="h-16 w-16 rounded-xl border border-[rgba(107,66,38,0.20)] bg-white p-1" disabled={!canEdit || busy}
              value={companyPrimaryColor(form)} onChange={(e) => set({ primary_color: e.target.value.toUpperCase() })} />
          </div>
          {text('primary_color', t('رمز اللون', 'Colour code'), { dir: 'ltr', maxLength: 7, placeholder: '#6B4226' })}
        </div>
      </div>
      <div className="mt-4 flex items-center gap-3 rounded-xl border border-[rgba(107,66,38,0.20)] bg-white p-4" aria-label={t('معاينة', 'Preview')}>
        {logoUrl && <img src={logoUrl} alt="" className="h-10 max-w-40 object-contain" />}
        <span className="text-base font-bold" style={{ color: companyPrimaryColor(form) }}>{previewName || t('اسم الشركة', 'Company name')}</span>
      </div>
    </Panel>

    {canEdit && <div className="sticky bottom-3 rounded-xl bg-[#F8F5E9] p-2">
      <div className="flex flex-col justify-end gap-2 sm:flex-row">
        <Button tone="secondary" disabled={!dirty || busy} onClick={() => { setForm(saved); setNotice(''); setError(''); }}>{t('تراجع عن التغييرات', 'Discard changes')}</Button>
        <Button live disabled={!dirty || busy} onClick={() => void save()}>{busy ? <LoaderCircle size={20} className="animate-spin" aria-hidden="true" /> : <Save size={20} aria-hidden="true" />}{busy ? t('جارٍ الحفظ…', 'Saving…') : notice || t('حفظ ملف الشركة', 'Save company profile')}</Button>
      </div>
      {!dirty && <p className="mt-2 text-sm text-[#6B4226]">{t('لا توجد تغييرات للحفظ.', 'There are no changes to save.')}</p>}
    </div>}
  </div>;
}

/**
 * Settings → Company profile. The facts every customer-facing page and document
 * reads: names, logo, stamp, contact details, commercial registration and brand
 * colour. Opened by company.profile.manage (PAGE_GRANTS, the route and the database
 * all check that one key); the rest of the app reads the row, never edits it.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ImageUp, LoaderCircle, Save, Trash2 } from 'lucide-react';
import { useIsAr } from '@/pages/Settings/Workspaces/ui';
import {
  COMPANY_FILE_MAX_BYTES, companyLogoUrl, companyStampUrl, getCompanyProfile, saveCompanyProfile, uploadCompanyFile,
} from '@/lib/companyProfile/client';
import { companyDisplayName, companyPrimaryColor, type CompanyProfile } from '@/lib/companyProfile/format';
import { setupPanelClass, setupSecondaryButtonClass } from '@/pages/Setup/ui';
import { Button } from '@/components/ui/standard/Button';
import { TextField } from '@/components/ui/standard/Field';
import { PageTop } from '@/components/ui/standard/PageTop';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { LoadingShapes, NoAccessState } from '@/components/ui/standard/States';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import BackToSettings from './components/BackToSettings';
import { useAppStore } from '@/stores/appStore';
import { draftStorageKey, readDraft, writeDraft, removeDraft } from '@/components/ui/standard/drafts';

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
  | 'support_email' | 'address_ar' | 'address_en' | 'commercial_registration' | 'vat_number' | 'primary_color';

// Only editable non-secret values are kept. Fresh server permissions/version metadata never come from a draft.
const draftFields = ['display_name_ar', 'display_name_en', 'legal_name_ar', 'legal_name_en', 'website', 'support_phone',
  'support_email', 'address_ar', 'address_en', 'commercial_registration', 'vat_number', 'primary_color', 'logo_path', 'stamp_path'] as const;
function editableDraft(value: unknown): Partial<CompanyProfile> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(draftFields.flatMap((key) => {
    const field = (value as Record<string, unknown>)[key];
    return typeof field === 'string' || (field === null && (key === 'logo_path' || key === 'stamp_path')) ? [[key, field]] : [];
  }));
}

function Panel({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return <section className={`${setupPanelClass} mb-5`}>
    <h2 className="text-xl font-bold text-[#302820]">{title}</h2>
    {hint && <p className="mt-1 text-lg leading-7 text-[#6B4226]">{hint}</p>}
    <div className="mt-4">{children}</div>
  </section>;
}

export default function CompanyProfilePage({ api = realApi }: { api?: CompanyProfileApi }) {
  const isAr = useIsAr();
  const narrow = useNarrowScreen();
  const authUid = useAppStore((state) => state.authUid);
  const draftKey = draftStorageKey(authUid, 'company-profile');
  const currentDraftKey = useRef(draftKey); currentDraftKey.current = draftKey;
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const [saved, setSaved] = useState<CompanyProfile | null>(null);
  const [form, setForm] = useState<CompanyProfile | null>(null);
  const [stampUrl, setStampUrl] = useState<string | null>(null);
  const [stampFailed, setStampFailed] = useState(false);
  const [stampLoading, setStampLoading] = useState(false);
  const [stampAttempt, setStampAttempt] = useState(0);
  const stampRequest = useRef(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
  const [denied, setDenied] = useState(false);
  const readRequest = useRef(0);
  const retryAction = useRef<(() => Promise<boolean>) | null>(null);
  const operation = useRef(false);
  const saveLatest = useRef<(() => Promise<boolean>) | null>(null);
  const failureRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (error) failureRef.current?.scrollIntoView({ block: 'nearest' }); }, [error, attempt]);
  const saveFailure = t('لم يُحفظ ملف الشركة. ما أدخلته ما زال هنا؛ أعد المحاولة.', 'The company profile was not saved. Your entry is still here; try again.');
  const failedRetry = async () => { if (retryAction.current && !await retryAction.current()) throw new UserFacingError(error || saveFailure); };

  const load = async (): Promise<boolean> => {
    const request = ++readRequest.current;
    setLoading(true); setDenied(false); setError(''); setAttempt((n) => n + 1);
    try {
      const row = await api.get();
      if (request !== readRequest.current) return false;
      const draft = authUid && row.can_edit ? readDraft<Partial<CompanyProfile>>(draftKey, String(row.version)) : null;
      setSaved(row); setForm({ ...row, ...editableDraft(draft?.value) }); setLoadedKey(draftKey); retryAction.current = null;
      return true;
    } catch (reason) {
      if (request === readRequest.current) {
        const noAccess = reason instanceof Error && /permission_required|42501/.test(reason.message);
        setDenied(noAccess);
        setError(t('تعذّر تحميل ملف الشركة. لم يتغير شيء؛ أعد المحاولة.', 'Could not load the company profile. Nothing changed; try again.'));
        retryAction.current = load;
      }
      return false;
    } finally { if (request === readRequest.current) setLoading(false); }
  };
  useEffect(() => { void load(); return () => { readRequest.current += 1; }; }, [api, authUid, draftKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const stampPath = form?.stamp_path ?? null;
  const loadStamp = async (): Promise<boolean> => {
    const request = ++stampRequest.current;
    setStampUrl(null); setStampFailed(false); setStampAttempt((n) => n + 1);
    if (!stampPath) { setStampLoading(false); return true; }
    setStampLoading(true);
    try {
      const url = await api.stampUrl(stampPath);
      if (request !== stampRequest.current) return false;
      setStampUrl(url); return true;
    } catch {
      if (request === stampRequest.current) setStampFailed(true);
      return false;
    } finally { if (request === stampRequest.current) setStampLoading(false); }
  };
  useEffect(() => { void loadStamp(); return () => { stampRequest.current += 1; }; }, [stampPath, api]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 2000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const header = <><BackToSettings disabled={busy} /><PageTop title={t('ملف الشركة', 'Company profile')} phone={narrow}
    subtitle={t('ما يراه عملاؤكم في الروابط والنماذج والمستندات والرسائل.', 'What your customers see on links, forms, documents and messages.')} /></>;

  if (!form || !saved || loadedKey !== draftKey) return <div className="max-w-4xl">{header}
    {denied ? <NoAccessState message={t('لا تملك صلاحية قراءة ملف الشركة. اطلب من مدير النظام منحك الوصول.', 'You do not have access to the company profile. Ask a system administrator for access.')} /> : error ? <div ref={failureRef}><FailureBanner placement="in-place" message={error} attempt={attempt} onRetry={failedRetry} /></div>
      : loading && <LoadingShapes variant="form" rows={4} label={t('جارٍ تحميل ملف الشركة', 'Loading company profile')} />}
  </div>;

  const canEdit = form.can_edit;
  const dirty = JSON.stringify(form) !== JSON.stringify(saved);
  const set = (patch: Partial<CompanyProfile>) => {
    setForm((current) => {
      if (!current || currentDraftKey.current !== draftKey) return current;
      const next = { ...current, ...patch };
      if (authUid && canEdit) writeDraft(draftKey, editableDraft(next), String(saved.version));
      return next;
    });
    setNotice('');
  };
  const text = (key: TextKey, label: string, props: { dir?: 'ltr' | 'rtl'; maxLength: number; inputMode?: 'email' | 'tel' | 'url' | 'numeric'; placeholder?: string }): ReactNode => (
    <TextField id={`company-profile-${key}`} label={label} value={form[key]} disabled={!canEdit || busy} {...props}
      onChange={(value) => set({ [key]: value } as Partial<CompanyProfile>)} />
  );
  const upload = async (kind: 'logo' | 'stamp', file: File | undefined): Promise<boolean> => {
    if (!file || operation.current) return false;
    operation.current = true; setBusy(true); setError(''); setNotice(''); setAttempt((n) => n + 1);
    try {
      const path = await api.upload(kind, file);
      if (currentDraftKey.current !== draftKey) return false;
      set(kind === 'logo' ? { logo_path: path } : { stamp_path: path });
      retryAction.current = null; return true;
    } catch (reason) {
      const code = reason instanceof Error ? reason.message : '';
      const limit = Math.round(COMPANY_FILE_MAX_BYTES / (1024 * 1024));
      setError(code === 'unsupported_type' ? t('اختر صورة PNG أو JPEG أو WebP. لم تتغير بياناتك.', 'Choose a PNG, JPEG or WebP image. Your details are unchanged.')
        : code === 'too_large' ? t(`حجم الصورة أكبر من ${limit} ميجابايت. اختر صورة أصغر.`, `The image is over ${limit} MB. Choose a smaller image.`)
          : t('لم تُرفع الصورة. بياناتك ما زالت هنا؛ أعد المحاولة.', 'The image was not uploaded. Your details are still here; try again.'));
      retryAction.current = () => upload(kind, file); return false;
    } finally { operation.current = false; setBusy(false); }
  };
  const save = async (): Promise<boolean> => {
    if (operation.current || !canEdit) return false;
    operation.current = true; setBusy(true); setError(''); setNotice(''); setAttempt((n) => n + 1);
    try {
      const row = await api.save(form);
      if (currentDraftKey.current !== draftKey) return false;
      removeDraft(draftKey);
      setSaved(row); setForm(row); setNotice(t('تم حفظ ملف الشركة.', 'Company profile saved.'));
      retryAction.current = null; return true;
    } catch (reason) {
      const conflict = reason instanceof Error && reason.message.includes('version');
      setError(conflict ? t('تغيّر ملف الشركة منذ فتحه. ما أدخلته ما زال هنا؛ انسخه قبل إعادة تحميل الصفحة ومراجعة النسخة الأحدث.', 'The company profile changed since you opened it. Your entry is still here; copy it before reloading and reviewing the latest version.') : saveFailure);
      retryAction.current = conflict ? null : () => saveLatest.current ? saveLatest.current() : Promise.resolve(false); return false;
    } finally { operation.current = false; setBusy(false); }
  };

  saveLatest.current = save;
  const logoUrl = api.logoUrl(form);
  const previewName = companyDisplayName(form, isAr ? 'ar' : 'en');
  const fileButton = (label: string, accept: string, kind: 'logo' | 'stamp') => (
    <label className={`${setupSecondaryButtonClass} focus-within:ring-2 focus-within:ring-[#B8734F] focus-within:ring-offset-2`}>
      {busy ? <LoaderCircle size={20} className="animate-spin" aria-hidden="true" /> : <ImageUp size={20} aria-hidden="true" />}{label}
      <input type="file" aria-label={label} accept={accept} className="sr-only" disabled={busy} onChange={(e) => { void upload(kind, e.target.files?.[0]); e.target.value = ''; }} />
    </label>
  );

  const saveButton = <Button busy={busy} fullWidth={narrow} icon={<Save size={20} aria-hidden />} result={notice ? 'saved' : undefined}
    disabled={busy} disabledReason={!dirty ? t('لا توجد تغييرات للحفظ.', 'There are no changes to save.') : undefined} onClick={() => void save()}>
    {t('حفظ ملف الشركة', 'Save company profile')}
  </Button>;
  return <div className="max-w-4xl">
    {header}
    {error && <div ref={failureRef}><FailureBanner message={error} attempt={attempt} onClose={() => setError('')} onRetry={retryAction.current ? failedRetry : undefined} /></div>}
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
          <p className="mb-2 text-base font-bold text-[#6B4226]">{t('الشعار', 'Logo')}</p>
          {logoUrl
            ? <div className="flex h-28 items-center justify-center rounded-xl border border-[rgba(107,66,38,0.20)] bg-white p-3"><img src={logoUrl} alt={t('الشعار', 'Logo')} className="max-h-24 max-w-full object-contain" /></div>
            : <p className="flex h-28 items-center justify-center rounded-xl border border-dashed border-[rgba(107,66,38,0.30)] p-3 text-base text-[#6B4226]">{t('لا يوجد شعار. ارفع شعار الشركة ليظهر هنا.', 'No logo yet. Upload the company logo to see it here.')}</p>}
          {canEdit && <div className="mt-2 flex flex-wrap gap-2">
            {fileButton(t('رفع الشعار', 'Upload logo'), 'image/png,image/jpeg,image/webp', 'logo')}
            {form.logo_path && <Button tone="secondary" disabled={busy} onClick={() => set({ logo_path: null })}><Trash2 size={20} aria-hidden="true" />{t('إزالة الشعار', 'Remove logo')}</Button>}
          </div>}
        </div>
        <div>
          <p className="mb-2 text-base font-bold text-[#6B4226]">{t('الختم', 'Stamp')}</p>
          {stampUrl
            ? <div className="flex h-28 items-center justify-center rounded-xl border border-[rgba(107,66,38,0.20)] bg-white p-3"><img src={stampUrl} alt={t('الختم', 'Stamp')} className="max-h-24 max-w-full object-contain" /></div>
            : stampFailed ? <FailureBanner placement="in-place" message={t('تعذّر فتح الختم المحفوظ. لم يُحذف؛ أعد المحاولة.', 'Could not open the saved stamp. It was not removed; try again.')} attempt={stampAttempt}
              onRetry={async () => { if (!await loadStamp()) throw new UserFacingError(t('تعذّر فتح الختم. أعد المحاولة.', 'Could not open the stamp. Try again.')); }} />
              : stampLoading ? <LoadingShapes variant="cards" rows={1} label={t('جارٍ فتح الختم', 'Opening the stamp')} />
                : <p className="flex h-28 items-center justify-center rounded-xl border border-dashed border-[rgba(107,66,38,0.30)] p-3 text-base text-[#6B4226]">{t('لا يوجد ختم. ارفع ختم الشركة ليظهر هنا.', 'No stamp yet. Upload the company stamp to see it here.')}</p>}
          {canEdit && <div className="mt-2 flex flex-wrap gap-2">
            {fileButton(t('رفع الختم', 'Upload stamp'), 'image/png,image/jpeg', 'stamp')}
            {form.stamp_path && <Button tone="secondary" disabled={busy} onClick={() => set({ stamp_path: null })}><Trash2 size={20} aria-hidden="true" />{t('إزالة الختم', 'Remove stamp')}</Button>}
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
        {text('commercial_registration', t('السجل التجاري', 'Commercial registration'), { dir: 'ltr', maxLength: 40 })}
        {text('vat_number', t('الرقم الضريبي (15 رقماً)', 'VAT number (15 digits)'), { dir: 'ltr', maxLength: 15, inputMode: 'numeric' })}
        <div className="grid grid-cols-[64px_minmax(0,1fr)] items-end gap-2">
          <div>
            <label htmlFor="company-brand-color" className="mb-1 block text-base font-bold text-[#6B4226]">{t('لون الهوية', 'Brand colour')}</label>
            <input id="company-brand-color" type="color" className="h-16 w-16 rounded-xl border border-[rgba(107,66,38,0.20)] bg-white p-1" disabled={!canEdit || busy}
              value={companyPrimaryColor(form)} onChange={(e) => set({ primary_color: e.target.value.toUpperCase() })} />
          </div>
          {text('primary_color', t('رمز اللون', 'Colour code'), { dir: 'ltr', maxLength: 7, placeholder: '#6B4226' })}
        </div>
      </div>
      <div className="mt-4 flex items-center gap-3 rounded-xl border border-[rgba(107,66,38,0.20)] bg-white p-4" data-company-preview aria-label={t('معاينة', 'Preview')}>
        {logoUrl && <img src={logoUrl} alt="" className="h-10 max-w-40 object-contain" />}
        <span className="text-base font-bold" style={{ color: companyPrimaryColor(form) }}>{previewName || t('اسم الشركة', 'Company name')}</span>
      </div>
    </Panel>

    {canEdit && <>
      <div className="flex flex-wrap justify-end gap-3">
        <Button tone="secondary" disabled={!dirty || busy} onClick={() => { removeDraft(draftKey); setForm(saved); setNotice(''); setError(''); }}>{t('تراجع عن التغييرات', 'Discard changes')}</Button>
        {!narrow && saveButton}
      </div>
      {narrow && <><div aria-hidden="true" className="h-[72px]" />
        <div className="standard-frame__bottom"><div className="standard-frame__phone-action">{saveButton}</div></div>
      </>}
    </>}
  </div>;
}

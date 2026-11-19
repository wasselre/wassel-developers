import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, ImageUp, RefreshCw, Save } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { LoadingShapes, NoAccessState } from '@/components/ui/standard/States';
import { draftStorageKey, readDraft, writeDraft, removeDraft } from '@/components/ui/standard/drafts';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { COMPANY_FILE_MAX_BYTES, companyLogoUrl, getCompanyProfile, uploadCompanyFile } from '@/lib/companyProfile/client';
import type { CompanyProfile } from '@/lib/companyProfile/format';
import { saveCompanyBilling } from '@/lib/setup/client';
import { setupCompanyProblem, type SetupCompanyField } from '@/lib/setup/company';
import type { SetupStatusItem } from '@/lib/setup/items';
import { useAppStore } from '@/stores/appStore';
import { SetupError, SetupField, SetupStateChip, setupPanelClass, setupQuietButtonClass, useSetupSkeleton } from './ui';

type TextKey = SetupCompanyField;
type Errors = Partial<Record<TextKey, string>>;
const optionalFields: TextKey[] = ['legal_name_ar', 'legal_name_en', 'commercial_registration', 'website', 'support_phone', 'support_email', 'primary_color'];

export interface SetupCompanyApi { get: typeof getCompanyProfile; upload: typeof uploadCompanyFile; save: typeof saveCompanyBilling; logoUrl: typeof companyLogoUrl }
const realApi: SetupCompanyApi = { get: getCompanyProfile, upload: uploadCompanyFile, save: saveCompanyBilling, logoUrl: companyLogoUrl };
const draftFields = ['display_name_ar', 'display_name_en', 'legal_name_ar', 'legal_name_en', 'website', 'support_phone', 'support_email', 'address_ar', 'address_en', 'commercial_registration', 'vat_number', 'primary_color', 'logo_path'] as const;
const editable = (value: unknown): Partial<CompanyProfile> => !value || typeof value !== 'object' || Array.isArray(value) ? {} : Object.fromEntries(draftFields.flatMap((key) => {
  const field = (value as Record<string, unknown>)[key]; return typeof field === 'string' || (key === 'logo_path' && field === null) ? [[key, field]] : [];
}));
function CompanyEditor({ item, onSaved, api = realApi }: { item: SetupStatusItem; onSaved: () => Promise<void>; api?: SetupCompanyApi }) {
  const narrow = useNarrowScreen();
  const authUid = useAppStore((state) => state.authUid), draftKey = draftStorageKey(authUid, 'setup-company-details');
  const mounted = useRef(true), request = useRef(0), currentKey = useRef(draftKey); currentKey.current = draftKey;
  const current = () => mounted.current && currentKey.current === draftKey && useAppStore.getState().authUid === authUid;
  const uploadFile = useRef<File | null>(null), fileInput = useRef<HTMLInputElement>(null);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; request.current += 1; }; }, []);
  const isAr = useAppStore((state) => state.language) === 'ar';
  const t = (ar: string, en: string) => isAr ? ar : en;
  const [form, setForm] = useState<CompanyProfile | null>(null);
  const [original, setOriginal] = useState<CompanyProfile | null>(null);
  const [busy, setBusy] = useState<'save' | 'upload' | ''>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState<'load' | 'save' | 'upload' | 'progress' | ''>('');
  const [conflict, setConflict] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Errors>({});
  const [saved, setSaved] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const skeleton = useSetupSkeleton(loading);
  const [denied, setDenied] = useState(false), [attempt, setAttempt] = useState(0);
  const operation = useRef(false);
  const keepDraft = (next: CompanyProfile, base: CompanyProfile | null = original) => { if (authUid && next.can_edit) writeDraft(draftKey, editable(next), base ? String(base.version) : null); };

  const load = useCallback(async (discard = false) => {
    const ticket = ++request.current; setLoading(true);
    try {
      const row = await api.get(); if (!current() || ticket !== request.current) return false;
      if (discard) removeDraft(draftKey);
      const draft = authUid && row.can_edit ? readDraft<Partial<CompanyProfile>>(draftKey, String(row.version))?.value : null;
      setForm({ ...row, ...editable(draft) }); setOriginal(row); setFieldErrors({}); setError(''); setRetry(''); setConflict(false); setDenied(false); return true;
    } catch (cause) {
      if (!current() || ticket !== request.current) return false;
      setDenied(cause instanceof Error && /permission[_ ]required|permission denied|42501/i.test(cause.message));
      setError(t('لم نتمكن من قراءة بيانات الشركة. بياناتك السابقة ما زالت هنا.', 'We could not read company details. Your previous entry is still here.')); setRetry('load'); setAttempt((value) => value + 1); return false;
    } finally { if (current() && ticket === request.current) setLoading(false); }
  }, [api, authUid, draftKey]); // Language changes do not issue another company read.
  useEffect(() => { void load(); }, [load]);
  if (denied) return <NoAccessState message={t('لا تملك صلاحية قراءة بيانات الشركة. اطلب الوصول من مدير النظام.', 'You do not have access to company details. Ask a system administrator.')} />;
  if (loading && !form) return skeleton ? <section className={setupPanelClass} aria-label={t('جارٍ تحميل بيانات الشركة', 'Loading company details')}><LoadingShapes variant="form" delay={0} /></section> : null;
  if (!form || !original) return <SetupError retry={t('إعادة المحاولة', 'Try again')} onRetry={() => load()} attempt={attempt}>{error}</SetupError>;

  const set = (key: TextKey, value: string) => {
    const next = { ...form, [key]: value }; setForm(next); keepDraft(next);
    setSaved(false); setConflict(false);
    setFieldErrors((current) => ({ ...current, [key]: undefined }));
  };
  const field = (key: TextKey, labelAr: string, labelEn: string, options: { dir?: 'ltr' | 'rtl'; maxLength: number; type?: string; inputMode?: 'email' | 'tel' | 'url' | 'numeric' } = { maxLength: 250 }) =>
    <SetupField id={`setup-company-${key}`} label={t(labelAr, labelEn)} value={form[key]} disabled={!form.can_edit || Boolean(busy)} error={fieldErrors[key]}
      onChange={(event) => set(key, event.target.value)} {...options} />;
  const upload = async (file: File | undefined) => {
    if (!file || operation.current || !form.can_edit) return false;
    uploadFile.current = file; operation.current = true; setBusy('upload'); setSaved(false); setAttempt((value) => value + 1);
    try {
      const logo_path = await api.upload('logo', file); if (!current()) return false;
      setForm((latest) => { if (!latest) return latest; const next = { ...latest, logo_path }; keepDraft(next); return next; });
      uploadFile.current = null; setError(''); setRetry(''); return true;
    } catch (cause) {
      if (!current()) return false;
      const reason = cause instanceof Error ? cause.message : '';
      setError(reason === 'unsupported_type' ? t('اختر صورة PNG أو JPEG أو WebP. لم يتغير الشعار.', 'Choose a PNG, JPEG or WebP image. The logo was not changed.')
        : reason === 'too_large' ? t(`حجم الصورة أكبر من ${Math.round(COMPANY_FILE_MAX_BYTES / 1024 / 1024)} ميجابايت. اختر صورة أصغر.`, `The image is over ${Math.round(COMPANY_FILE_MAX_BYTES / 1024 / 1024)} MB. Choose a smaller image.`)
          : t('لم يُرفع الشعار. بياناتك ما زالت هنا؛ أعد المحاولة.', 'The logo was not uploaded. Your entry is still here; try again.'));
      setRetry(reason === 'unsupported_type' || reason === 'too_large' ? '' : 'upload'); return false;
    } finally { operation.current = false; if (current()) setBusy(''); }
  };
  const save = async () => {
    if (operation.current || !form.can_edit || !current()) return false;
    const errors: Errors = {};
    if (![form.legal_name_ar, form.legal_name_en, form.display_name_ar, form.display_name_en].some((value) => value.trim())) {
      errors.display_name_ar = t('أدخل اسم الشركة التجاري أو النظامي بالعربية أو الإنجليزية.', 'Enter the company display or legal name in Arabic or English.');
    }
    if (form.support_email.trim() && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(form.support_email.trim())) errors.support_email = t('أدخل بريد دعم صحيحاً.', 'Enter a valid support email.');
    if (form.vat_number && !/^3[0-9]{13}3$/.test(form.vat_number.trim())) errors.vat_number = t('أدخل 15 رقماً بالأرقام الإنجليزية، يبدأ الرقم وينتهي بـ 3.', 'Enter 15 Western digits, starting and ending with 3.');
    if (form.commercial_registration.trim() !== original.commercial_registration.trim() && form.commercial_registration.trim() && !/^[0-9]{10}$/.test(form.commercial_registration.trim())) errors.commercial_registration = t('أدخل السجل التجاري الجديد في 10 أرقام إنجليزية.', 'Enter the new commercial registration as 10 Western digits.');
    setFieldErrors(errors);
    if (Object.keys(errors).length) { const first = Object.keys(errors)[0]; window.setTimeout(() => document.getElementById(`setup-company-${first}`)?.focus(), 0); return false; }
    operation.current = true; setBusy('save'); setConflict(false); setSaved(false); setAttempt((value) => value + 1);
    try {
      const profile = { ...form, display_name_ar: form.display_name_ar || form.legal_name_ar, display_name_en: form.display_name_en || form.legal_name_en };
      const result = await api.save(profile, original);
      if (!current()) return false;
      removeDraft(draftKey); setError(''); setRetry('');
      setForm(result); setOriginal(result); setSaved(true);
      try { await onSaved(); } catch { if (current()) { setError(t('حُفظت بيانات الشركة، لكن لم يُقرأ تقدم الإعداد. أعد تحميل التقدم.', 'Company details were saved, but setup progress could not be read. Refresh progress.')); setRetry('progress'); } }
      return true;
    } catch (cause) {
      if (!current()) return false;
      const problem = setupCompanyProblem(cause, isAr);
      setError(problem.message); setConflict(Boolean(problem.conflict));
      setRetry(problem.connection ? 'save' : '');
      if (problem.field) setFieldErrors((current) => ({ ...current, [problem.field!]: problem.message }));
      return false;
    } finally { operation.current = false; if (current()) setBusy(''); }
  };
  const dirty = draftFields.some((key) => form[key] !== original[key]);
  const retryAction = async () => {
    if (retry === 'progress') { await onSaved(); if (!current()) return false; setError(''); setRetry(''); return true; }
    return retry === 'load' ? load() : retry === 'upload' ? upload(uploadFile.current ?? undefined) : save();
  };
  const missingLabels: Record<string, [string, string]> = { name: ['اسم الشركة', 'Company name'], vat_number: ['الرقم الضريبي', 'VAT number'], address: ['العنوان', 'Address'] };
  const showMore = moreOpen || optionalFields.some((key) => Boolean(fieldErrors[key]));

  return <section id="company-details" className={setupPanelClass} aria-labelledby="company-details-title">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 id="company-details-title" className="text-xl font-bold leading-7 text-(--standard-shade)">{t('بيانات الشركة والفاتورة', 'Company and invoice details')}</h2>
        <p className="mt-1 text-lg leading-7 text-(--standard-earth)">{t('تُحفظ بيانات المشتري للفاتورة من هذه البطاقة. السجل التجاري اختياري.', 'The invoice buyer details are saved from this card. Commercial registration is optional.')}</p></div>
      <SetupStateChip state={item.state} isAr={isAr} />
    </div>
    {item.state !== 'done' && Boolean(item.missing?.length) && <p className="mt-4 rounded-xl bg-(--standard-cream) p-3 text-base text-(--standard-earth)">{t('الناقص في بيانات المشتري المحفوظة: ', 'Missing from the saved invoice buyer: ')}{item.missing!.map((key) => t(...(missingLabels[key] ?? [key, key]))).join(t('، ', ', '))}</p>}
    {error && <div className="mt-4"><SetupError retry={retry ? t('إعادة المحاولة', 'Try again') : undefined} onRetry={retry ? retryAction : undefined} onClose={() => setError('')} attempt={attempt}>{error}</SetupError>
      {conflict && <Button tone="secondary" className="mt-3" icon={<RefreshCw size={20} aria-hidden />} onClick={() => void load(true)}>{t('إعادة تحميل البيانات المحفوظة', 'Reload saved details')}</Button>}</div>}
    <div className="mt-6 grid gap-4 md:grid-cols-2">
      {field('display_name_ar', 'الاسم التجاري بالعربية', 'Display name in Arabic', { maxLength: 120 })}
      {field('display_name_en', 'الاسم التجاري بالإنجليزية', 'Display name in English', { dir: 'ltr', maxLength: 120 })}
      {field('vat_number', 'الرقم الضريبي (15 رقماً)', 'VAT number (15 digits)', { dir: 'ltr', maxLength: 15, inputMode: 'numeric' })}
      {field('address_ar', 'العنوان بالعربية', 'Address in Arabic', { maxLength: 500 })}
      {field('address_en', 'العنوان بالإنجليزية', 'Address in English', { dir: 'ltr', maxLength: 500 })}
    </div>
    <button type="button" className={`${setupQuietButtonClass} mt-4`} aria-expanded={showMore} aria-controls="company-more-details" onClick={() => setMoreOpen((value) => !value)}><ChevronDown size={20} className={showMore ? 'rotate-180' : ''} aria-hidden="true" />{t('تفاصيل إضافية', 'More details')}</button>
    {showMore && <div id="company-more-details" className="mt-4 grid gap-4 md:grid-cols-2">
      {field('legal_name_ar', 'الاسم النظامي بالعربية', 'Legal name in Arabic', { maxLength: 250 })}
      {field('legal_name_en', 'الاسم النظامي بالإنجليزية', 'Legal name in English', { dir: 'ltr', maxLength: 250 })}
      {field('commercial_registration', 'السجل التجاري (اختياري)', 'Commercial registration (optional)', { dir: 'ltr', maxLength: 40, inputMode: 'numeric' })}
      {field('website', 'الموقع الإلكتروني', 'Website', { dir: 'ltr', maxLength: 200, inputMode: 'url' })}
      {field('support_phone', 'هاتف الدعم', 'Support phone', { dir: 'ltr', maxLength: 40, inputMode: 'tel' })}
      {field('support_email', 'بريد الدعم', 'Support email', { dir: 'ltr', maxLength: 200, type: 'email', inputMode: 'email' })}
      {field('primary_color', 'رمز لون الهوية', 'Brand colour code', { dir: 'ltr', maxLength: 7 })}
      <div>
        <span className="mb-2 block text-base font-medium text-(--standard-earth)">{t('شعار الشركة', 'Company logo')}</span>
        <div className="flex min-h-16 flex-wrap items-center gap-3 rounded-xl border border-(--standard-border-20) p-3">
          {form.logo_path && api.logoUrl(form) && <img src={api.logoUrl(form)!} alt={t('شعار الشركة الحالي', 'Current company logo')} className="h-10 max-w-28 object-contain" />}
          <input ref={fileInput} type="file" className="sr-only" aria-label={t('اختيار شعار', 'Choose logo')} accept="image/png,image/jpeg,image/webp" disabled={!form.can_edit || Boolean(busy)} onChange={(event) => { void upload(event.target.files?.[0]); event.target.value = ''; }} />
          <Button tone="secondary" icon={<ImageUp size={20} aria-hidden />} busy={busy === 'upload'} disabled={!form.can_edit || Boolean(busy)} onClick={() => fileInput.current?.click()}>{t('اختيار شعار', 'Choose logo')}</Button>
        </div>
        {form.logo_path !== original.logo_path && <p className="mt-2 text-sm text-(--standard-earth)">{t('تم اختيار الشعار — احفظ للاحتفاظ به.', 'Logo chosen — save to keep it.')}</p>}
      </div>
    </div>}
    {!form.can_edit ? <p className="mt-5 text-base text-(--standard-earth)">{t('للاطلاع فقط: تحتاج صلاحية إدارة ملف الشركة من مدير النظام للتعديل والحفظ.', 'Read only: you need Company profile management permission from a system administrator to edit and save.')}</p>
      : <div className="mt-6 flex flex-wrap gap-3"><Button fullWidth={narrow} busy={Boolean(busy)} icon={<Save size={20} aria-hidden />} result={saved ? 'saved' : undefined} onResultEnd={() => setSaved(false)} disabledReason={!dirty ? t('لا توجد تغييرات للحفظ.', 'There are no changes to save.') : loading ? t('انتظر حتى تُقرأ بيانات الشركة.', 'Wait for company details to finish loading.') : undefined} onClick={() => void save()}>{t('حفظ بيانات الشركة', 'Save company details')}</Button>
        {dirty && <Button tone="secondary" disabled={Boolean(busy)} onClick={() => { removeDraft(draftKey); setForm({ ...original }); setSaved(false); setFieldErrors({}); setError(''); setRetry(''); }}>{t('تراجع عن التغييرات', 'Discard changes')}</Button>}
      </div>}
  </section>;
}

export default function CompanyDetailsCard(props: Parameters<typeof CompanyEditor>[0]) {
  const uid = useAppStore((state) => state.authUid);
  return <CompanyEditor key={uid ?? 'signed-out'} {...props} />;
}

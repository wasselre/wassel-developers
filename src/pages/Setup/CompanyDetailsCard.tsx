import { useEffect, useState } from 'react';
import { Check, ChevronDown, ImageUp, LoaderCircle, RefreshCw, Save } from 'lucide-react';
import Button from '@/components/ui/Button';
import { COMPANY_FILE_MAX_BYTES, companyLogoUrl, getCompanyProfile, uploadCompanyFile } from '@/lib/companyProfile/client';
import type { CompanyProfile } from '@/lib/companyProfile/format';
import { saveCompanyBilling } from '@/lib/setup/client';
import { setupCompanyProblem, type SetupCompanyField } from '@/lib/setup/company';
import type { SetupStatusItem } from '@/lib/setup/items';
import { useAppStore } from '@/stores/appStore';
import { SetupError, SetupField, SetupStateChip, setupPanelClass, setupQuietButtonClass, setupSecondaryButtonClass, useSetupSkeleton } from './ui';

type TextKey = SetupCompanyField;
type Errors = Partial<Record<TextKey, string>>;
const optionalFields: TextKey[] = ['legal_name_ar', 'legal_name_en', 'commercial_registration', 'website', 'support_phone', 'support_email', 'primary_color'];

export default function CompanyDetailsCard({ item, onSaved }: { item: SetupStatusItem; onSaved: () => Promise<void> }) {
  const isAr = useAppStore((state) => state.language) === 'ar';
  const t = (ar: string, en: string) => isAr ? ar : en;
  const [form, setForm] = useState<CompanyProfile | null>(null);
  const [original, setOriginal] = useState<CompanyProfile | null>(null);
  const [busy, setBusy] = useState<'save' | 'upload' | ''>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState<'load' | 'save' | ''>('');
  const [conflict, setConflict] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Errors>({});
  const [saved, setSaved] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const skeleton = useSetupSkeleton(loading);

  const load = async () => {
    setLoading(true); setError(''); setRetry(''); setConflict(false);
    try { const profile = await getCompanyProfile(); setForm(profile); setOriginal(profile); setFieldErrors({}); }
    catch { setError(t('لم نتمكن من قراءة بيانات الشركة. لم تتغير أي بيانات.', 'We could not read the company details. Nothing was changed.')); setRetry('load'); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!saved) return;
    const timer = window.setTimeout(() => setSaved(false), 2000);
    return () => window.clearTimeout(timer);
  }, [saved]);

  if (loading) return skeleton ? <section className={setupPanelClass} aria-label={t('جارٍ تحميل بيانات الشركة', 'Loading company details')}>
    <div className="h-7 w-56 rounded-lg bg-[#E8D9C0]" /><div className="mt-6 grid gap-4 md:grid-cols-2">{[0, 1, 2, 3].map((key) => <div key={key} className="h-16 rounded-xl bg-[#E8D9C0]" />)}</div>
  </section> : null;
  if (!form || !original) return <SetupError retry={retry === 'load' ? t('إعادة المحاولة', 'Try again') : undefined} onRetry={retry === 'load' ? () => void load() : undefined}>{error}</SetupError>;

  const set = (key: TextKey, value: string) => {
    setForm({ ...form, [key]: value });
    setSaved(false); setError(''); setRetry(''); setConflict(false);
    setFieldErrors((current) => ({ ...current, [key]: undefined }));
  };
  const field = (key: TextKey, labelAr: string, labelEn: string, options: { dir?: 'ltr' | 'rtl'; maxLength: number; type?: string; inputMode?: 'email' | 'tel' | 'url' | 'numeric' } = { maxLength: 250 }) =>
    <SetupField id={`setup-company-${key}`} label={t(labelAr, labelEn)} value={form[key]} disabled={!form.can_edit || Boolean(busy)} error={fieldErrors[key]}
      onChange={(event) => set(key, event.target.value)} {...options} />;
  const upload = async (file: File | undefined) => {
    if (!file) return;
    setBusy('upload'); setError(''); setRetry(''); setSaved(false);
    try {
      const logo_path = await uploadCompanyFile('logo', file);
      setForm({ ...form, logo_path });
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : '';
      setError(reason === 'unsupported_type' ? t('اختر صورة PNG أو JPEG أو WebP. لم يتغير الشعار.', 'Choose a PNG, JPEG or WebP image. The logo was not changed.')
        : reason === 'too_large' ? t(`حجم الصورة أكبر من ${Math.round(COMPANY_FILE_MAX_BYTES / 1024 / 1024)} ميجابايت. اختر صورة أصغر.`, `The image is over ${Math.round(COMPANY_FILE_MAX_BYTES / 1024 / 1024)} MB. Choose a smaller image.`)
          : t('لم يُرفع الشعار. بياناتك ما زالت هنا.', 'The logo was not uploaded. Your details are still here.'));
    } finally { setBusy(''); }
  };
  const save = async () => {
    const errors: Errors = {};
    if (![form.legal_name_ar, form.legal_name_en, form.display_name_ar, form.display_name_en].some((value) => value.trim())) {
      errors.display_name_ar = t('أدخل اسم الشركة التجاري أو النظامي بالعربية أو الإنجليزية.', 'Enter the company display or legal name in Arabic or English.');
    }
    if (form.support_email.trim() && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(form.support_email.trim())) errors.support_email = t('أدخل بريد دعم صحيحاً.', 'Enter a valid support email.');
    if (form.vat_number && !/^3[0-9]{13}3$/.test(form.vat_number.trim())) errors.vat_number = t('أدخل 15 رقماً بالأرقام الإنجليزية، يبدأ الرقم وينتهي بـ 3.', 'Enter 15 Western digits, starting and ending with 3.');
    if (form.commercial_registration.trim() !== original.commercial_registration.trim() && form.commercial_registration.trim() && !/^[0-9]{10}$/.test(form.commercial_registration.trim())) errors.commercial_registration = t('أدخل السجل التجاري الجديد في 10 أرقام إنجليزية.', 'Enter the new commercial registration as 10 Western digits.');
    setFieldErrors(errors);
    if (Object.keys(errors).length) { setError(''); setRetry(''); return; }
    setBusy('save'); setError(''); setRetry(''); setConflict(false); setSaved(false);
    try {
      const profile = { ...form, display_name_ar: form.display_name_ar || form.legal_name_ar, display_name_en: form.display_name_en || form.legal_name_en };
      const result = await saveCompanyBilling(profile, original);
      setForm(result); setOriginal(result); setSaved(true);
      await onSaved();
    } catch (cause) {
      const problem = setupCompanyProblem(cause, isAr);
      setError(problem.message); setConflict(Boolean(problem.conflict));
      setRetry(problem.connection ? 'save' : '');
      if (problem.field) setFieldErrors((current) => ({ ...current, [problem.field!]: problem.message }));
    } finally { setBusy(''); }
  };
  const missingLabels: Record<string, [string, string]> = { name: ['اسم الشركة', 'Company name'], vat_number: ['الرقم الضريبي', 'VAT number'], address: ['العنوان', 'Address'] };
  const showMore = moreOpen || optionalFields.some((key) => Boolean(fieldErrors[key]));

  return <section id="company-details" className={setupPanelClass} aria-labelledby="company-details-title">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 id="company-details-title" className="text-xl font-bold leading-7 text-[#302820]">{t('بيانات الشركة والفاتورة', 'Company and invoice details')}</h2>
        <p className="mt-1 text-base leading-6 text-[#6B4226]">{t('تُحفظ بيانات المشتري للفاتورة من هذه البطاقة. السجل التجاري اختياري.', 'The invoice buyer details are saved from this card. Commercial registration is optional.')}</p></div>
      <SetupStateChip state={item.state} isAr={isAr} />
    </div>
    {item.state !== 'done' && Boolean(item.missing?.length) && <p className="mt-4 rounded-xl bg-[#F8F5E9] p-3 text-base text-[#6B4226]">{t('الناقص في بيانات المشتري المحفوظة: ', 'Missing from the saved invoice buyer: ')}{item.missing!.map((key) => t(...(missingLabels[key] ?? [key, key]))).join(t('، ', ', '))}</p>}
    {error && <div className="mt-4"><SetupError retry={retry === 'save' ? t('إعادة المحاولة', 'Try again') : undefined} onRetry={retry === 'save' ? () => void save() : undefined}>{error}</SetupError>
      {conflict && <button type="button" className={`${setupSecondaryButtonClass} mt-3`} onClick={() => void load()}><RefreshCw size={20} aria-hidden="true" />{t('إعادة تحميل البيانات', 'Reload details')}</button>}</div>}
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
        <span className="mb-2 block text-base font-medium text-[#6B4226]">{t('شعار الشركة', 'Company logo')}</span>
        <div className="flex min-h-16 flex-wrap items-center gap-3 rounded-xl border border-[rgba(107,66,38,0.20)] p-3">
          {form.logo_path && companyLogoUrl(form) && <img src={companyLogoUrl(form)!} alt={t('شعار الشركة الحالي', 'Current company logo')} className="h-10 max-w-28 object-contain" />}
          <label className={`${setupSecondaryButtonClass} cursor-pointer focus-within:ring-2 focus-within:ring-[#B8734F] focus-within:ring-offset-2`}>
            {busy === 'upload' ? <LoaderCircle size={20} className="animate-spin" aria-hidden="true" /> : <ImageUp size={20} aria-hidden="true" />}
            {t('اختيار شعار', 'Choose logo')}
            <input type="file" className="sr-only" accept="image/png,image/jpeg,image/webp" disabled={!form.can_edit || Boolean(busy)} onChange={(event) => { void upload(event.target.files?.[0]); event.target.value = ''; }} />
          </label>
        </div>
        {form.logo_path !== original.logo_path && <p className="mt-2 text-sm text-[#6B4226]">{t('تم اختيار الشعار — احفظ للاحتفاظ به.', 'Logo chosen — save to keep it.')}</p>}
      </div>
    </div>}
    {!form.can_edit ? <p className="mt-5 text-base text-[#6B4226]">{t('للاطلاع فقط: تحتاج صلاحية إدارة ملف الشركة من مدير النظام للتعديل والحفظ.', 'Read only: you need Company profile management permission from a system administrator to edit and save.')}</p>
      : <Button className="mt-6 min-h-11 w-full bg-[#6B4226] text-base text-[#F8F5E9] shadow-none hover:bg-[#302820] sm:w-auto" disabled={Boolean(busy)} onClick={() => void save()}>
        {busy === 'save' ? <LoaderCircle size={20} className="animate-spin" aria-hidden="true" /> : saved ? <Check size={20} aria-hidden="true" /> : <Save size={20} aria-hidden="true" />}
        {busy === 'save' ? t('جارٍ الحفظ…', 'Saving…') : saved ? t('تم حفظ البيانات', 'Details saved') : t('حفظ بيانات الشركة', 'Save company details')}
      </Button>}
  </section>;
}

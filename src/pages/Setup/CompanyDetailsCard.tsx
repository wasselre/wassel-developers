import { useEffect, useState } from 'react';
import { ImageUp, LoaderCircle, Save } from 'lucide-react';
import Button from '@/components/ui/Button';
import { COMPANY_FILE_MAX_BYTES, companyLogoUrl, getCompanyProfile, uploadCompanyFile } from '@/lib/companyProfile/client';
import type { CompanyProfile } from '@/lib/companyProfile/format';
import { saveCompanyBilling } from '@/lib/setup/client';
import type { SetupStatusItem } from '@/lib/setup/items';
import { useAppStore } from '@/stores/appStore';
import { SetupError, SetupField, SetupStateChip, setupPanelClass, setupSecondaryButtonClass } from './ui';

type TextKey = 'legal_name_ar' | 'legal_name_en' | 'commercial_registration' | 'vat_number' | 'address_ar' | 'address_en' | 'support_email';

export default function CompanyDetailsCard({ item, onSaved }: { item: SetupStatusItem; onSaved: () => Promise<void> }) {
  const isAr = useAppStore((state) => state.language) === 'ar';
  const t = (ar: string, en: string) => isAr ? ar : en;
  const [form, setForm] = useState<CompanyProfile | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<TextKey, string>>>({});
  const [saved, setSaved] = useState(false);

  const load = async () => {
    setLoading(true); setError('');
    try { setForm(await getCompanyProfile()); }
    catch { setError(t('لم نتمكن من قراءة بيانات الشركة. لم تتغير أي بيانات.', 'We could not read the company details. Nothing was changed.')); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!saved) return;
    const timer = window.setTimeout(() => setSaved(false), 2000);
    return () => window.clearTimeout(timer);
  }, [saved]);

  if (loading) return <section className={setupPanelClass} aria-label={t('بيانات الشركة والفاتورة', 'Company and invoice details')}>
    <div className="h-7 w-56 rounded-lg bg-[#E8D9C0]" />
    <div className="mt-6 grid gap-4 md:grid-cols-2">{[0, 1, 2, 3].map((key) => <div key={key} className="h-16 rounded-xl bg-[#E8D9C0]" />)}</div>
  </section>;
  if (!form) return <SetupError retry={t('إعادة المحاولة', 'Try again')} onRetry={() => void load()}>{error}</SetupError>;

  const set = (key: TextKey, value: string) => {
    setForm({ ...form, [key]: value });
    setSaved(false);
  };
  const field = (key: TextKey, labelAr: string, labelEn: string, options: { dir?: 'ltr' | 'rtl'; maxLength: number; type?: string; inputMode?: 'email' | 'numeric' } = { maxLength: 250 }) => {
    const validate = () => {
      const value = form[key].trim();
      let message = '';
      if (key === 'vat_number' && value && !/^3[0-9]{13}3$/.test(value)) message = t('أدخل 15 رقماً بالأرقام الإنجليزية، يبدأ الرقم وينتهي بـ 3.', 'Enter 15 Western digits, starting and ending with 3.');
      if (key === 'commercial_registration' && value && !/^[0-9]{10}$/.test(value)) message = t('أدخل السجل التجاري في 10 أرقام إنجليزية.', 'Enter the 10-digit commercial registration using Western digits.');
      setFieldErrors((current) => ({ ...current, [key]: message }));
    };
    return <SetupField id={`company-${key}`} label={t(labelAr, labelEn)} value={form[key]} disabled={!form.can_edit || busy} error={fieldErrors[key]} onBlur={validate}
      onChange={(event) => set(key, event.target.value)} {...options} />;
  };
  const upload = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true); setError('');
    try {
      const logo_path = await uploadCompanyFile('logo', file);
      setForm({ ...form, logo_path });
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : '';
      setError(reason === 'unsupported_type' ? t('اختر صورة PNG أو JPEG أو WebP. لم يتغير الشعار.', 'Choose a PNG, JPEG or WebP image. The logo was not changed.')
        : reason === 'too_large' ? t(`حجم الصورة أكبر من ${Math.round(COMPANY_FILE_MAX_BYTES / 1024 / 1024)} ميجابايت. اختر صورة أصغر.`, `The image is over ${Math.round(COMPANY_FILE_MAX_BYTES / 1024 / 1024)} MB. Choose a smaller image.`)
          : t('لم يُرفع الشعار. بياناتك ما زالت هنا؛ أعد المحاولة.', 'The logo was not uploaded. Your details are still here; try again.'));
    } finally { setBusy(false); }
  };
  const save = async () => {
    if (!form.legal_name_ar.trim() && !form.legal_name_en.trim()) {
      setError(t('أدخل الاسم النظامي بالعربية أو الإنجليزية قبل الحفظ.', 'Enter the legal name in Arabic or English before saving.'));
      return;
    }
    if (form.vat_number && !/^3[0-9]{13}3$/.test(form.vat_number.trim())) {
      setFieldErrors((current) => ({ ...current, vat_number: t('أدخل 15 رقماً بالأرقام الإنجليزية، يبدأ الرقم وينتهي بـ 3.', 'Enter 15 Western digits, starting and ending with 3.') }));
      return;
    }
    if (form.commercial_registration && !/^[0-9]{10}$/.test(form.commercial_registration.trim())) {
      setFieldErrors((current) => ({ ...current, commercial_registration: t('أدخل السجل التجاري في 10 أرقام إنجليزية.', 'Enter the 10-digit commercial registration using Western digits.') }));
      return;
    }
    setBusy(true); setError(''); setSaved(false);
    try {
      const profile = {
        ...form,
        display_name_ar: form.display_name_ar || form.legal_name_ar,
        display_name_en: form.display_name_en || form.legal_name_en,
      };
      setForm(await saveCompanyBilling(profile));
      setSaved(true);
      await onSaved();
    } catch {
      setError(t('لم تُحفظ البيانات. تحقق من الحقول والاتصال؛ بياناتك ما زالت هنا.', 'The details were not saved. Check the fields and your connection; your entries are still here.'));
    } finally { setBusy(false); }
  };

  return <section id="company-details" className={setupPanelClass} aria-labelledby="company-details-title">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 id="company-details-title" className="text-xl font-bold leading-7 text-[#302820]">{t('بيانات الشركة والفاتورة', 'Company and invoice details')}</h2>
        <p className="mt-1 text-base leading-6 text-[#6B4226]">{t('تظهر هذه البيانات في ملف الشركة وبيانات المشتري في فواتير استخدام الذكاء الاصطناعي.', 'These details fill the company profile and the buyer details on AI use invoices.')}</p>
      </div>
      <SetupStateChip state={item.state} isAr={isAr} />
    </div>
    {error && <div className="mt-4"><SetupError retry={t('إعادة المحاولة', 'Try again')} onRetry={() => void save()}>{error}</SetupError></div>}
    <div className="mt-6 grid gap-4 md:grid-cols-2">
      {field('legal_name_ar', 'الاسم النظامي بالعربية', 'Legal name in Arabic', { maxLength: 250 })}
      {field('legal_name_en', 'الاسم النظامي بالإنجليزية', 'Legal name in English', { dir: 'ltr', maxLength: 250 })}
      {field('commercial_registration', 'السجل التجاري (10 أرقام)', 'Commercial registration (10 digits)', { dir: 'ltr', maxLength: 10, inputMode: 'numeric' })}
      {field('vat_number', 'الرقم الضريبي (15 رقماً)', 'VAT number (15 digits)', { dir: 'ltr', maxLength: 15, inputMode: 'numeric' })}
      {field('address_ar', 'العنوان بالعربية', 'Address in Arabic', { maxLength: 500 })}
      {field('address_en', 'العنوان بالإنجليزية', 'Address in English', { dir: 'ltr', maxLength: 500 })}
      {field('support_email', 'بريد الدعم', 'Support email', { dir: 'ltr', maxLength: 200, type: 'email', inputMode: 'email' })}
      <div>
        <span className="mb-2 block text-base font-medium text-[#6B4226]">{t('شعار الشركة', 'Company logo')}</span>
        <div className="flex min-h-16 flex-wrap items-center gap-3 rounded-xl border border-[rgba(107,66,38,0.20)] p-3">
          {form.logo_path && companyLogoUrl(form) && <img src={companyLogoUrl(form)!} alt={t('شعار الشركة الحالي', 'Current company logo')} className="h-10 max-w-28 object-contain" />}
          <label className={setupSecondaryButtonClass}>
            {busy ? <LoaderCircle size={20} className="animate-spin" aria-hidden="true" /> : <ImageUp size={20} aria-hidden="true" />}
            {t('اختيار شعار', 'Choose logo')}
            <input type="file" className="sr-only" accept="image/png,image/jpeg,image/webp" disabled={!form.can_edit || busy} onChange={(event) => { void upload(event.target.files?.[0]); event.target.value = ''; }} />
          </label>
        </div>
      </div>
    </div>
    {form.can_edit && <div className="mt-6 flex flex-wrap items-center gap-3">
      <Button className="min-h-11 bg-[#6B4226] text-base text-[#F8F5E9] shadow-none hover:bg-[#302820]" disabled={busy} onClick={() => void save()}>
        {busy ? <LoaderCircle size={20} className="animate-spin" aria-hidden="true" /> : <Save size={20} aria-hidden="true" />}
        {busy ? t('جارٍ الحفظ…', 'Saving…') : saved ? t('تم حفظ البيانات', 'Details saved') : t('حفظ بيانات الشركة', 'Save company details')}
      </Button>
      {!form.legal_name_ar.trim() && !form.legal_name_en.trim() && <p className="text-sm text-[#6B4226]">{t('الاسم النظامي مطلوب؛ بقية عناصر الإكمال تتحقق من البيانات المحفوظة.', 'A legal name is required; completion checks the other saved details.')}</p>}
    </div>}
  </section>;
}

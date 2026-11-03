/** Small pieces the Website workspace's tabs share. */
import type { ReactNode } from 'react';
import { Field, inputClass } from '@/pages/Settings/Workspaces/ui';

export const tFor = (isAr: boolean) => (ar: string, en: string) => (isAr ? ar : en);

/** What a refusal from app_site_admin means, in words. */
export function errorText(isAr: boolean, error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const t = tFor(isAr);
  if (message.includes('permission_required')) return t('ليست لديك صلاحية لهذا الإجراء. يضبطها مدير مساحة الموقع في الأدوار.', 'You do not have permission for this. The Website workspace manager sets it in Roles.');
  if (message.includes('version_mismatch')) return t('عدّل شخص آخر هذه البيانات للتو. أعد التحميل ثم أعد تعديلك.', 'Someone else just changed this. Reload, then make your change again.');
  if (message.includes('slug_taken')) return t('هذا العنوان مستخدم لصفحة أخرى. اختر عنوانًا آخر.', 'Another page already uses this address. Choose another.');
  if (message.includes('publish_first')) return t('انشر أول إصدار قبل تشغيل الموقع.', 'Publish a first release before putting the site online.');
  if (message.includes('code_taken')) return t('هذا الرمز مستخدم لرابط آخر.', 'Another link already uses this code.');
  if (message.includes('home_always_on')) return t('الصفحة الرئيسية لا تُخفى.', 'The home page cannot be hidden.');
  if (message.includes('too_far')) return t('أبعد موعد للنشر 90 يومًا.', 'A release can be scheduled at most 90 days ahead.');
  if (message.includes('unsupported_type')) return t('اختر صورة PNG أو JPEG أو WebP.', 'Choose a PNG, JPEG or WebP image.');
  if (message.includes('too_large')) return t('الصورة كبيرة جدًا حتى بعد تصغيرها.', 'The image is too large even after resizing.');
  if (message.includes('invalid_address')) return t('أحد العناوين غير صالح: يبدأ كل عنوان بـ / ولا ينتهي بـ /، والعنوان القديم يختلف عن الجديد.', 'One of the addresses is not valid: each starts with /, does not end with /, and the old one differs from the new one.');
  if (message.includes('invalid_setting') || message.includes('invalid_page')) return t('إحدى القيم غير صالحة. راجع الحقول المعلّمة.', 'One of the values is not valid. Check the marked fields.');
  return message;
}

export function Notice({ tone, children }: { tone: 'error' | 'ok' | 'info'; children: ReactNode }) {
  const tones = { error: 'bg-red-50 border-red-200 text-red-700', ok: 'bg-emerald-50 border-emerald-200 text-emerald-800', info: 'bg-sand/20 border-sand text-charcoal/70' };
  return <p role={tone === 'error' ? 'alert' : 'status'} className={`text-sm border rounded-xl px-4 py-3 mb-4 ${tones[tone]}`}>{children}</p>;
}

/** An Arabic and an English version of one text, side by side. */
export function TextPair({ labelAr, labelEn, ar, en, onAr, onEn, max, rows, disabled }: {
  labelAr: string; labelEn: string; ar: string; en: string; onAr: (v: string) => void; onEn: (v: string) => void; max: number; rows?: number; disabled?: boolean;
}) {
  const input = (value: string, onChange: (v: string) => void, dir: 'rtl' | 'ltr', label: string) => (
    <Field label={`${label} (${value.length}/${max})`}>
      {rows
        ? <textarea className={inputClass} dir={dir} rows={rows} maxLength={max} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} />
        : <input className={inputClass} dir={dir} maxLength={max} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} />}
    </Field>
  );
  return <div className="grid md:grid-cols-2 gap-3">{input(ar, onAr, 'rtl', labelAr)}{input(en, onEn, 'ltr', labelEn)}</div>;
}

export function Toggle({ checked, onChange, label, hint, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string; disabled?: boolean }) {
  return (
    <label className="flex items-start gap-3 text-sm cursor-pointer">
      <input type="checkbox" className="mt-1 w-4 h-4 accent-copper" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span><span className="font-semibold text-charcoal">{label}</span>{hint && <span className="block text-xs text-charcoal/50">{hint}</span>}</span>
    </label>
  );
}

export const formatWhen = (isAr: boolean, iso: string | null | undefined): string => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : new Intl.DateTimeFormat(isAr ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Riyadh',
  }).format(d);
};

/** Small pieces the Website workspace's tabs share. */
import { useCallback, useRef, useState, type ReactNode } from 'react';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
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
  // Never show a raw code or server text: an unknown refusal gets one plain sentence (P6).
  return t('تعذّر إكمال ذلك الآن. لم يُحفظ شيء جديد؛ حاول مرة أخرى.', 'That could not be done right now. Nothing new was saved; try again.');
}

export interface ConfirmRequest { title: string; consequence: string; action: string; run?: () => Promise<void> }
/** One standard ConfirmAction at a time. With `run`, the dialog awaits the real action: a refusal stays in the dialog with retry, nothing is closed or reported done early. */
export function useConfirm() {
  const [request, setRequest] = useState<(ConfirmRequest & { resolve: (ok: boolean) => void }) | null>(null);
  const returnTo = useRef<HTMLElement | null>(null);
  const confirm = useCallback((r: ConfirmRequest) => new Promise<boolean>((resolve) => { returnTo.current = document.activeElement as HTMLElement | null; setRequest({ ...r, resolve }); }), []);
  const dialog = request ? <ConfirmAction open title={request.title} consequence={request.consequence} actionLabel={request.action}
    onClose={() => { request.resolve(false); setRequest(null); requestAnimationFrame(() => returnTo.current?.focus()); }}
    onConfirm={async () => { if (request.run) await request.run(); request.resolve(true); }} /> : null;
  return { confirm, dialog };
}

export function Notice({ tone, children }: { tone: 'error' | 'ok' | 'info'; children: ReactNode }) {
  const tones = { error: 'bg-brand-cream border-brand-earth/30 text-brand-earth', ok: 'bg-sand-light border-sand text-charcoal', info: 'bg-sand/20 border-sand text-(--standard-earth)' };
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
    <label className="flex items-start gap-3 text-base cursor-pointer">
      <input type="checkbox" className="mt-1 w-4 h-4 accent-copper" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span><span className="font-bold text-charcoal">{label}</span>{hint && <span className="block text-sm text-(--standard-earth)">{hint}</span>}</span>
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

/**
 * B6/P2 with the standard TimePicker's own `slots`: every minute of the day (any new minute such as 23:58 can be chosen),
 * plus the value already stored, so nothing is rounded or cut at 23:55.
 */
export function minuteSlots(...current: Array<string | null | undefined>): { time: string }[] {
  const grid: string[] = [];
  for (let m = 0; m < 1440; m += 1) grid.push(`${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
  const extra = current.map((v) => (v ?? '').slice(0, 5)).filter((v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v));
  return [...new Set([...grid, ...extra, '23:59'])].sort().map((time) => ({ time }));
}

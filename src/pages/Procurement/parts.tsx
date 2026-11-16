/**
 * Small pieces every Procurement screen shares: loading and refusal lines, reason forms, state
 * pills, the four-part amount, files and history. Amounts and states come from the database as
 * they are; nothing here adds them up.
 */
import { useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { FileText, History, Loader2, Paperclip, RefreshCw } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useFrameDrawsTitle } from '@/components/layout/WorkspaceFrame';
import { Button } from '@/components/ui/standard/Button';
import { dayText } from '@/lib/commerce/format';
import { ProcApiContext, type Amount, type HistoryEntry, type ProcApi, type ProcFile } from '@/lib/procurement/api';
import { FILE_KIND, HISTORY_ACTION, personName, procError, word, procSar as sar } from '@/lib/procurement/labels';

export function useIsAr(): boolean {
  return useAppStore((s) => s.language) === 'ar';
}

export function useT(): (ar: string, en: string) => string {
  const isAr = useIsAr();
  return (ar, en) => (isAr ? ar : en);
}

/** Loads one call and reloads on demand; `error` is the refusal in the person's words. */
export function useProcLoad<T>(fn: (api: ProcApi) => Promise<T>, deps: unknown[]): { data: T | null; error: string; loading: boolean; reload: () => Promise<void> } {
  const api = useContext(ProcApiContext);
  const isAr = useIsAr();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const reload = useCallback(async () => {
    setLoading(true);
    try { setData(await fn(api)); setError(''); } catch (e) { setError(procError(e, isAr)); } finally { setLoading(false); }
  }, [api, isAr, ...deps]);
  useEffect(() => { void reload(); }, [reload]);
  return { data, error, loading, reload };
}

/** Runs one action, then a follow-up; keeps the refusal to show beside the button. */
export function useAct(): { busy: boolean; error: string; act: (fn: () => Promise<unknown>, after?: () => unknown) => Promise<boolean>; clear: () => void } {
  const isAr = useIsAr();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const act = async (fn: () => Promise<unknown>, after?: () => unknown) => {
    setBusy(true); setError('');
    try { await fn(); await after?.(); return true; } catch (e) { setError(procError(e, isAr)); return false; } finally { setBusy(false); }
  };
  return { busy, error, act, clear: () => setError('') };
}

export function Heading({ title, text, onReload, loading, children }: { title: string; text?: string; onReload?: () => void; loading?: boolean; children?: ReactNode }) {
  const t = useT();
  // DB-UI-1: inside the workspace frame, which draws the section's h1, the eyebrow and the title would repeat it; only
  // the line of description and the actions stay (as HR's, Finance's, Legal's and Property management's do).
  const framed = useFrameDrawsTitle();
  if (framed && !text && !children && !onReload) return null;
  return <div className="app-work-heading">
    {framed ? (text ? <p className="app-work-heading__text">{text}</p> : <span />) : <div><p className="app-eyebrow">{t('المشتريات', 'PROCUREMENT')}</p><h2>{title}</h2>{text && <p>{text}</p>}</div>}
    <div className="flex flex-wrap items-center gap-2">
      {children}
      {onReload && (framed
        // Under the frame the refresh is a standard quiet button, 40 px on a computer and 44 on a phone (B3.2).
        ? <Button tone="quiet" busy={loading} icon={<RefreshCw aria-hidden="true" />} onClick={onReload}>{t('تحديث', 'Refresh')}</Button>
        : <button type="button" className="app-secondary" onClick={onReload} disabled={loading}>{loading ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}{t('تحديث', 'Refresh')}</button>)}
    </div>
  </div>;
}

export function Loading() {
  const t = useT();
  return <p className="flex items-center gap-2 text-sm text-charcoal/60"><Loader2 size={16} className="animate-spin" />{t('جارٍ التحميل…', 'Loading…')}</p>;
}

export function Refusal({ text }: { text: string }) {
  if (!text) return null;
  return <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{text}</p>;
}

export function Note({ children, tone = 'info' }: { children: ReactNode; tone?: 'info' | 'warn' }) {
  return <p className={`rounded-lg p-2 text-xs ${tone === 'warn' ? 'bg-amber-50 text-amber-900' : 'bg-[#f7f2ec] text-charcoal/80'}`}>{children}</p>;
}

export function Empty({ text }: { text: string }) {
  return <div className="app-empty"><p>{text}</p></div>;
}

const TONES: Record<string, string> = {
  good: 'bg-emerald-100 text-emerald-800', warn: 'bg-amber-100 text-amber-800', bad: 'bg-red-100 text-red-800',
  info: 'bg-[#f2eef9] text-[#6B4226]', quiet: 'bg-slate-100 text-slate-700',
};
export function Pill({ text, tone = 'quiet' }: { text: string; tone?: keyof typeof TONES }) {
  return <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${TONES[tone]}`}>{text}</span>;
}

export function Section({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }) {
  return <section className="min-w-0 space-y-2 rounded-xl border border-[#e3ccb866] bg-white p-3">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-semibold text-[#6B4226]">{title}</h3>{actions}</div>
    {children}
  </section>;
}

/**
 * A step that cannot be undone: the first press says what it will do, with the amount; only the
 * second does it (R17-U-9).
 */
export function ConfirmButton({ label, question, busy, onConfirm }: { label: string; question: string; busy?: boolean; onConfirm: () => void }) {
  const t = useT();
  const [asking, setAsking] = useState(false);
  if (!asking) return <button type="button" className="app-secondary" disabled={busy} onClick={() => setAsking(true)}>{label}</button>;
  return <span role="group" className="flex w-full flex-wrap items-center gap-2 rounded-lg bg-amber-50 p-2 text-xs">
    <span className="min-w-0 break-words">{question}</span>
    <button type="button" className="app-primary" disabled={busy} onClick={() => { setAsking(false); onConfirm(); }}>{t('تأكيد', 'Confirm')}</button>
    <button type="button" className="app-secondary" onClick={() => setAsking(false)}>{t('رجوع', 'Back')}</button>
  </span>;
}

/** A quantity and its unit: only the number is isolated, so an Arabic unit reads in its place (R17-U-5). */
export function QtyUnit({ qty, unit }: { qty: string | number | null | undefined; unit?: string | null }) {
  return <span className="whitespace-nowrap"><bdi dir="ltr">{qty ?? '—'}</bdi>{unit ? <> {unit}</> : null}</span>;
}

/** A small inline form that asks for one reason (or note) before acting. */
export function ReasonForm({ label, action, onSubmit, onClose, optional = false }: { label: string; action: string; onSubmit: (reason: string) => Promise<unknown>; onClose: () => void; optional?: boolean }) {
  const t = useT();
  const isAr = useIsAr();
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return <form className="flex flex-wrap items-end gap-2 rounded-lg bg-cream/40 p-2" onSubmit={async (e) => {
    e.preventDefault(); setBusy(true); setError('');
    try { await onSubmit(reason); } catch (err) { setError(procError(err, isAr)); } finally { setBusy(false); }
  }}>
    <label className="grid min-w-[200px] flex-1 gap-1 text-xs">{label}<input className="form-input w-full text-xs" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} required={!optional} /></label>
    <button type="submit" className="app-secondary" disabled={busy}>{action}</button>
    <button type="button" className="app-secondary" onClick={onClose}>{t('إغلاق', 'Close')}</button>
    {error && <p role="alert" className="w-full text-xs text-red-700">{error}</p>}
  </form>;
}

/** Every amount in four parts (ruling 8): before VAT, the rate, VAT and the total. */
export function AmountBlock({ amount, compact = false }: { amount: Amount | null | undefined; compact?: boolean }) {
  const t = useT();
  const isAr = useIsAr();
  if (!amount) return <span>—</span>;
  if (compact) return <span className="text-xs">{t('قبل الضريبة', 'Before VAT')} <strong>{sar(amount.before_vat, isAr)}</strong> · {t('الإجمالي', 'Total')} <strong>{sar(amount.total, isAr)}</strong></span>;
  return <dl className="grid grid-cols-2 gap-x-3 gap-y-1 rounded-lg bg-[#f7f2ec] p-2 text-xs sm:grid-cols-4">
    <div><dt className="text-charcoal/60">{t('المبلغ قبل الضريبة', 'Before VAT')}</dt><dd className="font-semibold">{sar(amount.before_vat, isAr)}</dd></div>
    <div><dt className="text-charcoal/60">{t('نسبة الضريبة', 'VAT rate')}</dt><dd className="font-semibold">{Number(amount.vat_rate)}%</dd></div>
    <div><dt className="text-charcoal/60">{t('ضريبة القيمة المضافة', 'VAT')}</dt><dd className="font-semibold">{sar(amount.vat, isAr)}</dd></div>
    <div><dt className="text-charcoal/60">{t('الإجمالي شامل الضريبة', 'Total with VAT')}</dt><dd className="font-semibold">{sar(amount.total, isAr)}</dd></div>
  </dl>;
}

export function Day({ value }: { value: string | null | undefined }) {
  const isAr = useIsAr();
  return <>{dayText(value, isAr)}</>;
}

/** When something happened, in Riyadh time. */
export function When({ value }: { value: string | null | undefined }) {
  const isAr = useIsAr();
  if (!value) return <>—</>;
  const d = new Date(value);
  return <>{Number.isNaN(d.getTime()) ? value : d.toLocaleString(isAr ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Riyadh' })}</>;
}

/** Today in Riyadh as YYYY-MM-DD, whatever the device's zone. */
export function riyadhToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

export function text(v: unknown): string {
  return v === null || v === undefined ? '' : String(v);
}

/** The files on a row, each opening in a new tab; optionally one button to attach another. */
export function Files({ files, onAttach, attachLabel, capture }: { files: ProcFile[] | undefined; onAttach?: (file: File) => Promise<unknown>; attachLabel?: string; capture?: boolean }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(ProcApiContext);
  const input = useRef<HTMLInputElement>(null);
  const { busy, error, act } = useAct();
  return <div className="space-y-1 text-xs">
    {(files ?? []).length === 0 && <p className="text-charcoal/60">{t('لا توجد ملفات.', 'No files.')}</p>}
    <ul className="space-y-1">{(files ?? []).map((f) => <li key={f.id} className="flex min-w-0 flex-wrap items-center gap-2">
      <FileText size={13} aria-hidden="true" />
      <button type="button" className="min-w-0 break-all text-start underline" onClick={() => void act(() => api.openFile(f.file_id))}>{f.name ?? f.file_id}</button>
      <Pill text={word(FILE_KIND, f.kind, isAr)} />
      <span className="text-charcoal/60">{personName(f.added_by, isAr)}</span>
    </li>)}</ul>
    {onAttach && <>
      <button type="button" className="app-secondary" disabled={busy} onClick={() => input.current?.click()}><Paperclip size={13} />{attachLabel ?? t('إرفاق ملف', 'Attach a file')}</button>
      <input ref={input} type="file" className="hidden" {...(capture ? { accept: 'image/*,application/pdf', capture: 'environment' } : {})}
        onChange={(e) => { const f = e.target.files?.[0]; if (f) void act(() => onAttach(f)); e.target.value = ''; }} />
    </>}
    <Refusal text={error} />
  </div>;
}

/** A row's change history, for holders of procurement.history.view. */
export function HistoryButton({ entity, id }: { entity: string; id: string }) {
  const t = useT();
  const isAr = useIsAr();
  const [open, setOpen] = useState(false);
  const { data, error } = useProcLoad<HistoryEntry[] | null>((api) => (open ? api.history(entity, id) : Promise.resolve(null)), [open, entity, id]);
  return <div className="text-xs">
    <button type="button" className="app-secondary" onClick={() => setOpen(!open)}><History size={13} />{open ? t('إخفاء السجل', 'Hide history') : t('سجل التغييرات', 'Change history')}</button>
    {open && <div className="mt-2 space-y-1">
      <Refusal text={error} />
      {!data && !error && <Loading />}
      {data && data.length === 0 && <p className="text-charcoal/60">{t('لا يوجد شيء بعد.', 'Nothing yet.')}</p>}
      <ul className="space-y-1">{(data ?? []).map((h) => <li key={h.id} className="rounded bg-slate-50 p-1.5">
        <strong>{word(HISTORY_ACTION, h.action, isAr)}</strong> · {personName(h.by, isAr)} · <When value={h.at} />{h.reason ? ` · ${h.reason}` : ''}
      </li>)}</ul>
    </div>}
  </div>;
}

/** Shown on every section while Procurement is switched off. */
export function OffBanner({ on }: { on: boolean | undefined }) {
  const t = useT();
  if (on !== false) return null;
  return <Note tone="warn">{t('المشتريات متوقفة حالياً، فلا تُقبل تغييرات حتى يعاد تشغيلها من الإعدادات.', 'Procurement is switched off, so no changes are taken until it is switched on in Settings.')}</Note>;
}

/** A number typed in Arabic or Persian digits, as the database reads it. */
export function asciiNumber(v: string): string {
  return v.replace(/[٠-٩۰-۹]/g, (d) => String((d.charCodeAt(0) & 0x0f) % 10)).replace('٫', '.').replace(/,/g, '');
}

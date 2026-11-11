import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Check, Inbox, Loader2, RefreshCw } from 'lucide-react';
import Button from '@/components/ui/Button';
import { useAppStore } from '@/stores/appStore';
import { amountWords, formatAmountInput, planError, westernDigits } from './planFormat';

export type PlanText = (en: string, ar: string) => string;
export interface PlanLanguage { isAr: boolean; t: PlanText }

export function usePlanLanguage(): PlanLanguage {
  const isAr = useAppStore((state) => state.language === 'ar');
  return { isAr, t: (en, ar) => westernDigits(isAr ? ar : en) };
}

export interface RetainedRead<T> {
  data: T | null;
  loading: boolean;
  error: unknown;
  reload: () => Promise<void>;
  accept: (data: T) => void;
}

export function useRetainedRead<T>(key: string, read: () => Promise<T>): RetainedRead<T> {
  const request = useRef(0);
  const currentKey = useRef(key);
  currentKey.current = key;
  const [snapshot, setSnapshot] = useState<{ key: string; data: T } | null>(null);
  const [failure, setFailure] = useState<{ key: string; error: unknown } | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const reload = useCallback(async () => {
    const id = ++request.current;
    setPending(key);
    setFailure(null);
    try {
      const data = await read();
      if (request.current !== id) return;
      setSnapshot({ key, data });
    } catch (error) {
      if (request.current === id) setFailure({ key, error });
    } finally {
      if (request.current === id) setPending(null);
    }
  }, [key, read]);
  useEffect(() => {
    void reload();
    return () => { request.current += 1; };
  }, [reload]);
  const accept = useCallback((data: T) => {
    setSnapshot({ key: currentKey.current, data });
    setFailure(null);
  }, []);
  return {
    data: snapshot?.key === key ? snapshot.data : null,
    loading: pending === key,
    error: failure?.key === key ? failure.error : null,
    reload,
    accept,
  };
}

export function PlanButton({ children, onClick, disabled = false, busy = false, tone = 'primary', label, type = 'button', className = '' }: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  busy?: boolean;
  tone?: 'primary' | 'secondary' | 'quiet' | 'danger';
  label?: string;
  type?: 'button' | 'submit';
  className?: string;
}) {
  const tones = {
    primary: 'w-full sm:w-auto bg-brand-earth! text-brand-cream! hover:bg-brand-shade! border border-brand-earth',
    secondary: 'bg-white! text-brand-earth! hover:bg-brand-cream! border border-brand-earth/20',
    quiet: 'bg-transparent! text-brand-earth! hover:bg-brand-sand!',
    danger: 'bg-plan-danger! text-white! border border-plan-danger',
  };
  return <Button variant="ghost" aria-label={label} type={type} disabled={disabled || busy} onClick={onClick}
    className={`min-h-12 sm:min-h-10 px-4! py-2! gap-2 text-base! font-bold transition-none! shadow-none! focus:ring-brand-copper/40! ${tones[tone]} ${className}`}>
    {busy && <Loader2 size={20} aria-hidden="true" className="animate-spin" />}
    {children}
  </Button>;
}

export function Panel({ title, hint, actions, children, id }: { title: string; hint?: string; actions?: ReactNode; children: ReactNode; id?: string }) {
  return <section id={id} className="mb-4 rounded-2xl border border-brand-earth/20 bg-white p-4 sm:p-6">
    <div className="mb-4 flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        <h2 className="text-xl font-bold leading-normal text-brand-earth">{title}</h2>
        {hint && <p className="mt-1 text-sm leading-7 text-brand-earth">{hint}</p>}
      </div>
      {actions && <div className="flex max-w-full flex-wrap gap-2">{actions}</div>}
    </div>
    {children}
  </section>;
}

export function PlanEmpty({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return <div className="flex flex-col items-center gap-3 py-6 text-center">
    <Inbox size={20} aria-hidden="true" className="text-brand-copper" />
    <p className="text-base leading-7 text-brand-earth">{children}</p>
    {action}
  </div>;
}

export function StatusChip({ children, tone = 'sand' }: { children: ReactNode; tone?: 'sand' | 'danger' | 'success' }) {
  const tones = {
    sand: 'bg-brand-sand text-brand-shade',
    danger: 'bg-plan-danger-soft text-plan-danger',
    success: 'bg-plan-success-soft text-plan-success',
  };
  return <span className={`inline-flex min-h-7 items-center rounded-full px-3 py-1 text-sm font-bold ${tones[tone]}`}>{children}</span>;
}

export function Notice({ children, tone = 'info', action }: { children: ReactNode; tone?: 'info' | 'success' | 'danger'; action?: ReactNode }) {
  const tones = {
    info: 'border-brand-earth/20 bg-brand-sand/40 text-brand-earth',
    success: 'border-plan-success bg-plan-success-soft text-plan-success',
    danger: 'border-plan-danger bg-plan-danger-soft text-plan-danger',
  };
  return <div role={tone === 'danger' ? 'alert' : 'status'} className={`mb-4 rounded-xl border p-4 text-base leading-7 ${tones[tone]}`}>
    <div>{children}</div>
    {action && <div className="mt-3">{action}</div>}
  </div>;
}

export function TextField({ label, value, onChange, disabled = false, error, hint, type = 'text', inputMode, autoFocus = false, ariaLabel }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  error?: string;
  hint?: string;
  type?: 'text' | 'search';
  inputMode?: 'decimal' | 'text' | 'search';
  autoFocus?: boolean;
  ariaLabel?: string;
}) {
  const id = useId();
  const describedBy = `${id}-hint ${id}-error`;
  const labelClass = 'pointer-events-none absolute inset-x-4 top-1 z-10 text-sm leading-6 text-brand-earth peer-placeholder-shown:top-1/2 peer-placeholder-shown:-translate-y-1/2 peer-placeholder-shown:text-base peer-focus:top-1! peer-focus:translate-y-0! peer-focus:text-sm!';
  return <div>
    <label className="relative block text-brand-shade">
      <input aria-label={ariaLabel ?? label} aria-describedby={describedBy} aria-invalid={Boolean(error)} type={type} inputMode={inputMode} dir="ltr" autoFocus={autoFocus} placeholder=" "
        className="peer min-h-14 w-full rounded-xl border border-brand-earth/20 bg-white px-4 pb-2 pt-6 text-base text-brand-shade outline-none focus:ring-2 focus:ring-brand-copper disabled:opacity-50"
        value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)} />
      <span className={labelClass}>{label}</span>
    </label>
    {hint && <p id={`${id}-hint`} className="mt-1 text-sm leading-6 text-brand-earth">{hint}</p>}
    {error && <p id={`${id}-error`} role="alert" className="mt-1 text-sm leading-6 text-plan-danger">{error}</p>}
  </div>;
}

export function MoneyField({ label, value, onChange, disabled = false, error, hint, isAr, onBlur, ariaLabel }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  error?: string;
  hint?: string;
  isAr: boolean;
  onBlur?: () => void;
  ariaLabel?: string;
}) {
  const id = useId();
  const words = amountWords(value, isAr);
  const describedBy = `${id}-hint ${id}-error`;
  const labelClass = 'pointer-events-none absolute inset-x-4 top-1 z-10 text-sm leading-6 text-brand-earth peer-placeholder-shown:top-1/2 peer-placeholder-shown:-translate-y-1/2 peer-placeholder-shown:text-base peer-focus:top-1! peer-focus:translate-y-0! peer-focus:text-sm!';
  return <div>
    <label className="relative block text-brand-shade">
      <input aria-label={ariaLabel ?? label} aria-describedby={describedBy} aria-invalid={Boolean(error)} type="text" inputMode="decimal" dir="ltr" placeholder=" "
        className="peer min-h-14 w-full rounded-xl border border-brand-earth/20 bg-white px-4 pb-2 pt-6 text-base text-brand-shade outline-none focus:ring-2 focus:ring-brand-copper disabled:opacity-50"
        value={formatAmountInput(value)} disabled={disabled} onBlur={onBlur} onChange={(event) => onChange(westernDigits(event.target.value).replace(/,/g, ''))} />
      <span className={labelClass}>{label}</span>
    </label>
    <p id={`${id}-hint`} className="mt-1 text-sm leading-6 text-brand-earth">{words ?? hint}</p>
    {hint && words && <p className="text-sm leading-6 text-brand-earth">{hint}</p>}
    {error && <p id={`${id}-error`} role="alert" className="mt-1 text-sm leading-6 text-plan-danger">{error}</p>}
  </div>;
}

export function LoadingSkeleton({ label }: { label: string }) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setVisible(true), 300);
    return () => clearTimeout(timer);
  }, []);
  if (!visible) return null;
  return <div role="status" aria-label={label} className="space-y-3 py-3">
    <span className="sr-only">{label}</span>
    <div className="h-6 w-2/5 rounded-xl bg-brand-sand/40" />
    <div className="h-20 rounded-xl bg-brand-sand/40" />
    <div className="h-12 rounded-xl bg-brand-sand/40" />
  </div>;
}

export function RetryButton({ t, onClick, disabled = false, primary = false }: { t: PlanText; onClick: () => void; disabled?: boolean; primary?: boolean }) {
  return <PlanButton tone={primary ? 'primary' : 'secondary'} onClick={onClick} disabled={disabled}><RefreshCw size={20} aria-hidden="true" />{t('Retry', 'إعادة المحاولة')}</PlanButton>;
}

export function RefreshReadButton({ read, t }: { read: Pick<RetainedRead<unknown>, 'loading' | 'reload'>; t: PlanText }) {
  return <div className="mb-3 flex justify-end"><PlanButton tone="secondary" onClick={() => void read.reload()} disabled={read.loading}><RefreshCw size={20} aria-hidden="true" />{t('Refresh', 'تحديث')}</PlanButton></div>;
}

export function ReadBoundary<T>({ read, t, isAr, empty, isEmpty, emptyAction, showRefresh = true, children }: {
  read: RetainedRead<T>;
  t: PlanText;
  isAr: boolean;
  empty: string;
  isEmpty?: (data: T) => boolean;
  emptyAction?: ReactNode;
  showRefresh?: boolean;
  children: (data: T) => ReactNode;
}) {
  if (!read.data) {
    if (read.error !== null && read.error !== undefined) {
      return <Notice tone="danger" action={<RetryButton primary t={t} onClick={() => void read.reload()} disabled={read.loading} />}>{planError(read.error, isAr)}</Notice>;
    }
    return <LoadingSkeleton label={t('Loading…', 'جارٍ التحميل…')} />;
  }
  const emptyState = isEmpty?.(read.data) === true && !read.error;
  return <>
    {showRefresh && <RefreshReadButton read={read} t={t} />}
    {read.error !== null && read.error !== undefined && <Notice tone="danger" action={<RetryButton t={t} onClick={() => void read.reload()} disabled={read.loading} />}>
      {planError(read.error, isAr)} {t('The last successfully read information remains visible.', 'تبقى آخر بيانات قُرئت بنجاح ظاهرة.')}
    </Notice>}
    {read.loading && <p role="status" className="mb-3 text-sm leading-6 text-brand-earth">{t('Refreshing… The visible information is the last successful read.', 'جارٍ التحديث… المعلومات الظاهرة هي آخر قراءة ناجحة.')}</p>}
    {emptyState ? <PlanEmpty action={emptyAction ?? <PlanButton onClick={() => void read.reload()}><RefreshCw size={20} aria-hidden="true" />{t('Refresh', 'تحديث')}</PlanButton>}>{empty}</PlanEmpty> : children(read.data)}
  </>;
}

export function Figure({ label, value, note, strong = false, wide = false }: { label: string; value: string; note?: string; strong?: boolean; wide?: boolean }) {
  return <div className={`min-w-0${wide ? ' col-span-2 sm:col-span-1' : ''}`}>
    <div className="text-sm leading-6 text-brand-earth">{label}</div>
    <div className={`${strong ? 'text-2xl sm:text-3xl text-brand-earth' : 'text-lg text-brand-shade'} font-extrabold leading-normal wrap-break-word`}><bdi>{value}</bdi></div>
    {note && <div className="text-sm leading-6 text-brand-earth">{note}</div>}
  </div>;
}

export const linkClass = 'inline-flex min-h-11 items-center text-brand-earth font-bold underline underline-offset-4';
export const secondaryLinkClass = 'inline-flex min-h-11 sm:min-h-10 items-center justify-center gap-2 rounded-xl border border-brand-earth/20 bg-white px-4 py-2 text-base font-bold text-brand-earth';
export const primaryLinkClass = 'inline-flex min-h-12 sm:min-h-10 items-center justify-center gap-2 rounded-xl border border-brand-earth bg-brand-earth px-4 py-2 text-base font-bold text-brand-cream';
export const tableClass = 'w-full min-w-[38rem] text-base text-start';
export const tableWrapClass = 'hidden sm:block overflow-x-auto';
export const stickyColumnClass = 'sticky start-0 bg-white';
export const pageTitleClass = 'text-2xl sm:text-[28px] font-bold leading-normal text-brand-earth';
export const savedIcon = <Check size={20} aria-hidden="true" />;

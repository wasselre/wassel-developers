import { Children, isValidElement, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, Inbox, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { TextField as StandardTextField } from '@/components/ui/standard/Field';
import { LoadingShapes, NoAccessState } from '@/components/ui/standard/States';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { Overlay, type OverlayAction } from '@/components/ui/standard/Overlay';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { useDelayedFlag } from '@/components/ui/standard/useDelayedFlag';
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
  reload: () => Promise<boolean>;
  attempt: number;
  accept: (data: T) => void;
}

export function useRetainedRead<T>(key: string, read: () => Promise<T>): RetainedRead<T> {
  const request = useRef(0);
  const currentKey = useRef(key);
  currentKey.current = key;
  const [snapshot, setSnapshot] = useState<{ key: string; data: T } | null>(null);
  const [failure, setFailure] = useState<{ key: string; error: unknown } | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const reload = useCallback(async () => {
    const id = ++request.current;
    setPending(key);
    try {
      const data = await read();
      if (request.current !== id) return false;
      setSnapshot({ key, data }); setFailure(null); return true;
    } catch (error) {
      if (request.current === id) { setFailure({ key, error }); setAttempt((value) => value + 1); }
      return false;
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
    attempt, reload,
    accept,
  };
}

export function PlanButton({ children, onClick, disabled = false, busy = false, tone = 'primary', label, disabledReason, type = 'button', className = '' }: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  busy?: boolean;
  tone?: 'primary' | 'secondary' | 'quiet' | 'danger';
  label?: string;
  disabledReason?: string;
  type?: 'button' | 'submit';
  className?: string;
}) {
  const narrow = useNarrowScreen();
  const content = Children.toArray(children), first = content[0];
  const icon = isValidElement<{ size?: number }>(first) && typeof first.props.size === 'number' ? first : undefined;
  return <Button icon={icon} fullWidth={narrow && tone === 'primary'} disabledReason={disabledReason} tone={tone === 'primary' ? 'main' : tone} aria-label={label} type={type}
    disabled={disabled} busy={busy} onClick={onClick} className={className}>{icon ? content.slice(1) : children}</Button>;
}

export function Panel({ title, hint, actions, children, id }: { title: string; hint?: string; actions?: ReactNode; children: ReactNode; id?: string }) {
  return <section id={id} className="mb-4 rounded-2xl border border-brand-earth/20 bg-white p-4 sm:p-6">
    <div className="mb-4 flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        <h2 className="text-xl font-bold leading-normal text-brand-earth">{title}</h2>
        {hint && <p className="mt-1 text-lg leading-7 text-brand-earth">{hint}</p>}
      </div>
      {actions && <div className="flex max-w-full flex-wrap gap-2">{actions}</div>}
    </div>
    {children}
  </section>;
}

export function PlanEmpty({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return <div className="flex flex-col items-center gap-3 py-6 text-center">
    <Inbox size={20} aria-hidden="true" className="text-brand-copper" />
    <p className="text-lg leading-7 text-brand-earth">{children}</p>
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
  const initial = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  useEffect(() => { if (autoFocus) initial.current?.focus(); }, [autoFocus]);
  return <StandardTextField label={ariaLabel ?? label} value={value} onChange={onChange} disabled={disabled}
    error={error} hint={hint} type={type} inputMode={inputMode} dir="ltr" inputRef={initial} />;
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
  const words = amountWords(value, isAr);
  return <StandardTextField label={ariaLabel ?? label} value={formatAmountInput(value)} disabled={disabled}
    error={error} hint={words ?? hint} support={words && hint ? hint : undefined} inputMode="decimal" dir="ltr"
    onBlur={onBlur} onChange={(next) => onChange(westernDigits(next).replace(/,/g, ''))} />;
}

export function LoadingSkeleton({ label }: { label: string }) {
  const shown = useDelayedFlag(true);
  return shown ? <LoadingShapes variant="cards" label={label} delay={0} /> : null;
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
  const [dismissed, setDismissed] = useState<unknown>(null);
  const denied = read.error instanceof Error && /permission[_ ]required|permission denied|42501/i.test(read.error.message);
  if (denied) return <NoAccessState message={isAr ? 'لا تملك صلاحية فتح هذه البيانات. اطلب من مشرف منحك الوصول.' : 'You do not have permission to open this. Ask an admin to grant you access.'} />;
  const retry = async () => { if (!await read.reload()) throw new UserFacingError(planError(read.error, isAr)); };
  if (!read.data) {
    if (read.error !== null && read.error !== undefined) {
      return <FailureBanner placement="in-place" attempt={read.attempt} message={planError(read.error, isAr)} onRetry={retry} retryLabel={t('Retry', 'إعادة المحاولة')} />;
    }
    return <LoadingSkeleton label={t('Loading…', 'جارٍ التحميل…')} />;
  }
  const emptyState = isEmpty?.(read.data) === true && !read.error;
  return <>
    {showRefresh && <RefreshReadButton read={read} t={t} />}
    {read.error !== null && read.error !== undefined && read.error !== dismissed && <FailureBanner attempt={read.attempt}
      message={`${planError(read.error, isAr)} ${t('The last successfully read information remains visible.', 'تبقى آخر بيانات قُرئت بنجاح ظاهرة.')}`}
      onClose={() => setDismissed(read.error)} onRetry={retry} retryLabel={t('Retry', 'إعادة المحاولة')} />}
    {read.loading && <p role="status" className="mb-3 text-sm leading-6 text-brand-earth">{t('Refreshing… The visible information is the last successful read.', 'جارٍ التحديث… المعلومات الظاهرة هي آخر قراءة ناجحة.')}</p>}
    {emptyState ? <PlanEmpty action={emptyAction ?? <PlanButton onClick={() => void read.reload()}><RefreshCw size={20} aria-hidden="true" />{t('Refresh', 'تحديث')}</PlanButton>}>{empty}</PlanEmpty> : children(read.data)}
  </>;
}

export function Figure({ label, value, note, strong = false, wide = false }: { label: string; value: string; note?: string; strong?: boolean; wide?: boolean }) {
  return <div className={`min-w-0${wide ? ' col-span-2 sm:col-span-1' : ''}`}>
    <div className="text-base leading-6 text-brand-earth">{label}</div>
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

/** Actual shared overlay for Plan popups; the existing billing callbacks stay with their owning screen. */
export function PlanDialog({ open, onClose, title, children, closeBlocked = false, primary }: {
  open: boolean; onClose: () => void; title: string; children: ReactNode; closeBlocked?: boolean; primary?: OverlayAction;
}) {
  const { t } = usePlanLanguage();
  return <Overlay open={open} onClose={onClose} title={title} closeBlocked={closeBlocked} primary={primary}
    closeDisabledReason={closeBlocked ? t('Wait for the current action to finish.', 'انتظر حتى ينتهي الإجراء الجاري.') : undefined}
    secondary={{ label: t('Close', 'إغلاق'), onClick: onClose,
      disabledReason: closeBlocked ? t('Wait for the current action to finish.', 'انتظر حتى ينتهي الإجراء الجاري.') : undefined }}>{children}</Overlay>;
}

/** Questions with structured financial detail reuse the shared layer and its safe Cancel focus. */
export function PlanConfirmation({ open, onClose, title, message, confirmLabel, cancelLabel, busy = false, onConfirm, danger = false }: {
  open: boolean; onClose: () => void; title: string; message: ReactNode; confirmLabel: string; cancelLabel: string;
  busy?: boolean; onConfirm: () => void | Promise<void>; danger?: boolean;
}) {
  const { t } = usePlanLanguage();
  return <Overlay open={open} onClose={onClose} title={title} closeBlocked={busy}
    closeDisabledReason={busy ? t('Wait for the current action to finish.', 'انتظر حتى ينتهي الإجراء الجاري.') : undefined}
    primary={{ label: confirmLabel, onClick: onConfirm, busy, tone: danger ? 'danger' : 'main' }}
    secondary={{ label: cancelLabel, onClick: onClose, initialFocus: true,
      disabledReason: busy ? t('Wait for the current action to finish.', 'انتظر حتى ينتهي الإجراء الجاري.') : undefined }}>{message}</Overlay>;
}

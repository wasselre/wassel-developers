import type { ChangeEvent, InputHTMLAttributes } from 'react';
import { Check, Circle, Minus } from 'lucide-react';
import type { SetupItemState } from '@/lib/setup/items';
import { TextField } from '@/components/ui/standard/Field';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { useDelayedFlag } from '@/components/ui/standard/useDelayedFlag';

export const setupPanelClass = 'rounded-2xl border border-(--standard-border-20) bg-white p-4 sm:p-6';
export const setupButtonClass = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 py-2 text-base font-bold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-(--standard-copper) focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50';
export const setupSecondaryButtonClass = `${setupButtonClass} border border-(--standard-border-30) bg-white text-(--standard-earth) hover:bg-(--standard-cream)`;
export const setupQuietButtonClass = `${setupButtonClass} bg-transparent text-(--standard-earth) hover:bg-(--standard-cream)`;

interface SetupFieldProps extends InputHTMLAttributes<HTMLInputElement> { id: string; label: string; error?: string }
/** Keep existing setup event callbacks while using the real shared field and label/error association. */
export function SetupField({ id, label, error, className, value, onChange, type, disabled, required, readOnly, maxLength, inputMode, dir, placeholder, autoComplete, name }: SetupFieldProps) {
  const types = { email: 'email', tel: 'tel', url: 'url', password: 'password', search: 'search' } as const;
  const fieldType = types[type as keyof typeof types] ?? 'text';
  const fieldDir = dir === 'rtl' ? 'rtl' : dir === 'ltr' ? 'ltr' : dir === 'auto' ? 'auto' : undefined;
  return <TextField id={id} name={name} label={label} value={String(value ?? '')} error={error} className={className} type={fieldType}
    disabled={disabled} required={required} readOnly={readOnly} maxLength={maxLength} inputMode={inputMode} dir={fieldDir} placeholder={placeholder} autoComplete={autoComplete}
    onFocus={() => { if (readOnly && document.activeElement instanceof HTMLInputElement) document.activeElement.select(); }}
    onChange={(_value, event) => { if (event) onChange?.(event as ChangeEvent<HTMLInputElement>); }} />;
}

export function SetupStateChip({ state, isAr }: { state: SetupItemState; isAr: boolean }) {
  const label = state === 'done' ? (isAr ? 'مكتمل' : 'Done') : state === 'skipped' ? (isAr ? 'غير مطلوب' : 'Not needed') : (isAr ? 'لم يكتمل' : 'Open');
  const style = state === 'done' ? 'bg-(--standard-success-surface) text-(--standard-success)' : state === 'skipped' ? 'bg-(--standard-sand) text-(--standard-earth)' : 'border border-(--standard-border-20) bg-white text-(--standard-earth)';
  const Icon = state === 'done' ? Check : state === 'skipped' ? Minus : Circle;
  return <span className={`inline-flex min-h-7 shrink-0 items-center gap-1 rounded-full px-3 text-sm font-bold ${style}`}><Icon size={16} aria-hidden="true" />{label}</span>;
}

export function useSetupSkeleton(loading: boolean): boolean { return useDelayedFlag(loading); }

export function SetupError({ children, retry, onRetry, onClose, attempt = 1 }: {
  children: string; retry?: string; onRetry?: () => void | boolean | Promise<void | boolean>; onClose?: () => void; attempt?: number;
}) {
  const tryAgain = onRetry ? async () => { if (await onRetry() === false) throw new UserFacingError(children); } : undefined;
  return onClose ? <FailureBanner message={children} attempt={attempt} onRetry={tryAgain} retryLabel={retry} onClose={onClose} />
    : <FailureBanner placement="in-place" message={children} attempt={attempt} onRetry={tryAgain} retryLabel={retry} />;
}

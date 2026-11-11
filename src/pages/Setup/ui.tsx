import { useEffect, useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { Check, Circle, Minus } from 'lucide-react';
import type { SetupItemState } from '@/lib/setup/items';

export const setupPanelClass = 'rounded-2xl border border-[rgba(107,66,38,0.20)] bg-white p-4 sm:p-6';
export const setupButtonClass = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 py-2 text-base font-bold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#B8734F] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50';
export const setupSecondaryButtonClass = `${setupButtonClass} border border-[rgba(107,66,38,0.30)] bg-white text-[#6B4226] hover:bg-[#F8F5E9]`;
export const setupQuietButtonClass = `${setupButtonClass} bg-transparent text-[#6B4226] hover:bg-[#F8F5E9]`;

interface SetupFieldProps extends InputHTMLAttributes<HTMLInputElement> {
  id: string;
  label: string;
  error?: string;
}

export function SetupField({ id, label, error, className = '', ...props }: SetupFieldProps) {
  return <div>
    <div className="relative">
      <label htmlFor={id} className="pointer-events-none absolute start-4 top-1 z-10 text-base font-medium leading-6 text-[#6B4226]">{label}</label>
      <input id={id} className={`min-h-16 w-full rounded-xl border bg-white px-4 pb-2 pt-7 text-base leading-6 text-[#302820] outline-none transition-colors focus:border-[#B8734F] focus:ring-2 focus:ring-[rgba(184,115,79,0.25)] disabled:bg-[#F8F5E9] ${error ? 'border-[#8E2F22]' : 'border-[rgba(107,66,38,0.25)]'} ${className}`} aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-error` : undefined} {...props} />
    </div>
    {error && <p id={`${id}-error`} className="mt-1 text-sm leading-5 text-[#8E2F22]">{error}</p>}
  </div>;
}

export function SetupStateChip({ state, isAr }: { state: SetupItemState; isAr: boolean }) {
  const label = state === 'done' ? (isAr ? 'مكتمل' : 'Done') : state === 'skipped' ? (isAr ? 'غير مطلوب' : 'Not needed') : (isAr ? 'لم يكتمل' : 'Open');
  const style = state === 'done' ? 'bg-[#E2ECDF] text-[#2F5634]' : state === 'skipped' ? 'bg-[#E8D9C0] text-[#6B4226]' : 'border border-[rgba(107,66,38,0.20)] bg-white text-[#6B4226]';
  const Icon = state === 'done' ? Check : state === 'skipped' ? Minus : Circle;
  return <span className={`inline-flex h-7 shrink-0 items-center gap-1 rounded-full px-3 text-sm font-bold ${style}`}><Icon size={16} aria-hidden="true" />{label}</span>;
}

export function useSetupSkeleton(loading: boolean): boolean {
  const [show, setShow] = useState(false);
  useEffect(() => {
    setShow(false);
    if (!loading) return;
    const timer = window.setTimeout(() => setShow(true), 300);
    return () => window.clearTimeout(timer);
  }, [loading]);
  return loading && show;
}

export function SetupError({ children, retry, onRetry }: { children: ReactNode; retry?: string; onRetry?: () => void }) {
  return <div role="alert" className="rounded-xl border border-[#8E2F22] bg-[#F6DED8] p-4 text-base leading-6 text-[#8E2F22]">
    <p>{children}</p>
    {retry && onRetry && <button type="button" className={`${setupSecondaryButtonClass} mt-3`} onClick={onRetry}>{retry}</button>}
  </div>;
}

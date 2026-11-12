/**
 * The follow-up screens' small parts on the design standard (SPEC P4, P5.3, B6): a choice that is buttons up to seven
 * options and a search picker above, a failure that comes into view, a section card, a pinned message, and the date
 * and number words every card uses. Shared by the follow-up workspace, the follow-up project finder and their parts.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChoiceButtons, type ChoiceOption } from '@/components/ui/standard/ChoiceButtons';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { formatFull, lateWords } from '@/components/ui/standard/dates';
import { number as formatNumber } from '@/components/ui/standard/format';
import type { StandardLanguage } from '@/components/ui/standard/language';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import './followups.css';

/** P4.1 / P4.2: up to seven choices are buttons with their label above; more open a picker with a search box. */
export function FuChoice({ label, options, value, onChange, disabled = false, recentKey, noRecent = false, hint, placeholder }: {
  label: string;
  options: ChoiceOption[];
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  /** Per-person recent choices for the picker (never for anything personal). */
  recentKey?: string;
  noRecent?: boolean;
  hint?: ReactNode;
  /** The picker's empty line (more than seven options). */
  placeholder?: string;
}) {
  if (options.length > 7) {
    return (
      <div className="fu-choice">
        <SearchPicker label={label} options={options} value={value} disabled={disabled} recentKey={recentKey} noRecent={noRecent || !recentKey} placeholder={placeholder}
          onChange={(next) => onChange(next)} />
        {hint && <p className="fu-hint">{hint}</p>}
      </div>
    );
  }
  return (
    <div className="fu-choice">
      <span className="fu-choice__label" aria-hidden="true">{label}</span>
      <ChoiceButtons label={label} options={options.map((o) => ({ ...o, disabled: o.disabled || disabled }))} value={value} onChange={onChange} />
      {hint && <p className="fu-hint">{hint}</p>}
    </div>
  );
}

/** C3: a failed save's banner is brought into view and takes focus, so a save pressed lower down is seen to fail. */
export function FuFailure({ failure, onRetry, onClose }: {
  failure: { message: string; attempt: number };
  onRetry?: () => void | Promise<void>;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    box.scrollIntoView?.({ block: 'center' });
    box.focus({ preventScroll: true });
  }, [failure.attempt]);
  return (
    <div ref={ref} tabIndex={-1} className="fu-failure" data-failure-in-view>
      <FailureBanner message={failure.message} attempt={failure.attempt} onRetry={onRetry} onClose={onClose} />
    </div>
  );
}

/** A card with an h2 title, optional actions beside it, and its content (B4.1: a border, no shadow). */
export function FuCard({ title, icon, actions, children, className = '', label, id }: {
  title?: ReactNode;
  icon?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  /** The section's accessible name when it has no visible title. */
  label?: string;
  id?: string;
}) {
  return (
    <section id={id} className={`fu-card ${className}`.trim()} aria-label={label}>
      {(title || actions) && (
        <div className="fu-card__head">
          {title && <h2 className="fu-card__title">{icon && <span className="fu-icon" aria-hidden="true">{icon}</span>}{title}</h2>}
          {actions && <div className="fu-card__actions">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

/** The message said where the person works (wave 2 rule 6: never a toast over a phone's bottom bar). */
export function FuNotice({ children, tone = 'plain', role = 'status' }: { children: ReactNode; tone?: 'plain' | 'danger' | 'success' | 'sand'; role?: 'status' | 'alert' }) {
  return <p className={`fu-notice fu-notice--${tone}`} role={role}>{children}</p>;
}

/** B6.3: «الاثنين 16 نوفمبر · 4:30 م» in Riyadh time ('' for an empty or broken time). */
export function fuWhen(iso: unknown, language: StandardLanguage, now = new Date()): string {
  if (typeof iso !== 'string' || !iso.trim()) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return formatFull(date, now, language);
}

/** The Riyadh calendar day of an instant (YYYY-MM-DD). */
function riyadhDay(time: number) {
  return new Date(time).toLocaleDateString('en-CA', { timeZone: 'Asia/Riyadh' });
}

/**
 * P11.2 / C4: how late a due time is, in words. A due time with a time of day counts hours and minutes; a due time
 * that is only a date (midnight Riyadh) counts Riyadh calendar days, at least one. '' when it is not late.
 */
export function fuLate(iso: unknown, language: StandardLanguage, now = Date.now()): string {
  if (typeof iso !== 'string' || !iso.trim()) return '';
  const due = new Date(iso).getTime();
  if (!Number.isFinite(due) || due >= now) return '';
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(iso.trim());
  if (dateOnly) {
    const days = Math.max(1, Math.round((Date.parse(`${riyadhDay(now)}T00:00:00Z`) - Date.parse(`${iso.trim()}T00:00:00Z`)) / 86_400_000));
    return lateWords(days * 86_400_000, language);
  }
  return lateWords(now - due, language);
}

/** Latin digits with thousands separators (B6.1). */
export const fuNumber = (value: number) => formatNumber(value, 0);

/** Every pop-up the follow-up screens can show: the standard Overlay, the shared Modal, and the old dialogs. */
const OPEN_DIALOG = '.standard-overlay, .modal-overlay, [role="dialog"], [aria-modal="true"]';

/**
 * Whether any pop-up is open on the page (P3.6). The corner buttons hide while one is, so no page action is offered
 * over a dialog and nothing opens underneath another one (UI-FU-1, BW-2).
 */
export function useAnyDialogOpen(except?: string) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;
    // `except` names a dialog that does not count (it holds or is the matching element).
    const counts = (element: Element) => !except || !(element.matches(except) || element.querySelector(except));
    const update = () => setOpen([...document.querySelectorAll(OPEN_DIALOG)].some(counts));
    update();
    const observer = new MutationObserver(update);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [except]);
  return open;
}

/** A message said where the person works: it comes into view when it changes, without taking focus. */
export function FuNoticeInView({ notice }: { notice: { text: string; tone: 'plain' | 'success' | 'danger'; id: number } }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.scrollIntoView?.({ block: 'nearest' }); }, [notice.id]);
  return (
    <div ref={ref} data-notice-in-view>
      <FuNotice tone={notice.tone} role={notice.tone === 'danger' ? 'alert' : 'status'}>{notice.text}</FuNotice>
    </div>
  );
}

/**
 * A server refusal in plain words (wave 2 lesson 3): only a real fetch or network failure says the connection failed;
 * anything else says the server refused the change and nothing was saved.
 */
export function fuRefusal(error: unknown, action: { ar: string; en: string }, language: StandardLanguage): string {
  const message = error instanceof Error ? error.message : String(error ?? '');
  const network = error instanceof TypeError || /failed to fetch|networkerror|network request failed|load failed/i.test(message);
  if (language === 'ar') {
    return network
      ? `${action.ar}: لا يوجد اتصال. لم يتغير شيء؛ أعد المحاولة عند عودة الاتصال.`
      : `${action.ar}: رفض الخادم التغيير ولم يُحفظ شيء. أعد المحاولة، وإن تكرر فاطلب المساعدة من مديرك.`;
  }
  return network
    ? `${action.en}: no connection. Nothing changed; try again when the connection is back.`
    : `${action.en}: the server refused the change and nothing was saved. Try again; if it repeats, ask your manager.`;
}

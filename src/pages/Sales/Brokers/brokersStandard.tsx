/**
 * The design-standard pieces shared by Sales → brokers, commissions and the deal panel (SPEC L1, L2, L5), built only
 * from src/components/ui/standard. Words, limits and calls are the old ones (PARITY.md in the job folder lists them);
 * nothing here decides access or adds anything up: the database does both.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/standard/Button';
import { ChoiceButtons, type ChoiceOption } from '@/components/ui/standard/ChoiceButtons';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { StandardForm, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { Num } from '@/components/ui/standard/Num';
import { Overlay } from '@/components/ui/standard/Overlay';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import type { ScreenStatus } from '@/components/ui/standard/States';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { formatDate, formatFull, toDateValue } from '@/components/ui/standard/dates';
import { latinDigits, money, number, phone as phoneText } from '@/components/ui/standard/format';
import { icons } from '@/components/ui/standard/icons';
import { standardText, useStandardLanguage, type StandardLanguage } from '@/components/ui/standard/language';
import { canReturn } from '@/components/ui/standard/useBackWithState';
import { commerceError } from '@/lib/commerce/errors';
import { normalizePhone, telUrl } from '@/lib/phone';
import '@/components/ui/standard/tokens.css';
import '@/components/ui/standard/ListControls.css';
import './brokersStandard.css';

export type Lang = StandardLanguage;

export function useWords(): { lang: Lang; isAr: boolean; t: (ar: string, en: string) => string } {
  const lang = useStandardLanguage();
  const isAr = lang === 'ar';
  return { lang, isAr, t: (ar, en) => (isAr ? ar : en) };
}

/** B6.1: the shared labels write some numbers in Arabic-Indic digits; these screens show Latin ones. */
export const latin = (text: string): string => latinDigits(text);

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A calendar day as «الاثنين 16 نوفمبر». A stored day (YYYY-MM-DD) has no time zone and is never shifted; a moment
 * from the database carries its offset and is read as its day in Riyadh (wave 1 rule 4, C4).
 */
export function dayLabel(value: unknown, lang: Lang, now = new Date()): string {
  if (typeof value !== 'string' || !value) return '—';
  try {
    const day = DAY.test(value) ? value : toDateValue(new Date(value));
    return formatDate(day, now, lang);
  } catch {
    return '—';
  }
}

/** A moment from the database in Riyadh time: «الاثنين 16 نوفمبر · 4:30 م». */
export function momentLabel(value: unknown, lang: Lang, now = new Date()): string {
  if (typeof value !== 'string' || !value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  try { return formatFull(date, now, lang); } catch { return '—'; }
}

/** Today in Riyadh (YYYY-MM-DD), and a day some days away. */
export const riyadhToday = (now = new Date()) => toDateValue(now);
export const riyadhDayFrom = (days: number, now = new Date()) => toDateValue(new Date(now.getTime() + days * 86_400_000));

/** An amount from SQL as the standard writes it («1,250,000 ريال»); '—' when there is none. */
export function moneyText(value: unknown, lang: Lang): string {
  if (value === null || value === undefined || value === '') return '—';
  const n = Number(value);
  return Number.isFinite(n) ? money(n, lang) : '—';
}

/** A percent from SQL with up to three decimals, Latin digits. */
export function percentText(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  const n = Number(value);
  return Number.isFinite(n) ? `${number(n, 3)}%` : '—';
}

/** A count written in words a person reads aloud («3 أيام»), Latin digits. */
export function daysWords(n: number, lang: Lang): string {
  if (lang === 'en') return `${n} day${n === 1 ? '' : 's'}`;
  if (n === 1) return 'يوم واحد';
  if (n === 2) return 'يومان';
  if (n >= 3 && n <= 10) return `${n} أيام`;
  return `${n} يوماً`;
}

const NETWORK = /failed to fetch|networkerror|load failed|fetch failed|network request failed|err_internet|offline/i;

/**
 * Wave 2 lesson 3: a refusal is never a "connection" error. A real network failure says the connection failed; a
 * coded refusal the words know is said in plain words; a code with no words says the server refused and nothing was
 * saved (or, for a read, that it did not answer the read). `words` is the area's own wording (commerce or deals).
 */
export function refusalText(error: unknown, isAr: boolean, kind: 'save' | 'load' = 'save', words: (e: unknown, isAr: boolean) => string = commerceError): string {
  if (error instanceof UserFacingError) return error.message;
  const raw = error instanceof Error ? error.message : String(error ?? '');
  if (error instanceof TypeError || NETWORK.test(raw)) {
    return isAr
      ? (kind === 'save' ? 'تعذّر الاتصال بالخادم، فلم يُحفظ شيء. تحقق من الاتصال ثم أعد المحاولة.' : 'تعذّر الاتصال بالخادم. تحقق من الاتصال ثم أعد المحاولة.')
      : (kind === 'save' ? 'The connection to the server failed, so nothing was saved. Check the connection and try again.' : 'The connection to the server failed. Check the connection and try again.');
  }
  const worded = words(error, isAr);
  const code = /^([a-z][a-z0-9_]*)\s*:/.exec(raw)?.[1];
  if (worded && worded !== raw) return latin(worded);
  if (code || !raw.trim()) {
    return isAr
      ? (kind === 'save' ? 'رفض الخادم هذا التغيير، ولم يُحفظ شيء.' : 'رفض الخادم هذه القراءة.')
      : (kind === 'save' ? 'The server refused this change, and nothing was saved.' : 'The server refused this read.');
  }
  return latin(raw);
}

export interface Failure { message: string; attempt: number; code?: string }

/** The database's refusal code before its colon («permission_required: …»), if any. */
export const refusalCode = (error: unknown): string => /^([a-z][a-z0-9_]*)\s*:/.exec(error instanceof Error ? error.message : String(error ?? ''))?.[1] ?? '';

/** S1–S4 from one read: no access (a coded refusal, not a failure a retry fixes), failed, loading, empty or ready. */
export function screenStatus(data: unknown, failure: Failure | null, empty = false): ScreenStatus {
  if (failure?.code === 'permission_required' && !data) return 'no-access';
  if (!data) return failure ? 'failed' : 'loading';
  return empty ? 'empty' : 'ready';
}

/** The next failure with its attempt raised, so the same words are announced again (D7). */
export const nextFailure = (current: Failure | null, message: string): Failure => ({ message, attempt: (current?.attempt ?? 0) + 1 });

/**
 * Loads one call and reloads on demand. `reload` rejects with the worded refusal when it fails, so a failure banner
 * can say the retry failed. An older answer never replaces a newer one.
 */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[], words?: (e: unknown, isAr: boolean) => string) {
  const { isAr } = useWords();
  const [data, setData] = useState<T | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [loading, setLoading] = useState(true);
  const request = useRef(0);
  const reload = useCallback(async () => {
    const id = ++request.current;
    setLoading(true);
    try {
      const next = await fn();
      if (id !== request.current) return;
      setData(next);
      setFailure(null);
    } catch (error) {
      if (id !== request.current) return;
      const message = refusalText(error, isAr, 'load', words);
      setFailure((current) => ({ ...nextFailure(current, message), code: refusalCode(error) }));
      throw new UserFacingError(message);
    } finally {
      if (id === request.current) setLoading(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAr, ...deps]);
  useEffect(() => { reload().catch(() => undefined); }, [reload]);
  return { data, setData, failure, loading, reload };
}

/** Runs one change and keeps its refusal for a failure banner (P5.3). */
export function useAction(words?: (e: unknown, isAr: boolean) => string) {
  const { isAr } = useWords();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const run = async (fn: () => Promise<unknown>, after?: () => unknown): Promise<boolean> => {
    setBusy(true);
    try {
      await fn();
      setFailure(null);
      await after?.();
      return true;
    } catch (error) {
      setFailure((current) => nextFailure(current, refusalText(error, isAr, 'save', words)));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, failure, run, clear: () => setFailure(null) };
}

/** C3: a failure is brought into view and takes focus, so a save pressed far below is seen to have failed. */
export function FailureInView({ failure, onRetry, onClose }: { failure: Failure; onRetry?: () => void | Promise<void>; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    box.scrollIntoView?.({ block: 'center' });
    box.focus({ preventScroll: true });
  }, [failure.attempt]);
  return (
    <div ref={ref} tabIndex={-1} className="brokers-failure" data-failure-in-view>
      <FailureBanner message={failure.message} attempt={failure.attempt} onRetry={onRetry} onClose={onClose} />
    </div>
  );
}

/** Facts of a record: label over value, one per row on a phone, three on a computer. */
export function Facts({ items, label }: { items: Array<{ label: string; value: ReactNode; wide?: boolean } | null | false | undefined>; label?: string }) {
  const shown = items.filter((item): item is { label: string; value: ReactNode; wide?: boolean } => Boolean(item));
  if (!shown.length) return null;
  return (
    <dl className="brokers-facts" aria-label={label}>
      {shown.map((item) => (
        <div key={item.label} className={item.wide ? 'brokers-facts__item brokers-facts__item--wide' : 'brokers-facts__item'}>
          <dt>{item.label}</dt>
          <dd>{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A section with its h2 (B2.4), an optional count and its own actions. */
export function Section({ id, title, count, actions, children, note }: {
  id: string; title: string; count?: ReactNode; actions?: ReactNode; children: ReactNode; note?: ReactNode;
}) {
  return (
    <section id={id} className="brokers-section" aria-labelledby={`${id}-title`}>
      <div className="brokers-section__head">
        <h2 id={`${id}-title`}>{title}{count !== undefined && count !== null && <> <Num className="brokers-section__count">{count}</Num></>}</h2>
        {actions && <div className="brokers-section__actions">{actions}</div>}
      </div>
      {note}
      {children}
    </section>
  );
}

export function Note({ children, box = false, tone }: { children: ReactNode; box?: boolean; tone?: 'warn' | 'danger' | 'success' }) {
  return <p className={`brokers-note${box ? ' brokers-note--box' : ''}${tone ? ` brokers-note--${tone}` : ''}`}>{children}</p>;
}

/** A code (a link's hint, a deed number) kept left to right inside Arabic (B6.6). */
export function Code({ children }: { children: ReactNode }) {
  return <bdi dir="ltr" className="brokers-code">{children}</bdi>;
}

/** A phone number kept left to right. */
export function PhoneText({ value, call = false }: { value: string | null | undefined; call?: boolean }) {
  if (!value) return <span>—</span>;
  // U6: where it is asked to, the number calls (telUrl(normalizePhone(latinDigits(x))), wave 1 rule 5).
  const href = call ? telUrl(normalizePhone(latinDigits(value))) : null;
  if (href) return <a href={href} dir="ltr" className="brokers-tel">{phoneText(value)}</a>;
  return <bdi dir="ltr" className="brokers-code">{phoneText(value)}</bdi>;
}

/**
 * P4.1 / P4.2: up to 7 choices as buttons; more open a picker with search. `recentKey` keeps the person's recent
 * choices (brokers, projects); leave it out for choices whose order means nothing (a step).
 */
export function Choice({ label, options, value, onChange, recentKey, disabled }: {
  label: string; options: ChoiceOption[]; value: string; onChange: (value: string) => void; recentKey?: string; disabled?: boolean;
}) {
  if (options.length > 7) {
    return <SearchPicker label={label} options={options} value={value} recentKey={recentKey} noRecent={!recentKey} disabled={disabled} onChange={(next) => onChange(next)} />;
  }
  return (
    <div className="brokers-choice">
      <span className="brokers-choice__label" aria-hidden="true">{label}</span>
      <ChoiceButtons label={label} options={options.map((o) => ({ ...o, disabled: o.disabled || disabled }))} value={value} onChange={onChange} />
    </div>
  );
}

/** One chosen file waiting to be sent, with a way to take it back. */
export function ChosenFile({ file, onRemove }: { file: File; onRemove: () => void }) {
  const { t } = useWords();
  return <div className="brokers-toolbar"><span className="brokers-card__meta"><bdi>{file.name}</bdi></span>
    <Button tone="quiet" icon={<icons.close />} aria-label={`${t('إزالة', 'Remove')} ${file.name}`} onClick={onRemove}>{t('إزالة', 'Remove')}</Button></div>;
}

/**
 * Wave 2 lesson 5: a number a person types. Arabic-Indic digits and «٫» are accepted; the column's range and
 * decimals are checked. Returns the Latin text to send, or an error to show.
 */
export function readDecimal(text: string, { min = 0, max, decimals, isAr, integer = false }: { min?: number; max?: number; decimals: number; isAr: boolean; integer?: boolean }): { value: string; error?: string } {
  const value = latin(text).replace(/[٫،]/g, '.').replace(/\s/g, '').replace(/,/g, '');
  if (!value) return { value: '' };
  const pattern = integer || decimals === 0 ? /^\d+$/ : new RegExp(`^\\d+(\\.\\d{1,${decimals}})?$`);
  if (!pattern.test(value)) {
    return {
      value,
      error: integer || decimals === 0
        ? (isAr ? 'اكتب عدداً صحيحاً.' : 'Write a whole number.')
        : (isAr ? `اكتب رقماً بحد أقصى ${decimals} خانات عشرية.` : `Write a number with at most ${decimals} decimals.`),
    };
  }
  const n = Number(value);
  if (n < min || (max !== undefined && n > max)) {
    return { value, error: isAr ? `الرقم من ${min} إلى ${max}.` : `The number is ${min} to ${max}.` };
  }
  return { value };
}

/** C1: opens an in-page record with a history entry; back returns there when it pushed, else clears the parameter. */
export function useRecordParam(name: string) {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const pushed = useRef(false);
  const value = params.get(name);
  const go = (change: (p: URLSearchParams) => void, replace: boolean) => {
    const next = new URLSearchParams(window.location.search);
    change(next);
    const query = next.toString();
    navigate({ pathname, search: query ? `?${query}` : '' }, { replace });
  };
  return {
    value,
    open: (id: string, extra: Record<string, string | null> = {}) => {
      pushed.current = true;
      go((p) => { p.set(name, id); for (const [k, v] of Object.entries(extra)) { if (v) p.set(k, v); else p.delete(k); } }, false);
    },
    /** Back goes exactly where its label says: the list. When the step before is not the list, it opens it directly. */
    back: () => {
      if (pushed.current && canReturn()) { pushed.current = false; navigate(-1); return; }
      pushed.current = false;
      go((p) => p.delete(name), true);
    },
    /** A finished form takes its own entry's place (C1). */
    replace: (id: string | null) => go((p) => { if (id) p.set(name, id); else p.delete(name); }, true),
  };
}

/** C2: a record view puts focus on its title when it opens. */
export function useFocusTitle(ready: boolean, selector: string) {
  useEffect(() => {
    if (!ready) return;
    const title = document.querySelector<HTMLElement>(selector);
    if (!title) return;
    title.tabIndex = -1;
    title.focus({ preventScroll: true });
  }, [ready, selector]);
}

/**
 * C2 + wave 2 lesson 1: back on the list puts focus on the row that was open, but only while focus is still on the
 * page itself, so a person who already tapped into a box keeps their typing.
 */
export function restoreRowFocus(name: string) {
  if (!name) return;
  const tryFocus = () => {
    const active = document.activeElement;
    if (active && active !== document.body && active !== document.documentElement) return true;
    const button = [...document.querySelectorAll<HTMLElement>('.standard-data-list__row-open, .standard-data-list__card-open, [data-row-open]')]
      .find((element) => (element.getAttribute('aria-label') ?? element.textContent ?? '').includes(name));
    if (!button) return false;
    button.focus({ preventScroll: false });
    return true;
  };
  let tries = 0;
  const tick = () => { if (!tryFocus() && tries++ < 20) window.requestAnimationFrame(tick); };
  window.requestAnimationFrame(tick);
}

/**
 * One reason, then an action (the old ReasonForm), as a sheet on a phone and a card on a computer (P3.5). When the
 * action cannot be undone, `consequence` says what is lost and the action is the red button inside (P3.2).
 * Focus starts on the reason box.
 */
export function ReasonSheet({ open, title, label, action, consequence, danger = true, context, replace = false, onSubmit, onClose }: {
  open: boolean; title: string; label: string; action: string; consequence?: string; danger?: boolean; context?: ReactNode;
  /** Opened from inside another sheet: it takes that sheet's place until it closes (Overlay replace). */
  replace?: boolean;
  onSubmit: (reason: string) => Promise<unknown>; onClose: () => void;
}) {
  const { lang, isAr, t } = useWords();
  const form = useStandardForm();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  useEffect(() => { if (open) { setReason(''); setFailure(null); setBusy(false); } }, [open]);
  const markBox = (node: HTMLInputElement | HTMLTextAreaElement | null) => { node?.setAttribute('data-overlay-initial-focus', ''); };
  const submit = async () => {
    if (!form.check() || busy) return;
    setBusy(true);
    try {
      await onSubmit(reason.trim());
      setFailure(null);
      onClose();
    } catch (error) {
      setFailure((current) => nextFailure(current, `${refusalText(error, isAr)} ${t('ما كتبته ما زال هنا.', 'What you wrote is still here.')}`));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Overlay
      open={open}
      onClose={() => { if (!busy) onClose(); }}
      title={title}
      replace={replace}
      closeBlocked={busy}
      closeDisabledReason={busy ? standardText[lang].running : undefined}
      primary={danger ? undefined : { label: action, busy, onClick: () => submit() }}
      secondary={{ label: t('تراجع', 'Back'), onClick: () => { if (!busy) onClose(); } }}
    >
      <StandardForm form={form} className="brokers-sheet" onSubmit={() => { void submit(); }}>
        {context}
        {consequence && <p className="brokers-sheet__consequence">{consequence}</p>}
        {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onClose={() => setFailure(null)} />}
        <TextField label={label} value={reason} onChange={setReason} maxLength={500} required dir="auto" inputRef={markBox}
          validate={(v) => (v.trim() ? undefined : t('اكتب السبب ليُحفظ مع الإجراء.', 'Write the reason; it is kept with the action.'))} />
        {danger && <Button tone="danger" fullWidth busy={busy} onClick={() => { void submit(); }}>{action}</Button>}
      </StandardForm>
    </Overlay>
  );
}

export interface SavedView { key: string; label: string; count: string | null }

/**
 * P8.1 saved views in the standard's list-controls look, for counts that are unknown until a view is read (a server
 * filter) or a lower bound. ListControls then gets no views of its own.
 */
export function SavedViews({ views, active, onChange }: { views: SavedView[]; active: string; onChange: (key: string) => void }) {
  const { t } = useWords();
  if (!views.length) return null;
  return (
    <div className="standard-list-controls__views" role="group" aria-label={t('العروض المحفوظة', 'Saved views')}>
      {views.map((view) => (
        <button key={view.key} type="button" className="standard-list-controls__view" aria-pressed={active === view.key} onClick={() => onChange(view.key)}>
          <span>{view.label}</span>
          {view.count !== null && <Num className="standard-list-controls__view-count">{view.count}</Num>}
        </button>
      ))}
    </div>
  );
}

/** «N» or «N+» when a read came back at its server limit (C5). */
export function countLabel(count: number, limit?: number): string {
  return limit !== undefined && count >= limit ? `${count}+` : String(count);
}

/** A row's open button needs a name that includes what the row is, so focus can come back to it (C2). */
export function rowName(...parts: Array<string | null | undefined>): string {
  return parts.filter(Boolean).join(' · ');
}

/** The one main button of a list: in the toolbar on a computer, fixed at the bottom on a phone (L1.2, P1.7). */
export function MainAction({ children }: { children: ReactNode }) {
  const narrow = useNarrowScreen();
  if (!children) return null;
  if (!narrow) return <div className="brokers-toolbar brokers-toolbar--end">{children}</div>;
  return (
    <>
      <div aria-hidden="true" className="brokers-bottom-space" />
      <div className="standard-frame__bottom"><div className="standard-frame__phone-action">{children}</div></div>
    </>
  );
}

/** A list's tools: refresh, and on a computer the list's one main button beside it (L1.2). */
export function ListTools({ busy, onRefresh, action }: { busy: boolean; onRefresh: () => void; action?: ReactNode }) {
  const { t } = useWords();
  const narrow = useNarrowScreen();
  return (
    <div className="brokers-toolbar brokers-toolbar--split">
      <Button tone="quiet" icon={<icons.retry />} busy={busy} onClick={onRefresh}>{t('تحديث', 'Refresh')}</Button>
      {!narrow && action}
    </div>
  );
}

export { Button, Num };

// Shared Wassel HQ pieces: the five screen states, chips, choice buttons, text fields and the load hook.
import { LoaderCircle, SearchX, ShieldX } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { HqAccessError, HqRefusal } from '../../data/hq';
import { hqMaybe, toLatinDigits, useHqText, type HqKey } from '../../hqI18n';
import type { Language } from '../../i18n';

export const successStyle: CSSProperties = { backgroundColor: '#E2ECDF', color: '#2F5634' };
export const dangerStyle: CSSProperties = { backgroundColor: '#F6DED8', color: '#8E2F22' };
export const neutralStyle: CSSProperties = { backgroundColor: '#E8D9C0', color: '#6B4226' };
// Quiet grey (#8A7A6C) is only allowed at 16px and larger; small secondary text uses earth instead.
export const quietTextStyle: CSSProperties = { color: '#6B4226' };

const focus = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-earth';
export const mainButton = `inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-brand-earth px-5 py-2 text-base font-bold text-brand-cream ${focus} disabled:cursor-not-allowed disabled:opacity-70 aria-disabled:cursor-wait aria-disabled:opacity-70 sm:min-h-10`;
export const quietButton = `inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 py-2 text-base font-bold text-brand-earth ${focus} disabled:cursor-not-allowed aria-disabled:cursor-wait sm:min-h-10`;
export const outlineButton = `${quietButton} border border-brand-earth/30 bg-white`;
export const dangerButton = `inline-flex min-h-12 items-center justify-center gap-2 rounded-xl px-5 py-2 text-base font-bold ${focus} disabled:cursor-not-allowed sm:min-h-10`;
export const card = 'rounded-2xl border border-brand-earth/20 bg-white';

export type LoadState<T> =
  | { kind: 'loading' }
  | { kind: 'ready'; data: T }
  | { kind: 'error' }
  | { kind: 'denied'; key?: string }
  | { kind: 'secondFactor' }
  | { kind: 'missing' };

/** Loads with the given function, re-running when `deps` change or `reload` is called. `refresh` reloads in the
 * background, keeping what is shown (and its selection, messages and scroll) until the new data replaces it; a failed
 * refresh falls back to a full reload. */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[]): [LoadState<T>, () => void, (data: T) => void, () => void] {
  const [state, setState] = useState<LoadState<T>>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const loadRef = useRef(load);
  loadRef.current = load;
  useEffect(() => {
    let current = true;
    setState({ kind: 'loading' });
    loadRef.current().then((data) => { if (current) setState({ kind: 'ready', data }); }).catch((error: unknown) => {
      if (!current) return;
      if (error instanceof HqAccessError) setState(error.reason === 'second_factor' ? { kind: 'secondFactor' } : { kind: 'denied', key: error.key });
      else if (error instanceof HqRefusal && /_not_found$/.test(error.code)) setState({ kind: 'missing' });
      else setState({ kind: 'error' });
    });
    return () => { current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, attempt]);
  const reload = useCallback(() => setAttempt((value) => value + 1), []);
  const replace = useCallback((data: T) => setState({ kind: 'ready', data }), []);
  const refresh = useCallback(() => {
    loadRef.current().then((data) => setState({ kind: 'ready', data }), () => setAttempt((value) => value + 1));
  }, []);
  return [state, reload, replace, refresh];
}

/** The message for a failed write. */
export function refusalMessage(error: unknown, language: Language): string {
  if (error instanceof HqAccessError) return hqMaybe(language, error.reason === 'second_factor' ? 'refusal.second_factor' : 'refusal.permission');
  if (error instanceof HqRefusal) return hqMaybe(language, `refusal.${error.code}`, hqMaybe(language, 'refusal.failed'));
  return hqMaybe(language, 'refusal.failed');
}

/** Loading is shown only after 300 ms, so quick answers do not flash. */
export function Loading() {
  const { t } = useHqText();
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setVisible(true), 300);
    return () => clearTimeout(timer);
  }, []);
  return (
    <section aria-busy="true" aria-label={t('loading')} data-testid="hq-loading">
      <p className={visible ? 'mb-4 text-base text-brand-earth' : 'sr-only'}>{t('loading')}</p>
      {visible && (
        <div className="space-y-3">
          {Array.from({ length: 3 }, (_, index) => (
            <div key={index} className={`${card} grid grid-cols-3 gap-4 p-4`}>
              <div className="h-6 rounded-xl bg-brand-sand" />
              <div className="h-6 rounded-xl bg-brand-sand" />
              <div className="h-6 rounded-xl bg-brand-sand" />
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

export function LoadFailed({ onRetry }: { onRetry: () => void }) {
  const { t } = useHqText();
  return (
    <section role="alert" className="rounded-2xl px-6 py-8 text-center" style={dangerStyle}>
      <h2 className="text-xl font-bold leading-8">{t('loadError')}</h2>
      <button type="button" className={`${mainButton} mt-6`} onClick={onRetry}>{t('retry')}</button>
    </section>
  );
}

export function Denied({ permission }: { permission?: string }) {
  const { t, maybe } = useHqText();
  return (
    <section className={`${card} px-6 py-8 text-center`}>
      <ShieldX aria-hidden="true" className="mx-auto text-brand-copper" size={24} strokeWidth={2} />
      <h2 className="mt-3 text-xl font-bold">{t('noAccess')}</h2>
      {permission && <p className="mt-3 text-base leading-7 text-brand-earth">{t('requiredPermission')}: <strong>{maybe(`perm.${permission}`, permission)}</strong></p>}
      <p className="mt-2 text-base leading-7 text-brand-earth">{t('noAccessHint')}</p>
    </section>
  );
}

export function Empty({ title, hint, icon, action, heading = 'h2' }: { title: string; hint?: string; icon?: ReactNode; action?: ReactNode; heading?: 'h1' | 'h2' }) {
  const Heading = heading;
  return (
    <section className={`${card} px-6 py-8 text-center`}>
      {icon ?? <SearchX aria-hidden="true" className="mx-auto text-brand-copper" size={24} strokeWidth={2} />}
      <Heading className="mt-3 text-xl font-bold">{title}</Heading>
      {hint && <p className="mt-2 text-base leading-7 text-brand-earth">{hint}</p>}
      {action && <div className="mt-6">{action}</div>}
    </section>
  );
}

/** Renders the non-ready states; `children` renders the data. */
export function Loaded<T>({ state, onRetry, missing, children }: {
  state: LoadState<T>; onRetry: () => void; missing?: ReactNode; children: (data: T) => ReactNode;
}) {
  const { t } = useHqText();
  if (state.kind === 'loading') return <Loading />;
  if (state.kind === 'error') return <LoadFailed onRetry={onRetry} />;
  if (state.kind === 'denied') return <Denied permission={state.key} />;
  if (state.kind === 'secondFactor') return <Empty title={t('secondFactorTitle')} hint={t('secondFactorHint')} icon={<ShieldX aria-hidden="true" className="mx-auto text-brand-copper" size={24} strokeWidth={2} />} />;
  if (state.kind === 'missing') return <>{missing ?? <LoadFailed onRetry={onRetry} />}</>;
  return <>{children(state.data)}</>;
}

export type Tone = 'success' | 'danger' | 'neutral';

export function Chip({ tone = 'neutral', title, children }: { tone?: Tone; title?: string; children: ReactNode }) {
  const style = tone === 'success' ? successStyle : tone === 'danger' ? dangerStyle : neutralStyle;
  return <span title={title} className="inline-flex min-h-7 items-center gap-1 whitespace-nowrap rounded-full px-3 text-sm font-bold" style={style}><span className="inline-flex items-center gap-1">{children}</span></span>;
}

/** A set of choice buttons in place of a dropdown. The chosen one is sand with a copper outline, never the main-button fill. */
export function Choices<V extends string>({ label, value, options, onChange, disabled }: {
  label: string; value: V; options: { value: V; label: string }[]; onChange: (value: V) => void; disabled?: boolean;
}) {
  return (
    <fieldset>
      <legend className="mb-2 text-sm font-bold text-brand-earth">{label}</legend>
      <div className="flex flex-wrap gap-2" role="group" aria-label={label}>
        {options.map((option) => {
          const selected = option.value === value;
          return (
            <button
              key={option.value}
              type="button"
              aria-pressed={selected}
              disabled={disabled}
              onClick={() => onChange(option.value)}
              className={`min-h-11 rounded-xl border px-4 py-2 text-base font-bold ${focus} disabled:cursor-not-allowed sm:min-h-10 ${selected ? 'border-2 border-brand-copper bg-brand-sand text-brand-earth' : 'border-brand-earth/30 bg-white text-brand-earth'}`}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

export function TextField({ id, label, hint, value, onChange, multiline, inputMode, dir, disabled, invalid, latinDigits, type = 'text', autoComplete, prefix }: {
  id: string; label: string; hint?: string; value: string; onChange: (value: string) => void; multiline?: boolean;
  inputMode?: 'text' | 'decimal' | 'email' | 'tel'; dir?: 'ltr' | 'rtl' | 'auto'; disabled?: boolean; invalid?: boolean;
  /** Email and password boxes keep the browser's own keyboard and password-manager behaviour. */
  type?: 'text' | 'email' | 'password'; autoComplete?: string;
  /** Arabic-keyboard digits become Latin as they are typed. */
  latinDigits?: boolean;
  /** Fixed text read before the value, left to right ("+966"). */
  prefix?: string;
}) {
  const change = (next: string) => onChange(latinDigits ? toLatinDigits(next) : next);
  const fieldClass = 'w-full bg-transparent text-base leading-7 text-brand-shade outline-none';
  return (
    <div>
      <div className={`min-h-14 rounded-xl border bg-white px-4 py-2 focus-within:outline-2 focus-within:outline-brand-earth ${invalid ? 'border-[#8E2F22]' : 'border-brand-earth/30'}`}>
        <label htmlFor={id} className="block text-sm font-bold text-brand-earth">{label}</label>
        {multiline ? (
          <textarea id={id} rows={4} dir={dir} disabled={disabled} aria-invalid={invalid || undefined} aria-describedby={hint ? `${id}-hint` : undefined} className={`${fieldClass} resize-y`} value={value} onChange={(event) => change(event.target.value)} />
        ) : (
          <span dir={prefix ? 'ltr' : undefined} className={prefix ? 'flex items-baseline gap-2' : 'contents'}>
            {prefix && <span id={`${id}-prefix`} className="text-base leading-7 text-brand-earth">{prefix}</span>}
            <input id={id} type={type} autoComplete={autoComplete} inputMode={inputMode} dir={dir} disabled={disabled} aria-invalid={invalid || undefined}
              aria-describedby={[prefix ? `${id}-prefix` : '', hint ? `${id}-hint` : ''].filter(Boolean).join(' ') || undefined} className={fieldClass} value={value} onChange={(event) => change(event.target.value)} />
          </span>
        )}
      </div>
      {hint && <p id={`${id}-hint`} className="mt-1 text-sm leading-6" style={quietTextStyle}>{hint}</p>}
    </div>
  );
}

export function Busy({ busy, children }: { busy: boolean; children: ReactNode }) {
  return <>{busy && <LoaderCircle aria-hidden="true" className="animate-spin" size={20} strokeWidth={2} />}{children}</>;
}

export function Notice({ tone, children }: { tone: 'success' | 'danger'; children: ReactNode }) {
  return <p role={tone === 'danger' ? 'alert' : 'status'} className="rounded-xl px-4 py-3 text-base leading-7" style={tone === 'danger' ? dangerStyle : successStyle}>{children}</p>;
}

export function PageTitle({ title, hint, actions, titleRef }: {
  title: string; hint?: string; actions?: ReactNode; titleRef?: (node: HTMLHeadingElement | null) => void;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="max-w-3xl">
        <h1 ref={titleRef} tabIndex={titleRef ? -1 : undefined} className="text-2xl font-bold leading-9 outline-none sm:text-[28px]">{title}</h1>
        {hint && <p className="mt-2 text-base leading-7 text-brand-earth">{hint}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function clientName(client: { nameAr?: string | null; nameEn?: string | null; clientNameAr?: string | null; clientNameEn?: string | null; slug?: string }, language: Language): string {
  const ar = client.nameAr ?? client.clientNameAr;
  const en = client.nameEn ?? client.clientNameEn;
  return (language === 'ar' ? ar || en : en || ar) || client.slug || '—';
}

export type { HqKey };

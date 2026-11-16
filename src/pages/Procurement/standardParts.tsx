/**
 * The Procurement pieces on the design standard (SPEC L1/L2/L4/L5/L6/L7), shared by every section of the workspace.
 * The old pieces (parts.tsx: Heading, Pill, Section, Note, Empty, Loading, Refusal) are gone. Amounts and states still
 * come from the database as they are; nothing here adds them up.
 */
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip, type StatusTone } from '@/components/ui/standard/Chips';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { FileInputLabel } from '@/components/ui/standard/FileAdder';
import { StandardForm, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { Num } from '@/components/ui/standard/Num';
import { Overlay } from '@/components/ui/standard/Overlay';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { backIcon, icons } from '@/components/ui/standard/icons';
import { formatDate, formatFull, lateWords, toDateValue } from '@/components/ui/standard/dates';
import { standardDirection, useStandardLanguage, type StandardLanguage } from '@/components/ui/standard/language';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { ProcApiContext, type Amount, type HistoryEntry, type ProcApi, type ProcFile, type ProjectRef } from '@/lib/procurement/api';
import { FILE_KIND, HISTORY_ACTION, personName, procError, word } from '@/lib/procurement/labels';
import './procurementStandard.css';

/** Today in Riyadh as YYYY-MM-DD, whatever the device's zone. */
export function riyadhToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

export function text(v: unknown): string {
  return v === null || v === undefined ? '' : String(v);
}

/** A number typed in Arabic or Persian digits, as the database reads it. */
export function asciiNumber(v: string): string {
  return v.replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (d) => String((d.charCodeAt(0) & 0x0f) % 10)).replace('\u066B', '.').replace(/,/g, '');
}

/** The person's language, its direction and the two-language picker of words. */
export function useProcWords() {
  const language = useStandardLanguage();
  const isAr = language === 'ar';
  const t = useCallback((ar: string, en: string) => (isAr ? ar : en), [isAr]);
  return { language, isAr, dir: standardDirection(language) as 'rtl' | 'ltr', t };
}

// ---------------------------------------------------------------- numbers, money and dates

/**
 * B6.2: «1,311 ريال» / "SAR 1,311". The database's two-decimal string is read only to write it; halalas stay when
 * there are any ("1,140.50 ريال"). Nothing is added up here.
 */
export function procMoney(value: unknown, language: StandardLanguage): string {
  const n = typeof value === 'number' ? value : Number(value);
  if (value === null || value === undefined || value === '' || !Number.isFinite(n)) return '—';
  const whole = Number.isInteger(n);
  const text = new Intl.NumberFormat('en-US', { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 }).format(n);
  return language === 'ar' ? `${text} ريال` : `SAR ${text}`;
}

export function Money({ value, className = '' }: { value: unknown; className?: string }) {
  const { language } = useProcWords();
  return <Num className={`whitespace-nowrap ${className}`.trim()}>{procMoney(value, language)}</Num>;
}

/** A plain date (YYYY-MM-DD) the standard way, «الاثنين 16 نوفمبر» (B6.3/B6.4); '—' when there is none. */
export function dayWords(value: string | null | undefined, language: StandardLanguage, now = new Date()): string {
  const day = value ? String(value).slice(0, 10) : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return value ? String(value) : '—';
  try {
    return formatDate(day, now, language);
  } catch {
    return day;
  }
}

/** A moment from the database (with its offset) in Riyadh time, «الاثنين 16 نوفمبر · 4:30 م». */
export function whenWords(value: string | null | undefined, language: StandardLanguage, now = new Date()): string {
  if (!value) return '—';
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return String(value);
  return formatFull(at, now, language);
}

export function Day({ value }: { value: string | null | undefined }) {
  const { language } = useProcWords();
  return <Num>{dayWords(value, language)}</Num>;
}

export function When({ value }: { value: string | null | undefined }) {
  const { language } = useProcWords();
  return <Num>{whenWords(value, language)}</Num>;
}

/** How late a last day is (its end, Riyadh time), in milliseconds; 0 when it is not past. */
/**
 * How late a last day is, in whole Riyadh calendar days (C4/P11.2): yesterday is one day late, never "8 hours";
 * 0 when the day is today or later. Returned in milliseconds for lateWords.
 */
export function lateAfter(day: string | null | undefined, now = Date.now()): number {
  if (!day || !/^\d{4}-\d{2}-\d{2}/.test(day)) return 0;
  const today = toDateValue(new Date(now));
  const days = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${day.slice(0, 10)}T00:00:00Z`)) / 86_400_000);
  return Number.isFinite(days) && days > 0 ? days * 86_400_000 : 0;
}

/** "Need by Sunday 9 November · 3 days late" — the reason a late row comes first (L1.3, P11.2). */
export function lateLine(label: string, day: string, language: StandardLanguage, now = Date.now()): string | undefined {
  const late = lateAfter(day, now);
  return late ? `${label} ${dayWords(day, language, new Date(now))} · ${lateWords(late, language)}` : undefined;
}

/** The old screens' pill tones on the standard's pairs (B1.6): green only for done, red only for refused or held. */
export function procTone(tone: 'good' | 'warn' | 'bad' | 'info' | 'quiet'): StatusTone {
  return tone === 'good' ? 'success' : tone === 'bad' ? 'danger' : tone === 'quiet' ? 'quiet' : 'sand';
}

export function Chip({ children, tone = 'quiet' }: { children: ReactNode; tone?: StatusTone }) {
  return <span className="whitespace-nowrap"><StatusChip tone={tone}>{children}</StatusChip></span>;
}

/** A code or number (PR-2026-0001, CC-100, v3) kept whole and in its own direction inside Arabic (B6.6, UIR-4). */
export function Code({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <bdi dir="ltr" className={`whitespace-nowrap ${className}`.trim()}>{children}</bdi>;
}

/** A quantity and its unit: only the number is isolated, so an Arabic unit reads in its place (R17-U-5). */
export function QtyUnit({ qty, unit }: { qty: string | number | null | undefined; unit?: string | null }) {
  return <span className="whitespace-nowrap"><bdi dir="ltr">{qty ?? '—'}</bdi>{unit ? <> {unit}</> : null}</span>;
}

// ---------------------------------------------------------------- loading and actions

export interface Loaded<T> {
  data: T | null;
  error: string;
  attempt: number;
  loading: boolean;
  reload: () => Promise<boolean>;
  /** For the failed state's «إعادة المحاولة»: rejects when the load fails again (S3). */
  retry: () => Promise<void>;
}

/** Loads one call and reloads on demand; a late answer to an older call never replaces a newer one. */
export function useProcData<T>(fn: (api: ProcApi) => Promise<T>, deps: unknown[]): Loaded<T> {
  const api = useContext(ProcApiContext);
  const { isAr } = useProcWords();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(false);
  const sequence = useRef(0);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const reload = useCallback(async () => {
    const mine = ++sequence.current;
    setLoading(true);
    try {
      const value = await fnRef.current(api);
      if (mine === sequence.current) { setData(value); setError(''); }
      return true;
    } catch (e) {
      if (mine === sequence.current) { setError(procError(e, isAr)); setAttempt((n) => n + 1); }
      return false;
    } finally {
      if (mine === sequence.current) setLoading(false);
    }
  }, [api, isAr, ...deps]);
  useEffect(() => { void reload(); }, [reload]);
  const retry = useCallback(async () => {
    if (!await reload()) throw new Error(isAr ? 'لم يتم التحميل.' : 'It did not load.');
  }, [reload, isAr]);
  return { data, error, attempt, loading, reload, retry };
}

interface Failure { attempt: number; message: string; retry: () => Promise<boolean> }

/** Runs one action at a time; a refusal stays as a red banner with «إعادة المحاولة» until fixed or closed (P5.3). */
export function useProcAction() {
  const { isAr } = useProcWords();
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const attempts = useRef(0);
  const run = useCallback(async (key: string, fn: () => Promise<unknown>, after?: () => unknown): Promise<boolean> => {
    setBusy(key);
    try {
      await fn();
      setFailure(null);
      await after?.();
      return true;
    } catch (e) {
      attempts.current += 1;
      setFailure({ attempt: attempts.current, message: procError(e, isAr), retry: () => run(key, fn, after) });
      return false;
    } finally {
      setBusy(null);
    }
  }, [isAr]);
  return { busy, failure, run, clear: useCallback(() => setFailure(null), []) };
}

export function ActionFailure({ action }: { action: ReturnType<typeof useProcAction> }) {
  const { failure, clear } = action;
  if (!failure) return null;
  return <FailureBanner message={failure.message} attempt={failure.attempt} onClose={clear}
    onRetry={async () => { if (!await failure.retry()) throw new Error(failure.message); }} />;
}

/** A load that failed while the content is already on screen: the banner above it, the content kept. */
export function LoadFailure({ loaded }: { loaded: Loaded<unknown> }) {
  const [closed, setClosed] = useState(0);
  if (!loaded.error || !loaded.data || closed === loaded.attempt) return null;
  return <FailureBanner message={loaded.error} attempt={loaded.attempt} onClose={() => setClosed(loaded.attempt)} onRetry={loaded.retry} />;
}

/** For ConfirmAction: a refusal reaches its banner in the person's words (it shows only a UserFacingError's text). */
export function useConfirmed() {
  const { isAr } = useProcWords();
  return useCallback((fn: () => Promise<unknown>) => async () => {
    try { await fn(); } catch (e) { throw new UserFacingError(procError(e, isAr)); }
  }, [isAr]);
}

// ---------------------------------------------------------------- layout pieces

/** A white card with its title (h2), no shadow (B4.1). */
export function Card({ title, actions, children, id, tone }: { title?: string; actions?: ReactNode; children: ReactNode; id?: string; tone?: 'next' }) {
  return <section className={`proc-std-card${tone === 'next' ? ' proc-std-card--next' : ''}`} aria-labelledby={title && id ? id : undefined} aria-label={title && !id ? title : undefined}>
    {(title || actions) && <div className="proc-std-card__head">
      {title && <h2 id={id} className="proc-std-card__title">{title}</h2>}
      {actions}
    </div>}
    {children}
  </section>;
}

/** A quiet line in a sand box: a rule, a hint or the off notice. */
export function Note({ children, tone = 'info' }: { children: ReactNode; tone?: 'info' | 'warn' }) {
  return <p className={`proc-std-note${tone === 'warn' ? ' proc-std-note--warn' : ''}`}>{children}</p>;
}

/** Shown on each section while Procurement is switched off. */
export function OffNote({ on }: { on: boolean | undefined }) {
  const { t } = useProcWords();
  if (on !== false) return null;
  return <Note tone="warn">{t('المشتريات متوقفة حالياً، فلا تُقبل تغييرات حتى يعاد تشغيلها من الإعدادات.', 'Procurement is switched off, so no changes are taken until it is switched on in Settings.')}</Note>;
}

export interface Fact { label: string; value: ReactNode; wide?: boolean }

export function Facts({ items }: { items: Array<Fact | null | false | undefined> }) {
  const shown = items.filter((item): item is Fact => Boolean(item));
  return <dl className="proc-std-facts">{shown.map((item) => <div key={item.label} className={item.wide ? 'proc-std-facts__wide' : undefined}>
    <dt>{item.label}</dt><dd>{item.value}</dd>
  </div>)}</dl>;
}

/** Every amount in four parts (ruling 8): before VAT, the rate, VAT and the total. */
export function AmountParts({ amount }: { amount: Amount | null | undefined }) {
  const { t } = useProcWords();
  if (!amount) return <span>—</span>;
  return <Facts items={[
    { label: t('المبلغ قبل الضريبة', 'Before VAT'), value: <Money value={amount.before_vat} /> },
    { label: t('نسبة الضريبة', 'VAT rate'), value: <Num>{`${Number(amount.vat_rate)}%`}</Num> },
    { label: t('ضريبة القيمة المضافة', 'VAT'), value: <Money value={amount.vat} /> },
    { label: t('الإجمالي شامل الضريبة', 'Total with VAT'), value: <Money value={amount.total} className="proc-std-strong" /> },
  ]} />;
}

export function AmountShort({ amount }: { amount: Amount | null | undefined }) {
  const { t } = useProcWords();
  if (!amount) return <span>—</span>;
  return <span>{t('قبل الضريبة', 'Before VAT')} <Money value={amount.before_vat} /> · {t('الإجمالي', 'Total')} <Money value={amount.total} /></span>;
}

/** The record's way back: a quiet button with the list's name on a phone; the breadcrumb does it on a computer. */
export function PhoneBack({ label, onBack }: { label: string; onBack: () => void }) {
  const { dir } = useProcWords();
  const narrow = useNarrowScreen();
  if (!narrow) return null;
  const Back = backIcon(dir);
  return <div><Button tone="quiet" icon={<Back />} onClick={onBack}>{label}</Button></div>;
}

/** The phone's main button fixed at the bottom, with room kept so the end of the page is not covered (L1.2, L4.3). */
export function PhoneBottom({ children }: { children: ReactNode }) {
  const narrow = useNarrowScreen();
  if (!narrow || !children) return null;
  return <>
    <div aria-hidden="true" className="h-[72px]" />
    <div className="standard-frame__bottom"><div className="standard-frame__phone-action">{children}</div></div>
  </>;
}

/**
 * F5 / C2: the list's scroll is put back when its record closes, and focus goes back to the control that opened it
 * (the list stays mounted while hidden, so that control is still there).
 */
export function useKeepScroll(showingList: boolean) {
  const saved = useRef(0);
  const opener = useRef<HTMLElement | null>(null);
  const wasList = useRef(showingList);
  useLayoutEffect(() => {
    if (typeof window === 'undefined') return;
    if (wasList.current && !showingList) { window.scrollTo(0, 0); }
    if (!wasList.current && showingList) {
      const y = saved.current;
      const back = opener.current;
      window.requestAnimationFrame(() => {
        window.scrollTo(0, y);
        // RV-2: focus goes back only if nobody moved it since the list came back; a field just tapped keeps it.
        if (focusIsIdle() && back?.isConnected) back.focus({ preventScroll: true });
      });
    }
    wasList.current = showingList;
  }, [showingList]);
  return useCallback(() => {
    if (typeof window === 'undefined') return;
    saved.current = window.scrollY;
    opener.current = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
  }, []);
}

/**
 * Whether focus is nowhere the person can see: the body, or a control that the step just hid or removed (the row
 * button that opened a record, a record button gone with its record). Only then may a delayed focus restore move it.
 */
function focusIsIdle(): boolean {
  const active = document.activeElement;
  if (!active || active === document.body) return true;
  return !active.isConnected || active.getClientRects().length === 0;
}

/** C2: an opened record or form page takes focus on its title (h1, tabIndex -1), so keyboard and reader users follow. */
export function useFocusTitle<T extends HTMLElement>(key: string) {
  const ref = useRef<T>(null);
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const title = ref.current?.querySelector<HTMLElement>('h1');
      // RV-2: the same guard as the list's way back; focus already moved by the person stays where it is.
      if (!title || !focusIsIdle()) return;
      title.tabIndex = -1;
      title.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [key]);
  return ref;
}

// ---------------------------------------------------------------- in-page history (C1)

const OPENED = 'procOpened';
const FROM = 'procFrom';

/**
 * C1: opening a record or a form page inside the screen adds a history entry (or, after a save, replaces the form's
 * own entry), so the phone's system back and the browser's Back return to the list with its filters and scroll.
 * useListState reads the address again on popstate, which closes the record.
 */
export function writeParams(changes: Record<string, string>, mode: 'push' | 'replace') {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  for (const [name, value] of Object.entries(changes)) {
    if (value) url.searchParams.set(name, value);
    else url.searchParams.delete(name);
  }
  const current = (window.history.state as Record<string, unknown> | null) ?? {};
  // A pushed entry remembers the address it was opened from; a replaced one keeps where its step came from.
  const state = { ...current, [OPENED]: true, ...(mode === 'push' ? { [FROM]: window.location.search } : {}) };
  const href = `${url.pathname}${url.search}${url.hash}`;
  if (mode === 'push') window.history.pushState(state, '', href);
  else window.history.replaceState(state, '', href);
}

/** Whether this entry was opened inside the screen, so the in-page «رجوع» can be the browser's own back. */
export function openedHere(): boolean {
  if (typeof window === 'undefined') return false;
  const state = window.history.state as Record<string, unknown> | null;
  return Boolean(state && state[OPENED]);
}

/**
 * BW-6: whether the entry before this one is exactly `target` (by these address names), so the in-page «رجوع» can be
 * the browser's own back. When it is not (a receipt saved from a row's form was opened from the list), back goes to
 * the target explicitly instead.
 */
export function cameFrom(target: Record<string, string>): boolean {
  if (!openedHere()) return false;
  const from = (window.history.state as Record<string, unknown> | null)?.[FROM];
  if (typeof from !== 'string') return false;
  const params = new URLSearchParams(from);
  return Object.entries(target).every(([name, value]) => (params.get(name) ?? '') === value);
}

/** The most a Procurement list returns (app_proc_requests and app_proc_orders, LIMIT 300). */
export const LIST_CAP = 300;

/** C5: a list the server capped says so, and how to narrow it. */
export function CapNote({ count, text: words }: { count: number | undefined; text?: string }) {
  const { t } = useProcWords();
  if (count === undefined || count < LIST_CAP) return null;
  if (words) return <Note>{words}</Note>;
  return <Note>{t(`تُعرض أحدث ${LIST_CAP} فقط. ابحث أو استخدم التصفية للوصول إلى غيرها.`, `Only the latest ${LIST_CAP} are shown. Search or filter to reach the others.`)}</Note>;
}

/** "300+" when the server capped the list, else the count. */
export function countText(count: number | undefined): string | undefined {
  if (count === undefined) return undefined;
  return count >= LIST_CAP ? `${count}+` : String(count);
}

// ---------------------------------------------------------------- lines

export interface LineColumn<T> { key: string; label: string; render: (row: T) => ReactNode }

/**
 * A record's lines: cards on a phone (P10.1), a table on a computer that scrolls inside its own box with the first
 * column fixed (P10.2/P10.3). Lines are read here, not opened, so there is no open button.
 */
export function LineTable<T>({ label, rows, rowKey, title, columns }: { label: string; rows: T[]; rowKey: (row: T) => string; title: (row: T) => ReactNode; columns: LineColumn<T>[] }) {
  const narrow = useNarrowScreen();
  const { t } = useProcWords();
  if (!rows.length) return <p className="proc-std-quiet">{t('لا توجد بنود.', 'No lines.')}</p>;
  if (narrow) {
    return <ul className="proc-std-lines" aria-label={label}>{rows.map((row) => <li key={rowKey(row)}>
      <h3>{title(row)}</h3>
      <dl className="proc-std-facts proc-std-facts--line">{columns.map((c) => <div key={c.key}><dt>{c.label}</dt><dd>{c.render(row)}</dd></div>)}</dl>
    </li>)}</ul>;
  }
  return <div className="proc-std-table-scroll" role="region" aria-label={label} tabIndex={0}>
    <table className="proc-std-table">
      <thead><tr><th scope="col">{t('البند', 'Line')}</th>{columns.map((c) => <th key={c.key} scope="col">{c.label}</th>)}</tr></thead>
      <tbody>{rows.map((row) => <tr key={rowKey(row)}><th scope="row">{title(row)}</th>{columns.map((c) => <td key={c.key}>{c.render(row)}</td>)}</tr>)}</tbody>
    </table>
  </div>;
}

// ---------------------------------------------------------------- pickers

/** A project: up to seven as buttons, more in a search picker (P4.1/P4.2); «بلا مشروع» leaves it empty. */
export function ProjectChoice({ projects, value, onChange, recentKey }: { projects: ProjectRef[] | null; value: string; onChange: (id: string) => void; recentKey: string }) {
  const { t } = useProcWords();
  const label = t('المشروع', 'Project');
  const none = t('بلا مشروع', 'No project');
  const options = (projects ?? []).map((p) => ({ value: p.id, label: p.name ?? p.id }));
  if (options.length + 1 > 7) {
    return <SearchPicker label={label} options={[{ value: '', label: none }, ...options]} value={value} onChange={(id) => onChange(id)}
      valueLabel={value ? options.find((o) => o.value === value)?.label : undefined} recentKey={recentKey} searchPlaceholder={t('ابحث باسم المشروع…', 'Find a project…')} />;
  }
  return <div className="proc-std-choice">
    <span className="proc-std-choice__label">{label}</span>
    <ChoiceButtons label={label} options={[{ value: '', label: none }, ...options]} value={value} onChange={onChange} />
  </div>;
}

/** One file to choose (a signed order, a terms file, evidence): a real file input inside its label (A2). */
export function OneFile({ label, file, onFile, capture = false, accept }: { label: string; file: File | null; onFile: (file: File | null) => void; capture?: boolean; accept?: string }) {
  const { t } = useProcWords();
  return <div className="proc-std-file">
    <FileInputLabel className="standard-button standard-button--secondary proc-std-file__pick" accept={accept} capture={capture ? 'environment' : undefined}
      onAdd={(files) => onFile(files[0] ?? null)} ariaLabel={label}>
      <span className="standard-button__icon" aria-hidden="true">{capture ? <icons.camera /> : <icons.upload />}</span>
      <span>{file ? file.name : label}</span>
    </FileInputLabel>
    {file && <Button tone="quiet" onClick={() => onFile(null)}>{t('إزالة الملف', 'Remove the file')}</Button>}
  </div>;
}

// ---------------------------------------------------------------- files and history

/** The files on a record, each opening in a new tab as before; optionally one button to attach another. */
export function ProcFiles({ files, onAttach, attachLabel, capture = false }: { files: ProcFile[] | undefined; onAttach?: (file: File) => Promise<unknown>; attachLabel?: string; capture?: boolean }) {
  const { t, isAr } = useProcWords();
  const api = useContext(ProcApiContext);
  const action = useProcAction();
  const list = files ?? [];
  return <div className="proc-std-files">
    <ActionFailure action={action} />
    {list.length === 0 && <p className="proc-std-quiet">{t('لا توجد ملفات.', 'No files.')}</p>}
    {list.length > 0 && <ul className="proc-std-files__list">{list.map((f) => <li key={f.id}>
      <Button tone="quiet" icon={<icons.fileText />} onClick={() => void action.run(`open-${f.id}`, () => api.openFile(f.file_id))}>
        <span className="break-all">{f.name ?? t('ملف', 'File')}</span>
      </Button>
      <Chip tone="sand">{word(FILE_KIND, f.kind, isAr)}</Chip>
      <span className="proc-std-quiet">{personName(f.added_by, isAr)}</span>
    </li>)}</ul>}
    {onAttach && <FileInputLabel className="standard-button standard-button--secondary proc-std-file__pick" accept={capture ? 'image/*,application/pdf' : undefined}
      capture={capture ? 'environment' : undefined} disabled={action.busy === 'attach'} ariaLabel={attachLabel ?? t('إرفاق ملف', 'Attach a file')}
      onAdd={(picked) => { const f = picked[0]; if (f) void action.run('attach', () => onAttach(f)); }}>
      <span className="standard-button__icon" aria-hidden="true">{capture ? <icons.camera /> : <icons.upload />}</span>
      <span>{action.busy === 'attach' ? t('جارٍ الإرفاق…', 'Attaching…') : attachLabel ?? t('إرفاق ملف', 'Attach a file')}</span>
    </FileInputLabel>}
  </div>;
}

/** A record's change history, for holders of procurement.history.view, in a sheet (P3.5). */
export function HistoryButton({ entity, id }: { entity: string; id: string }) {
  const { t } = useProcWords();
  const [open, setOpen] = useState(false);
  return <>
    <Button tone="quiet" icon={<icons.activity />} onClick={() => setOpen(true)}>{t('سجل التغييرات', 'Change history')}</Button>
    {open && <HistorySheet entity={entity} id={id} onClose={() => setOpen(false)} />}
  </>;
}

function HistorySheet({ entity, id, onClose }: { entity: string; id: string; onClose: () => void }) {
  const { t, isAr } = useProcWords();
  const loaded = useProcData<HistoryEntry[]>((api) => api.history(entity, id), [entity, id]);
  return <Overlay open onClose={onClose} title={t('سجل التغييرات', 'Change history')} secondary={{ label: t('إغلاق', 'Close'), onClick: onClose }}>
    <div className="proc-std-stack">
      {loaded.error && <FailureBanner placement="in-place" message={loaded.error} attempt={loaded.attempt} onRetry={loaded.retry} />}
      {!loaded.data && !loaded.error && <p className="proc-std-quiet" role="status">{t('جارٍ التحميل…', 'Loading…')}</p>}
      {loaded.data && loaded.data.length === 0 && <p className="proc-std-quiet">{t('لا يوجد شيء بعد.', 'Nothing yet.')}</p>}
      {loaded.data && loaded.data.length > 0 && <ul className="proc-std-lines">{loaded.data.map((h) => <li key={h.id}>
        <strong>{word(HISTORY_ACTION, h.action, isAr)}</strong> · {personName(h.by, isAr)} · <When value={h.at} />{h.reason ? ` · ${h.reason}` : ''}
      </li>)}</ul>}
    </div>
  </Overlay>;
}

// ---------------------------------------------------------------- the reason sheet

/**
 * Asks one reason (or note) before acting, in a sheet on a phone and a centred card on a computer (P3.5, L5).
 * The consequence line says what the action does and what cannot be taken back (P3.2).
 */
export function ReasonSheet({ title, label, action, consequence, optional = false, onSubmit, onClose }: {
  title: string; label: string; action: string; consequence?: string; optional?: boolean;
  onSubmit: (reason: string) => Promise<unknown>; onClose: () => void;
}) {
  const { t, dir } = useProcWords();
  const form = useStandardForm();
  const [reason, setReason] = useState('');
  const act = useProcAction();
  const send = async () => {
    if (!form.check()) return false;
    return act.run('reason', () => onSubmit(reason.trim()), onClose);
  };
  return <Overlay open onClose={onClose} title={title} closeBlocked={act.busy !== null}
    primary={{ label: action, busy: act.busy !== null, onClick: async () => { await send(); } }}
    // PR-UI-1: the same word as the standard question's own way out (ConfirmAction), «إلغاء».
    secondary={{ label: t('إلغاء', 'Cancel'), onClick: onClose }}>
    <StandardForm form={form} onSubmit={() => { void send(); }}>
      <div className="proc-std-stack" dir={dir}>
        <ActionFailure action={act} />
        {consequence && <p className="proc-std-consequence">{consequence}</p>}
        <TextField label={label} value={reason} onChange={setReason} maxLength={500} required={!optional} textarea rows={3}
          validate={(v) => (optional || v.trim() ? undefined : t('اكتب السبب للمتابعة.', 'Write the reason to go on.'))} />
      </div>
    </StandardForm>
  </Overlay>;
}

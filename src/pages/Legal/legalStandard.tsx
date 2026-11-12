/**
 * The design-standard pieces Legal's review queue and requests share (SPEC L1/L6), built only from
 * src/components/ui/standard. The workspace's other pages keep ./parts.tsx as it is; nothing here
 * changes it. Words, limits and calls are the old ones (PARITY.md in the job folder lists them).
 */
import { useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/standard/Button';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import type { StatusTone } from '@/components/ui/standard/Chips';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { StandardForm, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { FileAdder } from '@/components/ui/standard/FileAdder';
import { icons } from '@/components/ui/standard/icons';
import { useStandardLanguage, type StandardLanguage } from '@/components/ui/standard/language';
import { Num } from '@/components/ui/standard/Num';
import { Overlay } from '@/components/ui/standard/Overlay';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { formatDate, formatFull } from '@/components/ui/standard/dates';
import { LegalApiContext, type LegalFile, type Person } from '@/lib/legal/api';
import { legalError, personName, shortSha } from '@/lib/legal/labels';
import { useLegalLoad } from './parts';
import '@/components/ui/standard/tokens.css';
import '@/components/ui/standard/ListControls.css';
import './legalStandard.css';

export function useLegalText(): { language: StandardLanguage; isAr: boolean; t: (ar: string, en: string) => string } {
  const language = useStandardLanguage();
  const isAr = language === 'ar';
  return { language, isAr, t: (ar, en) => (isAr ? ar : en) };
}

/**
 * Where a record was opened from (F5): passed as router state by the review queue, its take-on and Today, so the
 * record's back button names that place and returns to it as it was (navigate(-1)). A cold deep link has none.
 */
export interface ReturnState { from: string; label: string }
export function returnState(label: string): { state: ReturnState } {
  return { state: { from: `${window.location.pathname}${window.location.search}`, label } };
}
export function readReturnState(state: unknown): ReturnState | null {
  const value = state as Partial<ReturnState> | null;
  return value && typeof value.from === 'string' && typeof value.label === 'string' && value.label ? { from: value.from, label: value.label } : null;
}

/** How many rows a list read returns at most: the requests list (api.ts p_limit) and each Today list (SQL LIMIT 50). */
export const REQUESTS_LIMIT = 200;
export const TODAY_LIMIT = 50;

/**
 * A view's count as shown (BW-L2): the number, or «+200» when a read came back with exactly its limit, so it is a
 * lower bound; null when it is not known (a count worked out from a capped read), and then no number is drawn.
 */
export function countLabel(count: number | null, capped: boolean): string | null {
  if (count === null) return null;
  return capped ? `+${count}` : String(count);
}

/** The value after typing has paused (300 ms), so a search sends one read, not one per key. */
export function useSettledValue<T>(value: T, delay = 300): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return settled;
}

export interface SavedView { key: string; label: string; count: string | null }

/**
 * P8.1 saved views, drawn with the standard's own list-controls look, for counts that may be a lower bound («+200»)
 * or unknown. ListControls then gets no views of its own.
 */
export function SavedViews({ views, active, onChange }: { views: SavedView[]; active: string; onChange: (key: string) => void }) {
  const { t } = useLegalText();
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

/** A calendar day (YYYY-MM-DD) in the standard form «الاثنين 16 نوفمبر» (B6.3, B6.4). */
export function dayText(day: string | null | undefined, language: StandardLanguage, now = new Date()): string {
  if (!day) return '';
  try { return formatDate(day.slice(0, 10), now, language); } catch { return day.slice(0, 10); }
}

/** A database timestamp (it carries its offset) in Riyadh time, «الاثنين 16 نوفمبر · 4:30 م» (B6.3). */
export function momentText(iso: string | null | undefined, language: StandardLanguage, now = new Date()): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  try { return formatFull(date, now, language); } catch { return ''; }
}

/** The request states still being worked: only these can be late. */
export const OPEN_REQUEST = new Set(['new', 'needs_info', 'in_review']);

/** Whole days a needed-by day is behind today (both YYYY-MM-DD in Riyadh); 0 when it is not late. */
export function daysLate(due: string | null | undefined, today: string): number {
  if (!due || !/^\d{4}-\d{2}-\d{2}/.test(due) || !/^\d{4}-\d{2}-\d{2}$/.test(today)) return 0;
  const at = (v: string) => Date.UTC(Number(v.slice(0, 4)), Number(v.slice(5, 7)) - 1, Number(v.slice(8, 10)));
  return Math.max(0, Math.round((at(today) - at(due.slice(0, 10))) / 86_400_000));
}

/** "Late" in words with how late (P11.2), for a request (masculine in Arabic). */
export function lateText(days: number, language: StandardLanguage): string {
  if (days <= 0) return '';
  if (language === 'en') return `${days} ${days === 1 ? 'day' : 'days'} late`;
  if (days === 1) return 'متأخر يوماً';
  if (days === 2) return 'متأخر يومين';
  return `متأخر ${days} ${days <= 10 ? 'أيام' : 'يوماً'}`;
}

/** Status colours: only done is green and only refused is red (B1.6); the rest are sand or quiet. */
export function requestTone(status: string): StatusTone {
  if (status === 'answered') return 'success';
  if (status === 'closed' || status === 'withdrawn') return 'quiet';
  return 'sand';
}
export function agreementTone(status: string): StatusTone {
  if (status === 'cleared' || status === 'signed') return 'success';
  if (status === 'refused') return 'danger';
  if (status === 'cancelled' || status === 'draft') return 'quiet';
  return 'sand';
}

/** A code («LR-0012») that never reverses inside Arabic (B6.6). */
export function Code({ children }: { children: ReactNode }) {
  return <bdi dir="ltr" className="legal-code">{children}</bdi>;
}

/** A card with its h2 (B2.4) and optional actions beside it. */
export function LegalCard({ title, children, actions, id }: { title: string; children: ReactNode; actions?: ReactNode; id?: string }) {
  const own = useId();
  const headingId = id ?? `${own}-title`;
  return (
    <section className="legal-card" aria-labelledby={headingId}>
      <div className="legal-card__head">
        <h2 id={headingId}>{title}</h2>
        {actions}
      </div>
      {children}
    </section>
  );
}

export interface Failure { attempt: number; message: string }

/** Runs one action and keeps its refusal, in the person's words, for a failure banner (P5.3). */
export function useLegalAction() {
  const { isAr } = useLegalText();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const run = async (fn: () => Promise<unknown>, after?: (result: unknown) => unknown): Promise<boolean> => {
    setBusy(true);
    try {
      const result = await fn();
      setFailure(null);
      await after?.(result);
      return true;
    } catch (error) {
      setFailure((current) => ({ attempt: (current?.attempt ?? 0) + 1, message: legalError(error, isAr) }));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, failure, run, clear: () => setFailure(null) };
}

/**
 * One text, then an action (the old inline TextForm), as a sheet on a phone and a centred card on a computer (P3.5).
 * `context` shows what the text answers (Legal's question for a reply, UI-LEGAL-4). `consequence` is said before the
 * button when the action cannot be undone (P3.2); `danger` then draws that button red inside the sheet that asks for
 * it, as ConfirmAction does (P1.3, UI-LEGAL-5). Focus starts on the text box, never on the button.
 */
export function TextSheet({ open, title, label, action, long = false, initial = '', context, consequence, danger = false, onSubmit, onClose }: {
  open: boolean;
  title: string;
  label: string;
  action: string;
  long?: boolean;
  initial?: string;
  context?: ReactNode;
  consequence?: string;
  danger?: boolean;
  onSubmit: (text: string) => Promise<unknown>;
  onClose: () => void;
}) {
  const { isAr, t } = useLegalText();
  const form = useStandardForm();
  const [value, setValue] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const box = useRef<HTMLInputElement | null>(null);
  const initialRef = useRef(initial);
  initialRef.current = initial;
  useEffect(() => {
    if (!open) return;
    setValue(initialRef.current);
    setFailure(null);
  }, [open]);
  // The sheet gives its opening focus to the control marked data-overlay-initial-focus: the text box (UI-LEGAL-5, C2).
  const markBox = (node: HTMLInputElement | null) => {
    box.current = node;
    node?.setAttribute('data-overlay-initial-focus', '');
  };
  const kept = t('ما كتبته ما زال هنا.', 'What you wrote is still here.');
  // P7.4: an empty box says what is missing under it (the box's own required check), before anything is sent.
  const submit = async (): Promise<boolean> => {
    if (!form.check()) return false;
    setBusy(true);
    try {
      await onSubmit(value);
      setFailure(null);
      onClose();
      return true;
    } catch (reason) {
      setFailure((current) => ({ attempt: (current?.attempt ?? 0) + 1, message: `${legalError(reason, isAr)} ${kept}` }));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return (
    <Overlay
      open={open}
      onClose={onClose}
      title={title}
      primary={danger ? undefined : { label: action, onClick: async () => { await submit(); }, busy }}
      secondary={{ label: t('تراجع', 'Back'), onClick: onClose }}
      closeBlocked={busy}
    >
      <StandardForm form={form} className="legal-sheet" onSubmit={() => { void submit(); }}>
        {failure && (
          <FailureBanner
            message={failure.message}
            attempt={failure.attempt}
            onRetry={async () => { if (!(await submit())) throw new Error(failure.message); }}
            onClose={() => setFailure(null)}
          />
        )}
        {context && <div className="legal-asked">{context}</div>}
        {consequence && <p className="legal-sheet__consequence">{consequence}</p>}
        <TextField
          label={label}
          value={value}
          onChange={setValue}
          textarea={long}
          rows={long ? 5 : undefined}
          maxLength={long ? 4000 : 500}
          dir="auto"
          inputRef={markBox}
          required
        />
        {danger && <Button tone="danger" fullWidth busy={busy} onClick={() => void submit()}>{action}</Button>}
      </StandardForm>
    </Overlay>
  );
}

/** A reviewer (people holding the review permission): buttons for up to 7 (P4.1), a search picker beyond (P4.2). */
export function ReviewerChoice({ value, onChange, label }: { value: string; onChange: (id: string) => void; label: string }) {
  const { isAr, t } = useLegalText();
  const { data, error, reload, loading } = useLegalLoad((api) => api.people('reviewer'), []);
  const options = (data ?? []).map((p: Person) => ({ value: p.id, label: personName(p, isAr) || p.id }));
  if (error) {
    return (
      <div className="legal-inline-failure">
        <p role="alert">{error}</p>
        <Button tone="quiet" icon={<icons.retry />} busy={loading} onClick={() => void reload()}>{t('إعادة المحاولة', 'Try again')}</Button>
      </div>
    );
  }
  if (!data) return <p className="legal-meta">{t('جارٍ التحميل…', 'Loading…')}</p>;
  if (options.length <= 7) {
    return (
      <div className="legal-field">
        <span className="legal-field__label">{label}</span>
        <ChoiceButtons label={label} options={options} value={value} onChange={onChange} />
      </div>
    );
  }
  return <SearchPicker label={label} options={options} value={value} onChange={(next) => onChange(next)} recentKey="legal-reviewer" />;
}

/** One file for Legal (P9.2): uploaded at once with its fingerprint worked out on this device, then handed on. */
export function LegalFileAdder({ label, onUploaded, disabledReason }: {
  label: string;
  onUploaded: (file: { id: string; sha256: string; name: string }) => Promise<unknown> | unknown;
  disabledReason?: string;
}) {
  const api = useContext(LegalApiContext);
  const { isAr, t } = useLegalText();
  const [uploading, setUploading] = useState<string | null>(null);
  const [failure, setFailure] = useState<(Failure & { file: File }) | null>(null);
  const upload = async (file: File) => {
    setUploading(file.name);
    try {
      const up = await api.upload(file);
      await onUploaded({ ...up, name: file.name });
      setFailure(null);
    } catch (error) {
      setFailure((current) => ({ attempt: (current?.attempt ?? 0) + 1, message: legalError(error, isAr), file }));
      throw error;
    } finally {
      setUploading(null);
    }
  };
  return (
    <div className="legal-file-adder">
      <FileAdder
        label={label}
        accept=""
        multiple={false}
        // BW-SI1-5: plain words for whoever attaches; the fingerprint stays in Legal's file view.
        hint={t('ملف واحد.', 'One file.')}
        disabledReason={uploading ? t(`يُرفع ${uploading}…`, `Uploading ${uploading}…`) : disabledReason}
        onAdd={(files) => { const file = files[0]; if (file) void upload(file).catch(() => undefined); }}
      />
      {uploading && <p className="legal-meta" role="status">{t('يُرفع…', 'Uploading…')} <bdi>{uploading}</bdi></p>}
      {failure && (
        <FailureBanner
          message={`${failure.file.name}: ${failure.message}`}
          attempt={failure.attempt}
          onRetry={() => upload(failure.file)}
          onClose={() => setFailure(null)}
        />
      )}
    </div>
  );
}

/** Legal's files: open (a signed link, as before), fingerprint, who added it and when. */
export function LegalFileRows({ files }: { files: LegalFile[] }) {
  const api = useContext(LegalApiContext);
  const { language, isAr, t } = useLegalText();
  const [failure, setFailure] = useState<Failure | null>(null);
  if (!files.length) return null;
  return (
    <div className="legal-files">
      {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onClose={() => setFailure(null)} />}
      <ul className="legal-files__list">
        {files.map((f) => (
          <li key={f.id} className="legal-files__row">
            <Button
              tone="quiet"
              icon={<icons.fileText />}
              onClick={() => { api.openFile(f.file_id).catch((error) => setFailure((c) => ({ attempt: (c?.attempt ?? 0) + 1, message: legalError(error, isAr) }))); }}
            >
              <span className="legal-files__name">{f.name || t('فتح الملف', 'Open the file')}</span>
            </Button>
            <span className="legal-meta">
              {f.sha256 && <><bdi dir="ltr" className="legal-files__sha" title={f.sha256}>{shortSha(f.sha256)}</bdi> · </>}
              {personName(f.added_by, isAr)} · <Num>{momentText(f.added_at, language)}</Num>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

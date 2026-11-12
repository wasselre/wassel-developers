/**
 * HR's pieces on the design standard (SPEC.md), used by the screens moved onto it (My HR, People). They sit
 * beside parts.tsx, which the workspace's other pages keep using unchanged. Only words, dates and layout are
 * here: every fact still comes from the database through HrApiContext, and every refusal is worded by hrError.
 */
import { useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { HrApiContext, type HrApi, type Row } from '@/lib/hr/api';
import { hrError } from '@/lib/hr/errors';
import { refusalCode } from '@/lib/parties/errors';
import { FIELD_NAMES, HISTORY_ACTION, word } from '@/lib/hr/labels';
import { Button } from '@/components/ui/standard/Button';
import { ChoiceButtons, type ChoiceOption } from '@/components/ui/standard/ChoiceButtons';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { StandardForm, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { FileAdder } from '@/components/ui/standard/FileAdder';
import { UploadProgress } from '@/components/ui/standard/FileList';
import { Overlay } from '@/components/ui/standard/Overlay';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { formatDate, formatFull } from '@/components/ui/standard/dates';
import { latinDigits } from '@/components/ui/standard/format';
import { icons } from '@/components/ui/standard/icons';
import { standardText, useStandardLanguage, type StandardLanguage } from '@/components/ui/standard/language';
import { Num } from '@/components/ui/standard/Num';
import '@/components/ui/standard/tokens.css';
import './hrStandard.css';

export type Lang = StandardLanguage;

/** «نص عربي», "English text" in the screen's language. */
export function useWords(): { lang: Lang; isAr: boolean; t: (ar: string, en: string) => string } {
  const lang = useStandardLanguage();
  const isAr = lang === 'ar';
  return { lang, isAr, t: (ar, en) => (isAr ? ar : en) };
}

/** B6.1: HR's shared wording (lib/hr/format.ts) writes Arabic digits; these screens show Latin ones. */
export const latin = (text: string): string => latinDigits(text);

const DAY = /^\d{4}-\d{2}-\d{2}/;

/** A stored calendar day as «الاثنين 16 نوفمبر» (B6.3, B6.4); a day has no time zone, so it is never shifted. */
export function hrDay(day: unknown, lang: Lang, now = new Date()): string {
  const value = typeof day === 'string' && DAY.test(day) ? day.slice(0, 10) : '';
  if (!value) return '—';
  try { return formatDate(value, now, lang); } catch { return value; }
}

export function hrRange(from: unknown, to: unknown, lang: Lang, open?: string): string {
  const start = hrDay(from, lang);
  if (!to) return open ? `${start} – ${open}` : start;
  return from === to ? start : `${start} – ${hrDay(to, lang)}`;
}

/** A moment from the database (it carries an offset) in Riyadh time: «الاثنين 16 نوفمبر · 4:30 م». */
export function hrMoment(at: unknown, lang: Lang): string {
  if (typeof at !== 'string' || !at) return '—';
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return '—';
  try { return formatFull(date, new Date(), lang); } catch { return '—'; }
}

export interface HrFailure { message: string; code: string; attempt: number }

/**
 * Loads one call and reloads on demand. `reload` rejects with the worded refusal when it fails, so a failure banner
 * can say the retry failed (FailureBanner, FailedState). An older answer never replaces a newer one.
 */
export function useHrData<T>(fn: (api: HrApi) => Promise<T>, deps: unknown[]) {
  const api = useContext(HrApiContext);
  const { isAr } = useWords();
  const [data, setData] = useState<T | null>(null);
  const [failure, setFailure] = useState<HrFailure | null>(null);
  const [loading, setLoading] = useState(true);
  const request = useRef(0);
  const reload = useCallback(async () => {
    const id = ++request.current;
    setLoading(true);
    try {
      const next = await fn(api);
      if (id !== request.current) return;
      setData(next);
      setFailure(null);
    } catch (error) {
      if (id !== request.current) return;
      const message = hrError(error, isAr);
      setFailure((current) => ({ message, code: refusalCode(error), attempt: (current?.attempt ?? 0) + 1 }));
      throw new UserFacingError(message);
    } finally {
      if (id === request.current) setLoading(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, isAr, ...deps]);
  useEffect(() => { reload().catch(() => undefined); }, [reload]);
  return { data, failure, loading, reload };
}

/** The refusal that means "this account may not see this" (S4), not a failure a retry can fix. */
export const isNoAccess = (failure: HrFailure | null) => failure?.code === 'permission_required';

/** W4 for a load: what went wrong, what is safe; the banner's «إعادة المحاولة» is what to do. */
export function failedLine(message: string, lang: Lang): string {
  return lang === 'ar' ? `لم تُحمَّل البيانات: ${message} ما حُفظ من قبل باقٍ كما هو.` : `Could not load: ${message} What was saved before is unchanged.`;
}

/** The storage name SearchPicker keeps its recent choices under (standard SearchPicker.tsx). */
const recentName = (key: string) => `standard-search:${key}`;

/**
 * BW-1: HR choices are never kept on the device (D4): a leave type, a case reason or a manager says something about a
 * person. The standard SearchPicker writes its recent choices to localStorage as it closes, after onChange; until it
 * gets an option that writes nothing, HrChoice removes them in the next task and on every mount, so none stays.
 */
export function forgetRecent(key: string) {
  try { window.localStorage.removeItem(recentName(key)); } catch { /* storage blocked: nothing was kept */ }
}

/** P4.1 / P4.2: up to 7 choices as buttons, more open a picker with a search box. The label stays visible. */
export function HrChoice({ label, options, value, onChange, recentKey, disabled }: {
  label: string; options: ChoiceOption[]; value: string; onChange: (value: string) => void; recentKey: string; disabled?: boolean;
}) {
  const key = `hr-no-recent-${recentKey}`;
  useEffect(() => {
    forgetRecent(key);
    // Keys written by the first build of these screens, before BW-1.
    forgetRecent(recentKey);
    return () => forgetRecent(key);
  }, [key, recentKey]);
  if (options.length > 7) {
    return (
      <SearchPicker
        label={label} options={options} value={value} recentKey={key} disabled={disabled}
        onChange={(next) => { onChange(next); window.setTimeout(() => forgetRecent(key), 0); }}
      />
    );
  }
  return (
    <div className="hr-choice">
      <span className="hr-choice__label" aria-hidden="true">{label}</span>
      <ChoiceButtons label={label} options={options.map((o) => ({ ...o, disabled: o.disabled || disabled }))} value={value} onChange={onChange} />
    </div>
  );
}

/**
 * C3 / UI-HR-1: a failure on a long page form is brought into view and takes focus, so a save pressed at the end of
 * the form (or in the phone's fixed bar) is seen to have failed.
 */
export function FailureInView({ failure, onRetry, onClose }: {
  failure: { message: string; attempt: number }; onRetry?: () => void | Promise<void>; onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    box.scrollIntoView({ block: 'center' });
    box.focus({ preventScroll: true });
  }, [failure.attempt]);
  return (
    <div ref={ref} tabIndex={-1} className="hr-failure-in-view" data-failure-in-view>
      <FailureBanner message={failure.message} attempt={failure.attempt} onRetry={onRetry} onClose={onClose} />
    </div>
  );
}

/** Facts of a record as a definition list, two or three per row on a computer and one per row on a phone. */
export function Facts({ items, label }: { items: Array<{ label: string; value: ReactNode; wide?: boolean } | null | false>; label?: string }) {
  const shown = items.filter((item): item is { label: string; value: ReactNode; wide?: boolean } => Boolean(item));
  return (
    <dl className="hr-facts" aria-label={label}>
      {shown.map((item) => (
        <div key={item.label} className={item.wide ? 'hr-facts__item hr-facts__item--wide' : 'hr-facts__item'}>
          <dt>{item.label}</dt>
          <dd>{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A section with an h2 title, an optional count and its own actions. */
export function HrSection({ id, title, count, actions, children, note }: {
  id: string; title: string; count?: number; actions?: ReactNode; children: ReactNode; note?: ReactNode;
}) {
  return (
    <section id={id} className="hr-section" aria-labelledby={`${id}-title`}>
      <div className="hr-section__head">
        <h2 id={`${id}-title`}>{title}{count !== undefined && <> <Num className="hr-section__count">{count}</Num></>}</h2>
        {actions && <div className="hr-section__actions">{actions}</div>}
      </div>
      {children}
      {note && <div className="hr-note">{note}</div>}
    </section>
  );
}

export function Quiet({ children }: { children: ReactNode }) {
  return <p className="hr-quiet">{children}</p>;
}

/** Someone's typed words, quoted and kept in their own direction (B6.6). */
export function Quoted({ children }: { children: ReactNode }) {
  return <span className="hr-quoted">«<bdi>{children}</bdi>»</span>;
}

/** A code (employee number, reference) kept left to right inside Arabic (B6.6). */
export function Code({ children }: { children: ReactNode }) {
  return <bdi dir="ltr" className="hr-code">{children}</bdi>;
}

/** Ruling 6: said on every screen that shows HR files. */
export function OwnersLine() {
  const { t } = useWords();
  return <p className="hr-note">{t('ملفات الموارد البشرية محفوظة لأشخاص محددين؛ يفتحها أيضاً مالكو النظام، كما في كل التطبيق.',
    'HR files are kept for named people; system owners can open them too, as everywhere in the app.')}</p>;
}

/** Opens an HR file by HR's own rules (a signed link in a new tab, as before). */
export function HrFileLink({ fileId, name }: { fileId: string; name: string }) {
  const api = useContext(HrApiContext);
  const { t } = useWords();
  return (
    <Button tone="quiet" icon={<icons.fileText />} className="hr-file-link" aria-label={`${t('فتح', 'Open')} ${name}`} onClick={() => api.openFile(fileId)}>
      <bdi>{name}</bdi>
    </Button>
  );
}

type UploadKind = 'document' | 'health';

/**
 * P9.2 / P9.3: adds one file and uploads it as a named HR file (restricted, opened by HR's rules), showing its progress;
 * a failed upload stays with «إعادة المحاولة». `onUploaded` gets the new file's id.
 */
export function HrFileAttach({ label, type, onUploaded, disabledReason, hint }: {
  label: string; type: UploadKind; onUploaded: (fileId: string, name: string) => Promise<unknown> | unknown; disabledReason?: string; hint?: string;
}) {
  const api = useContext(HrApiContext);
  const { lang, isAr, t } = useWords();
  // O1: once the file is up, its id is kept; a retry after a refused link step only links it, never uploads it again.
  const [state, setState] = useState<{ file: File; phase: 'uploading' | 'failed' | 'link-failed'; fileId?: string; message?: string; attempt: number } | null>(null);
  const link = async (file: File, fileId: string, attempt: number) => {
    setState({ file, fileId, phase: 'uploading', attempt });
    try {
      await onUploaded(fileId, file.name);
      setState(null);
    } catch (error) {
      const message = hrError(error, isAr);
      setState({ file, fileId, phase: 'link-failed', message, attempt });
      throw new UserFacingError(message);
    }
  };
  const run = async (file: File, attempt: number) => {
    setState({ file, phase: 'uploading', attempt });
    let fileId: string;
    try {
      fileId = await api.upload(file, type);
    } catch (error) {
      const message = hrError(error, isAr);
      setState({ file, phase: 'failed', message, attempt });
      throw new UserFacingError(message);
    }
    await link(file, fileId, attempt);
  };
  return (
    <div className="hr-attach">
      {/* UI-HR-2: what to attach is said on screen, not only to a screen reader. */}
      <span className="hr-choice__label">{label}</span>
      {!state && <FileAdder label={label} multiple={false} accept="" hint={hint ?? t('أي ملف أو صورة', 'Any file or photo')} disabledReason={disabledReason} onAdd={(files) => { if (files[0]) run(files[0], 1).catch(() => undefined); }} />}
      {state?.phase === 'uploading' && (
        <div className="hr-attach__row" aria-live="polite">
          <icons.file />
          <bdi className="hr-attach__name">{state.file.name}</bdi>
          <UploadProgress label={t('جارٍ الرفع', 'Uploading')} />
        </div>
      )}
      {state?.phase === 'failed' && (
        <FailureBanner
          message={`${t('لم يُرفع', 'Not uploaded')} «${state.file.name}»: ${state.message ?? ''} ${t('لم يُحفظ شيء. أعد المحاولة أو اختر ملفاً آخر.', 'Nothing was saved. Try again or choose another file.')}`}
          attempt={state.attempt}
          onRetry={() => run(state.file, state.attempt + 1)}
          onClose={() => setState(null)}
          closeLabel={standardText[lang].close}
        />
      )}
      {state?.phase === 'link-failed' && state.fileId && (
        <FailureBanner
          message={`${t('رُفع', 'Uploaded')} «${state.file.name}» ${t('ولم يُسجَّل بعد', 'but not recorded yet')}: ${state.message ?? ''} ${t('أعد المحاولة لتسجيله دون رفعه مرة أخرى.', 'Try again to record it without uploading it again.')}`}
          attempt={state.attempt}
          onRetry={() => link(state.file, state.fileId!, state.attempt + 1)}
          onClose={() => setState(null)}
          closeLabel={standardText[lang].close}
        />
      )}
    </div>
  );
}

/**
 * P3.2 / P1.3: an action that cannot be undone and needs a reason. The sheet says what will be lost, asks for the
 * reason, and its red button does it; a refusal stays in the sheet in the person's words.
 */
export function ReasonConfirm({ open, onClose, title, consequence, reasonLabel, actionLabel, onConfirm, minLength = 1 }: {
  open: boolean; onClose: () => void; title: string; consequence: string; reasonLabel: string; actionLabel: string;
  onConfirm: (reason: string) => Promise<unknown>; minLength?: number;
}) {
  const { lang, isAr, t } = useWords();
  const form = useStandardForm();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  useEffect(() => { if (open) { setReason(''); setFailure(null); setBusy(false); } }, [open]);
  const confirm = async () => {
    if (!form.check() || busy) return;
    setBusy(true);
    try {
      await onConfirm(reason.trim());
      setFailure(null);
      onClose();
    } catch (e) {
      setFailure((current) => ({ message: `${hrError(e, isAr)} ${t('لم يتغير شيء.', 'Nothing changed.')}`, attempt: (current?.attempt ?? 0) + 1 }));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Overlay
      open={open}
      onClose={() => { if (!busy) onClose(); }}
      title={title}
      closeBlocked={busy}
      closeDisabledReason={busy ? standardText[lang].running : undefined}
      // BW-3: the way out never reads like the action («إلغاء الإجازة» beside «إلغاء»).
      secondary={{ label: t('تراجع', 'Keep it'), onClick: () => { if (!busy) onClose(); }, initialFocus: true }}
    >
      <StandardForm form={form} className="hr-sheet" onSubmit={() => { void confirm(); }}>
        <p className="hr-sheet__consequence">{consequence}</p>
        {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onClose={() => setFailure(null)} />}
        <TextField label={reasonLabel} value={reason} onChange={setReason} maxLength={500} required
          validate={(v) => (v.trim().length < minLength ? t('اكتب السبب ليُحفظ مع الإجراء.', 'Write the reason; it is kept with the action.') : undefined)} />
        <Button tone="danger" fullWidth busy={busy} onClick={() => { void confirm(); }}>{actionLabel}</Button>
      </StandardForm>
    </Overlay>
  );
}

/** The change history of one thing; values of salary, bank and ID are never in it (the database leaves them out). */
export function HrHistory({ entity, id }: { entity: string; id: string | null }) {
  const { lang, isAr, t } = useWords();
  const { data, failure, reload } = useHrData((a) => a.history(entity, id), [entity, id]);
  if (failure && !data) return <FailureBanner message={failedLine(failure.message, lang)} attempt={failure.attempt} onRetry={reload} placement="in-place" />;
  if (!data) return <p className="hr-quiet" aria-busy="true">{t('جارٍ تحميل السجل…', 'Loading the history…')}</p>;
  if (data.length === 0) return <p className="hr-quiet">{t('لا تغييرات بعد.', 'No changes yet.')}</p>;
  return (
    <ul className="hr-history">
      {data.map((h, i) => {
        const d = (h.details ?? {}) as Row;
        const fields = Array.isArray(d.fields) ? (d.fields as string[]).map((f) => word(FIELD_NAMES, f, isAr)).join(isAr ? '، ' : ', ') : '';
        const by = h.by as Row | null;
        return (
          <li key={i} className="hr-history__item">
            <span className="hr-history__when"><Num>{hrMoment(h.at, lang)}</Num></span>
            {/* UI-HR-3: the action, then what changed after a colon, so the fields never read as part of the action. */}
            <span><strong>{word(HISTORY_ACTION, String(h.action), isAr)}</strong>{fields && <span className="hr-history__fields">: {fields}</span>}</span>
            {h.reason ? <Quoted>{String(h.reason)}</Quoted> : null}
            {by && <span className="hr-history__by">{personName(by, isAr)}</span>}
          </li>
        );
      })}
    </ul>
  );
}

export function personName(person: object | null | undefined, isAr: boolean): string {
  if (!person) return '—';
  const p = person as Row;
  return String((isAr ? p.name ?? p.name_ar ?? p.name_en : p.name_en ?? p.name ?? p.name_ar) ?? '—');
}

export function text(v: unknown): string {
  return v === null || v === undefined ? '' : String(v);
}

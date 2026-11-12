/**
 * The design-standard pieces the Bills and Payments sections share (docs/finance.md, design standard SPEC L1, L4,
 * L5). The other Finance sections still use ./parts; nothing here changes what is read, saved or allowed: the
 * database decides, these only draw it.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Paperclip } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { type StatusTone } from '@/components/ui/standard/Chips';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { FileAdder } from '@/components/ui/standard/FileAdder';
import { StandardForm, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { Num } from '@/components/ui/standard/Num';
import { Overlay } from '@/components/ui/standard/Overlay';
import { SearchPicker, type SearchOption } from '@/components/ui/standard/SearchPicker';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { formatDate, toDateValue } from '@/components/ui/standard/dates';
import { useStandardLanguage, type StandardLanguage } from '@/components/ui/standard/language';
import type { Amount, BillStatus, HandoffFile } from '@/lib/finance/api';
import { finError } from '@/lib/finance/labels';
import { GROUNDWORK_ERRORS } from '@/lib/parties/errors';
import { rateText, toHalalas } from '@/lib/finance/money';
import { useFinApi } from './parts';
import './standardFinance.css';

export function useLang() {
  const lang = useStandardLanguage();
  const isAr = lang === 'ar';
  return { lang, isAr, t: (ar: string, en: string) => (isAr ? ar : en) };
}

/** B6.2: «11,500.00 ريال» / "SAR 11,500.00": the database's amount, two decimals, Latin digits; «—» when it is none. */
export function sar(v: unknown, lang: StandardLanguage): string {
  const h = toHalalas(v);
  if (h === null) return '—';
  const text = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(h / 100);
  return lang === 'ar' ? `${text} ريال` : `SAR ${text}`;
}

/** The amount as a number for sorting (DataList's money column); 0 when it is none. */
export function amountNumber(v: unknown): number {
  const h = toHalalas(v);
  return h === null ? 0 : h / 100;
}

/** B6.3: «الاثنين 16 نوفمبر» for a stored day or a timestamp, the day in Riyadh. */
export function dayLine(v: unknown, lang: StandardLanguage, now = new Date()): string {
  if (!v) return '—';
  const text = String(v);
  try {
    const value = /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : toDateValue(new Date(text));
    return formatDate(value, now, lang);
  } catch {
    return '—';
  }
}

/** True when a load was refused for want of permission (the database's words), so the screen shows S4, not S3. */
export function isNoAccess(text: string): boolean {
  const words = GROUNDWORK_ERRORS.permission_required;
  return Boolean(text) && (text === words?.[0] || text === words?.[1]);
}

/** Today in Riyadh as YYYY-MM-DD. */
export function riyadhDay(now = new Date()): string {
  return toDateValue(now);
}

/**
 * Property management's approved cost for a repair whose bill was approved before it, when it differs from the bill
 * (R25-B-2), as ./parts repairCostLine words it, with the amount written the standard way (B6.2).
 */
export function costLine(bill: { repair_cost_now?: string | null; amount?: Pick<Amount, 'total'> | null } | null | undefined, lang: StandardLanguage): { below: boolean; text: string } | null {
  const now = toHalalas(bill?.repair_cost_now); const total = toHalalas(bill?.amount?.total);
  if (now === null || total === null || now === total) return null;
  const fig = sar(bill?.repair_cost_now, lang);
  return now < total
    ? { below: true, text: lang === 'ar' ? `تكلفة الصيانة المعتمدة الآن ${fig}، أقل من الفاتورة: اتفق مع المقاول على إشعار دائن، أو سدّد حتى التكلفة المعتمدة فقط.`
        : `The repair's approved cost is now ${fig}, below the bill: agree a credit note with the contractor, or pay only up to the approved cost.` }
    : { below: false, text: lang === 'ar' ? `تكلفة الصيانة المعتمدة الآن ${fig}، أعلى من الفاتورة: لا يُفوتَر الفرق في هذا الإصدار.`
        : `The repair's approved cost is now ${fig}, above the bill: the difference is not billed in this version.` };
}

/** B1.6 / P11.1: red for blocked, green for done or accepted, sand while it moves, quiet when it stopped. */
export const BILL_TONE: Record<BillStatus, StatusTone> = {
  on_hold: 'danger', registered: 'sand', ready: 'sand', approved: 'success', exported: 'sand', posted: 'sand', part_paid: 'sand', paid: 'success', cancelled: 'quiet',
};
export const PAYMENT_TONE: Record<string, StatusTone> = { requested: 'sand', approved: 'sand', rejected: 'danger', paid: 'success', cancelled: 'quiet' };

/** A white card with its title (h2) and, beside it, its own controls. */
export function FinCard({ title, id, actions, children, tone }: { title: ReactNode; id?: string; actions?: ReactNode; children: ReactNode; tone?: 'danger' }) {
  return <section className={`fin-std__card${tone === 'danger' ? ' fin-std__card--danger' : ''}`} aria-labelledby={id}>
    <div className="fin-std__card-head"><h2 id={id} className="fin-std__title">{title}</h2>{actions}</div>
    {children}
  </section>;
}

/** Facts as label and value pairs. */
export function Facts({ items }: { items: Array<[ReactNode, ReactNode] | false | null | undefined | ''> }) {
  return <dl className="fin-std__facts">{items.filter(Boolean).map((item, i) => {
    const [label, value] = item as [ReactNode, ReactNode];
    return <div key={i} className="fin-std__fact"><dt>{label}</dt><dd>{value}</dd></div>;
  })}</dl>;
}

/** An amount with its parts: before VAT, VAT with its rate, and the total. */
export function AmountParts({ amount }: { amount: Pick<Amount, 'before_vat' | 'vat' | 'total'> & { vat_rate?: string } | null | undefined }) {
  const { lang, t } = useLang();
  if (!amount) return <p className="fin-std__meta">—</p>;
  return <dl className="fin-std__amount">
    <div><dt>{t('قبل الضريبة', 'Before VAT')}</dt><dd><Num>{sar(amount.before_vat, lang)}</Num></dd></div>
    <div><dt>{t('الضريبة', 'VAT')}{amount.vat_rate !== undefined && <> (<Num>{rateText(amount.vat_rate)}</Num>)</>}</dt><dd><Num>{sar(amount.vat, lang)}</Num></dd></div>
    <div className="fin-std__amount-total"><dt>{t('الإجمالي', 'Total')}</dt><dd><Num>{sar(amount.total, lang)}</Num></dd></div>
  </dl>;
}

/** A refusal from the database, in the person's words, above what it is about (P5.3). */
export function Refused({ text, attempt, onClose, onRetry, reveal = false }: { text: string; attempt: number; onClose: () => void; onRetry?: () => Promise<void>; reveal?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  // C3: on a long form the save sits far below; a new failure is scrolled into view and focused so it is seen.
  useEffect(() => {
    if (!reveal || !text || !box.current) return;
    box.current.scrollIntoView?.({ block: 'center' });
    box.current.focus({ preventScroll: true });
  }, [reveal, text, attempt]);
  if (!text) return null;
  return <div ref={box} tabIndex={-1} className="fin-std__failure"><FailureBanner message={text} attempt={attempt} onClose={onClose} onRetry={onRetry} /></div>;
}

/** C2: a record or form opened inside the section puts focus on its page title. */
export function useFocusTitle(ready: boolean) {
  useEffect(() => {
    if (!ready || typeof document === 'undefined') return;
    const title = document.querySelector<HTMLElement>('.fin-std .standard-page-top h1');
    if (!title) return;
    title.tabIndex = -1;
    title.focus({ preventScroll: true });
  }, [ready]);
}

/** The value once it has stayed the same for `ms` (a server search waits for typing to pause). */
export function useSettled<T>(value: T, ms = 300): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

/** Runs one database action and keeps its refusal (with a count, so the same refusal is announced again). */
export function useAction() {
  const { isAr } = useLang();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ text: string; attempt: number }>({ text: '', attempt: 0 });
  const run = async (fn: () => Promise<unknown>, after?: () => unknown): Promise<boolean> => {
    setBusy(true);
    try {
      await fn();
      setFailure((f) => ({ text: '', attempt: f.attempt }));
      await after?.();
      return true;
    } catch (e) {
      setFailure((f) => ({ text: finError(e, isAr), attempt: f.attempt + 1 }));
      return false;
    } finally {
      setBusy(false);
    }
  };
  /** For ConfirmAction and pop-ups: throws the refusal in the person's words so the piece shows it. */
  const must = async (fn: () => Promise<unknown>) => {
    try { await fn(); } catch (e) { throw new UserFacingError(finError(e, isAr)); }
  };
  return { busy, failure, run, must, clear: () => setFailure((f) => ({ text: '', attempt: f.attempt })) };
}

const MAX_BUTTONS = 7;

/** P4: up to 7 choices as buttons with the current one filled, more as a search picker. */
export function Pick({ label, options, value, onChange, recentKey, searchPlaceholder, error, hint }: {
  label: string; options: SearchOption[]; value: string; onChange: (value: string) => void; recentKey: string; searchPlaceholder?: string; error?: string; hint?: ReactNode;
}) {
  return <div className="fin-std__pick">
    {options.length > MAX_BUTTONS
      ? <SearchPicker label={label} options={options} value={value} onChange={(v) => onChange(v)} recentKey={recentKey} searchPlaceholder={searchPlaceholder} />
      : <>
        <span className="fin-std__pick-label">{label}</span>
        <ChoiceButtons label={label} options={options.map((o) => ({ value: o.value, label: o.description ? `${o.label} · ${o.description}` : o.label }))} value={value} onChange={onChange} />
      </>}
    {hint && <p className="fin-std__meta">{hint}</p>}
    {error && <p className="standard-field__error" role="alert">{error}</p>}
  </div>;
}

/** P9.2: adds one file through the normal upload and shows its name once saved; «استبدال الملف» adds another. */
export function FileBox({ label, fileId, onChange, required, error }: { label: string; fileId: string | null; onChange: (id: string | null) => void; required?: boolean; error?: string }) {
  const api = useFinApi(); const { isAr, t } = useLang();
  const [name, setName] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const [replacing, setReplacing] = useState(false);
  useEffect(() => { if (!fileId) { setName(null); setReplacing(false); } }, [fileId]);
  const add = async (files: File[]) => {
    const f = files[0];
    if (!f) return;
    setBusy(true); setFailure('');
    try { const id = await api.upload(f); setName(f.name); setReplacing(false); onChange(id); } catch (e) { setFailure(finError(e, isAr)); } finally { setBusy(false); }
  };
  return <div className="fin-std__file">
    <span className="fin-std__pick-label">{label}{required && <span aria-hidden="true"> *</span>}</span>
    {fileId && !replacing
      ? <div className="fin-std__file-row">
          <span className="fin-std__file-name"><Paperclip aria-hidden="true" size={20} /><bdi>{name ?? t('ملف مرفق', 'File attached')}</bdi></span>
          <Button tone="quiet" onClick={() => setReplacing(true)}>{t('استبدال الملف', 'Replace file')}</Button>
        </div>
      : busy ? <p className="fin-std__meta" role="status">{t('جارٍ رفع الملف…', 'Uploading the file…')}</p>
        : <FileAdder multiple={false} accept="" label={label} hint={t('ملف واحد: صورة أو PDF', 'One file: a photo or a PDF')} onAdd={(files) => { void add(files); }} />}
    {failure && <p className="standard-field__error" role="alert">{failure}</p>}
    {error && !fileId && <p className="standard-field__error" role="alert">{error}</p>}
  </div>;
}

/** Files another workspace named in a handoff: open the ones the reader may open, ask the sender for the rest. */
export function HandoffFileButtons({ files }: { files: HandoffFile[] | undefined }) {
  const api = useFinApi(); const { t } = useLang();
  if (!files?.length) return null;
  return <ul className="fin-std__files">{files.map((f) => <li key={f.file_id}>
    {f.can_open
      ? <Button tone="quiet" icon={<Paperclip />} onClick={() => void api.openFile(f.file_id)}>{f.name ?? t('ملف', 'File')}</Button>
      : <span className="fin-std__meta"><bdi>{f.name ?? t('ملف', 'File')}</bdi> · {t('اطلب الإتاحة من المرسِل', 'ask the sender for access')}</span>}
  </li>)}</ul>;
}

/**
 * L5 / P3.6: a pop-up that asks for one line of text (a reason) before an action. Its one main button names the
 * action; `consequence` says what cannot be undone (P3.2). A refusal stays in the pop-up with what was typed.
 */
export function ReasonDialog({ open, title, label, actionLabel, consequence, onSubmit, onClose, minLength = 3 }: {
  open: boolean; title: string; label: string; actionLabel: string; consequence?: string; onSubmit: (reason: string) => Promise<unknown>; onClose: () => void; minLength?: number;
}) {
  const { isAr, t } = useLang();
  const form = useStandardForm();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ text: string; attempt: number }>({ text: '', attempt: 0 });
  useEffect(() => { if (open) { setReason(''); setFailure({ text: '', attempt: 0 }); } }, [open]);
  const submit = async () => {
    if (busy || !form.check()) return;
    setBusy(true);
    try { await onSubmit(reason.trim()); } catch (e) { setFailure((f) => ({ text: finError(e, isAr), attempt: f.attempt + 1 })); } finally { setBusy(false); }
  };
  return <Overlay open={open} onClose={onClose} title={title} closeBlocked={busy} primary={{ label: actionLabel, busy, onClick: submit }} secondary={{ label: t('إغلاق', 'Close'), onClick: onClose }}>
    <StandardForm form={form} className="fin-std__dialog" onSubmit={() => { void submit(); }}>
      {consequence && <p className="fin-std__body">{consequence}</p>}
      <Refused text={failure.text} attempt={failure.attempt} onClose={() => setFailure((f) => ({ ...f, text: '' }))} />
      <TextField label={label} value={reason} onChange={setReason} maxLength={500} required
        validate={(v) => (v.trim().length >= minLength ? undefined : t(`اكتب ${minLength} أحرف على الأقل.`, `Write at least ${minLength} characters.`))} />
    </StandardForm>
  </Overlay>;
}

/** A line of warning (amber is not in the standard: earth text on sand). */
export function NoteLine({ children, tone }: { children: ReactNode; tone?: 'danger' }) {
  return <p className={`fin-std__note${tone === 'danger' ? ' fin-std__note--danger' : ''}`}>{children}</p>;
}

/**
 * The design-standard pieces the Collections list and its payment pop-up share (SPEC L1, L5, B6, P4, P5). Nothing
 * here changes what is read, saved or allowed: the database decides and adds up every amount, these only draw it.
 */
import { useEffect, useRef, type ReactNode } from 'react';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { SearchPicker, type SearchOption } from '@/components/ui/standard/SearchPicker';
import { formatDate, formatFull } from '@/components/ui/standard/dates';
import { moneyShort } from '@/components/ui/standard/format';
import { useStandardLanguage, type StandardLanguage } from '@/components/ui/standard/language';
import { commerceError } from '@/lib/commerce/errors';
import './collections.css';

export function useLang() {
  const lang = useStandardLanguage();
  const isAr = lang === 'ar';
  return { lang, isAr, t: (ar: string, en: string) => (isAr ? ar : en) };
}

/** B6.2: «1,250,000 ريال» / "SAR 1,250,000", with the halalas only when there are some; «—» when it is none. */
export function riyal(v: unknown, lang: StandardLanguage): string {
  const n = Number(v);
  if (v === null || v === undefined || v === '' || !Number.isFinite(n)) return '—';
  const text = new Intl.NumberFormat('en-US', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 }).format(n);
  return lang === 'ar' ? `${text} ريال` : `SAR ${text}`;
}

/** B6.2 in tight places: «2.23 مليون» (SPEC's own short form) / "SAR 2.23m"; under a thousand the full amount. */
export function riyalShort(v: unknown, lang: StandardLanguage): string {
  const n = Number(v);
  if (v === null || v === undefined || v === '' || !Number.isFinite(n)) return '—';
  if (Math.abs(n) < 1000) return riyal(n, lang);
  const short = moneyShort(n, lang);
  return lang === 'ar' ? short : `SAR ${short}`;
}

/** B6.3 for a stored calendar day (YYYY-MM-DD): «الاثنين 16 نوفمبر», the year only when it is not this year. */
export function dayLine(v: unknown, lang: StandardLanguage, now = new Date()): string {
  const text = typeof v === 'string' ? v.slice(0, 10) : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return '—';
  try { return formatDate(text, now, lang); } catch { return '—'; }
}

/** B6.3 for a moment from the database (it carries its offset): «الاثنين 16 نوفمبر · 4:30 م» in Riyadh time. */
export function whenLine(v: string | null | undefined, lang: StandardLanguage, now = new Date()): string | null {
  if (!v) return null;
  const at = new Date(v);
  if (Number.isNaN(at.getTime())) return null;
  try { return formatFull(at, now, lang); } catch { return null; }
}

/** "N days late" in Arabic with its plural form, or in English (P11.2). */
export function lateText(n: number, isAr: boolean): string {
  if (!isAr) return `${n} day${n === 1 ? '' : 's'} late`;
  if (n === 1) return 'متأخرة يوماً واحداً';
  if (n === 2) return 'متأخرة يومين';
  if (n >= 3 && n <= 10) return `متأخرة ${n} أيام`;
  return `متأخرة ${n} يوماً`;
}

const NETWORK = /failed to fetch|load failed|networkerror|network request failed|fetch failed/i;

/**
 * A refusal in the person's words (wave 2 lesson 3): the database's coded refusal through commerceError; a code
 * with no words says the server refused and nothing was saved; only a real network failure says the connection
 * failed. Never the raw text.
 */
export function collectionError(e: unknown, isAr: boolean, kind: 'read' | 'write' = 'write'): string {
  const raw = e instanceof Error ? e.message : String(e ?? '');
  if (NETWORK.test(raw) || (e instanceof TypeError && /fetch/i.test(raw))) {
    return isAr ? (kind === 'read' ? 'تعذّر الاتصال بالخادم. تحقق من الاتصال ثم أعد المحاولة.' : 'لم يُحفظ: تعذّر الاتصال بالخادم. ما كتبته ما زال هنا.')
      : (kind === 'read' ? 'Could not reach the server. Check the connection and try again.' : 'Not saved: could not reach the server. What you typed is still here.');
  }
  const worded = commerceError(e, isAr);
  if (worded && worded !== raw) return worded;
  return isAr ? (kind === 'read' ? 'رفض الخادم قراءة هذه البيانات.' : 'رفض الخادم هذا التغيير ولم يُحفظ شيء.')
    : (kind === 'read' ? 'The server refused to read this.' : 'The server refused the change and nothing was saved.');
}

/** True when the database refused for want of permission, so the screen shows S4 and not S3. */
export function isNoAccess(e: unknown): boolean {
  const raw = e instanceof Error ? e.message : String(e ?? '');
  return /^permission_required\s*:/.test(raw);
}

/** L3.1: a number with what it means; red only for late. */
export function Counter({ label, value, note, late = false }: { label: string; value: ReactNode; note: ReactNode; late?: boolean }) {
  return <div className={`coll-std__counter${late ? ' coll-std__counter--late' : ''}`}>
    <span className="coll-std__counter-label">{label}</span>
    <strong className="coll-std__counter-value">{value}</strong>
    <span className="coll-std__counter-note">{note}</span>
  </div>;
}

/** A line of information: sand by default, red for failing, green for running (B1.6: no amber). */
export function NoteLine({ children, tone, role }: { children: ReactNode; tone?: 'danger' | 'success'; role?: 'status' | 'alert' }) {
  return <div role={role} className={`coll-std__note${tone ? ` coll-std__note--${tone}` : ''}`}>{children}</div>;
}

/** A refusal above what it is about (P5.3); a new one is scrolled into view and focused (C3). */
export function Refused({ text, attempt, onClose }: { text: string; attempt: number; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!text || !box.current) return;
    box.current.scrollIntoView?.({ block: 'nearest' });
    box.current.focus({ preventScroll: true });
  }, [text, attempt]);
  if (!text) return null;
  return <div ref={box} tabIndex={-1} className="coll-std__failure"><FailureBanner message={text} attempt={attempt} onClose={onClose} /></div>;
}

const MAX_BUTTONS = 7;

/** P4: up to 7 choices as buttons with the current one filled, more as a search picker with recent choices. */
export function Pick({ label, options, value, onChange, recentKey, searchPlaceholder }: {
  label: string; options: SearchOption[]; value: string; onChange: (value: string) => void; recentKey: string; searchPlaceholder?: string;
}) {
  return <div className="coll-std__pick">
    {options.length > MAX_BUTTONS
      ? <SearchPicker label={label} options={options} value={value} onChange={(v) => onChange(v)} recentKey={recentKey} searchPlaceholder={searchPlaceholder} />
      : <>
        <span className="coll-std__pick-label">{label}</span>
        <ChoiceButtons label={label} options={options.map((o) => ({ value: o.value, label: o.label }))} value={value} onChange={onChange} />
      </>}
  </div>;
}

// Shared pieces of the sales section: words for dates, owners and commission terms, the five screen states, and a card.
import { createContext, useCallback, useContext, useEffect, useId, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { ShieldX } from 'lucide-react';
import { EmptyState, FailedState, LoadingShapes, NoAccessState, type LoadingVariant } from '@/components/ui/standard/States';
import { HelpButton } from '@/components/ui/standard/HelpButton';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import type { StatusTone } from '@/components/ui/standard/Chips';
import { formatDate, formatFull, formatTime, lateWords, toDateValue, toTimeValue } from '@/components/ui/standard/dates';
import { money } from '@/components/ui/standard/format';
import { ChoiceButtons, type ChoiceButtonsProps } from '@/components/ui/standard/ChoiceButtons';
import { VISIT_STEP, daysFrom, type CommissionKind, type CommissionStatus, type CompanySize, type SalesOwner, type SalesStage, type SizeFrom, type VisitResult } from '../../../data/sales';
import { useHqText } from '../../../hqI18n';
import type { Language } from '../../../i18n';
import { Empty, card, refusalMessage, type LoadState } from '../ui';
import { salesWords, type SalesWords } from './salesText';

export function useSalesWords(): { language: Language; w: SalesWords } {
  const { language } = useHqText();
  return { language, w: salesWords(language) };
}

/** A company's size in words: «كبير (تقدير)» for an estimate, «لم يُقدَّر» for none. */
export function sizeWords(size: CompanySize | null, from: SizeFrom | null, w: SalesWords): string {
  if (!size) return w.noSize;
  return from === 'estimate' ? `${w.sizes[size]} ${w.sizeEstimated}` : w.sizes[size];
}

/** A visit result's chip tone: interest is good news, the rest quiet, another visit in between. */
export const resultTone = (result: VisitResult): StatusTone =>
  (result === 'interested' ? 'success' : result === 'revisit' ? 'sand' : 'quiet');

export const stageTone = (stage: SalesStage): StatusTone => (stage === 'won' ? 'success' : stage === 'lost' ? 'quiet' : 'sand');
export const statusTone = (status: CommissionStatus): StatusTone => (status === 'paid' ? 'success' : status === 'due' ? 'sand' : 'quiet');

/** An operator's name, or «بدون اسم» when HQ has none (never a piece of their email); null when nobody is set. */
export function ownerName(owners: readonly SalesOwner[], id: string | null, noName: string): string | null {
  if (!id) return null;
  const owner = owners.find((entry) => entry.id === id);
  return owner ? owner.name?.trim() || noName : noName;
}

/** A person to pick or name in a plan or a follow-up: their name, else their whole email, so two without names differ. */
export const personLabel = (person: Pick<SalesOwner, 'name' | 'email'> | undefined, noName: string): string =>
  person?.name?.trim() || person?.email?.trim() || noName;

/** «زيارات اليوم», «زيارات الغد» or a day's, and whose when it is someone else's. */
/** What is to be done, a visit step in the person's own language. */
export const stepWords = (step: string | null | undefined, w: SalesWords) => (step === VISIT_STEP ? w.visitStep : step ?? '');

export function planWords(day: string, today: string, w: SalesWords, language: Language, person?: string): string {
  const days = daysFrom(today, day);
  return w.planOf(days === 0 ? 'today' : days === 1 ? 'tomorrow' : formatDate(day, new Date(), language), person);
}

/** A link inside the section: coloured and bold at rest, a soft background on hover, never underlined (U3). */
export const linkClass = 'rounded px-0.5 font-bold text-brand-earth no-underline hover:bg-brand-sand/60 focus-visible:outline-2 focus-visible:outline-brand-copper';

/** Arabic counting: 1 and 2 have their own words, 3 to 10 the plural, 11 and more the singular. */
function arabicCount(n: number, one: string, two: string, few: string, many: string): string {
  if (n === 1) return one;
  if (n === 2) return two;
  return `${n} ${n >= 3 && n <= 10 ? few : many}`;
}

/** B6.8: relative words for today and yesterday, the full date and time («الاثنين 16 نوفمبر · 4:30 م») before that. */
export function whenWords(iso: string, language: Language, now = new Date(), short = false): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  const minutes = Math.floor((now.getTime() - date.getTime()) / 60_000);
  const today = toDateValue(now);
  const day = toDateValue(date);
  if (day === today && minutes >= 0) {
    if (minutes < 1) return language === 'ar' ? 'الآن' : 'Just now';
    if (minutes < 60) {
      return language === 'ar' ? `قبل ${arabicCount(minutes, 'دقيقة', 'دقيقتين', 'دقائق', 'دقيقة')}` : `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
    }
    const hours = Math.floor(minutes / 60);
    return language === 'ar' ? `قبل ${arabicCount(hours, 'ساعة', 'ساعتين', 'ساعات', 'ساعة')}` : `${hours} hour${hours === 1 ? '' : 's'} ago`;
  }
  if (daysFrom(day, today) === 1) {
    if (short) return language === 'ar' ? 'أمس' : 'Yesterday';
    const time = formatTime(toTimeValue(date), language);
    return language === 'ar' ? `أمس ${time}` : `Yesterday ${time}`;
  }
  return short ? formatDate(day, now, language) : formatFull(date, now, language);
}

/** Who did something: their name, «بدون اسم» for an operator HQ has no name for (''), null for nobody. */
export const personWords = (name: string | null, noName: string): string | null => (name === null ? null : name.trim() || noName);

/** A next step's day: today, tomorrow, or its date (B6.3, B6.4). */
export function dayWords(day: string, today: string, w: SalesWords, language: Language, now = new Date()): string {
  const days = daysFrom(today, day);
  if (days === 0) return w.today;
  if (days === 1) return w.tomorrow;
  return formatDate(day, now, language);
}

/** P11.2: how late a day is, in words («متأخرة 3 أيام»), or '' when it has not passed. */
export function lateBy(day: string, today: string, language: Language): string {
  const days = -daysFrom(today, day);
  return days > 0 ? lateWords(days * 86_400_000, language) : '';
}

/** A commission's terms: a percentage of the first-year subscription, or a fixed amount in riyals (B6.2, B6.6). */
export function Terms({ kind, percent, sar }: { kind: CommissionKind; percent: number | null; sar: number | null }) {
  const { language, w } = useSalesWords();
  if (kind === 'percent') {
    if (percent === null) return <>{w.notSet}</>;
    return <><bdi dir="ltr">{`${Number(percent).toLocaleString('en-US', { maximumFractionDigits: 2 })}%`}</bdi> {w.percentOfYear}</>;
  }
  return sar === null ? <>{w.notSet}</> : <bdi>{money(Number(sar), language)}</bdi>;
}

export function termsText(kind: CommissionKind, percent: number | null, sar: number | null, w: SalesWords, language: Language): string {
  if (kind === 'percent') return percent === null ? w.notSet : `${Number(percent).toLocaleString('en-US', { maximumFractionDigits: 2 })}% ${w.percentOfYear}`;
  return sar === null ? w.notSet : money(Number(sar), language);
}

/** A card of the record (B4.1: a border, no shadow): its h2, an optional ⓘ, and its own actions in its head (P13.S4.4). */
export function Card({ title, help, actions, children, id }: { title: string; help?: ReactNode; actions?: ReactNode; children: ReactNode; id?: string }) {
  return (
    <section className={`${card} p-4`} aria-labelledby={id}>
      <div className="mb-3 flex min-h-10 flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <h2 id={id} className="text-xl font-bold leading-8 text-brand-shade">{title}</h2>
          {help && <HelpButton topic={title}>{help}</HelpButton>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

/** P13.S4.3: label–value pairs in two columns. */
export function Pairs({ items }: { items: { label: string; value: ReactNode; wide?: boolean }[] }) {
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
      {items.map((item) => (
        <div key={item.label} className={`min-w-0 ${item.wide ? 'col-span-2' : ''}`}>
          <dt className="text-sm font-bold leading-6 text-brand-earth">{item.label}</dt>
          <dd className="break-words text-base leading-7 text-brand-shade">{item.value ?? '—'}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * The four states a sales screen draws before its content (S2 loading, S3 failed, S4 no access, a record that is gone);
 * S1 (empty) and S5 (saved) are the screen's own. Null when the data is ready.
 */
export function SalesState<T>({ state, onRetry, loading, failed, denied, deniedHint, missing, variant = 'list' }: {
  state: LoadState<T>; onRetry: () => void; loading: string; failed: string; denied: string;
  /** Who grants the missing key, when it is not the section's own. */
  deniedHint?: string;
  missing?: { message: string; action: { label: string; onClick: () => void } }; variant?: LoadingVariant;
}) {
  const { t } = useHqText();
  const { w } = useSalesWords();
  if (state.kind === 'loading') return <LoadingShapes variant={variant} label={loading} />;
  if (state.kind === 'error') return <FailedState message={failed} onRetry={onRetry} />;
  if (state.kind === 'denied') return <NoAccessState message={denied} grantedBy={deniedHint ?? w.grantedBy} />;
  if (state.kind === 'secondFactor') {
    return <Empty title={t('secondFactorTitle')} hint={t('secondFactorHint')} icon={<ShieldX aria-hidden="true" className="mx-auto text-brand-copper" size={24} strokeWidth={2} />} />;
  }
  if (state.kind === 'missing') return <EmptyState message={missing?.message ?? failed} action={missing?.action} />;
  return null;
}

/** A failed save outside a window: the standard banner with the database's refusal in words (S3 for a write). */
export function useSaveFailure() {
  const { language } = useHqText();
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  const report = useCallback((error: unknown) => {
    setFailure((current) => ({ message: refusalMessage(error, language), attempt: (current?.attempt ?? 0) + 1 }));
  }, [language]);
  const clear = useCallback(() => setFailure(null), []);
  const banner = failure ? <FailureBanner message={failure.message} attempt={failure.attempt} onClose={clear} /> : null;
  return { banner, report, clear };
}

/** ChoiceButtons names its group for screen readers only; in a form the question also shows above the buttons. */
/**
 * Choice buttons under their label. A required choice shows the asterisk (P7.1), its error sits under the buttons
 * (P7.4), and `id` lets a refused save bring the person to it.
 */
export function Choices({ required, error, id, ...props }: ChoiceButtonsProps & { required?: boolean; error?: string; id?: string }) {
  return (
    <div className="flex flex-col gap-2" id={id}>
      <span aria-hidden="true" className="standard-field__label">{props.label}{required && <span className="text-[#8E2F22]"> *</span>}</span>
      <ChoiceButtons {...props} label={required ? `${props.label} *` : props.label} />
      {error && <p className="m-0 text-sm font-bold text-[#8E2F22]" role="alert">{error}</p>}
    </div>
  );
}

/** The company page's cards being edited (by id): on a phone their Save and Cancel take the page's bottom bar. */
export const EditingCards = createContext<((id: string, on: boolean) => void) | null>(null);

/** The cards being edited on the page, for the page to step its own bottom bar aside while one is. */
export function useEditingCards() {
  const [editing, setEditing] = useState<ReadonlySet<string>>(new Set());
  const mark = useCallback((id: string, on: boolean) => setEditing((current) => {
    if (current.has(id) === on) return current;
    const next = new Set(current);
    if (on) next.add(id); else next.delete(id);
    return next;
  }), []);
  return { editing: editing.size > 0, mark };
}

/**
 * A card's Save and Cancel while it is edited (m3, P13.S9.2): beside the form on a computer; on a phone, the fixed
 * bottom bar in place of the page's own, which steps aside while a card is edited (EditingCards).
 */
export function EditActions({ children }: { children: ReactNode }) {
  const phone = useNarrowScreen();
  const { language } = useSalesWords();
  const mark = useContext(EditingCards);
  const id = useId();
  useEffect(() => {
    if (!mark) return undefined;
    mark(id, true);
    return () => mark(id, false);
  }, [mark, id]);
  if (!phone || !mark || typeof document === 'undefined') return <div className="flex flex-wrap gap-2">{children}</div>;
  return createPortal(
    <div className="standard-page-top__phone-bar" dir={language === 'ar' ? 'rtl' : 'ltr'}>
      <div className="standard-page-top__bottom-space" aria-hidden="true" />
      <div className="standard-frame__bottom">
        <div className="standard-frame__phone-action flex items-center gap-2">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

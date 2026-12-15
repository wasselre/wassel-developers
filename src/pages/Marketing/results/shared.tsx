/**
 * What every «النتائج» page shares (docs/marketing/results.md): the period, the basis and the model are kept in the
 * address, so Back and a shared link bring the same numbers; the marketing client comes from the frame's client picker
 * (?client=) and the project from the frame's project filter (?project=). A read is dropped when a newer one started.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { riyadhDay } from '@/lib/deals/deals';
import { coverageDay } from '@/lib/paidAds/coverage';
import { refusalCode } from '@/lib/marketingClients';
import { useMarketingClient } from '@/lib/marketingClients';
import { lastDays, type ResultsBasis, type ResultsCoverage, type ResultsModel } from '@/lib/marketingResults';
import type { MarketingFilter } from '../MarketingFilterRow';
import { useStudio } from '../StudioWorkspace';
import './results.css';

export type Lang = 'ar' | 'en';
export function useLang() {
  const lang: Lang = useStandardLanguage() === 'ar' ? 'ar' : 'en';
  const t = useCallback((ar: string, en: string) => (lang === 'ar' ? ar : en), [lang]);
  return { lang, ar: lang === 'ar', t };
}

const REFUSALS: Record<string, [string, string]> = {
  permission_required: ['هذه الصفحة تحتاج صلاحية لا يمنحها دورك. اطلبها من مدير مساحة التسويق.', 'This needs a permission your role does not give. Ask the Marketing workspace manager.'],
  mkt_client_denied: ['لست مسندًا إلى هذا العميل.', 'You are not assigned to this client.'],
  report_period: ['اختر فترة لا تزيد على سنة.', 'Choose a period of up to a year.'],
  report_scope: ['تقرير كل العملاء يخص الشركة نفسها، فاختر الشركة عميلًا له.', 'A report of every client belongs to the company itself; choose the company as its client.'],
  report_invalid: ['تحقّق من اسم التقرير وأقسامه.', 'Check the report’s name and sections.'],
  report_archived: ['أعد التقرير من الأرشيف قبل إصداره.', 'Bring the report back from the archive before issuing it.'],
  report_waiting_approval: ['لم يكتمل اعتماد العميل بعد.', 'The client’s approval is not complete yet.'],
  report_issue_frozen: ['هذا الإصدار لم يعد يقبل التعديل.', 'This issue can no longer be changed.'],
  report_not_found: ['لم يُعثر على التقرير، فربما حُذف أو نُقل.', 'The report was not found; it may have been moved.'],
  client_not_found: ['لم يُعثر على العميل.', 'The client was not found.'],
  project_not_found: ['لم يُعثر على المشروع.', 'The project was not found.'],
  source_campaign_late: ['تُحدَّد الحملة عند إضافة العميل فقط.', 'The campaign is named only when the client is added.'],
  mkt_approval_decision: ['اختر الاعتماد أو طلب تعديل.', 'Approve or ask for changes.'],
};
export function refusal(reason: unknown, lang: Lang, fallback: [string, string]): string {
  const words = REFUSALS[refusalCode(reason) ?? ''] ?? fallback;
  return lang === 'ar' ? words[0] : words[1];
}
export const isNoAccess = (reason: unknown) => refusalCode(reason) === 'permission_required';

export const PERIOD_DAYS = [30, 90, 180] as const;
const read = (search: string, key: string) => new URLSearchParams(search).get(key);

export interface ResultsControls {
  days: number;
  basis: ResultsBasis;
  model: ResultsModel;
  from: string;
  to: string;
  client: string | null;
  project: string | null;
  set: (key: 'days' | 'basis' | 'model', value: string | null) => void;
  /** Back to the start: the last 90 days, what happened in the period, the last campaign. */
  clear: () => void;
  /** The address of another view with the same choices. */
  link: (path: string) => string;
}

/**
 * The choices every view shares, read from and written to the address. A choice shows at once: the page keeps what was
 * chosen until the address (which the router updates a moment later, as a transition) says the same.
 */
type Choices = { days: string | null; basis: string | null; model: string | null };
const choicesOf = (search: string): Choices => ({ days: read(search, 'days'), basis: read(search, 'basis'), model: read(search, 'model') });
export function useResultsControls(): ResultsControls {
  const location = useLocation();
  const navigate = useNavigate();
  const s = useStudio();
  const { clientId } = useMarketingClient();
  const [chosen, setChosen] = useState<{ search: string; choices: Choices } | null>(null);
  const choices = chosen?.choices ?? choicesOf(location.search);
  useEffect(() => { setChosen(null); }, [location.search]);
  const asked = Number(choices.days);
  const days = (PERIOD_DAYS as readonly number[]).includes(asked) ? asked : 90;
  const basis: ResultsBasis = choices.basis === 'cohort' ? 'cohort' : 'period';
  const model: ResultsModel = choices.model === 'first' ? 'first' : 'last';
  const today = riyadhDay(new Date());
  const { from, to } = useMemo(() => lastDays(days, today), [days, today]);
  const write = useCallback((next: Choices) => {
    const params = new URLSearchParams(location.search);
    (Object.keys(next) as (keyof Choices)[]).forEach((k) => { const v = next[k]; if (v === null) params.delete(k); else params.set(k, v); });
    const q = params.toString();
    setChosen({ search: location.search, choices: next });
    navigate({ pathname: location.pathname, search: q ? `?${q}` : '' }, { replace: true });
  }, [location.pathname, location.search, navigate]);
  const set = useCallback((key: 'days' | 'basis' | 'model', value: string | null) => write({ ...choices, [key]: value }), [choices, write]);
  const clear = useCallback(() => write({ days: null, basis: null, model: null }), [write]);
  const link = useCallback((path: string) => {
    const params = new URLSearchParams(location.search);
    const q = params.toString();
    return q ? `${path}${path.includes('?') ? '&' : '?'}${q}` : path;
  }, [location.search]);
  return { days, basis, model, from, to, client: clientId, project: s.project || null, set, clear, link };
}

/** The basis and the model, where the view uses them, as compact filters in one row; the period is PeriodChoice. */
export function controlFilters(c: ResultsControls, lang: Lang, parts: { basis?: boolean; model?: boolean } = {}): MarketingFilter[] {
  const ar = lang === 'ar';
  const out: MarketingFilter[] = [];
  if (parts.basis) out.push({
    key: 'basis', label: ar ? 'طريقة العد' : 'Counting', value: c.basis,
    options: [
      { value: 'period', label: ar ? 'ما حدث في الفترة' : 'What happened in the period', description: ar ? 'كل خطوة تُعدّ في يومها' : 'Each step counts on its own day' },
      { value: 'cohort', label: ar ? 'عملاء الفترة حتى اليوم' : 'The period’s clients to date', description: ar ? 'من وصل في الفترة وكل ما فعله بعدها، فيُحسب البيع لحملته الأولى ولو بعد أشهر' : 'Who arrived in the period and everything they did since, so a sale counts for its campaign months later' },
    ],
    onChange: (v) => c.set('basis', v === 'period' ? null : v),
  });
  if (parts.model) out.push({
    key: 'model', label: ar ? 'الحملة المنسوب إليها' : 'Credited to', value: c.model,
    options: [
      { value: 'last', label: ar ? 'آخر حملة قبل الخطوة' : 'The last campaign before the step' },
      { value: 'first', label: ar ? 'أول حملة جاء منها العميل' : 'The campaign the client first came from' },
    ],
    onChange: (v) => c.set('model', v === 'last' ? null : v),
  });
  return out;
}

/** The period as the standard choice buttons, «آخر 90 يومًا» at first (fix-mkt-chips, P1.2). */
export function PeriodChoice({ c, lang }: { c: ResultsControls; lang: Lang }) {
  const ar = lang === 'ar';
  return <ChoiceButtons label={ar ? 'الفترة' : 'Period'} value={String(c.days)} onChange={(v) => c.set('days', v === '90' ? null : v)}
    options={PERIOD_DAYS.map((d) => ({ value: String(d), label: ar ? `آخر ${d} يومًا` : `Last ${d} days` }))} />;
}

export type Load<T> = { state: 'loading' } | { state: 'failed'; error: unknown } | { state: 'ready'; value: T };

/** Reads `fn` whenever `key` changes; a read started earlier never overwrites a newer one. */
export function useLoad<T>(key: string, fn: () => Promise<T>, enabled = true): Load<T> & { reload: () => void } {
  const [state, setState] = useState<{ key: string; load: Load<T> }>({ key: '', load: { state: 'loading' } });
  const [tick, setTick] = useState(0);
  const latest = useRef(0);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  useEffect(() => {
    if (!enabled) return;
    const id = ++latest.current;
    setState({ key, load: { state: 'loading' } });
    fnRef.current().then(
      (value) => { if (id === latest.current) setState({ key, load: { state: 'ready', value } }); },
      (error) => { if (id === latest.current) { console.error('[marketing results]', error); setState({ key, load: { state: 'failed', error } }); } },
    );
  }, [key, tick, enabled]);
  const load = state.key === key ? state.load : { state: 'loading' as const };
  return { ...load, reload: () => setTick((n) => n + 1) };
}

/** Where Meta's numbers stop: a warning that applies now, so it stays on the page (P13.S7.4). */
export function CoverageNote({ coverage, lang }: { coverage: ResultsCoverage; lang: Lang }) {
  const ar = lang === 'ar';
  if (coverage.state === 'covered') return null;
  return <p className="mr-note" role="note">{coverage.state === 'never_imported'
    ? (ar ? 'لم تُستورد أرقام ميتا بعد: إنفاق إعلاناتها غير معروف، أما العملاء والزيارات والحجوزات والمبيعات فتُعدّ كاملة.'
      : 'Meta’s numbers have not been imported yet: its ad spend is unknown, while clients, visits, reservations and sales are counted in full.')
    : (ar ? `أرقام ميتا مستوردة من ${coverageDay(coverage.covered_from, true)} إلى ${coverageDay(coverage.covered_to, true)} فقط، فإنفاق ما خرج عنها جزئي.`
      : `Meta’s numbers are imported only from ${coverageDay(coverage.covered_from, false)} to ${coverageDay(coverage.covered_to, false)}, so spend outside it is partial.`)}</p>;
}

export function Section({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  const id = useId();
  return (
    <section className="mr-section" aria-labelledby={id}>
      <div className="mr-section__head"><h2 id={id}>{title}</h2>{aside}</div>
      {children}
    </section>
  );
}

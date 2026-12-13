import { riyalUnit, withRiyal } from '@/components/ui/standard/format';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ArrowRight, ChevronDown, ReceiptText } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAppStore } from '@/stores/appStore';
import { Button } from '@/components/ui/standard/Button';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { KeyFigures, type KeyFigureItem } from '@/components/ui/standard/KeyFigure';
import GoogleTransparency from './GoogleTransparency';
import MetaAccountOverview from './MetaAccountOverview';
import ClientOwnedSpend from './ClientOwnedSpend';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { MarketingPageHead } from '../MarketingPageHead';
import { platformLabel } from '../connections/model';
import { adFeeBase, feePctText, readCurrentAdsFeePct, spendFeeDisplay } from './fee';
import './spend.css';

export interface SpendStatementRow {
  campaign_ref: string;
  platform: string;
  external_campaign_id: string | null;
  platform_spend: number | string;
  fee: number | string;
  total: number | string;
  impressions: number | string;
  clicks: number | string;
}

const DAY = 86_400_000;
const accountDay = (time = Date.now()) => new Date(time + 3 * 3_600_000).toISOString().slice(0, 10);
export const QUICK_DAYS = [7, 30, 90] as const;
export const daysRange = (days: number, now = Date.now()) => ({ from: accountDay(now - (days - 1) * DAY), to: accountDay(now) });
const initialRange = () => daysRange(30);
export const validRange = (range: { from: string; to: string }) => Boolean(range.from && range.to && range.from <= range.to);

export function spendMoney(value: number | string, ar: boolean): string {
  const amount = Number(value);
  const formatted = new Intl.NumberFormat(ar ? 'ar-SA-u-nu-latn' : 'en-SA', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number.isFinite(amount) ? amount : 0);
  return withRiyal(formatted, ar ? 'ar' : 'en');
}

/** Money in a sentence: only the figure is isolated, so the unit follows the reading direction. */
export function Money({ value, ar }: { value: number | string; ar: boolean }) {
  const amount = Number(value);
  const figure = new Intl.NumberFormat(ar ? 'ar-SA-u-nu-latn' : 'en-SA', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number.isFinite(amount) ? amount : 0);
  return <span><bdi>{figure}</bdi>{'\u00a0'}{riyalUnit(ar ? 'ar' : 'en')}</span>;
}

function spendNumber(value: number | string, ar: boolean): string {
  return new Intl.NumberFormat(ar ? 'ar-SA-u-nu-latn' : 'en-SA', { maximumFractionDigits: 0 }).format(Number(value));
}

/** Both days in full; each stays whole on its line. */
function RangeDays({ from, to, ar }: { from: string; to: string; ar: boolean }) {
  const format = (day: string) => new Intl.DateTimeFormat(ar ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB', {
    weekday: 'long', day: 'numeric', month: 'long', ...(day.slice(0, 4) === accountDay().slice(0, 4) ? {} : { year: 'numeric' }), timeZone: 'UTC',
  }).format(new Date(`${day}T12:00:00Z`));
  return <><bdi className="spend-day">{format(from)}</bdi> – <bdi className="spend-day">{format(to)}</bdi></>;
}

/** The chosen days in short, for the folded filter: «14 November to 13 December». */
function ChosenDays({ from, to, ar }: { from: string; to: string; ar: boolean }) {
  const format = (day: string) => new Intl.DateTimeFormat(ar ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB', {
    day: 'numeric', month: 'long', ...(day.slice(0, 4) === accountDay().slice(0, 4) ? {} : { year: 'numeric' }), timeZone: 'UTC',
  }).format(new Date(`${day}T12:00:00Z`));
  return <><bdi className="spend-day">{format(from)}</bdi> {ar ? 'إلى' : 'to'} <bdi className="spend-day">{format(to)}</bdi></>;
}

export async function readSpendStatement(from: string, to: string): Promise<SpendStatementRow[]> {
  if (!supabase) throw new Error('backend_unavailable');
  const { data, error } = await supabase.rpc('app_ad_spend_statement', { p_from: from, p_to: to });
  if (error) throw error;
  return (data ?? []) as SpendStatementRow[];
}

function LoadingRows({ label }: { label: string }) {
  return <div className="spend-loading" role="status" aria-label={label}>
    {[0, 1, 2].map(row => <div key={row} />)}
  </div>;
}

export default function SpendPage({ readFee = readCurrentAdsFeePct }: { readFee?: () => Promise<number | null> } = {}) {
  const ar = useAppStore(state => state.language === 'ar');
  const text = (arabic: string, english: string) => ar ? arabic : english;
  const [range, setRange] = useState(initialRange);
  // The range whose numbers are on screen; the label never describes a range that was not loaded.
  const [loaded, setLoaded] = useState<{ from: string; to: string } | null>(null);
  const [rows, setRows] = useState<SpendStatementRow[] | null>(null);
  const [error, setError] = useState('');
  const [showLoading, setShowLoading] = useState(false);
  // Open at first on a computer and a tablet, folded on a phone, where the room matters most (Saad, 13 Dec).
  const narrow = useNarrowScreen();
  const [filterOpen, setFilterOpen] = useState(!narrow);
  // The fee setting now (0 while the fee switch is off). Read beside the statement, never blocking it; an
  // unread fee (null: refused, failed or timed out) is read again with the next load or "Try again".
  const [currentFee, setCurrentFee] = useState<number | null | undefined>(undefined);
  const feeValue = useRef<number | null | undefined>(undefined);
  const feeReading = useRef(false);
  const generation = useRef(0);
  const loadingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async (from: string, to: string) => {
    const ticket = ++generation.current;
    setError('');
    setShowLoading(false);
    if (loadingTimer.current) clearTimeout(loadingTimer.current);
    loadingTimer.current = setTimeout(() => setShowLoading(true), 300);
    if (!feeReading.current && (feeValue.current === undefined || feeValue.current === null)) {
      feeReading.current = true;
      void readFee().catch(() => null).then(value => { feeValue.current = value; setCurrentFee(value); })
        .finally(() => { feeReading.current = false; });
    }
    try {
      const result = await readSpendStatement(from, to);
      if (generation.current === ticket) {
        setRows(result);
        setLoaded({ from, to });
      }
    } catch (cause) {
      if (generation.current === ticket) {
        const permission = typeof cause === 'object' && cause !== null && 'code' in cause && cause.code === '42501';
        setError(permission
          ? text('لا تملك صلاحية عرض الإنفاق. اطلبها من مسؤول مساحة التسويق.', 'You cannot view ad spend. Ask a Marketing workspace administrator for access.')
          : text('تعذر تحميل كشف الإنفاق. لم تتغير بياناتك؛ أعد المحاولة.', 'The spend statement could not be loaded. Your data is unchanged; try again.'));
      }
    } finally {
      if (loadingTimer.current) clearTimeout(loadingTimer.current);
      if (generation.current === ticket) setShowLoading(false);
    }
  }, [ar, readFee]);

  useEffect(() => {
    void load(range.from, range.to);
    return () => {
      generation.current += 1;
      if (loadingTimer.current) clearTimeout(loadingTimer.current);
    };
  }, []);

  // A chip or a date pick loads at once; an impossible range waits with its message.
  const choose = (next: { from: string; to: string }) => {
    setRange(next);
    if (validRange(next)) void load(next.from, next.to);
  };
  const total = (key: 'platform_spend' | 'fee' | 'total' | 'impressions' | 'clicks') => (rows ?? []).reduce((sum, row) => sum + Number(row[key]), 0);
  const invalidRange = !validRange(range);
  // No fee for now (owner, 16 Nov): the fee appears only while one is on, or where a row was charged one.
  const fee = spendFeeDisplay(currentFee, rows ?? []);
  // The percentage is isolated so it reads «30%» inside the Arabic label.
  const feeLabel: ReactNode = fee.pct === null ? adFeeBase(ar) : <>{adFeeBase(ar)} (<bdi>{feePctText(fee.pct)}%</bdi>)</>;
  // With no fee, platform spend is the total: one money figure, never the same amount twice.
  const spendLabel = fee.show ? text('إنفاق المنصة', 'Platform spend') : text('إجمالي الإنفاق', 'Total spend');
  const columns: Array<[string, ReactNode]> = [
    ['campaign', text('الحملة', 'Campaign')], ['platform_spend', spendLabel],
    ...(fee.show ? [['fee', feeLabel], ['total', text('الإجمالي', 'Total')]] as Array<[string, ReactNode]> : []),
    ['clicks', text('النقرات', 'Clicks')], ['impressions', text('مرات الظهور', 'Impressions')],
  ];
  // Summed from the rows on screen. Four boxes at most: with a fee on, impressions sit under the clicks (P13.S3.1).
  const impressions = <><bdi>{spendNumber(total('impressions'), ar)}</bdi> {text('ظهور', 'impressions')}</>;
  const figures: KeyFigureItem[] = fee.show ? [
    { key: 'platform_spend', label: spendLabel, value: <Money value={total('platform_spend')} ar={ar} /> },
    { key: 'fee', label: adFeeBase(ar), value: <Money value={total('fee')} ar={ar} />, hint: fee.pct === null ? undefined : <bdi>{feePctText(fee.pct)}%</bdi> },
    { key: 'total', label: text('الإجمالي', 'Total'), value: <Money value={total('total')} ar={ar} /> },
    { key: 'clicks', label: text('النقرات', 'Clicks'), value: spendNumber(total('clicks'), ar), hint: impressions },
  ] : [
    { key: 'platform_spend', label: spendLabel, value: <Money value={total('platform_spend')} ar={ar} /> },
    { key: 'clicks', label: text('النقرات', 'Clicks'), value: spendNumber(total('clicks'), ar) },
    { key: 'impressions', label: text('مرات الظهور', 'Impressions'), value: spendNumber(total('impressions'), ar) },
  ];
  const title = fee.show ? text('إنفاق الإعلانات ورسوم وصل', 'Ad spend and Wassel fees') : text('إنفاق الإعلانات', 'Ad spend');
  const ready = rows && !showLoading && !error ? rows : null;
  const quickOn = QUICK_DAYS.find(days => { const quick = daysRange(days); return range.from === quick.from && range.to === quick.to; });
  const loadedIsChosen = loaded?.from === range.from && loaded.to === range.to;
  const quickName = (days: number) => text(`آخر ${days} يوماً`, `Last ${days} days`);
  const Back = ar ? ArrowRight : ArrowLeft;
  const backName = text('العودة إلى الحملات', 'Back to campaigns');

  return <div className="mw-page spend-page" dir={ar ? 'rtl' : 'ltr'}>
    <MarketingPageHead title={title} back={<Link className="standard-button standard-button--secondary standard-icon-button" to="/m/campaigns" aria-label={backName} title={backName}><Back size={20} aria-hidden="true" /></Link>}
      help={<p>{fee.show
        ? text('إنفاق المنصة منفصل دائماً عن رسوم الخدمة. لا تُضاف ضريبة هنا؛ تُحصّل عند شحن المحفظة.', 'Platform spend is always separate from the service fee. No tax is added here; it is collected when the wallet is topped up.')
            : text('ما صرفته المنصات على حملاتك. لا تُضاف ضريبة هنا؛ تُحصّل عند شحن المحفظة.', 'What the platforms spent on your campaigns. No tax is added here; it is collected when the wallet is topped up.')}</p>} />

    {/* Folded, the title row still says which days are chosen. The browser's own fold, as on Marketing's home: the keyboard and
        a screen reader's «expanded» come with it. Days that can't be used keep it open, so their message is never hidden. */}
    <section className="spend-card" aria-labelledby="spend-filter">
      <details className="spend-filter" open={filterOpen || invalidRange} onToggle={event => setFilterOpen(event.currentTarget.open)}>
        <summary onClick={event => { if (invalidRange) event.preventDefault(); }}>
          <h2 id="spend-filter">{text('تصفية', 'Filter')}</h2>
          {!filterOpen && !invalidRange && <span className="spend-filter__chosen">
            {quickOn && <><bdi>{quickName(quickOn)}</bdi> · </>}<ChosenDays from={range.from} to={range.to} ar={ar} />
          </span>}
          <ChevronDown size={20} aria-hidden="true" />
        </summary>
        <div className="spend-range">
          <ChoiceButtons label={text('فترات سريعة', 'Quick date ranges')} value={quickOn ? String(quickOn) : ''} onChange={days => choose(daysRange(Number(days)))}
            options={QUICK_DAYS.map(days => ({ value: String(days), label: quickName(days), disabled: showLoading && quickOn === days }))} />
          <div className="spend-range__dates">
            <div className="spend-range__date"><DatePicker label={text('من', 'From')} value={range.from} onChange={from => choose({ ...range, from })} allowPast past /></div>
            <div className="spend-range__date"><DatePicker label={text('إلى', 'To')} value={range.to} onChange={to => choose({ ...range, to })} allowPast past /></div>
          </div>
          {/* Seen only while the numbers stand for other days than the boxes say (loading, a failed load, an impossible range); always read aloud. */}
          {loaded && <p className={loadedIsChosen ? 'standard-visually-hidden' : 'spend-range__shown'} aria-live="polite">{text('الأرقام المعروضة:', 'Showing:')} <RangeDays from={loaded.from} to={loaded.to} ar={ar} /></p>}
          {invalidRange && <p className="spend-range__wrong" role="alert">{text('اختر تاريخ بداية لا يتجاوز تاريخ النهاية.', 'Choose a start date that does not follow the end date.')}</p>}
        </div>
      </details>
    </section>

    {ready && <KeyFigures className={`spend-figures spend-figures--${fee.show ? 'four' : 'three'}`} label={text('أرقام الفترة', 'Figures for the range')} items={figures} />}

    {/* The statements and, when the company pays Meta itself, that account beside them (on a phone, after the first). The account's card keeps its place
        in the tree while the statement loads, so Meta's window and its notices are never lost. */}
    <div className="spend-columns">
      <div className="spend-main">
        {error && <section className="spend-failed" role="alert">
          <p>{error}</p><Button tone="secondary" disabled={invalidRange} onClick={() => void load(range.from, range.to)}>{text('إعادة المحاولة', 'Try again')}</Button>
        </section>}
        {showLoading && <LoadingRows label={text('جارٍ تحميل الإنفاق', 'Loading ad spend')} />}
        {ready && (!ready.length ? <section className="spend-card spend-empty">
          <ReceiptText size={24} aria-hidden="true" />
          <div>
            <h2>{text('لا يوجد إنفاق مسجل في هذه الفترة', 'No recorded spend in this period')}</h2>
            <p>{fee.show
              ? text('تظهر هنا أرقام المنصة ورسوم وصل بعد استيراد الإنفاق وتسويته.', 'Platform numbers and Wassel fees appear here after spend is imported and settled.')
              : text('تظهر هنا أرقام المنصة بعد استيراد الإنفاق وتسويته.', 'Platform numbers appear here after spend is imported and settled.')}</p>
          </div>
          <Link className="standard-button standard-button--secondary" to="/m/campaigns">{text('فتح الحملات', 'Open campaigns')}</Link>
        </section> : <section className={`spend-statement${fee.show ? ' spend-statement--fee' : ''}`} aria-label={text('الإنفاق حسب الحملة', 'Spend by campaign')}>
          <div className="spend-table">
            <table>
              <thead><tr>{columns.map(([key, label]) => <th key={key} scope="col">{label}</th>)}</tr></thead>
              <tbody>{ready.map(row => <tr key={`${row.platform}:${row.campaign_ref}`}>
                <th scope="row"><bdi>{row.campaign_ref}</bdi><span>{platformLabel(row.platform, ar)}</span></th>
                <td><Money value={row.platform_spend} ar={ar} /></td>
                {fee.show && <td><Money value={row.fee} ar={ar} /></td>}
                {fee.show && <td className="spend-strong"><Money value={row.total} ar={ar} /></td>}
                <td><bdi>{spendNumber(row.clicks, ar)}</bdi></td>
                <td><bdi>{spendNumber(row.impressions, ar)}</bdi></td>
              </tr>)}</tbody>
            </table>
          </div>
          <div className="spend-cards">{ready.map(row => <article key={`${row.platform}:${row.campaign_ref}`} className="spend-card">
            <h2><bdi>{row.campaign_ref}</bdi> <span>{platformLabel(row.platform, ar)}</span></h2>
            <dl className="spend-facts">
              <div><dt>{spendLabel}</dt><dd><Money value={row.platform_spend} ar={ar} /></dd></div>
              {fee.show && <div><dt>{feeLabel}</dt><dd><Money value={row.fee} ar={ar} /></dd></div>}
              {fee.show && <div><dt>{text('الإجمالي', 'Total')}</dt><dd><Money value={row.total} ar={ar} /></dd></div>}
              <div><dt>{text('النقرات', 'Clicks')}</dt><dd><bdi>{spendNumber(row.clicks, ar)}</bdi></dd></div>
              <div><dt>{text('مرات الظهور', 'Impressions')}</dt><dd><bdi>{spendNumber(row.impressions, ar)}</bdi></dd></div>
            </dl>
          </article>)}</div>
        </section>)}
      </div>
      <div className="spend-side"><MetaAccountOverview /></div>
      <ClientOwnedSpend range={loaded} ar={ar} />
      <GoogleTransparency />
    </div>
  </div>;
}

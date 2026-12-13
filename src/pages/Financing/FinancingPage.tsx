/** Financing calculator: the original flat-rate math and bank table, on the shared design standard. */
import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Check, Copy } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useCompanyProfile } from '@/lib/companyProfile/client';
import { companyDisplayName } from '@/lib/companyProfile/format';
import {
  DEFAULT_BANKS, DEFAULT_TERM_YEARS, FIRST_HOME_MIN_DOWN_PCT, MAX_DOWN_PCT, MAX_TERM_YEARS,
  MIN_TERM_YEARS, STANDARD_MIN_DOWN_PCT, rateFor, type FinancingBank,
} from '@/lib/financing/banks';
import { calcFinancing, clamp } from '@/lib/financing/calc';
import { FinancingBanksContext } from './financingDesign';
import { Button } from '@/components/ui/standard/Button';
import { ChoiceCards, TextField } from '@/components/ui/standard/Field';
import { DecimalMoneyField } from '@/components/ui/standard/DecimalMoneyField';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { PageTop } from '@/components/ui/standard/PageTop';
import { RangeField } from '@/components/ui/standard/RangeField';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { withRiyal, latinDigits } from '@/components/ui/standard/format';
import './financing.css';

const DEFAULT_PRICE = 750_000;
const PRICE_MIN = 100_000;
/** Hard ceiling. Without it the 1.3× slider max compounds on every typed
 *  price and the calculator happily quotes a 723-billion-riyal apartment. */
const PRICE_MAX = 20_000_000;
/** Bayut caps its price slider at 1.3× the listing price; same idea here. */
const PRICE_SLIDER_MULTIPLIER = 1.3;

function fmt(n: number, _isAr: boolean): string {
  // B6.1: Latin digits in either language. Original rounding remains unchanged.
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(Math.round(n));
}

function SliderRow({ label, suffix, badge, value, min, max, inputMax, step, onValue, isAr, money = false }: {
  label: string; suffix: string; badge?: string; value: number; min: number; max: number;
  inputMax?: number; step: number; onValue: (value: number) => void; isAr: boolean; money?: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  useEffect(() => { setDraft(null); }, [value]);
  const commit = () => {
    if (draft === null) return;
    // Preserve the existing free-type parser, blur commit and original clamps.
    const latin = draft
      .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
      .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
    const n = Number(latin.replace(/[^\d.]/g, ''));
    onValue(clamp(n, min, inputMax ?? max));
    setDraft(null);
  };
  const shared = { label, value: draft ?? String(value), onChange: (raw: string) => setDraft(raw), onBlur: commit,
    onKeyDown: (event: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => { if (event.key === 'Enter') event.currentTarget.blur(); } };
  const text = (n: number) => money ? withRiyal(fmt(n, isAr), isAr ? 'ar' : 'en') : `${fmt(n, isAr)} ${suffix}`;
  return <div className="financing-input">
    {badge && <p className="financing-input__badge"><bdi>{badge}</bdi></p>}
    {money
      ? <DecimalMoneyField {...shared} policy={{ normalize: (raw) => latinDigits(raw).replace(/,/g, ''), validate: () => undefined }} />
      : <TextField {...shared} inputMode="numeric" dir="ltr" suffix={suffix} />}
    <RangeField label={`${isAr ? 'تعديل' : 'Adjust'} ${label}`} min={min} max={max} step={step}
      value={clamp(value, min, max)} valueText={text(value)} minText={text(min)} maxText={text(max)} onChange={onValue} />
  </div>;
}

function FinancingDonut({ interestShare, totalPayable, isAr }: { interestShare: number; totalPayable: number; isAr: boolean }) {
  const R = 54, C = 2 * Math.PI * R, interestLen = C * clamp(interestShare, 0, 1);
  return <div className="financing-donut">
    <svg viewBox="0 0 128 128" aria-hidden="true"><circle cx="64" cy="64" r={R} fill="none" className="financing-donut__loan" strokeWidth="12" />
      <circle cx="64" cy="64" r={R} fill="none" className="financing-donut__interest" strokeWidth="12" strokeDasharray={`${interestLen} ${C - interestLen}`} /></svg>
    <div className="financing-donut__total"><span>{isAr ? 'إجمالي المبلغ المستحق' : 'Total amount due'}</span>
      <strong data-financing-output="total"><bdi>{withRiyal(fmt(totalPayable, isAr), isAr ? 'ar' : 'en')}</bdi></strong></div>
  </div>;
}

export default function FinancingPage() {
  const isAr = useAppStore((s) => s.language) === 'ar';
  const companyName = companyDisplayName(useCompanyProfile(), isAr ? 'ar' : 'en');
  const t = (ar: string, en: string) => isAr ? ar : en;
  const phone = useNarrowScreen(), readBanks = useContext(FinancingBanksContext);
  const [copyState, setCopyState] = useState<'idle' | 'copying' | 'copied' | 'failed'>('idle');
  const copyLock = useRef(false), mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    if (copyState !== 'copied') return;
    const timer = setTimeout(() => setCopyState('idle'), 2000);
    return () => clearTimeout(timer);
  }, [copyState]);
  const [params] = useSearchParams();

  const [banks, setBanks] = useState<FinancingBank[]>(DEFAULT_BANKS);
  const [bankSlug, setBankSlug] = useState<string>(DEFAULT_BANKS[0]?.slug ?? '');
  const [nationality, setNationality] = useState<'saudi' | 'non_saudi'>('saudi');
  const [firstHome, setFirstHome] = useState(true);

  const priceParam = Number(params.get('price'));
  const initialPrice = Number.isFinite(priceParam) && priceParam >= PRICE_MIN
    ? clamp(priceParam, PRICE_MIN, PRICE_MAX)
    : DEFAULT_PRICE;
  const [price, setPrice] = useState(initialPrice);
  const [term, setTerm] = useState(DEFAULT_TERM_YEARS);

  const minDownPct = nationality === 'saudi' && firstHome ? FIRST_HOME_MIN_DOWN_PCT : STANDARD_MIN_DOWN_PCT;
  const minDown = (price * minDownPct) / 100;
  const maxDown = (price * MAX_DOWN_PCT) / 100;
  const [downPayment, setDownPayment] = useState(minDown);

  // Bayut resets the down payment to the minimum whenever the floor moves
  // (price edit or eligibility change); duplicated here.
  useEffect(() => { setDownPayment(minDown); }, [minDown]);

  useEffect(() => {
    let alive = true;
    void readBanks().then((b) => {
      if (!alive || b.length === 0) return;
      setBanks(b);
      setBankSlug((cur) => (b.some((x) => x.slug === cur) ? cur : (b[0]?.slug ?? cur)));
    });
    return () => { alive = false; };
  }, [readBanks]);

  const bank = banks.find((b) => b.slug === bankSlug) ?? banks[0] ?? null;
  const rate = rateFor(bank, term);
  const result = useMemo(
    () => calcFinancing(price, clamp(downPayment, minDown, maxDown), term, rate),
    [price, downPayment, minDown, maxDown, term, rate],
  );
  const downPct = price > 0 ? Math.round((result.downPaymentAmount / price) * 100) : 0;
  const priceSliderMax = Math.min(
    PRICE_MAX,
    Math.max(2_000_000, Math.ceil((price * PRICE_SLIDER_MULTIPLIER) / 50_000) * 50_000),
  );

  const copySummary = async () => {
    if (copyLock.current) return;
    copyLock.current = true; setCopyState('copying');
    const bankName = bank ? (isAr ? bank.name_ar : bank.name_en) : '';
    const lines = isAr
      ? [
          companyName ? `حاسبة التمويل — ${companyName}` : 'حاسبة التمويل',
          `سعر العقار: ${fmt(price, true)} ريال`,
          `الدفعة الأولى: ${fmt(result.downPaymentAmount, true)} ريال (${downPct}%)`,
          `مبلغ التمويل: ${fmt(result.totalLoanAmount, true)} ريال`,
          `المدة: ${term} سنة — ${bankName} (${(rate * 100).toFixed(2)}% سنوي ثابت)`,
          `القسط الشهري التقريبي: ${fmt(result.monthlyInstalment, true)} ريال`,
          `إجمالي المبلغ المستحق: ${fmt(result.totalPayableValue, true)} ريال`,
          'الأرقام تقديرية وقد تختلف حسب سياسة البنك.',
        ]
      : [
          companyName ? `Financing calculator — ${companyName}` : 'Financing calculator',
          `Property price: SAR ${fmt(price, false)}`,
          `Down payment: SAR ${fmt(result.downPaymentAmount, false)} (${downPct}%)`,
          `Financing amount: SAR ${fmt(result.totalLoanAmount, false)}`,
          `Term: ${term} years — ${bankName} (${(rate * 100).toFixed(2)}% flat/yr)`,
          `Est. monthly instalment: SAR ${fmt(result.monthlyInstalment, false)}`,
          `Total amount due: SAR ${fmt(result.totalPayableValue, false)}`,
          'Estimates only; final terms depend on the bank.',
        ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      if (mounted.current) setCopyState('copied');
    } catch (err) {
      console.error('[financing] clipboard write failed', err);
      if (mounted.current) setCopyState('failed');
    } finally { copyLock.current = false; }
  };

  return <div className="financing-page" dir={isAr ? 'rtl' : 'ltr'}>
    <PageTop title={t('حاسبة التمويل', 'Financing calculator')} phone={phone}
      subtitle={t('قارن تقدير الأقساط حسب البنك والدفعة الأولى والمدة.', 'Compare estimated payments by bank, down payment and term.')} />
    <div className="financing-layout">
      <section className="financing-panel" aria-label={t('مدخلات الحاسبة', 'Calculator inputs')}>
        <ChoiceCards label={t('الجنسية', 'Nationality')} value={nationality} onChange={(value) => setNationality(value as 'saudi' | 'non_saudi')}
          options={[{ value: 'saudi', label: t('سعودي', 'Saudi') }, { value: 'non_saudi', label: t('غير سعودي', 'Non-Saudi') }]} />
        {nationality === 'saudi' && <ChoiceCards label={t('هل هذا أول عقار تتملكه؟', 'Is this your first home?')}
          value={firstHome ? 'yes' : 'no'} onChange={(value) => setFirstHome(value === 'yes')}
          options={[{ value: 'yes', label: t('نعم', 'Yes') }, { value: 'no', label: t('لا', 'No') }]} />}
        <SearchPicker label={t('البنك', 'Bank')} noRecent value={bankSlug} onChange={setBankSlug}
          options={banks.map((b) => ({ value: b.slug, label: isAr ? b.name_ar : b.name_en }))} />
        <SliderRow label={t('السعر الإجمالي', 'Total price')} suffix={t('ر.س', 'SAR')} money
          value={price} min={PRICE_MIN} max={priceSliderMax} inputMax={PRICE_MAX} step={10_000}
          onValue={(n) => setPrice(clamp(n, PRICE_MIN, PRICE_MAX))} isAr={isAr} />
        <SliderRow label={t('الدفعة الأولى', 'Down payment')} suffix={t('ر.س', 'SAR')} money badge={`${downPct}%`}
          value={result.downPaymentAmount} min={minDown} max={maxDown} step={5_000} onValue={setDownPayment} isAr={isAr} />
        <SliderRow label={t('فترة السداد', 'Repayment period')} suffix={t('سنة', 'years')}
          value={term} min={MIN_TERM_YEARS} max={MAX_TERM_YEARS} step={1} onValue={(n) => setTerm(Math.round(n))} isAr={isAr} />
        <p className="financing-estimate">{t(
          'الأرقام تقديرية بفائدة سنوية ثابتة وقد تختلف الأسعار النهائية وفقاً لسياسة البنك عند تقديم الطلب.',
          'Figures are estimates using a flat annual rate; final pricing depends on the bank at application time.',
        )}</p>
      </section>
      <section className="financing-panel financing-results" aria-labelledby="financing-results-title">
        <h2 id="financing-results-title">{t('تفاصيل التمويل', 'Financing details')}</h2>
        <FinancingDonut interestShare={result.interestShare} totalPayable={result.totalPayableValue} isAr={isAr} />
        <div className="financing-legend"><span><i className="financing-legend__interest" />{t('الفائدة', 'Interest')}</span><span><i className="financing-legend__loan" />{t('قيمة التمويل', 'Financing value')}</span></div>
        <dl className="financing-facts">
          <div><dt>{t('قسط شهري', 'Monthly instalment')}</dt><dd data-financing-output="monthly"><bdi>{withRiyal(fmt(result.monthlyInstalment, isAr), isAr ? 'ar' : 'en')}</bdi></dd></div>
          <div><dt>{t('إجمالي مبلغ التمويل', 'Total financing amount')}</dt><dd data-financing-output="loan"><bdi>{withRiyal(fmt(result.totalLoanAmount, isAr), isAr ? 'ar' : 'en')}</bdi></dd></div>
          <div><dt>{t('نسبة سنوية ثابتة', 'Flat annual rate')}</dt><dd data-financing-output="rate"><bdi>{(rate * 100).toFixed(2)}%</bdi></dd></div>
        </dl>
        <Button fullWidth busy={copyState === 'copying'} onClick={copySummary} icon={copyState === 'copied' ? <Check /> : <Copy />}>
          {copyState === 'copied' ? t('تم النسخ', 'Copied') : t('نسخ الملخص', 'Copy summary')}
        </Button>
        <span className="standard-visually-hidden" role="status">{copyState === 'copied' ? t('تم نسخ الملخص', 'Summary copied') : ''}</span>
        {copyState === 'failed' && <p role="alert" className="financing-copy-error">{t('تعذّر النسخ. اسمح بالوصول إلى الحافظة ثم حاول مرة أخرى.', 'Could not copy. Allow clipboard access, then try again.')}</p>}
      </section>
    </div>
  </div>;
}

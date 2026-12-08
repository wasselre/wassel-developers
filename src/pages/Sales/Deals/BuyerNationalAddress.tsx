/**
 * The buyer's National Address on a deal (docs/national-address.md): the address Saudi Post confirmed, or the three
 * numbers from the buyer's National Address certificate and a check with Saudi Post. It only shows; no deal step
 * waits for it (owner, 6 Dec 2026).
 *
 * Shown only while /api/national-address is served (serviceOn) and the person holds Sales `national_address.view`
 * (see the confirmed address) or `national_address.verify` (also check one, which spends Wassel's shared Saudi Post
 * calls); the database checks the buyer is in that permission's scope. The check is a secondary button: the deal's
 * current step keeps the screen's one main button.
 */
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { FormRow, StandardForm, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { Num } from '@/components/ui/standard/Num';
import { ScreenState } from '@/components/ui/standard/States';
import { icons } from '@/components/ui/standard/icons';
import { useHas } from '@/lib/access/useAccess';
import { serviceOn } from '@/lib/services';
import { NATIONAL_ADDRESS_PATH } from '@/lib/nationalAddress/api';
import {
  addressLines, cleanNumbers, latinDigits, NUMBER_LENGTHS, numbersProblems, type NationalAddressNumbers, type SavedNationalAddress,
} from '@/lib/nationalAddress/numbers';
import { useNationalAddress, useNationalAddressReady } from '@/lib/nationalAddress/useNationalAddress';
import { Facts, FailureInView, Note, Section, momentLabel, useWords } from '@/pages/Sales/Brokers/brokersStandard';
import '@/lib/nationalAddress/nationalAddress.css';

const EMPTY: NationalAddressNumbers = { building_number: '', postal_code: '', additional_number: '' };

export default function BuyerNationalAddress({ clientId }: { clientId: string | null }) {
  const sees = useHas('sales', 'national_address.view');
  const checks = useHas('sales', 'national_address.verify');
  if (!clientId || !(sees || checks) || !serviceOn(NATIONAL_ADDRESS_PATH)) return null;
  return <BuyerAddressSection clientId={clientId} canCheck={checks} />;
}

/** The confirmed address as facts: Saudi Post's two lines (which carry the three numbers) and the region. */
export function SavedAddressFacts({ saved }: { saved: SavedNationalAddress }) {
  const { t, isAr, lang } = useWords();
  const [first, second] = addressLines(saved.address);
  const by = isAr ? saved.checked_by_ar : saved.checked_by_en;
  const when = momentLabel(saved.checked_at, lang);
  return <div className="brokers-sheet">
    <p className="brokers-toolbar"><StatusChip tone="success">{t('موثّق من سبل', 'Confirmed by Saudi Post')}</StatusChip></p>
    <Facts label={t('العنوان الوطني', 'National Address')} items={[
      { label: t('العنوان', 'Address'), value: <Num><span className="brokers-pre" dir="auto">{`${first}\n${second}`}</span></Num>, wide: true },
      saved.address.region ? { label: t('المنطقة', 'Region'), value: <span dir="auto">{saved.address.region}</span> } : null,
    ]} />
    <Note><Num>{by
      ? t(`تم التحقق لدى سبل · ${by} · ${when}`, `Checked with Saudi Post · ${by} · ${when}`)
      : t(`تم التحقق لدى سبل · ${when}`, `Checked with Saudi Post · ${when}`)}</Num></Note>
  </div>;
}

type FocusNext = 'answer' | 'first-box' | 'check-another' | null;

function BuyerAddressSection({ clientId, canCheck }: { clientId: string; canCheck: boolean }) {
  const { t, isAr } = useWords();
  const address = useNationalAddress('client', clientId, isAr);
  const form = useStandardForm();
  const [numbers, setNumbers] = useState<NationalAddressNumbers>(EMPTY);
  const [editing, setEditing] = useState(false);
  const showForm = canCheck && (!address.saved || editing);
  // The deployment cannot reach Saudi Post (no key yet): the check stays in view, greyed with the reason (rule 3).
  const off = useNationalAddressReady('client', canCheck) === false;
  const offReason = t('التحقق لدى سبل غير مفعّل هنا بعد.', 'Checking with Saudi Post is not switched on here yet.');

  // A11y: where focus goes once the screen has changed, so it never falls back to the page.
  const [focusNext, setFocusNext] = useState<FocusNext>(null);
  const answerRef = useRef<HTMLDivElement>(null);
  const firstBox = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const anotherButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!focusNext) return;
    const target = focusNext === 'answer' ? answerRef.current : focusNext === 'first-box' ? firstBox.current : anotherButton.current;
    target?.focus();
    setFocusNext(null);
  }, [focusNext]);

  const set = (key: keyof NationalAddressNumbers) => (value: string) => {
    setNumbers((old) => ({ ...old, [key]: latinDigits(value) }));
    address.clearOutcome();
  };
  const check = async () => {
    if (off || address.busy || !form.check()) return;
    const result = await address.verify(cleanNumbers(numbers));
    if (result?.status === 'verified') { setEditing(false); setNumbers(EMPTY); setFocusNext('answer'); }
  };
  const field = (key: keyof NationalAddressNumbers, label: string) => <TextField label={label} value={numbers[key]} onChange={set(key)}
    inputMode="numeric" dir="ltr" maxLength={NUMBER_LENGTHS[key]} required autoComplete="off" disabled={address.busy || off}
    inputRef={key === 'building_number' ? firstBox : undefined}
    // An empty box is left to the required check on «تحقق لدى سبل», so leaving it (to cancel) flags nothing.
    error={address.problems[key]} validate={(v) => (v.trim() ? numbersProblems(cleanNumbers({ ...numbers, [key]: v }), isAr)[key] : undefined)} />;

  const outcome = address.outcome;
  const failure = address.failure;
  return <Section id="deal-national-address" title={t('العنوان الوطني للمشتري', "Buyer's National Address")}>
    <ScreenState
      status={address.status}
      loading={{ variant: 'list', rows: 2, label: t('جارٍ تحميل العنوان الوطني…', 'Loading the National Address…') }}
      failed={{ message: address.loadFailure?.message ?? '', attempt: address.loadFailure?.attempt ?? 1, onRetry: () => address.reload() }}
      noAccess={{ message: address.loadFailure?.message }}
    ><div className="brokers-sheet">
      {failure && <FailureInView failure={failure} onClose={address.clearFailure} onRetry={failure.retryable ? check : undefined} />}
      <div ref={answerRef} tabIndex={-1} className="brokers-sheet" data-national-address-answer>
        {outcome?.status === 'verified' && <Note tone="success"><span role="status">
          {t('وجد سبل هذا العنوان، وحُفظ للمشتري.', 'Saudi Post found this address, and it was kept for the buyer.')}</span></Note>}
        {outcome?.status === 'not_found' && <Note tone="warn"><span role="status">
          {t('لا يجد سبل عنواناً بهذه الأرقام، فلم يُحفظ شيء. راجع الأرقام في شهادة العنوان الوطني ثم أعد التحقق.',
            'Saudi Post has no address with these numbers, so nothing was kept. Check the numbers on the National Address certificate and try again.')}</span></Note>}
        {address.saved && <SavedAddressFacts saved={address.saved} />}
      </div>
      {address.saved && canCheck && !editing && <div className="brokers-toolbar">
        <Button ref={anotherButton} tone="secondary" icon={<icons.search />} disabledReason={off ? offReason : undefined}
          onClick={() => { setEditing(true); address.clearOutcome(); setFocusNext('first-box'); }}>{t('تحقق من عنوان آخر', 'Check another address')}</Button>
      </div>}
      {!address.saved && !canCheck && <Note>{t('لا عنوان وطني موثّق لهذا المشتري بعد.', 'This buyer has no confirmed National Address yet.')}</Note>}
      {showForm && <StandardForm form={form} className="brokers-sheet" onSubmit={() => void check()}>
        {!address.saved && (off
          ? <Note>{t('لا عنوان وطني موثّق لهذا المشتري بعد. التحقق لدى سبل غير مفعّل هنا بعد، فلا يمكن التحقق الآن.',
            'This buyer has no confirmed National Address yet. Checking with Saudi Post is not switched on here yet, so a check cannot be made now.')}</Note>
          : <Note>{t('لا عنوان وطني موثّق لهذا المشتري بعد. اكتب الأرقام الثلاثة من شهادة العنوان الوطني، ثم تحقق منها لدى سبل.',
            'This buyer has no confirmed National Address yet. Type the three numbers from the National Address certificate, then check them with Saudi Post.')}</Note>)}
        {address.saved && <Note>{t('العنوان الموثّق أعلاه يبقى حتى يجد سبل العنوان الجديد.', 'The confirmed address above stays until Saudi Post finds the new one.')}</Note>}
        <FormRow className="national-address-numbers">
          {field('building_number', t('رقم المبنى (4 أرقام)', 'Building number (4 digits)'))}
          {field('postal_code', t('الرمز البريدي (5 أرقام)', 'Postal code (5 digits)'))}
          {field('additional_number', t('الرقم الإضافي (4 أرقام)', 'Additional number (4 digits)'))}
        </FormRow>
        <div className="brokers-toolbar">
          <Button tone="secondary" type="submit" icon={<icons.check />} busy={address.busy} disabledReason={off ? offReason : undefined}>{t('تحقق لدى سبل', 'Check with Saudi Post')}</Button>
          {address.saved && <Button tone="quiet" disabled={address.busy} onClick={() => {
            setEditing(false); setNumbers(EMPTY); address.clearOutcome(); address.clearFailure(); setFocusNext('check-another');
          }}>{t('إلغاء', 'Cancel')}</Button>}
        </div>
      </StandardForm>}
    </div></ScreenState>
  </Section>;
}

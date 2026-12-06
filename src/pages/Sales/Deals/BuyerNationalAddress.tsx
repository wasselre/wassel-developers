/**
 * The buyer's National Address on a deal (docs/national-address.md): the address Saudi Post confirmed, or the three
 * numbers from the buyer's National Address certificate and a check with Saudi Post. It only shows; no deal step
 * waits for it (owner, 6 Dec 2026).
 *
 * Shown only while /api/national-address is served (serviceOn) and the person holds Sales `national_address.verify`;
 * the database checks the buyer is in that permission's scope. The check is a secondary button: the deal's current
 * step keeps the screen's one main button.
 */
import { useState } from 'react';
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
import { useNationalAddress } from '@/lib/nationalAddress/useNationalAddress';
import { Code, Facts, FailureInView, Note, Section, momentLabel, useWords } from '@/pages/Sales/Brokers/brokersStandard';

const EMPTY: NationalAddressNumbers = { building_number: '', postal_code: '', additional_number: '' };

export default function BuyerNationalAddress({ clientId }: { clientId: string | null }) {
  const holds = useHas('sales', 'national_address.verify');
  if (!clientId || !holds || !serviceOn(NATIONAL_ADDRESS_PATH)) return null;
  return <BuyerAddressSection clientId={clientId} />;
}

/** The confirmed address as facts: Saudi Post's two lines, then the three numbers. */
export function SavedAddressFacts({ saved }: { saved: SavedNationalAddress }) {
  const { t, isAr, lang } = useWords();
  const [first, second] = addressLines(saved.address);
  const by = isAr ? saved.checked_by_ar : saved.checked_by_en;
  return <div className="brokers-sheet">
    <p className="brokers-toolbar"><StatusChip tone="success">{t('موثّق من سبل', 'Confirmed by Saudi Post')}</StatusChip></p>
    <Facts label={t('العنوان الوطني', 'National Address')} items={[
      { label: t('العنوان', 'Address'), value: <Num><span className="brokers-pre">{`${first}\n${second}`}</span></Num>, wide: true },
      saved.address.region ? { label: t('المنطقة', 'Region'), value: saved.address.region } : null,
      { label: t('رقم المبنى', 'Building number'), value: <Code>{saved.address.building_number}</Code> },
      { label: t('الرمز البريدي', 'Postal code'), value: <Code>{saved.address.postal_code}</Code> },
      { label: t('الرقم الإضافي', 'Additional number'), value: <Code>{saved.address.additional_number}</Code> },
    ]} />
    <Note><Num>{by
      ? t(`تحقق منه ${by} لدى سبل · ${momentLabel(saved.checked_at, lang)}`, `Checked with Saudi Post by ${by} · ${momentLabel(saved.checked_at, lang)}`)
      : t(`تحقق منه لدى سبل · ${momentLabel(saved.checked_at, lang)}`, `Checked with Saudi Post · ${momentLabel(saved.checked_at, lang)}`)}</Num></Note>
  </div>;
}

function BuyerAddressSection({ clientId }: { clientId: string }) {
  const { t, isAr } = useWords();
  const address = useNationalAddress('client', clientId, isAr);
  const form = useStandardForm();
  const [numbers, setNumbers] = useState<NationalAddressNumbers>(EMPTY);
  const [editing, setEditing] = useState(false);
  const showForm = !address.saved || editing;

  const set = (key: keyof NationalAddressNumbers) => (value: string) => {
    setNumbers((old) => ({ ...old, [key]: latinDigits(value) }));
    address.clearOutcome();
  };
  const check = async () => {
    if (address.busy || !form.check()) return;
    const result = await address.verify(cleanNumbers(numbers));
    if (result?.status === 'verified') { setEditing(false); setNumbers(EMPTY); }
  };
  const field = (key: keyof NationalAddressNumbers, label: string) => <TextField label={label} value={numbers[key]} onChange={set(key)}
    inputMode="numeric" dir="ltr" maxLength={NUMBER_LENGTHS[key]} required autoComplete="off" disabled={address.busy}
    error={address.problems[key]} validate={(v) => numbersProblems(cleanNumbers({ ...numbers, [key]: v }), isAr)[key]} />;

  const outcome = address.outcome;
  return <Section id="deal-national-address" title={t('العنوان الوطني للمشتري', "Buyer's National Address")}>
    <ScreenState
      status={address.status}
      loading={{ variant: 'list', rows: 2, label: t('جارٍ تحميل العنوان الوطني…', 'Loading the National Address…') }}
      failed={{ message: address.loadFailure?.message ?? '', attempt: address.loadFailure?.attempt ?? 1, onRetry: () => address.reload() }}
      noAccess={{ message: address.loadFailure?.message }}
    ><div className="brokers-sheet">
      {address.failure && <FailureInView failure={address.failure} onClose={address.clearFailure} onRetry={check} />}
      {outcome?.status === 'verified' && <Note tone="success"><span role="status">{outcome.reused
        ? t('وجد سبل هذا العنوان في تحقق سابق للأرقام نفسها اليوم، وحُفظ للمشتري.', 'Saudi Post found this address in an earlier check of the same numbers today, and it was kept for the buyer.')
        : t('وجد سبل هذا العنوان، وحُفظ للمشتري.', 'Saudi Post found this address, and it was kept for the buyer.')}</span></Note>}
      {outcome?.status === 'not_found' && <Note tone="warn"><span role="status">
        {t('لا يجد سبل عنواناً بهذه الأرقام، فلم يُحفظ شيء. راجع الأرقام في شهادة العنوان الوطني ثم أعد التحقق.',
          'Saudi Post has no address with these numbers, so nothing was kept. Check the numbers on the National Address certificate and try again.')}</span></Note>}
      {address.saved && !editing && <>
        <SavedAddressFacts saved={address.saved} />
        <div className="brokers-toolbar">
          <Button tone="secondary" icon={<icons.search />} onClick={() => { setEditing(true); address.clearOutcome(); }}>{t('تحقق من عنوان آخر', 'Check another address')}</Button>
        </div>
      </>}
      {showForm && <StandardForm form={form} className="brokers-sheet" onSubmit={() => void check()}>
        {!address.saved && <Note>{t('لا عنوان وطني موثّق لهذا المشتري بعد. اكتب الأرقام الثلاثة من شهادة العنوان الوطني، ثم تحقق منها لدى سبل.',
          'This buyer has no confirmed National Address yet. Type the three numbers from the National Address certificate, then check them with Saudi Post.')}</Note>}
        {address.saved && <Note>{t('العنوان الموثّق أعلاه يبقى حتى يجد سبل العنوان الجديد.', 'The confirmed address stays until Saudi Post finds the new one.')}</Note>}
        <FormRow>
          {field('building_number', t('رقم المبنى (4 أرقام)', 'Building number (4 digits)'))}
          {field('postal_code', t('الرمز البريدي (5 أرقام)', 'Postal code (5 digits)'))}
          {field('additional_number', t('الرقم الإضافي (4 أرقام)', 'Additional number (4 digits)'))}
        </FormRow>
        <div className="brokers-toolbar">
          <Button tone="secondary" type="submit" icon={<icons.check />} busy={address.busy}>{t('تحقق لدى سبل', 'Check with Saudi Post')}</Button>
          {address.saved && <Button tone="quiet" disabled={address.busy} onClick={() => { setEditing(false); setNumbers(EMPTY); address.clearOutcome(); address.clearFailure(); }}>{t('إلغاء', 'Cancel')}</Button>}
        </div>
      </StandardForm>}
    </div></ScreenState>
  </Section>;
}

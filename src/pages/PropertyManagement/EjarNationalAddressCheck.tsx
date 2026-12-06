/**
 * A building's National Address checked with Saudi Post, inside its Ejar details (docs/national-address.md). It reads
 * the numbers typed in the card above it, shows what Saudi Post holds for them, and offers Saudi Post's street name
 * for the street box. Nothing is saved by the check itself except the check: the person still saves the Ejar details
 * with the screen's one main button.
 *
 * Shown only while /api/national-address is served (serviceOn) and the person holds Property
 * `pm.ejar.address_verify`; the database checks the building is one the person sees.
 */
import { useState } from 'react';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { formatFull } from '@/components/ui/standard/dates';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { Num } from '@/components/ui/standard/Num';
import { icons } from '@/components/ui/standard/icons';
import { useHas } from '@/lib/access/useAccess';
import { serviceOn } from '@/lib/services';
import { NATIONAL_ADDRESS_PATH } from '@/lib/nationalAddress/api';
import { addressLines, cleanNumbers, numbersComplete, sameNumbers, type NationalAddressNumbers, type VerifiedAddress } from '@/lib/nationalAddress/numbers';
import { useNationalAddress } from '@/lib/nationalAddress/useNationalAddress';
import { useIsAr, useT } from './parts';

export interface EjarNationalAddressCheckProps {
  buildingId: string;
  /** The numbers as typed in the card, saved or not. */
  numbers: NationalAddressNumbers;
  street: string;
  /** The person may change the street box (Property `pm.properties.manage`). */
  canFill: boolean;
  onUseStreet: (street: string) => void;
}

export function EjarNationalAddressCheck(props: EjarNationalAddressCheckProps) {
  const holds = useHas('property', 'pm.ejar.address_verify');
  if (!holds || !serviceOn(NATIONAL_ADDRESS_PATH)) return null;
  return <AddressCheck {...props} />;
}

function when(value: string, isAr: boolean): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  try { return formatFull(date, new Date(), isAr ? 'ar' : 'en'); } catch { return '—'; }
}

function AddressCheck({ buildingId, numbers: typed, street, canFill, onUseStreet }: EjarNationalAddressCheckProps) {
  const t = useT();
  const isAr = useIsAr();
  const check = useNationalAddress('building', buildingId, isAr);
  const numbers = cleanNumbers(typed);
  const complete = numbersComplete(numbers);
  // The confirmed address counts only while the card still holds the numbers it was checked with.
  const confirmed: VerifiedAddress | null = check.saved && sameNumbers(check.saved.address, numbers) ? check.saved.address : null;
  // An answer speaks for the numbers it was given; typing others sets it aside.
  const [checked, setChecked] = useState<NationalAddressNumbers | null>(null);
  const answer = check.outcome && checked && sameNumbers(checked, numbers) ? check.outcome : null;
  const run = () => { setChecked(numbers); void check.verify(numbers); };
  const offerStreet = confirmed?.street && canFill && confirmed.street !== street.trim() ? confirmed.street : null;

  if (check.status === 'no-access') return null;
  return <div className="pm-standard" data-national-address-check>
    {check.status === 'failed' && check.loadFailure && <FailureBanner placement="in-place" message={check.loadFailure.message} attempt={check.loadFailure.attempt}
      onRetry={() => check.reload()} />}
    {check.failure && <FailureBanner message={check.failure.message} attempt={check.failure.attempt} onClose={check.clearFailure}
      onRetry={run} />}
    {answer?.status === 'verified' && <p className="pm-standard__note" role="status">{t('وجد سبل هذا العنوان.', 'Saudi Post found this address.')}
      {offerStreet ? ` ${t('يمكنك أخذ اسم الشارع منه، ثم احفظ بيانات إيجار.', 'You can take the street name from it, then save the Ejar details.')}` : ''}</p>}
    {confirmed && check.saved && <>
      <p className="pm-standard__actions"><StatusChip tone="success">{t('موثّق من سبل', 'Confirmed by Saudi Post')}</StatusChip></p>
      <p className="pm-standard__note"><Num>{addressLines(confirmed)[0]}<br />{addressLines(confirmed)[1]}</Num></p>
      <p className="pm-standard__note"><Num>{t(`تحقق منه لدى سبل · ${when(check.saved.checked_at, isAr)}`, `Checked with Saudi Post · ${when(check.saved.checked_at, isAr)}`)}</Num></p>
    </>}
    {answer?.status === 'not_found' && <p className="pm-standard__note" role="status">
      {t('لا يجد سبل عنواناً بهذه الأرقام. راجعها في شهادة العنوان الوطني ثم أعد التحقق.', 'Saudi Post has no address with these numbers. Check them on the National Address certificate and try again.')}</p>}
    {!confirmed && check.saved && complete && !answer && <p className="pm-standard__note">
      {t('الأرقام تغيّرت منذ آخر تحقق لدى سبل.', 'The numbers changed since the last check with Saudi Post.')}</p>}
    {(!confirmed || offerStreet) && <div className="pm-standard__actions">
      {!confirmed && <Button tone="secondary" icon={<icons.check />} busy={check.busy}
        disabledReason={complete ? undefined : t('اكتب الأرقام الثلاثة كاملة أولاً.', 'Type all three numbers first.')}
        onClick={run}>{t('تحقق من الأرقام لدى سبل', 'Check the numbers with Saudi Post')}</Button>}
      {offerStreet && <Button tone="secondary" onClick={() => onUseStreet(offerStreet)}>
        {t(`استخدم اسم الشارع: ${offerStreet}`, `Use the street name: ${offerStreet}`)}</Button>}
    </div>}
  </div>;
}

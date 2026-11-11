import ConfirmModal from '@/components/ui/ConfirmModal';
import type { CatalogueItem } from './planApi';
import { labelOf, money } from './planFormat';
import { usePlanLanguage } from './planShared';

export function isStoragePack(item: string): boolean {
  return item.toLowerCase().includes('storage');
}

export function proratedCharge(monthlySar: number, now = new Date()): number | null {
  if (!Number.isFinite(monthlySar) || monthlySar < 0 || Number.isNaN(now.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Riyadh', year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(now);
  const year = Number(parts.find((part) => part.type === 'year')?.value);
  const month = Number(parts.find((part) => part.type === 'month')?.value);
  const day = Number(parts.find((part) => part.type === 'day')?.value);
  if (!year || !month || !day) return null;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const amount = monthlySar * (daysInMonth - day + 1) / daysInMonth;
  return Math.round(amount * 10_000) / 10_000;
}

export default function AddPackDialog({ pack, busy, onClose, onConfirm, now }: {
  pack: CatalogueItem | null;
  busy: boolean;
  onClose: () => void;
  onConfirm: () => void;
  now?: Date;
}) {
  const { isAr, t } = usePlanLanguage();
  const charge = pack?.price_sar !== null && pack?.price_sar !== undefined ? proratedCharge(pack.price_sar, now) : null;
  const confirmLabel = !pack ? ''
    : pack.price_sar === null ? t('Add pack; nothing is charged now', 'إضافة الحزمة، لن يُخصم شيء الآن')
      : charge !== null ? t(`Add and charge ${money(charge, false)}`, `إضافة وخصم ${money(charge, true)}`)
        : t('Add pack', 'إضافة الحزمة');
  return <ConfirmModal open={pack !== null} danger={false} title={t('Add storage pack?', 'إضافة حزمة التخزين؟')}
    message={pack && <div className="space-y-3 text-base leading-7 text-brand-shade">
      <p className="font-bold text-brand-earth">{labelOf(isAr, pack, pack.item)}</p>
      {pack.price_sar === null ? <p>{t('Price to be set; nothing will be charged now.', 'السعر يحدد لاحقاً، لن يُخصم شيء الآن.')}</p> : <>
        <p>{t('Monthly price:', 'السعر الشهري:')} <bdi>{money(pack.price_sar, isAr)}</bdi></p>
        <p>{t('Charged today for the rest of this month:', 'المخصوم اليوم عن الأيام المتبقية من هذا الشهر:')} {charge === null
          ? t('a share of the monthly price.', 'جزء من السعر الشهري.')
          : <bdi>{money(charge, isAr)}</bdi>}</p>
      </>}
      <p>{t('Cancelling takes effect at the end of the paid period.', 'يسري الإلغاء في نهاية الفترة المدفوعة.')}</p>
    </div>}
    confirmLabel={confirmLabel} cancelLabel={t('Not now', 'ليس الآن')} busy={busy} onClose={onClose} onConfirm={onConfirm} />;
}

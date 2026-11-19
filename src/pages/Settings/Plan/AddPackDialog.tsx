import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { PlanConfirmation as ConfirmModal } from './planShared';
import type { CatalogueItem } from './planApi';
import { labelOf, money } from './planFormat';
import { Notice, usePlanLanguage } from './planShared';

export function isStoragePack(item: string): boolean {
  return item.toLowerCase().includes('storage');
}

export function isTopUpFirst(value: unknown): boolean {
  if (value instanceof Error) return value.message.includes('topup_first');
  return typeof value === 'object' && value !== null && 'reason' in value && value.reason === 'topup_first';
}

export function chargedSar(value: unknown): number | null {
  if (typeof value !== 'object' || value === null || !('charged_sar' in value)) return null;
  const raw = value.charged_sar;
  const amount = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN;
  return Number.isFinite(amount) ? amount : null;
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

export default function AddPackDialog({ pack, busy, onClose, onConfirm, now, issue = null, failure = null, onDismissFailure = () => undefined, canTopUp = false, onTopUp }: {
  pack: CatalogueItem | null;
  busy: boolean;
  onClose: () => void;
  onConfirm: () => void;
  now?: Date;
  issue?: 'topup_first' | null;
  failure?: string | null;
  onDismissFailure?: () => void;
  canTopUp?: boolean;
  onTopUp?: () => void;
}) {
  const { isAr, t } = usePlanLanguage();
  const charge = pack?.price_sar !== null && pack?.price_sar !== undefined ? proratedCharge(pack.price_sar, now) : null;
  const confirmLabel = !pack ? ''
    : pack.price_sar === null ? t('Add pack; nothing is charged now', 'إضافة الحزمة، لن يُخصم شيء الآن')
      : charge !== null ? t(`Add and charge ${money(charge, false)}`, `إضافة وخصم ${money(charge, true)}`)
        : t('Add pack', 'إضافة الحزمة');
  const topUpFirst = issue === 'topup_first';
  const finalLabel = topUpFirst ? (canTopUp && onTopUp ? t('Top up', 'شحن المحفظة') : t('Close', 'إغلاق')) : confirmLabel;
  const finalConfirm = topUpFirst ? (canTopUp && onTopUp ? onTopUp : onClose) : onConfirm;
  return <ConfirmModal open={pack !== null} danger={false} title={t('Add storage pack?', 'إضافة حزمة التخزين؟')}
    message={pack && <div className="space-y-3 text-base leading-7 text-brand-shade">
      {failure && <FailureBanner message={failure} attempt={1} onClose={onDismissFailure} />}
      <p className="font-bold text-brand-earth">{labelOf(isAr, pack, pack.item)}</p>
      {pack.price_sar === null ? <p>{t('Price to be set; nothing will be charged now.', 'السعر يحدد لاحقاً، لن يُخصم شيء الآن.')}</p> : <>
        <p>{t('Monthly price:', 'السعر الشهري:')} <bdi>{money(pack.price_sar, isAr)}</bdi></p>
        <p>{t('Charged today for the rest of this month:', 'المخصوم اليوم عن الأيام المتبقية من هذا الشهر:')} {charge === null
          ? t('a share of the monthly price.', 'جزء من السعر الشهري.')
          : <bdi>{money(charge, isAr)}</bdi>}</p>
      </>}
      <p>{t('Cancelling takes effect at the end of the paid period.', 'يسري الإلغاء في نهاية الفترة المدفوعة.')}</p>
      {topUpFirst && <Notice tone="danger">
        <p>{t("The pack was not added: the available balance does not cover today's charge. Nothing was charged.", 'لم تُضف الحزمة: الرصيد المتاح لا يكفي لمبلغ اليوم. لم يُخصم شيء.')}</p>
        {!(canTopUp && onTopUp) && <p className="mt-2">{t('Ask an admin who can pay to top up the wallet.', 'اطلب من مسؤول يملك صلاحية الدفع شحن المحفظة.')}</p>}
      </Notice>}
    </div>}
    confirmLabel={finalLabel} cancelLabel={t('Not now', 'ليس الآن')} busy={busy} onClose={onClose} onConfirm={finalConfirm} />;
}

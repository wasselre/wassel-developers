/**
 * Change 12: the stage strip, the owner-approval block and the cost line, always on the repair page. Both approval
 * buttons always show to whoever may approve; one that cannot be used now is grey with its reason (W7, P12).
 * The rules are the existing ones (pmRepairAvailable); only the display changes.
 */
import type { RepairRouting, Row } from '@/lib/propertyManagement/api';
import { COST_BEARER, word } from '@/lib/propertyManagement/labels';
import { sar } from '@/lib/commerce/format';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { StepBar } from '@/components/ui/standard/StageBar';
import { PmCard, usePmText } from '../standardPm';
import { pmRepairAvailable, PM_REPAIR_WORDS } from '../pmRepairDesign';
import { overOfficeLimit, repairStage, REPAIR_STAGE_WORDS, REPAIR_STEPS, submittedQuote } from './repairStage';
import { PmLink, pmLinks } from './links';

export function RepairStageStrip({ row }: { row: Row }) {
  const { t, isAr } = usePmText(), stage = repairStage(row), quote = submittedQuote(row);
  if (stage === 'cancelled') return <StatusChip tone="quiet">{t(...REPAIR_STAGE_WORDS.cancelled)}</StatusChip>;
  const caption = stage === 'owner' ? t('بانتظار رد المالك', 'Waiting for the owner’s reply')
    : stage === 'quoted' ? t('بانتظار الاعتماد ضمن حد المكتب', 'Waiting for approval within the office limit')
    : stage === 'new' && row.status === 'quoting' ? t('بانتظار عرض سعر', 'Waiting for a quote')
    : stage === 'in_progress' && row.status === 'scheduled' ? t('مجدول', 'Scheduled')
    : stage === 'done' && row.status === 'completed' ? t('بانتظار إغلاق المكتب', 'Waiting for the office to close it')
    : undefined;
  return <StepBar label={t('مراحل طلب الصيانة', 'Repair stages')} steps={REPAIR_STEPS.map((step) => t(...REPAIR_STAGE_WORDS[step]))}
    current={REPAIR_STEPS.indexOf(stage)} caption={caption ?? (quote && stage !== 'new' ? sar(quote.amount, isAr) : undefined)} />;
}

export function RepairApproval({ row, routing, blocked, covered = false, onCommand }: { row: Row; routing: RepairRouting | null; blocked?: string; /** A decision sheet is open over the page: its button is the one main button (B3). */ covered?: boolean; onCommand: (kind: 'quote_owner' | 'quote_office') => void }) {
  const { t, isAr } = usePmText(), can = (row.can ?? {}) as Row, quotes = (row.quotes ?? []) as Row[], pending = submittedQuote(row),
    approved = quotes.find((q) => q.status === 'approved'), shown = pending ?? approved, owners = (row.owners ?? []) as Row[],
    limitKnown = row.office_limit !== undefined && row.office_limit !== null, over = overOfficeLimit(row, pending), closed = ['closed', 'cancelled'].includes(String(row.status));
  const chip = pending ? over ? { tone: 'sand' as const, label: t('بانتظار رد المالك', 'Awaiting the owner’s reply') } : { tone: 'sand' as const, label: t('بانتظار الاعتماد', 'Awaiting approval') }
    : approved ? { tone: 'success' as const, label: t('معتمد', 'Approved') } : { tone: 'quiet' as const, label: t('لا عرض سعر بعد', 'No quote yet') };
  const reason = (kind: 'quote_owner' | 'quote_office') => {
    if (blocked) return blocked;
    if (closed) return t('الطلب مغلق.', 'The repair is closed.');
    if (!pending) return approved ? t('العرض الحالي معتمد؛ لا شيء ينتظر الاعتماد.', 'The current quote is approved; nothing is waiting for approval.') : t('لا عرض سعر ينتظر الاعتماد. أضف عرض سعر أولاً.', 'No quote is waiting for approval. Add a quote first.');
    if (kind === 'quote_office' && over) return t(`المبلغ ${sar(pending.amount, true)} أعلى من حد المكتب ${sar(row.office_limit, true)} في اتفاقية المالك.`, `The amount ${sar(pending.amount, false)} is above the office limit of ${sar(row.office_limit, false)} in the owner agreement.`);
    if (kind === 'quote_owner' && owners.length === 0) return t('لا مالك مسجّل لهذه الوحدة.', 'No owner is recorded for this unit.');
    return pmRepairAvailable(kind, row, routing) ? undefined : t('غير متاح في القراءة الحالية.', 'Not available in the current read.');
  };
  const mayApprove = !!can.manage && !!can.approve, bearer = row.cost_bearer ? word(COST_BEARER, String(row.cost_bearer), isAr) : t('لم يُحدد بعد', 'Not set yet');
  return <>
    <PmCard title={t('موافقة المالك', 'Owner approval')} actions={<StatusChip tone={chip.tone}>{chip.label}</StatusChip>}>
      <dl className="pm-repairs__facts">
        <div><dt>{t('المبلغ', 'Amount')}</dt><dd>{shown ? <>{sar(shown.amount, isAr)} · {t('النسخة', 'Version')} <bdi>{String(shown.version_no)}</bdi></> : '—'}</dd></div>
        <div><dt>{t('حد المكتب', 'Office limit')}</dt><dd>{limitKnown ? <>{sar(row.office_limit, isAr)}{pending && <> · {over ? t('أعلى من الحد', 'Over the limit') : t('ضمن الحد', 'Within the limit')}</>}</> : '—'}</dd></div>
        <div><dt>{t('المالك', 'Owner')}</dt><dd>{owners.length ? owners.map((o, index) => <span key={String(o.party_id)}>{index > 0 && '، '}<PmLink href={o.party_id ? pmLinks.person(String(o.party_id)) : null}>{String(o.name ?? '—')}</PmLink></span>) : '—'}</dd></div>
      </dl>
      {mayApprove
        ? <div className="pm-standard__actions">
            <Button tone={pending && over && !covered ? 'main' : 'secondary'} disabledReason={reason('quote_owner')} onClick={() => onCommand('quote_owner')}>{t(...PM_REPAIR_WORDS.quote_owner)}</Button>
            <Button tone={pending && !over && !covered ? 'main' : 'secondary'} disabledReason={reason('quote_office')} onClick={() => onCommand('quote_office')}>{t(...PM_REPAIR_WORDS.quote_office)}</Button>
          </div>
        : <p className="pm-standard__note">{t('يعتمد العروض من يملك صلاحية اعتماد عروض الصيانة في أدوار مساحة العمل.', 'Quotes are approved by whoever holds the maintenance approval permission in the workspace roles.')}</p>}
    </PmCard>
    <PmCard title={t('التكلفة ومن يتحملها', 'Cost and who bears it')}>
      <p className="pm-repairs__cost"><strong>{shown ? sar(shown.amount, isAr) : '—'}</strong> · {bearer}</p>
      {pending && over && <p className="pm-standard__note">{t('المبلغ أعلى من حد المكتب، فيحتاج رد المالك قبل بدء العمل.', 'The amount is above the office limit, so it needs the owner’s reply before the work starts.')}</p>}
    </PmCard>
  </>;
}

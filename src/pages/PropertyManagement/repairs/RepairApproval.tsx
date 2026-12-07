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
import { StageStrip } from '@/components/ui/standard/StageBar';
import { KeyFigures } from '@/components/ui/standard/KeyFigure';
import { PmCard, usePmText } from '../standardPm';
import { pmRepairAvailable, PM_REPAIR_WORDS } from '../pmRepairDesign';
import { overOfficeLimit, repairStage, REPAIR_STAGE_WORDS, REPAIR_STEPS, submittedQuote } from './repairStage';
import { pmRepairBills } from '../pmRepairDesign';

/** An amount without its unit: the label carries «(ريال)» (P13.S3.3). */
const amount = (value: unknown) => { const n = Number(value); return value === null || value === undefined || value === '' || !Number.isFinite(n) ? undefined : n.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 }); };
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
  const current = REPAIR_STEPS.indexOf(stage), status = caption ?? (quote && stage !== 'new' ? sar(quote.amount, isAr) : undefined);
  // P13.S4.6: the shared compact stages box; the current stage says what it waits for, as the bar's caption did.
  return <StageStrip compact label={t('مراحل طلب الصيانة', 'Repair stages')} current={current}
    steps={REPAIR_STEPS.map((step, index) => ({ key: step, name: t(...REPAIR_STAGE_WORDS[step]), status: index === current ? status : undefined }))} />;
}

/**
 * P13.S3 (owner, 7 Dec 2026): the repair's four key figures — the current quote, the office limit, the cost and who bears
 * it, the supplier bills. Each is said here once; the cards below keep the rest of their facts.
 */
export function RepairFigures({ row }: { row: Row }) {
  const { t, isAr } = usePmText(), quotes = (row.quotes ?? []) as Row[], pending = submittedQuote(row), approved = quotes.find((q) => q.status === 'approved'),
    shown = pending ?? approved, limitKnown = row.office_limit !== undefined && row.office_limit !== null, over = overOfficeLimit(row, pending),
    bearer = row.cost_bearer ? word(COST_BEARER, String(row.cost_bearer), isAr) : t('لم يُحدد بعد', 'Not set yet'), bills = pmRepairBills(row), billsKnown = row.bills !== null && row.bills !== undefined;
  const status = pending ? t('بانتظار الاعتماد', 'Awaiting approval') : approved ? t('معتمد', 'Approved') : t('لا عرض سعر بعد', 'No quote yet');
  return <KeyFigures label={t('أرقام طلب الصيانة', 'Repair figures')} items={[
    { key: 'quote', label: t('العرض الحالي (ريال)', 'Current quote (SAR)'), value: shown ? amount(shown.amount) : '—', hint: shown ? <>{t('النسخة', 'Version')} <bdi>{String(shown.version_no)}</bdi> · {status}</> : status },
    { key: 'limit', label: t('حد المكتب (ريال)', 'Office limit (SAR)'), value: limitKnown ? amount(row.office_limit) : '—', hint: pending && limitKnown ? over ? t('العرض أعلى من الحد', 'The quote is over the limit') : t('العرض ضمن الحد', 'The quote is within the limit') : undefined, tone: pending && over ? 'danger' : 'default' },
    // The cost is the quote above (said once, P13.S2); this box says who bears it.
    { key: 'cost', label: t('من يتحمل التكلفة', 'Who bears the cost'), value: bearer, kind: 'text' },
    { key: 'bills', label: t('فواتير المورد (ريال)', 'Supplier bills (SAR)'), value: billsKnown ? amount(bills.billed) : undefined, hint: billsKnown ? bills.approved && bills.left > 0 ? <>{t('المتبقي', 'Left')}: <bdi>{amount(bills.left)}</bdi></> : <>{t('عدد الفواتير', 'Bills')}: <bdi>{bills.bills.length}</bdi></> : undefined },
  ]} />;
}

export function RepairApproval({ row, routing, blocked, covered = false, onCommand }: { row: Row; routing: RepairRouting | null; blocked?: string; /** A decision sheet is open over the page: its button is the one main button (B3). */ covered?: boolean; onCommand: (kind: 'quote_owner' | 'quote_office') => void }) {
  const { t } = usePmText(), can = (row.can ?? {}) as Row, quotes = (row.quotes ?? []) as Row[], pending = submittedQuote(row),
    approved = quotes.find((q) => q.status === 'approved'), owners = (row.owners ?? []) as Row[],
    over = overOfficeLimit(row, pending), closed = ['closed', 'cancelled'].includes(String(row.status));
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
  const mayApprove = !!can.manage && !!can.approve;
  return <>
    <PmCard title={t('موافقة المالك', 'Owner approval')} actions={<StatusChip tone={chip.tone}>{chip.label}</StatusChip>}>
      <dl className="pm-repairs__facts">
        <div><dt>{t('المالك', 'Owner')}</dt><dd>{owners.length ? owners.map((o, index) => <span key={String(o.party_id)}>{index > 0 && '، '}<PmLink href={o.party_id ? pmLinks.person(String(o.party_id)) : null}>{String(o.name ?? '—')}</PmLink></span>) : '—'}</dd></div>
      </dl>
      {pending && over && <p className="pm-standard__note">{t('المبلغ أعلى من حد المكتب، فيحتاج رد المالك قبل بدء العمل.', 'The amount is above the office limit, so it needs the owner’s reply before the work starts.')}</p>}
      {mayApprove
        ? <div className="pm-standard__actions">
            <Button tone={pending && over && !covered ? 'main' : 'secondary'} disabledReason={reason('quote_owner')} onClick={() => onCommand('quote_owner')}>{t(...PM_REPAIR_WORDS.quote_owner)}</Button>
            <Button tone={pending && !over && !covered ? 'main' : 'secondary'} disabledReason={reason('quote_office')} onClick={() => onCommand('quote_office')}>{t(...PM_REPAIR_WORDS.quote_office)}</Button>
          </div>
        : <p className="pm-standard__note">{t('يعتمد العروض من يملك صلاحية اعتماد عروض الصيانة في أدوار مساحة العمل.', 'Quotes are approved by whoever holds the maintenance approval permission in the workspace roles.')}</p>}
    </PmCard>
  </>;
}

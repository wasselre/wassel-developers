/**
 * Change 13: a contractor's page inside their single person record — open and finished jobs, their bills (only for
 * whoever may see money) and the documents on them and their jobs. Read-only; the database applies each reader's own
 * maintenance scope (app_pm_contractor_work).
 */
import type { Row } from '@/lib/propertyManagement/api';
import { REQUEST_STATUS, STATUS, word } from '@/lib/propertyManagement/labels';
import { plainAmount } from './amount';
import { useHas } from '@/lib/access/useAccess';
import { DataList } from '@/components/ui/standard/DataList';
import { ScreenState } from '@/components/ui/standard/States';
import { TaskPage } from '@/components/ui/standard/TaskPage';
import { RevealedFailureBanner } from '@/components/ui/standard/FailureBanner';
import { usePmLoad } from '../parts';
import { PmCard, pmDay, usePmText } from '../standardPm';
import { repairsApi } from './repairsApi';
import { repairStage, REPAIR_STAGE_WORDS } from './repairStage';
import { PmLink, pmLinks } from './links';
import { Crumbs } from './Crumbs';
import { useReturnHref } from '../lease/returnTo';
import { useCanAccessPage } from '@/hooks/usePermission';
import './repairs.css';

type R = Row & { id: string };
const rows = (value: unknown): R[] => ((value ?? []) as Row[]).map((row) => ({ ...row, id: String(row.id) }));

/** Shown only to whoever holds pm.contractors.view; the server refuses anyone else. */
export function PmContractorWork({ partyId }: { partyId: string }) {
  const allowed = useHas('property', 'pm.contractors.view');
  return allowed ? <ContractorWork partyId={partyId} /> : null;
}

/** The contractor's own page: breadcrumb back to Maintenance, their person record as a link, then their work. */
/** onClose returns to where the person came from; onList (the breadcrumb) always opens the Maintenance list. */
export function PmContractorPage({ partyId, name, onClose, onList = onClose }: { partyId: string; name?: string; onClose: () => void; onList?: () => void }) {
  const { t } = usePmText(), allowed = useHas('property', 'pm.contractors.view'), label = name || t('المقاول', 'Contractor');
  return <TaskPage title={label} onClose={onClose}>
    <div className="pm-standard">
      <Crumbs items={[{ label: t('الصيانة', 'Repairs'), href: pmLinks.maintenance(), onClick: onList }, { label }]} />
      <p className="pm-standard__text"><PmLink href={pmLinks.person(partyId)}>{t('بطاقته في الأشخاص', 'Their record in People')}</PmLink></p>
      {allowed ? <ContractorWork partyId={partyId} /> : <p className="pm-standard__note">{t('أعمال المقاولين تظهر لمن يملك صلاحية «عرض أعمال المقاولين».', 'Contractors’ work shows to whoever may view contractors’ work.')}</p>}
    </div>
  </TaskPage>;
}

function ContractorWork({ partyId }: { partyId: string }) {
  const { t, isAr, language } = usePmText(), read = usePmLoad((api) => repairsApi(api).contractorWork(partyId), [partyId]), data = read.data,
    bills = data?.bills as Row | null | undefined, can = (data?.can ?? {}) as Row, returnHref = useReturnHref(), canFinance = useCanAccessPage('pm_finance');
  return <PmCard title={t('أعمال المقاول', 'Contractor’s work')}>
    {read.error && data && <RevealedFailureBanner placement="in-place" message={read.error + t(' آخر قراءة ظاهرة.', ' The last read is shown.')} attempt={1} onRetry={read.retry} />}
    <ScreenState status={!data ? read.error ? 'failed' : 'loading' : 'ready'} loading={{ variant: 'record-body' }} failed={{ message: read.error, onRetry: read.retry }}>
      {data && <>
        <dl className="pm-repairs__kpis">
          <div><dt>{t('أعمال مفتوحة', 'Open jobs')}</dt><dd><bdi>{String(data.open ?? 0)}</bdi></dd></div>
          <div><dt>{t('منجزة هذا العام', 'Done this year')}</dt><dd><bdi>{String(data.done_this_year ?? 0)}</bdi></dd></div>
          {bills && <div><dt>{t('فواتيره هذا العام (ر.س)', 'Their bills this year (SAR)')}</dt><dd><bdi>{plainAmount(bills.this_year) ?? '—'}</bdi></dd></div>}
          <div><dt>{t('متوسط مدة الإنجاز', 'Average time to finish')}</dt><dd>{data.average_days === null || data.average_days === undefined ? '—' : <><bdi>{String(data.average_days)}</bdi> {t('يوم', 'days')}</>}</dd></div>
        </dl>
        <h3>{t('أعماله', 'Their jobs')}</h3>
        <DataList<R> rows={rows(data.jobs)} getHref={(job) => returnHref(pmLinks.repair(job.id))} empty={{ text: t('لا أعمال لهذا المقاول في قراءتك.', 'No jobs for this contractor in your read.') }} columns={[
          { key: 'title', label: t('الطلب', 'Repair'), kind: 'text', primary: true, phone: 'title' },
          { key: 'unit', label: t('المكان', 'Place'), kind: 'text', phone: 'fact', value: (job) => job.unit ?? job.building ?? '—' },
          { key: 'status', label: t('المرحلة', 'Stage'), kind: 'status', phone: 'chip', value: (job) => { const stage = repairStage(job); return { label: stage === 'done' || stage === 'cancelled' ? word(REQUEST_STATUS, String(job.status), isAr) : t(...REPAIR_STAGE_WORDS[stage]), tone: stage === 'done' ? 'success' : stage === 'cancelled' ? 'quiet' : 'sand' }; } },
          { key: 'amount', label: t('المبلغ (ر.س)', 'Amount (SAR)'), kind: 'money', phone: 'number', render: (job) => <bdi>{plainAmount(job.amount) ?? '—'}</bdi> },
          { key: 'completed_at', label: t('الإنجاز', 'Finished'), kind: 'date', phone: 'fact', render: (job) => job.completed_at ? pmDay(job.completed_at, language) : '—' },
        ]} />
        {bills ? <>
          <h3>{t('فواتيره', 'Their bills')}</h3>
          <p className="pm-standard__note riyal-label">{t('غير مدفوع من المرحّل (ر.س)', 'Unpaid on posted bills (SAR)')}: <bdi>{plainAmount(bills.unpaid) ?? '—'}</bdi></p>
          <DataList<R> rows={rows(bills.rows)} getHref={canFinance ? (bill) => returnHref(pmLinks.bill(bill.id)) : undefined} empty={{ text: t('لا فواتير لهذا المقاول.', 'No bills for this contractor.') }} columns={[
            { key: 'description', label: t('الفاتورة', 'Bill'), kind: 'text', primary: true, phone: 'title' },
            { key: 'bill_date', label: t('التاريخ', 'Date'), kind: 'date', phone: 'fact', render: (b) => pmDay(b.bill_date, language) },
            { key: 'amount', label: t('المبلغ (ر.س)', 'Amount (SAR)'), kind: 'money', phone: 'number', render: (b) => <bdi>{plainAmount(b.amount) ?? '—'}</bdi> },
            { key: 'paid', label: t('مدفوع (ر.س)', 'Paid (SAR)'), kind: 'money', phone: 'fact', render: (b) => <bdi>{plainAmount(b.paid) ?? '—'}</bdi> },
            { key: 'status', label: t('الحالة', 'Status'), kind: 'status', phone: 'chip', value: (b) => ({ label: word(STATUS, String(b.status), isAr), tone: b.status === 'paid' ? 'success' : 'quiet' }) },
          ]} />
        </> : !can.money && <p className="pm-standard__note">{t('الفواتير والمبالغ تظهر لمن يملك صلاحية عرض مالية الأملاك.', 'Bills and amounts show to whoever may view Property finance.')}</p>}
        <h3>{t('المستندات', 'Documents')}</h3>
        <DataList<R> rows={rows(data.documents)} empty={{ text: t('لا مستندات عليه أو على أعماله.', 'No documents on them or their jobs.') }} columns={[
          { key: 'name', label: t('الملف', 'File'), kind: 'text', primary: true, phone: 'title' },
          { key: 'where', label: t('على', 'On'), kind: 'text', phone: 'fact', value: (d) => d.request_id ? String(rows(data.jobs).find((job) => job.id === d.request_id)?.title ?? t('طلب صيانة', 'A repair')) : t('المقاول', 'The contractor') },
          { key: 'added_at', label: t('أضيف', 'Added'), kind: 'date', phone: 'fact', render: (d) => pmDay(d.added_at, language) },
        ]} />
      </>}
    </ScreenState>
  </PmCard>;
}

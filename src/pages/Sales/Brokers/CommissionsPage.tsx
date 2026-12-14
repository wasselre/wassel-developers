/**
 * Sales → «العمولات» (docs/sales/brokers-and-collections.md): commissions created by
 * confirmed reservations, in the caller's scope, with totals from SQL. A person reviews the
 * basis before anyone can approve; who approves and who marks paid are separate permissions;
 * a paid commission whose deal was cancelled waits for a recorded decision. The database
 * refuses the rest (app_commission_list, app_commission_action, app_commission_review_action).
 *
 * On the design standard (SPEC L1): the title, the status totals as filters, the list with each commission's daily
 * actions on its row, and the decisions as sheets. Amounts are shown as SQL sends them; nothing is added up here.
 */
import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { BadgeCheck, Banknote, ClipboardCheck, Scale } from 'lucide-react';
import { ActionsMenu } from '@/components/ui/standard/ActionsMenu';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip, type StatusTone } from '@/components/ui/standard/Chips';
import { DataList, type DataColumn, type DataRow, type DataRowAction } from '@/components/ui/standard/DataList';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { FileAdder } from '@/components/ui/standard/FileAdder';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { StandardForm, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { icons } from '@/components/ui/standard/icons';
import { standardDirection } from '@/components/ui/standard/language';
import { ListControls, type ActiveFilter } from '@/components/ui/standard/ListControls';
import { Overlay } from '@/components/ui/standard/Overlay';
import { PageTop } from '@/components/ui/standard/PageTop';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { ScreenState } from '@/components/ui/standard/States';
import { searchMatches } from '@/components/ui/standard/search';
import { useListState } from '@/components/ui/standard/useListState';
import { useHas } from '@/lib/access/useAccess';
import {
  BrokersApiContext, cancelReasonText, COMMISSION_STATUSES, COMMISSION_STATUS_LABEL,
  type Commission, type CommissionStatus,
} from '@/lib/commerce/brokers';
import { dealStage, STAGE_LABEL } from '@/lib/deals/deals';
import { RECOVERY_OUTCOME_LABEL } from '@/lib/commerce/brokerPortal';
import { useUnitRefTitle } from '@/lib/projects/useUnitTitle';
import { BasisSheet, RecoverySheet } from './CommissionReview';
import {
  ChosenFile, FailureInView, Note, Num, ReasonSheet, dayLabel, moneyText, nextFailure, percentText, refusalText, riyadhToday, screenStatus, useLoad, useWords, type Failure,
} from './brokersStandard';

const TONE: Record<CommissionStatus, StatusTone> = { pending: 'sand', approved: 'sand', paid: 'success', cancelled: 'quiet' };
type Sheet = { kind: 'review' | 'pay' | 'cancel' | 'recovery' | 'details'; c: Commission };

interface CommissionRow extends DataRow { c: Commission }

/** Approved, and its deal has not reached the moment it may be paid. The database decides and refuses the payment too. */
const waitsForDeal = (c: Commission) => c.status === 'approved' && c.is_due === false;
const stageText = (c: Commission, isAr: boolean) => (c.deal ? STAGE_LABEL[dealStage(c.deal)][isAr ? 0 : 1] : '');

/** Narrower than this (a tablet, or beside the side menu) the table would cut off a row's actions. */
const ROOMY_WIDTH = 1000;
/** Narrower than this (a tablet beside the side menu, folded or open) a row is one column: its facts, then its actions. */
const ONE_COLUMN_WIDTH = 780;
/** Whether the page itself, not the window, is narrower than the full table needs (as the clients list does). */
function useTightPage() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(ROOMY_WIDTH);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => setWidth(element.getBoundingClientRect().width);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width < ROOMY_WIDTH, width < ONE_COLUMN_WIDTH] as const;
}

export default function CommissionsPage() {
  const { lang, isAr, t } = useWords();
  const narrow = useNarrowScreen();
  const [pageRef, tightPage, crampedPage] = useTightPage();
  const tight = tightPage && !narrow;
  const cramped = crampedPage && !narrow;
  const api = useContext(BrokersApiContext);
  const canApprove = useHas('brokers', 'brokerage.commissions.approve');
  const canPay = useHas('brokers', 'brokerage.commissions.pay');
  const canCancel = useHas('brokers', 'brokerage.commissions.cancel');
  const canReview = useHas('brokers', 'brokerage.commissions.review');
  const canRecover = useHas('brokers', 'brokerage.commissions.recovery');
  const list = useListState('commissions', { extras: ['status', 'project', 'broker'], pageSize: 50 });
  const filters = { status: (list.extras.status ?? '') as '' | CommissionStatus | 'recovery', project: list.extras.project ?? '', broker: list.extras.broker ?? '' };
  const { data, failure, loading, reload } = useLoad(() => api.commissions(filters), [api, filters.status, filters.project, filters.broker]);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [acting, setActing] = useState('');
  const [actFailure, setActFailure] = useState<Failure | null>(null);
  const [done, setDone] = useState('');
  const [closed, setClosed] = useState(0);
  // U5: after «اعتماد» the row's next action takes focus, but only while focus is on the page itself (wave 2 lesson 1).
  const focusAfter = useRef('');
  useEffect(() => {
    const name = focusAfter.current;
    if (!name || !data) return;
    focusAfter.current = '';
    const active = document.activeElement;
    if (active && active !== document.body && active !== document.documentElement) return;
    [...document.querySelectorAll<HTMLElement>('.standard-data-list button, .standard-data-list a')].find((el) => el.getAttribute('aria-label') === name)?.focus();
  }, [data]);
  const setStatus = (s: '' | CommissionStatus | 'recovery') => list.setExtra('status', filters.status === s ? '' : s);
  const changed = (words: string) => { setSheet(null); setDone(words); void reload().catch(() => undefined); };
  const approve = async (c: Commission) => {
    if (acting) return;
    setActing(c.id); setDone('');
    try {
      await api.commissionAction('approve', c.id); setActFailure(null);
      changed(t(`اعتُمدت العمولة لـ${c.broker.name}.`, `The commission for ${c.broker.name} was approved.`));
      focusAfter.current = `${t('تسجيل الصرف', 'Mark paid')} · ${c.broker.name} · ${c.client.name ?? ''}`;
    }
    catch (error) { setActFailure((f) => nextFailure(f, refusalText(error, isAr))); }
    finally { setActing(''); }
  };
  const units = useUnitRefTitle(isAr);
  const commissions = data?.commissions ?? [];
  const rows: CommissionRow[] = commissions
    .filter((c) => !list.search.trim() || searchMatches(list.search, c.broker.name, c.client.name ?? '', c.project.name ?? '', units.search(c.unit)))
    .map((c) => ({ id: c.id, c }));
  const brokerOptions = (data?.brokers ?? []).map((b) => ({ value: b.id, label: b.name }));
  const projectOptions = (data?.projects ?? []).map((p) => ({ value: p.id, label: p.name ?? p.id }));
  const extraFilters: ActiveFilter[] = [
    filters.status && { key: 'status', label: filters.status === 'recovery' ? t('بانتظار قرار', 'Waiting for a decision') : COMMISSION_STATUS_LABEL[filters.status][isAr ? 0 : 1], onRemove: () => list.setExtra('status', '') },
    filters.project && { key: 'project', label: `${t('المشروع', 'Project')}: ${projectOptions.find((p) => p.value === filters.project)?.label ?? ''}`, onRemove: () => list.setExtra('project', '') },
    filters.broker && { key: 'broker', label: `${t('الوسيط', 'Broker')}: ${brokerOptions.find((b) => b.value === filters.broker)?.label ?? ''}`, onRemove: () => list.setExtra('broker', '') },
  ].filter((f): f is ActiveFilter => Boolean(f));

  /** The line a person needs on the row (C8): what it waits for, or how it ended. */
  const note = (c: Commission): string => {
    if (c.recovery_status === 'needed') return t('المبلغ المصروف ينتظر قراراً', 'The money paid waits for a decision');
    // BW-6: what the commission waits for, in the order of its steps.
    if (c.status === 'pending' && !c.basis_reviewed_at) return t('الاعتماد ينتظر مراجعة الأساس', 'Approval waits for the basis review');
    if (c.status === 'pending') return t('ينتظر الاعتماد', 'Waits for approval');
    if (waitsForDeal(c)) return t('تنتظر الإفراغ', 'Waits for the title transfer');
    if (c.status === 'approved') return t('ينتظر الصرف', 'Waits for payment');
    if (c.status === 'paid') return `${t('صُرفت يوم', 'Paid on')} ${dayLabel(c.paid_on, lang)}${c.payment_reference ? ` · ${c.payment_reference}` : ''}`;
    if (c.status === 'cancelled' && c.cancel_reason) return `${t('سبب الإلغاء', 'Cancelled because')}: ${cancelReasonText(c.cancel_reason, isAr)}`;
    return '';
  };
  const chip = (c: Commission) => <StatusChip tone={c.recovery_status === 'needed' ? 'danger' : TONE[c.status]}>{COMMISSION_STATUS_LABEL[c.status][isAr ? 0 : 1]}</StatusChip>;
  // On a tight page the status sits with what the commission waits for, so the actions have their room.
  const columns: DataColumn<CommissionRow>[] = [
    { key: 'broker', label: t('الوسيط', 'Broker'), kind: 'text', primary: true, phone: 'title', value: (r) => r.c.broker.name,
      render: (r) => <span className="brokers-cell"><span>{r.c.broker.name}</span>
        <span className="brokers-cell__sub">{[r.c.client.name, r.c.project.name, units.title(r.c.unit)].filter(Boolean).join(' · ')}</span></span> },
    { key: 'amount', label: t('العمولة', 'Commission'), kind: 'text', phone: 'fact', value: (r) => moneyText(r.c.amount, lang),
      render: (r) => <span className="brokers-cell"><Num>{moneyText(r.c.amount, lang)}</Num>
        <span className="brokers-cell__sub"><Num>{`${percentText(r.c.percent)} ${t('من', 'of')} ${moneyText(r.c.deal_value, lang)}`}</Num></span></span> },
    { key: 'note', label: t('ما تنتظره', 'What it waits for'), kind: 'text', phone: 'fact', value: (r) => note(r.c),
      // The deal's stage sits under what the commission waits for: a column of its own pushed the actions off a tablet.
      render: (r) => <span className="brokers-cell">{tight && chip(r.c)}<Num>{note(r.c) || '—'}</Num>
        {stageText(r.c, isAr) && <span className="brokers-cell__sub">{`${t('مرحلة الصفقة', 'Deal stage')}: ${stageText(r.c, isAr)}`}</span>}</span> },
    ...(tight ? [] : [{ key: 'status', label: t('الحالة', 'Status'), kind: 'status' as const, phone: 'chip' as const, value: (r: CommissionRow) => ({ label: COMMISSION_STATUS_LABEL[r.c.status][isAr ? 0 : 1], tone: TONE[r.c.status] }), render: (r: CommissionRow) => chip(r.c) }]),
  ];
  const rowActions = (r: CommissionRow): DataRowAction[] => {
    const c = r.c;
    const reviewed = !!c.basis_reviewed_at;
    const name = `${c.broker.name} · ${c.client.name ?? ''}`;
    const out: DataRowAction[] = [];
    if (c.status === 'pending' && canReview) out.push({ key: 'review', label: `${reviewed ? t('مراجعة مرة أخرى', 'Review again') : t('مراجعة الأساس', 'Review the basis')} · ${name}`, text: reviewed ? t('مراجعة مرة أخرى', 'Review again') : t('مراجعة الأساس', 'Review the basis'), icon: reviewed ? undefined : <ClipboardCheck aria-hidden="true" size={18} />, opensDialog: true, next: !reviewed, onClick: () => setSheet({ kind: 'review', c }) });
    if (c.status === 'pending' && canApprove && reviewed) out.push({ key: 'approve', label: `${t('اعتماد', 'Approve')} · ${name}`, text: acting === c.id ? t('جارٍ الاعتماد…', 'Approving…') : t('اعتماد', 'Approve'), icon: <BadgeCheck aria-hidden="true" size={18} />, next: true, onClick: () => { void approve(c); } });
    if (c.status === 'approved' && canPay) out.push({ key: 'pay', label: `${t('تسجيل الصرف', 'Mark paid')} · ${name}`, text: t('تسجيل الصرف', 'Mark paid'), icon: <Banknote aria-hidden="true" size={18} />, opensDialog: true, next: true,
      disabledReason: waitsForDeal(c) ? t('بعد الإفراغ', 'After the title transfer') : undefined, onClick: () => setSheet({ kind: 'pay', c }) });
    if (c.recovery_status === 'needed' && canRecover) out.push({ key: 'recovery', label: `${t('اتخاذ القرار', 'Decide')} · ${name}`, text: t('اتخاذ القرار', 'Decide'), icon: <Scale aria-hidden="true" size={18} />, opensDialog: true, next: true, onClick: () => setSheet({ kind: 'recovery', c }) });
    if ((c.status === 'pending' || c.status === 'approved') && canCancel) out.push({ key: 'cancel', label: `${t('إلغاء', 'Cancel')} · ${name}`, text: t('إلغاء', 'Cancel'), opensDialog: true, onClick: () => setSheet({ kind: 'cancel', c }) });
    return out;
  };
  const anyActions = canReview || canApprove || canPay || canCancel || canRecover;
  // A tight page: the next step as a button and the rest in one menu, so none is cut off (owner UI rule 11).
  const tightActions = (r: CommissionRow, actions = rowActions(r)) => {
    const main = actions.find((a) => a.next) ?? actions[0];
    const rest = actions.filter((a) => a !== main);
    return <span className="brokers-tight-actions" data-tight-actions="">
      {main && <Button tone="secondary" icon={main.icon} aria-label={main.label} aria-haspopup={main.opensDialog ? 'dialog' : undefined} disabledReason={main.disabledReason} onClick={() => main.onClick?.()}>{main.text ?? main.label}</Button>}
      {rest.length > 0 && <ActionsMenu compact label={t('المزيد', 'More')} ariaLabel={t(`إجراءات أخرى لـ${r.c.broker.name} · ${r.c.client.name ?? ''}`, `More actions for ${r.c.broker.name} · ${r.c.client.name ?? ''}`)}
        items={rest.map((a) => ({ key: a.key, label: typeof a.text === 'string' ? a.text : a.label, disabledReason: a.disabledReason, onClick: () => a.onClick?.() }))} />}
    </span>;
  };
  if (tight && !cramped && anyActions) columns.push({ key: 'rowActions', label: t('إجراءات', 'Actions'), kind: 'text', value: () => '', render: (r) => tightActions(r) });
  // The row itself is not a button here, because its actions are inside it: «التفاصيل» opens it instead.
  const withDetails = (r: CommissionRow): DataRowAction[] => [...rowActions(r), { key: 'details', label: `${t('التفاصيل', 'Details')} · ${r.c.broker.name} · ${r.c.client.name ?? ''}`, text: t('التفاصيل', 'Details'), opensDialog: true, onClick: () => setSheet({ kind: 'details', c: r.c }) }];
  const oneColumn: DataColumn<CommissionRow>[] = [{ key: 'broker', label: t('العمولة', 'Commission'), kind: 'text', primary: true, value: (r) => r.c.broker.name,
    render: (r) => <span className="brokers-one-column">{columns.map((c) => <span key={c.key}>{c.render?.(r)}</span>)}{tightActions(r, withDetails(r))}</span> }];

  return (
    <div ref={pageRef} className={`brokers-screen${narrow ? ' brokers-screen--phone' : ''}`} dir={standardDirection(lang)} role="region" aria-label={t('العمولات', 'Commissions')}>
      <PageTop refresh={{ onClick: () => { void reload().catch(() => undefined); }, busy: loading }} title={t('العمولات', 'Commissions')} count={data ? commissions.length : undefined}
        help={{ topic: t('العمولات', 'Commissions'), content: <p>{t('تُنشأ عند تأكيد حجز عميل مسجّل، من قيمة الصفقة.', 'Created from the deal value when a reservation is confirmed for a registered client.')}</p> }} phone={narrow} />
      <ScreenState
        status={screenStatus(data, failure)}
        loading={{ variant: 'list', label: t('جارٍ التحميل…', 'Loading…') }}
        failed={{ message: failure?.message ?? '', attempt: failure?.attempt ?? 1, onRetry: () => reload() }}
      >
        <div className="brokers-screen">
          <div className="brokers-totals" role="group" aria-label={t('حالات العمولة', 'Commission statuses')}>
            {COMMISSION_STATUSES.map((s) => <button key={s} type="button" className="brokers-total" aria-pressed={filters.status === s} onClick={() => setStatus(s)}
              aria-label={`${COMMISSION_STATUS_LABEL[s][isAr ? 0 : 1]}: ${data?.totals[s]?.count ?? 0} · ${moneyText(data?.totals[s]?.amount ?? 0, lang)}`}>
              <span className="brokers-total__label"><Num>{`${COMMISSION_STATUS_LABEL[s][isAr ? 0 : 1]} · ${data?.totals[s]?.count ?? 0}`}</Num></span>
              <span className="brokers-total__amount"><Num>{moneyText(data?.totals[s]?.amount ?? 0, lang)}</Num></span>
            </button>)}
          </div>
          {(data?.recovery_needed ?? 0) > 0 && <button type="button" className="brokers-recovery" aria-pressed={filters.status === 'recovery'} onClick={() => setStatus('recovery')}>
            <Scale aria-hidden="true" size={18} /><Num>{t(`${data?.recovery_needed} عمولة مصروفة أُلغيت صفقتها بانتظار قرار`, `${data?.recovery_needed} paid commission(s) on cancelled deals wait for a decision`)}</Num>
          </button>}
          <div className="brokers-filter"><ListControls views={[]} activeView="" onViewChange={() => undefined} search={list.search} onSearchChange={list.setSearch}
            searchLabel={t('بحث في العمولات', 'Search commissions')} searchPlaceholder={t('الوسيط أو العميل أو المشروع أو الوحدة', 'Broker, client, project or unit')}
            quickFilters={[]} activeFilters={list.filters} onActiveFiltersChange={list.setFilters} extraFilters={extraFilters}
            moreFiltersLabel={t('المشروع والوسيط', 'Project and broker')}
            moreFilters={<div className="brokers-sheet">
              <SearchPicker label={t('المشروع', 'Project')} options={[{ value: '', label: t('كل المشاريع', 'All projects') }, ...projectOptions]} value={filters.project} recentKey="sales-brokers-project" onChange={(v) => list.setExtra('project', v)} />
              <SearchPicker label={t('الوسيط', 'Broker')} options={[{ value: '', label: t('كل الوسطاء', 'All brokers') }, ...brokerOptions]} value={filters.broker} recentKey="sales-brokers-broker" onChange={(v) => list.setExtra('broker', v)} />
            </div>}
            resultCount={rows.length} onClearFilters={list.clear} /></div>
          {done && !actFailure && <p role="status" className="brokers-note brokers-note--success">{done}</p>}
          {actFailure && <FailureInView failure={actFailure} onClose={() => setActFailure(null)} />}
          {failure && data && failure.attempt !== closed && (
            <FailureBanner message={failure.message} attempt={failure.attempt} onRetry={() => reload()} onClose={() => setClosed(failure.attempt)} />
          )}
          <div className={cramped ? 'brokers-one-column-list' : undefined}><DataList rows={rows} columns={cramped ? oneColumn : columns} total={rows.length} filtered={list.filtered} resetKey={list.resetKey} limit={list.limit} onLimitChange={list.setLimit}
            onOpen={cramped ? undefined : (r) => setSheet({ kind: 'details', c: r.c })}
            rowActions={anyActions && !tight ? rowActions : undefined} rowActionsLabel={t('إجراءات', 'Actions')}
            quietRow={(r) => r.c.status === 'cancelled'}
            empty={{ text: t('لا توجد عمولات في هذا العرض.', 'No commissions in this view.') }} /></div>
        </div>
      </ScreenState>
      {sheet?.kind === 'details' && <DetailsSheet c={sheet.c} onClose={() => setSheet(null)} />}
      {sheet?.kind === 'review' && <BasisSheet commissionId={sheet.c.id} title={sheet.c.broker.name} onClose={() => setSheet(null)} onDone={() => changed(t('رُوجع أساس العمولة.', 'The commission’s basis was reviewed.'))} />}
      {sheet?.kind === 'recovery' && <RecoverySheet commissionId={sheet.c.id} title={sheet.c.broker.name} onClose={() => setSheet(null)} onDone={() => changed(t('سُجّل القرار.', 'The decision was recorded.'))} />}
      {sheet?.kind === 'pay' && <PaySheet c={sheet.c} onClose={() => setSheet(null)} onDone={() => changed(t('سُجّل الصرف.', 'The payment was recorded.'))} />}
      <ReasonSheet open={sheet?.kind === 'cancel'} title={`${t('إلغاء العمولة', 'Cancel the commission')} · ${sheet?.c.broker.name ?? ''}`}
        label={t('سبب إلغاء العمولة', 'Why is this commission cancelled?')} action={t('إلغاء العمولة', 'Cancel the commission')}
        consequence={t('تُلغى هذه العمولة ولا يمكن إعادتها؛ تبقى في السجل مع السبب.', 'This commission is cancelled and cannot be brought back; it stays on record with the reason.')}
        onSubmit={async (reason) => { if (!sheet) return; await api.commissionAction('cancel', sheet.c.id, { reason }); changed(t('أُلغيت العمولة.', 'The commission was cancelled.')); }}
        onClose={() => setSheet(null)} />
    </div>
  );
}

/** Everything recorded on one commission (C8), as the old row's lines said it. */
function DetailsSheet({ c, onClose }: { c: Commission; onClose: () => void }) {
  const { lang, isAr, t } = useWords();
  const { title: unitName } = useUnitRefTitle(isAr);
  const api = useContext(BrokersApiContext);
  const [openFailure, setOpenFailure] = useState<Failure | null>(null);
  const openReceipt = (id: string) => { void api.openReceipt(id).then(() => setOpenFailure(null)).catch((error) => setOpenFailure((f) => nextFailure(f, refusalText(error, isAr, 'load')))); };
  const reviewed = !!c.basis_reviewed_at;
  const closedAfterPaying = c.status === 'paid' && (c.reservation_status === 'cancelled' || c.reservation_status === 'expired');
  const reviewLine = reviewed ? `${t('راجع الأساس', 'Basis reviewed by')} ${c.basis_reviewed_by ?? '—'} ${t('في', 'on')} ${dayLabel(c.basis_reviewed_at, lang)}`
    + `${c.original_percent !== null && c.original_percent !== undefined ? ` · ${t('صُحّحت النسبة من', 'percent corrected from')} ${percentText(c.original_percent)}` : ''}`
    + `${c.original_deal_value !== null && c.original_deal_value !== undefined && Number(c.original_deal_value) !== Number(c.deal_value) ? ` · ${t('القيمة الأصلية', 'original value')} ${moneyText(c.original_deal_value, lang)}` : ''}`
    + `${c.basis_review?.reason ? ` · ${c.basis_review.reason}` : ''}` : '';
  return (
    <Overlay open onClose={onClose} title={`${c.broker.name} · ${COMMISSION_STATUS_LABEL[c.status][isAr ? 0 : 1]}`} secondary={{ label: t('إغلاق', 'Close'), onClick: onClose }}>
      <div className="brokers-sheet">
        <p className="brokers-card__meta">{[c.client.name, c.project.name, unitName(c.unit)].filter(Boolean).join(' · ')}</p>
        <p className="brokers-sheet__consequence"><Num>{`${moneyText(c.amount, lang)} · ${percentText(c.percent)} ${t('من', 'of')} ${moneyText(c.deal_value, lang)}`}</Num></p>
        {openFailure && <FailureInView failure={openFailure} onClose={() => setOpenFailure(null)} />}
        {stageText(c, isAr) && <Note>{`${t('مرحلة الصفقة', 'Deal stage')}: ${stageText(c, isAr)}`}</Note>}
        {waitsForDeal(c) && <Note tone="warn">{t('معتمدة، وتُصرف بعد اكتمال الإفراغ.', 'Approved. It can be paid once the title transfer is done.')}</Note>}
        {c.payment_receipt_file_id && <div className="brokers-toolbar"><Button tone="secondary" icon={<icons.fileText />} onClick={() => openReceipt(String(c.payment_receipt_file_id))}>{t('إيصال الصرف', 'Payment receipt')}</Button></div>}
        {c.status === 'paid' && <Note><Num>{`${t('صُرفت يوم', 'Paid on')} ${dayLabel(c.paid_on, lang)}${c.payment_reference ? ` · ${c.payment_reference}` : ''}`}</Num></Note>}
        {c.status === 'cancelled' && c.cancel_reason && <Note>{t('سبب الإلغاء', 'Cancelled because')}: {cancelReasonText(c.cancel_reason, isAr)}</Note>}
        {c.status === 'pending' && !reviewed && <Note tone="warn">{t('لم يُراجع أساس هذه العمولة بعد؛ الاعتماد ينتظر المراجعة.', 'This commission’s basis has not been reviewed yet; approval waits for it.')}</Note>}
        {reviewed && <Note><Num>{reviewLine}</Num></Note>}
        {(c.approved_by || c.paid_by) && <Note>{[c.approved_by && `${t('اعتمدها', 'Approved by')} ${c.approved_by}`, c.paid_by && `${t('صرفها', 'paid by')} ${c.paid_by}`].filter(Boolean).join(' · ')}</Note>}
        {c.recovery_status === 'needed' && <Note tone="danger">{t('أُلغي الحجز أو انتهى بعد صرف هذه العمولة. المبلغ المصروف ينتظر قراراً: يُسترد من الوسيط أو يبقى مصروفاً.', 'The reservation was cancelled or expired after this commission was paid. The money paid waits for a decision: recover it from the broker, or keep it paid.')}</Note>}
        {c.recovery_status === 'resolved' && c.recovery_outcome && <Note><Num>{`${t('القرار', 'Decision')}: ${RECOVERY_OUTCOME_LABEL[c.recovery_outcome][isAr ? 0 : 1]} · ${c.recovery_reviewed_by ?? '—'} · ${dayLabel(c.recovery_reviewed_at, lang)}${c.recovery_note ? ` · ${c.recovery_note}` : ''}`}</Num></Note>}
        {closedAfterPaying && !c.recovery_status && <Note tone="warn">{t('أُلغي الحجز أو انتهى بعد صرف هذه العمولة. راجعها مع الوسيط.', 'The reservation was cancelled or expired after this commission was paid. Review it with the broker.')}</Note>}
      </div>
    </Overlay>
  );
}

function PaySheet({ c, onClose, onDone }: { c: Commission; onClose: () => void; onDone: () => void }) {
  const { isAr, t } = useWords();
  const api = useContext(BrokersApiContext);
  const form = useStandardForm();
  const [paidOn, setPaidOn] = useState(riyadhToday());
  const [reference, setReference] = useState('');
  const [receipt, setReceipt] = useState<File | null>(null);
  // A refused payment keeps the file that already went up, so trying again does not send it twice.
  const sent = useRef<{ file: File; id: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const submit = async () => {
    if (busy || !form.check()) return;
    setBusy(true);
    try {
      if (receipt && sent.current?.file !== receipt) sent.current = { file: receipt, id: await api.uploadReceipt(receipt) };
      await api.commissionAction('pay', c.id, { paid_on: paidOn, reference: reference.trim(), ...(receipt && sent.current ? { receipt_file_id: sent.current.id } : {}) });
      setFailure(null); onDone();
    }
    catch (error) { setFailure((f) => nextFailure(f, refusalText(error, isAr))); }
    finally { setBusy(false); }
  };
  return (
    <Overlay open onClose={() => { if (!busy) onClose(); }} title={`${t('تسجيل الصرف', 'Mark paid')} · ${c.broker.name}`} closeBlocked={busy}
      primary={{ label: t('تأكيد الصرف', 'Confirm payment'), busy, onClick: () => submit() }}
      secondary={{ label: t('إلغاء', 'Cancel'), onClick: () => { if (!busy) onClose(); } }}>
      <StandardForm form={form} className="brokers-sheet" onSubmit={() => { void submit(); }}>
        {failure && <FailureInView failure={failure} onClose={() => setFailure(null)} />}
        <DatePicker label={t('تاريخ الصرف', 'Paid on')} value={paidOn} allowPast max={riyadhToday()} onChange={setPaidOn} />
        <TextField label={t('رقم الحوالة أو المرجع', 'Transfer number or reference')} value={reference} maxLength={120} onChange={setReference} dir="auto" disabled={busy}
          validate={(v) => (!receipt && !v.trim() ? t('اكتب مرجع الصرف أو أرفق الإيصال.', 'Write the payment reference or attach the receipt.') : undefined)} />
        {receipt ? <ChosenFile file={receipt} onRemove={() => { if (!busy) setReceipt(null); }} />
          : <FileAdder label={t('أو أرفق إيصال الصرف', 'Or attach the payment receipt')} multiple={false} accept="application/pdf,image/*"
            hint={t('أو أرفق إيصال الصرف', 'Or attach the payment receipt')} disabledReason={busy ? t('جارٍ التسجيل…', 'Recording…') : undefined} onAdd={(f) => setReceipt(f[0] ?? null)} />}
      </StandardForm>
    </Overlay>
  );
}

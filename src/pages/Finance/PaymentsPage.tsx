/**
 * Finance → «المدفوعات»: posted bills to request payment for, requests waiting for a second person's
 * approval, and approved payments waiting for the bank's or accounting system's evidence. Wassel never
 * moves money: the payment leaves the bank, and its evidence is recorded here (app_fin_payment_*).
 * On the design standard as a list (SPEC L1): three saved views, search and chips, blocked items first; the daily
 * actions sit on each row and open their pop-up (L5). The database decides every step.
 */
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, FileText, RefreshCw, Send, X } from 'lucide-react';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { DataList, type DataColumn, type DataRow, type DataRowAction } from '@/components/ui/standard/DataList';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { StandardForm, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { ListControls } from '@/components/ui/standard/ListControls';
import { Num } from '@/components/ui/standard/Num';
import { Overlay } from '@/components/ui/standard/Overlay';
import { PageTop } from '@/components/ui/standard/PageTop';
import { ScreenState, type ScreenStatus } from '@/components/ui/standard/States';
import { standardDirection } from '@/components/ui/standard/language';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { searchMatches } from '@/components/ui/standard/search';
import { useListState } from '@/components/ui/standard/useListState';
import { useCanAccessPage } from '@/hooks/usePermission';
import { finRequestKey, type PayableBill, type PaymentRequest, type Payments } from '@/lib/finance/api';
import { BILL_STATUS, PAYMENT_STATUS, word } from '@/lib/finance/labels';
import { ALSO_ON_PARTIES_WORDS, ibanForDisplay } from '@/lib/parties/api';
import { nameOf, personName, useFinApi, useFinLoad } from './parts';
import { BILL_TONE, costLine, Facts, FileBox, NoteLine, PAYMENT_TONE, ReasonDialog, Refused, amountNumber, dayLine, isNoAccess, riyadhDay, sar, useAction, useLang } from './standardFinance';

type Can = Payments['can'];
type Dialog = { kind: 'details' | 'approve' | 'reject' | 'record' | 'cancel'; id: string } | { kind: 'request' | 'bill'; id: string } | null;
type View = 'pay' | 'open' | 'history';

const isOpen = (r: PaymentRequest) => r.status === 'requested' || r.status === 'approved';

/** Why a request cannot move now (legal hold, unverified account), for the red edge and its reason (L1.3). */
function requestBlocked(r: PaymentRequest, isAr: boolean): string | undefined {
  if (!isOpen(r)) return undefined;
  if (r.legal_hold) return isAr ? 'إيقاف قانوني: ينتظر رفعه من القسم القانوني.' : 'Legal hold: waiting for Legal to lift it.';
  if (!r.bank_still_verified) return isAr ? 'الحساب البنكي لم يعد متحققاً منه.' : 'The bank account is no longer verified.';
  return undefined;
}

function billBlocked(b: PayableBill, isAr: boolean): string | undefined {
  if (b.legal_hold) return isAr ? 'على المورد إيقاف قانوني.' : 'Legal holds this supplier.';
  if (!b.has_verified_bank) return isAr ? 'لا حساب بنكي متحقق منه للمورد؛ أضفه في قسم المستفيدين ويتحقق منه زميل.' : 'The supplier has no verified bank account; add it under Payees and a colleague verifies it.';
  return undefined;
}

/** Who may do what to one request, exactly as the old card decided (B7). */
function requestActions(r: PaymentRequest, can: Can) {
  const mine = r.requested_by?.id === can.me;
  const blocked = r.legal_hold || !r.bank_still_verified;
  return {
    mine,
    blocked,
    approve: can.on && r.status === 'requested' && can.approve && !mine,
    reject: can.on && r.status === 'requested' && can.approve && !mine,
    record: can.on && r.status === 'approved' && can.record,
    cancel: can.on && isOpen(r) && (can.request || can.approve),
    canCancel: can.request || can.approve,
  };
}

interface RequestRow extends DataRow { r: PaymentRequest }
interface BillRowItem extends DataRow { b: PayableBill }

function RequestDetails({ r, can, onAct }: { r: PaymentRequest; can: Can; onAct: (kind: 'approve' | 'reject' | 'record' | 'cancel') => void }) {
  const api = useFinApi(); const { lang, isAr, t } = useLang();
  const a = requestActions(r, can);
  const cost = costLine(r.bill, lang);
  const blockedReason = r.legal_hold ? t('على الطلب إيقاف قانوني.', 'A legal hold is on this request.') : t('الحساب البنكي لم يعد متحققاً منه.', 'The bank account is no longer verified.');
  return <div className="fin-std__dialog">
    <div className="fin-std__row"><StatusChip tone={PAYMENT_TONE[r.status]}>{word(PAYMENT_STATUS, r.status, isAr)}</StatusChip>
      {r.legal_hold && <StatusChip tone="danger">{t('إيقاف قانوني', 'Legal hold')}</StatusChip>}</div>
    <Facts items={[
      [t('المبلغ', 'Amount'), <strong key="a"><Num>{sar(r.amount, lang)}</Num></strong>],
      [t('الفاتورة', 'Bill'), <><Num>{r.bill.ref}</Num> · {nameOf(r.bill.supplier, isAr)}</>],
      r.bank && [t('الحساب البنكي', 'Bank account'), <>{r.bank.bank_name} · {r.bank.account_name} · <Num>{ibanForDisplay(r.bank.iban)}</Num></>],
      [t('طلبه', 'Requested by'), <>{personName(r.requested_by, isAr)} · {dayLine(r.requested_at, lang)}</>],
      r.decided_by && [r.status === 'rejected' ? t('رفضه', 'Rejected by') : t('اعتمده', 'Approved by'), personName(r.decided_by, isAr)],
      r.decision_reason && [t('السبب', 'Reason'), r.decision_reason],
      r.note && [t('ملاحظة', 'Note'), r.note],
      r.payment && [t('سُدّد', 'Paid'), <>{dayLine(r.payment.paid_on, lang)} · <Num>{r.payment.reference}</Num></>],
    ]} />
    {r.bank && !r.bank_still_verified && <NoteLine tone="danger">{t('لم يعد متحققاً منه', 'no longer verified')}</NoteLine>}
    {cost && <NoteLine>{cost.text}</NoteLine>}
    {(r.bank?.also_on_parties?.length ?? 0) > 0 && <NoteLine>{ALSO_ON_PARTIES_WORDS[isAr ? 0 : 1]} ({(r.bank?.also_on_parties ?? []).map((x) => nameOf(x, isAr)).join(isAr ? '، ' : ', ')})</NoteLine>}
    {r.payment?.evidence_file_id && <div><Button tone="secondary" icon={<FileText />} onClick={() => void api.openFile(r.payment!.evidence_file_id!)}>{t('الإثبات', 'Evidence')}</Button></div>}
    {can.on && r.status === 'requested' && can.approve && a.mine && <p className="fin-std__meta">{t('طلبتَ هذا السداد بنفسك، فيعتمده زميل.', 'You asked for this payment, so a colleague approves it.')}</p>}
    {a.record && r.legal_hold && <NoteLine tone="danger">{a.canCancel
      ? t('انتظر حتى يرفع القسم القانوني الإيقاف، أو ألغِ هذا الطلب.', 'Wait until Legal lifts the hold, or cancel this request.')
      : t('انتظر حتى يرفع القسم القانوني الإيقاف، أو اطلب ممن طلب السداد أو اعتمده إلغاءه.', 'Wait until Legal lifts the hold, or ask the requester or approver to cancel this request.')}</NoteLine>}
    {a.record && !r.legal_hold && !r.bank_still_verified && <NoteLine tone="danger">{a.canCancel
      ? t('ألغِ هذا الطلب، واطلب التحقق من الحساب، ثم اطلب السداد من جديد.', 'Cancel this request, have the account verified, then ask again.')
      : t('اطلب ممن طلب السداد أو اعتمده إلغاء هذا الطلب؛ ويُطلب السداد من جديد بعد التحقق من الحساب.', 'Ask the requester or approver to cancel this request; payment is asked for again once the account is verified.')}</NoteLine>}
    {(a.approve || a.reject || a.record || a.cancel) && <div className="fin-std__row">
      {a.approve && <Button tone="secondary" icon={<Check />} disabledReason={a.blocked ? blockedReason : undefined} onClick={() => onAct('approve')}>{t('اعتماد', 'Approve')}</Button>}
      {a.reject && <Button tone="secondary" icon={<X />} onClick={() => onAct('reject')}>{t('رفض', 'Reject')}</Button>}
      {a.record && <Button tone="secondary" disabledReason={a.blocked ? blockedReason : undefined} onClick={() => onAct('record')}>{t('تسجيل الإثبات', 'Record the evidence')}</Button>}
      {a.cancel && <Button tone="quiet" onClick={() => onAct('cancel')}>{t('إلغاء الطلب', 'Cancel request')}</Button>}
    </div>}
  </div>;
}

function RequestDialog({ bill, open, onClose, onDone }: { bill: PayableBill | null; open: boolean; onClose: () => void; onDone: (amount: string) => Promise<void> }) {
  const api = useFinApi(); const { lang, isAr, t } = useLang();
  const form = useStandardForm();
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [key, setKey] = useState('');
  const { busy, failure, run, clear } = useAction();
  useEffect(() => { if (open && bill) { setAmount(bill.askable); setNote(''); setKey(finRequestKey('payment')); clear(); } }, [open, bill?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!bill) return null;
  const submit = async () => {
    if (busy || !form.check()) return;
    if (await run(() => api.requestPayment(bill.id, amount, note || null, key))) await onDone(amount);
  };
  const cost = costLine(bill, lang);
  return <Overlay open={open} onClose={onClose} title={`${t('طلب السداد', 'Request payment')} · ${bill.ref}`} closeBlocked={busy}
    primary={{ label: t('طلب السداد', 'Request payment'), busy, onClick: submit }} secondary={{ label: t('إغلاق', 'Close'), onClick: onClose }}>
    <StandardForm form={form} className="fin-std__dialog" onSubmit={() => { void submit(); }}>
      <p className="fin-std__body">{nameOf(bill.supplier, isAr)} · {t('المتبقي', 'Outstanding')} <strong><Num>{sar(bill.outstanding, lang)}</Num></strong></p>
      <Refused text={failure.text} attempt={failure.attempt} onClose={clear} />
      <TextField label={t('المبلغ (ريال)', 'Amount (SAR)')} value={amount} onChange={setAmount} dir="ltr" inputMode="decimal" required
        hint={<>{t('يمكن طلب', 'Can be asked for')}: <Num>{sar(bill.askable, lang)}</Num>{cost?.below && <> · {t('تكلفة الصيانة المعتمدة', 'approved repair cost')}: <Num>{sar(bill.repair_cost_now, lang)}</Num></>}</>} />
      <TextField label={t('ملاحظة', 'Note')} value={note} onChange={setNote} maxLength={500} />
    </StandardForm>
  </Overlay>;
}

function RecordDialog({ request, open, onClose, onDone }: { request: PaymentRequest | null; open: boolean; onClose: () => void; onDone: (reference: string) => Promise<void> }) {
  const api = useFinApi(); const { lang, t } = useLang();
  const form = useStandardForm();
  const [paidOn, setPaidOn] = useState(riyadhDay());
  const [reference, setReference] = useState('');
  const [file, setFile] = useState<string | null>(null);
  const { busy, failure, run, clear } = useAction();
  useEffect(() => { if (open) { setPaidOn(riyadhDay()); setReference(''); setFile(null); clear(); } }, [open, request?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!request) return null;
  const submit = async () => {
    if (busy || !form.check() || !paidOn) return;
    if (await run(() => api.recordPayment(request.id, paidOn, reference, file))) await onDone(reference.trim());
  };
  return <Overlay open={open} onClose={onClose} title={`${t('تسجيل الإثبات', 'Record the evidence')} · ${request.ref}`} closeBlocked={busy}
    primary={{ label: t('تسجيل السداد', 'Record the payment'), busy, onClick: submit }} secondary={{ label: t('إغلاق', 'Close'), onClick: onClose }}>
    <StandardForm form={form} className="fin-std__dialog" onSubmit={() => { void submit(); }}>
      <p className="fin-std__body"><Num>{sar(request.amount, lang)}</Num> · {request.bank ? request.bank.account_name : '—'}</p>
      <Refused text={failure.text} attempt={failure.attempt} onClose={clear} />
      <DatePicker label={t('تاريخ السداد', 'Paid on')} value={paidOn} onChange={setPaidOn} allowPast max={riyadhDay()} />
      <TextField label={t('مرجع البنك أو النظام المحاسبي', 'Bank or accounting reference')} value={reference} onChange={setReference} maxLength={80} required
        validate={(v) => (v.trim().length >= 3 ? undefined : t('اكتب المرجع كما في البنك أو النظام المحاسبي (3 أحرف على الأقل).', 'Write the reference as the bank or accounting system shows it (at least 3 characters).'))} />
      <FileBox label={t('إشعار البنك (اختياري)', 'Bank advice (optional)')} fileId={file} onChange={setFile} />
    </StandardForm>
  </Overlay>;
}

export default function PaymentsPage() {
  const api = useFinApi(); const { lang, isAr, t } = useLang();
  const narrow = useNarrowScreen();
  const { data, error, loading, reload } = useFinLoad((a) => a.payments({}), []);
  const [failures, setFailures] = useState(0);
  useEffect(() => { if (error) setFailures((n) => n + 1); }, [error]);
  const list = useListState('pay', { filters: [] });
  const [dialog, setDialog] = useState<Dialog>(null);
  const approve = useAction();
  const can = data?.can;
  const requests = data?.requests ?? [];
  const openRequests = requests.filter(isOpen);
  const history = requests.filter((r) => !isOpen(r)).slice(0, 30);
  const payable = can?.request ? data?.payable ?? [] : [];
  const views: View[] = can?.request ? ['pay', 'open', 'history'] : ['open', 'history'];
  const fallbackView: View = openRequests.length > 0 || !payable.length ? 'open' : 'pay';
  const view: View = views.includes(list.view as View) ? (list.view as View) : fallbackView;
  const q = list.search;
  const legal = list.filters.includes('legal');
  const unverified = list.filters.includes('unverified');

  const requestRows: RequestRow[] = useMemo(() => (view === 'history' ? history : openRequests)
    .filter((r) => searchMatches(q, r.ref, r.bill.ref, r.bill.bill_number, nameOf(r.bill.supplier, true), nameOf(r.bill.supplier, false), r.bank?.account_name ?? ''))
    .filter((r) => (!legal || r.legal_hold) && (!unverified || !r.bank_still_verified))
    .map((r) => ({ id: r.id, r })), [view, data, q, legal, unverified]); // eslint-disable-line react-hooks/exhaustive-deps
  const billRows: BillRowItem[] = useMemo(() => payable
    .filter((b) => searchMatches(q, b.ref, b.bill_number, nameOf(b.supplier, true), nameOf(b.supplier, false)))
    .filter((b) => (!legal || b.legal_hold) && (!unverified || !b.has_verified_bank))
    .map((b) => ({ id: b.id, b })), [data, q, legal, unverified]); // eslint-disable-line react-hooks/exhaustive-deps

  const viewLabel: Record<View, string> = { pay: t('فواتير مرحّلة للسداد', 'Posted bills to pay'), open: t('طلبات قيد العمل', 'Requests in progress'), history: t('السجل', 'History') };
  const viewCount: Record<View, number> = { pay: payable.length, open: openRequests.length, history: history.length };
  const viewEmpty: Record<View, string> = {
    pay: t('لا فواتير مرحّلة بمبالغ متبقية.', 'No posted bills with anything outstanding.'),
    open: t('لا طلبات مفتوحة.', 'No open requests.'),
    history: t('ستظهر هنا الطلبات المسددة والمرفوضة والملغاة.', 'Paid, rejected and cancelled requests will appear here.'),
  };

  const requestColumns: DataColumn<RequestRow>[] = [
    { key: 'ref', label: t('الطلب', 'Request'), kind: 'text', primary: true, phone: 'title', value: (row) => row.r.ref,
      render: (row) => <span className="fin-std__cell"><Num>{row.r.ref}</Num><span className="fin-std__meta"><Num>{row.r.bill.ref}</Num></span>
        {/* F-5: why an approver sees no «اعتماد» on their own request. */}
        {can && can.on && row.r.status === 'requested' && can.approve && row.r.requested_by?.id === can.me
          && <span className="fin-std__meta">{t('طلبتَ هذا السداد بنفسك، فيعتمده زميل.', 'You asked for this payment, so a colleague approves it.')}</span>}</span> },
    { key: 'amount', label: t('المبلغ', 'Amount'), kind: 'money', phone: 'number', value: (row) => amountNumber(row.r.amount), render: (row) => <Num>{sar(row.r.amount, lang)}</Num> },
    { key: 'supplier', label: t('المورد', 'Supplier'), kind: 'text', phone: 'fact', value: (row) => nameOf(row.r.bill.supplier, isAr) },
    { key: 'bank', label: t('الحساب', 'Account'), kind: 'text', phone: 'fact', value: (row) => row.r.bank?.account_name ?? '—',
      render: (row) => (row.r.bank ? <span className="fin-std__cell"><bdi>{row.r.bank.account_name}</bdi><span className="fin-std__nowrap"><Num>{ibanForDisplay(row.r.bank.iban)}</Num></span></span> : <span>—</span>) },
    { key: 'requested', label: t('طُلب', 'Requested'), kind: 'date', phone: 'fact', value: (row) => riyadhDay(new Date(row.r.requested_at)), render: (row) => <span>{dayLine(row.r.requested_at, lang)}</span> },
    { key: 'status', label: t('الحالة', 'Status'), kind: 'status', phone: 'chip', value: (row) => ({ label: word(PAYMENT_STATUS, row.r.status, isAr), tone: PAYMENT_TONE[row.r.status] }),
      render: (row) => <span className="fin-std__nowrap"><StatusChip tone={PAYMENT_TONE[row.r.status]}>{word(PAYMENT_STATUS, row.r.status, isAr)}</StatusChip></span> },
  ];
  const billColumns: DataColumn<BillRowItem>[] = [
    { key: 'ref', label: t('الفاتورة', 'Bill'), kind: 'text', primary: true, phone: 'title', value: (row) => row.b.ref,
      render: (row) => {
        const cost = costLine(row.b, lang);
        return <span className="fin-std__cell"><Num>{row.b.ref}</Num>{cost && <span className="fin-std__meta">{cost.text}</span>}</span>;
      } },
    { key: 'outstanding', label: t('المتبقي', 'Outstanding'), kind: 'money', phone: 'number', value: (row) => amountNumber(row.b.outstanding), render: (row) => <Num>{sar(row.b.outstanding, lang)}</Num> },
    { key: 'supplier', label: t('المورد', 'Supplier'), kind: 'text', phone: 'fact', value: (row) => nameOf(row.b.supplier, isAr) },
    { key: 'due', label: t('يستحق', 'Due'), kind: 'date', phone: 'fact', value: (row) => row.b.due_date ?? '', render: (row) => <span>{row.b.due_date ? dayLine(row.b.due_date, lang) : '—'}</span> },
    { key: 'status', label: t('الحالة', 'Status'), kind: 'status', phone: 'chip', value: (row) => ({ label: word(BILL_STATUS, row.b.status, isAr), tone: BILL_TONE[row.b.status] }),
      render: (row) => <span className="fin-std__nowrap"><StatusChip tone={BILL_TONE[row.b.status]}>{word(BILL_STATUS, row.b.status, isAr)}</StatusChip></span> },
  ];

  const requestRowActions = (row: RequestRow): DataRowAction[] => {
    if (!can) return [];
    const a = requestActions(row.r, can);
    const out: DataRowAction[] = [];
    if (a.approve && !a.blocked) out.push({ key: 'approve', label: t('اعتماد', 'Approve'), icon: <Check />, next: true, opensDialog: true, onClick: () => setDialog({ kind: 'approve', id: row.id }) });
    if (a.record && !a.blocked) out.push({ key: 'record', label: t('تسجيل الإثبات', 'Record the evidence'), next: true, opensDialog: true, onClick: () => setDialog({ kind: 'record', id: row.id }) });
    // FIN-UI-5: «رفض» keeps its word on a computer; a bare × reads as «close».
    if (a.reject) out.push({ key: 'reject', label: t('رفض', 'Reject'), opensDialog: true, onClick: () => setDialog({ kind: 'reject', id: row.id }) });
    if (a.cancel) out.push({ key: 'cancel', label: t('إلغاء الطلب', 'Cancel request'), opensDialog: true, onClick: () => setDialog({ kind: 'cancel', id: row.id }) });
    if (row.r.payment?.evidence_file_id) out.push({ key: 'evidence', label: t('الإثبات', 'Evidence'), icon: <FileText />, onClick: () => void api.openFile(row.r.payment!.evidence_file_id!) });
    return out;
  };
  const billRowActions = (row: BillRowItem): DataRowAction[] => {
    const b = row.b;
    return Number(b.askable) > 0 && b.has_verified_bank && !b.legal_hold && can?.on
      ? [{ key: 'request', label: t('طلب السداد', 'Request payment'), icon: <Send />, next: true, opensDialog: true, onClick: () => setDialog({ kind: 'request', id: b.id }) }]
      : [];
  };

  const status: ScreenStatus = !data ? (isNoAccess(error) ? 'no-access' : error ? 'failed' : 'loading') : payable.length + requests.length === 0 ? 'empty' : 'ready';
  // UI-SI-14 (S1): payments start from a posted bill, so the empty list's first action is Bills, for whoever may open it.
  const canBills = useCanAccessPage('finance_bills');
  const navigate = useNavigate();
  const current = dialog && dialog.kind !== 'request' && dialog.kind !== 'bill' ? requests.find((r) => r.id === dialog.id) ?? null : null;
  const currentBill = dialog?.kind === 'request' || dialog?.kind === 'bill' ? payable.find((b) => b.id === dialog.id) ?? null : null;
  const close = () => setDialog(null);
  // F-4: after each step, a pinned line says what happened and who acts next (no toast over the bottom bar).
  const [notice, setNotice] = useState('');
  const done = async (text?: string) => { setDialog(null); if (text) setNotice(text); await reload(); };
  const filtered = list.filtered;

  return <div className="fin-std" dir={standardDirection(lang)}>
    <PageTop title={t('المدفوعات', 'Payments')} count={data ? requests.length : undefined} phone={narrow}
      subtitle={t('لا يحوّل وصل أي أموال: يُطلب السداد، ويعتمده شخص آخر، ثم يُسجَّل إثباته من البنك أو النظام المحاسبي.', 'Wassel never moves money: a payment is requested, approved by someone else, then its evidence from the bank or the accounting system is recorded.')} />
    <div className="fin-std__row">
      <Button tone="quiet" icon={<RefreshCw />} busy={loading && Boolean(data)} onClick={() => reload()}>{t('تحديث', 'Refresh')}</Button>
    </div>
    {notice && <div className="fin-std__notice" role="status"><p>{notice}</p>
      <IconButton label={t('إغلاق', 'Close')} icon={<X />} onClick={() => setNotice('')} /></div>}
    {data && !data.can.on && <NoteLine>{t('المالية متوقفة الآن.', 'Finance is switched off for now.')}</NoteLine>}
    <ScreenState status={status}
      loading={{ variant: 'list', label: t('جارٍ تحميل المدفوعات', 'Loading payments') }}
      noAccess={{ message: t('ليست لديك صلاحية لرؤية المدفوعات.', 'You do not have permission to see payments.') }}
      empty={{
        message: t('ستظهر هنا الفواتير المرحّلة للسداد وطلبات السداد. يبدأ السداد من فاتورة مرحّلة.', 'Posted bills to pay and payment requests will appear here. A payment starts from a posted bill.'),
        action: canBills ? { label: t('افتح الفواتير', 'Open Bills'), onClick: () => navigate('/finance/bills') } : undefined,
      }}
      failed={{ message: error ? `${error} ${t('لم يتغير شيء.', 'Nothing changed.')}` : '', attempt: failures, onRetry: async () => { await reload(); } }}>
      <div className="fin-std__stack">
        <ListControls
          views={views.map((key) => ({ key, label: viewLabel[key], count: viewCount[key] }))}
          activeView={view}
          onViewChange={list.setView}
          search={list.search}
          onSearchChange={list.setSearch}
          searchLabel={t('بحث في المدفوعات', 'Search payments')}
          searchPlaceholder={t('المرجع أو الفاتورة أو المورد', 'Reference, bill or supplier')}
          quickFilters={[{ key: 'legal', label: t('إيقاف قانوني', 'Legal hold') }, { key: 'unverified', label: t('حساب غير متحقق', 'Unverified account') }]}
          activeFilters={list.filters}
          onActiveFiltersChange={list.setFilters}
          resultCount={view === 'pay' ? billRows.length : requestRows.length}
          onClearFilters={list.clear}
        />
        {view === 'pay'
          ? <DataList rows={billRows} columns={billColumns} lateReason={(row) => billBlocked(row.b, isAr)} rowActions={billRowActions} rowActionsLabel={t('إجراءات', 'Actions')}
              filtered={filtered} resetKey={`pay|${list.resetKey}`} limit={list.limit} onLimitChange={list.setLimit} sort={list.sort} onSortChange={list.setSort}
              onOpen={(row) => setDialog({ kind: billRowActions(row).length ? 'request' : 'bill', id: row.id })} empty={{ text: viewEmpty.pay }} />
          : <DataList rows={requestRows} columns={requestColumns} lateReason={(row) => requestBlocked(row.r, isAr)} rowActions={requestRowActions} rowActionsLabel={t('إجراءات', 'Actions')}
              quietRow={(row) => row.r.status === 'cancelled' || row.r.status === 'rejected'}
              filtered={filtered} resetKey={`${view}|${list.resetKey}`} limit={list.limit} onLimitChange={list.setLimit} sort={list.sort} onSortChange={list.setSort}
              onOpen={(row) => setDialog({ kind: 'details', id: row.id })} empty={{ text: viewEmpty[view] }} />}
      </div>
    </ScreenState>
    {can && current && <Overlay open={dialog?.kind === 'details'} onClose={close} title={`${current.ref} · ${nameOf(current.bill.supplier, isAr)}`}>
      <RequestDetails r={current} can={can} onAct={(kind) => setDialog({ kind, id: current.id })} />
    </Overlay>}
    {current && <ConfirmAction open={dialog?.kind === 'approve'} onClose={close} title={t('اعتماد السداد', 'Approve the payment')}
      consequence={isAr
        ? `اعتماد سداد ${sar(current.amount, lang)} إلى ${current.bank ? `${current.bank.account_name} · ${ibanForDisplay(current.bank.iban)}` : '—'}. لا يُسحب الاعتماد؛ يبقى إلغاء الطلب بسبب ممكناً حتى يُسجَّل السداد.`
        : `Approve paying ${sar(current.amount, lang)} to ${current.bank ? `${current.bank.account_name} · ${ibanForDisplay(current.bank.iban)}` : '—'}. An approval is not withdrawn; the request can still be cancelled with a reason until the payment is recorded.`}
      actionLabel={t('نعم، اعتمد السداد', 'Yes, approve the payment')}
      onConfirm={async () => {
        await approve.must(() => api.decidePayment(current.id, 'approve', null, current.version));
        await done(isAr ? `اعتُمد سداد ${sar(current.amount, lang)} للطلب ${current.ref}. التالي: يُدفع من البنك، ثم يسجّل الإثبات من لديه صلاحية التسجيل.`
          : `Approved paying ${sar(current.amount, lang)} on ${current.ref}. Next: it is paid from the bank, then someone who records payments records the evidence.`);
      }} />}
    <ReasonDialog open={dialog?.kind === 'reject' && Boolean(current)} onClose={close} title={`${t('رفض طلب السداد', 'Reject the payment request')} · ${current?.ref ?? ''}`}
      label={t('سبب الرفض', 'Why it is rejected')} actionLabel={t('رفض', 'Reject')}
      consequence={t('يُرفض الطلب ولا يعود إلى الانتظار؛ يُطلب السداد من جديد إن لزم.', 'The request is rejected and does not come back; payment is asked for again if needed.')}
      onSubmit={async (why) => { if (!current) return; await api.decidePayment(current.id, 'reject', why, current.version);
        await done(isAr ? `رُفض الطلب ${current.ref}. التالي: من طلب السداد يطلبه من جديد إن لزم.` : `Rejected ${current.ref}. Next: whoever asked may request payment again if needed.`); }} />
    <ReasonDialog open={dialog?.kind === 'cancel' && Boolean(current)} onClose={close} title={`${t('إلغاء الطلب', 'Cancel request')} · ${current?.ref ?? ''}`}
      label={t('سبب الإلغاء', 'Why it is cancelled')} actionLabel={t('إلغاء الطلب', 'Cancel request')}
      consequence={t('يُلغى الطلب ولا يعود؛ يُطلب السداد من جديد إن لزم.', 'The request is cancelled and does not come back; payment is asked for again if needed.')}
      onSubmit={async (why) => { if (!current) return; await api.cancelPayment(current.id, why);
        await done(isAr ? `أُلغي الطلب ${current.ref}. التالي: يُطلب السداد من جديد إن لزم.` : `Cancelled ${current.ref}. Next: payment is requested again if needed.`); }} />
    <RecordDialog request={dialog?.kind === 'record' ? current : null} open={dialog?.kind === 'record'} onClose={close}
      onDone={(reference) => done(current ? (isAr ? `سُجّل سداد ${current.ref} بمرجع ${reference}. اكتمل الطلب، ويظهر في «السجل».` : `Recorded the payment of ${current.ref} with reference ${reference}. The request is complete and moves to History.`) : undefined)} />
    <RequestDialog bill={dialog?.kind === 'request' ? currentBill : null} open={dialog?.kind === 'request'} onClose={close}
      onDone={(amount) => done(currentBill ? (isAr ? `طُلب سداد ${sar(amount, lang)} للفاتورة ${currentBill.ref}. التالي: ينتظر اعتماد زميل في «طلبات قيد العمل».`
        : `Requested ${sar(amount, lang)} for ${currentBill.ref}. Next: it waits for a colleague's approval under Requests in progress.`) : undefined)} />
    {currentBill && <Overlay open={dialog?.kind === 'bill'} onClose={close} title={`${currentBill.ref} · ${nameOf(currentBill.supplier, isAr)}`}>
      <div className="fin-std__dialog">
        <Facts items={[
          [t('المتبقي', 'Outstanding'), <strong key="o"><Num>{sar(currentBill.outstanding, lang)}</Num></strong>],
          [t('يمكن طلب', 'Can be asked for'), <Num key="a">{sar(currentBill.askable, lang)}</Num>],
          [t('يستحق', 'Due'), currentBill.due_date ? dayLine(currentBill.due_date, lang) : '—'],
          [t('الحالة', 'Status'), word(BILL_STATUS, currentBill.status, isAr)],
        ]} />
        {billBlocked(currentBill, isAr) && <NoteLine tone="danger">{billBlocked(currentBill, isAr)}</NoteLine>}
        {!billBlocked(currentBill, isAr) && !(Number(currentBill.askable) > 0) && <p className="fin-std__meta">{t('لا مبلغ متبقٍ يمكن طلبه الآن.', 'Nothing is left to ask for now.')}</p>}
      </div>
    </Overlay>}
    {notice && <div aria-hidden="true" className="fin-std__notice-space" />}
  </div>;
}

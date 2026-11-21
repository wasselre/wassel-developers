import { ProcMoneyField } from './ProcMoneyField';
/**
 * Procurement → «الأوامر والاستلام»: orders with what blocks their issue (Awaiting Finance,
 * Awaiting Legal, Awaiting file), the issued file saved before the order shows Issued, priced
 * changes, and deliveries with delivered, accepted, held and rejected quantities. The receiving
 * inspector sees the Deliveries tab only, with quantities and no prices.
 *
 * On the design standard: two tabs (P6) over two L1 lists, late and blocked rows first; an opened order, delivery or
 * receipt is its record (L2) with one main button for its next step; the priced-change, delivery and correction
 * forms are form pages (L4); reasons, terms, evidence and every step that cannot be undone open as a sheet or the
 * standard confirmation (L5, P3.2). What is open is kept in the URL with each list's search and chips (F5).
 */
import { useContext, useMemo, useRef, useState } from 'react';
import { companyLogoUrl, companyProfileNow } from '@/lib/companyProfile/client';
import { useHas } from '@/lib/access/useAccess';
import { EVIDENCE_HINT_WORDS, RECEIVER_OFF_WORDS } from '@/lib/handoffs/api';
import { ProcApiContext, procRequestKey, type DeliveryOrder, type GateHandoff, type OrderLine, type ProcOrder, type Receipt } from '@/lib/procurement/api';
import { orderPdfFile } from '@/lib/procurement/orderDocument';
import { BLOCKERS, EXEMPTION_WHY, FUNDING_STATE, LEGAL_STATE, ORDER_STATUS, OUTCOME, PROC_ERRORS, RECEIPT_STATUS, RECEIVING, TERMS_MODE, VARIATION_STATUS, personName, supplierName, word } from '@/lib/procurement/labels';
import { Button } from '@/components/ui/standard/Button';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { DataList, type DataColumn, type DataRow, type DataRowAction } from '@/components/ui/standard/DataList';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { ChoiceCards, FormRow, StandardForm, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { ListControls } from '@/components/ui/standard/ListControls';
import { Num } from '@/components/ui/standard/Num';
import { Overlay } from '@/components/ui/standard/Overlay';
import { PageTop } from '@/components/ui/standard/PageTop';
import { ScreenState, type ScreenStatus } from '@/components/ui/standard/States';
import { Tabs } from '@/components/ui/standard/Tabs';
import { icons } from '@/components/ui/standard/icons';
import { searchMatches } from '@/components/ui/standard/search';
import { useDraft } from '@/components/ui/standard/useDraft';
import { useListState } from '@/components/ui/standard/useListState';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import {
  type Loaded, LIST_CAP, ActionFailure, AmountParts, CapNote, Code, cameFrom, countText, useFocusTitle, writeParams, AmountShort, Card, Chip, Day, HistoryButton, LineTable, LoadFailure, Money, Note, OffNote, OneFile,
  PhoneBack, PhoneBottom, ProcFiles, QtyUnit, ReasonSheet, When, asciiNumber, lateLine, procMoney, riyadhToday, useConfirmed, useKeepScroll,
  useProcAction, useProcData, useProcWords,
} from './standardParts';

/** An order these stop is blocked, not just waiting: it comes first with the reason (L1.3). */
const BLOCKING = new Set(['award_not_current', 'finance_held', 'funding_closed', 'legal_changes_required', 'legal_closed']);

type ListState = ReturnType<typeof useListState>;

export default function OrdersPage() {
  const { t, dir } = useProcWords();
  const narrow = useNarrowScreen();
  const viewsOrders = useHas('procurement', 'procurement.orders.view');
  const receives = useHas('procurement', 'procurement.receiving.inspect');
  // The orders list follows procurement.orders.view alone (R17-B-7).
  const seesOrders = viewsOrders;
  const [tab, setTab] = useState<'orders' | 'deliveries'>(seesOrders ? 'orders' : 'deliveries');
  const shown = seesOrders ? tab : 'deliveries';
  const orderList = useListState('proc-orders', { pageSize: 50 });
  const deliveryList = useListState('proc-deliveries', { pageSize: 50 });
  const rec = useListState('proc-open', { extras: ['order', 'delivery', 'receipt', 'form'] });
  const closed = orderList.filters.includes('closed');
  const complete = deliveryList.filters.includes('complete');
  // Only the shown tab's list is fetched, as before.
  const orders = useProcData((api) => (shown === 'orders' ? api.orders({ closed }) : Promise.resolve(null)), [shown, closed]);
  const deliveries = useProcData((api) => (shown === 'deliveries' ? api.deliveries({ complete }) : Promise.resolve(null)), [shown, complete]);
  const order = shown === 'orders' ? rec.extras.order ?? '' : '';
  const delivery = shown === 'deliveries' ? rec.extras.delivery ?? '' : '';
  const receipt = rec.extras.receipt ?? '';
  const form = rec.extras.form ?? '';
  const showingList = !order && !delivery;
  const rememberScroll = useKeepScroll(showingList);
  // C1: each step into a record or form is a history entry, so system back returns to where the person was.
  const go = (next: Opened, mode: 'push' | 'replace' | 'set') => {
    if (mode !== 'set') writeParams(Object.fromEntries(OPENED_NAMES.map((name) => [`proc-open-x-${name}`, next[name] ?? ''])), mode);
    for (const name of OPENED_NAMES) rec.setExtra(name, next[name] ?? '');
  };
  /** Back one step: the browser's own back when this screen opened the step, else straight to `fallback`. */
  const back = (fallback: Opened) => {
    if (cameFrom(Object.fromEntries(OPENED_NAMES.map((name) => [`proc-open-x-${name}`, fallback[name] ?? ''])))) window.history.back();
    else go(fallback, 'set');
  };
  const open = (next: Opened) => {
    if (showingList) rememberScroll();
    go(next, 'push');
  };
  const toList = () => back({});
  // BW-1 / RV-1: a delivery that left the open list (its last receipt completed it) is looked up among the complete
  // ones, and the last one seen stays on screen meanwhile, so a successful finalise never ends on a failure.
  const found = deliveries.data?.orders.find((o) => o.id === delivery) ?? null;
  const missing = Boolean(delivery && deliveries.data && !found);
  const completed = useProcData((api) => (missing ? api.deliveries({ complete: true }) : Promise.resolve(null)), [missing, deliveries.data]);
  const lastSeen = useRef<DeliveryOrder | null>(null);
  const deliveryOrder = found ?? completed.data?.orders.find((o) => o.id === delivery) ?? (lastSeen.current?.id === delivery ? lastSeen.current : null);
  if (deliveryOrder) lastSeen.current = deliveryOrder;
  const deliveryLoad: Loaded<DeliveriesData> = missing && !completed.data ? { ...completed, data: deliveries.data, error: completed.error } : deliveries;
  const nav: DeliveryNav = {
    push: (p) => go({ delivery, ...p }, 'push'),
    replace: (p) => go({ delivery, ...p }, 'replace'),
    back: (p) => back({ delivery, ...p }),
    list: () => go({}, 'replace'),
  };

  return <div className="proc-std" dir={dir} aria-label={t('الأوامر والاستلام', 'Orders & deliveries')}>
    {order && <OrderRecord id={order} form={form} onBack={toList} setForm={(f) => (f ? go({ order, form: f }, 'push') : back({ order }))} onChanged={() => void orders.reload()} />}
    {delivery && <DeliveryArea loaded={deliveryLoad} settling={missing && completed.loading} order={deliveryOrder} receiptId={receipt} form={form} canReceive={receives}
      onBack={toList} nav={nav} />}
    <div className="proc-std" hidden={!showingList}>
      <PageTop title={t('الأوامر والاستلام', 'Orders & deliveries')} phone={narrow} />
      {seesOrders
        ? <Tabs label={t('الأوامر والاستلام', 'Orders & deliveries')} selectedKey={shown} onChange={(k) => setTab(k === 'deliveries' ? 'deliveries' : 'orders')} urlKey="proc-tab"
          items={[
            { key: 'orders', label: t('أوامر الشراء', 'Purchase orders'), content: shown === 'orders' && <OrdersList loaded={orders} list={orderList} onOpen={(id) => open({ order: id })} /> },
            { key: 'deliveries', label: t('الاستلام', 'Deliveries'), content: shown === 'deliveries' && <Deliveries loaded={deliveries} list={deliveryList} canReceive={receives} onOpen={(p) => open(p)} /> },
          ]} />
        : <Deliveries loaded={deliveries} list={deliveryList} canReceive={receives} onOpen={(p) => open(p)} />}
    </div>
  </div>;
}

const OPENED_NAMES = ['order', 'delivery', 'receipt', 'form'] as const;
type Opened = Partial<Record<(typeof OPENED_NAMES)[number], string>>;
type DeliveryStep = { receipt?: string; form?: string };
/** Steps inside an open delivery: into a receipt or form (push), a saved form into its receipt (replace), back. */
interface DeliveryNav { push: (p: DeliveryStep) => void; replace: (p: DeliveryStep) => void; back: (p: DeliveryStep) => void; list: () => void }

function listStatus(loaded: { data: unknown; error: string }): ScreenStatus {
  return loaded.data ? 'ready' : loaded.error ? 'failed' : 'loading';
}

// ---------------------------------------------------------------- orders list (L1)

interface OrderRow extends DataRow { o: ProcOrder }

function OrdersList({ loaded, list, onOpen }: { loaded: Loaded<{ orders: ProcOrder[]; can: { issue: boolean; on: boolean } } | null>; list: ListState; onOpen: (id: string) => void }) {
  const { t, isAr, language } = useProcWords();
  const narrow = useNarrowScreen();
  const data = loaded.data;
  const now = Date.now();
  const blockerChips = (o: ProcOrder) => o.gates.blockers.map((b) => <Chip key={b} tone={BLOCKING.has(b) ? 'danger' : 'sand'}>{word(BLOCKERS, b, isAr)}</Chip>);
  const rows: OrderRow[] = (data?.orders ?? [])
    .filter((o) => searchMatches(list.search, o.number, supplierName(o.supplier, true), supplierName(o.supplier, false), o.project?.name ?? '', o.cost_code ?? ''))
    .map((o) => ({ id: o.id, o }));
  const columns: DataColumn<OrderRow>[] = [
    { key: 'order', label: t('الأمر', 'Order'), kind: 'text', primary: true, phone: 'title', value: (row) => row.o.number,
      render: ({ o }) => <span className="flex flex-col items-start gap-1">
        <span><Code>{o.number}</Code> <Code className="text-sm font-medium text-brand-earth">{`v${o.version}`}</Code></span>
        <span className="text-sm font-medium text-brand-earth break-words">{supplierName(o.supplier, isAr)}</span>
      </span> },
    { key: 'total', label: t('الإجمالي شامل الضريبة', 'Total with VAT'), kind: 'money', phone: 'number', value: (row) => Number(row.o.amount.total),
      render: ({ o }) => <Money value={o.amount.total} /> },
    { key: 'status', label: t('الحالة', 'Status'), kind: 'status', phone: 'chip', value: (row) => word(ORDER_STATUS, row.o.status, isAr),
      render: ({ o }) => <span className="flex flex-wrap gap-1">
        <Chip tone={o.status === 'issued' ? 'success' : o.status === 'draft' ? 'sand' : 'quiet'}>{word(ORDER_STATUS, o.status, isAr)}</Chip>
        {o.reissue_needed && <Chip tone="sand">{t('تغيير ينتظر الإصدار', 'Change waiting to be issued')}</Chip>}
        {o.receiving && <Chip tone={o.receiving === 'received' ? 'success' : 'sand'}>{word(RECEIVING, o.receiving, isAr)}</Chip>}
        {/* UIR-2: on a phone card what the order waits for joins the chip row, which has the card's full width. */}
        {narrow && blockerChips(o)}
      </span> },
    { key: 'waiting', label: t('ما ينتظره', 'Waiting for'), kind: 'text', phone: false,
      value: (row) => row.o.gates.blockers.map((b) => word(BLOCKERS, b, isAr)).join(isAr ? '، ' : ', ') || '—',
      render: ({ o }) => (o.gates.blockers.length ? <span className="flex flex-wrap gap-1">{blockerChips(o)}</span> : <span>—</span>) },
    { key: 'deliver', label: t('التسليم قبل', 'Deliver by'), kind: 'date', phone: 'fact', value: (row) => row.o.deliver_by ?? '' },
  ];
  const late = ({ o }: OrderRow) => {
    const blocked = o.status === 'draft' || o.reissue_needed ? o.gates.blockers.find((b) => BLOCKING.has(b)) : undefined;
    if (blocked) return word(BLOCKERS, blocked, isAr);
    if (o.status === 'issued' && o.receiving !== 'received' && o.deliver_by) return lateLine(t('التسليم قبل', 'Deliver by'), o.deliver_by, language, now);
    return undefined;
  };
  return <ScreenState status={listStatus(loaded)} loading={{ variant: 'list', label: t('جارٍ تحميل الأوامر', 'Loading the orders') }}
    failed={{ message: loaded.error, onRetry: loaded.retry, attempt: loaded.attempt }}>
    <div className="proc-std-stack">
      <ListHead title={t('أوامر الشراء', 'Purchase orders')} count={countText(data?.orders.length)}
        text={t('يصدر الأمر بعد الترسية والتمويل والمراجعة القانونية وحفظ ملفه.', 'An order goes out after its award, funding, legal review and its saved file.')}
        loading={loaded.loading} onReload={() => void loaded.reload()} />
      <LoadFailure loaded={loaded} />
      <OffNote on={data?.can.on} />
      <CapNote count={data?.orders.length} text={t(`تُعرض أحدث ${LIST_CAP} أمر، والبحث يشمل هذه فقط.`, `The latest ${LIST_CAP} orders are shown, and the search covers these only.`)} />
      <ListControls views={[]} activeView="" onViewChange={() => undefined} search={list.search} onSearchChange={list.setSearch}
        searchLabel={t('بحث برقم الأمر أو المورد', 'Search by order number or supplier')} searchPlaceholder={t('بحث برقم الأمر أو المورد', 'Search by order number or supplier')}
        quickFilters={[{ key: 'closed', label: t('عرض الملغى', 'Show cancelled') }]} activeFilters={list.filters} onActiveFiltersChange={list.setFilters}
        resultCount={rows.length} onClearFilters={list.clear} />
      <DataList rows={rows} columns={columns} onOpen={(row) => onOpen(row.id)} lateReason={late} quietRow={({ o }) => o.status === 'cancelled'}
        total={rows.length} filtered={list.filtered} resetKey={list.resetKey} limit={list.limit} onLimitChange={list.setLimit} sort={list.sort} onSortChange={list.setSort}
        empty={{ text: t('لا توجد أوامر. تُعدّ من حزمة لها ترسية معتمدة.', 'No orders. They are drafted from a package with an approved award.') }} />
    </div>
  </ScreenState>;
}

/** A list's own heading under the tabs (h2), with its count, rule line and «تحديث». */
function ListHead({ title, count, text, loading, onReload }: { title: string; count?: string | number; text: string; loading: boolean; onReload: () => void }) {
  const { t } = useProcWords();
  return <div className="proc-std-card__head">
    <div className="proc-std-stack" style={{ gap: 4 }}>
      <h2 className="proc-std-card__title">{title}{count !== undefined && <> <Num className="text-brand-earth">{count}</Num></>}</h2>
      <p className="proc-std-quiet">{text}</p>
    </div>
    <Button tone="quiet" icon={<icons.retry />} busy={loading} onClick={onReload}>{t('تحديث', 'Refresh')}</Button>
  </div>;
}

// ---------------------------------------------------------------- the order (L2)

function Gate({ label, state, words, h, extra }: { label: string; state: string; words: Record<string, [string, string]>; h?: GateHandoff | null; extra?: string }) {
  const { t, isAr } = useProcWords();
  const ok = ['approved', 'reserved', 'manual', 'exempt', 'cleared', 'ok', 'awaiting_file'].includes(state);
  return <div className="proc-std-gate">
    <h3>{label}</h3>
    <Chip tone={ok ? 'success' : 'sand'}>{word(words, state, isAr)}</Chip>
    {extra && <p className="proc-std-quiet">{extra}</p>}
    {h?.answered_mode === 'manual' && <p className="proc-std-quiet">{t('سجّله', 'Recorded by')} {personName(h.evidence_by, isAr)} · <Day value={h.evidence_date} /></p>}
    {h?.outcome && h.answered_mode !== 'manual' && <p className="proc-std-quiet">{word(OUTCOME, h.outcome, isAr)}{typeof h.answer?.reason === 'string' ? ` · ${h.answer.reason}` : ''}{typeof h.answer?.notes === 'string' ? ` · ${h.answer.notes}` : ''}{typeof h.answer?.conditions === 'string' ? ` · ${h.answer.conditions}` : ''}</p>}
  </div>;
}

/** Outside evidence for a handoff while the receiving workspace is off (the groundwork's rule). */
function EvidenceBox({ h, title, onDone }: { h: GateHandoff; title: string; onDone: () => Promise<void> }) {
  const { t, isAr } = useProcWords();
  const full = useProcData((a) => a.handoff(h.id), [h.id]);
  const [open, setOpen] = useState(false);
  if (h.receiver_on || !['open', 'accepted'].includes(h.status)) return null;
  const canRecord = full.data?.can.record_evidence;
  return <div className="proc-std-gate">
    <h3>{title}</h3>
    <p className="proc-std-quiet">{RECEIVER_OFF_WORDS[isAr ? 0 : 1]}</p>
    {full.data && !canRecord && <p className="proc-std-quiet">{t('لا يمكنك تسجيل الإثبات: يسجله زميل لديه صلاحية إصدار الأوامر غير من أرسل الطلب. إن كنت الوحيد بها فاطلب منحها لزميل.', 'You cannot record it: a colleague with order-issue permission who did not send it records the evidence. If you are the only one, ask for it to be given to a colleague.')}</p>}
    {canRecord && <Button tone="secondary" onClick={() => setOpen(true)}>{t('تسجيل الإثبات', 'Record the evidence')}</Button>}
    <p className="proc-std-quiet">{EVIDENCE_HINT_WORDS[isAr ? 0 : 1]}</p>
    <p className="proc-std-quiet">{t('من يسجل الإثبات لا يصدر الأمر.', 'Whoever records the evidence does not issue the order.')}</p>
    {full.error && <p className="proc-std-quiet" role="alert">{full.error}</p>}
    {open && <EvidenceSheet h={h} title={title} onClose={() => setOpen(false)} onDone={async () => { setOpen(false); await onDone(); }} />}
  </div>;
}

function EvidenceSheet({ h, title, onClose, onDone }: { h: GateHandoff; title: string; onClose: () => void; onDone: () => Promise<void> }) {
  const { t, dir } = useProcWords();
  const api = useContext(ProcApiContext);
  const form = useStandardForm();
  const [f, setF] = useState({ date: riyadhToday(), note: '' });
  const [file, setFile] = useState<File | null>(null);
  const action = useProcAction();
  const save = async () => {
    if (!form.check()) return;
    await action.run('evidence', async () => {
      const fileId = file ? await api.upload(file) : null;
      await api.recordEvidence(h.id, f.date, f.note, fileId);
    }, onDone);
  };
  return <Overlay open onClose={onClose} title={`${t('تسجيل الإثبات', 'Record the evidence')}: ${title}`} closeBlocked={action.busy !== null}
    primary={{ label: t('تسجيل الإثبات', 'Record the evidence'), busy: action.busy !== null, onClick: save }}
    secondary={{ label: t('إغلاق', 'Close'), onClick: onClose }}>
    <StandardForm form={form} onSubmit={() => { void save(); }}>
      <div className="proc-std-stack" dir={dir}>
        <ActionFailure action={action} />
        <DatePicker label={t('التاريخ', 'Date')} value={f.date} allowPast max={riyadhToday()} onChange={(v) => setF({ ...f, date: v || riyadhToday() })} />
        <TextField label={t('ما الذي اطلعت عليه', 'What you saw')} value={f.note} maxLength={2000} textarea rows={3} required
          validate={(v) => (v.trim().length >= 3 ? undefined : t('اكتب ما اطلعت عليه في ثلاثة أحرف على الأقل.', 'Write what you saw in at least three characters.'))}
          onChange={(v) => setF({ ...f, note: v })} />
        <OneFile label={t('ملف (اختياري)', 'File (optional)')} file={file} onFile={setFile} />
      </div>
    </StandardForm>
  </Overlay>;
}

function IssueBox({ o, onDone }: { o: ProcOrder; onDone: () => Promise<void> }) {
  const { t, isAr, language } = useProcWords();
  const api = useContext(ProcApiContext);
  const confirmed = useConfirmed();
  const key = useMemo(() => procRequestKey(), []);
  const [file, setFile] = useState<File | null>(null);
  const [asking, setAsking] = useState<'pdf' | 'file' | null>(null);
  const issue = (make: () => Promise<File>) => confirmed(async () => {
    const fileId = await api.upload(await make());
    await api.orderAction('issue', { order_id: o.id, version: o.version, file_id: fileId, request_key: key });
    await onDone();
  });
  const total = procMoney(o.amount.total, language);
  const question = t(`إصدار ${o.number} (النسخة ${o.version}) إلى ${supplierName(o.supplier, true)} بإجمالي ${total} شامل الضريبة؟ لا يمكن التراجع عن الإصدار.`,
    `Issue ${o.number} (version ${o.version}) to ${supplierName(o.supplier, false)} for ${total} with VAT? Issuing cannot be undone.`);
  return <div className="proc-std-stack">
    <p className="proc-std-quiet">{t('اكتملت البوابات. يُحفظ ملف الأمر أولاً ثم يظهر الأمر صادراً.', 'Every gate is met. The order file is saved first; only then does the order show Issued.')}</p>
    <div className="proc-std-actions">
      <Button tone="main" icon={<icons.fileText />} onClick={() => setAsking('pdf')}>{t('إنشاء ملف الأمر وإصداره', 'Make the order PDF and issue')}</Button>
    </div>
    <p className="proc-std-quiet">{t('أو', 'or')}</p>
    <div className="proc-std-actions">
      <OneFile label={t('اختيار ملف موقّع', 'Choose a signed file')} file={file} onFile={setFile} />
      {file && <Button tone="secondary" onClick={() => setAsking('file')}>{t('إصدار بهذا الملف', 'Issue with this file')}</Button>}
    </div>
    <p className="proc-std-quiet">{isAr ? 'ملف الأمر يحمل هوية الشركة من ملفها التعريفي.' : 'The order file carries the company\'s identity from its company profile.'}</p>
    <ConfirmAction open={asking !== null} onClose={() => setAsking(null)} title={t('إصدار الأمر', 'Issue the order')} consequence={question}
      actionLabel={asking === 'file' ? t('إصدار بهذا الملف', 'Issue with this file') : t('إنشاء ملف الأمر وإصداره', 'Make the order PDF and issue')}
      onConfirm={asking === 'file' && file
        ? issue(async () => file)
        : issue(async () => { const company = await companyProfileNow(); return orderPdfFile(o, company, companyLogoUrl(company)); })} />
  </div>;
}

function TermsSheet({ o, onClose, onDone }: { o: ProcOrder; onClose: () => void; onDone: () => Promise<void> }) {
  const { t, isAr, dir } = useProcWords();
  const api = useContext(ProcApiContext);
  const [f, setF] = useState({ terms_mode: o.terms_mode, deliver_by: o.deliver_by ?? '', delivery_note: o.delivery_note ?? '' });
  const [file, setFile] = useState<File | null>(null);
  const action = useProcAction();
  const save = () => action.run('terms', async () => {
    const fileId = file ? await api.upload(file) : undefined;
    await api.orderAction('update', { order_id: o.id, version: o.version, ...f, ...(fileId ? { terms_file_id: fileId } : {}) });
  }, onDone);
  return <Overlay open onClose={onClose} title={t('الشروط والتسليم', 'Terms and delivery')} closeBlocked={action.busy !== null}
    primary={{ label: t('حفظ', 'Save'), busy: action.busy !== null, onClick: async () => { await save(); } }}
    secondary={{ label: t('إغلاق', 'Close'), onClick: onClose }}>
    <div className="proc-std-stack" dir={dir}>
      <ActionFailure action={action} />
      <ChoiceCards label={t('الشروط', 'Terms')} value={f.terms_mode} onChange={(v) => setF({ ...f, terms_mode: v === 'custom' ? 'custom' : 'standard' })}
        options={[
          { value: 'standard', label: `${word(TERMS_MODE, 'standard', isAr)}${o.current_standard_terms ? ` v${o.current_standard_terms.version}` : ''}`, disabled: !o.current_standard_terms },
          { value: 'custom', label: word(TERMS_MODE, 'custom', isAr) },
        ]} />
      {f.terms_mode === 'custom' && <OneFile label={t('ملف الشروط', 'Terms file')} file={file} onFile={setFile} />}
      <DatePicker label={t('التسليم قبل', 'Deliver by')} value={f.deliver_by} optional onChange={(v) => setF({ ...f, deliver_by: v })} />
      <TextField label={t('ملاحظة التسليم', 'Delivery note')} value={f.delivery_note} maxLength={1000} onChange={(v) => setF({ ...f, delivery_note: v })} />
      <p className="proc-std-quiet">{t('تغيير الشروط ينشئ نسخة جديدة من الأمر وتُسحب طلبات التمويل والمراجعة السابقة.', 'Changing the terms makes a new order version; earlier funding and review requests are withdrawn.')}</p>
    </div>
  </Overlay>;
}

type OrderSheet = 'terms' | 'revise' | 'cancel' | { reject: string } | { approve: string } | null;

function OrderRecord({ id, form, onBack, setForm, onChanged }: { id: string; form: string; onBack: () => void; setForm: (form: string) => void; onChanged: () => void }) {
  const { t, isAr, dir, language } = useProcWords();
  const narrow = useNarrowScreen();
  const api = useContext(ProcApiContext);
  const confirmed = useConfirmed();
  const loaded = useProcData((a) => a.order(id), [id]);
  const focusRef = useFocusTitle<HTMLDivElement>(`order-${id}-${form}`);
  // UIR-9: the priced-change page opens at its top; back from it puts the record's scroll back.
  const rememberRecord = useKeepScroll(form !== 'variation');
  const [sheet, setSheet] = useState<OrderSheet>(null);
  const action = useProcAction();
  const o = loaded.data;
  const done = async () => { setSheet(null); await loaded.reload(); onChanged(); };
  const listName = t('أوامر الشراء', 'Purchase orders');
  if (o && form === 'variation' && o.can?.propose_variation) {
    return <VariationForm o={o} onClose={() => setForm('')} onDone={async () => { setForm(''); await done(); }} />;
  }
  const status: ScreenStatus = o ? 'ready' : loaded.error ? 'failed' : 'loading';
  const can = o?.can ?? { edit: false, send: false, issue: false, revise: false, cancel: false, propose_variation: false, decide_variation: false, history: false };
  const g = o?.gates;
  const pending = o ? o.status === 'draft' || o.reissue_needed : false;
  // BW-3: Finance holding the money or Legal asking for changes is fixed by asking again with a new version.
  const blocker = pending ? g?.blockers.find((b) => BLOCKING.has(b)) : undefined;
  // L2.2 / P1.2: one main button: issue when every gate is met, else ask again when blocked, else send.
  const reviseMain = Boolean(blocker) && can.revise && !(pending && can.issue);
  const sendMain = can.send && !(pending && can.issue) && !reviseMain;
  const send = o && <Button tone={sendMain ? 'main' : 'secondary'} busy={action.busy === 'send'} disabled={action.busy !== null}
    onClick={() => void action.run('send', () => api.orderAction('send', { order_id: o.id, version: o.version }), done)}>{t('إرسال للتمويل والمراجعة القانونية', 'Send for funding and legal review')}</Button>;
  const approving = o && sheet && typeof sheet === 'object' && 'approve' in sheet ? (o.variations ?? []).find((v) => v.id === sheet.approve) : undefined;
  return <div className="proc-std" dir={dir} ref={focusRef}>
    <PhoneBack label={listName} onBack={onBack} />
    <PageTop title={o ? <><Num>{o.number}</Num> <Num className="text-brand-earth">{`v${o.version}`}</Num></> : t('الأمر', 'Order')} phone={narrow}
      subtitle={o ? <>{supplierName(o.supplier, isAr)} · {o.project?.name ?? '—'} · {t('رمز التكلفة', 'Cost code')} <Code>{o.cost_code ?? '—'}</Code> · {t('الشروط', 'Terms')}: {word(TERMS_MODE, o.terms_mode, isAr)}{o.standard_terms ? <> <Code>{`v${o.standard_terms.version}`}</Code></> : ''}</> : undefined}
      breadcrumb={[{ label: listName, href: window.location.pathname, onClick: onBack }, { label: o?.number ?? t('الأمر', 'Order') }]} />
    <ScreenState status={status} loading={{ variant: 'record-body', label: t('جارٍ تحميل الأمر', 'Loading the order') }}
      failed={{ message: loaded.error, onRetry: loaded.retry, attempt: loaded.attempt }}>
      {o && g && <div className="proc-std-stack">
        <div className="proc-std-row">
          <Chip tone={o.status === 'issued' ? 'success' : o.status === 'draft' ? 'sand' : 'quiet'}>{word(ORDER_STATUS, o.status, isAr)}</Chip>
          {o.reissue_needed && <Chip tone="sand">{t('تغيير ينتظر الإصدار', 'Change waiting to be issued')}</Chip>}
          {o.receiving && <Chip tone={o.receiving === 'received' ? 'success' : 'sand'}>{word(RECEIVING, o.receiving, isAr)}</Chip>}
        </div>
        <ActionFailure action={action} />
        {pending && <Card id="proc-order-gates" title={t('ما يلزم قبل الإصدار', 'What issue needs')} tone="next">
          <div className="proc-std-gates">
            <Gate label={t('الترسية', 'Award')} state={g.award} words={{ approved: ['معتمدة للنسخ الحالية', 'Approved for the current versions'], not_current: ['لا تطابق النطاق أو العرض الحالي', 'Not for the current scope and quote'] }} />
            <Gate label={t('التمويل', 'Funding')} state={g.funding} words={FUNDING_STATE} h={g.funding_handoff} />
            <Gate label={t('الشؤون القانونية', 'Legal')} state={g.legal} words={LEGAL_STATE} h={g.legal_handoff} extra={word(EXEMPTION_WHY, g.exemption.why, isAr)} />
            <Gate label={t('ملف الأمر', 'Order file')} state={g.ready ? 'awaiting_file' : 'not_sent'} words={{ awaiting_file: ['جاهز للإصدار', 'Ready to issue'], not_sent: ['بعد البوابات', 'After the gates'] }} />
          </div>
          {g.blockers.length > 0 && <div className="proc-std-row">{g.blockers.map((b) => <Chip key={b} tone={BLOCKING.has(b) ? 'danger' : 'sand'}>{word(BLOCKERS, b, isAr)}</Chip>)}</div>}
          {g.funding_handoff && <EvidenceBox h={g.funding_handoff} title={t('التمويل', 'Funding')} onDone={done} />}
          {g.legal_handoff && g.legal !== 'exempt' && <EvidenceBox h={g.legal_handoff} title={t('الشؤون القانونية', 'Legal')} onDone={done} />}
          {can.issue && <IssueBox o={o} onDone={done} />}
          {reviseMain && blocker && <div className="proc-std-stack">
            <p className="proc-std-consequence">{word(BLOCKERS, blocker, isAr)}: {t('عدّل ما طُلب ثم اطلب من جديد بنسخة جديدة.', 'Change what was asked, then ask again with a new version.')}</p>
            <div className="proc-std-actions"><Button onClick={() => setSheet('revise')}>{t('طلب جديد بنسخة جديدة', 'Ask again with a new version')}</Button></div>
          </div>}
          {sendMain && <div className="proc-std-actions">{send}</div>}
        </Card>}
        {o.status === 'issued' && <Note>{t('صدر', 'Issued')} <Num>{`v${o.issued_version}`}</Num> · {personName(o.issued_by, isAr)} · <When value={o.issued_at} /> · {t('التمويل', 'funding')}: {word(FUNDING_STATE, o.funding_mode, isAr)} · {t('القانونية', 'legal')}: {word(LEGAL_STATE, o.legal_mode, isAr)}
          {o.issued_handoff && <> · {t('المالية', 'Finance')}: {o.issued_handoff.outcome ? word(OUTCOME, o.issued_handoff.outcome, isAr) : t('لم ترد بعد', 'not answered yet')}</>}</Note>}
        <Card id="proc-order-amount" title={t('المبلغ', 'Amount')}><AmountParts amount={o.amount} /></Card>
        <Card id="proc-order-lines" title={t('البنود', 'Lines')}>
          <LineTable<OrderLine> label={t('البنود', 'Lines')} rows={o.lines ?? []} rowKey={(l) => l.id} title={(l) => <><Num>{l.line_no}</Num> · {l.description}</>}
            columns={[
              { key: 'qty', label: t('الكمية', 'Qty'), render: (l) => <><QtyUnit qty={l.qty} unit={l.unit} />{l.issued_qty !== l.qty && o.status === 'issued' ? <> ({t('الصادر', 'issued')} <bdi dir="ltr">{l.issued_qty}</bdi>)</> : null}</> },
              { key: 'price', label: t('سعر الوحدة قبل الضريبة', 'Unit price before VAT'), render: (l) => <Money value={l.unit_price} /> },
              { key: 'amount', label: t('المبلغ قبل الضريبة', 'Amount before VAT'), render: (l) => <Money value={l.amount} /> },
              { key: 'delivered', label: t('المُسلَّم', 'Delivered'), render: (l) => <QtyUnit qty={l.delivered} /> },
              { key: 'accepted', label: t('المقبول', 'Accepted'), render: (l) => <QtyUnit qty={l.accepted} /> },
              { key: 'held', label: t('المحجوز', 'Held'), render: (l) => (Number(l.held) > 0 ? <strong className="proc-std-held"><QtyUnit qty={l.held} /></strong> : <QtyUnit qty={l.held} />) },
              { key: 'rejected', label: t('المرفوض', 'Rejected'), render: (l) => <QtyUnit qty={l.rejected} /> },
            ]} />
        </Card>
        {(can.edit || (can.send && !sendMain) || (can.revise && !reviseMain) || can.propose_variation || can.cancel || can.history) && <div className="proc-std-actions">
          {can.edit && <Button tone="secondary" onClick={() => setSheet('terms')}>{t('الشروط والتسليم', 'Terms and delivery')}</Button>}
          {can.send && !sendMain && send}
          {can.revise && !reviseMain && <Button tone="secondary" onClick={() => setSheet('revise')}>{t('طلب جديد بنسخة جديدة', 'Ask again with a new version')}</Button>}
          {can.propose_variation && <Button tone="secondary" onClick={() => { rememberRecord(); setForm('variation'); }}>{t('اقتراح تغيير مسعّر', 'Propose a priced change')}</Button>}
          {can.cancel && <Button tone="quiet" onClick={() => setSheet('cancel')}>{t('إلغاء المسودة', 'Cancel the draft')}</Button>}
          {can.history && <HistoryButton entity="order" id={o.id} />}
        </div>}
        {o.sent_reached === false && (can.edit || can.send) && <Note>{word(PROC_ERRORS, 'sent_out_of_reach', isAr)}</Note>}
        {(o.variations ?? []).length > 0 && <Card id="proc-order-variations" title={t('التغييرات المسعّرة', 'Priced changes')}>
          <ul className="proc-std-lines">{(o.variations ?? []).map((v) => <li key={v.id} className="proc-std-stack">
            <div className="proc-std-row">
              <Chip tone={v.status === 'approved' ? 'success' : v.status === 'rejected' ? 'danger' : v.status === 'proposed' ? 'sand' : 'quiet'}>{word(VARIATION_STATUS, v.status, isAr)}</Chip>
              <span>{t('الفرق قبل الضريبة', 'Difference before VAT')} <Money value={v.delta_before_vat} /></span>
            </div>
            <p className="proc-std-quiet">{v.reason} · {personName(v.proposed_by, isAr)}{v.applied_version && <> · {t('النسخة', 'version')} <Num>{v.applied_version}</Num></>}</p>
            {v.status === 'proposed' && can.decide_variation && <div className="proc-std-actions">
              <Button tone="secondary" onClick={() => setSheet({ approve: v.id })}>{t('اعتماد', 'Approve')}</Button>
              <Button tone="quiet" onClick={() => setSheet({ reject: v.id })}>{t('رفض', 'Reject')}</Button>
            </div>}
            {sheet && typeof sheet === 'object' && 'reject' in sheet && sheet.reject === v.id && <ReasonSheet title={t('رفض التغيير المسعّر', 'Reject the priced change')} label={t('سبب الرفض', 'Why is it rejected?')}
              action={t('رفض', 'Reject')} onClose={() => setSheet(null)}
              onSubmit={async (note) => { await api.orderAction('variation_decide', { variation_id: v.id, decision: 'reject', note }); await done(); }} />}
          </li>)}</ul>
        </Card>}
        {(o.receipts ?? []).length > 0 && <Card id="proc-order-receipts" title={t('الاستلامات', 'Receipts')}>
          <ul className="proc-std-lines">{(o.receipts ?? []).map((r) => <li key={r.id} className="proc-std-row">
            <Num>{`${r.number} v${r.version}`}</Num> <Chip tone={r.status === 'final' ? 'success' : 'sand'}>{word(RECEIPT_STATUS, r.status, isAr)}</Chip> <Day value={r.delivered_on} />
            {r.finance && <span> · {t('المالية', 'Finance')}: {r.finance.outcome ? word(OUTCOME, r.finance.outcome, isAr) : t('لم ترد بعد', 'not answered yet')}</span>}
          </li>)}</ul>
        </Card>}
        <Card id="proc-order-versions" title={t('النسخ', 'Versions')}>
          <ul className="proc-std-lines">{(o.versions ?? []).map((v) => <li key={v.version}><Num>{`v${v.version}`}</Num> · {v.reason ?? '—'} · <AmountShort amount={v.amount} /> · {personName(v.by, isAr)}</li>)}</ul>
        </Card>
        <Card id="proc-order-files" title={t('الملفات', 'Files')}><ProcFiles files={o.files} /></Card>
        {sheet === 'terms' && <TermsSheet o={o} onClose={() => setSheet(null)} onDone={done} />}
        {sheet === 'revise' && <ReasonSheet title={t('طلب جديد بنسخة جديدة', 'Ask again with a new version')} label={t('لماذا يُطلب من جديد', 'Why is it asked again?')}
          action={t('نسخة جديدة', 'New version')} onClose={() => setSheet(null)}
          onSubmit={async (reason) => { await api.orderAction('revise', { order_id: o.id, version: o.version, reason }); await done(); }} />}
        {sheet === 'cancel' && <ReasonSheet title={t('إلغاء المسودة', 'Cancel the draft')} label={t('سبب الإلغاء', 'Why is it cancelled?')} action={t('إلغاء المسودة', 'Cancel the draft')}
          consequence={`${t(`يُلغى ${o.number} نهائياً وتُسحب طلبات التمويل والمراجعة القانونية المفتوحة.`, `${o.number} is cancelled for good and its open funding and legal requests are withdrawn.`)} ${t('إن حجزت المالية مبلغاً لهذا الأمر فالإلغاء يحرّره.', 'If Finance reserved money for this order, cancelling releases it.')}`}
          onClose={() => setSheet(null)} onSubmit={async (reason) => { await api.orderAction('cancel', { order_id: o.id, version: o.version, reason }); await done(); }} />}
        <ConfirmAction open={Boolean(approving)} onClose={() => setSheet(null)} title={t('اعتماد التغيير المسعّر', 'Approve the priced change')}
          consequence={t(`اعتماد التغيير بفرق ${procMoney(approving?.delta_before_vat, language)} قبل الضريبة؟ يُرسل الأمر للتمويل والمراجعة من جديد.`, `Approve the change, a difference of ${procMoney(approving?.delta_before_vat, language)} before VAT? The order goes to funding and review again.`)}
          actionLabel={t('اعتماد التغيير', 'Approve the change')}
          onConfirm={confirmed(async () => { if (approving) { await api.orderAction('variation_decide', { variation_id: approving.id, decision: 'approve' }); await done(); } })} />
      </div>}
    </ScreenState>
  </div>;
}

// ---------------------------------------------------------------- the priced change (L4)

interface NewLine { description: string; qty: string; unit: string; unit_price: string }

function decimalCheck(t: (ar: string, en: string) => string, optional: boolean) {
  return (v: string) => {
    if (!v.trim()) return optional ? undefined : t('اكتب رقماً.', 'Write a number.');
    const n = Number(asciiNumber(v.trim()));
    return Number.isFinite(n) && n >= 0 ? undefined : t('اكتب رقماً، مثل 12 أو 12.5.', 'Write a number, such as 12 or 12.5.');
  };
}

function VariationForm({ o, onDone, onClose }: { o: ProcOrder; onDone: () => Promise<void>; onClose: () => void }) {
  const { t, dir } = useProcWords();
  const focusRef = useFocusTitle<HTMLDivElement>(`variation-${o.id}`);
  const narrow = useNarrowScreen();
  const api = useContext(ProcApiContext);
  const form = useStandardForm();
  const key = useMemo(() => procRequestKey(), []);
  // UIR-7 / L4.4: what is typed stays as a draft for this order version.
  const [draft, setDraft, clearDraft] = useDraft<{ edits: Record<string, { qty: string; unit_price: string }>; added: NewLine[]; reason: string }>(
    `procurement-variation-${o.id}`, { edits: {}, added: [], reason: '' }, { baseVersion: String(o.version) });
  const { edits, added, reason } = draft;
  const setEdits = (next: typeof edits) => setDraft((d) => ({ ...d, edits: next }));
  const setAdded = (next: NewLine[]) => setDraft((d) => ({ ...d, added: next }));
  const setReason = (next: string) => setDraft((d) => ({ ...d, reason: next }));
  const [saved, setSaved] = useState(false);
  const action = useProcAction();
  const send = async () => {
    if (!form.check()) return;
    const ok = await action.run('variation', () => api.orderAction('variation_propose', {
      order_id: o.id, version: o.version, reason, request_key: key,
      changes: [...Object.entries(edits).map(([id, v]) => ({ order_line_id: id, ...(v.qty ? { qty: asciiNumber(v.qty) } : {}), ...(v.unit_price ? { unit_price: asciiNumber(v.unit_price) } : {}) })),
        ...added.map((n) => ({ new: { ...n, qty: asciiNumber(n.qty), unit_price: asciiNumber(n.unit_price) } }))],
    }));
    if (ok) { clearDraft(); setSaved(true); }
  };
  const title = t('اقتراح تغيير مسعّر', 'Propose a priced change');
  const sendButton = <Button fullWidth={narrow} busy={action.busy === 'variation'} disabled={saved} result={saved ? 'saved' : undefined} savable onResultEnd={() => void onDone()}
    onClick={() => void send()}>{t('إرسال للاعتماد', 'Send for approval')}</Button>;
  const setAddedAt = (i: number, patch: Partial<NewLine>) => setAdded(added.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  return <div className="proc-std" dir={dir} ref={focusRef}>
    <PhoneBack label={o.number} onBack={onClose} />
    <PageTop title={title} phone={narrow} breadcrumb={[{ label: t('أوامر الشراء', 'Purchase orders'), href: window.location.pathname, onClick: onClose }, { label: o.number, href: window.location.pathname, onClick: onClose }, { label: title }]} />
    <Note>{t('اقتراح تغيير مسعّر (يعتمده شخص آخر، ثم يُرسل للتمويل والمراجعة ويصدر من جديد)', 'Propose a priced change (someone else approves it; it then goes to funding, review and issue again)')}</Note>
    <ActionFailure action={action} />
    <StandardForm form={form} className="proc-std-stack" onSubmit={() => { void send(); }}>
      {(o.lines ?? []).map((l) => <div key={l.id} className="proc-std-line-form">
        <div className="proc-std-line-form__head"><span>{l.description}</span><span><QtyUnit qty={l.qty} unit={l.unit} /> × <Money value={l.unit_price} /></span></div>
        <FormRow keepTogether>
          <TextField label={t('الكمية الجديدة', 'New qty')} value={edits[l.id]?.qty ?? ''} inputMode="decimal" dir="ltr" validate={decimalCheck(t, true)}
            onChange={(v) => setEdits({ ...edits, [l.id]: { qty: v, unit_price: edits[l.id]?.unit_price ?? '' } })} />
          <ProcMoneyField label={t('سعر الوحدة الجديد قبل الضريبة', 'New unit price before VAT')} value={edits[l.id]?.unit_price ?? ''} inputMode="decimal" dir="ltr" validate={decimalCheck(t, true)}
            onChange={(v) => setEdits({ ...edits, [l.id]: { qty: edits[l.id]?.qty ?? '', unit_price: v } })} />
        </FormRow>
      </div>)}
      {added.map((n, i) => <div key={i} className="proc-std-line-form">
        <div className="proc-std-line-form__head"><span>{t('بند جديد', 'New line')} <Num>{i + 1}</Num></span>
          <Button tone="quiet" icon={<icons.close />} onClick={() => setAdded(added.filter((_, j) => j !== i))}>{t('حذف البند', 'Remove line')}</Button></div>
        <TextField label={t('الوصف', 'Description')} value={n.description} required validate={(v) => (v.trim() ? undefined : t('اكتب وصف البند.', 'Write the line\'s description.'))} onChange={(v) => setAddedAt(i, { description: v })} />
        <FormRow keepTogether>
          <TextField label={t('الكمية', 'Qty')} value={n.qty} inputMode="decimal" dir="ltr" required validate={decimalCheck(t, false)} onChange={(v) => setAddedAt(i, { qty: v })} />
          <TextField label={t('الوحدة', 'Unit')} value={n.unit} required validate={(v) => (v.trim() ? undefined : t('اكتب الوحدة، مثل طن أو قطعة.', 'Write the unit, such as ton or piece.'))} onChange={(v) => setAddedAt(i, { unit: v })} />
        </FormRow>
        <ProcMoneyField label={t('سعر الوحدة قبل الضريبة', 'Unit price before VAT')} value={n.unit_price} inputMode="decimal" dir="ltr" required validate={decimalCheck(t, false)} onChange={(v) => setAddedAt(i, { unit_price: v })} />
      </div>)}
      <div><Button tone="secondary" icon={<icons.plus />} onClick={() => setAdded([...added, { description: '', qty: '', unit: '', unit_price: '' }])}>{t('بند جديد', 'New line')}</Button></div>
      <TextField label={t('سبب التغيير', 'Why the order changes')} value={reason} maxLength={1000} required textarea rows={3}
        validate={(v) => (v.trim() ? undefined : t('اكتب سبب التغيير.', 'Write why the order changes.'))} onChange={setReason} />
      {!narrow && <div className="proc-std-actions">{sendButton}<Button tone="quiet" onClick={onClose}>{t('إغلاق', 'Close')}</Button></div>}
      {narrow && <div><Button tone="quiet" onClick={onClose}>{t('إغلاق', 'Close')}</Button></div>}
    </StandardForm>
    <PhoneBottom>{sendButton}</PhoneBottom>
  </div>;
}

// ---------------------------------------------------------------- deliveries (L1)

interface DeliveryRow extends DataRow { o: DeliveryOrder }

/** «استُلم كاملاً», else partly or nothing received, read from the accepted quantities on screen. */
function deliveryState(o: DeliveryOrder, isAr: boolean): string {
  if (o.complete) return isAr ? 'استُلم كاملاً' : 'Fully received';
  return word(RECEIVING, o.lines.some((l) => Number(l.accepted) > 0) ? 'partly_received' : 'not_delivered', isAr);
}
type DeliveriesData = { orders: DeliveryOrder[]; can: { receive: boolean; correct: boolean; on: boolean } } | null;

function Deliveries({ loaded, list, canReceive, onOpen }: { loaded: Loaded<DeliveriesData>; list: ListState; canReceive: boolean; onOpen: (patch: { delivery: string; form?: string }) => void }) {
  const { t, isAr, language } = useProcWords();
  const data = loaded.data;
  const now = Date.now();
  const rows: DeliveryRow[] = (data?.orders ?? [])
    .filter((o) => searchMatches(list.search, o.number, supplierName(o.supplier, true), supplierName(o.supplier, false), o.project?.name ?? ''))
    .map((o) => ({ id: o.id, o }));
  const columns: DataColumn<DeliveryRow>[] = [
    { key: 'order', label: t('الأمر', 'Order'), kind: 'text', primary: true, phone: 'title', value: (row) => row.o.number,
      render: ({ o }) => <span className="flex flex-col items-start gap-1"><Num>{o.number}</Num><span className="text-sm font-medium text-brand-earth break-words">{supplierName(o.supplier, isAr)}</span></span> },
    { key: 'project', label: t('المشروع', 'Project'), kind: 'text', phone: 'fact', value: (row) => row.o.project?.name ?? '—' },
    { key: 'deliver', label: t('التسليم قبل', 'Deliver by'), kind: 'date', phone: 'fact', value: (row) => row.o.deliver_by ?? '' },
    { key: 'open', label: t('المتبقي', 'Open'), kind: 'text', phone: 'fact', value: (row) => String(row.o.lines.filter((l) => Number(l.open) > 0).length),
      render: ({ o }) => <span>{o.lines.filter((l) => Number(l.open) > 0).map((l) => <span key={l.id} className="block"><QtyUnit qty={l.open} unit={l.unit} /></span>)}{o.lines.every((l) => !(Number(l.open) > 0)) && '—'}</span> },
    { key: 'state', label: t('الحالة', 'Status'), kind: 'status', phone: 'chip', value: (row) => deliveryState(row.o, isAr),
      render: ({ o }) => <Chip tone={o.complete ? 'success' : 'sand'}>{deliveryState(o, isAr)}</Chip> },
  ];
  // Rule 2: «تسجيل تسليم» stays on each row, as the old card had it.
  const actions = (row: DeliveryRow): DataRowAction[] => (canReceive
    ? [{ key: 'receive', label: t('تسجيل تسليم', 'Record a delivery'), icon: <icons.plus />, next: true, onClick: () => onOpen({ delivery: row.id, form: 'receipt-new' }) }] : []);
  return <ScreenState status={listStatus(loaded)} loading={{ variant: 'list', label: t('جارٍ تحميل الاستلام', 'Loading deliveries') }}
    failed={{ message: loaded.error, onRetry: loaded.retry, attempt: loaded.attempt }}>
    <div className="proc-std-stack">
      <ListHead title={t('الاستلام', 'Deliveries')} count={data?.orders.length}
        text={t('الكميات فقط: المقبول لا يتجاوز المطلوب، والزيادة تُحجز.', 'Quantities only: accepted never passes what was ordered; any excess is held.')}
        loading={loaded.loading} onReload={() => void loaded.reload()} />
      <LoadFailure loaded={loaded} />
      <OffNote on={data?.can.on} />
      <ListControls views={[]} activeView="" onViewChange={() => undefined} search={list.search} onSearchChange={list.setSearch}
        searchLabel={t('بحث برقم الأمر أو المورد', 'Search by order number or supplier')} searchPlaceholder={t('بحث برقم الأمر أو المورد', 'Search by order number or supplier')}
        quickFilters={[{ key: 'complete', label: t('عرض المكتمل', 'Show complete') }]} activeFilters={list.filters} onActiveFiltersChange={list.setFilters}
        resultCount={rows.length} onClearFilters={list.clear} />
      {/* BW-4: a search covers the open orders only; a fully received one is found with «عرض المكتمل». */}
      {rows.length === 0 && list.search.trim() !== '' && !list.filters.includes('complete') && <div className="proc-std-row">
        <p className="proc-std-quiet">{t('البحث يشمل الأوامر التي لم تُستلم كاملاً فقط.', 'The search covers orders not yet fully received.')}</p>
        <Button tone="secondary" onClick={() => list.setFilters([...list.filters, 'complete'])}>{t('عرض المكتمل', 'Show complete')}</Button>
      </div>}
      <DataList rows={rows} columns={columns} onOpen={(row) => onOpen({ delivery: row.id })} rowActions={actions} rowActionsLabel={t('إجراءات', 'Actions')}
        lateReason={({ o }) => (!o.complete && o.deliver_by ? lateLine(t('التسليم قبل', 'Deliver by'), o.deliver_by, language, now) : undefined)}
        quietRow={({ o }) => o.complete}
        total={rows.length} filtered={list.filtered} resetKey={list.resetKey} limit={list.limit} onLimitChange={list.setLimit} sort={list.sort} onSortChange={list.setSort}
        empty={{ text: t('لا توجد أوامر بانتظار الاستلام.', 'No orders waiting for delivery.') }} />
    </div>
  </ScreenState>;
}

/** A delivery's order, one of its receipts, or a receipt form, by what is open. */
function DeliveryArea({ loaded, settling, order, receiptId, form, canReceive, onBack, nav }: {
  loaded: Loaded<DeliveriesData>; settling: boolean; order: DeliveryOrder | null; receiptId: string; form: string; canReceive: boolean;
  onBack: () => void; nav: DeliveryNav;
}) {
  const { t, dir } = useProcWords();
  const narrow = useNarrowScreen();
  const listName = t('الاستلام', 'Deliveries');
  const reload = () => void loaded.reload();
  if (order && form === 'receipt-new' && canReceive) {
    return <ReceiptForm order={order} onClose={() => nav.back({})} onDone={async (id) => { nav.replace({ receipt: id }); await loaded.reload(); }} />;
  }
  if (order && receiptId) return <ReceiptRecord id={receiptId} order={order} form={form} nav={nav} onChanged={reload} />;
  if (order) return <DeliveryRecord order={order} canReceive={canReceive} onBack={onBack} open={nav.push} loaded={loaded} />;
  const status: ScreenStatus = loaded.data && !settling ? 'failed' : loaded.error ? 'failed' : 'loading';
  return <div className="proc-std" dir={dir}>
    <PhoneBack label={listName} onBack={onBack} />
    <PageTop title={listName} phone={narrow} breadcrumb={[{ label: listName, href: window.location.pathname, onClick: onBack }]} />
    <ScreenState status={status} loading={{ variant: 'record-body', label: t('جارٍ تحميل الاستلام', 'Loading deliveries') }}
      failed={{ message: loaded.error || t('لم يعد هذا الأمر في قائمة الاستلام. ارجع إلى القائمة.', 'This order is no longer in the deliveries list. Go back to the list.'), onRetry: loaded.retry, attempt: loaded.attempt }}>
      <span />
    </ScreenState>
  </div>;
}

function DeliveryRecord({ order: o, canReceive, onBack, open, loaded }: { order: DeliveryOrder; canReceive: boolean; onBack: () => void; open: (patch: { receipt?: string; form?: string }) => void; loaded: Loaded<DeliveriesData> }) {
  const { t, isAr, dir } = useProcWords();
  const focusRef = useFocusTitle<HTMLDivElement>(`delivery-${o.id}`);
  const narrow = useNarrowScreen();
  const listName = t('الاستلام', 'Deliveries');
  const receive = canReceive && <Button icon={<icons.plus />} fullWidth={narrow} onClick={() => open({ form: 'receipt-new' })}>{t('تسجيل تسليم', 'Record a delivery')}</Button>;
  return <div className="proc-std" dir={dir} ref={focusRef}>
    <PhoneBack label={listName} onBack={onBack} />
    <PageTop title={<Num>{o.number}</Num>} phone={narrow} action={receive || undefined}
      subtitle={<>{supplierName(o.supplier, isAr)} · {o.project?.name ?? '—'}{o.deliver_by && <> · {t('التسليم قبل', 'Deliver by')} <Day value={o.deliver_by} /></>}</>}
      breadcrumb={[{ label: listName, href: window.location.pathname, onClick: onBack }, { label: o.number }]} />
    <LoadFailure loaded={loaded} />
    <div className="proc-std-row"><Chip tone={o.complete ? 'success' : 'sand'}>{deliveryState(o, isAr)}</Chip></div>
    {o.delivery_note && <Note>{t('ملاحظة التسليم:', 'Delivery note:')} {o.delivery_note}</Note>}
    <Card id="proc-delivery-lines" title={t('البنود', 'Lines')}>
      <LineTable<OrderLine> label={t('البنود', 'Lines')} rows={o.lines} rowKey={(l) => l.id} title={(l) => l.description}
        columns={[
          { key: 'ordered', label: t('المطلوب', 'Ordered'), render: (l) => <QtyUnit qty={l.issued_qty} unit={l.unit} /> },
          { key: 'accepted', label: t('المقبول', 'Accepted'), render: (l) => <QtyUnit qty={l.accepted} /> },
          { key: 'held', label: t('المحجوز', 'Held'), render: (l) => <QtyUnit qty={l.held} /> },
          { key: 'open', label: t('المتبقي', 'Open'), render: (l) => <QtyUnit qty={l.open} /> },
        ]} />
    </Card>
    <Card id="proc-delivery-receipts" title={t('الاستلامات', 'Receipts')}>
      {o.receipts.length === 0 && <p className="proc-std-quiet">{t('لم يُسجَّل تسليم بعد.', 'No delivery recorded yet.')}</p>}
      {o.receipts.length > 0 && <ul className="proc-std-files__list">{o.receipts.map((r) => <li key={r.id}>
        <Button tone="secondary" onClick={() => open({ receipt: r.id })}><Num>{r.number}</Num> · {word(RECEIPT_STATUS, r.status, isAr)}</Button>
        <Day value={r.delivered_on} />
      </li>)}</ul>}
    </Card>
    <PhoneBottom>{receive || null}</PhoneBottom>
  </div>;
}

// ---------------------------------------------------------------- the delivery form (L4)

interface LineQty { delivered: string; held: string; rejected: string; reason: string }

function ReceiptForm({ order, existing, onDone, onClose }: { order: DeliveryOrder; existing?: Receipt; onDone: (id: string) => Promise<void>; onClose: () => void }) {
  const { t, dir } = useProcWords();
  const focusRef = useFocusTitle<HTMLDivElement>(`receipt-form-${order.id}-${existing?.id ?? 'new'}`);
  const narrow = useNarrowScreen();
  const api = useContext(ProcApiContext);
  const form = useStandardForm();
  const key = useMemo(() => procRequestKey(), []);
  // UIR-7 / L4.4: what is typed on site stays as a draft, by receipt and version (or by order for a new one).
  const [draft, setDraft, clearDraft] = useDraft<{ f: { delivered_on: string; delivery_ref: string; note: string }; q: Record<string, LineQty> }>(
    existing ? `procurement-receipt-${existing.id}` : `procurement-receipt-new-${order.id}`,
    {
      // A new delivery's date is kept only once the person picks one; until then it is today, whichever day they resume.
      f: { delivered_on: existing?.delivered_on ?? '', delivery_ref: existing?.delivery_ref ?? '', note: existing?.note ?? '' },
      q: Object.fromEntries(order.lines.map((l) => {
        const r = existing?.lines.find((x) => x.order_line_id === l.id);
        return [l.id, { delivered: r?.delivered ?? '', held: r?.held ?? '', rejected: r?.rejected ?? '', reason: r?.reason ?? '' }];
      })),
    },
    { baseVersion: existing ? String(existing.version) : String(order.issued_version) });
  const { f, q } = draft;
  const setF = (next: typeof f) => setDraft((d) => ({ ...d, f: next }));
  const setQ = (next: (cur: typeof q) => typeof q) => setDraft((d) => ({ ...d, q: next(d.q) }));
  const [savedId, setSavedId] = useState('');
  const action = useProcAction();
  const save = async () => {
    if (!form.check()) return;
    let id = '';
    const ok = await action.run('receipt', async () => {
      const lines = Object.entries(q).filter(([, v]) => v.delivered.trim() !== '').map(([lineId, v]) => ({ order_line_id: lineId, delivered: asciiNumber(v.delivered),
        held: asciiNumber(v.held || '0'), rejected: asciiNumber(v.rejected || '0'), reason: v.reason }));
      const r = await api.receiptAction('save', { ...(existing ? { id: existing.id, version: existing.version } : { order_id: order.id, request_key: key }), ...f, delivered_on: f.delivered_on || riyadhToday(), lines });
      id = r.id;
    });
    if (ok) { clearDraft(); setSavedId(id || existing?.id || ''); }
  };
  const title = existing ? t('تعديل المسودة', 'Edit the draft') : t('تسجيل تسليم', 'Record a delivery');
  const back = existing ? existing.number : order.number;
  const saveButton = <Button fullWidth={narrow} busy={action.busy === 'receipt'} disabled={Boolean(savedId)} result={savedId ? 'saved' : undefined} savable
    onResultEnd={() => void onDone(savedId)} onClick={() => void save()}>{t('حفظ المسودة', 'Save the draft')}</Button>;
  const setLine = (id: string, patch: Partial<LineQty>) => setQ((cur) => ({ ...cur, [id]: { ...cur[id]!, ...patch } }));
  return <div className="proc-std" dir={dir} ref={focusRef}>
    <PhoneBack label={back} onBack={onClose} />
    <PageTop title={title} phone={narrow} subtitle={<Code>{order.number}</Code>}
      breadcrumb={[{ label: t('الاستلام', 'Deliveries'), href: window.location.pathname, onClick: onClose }, { label: back, href: window.location.pathname, onClick: onClose }, { label: title }]} />
    <Note>{t('تسليم (مسودة لا تحتسب حتى الاعتماد)', 'A delivery (a draft counts for nothing until finalised)')}</Note>
    <ActionFailure action={action} />
    <StandardForm form={form} className="proc-std-stack" onSubmit={() => { void save(); }}>
      <DatePicker label={t('تاريخ التسليم', 'Delivered on')} value={f.delivered_on || riyadhToday()} allowPast max={riyadhToday()} onChange={(v) => setF({ ...f, delivered_on: v || riyadhToday() })} />
      <FormRow>
        <TextField label={t('رقم مذكرة التسليم', 'Delivery note number')} value={f.delivery_ref} maxLength={80} onChange={(v) => setF({ ...f, delivery_ref: v })} />
        <TextField label={t('ملاحظة', 'Note')} value={f.note} maxLength={2000} onChange={(v) => setF({ ...f, note: v })} />
      </FormRow>
      {order.lines.map((l) => <div key={l.id} className="proc-std-line-form">
        <div className="proc-std-line-form__head"><span>{l.description}</span><span>({t('متبقٍ', 'open')} <QtyUnit qty={l.open} unit={l.unit} />)</span></div>
        <FormRow keepTogether>
          <TextField label={t('المُسلَّم', 'Delivered')} value={q[l.id]?.delivered ?? ''} inputMode="decimal" dir="ltr" validate={decimalCheck(t, true)} onChange={(v) => setLine(l.id, { delivered: v })} />
          <TextField label={t('المحجوز', 'Held')} value={q[l.id]?.held ?? ''} inputMode="decimal" dir="ltr" validate={decimalCheck(t, true)} onChange={(v) => setLine(l.id, { held: v })} />
          <TextField label={t('المرفوض', 'Rejected')} value={q[l.id]?.rejected ?? ''} inputMode="decimal" dir="ltr" validate={decimalCheck(t, true)} onChange={(v) => setLine(l.id, { rejected: v })} />
        </FormRow>
        <TextField label={t('السبب', 'Reason')} value={q[l.id]?.reason ?? ''} maxLength={500} onChange={(v) => setLine(l.id, { reason: v })} />
      </div>)}
      <Note>{t('المقبول = المُسلَّم ناقص المحجوز والمرفوض. ما يتجاوز المطلوب يُحجز تلقائياً عند الاعتماد.', 'Accepted = delivered less held and rejected. Anything past what was ordered is held automatically when finalised.')}</Note>
      {!narrow && <div className="proc-std-actions">{saveButton}<Button tone="quiet" onClick={onClose}>{t('إغلاق', 'Close')}</Button></div>}
      {narrow && <div><Button tone="quiet" onClick={onClose}>{t('إغلاق', 'Close')}</Button></div>}
    </StandardForm>
    <PhoneBottom>{saveButton}</PhoneBottom>
  </div>;
}

function CorrectForm({ r, onDone, onClose }: { r: Receipt; onDone: () => Promise<void>; onClose: () => void }) {
  const { t, dir } = useProcWords();
  const focusRef = useFocusTitle<HTMLDivElement>(`correct-${r.id}`);
  const narrow = useNarrowScreen();
  const api = useContext(ProcApiContext);
  const form = useStandardForm();
  // UIR-7 / L4.4: the correction stays as a draft for this receipt version.
  const [draft, setDraft, clearDraft] = useDraft<{ q: Record<string, { accepted: string; held: string; rejected: string }>; reason: string }>(
    `procurement-correct-${r.id}`,
    { q: Object.fromEntries(r.lines.map((l) => [l.order_line_id, { accepted: l.accepted, held: l.held, rejected: l.rejected }])), reason: '' },
    { baseVersion: String(r.version) });
  const { q, reason } = draft;
  const setQ = (next: typeof q) => setDraft((d) => ({ ...d, q: next }));
  const setReason = (next: string) => setDraft((d) => ({ ...d, reason: next }));
  const [saved, setSaved] = useState(false);
  const action = useProcAction();
  const save = async () => {
    if (!form.check()) return;
    const ok = await action.run('correct', () => api.receiptAction('correct', { id: r.id, version: r.version, reason,
      lines: Object.entries(q).map(([id, v]) => ({ order_line_id: id, accepted: asciiNumber(v.accepted), held: asciiNumber(v.held), rejected: asciiNumber(v.rejected) })) }));
    if (ok) { clearDraft(); setSaved(true); }
  };
  const title = t('تصحيح الاستلام', 'Correct the receipt');
  const saveButton = <Button fullWidth={narrow} busy={action.busy === 'correct'} disabled={saved} result={saved ? 'saved' : undefined} savable onResultEnd={() => void onDone()}
    onClick={() => void save()}>{t('حفظ التصحيح', 'Save the correction')}</Button>;
  return <div className="proc-std" dir={dir} ref={focusRef}>
    <PhoneBack label={r.number} onBack={onClose} />
    <PageTop title={title} phone={narrow} breadcrumb={[{ label: t('الاستلام', 'Deliveries'), href: window.location.pathname, onClick: onClose }, { label: r.number, href: window.location.pathname, onClick: onClose }, { label: title }]} />
    <Note>{t('تصحيح الاستلام (نسخة جديدة تصل للمالية)', 'Correct the receipt (a new version goes to Finance)')}</Note>
    <ActionFailure action={action} />
    <StandardForm form={form} className="proc-std-stack" onSubmit={() => { void save(); }}>
      {r.lines.map((l) => <div key={l.order_line_id} className="proc-std-line-form">
        <div className="proc-std-line-form__head"><span>{l.description}</span><span>{t('المُسلَّم', 'Delivered')} <QtyUnit qty={l.delivered} unit={l.unit} /></span></div>
        <FormRow keepTogether>
          {(['accepted', 'held', 'rejected'] as const).map((k) => <TextField key={k} label={k === 'accepted' ? t('المقبول', 'Accepted') : k === 'held' ? t('المحجوز', 'Held') : t('المرفوض', 'Rejected')}
            value={q[l.order_line_id]?.[k] ?? ''} inputMode="decimal" dir="ltr" required validate={decimalCheck(t, false)}
            onChange={(v) => setQ({ ...q, [l.order_line_id]: { ...q[l.order_line_id]!, [k]: v } })} />)}
        </FormRow>
      </div>)}
      <TextField label={t('سبب التصحيح', 'Why it is corrected')} value={reason} maxLength={500} required textarea rows={3}
        validate={(v) => (v.trim() ? undefined : t('اكتب سبب التصحيح.', 'Write why it is corrected.'))} onChange={setReason} />
      {!narrow && <div className="proc-std-actions">{saveButton}<Button tone="quiet" onClick={onClose}>{t('إغلاق', 'Close')}</Button></div>}
      {narrow && <div><Button tone="quiet" onClick={onClose}>{t('إغلاق', 'Close')}</Button></div>}
    </StandardForm>
    <PhoneBottom>{saveButton}</PhoneBottom>
  </div>;
}

// ---------------------------------------------------------------- the receipt (L2)

function ReceiptRecord({ id, order, form, nav, onChanged }: { id: string; order: DeliveryOrder; form: string; nav: DeliveryNav; onChanged: () => void }) {
  const { t, isAr, dir } = useProcWords();
  const focusRef = useFocusTitle<HTMLDivElement>(`receipt-${id}-${form}`);
  const rememberRecord = useKeepScroll(form !== 'receipt-edit' && form !== 'correct');
  const narrow = useNarrowScreen();
  const api = useContext(ProcApiContext);
  const confirmed = useConfirmed();
  const loaded = useProcData((a) => a.receipt(id), [id]);
  const [asking, setAsking] = useState<'finalise' | 'discard' | null>(null);
  const r = loaded.data;
  const done = async () => { await loaded.reload(); onChanged(); };
  const back = () => nav.back({});
  if (r && form === 'receipt-edit' && r.can?.edit) {
    return <ReceiptForm order={order} existing={r} onClose={() => nav.back({ receipt: id })} onDone={async () => { nav.back({ receipt: id }); await done(); }} />;
  }
  if (r && form === 'correct' && r.can?.correct) {
    return <CorrectForm r={r} onClose={() => nav.back({ receipt: id })} onDone={async () => { nav.back({ receipt: id }); await done(); }} />;
  }
  const status: ScreenStatus = r ? 'ready' : loaded.error ? 'failed' : 'loading';
  const can = r?.can ?? { edit: false, finalise: false, correct: false, history: false };
  return <div className="proc-std" dir={dir} ref={focusRef}>
    <PhoneBack label={order.number} onBack={back} />
    <PageTop title={r ? <><Num>{r.number}</Num> <Num className="text-brand-earth">{`v${r.version}`}</Num></> : t('الاستلام', 'Receipt')} phone={narrow}
      subtitle={r ? <><Day value={r.delivered_on} />{r.delivery_ref ? <> · <Code>{r.delivery_ref}</Code></> : ''}
        {r.finance && <> · {t('المالية', 'Finance')}: {r.finance.outcome ? word(OUTCOME, r.finance.outcome, isAr) : r.finance.receiver_on ? t('لم ترد بعد', 'not answered yet') : t('متوقفة', 'off')}</>}</> : undefined}
      breadcrumb={[{ label: t('الاستلام', 'Deliveries'), href: window.location.pathname, onClick: nav.list }, { label: order.number, href: window.location.pathname, onClick: back }, { label: r?.number ?? t('الاستلام', 'Receipt') }]} />
    <ScreenState status={status} loading={{ variant: 'record-body', label: t('جارٍ تحميل الاستلام', 'Loading the receipt') }}
      failed={{ message: loaded.error, onRetry: loaded.retry, attempt: loaded.attempt }}>
      {r && <div className="proc-std-stack">
        <div className="proc-std-row">
          <Chip tone={r.status === 'final' ? 'success' : r.status === 'void' ? 'quiet' : 'sand'}>{word(RECEIPT_STATUS, r.status, isAr)}</Chip>
          {/* BW-1: the delivery that completed the order says so here; the order has left the open list. */}
          {order.complete && <Chip tone="success">{t('استُلم كاملاً', 'Fully received')}</Chip>}
        </div>
        {can.finalise && <Card id="proc-receipt-next" title={t('الخطوة التالية', 'Next step')} tone="next">
          <p className="proc-std-quiet">{t('المسودة لا تحتسب حتى تُعتمد، وبعد الاعتماد تصل الكميات المقبولة للمالية.', 'A draft counts for nothing until it is finalised; then the accepted quantities reach Finance.')}</p>
          <div className="proc-std-actions"><Button onClick={() => setAsking('finalise')}>{t('اعتماد الاستلام وإرساله للمالية', 'Finalise and send to Finance')}</Button></div>
        </Card>}
        <Card id="proc-receipt-lines" title={t('البنود', 'Lines')}>
          <LineTable label={t('البنود', 'Lines')} rows={r.lines} rowKey={(l) => l.order_line_id}
            title={(l) => <span className="flex flex-col">{l.description}{l.reason ? <span className="proc-std-quiet">{l.reason}</span> : null}</span>}
            columns={[
              { key: 'delivered', label: t('المُسلَّم', 'Delivered'), render: (l) => <QtyUnit qty={l.delivered} /> },
              { key: 'accepted', label: t('المقبول', 'Accepted'), render: (l) => <QtyUnit qty={l.accepted} /> },
              { key: 'held', label: t('المحجوز', 'Held'), render: (l) => <QtyUnit qty={l.held} /> },
              { key: 'rejected', label: t('المرفوض', 'Rejected'), render: (l) => <QtyUnit qty={l.rejected} /> },
            ]} />
        </Card>
        <Card id="proc-receipt-files" title={t('الملفات', 'Files')}>
          <ProcFiles files={r.files} capture attachLabel={t('صورة أو مذكرة التسليم', 'Photo or delivery note')}
            onAttach={can.edit ? async (file) => { await api.fileAction('attach', { entity: 'receipt', entity_id: r.id, file_id: await api.upload(file), kind: 'delivery' }); await loaded.reload(); } : undefined} />
        </Card>
        {(can.edit || can.correct || can.history) && <div className="proc-std-actions">
          {can.edit && <Button tone="secondary" onClick={() => { rememberRecord(); nav.push({ receipt: id, form: 'receipt-edit' }); }}>{t('تعديل المسودة', 'Edit the draft')}</Button>}
          {can.correct && <Button tone="secondary" onClick={() => { rememberRecord(); nav.push({ receipt: id, form: 'correct' }); }}>{t('تصحيح', 'Correct')}</Button>}
          {can.edit && <Button tone="quiet" onClick={() => setAsking('discard')}>{t('حذف المسودة', 'Discard the draft')}</Button>}
          {can.history && <HistoryButton entity="receipt" id={r.id} />}
        </div>}
        {(r.versions ?? []).length > 1 && <Card id="proc-receipt-versions" title={t('النسخ', 'Versions')}>
          <ul className="proc-std-lines">{(r.versions ?? []).map((v) => <li key={v.version}><Num>{`v${v.version}`}</Num> · {v.reason ?? '—'} · {personName(v.by, isAr)} · <When value={v.at} /></li>)}</ul>
        </Card>}
        <ConfirmAction open={asking === 'finalise'} onClose={() => setAsking(null)} title={t('اعتماد الاستلام', 'Finalise the receipt')}
          consequence={t(`اعتماد ${r.number} وإرسال الكميات المقبولة للمالية؟ لا تتغير بعدها إلا بتصحيح.`, `Finalise ${r.number} and send the accepted quantities to Finance? After this only a correction changes them.`)}
          actionLabel={t('اعتماد الاستلام وإرساله للمالية', 'Finalise and send to Finance')}
          onConfirm={confirmed(async () => { await api.receiptAction('finalise', { id: r.id, version: r.version }); await done(); })} />
        <ConfirmAction open={asking === 'discard'} onClose={() => setAsking(null)} title={t('حذف المسودة', 'Discard the draft')}
          consequence={t(`حذف مسودة ${r.number}؟ تُلغى المسودة وما سُجّل فيها من كميات، ولا يمكن استرجاعها.`, `Discard the draft ${r.number}? The draft and the quantities typed in it are dropped and cannot be brought back.`)}
          actionLabel={t('حذف المسودة', 'Discard the draft')}
          onConfirm={confirmed(async () => { await api.receiptAction('discard', { id: r.id }); onChanged(); back(); })} />
      </div>}
    </ScreenState>
  </div>;
}

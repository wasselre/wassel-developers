/**
 * Finance → «الفواتير»: what other workspaces sent for bills (accepted deliveries, company-paid
 * repairs, legal holds), the supplier bills, registering one, and a bill's page: ordered, accepted and
 * billed quantities side by side, every open hold with its owner, approvals, and its versions and files.
 * The database matches and decides; the screen shows what it said (app_fin_bill*, app_fin_*_take).
 */
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Check, FilePlus2, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import { finRequestKey, type BillDetail, type BillFields, type BillLineInput, type BillRow, type BillSource, type Commitment, type CostCode, type RepairIn } from '@/lib/finance/api';
import { BILL_SOURCE, BILL_STATUS, HOLD_KIND, HOLD_OWNER, word } from '@/lib/finance/labels';
import { lineAmount, money, qtyText, toHalalas, fromHalalas, vatPreview } from '@/lib/finance/money';
import { HANDOFF_STATUS_WORDS } from '@/lib/handoffs/api';
import { partyName, type Party } from '@/lib/parties/api';
import { AmountLines, ConfirmStep, Empty, Field, FilePick, HandoffFiles, Heading, Loading, Note, Pill, ReasonForm, Refusal, Section, day, nameOf, personName,
  repairCostLine,
  riyadhToday, useAct, useFinApi, useFinLoad, useIsAr, useMe, useT, type Tone } from './parts';

const STATUS_TONE: Record<string, Tone> = { on_hold: 'bad', ready: 'warn', registered: 'warn', approved: 'good', exported: 'info', posted: 'info', part_paid: 'info', paid: 'good', cancelled: 'quiet' };
const FILTERS: Array<{ key: string; ar: string; en: string; status: string[] | null }> = [
  { key: 'open', ar: 'قيد العمل', en: 'Open', status: ['registered', 'on_hold', 'ready'] },
  { key: 'approved', ar: 'معتمدة', en: 'Approved', status: ['approved', 'exported', 'posted', 'part_paid'] },
  { key: 'paid', ar: 'مسددة', en: 'Paid', status: ['paid'] },
  { key: 'all', ar: 'الكل', en: 'All', status: null },
];

function SupplierPicker({ value, onChange }: { value: Party | null; onChange: (p: Party | null) => void }) {
  const t = useT(); const isAr = useIsAr();
  const [q, setQ] = useState('');
  const { data } = useFinLoad((a) => (q.trim().length >= 2 ? a.parties.list(q.trim(), false, 20) : Promise.resolve(null)), [q]);
  if (value) return <div className="flex flex-wrap items-center gap-2 text-xs"><strong>{partyName(value, isAr)}</strong>
    {value.vat_number && <span className="text-charcoal/60">{t('ضريبي', 'VAT')} {value.vat_number}</span>}
    <button type="button" className="app-secondary" onClick={() => onChange(null)}><X size={12} />{t('تغيير', 'Change')}</button></div>;
  return <div className="space-y-1">
    <input className="form-input w-full text-xs" placeholder={t('اكتب اسم المورد أو رقمه', 'Type the supplier\'s name or number')} value={q} onChange={(e) => setQ(e.target.value)} />
    {data && <ul className="max-h-40 overflow-y-auto rounded-lg border border-[#e3ccb866] text-xs">{data.parties.map((p) => <li key={p.id}>
      <button type="button" className="w-full px-2 py-1 text-start hover:bg-cream/40" onClick={() => onChange(p)}>{partyName(p, isAr)} {p.cr_number ? `· ${p.cr_number}` : ''}</button>
    </li>)}{data.parties.length === 0 && <li className="px-2 py-1 text-charcoal/60">{t('لا نتائج. يُضاف المورد من قسم المستفيدين أو المشتريات.', 'No match. Suppliers are added under Payees or in Procurement.')}</li>}</ul>}
  </div>;
}

function LinesEditor({ lines, setLines, orderLines }: { lines: BillLineInput[]; setLines: (l: BillLineInput[]) => void; orderLines?: Array<Record<string, unknown>> }) {
  const t = useT(); const isAr = useIsAr();
  const set = (i: number, patch: Partial<BillLineInput>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  return <div className="space-y-2">
    {lines.map((l, i) => <div key={i} className="grid gap-2 rounded-lg bg-white/70 p-2 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,0.6fr)_minmax(0,0.8fr)_auto] sm:items-end">
      {orderLines ? <Field label={t('سطر الأمر', 'Order line')}>
        <select className="form-input w-full text-xs" value={l.order_line_id ?? ''} onChange={(e) => {
          const o = orderLines.find((x) => String(x.line_id) === e.target.value);
          set(i, { order_line_id: e.target.value, description: o ? String(o.description ?? '') : l.description, unit_price: o ? String(o.unit_price ?? '') : l.unit_price });
        }} required>
          <option value="">{t('اختر', 'Choose')}</option>
          {orderLines.map((o, idx) => <option key={String(o.line_id)} value={String(o.line_id)}>{String(o.line_no ?? idx + 1)}. {String(o.description ?? '')} · {qtyText(o.qty)} × {money(o.unit_price, isAr)}</option>)}
        </select></Field>
        : <Field label={t('الوصف', 'Description')}><input className="form-input w-full text-xs" value={l.description ?? ''} onChange={(e) => set(i, { description: e.target.value })} /></Field>}
      <Field label={t('الكمية', 'Quantity')}><input className="form-input w-full text-xs" dir="ltr" inputMode="decimal" value={l.qty} onChange={(e) => set(i, { qty: e.target.value })} required /></Field>
      <Field label={t('سعر الوحدة (ر.س)', 'Unit price (SAR)')} hint={lineAmount(l.qty, l.unit_price) ? money(lineAmount(l.qty, l.unit_price), isAr) : undefined}>
        <input className="form-input w-full text-xs" dir="ltr" inputMode="decimal" value={l.unit_price} onChange={(e) => set(i, { unit_price: e.target.value })} required /></Field>
      <button type="button" className="app-secondary" aria-label={t('حذف السطر', 'Remove line')} onClick={() => setLines(lines.filter((_, j) => j !== i))}><Trash2 size={14} /></button>
    </div>)}
    <button type="button" className="app-secondary" onClick={() => setLines([...lines, { order_line_id: '', description: '', qty: '', unit_price: '' }])}><Plus size={14} />{t('سطر', 'Line')}</button>
  </div>;
}

/** The preview of a bill's amount from its lines or its amount before VAT, the database's rule. */
function preview(lines: BillLineInput[] | null, beforeVat: string, rate: string) {
  if (lines) {
    let sum = 0;
    for (const l of lines) { const a = toHalalas(lineAmount(l.qty, l.unit_price)); if (a === null) return null; sum += a; }
    return vatPreview(fromHalalas(sum), rate);
  }
  return vatPreview(beforeVat, rate);
}

function RegisterBill({ onDone, onClose, procurementLive, codes, repairs, defaultRate }: { onDone: (id: string) => Promise<void>; onClose: () => void; procurementLive: boolean;
  codes: CostCode[]; repairs: RepairIn[]; defaultRate: string }) {
  const api = useFinApi(); const t = useT(); const isAr = useIsAr();
  const [source, setSource] = useState<BillSource>(procurementLive ? 'order' : 'manual');
  const [supplier, setSupplier] = useState<Party | null>(null);
  const [f, setF] = useState({ bill_number: '', bill_date: riyadhToday(), due_date: '', cost_code: '', project_id: '', before_vat: '', vat_rate: defaultRate, note: '' });
  const [order, setOrder] = useState<Commitment | null>(null);
  const [repair, setRepair] = useState<string>('');
  const [lines, setLines] = useState<BillLineInput[]>([]);
  const [file, setFile] = useState<string | null>(null);
  const [orderFile, setOrderFile] = useState<string | null>(null);
  const [receiptFile, setReceiptFile] = useState<string | null>(null);
  const [key] = useState(() => finRequestKey('bill'));
  const { busy, error, act } = useAct();
  const commitments = useFinLoad((a) => (source === 'order' ? a.funding(false).then((x) => x.commitments.filter((c) => c.status === 'open')) : Promise.resolve([] as Commitment[])), [source]);
  const projects = useFinLoad((a) => a.projects(null), []);
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }));
  const p = preview(source === 'order' || lines.length > 0 ? lines : null, f.before_vat, f.vat_rate);
  const sources: BillSource[] = procurementLive ? ['order', 'repair', 'other'] : ['manual', 'repair', 'other'];
  return <form className="space-y-3 rounded-xl border border-[#e3ccb866] bg-cream/20 p-3" onSubmit={(e) => {
    e.preventDefault();
    if (!supplier || !file) return;
    const fields: BillFields = { source, party_id: supplier.id, bill_number: f.bill_number, bill_date: f.bill_date, due_date: f.due_date || null,
      vat_rate: f.vat_rate, file_id: file, note: f.note || null };
    if (source === 'order') Object.assign(fields, { order_id: order?.order_id, lines });
    else {
      Object.assign(fields, { cost_code: f.cost_code, project_id: f.project_id || null });
      if (lines.length > 0) fields.lines = lines; else fields.before_vat = f.before_vat;
    }
    if (source === 'repair') fields.repair_handoff_id = repair;
    if (source === 'manual') Object.assign(fields, { order_file_id: orderFile, receipt_file_id: receiptFile });
    void act(async () => { const b = await api.registerBill(fields, key); await onDone(b.id); });
  }}>
    <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="text-sm font-semibold">{t('تسجيل فاتورة مورد', 'Register a supplier bill')}</h4>
      <button type="button" className="app-secondary" onClick={onClose}><X size={14} />{t('إغلاق', 'Close')}</button></div>
    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t('مصدر الفاتورة', 'Where the bill comes from')}>
      {sources.map((s) => <button key={s} type="button" role="radio" aria-checked={source === s} className={source === s ? 'app-button' : 'app-secondary'}
        onClick={() => { setSource(s); setLines([]); setOrder(null); }}>{word(BILL_SOURCE, s, isAr)}</button>)}
    </div>
    {source === 'manual' && <Note>{t('المشتريات متوقفة: أرفق صورة أمر الشراء وسند الاستلام، وتُعلَّم الفاتورة يدوية.', 'Procurement is off: attach the order and the receipt; the bill is marked manual.')}</Note>}
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label={t('المورد', 'Supplier')}><SupplierPicker value={supplier} onChange={setSupplier} /></Field>
      <Field label={t('رقم فاتورة المورد', 'Supplier\'s bill number')}><input className="form-input w-full text-xs" value={f.bill_number} maxLength={60} onChange={(e) => set('bill_number', e.target.value)} required /></Field>
      <Field label={t('تاريخ الفاتورة', 'Bill date')}><input type="date" className="form-input w-full text-xs" value={f.bill_date} max={riyadhToday()} onChange={(e) => set('bill_date', e.target.value)} required /></Field>
      <Field label={t('تاريخ الاستحقاق', 'Due date')}><input type="date" className="form-input w-full text-xs" value={f.due_date} min={f.bill_date} onChange={(e) => set('due_date', e.target.value)} /></Field>
    </div>
    {source === 'order' && <Field label={t('أمر الشراء (التزامات المالية)', 'Purchase order (Finance commitments)')}>
      <select className="form-input w-full text-xs" value={order?.id ?? ''} onChange={(e) => {
        const c = (commitments.data ?? []).find((x) => x.id === e.target.value) ?? null;
        setOrder(c);
        setLines((c?.lines ?? []).map((l) => ({ order_line_id: String(l.line_id ?? ''), description: String(l.description ?? ''), qty: String(l.qty ?? ''), unit_price: String(l.unit_price ?? '') })));
      }} required>
        <option value="">{t('اختر', 'Choose')}</option>
        {(commitments.data ?? []).filter((c) => !supplier || !c.supplier || c.supplier.id === supplier.id).map((c) => <option key={c.id} value={c.id}>
          {c.order_number ?? c.order_id} · {nameOf(c.supplier, isAr)} · {money(c.amount.total, isAr)}</option>)}
      </select>
      {commitments.error && <span className="text-red-700">{commitments.error}</span>}
    </Field>}
    {source === 'repair' && <Field label={t('الصيانة', 'Repair')}>
      <select className="form-input w-full text-xs" value={repair} onChange={(e) => setRepair(e.target.value)} required>
        <option value="">{t('اختر', 'Choose')}</option>
        {repairs.filter((r) => !r.bill && r.status !== 'refused').map((r) => <option key={r.id} value={r.id}>{nameOf(r.contractor, isAr)} · {r.project?.name ?? '—'} · {money((r.payload.amount as { total?: string } | undefined)?.total, isAr)}</option>)}
      </select></Field>}
    {source !== 'order' && <div className="grid gap-3 sm:grid-cols-2">
      <Field label={t('بند التكلفة', 'Cost code')}>
        <select className="form-input w-full text-xs" value={f.cost_code} onChange={(e) => set('cost_code', e.target.value)} required>
          <option value="">{t('اختر', 'Choose')}</option>{codes.map((c) => <option key={c.id} value={c.code}>{c.code} · {nameOf(c, isAr)}</option>)}
        </select></Field>
      {source !== 'repair' && <Field label={t('المشروع (اختياري)', 'Project (optional)')}>
        <select className="form-input w-full text-xs" value={f.project_id} onChange={(e) => set('project_id', e.target.value)}>
          <option value="">{t('بلا مشروع', 'No project')}</option>{(projects.data ?? []).map((pr) => <option key={pr.id} value={pr.id}>{pr.name ?? '—'}</option>)}
        </select></Field>}
    </div>}
    {source === 'order' ? (order && <LinesEditor lines={lines} setLines={setLines} orderLines={order.lines} />) : <>
      {lines.length === 0 && <Field label={t('المبلغ قبل الضريبة (ر.س)', 'Amount before VAT (SAR)')}><input className="form-input w-48 max-w-full text-xs" dir="ltr" inputMode="decimal" value={f.before_vat} onChange={(e) => set('before_vat', e.target.value)} required /></Field>}
      {lines.length === 0 ? <button type="button" className="app-secondary" onClick={() => setLines([{ description: '', qty: '1', unit_price: f.before_vat }])}><Plus size={14} />{t('تفصيل بالأسطر', 'Itemise in lines')}</button>
        : <LinesEditor lines={lines} setLines={setLines} />}
    </>}
    <div className="grid gap-3 sm:grid-cols-[minmax(0,0.4fr)_minmax(0,1fr)] sm:items-end">
      <Field label={t('نسبة الضريبة %', 'VAT rate %')}><input className="form-input w-full text-xs" dir="ltr" inputMode="decimal" value={f.vat_rate} onChange={(e) => set('vat_rate', e.target.value)} required /></Field>
      <div className="rounded-lg bg-white/70 p-2 text-xs">{p ? <AmountLines amount={{ before_vat: p.before_vat, vat_rate: f.vat_rate, vat: p.vat, total: p.total }} /> : t('يظهر المبلغ عند إدخاله.', 'The amount shows once entered.')}</div>
    </div>
    <div className="grid gap-3 sm:grid-cols-3">
      <FilePick label={t('الفاتورة كما وصلت', 'The bill as received')} fileId={file} onChange={(id) => setFile(id)} />
      {source === 'manual' && <FilePick label={t('أمر الشراء', 'Purchase order')} fileId={orderFile} onChange={(id) => setOrderFile(id)} />}
      {source === 'manual' && <FilePick label={t('سند الاستلام', 'Receipt')} fileId={receiptFile} onChange={(id) => setReceiptFile(id)} />}
    </div>
    <Field label={t('ملاحظة', 'Note')}><input className="form-input w-full text-xs" value={f.note} maxLength={1000} onChange={(e) => set('note', e.target.value)} /></Field>
    <div className="flex flex-wrap items-center gap-2">
      <button type="submit" className="app-button" disabled={busy || !supplier || !file}><FilePlus2 size={14} />{t('تسجيل الفاتورة', 'Register the bill')}</button>
      {(!supplier || !file) && <span className="text-[11px] text-charcoal/60">{t('اختر المورد وأرفق الفاتورة.', 'Choose the supplier and attach the bill.')}</span>}
    </div>
    <Refusal text={error} />
  </form>;
}

function CorrectBill({ bill, onDone, onClose }: { bill: BillDetail; onDone: () => Promise<void>; onClose: () => void }) {
  const api = useFinApi(); const t = useT();
  const current = bill.versions.find((v) => v.status === 'current') ?? bill.versions[0];
  const [lines, setLines] = useState<BillLineInput[]>(() => (current?.lines ?? []).map((l) => ({ order_line_id: l.order_line_id, description: l.description, qty: String(l.qty), unit_price: l.unit_price })));
  const [beforeVat, setBeforeVat] = useState(current?.amount.before_vat ?? '');
  const [rate, setRate] = useState(current?.amount.vat_rate ?? '15.00');
  const [file, setFile] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const { busy, error, act } = useAct();
  const orderLines = bill.source === 'order' ? bill.order_lines.map((o) => ({ line_id: o.order_line_id, description: o.description, qty: o.ordered_qty, unit_price: o.order_unit_price })) : undefined;
  const p = preview(lines.length > 0 ? lines : null, beforeVat, rate);
  return <form className="space-y-2 rounded-lg bg-cream/30 p-3" onSubmit={(e) => {
    e.preventDefault();
    if (!file) return;
    void act(() => api.correctBill(bill.id, bill.version, lines.length > 0 ? { file_id: file, vat_rate: rate, lines, note: note || null } : { file_id: file, vat_rate: rate, before_vat: beforeVat, note: note || null }), onDone);
  }}>
    <p className="text-xs font-semibold">{t('فاتورة مصحّحة: نسخة جديدة، وتبقى السابقة في السجل.', 'A corrected bill: a new version; the earlier one stays in the history.')}</p>
    {lines.length > 0 || bill.source === 'order' ? <LinesEditor lines={lines} setLines={setLines} orderLines={orderLines} />
      : <Field label={t('المبلغ قبل الضريبة', 'Amount before VAT')}><input className="form-input w-48 max-w-full text-xs" dir="ltr" inputMode="decimal" value={beforeVat} onChange={(e) => setBeforeVat(e.target.value)} required /></Field>}
    <div className="grid gap-2 sm:grid-cols-[minmax(0,0.4fr)_minmax(0,1fr)] sm:items-end">
      <Field label={t('نسبة الضريبة %', 'VAT rate %')}><input className="form-input w-full text-xs" dir="ltr" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} /></Field>
      <div className="text-xs">{p && <AmountLines amount={{ before_vat: p.before_vat, vat_rate: rate, vat: p.vat, total: p.total }} />}</div>
    </div>
    <FilePick label={t('الفاتورة المصحّحة كما وصلت', 'The corrected bill as received')} fileId={file} onChange={(id) => setFile(id)} />
    <Field label={t('ما الذي تغيّر', 'What changed')}><input className="form-input w-full text-xs" value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} /></Field>
    <div className="flex flex-wrap gap-2"><button type="submit" className="app-button" disabled={busy || !file}>{t('حفظ النسخة المصحّحة', 'Save the corrected version')}</button>
      <button type="button" className="app-secondary" onClick={onClose}>{t('إغلاق', 'Close')}</button></div>
    <Refusal text={error} />
  </form>;
}

const BLOCKED: Record<string, [string, string]> = {
  four_eyes_required: ['سجّلتَ هذه الفاتورة أو صحّحتها، فيعتمدها زميل.', 'You registered or corrected this bill, so a colleague approves it.'],
  holds_open: ['عالج الإيقافات المفتوحة أولاً.', 'Resolve the open holds first.'],
  over_limit: ['المبلغ أعلى من حد اعتمادك.', 'The amount is above your approval limit.'],
};

function BillPage({ id, onBack }: { id: string; onBack: () => void }) {
  const api = useFinApi(); const t = useT(); const isAr = useIsAr();
  const { data: b, error, loading, reload } = useFinLoad((a) => a.bill(id), [id]);
  const [mode, setMode] = useState<'none' | 'correct' | 'cancel' | 'approve'>('none');
  const [resolving, setResolving] = useState<string | null>(null);
  const { busy, error: actError, act } = useAct();
  const Back = isAr ? ArrowRight : ArrowLeft;
  if (error) return <div className="space-y-2"><button type="button" className="app-secondary" onClick={onBack}><Back size={14} />{t('الفواتير', 'Bills')}</button><Refusal text={error} /></div>;
  if (!b) return <Loading />;
  const open = b.holds.filter((h) => h.status === 'open');
  const limitText = b.can.limit.limit ? money(b.can.limit.limit, isAr) : t('بلا حد', 'no limit');
  const costNow = repairCostLine(b, isAr);
  return <div className="space-y-3">
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className="app-secondary" onClick={onBack}><Back size={14} />{t('الفواتير', 'Bills')}</button>
      <h3 className="text-base font-semibold">{b.ref} · {nameOf(b.supplier, isAr)}</h3>
      <Pill tone={STATUS_TONE[b.status]} text={word(BILL_STATUS, b.status, isAr)} />
      <Pill tone="info" text={word(BILL_SOURCE, b.source, isAr)} />
      {b.manual && <Pill tone="warn" text={t('يدوية', 'Manual')} />}
      {loading && <Loading />}
    </div>
    <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <Section title={t('الفاتورة', 'The bill')}>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
          <dt className="text-charcoal/60">{t('رقم فاتورة المورد', 'Supplier bill number')}</dt><dd>{b.bill_number}</dd>
          <dt className="text-charcoal/60">{t('التاريخ', 'Date')}</dt><dd>{day(b.bill_date, isAr)}{b.due_date ? ` · ${t('يستحق', 'due')} ${day(b.due_date, isAr)}` : ''}</dd>
          <dt className="text-charcoal/60">{t('المشروع', 'Project')}</dt><dd>{b.project?.name ?? '—'}</dd>
          <dt className="text-charcoal/60">{t('بند التكلفة', 'Cost code')}</dt><dd>{b.cost_code ? `${b.cost_code.code} · ${nameOf(b.cost_code, isAr)}` : '—'}</dd>
          {b.order_number && <><dt className="text-charcoal/60">{t('أمر الشراء', 'Order')}</dt><dd>{b.order_number}</dd></>}
          <dt className="text-charcoal/60">{t('سجّلها', 'Registered by')}</dt><dd>{personName(b.registered_by, isAr)} · {day(b.registered_at, isAr)}</dd>
          <dt className="text-charcoal/60">{t('المسدد', 'Paid')}</dt><dd>{money(b.paid, isAr)}</dd>
          {costNow && <><dt className="text-charcoal/60">{t('تكلفة الصيانة الآن', 'Repair cost now')}</dt>
            <dd className={costNow.below ? 'text-amber-800' : 'text-charcoal/70'}>{costNow.text}</dd></>}
        </dl>
        <AmountLines amount={b.amount} />
        {b.files.length > 0 && <ul className="flex flex-wrap gap-2 text-xs">{b.files.map((f) => <li key={f.file_id + f.kind}>
          <button type="button" className="underline" onClick={() => void api.openFile(f.file_id)}>{f.name ?? f.kind}</button></li>)}</ul>}
        {b.repair && <div className="space-y-1 rounded-lg bg-cream/30 p-2 text-xs"><p className="font-semibold">{t('الصيانة المعتمدة', 'The approved repair')}</p>
          <AmountLines amount={b.repair.payload.amount as never} /><HandoffFiles files={b.repair.files} /></div>}
        {b.cancel_reason && <p className="text-xs">{t('سبب الإلغاء', 'Cancelled because')}: {b.cancel_reason}</p>}
      </Section>
      <Section title={t('الإيقافات', 'Holds')}>
        {b.holds.length === 0 ? <Empty text={t('لا إيقافات.', 'No holds.')} /> : <ul className="space-y-2">{b.holds.map((h) => <li key={h.id} className="rounded-lg border border-[#e3ccb866] p-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <Pill tone={h.status === 'open' ? 'bad' : 'good'} text={word(HOLD_KIND, h.kind, isAr)} />
            <span>{t('المسؤول', 'Owner')}: {word(HOLD_OWNER, h.owner_kind, isAr)}{h.owner ? ` · ${personName(h.owner, isAr)}` : ''}</span>
            {h.status !== 'open' && <span className="text-charcoal/60">{h.auto_resolved ? t('ارتفع بالمطابقة', 'Cleared by matching') : `${t('عالجه', 'Resolved by')} ${personName(h.resolved_by, isAr)}`}</span>}
          </div>
          {h.kind === 'quantity' && <p className="mt-1">{t('مفوتر', 'Billed')} {qtyText(h.details.billed)} · {t('مقبول', 'accepted')} {qtyText(h.details.accepted)}
            {Number(h.details.billed_elsewhere) > 0 ? ` · ${t('في فواتير أخرى', 'on other bills')} ${qtyText(h.details.billed_elsewhere)}` : ''} · <strong>{t('الفرق', 'difference')} {qtyText(h.details.difference)}</strong></p>}
          {h.kind === 'price' && <p className="mt-1">{h.details.order_unit_price !== undefined
            ? `${t('سعر الأمر', 'Order price')} ${money(h.details.order_unit_price, isAr)} · ${t('سعر الفاتورة', 'billed')} ${money(h.details.billed_unit_price, isAr)}`
            : `${t('المعتمد', 'Approved')} ${money(h.details.approved_total, isAr)} · ${t('المفوتر', 'billed')} ${money(h.details.billed_total, isAr)}`}</p>}
          {h.kind === 'legal' && <p className="mt-1">{String(h.details.reason ?? '')}</p>}
          {h.kind === 'duplicate' && <p className="mt-1">{t('تشبه', 'Like')} {((h.details.like as Array<{ ref: string; bill_number: string }>) ?? []).map((x) => `${x.ref} (${x.bill_number})`).join('، ')}</p>}
          {h.resolution && <p className="mt-1 text-charcoal/70">{h.resolution}</p>}
          {h.resolvable && b.can.resolve && (resolving === h.id
            ? <ReasonForm label={t('ما الذي تحققتَ منه', 'What you checked')} action={t('معالجة', 'Resolve')} onClose={() => setResolving(null)}
                onSubmit={async (r) => { await api.resolveHold(h.id, r); setResolving(null); await reload(); }} />
            : <button type="button" className="app-secondary mt-1" onClick={() => setResolving(h.id)}>{t('معالجة مع السبب', 'Resolve with a reason')}</button>)}
          {h.status === 'open' && h.kind === 'quantity' && <p className="mt-1 text-charcoal/60">{t('يرتفع بفاتورة مصحّحة أو باستلام إضافي.', 'Clears with a corrected bill or a further delivery.')}</p>}
          {h.status === 'open' && h.kind === 'legal' && <p className="mt-1 text-charcoal/60">{t('يرفعه القسم القانوني.', 'Legal lifts it.')}</p>}
        </li>)}</ul>}
      </Section>
    </div>
    {b.source === 'order' && b.order_lines.length > 0 && <Section title={t('الأمر والاستلام والفاتورة', 'Ordered, accepted and billed')}>
      <div className="overflow-x-auto"><table className="w-full min-w-[520px] text-xs">
        <thead><tr className="text-start text-charcoal/60"><th className="p-1 text-start">{t('السطر', 'Line')}</th><th className="p-1">{t('مطلوب', 'Ordered')}</th>
          <th className="p-1">{t('مقبول', 'Accepted')}</th><th className="p-1">{t('مفوتر هنا', 'Billed here')}</th><th className="p-1">{t('في فواتير أخرى', 'Other bills')}</th>
          <th className="p-1">{t('سعر الأمر', 'Order price')}</th><th className="p-1">{t('سعر الفاتورة', 'Bill price')}</th></tr></thead>
        <tbody>{b.order_lines.map((l) => {
          const over = Number(l.billed_qty) + Number(l.billed_elsewhere) > Number(l.accepted_qty);
          return <tr key={l.order_line_id} className="border-t border-[#e3ccb855]">
            <td className="p-1">{l.line_no ?? '—'}. {l.description ?? '—'}</td><td className="p-1 text-center">{qtyText(l.ordered_qty)}</td>
            <td className="p-1 text-center">{qtyText(l.accepted_qty)}</td><td className={`p-1 text-center ${over ? 'font-semibold text-red-700' : ''}`}>{qtyText(l.billed_qty)}</td>
            <td className="p-1 text-center">{qtyText(l.billed_elsewhere)}</td><td className="p-1 text-center">{money(l.order_unit_price, isAr)}</td>
            <td className="p-1 text-center">{l.billed_unit_price ? money(l.billed_unit_price, isAr) : '—'}</td>
          </tr>;
        })}</tbody>
      </table></div>
    </Section>}
    <Section title={t('الإجراءات', 'Actions')}>
      <div className="flex flex-wrap items-center gap-2">
        {b.can.approve && mode !== 'approve' && <button type="button" className="app-button" disabled={busy || !!b.can.approve_blocked_by} onClick={() => setMode('approve')}>
          <Check size={14} />{t('اعتماد الفاتورة', 'Approve the bill')}</button>}
        {b.can.approve && <span className="text-[11px] text-charcoal/60">{t('حد اعتمادك', 'Your limit')}: {limitText}</span>}
        {b.can.approve && b.can.approve_blocked_by && <span className="text-[11px] text-red-700">{BLOCKED[b.can.approve_blocked_by]?.[isAr ? 0 : 1]}</span>}
        {b.can.approve && mode === 'approve' && <ConfirmStep busy={busy} action={t('نعم، اعتمد', 'Yes, approve')} onBack={() => setMode('none')}
          onConfirm={() => void act(() => api.approveBill(b.id, b.version), async () => { setMode('none'); await reload(); })}
          text={<>{t('اعتماد', 'Approve')} {b.ref} · {nameOf(b.supplier, isAr)} {t('بمبلغ', 'for')} <strong>{money(b.amount?.total, isAr)}</strong>{t('؟ لا يُتراجع عن الاعتماد.', '? An approval is not undone.')}</>} />}
        {b.can.correct && <button type="button" className="app-secondary" onClick={() => setMode('correct')}>{t('فاتورة مصحّحة', 'Corrected bill')}</button>}
        {b.can.correct && <button type="button" className="app-secondary" disabled={busy} onClick={() => void act(() => api.rematchBill(b.id), reload)}><RotateCcw size={14} />{t('مطابقة من جديد', 'Match again')}</button>}
        {b.can.cancel && <button type="button" className="app-secondary" onClick={() => setMode('cancel')}>{t('إلغاء التسجيل', 'Cancel the registration')}</button>}
      </div>
      {mode === 'correct' && <CorrectBill bill={b} onClose={() => setMode('none')} onDone={async () => { setMode('none'); await reload(); }} />}
      {mode === 'cancel' && <ReasonForm label={t('سبب الإلغاء', 'Why it is cancelled')} action={t('إلغاء التسجيل', 'Cancel registration')} onClose={() => setMode('none')}
        onSubmit={async (r) => { await api.cancelBill(b.id, b.version, r); setMode('none'); await reload(); }} />}
      <Refusal text={actError} />
      {open.length > 0 && <p className="text-xs text-charcoal/60">{t(`إيقافات مفتوحة: ${open.length}`, `Open holds: ${open.length}`)}</p>}
    </Section>
    <Section title={t('النسخ والاعتمادات', 'Versions and approvals')}>
      <ul className="space-y-1 text-xs">{b.versions.map((v) => <li key={v.id} className="flex flex-wrap items-center gap-2">
        <strong>{t('نسخة', 'Version')} {v.version_no}</strong><Pill tone={v.status === 'current' ? 'info' : 'quiet'} text={v.status === 'current' ? t('الحالية', 'Current') : t('سابقة', 'Earlier')} />
        <span>{personName(v.created_by, isAr)} · {day(v.created_at, isAr)}</span><span className="tabular-nums">{money(v.amount.total, isAr)}</span>
        <button type="button" className="underline" onClick={() => void api.openFile(v.file_id)}>{t('الملف', 'File')}</button>
        {v.note && <span className="text-charcoal/70">{v.note}</span>}
      </li>)}</ul>
      {b.approvals.map((a) => <p key={a.version_id + a.at} className="text-xs">{t('اعتمدها', 'Approved by')} {personName(a.by, isAr)} · {day(a.at, isAr)} · {money(a.total, isAr)} · {t('الحد', 'limit')} {a.limit ? money(a.limit, isAr) : t('بلا حد', 'none')}</p>)}
    </Section>
  </div>;
}

function Inbox({ onRegisterRepair, onOpenBill, refresh }: { onRegisterRepair: () => void; onOpenBill: (id: string) => void; refresh: number }) {
  const api = useFinApi(); const t = useT(); const isAr = useIsAr(); const me = useMe();
  const { data, error, reload } = useFinLoad((a) => a.billInbox(), [refresh]);
  const { busy, error: actError, act } = useAct();
  if (error) return <Refusal text={error} />;
  if (!data) return <Loading />;
  const receipts = data.receipts.filter((r) => r.status === 'open' || r.bills.length === 0);
  // A repair waits while it has no bill, or when a new approved cost arrived for a repair billed on an earlier one.
  const unsettled = (r: RepairIn) => !!r.bill && r.bill.this_version === false && (r.status === 'open' || r.status === 'accepted');
  const repairs = data.repairs.filter((r) => !r.bill || unsettled(r));
  /** Why a person who may take incoming handoffs on sees no button on this one. */
  const whyNot = (h: { status: string; opened_by: { id: string } | null; can: { answer: boolean } }) =>
    h.status !== 'open' || !data.can.take || h.can.answer ? null
      : h.opened_by?.id === me ? t('أرسلتَ هذه بنفسك، فيستلمها زميل.', 'You sent this, so a colleague takes it on.')
      : t('يستلمها من يصل دوره في المالية إليها.', 'Someone whose Finance role reaches it takes it on.');
  const holds = data.legal_holds.filter((h) => h.status !== 'answered' || h.in_force);
  if (receipts.length + repairs.length + holds.length === 0) return null;
  return <div className="grid gap-3 lg:grid-cols-3">
    <Section title={t('استلامات من المشتريات', 'Deliveries from Procurement')}>
      {receipts.length === 0 ? <Empty text={t('لا شيء جديد.', 'Nothing new.')} /> : <ul className="space-y-2">{receipts.map((r) => {
        const p = r.payload as { order_number?: string };
        return <li key={r.id} className="rounded-lg border border-[#e3ccb866] p-2 text-xs">
          <div className="flex flex-wrap items-center gap-2"><strong>{p.order_number ?? '—'}</strong><Pill tone={r.status === 'open' ? 'warn' : 'info'} text={HANDOFF_STATUS_WORDS[r.status][isAr ? 0 : 1]} />
            {!r.order_known && <Pill tone="bad" text={t('أمر غير معروف', 'Unknown order')} />}</div>
          <ul className="mt-1 space-y-0.5">{(r.lines ?? []).map((l) => <li key={l.order_line_id}>
            {l.line_no ? `${l.line_no}. ` : ''}{l.description ?? t('سطر لا يعرفه الأمر', 'A line the order does not have')}: <span dir="ltr">{qtyText(l.accepted_qty)}</span>{l.unit ? ` ${l.unit}` : ''}</li>)}</ul>
          <HandoffFiles files={r.files} />
          {r.status === 'open' && data.can.take && r.can.answer && <button type="button" className="app-secondary mt-1" disabled={busy}
            onClick={() => void act(() => api.takeReceipt(r.id), reload)}>{r.order_known ? t('استلام', 'Take on') : t('ردّ: الأمر غير معروف', 'Send back: order unknown')}</button>}
          {whyNot(r) && <p className="mt-1 text-charcoal/60">{whyNot(r)}</p>}
        </li>;
      })}</ul>}
    </Section>
    <Section title={t('صيانة على حساب الشركة', 'Company-paid repairs')}>
      {repairs.length === 0 ? <Empty text={t('لا شيء جديد.', 'Nothing new.')} /> : <ul className="space-y-2">{repairs.map((r) => <li key={r.id} className="rounded-lg border border-[#e3ccb866] p-2 text-xs">
        <div className="flex flex-wrap items-center gap-2"><strong>{nameOf(r.contractor, isAr)}</strong><span>{r.project?.name ?? '—'}</span></div>
        <AmountLines amount={r.payload.amount as never} />
        <HandoffFiles files={r.files} />
        {r.bill && <p className="mt-1 text-amber-800">{t('تكلفة معتمدة جديدة لصيانة لها فاتورة', 'A new approved cost for a repair already billed')}: {r.bill.ref} · {word(BILL_STATUS, r.bill.status, isAr)}. {['registered', 'on_hold', 'ready'].includes(r.bill.status) ? t('استلامها ينقل الفاتورة إليها ويطابقها من جديد.', 'Taking it on moves the bill to it and matches it again.') : t('اعتُمدت الفاتورة قبل هذه التكلفة: استلمها لتُبلِغ إدارة الأملاك، ولا تتغير الفاتورة المعتمدة.', 'The bill was approved before this cost: take it on to tell Property management; the approved bill does not change.')}</p>}
        {whyNot(r) && <p className="mt-1 text-charcoal/60">{whyNot(r)}</p>}
        <div className="mt-1 flex flex-wrap gap-2">
          {(r.status === 'open' || unsettled(r)) && data.can.take && r.can.answer && <button type="button" className="app-secondary" disabled={busy}
            onClick={() => void act(() => api.takeRepair(r.id), reload)}>{r.status === 'accepted' ? t('استلام من جديد لإبلاغ إدارة الأملاك', 'Take on again to tell Property management') : t('استلام', 'Take on')}</button>}
          {data.can.take && !r.bill && <button type="button" className="app-secondary" onClick={onRegisterRepair}>{t('تسجيل فاتورة المقاول', 'Register the contractor\'s bill')}</button>}
          {r.bill && <button type="button" className="app-secondary" onClick={() => onOpenBill(r.bill!.id)}>{t('فتح الفاتورة', 'Open the bill')} {r.bill.ref}</button>}
        </div>
      </li>)}</ul>}
    </Section>
    <Section title={t('إيقافات قانونية', 'Legal holds')}>
      {holds.length === 0 ? <Empty text={t('لا شيء.', 'Nothing.')} /> : <ul className="space-y-2">{holds.map((h) => {
        const p = h.payload as { reason?: string; state?: string };
        return <li key={h.id} className="rounded-lg border border-[#e3ccb866] p-2 text-xs">
          <div className="flex flex-wrap items-center gap-2"><strong>{nameOf(h.party, isAr)}</strong>
            <Pill tone={p.state === 'on' ? 'bad' : 'good'} text={p.state === 'on' ? t('إيقاف', 'Hold') : t('رفع الإيقاف', 'Lifted')} />
            {h.in_force && <Pill tone="bad" text={t('ساري', 'In force')} />}</div>
          <p className="mt-1">{p.reason}</p>
          {h.status !== 'answered' && data.can.legal && h.can.answer && <button type="button" className="app-secondary mt-1" disabled={busy} onClick={() => void act(() => api.takeLegalHold(h.id), reload)}>
            {p.state === 'on' ? t('تطبيق على الفواتير', 'Apply to the bills') : t('رفع عن الفواتير', 'Lift from the bills')}</button>}
          {h.status !== 'answered' && <p className="mt-1 text-charcoal/60">{t('يمنع الاعتماد من الآن، حتى قبل تطبيقه.', 'It blocks approval already, even before it is applied.')}</p>}
        </li>;
      })}</ul>}
    </Section>
    <div className="lg:col-span-3"><Refusal text={actError} /></div>
  </div>;
}

export default function BillsPage() {
  const t = useT(); const isAr = useIsAr();
  const [params, setParams] = useSearchParams();
  const selected = params.get('bill');
  const [filter, setFilter] = useState('open');
  const [search, setSearch] = useState('');
  const [registering, setRegistering] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const status = FILTERS.find((f) => f.key === filter)?.status ?? null;
  const list = useFinLoad((a) => a.bills({ status, search: search || null }), [filter, search, refresh]);
  const codes = useFinLoad((a) => a.costCodes(false), []);
  const settings = useFinLoad((a) => a.settings().catch(() => null), []);
  const inbox = useFinLoad((a) => a.billInbox().catch(() => null), [refresh]);
  useEffect(() => { if (selected) setRegistering(false); }, [selected]);
  const open = (id: string | null) => { const next = new URLSearchParams(params); if (id) next.set('bill', id); else next.delete('bill'); setParams(next); };
  const bills: BillRow[] = useMemo(() => list.data?.bills ?? [], [list.data]);
  if (selected) return <BillPage id={selected} onBack={() => { open(null); setRefresh((x) => x + 1); }} />;
  return <section className="space-y-4" aria-label={t('الفواتير', 'Bills')}>
    <Heading eyebrow={t('المالية', 'FINANCE')} title={t('فواتير الموردين', 'Supplier bills')}
      text={t('تُطابَق كل فاتورة مع أمرها واستلامها أو مع تكلفة الصيانة المعتمدة، ولا تُعتمد حتى تُعالَج إيقافاتها.', 'Each bill is matched to its order and delivery, or to the approved repair cost, and is approved only once its holds are resolved.')}
      onReload={() => { void list.reload(); setRefresh((x) => x + 1); }} loading={list.loading}>
      {list.data?.can.register && <button type="button" className="app-button" onClick={() => setRegistering(true)}><FilePlus2 size={14} />{t('تسجيل فاتورة', 'Register a bill')}</button>}
    </Heading>
    {registering && list.data && <RegisterBill procurementLive={list.data.can.procurement_live} codes={codes.data?.codes ?? []} repairs={inbox.data?.repairs ?? []}
      defaultRate={settings.data?.default_vat_rate ?? '15.00'} onClose={() => setRegistering(false)}
      onDone={async (id) => { setRegistering(false); open(id); }} />}
    <Inbox refresh={refresh} onRegisterRepair={() => setRegistering(true)} onOpenBill={(id) => open(id)} />
    <div className="flex flex-wrap items-center gap-2">
      {FILTERS.map((f) => <button key={f.key} type="button" className={filter === f.key ? 'app-button' : 'app-secondary'} onClick={() => setFilter(f.key)}>{isAr ? f.ar : f.en}</button>)}
      <input className="form-input w-56 max-w-full text-xs" placeholder={t('بحث: مرجع، رقم، مورد، أمر', 'Search: reference, number, supplier, order')} value={search} onChange={(e) => setSearch(e.target.value)} />
    </div>
    <Refusal text={list.error} />
    {!list.data && !list.error && <Loading />}
    {list.data && (bills.length === 0 ? <Empty text={t('لا فواتير هنا.', 'No bills here.')} /> : <ul className="grid gap-2 md:grid-cols-2">{bills.map((b) => <li key={b.id}>
      <button type="button" className="w-full space-y-1 rounded-xl border border-[#e3ccb866] bg-white p-3 text-start text-xs hover:border-[#6B4226]" onClick={() => open(b.id)}>
        <div className="flex flex-wrap items-center gap-2"><strong className="text-sm">{b.ref}</strong><span>{nameOf(b.supplier, isAr)}</span>
          <Pill tone={STATUS_TONE[b.status]} text={word(BILL_STATUS, b.status, isAr)} />{b.manual && <Pill tone="warn" text={t('يدوية', 'Manual')} />}
          {repairCostLine(b, isAr) && <Pill tone={repairCostLine(b, isAr)!.below ? 'warn' : 'info'}
            text={repairCostLine(b, isAr)!.below ? t('تكلفة الصيانة الآن أقل', 'Repair cost now lower') : t('تكلفة الصيانة الآن أعلى', 'Repair cost now higher')} />}</div>
        <div className="flex flex-wrap items-center justify-between gap-2"><span>{b.bill_number} · {day(b.bill_date, isAr)}{b.order_number ? ` · ${b.order_number}` : ''}</span>
          <span className="tabular-nums">{money(b.amount?.before_vat, isAr)} · <strong>{money(b.amount?.total, isAr)}</strong></span></div>
        {b.hold_kinds.length > 0 && <div className="flex flex-wrap gap-1">{b.hold_kinds.map((k) => <Pill key={k} tone="bad" text={word(HOLD_KIND, k, isAr)} />)}</div>}
      </button>
    </li>)}</ul>)}
  </section>;
}

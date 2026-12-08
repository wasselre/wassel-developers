import {FinanceMemoryBoundary,useFinanceMemoryDraft,useFinanceMemoryCell} from './memoryDraft';
import {FinanceReceiptFailure,financeRetry,useFinanceReceipt} from './receiptDesign';
import {financeMay,financeReadFailure,useFinanceCommand} from './designForms';
import {UserFacingError} from '@/components/ui/standard/UserFacingError';
import {useAppStore} from '@/stores/appStore';
import {useFinanceAuthorityKey} from './designForms';
/**
 * Finance → «الفواتير»: what other workspaces sent for bills (accepted deliveries, company-paid
 * repairs, legal holds), the supplier bills, registering one, and a bill's page: ordered, accepted and
 * billed quantities side by side, every open hold with its owner, approvals, and its versions and files.
 * The database matches and decides; the screen shows what it said (app_fin_bill*, app_fin_*_take).
 * On the design standard: the list (SPEC L1), the register and correct forms as pages (L4), and the reason and
 * confirmation steps as pop-ups (L5). The query string keeps where the person is (`?bill=`, `?register=1`,
 * `&correct=1`), so back returns to the list with its view, search and chips (F5).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Check, ChevronDown, ChevronUp, FilePlus2, Plus, RefreshCw, RotateCcw, Trash2 } from 'lucide-react';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { DataList, type DataColumn, type DataRow } from '@/components/ui/standard/DataList';
import { DecimalMoneyField } from '@/components/ui/standard/DecimalMoneyField';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { FilesChecklist } from '@/components/ui/standard/FilesChecklist';
import { ChoiceCards, FormRow, StandardForm, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { ListControls } from '@/components/ui/standard/ListControls';
import { Num } from '@/components/ui/standard/Num';
import { PageTop } from '@/components/ui/standard/PageTop';
import { SearchPicker, type SearchOption } from '@/components/ui/standard/SearchPicker';
import { LoadingShapes, ScreenState, type ScreenStatus } from '@/components/ui/standard/States';
import { backIcon } from '@/components/ui/standard/icons';
import { standardDirection } from '@/components/ui/standard/language';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { canReturn } from '@/components/ui/standard/useBackWithState';
import { useDraft } from '@/components/ui/standard/useDraft';
import { useListState } from '@/components/ui/standard/useListState';
import { finRequestKey, type PartyLabel, type BillDetail, type BillFields, type BillLineInput, type BillRow, type BillSource, type Commitment, type CostCode, type RepairIn } from '@/lib/finance/api';
import { BILL_SOURCE, BILL_STATUS, HOLD_KIND, HOLD_OWNER, word } from '@/lib/finance/labels';
import { lineAmount, qtyText, toHalalas, fromHalalas, vatPreview } from '@/lib/finance/money';
import { HANDOFF_STATUS_WORDS } from '@/lib/handoffs/api';
import { partyName } from '@/lib/parties/api';
import { FinanceFileButton } from './FilePreview';
import { nameOf, personName, useFinApi, useFinLoad, useMe } from './parts';
import { AmountParts, BILL_TONE, costLine, Facts, FileBox, FinCard, HandoffFileButtons, NoteLine, Pick, ReasonDialog, Refused, amountNumber, dayLine, isNoAccess, riyadhDay, sar, useAction, useFocusTitle, useLang, useSettled } from './standardFinance';

const FILTERS: Array<{ key: string; ar: string; en: string; status: string[] | null }> = [
  { key: 'open', ar: 'قيد العمل', en: 'Open', status: ['registered', 'on_hold', 'ready'] },
  { key: 'approved', ar: 'معتمدة', en: 'Approved', status: ['approved', 'exported', 'posted', 'part_paid'] },
  { key: 'paid', ar: 'مسددة', en: 'Paid', status: ['paid'] },
  { key: 'all', ar: 'الكل', en: 'All', status: null },
];
const UNFINISHED = new Set(['registered', 'on_hold', 'ready', 'approved', 'exported', 'posted', 'part_paid']);

/** Moves within the section by the query string; a push, so browser back returns (F5). */
function useBillsPlace() {
  const [params, setParams] = useSearchParams();
  const go = (patch: Record<string, string | null>) => {
    // Built from the address itself: the list's own state (useListState) writes it without the router.
    const next = new URLSearchParams(typeof window === 'undefined' ? params : window.location.search);
    for (const [k, v] of Object.entries(patch)) { if (v === null) next.delete(k); else next.set(k, v); }
    setParams(next);
  };
  /** Back to where the person came from inside the app, otherwise to the given place. */
  const back = (fallback: Record<string, string | null>) => { if (canReturn()) window.history.back(); else go(fallback); };
  return { params, go, back };
}

function BackLine({ label, onBack }: { label: string; onBack: () => void }) {
  const { lang } = useLang();
  const Back = backIcon(standardDirection(lang));
  return <div><Button tone="quiet" icon={<Back />} onClick={onBack}>{label}</Button></div>;
}

type Supplier = Pick<PartyLabel, 'id' | 'name_ar' | 'name_en' | 'cr_number' | 'vat_number'>;

function SupplierPicker({ value, onChange, error, fixedBy }: { value: Supplier | null; onChange: (p: Supplier | null) => void; error?: string; fixedBy?: string }) {
  const { isAr, t } = useLang();
  const [typed, setTyped] = useState('');
  // The server search waits until typing pauses for 300 ms.
  const q = useSettled(typed, 300);
  const { data } = useFinLoad((a) => (q.trim().length >= 2 ? a.parties.list(q.trim(), false, 20) : Promise.resolve(null)), [q]);
  const found: Supplier[] = data?.parties ?? [];
  // F-1: a repair's bill is the contractor's; the database refuses any other supplier, so it is shown, not chosen.
  if (fixedBy && value) {
    return <div className="fin-std__fixed-supplier">
      <span className="fin-std__pick-label">{t('المورد', 'Supplier')}</span>
      <span className="fin-std__body">{partyName(value, isAr)}{value.vat_number && <> · {t('ضريبي', 'VAT')} <Num>{value.vat_number}</Num></>}</span>
      <p className="fin-std__meta">{fixedBy}</p>
    </div>;
  }
  const all = value && !found.some((p) => p.id === value.id) ? [value, ...found] : found;
  const options: SearchOption[] = all.map((p) => ({ value: p.id, label: partyName(p, isAr), description: p.cr_number ? p.cr_number : undefined, keywords: `${p.name_ar ?? ''} ${p.name_en ?? ''} ${p.cr_number ?? ''} ${p.vat_number ?? ''}` }));
  return <div className="fin-std__pick">
    <SearchPicker label={`${t('المورد', 'Supplier')} *`} options={options} value={value?.id ?? ''} recentKey="finance-bill-supplier"
      searchPlaceholder={t('اكتب اسم المورد أو رقمه', 'Type the supplier\'s name or number')}
      onSearch={(query) => { setTyped(query); }}
      onChange={(id) => onChange(all.find((p) => p.id === id) ?? null)} />
    {value?.vat_number && <p className="fin-std__meta">{t('ضريبي', 'VAT')} <Num>{value.vat_number}</Num></p>}
    {q.trim().length >= 2 && data && found.length === 0 && <p className="fin-std__meta">{t('لا نتائج. يُضاف المورد من قسم المستفيدين أو المشتريات.', 'No match. Suppliers are added under Payees or in Procurement.')}</p>}
    {error && !value && <p className="standard-field__error" role="alert">{error}</p>}
  </div>;
}

function LinesEditor({ lines, setLines, orderLines, errors = {} }: { lines: BillLineInput[]; setLines: (l: BillLineInput[]) => void; orderLines?: Array<Record<string, unknown>>; errors?: Record<number, string> }) {
  const { lang, t } = useLang();
  const set = (i: number, patch: Partial<BillLineInput>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const orderOptions: SearchOption[] = (orderLines ?? []).map((o, idx) => ({ value: String(o.line_id), label: `${String(o.line_no ?? idx + 1)}. ${String(o.description ?? '')}`,
    description: `${qtyText(o.qty)} × ${sar(o.unit_price, lang)}` }));
  return <div className="fin-std__lines">
    {lines.map((l, i) => {
      const amount = lineAmount(l.qty, l.unit_price);
      return <div key={i} className="fin-std__line">
        <div className="fin-std__line-head"><h3 className="fin-std__subtitle">{t('سطر', 'Line')} <Num>{i + 1}</Num></h3>
          <IconButton label={t('حذف السطر', 'Remove line')} icon={<Trash2 />} onClick={() => setLines(lines.filter((_, j) => j !== i))} /></div>
        {orderLines
          ? <Pick label={t('سطر الأمر', 'Order line')} options={orderOptions} value={l.order_line_id ?? ''} recentKey="finance-bill-order-line" error={!l.order_line_id ? errors[i] : undefined} onChange={(v) => {
              const o = orderLines.find((x) => String(x.line_id) === v);
              set(i, { order_line_id: v, description: o ? String(o.description ?? '') : l.description, unit_price: o ? String(o.unit_price ?? '') : l.unit_price });
            }} />
          : <TextField label={t('الوصف', 'Description')} value={l.description ?? ''} onChange={(v) => set(i, { description: v })} />}
        <FormRow keepTogether>
          <TextField label={t('الكمية', 'Quantity')} value={l.qty} dir="ltr" inputMode="decimal" required onChange={(v) => set(i, { qty: v })} />
          <DecimalMoneyField label={t('سعر الوحدة (ريال)', 'Unit price (SAR)')} value={l.unit_price} required onChange={(v) => set(i, { unit_price: v })}
            hint={amount ? <Num>{sar(amount, lang)}</Num> : undefined} />
        </FormRow>
      </div>;
    })}
    <div><Button tone="secondary" icon={<Plus />} onClick={() => setLines([...lines, { order_line_id: '', description: '', qty: '', unit_price: '' }])}>{t('سطر', 'Line')}</Button></div>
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

function AmountPreview({ p, rate }: { p: ReturnType<typeof preview>; rate: string }) {
  const { t } = useLang();
  return <div className="fin-std__item">{p ? <AmountParts amount={{ before_vat: p.before_vat, vat_rate: rate, vat: p.vat, total: p.total }} />
    : <p className="fin-std__meta">{t('يظهر المبلغ عند إدخاله.', 'The amount shows once entered.')}</p>}</div>;
}

interface RegisterDraft {
  source: BillSource; supplier: Supplier | null; bill_number: string; bill_date: string; due_date: string; cost_code: string; project_id: string;
  before_vat: string; vat_rate: string; note: string; order: Commitment | null; repair: string; lines: BillLineInput[];
  file: string | null; orderFile: string | null; receiptFile: string | null; key: string;
}

function RegisterBill({ onDone, onBack, procurementLive, codes, repairs, defaultRate, repairId, orderRef }: { onDone: (id: string) => Promise<void> | void; onBack: () => void; procurementLive: boolean;
  codes: CostCode[]; repairs: RepairIn[]; defaultRate: string; repairId: string | null; orderRef: string | null }) {
  const api = useFinApi(); const { lang, isAr, t } = useLang();
  const narrow = useNarrowScreen();
  const form = useStandardForm();
  const initial: RegisterDraft = { source: repairId ? 'repair' : procurementLive ? 'order' : 'manual', supplier: null, bill_number: '', bill_date: riyadhDay(), due_date: '', cost_code: '',
    project_id: '', before_vat: '', vat_rate: defaultRate, note: '', order: null, repair: repairId ?? '', lines: [], file: null, orderFile: null, receiptFile: null, key: finRequestKey('bill') };
  // F-1: one draft per repair, per delivered order and for a plain registration, so one paper never lands on another.
  const draftKey = repairId ? `finance-bill-register:repair:${repairId}` : orderRef && procurementLive ? `finance-bill-register:order:${orderRef}` : 'finance-bill-register:plain';
  const draftAuthority=useFinanceAuthorityKey();
  const [d, setD, clearDraft] = useDraft<RegisterDraft>(draftKey, initial,{baseVersion:draftAuthority});
  const [errors, setErrors] = useState<Record<string, string>>({}),[uploads,setUploads]=useState<Record<string,boolean>>({});
  const filePending=Object.values(uploads).some(Boolean),setUploading=(key:string,pending:boolean)=>setUploads(old=>old[key]===pending?old:{...old,[key]:pending});
  const [lineErrors, setLineErrors] = useState<Record<number, string>>({});
  useFocusTitle(true);
  const { busy, failure, run, clear } = useAction();
  const sources: BillSource[] = procurementLive ? ['order', 'repair', 'other'] : ['manual', 'repair', 'other'];
  // A draft from when Procurement was on or off keeps a source this form still offers.
  useEffect(() => {
    if (!sources.includes(d.source)) setD((x) => ({ ...x, source: sources[0]!, lines: [], order: null }));
  }, [procurementLive]); // eslint-disable-line react-hooks/exhaustive-deps
  const commitments = useFinLoad((a) => (d.source === 'order' ? a.funding(false).then((x) => x.commitments.filter((c) => c.status === 'open')) : Promise.resolve([] as Commitment[])), [d.source]);
  const chosenRepair = d.source === 'repair' ? repairs.find((r) => r.id === d.repair) ?? null : null;
  const repairTotal = (chosenRepair?.payload.amount as { before_vat?: string; total?: string } | undefined);
  // F-1: the repair's contractor is the supplier, set from the repair and kept.
  const supplier: Supplier | null = chosenRepair?.contractor ?? d.supplier;
  const chooseOrder = (c: Commitment | null) => setD((x) => ({ ...x, order: c, supplier: x.supplier ?? c?.supplier ?? null,
    lines: (c?.lines ?? []).map((l) => ({ order_line_id: String(l.line_id ?? ''), description: String(l.description ?? ''), qty: String(l.qty ?? ''), unit_price: String(l.unit_price ?? '') })) }));
  // F-2: «تسجيل الفاتورة» on a delivery opens the form with its order chosen (and so its supplier).
  // F-7: an order that has no open commitment, or whose supplier differs from the one already in the draft, is not
  // chosen; a line says why, so the database's supplier_mismatch refusal never comes as a surprise.
  const [orderNote, setOrderNote] = useState('');
  useEffect(() => {
    if (!orderRef || d.source !== 'order' || d.order || !commitments.data) return;
    const c = commitments.data.find((x) => x.id === orderRef || x.order_id === orderRef || x.order_number === orderRef);
    if (!c) {
      setOrderNote(isAr ? `لا التزام مفتوح لأمر ${orderRef} في المالية؛ اختر الأمر من القائمة أو راجع المشتريات.`
        : `Finance has no open commitment for order ${orderRef}; choose the order from the list or check with Procurement.`);
    } else if (d.supplier && c.supplier && d.supplier.id !== c.supplier.id) {
      setOrderNote(isAr ? `أمر ${orderRef} لمورد آخر (${nameOf(c.supplier, true)}) غير المختار (${partyName(d.supplier, true)})؛ غيّر المورد أو اختر أمراً آخر.`
        : `Order ${orderRef} is for another supplier (${nameOf(c.supplier, false)}), not the one chosen (${partyName(d.supplier, false)}); change the supplier or choose another order.`);
    } else {
      setOrderNote('');
      chooseOrder(c);
    }
  }, [orderRef, commitments.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const projects = useFinLoad((a) => a.projects(null), []);
  const set = <K extends keyof RegisterDraft>(k: K, v: RegisterDraft[K]) => setD((x) => ({ ...x, [k]: v }));
  const p = preview(d.source === 'order' || d.lines.length > 0 ? d.lines : null, d.before_vat, d.vat_rate);
  const manualMissing = d.source === 'manual' && (!d.orderFile || !d.receiptFile);
  const missing = !supplier || !d.file || manualMissing;

  const submit = async () => {
    if (busy || filePending || missing) return;
    const next: Record<string, string> = {};
    // RV-F2: every line of an order bill names its order line.
    const lineNext: Record<number, string> = {};
    if (d.source === 'order') d.lines.forEach((l, i) => { if (!l.order_line_id) lineNext[i] = t('اختر سطر الأمر لهذا السطر.', 'Choose the order line for this line.'); });
    setLineErrors(lineNext);
    if (d.source === 'order' && !d.order) next.order = t('اختر أمر الشراء.', 'Choose the purchase order.');
    if (d.source === 'repair' && !d.repair) next.repair = t('اختر الصيانة.', 'Choose the repair.');
    if (d.source !== 'order' && !d.cost_code) next.cost_code = t('اختر بند التكلفة.', 'Choose the cost code.');
    if (!d.bill_date) next.bill_date = t('اختر تاريخ الفاتورة.', 'Choose the bill date.');
    setErrors(next);
    const boxes = form.check();
    if (!boxes || Object.keys(next).length || Object.keys(lineNext).length) return;
    const fields: BillFields = { source: d.source, party_id: supplier!.id, bill_number: d.bill_number, bill_date: d.bill_date, due_date: d.due_date || null,
      vat_rate: d.vat_rate, file_id: d.file!, note: d.note || null };
    if (d.source === 'order') Object.assign(fields, { order_id: d.order?.order_id, lines: d.lines });
    else {
      Object.assign(fields, { cost_code: d.cost_code, project_id: d.project_id || null });
      if (d.lines.length > 0) fields.lines = d.lines; else fields.before_vat = d.before_vat;
    }
    if (d.source === 'repair') fields.repair_handoff_id = d.repair;
    if (d.source === 'manual') Object.assign(fields, { order_file_id: d.orderFile, receipt_file_id: d.receiptFile });
    let id = '';
    if (await run(async () => { const b = await api.registerBill(fields, d.key); id = b.id; })) {
      clearDraft();
      await onDone(id);
    }
  };

  const commitmentOptions: SearchOption[] = (commitments.data ?? []).filter((c) => !supplier || !c.supplier || c.supplier.id === supplier.id)
    .map((c) => ({ value: c.id, label: c.order_number ?? c.order_id, description: `${nameOf(c.supplier, isAr)} · ${sar(c.amount.total, lang)}` }));
  const repairOptions: SearchOption[] = repairs.filter((r) => !r.bill && r.status !== 'refused')
    .map((r) => ({ value: r.id, label: nameOf(r.contractor, isAr), description: `${r.project?.name ?? '—'} · ${sar((r.payload.amount as { total?: string } | undefined)?.total, lang)}` }));
  const codeOptions: SearchOption[] = codes.map((c) => ({ value: c.code, label: `${c.code} · ${nameOf(c, isAr)}` }));
  const projectOptions: SearchOption[] = [{ value: '', label: t('بلا مشروع', 'No project') }, ...(projects.data ?? []).map((pr) => ({ value: pr.id, label: pr.name ?? '—' }))];
  // FIN-UI-9: the reason names only what is still missing.
  const needs = [
    !supplier && t('اختر المورد', 'choose the supplier'),
    !d.file && t('أرفق الفاتورة كما وصلت', 'attach the bill as received'),
    d.source === 'manual' && !d.orderFile && t('أرفق أمر الشراء', 'attach the purchase order'),
    d.source === 'manual' && !d.receiptFile && t('أرفق سند الاستلام', 'attach the receipt'),
  ].filter(Boolean) as string[];
  const sentence = (parts: string[]) => { const text = parts.join(isAr ? '، و' : ', and '); return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`; };
  const reason = filePending?t('أكمل الملف المختار أو أزله أولاً.','Finish the selected file or remove it first.'):!missing ? undefined
    : needs.length === 2 && !supplier && !d.file && d.source !== 'manual' ? t('اختر المورد وأرفق الفاتورة.', 'Choose the supplier and attach the bill.')
      : sentence(needs);
  const saveButton = <Button icon={<FilePlus2 />} fullWidth={narrow} busy={busy} disabledReason={reason} onClick={() => { void submit(); }}>{t('تسجيل الفاتورة', 'Register the bill')}</Button>;

  return <div className="fin-std" dir={standardDirection(lang)}>
    {narrow && <BackLine label={t('الفواتير', 'Bills')} onBack={onBack} />}
    <PageTop title={t('تسجيل فاتورة مورد', 'Register a supplier bill')} phone={narrow} breadcrumb={[{ label: t('الفواتير', 'Bills'), href: '#', onClick: onBack }, { label: t('تسجيل فاتورة مورد', 'Register a supplier bill') }]} />
    <Refused reveal text={failure.text} attempt={failure.attempt} onClose={clear} onRetry={async () => { await submit(); }} />
    <StandardForm form={form} className="fin-std__form" onSubmit={() => { void submit(); }}><fieldset disabled={busy} className="fin-std__fieldset" aria-label={t('بيانات الفاتورة','Bill fields')}>
      <ChoiceCards label={t('مصدر الفاتورة', 'Where the bill comes from')} value={d.source}
        options={sources.map((s) => ({ value: s, label: word(BILL_SOURCE, s, isAr) }))}
        onChange={(v) => setD((x) => ({ ...x, source: v as BillSource, lines: [], order: null }))} />
      {d.source === 'manual' && <NoteLine>{t('المشتريات متوقفة: أرفق صورة أمر الشراء وسند الاستلام، وتُعلَّم الفاتورة يدوية.', 'Procurement is off: attach the order and the receipt; the bill is marked manual.')}</NoteLine>}
      {orderNote && <NoteLine tone="danger">{orderNote}</NoteLine>}
      <SupplierPicker value={supplier} onChange={(v) => set('supplier', v)}
        fixedBy={chosenRepair?.contractor ? t('مقاول الصيانة المعتمدة؛ لا تُسجَّل فاتورتها لمورد آخر.', 'The approved repair\'s contractor; its bill is not registered to another supplier.') : undefined} />
      <TextField label={t('رقم فاتورة المورد', 'Supplier\'s bill number')} value={d.bill_number} maxLength={60} required onChange={(v) => set('bill_number', v)} />
      <FormRow keepTogether>
        <div className="fin-std__pick">
          <DatePicker label={t('تاريخ الفاتورة', 'Bill date')} value={d.bill_date} allowPast max={riyadhDay()} onChange={(v) => set('bill_date', v)} />
          {errors.bill_date && !d.bill_date && <p className="standard-field__error" role="alert">{errors.bill_date}</p>}
        </div>
        <DatePicker label={t('تاريخ الاستحقاق', 'Due date')} value={d.due_date} allowPast min={d.bill_date || undefined} optional onChange={(v) => set('due_date', v)} />
      </FormRow>
      {d.source === 'order' && <Pick label={t('أمر الشراء (التزامات المالية)', 'Purchase order (Finance commitments)')} options={commitmentOptions} value={d.order?.id ?? ''} recentKey="finance-bill-order"
        error={!d.order ? errors.order || commitments.error : commitments.error}
        hint={commitments.data && commitmentOptions.length === 0 ? t('لا أوامر شراء مفتوحة لهذا المورد.', 'No open purchase orders for this supplier.') : undefined}
        onChange={(v) => chooseOrder((commitments.data ?? []).find((x) => x.id === v) ?? null)} />}
      {d.source === 'repair' && <Pick label={t('الصيانة', 'Repair')} options={repairOptions} value={d.repair} recentKey="finance-bill-repair" error={!d.repair ? errors.repair : undefined}
        hint={repairOptions.length === 0 ? t('لا صيانة معتمدة بلا فاتورة.', 'No approved repair without a bill.') : undefined}
        onChange={(v) => set('repair', v)} />}
      {d.source !== 'order' && <Pick label={t('بند التكلفة', 'Cost code')} options={codeOptions} value={d.cost_code} recentKey="finance-bill-cost-code" error={!d.cost_code ? errors.cost_code : undefined}
        searchPlaceholder={t('رمز البند أو اسمه', 'Code or name')} onChange={(v) => set('cost_code', v)} />}
      {d.source !== 'order' && d.source !== 'repair' && <Pick label={t('المشروع (اختياري)', 'Project (optional)')} options={projectOptions} value={d.project_id} recentKey="finance-bill-project"
        onChange={(v) => set('project_id', v)} />}
      {d.source === 'order'
        ? d.order && <LinesEditor lines={d.lines} setLines={(l) => set('lines', l)} orderLines={d.order.lines} errors={lineErrors} />
        : <>
          {d.lines.length === 0 && <DecimalMoneyField label={t('المبلغ قبل الضريبة (ريال)', 'Amount before VAT (SAR)')} value={d.before_vat} required onChange={(v) => set('before_vat', v)}
            hint={repairTotal?.before_vat ? <>{t('المعتمد للصيانة قبل الضريبة', 'The repair\'s approved amount before VAT')}: <Num>{sar(repairTotal.before_vat, lang)}</Num> · {t('اكتب ما في الفاتورة', 'enter what the bill says')}</> : undefined} />}
          {d.lines.length === 0
            ? <div><Button tone="secondary" icon={<Plus />} onClick={() => set('lines', [{ description: '', qty: '1', unit_price: d.before_vat }])}>{t('تفصيل بالأسطر', 'Itemise in lines')}</Button></div>
            : <LinesEditor lines={d.lines} setLines={(l) => set('lines', l)} />}
        </>}
      <FormRow>
        <TextField label={t('نسبة الضريبة %', 'VAT rate %')} value={d.vat_rate} dir="ltr" inputMode="decimal" required onChange={(v) => set('vat_rate', v)} />
        <AmountPreview p={p} rate={d.vat_rate} />
      </FormRow>
      <FilesChecklist title={t('الأوراق المطلوبة','Required papers')} items={[{key:'file',label:t('الفاتورة كما وصلت','The bill as received'),state:d.file?'uploaded' as const:'missing' as const},...(d.source==='manual'?[{key:'orderFile',label:t('أمر الشراء','Purchase order'),state:d.orderFile?'uploaded' as const:'missing' as const},{key:'receiptFile',label:t('سند الاستلام','Receipt'),state:d.receiptFile?'uploaded' as const:'missing' as const}]:[])]} renderPaper={paper=>{const key=paper.key as 'file'|'orderFile'|'receiptFile';return <FileBox hideLabel label={paper.label} fileId={d[key]} required onChange={id=>set(key,id)} onBusy={pending=>setUploading(key,pending)} disabledReason={busy?t('انتظر اكتمال التسجيل.','Wait for recording to finish.'):undefined}/>;}}/>
      <TextField label={t('ملاحظة', 'Note')} value={d.note} maxLength={1000} onChange={(v) => set('note', v)} />
      {!narrow && <div>{saveButton}</div>}
    </fieldset></StandardForm>
    {narrow && <>
      <div aria-hidden="true" className="fin-std__bottom-space" />
      <div className="standard-frame__bottom"><div className="standard-frame__phone-action">{saveButton}</div></div>
    </>}
  </div>;
}

function CorrectBill({ bill, onDone, onBack, onBackToList }: { bill: BillDetail; onDone: (result?:BillDetail) => Promise<void>; onBack: () => void; onBackToList: () => void }) {
  const api = useFinApi(); const { lang, isAr, t } = useLang();
  const narrow = useNarrowScreen();
  const form = useStandardForm();
  const current = bill.versions.find((v) => v.status === 'current') ?? bill.versions[0];
  const [draft,setDraft,clearDraft]=useFinanceMemoryDraft<{lines:BillLineInput[];beforeVat:string;rate:string;file:string|null;fileName:string|null;note:string;expected:number;canCorrect:boolean}>(`correct-fields:${bill.id}`,()=>({lines:(current?.lines??[]).map(line=>({order_line_id:line.order_line_id,description:line.description,qty:String(line.qty),unit_price:line.unit_price})),beforeVat:current?.amount.before_vat??'',rate:current?.amount.vat_rate??'15.00',file:null as string|null,fileName:null,note:'',expected:bill.version,canCorrect:bill.can.correct}));
  const {lines,beforeVat,rate,file,fileName,note}=draft;
  const setLines=(lines:BillLineInput[])=>setDraft(old=>({...old,lines})),setBeforeVat=(beforeVat:string)=>setDraft(old=>({...old,beforeVat})),setRate=(rate:string)=>setDraft(old=>({...old,rate})),setFile=(file:string|null,fileName?:string|null)=>setDraft(old=>({...old,file,fileName:fileName??null})),setNote=(note:string)=>setDraft(old=>({...old,note}));
  const [filePending,setFilePending]=useState(false),[latestBill,setLatestBill]=useState<BillDetail|null>(null),memory=useFinanceMemoryCell<{read:()=>Promise<BillDetail>}|null>(`correct-receipt:${bill.id}`,()=>null);
  const allowed=()=>draft.canCorrect&&financeMay('finance.bills.register'),command=useFinanceReceipt<BillDetail>(allowed,async result=>{clearDraft();await onDone(result);},memory),{busy}=command;
  const [lineErrors, setLineErrors] = useState<Record<number, string>>({});
  useFocusTitle(true);
  const orderLines = bill.source === 'order' ? bill.order_lines.map((o) => ({ line_id: o.order_line_id, description: o.description, qty: o.ordered_qty, unit_price: o.order_unit_price })) : undefined;
  const p = preview(lines.length > 0 ? lines : null, beforeVat, rate);
  const submit = async () => {
    if (busy || filePending || !file || !allowed()) return false;
    const lineNext: Record<number, string> = {};
    if (bill.source === 'order') lines.forEach((l, i) => { if (!l.order_line_id) lineNext[i] = t('اختر سطر الأمر لهذا السطر.', 'Choose the order line for this line.'); });
    setLineErrors(lineNext);
    if (!form.check() || Object.keys(lineNext).length) return false;
    const intent={file,rate,beforeVat,note:note.trim()||null,lines,expected:draft.expected},actor=useAppStore.getState().currentUserId;
    const sameAmount=(left:string,right:string)=>toHalalas(left)!==null&&toHalalas(left)===toHalalas(right);
    return command.run(()=>api.correctBill(bill.id,intent.expected,intent.lines.length>0?{file_id:intent.file,vat_rate:intent.rate,lines:intent.lines,note:intent.note}:{file_id:intent.file,vat_rate:intent.rate,before_vat:intent.beforeVat,note:intent.note}),async()=>{
     const latest=await api.bill(bill.id);
     const recorded=latest.versions.some(version=>version.version_no>(current?.version_no??0)&&version.file_id===intent.file&&version.created_by?.id===actor&&(version.note?.trim()||null)===intent.note&&sameAmount(version.amount.vat_rate,intent.rate)&&(intent.lines.length>0?version.lines.length===intent.lines.length&&version.lines.every((line,index)=>{const wanted=intent.lines[index]!;return (line.order_line_id??null)===(wanted.order_line_id??null)&&(line.description?.trim()||null)===(wanted.description?.trim()||null)&&line.qty===Number(wanted.qty)&&sameAmount(line.unit_price,wanted.unit_price);}):sameAmount(version.amount.before_vat,intent.beforeVat)));
     if(!recorded)throw new UserFacingError(useAppStore.getState().language==='ar'?'لم تتأكد النسخة المصحّحة. إدخالك ما زال هنا؛ إعادة المحاولة تقرأ الفاتورة فقط.':'The corrected version is not confirmed. Your entries are still here; retry only reads the bill.');
     return latest;
    });
  };
  const inspect=useFinanceCommand(()=>financeMay('finance.bills.view'));
  const inspectLatest=()=>inspect.run(async()=>{try{return await api.bill(bill.id);}catch(error){throw new UserFacingError(financeReadFailure(error,isAr));}},setLatestBill);
  const title = t('فاتورة مصحّحة', 'Corrected bill');
  const saveButton = <Button fullWidth={narrow} busy={busy} disabledReason={command.uncertain?t('تحقق من نتيجة المحاولة السابقة أولاً.','Check the previous result first.'):!allowed()?t('لم تعد الفاتورة تقبل التصحيح أو تحتاج صلاحية التسجيل.','The bill no longer accepts correction, or registration permission is required.'):filePending?t('أكمل الملف المختار أو أزله أولاً.','Finish the selected file or remove it first.'):file ? undefined : t('أرفق الفاتورة المصحّحة كما وصلت.', 'Attach the corrected bill as received.')} onClick={() => { void submit(); }}>
    {t('حفظ النسخة المصحّحة', 'Save the corrected version')}</Button>;
  return <div className="fin-std" dir={standardDirection(lang)}>
    {narrow && <BackLine label={bill.ref} onBack={onBack} />}
    <PageTop title={<>{title} · <Num>{bill.ref}</Num></>} phone={narrow} subtitle={nameOf(bill.supplier, isAr)}
      breadcrumb={[{ label: t('الفواتير', 'Bills'), href: '#', onClick: onBackToList }, { label: bill.ref, href: '#', onClick: onBack }, { label: title }]} />
    <p className="fin-std__body">{t('فاتورة مصحّحة: نسخة جديدة، وتبقى السابقة في السجل.', 'A corrected bill: a new version; the earlier one stays in the history.')}</p>
    <FinanceReceiptFailure command={command} retry={()=>financeRetry(submit)}/>{command.uncertain&&!latestBill&&<Button tone="secondary" busy={inspect.busy} onClick={async()=>{await inspectLatest();}}>{t('مراجعة الفاتورة الحالية','Review the current bill')}</Button>}{inspect.error&&<Refused reveal text={inspect.error} attempt={inspect.attempt} onClose={inspect.closeError} onRetry={()=>financeRetry(inspectLatest)}/>} {command.uncertain&&latestBill&&<FinCard title={t('الفاتورة الحالية','Current bill')}><p><bdi>{latestBill.ref}</bdi> · {word(BILL_STATUS,latestBill.status,isAr)} · {t('نسخة','Version')} {latestBill.version_no}</p><AmountParts amount={latestBill.amount}/><p>{t('ملاحظتك والملف المختار ما زالا هنا. راجع القيم الحالية قبل محاولة جديدة.','Your note and chosen file are still here. Review the current values before a new attempt.')}</p><Button tone="secondary" onClick={()=>{command.reviewed();setDraft(old=>({...old,expected:latestBill.version,canCorrect:latestBill.can.correct}));setLatestBill(null);}}>{t('استخدام نسخة الفاتورة الحالية','Use the current bill version')}</Button></FinCard>}
    <StandardForm form={form} className="fin-std__form" onSubmit={() => { void submit(); }}><fieldset disabled={busy||command.uncertain||!allowed()} className="fin-std__fieldset" aria-label={t('بيانات الفاتورة المصحّحة','Corrected bill fields')}>
      {lines.length > 0 || bill.source === 'order' ? <LinesEditor lines={lines} setLines={setLines} orderLines={orderLines} errors={lineErrors} />
        : <DecimalMoneyField label={t('المبلغ قبل الضريبة', 'Amount before VAT')} value={beforeVat} required onChange={setBeforeVat} />}
      <FormRow>
        <TextField label={t('نسبة الضريبة %', 'VAT rate %')} value={rate} dir="ltr" inputMode="decimal" onChange={setRate} />
        <AmountPreview p={p} rate={rate} />
      </FormRow>
      <FilesChecklist title={t('الأوراق المطلوبة','Required papers')} items={[{key:'corrected',label:t('الفاتورة المصحّحة كما وصلت','The corrected bill as received'),state:file?'uploaded':'missing'}]} renderPaper={paper=><FileBox hideLabel label={paper.label} fileId={file} fileName={fileName} onChange={setFile} onBusy={setFilePending} disabledReason={busy?t('انتظر اكتمال الحفظ.','Wait for saving to finish.'):undefined} required/>}/>
      <TextField label={t('ما الذي تغيّر', 'What changed')} value={note} maxLength={1000} onChange={setNote} />
      {!narrow && <div className="fin-std__row">{saveButton}<Button tone="quiet" onClick={onBack}>{t('إغلاق', 'Close')}</Button></div>}
    </fieldset></StandardForm>
    {narrow && <>
      <div aria-hidden="true" className="fin-std__bottom-space" />
      <div className="standard-frame__bottom"><div className="standard-frame__phone-action">{saveButton}</div></div>
    </>}
  </div>;
}

const BLOCKED: Record<string, [string, string]> = {
  four_eyes_required: ['سجّلتَ هذه الفاتورة أو صحّحتها، فيعتمدها زميل.', 'You registered or corrected this bill, so a colleague approves it.'],
  holds_open: ['عالج الإيقافات المفتوحة أولاً.', 'Resolve the open holds first.'],
  over_limit: ['المبلغ أعلى من حد اعتمادك.', 'The amount is above your approval limit.'],
};

function OrderLines({ b }: { b: BillDetail }) {
  const { lang, t } = useLang();
  const narrow = useNarrowScreen();
  const over = (l: BillDetail['order_lines'][number]) => Number(l.billed_qty) + Number(l.billed_elsewhere) > Number(l.accepted_qty);
  const heads = [t('السطر', 'Line'), t('مطلوب', 'Ordered'), t('مقبول', 'Accepted'), t('مفوتر هنا', 'Billed here'), t('في فواتير أخرى', 'Other bills'), t('سعر الأمر', 'Order price'), t('سعر الفاتورة', 'Bill price')];
  if (narrow) {
    return <ul className="fin-std__list">{b.order_lines.map((l) => <li key={l.order_line_id} className={`fin-std__item${over(l) ? ' fin-std__item--danger' : ''}`}>
      <p className="fin-std__item-name"><Num>{l.line_no ?? '—'}</Num>. {l.description ?? '—'}</p>
      <Facts items={[
        [heads[1], <Num key="o">{qtyText(l.ordered_qty)}</Num>], [heads[2], <Num key="a">{qtyText(l.accepted_qty)}</Num>],
        [heads[3], <span key="b" className={over(l) ? 'fin-std__over' : undefined}><Num>{qtyText(l.billed_qty)}</Num></span>], [heads[4], <Num key="e">{qtyText(l.billed_elsewhere)}</Num>],
        [heads[5], <Num key="p">{sar(l.order_unit_price, lang)}</Num>], [heads[6], <Num key="q">{l.billed_unit_price ? sar(l.billed_unit_price, lang) : '—'}</Num>],
      ]} />
    </li>)}</ul>;
  }
  return <div className="fin-std__table-box"><table className="fin-std__table">
    <thead><tr>{heads.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
    <tbody>{b.order_lines.map((l) => <tr key={l.order_line_id}>
      <td><Num>{l.line_no ?? '—'}</Num>. {l.description ?? '—'}</td><td><Num>{qtyText(l.ordered_qty)}</Num></td><td><Num>{qtyText(l.accepted_qty)}</Num></td>
      <td className={over(l) ? 'fin-std__over' : undefined}><Num>{qtyText(l.billed_qty)}</Num></td><td><Num>{qtyText(l.billed_elsewhere)}</Num></td>
      <td><Num>{sar(l.order_unit_price, lang)}</Num></td><td><Num>{l.billed_unit_price ? sar(l.billed_unit_price, lang) : '—'}</Num></td>
    </tr>)}</tbody>
  </table></div>;
}

function BillPage({ id, correcting, onBack, onList, onCorrect, onCorrectBack }: { id: string; correcting: boolean; onBack: () => void; onList: () => void; onCorrect: () => void; onCorrectBack: () => void }) {
  const api = useFinApi(); const { lang, isAr, t } = useLang();
  const narrow = useNarrowScreen();
  const { data: loadedBill, error, reload,retry } = useFinLoad((a) => a.bill(id), [id]);
  const [failures, setFailures] = useState(0);
  useEffect(() => { if (error) setFailures((n) => n + 1); }, [error]);
  const [dismissedRead,setDismissedRead]=useState(-1);
  const [ack,setAck]=useState<{source:BillDetail|null;value:BillDetail}|null>(null),b=loadedBill&&ack?.source===loadedBill?ack.value:loadedBill;
  const [dialog, setDialog] = useState<'approve' | 'cancel' | null>(null);
  const [resolving, setResolving] = useState<string | null>(null);
  const action = useAction();
  useFocusTitle(Boolean(b) && !correcting);
  if (b && correcting && b.can.correct) return <CorrectBill bill={b} onBack={onCorrectBack} onBackToList={onList} onDone={async result=>{if(result)setAck({source:loadedBill,value:result});onCorrectBack();await reload();}} />;
  const status: ScreenStatus = b ? 'ready' : isNoAccess(error) ? 'no-access' : error ? 'failed' : 'loading';
  const title = b ? <><Num>{b.ref}</Num> · {nameOf(b.supplier, isAr)}</> : t('الفاتورة', 'The bill');
  const open = b?.holds.filter((h) => h.status === 'open') ?? [];
  const limitText = b?.can.limit.limit ? sar(b.can.limit.limit, lang) : t('بلا حد', 'no limit');
  const costNow = b ? costLine(b, lang) : null;
  const blocked = b?.can.approve_blocked_by ? BLOCKED[b.can.approve_blocked_by]?.[isAr ? 0 : 1] ?? t('لا يمكن اعتمادها الآن.', 'It cannot be approved now.') : undefined;
  return <div className="fin-std" dir={standardDirection(lang)}>
    {narrow && <BackLine label={t('الفواتير', 'Bills')} onBack={onBack} />}
    <PageTop title={title} phone={narrow} breadcrumb={[{ label: t('الفواتير', 'Bills'), href: '#', onClick: onBack }, { label: b?.ref ?? t('الفاتورة', 'The bill') }]} />
    {b&&error&&dismissedRead!==failures&&<Refused text={loadedBill&&ack?.source===loadedBill?t('حُفظت النسخة المصحّحة؛ تعذّر تحديث التفاصيل. أعد المحاولة لقراءتها.','The corrected version is saved; details could not be refreshed. Try again to read them.'):error} attempt={failures} onClose={()=>setDismissedRead(failures)} onRetry={retry}/>}
    <ScreenState status={status} loading={{ variant: 'record-body', label: t('جارٍ تحميل الفاتورة', 'Loading the bill') }}
      noAccess={{ message: t('ليست لديك صلاحية لرؤية هذه الفاتورة.', 'You do not have permission to see this bill.') }}
      failed={{ message: loadedBill&&ack?.source===loadedBill?t('حُفظت النسخة المصحّحة؛ تعذّر تحديث التفاصيل. أعد المحاولة لقراءتها.','The corrected version is saved; details could not be refreshed. Try again to read them.'):error, attempt: failures, onRetry: async () => { await reload(); } }}>
      {b && <div className="fin-std__stack">
        <div className="fin-std__chips">
          <StatusChip tone={BILL_TONE[b.status]}>{word(BILL_STATUS, b.status, isAr)}</StatusChip>
          <StatusChip tone="sand">{word(BILL_SOURCE, b.source, isAr)}</StatusChip>
          {b.manual && <StatusChip tone="sand">{t('يدوية', 'Manual')}</StatusChip>}
          {open.length > 0 && <StatusChip tone="danger">{t(`إيقافات مفتوحة: ${open.length}`, `Open holds: ${open.length}`)}</StatusChip>}
        </div>
        {(b.can.approve || b.can.correct || b.can.cancel) && <FinCard id="fin-bill-next" title={t('الإجراءات', 'Actions')} tone={blocked && b.can.approve ? 'danger' : undefined}>
          {b.can.approve && <p className="fin-std__meta">{t('حد اعتمادك', 'Your limit')}: <Num>{limitText}</Num></p>}
          <Refused text={action.failure.text} attempt={action.failure.attempt} onClose={action.clear} />
          <div className="fin-std__row">
            {b.can.approve && <Button icon={<Check />} fullWidth={narrow} disabledReason={blocked} onClick={() => setDialog('approve')}>{t('اعتماد الفاتورة', 'Approve the bill')}</Button>}
            {b.can.correct && <Button tone="secondary" onClick={onCorrect}>{t('فاتورة مصحّحة', 'Corrected bill')}</Button>}
            {b.can.correct && <Button tone="secondary" icon={<RotateCcw />} busy={action.busy} onClick={() => action.run(() => api.rematchBill(b.id), reload)}>{t('مطابقة من جديد', 'Match again')}</Button>}
            {b.can.cancel && <Button tone="quiet" onClick={() => setDialog('cancel')}>{t('إلغاء التسجيل', 'Cancel the registration')}</Button>}
          </div>
        </FinCard>}
        <div className="fin-std__grid fin-std__grid--two">
          <FinCard id="fin-bill-facts" title={t('الفاتورة', 'The bill')}>
            <Facts items={[
              [t('رقم فاتورة المورد', 'Supplier bill number'), <Num key="n">{b.bill_number}</Num>],
              [t('التاريخ', 'Date'), <>{dayLine(b.bill_date, lang)}{b.due_date ? <> · {t('يستحق', 'due')} {dayLine(b.due_date, lang)}</> : ''}</>],
              [t('المشروع', 'Project'), b.project?.name ?? '—'],
              [t('بند التكلفة', 'Cost code'), b.cost_code ? <><Num>{b.cost_code.code}</Num> · {nameOf(b.cost_code, isAr)}</> : '—'],
              b.order_number && [t('أمر الشراء', 'Order'), <Num key="o">{b.order_number}</Num>],
              [t('سجّلها', 'Registered by'), <>{personName(b.registered_by, isAr)} · {dayLine(b.registered_at, lang)}</>],
              [t('المسدد', 'Paid'), <Num key="p">{sar(b.paid, lang)}</Num>],
            ]} />
            {costNow && <NoteLine tone={costNow.below ? 'danger' : undefined}>{t('تكلفة الصيانة الآن', 'Repair cost now')}: {costNow.text}</NoteLine>}
            <AmountParts amount={b.amount} />
            {b.files.length > 0 && <ul className="fin-std__files">{b.files.map((f) => <li key={f.file_id + f.kind}>
              <FinanceFileButton fileId={f.file_id} name={f.name??undefined}>{f.name ?? f.kind}</FinanceFileButton></li>)}</ul>}
            {b.repair && <div className="fin-std__item"><h3 className="fin-std__subtitle">{t('الصيانة المعتمدة', 'The approved repair')}</h3>
              <AmountParts amount={b.repair.payload.amount as never} /><HandoffFileButtons files={b.repair.files} /></div>}
            {b.cancel_reason && <p className="fin-std__body">{t('سبب الإلغاء', 'Cancelled because')}: {b.cancel_reason}</p>}
          </FinCard>
          <FinCard id="fin-bill-holds" title={t('الإيقافات', 'Holds')}>
            {b.holds.length === 0 ? <p className="fin-std__meta">{t('لا إيقافات.', 'No holds.')}</p> : <ul className="fin-std__list">{b.holds.map((h) => <li key={h.id} className={`fin-std__item${h.status === 'open' ? ' fin-std__item--danger' : ''}`}>
              <div className="fin-std__row">
                <StatusChip tone={h.status === 'open' ? 'danger' : 'success'}>{word(HOLD_KIND, h.kind, isAr)}</StatusChip>
                <span className="fin-std__body">{t('المسؤول', 'Owner')}: {word(HOLD_OWNER, h.owner_kind, isAr)}{h.owner ? ` · ${personName(h.owner, isAr)}` : ''}</span>
              </div>
              {h.status !== 'open' && <p className="fin-std__meta">{h.auto_resolved ? t('ارتفع بالمطابقة', 'Cleared by matching') : `${t('عالجه', 'Resolved by')} ${personName(h.resolved_by, isAr)}`}</p>}
              {h.kind === 'quantity' && <p className="fin-std__body">{t('مفوتر', 'Billed')} <Num>{qtyText(h.details.billed)}</Num> · {t('مقبول', 'accepted')} <Num>{qtyText(h.details.accepted)}</Num>
                {Number(h.details.billed_elsewhere) > 0 ? <> · {t('في فواتير أخرى', 'on other bills')} <Num>{qtyText(h.details.billed_elsewhere)}</Num></> : ''} · <strong>{t('الفرق', 'difference')} <Num>{qtyText(h.details.difference)}</Num></strong></p>}
              {h.kind === 'price' && <p className="fin-std__body">{h.details.order_unit_price !== undefined
                ? <>{t('سعر الأمر', 'Order price')} <Num>{sar(h.details.order_unit_price, lang)}</Num> · {t('سعر الفاتورة', 'billed')} <Num>{sar(h.details.billed_unit_price, lang)}</Num></>
                : <>{t('المعتمد', 'Approved')} <Num>{sar(h.details.approved_total, lang)}</Num> · {t('المفوتر', 'billed')} <Num>{sar(h.details.billed_total, lang)}</Num></>}</p>}
              {h.kind === 'legal' && <p className="fin-std__body">{String(h.details.reason ?? '')}</p>}
              {h.kind === 'duplicate' && <p className="fin-std__body">{t('تشبه', 'Like')} <Num>{((h.details.like as Array<{ ref: string; bill_number: string }>) ?? []).map((x) => `${x.ref} (${x.bill_number})`).join('، ')}</Num></p>}
              {h.resolution && <p className="fin-std__meta">{h.resolution}</p>}
              {h.resolvable && b.can.resolve && <div><Button tone="secondary" onClick={() => setResolving(h.id)}>{t('معالجة مع السبب', 'Resolve with a reason')}</Button></div>}
              {h.status === 'open' && h.kind === 'quantity' && <p className="fin-std__meta">{t('يرتفع بفاتورة مصحّحة أو باستلام إضافي.', 'Clears with a corrected bill or a further delivery.')}</p>}
              {h.status === 'open' && h.kind === 'legal' && <p className="fin-std__meta">{t('يرفعه القسم القانوني.', 'Legal lifts it.')}</p>}
            </li>)}</ul>}
          </FinCard>
        </div>
        {b.source === 'order' && b.order_lines.length > 0 && <FinCard id="fin-bill-lines" title={t('الأمر والاستلام والفاتورة', 'Ordered, accepted and billed')}><OrderLines b={b} /></FinCard>}
        <FinCard id="fin-bill-versions" title={t('النسخ والاعتمادات', 'Versions and approvals')}>
          <ul className="fin-std__list">{b.versions.map((v) => <li key={v.id} className="fin-std__item">
            <div className="fin-std__row"><strong>{t('نسخة', 'Version')} <Num>{v.version_no}</Num></strong>
              <StatusChip tone={v.status === 'current' ? 'sand' : 'quiet'}>{v.status === 'current' ? t('الحالية', 'Current') : t('سابقة', 'Earlier')}</StatusChip>
              <span className="fin-std__body"><Num>{sar(v.amount.total, lang)}</Num></span></div>
            <p className="fin-std__meta">{personName(v.created_by, isAr)} · {dayLine(v.created_at, lang)}</p>
            {v.note && <p className="fin-std__body">{v.note}</p>}
            <div><FinanceFileButton fileId={v.file_id}>{t('الملف', 'File')}</FinanceFileButton></div>
          </li>)}</ul>
          {b.approvals.map((a) => <p key={a.version_id + a.at} className="fin-std__body">{t('اعتمدها', 'Approved by')} {personName(a.by, isAr)} · {dayLine(a.at, lang)} · <Num>{sar(a.total, lang)}</Num> · {t('الحد', 'limit')} <Num>{a.limit ? sar(a.limit, lang) : t('بلا حد', 'none')}</Num></p>)}
        </FinCard>
      </div>}
    </ScreenState>
    {b && <ConfirmAction open={dialog === 'approve'} onClose={() => setDialog(null)} title={t('اعتماد الفاتورة', 'Approve the bill')}
      consequence={isAr ? `اعتماد ${b.ref} · ${nameOf(b.supplier, true)} بمبلغ ${sar(b.amount?.total, lang)}؟ لا يُتراجع عن الاعتماد.`
        : `Approve ${b.ref} · ${nameOf(b.supplier, false)} for ${sar(b.amount?.total, lang)}? An approval is not undone.`}
      actionLabel={t('نعم، اعتمد', 'Yes, approve')}
      onConfirm={async () => { await action.must(() => api.approveBill(b.id, b.version)); await reload(); }} />}
    <ReasonDialog scopeKey={`cancel-bill:${id}`} open={dialog === 'cancel' && Boolean(b)} onClose={() => setDialog(null)} title={`${t('إلغاء التسجيل', 'Cancel the registration')} · ${b?.ref ?? ''}`}
      label={t('سبب الإلغاء', 'Why it is cancelled')} actionLabel={t('إلغاء التسجيل', 'Cancel registration')}
      consequence={t('تُلغى الفاتورة ولا تعود إلى العمل؛ تبقى في السجل مع سببها، ويُسجَّل المستند من جديد إن لزم.', 'The bill is cancelled and does not come back; it stays in the history with its reason, and the document is registered again if needed.')}
      onSubmit={async (r) => { if (!b) return; return api.cancelBill(b.id, b.version, r); }} onDone={async()=>{setDialog(null);await reload();}} />
    <ReasonDialog scopeKey={`resolve-hold:${id}:${resolving??''}`} open={Boolean(resolving)} onClose={() => setResolving(null)} title={t('معالجة الإيقاف', 'Resolve the hold')}
      label={t('ما الذي تحققتَ منه', 'What you checked')} actionLabel={t('معالجة', 'Resolve')}
      onSubmit={async (r) => { if (!resolving) return; return api.resolveHold(resolving, r); }} onDone={async()=>{setResolving(null);await reload();}} />
  </div>;
}

function Inbox({ onRegisterRepair, onRegisterOrder, onOpenBill, refresh, canRegister, listEmpty, listFailed }: { onRegisterRepair: (repairId: string) => void; onRegisterOrder: (order: string) => void;
  onOpenBill: (id: string) => void; refresh: number; canRegister: boolean; listEmpty: boolean; listFailed: boolean }) {
  const api = useFinApi(); const { isAr, t } = useLang(); const me = useMe();
  const narrow = useNarrowScreen();
  const { data, error, reload } = useFinLoad((a) => a.billInbox(), [refresh]);
  const action = useAction();
  // FIN-UI-3: on a phone the inbox is one summary card; it opens by itself only when there is no bill to show.
  const [expanded, setExpanded] = useState<boolean | null>(null);
  const [failures, setFailures] = useState(0);
  useEffect(() => { if (error) setFailures((n) => n + 1); }, [error]);
  // FIN-UI-8: closing the inbox's failure hides it until a retry or a refresh.
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => { setDismissed(false); }, [refresh, failures]);
  // FIN-UI-6: when the list itself failed, its banner is the one message; the inbox says nothing more.
  if (error) return listFailed || dismissed ? null : <Refused text={`${t('تعذّر تحميل ما وصل للفوترة.', 'What arrived for billing did not load.')} ${error}`} attempt={failures}
    onClose={() => setDismissed(true)} onRetry={async () => { setDismissed(false); await reload(); }} />;
  if (!data) return <LoadingShapes variant="cards" rows={1} label={t('جارٍ تحميل ما وصل للفوترة', 'Loading what arrived for billing')} />;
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
  const take = (fn: () => Promise<unknown>) => { void action.run(fn, reload); };
  const open = !narrow || (expanded ?? listEmpty);
  const summary = [
    receipts.length > 0 && t(`${receipts.length} استلام`, `${receipts.length} ${receipts.length === 1 ? 'delivery' : 'deliveries'}`),
    repairs.length > 0 && t(`${repairs.length} صيانة`, `${repairs.length} ${repairs.length === 1 ? 'repair' : 'repairs'}`),
    holds.length > 0 && t(`${holds.length} إيقاف قانوني`, `${holds.length} legal ${holds.length === 1 ? 'hold' : 'holds'}`),
  ].filter(Boolean).join(' · ');
  const cards = [receipts.length > 0, repairs.length > 0, holds.length > 0].filter(Boolean).length;
  return <div className="fin-std__stack">
    {narrow && <button type="button" className="fin-std__summary" aria-expanded={open} aria-controls="fin-inbox-cards" onClick={() => setExpanded(!open)}>
      <span>{t('بانتظار المالية', 'Waiting for Finance')}: <bdi>{summary}</bdi></span>
      {open ? <ChevronUp aria-hidden="true" size={20} /> : <ChevronDown aria-hidden="true" size={20} />}
    </button>}
    {open && <div id="fin-inbox-cards" className="fin-std__stack">
    <Refused text={action.failure.text} attempt={action.failure.attempt} onClose={action.clear} />
    <div className={`fin-std__grid${cards === 3 ? ' fin-std__grid--three' : cards === 2 ? ' fin-std__grid--two' : ''}`}>
      {receipts.length > 0 && <FinCard id="fin-in-receipts" title={t('استلامات من المشتريات', 'Deliveries from Procurement')}>
        <ul className="fin-std__list">{receipts.map((r) => {
          const p = r.payload as { order_number?: string };
          return <li key={r.id} className="fin-std__item">
            <div className="fin-std__row"><span className="fin-std__item-name"><Num>{p.order_number ?? '—'}</Num></span>
              <StatusChip tone={r.status === 'open' ? 'sand' : 'quiet'}>{HANDOFF_STATUS_WORDS[r.status][isAr ? 0 : 1]}</StatusChip>
              {!r.order_known && <StatusChip tone="danger">{t('أمر غير معروف', 'Unknown order')}</StatusChip>}</div>
            <ul className="fin-std__list">{(r.lines ?? []).map((l) => <li key={l.order_line_id} className="fin-std__body">
              {l.line_no ? <><Num>{l.line_no}</Num>. </> : ''}{l.description ?? t('سطر لا يعرفه الأمر', 'A line the order does not have')}: <Num>{qtyText(l.accepted_qty)}</Num>{l.unit ? ` ${l.unit}` : ''}</li>)}</ul>
            <HandoffFileButtons files={r.files} />
            {r.status === 'open' && data.can.take && r.can.answer && <div><Button tone="secondary" busy={action.busy}
              onClick={() => take(() => api.takeReceipt(r.id))}>{r.order_known ? t('استلام', 'Take on') : t('ردّ: الأمر غير معروف', 'Send back: order unknown')}</Button></div>}
            {r.status === 'accepted' && r.order_known && r.bills.length === 0 && canRegister && p.order_number && <div>
              <Button tone="secondary" onClick={() => onRegisterOrder(p.order_number!)}>{t('تسجيل الفاتورة', 'Register the bill')}</Button></div>}
            {whyNot(r) && <p className="fin-std__meta">{whyNot(r)}</p>}
          </li>;
        })}</ul>
      </FinCard>}
      {repairs.length > 0 && <FinCard id="fin-in-repairs" title={t('صيانة على حساب الشركة', 'Company-paid repairs')}>
        <ul className="fin-std__list">{repairs.map((r) => <li key={r.id} className="fin-std__item">
          <div className="fin-std__row"><span className="fin-std__item-name">{nameOf(r.contractor, isAr)}</span><span className="fin-std__body">{r.project?.name ?? '—'}</span></div>
          <AmountParts amount={r.payload.amount as never} />
          <HandoffFileButtons files={r.files} />
          {r.bill && <NoteLine>{t('تكلفة معتمدة جديدة لصيانة لها فاتورة', 'A new approved cost for a repair already billed')}: <Num>{r.bill.ref}</Num> · {word(BILL_STATUS, r.bill.status, isAr)}. {['registered', 'on_hold', 'ready'].includes(r.bill.status) ? t('استلامها ينقل الفاتورة إليها ويطابقها من جديد.', 'Taking it on moves the bill to it and matches it again.') : t('اعتُمدت الفاتورة قبل هذه التكلفة: استلمها لتُبلِغ إدارة الأملاك، ولا تتغير الفاتورة المعتمدة.', 'The bill was approved before this cost: take it on to tell Property management; the approved bill does not change.')}</NoteLine>}
          {whyNot(r) && <p className="fin-std__meta">{whyNot(r)}</p>}
          <div className="fin-std__row">
            {(r.status === 'open' || unsettled(r)) && data.can.take && r.can.answer && <Button tone="secondary" busy={action.busy}
              onClick={() => take(() => api.takeRepair(r.id))}>{r.status === 'accepted' ? t('استلام من جديد لإبلاغ إدارة الأملاك', 'Take on again to tell Property management') : t('استلام', 'Take on')}</Button>}
            {data.can.take && canRegister && !r.bill && <Button tone="secondary" onClick={() => onRegisterRepair(r.id)}>{t('تسجيل فاتورة المقاول', 'Register the contractor\'s bill')}</Button>}
            {r.bill && <Button tone="quiet" onClick={() => onOpenBill(r.bill!.id)}>{t('فتح الفاتورة', 'Open the bill')} <Num>{r.bill.ref}</Num></Button>}
          </div>
        </li>)}</ul>
      </FinCard>}
      {holds.length > 0 && <FinCard id="fin-in-legal" title={t('إيقافات قانونية', 'Legal holds')}>
        <ul className="fin-std__list">{holds.map((h) => {
          const p = h.payload as { reason?: string; state?: string };
          return <li key={h.id} className={`fin-std__item${h.in_force ? ' fin-std__item--danger' : ''}`}>
            <div className="fin-std__row"><span className="fin-std__item-name">{nameOf(h.party, isAr)}</span>
              <StatusChip tone={p.state === 'on' ? 'danger' : 'success'}>{p.state === 'on' ? t('إيقاف', 'Hold') : t('رفع الإيقاف', 'Lifted')}</StatusChip>
              {h.in_force && <StatusChip tone="danger">{t('ساري', 'In force')}</StatusChip>}</div>
            <p className="fin-std__body">{p.reason}</p>
            {h.status !== 'answered' && data.can.legal && h.can.answer && <div><Button tone="secondary" busy={action.busy} onClick={() => take(() => api.takeLegalHold(h.id))}>
              {p.state === 'on' ? t('تطبيق على الفواتير', 'Apply to the bills') : t('رفع عن الفواتير', 'Lift from the bills')}</Button></div>}
            {h.status !== 'answered' && <p className="fin-std__meta">{t('يمنع الاعتماد من الآن، حتى قبل تطبيقه.', 'It blocks approval already, even before it is applied.')}</p>}
          </li>;
        })}</ul>
      </FinCard>}
    </div>
    </div>}
  </div>;
}

interface BillListRow extends DataRow { b: BillRow }

export default function BillsPage(){const authority=useFinanceAuthorityKey();return <FinanceMemoryBoundary scope={authority}><BillsForAuthority key={authority}/></FinanceMemoryBoundary>;}
function BillsForAuthority() {
  const { lang, isAr, t } = useLang();
  const narrow = useNarrowScreen();
  const { params, go, back } = useBillsPlace();
  const selected = params.get('bill');
  const correcting = params.get('correct') === '1';
  const registering = params.get('register') === '1';
  const repairId = params.get('repair');
  const orderRef = params.get('order');
  const list = useListState('bills', { view: 'open' });
  const view = FILTERS.some((f) => f.key === list.view) ? list.view : 'open';
  const [refresh, setRefresh] = useState(0);
  const status = FILTERS.find((f) => f.key === view)?.status ?? null;
  // The list asks the server once typing pauses for 300 ms.
  const search = useSettled(list.search, 300);
  const bills = useFinLoad((a) => a.bills({ status, search: search || null }), [view, search, refresh]);
  const codes = useFinLoad((a) => a.costCodes(false), []);
  const settings = useFinLoad((a) => a.settings().catch(() => null), []);
  const inbox = useFinLoad((a) => a.billInbox().catch(() => null), [refresh]);
  const [failures, setFailures] = useState(0);
  useEffect(() => { if (bills.error) setFailures((n) => n + 1); }, [bills.error]);
  const today = riyadhDay();
  const rows: BillListRow[] = useMemo(() => (bills.data?.bills ?? [])
    .filter((b) => (!list.filters.includes('held') || b.hold_kinds.length > 0) && (!list.filters.includes('manual') || b.manual))
    .map((b) => ({ id: b.id, b })), [bills.data, list.filters]);
  // C2: back on the list puts focus on the row that was opened.
  const lastOpened = useRef<string | null>(null),away = useRef(Boolean(selected || registering));
  const openBill = (id: string) => { lastOpened.current = id; go({ bill: id, register: null, repair: null, order: null, correct: null }); };
  const toList = () => back({ bill: null, register: null, repair: null, order: null, correct: null });
  const goList = () => go({ bill: null, register: null, repair: null, order: null, correct: null });
  useEffect(() => {
    if (selected || registering || away.current || bills.loading || !bills.data || !lastOpened.current) return;
    const ref = bills.data.bills.find((b) => b.id === lastOpened.current)?.ref;
    lastOpened.current = null;
    if (ref) document.querySelector<HTMLElement>(`[aria-label="${isAr ? 'فتح' : 'Open'} ${ref}"]`)?.focus();
  }, [selected, registering, bills.data, bills.loading]); // eslint-disable-line react-hooks/exhaustive-deps
  // Coming back to the list from a bill or the form reloads it, as the old back did.
  useEffect(() => {
    if (selected || registering) { away.current = true; return; }
    if (away.current) { away.current = false; setRefresh((x) => x + 1); }
  }, [selected, registering]);

  if (selected) return <BillPage key={selected} id={selected} correcting={correcting} onBack={toList} onList={goList}
    onCorrect={() => go({ correct: '1' })} onCorrectBack={() => back({ correct: null })} />;
  if (registering && !bills.data && !bills.error) return <div className="fin-std" dir={standardDirection(lang)}><LoadingShapes variant="form" label={t('جارٍ تحميل النموذج', 'Loading the form')} /></div>;
  // Only someone the database lets register sees the form; anyone else stays on the list.
  if (registering && bills.data?.can.register) {
    return <RegisterBill procurementLive={bills.data.can.procurement_live} codes={codes.data?.codes ?? []} repairs={inbox.data?.repairs ?? []}
      defaultRate={settings.data?.default_vat_rate ?? '15.00'} repairId={repairId} orderRef={orderRef} onBack={toList}
      onDone={(id) => go({ bill: id, register: null, repair: null, order: null })} />;
  }

  const lateReason = (row: BillListRow) => {
    const b = row.b;
    if (b.status === 'on_hold' || b.hold_kinds.length > 0) {
      return `${t('موقوفة', 'On hold')}: ${b.hold_kinds.map((k) => word(HOLD_KIND, k, isAr)).join(isAr ? '، ' : ', ') || word(BILL_STATUS, b.status, isAr)}`;
    }
    if (b.due_date && b.due_date < today && UNFINISHED.has(b.status) && b.status !== 'paid') return `${t('متأخرة: كان يستحق', 'Late: was due')} ${dayLine(b.due_date, lang)}`;
    return undefined;
  };
  const columns: DataColumn<BillListRow>[] = [
    { key: 'ref', label: t('المرجع', 'Reference'), kind: 'text', primary: true, phone: 'title', value: (row) => row.b.ref,
      render: (row) => {
        const cost = costLine(row.b, lang);
        return <span className="fin-std__cell"><Num>{row.b.ref}</Num><span className="fin-std__meta">{nameOf(row.b.supplier, isAr)}</span>
          {(row.b.manual || cost) && <span className="fin-std__chips">{row.b.manual && <StatusChip tone="sand">{t('يدوية', 'Manual')}</StatusChip>}
            {cost && <StatusChip tone={cost.below ? 'danger' : 'sand'}>{cost.below ? t('تكلفة الصيانة الآن أقل', 'Repair cost now lower') : t('تكلفة الصيانة الآن أعلى', 'Repair cost now higher')}</StatusChip>}</span>}
        </span>;
      } },
    { key: 'total', label: t('الإجمالي', 'Total'), kind: 'money', phone: 'number', value: (row) => amountNumber(row.b.amount?.total), render: (row) => <Num>{sar(row.b.amount?.total, lang)}</Num> },
    { key: 'before', label: t('قبل الضريبة', 'Before VAT'), kind: 'money', phone: false, value: (row) => amountNumber(row.b.amount?.before_vat), render: (row) => <Num>{sar(row.b.amount?.before_vat, lang)}</Num> },
    { key: 'number', label: t('رقم فاتورة المورد', 'Supplier bill number'), kind: 'text', phone: 'fact', value: (row) => `${row.b.bill_number}${row.b.order_number ? ` · ${row.b.order_number}` : ''}` },
    { key: 'date', label: t('تاريخ الفاتورة', 'Bill date'), kind: 'date', phone: 'fact', value: (row) => row.b.bill_date, render: (row) => <span>{dayLine(row.b.bill_date, lang)}</span> },
    { key: 'status', label: t('الحالة', 'Status'), kind: 'status', phone: 'chip', value: (row) => ({ label: word(BILL_STATUS, row.b.status, isAr), tone: BILL_TONE[row.b.status] }),
      render: (row) => <span className="fin-std__nowrap"><StatusChip tone={BILL_TONE[row.b.status]}>{word(BILL_STATUS, row.b.status, isAr)}</StatusChip></span> },
  ];
  const screen: ScreenStatus = bills.data ? 'ready' : isNoAccess(bills.error) ? 'no-access' : bills.error ? 'failed' : 'loading';
  const canRegister = Boolean(bills.data?.can.register);
  const register = () => go({ register: '1', repair: null, order: null, bill: null });
  // C5 / F-3: the server sends at most 200 bills; at the cap the count says «200+» and how to find older ones.
  const LIST_CAP = 200;
  const capped = (bills.data?.bills.length ?? 0) >= LIST_CAP;
  const addButton = canRegister ? <Button icon={<FilePlus2 />} fullWidth={narrow} onClick={register}>{t('تسجيل فاتورة', 'Register a bill')}</Button> : undefined;

  return <section className="fin-std" dir={standardDirection(lang)} aria-label={t('الفواتير', 'Bills')}>
    <PageTop title={capped ? <>{t('فواتير الموردين', 'Supplier bills')} <Num>{`${LIST_CAP}+`}</Num></> : t('فواتير الموردين', 'Supplier bills')}
      count={bills.data && !capped ? bills.data.bills.length : undefined} phone={narrow} action={addButton}
      help={{ topic: t('فواتير الموردين', 'Supplier bills'), content: <p>{t('تُطابَق كل فاتورة مع أمرها واستلامها أو مع تكلفة الصيانة المعتمدة، ولا تُعتمد حتى تُعالَج إيقافاتها.', 'Each bill is matched to its order and delivery, or to the approved repair cost, and is approved only once its holds are resolved.')}</p> }} />
    <div className="fin-std__row">
      <Button tone="quiet" icon={<RefreshCw />} busy={bills.loading && Boolean(bills.data)} onClick={() => { void bills.reload(); setRefresh((x) => x + 1); }}>{t('تحديث', 'Refresh')}</Button>
    </div>
    <Inbox refresh={refresh} canRegister={canRegister} listEmpty={Boolean(bills.data) && bills.data!.bills.length === 0} listFailed={Boolean(bills.error) && !bills.data}
      onRegisterRepair={(rid) => go({ register: '1', repair: rid, order: null, bill: null })} onRegisterOrder={(order) => go({ register: '1', order, repair: null, bill: null })} onOpenBill={openBill} />
    <div className="fin-std__pick">
      <span className="fin-std__pick-label">{t('عرض الفواتير', 'Show bills')}</span>
      <ChoiceButtons label={t('عرض الفواتير', 'Show bills')} options={FILTERS.map((f) => ({ value: f.key, label: isAr ? f.ar : f.en }))} value={view} onChange={list.setView} />
    </div>
    <ScreenState status={screen} loading={{ variant: 'list', label: t('جارٍ تحميل الفواتير', 'Loading bills') }}
      noAccess={{ message: t('ليست لديك صلاحية لرؤية فواتير الموردين.', 'You do not have permission to see supplier bills.') }}
      failed={{ message: `${bills.error} ${t('لم يتغير شيء.', 'Nothing changed.')}`, attempt: failures, onRetry: async () => { await bills.reload(); } }}>
      <div className="fin-std__stack">
        <ListControls views={[]} activeView={view} onViewChange={list.setView}
          search={list.search} onSearchChange={list.setSearch}
          searchLabel={t('بحث في الفواتير', 'Search bills')} searchPlaceholder={t('بحث: مرجع، رقم، مورد، أمر', 'Search: reference, number, supplier, order')}
          quickFilters={[{ key: 'held', label: t('عليها إيقاف', 'On hold') }, { key: 'manual', label: t('يدوية', 'Manual') }]}
          activeFilters={list.filters} onActiveFiltersChange={list.setFilters}
          resultCount={rows.length} onClearFilters={list.clear} />
        {capped && <NoteLine>{t(`يظهر أحدث ${LIST_CAP} فاتورة؛ ابحث بالمرجع أو المورد لتجد الأقدم.`, `Showing the latest ${LIST_CAP} bills; search by reference or supplier to find older ones.`)}</NoteLine>}
        <DataList rows={rows} columns={columns} onOpen={(row) => openBill(row.id)} lateReason={lateReason}
          quietRow={(row) => row.b.status === 'cancelled'}
          filtered={list.filtered} resetKey={list.resetKey} limit={list.limit} onLimitChange={list.setLimit} sort={list.sort} onSortChange={list.setSort}
          empty={{ text: t('لا فواتير هنا. تظهر هنا فواتير الموردين عند تسجيلها.', 'No bills here. Supplier bills appear here once registered.') }} />
      </div>
    </ScreenState>
    {narrow && addButton && <>
      <div aria-hidden="true" className="fin-std__bottom-space" />
      <div className="standard-frame__bottom"><div className="standard-frame__phone-action">{addButton}</div></div>
    </>}
  </section>;
}

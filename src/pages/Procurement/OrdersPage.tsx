/**
 * Procurement → «الأوامر والاستلام»: orders with what blocks their issue (Awaiting Finance,
 * Awaiting Legal, Awaiting file), the issued file saved before the order shows Issued, priced
 * changes, and deliveries with delivered, accepted, held and rejected quantities. The receiving
 * inspector sees the Deliveries tab only, with quantities and no prices.
 */
import { useContext, useMemo, useState } from 'react';
import { FileUp, Plus } from 'lucide-react';
import { companyLogoUrl, companyProfileNow } from '@/lib/companyProfile/client';
import { useHas } from '@/lib/access/useAccess';
import { procSar as sar } from '@/lib/procurement/labels';
import { EVIDENCE_HINT_WORDS, RECEIVER_OFF_WORDS } from '@/lib/handoffs/api';
import { ProcApiContext, procRequestKey, type DeliveryOrder, type GateHandoff, type ProcOrder, type Receipt } from '@/lib/procurement/api';
import { orderPdfFile } from '@/lib/procurement/orderDocument';
import { BLOCKERS, EXEMPTION_WHY, FUNDING_STATE, LEGAL_STATE, ORDER_STATUS, OUTCOME, PROC_ERRORS, RECEIPT_STATUS, RECEIVING, TERMS_MODE, VARIATION_STATUS, personName, supplierName, word } from '@/lib/procurement/labels';
import { AmountBlock, asciiNumber, ConfirmButton, Day, Empty, Files, Heading, HistoryButton, Loading, Note, OffBanner, Pill, QtyUnit, ReasonForm, Refusal, riyadhToday, Section, useAct, useIsAr, useProcLoad, useT, When } from './parts';

export default function OrdersPage() {
  const t = useT();
  const viewsOrders = useHas('procurement', 'procurement.orders.view');
  const receives = useHas('procurement', 'procurement.receiving.inspect');
  // The orders list follows procurement.orders.view alone (R17-B-7).
  const seesOrders = viewsOrders;
  const [tab, setTab] = useState<'orders' | 'deliveries'>(seesOrders ? 'orders' : 'deliveries');
  const shown = seesOrders ? tab : 'deliveries';
  return <section className="space-y-4" aria-label={t('الأوامر والاستلام', 'Orders & deliveries')}>
    {seesOrders && <div className="flex flex-wrap gap-2" role="tablist">
      <button type="button" role="tab" aria-selected={shown === 'orders'} className={shown === 'orders' ? 'app-primary' : 'app-secondary'} onClick={() => setTab('orders')}>{t('أوامر الشراء', 'Purchase orders')}</button>
      <button type="button" role="tab" aria-selected={shown === 'deliveries'} className={shown === 'deliveries' ? 'app-primary' : 'app-secondary'} onClick={() => setTab('deliveries')}>{t('الاستلام', 'Deliveries')}</button>
    </div>}
    {shown === 'orders' ? <OrdersList /> : <Deliveries canReceive={receives} />}
  </section>;
}

function OrdersList() {
  const t = useT();
  const isAr = useIsAr();
  const [closed, setClosed] = useState(false);
  const { data, error, loading, reload } = useProcLoad((api) => api.orders({ closed }), [closed]);
  const [open, setOpen] = useState<string | null>(null);
  return <>
    <Heading title={t('أوامر الشراء', 'Purchase orders')} text={t('يصدر الأمر بعد الترسية والتمويل والمراجعة القانونية وحفظ ملفه.', 'An order goes out after its award, funding, legal review and its saved file.')} onReload={() => void reload()} loading={loading}>
      <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={closed} onChange={(e) => setClosed(e.target.checked)} />{t('عرض الملغى', 'Show cancelled')}</label>
    </Heading>
    <OffBanner on={data?.can.on} />
    <Refusal text={error} />
    {!data && !error && <Loading />}
    {data && data.orders.length === 0 && <Empty text={t('لا توجد أوامر. تُعدّ من حزمة لها ترسية معتمدة.', 'No orders. They are drafted from a package with an approved award.')} />}
    <ul className="grid grid-cols-1 gap-2">{(data?.orders ?? []).map((o) => <li key={o.id} className="min-w-0 rounded-xl border border-[#e3ccb866] bg-white p-3 text-sm">
      <button type="button" className="flex w-full flex-wrap items-center gap-2 text-start" aria-expanded={open === o.id} onClick={() => setOpen(open === o.id ? null : o.id)}>
        <strong className="text-[#6B4226]">{o.number}</strong><span className="text-xs">v{o.version}</span>
        <Pill tone={o.status === 'issued' ? 'good' : o.status === 'draft' ? 'warn' : 'quiet'} text={word(ORDER_STATUS, o.status, isAr)} />
        {o.reissue_needed && <Pill tone="warn" text={t('تغيير ينتظر الإصدار', 'Change waiting to be issued')} />}
        {o.receiving && <Pill tone={o.receiving === 'received' ? 'good' : 'info'} text={word(RECEIVING, o.receiving, isAr)} />}
        <span className="min-w-0 break-words text-xs">{supplierName(o.supplier, isAr)} · {sar(o.amount.total, isAr)} {t('شامل الضريبة', 'with VAT')}</span>
        {o.gates.blockers.map((b) => <Pill key={b} tone={b === 'awaiting_file' ? 'info' : 'warn'} text={word(BLOCKERS, b, isAr)} />)}
      </button>
      {open === o.id && <OrderPanel id={o.id} onChanged={() => void reload()} />}
    </li>)}</ul>
  </>;
}

/** Outside evidence for a handoff while the receiving workspace is off (the groundwork's rule). */
function EvidenceForm({ h, onDone }: { h: GateHandoff; onDone: () => Promise<void> }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(ProcApiContext);
  const full = useProcLoad((a) => a.handoff(h.id), [h.id]);
  const [f, setF] = useState({ date: riyadhToday(), note: '' });
  const [file, setFile] = useState<File | null>(null);
  const { busy, error, act } = useAct();
  if (h.receiver_on || !['open', 'accepted'].includes(h.status)) return null;
  const canRecord = full.data?.can.record_evidence;
  return <div className="space-y-1 rounded-lg bg-amber-50 p-2 text-xs">
    <p>{RECEIVER_OFF_WORDS[isAr ? 0 : 1]}</p>
    {full.data && !canRecord && <p>{t('لا يمكنك تسجيل الإثبات: يسجله زميل لديه صلاحية إصدار الأوامر غير من أرسل الطلب. إن كنت الوحيد بها فاطلب منحها لزميل.', 'You cannot record it: a colleague with order-issue permission who did not send it records the evidence. If you are the only one, ask for it to be given to a colleague.')}</p>}
    {canRecord && <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void act(async () => {
      const fileId = file ? await api.upload(file) : null;
      await api.recordEvidence(h.id, f.date, f.note, fileId);
    }, onDone); }}>
      <label className="grid gap-1">{t('التاريخ', 'Date')}<input type="date" className="form-input text-xs" max={riyadhToday()} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} required /></label>
      <label className="grid min-w-[200px] flex-1 gap-1">{t('ما الذي اطلعت عليه', 'What you saw')}<input className="form-input text-xs" value={f.note} minLength={3} maxLength={2000} onChange={(e) => setF({ ...f, note: e.target.value })} required /></label>
      <label className="grid gap-1">{t('ملف (اختياري)', 'File (optional)')}<input type="file" className="text-xs" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
      <button type="submit" className="app-secondary" disabled={busy}>{t('تسجيل الإثبات', 'Record the evidence')}</button>
    </form>}
    <p className="text-charcoal/70">{EVIDENCE_HINT_WORDS[isAr ? 0 : 1]}</p>
    <p className="text-charcoal/70">{t('من يسجل الإثبات لا يصدر الأمر.', 'Whoever records the evidence does not issue the order.')}</p>
    <Refusal text={error || full.error} />
  </div>;
}

function Gate({ label, state, words, h, extra }: { label: string; state: string; words: Record<string, [string, string]>; h?: GateHandoff | null; extra?: string }) {
  const isAr = useIsAr();
  const t = useT();
  const ok = ['approved', 'reserved', 'manual', 'exempt', 'cleared', 'ok', 'awaiting_file'].includes(state);
  return <div className="rounded-lg border border-slate-100 p-2 text-xs">
    <p className="font-semibold">{label}</p>
    <Pill tone={ok ? 'good' : 'warn'} text={word(words, state, isAr)} />
    {extra && <p className="mt-1 text-charcoal/70">{extra}</p>}
    {h?.answered_mode === 'manual' && <p className="mt-1">{t('سجّله', 'Recorded by')} {personName(h.evidence_by, isAr)} · <Day value={h.evidence_date} /></p>}
    {h?.outcome && h.answered_mode !== 'manual' && <p className="mt-1">{word(OUTCOME, h.outcome, isAr)}{typeof h.answer?.reason === 'string' ? ` · ${h.answer.reason}` : ''}{typeof h.answer?.notes === 'string' ? ` · ${h.answer.notes}` : ''}{typeof h.answer?.conditions === 'string' ? ` · ${h.answer.conditions}` : ''}</p>}
  </div>;
}

function IssueForm({ o, onDone }: { o: ProcOrder; onDone: () => Promise<void> }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(ProcApiContext);
  const key = useMemo(() => procRequestKey(), []);
  const [file, setFile] = useState<File | null>(null);
  const { busy, error, act } = useAct();
  const issue = (make: () => Promise<File>) => act(async () => {
    const fileId = await api.upload(await make());
    await api.orderAction('issue', { order_id: o.id, version: o.version, file_id: fileId, request_key: key });
  }, onDone);
  const question = t(`إصدار ${o.number} (النسخة ${o.version}) إلى ${supplierName(o.supplier, true)} بإجمالي ${sar(o.amount.total, true)} شامل الضريبة؟ لا يمكن التراجع عن الإصدار.`,
    `Issue ${o.number} (version ${o.version}) to ${supplierName(o.supplier, false)} for ${sar(o.amount.total, false)} with VAT? Issuing cannot be undone.`);
  return <div className="space-y-2 rounded-lg bg-emerald-50 p-2 text-xs">
    <p>{t('اكتملت البوابات. يُحفظ ملف الأمر أولاً ثم يظهر الأمر صادراً.', 'Every gate is met. The order file is saved first; only then does the order show Issued.')}</p>
    <div className="flex flex-wrap items-center gap-2">
      <ConfirmButton label={t('إنشاء ملف الأمر وإصداره', 'Make the order PDF and issue')} busy={busy} question={question}
        onConfirm={() => void issue(async () => { const company = await companyProfileNow(); return orderPdfFile(o, company, companyLogoUrl(company)); })} />
      <span>{t('أو', 'or')}</span>
      <label className="app-secondary cursor-pointer"><FileUp size={13} />{file ? file.name : t('اختيار ملف موقّع', 'Choose a signed file')}<input type="file" className="hidden" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
      {file && <ConfirmButton label={t('إصدار بهذا الملف', 'Issue with this file')} busy={busy} question={question} onConfirm={() => void issue(async () => file)} />}
    </div>
    <p className="text-charcoal/70">{isAr ? 'ملف الأمر يحمل هوية الشركة من ملفها التعريفي.' : 'The order file carries the company\'s identity from its company profile.'}</p>
    <Refusal text={error} />
  </div>;
}

function TermsForm({ o, onDone }: { o: ProcOrder; onDone: () => Promise<void> }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(ProcApiContext);
  const [f, setF] = useState({ terms_mode: o.terms_mode, deliver_by: o.deliver_by ?? '', delivery_note: o.delivery_note ?? '' });
  const [file, setFile] = useState<File | null>(null);
  const { busy, error, act } = useAct();
  return <form className="grid gap-2 rounded-lg bg-cream/40 p-2 text-xs sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void act(async () => {
    const fileId = file ? await api.upload(file) : undefined;
    await api.orderAction('update', { order_id: o.id, version: o.version, ...f, ...(fileId ? { terms_file_id: fileId } : {}) });
  }, onDone); }}>
    <label className="grid gap-1">{t('الشروط', 'Terms')}<select className="form-input text-xs" value={f.terms_mode} onChange={(e) => setF({ ...f, terms_mode: e.target.value as 'standard' | 'custom' })}>
      <option value="standard" disabled={!o.current_standard_terms}>{word(TERMS_MODE, 'standard', isAr)}{o.current_standard_terms ? ` v${o.current_standard_terms.version}` : ''}</option>
      <option value="custom">{word(TERMS_MODE, 'custom', isAr)}</option></select></label>
    {f.terms_mode === 'custom' && <label className="grid gap-1">{t('ملف الشروط', 'Terms file')}<input type="file" className="text-xs" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>}
    <label className="grid gap-1">{t('التسليم قبل', 'Deliver by')}<input type="date" className="form-input text-xs" value={f.deliver_by} onChange={(e) => setF({ ...f, deliver_by: e.target.value })} /></label>
    <label className="grid gap-1">{t('ملاحظة التسليم', 'Delivery note')}<input className="form-input text-xs" maxLength={1000} value={f.delivery_note} onChange={(e) => setF({ ...f, delivery_note: e.target.value })} /></label>
    <p className="text-charcoal/70 sm:col-span-2">{t('تغيير الشروط ينشئ نسخة جديدة من الأمر وتُسحب طلبات التمويل والمراجعة السابقة.', 'Changing the terms makes a new order version; earlier funding and review requests are withdrawn.')}</p>
    <div className="sm:col-span-2"><button type="submit" className="app-secondary" disabled={busy}>{t('حفظ', 'Save')}</button><Refusal text={error} /></div>
  </form>;
}

function VariationForm({ o, onDone, onClose }: { o: ProcOrder; onDone: () => Promise<void>; onClose: () => void }) {
  const t = useT();
  const api = useContext(ProcApiContext);
  const key = useMemo(() => procRequestKey(), []);
  const [edits, setEdits] = useState<Record<string, { qty: string; unit_price: string }>>({});
  const [added, setAdded] = useState<Array<{ description: string; qty: string; unit: string; unit_price: string }>>([]);
  const [reason, setReason] = useState('');
  const { busy, error, act } = useAct();
  return <form className="space-y-2 rounded-lg bg-cream/40 p-2 text-xs" onSubmit={(e) => { e.preventDefault(); void act(() => api.orderAction('variation_propose', {
    order_id: o.id, version: o.version, reason, request_key: key,
    changes: [...Object.entries(edits).map(([id, v]) => ({ order_line_id: id, ...(v.qty ? { qty: asciiNumber(v.qty) } : {}), ...(v.unit_price ? { unit_price: asciiNumber(v.unit_price) } : {}) })),
      ...added.map((n) => ({ new: { ...n, qty: asciiNumber(n.qty), unit_price: asciiNumber(n.unit_price) } }))],
  }), onDone); }}>
    <p className="font-semibold">{t('اقتراح تغيير مسعّر (يعتمده شخص آخر، ثم يُرسل للتمويل والمراجعة ويصدر من جديد)', 'Propose a priced change (someone else approves it; it then goes to funding, review and issue again)')}</p>
    <div className="overflow-x-auto"><table className="w-full min-w-[420px]"><thead><tr className="text-charcoal/60"><th className="p-1 text-start">{t('البند', 'Line')}</th><th className="p-1 text-start">{t('الكمية الجديدة', 'New qty')}</th><th className="p-1 text-start">{t('سعر الوحدة الجديد قبل الضريبة', 'New unit price before VAT')}</th></tr></thead>
      <tbody>{(o.lines ?? []).map((l) => <tr key={l.id} className="border-t border-slate-100"><td className="p-1 break-words">{l.description} <span dir="ltr">({l.qty} × {l.unit_price})</span></td>
        <td className="p-1"><input className="form-input w-24 text-xs" inputMode="decimal" dir="ltr" value={edits[l.id]?.qty ?? ''} onChange={(e) => setEdits({ ...edits, [l.id]: { qty: e.target.value, unit_price: edits[l.id]?.unit_price ?? '' } })} /></td>
        <td className="p-1"><input className="form-input w-24 text-xs" inputMode="decimal" dir="ltr" value={edits[l.id]?.unit_price ?? ''} onChange={(e) => setEdits({ ...edits, [l.id]: { qty: edits[l.id]?.qty ?? '', unit_price: e.target.value } })} /></td></tr>)}</tbody></table></div>
    {added.map((n, i) => <div key={i} className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      <input className="form-input text-xs" placeholder={t('الوصف', 'Description')} value={n.description} onChange={(e) => setAdded(added.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))} required />
      <input className="form-input text-xs" placeholder={t('الكمية', 'Qty')} inputMode="decimal" dir="ltr" value={n.qty} onChange={(e) => setAdded(added.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))} required />
      <input className="form-input text-xs" placeholder={t('الوحدة', 'Unit')} value={n.unit} onChange={(e) => setAdded(added.map((x, j) => (j === i ? { ...x, unit: e.target.value } : x)))} required />
      <input className="form-input text-xs" placeholder={t('سعر الوحدة قبل الضريبة', 'Unit price before VAT')} inputMode="decimal" dir="ltr" value={n.unit_price} onChange={(e) => setAdded(added.map((x, j) => (j === i ? { ...x, unit_price: e.target.value } : x)))} required />
    </div>)}
    <button type="button" className="app-secondary" onClick={() => setAdded([...added, { description: '', qty: '', unit: '', unit_price: '' }])}><Plus size={13} />{t('بند جديد', 'New line')}</button>
    <label className="grid gap-1">{t('سبب التغيير', 'Why the order changes')}<input className="form-input text-xs" value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} required /></label>
    <div className="flex flex-wrap gap-2"><button type="submit" className="app-secondary" disabled={busy}>{t('إرسال للاعتماد', 'Send for approval')}</button><button type="button" className="app-secondary" onClick={onClose}>{t('إغلاق', 'Close')}</button></div>
    <Refusal text={error} />
  </form>;
}

function OrderPanel({ id, onChanged }: { id: string; onChanged: () => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(ProcApiContext);
  const { data: o, error, reload } = useProcLoad((a) => a.order(id), [id]);
  const [mode, setMode] = useState<'terms' | 'revise' | 'cancel' | 'variation' | { reject: string } | null>(null);
  const { busy, error: actError, act } = useAct();
  const done = async () => { setMode(null); await reload(); onChanged(); };
  if (error) return <Refusal text={error} />;
  if (!o) return <Loading />;
  const can = o.can!;
  const g = o.gates;
  const pending = o.status === 'draft' || o.reissue_needed;
  return <div className="mt-3 space-y-3 border-t border-[#e3ccb866] pt-3 text-sm">
    <p className="text-xs text-charcoal/70">{supplierName(o.supplier, isAr)} · {o.project?.name ?? '—'} · {t('رمز التكلفة', 'Cost code')} <span dir="ltr">{o.cost_code ?? '—'}</span> · {t('الشروط', 'Terms')}: {word(TERMS_MODE, o.terms_mode, isAr)}{o.standard_terms ? ` v${o.standard_terms.version}` : ''}</p>
    <AmountBlock amount={o.amount} />
    {o.status === 'cancelled' && g.funding_handoff && <Section title={t('إبلاغ المالية بالإلغاء', 'Finance told of the cancellation')}>
      <p className="text-xs">{g.funding_handoff.outcome ? word(OUTCOME, g.funding_handoff.outcome, isAr)
        : ['open', 'accepted'].includes(g.funding_handoff.status) ? t('بانتظار المالية لتحرير ما حجزته لهذا الأمر.', 'Waiting for Finance to release what it holds for this order.')
        : word(OUTCOME, g.funding_handoff.status, isAr)}</p>
      <EvidenceForm h={g.funding_handoff} onDone={done} />
    </Section>}
    {pending && <Section title={t('ما يلزم قبل الإصدار', 'What issue needs')}>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <Gate label={t('الترسية', 'Award')} state={g.award} words={{ approved: ['معتمدة للنسخ الحالية', 'Approved for the current versions'], not_current: ['لا تطابق النطاق أو العرض الحالي', 'Not for the current scope and quote'] }} />
        <Gate label={t('التمويل', 'Funding')} state={g.funding} words={FUNDING_STATE} h={g.funding_handoff} />
        <Gate label={t('الشؤون القانونية', 'Legal')} state={g.legal} words={LEGAL_STATE} h={g.legal_handoff} extra={word(EXEMPTION_WHY, g.exemption.why, isAr)} />
        <Gate label={t('ملف الأمر', 'Order file')} state={g.ready ? 'awaiting_file' : 'not_sent'} words={{ awaiting_file: ['جاهز للإصدار', 'Ready to issue'], not_sent: ['بعد البوابات', 'After the gates'] }} />
      </div>
      <div className="flex flex-wrap gap-2">{g.blockers.map((b) => <Pill key={b} tone={b === 'awaiting_file' ? 'info' : 'warn'} text={word(BLOCKERS, b, isAr)} />)}</div>
      {g.funding_handoff && <EvidenceForm h={g.funding_handoff} onDone={done} />}
      {g.legal_handoff && g.legal !== 'exempt' && <EvidenceForm h={g.legal_handoff} onDone={done} />}
      {can.issue && <IssueForm o={o} onDone={done} />}
    </Section>}
    {o.status === 'issued' && <p className="text-xs">{t('صدر', 'Issued')} v{o.issued_version} · {personName(o.issued_by, isAr)} · <When value={o.issued_at} /> · {t('التمويل', 'funding')}: {word(FUNDING_STATE, o.funding_mode, isAr)} · {t('القانونية', 'legal')}: {word(LEGAL_STATE, o.legal_mode, isAr)}
      {o.issued_handoff && <> · {t('المالية', 'Finance')}: {o.issued_handoff.outcome ? word(OUTCOME, o.issued_handoff.outcome, isAr) : t('لم ترد بعد', 'not answered yet')}</>}</p>}
    <div className="overflow-x-auto"><table className="w-full min-w-[620px] text-xs">
      <thead><tr className="text-charcoal/60"><th className="p-1 text-start">#</th><th className="p-1 text-start">{t('الوصف', 'Description')}</th><th className="p-1 text-start">{t('الكمية', 'Qty')}</th>
        <th className="p-1 text-start">{t('سعر الوحدة قبل الضريبة', 'Unit price before VAT')}</th><th className="p-1 text-start">{t('المبلغ قبل الضريبة', 'Amount before VAT')}</th>
        <th className="p-1 text-start">{t('المُسلَّم', 'Delivered')}</th><th className="p-1 text-start">{t('المقبول', 'Accepted')}</th><th className="p-1 text-start">{t('المحجوز', 'Held')}</th><th className="p-1 text-start">{t('المرفوض', 'Rejected')}</th></tr></thead>
      <tbody>{(o.lines ?? []).map((l) => <tr key={l.id} className="border-t border-slate-100">
        <td className="p-1">{l.line_no}</td><td className="p-1 break-words">{l.description}</td><td className="p-1"><QtyUnit qty={l.qty} unit={l.unit} />{l.issued_qty !== l.qty && o.status === 'issued' ? <> ({t('الصادر', 'issued')} <bdi dir="ltr">{l.issued_qty}</bdi>)</> : null}</td>
        <td className="p-1" dir="ltr">{l.unit_price}</td><td className="p-1">{sar(l.amount, isAr)}</td><td className="p-1" dir="ltr">{l.delivered}</td><td className="p-1" dir="ltr">{l.accepted}</td>
        <td className="p-1" dir="ltr">{Number(l.held) > 0 ? <strong className="text-amber-700">{l.held}</strong> : l.held}</td><td className="p-1" dir="ltr">{l.rejected}</td></tr>)}</tbody>
    </table></div>
    <div className="flex flex-wrap gap-2">
      {can.edit && <button type="button" className="app-secondary" onClick={() => setMode(mode === 'terms' ? null : 'terms')}>{t('الشروط والتسليم', 'Terms and delivery')}</button>}
      {can.send && <button type="button" className="app-secondary" disabled={busy} onClick={() => void act(() => api.orderAction('send', { order_id: o.id, version: o.version }), done)}>{t('إرسال للتمويل والمراجعة القانونية', 'Send for funding and legal review')}</button>}
      {can.revise && <button type="button" className="app-secondary" onClick={() => setMode('revise')}>{t('طلب جديد بنسخة جديدة', 'Ask again with a new version')}</button>}
      {can.propose_variation && <button type="button" className="app-secondary" onClick={() => setMode('variation')}>{t('اقتراح تغيير مسعّر', 'Propose a priced change')}</button>}
      {can.cancel && <button type="button" className="app-secondary" onClick={() => setMode('cancel')}>{t('إلغاء المسودة', 'Cancel the draft')}</button>}
      {can.history && <HistoryButton entity="order" id={o.id} />}
    </div>
    {o.sent_reached === false && (can.edit || can.send) && <p className="text-xs text-charcoal/70">{word(PROC_ERRORS, 'sent_out_of_reach', isAr)}</p>}
    {mode === 'terms' && <TermsForm o={o} onDone={done} />}
    {mode === 'variation' && <VariationForm o={o} onDone={done} onClose={() => setMode(null)} />}
    {mode === 'revise' && <ReasonForm label={t('لماذا يُطلب من جديد', 'Why is it asked again?')} action={t('نسخة جديدة', 'New version')} onClose={() => setMode(null)}
      onSubmit={async (reason) => { await api.orderAction('revise', { order_id: o.id, version: o.version, reason }); await done(); }} />}
    {mode === 'cancel' && <Note>{t('إن حجزت المالية مبلغاً لهذا الأمر تُبلَّغ بالإلغاء لتحرّره.', 'If Finance reserved money for this order, it is told of the cancellation so it releases it.')}</Note>}
    {mode === 'cancel' && <ReasonForm label={t('سبب الإلغاء', 'Why is it cancelled?')} action={t('إلغاء المسودة', 'Cancel the draft')} onClose={() => setMode(null)}
      onSubmit={async (reason) => { await api.orderAction('cancel', { order_id: o.id, version: o.version, reason }); await done(); }} />}
    {(o.variations ?? []).length > 0 && <Section title={t('التغييرات المسعّرة', 'Priced changes')}>
      <ul className="space-y-2 text-xs">{(o.variations ?? []).map((v) => <li key={v.id} className="rounded bg-slate-50 p-2">
        <Pill tone={v.status === 'approved' ? 'good' : v.status === 'proposed' ? 'warn' : 'quiet'} text={word(VARIATION_STATUS, v.status, isAr)} /> {t('الفرق قبل الضريبة', 'Difference before VAT')} {sar(v.delta_before_vat, isAr)} · {v.reason} · {personName(v.proposed_by, isAr)}
        {v.applied_version && <> · {t('النسخة', 'version')} {v.applied_version}</>}
        {v.status === 'proposed' && can.decide_variation && <div className="mt-1 flex flex-wrap gap-2">
          <ConfirmButton label={t('اعتماد', 'Approve')} busy={busy}
            question={t(`اعتماد التغيير بفرق ${sar(v.delta_before_vat, true)} قبل الضريبة؟ يُرسل الأمر للتمويل والمراجعة من جديد.`, `Approve the change, a difference of ${sar(v.delta_before_vat, false)} before VAT? The order goes to funding and review again.`)}
            onConfirm={() => void act(() => api.orderAction('variation_decide', { variation_id: v.id, decision: 'approve' }), done)} />
          <button type="button" className="app-secondary" onClick={() => setMode({ reject: v.id })}>{t('رفض', 'Reject')}</button>
        </div>}
        {typeof mode === 'object' && mode?.reject === v.id && <ReasonForm label={t('سبب الرفض', 'Why is it rejected?')} action={t('رفض', 'Reject')} onClose={() => setMode(null)}
          onSubmit={async (note) => { await api.orderAction('variation_decide', { variation_id: v.id, decision: 'reject', note }); await done(); }} />}
      </li>)}</ul>
    </Section>}
    {(o.receipts ?? []).length > 0 && <Section title={t('الاستلامات', 'Receipts')}>
      <ul className="space-y-1 text-xs">{(o.receipts ?? []).map((r) => <li key={r.id}>{r.number} v{r.version} · <Pill text={word(RECEIPT_STATUS, r.status, isAr)} /> · <Day value={r.delivered_on} />
        {r.finance && <> · {t('المالية', 'Finance')}: {r.finance.outcome ? word(OUTCOME, r.finance.outcome, isAr) : t('لم ترد بعد', 'not answered yet')}</>}</li>)}</ul>
    </Section>}
    <Section title={t('النسخ', 'Versions')}>
      <ul className="space-y-1 text-xs">{(o.versions ?? []).map((v) => <li key={v.version}>v{v.version} · {v.reason ?? '—'} · <AmountBlock amount={v.amount} compact /> · {personName(v.by, isAr)}</li>)}</ul>
    </Section>
    <Section title={t('الملفات', 'Files')}><Files files={o.files} /></Section>
    <Refusal text={actError} />
  </div>;
}

// ---------------------------------------------------------------- deliveries
function Deliveries({ canReceive }: { canReceive: boolean }) {
  const t = useT();
  const isAr = useIsAr();
  const [complete, setComplete] = useState(false);
  const { data, error, loading, reload } = useProcLoad((api) => api.deliveries({ complete }), [complete]);
  const [receiving, setReceiving] = useState<string | null>(null);
  const [openReceipt, setOpenReceipt] = useState<string | null>(null);
  return <>
    <Heading title={t('الاستلام', 'Deliveries')} text={t('الكميات فقط: المقبول لا يتجاوز المطلوب، والزيادة تُحجز.', 'Quantities only: accepted never passes what was ordered; any excess is held.')} onReload={() => void reload()} loading={loading}>
      <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={complete} onChange={(e) => setComplete(e.target.checked)} />{t('عرض المكتمل', 'Show complete')}</label>
    </Heading>
    <OffBanner on={data?.can.on} />
    <Refusal text={error} />
    {!data && !error && <Loading />}
    {data && data.orders.length === 0 && <Empty text={t('لا توجد أوامر بانتظار الاستلام.', 'No orders waiting for delivery.')} />}
    <ul className="grid grid-cols-1 gap-2">{(data?.orders ?? []).map((o) => <li key={o.id} className="min-w-0 rounded-xl border border-[#e3ccb866] bg-white p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2"><strong className="text-[#6B4226]">{o.number}</strong><span className="text-xs">{supplierName(o.supplier, isAr)} · {o.project?.name ?? '—'}</span>
        {o.deliver_by && <span className="text-xs">{t('التسليم قبل', 'Deliver by')} <Day value={o.deliver_by} /></span>}
        {o.complete && <Pill tone="good" text={t('استُلم كاملاً', 'Fully received')} />}</div>
      <div className="mt-2 overflow-x-auto"><table className="w-full min-w-[420px] text-xs">
        <thead><tr className="text-charcoal/60"><th className="p-1 text-start">{t('البند', 'Line')}</th><th className="p-1 text-start">{t('المطلوب', 'Ordered')}</th><th className="p-1 text-start">{t('المقبول', 'Accepted')}</th><th className="p-1 text-start">{t('المحجوز', 'Held')}</th><th className="p-1 text-start">{t('المتبقي', 'Open')}</th></tr></thead>
        <tbody>{o.lines.map((l) => <tr key={l.id} className="border-t border-slate-100"><td className="p-1 break-words">{l.description}</td><td className="p-1"><QtyUnit qty={l.issued_qty} unit={l.unit} /></td><td className="p-1" dir="ltr">{l.accepted}</td><td className="p-1" dir="ltr">{l.held}</td><td className="p-1" dir="ltr">{l.open}</td></tr>)}</tbody>
      </table></div>
      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
        {canReceive && <button type="button" className="app-secondary" onClick={() => setReceiving(receiving === o.id ? null : o.id)}><Plus size={13} />{t('تسجيل تسليم', 'Record a delivery')}</button>}
        {o.receipts.map((r) => <button key={r.id} type="button" className="underline" onClick={() => setOpenReceipt(openReceipt === r.id ? null : r.id)}>{r.number} · {word(RECEIPT_STATUS, r.status, isAr)}</button>)}
      </div>
      {receiving === o.id && <ReceiptForm order={o} onDone={async (id) => { setReceiving(null); setOpenReceipt(id); await reload(); }} onClose={() => setReceiving(null)} />}
      {o.receipts.some((r) => r.id === openReceipt) && <ReceiptPanel id={openReceipt!} order={o} onChanged={() => void reload()} />}
    </li>)}</ul>
  </>;
}

function ReceiptForm({ order, existing, onDone, onClose }: { order: DeliveryOrder; existing?: Receipt; onDone: (id: string) => Promise<void>; onClose: () => void }) {
  const t = useT();
  const api = useContext(ProcApiContext);
  const key = useMemo(() => procRequestKey(), []);
  const [f, setF] = useState({ delivered_on: existing?.delivered_on ?? riyadhToday(), delivery_ref: existing?.delivery_ref ?? '', note: existing?.note ?? '' });
  const start = Object.fromEntries(order.lines.map((l) => {
    const r = existing?.lines.find((x) => x.order_line_id === l.id);
    return [l.id, { delivered: r?.delivered ?? '', held: r?.held ?? '', rejected: r?.rejected ?? '', reason: r?.reason ?? '' }];
  }));
  const [q, setQ] = useState<Record<string, { delivered: string; held: string; rejected: string; reason: string }>>(start);
  const { busy, error, act } = useAct();
  return <form className="mt-2 space-y-2 rounded-lg bg-cream/40 p-2 text-xs" onSubmit={(e) => { e.preventDefault(); void act(async () => {
    const lines = Object.entries(q).filter(([, v]) => v.delivered.trim() !== '').map(([id, v]) => ({ order_line_id: id, delivered: asciiNumber(v.delivered),
      held: asciiNumber(v.held || '0'), rejected: asciiNumber(v.rejected || '0'), reason: v.reason }));
    const r = await api.receiptAction('save', { ...(existing ? { id: existing.id, version: existing.version } : { order_id: order.id, request_key: key }), ...f, lines });
    await onDone(r.id);
  }); }}>
    <p className="font-semibold">{t('تسليم (مسودة لا تحتسب حتى الاعتماد)', 'A delivery (a draft counts for nothing until finalised)')}</p>
    <div className="grid gap-2 sm:grid-cols-3">
      <label className="grid gap-1">{t('تاريخ التسليم', 'Delivered on')}<input type="date" className="form-input text-xs" max={riyadhToday()} value={f.delivered_on} onChange={(e) => setF({ ...f, delivered_on: e.target.value })} required /></label>
      <label className="grid gap-1">{t('رقم مذكرة التسليم', 'Delivery note number')}<input className="form-input text-xs" maxLength={80} value={f.delivery_ref} onChange={(e) => setF({ ...f, delivery_ref: e.target.value })} /></label>
      <label className="grid gap-1">{t('ملاحظة', 'Note')}<input className="form-input text-xs" maxLength={2000} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
    </div>
    <div className="overflow-x-auto"><table className="w-full min-w-[520px]">
      <thead><tr className="text-charcoal/60"><th className="p-1 text-start">{t('البند', 'Line')}</th><th className="p-1 text-start">{t('المُسلَّم', 'Delivered')}</th><th className="p-1 text-start">{t('المحجوز', 'Held')}</th><th className="p-1 text-start">{t('المرفوض', 'Rejected')}</th><th className="p-1 text-start">{t('السبب', 'Reason')}</th></tr></thead>
      <tbody>{order.lines.map((l) => <tr key={l.id} className="border-t border-slate-100">
        <td className="p-1 break-words">{l.description} <span>({t('متبقٍ', 'open')} <QtyUnit qty={l.open} unit={l.unit} />)</span></td>
        {(['delivered', 'held', 'rejected'] as const).map((k) => <td key={k} className="p-1"><input className="form-input w-20 text-xs" inputMode="decimal" dir="ltr" value={q[l.id]?.[k] ?? ''}
          onChange={(e) => setQ({ ...q, [l.id]: { ...q[l.id]!, [k]: e.target.value } })} /></td>)}
        <td className="p-1"><input className="form-input w-32 text-xs" maxLength={500} value={q[l.id]?.reason ?? ''} onChange={(e) => setQ({ ...q, [l.id]: { ...q[l.id]!, reason: e.target.value } })} /></td>
      </tr>)}</tbody></table></div>
    <Note>{t('المقبول = المُسلَّم ناقص المحجوز والمرفوض. ما يتجاوز المطلوب يُحجز تلقائياً عند الاعتماد.', 'Accepted = delivered less held and rejected. Anything past what was ordered is held automatically when finalised.')}</Note>
    <div className="flex flex-wrap gap-2"><button type="submit" className="app-secondary" disabled={busy}>{t('حفظ المسودة', 'Save the draft')}</button><button type="button" className="app-secondary" onClick={onClose}>{t('إغلاق', 'Close')}</button></div>
    <Refusal text={error} />
  </form>;
}

function CorrectForm({ r, onDone, onClose }: { r: Receipt; onDone: () => Promise<void>; onClose: () => void }) {
  const t = useT();
  const api = useContext(ProcApiContext);
  const [q, setQ] = useState(Object.fromEntries(r.lines.map((l) => [l.order_line_id, { accepted: l.accepted, held: l.held, rejected: l.rejected }])));
  const [reason, setReason] = useState('');
  const { busy, error, act } = useAct();
  return <form className="space-y-2 rounded-lg bg-amber-50 p-2 text-xs" onSubmit={(e) => { e.preventDefault(); void act(() => api.receiptAction('correct', { id: r.id, version: r.version, reason,
    lines: Object.entries(q).map(([id, v]) => ({ order_line_id: id, accepted: asciiNumber(v.accepted), held: asciiNumber(v.held), rejected: asciiNumber(v.rejected) })) }), onDone); }}>
    <p className="font-semibold">{t('تصحيح الاستلام (نسخة جديدة تصل للمالية)', 'Correct the receipt (a new version goes to Finance)')}</p>
    <div className="overflow-x-auto"><table className="w-full min-w-[420px]"><thead><tr className="text-charcoal/60"><th className="p-1 text-start">{t('البند', 'Line')}</th><th className="p-1 text-start">{t('المُسلَّم', 'Delivered')}</th><th className="p-1 text-start">{t('المقبول', 'Accepted')}</th><th className="p-1 text-start">{t('المحجوز', 'Held')}</th><th className="p-1 text-start">{t('المرفوض', 'Rejected')}</th></tr></thead>
      <tbody>{r.lines.map((l) => <tr key={l.order_line_id} className="border-t border-slate-100"><td className="p-1 break-words">{l.description}</td><td className="p-1" dir="ltr">{l.delivered}</td>
        {(['accepted', 'held', 'rejected'] as const).map((k) => <td key={k} className="p-1"><input className="form-input w-20 text-xs" inputMode="decimal" dir="ltr" value={q[l.order_line_id]?.[k] ?? ''}
          onChange={(e) => setQ({ ...q, [l.order_line_id]: { ...q[l.order_line_id]!, [k]: e.target.value } })} /></td>)}</tr>)}</tbody></table></div>
    <label className="grid gap-1">{t('سبب التصحيح', 'Why it is corrected')}<input className="form-input text-xs" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} required /></label>
    <div className="flex flex-wrap gap-2"><button type="submit" className="app-secondary" disabled={busy}>{t('حفظ التصحيح', 'Save the correction')}</button><button type="button" className="app-secondary" onClick={onClose}>{t('إغلاق', 'Close')}</button></div>
    <Refusal text={error} />
  </form>;
}

function ReceiptPanel({ id, order, onChanged }: { id: string; order: DeliveryOrder; onChanged: () => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(ProcApiContext);
  const { data: r, error, reload } = useProcLoad((a) => a.receipt(id), [id]);
  const [mode, setMode] = useState<'edit' | 'correct' | null>(null);
  const { busy, error: actError, act } = useAct();
  const done = async () => { setMode(null); await reload(); onChanged(); };
  if (error) return <Refusal text={error} />;
  if (!r) return <Loading />;
  const can = r.can!;
  return <div className="mt-2 space-y-2 rounded-lg border border-slate-100 p-2 text-xs">
    <p><strong>{r.number}</strong> v{r.version} · <Pill text={word(RECEIPT_STATUS, r.status, isAr)} /> · <Day value={r.delivered_on} />{r.delivery_ref ? ` · ${r.delivery_ref}` : ''}
      {r.finance && <> · {t('المالية', 'Finance')}: {r.finance.outcome ? word(OUTCOME, r.finance.outcome, isAr) : r.finance.receiver_on ? t('لم ترد بعد', 'not answered yet') : t('متوقفة', 'off')}</>}</p>
    <div className="overflow-x-auto"><table className="w-full min-w-[420px]"><thead><tr className="text-charcoal/60"><th className="p-1 text-start">{t('البند', 'Line')}</th><th className="p-1 text-start">{t('المُسلَّم', 'Delivered')}</th><th className="p-1 text-start">{t('المقبول', 'Accepted')}</th><th className="p-1 text-start">{t('المحجوز', 'Held')}</th><th className="p-1 text-start">{t('المرفوض', 'Rejected')}</th></tr></thead>
      <tbody>{r.lines.map((l) => <tr key={l.order_line_id} className="border-t border-slate-100"><td className="p-1 break-words">{l.description}{l.reason ? <span className="block text-charcoal/60">{l.reason}</span> : null}</td>
        <td className="p-1" dir="ltr">{l.delivered}</td><td className="p-1" dir="ltr">{l.accepted}</td><td className="p-1" dir="ltr">{l.held}</td><td className="p-1" dir="ltr">{l.rejected}</td></tr>)}</tbody></table></div>
    <Files files={r.files} capture attachLabel={t('صورة أو مذكرة التسليم', 'Photo or delivery note')}
      onAttach={can.edit ? async (file) => { await api.fileAction('attach', { entity: 'receipt', entity_id: r.id, file_id: await api.upload(file), kind: 'delivery' }); await reload(); } : undefined} />
    <div className="flex flex-wrap gap-2">
      {can.edit && <button type="button" className="app-secondary" onClick={() => setMode(mode === 'edit' ? null : 'edit')}>{t('تعديل المسودة', 'Edit the draft')}</button>}
      {can.finalise && <ConfirmButton label={t('اعتماد الاستلام وإرساله للمالية', 'Finalise and send to Finance')} busy={busy}
        question={t(`اعتماد ${r.number} وإرسال الكميات المقبولة للمالية؟ لا تتغير بعدها إلا بتصحيح.`, `Finalise ${r.number} and send the accepted quantities to Finance? After this only a correction changes them.`)}
        onConfirm={() => void act(() => api.receiptAction('finalise', { id: r.id, version: r.version }), done)} />}
      {can.edit && <ConfirmButton label={t('حذف المسودة', 'Discard the draft')} busy={busy}
        question={t(`حذف مسودة ${r.number}؟`, `Discard the draft ${r.number}?`)}
        onConfirm={() => void act(() => api.receiptAction('discard', { id: r.id }), done)} />}
      {can.correct && <button type="button" className="app-secondary" onClick={() => setMode(mode === 'correct' ? null : 'correct')}>{t('تصحيح', 'Correct')}</button>}
      {can.history && <HistoryButton entity="receipt" id={r.id} />}
    </div>
    {mode === 'edit' && <ReceiptForm order={order} existing={r} onDone={async () => done()} onClose={() => setMode(null)} />}
    {mode === 'correct' && <CorrectForm r={r} onDone={done} onClose={() => setMode(null)} />}
    {(r.versions ?? []).length > 1 && <ul className="space-y-1 text-charcoal/70">{(r.versions ?? []).map((v) => <li key={v.version}>v{v.version} · {v.reason ?? '—'} · {personName(v.by, isAr)} · <When value={v.at} /></li>)}</ul>}
    <Refusal text={actError} />
  </div>;
}

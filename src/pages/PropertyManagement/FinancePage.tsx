/**
 * Property management → «المالية»: balances, owners' positions and statements, supplier
 * bills and shared costs, settlements, opening balances, month close and reconciliation
 * (app_pm_finance and friends). Nothing moves money: a settlement records a payment the
 * company made from its own bank.
 */
import { useContext, useState } from 'react';
import { CheckCircle2, Plus, Scale } from 'lucide-react';
import { dayText, sar } from '@/lib/commerce/format';
import { STATUS, storedText, word } from '@/lib/propertyManagement/labels';
import { PmApiContext, type Row } from '@/lib/propertyManagement/api';
import { Heading, Loading, Pill, Refusal, Section, riyadhToday, text, useAct, useIsAr, usePmLoad, useT } from './parts';
import { SmallForm } from './RentPage';

export default function FinancePage() {
  const isAr = useIsAr();
  const t = useT();
  const { data, error, loading, reload } = usePmLoad((api) => api.finance({}), []);
  const api = useContext(PmApiContext);
  const [recon, setRecon] = useState<Row | null>(null);
  const [mode, setMode] = useState<'bill' | 'opening' | 'close' | 'reopen' | 'statement' | null>(null);
  const { busy, error: actError, act } = useAct();
  const can = (data?.can ?? {}) as Record<string, boolean>;
  // Posted bills left on cancelled repairs: those still to correct, and those corrected (their entry reversed).
  const cancelled = usePmLoad((a) => (data ? a.cancelledRepairBills() : Promise.resolve([])), [Boolean(data)]);
  const corrected = new Set((cancelled.data ?? []).filter((b) => b.corrected_at).map((b) => String(b.id)));
  const reloadAll = async () => { await Promise.all([reload(), cancelled.reload()]); };
  return <section className="space-y-4" aria-label={t('مالية الأملاك', 'Property finance')}>
    <Heading eyebrow={t('إدارة الأملاك', 'PROPERTY MANAGEMENT')} title={t('مالية الأملاك', 'Property finance')}
      text={t('كل قيد متوازن ولا يتغير بعد ترحيله؛ التصحيح قيد جديد.', 'Every entry balances and never changes once posted; a correction is a new entry.')} onReload={() => void reload()} loading={loading}>
      <button type="button" className="app-secondary" disabled={busy} onClick={() => void act(async () => setRecon(await api.reconcile()))}><Scale size={14} />{t('مطابقة', 'Reconcile')}</button>
    </Heading>
    <Refusal text={error} />
    {!data && !error && <Loading />}
    {recon && <Section title={t('المطابقة', 'Reconciliation')} actions={<Pill tone={recon.ok ? 'good' : 'bad'} text={recon.ok ? t('متطابقة', 'All clear') : t('بها فروقات', 'Differences found')} />}>
      <ul className="text-xs">{(recon.checks as Row[]).map((c) => <li key={String(c.check)} className="flex flex-wrap items-center gap-2">
        {c.ok ? <CheckCircle2 size={13} className="text-emerald-700" /> : <span className="text-red-700">✕</span>}
        <strong>{String(c.check)}</strong> {t('فُحص', 'checked')} {String(c.processed)} {t('من', 'of')} {String(c.expected)}
        {!c.ok && <span className="text-red-700">{JSON.stringify(c.exceptions).slice(0, 200)}</span>}
      </li>)}</ul>
    </Section>}
    {data && <>
      <Section title={t('الأرصدة', 'Balances')}>
        <div className="overflow-x-auto"><table className="w-full text-xs"><thead><tr><th className="text-start">{t('الحساب', 'Account')}</th><th className="text-start">{t('مدين', 'Debit')}</th><th className="text-start">{t('دائن', 'Credit')}</th></tr></thead>
          <tbody>{((data.balances as Row[]) ?? []).map((b) => <tr key={String(b.account)}><td>{String(b.code)} {text(isAr ? b.name_ar : b.name_en)}</td><td>{sar(b.debit, isAr)}</td><td>{sar(b.credit, isAr)}</td></tr>)}</tbody></table></div>
      </Section>
      <Section title={t('الملاك', 'Owners')} actions={<button type="button" className="app-secondary" onClick={() => setMode('statement')}>{t('كشف حساب', 'Statement')}</button>}>
        <ul className="space-y-1 text-xs">{((data.owners as Row[]) ?? []).map((o) => { const p = o.position as Row; return <li key={String(o.id)} className="flex flex-wrap items-center gap-2">
          <strong>{text(o.name)}</strong> {t('مستحق في الدفاتر', 'Owed in the books')} {sar(p.payable, isAr)} · {t('غير محصّل', 'Uncollected')} {sar(p.uncollected, isAr)} · {t('محتجز', 'Reserve')} {sar(p.reserve, isAr)}
          · {t('يمكن دفعه الآن', 'Can be paid now')} <strong>{sar(p.available, isAr)}</strong>
          {can.settle && Number(p.available) > 0 && <ProposeSettlement owner={String(o.id)} max={String(p.available)} onDone={reload} />}
        </li>; })}</ul>
        <p className="text-[11px] text-charcoal/50">{t('الرصيد الموجب في الدفاتر ليس نقداً: يُطرح ما لم يُحصّل بعد والمبلغ المحتجز.', 'A positive balance in the books is not cash: what is not collected yet and the reserve are taken off.')}</p>
      </Section>
      {mode === 'statement' && <Statement owners={(data.owners as Row[]) ?? []} onClose={() => setMode(null)} onIssued={reload} />}
      {can.manage && <RepairsToBill onBilled={reload} />}
      <CancelledRepairBills bills={cancelled.data ?? []} canManage={Boolean(can.manage)} onDone={reloadAll} />
      <Section title={t('الفواتير والتكاليف المشتركة', 'Bills and shared costs')} actions={can.manage && <button type="button" className="app-secondary" onClick={() => setMode(mode === 'bill' ? null : 'bill')}><Plus size={13} />{t('فاتورة', 'Bill')}</button>}>
        {mode === 'bill' && <BillForm onDone={async () => { setMode(null); await reload(); }} />}
        <ul className="space-y-1 text-xs">{((data.bills as Row[]) ?? []).map((b) => <li key={String(b.id)} className="flex flex-wrap items-center gap-2">
          <strong>{text(b.description)}</strong> {text(b.supplier)} · {sar(b.amount, isAr)} · {t('مدفوع', 'paid')} {sar(b.paid, isAr)} · {dayText(b.bill_date, isAr)} <Pill text={word(STATUS, String(b.status), isAr)} />
          {can.manage && b.status === 'draft' && <button type="button" className="app-secondary" disabled={busy} onClick={() => void act(() => api.financeAction('bill_post', { id: b.id }), reload)}>{t('ترحيل', 'Post')}</button>}
          {corrected.has(String(b.id)) ? <Pill tone="info" text={t('صُحّحت وعُكس قيدها', 'Corrected, entry reversed')} />
            : can.manage && b.status === 'posted' && <BillPay bill={String(b.id)} left={String(Number(b.amount) - Number(b.paid))} onDone={reload} />}
          <span className="text-charcoal/50">{((b.parts as Row[]) ?? []).map((p) => sar(p.amount, isAr)).join(' + ')}</span>
        </li>)}</ul>
      </Section>
      <Section title={t('التسويات مع الملاك', 'Owner settlements')}>
        <ul className="space-y-1 text-xs">{((data.settlements as Row[]) ?? []).map((s) => <li key={String(s.id)} className="flex flex-wrap items-center gap-2">
          <strong>{text(s.owner)}</strong> {sar(s.amount, isAr)} <Pill text={word(STATUS, String(s.status), isAr)} /> {s.reference ? text(s.reference) : ''}
          {can.settle && s.status === 'proposed' && <button type="button" className="app-secondary" disabled={busy} onClick={() => void act(() => api.financeAction('settlement_approve', { id: s.id }), reload)}>{t('اعتماد', 'Approve')}</button>}
          {can.settle && s.status === 'approved' && <SettlementRecord id={String(s.id)} onDone={reload} />}
        </li>)}</ul>
      </Section>
      <Section title={t('أرصدة افتتاحية', 'Opening balances')} actions={can.manage && <button type="button" className="app-secondary" onClick={() => setMode(mode === 'opening' ? null : 'opening')}><Plus size={13} />{t('رصيد', 'Balance')}</button>}>
        {mode === 'opening' && <OpeningForm onDone={async () => { setMode(null); await reload(); }} />}
        <ul className="space-y-1 text-xs">{((data.openings as Row[]) ?? []).map((o) => <li key={String(o.id)} className="flex flex-wrap items-center gap-2">
          {word(STATUS, String(o.kind), isAr)} · {sar(o.amount, isAr)} · {dayText(o.as_of, isAr)} <Pill text={word(STATUS, String(o.status), isAr)} />
          {can.manage && o.status === 'draft' && <button type="button" className="app-secondary" disabled={busy} onClick={() => void act(() => api.financeAction('opening_signoff', { id: o.id }), reload)}>{t('اعتماد (شخص آخر)', 'Sign off (someone else)')}</button>}
        </li>)}</ul>
      </Section>
      <Section title={t('إقفال الشهر', 'Month close')} actions={can.manage && <span className="flex gap-2">
        <button type="button" className="app-secondary" disabled={busy} onClick={() => void act(() => api.financeAction('accrue_dues', {}), reload)}>{t('قيد الإيجار المستحق', 'Book rent that fell due')}</button>
        <button type="button" className="app-secondary" onClick={() => setMode('close')}>{t('إقفال', 'Close')}</button>
        <button type="button" className="app-secondary" onClick={() => setMode('reopen')}>{t('إعادة فتح', 'Reopen')}</button></span>}>
        <ul className="text-xs">{((data.periods as Row[]) ?? []).map((p) => <li key={String(p.period)}>{String(p.period)} · <Pill text={word(STATUS, String(p.status), isAr)} /> {p.reopen_reason ? text(p.reopen_reason) : ''}</li>)}</ul>
        {mode === 'close' && <SmallForm fields={[['period', t('الشهر (YYYY-MM)', 'Month (YYYY-MM)')]]} onSubmit={(v) => api.financeAction('period_close', v)} onDone={async () => { setMode(null); await reload(); }} />}
        {mode === 'reopen' && <SmallForm fields={[['period', t('الشهر (YYYY-MM)', 'Month (YYYY-MM)')], ['reason', t('السبب', 'Reason')]]} onSubmit={(v) => api.financeAction('period_reopen', v)} onDone={async () => { setMode(null); await reload(); }} />}
      </Section>
      <Section title={t('آخر القيود', 'Latest entries')}>
        <ul className="max-h-80 space-y-1 overflow-y-auto text-xs">{((data.journals as Row[]) ?? []).map((j) => <li key={String(j.id)}>
          {dayText(j.posted_on, isAr)} · <strong>{String(j.source)}</strong> {text(j.memo)} {j.reverses ? t('(قيد عكسي)', '(reversal)') : ''}
          <span className="text-charcoal/50"> {((j.lines as Row[]) ?? []).map((l) => `${String(l.account)} ${Number(l.debit) > 0 ? '+' + String(l.debit) : '−' + String(l.credit)}`).join(' · ')}</span>
        </li>)}</ul>
      </Section>
    </>}
    <Refusal text={actError} />
  </section>;
}

function ProposeSettlement({ owner, max, onDone }: { owner: string; max: string; onDone: () => Promise<void> }) {
  const t = useT();
  const api = useContext(PmApiContext);
  const [open, setOpen] = useState(false);
  if (!open) return <button type="button" className="app-secondary" onClick={() => setOpen(true)}>{t('اقتراح دفعة', 'Propose a payment')}</button>;
  return <SmallForm fields={[['amount', t(`المبلغ (حتى ${max})`, `Amount (up to ${max})`)]]} onSubmit={(v) => api.financeAction('settlement_propose', { owner_party_id: owner, ...v })} onDone={async () => { setOpen(false); await onDone(); }} />;
}

function SettlementRecord({ id, onDone }: { id: string; onDone: () => Promise<void> }) {
  const t = useT();
  const api = useContext(PmApiContext);
  const [open, setOpen] = useState(false);
  if (!open) return <button type="button" className="app-secondary" onClick={() => setOpen(true)}>{t('تسجيل التحويل', 'Record the transfer')}</button>;
  return <SmallForm fields={[['reference', t('مرجع التحويل', 'Transfer reference')], ['paid_on', t('تاريخ التحويل', 'Paid on'), 'date']]}
    onSubmit={(v) => api.financeAction('settlement_record', { id, ...v })} onDone={async () => { setOpen(false); await onDone(); }} />;
}

function BillPay({ bill, left, onDone }: { bill: string; left: string; onDone: () => Promise<void> }) {
  const t = useT();
  const api = useContext(PmApiContext);
  const [open, setOpen] = useState(false);
  if (!open) return <button type="button" className="app-secondary" onClick={() => setOpen(true)}>{t('تسجيل سداد', 'Record a payment')}</button>;
  return <SmallForm fields={[['amount', t(`المبلغ (المتبقي ${left})`, `Amount (${left} left)`)], ['reference', t('المرجع', 'Reference')]]}
    onSubmit={(v) => api.financeAction('bill_pay', { id: bill, ...v })} onDone={async () => { setOpen(false); await onDone(); }} />;
}

function BillForm({ onDone }: { onDone: () => Promise<void> }) {
  const t = useT();
  const api = useContext(PmApiContext);
  const suppliers = usePmLoad((a) => a.parties({ role: 'contractor' }), []);
  const units = usePmLoad((a) => a.portfolio({}), []);
  const [f, setF] = useState<Record<string, string>>({ supplier_party_id: '', description: '', amount: '', bill_date: riyadhToday(), basis: 'unit', number: '' });
  const [picked, setPicked] = useState<string[]>([]);
  const { busy, error, act } = useAct();
  return <form className="grid gap-2 rounded-lg bg-cream/40 p-2 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); void act(() => api.financeAction('bill_save', { ...f, units: picked }), onDone); }}>
    <label className="grid gap-1 text-xs">{t('المورد', 'Supplier')}<select className="form-input text-xs" value={f.supplier_party_id} onChange={(e) => setF({ ...f, supplier_party_id: e.target.value })} required>
      <option value="">—</option>{suppliers.data?.parties.map((p) => <option key={String(p.id)} value={String(p.id)}>{text(p.name)}</option>)}</select></label>
    <label className="grid gap-1 text-xs">{t('الوصف', 'Description')}<input className="form-input text-xs" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} required /></label>
    <label className="grid gap-1 text-xs">{t('المبلغ', 'Amount')}<input className="form-input text-xs" inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} required /></label>
    <label className="grid gap-1 text-xs">{t('التاريخ', 'Date')}<input type="date" className="form-input text-xs" value={f.bill_date} onChange={(e) => setF({ ...f, bill_date: e.target.value })} required /></label>
    <label className="grid gap-1 text-xs">{t('التوزيع', 'Split')}<select className="form-input text-xs" value={f.basis} onChange={(e) => setF({ ...f, basis: e.target.value })}>
      <option value="unit">{t('وحدة واحدة', 'One unit')}</option><option value="equal">{t('بالتساوي', 'Equally')}</option><option value="shares">{t('بالمساحة', 'By area')}</option></select></label>
    <fieldset className="sm:col-span-3"><legend className="text-xs">{t('الوحدات', 'Units')}</legend><div className="flex max-h-32 flex-wrap gap-2 overflow-y-auto">
      {units.data?.units.map((u) => <label key={u.id} className="flex items-center gap-1 text-xs"><input type="checkbox" checked={picked.includes(u.id)}
        onChange={(e) => setPicked((x) => (e.target.checked ? [...x, u.id] : x.filter((y) => y !== u.id)))} />{u.label}</label>)}</div></fieldset>
    <div className="sm:col-span-3"><button type="submit" className="app-secondary" disabled={busy}>{t('حفظ مسودة الفاتورة', 'Save the draft bill')}</button><Refusal text={error} /></div>
  </form>;
}

function OpeningForm({ onDone }: { onDone: () => Promise<void> }) {
  const t = useT();
  const api = useContext(PmApiContext);
  const leasing = usePmLoad((a) => a.leasing({ closed: 'true' }), []);
  const owners = usePmLoad((a) => a.parties({ role: 'owner' }), []);
  const [f, setF] = useState<Record<string, string>>({ kind: 'arrears', lease_id: '', party_id: '', amount: '', as_of: riyadhToday(), note: '' });
  const { busy, error, act } = useAct();
  return <form className="grid gap-2 rounded-lg bg-cream/40 p-2 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); void act(() => api.financeAction('opening_add', f), onDone); }}>
    <label className="grid gap-1 text-xs">{t('النوع', 'Kind')}<select className="form-input text-xs" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
      <option value="arrears">{t('متأخرات مستأجر', 'Tenant arrears')}</option><option value="deposit">{t('تأمين محتجز', 'Deposit held')}</option><option value="owner_balance">{t('رصيد مالك', 'Owner balance')}</option></select></label>
    {f.kind === 'owner_balance' ? <label className="grid gap-1 text-xs">{t('المالك', 'Owner')}<select className="form-input text-xs" value={f.party_id} onChange={(e) => setF({ ...f, party_id: e.target.value })} required>
      <option value="">—</option>{owners.data?.parties.map((p) => <option key={String(p.id)} value={String(p.id)}>{text(p.name)}</option>)}</select></label>
      : <label className="grid gap-1 text-xs">{t('العقد', 'Lease')}<select className="form-input text-xs" value={f.lease_id} onChange={(e) => setF({ ...f, lease_id: e.target.value })} required>
        <option value="">—</option>{leasing.data?.leases.map((l) => <option key={String(l.id)} value={String(l.id)}>{text(l.number)} · {text(l.unit)}</option>)}</select></label>}
    <label className="grid gap-1 text-xs">{t('المبلغ', 'Amount')}<input className="form-input text-xs" inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} required /></label>
    <label className="grid gap-1 text-xs">{t('كما في', 'As of')}<input type="date" className="form-input text-xs" value={f.as_of} onChange={(e) => setF({ ...f, as_of: e.target.value })} required /></label>
    <label className="grid gap-1 text-xs sm:col-span-2">{t('ملاحظة', 'Note')}<input className="form-input text-xs" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
    <div className="sm:col-span-3"><button type="submit" className="app-secondary" disabled={busy}>{t('حفظ (يعتمده شخص آخر)', 'Save (someone else signs off)')}</button><Refusal text={error} /></div>
  </form>;
}

function Statement({ owners, onClose, onIssued }: { owners: Row[]; onClose: () => void; onIssued: () => Promise<void> }) {
  const isAr = useIsAr();
  const t = useT();
  const api = useContext(PmApiContext);
  const year = riyadhToday().slice(0, 4);
  const [owner, setOwner] = useState('');
  const [from, setFrom] = useState(`${year}-01-01`);
  const [to, setTo] = useState(riyadhToday());
  const st = usePmLoad((a) => (owner ? a.ownerStatement(owner, from, to) : Promise.resolve(null)), [owner, from, to]);
  const { busy, error, act } = useAct();
  const s = st.data as Row | null;
  return <Section title={t('كشف حساب المالك', 'Owner statement')} actions={<button type="button" className="app-secondary" onClick={onClose}>{t('إغلاق', 'Close')}</button>}>
    <div className="flex flex-wrap gap-2">
      <select className="form-input text-xs" value={owner} onChange={(e) => setOwner(e.target.value)}><option value="">{t('المالك', 'Owner')}</option>
        {owners.map((o) => <option key={String(o.id)} value={String(o.id)}>{text(o.name)}</option>)}</select>
      <input type="date" className="form-input text-xs" value={from} onChange={(e) => setFrom(e.target.value)} />
      <input type="date" className="form-input text-xs" value={to} onChange={(e) => setTo(e.target.value)} />
      {s && <button type="button" className="app-secondary" disabled={busy} onClick={() => void act(() => api.financeAction('statement_issue', { owner_party_id: owner, from, to }), onIssued)}>{t('إصدار نسخة', 'Issue a version')}</button>}
    </div>
    <Refusal text={st.error || error} />
    {s && <div className="space-y-2 text-xs">
      <div className="grid grid-cols-2 gap-1 sm:grid-cols-4">
        {([['opening', t('الرصيد الافتتاحي', 'Opening')], ['rent_accrued', t('إيجار مستحق', 'Rent due')], ['collected_direct_by_owner', t('استلمه المالك مباشرة', 'Received by the owner')],
          ['fees', t('الأتعاب', 'Fees')], ['expenses', t('المصروفات', 'Expenses')], ['deposit_deductions', t('خصومات التأمين', 'Deposit deductions')],
          ['settlements', t('المدفوع للمالك', 'Paid to the owner')], ['other', t('أخرى', 'Other')], ['closing', t('الرصيد الختامي', 'Closing')]] as const).map(([k, label]) =>
          <p key={k}>{label}: <strong>{sar(s[k], isAr)}</strong></p>)}
      </div>
      <ol className="max-h-64 overflow-y-auto">{((s.lines as Row[]) ?? []).map((l) => <li key={`${String(l.journal_id)}${String(l.amount)}`}>{dayText(l.posted_on, isAr)} · {String(l.source)} · {text(l.memo)} · <strong>{sar(l.amount, isAr)}</strong></li>)}</ol>
    </div>}
  </Section>;
}

/**
 * Repairs whose approved, owner-paid quote is not billed in full and that have no bill open
 * (app_pm_repairs_to_bill): the supplier's bill is made from the repair, so it stays within the
 * approval and one is owed at a time. Closed repairs are here too: an invoice often comes later.
 */
function RepairsToBill({ onBilled }: { onBilled: () => Promise<void> }) {
  const isAr = useIsAr();
  const t = useT();
  const api = useContext(PmApiContext);
  const { data, error, reload } = usePmLoad((a) => a.repairsToBill(), []);
  const { busy, error: actError, act } = useAct();
  const list = data ?? [];
  return <Section title={t('صيانة تنتظر فاتورة المورد', 'Repairs to bill')}>
    <Refusal text={error} />
    {data && list.length === 0 && <p className="text-xs text-charcoal/60">{t('لا شيء.', 'Nothing.')}</p>}
    <ul className="space-y-1 text-xs">{list.map((r) => <li key={String(r.id)} className="flex flex-wrap items-center gap-2">
      <strong className="min-w-0 break-words">{text(r.title)}</strong> <bdi>{text(r.unit ?? r.building)}</bdi>{' · '}<bdi>{text(r.contractor)}</bdi>
      {' · '}{t('المعتمد', 'approved')} {sar(r.approved, isAr)}{' · '}{t('فُوتر', 'billed')} {sar(r.billed, isAr)}{' · '}{t('المتبقي', 'left')} <strong>{sar(r.left, isAr)}</strong>
      {r.done ? <Pill tone="good" text={t('العمل منجز', 'Work done')} /> : <Pill tone="warn" text={t('العمل لم يُنجز بعد', 'Work not finished')} />}
      <button type="button" className="app-secondary" disabled={busy}
        onClick={() => void act(() => api.maintenanceAction('bill_from_request', { id: r.id }), async () => { await reload(); await onBilled(); })}>{t('إنشاء الفاتورة', 'Make the bill')}</button>
    </li>)}</ul>
    <Refusal text={actError} />
  </Section>;
}

/**
 * Posted bills left on repairs that were cancelled (R9, R13-B-1). Property finance corrects an unpaid
 * one in one step: its entry is reversed, the owners get the amount back and the supplier is owed
 * nothing, and it leaves the list; corrected ones stay listed apart for 90 days. A bill partly paid
 * is refused with the amount paid, since money already went to the supplier.
 */
function CancelledRepairBills({ bills, canManage, onDone }: { bills: Row[]; canManage: boolean; onDone: () => Promise<void> }) {
  const isAr = useIsAr();
  const t = useT();
  const [open, setOpen] = useState<string | null>(null);
  const toCorrect = bills.filter((b) => !b.corrected_at);
  const done = bills.filter((b) => b.corrected_at);
  if (bills.length === 0) return null;
  const line = (b: Row) => <>
    <strong className="min-w-0 break-words">{text(b.title)}</strong> <bdi>{text(b.unit)}</bdi>{' · '}<bdi>{text(b.supplier)}</bdi>
    {' · '}{sar(b.amount, isAr)}{Number(b.paid ?? 0) > 0 ? <>{' · '}{t('مدفوع', 'paid')} {sar(b.paid, isAr)}</> : null}
  </>;
  return <Section title={t('فواتير مُرحّلة على صيانة أُلغيت', 'Posted bills on cancelled repairs')}>
    {toCorrect.length > 0 && <>
      <p className="text-xs text-amber-900">{t('أُلغي العمل بعد ترحيل فاتورته. إن لم تعد مستحقة فصحّحها: يُعكس قيدها فيعود المبلغ إلى حساب الملاك ولا يُستحق للمورد شيء.',
        'The work was cancelled after its bill was posted. If it is no longer owed, correct it: its entry is reversed, the amount goes back to the owners and the supplier is owed nothing.')}</p>
      <ul className="space-y-2 text-xs">{toCorrect.map((b) => <li key={String(b.id)} className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">{line(b)}
          {b.cancel_reason ? <span className="text-charcoal/60">({storedText(text(b.cancel_reason), isAr)})</span> : null}
          {canManage && <button type="button" className="app-secondary" onClick={() => setOpen(open === b.id ? null : String(b.id))}>{t('تصحيح', 'Correct')}</button>}</div>
        {open === b.id && <CorrectForm bill={String(b.id)} paid={Number(b.paid ?? 0)} onDone={async () => { setOpen(null); await onDone(); }} onClose={() => setOpen(null)} />}
      </li>)}</ul>
    </>}
    {toCorrect.length === 0 && <p className="text-xs text-charcoal/70">{t('لا شيء ينتظر التصحيح.', 'Nothing is waiting to be corrected.')}</p>}
    {done.length > 0 && <details className="text-xs">
      <summary className="cursor-pointer">{t('صُحّحت خلال ٩٠ يوماً', 'Corrected in the last 90 days')} ({done.length})</summary>
      <ul className="mt-1 space-y-1">{done.map((b) => <li key={String(b.id)} className="flex flex-wrap items-center gap-2">{line(b)}
        <Pill tone="info" text={t('صُحّحت وعُكس قيدها', 'Corrected, entry reversed')} />
        <span className="text-charcoal/60">{text(b.correction_note)}{b.corrected_by ? ` · ${text(isAr ? (b.corrected_by as Row).name : (b.corrected_by as Row).name_en ?? (b.corrected_by as Row).name)}` : ''}</span>
      </li>)}</ul>
    </details>}
  </Section>;
}

function CorrectForm({ bill, paid, onDone, onClose }: { bill: string; paid: number; onDone: () => Promise<void>; onClose: () => void }) {
  const t = useT();
  const api = useContext(PmApiContext);
  const [note, setNote] = useState('');
  const { busy, error, act } = useAct();
  return <form className="grid gap-2 rounded-lg bg-cream/40 p-2 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); void act(() => api.billCorrect(bill, note), onDone); }}>
    <label className="grid gap-1 text-xs sm:col-span-3">{t('لماذا لم تعد مستحقة؟ (يُحفظ في السجل)', 'Why is it no longer owed? (kept in the history)')}
      <input className="form-input text-xs" value={note} minLength={3} maxLength={400} required
        onChange={(e) => { e.target.setCustomValidity(e.target.value.trim().length >= 3 ? '' : t('اكتب ثلاثة أحرف على الأقل، دون عدّ المسافات.', 'Write at least 3 letters; spaces do not count.')); setNote(e.target.value); }} /></label>
    {paid > 0 && <p className="text-xs text-amber-900 sm:col-span-3">{t('سُدّد جزء منها، فلا تُصحَّح هنا: ما دُفع للمورد يُسوّى معه أولاً.', 'Part of it is paid, so it is not corrected here: what the supplier was paid is settled with them first.')}</p>}
    <div className="flex flex-wrap gap-2 sm:col-span-3">
      <button type="submit" className="app-secondary" disabled={busy || paid > 0}>{t('تصحيح وعكس القيد', 'Correct and reverse the entry')}</button>
      <button type="button" className="app-secondary" onClick={onClose}>{t('إلغاء', 'Close')}</button>
    </div>
    <div className="sm:col-span-3"><Refusal text={error} /></div>
  </form>;
}

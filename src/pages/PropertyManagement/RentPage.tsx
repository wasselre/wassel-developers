/**
 * Property management → «التحصيل»: rent schedules, receipts, promises, disputes, who to
 * remind, and deposits at move-out (app_pm_rent, app_pm_reminders, app_pm_deposits).
 * Switched off until an accountant approves the posting rules. A receipt is evidence until
 * someone verifies it; every amount shown came from the database.
 */
import { useContext, useState } from 'react';
import { BellRing, FileText, Plus, Upload } from 'lucide-react';
import { Link } from 'react-router-dom';
import { dayText, sar } from '@/lib/commerce/format';
import { PmApiContext, requestKey, type Row } from '@/lib/propertyManagement/api';
import { DUE_KIND, METHODS, RECEIPT_STATUS, STATUS, word } from '@/lib/propertyManagement/labels';
import { Empty, Heading, Loading, Pill, ReasonForm, Refusal, Section, riyadhToday, text, useAct, useIsAr, usePmLoad, useT } from './parts';

export default function RentPage() {
  const isAr = useIsAr();
  const t = useT();
  const [lease, setLease] = useState<string>('');
  const { data, error, loading, reload } = usePmLoad((api) => api.rent({ lease }), [lease]);
  const reminders = usePmLoad((api) => api.reminders(), []);
  const off = error.length > 0 && (error.includes('accountant') || error.includes('المحاسب'));
  return <section className="space-y-4" aria-label={t('التحصيل', 'Rent')}>
    <Heading eyebrow={t('إدارة الأملاك', 'PROPERTY MANAGEMENT')} title={t('التحصيل', 'Rent')}
      text={t('الإيصال دليل حتى يُتحقق منه؛ لا يحرّك النظام أي أموال.', 'A receipt is evidence until verified; the system moves no money.')} onReload={() => { void reload(); void reminders.reload(); }} loading={loading} />
    {off ? <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
      <p>{error}</p>
      <p className="mt-1">{t('يُشغَّل من', 'Switch it on in')} <Link className="underline" to="/property-management/settings">{t('الإعدادات', 'Settings')}</Link> {t('بعد كتابة من اعتمد قواعد القيد ومتى.', 'after writing who approved the posting rules, and when.')}</p>
    </div> : <Refusal text={error} />}
    {!data && !error && <Loading />}
    {data && <>
      <Section title={t('من يُذكَّر الآن', 'Who to remind now')} actions={<BellRing size={14} className="text-[#6B4226]" />}>
        {reminders.data && ((reminders.data.reminders as Row[]) ?? []).length === 0 && <p className="text-xs text-charcoal/60">{t('لا أحد.', 'Nobody.')}</p>}
        <ul className="space-y-1 text-xs">{((reminders.data?.reminders as Row[]) ?? []).map((r) => <li key={String(r.lease_id)}>
          {text(r.number)} · {text(r.unit)} · {text((r.tenant as Row | null)?.name)} {text((r.tenant as Row | null)?.phone)} · {t('متأخر', 'overdue')} <strong>{sar((r.balance as Row).overdue, isAr)}</strong>
          {' '}{t('منذ', 'since')} {dayText(r.oldest_due, isAr)}
        </li>)}</ul>
        <p className="text-[11px] text-charcoal/50">{t('محسوبة الآن من البيانات: يُطرح ما ينتظر التحقق والمعترض عليه، ويُستثنى من وعد بالسداد. النظام لا يرسل رسائل.', 'Worked out now from the data: what waits for verification or is disputed is left out, and anyone with a promise to pay is skipped. The system sends no messages.')}</p>
      </Section>
      <div className="app-toolbar"><select value={lease} onChange={(e) => setLease(e.target.value)} aria-label={t('العقد', 'Lease')}>
        <option value="">{t('كل العقود', 'All leases')}</option>{((data.leases as Row[]) ?? []).map((l) => <option key={String(l.id)} value={String(l.id)}>{text(l.number)} · {text(l.unit)}</option>)}
      </select></div>
      {!lease && <ul className="grid gap-2">{((data.leases as Row[]) ?? []).map((l) => <li key={String(l.id)}>
        <button type="button" className="flex w-full flex-wrap items-center gap-3 rounded-xl border border-[#e3ccb866] bg-white p-3 text-start text-sm" onClick={() => setLease(String(l.id))}>
          <strong className="text-[#6B4226]">{text(l.number)}</strong><span className="text-xs">{text(l.unit)} · {text(l.tenant)}</span>
          <span className="text-xs">{t('متأخر', 'Overdue')} {sar((l.balance as Row).overdue, isAr)} · {t('دائن', 'Credit')} {sar((l.balance as Row).credit, isAr)}</span>
          {!l.has_schedule && <Pill tone="warn" text={t('بلا جدول', 'No schedule')} />}
        </button></li>)}</ul>}
      {lease && <LeaseRent lease={lease} data={data} reload={reload} />}
      <Deposits />
    </>}
  </section>;
}

function LeaseRent({ lease, data, reload }: { lease: string; data: Row; reload: () => Promise<void> }) {
  const isAr = useIsAr();
  const t = useT();
  const api = useContext(PmApiContext);
  const can = data.can as Record<string, boolean>;
  const row = ((data.leases as Row[]) ?? []).find((l) => l.id === lease);
  const dues = (data.dues as Row[]) ?? [];
  const receipts = (data.receipts as Row[]) ?? [];
  const [form, setForm] = useState<'receipt' | 'promise' | 'dispute' | null>(null);
  const [deciding, setDeciding] = useState<{ id: string; kind: 'reject' | 'reverse' } | null>(null);
  const { busy, error, act } = useAct();
  return <div className="space-y-3">
    {row && <p className="text-sm">{t('مستحق حتى اليوم', 'Due to date')}: <strong>{sar((row.balance as Row).due_now, isAr)}</strong> · {t('متأخر', 'Overdue')}: <strong>{sar((row.balance as Row).overdue, isAr)}</strong>
      · {t('دائن', 'Credit')}: <strong>{sar((row.balance as Row).credit, isAr)}</strong> · {t('بانتظار التحقق', 'Waiting for verification')}: <strong>{sar((row.balance as Row).pending_receipts, isAr)}</strong></p>}
    <div className="flex flex-wrap gap-2">
      {can.record && <button type="button" className="app-secondary" disabled={busy} onClick={() => void act(() => api.rentAction('schedule', { lease_id: lease }), reload)}><FileText size={13} />{t('إنشاء جدول الإيجار', 'Make the rent schedule')}</button>}
      {can.record && <button type="button" className="app-secondary" onClick={() => setForm('receipt')}><Plus size={13} />{t('مقبوض', 'Receipt')}</button>}
      {can.record && <button type="button" className="app-secondary" onClick={() => setForm('promise')}>{t('وعد بالسداد', 'Promise to pay')}</button>}
      {can.record && <button type="button" className="app-secondary" onClick={() => setForm('dispute')}>{t('اعتراض', 'Dispute')}</button>}
      {can.verify && row && Number((row.balance as Row).credit) > 0 && <button type="button" className="app-secondary" disabled={busy} onClick={() => void act(() => api.rentAction('credit_apply', { lease_id: lease }), reload)}>{t('تطبيق الرصيد الدائن', 'Apply the credit')}</button>}
    </div>
    {form === 'receipt' && <ReceiptForm lease={lease} onDone={async () => { setForm(null); await reload(); }} />}
    {form === 'promise' && <SmallForm fields={[['amount', t('المبلغ', 'Amount')], ['promised_on', t('موعد السداد', 'Promised for'), 'date'], ['note', t('ملاحظة', 'Note')]]}
      onSubmit={(v) => api.rentAction('promise_add', { lease_id: lease, ...v })} onDone={async () => { setForm(null); await reload(); }} />}
    {form === 'dispute' && <SmallForm fields={[['amount', t('المبلغ المعترض عليه', 'Amount disputed')], ['reason', t('ما الذي يعترض عليه المستأجر', 'What the tenant disputes')]]}
      onSubmit={(v) => api.rentAction('dispute_add', { lease_id: lease, ...v })} onDone={async () => { setForm(null); await reload(); }} />}
    <Refusal text={error} />
    <Section title={t('الجدول', 'Schedule')}>
      {dues.length === 0 ? <p className="text-xs text-charcoal/60">{t('لا يوجد جدول بعد.', 'No schedule yet.')}</p> : <div className="overflow-x-auto"><table className="w-full text-xs">
        <thead><tr className="text-start"><th className="text-start">{t('الاستحقاق', 'Due')}</th><th className="text-start">{t('النوع', 'Kind')}</th><th className="text-start">{t('المبلغ', 'Amount')}</th><th className="text-start">{t('المتبقي', 'Left')}</th><th /></tr></thead>
        <tbody>{dues.map((d) => <tr key={String(d.id)} className={d.cancelled ? 'opacity-50 line-through' : ''}>
          <td>{dayText(d.due_on, isAr)}</td><td>{word(DUE_KIND, String(d.kind), isAr)}</td><td>{sar(d.amount, isAr)}</td><td>{sar(d.left, isAr)}</td>
          <td>{d.cancelled ? text(d.cancel_reason) : Number(d.left) === 0 ? <Pill tone="good" text={t('مسدد', 'Paid')} /> : null}</td></tr>)}</tbody>
      </table></div>}
    </Section>
    <Section title={t('المقبوضات', 'Receipts')}>
      {receipts.length === 0 && <p className="text-xs text-charcoal/60">{t('لا مقبوضات.', 'No receipts.')}</p>}
      <ul className="space-y-1 text-xs">{receipts.map((r) => <li key={String(r.id)} className="flex flex-wrap items-center gap-2">
        <strong>{sar(r.amount, isAr)}</strong> {dayText(r.received_on, isAr)} · {word(METHODS, String(r.method), isAr)} {r.reference ? `· ${text(r.reference)}` : ''}
        <Pill tone={r.status === 'verified' ? 'good' : r.status === 'pending' ? 'warn' : 'quiet'} text={word(RECEIPT_STATUS, String(r.status), isAr)} />
        {r.fee ? <span className="text-charcoal/60">{t('أتعاب', 'Fee')} {sar((r.fee as Row).fee, isAr)} ({String((r.fee as Row).percent)}%)</span> : null}
        {can.verify && r.status === 'pending' && <>
          <button type="button" className="app-secondary" disabled={busy} onClick={() => void act(() => api.rentAction('receipt_verify', { id: r.id }), reload)}>{t('تحقق', 'Verify')}</button>
          <button type="button" className="app-secondary" onClick={() => setDeciding({ id: String(r.id), kind: 'reject' })}>{t('رفض', 'Reject')}</button>
        </>}
        {can.verify && r.status === 'verified' && <button type="button" className="app-secondary" onClick={() => setDeciding({ id: String(r.id), kind: 'reverse' })}>{t('عكس', 'Reverse')}</button>}
      </li>)}</ul>
      {deciding && <ReasonForm label={deciding.kind === 'reject' ? t('سبب الرفض', 'Why is it rejected?') : t('سبب العكس (مثلاً شيك مرتجع)', 'Why reverse it (a returned cheque, say)?')}
        action={t('تأكيد', 'Confirm')} onClose={() => setDeciding(null)}
        onSubmit={async (reason) => { await api.rentAction(deciding.kind === 'reject' ? 'receipt_reject' : 'receipt_reverse', { id: deciding.id, reason }); setDeciding(null); await reload(); }} />}
    </Section>
    <PromisesDisputes data={data} lease={lease} reload={reload} />
  </div>;
}

function PromisesDisputes({ data, lease, reload }: { data: Row; lease: string; reload: () => Promise<void> }) {
  const isAr = useIsAr();
  const t = useT();
  const api = useContext(PmApiContext);
  const can = data.can as Record<string, boolean>;
  const [closing, setClosing] = useState<string | null>(null);
  const { busy, error, act } = useAct();
  const promises = (data.promises as Row[]) ?? [];
  const disputes = (data.disputes as Row[]) ?? [];
  if (promises.length === 0 && disputes.length === 0) return null;
  return <Section title={t('الوعود والاعتراضات', 'Promises and disputes')}>
    <ul className="space-y-1 text-xs">
      {promises.map((p) => <li key={String(p.id)} className="flex flex-wrap items-center gap-2">{t('وعد', 'Promise')} {sar(p.amount, isAr)} {t('في', 'on')} {dayText(p.promised_on, isAr)} <Pill text={word(STATUS, String(p.status), isAr)} />
        {can.record && p.status === 'open' && (['kept', 'broken', 'cancelled'] as const).map((s) => <button key={s} type="button" className="app-secondary" disabled={busy}
          onClick={() => void act(() => api.rentAction('promise_close', { lease_id: lease, id: p.id, status: s }), reload)}>{{ kept: t('وفى', 'Kept'), broken: t('لم يفِ', 'Broken'), cancelled: t('أُلغي', 'Cancelled') }[s]}</button>)}
      </li>)}
      {disputes.map((d) => <li key={String(d.id)} className="flex flex-wrap items-center gap-2">{t('اعتراض', 'Dispute')} {sar(d.amount, isAr)}: {text(d.reason)} <Pill text={word(STATUS, String(d.status), isAr)} />
        {can.verify && d.status === 'open' && <button type="button" className="app-secondary" onClick={() => setClosing(String(d.id))}>{t('إغلاق', 'Close')}</button>}
      </li>)}
    </ul>
    {closing && <ReasonForm label={t('ما الذي تقرر؟', 'What was decided?')} action={t('حُلّ', 'Resolved')} onClose={() => setClosing(null)}
      onSubmit={async (resolution) => { await api.rentAction('dispute_close', { lease_id: lease, id: closing, status: 'resolved', resolution }); setClosing(null); await reload(); }} />}
    <Refusal text={error} />
  </Section>;
}

function ReceiptForm({ lease, onDone }: { lease: string; onDone: () => Promise<void> }) {
  const isAr = useIsAr();
  const t = useT();
  const api = useContext(PmApiContext);
  // One key per form: a retry after a dropped connection records nothing twice (PM19).
  const [key] = useState(requestKey());
  const [f, setF] = useState<Record<string, string>>({ amount: '', received_on: riyadhToday(), method: 'bank_transfer', reference: '', external_key: '', note: '' });
  const [file, setFile] = useState<File | null>(null);
  const { busy, error, act } = useAct();
  return <form className="grid gap-2 rounded-lg bg-cream/40 p-2 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault();
    void act(async () => {
      const evidence = file ? [await api.upload(file)] : [];
      await api.rentAction('receipt_record', { lease_id: lease, ...f, external_key: f.external_key || null, request_id: key, evidence });
    }, onDone); }}>
    <label className="grid gap-1 text-xs">{t('المبلغ', 'Amount')}<input className="form-input text-xs" inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} required /></label>
    <label className="grid gap-1 text-xs">{t('تاريخ الاستلام', 'Received on')}<input type="date" className="form-input text-xs" value={f.received_on} onChange={(e) => setF({ ...f, received_on: e.target.value })} required /></label>
    <label className="grid gap-1 text-xs">{t('الطريقة', 'Method')}<select className="form-input text-xs" value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}>
      {Object.keys(METHODS).map((m) => <option key={m} value={m}>{word(METHODS, m, isAr)}</option>)}</select></label>
    <label className="grid gap-1 text-xs">{t('المرجع', 'Reference')}<input className="form-input text-xs" value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></label>
    <label className="grid gap-1 text-xs">{t('رقم العملية لدى البنك', 'The bank\'s transaction id')}<input className="form-input text-xs" value={f.external_key} onChange={(e) => setF({ ...f, external_key: e.target.value })} /></label>
    <label className="app-secondary cursor-pointer self-end"><Upload size={13} />{file ? file.name : t('صورة الإيصال', 'Receipt image')}
      <input type="file" accept="image/*,application/pdf" className="hidden" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
    <div className="sm:col-span-3"><button type="submit" className="app-secondary" disabled={busy}>{t('تسجيل المقبوض', 'Record the receipt')}</button><Refusal text={error} /></div>
  </form>;
}

export function SmallForm({ fields, onSubmit, onDone }: { fields: Array<[string, string, string?]>; onSubmit: (v: Record<string, string>) => Promise<unknown>; onDone: () => Promise<void> }) {
  const t = useT();
  const [v, setV] = useState<Record<string, string>>({});
  const { busy, error, act } = useAct();
  return <form className="flex flex-wrap items-end gap-2 rounded-lg bg-cream/40 p-2" onSubmit={(e) => { e.preventDefault(); void act(() => onSubmit(v), onDone); }}>
    {fields.map(([k, label, type]) => <label key={k} className="grid gap-1 text-xs">{label}<input type={type ?? 'text'} className="form-input text-xs" value={v[k] ?? ''} onChange={(e) => setV({ ...v, [k]: e.target.value })} required={k !== 'note'} /></label>)}
    <button type="submit" className="app-secondary" disabled={busy}>{t('حفظ', 'Save')}</button><Refusal text={error} />
  </form>;
}

function Deposits() {
  const isAr = useIsAr();
  const t = useT();
  const api = useContext(PmApiContext);
  const { data, error, reload } = usePmLoad((a) => a.deposits(), []);
  const [mode, setMode] = useState<{ id: string; kind: 'dispute' | 'cancel' | 'settle' } | null>(null);
  const [proposing, setProposing] = useState(false);
  const { busy, error: actError, act } = useAct();
  if (error) return null;
  return <Section title={t('التأمينات عند الخروج', 'Deposits at move-out')} actions={<button type="button" className="app-secondary" onClick={() => setProposing(!proposing)}><Plus size={13} />{t('تسوية تأمين', 'Settle a deposit')}</button>}>
    {proposing && <DepositProposal onDone={async () => { setProposing(false); await reload(); }} />}
    {data && data.length === 0 && <Empty text={t('لا تسويات.', 'No deposit settlements.')} />}
    <ul className="space-y-2 text-xs">{data?.map((s) => <li key={String(s.id)} className="space-y-1 rounded-lg border border-[#e3ccb855] p-2">
      <div className="flex flex-wrap items-center gap-2"><strong>{text(s.lease)}</strong> {text(s.unit)} · {t('محتجز', 'Held')} {sar(s.held, isAr)} · {t('يُرد', 'Refund')} {sar(s.refund, isAr)}
        <Pill tone={s.status === 'settled' ? 'good' : s.status === 'disputed' ? 'bad' : 'warn'} text={word(STATUS, String(s.status), isAr)} />
        {s.status === 'proposed' && <button type="button" className="app-secondary" disabled={busy} onClick={() => void act(() => api.depositAction('approve', { id: s.id }), reload)}>{t('اعتماد', 'Approve')}</button>}
        {['proposed', 'approved'].includes(String(s.status)) && <button type="button" className="app-secondary" onClick={() => setMode({ id: String(s.id), kind: 'dispute' })}>{t('اعتراض المستأجر', 'Tenant disputes')}</button>}
        {s.status === 'approved' && <button type="button" className="app-secondary" onClick={() => setMode({ id: String(s.id), kind: 'settle' })}>{t('تسجيل الرد', 'Record the refund')}</button>}
        {['proposed', 'approved', 'disputed'].includes(String(s.status)) && <button type="button" className="app-secondary" onClick={() => setMode({ id: String(s.id), kind: 'cancel' })}>{t('إلغاء', 'Cancel')}</button>}
      </div>
      <ul>{((s.deductions as Row[]) ?? []).map((d, i) => <li key={i}>− {sar(d.amount, isAr)} · {text(d.reason)}</li>)}</ul>
      {s.dispute_reason ? <p className="text-red-700">{text(s.dispute_reason)}</p> : null}
    </li>)}</ul>
    {mode && <ReasonForm label={mode.kind === 'settle' ? t('مرجع تحويل الرد', 'The refund transfer\'s reference') : t('السبب', 'Reason')} action={t('تأكيد', 'Confirm')} onClose={() => setMode(null)}
      onSubmit={async (v) => { await api.depositAction(mode.kind, mode.kind === 'settle' ? { id: mode.id, reference: v } : { id: mode.id, reason: v }); setMode(null); await reload(); }} />}
    <Refusal text={actError} />
  </Section>;
}

function DepositProposal({ onDone }: { onDone: () => Promise<void> }) {
  const t = useT();
  const api = useContext(PmApiContext);
  const leasing = usePmLoad((a) => a.leasing({ closed: 'true' }), []);
  const [lease, setLease] = useState('');
  const [rows, setRows] = useState<Array<{ reason: string; amount: string; file: File | null }>>([]);
  const { busy, error, act } = useAct();
  const ended = (leasing.data?.leases ?? []).filter((l) => ['ended', 'terminated'].includes(String(l.status)) && l.moved_out_at);
  return <form className="space-y-2 rounded-lg bg-cream/40 p-2" onSubmit={(e) => { e.preventDefault();
    void act(async () => {
      const deductions = [];
      for (const r of rows) deductions.push({ reason: r.reason, amount: r.amount, evidence: r.file ? [await api.upload(r.file)] : [] });
      await api.depositAction('propose', { lease_id: lease, deductions });
    }, onDone); }}>
    <select className="form-input text-xs" value={lease} onChange={(e) => setLease(e.target.value)} required>
      <option value="">{t('العقد بعد الخروج', 'The lease, after move-out')}</option>{ended.map((l) => <option key={String(l.id)} value={String(l.id)}>{text(l.number)} · {text(l.unit)}</option>)}
    </select>
    {rows.map((r, i) => <div key={i} className="flex flex-wrap items-end gap-2">
      <input className="form-input text-xs" placeholder={t('السبب', 'Reason')} value={r.reason} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, reason: e.target.value } : x)))} required />
      <input className="form-input w-28 text-xs" placeholder={t('المبلغ', 'Amount')} inputMode="decimal" value={r.amount} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))} required />
      <label className="app-secondary cursor-pointer"><Upload size={13} />{r.file ? r.file.name : t('الدليل', 'Evidence')}
        <input type="file" accept="image/*,application/pdf" className="hidden" onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, file: e.target.files?.[0] ?? null } : x)))} /></label>
    </div>)}
    <div className="flex gap-2"><button type="button" className="app-secondary" onClick={() => setRows([...rows, { reason: '', amount: '', file: null }])}><Plus size={13} />{t('خصم', 'Deduction')}</button>
      <button type="submit" className="app-secondary" disabled={busy}>{t('اقتراح التسوية', 'Propose the settlement')}</button></div>
    <Refusal text={error} />
  </form>;
}

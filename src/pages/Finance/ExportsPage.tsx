/**
 * Finance → «التصدير والمطابقة»: approved bills leave for the accounting system as a file in the
 * company's layout, built here and saved through the normal upload; exporting the same bills again
 * returns the same batch. The accounting system's bill numbers come back typed or imported from its file,
 * and the reconcile lists show what is stuck between the steps.
 */
import { useState } from 'react';
import { Download, FileUp, Upload } from 'lucide-react';
import type { BillRow, ExportBatch, ImportResult } from '@/lib/finance/api';
import { exportFile, readPostingsFile } from '@/lib/finance/exportFile';
import { BILL_STATUS, finError, word } from '@/lib/finance/labels';
import { money } from '@/lib/finance/money';
import { Empty, Field, Heading, Loading, Note, Pill, Refusal, Section, day, nameOf, riyadhToday, useAct, useFinApi, useFinLoad, useIsAr, useT } from './parts';

function PostingForm({ bill, onDone }: { bill: BillRow; onDone: () => Promise<void> }) {
  const api = useFinApi(); const t = useT();
  const [number, setNumber] = useState('');
  const [date, setDate] = useState(riyadhToday());
  const [flag, setFlag] = useState(false);
  const { busy, error, act } = useAct();
  return <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => {
    e.preventDefault();
    void act(async () => { const r = await api.recordPosting(bill.id, number, date); setFlag(!!r.in_closed_period); }, onDone);
  }}>
    <Field label={t('رقم الفاتورة في النظام المحاسبي', 'Accounting system\'s bill number')}><input className="form-input w-44 text-xs" value={number} maxLength={60} onChange={(e) => setNumber(e.target.value)} required /></Field>
    <Field label={t('تاريخ الترحيل', 'Posting date')}><input type="date" className="form-input text-xs" value={date} max={riyadhToday()} onChange={(e) => setDate(e.target.value)} required /></Field>
    <button type="submit" className="app-secondary" disabled={busy}>{t('تسجيل', 'Record')}</button>
    {flag && <Pill tone="warn" text={t('تاريخ في فترة مقفلة', 'Date in the closed period')} />}
    {error && <p role="alert" className="w-full text-xs text-red-700">{error}</p>}
  </form>;
}

function ImportForm({ onDone }: { onDone: () => Promise<void> }) {
  const api = useFinApi(); const t = useT(); const isAr = useIsAr();
  const [result, setResult] = useState<ImportResult | null>(null);
  const { busy, error, act } = useAct();
  return <div className="space-y-2">
    <label className="app-secondary inline-flex cursor-pointer items-center gap-1">
      <FileUp size={14} />{t('استيراد ملف الأرقام', 'Import the numbers file')}
      <input type="file" className="hidden" accept=".csv,.xlsx,.xls" onChange={(e) => {
        const f = e.target.files?.[0]; e.target.value = '';
        if (!f) return;
        void act(async () => {
          const rows = await readPostingsFile(f);
          const fileId = await api.upload(f);
          setResult(await api.importPostings(rows, fileId));
        }, onDone);
      }} disabled={busy} />
    </label>
    <p className="text-[11px] text-charcoal/60">{t('يحتاج الملف أعمدة: Reference (مرجع وصل FB-…)، ورقم الفاتورة في النظام المحاسبي، وتاريخ الترحيل.', 'The file needs columns: Reference (the Wassel FB-… reference), the accounting system\'s number, and the posting date.')}</p>
    <Refusal text={error} />
    {result && <ul className="space-y-0.5 text-xs">{result.rows.map((r) => <li key={r.row} className="flex flex-wrap gap-2">
      <span>{t('صف', 'Row')} {r.row} · {r.reference}</span>
      <Pill tone={r.result === 'refused' ? 'bad' : r.result === 'posted' ? 'good' : 'quiet'} text={r.result === 'posted' ? t('رُحّلت', 'Posted') : r.result === 'repeated' ? t('مسجّلة من قبل', 'Already recorded') : t('مرفوض', 'Refused')} />
      {r.code && <span className="text-red-700">{finError(new Error(`${r.code}:`), isAr)}</span>}
      {r.in_closed_period && <Pill tone="warn" text={t('فترة مقفلة', 'Closed period')} />}
    </li>)}</ul>}
  </div>;
}

function BatchCard({ e }: { e: ExportBatch }) {
  const api = useFinApi(); const t = useT(); const isAr = useIsAr();
  return <li className="space-y-1 rounded-lg border border-[#e3ccb866] p-2 text-xs">
    <div className="flex flex-wrap items-center gap-2"><strong>{e.ref}</strong><span>{day(e.created_at, isAr)}</span><span>{e.row_count} {t('فاتورة', e.row_count === 1 ? 'bill' : 'bills')}</span>
      <Pill text={`${t('التنسيق', 'Layout')} v${e.layout_version} · ${e.layout.file_type.toUpperCase()}`} />
      <span className="ms-auto tabular-nums">{money(e.totals.total, isAr)}</span></div>
    <div className="flex flex-wrap gap-1">{e.bills.map((b) => <Pill key={b.id} tone={b.posted ? 'good' : 'warn'} text={`${b.ref} · ${b.posted ? t('مرحّلة', 'posted') : t('بلا رقم', 'no number')}`} />)}</div>
    <button type="button" className="app-secondary" onClick={() => void api.openFile(e.file_id)}><Download size={14} />{e.file_name ?? t('الملف', 'File')}</button>
  </li>;
}

export default function ExportsPage() {
  const api = useFinApi(); const t = useT(); const isAr = useIsAr();
  const cands = useFinLoad((a) => a.exportCandidates().catch((e) => { if (String(e?.message ?? '').startsWith('permission_required')) return null; throw e; }), []);
  const rec = useFinLoad((a) => a.reconcile(), []);
  const [chosen, setChosen] = useState<string[]>([]);
  const [made, setMade] = useState<ExportBatch | null>(null);
  const { busy, error, act } = useAct();
  const reload = async () => { await cands.reload(); await rec.reload(); };
  const toggle = (id: string) => setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));
  const run = () => act(async () => {
    const prep = await api.prepareExport(chosen);
    if (prep.existing) { setMade(prep.existing); return; }
    const file = await exportFile(prep.rows ?? [], prep.layout!, riyadhToday());
    const fileId = await api.upload(file);
    setMade(await api.recordExport(chosen, prep.layout!.version, fileId, file.name));
    setChosen([]);
  }, reload);
  const r = rec.data;
  return <section className="space-y-4" aria-label={t('التصدير والمطابقة', 'Exports & reconcile')}>
    <Heading eyebrow={t('المالية', 'FINANCE')} title={t('التصدير والمطابقة', 'Exports & reconcile')}
      text={t('تُصدَّر الفواتير المعتمدة إلى النظام المحاسبي ملفاً بتنسيق الشركة، ويعود رقم كل فاتورة فيه؛ هذا الرقم وحده يجعل التكلفة مرحّلة.', 'Approved bills go to the accounting system as a file in the company\'s layout, and each bill\'s number there comes back; only that number makes a cost posted.')}
      onReload={() => void reload()} loading={cands.loading || rec.loading} />
    <Refusal text={cands.error || rec.error} />
    {cands.data && <Section title={t('فواتير معتمدة للتصدير', 'Approved bills to export')}
      actions={<span className="text-[11px] text-charcoal/60">{t('التنسيق', 'Layout')} v{cands.data.layout.version} · {cands.data.layout.file_type.toUpperCase()} · {cands.data.layout.date_format}</span>}>
      {cands.data.bills.length === 0 ? <Empty text={t('لا فواتير معتمدة تنتظر التصدير.', 'No approved bills waiting to be exported.')} /> : <>
        <ul className="grid gap-1 md:grid-cols-2">{cands.data.bills.map((b) => <li key={b.id}>
          <label className="flex items-center gap-2 rounded-lg border border-[#e3ccb866] p-2 text-xs">
            <input type="checkbox" checked={chosen.includes(b.id)} onChange={() => toggle(b.id)} />
            <strong>{b.ref}</strong><span className="min-w-0 truncate">{nameOf(b.supplier, isAr)} · {b.bill_number}</span>
            <span className="ms-auto tabular-nums">{money(b.amount?.total, isAr)}</span>
          </label></li>)}</ul>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="app-secondary" onClick={() => setChosen(chosen.length === cands.data!.bills.length ? [] : cands.data!.bills.map((b) => b.id))}>
            {chosen.length === cands.data.bills.length ? t('إلغاء الاختيار', 'Clear') : t('اختيار الكل', 'Choose all')}</button>
          <button type="button" className="app-button" disabled={busy || chosen.length === 0 || !cands.data.can.run} onClick={() => void run()}><Upload size={14} />{t('إنشاء ملف التصدير', 'Make the export file')}</button>
        </div>
      </>}
      {made && <Note>{t('الدفعة', 'Batch')} {made.ref}: {made.row_count} {t('فاتورة', made.row_count === 1 ? 'bill' : 'bills')} · {money(made.totals.total, isAr)}.
        {' '}<button type="button" className="underline" onClick={() => void api.openFile(made.file_id)}>{t('تنزيل الملف', 'Download the file')}</button></Note>}
      <Refusal text={error} />
    </Section>}
    {r && <div className="grid gap-3 lg:grid-cols-2">
      <Section title={t('مصدّرة بلا رقم في النظام المحاسبي', 'Exported, no accounting number yet')}>
        {r.can.post && <ImportForm onDone={reload} />}
        {r.exported_not_posted.length === 0 ? <Empty text={t('لا شيء.', 'Nothing.')} /> : <ul className="space-y-2">{r.exported_not_posted.map((b) => <li key={b.id} className="space-y-1 rounded-lg border border-[#e3ccb866] p-2 text-xs">
          <div className="flex flex-wrap items-center gap-2"><strong>{b.ref}</strong><span>{nameOf(b.supplier, isAr)} · {b.bill_number}</span><Pill text={b.export} />
            <span className={b.days > 7 ? 'text-red-700' : 'text-charcoal/60'}>{b.days} {t('يوم', 'days')}</span><span className="ms-auto tabular-nums">{money(b.amount?.total, isAr)}</span></div>
          {r.can.post && <PostingForm bill={b} onDone={reload} />}
        </li>)}</ul>}
      </Section>
      <Section title={t('معتمدة لم تُصدَّر', 'Approved, not exported')}>
        {r.approved_not_exported.length === 0 ? <Empty text={t('لا شيء.', 'Nothing.')} /> : <ul className="space-y-2">{r.approved_not_exported.map((b) => <li key={b.id} className="space-y-1 rounded-lg border border-[#e3ccb866] p-2 text-xs">
          <div className="flex flex-wrap items-center gap-2"><strong>{b.ref}</strong><span>{nameOf(b.supplier, isAr)}</span><span className="ms-auto tabular-nums">{money(b.amount?.total, isAr)}</span></div>
          {r.can.post && <PostingForm bill={b} onDone={reload} />}
        </li>)}</ul>}
      </Section>
      <Section title={t('مرحّلة لم تُسدَّد', 'Posted, not paid')}>
        {r.posted_not_paid.length === 0 ? <Empty text={t('لا شيء.', 'Nothing.')} /> : <ul className="space-y-1 text-xs">{r.posted_not_paid.map((b) => <li key={b.id} className="flex flex-wrap gap-2">
          <strong>{b.ref}</strong><span>{nameOf(b.supplier, isAr)}</span><span>{b.accounting_number}</span><Pill text={word(BILL_STATUS, b.status, isAr)} />
          <span className="ms-auto tabular-nums">{t('المتبقي', 'Outstanding')} {money(b.outstanding, isAr)}</span></li>)}</ul>}
      </Section>
      <Section title={t('تنبيهات المطابقة', 'Reconcile alerts')}>
        <p className="text-xs">{t('مقفل حتى', 'Closed until')}: {r.closed_until ? day(r.closed_until, isAr) : t('لا فترة مقفلة', 'no closed period')}</p>
        {r.closed_period_postings.length > 0 && <div className="space-y-1"><p className="text-xs font-semibold">{t('ترحيلات بتاريخ في فترة مقفلة (لا يُغيَّر التاريخ)', 'Postings dated in the closed period (the date is never moved)')}</p>
          <ul className="space-y-0.5 text-xs">{r.closed_period_postings.map((p) => <li key={p.bill.id}>{p.bill.ref} · {p.accounting_number} · {day(p.posting_date, isAr)}</li>)}</ul></div>}
        {r.payments_without_evidence.length > 0 && <div className="space-y-1"><p className="text-xs font-semibold">{t('مدفوعات بلا ملف إثبات', 'Payments without an evidence file')}</p>
          <ul className="space-y-0.5 text-xs">{r.payments_without_evidence.map((p) => <li key={p.payment_id}>{p.bill.ref} · {p.reference} · {money(p.amount, isAr)}</li>)}</ul></div>}
        {r.deliveries_not_billed.length > 0 && <div className="space-y-1"><p className="text-xs font-semibold">{t('استلامات بلا فاتورة', 'Deliveries with no bill')}</p>
          <ul className="space-y-0.5 text-xs">{r.deliveries_not_billed.map((d) => <li key={d.handoff_id}>{d.order_number ?? d.order_id} · {day(d.opened_at, isAr)}</li>)}</ul></div>}
        {r.closed_period_postings.length + r.payments_without_evidence.length + r.deliveries_not_billed.length === 0 && <Empty text={t('لا تنبيهات.', 'No alerts.')} />}
      </Section>
    </div>}
    {cands.data && cands.data.exports.length > 0 && <Section title={t('دفعات التصدير', 'Export batches')}>
      <ul className="grid gap-2 md:grid-cols-2">{cands.data.exports.map((e) => <BatchCard key={e.id} e={e} />)}</ul>
    </Section>}
    {!cands.data && !rec.data && !cands.error && !rec.error && <Loading />}
  </section>;
}

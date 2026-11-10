/**
 * HR → «مدخلات الرواتب»: at the end of a month HR freezes a pay-input pack (hr.paypacks.prepare)
 * and its export, and the payroll reviewer (hr.paypacks.receive), someone other than who froze it,
 * accepts or rejects it with a reference. Pay itself is worked out outside the app. Freezing the
 * same month twice with nothing changed is the same revision; a received pack never changes, and a
 * later change goes into a linked adjustment carrying only what moved.
 */
import { useContext, useState } from 'react';
import { Download, Snowflake } from 'lucide-react';
import { HrApiContext, requestKey, type HrApi, type Row } from '@/lib/hr/api';
import { PACK_KIND, PACK_STATUS, word } from '@/lib/hr/labels';
import { dayText, minutesText, moneyText, momentText, monthText, numberText, previousMonth, riyadhMonth } from '@/lib/hr/format';
import { packCsv, packFileName } from '@/lib/hr/packExport';
import { hrError } from '@/lib/hr/errors';
import { Empty, Field, FileLink, Heading, Loading, Note, OwnersNote, Pill, Refusal, Section, personName, text, useAct, useHrLoad, useIsAr, useT } from './parts';

export default function PayPage() {
  const t = useT();
  const isAr = useIsAr();
  const { data, error, loading, reload } = useHrLoad((a) => a.packs(), []);
  const [open, setOpen] = useState<string | null>(null);
  return <section className="space-y-4" aria-label={t('مدخلات الرواتب', 'Pay inputs')}>
    <Heading title={t('مدخلات الرواتب', 'Pay inputs')} text={t('حزمة مجمّدة لكل شهر يستلمها مراجع الرواتب؛ يُحسب الراتب نفسه خارج التطبيق.',
      'A frozen pack per month that the payroll reviewer receives; pay itself is worked out outside the app.')} onReload={() => void reload()} loading={loading} />
    {data?.can.prepare && <FreezeForm onDone={(id) => { void reload(); setOpen(id); }} />}
    <Refusal text={error} />
    {!data && !error && <Loading />}
    {data && data.packs.length === 0 && <Empty text={t('لم تُجمَّد أي حزمة بعد.', 'No pack has been frozen yet.')} />}
    <ul className="grid gap-2">{data?.packs.map((p) => <li key={p.id} className="min-w-0 rounded-xl border border-[#e3ccb866] bg-white p-3">
      <button type="button" className="flex w-full flex-wrap items-center gap-2 text-start text-sm" onClick={() => setOpen(open === p.id ? null : p.id)} aria-expanded={open === p.id}>
        <strong className="text-[#6B4226]">{monthText(p.period, isAr)} · {t('المراجعة', 'revision')} {numberText(p.revision, isAr)}</strong>
        <Pill tone={p.kind === 'adjustment' ? 'info' : 'quiet'} text={word(PACK_KIND, p.kind, isAr)} />
        <Pill tone={p.status === 'accepted' ? 'good' : p.status === 'frozen' ? 'warn' : p.status === 'rejected' ? 'bad' : 'quiet'} text={word(PACK_STATUS, p.status, isAr)} />
        <span className="text-xs text-charcoal/60">{isAr ? `الأسطر: ${numberText(p.row_count, true)}` : `${p.row_count} ${p.row_count === 1 ? 'row' : 'rows'}`}</span>
        {p.warnings.includes('items_waiting') && <Pill tone="warn" text={t('فيها بنود لم يُبت فيها', 'Has undecided items')} />}
      </button>
      {open === p.id && <PackPanel id={p.id} onChanged={() => void reload()} />}
    </li>)}</ul>
    <OwnersNote />
  </section>;
}

/** Freezes a month, then builds its export and attaches it, so the reviewer receives both. */
function FreezeForm({ onDone }: { onDone: (id: string) => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(HrApiContext);
  const this_ = riyadhMonth();
  const [period, setPeriod] = useState(previousMonth(this_));
  const [message, setMessage] = useState('');
  const [key, setKey] = useState(requestKey);
  const { busy, error, act } = useAct();
  return <Section title={t('تجميد شهر', 'Freeze a month')}>
    <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => {
      e.preventDefault(); setMessage('');
      void act(async () => {
        const p = await api.packFreeze(period, key);
        setKey(requestKey());
        if (p.nothing_changed) setMessage(t('لا شيء تغيّر منذ آخر حزمة مستلمة لهذا الشهر.', 'Nothing changed since the last received pack of this month.'));
        else if (p.repeated) setMessage(t('لم يتغير شيء: هذه المراجعة نفسها.', 'Nothing changed: this is the same revision.'));
        if (p.status === 'frozen' && !p.export_file_id) await attachExport(api, p.id, isAr);
        onDone(p.id);
      });
    }}>
      <Field label={t('الشهر', 'Month')}><input type="month" className="form-input text-xs" value={period} max={this_} onChange={(e) => setPeriod(e.target.value)} required /></Field>
      <button type="submit" className="app-secondary" disabled={busy}><Snowflake size={13} />{t('تجميد وتصدير', 'Freeze and export')}</button>
    </form>
    {message && <Note>{message}</Note>}
    <Refusal text={error} />
    <p className="text-[11px] text-charcoal/60">{t('تحمل الحزمة الراتب والبدلات وأيام الإجازة حسب الأجر والساعات المعتمدة، دون الحساب البنكي أو الهوية.',
      'The pack carries salary and allowances, leave days by pay and approved hours, never bank or ID details.')}</p>
  </Section>;
}

async function attachExport(api: HrApi, id: string, isAr: boolean): Promise<void> {
  const full = await api.pack(id);
  const csv = packCsv(full, isAr);
  const file = new File([csv], packFileName(full), { type: 'text/csv' });
  const fid = await api.upload(file, 'pack');
  await api.packExport(id, fid);
}

function PackPanel({ id, onChanged }: { id: string; onChanged: () => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(HrApiContext);
  const { data: p, error, reload } = useHrLoad((a) => a.pack(id), [id]);
  const [outcome, setOutcome] = useState<'accepted' | 'rejected'>('accepted');
  const [ref, setRef] = useState('');
  const [note, setNote] = useState('');
  const [exportError, setExportError] = useState('');
  const { busy, error: actError, act } = useAct();
  if (error) return <Refusal text={error} />;
  if (!p) return <Loading />;
  const rows = (p.rows ?? []) as Row[];
  const totals = p.totals ?? {};
  return <div className="mt-3 space-y-3 border-t border-[#e3ccb866] pt-3 text-sm">
    <div className="grid gap-1 text-xs sm:grid-cols-3">
      <p>{t('جمّدها', 'Frozen by')}: <strong>{personName(p.frozen_by as Row | null, isAr)}</strong> · {momentText(p.frozen_at, isAr)}</p>
      {p.adjusts && <p>{t('تسوية للمراجعة', 'Adjusts revision')} <strong>{numberText(p.adjusts.revision, isAr)}</strong></p>}
      <p>{t('الموظفون', 'People')}: <strong>{numberText(Number(totals.people ?? 0), isAr)}</strong> · {t('منضمون', 'joined')} {numberText(Number(totals.joined ?? 0), isAr)} · {t('مغادرون', 'leaving')} {numberText(Number(totals.leaving ?? 0), isAr)}</p>
      {p.received_by && <p className="sm:col-span-3">{word(PACK_STATUS, p.status, isAr)} · {personName(p.received_by, isAr)} · {momentText(p.received_at, isAr)} · {t('المرجع', 'Reference')} <strong dir="ltr">{text(p.receipt_reference)}</strong>{p.receipt_note ? ` · «${p.receipt_note}»` : ''}</p>}
    </div>
    <div className="flex flex-wrap items-center gap-2">
      {p.export_file_id ? <FileLink fileId={p.export_file_id} name={p.export_name ?? packFileName(p)} />
        : <span className="text-xs text-amber-800">{t('لا ملف تصدير بعد.', 'No export yet.')}</span>}
      {p.can.export && <button type="button" className="app-secondary" onClick={async () => {
        setExportError('');
        try { await attachExport(api, p.id, isAr); await reload(); onChanged(); } catch (e) { setExportError(hrError(e, isAr)); }
      }}><Download size={13} />{p.export_file_id ? t('إعادة بناء التصدير', 'Build the export again') : t('بناء التصدير', 'Build the export')}</button>}
    </div>
    <Refusal text={exportError} />
    <div className="overflow-x-auto">
      <table className="min-w-full text-[11px]">
        <thead><tr className="text-start text-charcoal/60">
          {[t('الموظف', 'Employee'), t('الفترة', 'Period'), t('الراتب', 'Salary'), t('البدلات', 'Allowances'), t('سنوية', 'Annual'), t('بأجر', 'Paid'), t('¾ أجر', '¾ pay'),
            t('بدون أجر', 'Unpaid'), t('ساعات', 'Hours'), t('إضافي', 'Overtime'), t('ينتظر', 'Waiting')].map((h) => <th key={h} className="p-1 text-start font-normal">{h}</th>)}
        </tr></thead>
        <tbody>{rows.map((r) => { const w = (r.waiting ?? {}) as Row; const waiting = Number(w.leave ?? 0) + Number(w.time ?? 0) + Number(w.corrections ?? 0);
          return <tr key={String(r.employee_id)} className={`border-t border-[#e3ccb833] ${r.removed ? 'line-through text-charcoal/50' : ''}`}>
            <td className="p-1"><strong>{personName(r, isAr)}</strong> <span className="text-charcoal/60">{text(r.employee_number)}</span>
              {r.final ? <> <Pill tone="warn" text={t('آخر شهر', 'Final month')} /></> : null}{r.previous ? <> <Pill tone="info" text={t('تغيّر', 'Changed')} /></> : null}</td>
            <td className="p-1">{r.from ? `${dayText(String(r.from), isAr)} – ${dayText(String(r.to), isAr)}` : '—'}</td>
            <td className="p-1 whitespace-nowrap">{moneyText(text(r.basic_salary), isAr)}</td><td className="p-1 whitespace-nowrap">{moneyText(text(r.allowances_total), isAr)}</td>
            <td className="p-1">{numberText(Number(r.annual_leave_days ?? 0), isAr)}</td><td className="p-1">{numberText(Number(r.paid_leave_days ?? 0), isAr)}</td>
            <td className="p-1">{numberText(Number(r.three_quarter_pay_days ?? 0), isAr)}</td><td className="p-1">{numberText(Number(r.unpaid_days ?? 0), isAr)}</td>
            <td className="p-1">{minutesText(Number(r.worked_minutes ?? 0), isAr)}</td><td className="p-1">{minutesText(Number(r.overtime_minutes ?? 0), isAr)}</td>
            <td className={`p-1 ${waiting ? 'text-amber-800' : ''}`}>{numberText(waiting, isAr)}</td>
          </tr>; })}</tbody>
      </table>
    </div>
    {p.can.receive && <form className="grid gap-2 rounded-lg bg-cream/40 p-2 sm:grid-cols-3" onSubmit={(e) => {
      e.preventDefault(); void act(() => api.packReceive(p.id, outcome, ref, note || null), async () => { await reload(); onChanged(); });
    }}>
      <Field label={t('الاستلام', 'Receipt')}><select className="form-input text-xs" value={outcome} onChange={(e) => setOutcome(e.target.value as 'accepted' | 'rejected')}>
        <option value="accepted">{t('قبول', 'Accept')}</option><option value="rejected">{t('رفض', 'Reject')}</option></select></Field>
      <Field label={t('مرجع الرواتب', 'Payroll reference')}><input className="form-input text-xs" dir="ltr" value={ref} onChange={(e) => setRef(e.target.value)} required /></Field>
      <Field label={outcome === 'rejected' ? t('ما الخطأ؟', 'What is wrong?') : t('ملاحظة', 'Note')}><input className="form-input text-xs" value={note} onChange={(e) => setNote(e.target.value)} required={outcome === 'rejected'} /></Field>
      <div className="sm:col-span-3"><button type="submit" className="app-secondary" disabled={busy}>{t('تسجيل الاستلام', 'Record the receipt')}</button></div>
    </form>}
    {p.status === 'frozen' && !p.can.receive && <p className="text-[11px] text-charcoal/60">{t('يسجّل الاستلام مراجع الرواتب، وهو غير من جمّد الحزمة.', 'The payroll reviewer, someone other than who froze it, records the receipt.')}</p>}
    <Refusal text={actError} />
  </div>;
}

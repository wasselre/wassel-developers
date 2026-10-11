/**
 * The board's "Requests for a salesperson" card (docs/manychat-signals.md):
 * how many customers asked for a salesperson in ManyChat in the range, the
 * share answered by a person within the official WhatsApp rule's deadline,
 * the median reply time, and who replied — per person and per project, with
 * late and waiting requests listed. Computed by alk_sales_requests_report
 * with sales visibility (managers see everyone, others their own).
 */
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowUpRight } from 'lucide-react';
import Modal from '@/components/ui/Modal';
import { manychatSignalsApi, type ManyChatSignalsApi, type SalesRequestsReport } from '@/lib/manychatSignals/client';

export default function SalesRequestsCard({ from, to, isAr, timeZone, api = manychatSignalsApi }: {
  from: string; to: string; isAr: boolean; timeZone: string; api?: ManyChatSignalsApi;
}) {
  const navigate = useNavigate();
  const [report, setReport] = useState<SalesRequestsReport | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let live = true;
    setError('');
    api.report(from, to).then((r) => { if (live) setReport(r); }).catch((e: unknown) => { if (live) setError(e instanceof Error ? e.message : String(e)); });
    return () => { live = false; };
  }, [api, from, to]);
  const t = (en: string, ar: string) => (isAr ? ar : en);
  const n = (v: number | null | undefined) => (v ?? 0).toLocaleString(isAr ? 'ar-SA' : 'en-GB');
  const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(isAr ? 'ar-SA' : 'en-GB', { timeZone, dateStyle: 'short', timeStyle: 'short' }) : '—');
  if (error) return <div className="lz-card" role="alert"><h3><span>{t('Requests for a salesperson', 'طلبات موظف مبيعات')}</span></h3><span className="lz-standard">{error}</span></div>;
  if (!report) return null;
  const pct = report.measured ? Math.round((report.on_time / report.measured) * 100) : null;
  const ok = pct === null ? null : pct >= report.target_pct;
  return <>
    <button type="button" className="lz-card" onClick={() => setOpen(true)}>
      <h3><span>{t('Requests for a salesperson (ManyChat)', 'طلبات موظف مبيعات (ManyChat)')}</span>
        {ok === null ? null : ok ? <span className="lz-pill lz-ok">{t('Meets', 'ضمن المعيار')}</span> : <span className="lz-pill lz-below">{t('Below', 'دون المعيار')}</span>}</h3>
      <span className={`lz-actual ${pct === null ? 'lz-nodata' : ''}`}>{pct === null ? t('No requests yet', 'لا طلبات بعد') : `${pct}%`}</span>
      <span className="lz-standard">{t(`Standard: ${report.target_pct}% replied by a person on time (official WhatsApp rule)`, `المعيار: ${report.target_pct}٪ يرد عليها شخص في الوقت (قاعدة واتساب الرسمي)`)}</span>
      <span className="lz-facts">
        <span className="lz-fact">{t(`${n(report.count)} requests`, `${n(report.count)} طلب`)}</span>
        <span className="lz-fact">{t(`${n(report.on_time)}/${n(report.measured)} on time`, `${n(report.on_time)}/${n(report.measured)} في الوقت`)}</span>
        {report.median_minutes != null && <span className="lz-fact">{t(`Median ${report.median_minutes} min`, `الوسيط ${report.median_minutes} دقيقة`)}</span>}
        <span className={`lz-fact ${report.waiting ? 'lz-bad' : ''}`}>{t(`Waiting ${n(report.waiting)}`, `بانتظار الرد ${n(report.waiting)}`)}</span>
      </span>
    </button>
    {open && <Modal open onClose={() => setOpen(false)} title={t('Requests for a salesperson', 'طلبات موظف مبيعات')} maxWidth="max-w-3xl">
      <div className="lz-scope lz-list" dir={isAr ? 'rtl' : 'ltr'}>
        {!!report.by_person.length && <table className="lz-table mb-3"><thead><tr><th>{t('Person', 'الشخص')}</th><th>{t('Requests', 'الطلبات')}</th><th>{t('On time', 'في الوقت')}</th><th>{t('Median', 'الوسيط')}</th></tr></thead>
          <tbody>{report.by_person.map((p) => <tr key={p.user_id ?? 'none'}><td>{p.name ?? t('Unassigned', 'بلا مسؤول')}</td><td>{n(p.count)}</td><td>{n(p.on_time)}</td><td>{p.median_minutes == null ? '—' : t(`${p.median_minutes} min`, `${p.median_minutes} دقيقة`)}</td></tr>)}</tbody></table>}
        {!!report.by_project.length && <table className="lz-table mb-3"><thead><tr><th>{t('Project', 'المشروع')}</th><th>{t('Requests', 'الطلبات')}</th><th>{t('On time', 'في الوقت')}</th></tr></thead>
          <tbody>{report.by_project.map((p) => <tr key={p.project_id ?? 'none'}><td>{p.name ?? t('Unknown project', 'مشروع غير معروف')}</td><td>{n(p.count)}</td><td>{n(p.on_time)}</td></tr>)}</tbody></table>}
        {!report.late.length ? <p>{t('No late or waiting request.', 'لا طلبات متأخرة أو بانتظار الرد.')}</p> : report.late.map((r) => (
          <div key={r.id} className="lz-row"><span><strong>{r.client_name ?? '—'}</strong>
            <small>{t('Asked ', 'طلب ')}{when(r.requested_at)} · {t('due ', 'المهلة ')}{when(r.due_at)} · {r.first_reply_at ? t(`replied ${when(r.first_reply_at)}`, `رُد ${when(r.first_reply_at)}`) : t('not answered yet', 'لم يُرد بعد')}{r.person ? ` · ${r.person}` : ''}</small></span>
            {(r.task_id || r.client_id) && <button type="button" className="alk-secondary" aria-label={t('Open', 'فتح')}
              onClick={() => navigate(r.task_id ? `/model/followups/${r.task_id}` : `/model/clients/${r.client_id}`)}><ArrowUpRight size={15} /></button>}
          </div>))}
      </div>
    </Modal>}
  </>;
}

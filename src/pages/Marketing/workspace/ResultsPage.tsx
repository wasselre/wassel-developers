import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useHas } from '@/lib/access/useAccess';
import { riyadhDay } from '@/lib/deals/deals';
import { moneyText, periodEndingToday } from '@/lib/campaignResults/format';
import type { CostReport } from '@/lib/campaignResults/client';
import { useStudio } from '../StudioWorkspace';
import { CostPerReservation } from '../paidAds/CostPerReservation';
import { explain } from './api';
import { useWorkspace } from './context';
import { resultsByProject, type ProjectResult } from './results';

const PERIODS = [30, 90, 180];
const n = (ar: boolean, v: number) => new Intl.NumberFormat(ar ? 'ar-SA' : 'en-SA').format(v);

/** /m/results: per project, what the campaigns brought, read from the cost per reservation report. */
export function ResultsPage() {
  const s = useStudio();
  const w = useWorkspace();
  const canReport = useHas('marketing', 'campaigns.cost_report');
  const [days, setDays] = useState(90);
  const [report, setReport] = useState<CostReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { text, ar, data } = s;
  const period = useMemo(() => periodEndingToday(days, riyadhDay(new Date())), [days]);
  useEffect(() => {
    if (!canReport) return;
    let active = true;
    setReport(null);
    w.costReport.report(period.from, period.to, 'last')
      .then((r) => { if (active) { setReport(r); setError(null); } })
      .catch((e) => { console.error('[marketing] results', e); if (active) setError(explain(e, ar)); });
    return () => { active = false; };
  }, [w.costReport, period, canReport, ar]);

  const projectOf = (campaignId: string) => data.campaigns.find((c) => c.id === campaignId)?.project_id ?? null;
  const rows = report ? resultsByProject(report, projectOf).filter((r) => !s.project || r.project_id === s.project) : [];
  const spendCell = (r: ProjectResult) => r.spend_status === 'unknown' ? text('غير معروف', 'Unknown')
    : r.spend_status === 'partial' ? text(`على الأقل ${moneyText(r.spend, report?.currency ?? null, true)}`, `At least ${moneyText(r.spend, report?.currency ?? null, false)}`)
      : moneyText(r.spend, report?.currency ?? null, ar);

  return (
    <div className="mw-page">
      <div className="mw-section-head">
        <h1>{text('النتائج', 'Results')}</h1>
        <p className="app-muted">{text(
          'كل رقم هنا من سجلات المبيعات: من وصل من الحملة، ومن زار، ومن وقّع حجزًا، ومن ألغى، ومن اشترى. الإنفاق من أرقام ميتا المستوردة؛ ما لم يُستورد يبقى غير معروف ولا يصبح صفرًا.',
          'Every number here comes from Sales records: who arrived from a campaign, who visited, who signed a reservation, who cancelled and who bought. Spend is Meta’s imported numbers; what was never imported stays unknown and never becomes zero.')}</p>
      </div>
      <div className="mw-periods" role="group" aria-label={text('الفترة', 'Period')}>
        {PERIODS.map((d) => <button key={d} className={`app-btn ${d === days ? 'primary' : ''}`} onClick={() => setDays(d)}>{text(`آخر ${n(true, d)} يومًا`, `Last ${d} days`)}</button>)}
      </div>
      {!canReport ? (
        <p className="app-notice">{text('رؤية تكلفة الحجز تحتاج صلاحية تقرير التكلفة. نتائج المنشورات متاحة في السوشال.', 'Seeing cost per reservation needs the cost report permission. Post results are under Social.')} <Link to="/m/social/results">{text('نتائج المنشورات', 'Post results')}</Link></p>
      ) : error ? <div className="app-notice danger" role="alert">{error}</div>
        : !report ? <p className="app-muted" role="status">{text('جارٍ التحميل…', 'Loading…')}</p> : (
          <>
            {report.coverage.state !== 'covered' && (
              <p className="app-notice" role="note">{report.coverage.state === 'never_imported'
                ? text('لم تُستورد أرقام ميتا لشركتك بعد: الإنفاق غير معروف، والعملاء والزيارات والحجوزات تُعدّ كاملة.', 'Meta’s numbers have never been imported for your company: spend is unknown, while clients, visits and reservations are counted in full.')
                : text(`أرقام ميتا مستوردة من ${report.coverage.covered_from ?? '—'} إلى ${report.coverage.covered_to ?? '—'} فقط، فالإنفاق جزئي.`, `Meta’s numbers are imported only from ${report.coverage.covered_from ?? '—'} to ${report.coverage.covered_to ?? '—'}, so spend is partial.`)}</p>
            )}
            {rows.length === 0 ? <p className="app-muted">{text('لا حملات لها نتائج في هذه الفترة.', 'No campaign has results in this period.')}</p> : (
              <div className="app-table-wrap">
                <table className="app-table">
                  <caption className="mw-sr">{text('النتائج حسب المشروع', 'Results by project')}</caption>
                  <thead><tr>
                    <th>{text('المشروع', 'Project')}</th><th>{text('وصلوا من الحملة', 'Arrived from a campaign')}</th><th>{text('زاروا', 'Visited')}</th>
                    <th>{text('حجوزات موقّعة', 'Signed reservations')}</th><th>{text('أُلغيت بعد التوقيع', 'Cancelled after signing')}</th><th>{text('بِيعت', 'Sold')}</th>
                    <th>{text('الإنفاق', 'Spend')}</th><th>{text('تكلفة الحجز الموقّع', 'Cost per signed reservation')}</th>
                  </tr></thead>
                  <tbody>{rows.map((r) => (
                    <tr key={r.project_id ?? 'none'}>
                      <th scope="row">{r.project_id ? <Link to={`/m/projects/${r.project_id}`}>{s.projectName(r.project_id)}</Link> : text('حملات ميتا بلا مشروع في التطبيق', 'Meta campaigns with no project in the app')}</th>
                      <td>{n(ar, r.arrivals)}</td><td>{n(ar, r.visits)}</td><td>{n(ar, r.signed)}</td><td>{n(ar, r.cancelled)}</td><td>{n(ar, r.sold)}</td>
                      <td>{spendCell(r)}</td>
                      <td>{r.cost_per_signed === null ? <span className="app-muted">{r.spend_status !== 'known' ? text('لا تُحسب: الإنفاق غير مكتمل', 'Not worked out: spend incomplete') : text('لا حجوزات موقّعة', 'No signed reservations')}</span> : moneyText(r.cost_per_signed, report.currency, ar)}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
            {report.unattributed.signed > 0 && <p className="app-muted">{text(`حجوزات موقّعة في الفترة لا ترتبط بأي حملة: ${n(true, report.unattributed.signed)}`, `Signed reservations in the period not linked to any campaign: ${report.unattributed.signed}`)}</p>}
            <details className="mw-history">
              <summary>{text('تفاصيل كل حملة، والحجوزات، والتصحيحات', 'Each campaign, its reservations and corrections')}</summary>
              <CostPerReservation days={days} />
            </details>
          </>
        )}
    </div>
  );
}

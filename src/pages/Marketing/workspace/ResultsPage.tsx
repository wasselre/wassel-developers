import { MarketingButton } from '../StandardControls';
import { MarketingPageTitle } from '../StandardControls';
import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useHas } from '@/lib/access/useAccess';
import { riyadhDay } from '@/lib/deals/deals';
import { moneyText, periodEndingToday } from '@/lib/campaignResults/format';
import type { CostReport } from '@/lib/campaignResults/client';
import { useStudio } from '../StudioWorkspace';
import { CostPerReservation } from '../paidAds/CostPerReservation';
import { coverageDay } from '@/lib/paidAds/coverage';
import { explain } from './api';
import { useCanOpen, useWorkspace } from './context';
import { resultsByProject, type ProjectResult } from './results';
import { createRequestOwner } from './requestIdentity';
import { displayNumber } from '../lib/displayNumber';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';

const PERIODS = [30, 90, 180];
const n = (_ar: boolean, v: unknown) => displayNumber(v);

/** /m/results: per project, what the campaigns brought, read from the cost per reservation report. */
export function ResultsPage() {
  const s = useStudio();
  const w = useWorkspace();
  const canReport = useHas('marketing', 'campaigns.cost_report');
  const [days, setDays] = useState(90);
  const [requests] = useState(() => createRequestOwner<string>());
  const [reportState, setReportState] = useState<{ key: string; report: CostReport } | null>(null);
  const [errorState, setErrorState] = useState<{ key: string; body: string } | null>(null);
  const canOpen = useCanOpen();
  const { text, ar, data } = s;
  const period = useMemo(() => periodEndingToday(days, riyadhDay(new Date())), [days]);
  const reportKey = `${period.from}\u0001${period.to}\u0001last`;
  const report = reportState?.key === reportKey ? reportState.report : null;
  const error = errorState?.key === reportKey ? errorState.body : '';
  const scopedCampaignIds = useMemo(() => s.project
    ? data.campaigns.filter((c) => c.project_id === s.project).map((c) => c.id)
    : undefined, [data.campaigns, s.project]);
  const load = useCallback(async () => {
    const ticket = requests.begin(reportKey);
    if (!ticket) return;
    setReportState(null); setErrorState(null);
    const outcome = await requests.run(ticket, () => w.costReport.report(period.from, period.to, 'last'));
    if (outcome.status === 'stale') return;
    if (outcome.status === 'error') { console.error('[marketing] results', outcome.error); setErrorState({ key: reportKey, body: explain(outcome.error, ar) }); return; }
    setReportState({ key: reportKey, report: outcome.value }); setErrorState(null);
  }, [requests, w.costReport, period, reportKey, ar]);
  useLayoutEffect(() => {
    requests.activate(reportKey);
    return () => requests.invalidate();
  }, [requests, reportKey]);
  useEffect(() => { if (canReport) void load(); }, [load, canReport]);

  const projectOf = (campaignId: string) => data.campaigns.find((c) => c.id === campaignId)?.project_id ?? null;
  const grouped = report ? resultsByProject(report, projectOf) : [];
  // Every project is listed, with or without campaign results; Meta campaigns with no app campaign come last.
  const quiet = data.projects.filter((p) => !grouped.some((r) => r.project_id === p.id));
  const rows = grouped.filter((r) => !s.project || r.project_id === s.project);
  const shownQuiet = quiet.filter((p) => !s.project || p.id === s.project);
  const unlinked = s.project ? undefined : grouped.find((r) => r.kind === 'unlinked');
  const count = (v: number | null) => (v === null ? <span className="app-muted" title={text('لا تُذكر لحملات ميتا غير المرتبطة', 'Not reported for unlinked Meta campaigns')}>—</span> : n(ar, v));
  const spendCell = (r: ProjectResult) => r.spend_status === 'unknown' ? text('غير معروف', 'Unknown')
    : r.spend_status === 'partial' ? text(`على الأقل ${moneyText(r.spend, report?.currency ?? null, true)}`, `At least ${moneyText(r.spend, report?.currency ?? null, false)}`)
      : moneyText(r.spend, report?.currency ?? null, ar);

  return (
    <div className="mw-page">
      <div className="mw-section-head">
        <MarketingPageTitle>{text('النتائج', 'Results')}</MarketingPageTitle>
        <p className="app-muted">{text(
          'كل رقم هنا من سجلات المبيعات: من وصل من الحملة، ومن زار، ومن وقّع حجزًا، ومن ألغى، ومن اشترى. الإنفاق من أرقام ميتا المستوردة؛ ما لم يُستورد يبقى غير معروف ولا يصبح صفرًا.',
          'Every number here comes from Sales records: who arrived from a campaign, who visited, who signed a reservation, who cancelled and who bought. Spend is Meta’s imported numbers; what was never imported stays unknown and never becomes zero.')}</p>
      </div>
      {/* The standard choice buttons: the open period is sand with an earth ring, never the main button's earth (B1.3, P1.2). */}
      <div className="mw-periods">
        <ChoiceButtons label={text('الفترة', 'Period')} value={String(days)} onChange={(v) => setDays(Number(v))}
          options={PERIODS.map((d) => ({ value: String(d), label: text(`آخر ${n(true, d)} يومًا`, `Last ${d} days`) }))} />
      </div>
      {!canReport ? (
        <p className="app-notice">{text('رؤية تكلفة الحجز تحتاج صلاحية تقرير التكلفة. نتائج المنشورات متاحة في هذا القسم.', 'Seeing cost per reservation needs the cost report permission. Post results are in this section.')} <Link to="/m/social/results">{text('نتائج المنشورات', 'Post results')}</Link></p>
      ) : error ? <div className="app-notice danger" role="alert">
        <p>{error}</p>
        <MarketingButton type="button" className="app-btn" onClick={() => void load()}>{text('أعد المحاولة', 'Try again')}</MarketingButton>
      </div>
        : !report ? <p className="app-muted" role="status">{text('جارٍ التحميل…', 'Loading…')}</p> : (
          <>
            {report.coverage.state !== 'covered' && (
              <p className="app-notice" role="note">{report.coverage.state === 'never_imported'
                ? text('لم تُستورد أرقام ميتا لشركتك بعد: الإنفاق غير معروف، والعملاء والزيارات والحجوزات تُعدّ كاملة.', 'Meta’s numbers have never been imported for your company: spend is unknown, while clients, visits and reservations are counted in full.')
                : text(`أرقام ميتا مستوردة من ${coverageDay(report.coverage.covered_from, true)} إلى ${coverageDay(report.coverage.covered_to, true)} فقط، فالإنفاق جزئي.`, `Meta’s numbers are imported only from ${coverageDay(report.coverage.covered_from, false)} to ${coverageDay(report.coverage.covered_to, false)}, so spend is partial.`)}</p>
            )}
            {rows.length === 0 && shownQuiet.length === 0 ? <p className="app-muted">{text('لا مشاريع ولا حملات بعد.', 'No projects or campaigns yet.')}</p> : (
              <div className="app-table-wrap">
                <table className="app-table">
                  <caption className="mw-sr">{text('النتائج حسب المشروع', 'Results by project')}</caption>
                  <thead><tr>
                    <th>{text('المشروع', 'Project')}</th><th>{text('وصلوا من الحملة', 'Arrived from a campaign')}</th><th>{text('زاروا', 'Visited')}</th>
                    <th>{text('حجوزات موقّعة', 'Signed reservations')}</th><th>{text('أُلغيت بعد التوقيع', 'Cancelled after signing')}</th><th>{text('بِيعت', 'Sold')}</th>
                    <th>{text('الإنفاق', 'Spend')}</th><th>{text('تكلفة الحجز الموقّع', 'Cost per signed reservation')}</th>
                  </tr></thead>
                  <tbody>{rows.map((r) => (
                    <tr key={r.project_id ?? r.kind}>
                      <th scope="row">{r.project_id ? (canOpen(`/m/projects/${r.project_id}`) ? <Link to={`/m/projects/${r.project_id}`}>{s.projectName(r.project_id)}</Link> : s.projectName(r.project_id))
                        : r.kind === 'no_project' ? text('حملات في التطبيق بلا مشروع', 'App campaigns with no project') : text('حملات في ميتا غير مربوطة بحملة في التطبيق', 'Meta campaigns not linked to an app campaign')}</th>
                      <td>{count(r.arrivals)}</td><td>{count(r.visits)}</td><td>{n(ar, r.signed)}</td><td>{count(r.cancelled)}</td><td>{count(r.sold)}</td>
                      <td>{spendCell(r)}</td>
                      <td>{r.cost_per_signed === null ? <span className="app-muted">{r.spend_status !== 'known' ? text('لا تُحسب: الإنفاق غير مكتمل', 'Not worked out: spend incomplete') : text('لا حجوزات موقّعة', 'No signed reservations')}</span> : moneyText(r.cost_per_signed, report.currency, ar)}</td>
                    </tr>
                  ))}
                  {shownQuiet.map((p) => (
                    <tr key={p.id}>
                      <th scope="row">{canOpen(`/m/projects/${p.id}`) ? <Link to={`/m/projects/${p.id}`}>{p.project_name}</Link> : p.project_name}</th>
                      <td colSpan={7} className="app-muted">{text('لا نتائج حملات في هذه الفترة', 'No campaign results in this period')}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
            {unlinked && (
              <p className="app-notice" role="note">{text('حملات ميتا التي لا تخص حملة في التطبيق تُذكر حجوزاتها الموقّعة فقط، ولا تُحسب تحت أي مشروع. اربطها بحملة في التطبيق لتظهر نتائجها كاملة تحت مشروعها.', 'Meta campaigns that no app campaign holds report only their signed reservations, under no project. Link them to an app campaign to see their full results under its project.')}
                {canOpen('/m/campaigns') && <> <Link to={s.href('/m/campaigns')}>{text('الحملات', 'Campaigns')}</Link></>}</p>
            )}
            <p className="app-muted">{text('الحجز الموقّع يُعدّ يوم توقيعه، ومنه ما أُلغي بعد التوقيع؛ عمود الإلغاء يقول كم.', 'A signed reservation counts on the day it was signed, including those cancelled later; the cancelled column says how many.')}</p>
            {!s.project && report.unattributed.signed > 0 && <p className="app-muted">{text(`حجوزات موقّعة في الفترة لا ترتبط بأي حملة: ${n(true, report.unattributed.signed)}`, `Signed reservations in the period not linked to any campaign: ${report.unattributed.signed}`)}</p>}
            <details className="mw-history">
              <summary>{text('تفاصيل كل حملة، والحجوزات، والتصحيحات', 'Each campaign, its reservations and corrections')}</summary>
              {/* The section starts from the report this page just read (same period, «last» model), so a fresh load reads it once.
                  The section is drawn only once that report is here, and a new period draws it afresh, so each mount gets the right one. */}
              <CostPerReservation days={days} campaignIds={scopedCampaignIds} projectLabel={s.project ? s.projectName(s.project) : undefined}
                alreadyRead={report} />
            </details>
          </>
        )}
    </div>
  );
}

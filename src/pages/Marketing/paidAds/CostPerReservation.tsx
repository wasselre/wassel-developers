/**
 * Marketing → Paid ads → «تكلفة الحجز» (docs/campaign-results.md): each campaign's Meta spend
 * over the period, the people and visits it brought, its signed reservations and sales, and
 * its cost per signed reservation. Every number comes from app_campaign_cost_report; a spend we
 * do not know stays unknown and its cost stays empty, with the reason. Opening a line shows the
 * reservations behind it, read by the same rules; a person holding attribution.override can
 * correct which campaign one is credited to, and the original stays beside the correction.
 */
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Info, Loader2, PencilLine } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { riyadhDay } from '@/lib/deals/deals';
import { commerceError } from '@/lib/commerce/errors';
import { coverageDay } from '@/lib/paidAds/coverage';
import { CostReportApiContext, type AttributionModel, type CampaignLine, type CostReport, type ReportReservation } from '@/lib/campaignResults/client';
import {
  costText, moneyText, MODEL_DEFINITION, MODEL_LABEL, periodEndingToday, reservationStatusText, SIGNED_DEFINITION, spendText, SPEND_REASON_LABEL, SPEND_STATUS_LABEL,
} from '@/lib/campaignResults/format';
import { costReportLines } from '../workspace/results';
import { createRequestOwner } from '../workspace/requestIdentity';

const TONE = { known: 'success', partial: 'attention', unknown: 'danger' } as const;
const reportKeyOf = (from: string, to: string, model: AttributionModel, client: string | null = null) => `${from}\u0001${to}\u0001${model}\u0001${client ?? ''}`;

/**
 * alreadyRead: a report the page has already read. /m/results reads the «last» model for its own table first; given
 * here, it is shown as it is instead of being read a second time, when its own from, to and model are this section's
 * first read. Used at mount only: a new one given later is ignored, so remount the section to pass a new one. Another
 * model, «Try again» or a correction reads afresh, as before.
 */
export function CostPerReservation({ days, campaignIds, projectLabel, alreadyRead, client = null }: { days: number; campaignIds?: readonly string[]; projectLabel?: string; alreadyRead?: CostReport;
  /** The frame's chosen marketing client (docs/marketing/clients.md): the report counts only its campaigns; none is every client the person sees. */
  client?: string | null }) {
  const isAr = useAppStore((s) => s.language) === 'ar';
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const api = useContext(CostReportApiContext);
  const [model, setModel] = useState<AttributionModel>('last');
  const [requests] = useState(() => createRequestOwner<string>());
  const [reportState, setReportState] = useState<{ key: string; report: CostReport } | null>(() => alreadyRead
    ? { key: reportKeyOf(alreadyRead.from, alreadyRead.to, alreadyRead.model), report: alreadyRead } : null);
  // The key of the report the page gave, until this section reads one itself.
  const given = useRef(reportState?.key ?? null);
  const [errorState, setErrorState] = useState<{ key: string; body: string } | null>(null);
  const [open, setOpen] = useState<{ campaign?: string; meta?: string } | null>(null);
  const period = useMemo(() => periodEndingToday(days, riyadhDay(new Date())), [days]);
  const reportKey = reportKeyOf(period.from, period.to, model, client);
  const report = reportState?.key === reportKey ? reportState.report : null;
  const error = errorState?.key === reportKey ? errorState.body : '';

  const load = useCallback(async () => {
    const ticket = requests.begin(reportKey);
    if (!ticket) return;
    given.current = null;
    setReportState(null); setErrorState(null);
    const outcome = await requests.run(ticket, () => api.report(period.from, period.to, model, null, null, client));
    if (outcome.status === 'stale') return;
    if (outcome.status === 'error') { console.error('[marketing] cost per reservation', outcome.error); setErrorState({ key: reportKey, body: commerceError(outcome.error, isAr) }); return; }
    setReportState({ key: reportKey, report: outcome.value }); setErrorState(null);
  }, [requests, api, period, reportKey, model, isAr, client]);
  useLayoutEffect(() => {
    requests.activate(reportKey);
    return () => requests.invalidate();
  }, [requests, reportKey]);
  useEffect(() => { if (given.current !== reportKey) void load(); }, [load, reportKey]);
  const scopeKey = campaignIds?.join('\u0001');
  useEffect(() => { setOpen(null); }, [scopeKey]);

  const currency = report?.currency ?? null;
  const coverage = report?.coverage;
  const lines = useMemo(() => report ? costReportLines(report, campaignIds) : null, [report, campaignIds]);
  const shownOpen = open && lines && ((open.campaign && lines.campaigns.some((c) => c.campaign_id === open.campaign))
    || (open.meta && lines.unlinkedMeta.some((m) => m.meta_campaign_id === open.meta))) ? open : null;
  const head = [t('الحملة', 'Campaign'), t('الإنفاق', 'Spend'), t('عملاء من الإعلان', 'Ad arrivals'), t('زيارات', 'Visits'), t('حجوزات موقّعة', 'Signed reservations'),
    t('مبيعات', 'Sales'), t('تكلفة الحجز الموقّع', 'Cost per signed reservation'), t('الحجوزات', 'Reservations')];
  return <section className="space-y-3" aria-label={projectLabel
    ? t(`تكلفة الحجز الموقّع لحملات ${projectLabel}`, `Cost per signed reservation for ${projectLabel} campaigns`)
    : t('تكلفة الحجز الموقّع لكل حملة', 'Cost per signed reservation by campaign')}>
    {/* The same standard choice buttons as the period above it: the chosen way is sand with an earth border (P4.1, B1.3). */}
    <ChoiceButtons label={t('طريقة النسبة', 'How reservations are credited')} value={model} onChange={(v) => setModel(v as AttributionModel)}
      options={(['last', 'first'] as const).map((m) => ({ value: m, label: MODEL_LABEL[m][isAr ? 0 : 1] }))} />
    <p className="app-muted flex items-start gap-1.5"><Info size={14} className="mt-0.5 shrink-0" />{MODEL_DEFINITION[model][isAr ? 0 : 1]} {SIGNED_DEFINITION[isAr ? 0 : 1]}</p>
    {error && <div className="app-notice" role="alert">
      <p>{error}</p>
      <button type="button" className="app-btn" onClick={() => void load()}>{t('أعد المحاولة', 'Try again')}</button>
    </div>}
    {!report && !error && <div className="app-loading" role="status"><Loader2 size={15} className="app-spin" /> {t('جارٍ حساب التكلفة…', 'Working out the cost…')}</div>}
    {coverage && coverage.state !== 'covered' && <div className="app-notice" role="status">
      {coverage.state === 'never_imported'
        ? t('لم تُستورد أرقام ميتا لهذه الشركة بعد، فالإنفاق غير معروف ولا تُحسب تكلفة.', 'Meta’s numbers have never been imported for this company, so spend is unknown and no cost is worked out.')
        : t(`أرقام ميتا مستوردة من ${coverageDay(coverage.covered_from, true)} إلى ${coverageDay(coverage.covered_to, true)} فقط؛ الفترة أطول، فالإنفاق جزئي ولا تُحسب تكلفة.`,
          `Meta’s numbers are imported only from ${coverageDay(coverage.covered_from, false)} to ${coverageDay(coverage.covered_to, false)}; the period reaches beyond, so spend is partial and no cost is worked out.`)}
    </div>}
    {report && <>
      {campaignIds && <p className="app-muted">{projectLabel
        ? t(`حملات ${projectLabel} فقط. حملات ميتا غير المرتبطة والإجماليات على مستوى الشركة لا تظهر هنا لأن مشروعها غير معروف.`, `Only ${projectLabel} campaigns are shown. Unlinked Meta campaigns and company-wide totals are left out because their project is unknown.`)
        : t('حملات المشروع المحدد فقط. حملات ميتا غير المرتبطة والإجماليات على مستوى الشركة لا تظهر هنا لأن مشروعها غير معروف.', 'Only the selected project’s campaigns are shown. Unlinked Meta campaigns and company-wide totals are left out because their project is unknown.')}</p>}
      {campaignIds && lines && lines.campaigns.length === 0 && <p className="app-muted">{t('لا نتائج حملات مرتبطة بهذا المشروع في الفترة.', 'No linked campaign results for this project in the period.')}</p>}
      <div className="app-table-wrap pa-table-wrap">
        <table className="app-table pa-table">
          <thead><tr>{head.map((h, i) => <th key={i}>{i === head.length - 1 ? '' : h}</th>)}</tr></thead>
          <tbody>
            {lines?.campaigns.map((c) => <Line key={c.campaign_id} c={c} head={head} currency={currency} isAr={isAr} open={open?.campaign === c.campaign_id}
              onToggle={() => setOpen(open?.campaign === c.campaign_id ? null : { campaign: c.campaign_id })} />)}
            {lines?.unlinkedMeta.map((m) => <tr key={m.meta_campaign_id}>
              <td className="app-title-cell"><strong>{m.name ?? m.meta_campaign_id}</strong><span className="app-muted block">{t('حملة ميتا غير مرتبطة بحملة في التطبيق', 'A Meta campaign no app campaign holds')}</span></td>
              <td data-label={head[1]}><span className={`app-status ${TONE[m.spend_status]}`}>{SPEND_STATUS_LABEL[m.spend_status][isAr ? 0 : 1]}</span> {m.spend_status === 'known' ? moneyText(m.spend, currency, isAr) : m.spend_status === 'partial' ? `${t('على الأقل', 'at least')} ${moneyText(m.spend_known_part, currency, isAr) ?? '—'}` : null}</td>
              <td data-label={head[2]}>—</td><td data-label={head[3]}>—</td><td data-label={head[4]}>{m.signed}</td><td data-label={head[5]}>—</td>
              <td data-label={head[6]}>{m.spend_status === 'known' && m.signed > 0 ? moneyText(Number(m.spend) / m.signed, currency, isAr) : '—'}</td>
              <td data-label={head[7]}><button type="button" className="app-btn" aria-expanded={open?.meta === m.meta_campaign_id}
                aria-label={t(`الحجوزات خلف رقم ${m.name ?? m.meta_campaign_id}`, `Reservations behind ${m.name ?? m.meta_campaign_id}`)}
                onClick={() => setOpen(open?.meta === m.meta_campaign_id ? null : { meta: m.meta_campaign_id })}>{open?.meta === m.meta_campaign_id ? <ChevronUp size={14} /> : <ChevronDown size={14} />}</button></td>
            </tr>)}
          </tbody>
        </table>
      </div>
      {!campaignIds && <p className="app-muted">{t(`حجوزات موقّعة في الفترة: ${report.unattributed.signed_total}، منها ${report.unattributed.signed} لم تلمسها أي حملة.`,
        `Signed reservations in the period: ${report.unattributed.signed_total}, of which ${report.unattributed.signed} no campaign touched.`)}
        {report.stamped_now > 0 ? ` ${t(`سُجّلت نسبة ${report.stamped_now} زيارة أو حجز جديد الآن.`, `${report.stamped_now} new visit(s) or reservation(s) were credited just now.`)}` : ''}</p>}
      {shownOpen && <Behind key={`${shownOpen.campaign ?? shownOpen.meta}-${model}`} from={period.from} to={period.to} model={model} campaign={shownOpen.campaign ?? null} meta={shownOpen.meta ?? null} client={client}
        campaigns={report.campaigns} isAr={isAr} onCorrected={() => void load()} />}
    </>}
  </section>;
}

function Line({ c, head, currency, isAr, open, onToggle }: { c: CampaignLine; head: string[]; currency: string | null; isAr: boolean; open: boolean; onToggle: () => void }) {
  const t = (ar: string, en: string) => (isAr ? ar : en);
  return <tr>
    <td className="app-title-cell"><strong>{c.name}</strong>{c.meta_campaign_ids.length === 0 && <span className="app-muted block">{t('بلا حملة ميتا', 'No Meta campaign')}</span>}</td>
    <td data-label={head[1]} title={c.spend_reason ? SPEND_REASON_LABEL[c.spend_reason][isAr ? 0 : 1] : undefined}>
      <span className="grid min-w-0 gap-1 whitespace-normal">
        <span><span className={`app-status ${TONE[c.spend_status]}`}>{SPEND_STATUS_LABEL[c.spend_status][isAr ? 0 : 1]}</span> {spendText(c, currency, isAr)}</span>
        {c.spend_reason && <span className="app-muted">{SPEND_REASON_LABEL[c.spend_reason][isAr ? 0 : 1]}</span>}
      </span>
    </td>
    <td data-label={head[2]}>{c.arrivals}</td>
    <td data-label={head[3]}>{c.visits}</td>
    <td data-label={head[4]}><span className="grid min-w-0 gap-1 whitespace-normal">{c.signed}
      {c.cancelled_after_signing > 0 && <span className="app-muted">{t(`منها ${c.cancelled_after_signing} أُلغي لاحقاً`, `${c.cancelled_after_signing} later cancelled`)}</span>}
      {c.signed_time_unknown > 0 && <span className="app-muted">{t(`و${c.signed_time_unknown} موقّع بلا وقت مسجّل`, `+${c.signed_time_unknown} signed with no time recorded`)}</span>}</span></td>
    <td data-label={head[5]}>{c.sold}</td>
    <td data-label={head[6]}><strong>{costText(c, currency, isAr)}</strong></td>
    <td data-label={head[7]}><button type="button" className="app-btn" aria-expanded={open} aria-label={t(`الحجوزات خلف رقم ${c.name}`, `Reservations behind ${c.name}`)} onClick={onToggle}>{open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}</button></td>
  </tr>;
}

function Behind({ from, to, model, campaign, meta, client, campaigns, isAr, onCorrected }: {
  from: string; to: string; model: AttributionModel; campaign: string | null; meta: string | null; client: string | null; campaigns: CampaignLine[]; isAr: boolean; onCorrected: () => void;
}) {
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const api = useContext(CostReportApiContext);
  const [requests] = useState(() => createRequestOwner<string>());
  const [rows, setRows] = useState<ReportReservation[] | null>(null);
  const [canCorrect, setCanCorrect] = useState(false);
  const [error, setError] = useState('');
  const [fixing, setFixing] = useState<string | null>(null);
  const queryKey = `${from}\u0001${to}\u0001${model}\u0001${campaign ?? ''}\u0001${meta ?? ''}\u0001${client ?? ''}`;
  const load = useCallback(async (): Promise<boolean> => {
    const ticket = requests.begin(queryKey);
    if (!ticket) return false;
    setRows(null); setCanCorrect(false); setError(''); setFixing(null);
    const outcome = await requests.run(ticket, () => api.report(from, to, model, campaign, meta, client));
    if (outcome.status === 'stale') return false;
    if (outcome.status === 'error') { console.error('[marketing] reservations behind campaign', outcome.error); setError(commerceError(outcome.error, isAr)); return true; }
    setRows(outcome.value.reservations ?? []); setCanCorrect(outcome.value.can_correct); setError('');
    return true;
  }, [requests, api, queryKey, from, to, model, campaign, meta, isAr, client]);
  useLayoutEffect(() => {
    requests.activate(queryKey);
    return () => requests.invalidate();
  }, [requests, queryKey]);
  useEffect(() => { void load(); }, [load]);
  const cols = [t('الحجز', 'Reservation'), t('المشروع والوحدة', 'Project and unit'), t('وُقّع', 'Signed'), t('الحالة', 'Status'), t('منسوب إلى', 'Credited to'), t('تصحيح', 'Correct')];
  return <section className="pa-local space-y-2" aria-label={t('الحجوزات خلف الرقم', 'The reservations behind the number')}>
    <h3>{t('الحجوزات الموقّعة خلف هذا الرقم', 'The signed reservations behind this number')}</h3>
    {error && <div className="app-notice" role="alert">
      <p>{error}</p>
      <button type="button" className="app-btn" onClick={() => void load()}>{t('أعد المحاولة', 'Try again')}</button>
    </div>}
    {!rows && !error && <div className="app-loading" role="status"><Loader2 size={15} className="app-spin" /> {t('جارٍ تحميل الحجوزات…', 'Loading reservations…')}</div>}
    {rows && rows.length === 0 && <p className="app-muted">{t('لا حجوزات موقّعة لهذه الحملة في الفترة.', 'No signed reservations for this campaign in the period.')}</p>}
    {rows && rows.length > 0 && <div className="app-table-wrap pa-table-wrap"><table className="app-table pa-table">
      <thead><tr>{cols.map((h, i) => <th key={i}>{i === cols.length - 1 ? '' : h}</th>)}</tr></thead>
      <tbody>{rows.map((r) => <tr key={r.record_id}>
        <td data-label={cols[0]}><span className="pa-cell-value">{r.number ?? '—'}</span></td>
        <td data-label={cols[1]}><span className="pa-cell-value">{[r.project, r.unit && t(`وحدة ${r.unit}`, `unit ${r.unit}`)].filter(Boolean).join(' · ') || '—'}</span></td>
        <td data-label={cols[2]}><span className="pa-cell-value">{r.signed_at ? riyadhDay(new Date(r.signed_at)) : '—'}</span></td>
        <td data-label={cols[3]}><span className="pa-cell-value">{reservationStatusText(r.status, isAr)}</span></td>
        <td data-label={cols[4]}><span className="pa-cell-value">
          <strong>{r.touch?.campaign_name ?? (r.touch?.meta_campaign_id ? `Meta ${r.touch.meta_campaign_id}` : t('بلا حملة', 'No campaign'))}</strong>
          {r.touch?.meta_ad_id && <span className="app-muted block">{t('إعلان ميتا', 'Meta ad')} {r.touch.meta_ad_id}{r.touch.content_round ? ` · ${t('النسخة', 'version')} ${r.touch.content_round}` : ''}</span>}
          {r.corrections.length > 0 && <span className="app-muted block">{t('صُحّحت', 'Corrected')}: {r.corrections[0]!.reason} · {r.corrections[0]!.by ?? '—'} · {riyadhDay(new Date(r.corrections[0]!.at))}
            {' · '}{t('الأصل', 'originally')}: {r.stamped?.campaign_name ?? t('بلا حملة', 'no campaign')}</span>}
        </span></td>
        <td data-label={cols[5]}>{canCorrect && <button type="button" className="app-btn" onClick={() => setFixing(fixing === r.record_id ? null : r.record_id)}><PencilLine size={13} />{t('تصحيح', 'Correct')}</button>}</td>
      </tr>)}</tbody>
    </table></div>}
    {fixing && <Correction recordId={fixing} model={model} campaigns={campaigns} isAr={isAr} onClose={() => setFixing(null)} onDone={async () => { if (!await load()) return; onCorrected(); }} />}
  </section>;
}

function Correction({ recordId, model, campaigns, isAr, onClose, onDone }: { recordId: string; model: AttributionModel; campaigns: CampaignLine[]; isAr: boolean; onClose: () => void; onDone: () => Promise<void> }) {
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const api = useContext(CostReportApiContext);
  const [campaign, setCampaign] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return <form className="pa-actions flex flex-wrap items-end gap-2" onSubmit={(e) => {
    e.preventDefault(); setBusy(true); setError('');
    api.correct(recordId, model, { campaign_id: campaign || null, reason }).then(onDone).catch((err: unknown) => { setError(commerceError(err, isAr)); setBusy(false); });
  }}>
    <label className="grid gap-1 text-xs">{t('الحملة الصحيحة', 'The right campaign')}
      <select value={campaign} onChange={(e) => setCampaign(e.target.value)}>
        <option value="">{t('بلا حملة', 'No campaign')}</option>
        {campaigns.map((c) => <option key={c.campaign_id} value={c.campaign_id}>{c.name}</option>)}
      </select></label>
    <label className="grid min-w-[220px] flex-1 gap-1 text-xs">{t('السبب', 'Reason')}<input value={reason} maxLength={500} required onChange={(e) => setReason(e.target.value)} /></label>
    {error && <p role="alert" className="w-full text-xs text-red-700">{error}</p>}
    <button type="submit" className="app-btn primary" disabled={busy || reason.trim().length < 3}>{t('حفظ التصحيح', 'Save the correction')}</button>
    <button type="button" className="app-btn" onClick={onClose}>{t('تراجع', 'Back')}</button>
    <p className="app-muted w-full">{t('يبقى الأصل محفوظاً بجانب التصحيح، ومن صحّحه ومتى.', 'The original stays beside the correction, with who corrected it and when.')}</p>
  </form>;
}

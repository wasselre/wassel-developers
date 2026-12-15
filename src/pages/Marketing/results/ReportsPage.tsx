/**
 * /m/results/reports «التقارير»: results reports for the company's management or for a marketing client. A report is a
 * kept set of choices; each issue freezes its numbers, so a report sent never changes. A client's approval path for
 * reports (Clients → the client → approvals) makes an issue wait until it is done. No client's name leaves in a report.
 */
import { useContext, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, ChevronLeft, ChevronRight } from 'lucide-react';
import { FormRow, TextField, Tick, ChoiceCards } from '@/components/ui/standard/Field';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { Overlay } from '@/components/ui/standard/Overlay';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { SelectField } from '@/components/ui/standard/SelectField';
import { EmptyState, FailedState, LoadingShapes, NoAccessState } from '@/components/ui/standard/States';
import { clientName, useMarketingClient } from '@/lib/marketingClients';
import {
  dayWords, useResultsApi, PERIOD_LABEL, REPORT_SECTIONS, SECTION_LABEL,
  type IssueStatus, type ReportSave, type ResultsReportDef,
} from '@/lib/marketingResults';
import { MarketingPageHead } from '../MarketingPageHead';
import { Studio } from '../StudioWorkspace';
import { isNoAccess, refusal, Section, useLang, useLoad, type Lang } from './shared';

export const ISSUE_STATUS: Record<IssueStatus, [string, string]> = {
  waiting: ['ينتظر الاعتماد', 'Waiting for approval'],
  issued: ['صدر', 'Issued'],
  withdrawn: ['سُحب', 'Withdrawn'],
};

const RETURNED: [string, string] = ['أُعيد للتعديل', 'Sent back for changes'];

/** An issue's state in words: a withdrawal the client's change request made reads as returned for changes. */
export const issueStatusWords = (i: { status: IssueStatus; returned?: boolean }, ar: boolean) =>
  (i.status === 'withdrawn' && i.returned ? RETURNED : ISSUE_STATUS[i.status])[ar ? 0 : 1];

export function ReportsPage() {
  const marketingResultsApi = useResultsApi();
  const { lang, ar, t } = useLang();
  const { clientId, clients } = useMarketingClient();
  const location = useLocation();
  const navigate = useNavigate();
  const [editing, setEditing] = useState<ResultsReportDef | 'new' | null>(null);
  const load = useLoad(`reports|${clientId}`, () => marketingResultsApi.reports(clientId));
  const Chevron = ar ? ChevronLeft : ChevronRight;
  const manageReason = load.state !== 'ready' ? t('جارٍ التحميل…', 'Loading…')
    : !load.value.can_manage ? t('إعداد التقارير يحتاج صلاحية «إعداد تقارير النتائج وإصدارها».', 'Preparing reports needs the Prepare and issue results reports permission.') : undefined;
  const head = (
    <MarketingPageHead title={t('التقارير', 'Reports')}
      help={t(
        'تقرير النتائج يُعدّ مرة ويصدر كلما احتجته: لإدارة الشركة أو لعميل تسويق. كل إصدار يحفظ أرقامه كما كانت يوم صدوره، فلا يتغيّر بعد إرساله، ومعه ملاحظتك عمّا حدث ولماذا. إن كان للعميل مسار اعتماد للتقارير ينتظر الإصدار حتى يكتمل. لا يخرج في التقرير اسم أي عميل من عملاء المبيعات.',
        'A results report is set up once and issued whenever you need it: for the company’s management or for a marketing client. Each issue keeps its numbers as they were the day it was made, so it never changes after it is sent, with your note on what happened and why. If the client has an approval path for reports, an issue waits until it is done. No Sales client’s name ever leaves in a report.')}
      primary={{ label: t('تقرير جديد', 'New report'), onClick: () => setEditing('new'), disabledReason: manageReason }} />
  );
  const editor = editing && <ReportEditor report={editing === 'new' ? null : editing} lang={lang} onClose={() => setEditing(null)}
    onSaved={(saved) => { setEditing(null); navigate(`/m/results/reports/${saved.id}${location.search}`); }} />;
  if (load.state === 'failed') {
    return <div className="mw-page mr-page">{head}{isNoAccess(load.error) ? <NoAccessState message={refusal(load.error, lang, ['', ''])} />
      : <FailedState message={refusal(load.error, lang, ['تعذّر تحميل التقارير.', 'The reports could not be loaded.'])} onRetry={load.reload} />}</div>;
  }
  if (load.state === 'loading') return <div className="mw-page mr-page">{head}<LoadingShapes variant="list" /></div>;
  const live = load.value.reports.filter((r) => !r.archived_at);
  const archived = load.value.reports.filter((r) => r.archived_at);
  const row = (r: ResultsReportDef) => {
    const last = r.issues[0];
    const client = clients.find((c) => c.id === r.client_id);
    return <li key={r.id}>
      <Link className="mr-row" to={`/m/results/reports/${r.id}${location.search}`}>
        <span className="mr-row__main">
          <span className="mr-row__title">{r.name}</span>
          <span className="mr-row__sub">{[
            r.audience === 'client' ? t(`للعميل: ${clientName(client, ar) || t('عميل', 'a client')}`, `For the client: ${clientName(client, ar) || 'a client'}`)
              : r.scope === 'all_clients' ? t('للإدارة، كل العملاء', 'For management, every client') : t('للإدارة', 'For management'),
            PERIOD_LABEL[r.period][ar ? 0 : 1],
            last ? t(`آخر إصدار ${dayWords(last.made_at.slice(0, 10), lang)}: ${issueStatusWords(last, true)}`, `Last issue ${dayWords(last.made_at.slice(0, 10), lang)}: ${issueStatusWords(last, false)}`) : t('لم يصدر بعد', 'Not issued yet'),
          ].join(' · ')}</span>
        </span>
        <Chevron className="mr-row__go" size={18} aria-hidden />
      </Link>
    </li>;
  };
  return (
    <div className="mw-page mr-page">
      {head}
      {live.length === 0 ? <EmptyState message={t('لا تقارير بعد. أعدّ تقريرًا للإدارة أو لعميل، ثم أصدره متى شئت.', 'No reports yet. Set one up for management or a client, then issue it whenever you like.')} />
        : <ul className="mr-list" aria-label={t('التقارير', 'Reports')}>{live.map(row)}</ul>}
      {archived.length > 0 && <details className="mw-history"><summary>{t(`المؤرشفة (${archived.length})`, `Archived (${archived.length})`)}</summary>
        <ul className="mr-list">{archived.map(row)}</ul></details>}
      {editor}
    </div>
  );
}

/** /m/results/reports/:reportId: a report's choices, its issues, and issuing it now. */
export function ReportPage() {
  const marketingResultsApi = useResultsApi();
  const { lang, ar, t } = useLang();
  const { reportId = '' } = useParams();
  const { clientId, clients } = useMarketingClient();
  const location = useLocation();
  const navigate = useNavigate();
  const [editing, setEditing] = useState(false);
  const [issuing, setIssuing] = useState(false);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const load = useLoad(`report|${reportId}|${clientId}`, () => marketingResultsApi.reports(null));
  const Back = ar ? ArrowRight : ArrowLeft;
  const Chevron = ar ? ChevronLeft : ChevronRight;
  const back = <Link className="standard-button standard-button--secondary standard-icon-button" to={`/m/results/reports${location.search}`}
    aria-label={t('التقارير', 'Reports')} title={t('التقارير', 'Reports')}><Back size={20} aria-hidden /></Link>;
  if (load.state === 'failed') return <div className="mw-page mr-page"><MarketingPageHead title={t('التقرير', 'Report')} back={back} />
    {isNoAccess(load.error) ? <NoAccessState message={refusal(load.error, lang, ['', ''])} />
      : <FailedState message={refusal(load.error, lang, ['تعذّر تحميل التقرير.', 'The report could not be loaded.'])} onRetry={load.reload} />}</div>;
  if (load.state === 'loading') return <div className="mw-page mr-page"><MarketingPageHead title={t('التقرير', 'Report')} back={back} /><LoadingShapes variant="record" /></div>;
  const report = load.value.reports.find((r) => r.id === reportId);
  if (!report) return <div className="mw-page mr-page"><MarketingPageHead title={t('التقرير', 'Report')} back={back} />
    <EmptyState message={t('لم يُعثر على التقرير، أو أنه لعميل لست مسندًا إليه.', 'The report was not found, or it belongs to a client you are not assigned to.')} /></div>;
  const can = load.value.can_manage;
  const client = clients.find((c) => c.id === report.client_id);
  const custom = report.period === 'custom';
  async function issue() {
    if (custom && (!from || !to)) { setError(t('اختر بداية الفترة ونهايتها.', 'Choose the period’s start and end.')); return; }
    if (custom && from > to) { setError(t('بداية الفترة بعد نهايتها.', 'The start is after the end.')); return; }
    setBusy(true); setError('');
    try {
      const made = await marketingResultsApi.issueReport(report!.id, { ...(custom ? { from, to } : {}), note: note.trim() || undefined });
      setIssuing(false); setNote('');
      navigate(`/m/results/reports/issues/${made.id}${location.search}`);
    } catch (e) {
      setError(refusal(e, lang, ['تعذّر إصدار التقرير. حاول مرة أخرى.', 'The report could not be issued. Try again.']));
    } finally { setBusy(false); }
  }
  async function archive(on: boolean) {
    try { await marketingResultsApi.saveReport({ id: report!.id, archived: on }); load.reload(); }
    catch (e) { setError(refusal(e, lang, ['تعذّر حفظ التقرير.', 'The report could not be saved.'])); }
  }
  const noManage = can ? undefined : t('يحتاج صلاحية «إعداد تقارير النتائج وإصدارها».', 'Needs the Prepare and issue results reports permission.');
  return (
    <div className="mw-page mr-page">
      <MarketingPageHead title={report.name} back={back} kind={t('تقرير', 'Report')}
        primary={{ label: t('إصدار الآن', 'Issue now'), onClick: () => { setIssuing(true); setError(''); },
          disabledReason: noManage ?? (report.archived_at ? t('أعد التقرير من الأرشيف أولًا.', 'Bring the report back from the archive first.') : undefined) }}
        secondary={{ label: t('تعديل', 'Edit'), onClick: () => setEditing(true), disabledReason: noManage }}
        menu={[{ key: 'archive', label: report.archived_at ? t('إعادة من الأرشيف', 'Bring back') : t('أرشفة', 'Archive'),
          onClick: () => void archive(!report.archived_at), disabledReason: noManage }]} />
      {error && !issuing && <p className="mr-error" role="alert">{error}</p>}
      <dl className="mr-facts">
        <div><dt>{t('لمن', 'For')}</dt><dd>{report.audience === 'client' ? t(`العميل: ${clientName(client, ar)}`, `The client: ${clientName(client, ar)}`)
          : report.scope === 'all_clients' ? t('الإدارة، كل العملاء', 'Management, every client') : t(`الإدارة، ${clientName(client, ar)}`, `Management, ${clientName(client, ar)}`)}</dd></div>
        <div><dt>{t('الفترة', 'Period')}</dt><dd>{PERIOD_LABEL[report.period][ar ? 0 : 1]}</dd></div>
        <div><dt>{t('طريقة العد', 'Counting')}</dt><dd>{report.basis === 'cohort' ? t('عملاء الفترة حتى اليوم', 'The period’s clients to date') : t('ما حدث في الفترة', 'What happened in the period')}</dd></div>
        <div><dt>{t('الحملة المنسوب إليها', 'Credited to')}</dt><dd>{report.model === 'first' ? t('أول حملة جاء منها العميل', 'The campaign the client first came from') : t('آخر حملة قبل الخطوة', 'The last campaign before the step')}</dd></div>
        <div><dt>{t('الأقسام', 'Sections')}</dt><dd>{report.sections.map((s) => SECTION_LABEL[s][ar ? 0 : 1]).join('، ')}</dd></div>
        {report.intro && <div><dt>{t('المقدمة', 'Introduction')}</dt><dd>{report.intro}</dd></div>}
      </dl>
      <Section title={t('الإصدارات', 'Issues')}>
        {report.issues.length === 0 ? <p className="mr-quiet">{t('لم يصدر هذا التقرير بعد.', 'This report has not been issued yet.')}</p>
          : <ul className="mr-list">{report.issues.map((i) => (
            <li key={i.id}><Link className="mr-row" to={`/m/results/reports/issues/${i.id}${location.search}`}>
              <span className="mr-row__main">
                <span className="mr-row__title">{t(`${dayWords(i.from, lang)} – ${dayWords(i.to, lang)}`, `${dayWords(i.from, lang)} – ${dayWords(i.to, lang)}`)}</span>
                <span className="mr-row__sub">{issueStatusWords(i, ar)} · {t(`أُعدّ ${dayWords(i.made_at.slice(0, 10), lang)}`, `Made ${dayWords(i.made_at.slice(0, 10), lang)}`)}</span>
              </span>
              <Chevron className="mr-row__go" size={18} aria-hidden />
            </Link></li>
          ))}</ul>}
      </Section>
      {editing && <ReportEditor report={report} lang={lang} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); load.reload(); }} />}
      <Overlay open={issuing} onClose={() => setIssuing(false)} title={t('إصدار التقرير', 'Issue the report')}
        primary={{ label: t('إصدار', 'Issue'), onClick: issue, busy }} secondary={{ label: t('إلغاء', 'Cancel'), onClick: () => setIssuing(false) }}>
        <p className="mr-quiet">{custom ? t('اختر الفترة. تُحفظ الأرقام كما هي الآن ولا تتغيّر بعد الإصدار.', 'Choose the period. The numbers are kept as they are now and do not change after issuing.')
          : t(`الفترة: ${PERIOD_LABEL[report.period][0]}. تُحفظ الأرقام كما هي الآن ولا تتغيّر بعد الإصدار.`, `Period: ${PERIOD_LABEL[report.period][1]}. The numbers are kept as they are now and do not change after issuing.`)}</p>
        {custom && <FormRow>
          <DatePicker label={t('من', 'From')} value={from} onChange={setFrom} allowPast max={to || undefined} />
          <DatePicker label={t('إلى', 'To')} value={to} onChange={setTo} allowPast min={from || undefined} />
        </FormRow>}
        <TextField label={t('ملاحظة: ما الذي حدث ولماذا', 'Note: what happened and why')} textarea rows={4} value={note} onChange={setNote} maxLength={4000} optional />
        {error && <p className="mr-error" role="alert">{error}</p>}
      </Overlay>
    </div>
  );
}

function ReportEditor({ report, lang, onClose, onSaved }: { report: ResultsReportDef | null; lang: Lang; onClose: () => void; onSaved: (r: ResultsReportDef) => void }) {
  const marketingResultsApi = useResultsApi();
  const ar = lang === 'ar';
  const t = (a: string, e: string) => (ar ? a : e);
  const { clientId, client, clients } = useMarketingClient();
  const defaultClient = clients.find((c) => c.is_default);
  const forClient = report ? clients.find((c) => c.id === report.client_id) : client ?? defaultClient;
  const isCompany = forClient?.is_default ?? true;
  const [draft, setDraft] = useState<ReportSave>(() => report
    ? { name: report.name, audience: report.audience, scope: report.scope, period: report.period, model: report.model, basis: report.basis, sections: report.sections, intro: report.intro, project_id: report.project_id }
    : { name: '', audience: isCompany ? 'management' : 'client', scope: 'client', period: 'last_month', model: 'last', basis: 'period', sections: [...REPORT_SECTIONS], intro: '', project_id: null });
  const studio = useContext(Studio);
  const projects = studio?.data?.projects ?? [];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (patch: Partial<ReportSave>) => setDraft((d) => ({ ...d, ...patch }));
  async function save() {
    if (!draft.name?.trim()) { setError(t('اكتب اسم التقرير.', 'Enter the report’s name.')); return; }
    if (!draft.sections?.length) { setError(t('اختر قسمًا واحدًا على الأقل.', 'Choose at least one section.')); return; }
    setBusy(true); setError('');
    try {
      const saved = await marketingResultsApi.saveReport({
        ...draft, ...(report ? { id: report.id } : { client_id: forClient?.id ?? clientId }),
        scope: draft.audience === 'client' || !isCompany ? 'client' : draft.scope,
      });
      onSaved(saved);
    } catch (e) {
      setError(refusal(e, lang, ['تعذّر حفظ التقرير. حاول مرة أخرى.', 'The report could not be saved. Try again.']));
    } finally { setBusy(false); }
  }
  return (
    <Overlay open onClose={onClose} title={report ? t('تعديل التقرير', 'Edit the report') : t('تقرير جديد', 'New report')} size="wide"
      primary={{ label: t('حفظ', 'Save'), onClick: save, busy }} secondary={{ label: t('إلغاء', 'Cancel'), onClick: onClose }}>
      <p className="mr-quiet">{t(`العميل: ${clientName(forClient, ar)}`, `Client: ${clientName(forClient, ar)}`)}{!report && clients.length > 1 && t(' (غيّره من «العميل» أعلى الصفحة)', ' (change it from «Client» at the top of the page)')}</p>
      <TextField label={t('اسم التقرير', 'Report name')} value={draft.name ?? ''} onChange={(v) => set({ name: v })} maxLength={120} required />
      <ChoiceCards label={t('لمن', 'For')} value={draft.audience ?? 'management'} onChange={(v) => set({ audience: v === 'client' ? 'client' : 'management' })}
        options={[
          { value: 'management', label: t('إدارة الشركة', 'The company’s management') },
          { value: 'client', label: t('العميل نفسه', 'The client itself'), description: isCompany ? t('للعملاء غير الشركة', 'For clients other than the company') : undefined, disabled: isCompany },
        ]} />
      {isCompany && draft.audience === 'management' && (
        <ChoiceCards label={t('النطاق', 'Scope')} value={draft.scope ?? 'client'} onChange={(v) => set({ scope: v === 'all_clients' ? 'all_clients' : 'client' })}
          options={[
            { value: 'client', label: t('الشركة وحدها', 'The company alone') },
            { value: 'all_clients', label: t('كل العملاء', 'Every client'), description: t('كل عميل يراه من يُصدر التقرير', 'Every client the issuer sees') },
          ]} />
      )}
      {projects.length > 0 && <SearchPicker label={t('المشروع', 'Project')} value={draft.project_id ?? ''} noRecent
        onChange={(v) => set({ project_id: v || null })}
        options={[{ value: '', label: t('كل المشاريع', 'Every project') }, ...projects.map((p) => ({ value: p.id, label: p.project_name ?? p.id }))]} />}
      <FormRow>
        <SelectField label={t('الفترة', 'Period')} value={draft.period} onChange={(v) => set({ period: v as ReportSave['period'] })}
          options={(Object.keys(PERIOD_LABEL) as (keyof typeof PERIOD_LABEL)[]).map((k) => ({ value: k, label: PERIOD_LABEL[k][ar ? 0 : 1] }))} />
        <SelectField label={t('طريقة العد', 'Counting')} value={draft.basis} onChange={(v) => set({ basis: v === 'cohort' ? 'cohort' : 'period' })}
          options={[{ value: 'period', label: t('ما حدث في الفترة', 'What happened in the period') }, { value: 'cohort', label: t('عملاء الفترة حتى اليوم', 'The period’s clients to date') }]} />
        <SelectField label={t('الحملة المنسوب إليها', 'Credited to')} value={draft.model} onChange={(v) => set({ model: v === 'first' ? 'first' : 'last' })}
          options={[{ value: 'last', label: t('آخر حملة قبل الخطوة', 'The last campaign before the step') }, { value: 'first', label: t('أول حملة جاء منها العميل', 'The campaign the client first came from') }]} />
      </FormRow>
      <fieldset className="mr-ticks">
        <legend>{t('الأقسام', 'Sections')}</legend>
        {REPORT_SECTIONS.map((s) => <Tick key={s} label={SECTION_LABEL[s][ar ? 0 : 1]} checked={draft.sections?.includes(s) ?? false}
          onChange={(on) => set({ sections: on ? REPORT_SECTIONS.filter((x) => x === s || draft.sections?.includes(x)) : (draft.sections ?? []).filter((x) => x !== s) })} />)}
      </fieldset>
      <TextField label={t('مقدمة تظهر في أول التقرير', 'An introduction at the top of the report')} textarea rows={3} value={draft.intro ?? ''} onChange={(v) => set({ intro: v })} maxLength={2000} optional />
      {error && <p className="mr-error" role="alert">{error}</p>}
    </Overlay>
  );
}

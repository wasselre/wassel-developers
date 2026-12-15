/**
 * /m/results/reports/issues/:issueId: one issue of a report, its numbers frozen the day it was made. While it waits for
 * the client's approval path its note can change, the next step answers it, and it is issued once the path is done.
 * «طباعة» prints it as it is (the browser's print, to paper or PDF).
 */
import { useMemo, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { TextField } from '@/components/ui/standard/Field';
import { Overlay } from '@/components/ui/standard/Overlay';
import { KeyFigures } from '@/components/ui/standard/KeyFigure';
import { FailedState, LoadingShapes, NoAccessState } from '@/components/ui/standard/States';
import { clientName } from '@/lib/marketingClients';
import {
  countAr, dayWords, useResultsApi, num, roasWords, SECTION_LABEL, sourceLabel, spendWords, stepLabel, valueWords, whatChanged,
  type ReportIssue,
} from '@/lib/marketingResults';
import { MarketingPageHead } from '../MarketingPageHead';
import { Funnel, Months } from './FunnelPage';
import { lineLabel } from './labels';
import { issueStatusWords } from './ReportsPage';
import { ResultsTable } from './ResultsTable';
import { CoverageNote, isNoAccess, refusal, Section, useLang, useLoad, type Lang } from './shared';

export function IssuePage() {
  const marketingResultsApi = useResultsApi();
  const { lang, ar, t } = useLang();
  const { issueId = '' } = useParams();
  const location = useLocation();
  const [version, setVersion] = useState(0);
  const load = useLoad(`issue|${issueId}|${version}`, () => marketingResultsApi.issue(issueId));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [withdrawing, setWithdrawing] = useState(false);
  const [asking, setAsking] = useState(false);
  const [changes, setChanges] = useState('');
  const Back = ar ? ArrowRight : ArrowLeft;
  const backTo = load.state === 'ready' ? `/m/results/reports/${load.value.report.id}${location.search}` : `/m/results/reports${location.search}`;
  const back = <Link className="standard-button standard-button--secondary standard-icon-button" to={backTo}
    aria-label={t('التقرير', 'Report')} title={t('التقرير', 'Report')}><Back size={20} aria-hidden /></Link>;
  if (load.state === 'failed') return <div className="mw-page mr-page"><MarketingPageHead title={t('إصدار تقرير', 'Report issue')} back={back} />
    {isNoAccess(load.error) ? <NoAccessState message={refusal(load.error, lang, ['', ''])} />
      : <FailedState message={refusal(load.error, lang, ['تعذّر تحميل التقرير.', 'The report could not be loaded.'])} onRetry={load.reload} />}</div>;
  if (load.state === 'loading') return <div className="mw-page mr-page"><MarketingPageHead title={t('إصدار تقرير', 'Report issue')} back={back} /><LoadingShapes variant="record" /></div>;
  const i = load.value;
  /** True when it was saved; on a refusal the reason shows and whatever was open stays open (N-2). */
  const act = async (key: string, run: () => Promise<unknown>, fallback: [string, string]) => {
    setBusy(key); setError('');
    try { await run(); setNote(null); setVersion((v) => v + 1); return true; }
    catch (e) { setError(refusal(e, lang, fallback)); return false; }
    finally { setBusy(null); }
  };
  const waiting = i.status === 'waiting';
  const noManage = i.can_manage ? undefined : t('يحتاج صلاحية «إعداد تقارير النتائج وإصدارها».', 'Needs the Prepare and issue results reports permission.');
  const notDone = waiting && i.approval && !i.approval.done ? t('ينتظر اكتمال اعتماد العميل، ويصدر وحده عند آخر اعتماد.', 'Waiting for the client’s approval; it is issued by itself at the last approval.') : undefined;
  const settled = i.status === 'issued' ? t('صدر هذا التقرير.', 'This report is issued.') : i.status === 'withdrawn' ? (i.returned ? t('أُعيد هذا الإصدار للتعديل.', 'This issue was sent back for changes.') : t('سُحب هذا الإصدار.', 'This issue was withdrawn.')) : undefined;
  const asked = i.changes_asked;
  return (
    <div className="mw-page mr-page mr-issue">
      <MarketingPageHead title={i.report.name} back={back} kind={t('إصدار تقرير', 'Report issue')}
        tags={[{ key: 'status', label: issueStatusWords(i, ar), tone: i.status === 'issued' ? 'success' : i.status === 'waiting' ? 'sand' : 'quiet' }]}
        primary={{ label: t('إصدار', 'Issue'), busy: busy === 'issue', disabledReason: settled ?? noManage ?? notDone,
          onClick: async () => { await act('issue', () => marketingResultsApi.issueAct(i.id, 'issue'), ['تعذّر الإصدار.', 'It could not be issued.']); } }}
        secondary={{ label: t('طباعة', 'Print'), onClick: () => window.print() }}
        menu={[{ key: 'withdraw', label: t('سحب هذا الإصدار', 'Withdraw this issue'), onClick: () => setWithdrawing(true),
          disabledReason: i.status === 'withdrawn' ? settled : noManage }]} />
      {error && <p className="mr-error" role="alert">{error}</p>}
      {i.status === 'withdrawn' && (i.returned || asked) && <p className="app-notice" role="status">{[
        asked?.by ? t(`طلب ${asked.by} تعديلًا`, `${asked.by} asked for changes`) : t('طُلب تعديل', 'Changes were asked for'),
        asked?.note ? t(`: «${asked.note}».`, `: “${asked.note}”.`) : t(' دون ملاحظة.', ' without a note.'),
        // Issues a change request withdrew before «returned» existed keep their note and still read «سُحب».
        i.returned ? t(' أُعيد هذا الإصدار إلى من أعدّه، وتبقى أرقامه كما أُعدّت؛ فعدّل التقرير ثم أصدره من جديد.', ' This issue was sent back to whoever prepared it. Its numbers stay as prepared, so change the report, then issue it again.')
          : t(' سُحب هذا الإصدار، وتبقى أرقامه كما أُعدّت؛ فعدّل التقرير ثم أصدره من جديد.', ' This issue was withdrawn. Its numbers stay as prepared, so change the report, then issue it again.'),
      ].join('')}</p>}
      <IssueBody issue={i} lang={lang} />
      {waiting && (
        <Section title={t('الملاحظة', 'Note')}>
          <TextField label={t('ما الذي حدث ولماذا', 'What happened and why')} textarea rows={4} maxLength={4000} optional
            value={note ?? i.note ?? ''} onChange={setNote} disabled={!i.can_manage} />
          {i.can_manage && <div><Button tone="secondary" busy={busy === 'note'} disabledReason={note === null || note === (i.note ?? '') ? t('لا تعديل للحفظ', 'Nothing to save') : undefined}
            onClick={() => act('note', () => marketingResultsApi.issueAct(i.id, 'note', note), ['تعذّر حفظ الملاحظة.', 'The note could not be saved.'])}>{t('حفظ الملاحظة', 'Save note')}</Button></div>}
        </Section>
      )}
      {waiting && i.approval && (
        <Section title={t('اعتماد العميل', 'Client approval')}>
          <ol className="mr-steps">{i.approval.steps.map((s) => (
            <li key={s.step_no}>
              <span>{s.who === 'client' ? (s.label || t('العميل نفسه', 'The client itself')) : s.who === 'role' ? t('دور في مساحة التسويق', 'A Marketing role') : t('شخص محدد', 'A named person')}</span>
              <span className="mr-quiet">{s.decision === 'approved' ? t(`اعتمد ${dayWords(s.decided_at?.slice(0, 10) ?? null, lang)}`, `Approved ${dayWords(s.decided_at?.slice(0, 10) ?? null, lang)}`)
                : s.decision === 'changes' ? t(`طلب تعديلًا: ${s.note ?? ''}`, `Asked for changes: ${s.note ?? ''}`) : i.approval!.next_step === s.step_no ? t('دوره الآن', 'Their turn now') : t('لم يصل دوره', 'Not their turn yet')}</span>
            </li>
          ))}</ol>
          {i.approval.can_decide && <div className="mr-actions">
            <Button tone="secondary" busy={busy === 'approved'} onClick={() => act('approved', () => marketingResultsApi.decide(i.id, 'approved'), ['تعذّر حفظ الاعتماد.', 'The approval could not be saved.'])}>{t('اعتماد', 'Approve')}</Button>
            <Button tone="quiet" onClick={() => { setChanges(''); setAsking(true); }}>{t('طلب تعديل', 'Ask for changes')}</Button>
          </div>}
        </Section>
      )}
      <Overlay open={asking} onClose={() => setAsking(false)} title={t('طلب تعديل', 'Ask for changes')}
        primary={{ label: t('إرسال الطلب', 'Send the request'), busy: busy === 'changes',
          disabledReason: changes.trim() ? undefined : t('اكتب ما الذي يجب تغييره.', 'Say what should change.'),
          onClick: async () => { if (await act('changes', () => marketingResultsApi.decide(i.id, 'changes', changes.trim()), ['تعذّر حفظ الطلب.', 'The request could not be saved.'])) setAsking(false); } }}
        secondary={{ label: t('إلغاء', 'Cancel'), onClick: () => setAsking(false) }}>
        <TextField label={t('ما الذي يجب تغييره؟', 'What should change?')} textarea rows={4} maxLength={1000} value={changes} onChange={setChanges} />
        <p className="mr-quiet">{t('يُعاد هذا الإصدار مع ملاحظتك إلى من أعدّه، ليعدّل التقرير ويصدره من جديد.', 'This issue goes back to whoever prepared it with your note, to change the report and issue it again.')}</p>
      </Overlay>
      <ConfirmAction open={withdrawing} onClose={() => setWithdrawing(false)} title={t('سحب هذا الإصدار؟', 'Withdraw this issue?')}
        consequence={t('يبقى الإصدار محفوظًا بأرقامه، ويُعلَّم أنه سُحب فلا يُرسل بعد اليوم. لا يُلغى السحب؛ أصدر التقرير من جديد إن احتجت.', 'The issue is kept with its numbers and marked withdrawn, so it is not sent again. Withdrawing cannot be undone; issue the report again if you need to.')}
        actionLabel={t('سحب الإصدار', 'Withdraw issue')}
        onConfirm={async () => { await act('withdraw', () => marketingResultsApi.issueAct(i.id, 'withdraw'), ['تعذّر السحب.', 'It could not be withdrawn.']); setWithdrawing(false); }} />
    </div>
  );
}

/** The issue's content in its sections, as it will print. */
export function IssueBody({ issue: i, lang }: { issue: ReportIssue; lang: Lang }) {
  const ar = lang === 'ar';
  const t = (a: string, e: string) => (ar ? a : e);
  const n = i.numbers;
  const r = n.campaigns;
  const has = (s: keyof typeof SECTION_LABEL) => i.report.sections.includes(s);
  const changed = useMemo(() => whatChanged(r, lang, { label: (l) => lineLabel(l, 'campaign', lang) }), [r, lang]);
  const client = n.report.client;
  return <article className="mr-print">
    <header className="mr-print__head">
      {/* On paper the page head is hidden: the issue names its report and, until issued, says it is not final (N-1). */}
      <h1 className="mr-print__title">{i.report.name}</h1>
      {i.status !== 'issued' && <p className="mr-print__status">{issueStatusWords(i, ar)}</p>}
      <p className="mr-quiet">{[
        n.report.scope === 'all_clients' ? t('كل العملاء', 'Every client') : clientName(client, ar),
        n.report.project, t(`${dayWords(i.from, lang)} – ${dayWords(i.to, lang)}`, `${dayWords(i.from, lang)} – ${dayWords(i.to, lang)}`),
        i.made_by ? t(`أعدّه ${i.made_by}`, `Prepared by ${i.made_by}`) : null,
      ].filter(Boolean).join(' · ')}</p>
      {n.report.intro && <p>{n.report.intro}</p>}
      {i.note && i.status !== 'waiting' && <p className="mr-note">{i.note}</p>}
    </header>
    <CoverageNote coverage={r.coverage} lang={lang} />
    {has('summary') && <Section title={SECTION_LABEL.summary[ar ? 0 : 1]}>
      <KeyFigures label={SECTION_LABEL.summary[ar ? 0 : 1]} items={[
        { key: 'interested', label: t('مهتمون جدد', 'New interested'), value: num(r.totals.interested) },
        { key: 'bookings', label: t('حجوزات موقّعة', 'Signed reservations'), value: num(r.totals.bookings) },
        { key: 'sales', label: t('مبيعات', 'Sales'), value: num(r.totals.sales), hint: r.totals.sales ? valueWords(r.totals, r.currency, lang) : undefined },
        { key: 'spend', label: t('الإنفاق', 'Spend'), value: spendWords(r.totals, r.currency, lang), kind: 'text', hint: `${t('العائد', 'Return')}: ${roasWords(r.totals, lang)}` },
      ]} />
      {changed.length > 0 && <ul className="mr-changed__list">{changed.map((c) => <li key={c}>{c}</li>)}</ul>}
    </Section>}
    {has('funnel') && <Section title={SECTION_LABEL.funnel[ar ? 0 : 1]}><Funnel report={r} lang={lang} />
      {n.months.rows.length > 1 && <Months report={n.months} lang={lang} />}</Section>}
    {has('campaigns') && <Section title={SECTION_LABEL.campaigns[ar ? 0 : 1]}><ResultsTable rows={r.rows} group="campaign" currency={r.currency} lang={lang} all /></Section>}
    {has('sources') && n.sources && <Section title={SECTION_LABEL.sources[ar ? 0 : 1]}><ResultsTable rows={n.sources.first} group="source" currency={n.sources.currency} lang={lang} all /></Section>}
    {has('projects') && n.projects && <Section title={SECTION_LABEL.projects[ar ? 0 : 1]}><ResultsTable rows={n.projects.rows} group="project" currency={n.projects.currency} lang={lang} all /></Section>}
    {has('journeys') && n.journeys && <Section title={SECTION_LABEL.journeys[ar ? 0 : 1]}>
      {n.journeys.length === 0 ? <p className="mr-quiet">{t('لا عملاء جدد في هذه الفترة.', 'No new clients in this period.')}</p>
        : <ul className="mr-pairs">{n.journeys.slice(0, 10).map((p) => <li key={`${p.first}|${p.reached}`}>
          <span>{ar ? `${sourceLabel(p.first, lang)} ← ${stepLabel(p.reached, lang)}` : `${sourceLabel(p.first, lang)} → ${stepLabel(p.reached, lang)}`}</span>
          <strong>{ar ? countAr(p.clients, 'عميل', 'عميلان', 'عملاء', 'عميلًا') : `${num(p.clients)} ${p.clients === 1 ? 'client' : 'clients'}`}</strong>
        </li>)}</ul>}
    </Section>}
  </article>;
}

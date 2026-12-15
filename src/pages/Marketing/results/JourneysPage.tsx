/**
 * /m/results/journeys «رحلة العميل»: the most common paths from a first source to how far clients went, and each client's
 * journey. A client's name shows only to someone who may see that client in Sales; otherwise «عميل» and a short code.
 */
import { useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { DataList, type DataColumn } from '@/components/ui/standard/DataList';
import { FailedState, LoadingShapes, NoAccessState } from '@/components/ui/standard/States';
import {
  countAr, dayWords, eventLabel, useResultsApi, moneyWords, num, sourceLabel, stepLabel,
  type ClientLabel, type JourneyEvent, type JourneyLine, type JourneysReport,
} from '@/lib/marketingResults';
import { MarketingFilterRow, type MarketingFilter } from '../MarketingFilterRow';
import { MarketingPageHead } from '../MarketingPageHead';
import { isNoAccess, PeriodChoice, refusal, Section, useLang, useLoad, useResultsControls, type Lang } from './shared';

const PAGE = 50;
type Step = JourneysReport['step'];
const STEPS: Step[] = ['any', 'visit', 'booking', 'sale'];

export const labelText = (label: ClientLabel, lang: Lang) => label.name ?? (lang === 'ar' ? `عميل ${label.code}` : `Client ${label.code}`);

export function JourneysPage() {
  const marketingResultsApi = useResultsApi();
  const { lang, t } = useLang();
  const c = useResultsControls();
  const location = useLocation();
  const navigate = useNavigate();
  const asked = new URLSearchParams(location.search).get('step') as Step | null;
  const step: Step = asked && STEPS.includes(asked) ? asked : 'any';
  // The page of the list is kept in the address too, so Back from a client's journey returns to it (UI-09).
  const [offset, setOffsetHere] = useState(() => Math.max(0, Number(new URLSearchParams(location.search).get('row')) || 0));
  const setOffset = (next: number) => {
    setOffsetHere(next);
    const params = new URLSearchParams(location.search);
    if (next > 0) params.set('row', String(next)); else params.delete('row');
    const q = params.toString();
    navigate({ pathname: location.pathname, search: q ? `?${q}` : '' }, { replace: true });
  };
  const setStep = (v: string) => {
    const params = new URLSearchParams(location.search);
    if (v === 'any') params.delete('step'); else params.set('step', v);
    params.delete('row');
    const q = params.toString();
    setOffsetHere(0);
    navigate({ pathname: location.pathname, search: q ? `?${q}` : '' }, { replace: true });
  };
  const key = [c.from, c.to, c.client, c.project, step, offset].join('|');
  const load = useLoad(key, () => marketingResultsApi.journeys({ from: c.from, to: c.to, client: c.client, project: c.project, step, limit: PAGE, offset }));
  const stepFilter: MarketingFilter = {
    key: 'step', label: t('العملاء', 'Clients'), value: step, onChange: setStep,
    options: [
      { value: 'any', label: t('من وصل في الفترة', 'Who arrived in the period') },
      { value: 'visit', label: t('من زار في الفترة', 'Who visited in the period') },
      { value: 'booking', label: t('من وقّع حجزًا في الفترة', 'Who signed a reservation in the period') },
      { value: 'sale', label: t('من اشترى في الفترة', 'Who bought in the period') },
    ],
  };
  const head = (
    <MarketingPageHead title={t('رحلة العميل', 'Client journey')}
      help={t(
        'كيف وصل كل عميل وإلى أين وصل: أول مصدر، وآخر ما تواصل منه، والزيارة، والحجز الموقّع، والبيع ومدته. «المسارات الأكثر» تجمع العملاء حسب أول مصدر وآخر خطوة بلغوها. اسم العميل يظهر لمن يرى العميل في المبيعات فقط.',
        'How each client arrived and how far they went: first source, what last touched them, the visit, the signed reservation, the sale and how long it took. «Most common paths» groups clients by first source and the last step they reached. A client’s name shows only to someone who sees the client in Sales.')} />
  );
  const filters = <div className="mr-controls"><PeriodChoice c={c} lang={lang} /><MarketingFilterRow label={t('تصفية الرحلات', 'Filter journeys')} filters={[stepFilter]}
    onClear={() => { setOffsetHere(0); c.clear(); setStep('any'); }} /></div>;
  if (load.state === 'failed') {
    return <div className="mw-page mr-page">{head}{filters}{isNoAccess(load.error)
      ? <NoAccessState message={refusal(load.error, lang, ['', ''])} />
      : <FailedState message={refusal(load.error, lang, ['تعذّر تحميل الرحلات.', 'The journeys could not be loaded.'])} onRetry={load.reload} />}</div>;
  }
  if (load.state === 'loading') return <div className="mw-page mr-page">{head}{filters}<LoadingShapes variant="list" /></div>;
  const r = load.value;
  type Row = JourneyLine & { id: string; [key: string]: unknown };
  const columns: DataColumn<Row>[] = [
    { key: 'client', label: t('العميل', 'Client'), kind: 'text', primary: true, phone: 'title', value: (j) => labelText(j.label, lang) },
    { key: 'added', label: t('وصل', 'Arrived'), kind: 'text', phone: 'fact', value: (j) => dayWords(j.added_at.slice(0, 10), lang) },
    { key: 'first', label: t('أول مصدر', 'First source'), kind: 'text', phone: 'fact', value: (j) => j.first_campaign ?? sourceLabel(j.first, lang) },
    { key: 'last', label: t('آخر مصدر', 'Last source'), kind: 'text', phone: false, value: (j) => j.last_campaign ?? sourceLabel(j.last, lang) },
    { key: 'project', label: t('المشروع', 'Project'), kind: 'text', phone: false, value: (j) => j.project ?? '—' },
    { key: 'reached', label: t('بلغ', 'Reached'), kind: 'text', phone: 'chip', value: (j) => stepLabel(j.reached, lang) },
    { key: 'days', label: t('أيام حتى البيع', 'Days to sale'), kind: 'text', phone: false, value: (j) => (j.days_to_sale === null ? '—' : num(j.days_to_sale)) },
  ];
  return (
    <div className="mw-page mr-page">
      {head}
      {filters}
      {r.patterns.length > 0 && (
        <Section title={t('المسارات الأكثر', 'Most common paths')}>
          <ul className="mr-pairs">{r.patterns.slice(0, 8).map((p) => (
            <li key={`${p.first}|${p.reached}`}>
              <span>{t(`${sourceLabel(p.first, lang)} ← ${stepLabel(p.reached, lang)}`, `${sourceLabel(p.first, lang)} → ${stepLabel(p.reached, lang)}`)}
                {p.median_days_to_sale !== null && <span className="mr-quiet"> · {halfBought(p.median_days_to_sale, t)}</span>}</span>
              <strong>{t(countAr(p.clients, 'عميل', 'عميلان', 'عملاء', 'عميلًا'), `${num(p.clients)} ${p.clients === 1 ? 'client' : 'clients'}`)}</strong>
            </li>
          ))}</ul>
        </Section>
      )}
      <Section title={t(`العملاء (${num(r.total)})`, `Clients (${num(r.total)})`)}>
        <DataList<Row> rows={r.journeys.map((j) => ({ ...j, id: j.client_id }))} columns={columns} autoMore={false} openCue keepPlace="marketing-journeys"
          getHref={(j) => c.link(`/m/results/journeys/${j.client_id}`)} onOpen={(j) => navigate(c.link(`/m/results/journeys/${j.client_id}`))}
          empty={{ text: t('لا عملاء في هذه الفترة.', 'No clients in this period.') }} />
        {r.total > PAGE && (
          <div className="mr-pager">
            <Button tone="secondary" disabledReason={offset === 0 ? t('هذه أول صفحة', 'This is the first page') : undefined} onClick={() => setOffset(Math.max(0, offset - PAGE))}>{t('السابق', 'Previous')}</Button>
            <span className="mr-quiet">{t(`${num(offset + 1)}–${num(Math.min(offset + PAGE, r.total))} من ${num(r.total)}`, `${num(offset + 1)}–${num(Math.min(offset + PAGE, r.total))} of ${num(r.total)}`)}</span>
            <Button tone="secondary" disabledReason={offset + PAGE >= r.total ? t('هذه آخر صفحة', 'This is the last page') : undefined} onClick={() => setOffset(offset + PAGE)}>{t('التالي', 'Next')}</Button>
          </div>
        )}
      </Section>
    </div>
  );
}

/** /m/results/journeys/:clientId: one client's journey, step by step. */
export function ClientJourneyPage() {
  const marketingResultsApi = useResultsApi();
  const { lang, ar, t } = useLang();
  const { clientId = '' } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const load = useLoad(clientId, () => marketingResultsApi.clientJourney(clientId));
  const Back = ar ? ArrowRight : ArrowLeft;
  const back = <Link className="standard-button standard-button--secondary standard-icon-button" to={`/m/results/journeys${location.search}`}
    aria-label={t('رحلة العميل', 'Client journey')} title={t('رحلة العميل', 'Client journey')}><Back size={20} aria-hidden /></Link>;
  if (load.state === 'failed') {
    return <div className="mw-page mr-page"><MarketingPageHead title={t('رحلة العميل', 'Client journey')} back={back} />
      {isNoAccess(load.error) ? <NoAccessState message={refusal(load.error, lang, ['', ''])} />
        : <FailedState message={refusal(load.error, lang, ['تعذّر تحميل رحلة العميل.', 'The journey could not be loaded.'])} onRetry={load.reload} />}</div>;
  }
  if (load.state === 'loading') return <div className="mw-page mr-page"><MarketingPageHead title={t('رحلة العميل', 'Client journey')} back={back} /><LoadingShapes variant="record" /></div>;
  const j = load.value;
  return (
    <div className="mw-page mr-page">
      <MarketingPageHead title={labelText(j.label, lang)} back={back} kind={t('رحلة عميل', 'Client journey')}
        secondary={j.can_open ? { label: t('فتح العميل في المبيعات', 'Open in Sales'), onClick: () => navigate(`/model/clients/${j.client_id}`) } : undefined} />
      <p className="mr-quiet">{t(`أول مصدر: ${sourceLabel(j.first, lang)} · آخر مصدر: ${sourceLabel(j.last, lang)}`, `First source: ${sourceLabel(j.first, lang)} · Last source: ${sourceLabel(j.last, lang)}`)}</p>
      {j.label.masked && <p className="mr-note" role="note">{t('الاسم مخفي لأنك لا ترى هذا العميل في المبيعات.', 'The name is hidden because you do not see this client in Sales.')}</p>}
      <ol className="mr-timeline" aria-label={t('خطوات العميل', 'The client’s steps')}>
        {j.steps.map((e, i) => <li key={`${e.kind}-${e.at ?? i}-${i}`} data-kind={e.kind}><Event event={e} lang={lang} /></li>)}
      </ol>
    </div>
  );
}

function Event({ event: e, lang }: { event: JourneyEvent; lang: Lang }) {
  const ar = lang === 'ar';
  const facts: string[] = [];
  if (e.kind === 'touch') {
    if (e.campaign) facts.push(e.campaign);
    if (e.channel) facts.push(sourceLabel(`channel:${e.channel}`, lang));
  }
  if (e.kind === 'ad_arrival') { if (e.campaign) facts.push(e.campaign); if (e.ad) facts.push(e.ad); }
  if (e.kind === 'added') {
    if (e.answer) facts.push(ar ? `قال: ${sourceLabel(`answer:${e.answer}`, lang)}` : `Said: ${sourceLabel(`answer:${e.answer}`, lang)}`);
  }
  if ((e.kind === 'visit' || e.kind === 'booking' || e.kind === 'sale') && e.project) facts.push(e.project);
  if ((e.kind === 'booking' || e.kind === 'sale') && e.number) facts.push(ar ? `رقم ${e.number}` : `No. ${e.number}`);
  if (e.kind === 'booking' && e.status === 'cancelled') facts.push(ar ? 'أُلغي بعد التوقيع' : 'Cancelled after signing');
  if (e.kind === 'sale') facts.push(e.value === null || e.value === undefined ? (ar ? 'السعر غير مسجّل' : 'Price not recorded') : moneyWords(e.value, 'SAR', lang));
  return <>
    <span className="mr-timeline__when">{e.at ? dayWords(e.at.slice(0, 10), lang) : (ar ? 'الوقت غير معروف' : 'Time unknown')}</span>
    <span className="mr-timeline__what">{eventLabel(e.kind, lang)}</span>
    {facts.length > 0 && <span className="mr-quiet">{facts.join(' · ')}</span>}
  </>;
}

/** The median wait to a sale, said as people say it: the same day, a day, two days, three to ten days, or more. */
function halfBought(days: number, t: (ar: string, en: string) => string): string {
  if (days <= 0) return t('نصفهم اشترى في يوم وصوله', 'half bought the day they arrived');
  if (days === 1) return t('نصفهم اشترى خلال يوم', 'half bought within a day');
  if (days === 2) return t('نصفهم اشترى خلال يومين', 'half bought within 2 days');
  if (days <= 10) return t(`نصفهم اشترى خلال ${num(days)} أيام`, `half bought within ${num(days)} days`);
  return t(`نصفهم اشترى خلال ${num(days)} يومًا`, `half bought within ${num(days)} days`);
}

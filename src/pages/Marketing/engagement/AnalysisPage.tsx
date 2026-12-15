import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { BarList, ColumnChart, StackedBar } from '@/components/ui/standard/Charts';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { EmptyLine } from '@/components/ui/standard/EmptyLine';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { KeyFigures, type KeyFigureItem } from '@/components/ui/standard/KeyFigure';
import { FailedState, LoadingShapes, NoAccessState } from '@/components/ui/standard/States';
import { StatusChip } from '@/components/ui/standard/Chips';
import { toDateValue, addDays } from '@/components/ui/standard/dates';
import { useMarketingClient } from '@/lib/marketingClients';
import type { Mention } from '@/lib/marketingEngagement/api';
import { SENTIMENT, counted, dayShort, platformWord, reasonText, sentimentTone, topicWord, whenText } from '@/lib/marketingEngagement/words';
import { MarketingPageHead } from '../MarketingPageHead';
import { useStudio } from '../StudioWorkspace';
import { useCanOpen } from '../workspace/context';
import { NO_ME, useEngagementApi, useEngagementMe, useRead } from './shared';
import './engagement.css';

const PERIODS = [7, 30, 90];
const SHOWN = 5;

/**
 * /m/engagement/analysis: what people say about the company and its projects, from every comment and message read
 * (by the AI while the company's switch is on, or by a person). Counts never treat what is not read yet as neutral;
 * the written summary is the AI's, saved per period and per chosen client, project and platform.
 */
export function AnalysisPage() {
  const s = useStudio();
  const { text, ar } = s;
  const language = ar ? 'ar' : 'en';
  const api = useEngagementApi();
  const me = useEngagementMe();
  const canOpen = useCanOpen();
  const { clientId, ready: clientsReady } = useMarketingClient();
  const [days, setDays] = useState(30);
  const today = toDateValue(new Date());
  const period = useMemo(() => ({ from: addDays(today, -(days - 1)), to: today }), [today, days]);
  const query = { ...period, client_id: clientId, project_id: s.project || null };
  const key = JSON.stringify(query);
  const can = (me.data ?? NO_ME).can;
  const analysis = useRead(() => api.analysis(query), key, can.analysis && clientsReady);
  const [working, setWorking] = useState<'read' | 'write' | null>(null);
  // Reading stops when the person leaves the page: no more batches are billed for a page nobody is looking at.
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  const [readSoFar, setReadSoFar] = useState<number | null>(null);
  const fail = (e: unknown) => setFailure((b) => ({ message: reasonText(e, language), attempt: (b?.attempt ?? 0) + 1 }));

  const title = text('تحليل الآراء', 'Opinion analysis');
  if (me.loading && !me.data) return <div className="mw-page"><LoadingShapes variant="cards" label={text('جارٍ تحميل التحليل', 'Loading the analysis')} /></div>;
  if (me.error && !me.data) return <div className="mw-page"><FailedState message={reasonText(me.error, language)} onRetry={() => void me.reload()} /></div>;
  if (!can.analysis) {
    return <div className="mw-page"><h1 className="standard-visually-hidden">{title}</h1>
      <NoAccessState message={text('فتح تحليل الآراء يحتاج صلاحية «فتح تحليل آراء الناس».', 'Opening the analysis needs the "Open the analysis of what people say" permission.')} /></div>;
  }
  const on = Boolean(me.data?.settings.analysis_enabled);
  const a = analysis.data;

  // Reads batches of 40 until nothing is left or the person leaves; each batch is billed to the AI budget.
  const readAll = async () => {
    setWorking('read'); setFailure(null); setReadSoFar(0);
    try {
      let total = 0;
      for (let round = 0; round < 25 && alive.current; round += 1) {
        const r = await api.analyse({ client_id: clientId, project_id: s.project || null });
        total += r.read; setReadSoFar(total);
        if (r.read === 0 || r.remaining === 0) break;
      }
      await analysis.reload();
    } catch (e) { fail(e); await analysis.reload(); } finally { setWorking(null); }
  };
  const write = async () => {
    setWorking('write'); setFailure(null);
    try { await api.summarise(query); await analysis.reload(); } catch (e) { fail(e); } finally { setWorking(null); }
  };
  const n = (count: number, ar: [string, string, string, string], en: [string, string]) => counted(count, ar, en, language);
  const negativeHint = (k: number) => text(k === 1 ? 'منها واحدة سلبية' : k === 2 ? 'منها اثنتان سلبيتان' : `منها ${k} آراء سلبية`, `${k} negative`);
  const offReason = !can.analysis_run ? text('يحتاج صلاحية «قراءة الآراء بالذكاء الاصطناعي».', 'Needs the "Read opinions with AI" permission.')
    : !on ? text('قراءة الآراء بالذكاء الاصطناعي متوقفة لشركتك.', 'Reading opinions with AI is off for your company.') : undefined;
  const readReason = offReason ?? (a && a.unread === 0 ? text('قُرئ كل ما كُتب في هذه الفترة.', 'Everything written in this period is read.') : undefined);
  const writeReason = offReason ?? (me.data?.inbox_scope !== 'all'
    ? text('الملخص يقرأ كل محادثات الفترة، فيكتبه من يرى الوارد كله.', 'A summary reads every conversation of the period, so it is written by someone who sees the whole inbox.')
    : undefined) ?? (a && a.total === 0 ? text('لم يُكتب شيء في هذه الفترة.', 'Nothing was written in this period.') : undefined);

  const share = (n: number) => (a && a.read > 0 ? Math.round((n / a.read) * 100) : 0);
  const figures: KeyFigureItem[] = a ? [
    { key: 'total', label: text('ما كتبه الناس', 'What people wrote'), value: a.total,
      hint: a.unread ? text(`لم يُقرأ منه ${a.unread}`, `${a.unread} not read yet`) : text(`في ${n(a.conversations, ['محادثة واحدة', 'محادثتين', 'محادثات', 'محادثة'], ['conversation', 'conversations'])}`, `In ${n(a.conversations, ['', '', '', ''], ['conversation', 'conversations'])}`) },
    { key: 'positive', label: text('إيجابي', 'Positive'), value: a.sentiment.positive, hint: text(`${share(a.sentiment.positive)}% مما قُرئ`, `${share(a.sentiment.positive)}% of those read`) },
    { key: 'negative', label: text('سلبي', 'Negative'), value: a.sentiment.negative, tone: a.sentiment.negative ? 'danger' : 'default', hint: text(`${share(a.sentiment.negative)}% مما قُرئ`, `${share(a.sentiment.negative)}% of those read`) },
    { key: 'buying', label: text('اهتمام بالشراء', 'Buying interest'), value: a.buying_threads, hint: text(!a.sent_to_sales ? 'لم يُرسل أحد منهم إلى المبيعات بعد' : a.sent_to_sales === 1 ? 'أُرسل واحد منهم إلى المبيعات' : a.sent_to_sales === 2 ? 'أُرسل اثنان منهم إلى المبيعات' : `أُرسل منهم ${a.sent_to_sales} إلى المبيعات`, `${a.sent_to_sales} sent to Sales`) },
  ] : [];

  const inbox = (extra: string) => `/m/engagement?eng-view=all&${extra}`;
  const mentions = (list: Mention[], empty: string) => list.length === 0 ? <EmptyLine message={empty} /> : (
    <ul className="eng-mentions">{list.slice(0, SHOWN).map((m) => (
      <li key={m.item_id}>
        <Link className="eng-mention" to={`/m/engagement/${m.thread_id}`}>
          <span className="eng-mention__who"><bdi>{m.person_name || text('شخص من المنصة', 'Someone on the platform')}</bdi> · {platformWord(m.platform, language)} · {whenText(m.sent_at, language)}</span>
          <span className="eng-mention__body"><bdi>{m.body}</bdi></span>
        </Link>
      </li>))}</ul>);

  return (
    <div className="mw-page eng-page">
      <MarketingPageHead title={title}
        primary={can.analysis_run ? { label: working === 'read' && readSoFar ? text(`قُرئ ${readSoFar}…`, `${readSoFar} read…`) : text('قراءة ما لم يُقرأ', 'Read what is not read yet'), onClick: readAll, busy: working === 'read', disabledReason: working === 'write' ? text('ما زال الملخص يُكتب.', 'The summary is still being written.') : readReason } : undefined}
        secondary={can.analysis_run ? { label: text('كتابة ملخص الفترة', 'Write the period\'s summary'), onClick: write, busy: working === 'write', disabledReason: working === 'read' ? text('ما زالت القراءة جارية.', 'Reading is still under way.') : writeReason } : undefined}
        refresh={{ onClick: () => void analysis.reload(), busy: analysis.loading }}
        help={<p>{text('يقرأ الذكاء الاصطناعي كل تعليق ورسالة: هل الرأي إيجابي أو سلبي، وعمّ يتحدث، وهل فيه سؤال أو اهتمام بالشراء. ما لم يُقرأ بعد لا يُحسب محايدًا. ويمكن لأي شخص تصحيح قراءة من التعليق نفسه، ولا تستبدل القراءة الآلية قراءته. كل قراءة تُخصم من رصيد الذكاء الاصطناعي لشركتك.',
          'The AI reads every comment and message: whether the opinion is positive or negative, what it is about, and whether it asks a question or shows buying interest. What is not read yet is never counted as neutral. Anyone can correct a reading on the comment itself, and the AI never replaces their reading. Each reading uses your company\'s AI budget.')}</p>} />
      {!on && <p className="app-notice eng-line" role="note">{text('قراءة الآراء بالذكاء الاصطناعي متوقفة لشركتك، فتُحسب هنا القراءات اليدوية وحدها.', 'Reading opinions with AI is off for your company, so only readings made by hand count here.')}
        {can.settings && canOpen('/m/settings') && <> <Link className="eng-link" to="/m/settings?tab=engagement">{text('افتح إعدادات التفاعل', 'Open Engagement settings')}</Link></>}</p>}
      <div className="mw-periods">
        <ChoiceButtons label={text('الفترة', 'Period')} value={String(days)} onChange={(v) => setDays(Number(v))}
          options={PERIODS.map((d) => ({ value: String(d), label: text(`آخر ${counted(d, ['يوم', 'يومين', 'أيام', 'يومًا'], ['day', 'days'], 'ar')}`, `Last ${d} days`) }))} />
      </div>
      {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onClose={() => setFailure(null)} />}
      {analysis.error && !a ? <FailedState message={reasonText(analysis.error, language)} onRetry={() => void analysis.reload()} />
        : !a ? <LoadingShapes variant="cards" label={text('جارٍ تحميل التحليل', 'Loading the analysis')} />
          : a.total === 0 ? <EmptyLine message={text('لم يكتب أحد شيئًا في هذه الفترة. حين تصل تعليقات ورسائل، يظهر هنا ما يقوله الناس.', 'Nobody wrote anything in this period. Once comments and messages arrive, what people say shows here.')} />
            : <>
              <KeyFigures label={text('أرقام الفترة', 'Figures for the period')} items={figures} />
              <div className="eng-grid">
                <section className="eng-card eng-card--wide" aria-labelledby="eng-digest">
                  <h2 id="eng-digest" className="eng-card__title">{text('ملخص ما يقوله الناس', 'What people are saying')}</h2>
                  {a.digest ? <>
                    <p className="eng-digest">{ar ? a.digest.summary_ar : a.digest.summary_en}</p>
                    {a.digest.points.length > 0 && <ul className="eng-points">{a.digest.points.map((p, i) => (
                      <li key={i}><StatusChip tone={sentimentTone(p.sentiment)}>{topicWord(p.topic, language)}</StatusChip> <span>{ar ? p.ar : p.en}</span></li>))}</ul>}
                    <p className="eng-reason">{text(`كُتب ${whenText(a.digest.created_at, 'ar')} من قراءة ${a.digest.item_count === 1 ? 'تعليق أو رسالة واحدة' : a.digest.item_count === 2 ? 'اثنين من التعليقات والرسائل' : `${a.digest.item_count} من التعليقات والرسائل`}.`, `Written ${whenText(a.digest.created_at, 'en')} from ${a.digest.item_count} ${a.digest.item_count === 1 ? 'comment or message' : 'comments and messages'}.`)}</p>
                  </> : <EmptyLine message={text('لم يُكتب ملخص لهذه الفترة بعد.', 'No summary for this period yet.')}
                    action={can.analysis_run ? { label: text('كتابة ملخص الفترة', 'Write the period\'s summary'), onClick: () => void write(), disabledReason: writeReason } : undefined} />}
                </section>
                <section className="eng-card" aria-label={text('الآراء', 'Opinions')}>
                  <StackedBar label={text('الآراء', 'Opinions')} parts={[
                    { key: 'positive', label: text(...SENTIMENT.positive), value: a.sentiment.positive, tone: 'success' },
                    { key: 'neutral', label: text(...SENTIMENT.neutral), value: a.sentiment.neutral, tone: 'sand' },
                    { key: 'negative', label: text(...SENTIMENT.negative), value: a.sentiment.negative, tone: 'danger' },
                    { key: 'unread', label: text(...SENTIMENT.unread), value: a.unread, tone: 'quiet' },
                  ]} />
                  <p className="eng-line">{text(`${a.questions ? n(a.questions, ['سؤال واحد', 'سؤالان', 'أسئلة', 'سؤالًا'], ['question', 'questions']) : 'لا أسئلة'}، و${a.replied ? `رددنا في ${n(a.replied, ['محادثة واحدة', 'محادثتين', 'محادثات', 'محادثة'], ['conversation', 'conversations'])}` : 'لم نرد في أي محادثة بعد'}.`, `${a.questions} questions, and we replied in ${a.replied} conversations.`)}</p>
                </section>
                <section className="eng-card eng-card--wide" aria-label={text('كل يوم', 'Each day')}>
                  <ColumnChart label={text('ما كُتب كل يوم', 'Written each day')}
                    categories={a.days.map((d) => ({ key: d.day, label: dayShort(d.day, language) }))}
                    series={[
                      { key: 'positive', label: text(...SENTIMENT.positive), tone: 'success' },
                      { key: 'neutral', label: text(...SENTIMENT.neutral), tone: 'sand' },
                      { key: 'negative', label: text(...SENTIMENT.negative), tone: 'danger' },
                      { key: 'unread', label: text(...SENTIMENT.unread), tone: 'quiet' },
                    ]}
                    values={Object.fromEntries(a.days.map((d) => [d.day, { positive: d.positive, neutral: d.neutral, negative: d.negative, unread: d.unread }]))} />
                </section>
                <section className="eng-card" aria-label={text('المواضيع', 'Topics')}>
                  {a.topics.length ? <BarList label={text('عمّ يتحدثون', 'What they talk about')} items={a.topics.map((t) => ({ key: t.topic, label: topicWord(t.topic, language), value: t.total,
                    tone: t.negative > t.positive ? 'danger' as const : 'shade' as const,
                    hint: t.negative ? negativeHint(t.negative) : undefined }))} />
                    : <EmptyLine message={text('تظهر المواضيع بعد قراءة الآراء.', 'Topics show once opinions are read.')} />}
                </section>
                <section className="eng-card" aria-label={text('المنصات', 'Platforms')}>
                  <BarList label={text('حسب المنصة', 'By platform')} items={a.platforms.map((p) => ({ key: p.platform, label: platformWord(p.platform, language), value: p.total, tone: 'shade' as const,
                    hint: p.negative ? negativeHint(p.negative) : undefined }))} />
                </section>
                {!s.project && a.projects.length > 0 && <section className="eng-card" aria-label={text('المشاريع', 'Projects')}>
                  <BarList label={text('حسب المشروع', 'By project')} items={a.projects.map((p) => ({ key: p.project_id, label: p.name ?? '—', value: p.total, tone: 'shade' as const,
                    hint: p.negative ? negativeHint(p.negative) : undefined }))} />
                </section>}
                <section className="eng-card" aria-labelledby="eng-negatives">
                  <h2 id="eng-negatives" className="eng-card__title">{text('آراء سلبية', 'Negative opinions')}</h2>
                  {mentions(a.negatives, text('لا آراء سلبية في هذه الفترة.', 'No negative opinions in this period.'))}
                  {a.negatives.length > SHOWN && <Link className="eng-link" to={inbox('eng-x-opinion=negative')}>{text('عرض الكل في الوارد', 'See them all in the inbox')}</Link>}
                </section>
                <section className="eng-card" aria-labelledby="eng-questions">
                  <h2 id="eng-questions" className="eng-card__title">{text('أسئلة الناس', 'Questions people asked')}</h2>
                  {mentions(a.questions_list, text('لا أسئلة في هذه الفترة.', 'No questions in this period.'))}
                </section>
              </div>
            </>}
    </div>
  );
}

// My turn: everything from all products that waits for this person, in three lists: reply, do, check.
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { EmptyLine } from '@/components/ui/standard/EmptyLine';
import { EmptyState } from '@/components/ui/standard/States';
import { PageTop } from '@/components/ui/standard/PageTop';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { useUndoableAction } from '@/components/ui/standard/useUndoableAction';
import { pr, type Turn, type TurnItem } from '../../../data/products';
import type { LoadState } from '../ui';
import { Card, GoalRow, PageState, Row, Rows, useArea, useFail, useWords, whenWords } from './parts';
import { docName, commentsWords, fullName, planLevel, linesWords, talkWords } from './words';

export default function TurnPage({ state, reload, refresh }: { state: LoadState<Turn>; reload: () => void; refresh: () => void }) {
  const { navigate, me } = useArea();
  const { t } = useWords();
  const phone = useNarrowScreen();
  const { report, banner } = useFail();
  const top = <PageTop title={t('المطلوب مني', 'My turn')} phone={phone} help={{ topic: t('المطلوب مني', 'My turn'), content: t('كل ما ينتظرك من جميع المنتجات: ما يحتاج ردك، وما عليك إنجازه، وما ينتظر فحصك.', 'Everything that waits for you across all products: what needs your answer, what you have to do, and what waits for your check.') }} refresh={{ onClick: refresh }} />;
  if (state.kind !== 'ready') return <>{top}<PageState state={state} onRetry={reload} variant="list" /></>;
  const { reply, check } = state.data; const work = state.data.do;
  const empty = reply.length + work.length + check.length === 0;
  return (
    <div className="mx-auto flex w-full max-w-[1500px] flex-col gap-4">
      {top}
      {banner}
      {empty ? <EmptyState message={t(`لا شيء ينتظرك الآن${me.name ? `، ${me.name}` : ''}`, `Nothing waits for you right now${me.name ? `, ${me.name}` : ''}`)} action={{ label: t('فتح المنتجات', 'Open products'), onClick: () => navigate({ name: 'products' }) }} /> : (
        <div className="grid items-start gap-4 lg:grid-cols-2 min-[1500px]:grid-cols-3">
          <Card title={`${t('الرد', 'Reply')} (${reply.length})`}>
            {reply.length === 0 ? <EmptyLine message={t('لا أحد ينتظر ردك', 'Nobody waits for your answer')} /> : <Rows label={t('الرد', 'Reply')}>{reply.map((item) => <Item key={item.id} item={item} onSeen={refresh} report={report} />)}</Rows>}
          </Card>
          <Card title={`${t('العمل', 'Do')} (${work.length})`}>
            {work.length === 0 ? <EmptyLine message={t('لا أهداف مسندة إليك', 'No goals are yours')} /> : <Rows label={t('العمل', 'Do')}>{work.map((item) => (item.type === 'goal' && item.goal ? <li key={item.id}><GoalRow goal={item.goal} showProduct /></li> : <Item key={item.id} item={item} onSeen={refresh} report={report} />))}</Rows>}
          </Card>
          <Card title={`${t('الفحص', 'Check')} (${check.length})`}>
            {check.length === 0 ? <EmptyLine message={t('لا شيء ينتظر فحصك', 'Nothing waits for your check')} /> : <Rows label={t('الفحص', 'Check')}>{check.map((item) => <Item key={item.id} item={item} onSeen={refresh} report={report} />)}</Rows>}
          </Card>
        </div>
      )}
    </div>
  );
}

function Item({ item, onSeen, report }: { item: TurnItem; onSeen: () => void; report: (error: unknown) => void }) {
  const { source } = useArea();
  const { t, language } = useWords();
  const { run } = useUndoableAction();
  const by = item.by?.name ?? '';
  const where = [[fullName(item.product, language), item.goalTitle].filter(Boolean).join(' › '), item.plan && planLevel(item.plan, t)].filter(Boolean).join(' · ');
  const words: Record<TurnItem['type'], [title: string, note: string]> = {
    mention: [item.title, `${by}: ${item.text ?? ''}`],
    named: [docName(item.title, language), t(`${by} ذكرك في هذه الخطة أو المستند`, `${by} mentioned you in this plan or document`)],
    decide: [item.title, t(`${by} يقترح هذا القرار وينتظر اعتمادك`, `${by} suggests this decision and waits for you`)],
    place: [item.title, t('بلا منتج: ضعه تحت منتج أو أغلقه', 'No product yet: put it under one, or close it')],
    placeGoal: [item.title, t('هدف بلا منتج: ضعه تحت منتج', 'A goal with no product: put it under one')],
    returned: [item.title, `${t('لم يعمل', 'Did not work')}: ${item.note ?? ''}`],
    now: [language === 'ar' ? item.titleAr ?? item.title : item.title, t(`كتب ${by} مسودة «الآن» وتنتظر اعتمادك`, `${by} drafted “Now”; it waits for your approval`)],
    goal: [item.title, ''],
    lines: [item.title, `${linesWords(item.lines?.length ?? 0, language)}: ${item.lines?.map((line) => line.title).join(t('، ', ', ')) ?? ''}`],
    write: [language === 'ar' ? item.titleAr ?? item.title : item.title, t('اعتُمدت خطة العمل. اكتب الخطة التقنية', 'The business plan is agreed. Write the technical plan')],
    again: [language === 'ar' ? item.titleAr ?? item.title : item.title, t('تغيّرت خطة العمل. راجع الخطة التقنية', 'The business plan changed. Check the technical plan')],
    plan: [docName(item.title, language), item.disagreed ? t('لم يتفق المراجعون على الخطة، والقرار لك', 'They disagree; the decision is yours') : `${t('خطة تنتظر موافقتك', 'A plan waits for your agreement')}${item.text ? `: ${item.text}` : ''}`],
    live: [item.title, t('جميع البنود تعمل. أطلقه للعملاء ثم سجّل إطلاقه', 'Every line works. Release it, then mark it live')],
  };
  const [title, note] = words[item.type];
  // Something that only names me is finished once I have seen it; a question stays until I answer or say I saw it.
  const seen = item.type === 'mention' || item.type === 'named';
  return (
    <li className="flex flex-wrap items-center gap-1 md:flex-nowrap">
      <div className="min-w-0 basis-full md:flex-1 md:basis-0">
        <Row to={item.place} title={<bdi>{title}</bdi>} note={<><span className="line-clamp-2" dir="auto">{note}</span><span className="block">{[where !== title && where, item.comments ? commentsWords(item.comments, language) : '', whenWords(item.at, language, new Date(), true)].filter(Boolean).map((x, i) => <span key={i}>{i > 0 && ' · '}<bdi>{x}</bdi></span>)}</span></>}
          end={<>{item.needsReply && item.type === 'mention' && <StatusChip tone="sand">{t('ينتظر ردك', 'Needs your answer')}</StatusChip>}{item.type === 'returned' && <StatusChip tone="danger">{t('لا يعمل', 'Doesn’t work')}</StatusChip>}{item.type === 'mention' && item.kind && item.kind !== 'discussion' && <StatusChip>{t(...talkWords[item.kind])}</StatusChip>}</>} />
      </div>
      {seen && <Button tone="quiet" className="mb-2 ms-3 md:mb-0 md:me-3 md:ms-0" aria-label={`${t('اطّلعت', 'Seen')}: ${title}`} onClick={() => {
        run({ action: async () => { await pr(source, 'seen', { id: item.id }); onSeen(); }, undo: async () => { await pr(source, 'unseen', { id: item.id }); onSeen(); }, message: t('أُزيل من قائمتك', 'Removed from your list') }).catch(report);
      }}>{t('اطّلعت', 'Seen')}</Button>}
    </li>
  );
}

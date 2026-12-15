import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { MessagesSquare } from 'lucide-react';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { DataList, type DataColumn, type DataRow } from '@/components/ui/standard/DataList';
import { KeyFigures } from '@/components/ui/standard/KeyFigure';
import { ListControls, type ActiveFilter } from '@/components/ui/standard/ListControls';
import { PlatformMark, isPlatformKey } from '@/components/ui/standard/PlatformMark';
import { SelectField } from '@/components/ui/standard/SelectField';
import { EmptyState, FailedState, LoadingShapes, NoAccessState } from '@/components/ui/standard/States';
import type { StandardIconProps } from '@/components/ui/standard/icons';
import { useListState } from '@/components/ui/standard/useListState';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { useMarketingClient } from '@/lib/marketingClients';
import type { Box, InboxPage as InboxResult, ThreadSummary } from '@/lib/marketingEngagement/api';
import { BOX, ENGAGEMENT_PLATFORMS, KIND, SENTIMENT, listTime, personName, platformCan, platformWord, reasonText, sentimentTone, topicWord } from '@/lib/marketingEngagement/words';
import { MarketingPageHead } from '../MarketingPageHead';
import { useStudio } from '../StudioWorkspace';
import { useCanOpen } from '../workspace/context';
import { useHas } from '@/lib/access/useAccess';
import { NO_ME, useEngagementApi, useEngagementMe } from './shared';
import './engagement.css';

const BOXES: Box[] = ['needs_reply', 'open', 'done', 'all'];
const PAGE = 40;
const DAY = 86_400_000;

interface Row extends DataRow { t: ThreadSummary }

const InboxIcon = (props: StandardIconProps) => <MessagesSquare {...props} aria-hidden="true" focusable="false" />;

/** How long a person has been waiting, once it is more than a day (P11.2: late says how late, in words). */
export function waitingText(lastInAt: string | null, ar: boolean, now = Date.now()): string | undefined {
  if (!lastInAt) return undefined;
  const days = Math.floor((now - new Date(lastInAt).getTime()) / DAY);
  if (days < 1) return undefined;
  if (ar) return days === 1 ? 'تنتظر ردًا منذ يوم' : days === 2 ? 'تنتظر ردًا منذ يومين' : days <= 10 ? `تنتظر ردًا منذ ${days} أيام` : `تنتظر ردًا منذ ${days} يومًا`;
  return days === 1 ? 'Waiting a day for a reply' : `Waiting ${days} days for a reply`;
}

/**
 * /m/engagement: every comment and private message from the company's connected accounts, one row per conversation
 * (P13.K2 list page). The four boxes are the list's filter (P13.S3.4); the chosen client and project come from the
 * Marketing bar. What a person sees follows their inbox scope: their own, their team's and the unassigned, or all.
 */
export function InboxPage() {
  const s = useStudio();
  const { text, ar } = s;
  const language = ar ? 'ar' : 'en';
  const api = useEngagementApi();
  const me = useEngagementMe();
  const { clientId, ready: clientsReady } = useMarketingClient();
  const canOpen = useCanOpen();
  const navigate = useNavigate();
  const narrow = useNarrowScreen();
  const list = useListState('eng', { view: 'needs_reply', filters: [], extras: ['platform', 'kind', 'opinion', 'topic', 'person'], pageSize: PAGE });
  const box = (BOXES as string[]).includes(list.view) ? list.view as Box : 'needs_reply';
  const ex = list.extras;
  const can = (me.data ?? NO_ME).can;

  // The search waits for a pause in typing, so each key does not read again.
  const [q, setQ] = useState(list.search);
  useEffect(() => { const timer = window.setTimeout(() => setQ(list.search.trim()), 300); return () => window.clearTimeout(timer); }, [list.search]);

  const query = useMemo(() => ({
    box, q: q || undefined, client_id: clientId, project_id: s.project || null,
    platform: ex.platform || null, kind: (ex.kind || null) as 'comment' | 'message' | null,
    sentiment: (ex.opinion || null) as never, topic: ex.topic || null,
    assigned: list.filters.includes('mine') ? 'me' : list.filters.includes('unassigned') ? 'none' : ex.person || null,
    buying: list.filters.includes('buying') ? true : null,
  }), [box, q, clientId, s.project, ex.platform, ex.kind, ex.opinion, ex.topic, ex.person, list.filters]);
  const queryKey = JSON.stringify(query);

  const [page, setPage] = useState<{ key: string; result: InboxResult } | null>(null);
  const [failed, setFailed] = useState<{ key: string; error: unknown } | null>(null);
  const [more, setMore] = useState(false);
  const [moreFailed, setMoreFailed] = useState<{ message: string; attempt: number; limit: number } | null>(null);
  const ticket = useRef(0);
  const enabled = Boolean(me.data?.can.inbox) && clientsReady;
  const load = useCallback(async () => {
    const mine = ++ticket.current;
    setFailed(null);
    try {
      const result = await api.inbox({ ...query, limit: Math.max(PAGE, Math.min(list.limit, 100)) });
      if (mine === ticket.current) setPage({ key: queryKey, result });
    } catch (error) {
      if (mine === ticket.current) setFailed({ key: queryKey, error });
    }
  }, [api, query, queryKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (enabled) void load(); return () => { ticket.current += 1; }; }, [enabled, load]);

  const current = page?.key === queryKey ? page.result : null;
  // The next rows, read with the cursor of the last row, when the list asks for more than it holds.
  const loadMore = useCallback(async (limit: number) => {
    list.setLimit(limit);
    if (!current?.next || more || limit <= current.threads.length) return;
    const mine = ticket.current;
    setMore(true); setMoreFailed(null);
    try {
      const next = await api.inbox({ ...query, before: current.next, limit: PAGE });
      if (mine === ticket.current) setPage({ key: queryKey, result: { counts: next.counts, threads: [...current.threads, ...next.threads], next: next.next } });
    } catch (error) {
      console.error('[marketing] engagement more', error);
      setMoreFailed((b) => ({ message: reasonText(error, language), attempt: (b?.attempt ?? 0) + 1, limit }));
    } finally {
      setMore(false);
    }
  }, [api, current, more, query, queryKey, list, language]);

  const [peopleList, setPeopleList] = useState<{ id: string; name: string }[]>([]);
  const [peopleFailed, setPeopleFailed] = useState<{ message: string; attempt: number } | null>(null);
  const [peopleTry, setPeopleTry] = useState(0);
  useEffect(() => {
    if (!can.inbox || (me.data?.inbox_scope ?? 'none') === 'own') return;
    let alive = true;
    void api.people().then(
      (rows) => { if (alive) { setPeopleFailed(null); setPeopleList(rows.map((p) => ({ id: p.user_id, name: personName(p, language) ?? '' }))); } },
      (error) => { if (alive) setPeopleFailed((b) => ({ message: reasonText(error, language), attempt: (b?.attempt ?? 0) + 1 })); });
    return () => { alive = false; };
  }, [api, can.inbox, me.data?.inbox_scope, language, peopleTry]);
  const canConnect = useHas('marketing', 'marketing.connections_manage');

  if (me.loading && !me.data) return <div className="mw-page"><LoadingShapes variant="list" label={text('جارٍ تحميل الوارد', 'Loading the inbox')} /></div>;
  if (me.error && !me.data) return <div className="mw-page"><FailedState message={reasonText(me.error, language)} onRetry={() => void me.reload()} /></div>;
  const title = text('الوارد', 'Inbox');
  if (!can.inbox) {
    return <div className="mw-page"><h1 className="standard-visually-hidden">{title}</h1>
      <NoAccessState
        message={text('قراءة التعليقات والرسائل تحتاج صلاحية «قراءة التعليقات والرسائل في الوارد».', 'Reading comments and messages needs the "Read comments and messages in the inbox" permission.')} /></div>;
  }
  const accounts = me.data?.accounts ?? [];
  if (accounts.length === 0) {
    const connect = canOpen('/m/social') && canConnect;
    return <div className="mw-page"><h1 className="standard-visually-hidden">{title}</h1>
      <EmptyState icon={InboxIcon} message={text('حين تربط حسابات شركتك على المنصات، تصلك هنا تعليقاتها ورسائلها في صندوق واحد.',
        'Once your company\'s accounts are connected, their comments and messages arrive here in one inbox.')}
      action={connect ? { label: text('اربط حسابات النشر', 'Connect publishing accounts'), onClick: () => navigate('/m/social') } : undefined} /></div>;
  }
  const receiving = ENGAGEMENT_PLATFORMS.filter((p) => platformCan(p, 'comments') || platformCan(p, 'messages'));

  const counts = current?.counts;
  const figures = BOXES.map((key) => ({ key, label: text(...BOX[key]), value: counts ? counts[key] : undefined,
    tone: 'default' as const }));

  const opinionOptions = [{ value: '', label: text('كل الآراء', 'Every opinion') },
    ...(['positive', 'neutral', 'negative', 'mixed', 'unread'] as const).map((k) => ({ value: k, label: text(...SENTIMENT[k]) }))];
  const platformOptions = [{ value: '', label: text('كل المنصات', 'Every platform') }, ...ENGAGEMENT_PLATFORMS.map((p) => ({ value: p, label: platformWord(p, language) }))];
  const kindOptions = [{ value: '', label: text('التعليقات والرسائل', 'Comments and messages') }, ...(['comment', 'message'] as const).map((k) => ({ value: k, label: text(...KIND[k]) }))];
  const topicOptions = [{ value: '', label: text('كل المواضيع', 'Every topic') }, ...(me.data?.topics ?? []).map((t) => ({ value: t, label: topicWord(t, language) }))];
  const others = peopleList.filter((p) => p.id !== s.userId);
  const setPerson = (id: string) => { list.setExtra('person', id); if (id) list.setFilters(list.filters.filter((f) => f !== 'mine' && f !== 'unassigned')); };
  const setChips = (keys: string[]) => {
    // «المسندة إليّ» and «غير المسندة» cannot both hold; the newer wins, and either clears a chosen person.
    const added = keys.find((k) => !list.filters.includes(k));
    let next = keys;
    if (added === 'mine') next = next.filter((k) => k !== 'unassigned');
    if (added === 'unassigned') next = next.filter((k) => k !== 'mine');
    if (added === 'mine' || added === 'unassigned') list.setExtra('person', '');
    list.setFilters(next);
  };
  const labelOf = (options: { value: string; label: string }[], v: string) => options.find((o) => o.value === v)?.label ?? v;
  const extraFilters: ActiveFilter[] = [
    ...(ex.platform ? [{ key: 'platform', label: labelOf(platformOptions, ex.platform), onRemove: () => list.setExtra('platform', '') }] : []),
    ...(ex.kind ? [{ key: 'kind', label: labelOf(kindOptions, ex.kind), onRemove: () => list.setExtra('kind', '') }] : []),
    ...(ex.opinion ? [{ key: 'opinion', label: labelOf(opinionOptions, ex.opinion), onRemove: () => list.setExtra('opinion', '') }] : []),
    ...(ex.topic ? [{ key: 'topic', label: labelOf(topicOptions, ex.topic), onRemove: () => list.setExtra('topic', '') }] : []),
    ...(ex.person ? [{ key: 'person', label: text(`مسندة إلى ${others.find((p) => p.id === ex.person)?.name ?? ''}`, `Assigned to ${others.find((p) => p.id === ex.person)?.name ?? ''}`), onRemove: () => list.setExtra('person', '') }] : []),
  ];
  const filtered = Boolean(list.search.trim()) || list.filters.length > 0 || extraFilters.length > 0;
  const quick = [
    { key: 'mine', label: text('المسندة إليّ', 'Assigned to me') },
    ...(me.data?.inbox_scope !== 'own' ? [{ key: 'unassigned', label: text('غير المسندة', 'Unassigned') }] : []),
    { key: 'buying', label: text('اهتمام بالشراء', 'Buying interest') },
  ];

  const rows: Row[] = (current?.threads ?? []).map((t) => ({ id: t.id, t }));
  const href = (t: ThreadSummary) => `/m/engagement/${t.id}${window.location.search}`;
  const columns: DataColumn<Row>[] = [
    { key: 'person', label: text('الشخص', 'Person'), kind: 'text', primary: true, phone: 'title', value: (r) => r.t.person_name ?? r.t.person_handle ?? '',
      render: (r) => <span className="eng-person">{isPlatformKey(r.t.platform) && <PlatformMark platform={r.t.platform} size={24} />}
        <bdi>{r.t.person_name || r.t.person_handle || text('شخص من المنصة', 'Someone on the platform')}</bdi></span> },
    { key: 'last', label: text('آخر ما كُتب', 'Latest'), kind: 'text', phone: 'fact', value: (r) => r.t.last?.body ?? '',
      render: (r) => <span className="eng-excerpt" title={r.t.last?.body ?? ''}>{r.t.last?.direction === 'out' && <strong>{text('ردّنا: ', 'We replied: ')}</strong>}
        {r.t.last?.hidden ? text('(تعليق مخفي) ', '(hidden comment) ') : ''}<bdi>{r.t.last?.body ?? '—'}</bdi></span> },
    { key: 'where', label: text('المنصة والنوع', 'Platform and kind'), kind: 'text', phone: narrow ? false : 'fact',
      value: (r) => `${platformWord(r.t.platform, language)} · ${text(...KIND[r.t.kind])}` },
    { key: 'project', label: text('المشروع', 'Project'), kind: 'text', phone: 'fact', value: (r) => r.t.project?.name ?? '—' },
    { key: 'opinion', label: text('الرأي', 'Opinion'), kind: 'status', phone: 'chip',
      value: (r) => (r.t.sentiment ? { label: text(...SENTIMENT[r.t.sentiment]), tone: sentimentTone(r.t.sentiment) } : { label: text(...SENTIMENT.unread), tone: 'quiet' }) },
    { key: 'assigned', label: text('المسؤول', 'Assigned to'), kind: 'text', phone: false, value: (r) => personName(r.t.assigned, language) || text('غير مسندة', 'Unassigned') },
    { key: 'when', label: text('آخر نشاط', 'Last activity'), kind: 'text', phone: 'fact', value: (r) => listTime(r.t.last_item_at, language) },
  ];

  const failure = failed?.key === queryKey ? failed.error : null;
  return (
    <div className="mw-page eng-page">
      <MarketingPageHead title={title} refresh={{ onClick: () => void load() }}
        help={<p>{text('كل تعليق على منشورات شركتك وكل رسالة خاصة تصل إلى حساباتها المتصلة، في صندوق واحد. ردّ من هنا، وأسند المحادثة لزميل، وأرسل المهتم بالشراء إلى المبيعات. ترى ما أُسند إليك، أو ما أُسند لفريقك وغير المسند، أو الكل، بحسب صلاحيتك.',
          'Every comment on your company\'s posts and every private message to its connected accounts, in one inbox. Reply from here, assign a conversation to a colleague and send anyone interested in buying to Sales. You see what is assigned to you, your team\'s and the unassigned, or everything, depending on your permission.')}</p>} />
      {receiving.length === 0 && <p className="app-notice eng-line" role="note">{text(
        'استقبال التعليقات والرسائل لم يُفعَّل لشركتك بعد على أي منصة، فلن يصل شيء هنا حتى يُفعَّل.',
        'Receiving comments and messages is not switched on for your company on any platform yet, so nothing arrives here until it is.')}</p>}
      <KeyFigures label={text('صناديق الوارد', 'Inbox boxes')} items={figures} selected={box} onSelect={(key) => list.setView(key)} />
      <ListControls search={list.search} onSearchChange={list.setSearch} searchLabel={text('بحث في الوارد', 'Search the inbox')}
        searchPlaceholder={text('اسم الشخص أو كلمة مما كُتب', 'A name or a word that was written')}
        quickFilters={quick} activeFilters={list.filters} onActiveFiltersChange={setChips} extraFilters={extraFilters}
        outsideFiltersOn={box === 'needs_reply' ? 0 : 1} totalShownElsewhere resultCount={counts?.[box] ?? rows.length}
        onClearFilters={() => { list.clear(); list.setView('needs_reply'); }}
        moreFiltersLabel={text('المزيد من التصفية', 'More filters')}
        moreFilters={<div className="eng-filters">
          <SelectField label={text('المنصة', 'Platform')} value={ex.platform} options={platformOptions} onChange={(v) => list.setExtra('platform', v)} />
          <SelectField label={text('النوع', 'Kind')} value={ex.kind} options={kindOptions} onChange={(v) => list.setExtra('kind', v)} />
          <SelectField label={text('الرأي', 'Opinion')} value={ex.opinion} options={opinionOptions} onChange={(v) => list.setExtra('opinion', v)} />
          <SelectField label={text('الموضوع', 'Topic')} value={ex.topic} options={topicOptions} onChange={(v) => list.setExtra('topic', v)} />
          {others.length > 0 && <SelectField label={text('مسندة إلى', 'Assigned to')} value={ex.person}
            options={[{ value: '', label: text('أي شخص', 'Anyone') }, ...others.map((p) => ({ value: p.id, label: p.name }))]} onChange={setPerson} />}
        </div>} />
      {peopleFailed && <FailureBanner message={text(`تعذّر تحميل أسماء الزملاء، فلا تظهر تصفية «مسندة إلى». ${peopleFailed.message}`, `Colleagues' names for the "Assigned to" filter did not load. ${peopleFailed.message}`)}
        attempt={peopleFailed.attempt} onRetry={() => setPeopleTry((n) => n + 1)} onClose={() => setPeopleFailed(null)} />}
      {moreFailed && <FailureBanner message={text(`لم تُحمَّل بقية المحادثات. ${moreFailed.message}`, `The rest of the conversations did not load. ${moreFailed.message}`)}
        attempt={moreFailed.attempt} onRetry={() => loadMore(moreFailed.limit)} onClose={() => setMoreFailed(null)} />}
      {failure ? <FailedState message={reasonText(failure, language)} onRetry={() => void load()} />
        : !current ? <LoadingShapes variant="list" label={text('جارٍ تحميل المحادثات', 'Loading conversations')} />
          : <DataList rows={rows} columns={columns} getHref={(r) => href(r.t)} openCue keepPlace="eng-inbox"
              total={counts?.[box]} pageSize={PAGE} limit={list.limit} onLimitChange={(n) => void loadMore(n)} resetKey={queryKey} filtered={filtered}
              lateReason={(r) => (r.t.needs_reply ? waitingText(r.t.last_in_at, ar) : undefined)} quietRow={(r) => r.t.status === 'done'}
              empty={{ text: box === 'needs_reply'
                ? text('لا شيء ينتظر ردًا الآن. ما يصل من تعليقات ورسائل يظهر هنا فور وصوله.', 'Nothing is waiting for a reply. New comments and messages show here as they arrive.')
                : box === 'done' ? text('لا محادثات منتهية بعد. حين تُنهي محادثة تنتقل إلى هنا.', 'No finished conversations yet. A conversation moves here when it is marked done.')
                  : text('لا محادثات بعد. تظهر هنا التعليقات والرسائل فور وصولها.', 'No conversations yet. Comments and messages show here as they arrive.') }} />}
    </div>
  );
}

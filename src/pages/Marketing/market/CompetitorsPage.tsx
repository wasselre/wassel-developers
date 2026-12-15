/**
 * /m/market: «المنافسون» of the chosen Marketing client (or every client the person sees). The key-figure boxes are the
 * list's filters; a row opens the competitor's file. Nothing here is collected automatically: the file grows from what
 * the team records from lawful public sources (docs/marketing/market.md).
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { KeyFigures } from '@/components/ui/standard/KeyFigure';
import { ListControls } from '@/components/ui/standard/ListControls';
import { DataList, type DataColumn } from '@/components/ui/standard/DataList';
import { StatusChip } from '@/components/ui/standard/Chips';
import { FailedState, LoadingShapes, NoAccessState } from '@/components/ui/standard/States';
import { moneyRounded } from '@/components/ui/standard/format';
import { searchMatches } from '@/components/ui/standard/search';
import { useMarketingClient, clientName } from '@/lib/marketingClients';
import { COMPETITOR_KINDS, competitorName, day, daysSince, marketApi, say, type Competitor, type CompetitorKind, type CompetitorList } from '@/lib/marketWatch';
import { MarketingPageHead } from '../MarketingPageHead';
import { CompetitorDialog } from './forms';
import { isNoAccess, useMarketHref, useText } from './shared';
import './market.css';

type Box = 'all' | 'advertising' | 'unwatched' | 'opportunities';
type Row = Competitor & { id: string; [key: string]: unknown };

export function CompetitorsPage() {
  const { ar, t, language } = useText();
  const navigate = useNavigate();
  const href = useMarketHref();
  const { clientId, clients, ready } = useMarketingClient();
  const [box, setBox] = useState<Box>('all');
  const [data, setData] = useState<CompetitorList | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const [search, setSearch] = useState('');
  const [chips, setChips] = useState<string[]>([]);
  // The workspace's project picker (?project=, also the link from a project's Marketing tab) shows who competes with it.
  const [params, setParams] = useSearchParams();
  const ourProject = params.get('project') ?? '';
  const [adding, setAdding] = useState(false);

  // The archive is a chip, not a box (P13.S2: at most four figures): it reads another list from the server.
  const archived = chips.includes('archived');
  const kinds = chips.filter((k) => k !== 'archived');
  const load = useCallback(async () => {
    setFailed(null);
    try { setData(await marketApi.competitors(clientId, archived)); } catch (e) { setFailed(e); }
  }, [clientId, archived]);
  useEffect(() => { if (ready) { setData(null); void load(); } }, [ready, load]);

  const rows = useMemo(() => {
    const all = (data?.competitors ?? []) as Row[];
    return all.filter((c) => {
      if (box === 'advertising' && c.ads_30 === 0) return false;
      if (box === 'unwatched' && (daysSince(c.last_seen_on) ?? Infinity) <= 30) return false;
      if (box === 'opportunities' && !c.open_opportunities) return false;
      if (ourProject && !(c.competes_with ?? []).includes(ourProject)) return false;
      if (kinds.length && !kinds.includes(c.kind)) return false;
      if (search.trim() && !searchMatches(search, c.name_ar ?? undefined, c.name_en ?? undefined, ...c.cities)) return false;
      return true;
    });
  }, [data, box, kinds, search, ourProject]);

  const can = data?.can;
  // With a project chosen in the workspace bar, the figures count the competitors on that project, as the list does.
  const onProject = (c: { competes_with?: string[] }) => !ourProject || (c.competes_with ?? []).includes(ourProject);
  const live = archived ? [] : (data?.competitors ?? []).filter(onProject);
  const projectName = data?.our_project_options?.find((p) => p.id === ourProject)?.name ?? t('هذا المشروع', 'this project');
  const allProjects = () => { const next = new URLSearchParams(params); next.delete('project'); setParams(next, { replace: true }); };
  const figures = data ? [
    { key: 'all', label: t('المنافسون', 'Competitors'), value: ourProject ? live.length : data.figures.competitors },
    { key: 'advertising', label: t('يعلنون الآن', 'Advertising now'), value: live.filter((c) => c.ads_30 > 0).length, hint: t('رُصد له إعلان في آخر 30 يومًا', 'An ad seen in 30 days') },
    { key: 'unwatched', label: t('بلا رصد حديث', 'Not looked at lately'), value: live.filter((c) => (daysSince(c.last_seen_on) ?? Infinity) > 30).length, hint: t('لا تسجيل منذ 30 يومًا', 'Nothing recorded in 30 days') },
    ...(data.figures.open_opportunities != null
      ? [{ key: 'opportunities', label: t('لهم فرص مفتوحة', 'With open opportunities'), value: live.filter((c) => (c.open_opportunities ?? 0) > 0).length }]
      : []),
  ] : [];


  const showClient = !clientId && clients.length > 1;
  const columns: DataColumn<Row>[] = [
    { key: 'name', label: t('المنافس', 'Competitor'), kind: 'text', primary: true, phone: 'title', value: (c) => competitorName(c, ar),
      render: (c) => <span className="mk-name"><bdi>{competitorName(c, ar)}</bdi></span> },
    { key: 'kind', label: t('النوع', 'Kind'), kind: 'status', phone: 'chip', value: (c) => say(COMPETITOR_KINDS[c.kind], ar) },
    ...(showClient ? [{ key: 'client', label: t('العميل', 'Client'), kind: 'text' as const, phone: 'fact' as const,
      value: (c: Row) => clientName(clients.find((x) => x.id === c.client_id), ar) }] : []),
    { key: 'cities', label: t('المدن', 'Cities'), kind: 'text', phone: 'fact', value: (c) => c.cities.join(ar ? '، ' : ', ') },
    { key: 'projects', label: t('المشاريع', 'Projects'), kind: 'number', phone: 'fact', value: (c) => c.projects },
    { key: 'price_from', label: t('أقل سعر رُصد', 'Lowest price seen'), kind: 'money', phone: 'fact', value: (c) => c.price_from,
      render: (c) => (c.price_from == null ? <span className="mk-sub">—</span> : moneyRounded(c.price_from, language)) },
    { key: 'last_seen_on', label: t('آخر رصد', 'Last recorded'), kind: 'date', phone: 'fact', value: (c) => c.last_seen_on,
      render: (c) => (c.last_seen_on ? day(c.last_seen_on, language) : <span className="mk-sub">{t('لم يُسجَّل شيء', 'Nothing yet')}</span>) },
    ...(data?.figures.open_opportunities != null ? [{ key: 'open', label: t('فرص مفتوحة', 'Open opportunities'), kind: 'number' as const, phone: 'fact' as const,
      value: (c: Row) => c.open_opportunities,
      render: (c: Row) => ((c.open_opportunities ?? 0) > 0 ? <StatusChip tone="sand">{c.open_opportunities}</StatusChip> : <span className="mk-sub">0</span>) }] : []),
  ];

  const addReason = !can ? t('جارٍ التحميل…', 'Loading…')
    : !can.competitors_manage ? t('إضافة المنافسين تحتاج صلاحية «إضافة المنافسين ومشاريعهم».', 'Adding competitors needs the Add competitors permission.')
      : undefined;
  const head = (
    <MarketingPageHead title={t('المنافسون', 'Competitors')}
      help={<>
        <p>{t('ملف لكل منافس: مشاريعه وأسعاره ورسائله وإعلاناته وعروضه مع الزمن، يسجّلها الفريق من مصادر عامة مع رابط كل منها.',
          'A file for each competitor: its projects, prices, messages, ads and offers over time, recorded by the team from public sources, each with its link.')}</p>
        <p>{t('لا يُجمع شيء آليًا من مواقع المنافسين أو مكتبات الإعلانات، لأن شروطها تمنع ذلك. وكيل السوق يقرأ الملف ويقترح الفرص.',
          'Nothing is collected automatically from competitors’ sites or ad libraries, as their terms forbid it. The market agent reads the file and suggests opportunities.')}</p>
      </>}
      primary={{ label: t('إضافة منافس', 'Add competitor'), onClick: () => setAdding(true), disabledReason: addReason }}
      menu={[{ key: 'sources', label: t('المصادر المعتمدة', 'Approved sources'), onClick: () => navigate(href('/m/market/sources')) }]} />
  );

  if (failed) {
    return <div className="mw-page mk-page">{head}{isNoAccess(failed)
      ? <NoAccessState message={t('لا تملك صلاحية عرض المنافسين لهذا العميل.', 'You may not see this client’s competitors.')} />
      : <FailedState message={t('تعذّر تحميل المنافسين.', 'The competitors could not be loaded.')} onRetry={() => void load()} />}</div>;
  }
  if (!data) return <div className="mw-page mk-page">{head}<LoadingShapes variant="list" label={t('جارٍ تحميل المنافسين…', 'Loading competitors…')} /></div>;

  // Nothing at all on the chosen project: say so by name, with the way back, instead of an unexplained empty list.
  const projectEmpty = Boolean(ourProject) && !archived && data.competitors.filter(onProject).length === 0;
  const filtersOn = Boolean(search) || chips.length > 0 || (Boolean(ourProject) && !projectEmpty);
  return (
    <div className="mw-page mk-page">
      {head}
      {!archived && data.figures.competitors > 0 && (
        <KeyFigures label={t('ملخص المنافسين', 'Competitor figures')} items={figures} selected={box}
          onSelect={(key) => setBox((current) => (current === key && key !== 'all' ? 'all' : key as Box))} />
      )}
      <ListControls search={search} onSearchChange={setSearch} searchPlaceholder={t('ابحث باسم المنافس أو المدينة', 'Search by competitor or city')}
        quickFilters={[...(Object.keys(COMPETITOR_KINDS) as CompetitorKind[]).map((k) => ({ key: k, label: say(COMPETITOR_KINDS[k], ar) })),
          { key: 'archived', label: data.figures.archived > 0 ? t(`المؤرشفون (${data.figures.archived})`, `Archived (${data.figures.archived})`) : t('المؤرشفون', 'Archived') }]}
        activeFilters={chips} onActiveFiltersChange={(next) => { setChips(next); if (next.includes('archived')) setBox('all'); }}
        resultCount={rows.length} totalShownElsewhere={!archived}
        outsideFiltersOn={(box === 'all' ? 0 : 1) + (ourProject && !projectEmpty ? 1 : 0)} outsideFigureIsCount={!archived}
        onClearFilters={() => { setSearch(''); setChips([]); setBox('all'); if (ourProject) allProjects(); }} />
      <DataList rows={rows} columns={columns} onOpen={(c) => navigate(href(`/m/market/competitors/${c.id}`))} openCue totalShownElsewhere
        filtered={!projectEmpty && (filtersOn || box !== 'all')} keepPlace="market-competitors"
        empty={projectEmpty
          ? { text: t(`لا منافسين مسجّلين على «${projectName}» بعد: لا أحد مربوط به ولا في حيّه. لرؤية الجميع اختر «كل المشاريع» من قائمة المشروع أعلى الصفحة.`,
              `No competitors recorded on “${projectName}” yet: none linked to it or in its district. To see everyone, choose All projects in the project list at the top of the page.`) }
          : archived
          ? { text: t('لا منافسين في الأرشيف.', 'No archived competitors.') }
          : { text: t('لا منافسين بعد. أضف أول منافس، ثم سجّل ما تراه من أسعاره وإعلاناته.', 'No competitors yet. Add the first one, then record the prices and ads you see.') }} />
      {adding && (
        <CompetitorDialog open onClose={() => setAdding(false)}
          onSaved={(saved) => { setAdding(false); navigate(href(`/m/market/competitors/${saved.id}`)); }} />
      )}
    </div>
  );
}

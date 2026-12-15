/**
 * /m/campaigns: every campaign on every platform and in the field, ordered by what it did for sales. Two views: the
 * campaigns themselves (default) and «المنصات», the per-platform paid ads page as it was. The database decides what each
 * person sees and may do; this page only hides what the `can` flags say the person cannot use.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/standard/Button';
import { DataList, type DataColumn, type DataRow } from '@/components/ui/standard/DataList';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { EmptyLine } from '@/components/ui/standard/EmptyLine';
import { FormRow } from '@/components/ui/standard/Field';
import { KeyFigures } from '@/components/ui/standard/KeyFigure';
import { Overlay } from '@/components/ui/standard/Overlay';
import { FailedState, LoadingShapes, NoAccessState } from '@/components/ui/standard/States';
import { StatusChip } from '@/components/ui/standard/Chips';
import { ViewSwitch, viewSwitchTabId } from '@/components/ui/standard/ViewSwitch';
import { useHas } from '@/lib/access/useAccess';
import { campaignsApi, PLATFORMS, type Attention, type CampaignList, type CampaignRow, type CampaignsApi, type ListFilter, type Platform } from '@/lib/marketingCampaigns/api';
import { useMarketingClient } from '@/lib/marketingClients';
import { MarketingFilterRow, type MarketingFilter } from '../MarketingFilterRow';
import { MarketingPageHead } from '../MarketingPageHead';
import { formats } from '../StudioMetaNumbers';
import { dateText, useStudio } from '../StudioWorkspace';
import { PaidAdsPage } from '../paidAds/PaidAdsPage';
import { AgentTag, PlatformsLine, SpendText, spendWords, useDecision } from './parts';
import { LIST_STATUS, actionTitle, approveBudgetConsequence, campaignStatus, clientApprovalWait, errorText, isAccessDenied, lastDays, periodRange, platformWord, retryWords, say, type Period } from './words';
import './campaigns.css';

const VIEW_ID = 'cmp-views', PANEL_ID = 'cmp-view-panel';
type Row = CampaignRow & DataRow;
type Status = NonNullable<ListFilter['status']>;

export function CampaignsPage({ api = campaignsApi }: { api?: CampaignsApi }) {
  const s = useStudio();
  const { text: t } = s;
  const [params, setParams] = useSearchParams();
  const view = params.get('view') === 'platforms' ? 'platforms' : 'list';
  const setView = (next: string) => {
    const p = new URLSearchParams(params);
    if (next === 'platforms') p.set('view', 'platforms'); else p.delete('view');
    setParams(p, { replace: true });
  };
  const views = (
    <ViewSwitch id={VIEW_ID} panelId={PANEL_ID} label={t('عرض الحملات', 'Campaign views')} value={view} onChange={setView}
      items={[{ key: 'list', label: t('الحملات', 'Campaigns') }, { key: 'platforms', label: t('المنصات', 'Platforms') }]} />
  );
  if (view === 'platforms') {
    return (
      <div className="mw-page cmp-page">
        <div id={PANEL_ID} role="tabpanel" aria-labelledby={viewSwitchTabId(VIEW_ID, 'platforms')}><PaidAdsPage title={t('الحملات', 'Campaigns')} views={views} /></div>
      </div>
    );
  }
  return <CampaignList api={api} views={views} />;
}

function CampaignList({ api, views }: { api: CampaignsApi; views: React.ReactNode }) {
  const s = useStudio();
  const { ar, text: t } = s;
  const navigate = useNavigate();
  const canView = useHas('marketing', 'campaigns.view');
  const { clientId } = useMarketingClient();
  // The filters live in the address, so Back from a campaign returns to the same list (F5, owner rule 14).
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const put = (changes: Record<string, string | null>) => setParams((old) => {
    const next = new URLSearchParams(old);
    for (const [k, v] of Object.entries(changes)) { if (v === null) next.delete(k); else next.set(k, v); }
    return next;
  }, { replace: true });
  const days = params.get('days');
  const period: Period = days === 'custom' && params.get('from') && params.get('to') ? { days: 'custom', from: params.get('from')!, to: params.get('to')! }
    : days === '7' || days === '90' ? { days: Number(days) as 7 | 90 } : { days: 30 };
  const setPeriod = (p: Period) => put(p.days === 'custom' ? { days: 'custom', from: p.from ?? null, to: p.to ?? null } : { days: p.days === 30 ? null : String(p.days), from: null, to: null });
  const [askPeriod, setAskPeriod] = useState<{ from: string; to: string } | null>(null);
  const platformParam = params.get('platform');
  const platform = (platformParam && ([...PLATFORMS, 'offline'] as string[]).includes(platformParam) ? platformParam : '') as '' | Platform | 'offline';
  const setPlatform = (v: '' | Platform | 'offline') => put({ platform: v || null });
  const statusParam = params.get('status');
  const status = (statusParam && LIST_STATUS.some((x) => x.value === statusParam) ? statusParam : 'all') as Status;
  const setStatus = (v: Status) => put({ status: v === 'all' ? null : v });
  const q = params.get('q') ?? '';
  const setQ = (v: string) => put({ q: v.trim() ? v : null });
  const back = { list: location.search };
  const [list, setList] = useState<CampaignList | null>(null);
  const [failure, setFailure] = useState<{ error: unknown; attempt: number } | null>(null);
  const ticket = useRef(0);
  const range = useMemo(() => periodRange(period), [period.days, period.from, period.to]); // eslint-disable-line react-hooks/exhaustive-deps

  const load = useCallback(async () => {
    const mine = ++ticket.current;
    try {
      const next = await api.list(clientId, { ...range, ...(s.project ? { project: s.project } : {}), ...(platform ? { platform } : {}), status });
      if (mine !== ticket.current) return;
      setList(next); setFailure(null);
    } catch (error) {
      if (mine !== ticket.current) return;
      console.error('[campaigns] list', error);
      setFailure((f) => ({ error, attempt: (f?.attempt ?? 0) + 1 }));
      throw error;
    }
  }, [api, clientId, range, s.project, platform, status]);
  useEffect(() => { if (canView) load().catch(() => undefined); }, [load, canView]);
  const decision = useDecision(ar, () => load().catch(() => undefined));

  const can = list?.can;
  // One step to create (owner rules 6 and 13): the form's own type cards choose the kind, the first allowed one already picked.
  const mayCreate = Boolean(can && (can.agent_request || can.manage || can.offline));
  const primary = mayCreate ? { label: t('حملة جديدة', 'New campaign'), onClick: () => navigate(s.href('/m/campaigns/new'), { state: back }) } : undefined;

  const f = formats(ar, list?.currency ?? null);
  const periodLabel = period.days === 'custom' && period.from && period.to ? `${dateText(period.from, ar)} – ${dateText(period.to, ar)}` : t('فترة أخرى…', 'Another period…');
  const filters: MarketingFilter[] = [
    { key: 'period', label: t('الفترة', 'Period'), value: String(period.days), home: '30',
      onChange: (v) => (v === 'custom' ? setAskPeriod({ from: period.from ?? range.from, to: period.to ?? range.to }) : setPeriod({ days: Number(v) as 7 | 30 | 90 })),
      options: [7, 30, 90].map((d) => ({ value: String(d), label: lastDays(ar, d) })).concat([{ value: 'custom', label: periodLabel }]) },
    { key: 'platform', label: t('المنصة', 'Platform'), value: platform, onChange: (v) => setPlatform(v as '' | Platform | 'offline'),
      options: [{ value: '', label: t('كل المنصات', 'Every platform') }, ...[...PLATFORMS, 'offline' as const].map((p) => ({ value: p, label: p === 'offline' ? t('الحملات الميدانية', 'Field campaigns') : platformWord(ar, p) }))] },
    { key: 'status', label: t('الحالة', 'Status'), value: status, home: 'all', onChange: (v) => setStatus(v as Status),
      options: [...LIST_STATUS.filter((x) => x.value === 'all'), ...LIST_STATUS.filter((x) => x.value !== 'all')].map((x) => ({ value: x.value, label: say(ar, x.words) })) },
  ];
  const filtered = period.days !== 30 || platform !== '' || status !== 'all' || q.trim() !== '';
  const clear = () => put({ days: null, from: null, to: null, platform: null, status: null, q: null });
  // The name search narrows what was read, by the campaign's name or its reference (CMP-101).
  const needle = q.trim().toLocaleLowerCase();
  const shown = !list ? [] : !needle ? list.campaigns : list.campaigns.filter((c) => c.name.toLocaleLowerCase().includes(needle) || (c.ref ?? '').toLocaleLowerCase().includes(needle));

  const help = (
    <>
      <p>{t('كل سطر يعرض الرحلة كاملة: من الإنفاق إلى المهتمين والزيارات والحجوزات والمبيعات وقيمتها، وليس النقرات فقط.', 'Each row shows the whole journey: from spend to interested people, visits, bookings, sales and their value, not clicks alone.')}</p>
      <p>{t('العائد هو قيمة المبيعات المرتبطة بالحملة مقسومة على إنفاقها: كم ريالاً من المبيعات جلب كل ريال. وهو ليس ربحاً.', 'Return is the value of the sales linked to a campaign divided by its spend: how many riyals of sales each riyal brought. It is not profit.')}</p>
      <p>{t('الحملة التي يجهزها الوكيل تظهر بانتظار الاعتماد، ولا تصرف شيئاً قبله. والإنفاق غير المعروف لا يظهر صفراً أبداً.', 'A campaign the agent prepares waits for approval and spends nothing before it. Spend that is not known never shows as zero.')}</p>
    </>
  );

  if (!canView || (failure && isAccessDenied(failure.error))) {
    return <div className="mw-page cmp-page"><MarketingPageHead title={t('الحملات', 'Campaigns')} views={views} /><NoAccessState message={t('لا يسمح دورك بفتح الحملات. يمنحها مدير التسويق من إعدادات الأدوار.', 'Your role does not open Campaigns. A marketing manager can grant it in Roles settings.')} /></div>;
  }

  const totals = list?.totals;
  const spendKnown = totals ? (totals.spend_complete ? f.money(totals.spend) : f.money(totals.spend_known_part)) : undefined;
  const coverage = list?.coverage.state;
  // «يحتاج قرارك» lists only what this person may decide: a proposal (agent_approve), a budget request (budget_plan), a change (actions_decide).
  const mine = (list?.attention ?? []).filter((a) => a.kind === 'proposal' ? list!.can.agent_approve : a.kind === 'budget_request' ? list!.can.budget_plan : list!.can.actions_decide);
  return (
    <div className="mw-page cmp-page">
      <MarketingPageHead title={t('الحملات', 'Campaigns')} help={help} views={views} primary={primary} refresh={{ onClick: () => { load().catch(() => undefined); } }} />
      <div id={PANEL_ID} role="tabpanel" aria-labelledby={viewSwitchTabId(VIEW_ID, 'list')} className="cmp-stack">
        {failure && !list && <FailedState message={errorText(failure.error, ar, ['تعذّر تحميل الحملات. أعد المحاولة.', 'The campaigns could not be loaded. Try again.'])} attempt={failure.attempt} onRetry={load} />}
        {!failure && !list && <LoadingShapes variant="list" rows={4} label={t('جارٍ تحميل الحملات…', 'Loading campaigns…')} />}
        {list && totals && (
          <>
            <KeyFigures className="app-kpis cmp-figures" label={t('أرقام الحملات في الفترة', 'Campaign figures in the period')} items={[
              { key: 'spend', label: t('الإنفاق', 'Spend'), value: spendKnown, kind: 'text',
                hint: `${totals.spend_complete ? '' : t('جزء معروف · ', 'Known part · ')}${t('المعتمد', 'Approved')} ${f.money(totals.budget_approved)}` },
              { key: 'visits', label: t('الزيارات', 'Visits'), value: f.n(totals.visits ?? null),
                hint: `${t('المهتمون', 'Interested')}: ${f.n(totals.interested ?? null)} · ${f.money(totals.cost_per_visit)} ${t('للزيارة', 'per visit')}` },
              { key: 'sales', label: t('المبيعات', 'Sales'), value: f.n(totals.sales ?? null),
                hint: `${t('الحجوزات', 'Bookings')}: ${f.n(totals.bookings ?? null)} · ${f.money(totals.cost_per_sale)} ${t('للبيع', 'per sale')}` },
              { key: 'value', label: t('قيمة المبيعات', 'Sales value'), value: f.money(totals.value ?? totals.value_known_part ?? null), kind: 'text',
                hint: totals.roas == null ? t('العائد غير معروف بعد', 'Return not known yet') : t(`العائد: ${f.d(totals.roas, 1)} لكل ريال`, `Return: ${f.d(totals.roas, 1)} per riyal spent`) },
            ]} />
            {!totals.spend_complete && <p className="cmp-line" role="note">{coverage === 'never_imported'
              ? t('الإنفاق ناقص: لم تُستورد أرقام ميتا بعد، فالرقم هو الجزء المعروف فقط.', 'Spend is incomplete: Meta’s numbers have not been imported yet, so the figure is only the known part.')
              : t('الإنفاق ناقص: بعض أرقام المنصات لا تغطي الفترة كلها، فالرقم هو الجزء المعروف فقط.', 'Spend is incomplete: some platform numbers do not cover the whole period, so the figure is only the known part.')}</p>}
            {(totals.value_missing ?? 0) > 0 && <p className="cmp-line" role="note">{t(`${f.n(totals.value_missing)} من المبيعات بلا سعر مسجّل، فقيمة المبيعات المعروضة جزء منها.`, `${f.n(totals.value_missing)} sales have no price recorded, so the sales value shown is part of it.`)}</p>}
            {mine.length > 0 && <AttentionCards items={mine} can={list.can} f={f} api={api} ask={decision.ask} />}
            <MarketingFilterRow label={t('تصفية الحملات', 'Filter the campaigns')} filters={filters} onClear={clear} resultCount={shown.length}
              search={{ value: q, onChange: setQ, label: t('ابحث باسم الحملة', 'Search by campaign name'), placeholder: t('ابحث باسم الحملة…', 'Search by campaign name…') }} />
            {list.campaigns.length === 0 && !filtered
              ? <EmptyLine message={t('لا حملات بعد. تظهر هنا كل حملة إعلانية أو ميدانية مع نتائجها حتى البيع.', 'No campaigns yet. Each ad or field campaign appears here with its results through to sales.')}
                  action={primary ? { label: primary.label, onClick: primary.onClick } : undefined} />
              : shown.length === 0
                ? <EmptyLine message={t('لا حملات تطابق البحث أو التصفية. غيّرهما أو امسح الكل.', 'No campaigns match the search or filters. Change them or clear all.')} />
                : <CampaignTable rows={shown as Row[]} f={f} filtered={filtered} />}
          </>
        )}
      </div>
      <Overlay open={askPeriod !== null} onClose={() => setAskPeriod(null)} title={t('اختر الفترة', 'Choose the period')}
        primary={{ label: t('عرض هذه الفترة', 'Show this period'), disabledReason: askPeriod && askPeriod.from > askPeriod.to ? t('البداية بعد النهاية: غيّر أحد التاريخين.', 'The start is after the end: change one of the dates.') : undefined,
          onClick: () => { if (askPeriod) setPeriod({ days: 'custom', ...askPeriod }); setAskPeriod(null); } }}>
        {askPeriod && <FormRow keepTogether>
          <DatePicker label={t('من', 'From')} value={askPeriod.from} allowPast past onChange={(from) => setAskPeriod({ ...askPeriod, from })} />
          <DatePicker label={t('إلى', 'To')} value={askPeriod.to} allowPast past onChange={(to) => setAskPeriod({ ...askPeriod, to })} />
        </FormRow>}
      </Overlay>
      {decision.node}
    </div>
  );
}

function CampaignTable({ rows, f, filtered }: { rows: Row[]; f: ReturnType<typeof formats>; filtered: boolean }) {
  const listSearch = useLocation().search;
  const s = useStudio();
  const { ar, text: t } = s;
  const navigate = useNavigate();
  const columns: DataColumn<Row>[] = [
    { key: 'name', label: t('الحملة', 'Campaign'), kind: 'text', primary: true, phone: 'title', value: (r) => r.name, render: (r) => (
      <span className="cmp-name">
        <strong><bdi>{r.name}</bdi></strong>
        <span className="cmp-name__line">{r.project_name ? <bdi>{r.project_name}</bdi> : t('بلا مشروع', 'No project')} · <PlatformsLine c={r} ar={ar} />{r.origin === 'agent' && <> <AgentTag ar={ar} /></>}</span>
      </span>) },
    { key: 'status', label: t('الحالة', 'Status'), kind: 'status', phone: 'chip', value: (r) => campaignStatus(r, ar) },
    { key: 'spend', label: t('الإنفاق', 'Spend'), kind: 'text', phone: 'number', value: (r) => spendWords(r.spend, f, ar).text, render: (r) => <SpendText spend={r.spend} f={f} ar={ar} /> },
    { key: 'interested', label: t('مهتمون', 'Interested'), kind: 'number', phone: false, value: (r) => r.funnel.interested ?? null },
    { key: 'visits', label: t('زيارات', 'Visits'), kind: 'number', phone: 'fact', value: (r) => r.funnel.visits ?? null },
    { key: 'bookings', label: t('حجوزات', 'Bookings'), kind: 'number', phone: false, value: (r) => r.funnel.bookings ?? null },
    { key: 'sales', label: t('مبيعات', 'Sales'), kind: 'number', phone: 'fact', value: (r) => r.funnel.sales ?? null },
    { key: 'value', label: t('القيمة', 'Value'), kind: 'money', phone: false, value: (r) => r.funnel.value ?? r.funnel.value_known_part ?? null },
    { key: 'roas', label: t('العائد لكل ريال', 'Return per riyal'), kind: 'number', phone: false, value: (r) => r.measures.roas,
      render: (r) => (r.measures.roas == null ? <span>—</span> : <bdi>{f.d(r.measures.roas, 1)}</bdi>) },
  ];
  return (
    <DataList rows={rows} columns={columns} openCue filtered={filtered} totalShownElsewhere autoMore={false} keepPlace="cmp-list"
      quietRow={(r) => r.status === 'done' || r.status === 'cancelled' || r.archived}
      getHref={(r) => s.href(`/m/campaigns/${r.id}`)} onOpen={(r) => navigate(s.href(`/m/campaigns/${r.id}`), { state: { list: listSearch } })} />
  );
}

function AttentionCards({ items, can, f, api, ask }: { items: Attention[]; can: CampaignList['can']; f: ReturnType<typeof formats>; api: CampaignsApi; ask: ReturnType<typeof useDecision>['ask'] }) {
  const s = useStudio();
  const { ar, text: t } = s;
  const navigate = useNavigate();
  const location = useLocation();
  const open = (a: Attention, tab?: string) => navigate(s.href(`/m/campaigns/${a.campaign_id}${tab ? `?tab=${tab}` : ''}`), { state: { list: location.search } });
  const openButton = (a: Attention) => <Button tone="secondary" onClick={() => open(a, 'agent')}>{t('افتح الحملة', 'Open the campaign')}</Button>;
  return (
    <section className="cmp-attention" aria-labelledby="cmp-attention-title">
      <h2 id="cmp-attention-title">{t('يحتاج قرارك', 'Needs your decision')}</h2>
      <ul className="cmp-cards">
        {items.map((a) => {
          const key = `${a.kind}-${a.id ?? a.campaign_id}`;
          const reason = ar ? a.reason_ar ?? a.reason_en : a.reason_en ?? a.reason_ar;
          if (a.kind === 'proposal') {
            const wait = clientApprovalWait(ar, a, 'proposal');
            return <li key={key} className="cmp-card">
              <StatusChip tone="sand">{t('مقترح جاهز', 'Proposal ready')}</StatusChip>
              <h3><bdi>{a.campaign}</bdi></h3>
              <p>{reason ?? t('جهّز الوكيل الحملة كاملة، ولا تصرف شيئاً قبل اعتمادها.', 'The agent prepared the whole campaign; it spends nothing before approval.')}</p>
              {wait && <p className="cmp-reason">{wait}</p>}
              <div className="cmp-card__actions"><Button tone="secondary" onClick={() => open(a, 'proposal')}>{t('راجع المقترح', 'Review the proposal')}</Button></div>
            </li>;
          }
          if (a.kind === 'budget_request') {
            const amount = f.money(a.amount ?? null);
            const wait = clientApprovalWait(ar, a);
            return <li key={key} className="cmp-card">
              <StatusChip tone="sand">{t('طلب ميزانية', 'Budget request')}</StatusChip>
              <h3><bdi>{a.campaign}</bdi></h3>
              <p>{t('المبلغ', 'Amount')}: <bdi>{amount}</bdi>{reason ? ` · ${reason}` : ''}</p>
              <div className="cmp-card__actions">
                {can.budget_plan && a.id ? <>
                  <Button tone="quiet" onClick={() => ask({ title: t('رفض طلب الميزانية', 'Refuse the budget request'), actionLabel: t('ارفض الطلب', 'Refuse the request'),
                    consequence: t('يُغلق الطلب ولا تُضاف الميزانية. يمكن طلب ميزانية أخرى بعده.', 'The request closes and no budget is added. Another request can be made after it.'),
                    run: () => api.decideBudget(a.id!, 'refuse') })}>{t('ارفض', 'Refuse')}</Button>
                  <Button tone="secondary" disabledReason={wait} onClick={() => ask({ title: t('اعتماد الميزانية', 'Approve the budget'), actionLabel: t('اعتمد الميزانية', 'Approve the budget'),
                    consequence: approveBudgetConsequence(ar, amount, a.campaign),
                    run: () => api.decideBudget(a.id!, 'approve') })}>{t('اعتمد', 'Approve')}</Button>
                </> : openButton(a)}
              </div>
            </li>;
          }
          if (a.status === 'waiting') {
            // Approved, but it could not run yet: the person who decides changes may send it back in line.
            return <li key={key} className="cmp-card">
              <StatusChip tone="sand">{a.action ? actionTitle(ar, a.action, a.platform ?? null) : t('إجراء', 'Action')}</StatusChip>
              <h3><bdi>{a.campaign}</bdi></h3>
              <p>{reason ?? t('اعتُمد هذا الإجراء ولم يُنفَّذ بعد.', 'This change was approved but has not run yet.')}</p>
              <p className="cmp-reason">{t('لم يُنفَّذ بعد، ويمكن إعادة محاولته.', 'It has not run yet and can be tried again.')}</p>
              <div className="cmp-card__actions">
                {can.actions_decide && a.id
                  ? <Button tone="secondary" onClick={() => ask({ ...retryWords(ar, a.campaign), run: () => api.decideAction(a.id!, 'approve') })}>{t('أعد المحاولة', 'Try again')}</Button>
                  : openButton(a)}
              </div>
            </li>;
          }
          return <li key={key} className="cmp-card">
            <StatusChip tone="sand">{a.action ? actionTitle(ar, a.action, a.platform ?? null) : t('إجراء', 'Action')}</StatusChip>
            <h3><bdi>{a.campaign}</bdi></h3>
            <p>{reason ?? t('اقترح الوكيل تغييراً ينتظر قرارك.', 'The agent proposed a change that waits for your decision.')}</p>
            <div className="cmp-card__actions">
              {can.actions_decide && a.id ? <>
                <Button tone="quiet" onClick={() => ask({ title: t('رفض الإجراء', 'Refuse the action'), actionLabel: t('ارفض الإجراء', 'Refuse the action'),
                  consequence: t('لا يُنفَّذ الإجراء، ويُسجَّل رفضه في عمل الوكيل.', 'The action is not carried out, and the refusal is recorded in the agent’s work.'),
                  run: () => api.decideAction(a.id!, 'refuse') })}>{t('ارفض', 'Refuse')}</Button>
                <Button tone="secondary" onClick={() => ask({ title: t('اعتماد الإجراء', 'Approve the action'), actionLabel: t('اعتمد الإجراء', 'Approve the action'),
                  consequence: a.action === 'raise_budget' ? t('تصبح الزيادة طلب ميزانية ينتظر قرار من يعتمد الميزانيات.', 'The increase becomes a budget request for the people who approve budgets.') : t(`يُنفَّذ على «${a.campaign}»: ${reason ?? ''}`, `It is carried out on “${a.campaign}”: ${reason ?? ''}`),
                  run: () => api.decideAction(a.id!, 'approve') })}>{t('اعتمد', 'Approve')}</Button>
              </> : openButton(a)}
            </div>
          </li>;
        })}
      </ul>
    </section>
  );
}

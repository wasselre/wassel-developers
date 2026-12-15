/**
 * The budget on /m/spend (docs/marketing/campaigns.md): what was approved for each campaign, what it spent, what is
 * left and the requests waiting for a decision, by campaign, project, platform and plan. It reads app_mkt_budget for
 * the marketing client chosen in the picker. A spend the platforms have not reported is never shown as zero: the
 * figure says it is partial. Approving a request changes the approved budget only; it never turns anything on.
 */
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/standard/Button';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { DataList, type DataColumn } from '@/components/ui/standard/DataList';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { KeyFigures, type KeyFigureItem } from '@/components/ui/standard/KeyFigure';
import { useMarketingClient } from '@/lib/marketingClients';
import { campaignsApi, CampaignError, type BudgetView, type CampaignsApi, type Spend } from '@/lib/marketingCampaigns/api';
import { platformLabel } from '../connections/model';
import { approveBudgetConsequence, clientApprovalWait } from '../campaigns/words';
import { Money, spendMoney } from './SpendPage';
import './budgetSection.css';

type Row = BudgetView['campaigns'][number];
type Request = BudgetView['requests'][number];
type View = 'campaigns' | 'projects' | 'platforms' | 'plans';

const REFUSALS: Record<string, [string, string]> = {
  access_denied: ['دورك لا يسمح بهذا القرار. اطلب الصلاحية من مدير مساحة التسويق.', 'Your role does not allow this decision. Ask a marketing workspace manager for the permission.'],
  approval_path_open: ['موافقة العميل على الصرف لم تكتمل بعد. تُعتمد الميزانية بعد اكتمالها.', 'The client’s spend approval is not complete yet. The budget is approved once it is.'],
  approval_unopened: ['تعذّر فتح طلب موافقة العميل على الصرف. اسحب الطلب من صفحة الحملة واطلبه من جديد.', 'The client’s spend approval could not be opened. Withdraw the request from the campaign’s page and ask again.'],
  budget_request_decided: ['قرّر أحد غيرك في هذا الطلب قبلك. حدّثنا القائمة.', 'Someone else already decided this request. The list is up to date now.'],
  budget_request_closed: ['قُرّر هذا الطلب من قبل، وحدّثنا القائمة.', 'This request was already decided. The list is up to date now.'],
  mkt_client_denied: ['لست مسندًا إلى عميل هذه الحملة.', 'You are not assigned to this campaign’s client.'],
};
const refusal = (e: unknown, ar: boolean) => {
  const code = e instanceof CampaignError ? e.code : '';
  const r = REFUSALS[code];
  return r ? (ar ? r[0] : r[1]) : (ar ? 'تعذّر حفظ القرار. لم يتغير شيء؛ أعد المحاولة.' : 'The decision could not be saved. Nothing changed; try again.');
};

/** Spend with how much of it is known: «partial» when a platform did not report the whole period. */
export function SpendFigure({ spend, ar }: { spend: Spend | null | undefined; ar: boolean }) {
  if (!spend || spend.status === 'none') return <bdi>{ar ? 'لا إنفاق' : 'No spend'}</bdi>;
  if (spend.total !== null) return <Money value={spend.total} ar={ar} />;
  if (spend.known_part !== null && spend.known_part > 0) {
    return <span className="budget-partial"><Money value={spend.known_part} ar={ar} /> <span>{ar ? 'على الأقل · جزء غير معروف' : 'at least · part unknown'}</span></span>;
  }
  return <span className="budget-partial">{ar ? 'غير معروف' : 'Unknown'}</span>;
}

export function BudgetSection({ range, ar, api = campaignsApi }: { range: { from: string; to: string } | null; ar: boolean; api?: CampaignsApi }) {
  const text = (a: string, e: string) => (ar ? a : e);
  const { clientId } = useMarketingClient();
  const [data, setData] = useState<BudgetView | null>(null);
  const [failed, setFailed] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [view, setView] = useState<View>('campaigns');
  const [deciding, setDeciding] = useState<{ request: Request; decision: 'approve' | 'refuse' } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);

  const load = useCallback(async () => {
    if (!range) return;
    setFailed(false);
    try {
      const view = await api.budget(clientId, { from: range.from, to: range.to });
      // An answer that is not a budget (a database or preview without this reader) leaves the section out rather than
      // breaking the statement around it.
      if (!view || typeof view !== 'object' || !view.totals || !Array.isArray(view.campaigns)) { setHidden(true); return; }
      setData(view);
    } catch (e) {
      // Without the permission the section is simply not there; the page above it still shows the statement.
      if (e instanceof CampaignError && (e.code === 'access_denied' || e.code === 'backend_unavailable')) { setHidden(true); return; }
      console.error('[marketing] budget', e);
      setFailed(true);
    }
  }, [api, clientId, range]);
  useEffect(() => { void load(); }, [load]);

  if (hidden || !range) return null;
  if (failed) return <section className="spend-card budget-section" role="alert">
    <p>{text('تعذّر تحميل الميزانية. لم يتغير شيء؛ أعد المحاولة.', 'The budget could not be loaded. Nothing changed; try again.')}</p>
    <Button tone="secondary" onClick={() => void load()}>{text('إعادة المحاولة', 'Try again')}</Button>
  </section>;
  if (!data) return <div className="spend-loading" role="status" aria-label={text('جارٍ تحميل الميزانية', 'Loading the budget')}><div /><div /></div>;

  const t = data.totals;
  const figures: KeyFigureItem[] = [
    { key: 'approved', label: text('الميزانية المعتمدة', 'Approved budget'), value: t.approved === null ? '—' : <Money value={t.approved} ar={ar} /> },
    { key: 'spend', label: text('المصروف حتى الآن', 'Spent so far'), value: t.spend !== null ? <Money value={t.spend} ar={ar} />
        : t.spend_known_part ? <span className="budget-partial"><Money value={t.spend_known_part} ar={ar} /> {text('على الأقل', 'at least')}</span> : text('غير معروف', 'Unknown'),
      hint: t.spend === null ? text('منصة لم تُبلغ عن الفترة كلها', 'A platform did not report the whole period') : undefined },
    { key: 'remaining', label: text('المتبقي', 'Remaining'), value: t.remaining === null ? '—' : <Money value={t.remaining} ar={ar} />,
      hint: t.remaining === null && t.approved !== null ? text('يُحسب حين يُعرف المصروف كله', 'Shown once all spend is known') : undefined },
    { key: 'waiting', label: text('طلبات بانتظار القرار', 'Requests awaiting a decision'), value: <Money value={t.waiting} ar={ar} /> },
  ];

  const campaignColumns: DataColumn<Row & Record<string, unknown>>[] = [
    { key: 'name', label: text('الحملة', 'Campaign'), kind: 'text', primary: true, phone: 'title', render: (r) =>
      <Link className="standard-link budget-link" to={`/m/campaigns/${r.id}?tab=agent`}><bdi>{r.name}</bdi></Link> },
    { key: 'project_name', label: text('المشروع', 'Project'), kind: 'text', phone: 'fact', render: (r) => <bdi>{r.project_name ?? '—'}</bdi> },
    { key: 'platforms', label: text('أين', 'Where'), kind: 'text', phone: 'fact', render: (r) =>
      <span>{r.kind === 'offline' ? text('ميدانية', 'Offline') : r.platforms.map((p) => platformLabel(p, ar)).join(' · ') || '—'}</span> },
    { key: 'budget_approved', label: text('المعتمد', 'Approved'), kind: 'money', phone: 'number', value: (r) => r.budget_approved,
      render: (r) => r.budget_approved === null ? <span className="budget-quiet">{text('لم تُعتمد', 'Not approved')}</span> : <Money value={r.budget_approved} ar={ar} /> },
    { key: 'spent', label: text('المصروف حتى الآن', 'Spent so far'), kind: 'money', phone: 'fact', value: (r) => r.spent_to_date.total, render: (r) => <SpendFigure spend={r.spent_to_date} ar={ar} /> },
    { key: 'period', label: text('في الفترة', 'In the period'), kind: 'money', phone: 'fact', value: (r) => r.spend.total, render: (r) => <SpendFigure spend={r.spend} ar={ar} /> },
    { key: 'remaining', label: text('المتبقي', 'Remaining'), kind: 'money', phone: 'fact', value: (r) => r.remaining, render: (r) => r.remaining === null ? '—' : <Money value={r.remaining} ar={ar} /> },
    { key: 'pending', label: text('مطلوب', 'Requested'), kind: 'money', phone: 'fact', value: (r) => r.pending, render: (r) => r.pending ? <Money value={r.pending} ar={ar} /> : '—' },
  ];
  type Group = { id: string; name: string; approved: number; spend: number; campaigns: number; complete?: boolean };
  const groupColumns: DataColumn<Group & Record<string, unknown>>[] = [
    { key: 'name', label: view === 'projects' ? text('المشروع', 'Project') : view === 'platforms' ? text('المنصة', 'Platform') : text('الخطة', 'Plan'), kind: 'text', primary: true, phone: 'title', render: (g) => <bdi>{g.name}</bdi> },
    ...(view === 'platforms' ? [] : [{ key: 'approved', label: text('المعتمد', 'Approved'), kind: 'money', phone: 'number', value: (g: Group) => g.approved, render: (g: Group) => <Money value={g.approved} ar={ar} /> } as DataColumn<Group & Record<string, unknown>>]),
    { key: 'spend', label: text('المصروف المعروف', 'Known spend'), kind: 'money', phone: 'fact', value: (g) => g.spend, render: (g) => <>{<Money value={g.spend} ar={ar} />}{g.complete === false && <span className="budget-quiet"> · {text('جزء غير معروف', 'part unknown')}</span>}</> },
    ...(view === 'platforms' ? [] : [{ key: 'campaigns', label: text('الحملات', 'Campaigns'), kind: 'number', phone: 'fact', value: (g: Group) => g.campaigns } as DataColumn<Group & Record<string, unknown>>]),
  ];
  const groups: Group[] = view === 'projects'
    ? data.projects.map((p) => ({ id: p.project_id ?? 'none', name: p.project_name ?? text('بلا مشروع', 'No project'), approved: p.approved, spend: p.spend, campaigns: p.campaigns }))
    : view === 'platforms'
      ? Object.entries(data.platforms).map(([k, v]) => ({ id: k, name: k === 'offline' ? text('تكاليف ميدانية مسجلة', 'Recorded offline costs') : platformLabel(k, ar), approved: 0, spend: v.spend, campaigns: 0, complete: v.complete }))
      // A plan is named by its name, never by its id (W5).
      : data.plans.map((p) => ({ id: p.plan_id ?? 'none', name: p.plan_id ? p.plan_name?.trim() || text('خطة بلا اسم', 'Unnamed plan') : text('بلا خطة', 'No plan'), approved: p.approved, spend: p.spend, campaigns: p.campaigns }));

  const exportCsv = () => {
    const head = ar
      ? ['الحملة', 'المشروع', 'المنصات', 'المعتمد', 'المصروف حتى الآن', 'المصروف معروف كاملاً', 'المصروف في الفترة', 'المتبقي', 'المطلوب']
      : ['campaign', 'project', 'platforms', 'approved', 'spent_to_date', 'spent_to_date_complete', 'period_spend', 'remaining', 'requested'];
    const cell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = data.campaigns.map((r) => [r.name, r.project_name, r.kind === 'offline' ? 'offline' : r.platforms.join(' '), r.budget_approved,
      r.spent_to_date.total ?? r.spent_to_date.known_part, r.spent_to_date.total !== null, r.spend.total ?? r.spend.known_part, r.remaining, r.pending].map(cell).join(','));
    const blob = new Blob(['﻿' + [head.join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = `budget-${data.from}-${data.to}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  return <section className="spend-card budget-section" aria-labelledby="budget-title">
    <div className="budget-head">
      <h2 id="budget-title">{text('الميزانية', 'Budget')}</h2>
      {data.can.export && data.campaigns.length > 0 && <Button tone="secondary" onClick={exportCsv}>{text('تنزيل الجدول', 'Download the table')}</Button>}
    </div>
    <div role="status" aria-live="polite">{message && <p className="budget-note">{message}</p>}</div>
    {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onClose={() => setFailure(null)} />}
    <KeyFigures className="spend-figures spend-figures--four" label={text('أرقام الميزانية', 'Budget figures')} items={figures} />

    {data.requests.length > 0 && <div className="budget-requests">
      <h3>{data.can.budget_plan ? text('يحتاج قرارك', 'Needs your decision') : text('طلبات بانتظار القرار', 'Requests awaiting a decision')}</h3>
      <ul>{data.requests.map((q) => <li key={q.id} className="budget-request">
        <div>
          <Link className="standard-link budget-link" to={`/m/campaigns/${q.campaign_id}?tab=agent`}><bdi>{q.campaign}</bdi></Link>
          <span> · {q.kind === 'initial' ? text('ميزانية أولى', 'First budget') : text('زيادة', 'Increase')} <Money value={q.amount} ar={ar} /></span>
          {(q.reason_ar || q.reason_en) && <p className="budget-quiet">{ar ? q.reason_ar ?? q.reason_en : q.reason_en ?? q.reason_ar}</p>}
          {!data.can.budget_plan && clientApprovalWait(ar, q) && <p className="budget-quiet">{clientApprovalWait(ar, q)}</p>}
        </div>
        {data.can.budget_plan && <div className="budget-request__actions">
          <Button tone="quiet" onClick={() => setDeciding({ request: q, decision: 'refuse' })}>{text('ارفض', 'Refuse')}</Button>
          <Button tone="secondary" disabledReason={clientApprovalWait(ar, q)}
            onClick={() => setDeciding({ request: q, decision: 'approve' })}>{text('اعتمد', 'Approve')}</Button>
        </div>}
      </li>)}</ul>
    </div>}

    <ChoiceButtons label={text('عرض الميزانية حسب', 'Show the budget by')} value={view} onChange={(v) => setView(v as View)} options={[
      { value: 'campaigns', label: text('الحملة', 'Campaign') }, { value: 'projects', label: text('المشروع', 'Project') },
      { value: 'platforms', label: text('المنصة', 'Platform') }, { value: 'plans', label: text('الخطة', 'Plan') },
    ]} />
    {view === 'campaigns'
      ? <DataList rows={data.campaigns as Array<Row & Record<string, unknown>>} columns={campaignColumns} totalShownElsewhere phoneFactColumns={2}
          empty={{ text: text('لا حملات بميزانية في هذه الفترة.', 'No campaigns with a budget in this period.') }} />
      : <DataList rows={groups as Array<Group & Record<string, unknown>>} columns={groupColumns} totalShownElsewhere phoneFactColumns={2}
          empty={{ text: text('لا شيء في هذه الفترة.', 'Nothing in this period.') }} />}

    {deciding && <ConfirmAction open onClose={() => setDeciding(null)}
      title={deciding.decision === 'approve' ? text('اعتماد الميزانية', 'Approve the budget') : text('رفض الطلب', 'Refuse the request')}
      consequence={deciding.decision === 'approve'
        ? approveBudgetConsequence(ar, spendMoney(deciding.request.amount, ar), deciding.request.campaign)
        : text('يُغلق الطلب ولا تتغير الميزانية المعتمدة.', 'The request is closed and the approved budget does not change.')}
      details={<p><bdi>{deciding.request.campaign}</bdi> · <Money value={deciding.request.amount} ar={ar} /></p>}
      actionLabel={deciding.decision === 'approve' ? text('اعتمد المبلغ', 'Approve the amount') : text('ارفض الطلب', 'Refuse the request')}
      onConfirm={async () => {
        const { request, decision } = deciding;
        try {
          await api.decideBudget(request.id, decision);
          setFailure(null);
          setMessage(decision === 'approve'
            ? text(`اعتُمدت ميزانية «${request.campaign}».`, `The budget for “${request.campaign}” was approved.`)
            : text(`رُفض طلب ميزانية «${request.campaign}».`, `The budget request for “${request.campaign}” was refused.`));
          setDeciding(null);
          await load();
        } catch (e) {
          console.error('[marketing] budget decision', e);
          setMessage(null);
          setFailure((f) => ({ message: refusal(e, ar), attempt: (f?.attempt ?? 0) + 1 }));
          setDeciding(null);
          // Someone else decided first: the list shows what is true now.
          if (e instanceof CampaignError && (e.code === 'budget_request_decided' || e.code === 'budget_request_closed')) await load();
        }
      }} />}
  </section>;
}

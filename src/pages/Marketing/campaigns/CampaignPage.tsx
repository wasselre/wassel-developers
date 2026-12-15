/**
 * /m/campaigns/:campaignId: one campaign from spend to sale. Its tabs (kept in ?tab=) show performance, its ads, the
 * links and QR codes it prints, costs recorded outside the platforms, the agent's work, the agent's proposal when there
 * is one, and the content page that was here before. Every change goes through campaignsApi; the database checks it.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { useHas } from '@/lib/access/useAccess';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { DecimalMoneyField } from '@/components/ui/standard/DecimalMoneyField';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { FormRow, TextField } from '@/components/ui/standard/Field';
import { Overlay } from '@/components/ui/standard/Overlay';
import { SelectField } from '@/components/ui/standard/SelectField';
import { FailedState, LoadingShapes, NoAccessState } from '@/components/ui/standard/States';
import { Tabs, type TabItem } from '@/components/ui/standard/Tabs';
import { useOptionalUndo } from '@/components/ui/standard/UndoProvider';
import { campaignsApi, type CampaignDetailData, type CampaignsApi } from '@/lib/marketingCampaigns/api';
import { CampaignDetail } from '../CampaignDetail';
import { MarketingFilterRow } from '../MarketingFilterRow';
import { MarketingPageHead } from '../MarketingPageHead';
import { formats } from '../StudioMetaNumbers';
import { dateText, useStudio } from '../StudioWorkspace';
import { AgentTab } from './AgentTab';
import { CostsTab } from './CostsTab';
import { LinksTab } from './LinksTab';
import { AdsTab, PerformanceTab } from './PerformanceTab';
import { ProposalTab } from './ProposalTab';
import { useDecision } from './parts';
import { STATUS_WORDS, campaignStatus, errorText, isAccessDenied, isNotFound, lastDays, numberOrNull, periodRange, say, type Period } from './words';
import './campaigns.css';

export interface TabProps {
  data: CampaignDetailData;
  api: CampaignsApi;
  f: ReturnType<typeof formats>;
  reload: () => Promise<void>;
  ask: ReturnType<typeof useDecision>['ask'];
}

const TABS = ['performance', 'ads', 'links', 'costs', 'agent', 'proposal', 'content'] as const;
type TabKey = typeof TABS[number];

export function CampaignPage({ api = campaignsApi, content }: { api?: CampaignsApi; content?: ReactNode }) {
  const canView = useHas('marketing', 'campaigns.view');
  const canContent = useHas('marketing', 'content.view');
  // A person who works on the campaign's posts (content.view) but cannot see its numbers keeps the content page they had,
  // without asking for numbers the database would refuse.
  if (!canView && canContent) return <CampaignDetail />;
  return <CampaignRecord api={api} content={content} />;
}

function CampaignRecord({ api, content }: { api: CampaignsApi; content?: ReactNode }) {
  const s = useStudio();
  const { ar, text: t } = s;
  const { campaignId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const [period, setPeriod] = useState<Period>({ days: 30 });
  const [askPeriod, setAskPeriod] = useState<{ from: string; to: string } | null>(null);
  const [data, setData] = useState<CampaignDetailData | null>(null);
  const [failure, setFailure] = useState<{ error: unknown; attempt: number } | null>(null);
  const [editing, setEditing] = useState(false);
  const range = useMemo(() => periodRange(period), [period]);
  const ticket = useRef(0);
  const undo = useOptionalUndo();

  const load = useCallback(async () => {
    const mine = ++ticket.current;
    try {
      const next = await api.get(campaignId, range);
      if (mine !== ticket.current) return;
      setData(next); setFailure(null);
    } catch (error) {
      if (mine !== ticket.current) return;
      console.error('[campaigns] campaign', error);
      setFailure((f) => ({ error, attempt: (f?.attempt ?? 0) + 1 }));
      throw error;
    }
  }, [api, campaignId, range]);
  useEffect(() => { load().catch(() => undefined); }, [load]);
  const reload = useCallback(() => load().catch(() => undefined), [load]);
  const decision = useDecision(ar, reload);

  // Back returns to the list as it was left: its filters came along in the navigation state.
  const listState = useLocation().state as { list?: unknown } | null;
  const listSearch = typeof listState?.list === 'string' && listState.list.startsWith('?') ? listState.list : '';
  const canContent = useHas('marketing', 'content.view');
  const Back = ar ? ArrowRight : ArrowLeft;
  const back = <Link className="app-back cmp-back" to={s.href(`/m/campaigns${listSearch}`)}><Back size={16} aria-hidden="true" /> {t('الحملات', 'Campaigns')}</Link>;

  if (failure && !data) {
    // The role may still change after the page opened: a refused read with content.view falls back to the content page.
    if (isAccessDenied(failure.error) && canContent) return <CampaignDetail />;
    if (isAccessDenied(failure.error)) return <div className="mw-page cmp-page"><MarketingPageHead title={t('الحملة', 'Campaign')} back={back} /><NoAccessState message={t('لا يسمح دورك بفتح هذه الحملة. يمنحه مدير التسويق من إعدادات الأدوار.', 'Your role does not open this campaign. A marketing manager can grant it in Roles settings.')} /></div>;
    return (
      <div className="mw-page cmp-page">
        <MarketingPageHead title={t('الحملة', 'Campaign')} back={back} />
        <FailedState message={isNotFound(failure.error) ? errorText(failure.error, ar) : errorText(failure.error, ar, ['تعذّر تحميل الحملة. أعد المحاولة.', 'The campaign could not be loaded. Try again.'])} attempt={failure.attempt} onRetry={load} />
      </div>
    );
  }
  if (!data) return <div className="mw-page cmp-page"><MarketingPageHead title={t('الحملة', 'Campaign')} back={back} /><LoadingShapes variant="record" label={t('جارٍ تحميل الحملة…', 'Loading the campaign…')} /></div>;

  const c = data.campaign;
  const f = formats(ar, data.currency);
  const canEdit = c.kind === 'offline' ? data.can.offline : data.can.manage;
  const status = campaignStatus(c, ar);
  const shared: TabProps = { data, api, f, reload, ask: decision.ask };
  const periodLabel = period.days === 'custom' && period.from && period.to ? `${dateText(period.from, ar)} – ${dateText(period.to, ar)}` : t('فترة أخرى…', 'Another period…');
  const periodRow = (
    <MarketingFilterRow label={t('فترة الأرقام', 'Period of the figures')} onClear={() => setPeriod({ days: 30 })}
      filters={[{ key: 'period', label: t('الفترة', 'Period'), value: String(period.days), home: '30',
        onChange: (v) => (v === 'custom' ? setAskPeriod({ from: period.from ?? range.from, to: period.to ?? range.to }) : setPeriod({ days: Number(v) as 7 | 30 | 90 })),
        options: [7, 30, 90].map((d) => ({ value: String(d), label: lastDays(ar, d) })).concat([{ value: 'custom', label: periodLabel }]) }]} />
  );
  const waiting = data.actions.filter((a) => a.status === 'proposed').length + data.budget_requests.filter((b) => b.status === 'pending').length;
  const items: TabItem[] = [
    { key: 'performance', label: t('الأداء', 'Performance'), content: <>{periodRow}<PerformanceTab {...shared} /></> },
    { key: 'ads', label: t('الإعلانات', 'Ads'), count: data.ads.length, content: <>{periodRow}<AdsTab {...shared} /></> },
    { key: 'links', label: t('الروابط والرموز', 'Links and codes'), count: data.links.length, content: <LinksTab {...shared} /> },
    { key: 'costs', label: t('التكاليف', 'Costs'), count: data.costs.length, content: <CostsTab {...shared} /> },
    { key: 'agent', label: t('عمل الوكيل', 'Agent work'), ...(waiting ? { count: waiting } : {}), content: <AgentTab {...shared} /> },
    ...(data.proposal ? [{ key: 'proposal', label: t('المقترح', 'Proposal'), content: <ProposalTab {...shared} /> }] : []),
    { key: 'content', label: t('المحتوى', 'Content'), content: content ?? <CampaignDetail embedded /> },
  ];
  const asked = params.get('tab') as TabKey | null;
  const tab = asked && items.some((i) => i.key === asked) ? asked : c.kind === 'offline' ? 'links' : 'performance';
  const setTab = (key: string) => { const p = new URLSearchParams(params); p.set('tab', key); setParams(p, { replace: true, state: listState }); };

  async function archive(next: boolean) {
    try {
      await api.save({ id: c.id, archived: next });
      await reload();
      undo?.show({ message: next ? t(`أرشفنا «${c.name}»`, `Archived “${c.name}”`) : t(`أعدنا «${c.name}» من الأرشيف`, `Restored “${c.name}”`),
        undo: async () => { await api.save({ id: c.id, archived: !next }); await reload(); } });
    } catch (e) {
      console.error('[campaigns] archive', e);
      setFailure((f) => ({ error: e, attempt: (f?.attempt ?? 0) + 1 }));
    }
  }
  const noEdit = canEdit ? undefined : t('يحتاج صلاحية إدارة الحملات.', 'Needs the campaign management permission.');
  const menu = canEdit ? [
    { key: 'edit', label: t('تعديل الاسم والمدة والحالة', 'Edit name, dates and status'), onClick: () => setEditing(true), disabledReason: noEdit },
    { key: 'archive', label: c.archived ? t('إعادة من الأرشيف', 'Restore from the archive') : t('أرشفة الحملة', 'Archive the campaign'), onClick: () => { void archive(!c.archived); } },
  ] : [];

  return (
    <div className="mw-page cmp-page">
      <MarketingPageHead title={c.name} kind={c.ref ?? t('حملة', 'Campaign')} back={back} tags={[{ key: 'status', label: status.label, tone: status.tone }]} menu={menu}
        refresh={{ onClick: () => { void reload(); } }}
        help={t('أداء الحملة حتى البيع: الإنفاق من المنصات، والمهتمون والزيارات والحجوزات والمبيعات من وصل. والإنفاق غير المعروف لا يظهر صفراً.', 'The campaign’s performance through to sales: spend from the platforms, and interested people, visits, bookings and sales from Wassel. Spend that is not known never shows as zero.')} />
      {failure && data && <FailureBanner message={errorText(failure.error, ar)} attempt={failure.attempt} onClose={() => setFailure(null)} />}
      <Tabs label={t('أقسام الحملة', 'Campaign sections')} items={items} selectedKey={tab} onChange={setTab} />
      {editing && <EditCampaign data={data} api={api} onClose={() => setEditing(false)} onSaved={reload} />}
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

/** Name, dates, status and planned budget, edited in a short pop-up (four boxes). The status is the app's own. */
function EditCampaign({ data, api, onClose, onSaved }: { data: CampaignDetailData; api: CampaignsApi; onClose: () => void; onSaved: () => Promise<void> }) {
  const s = useStudio();
  const { ar, text: t } = s;
  const c = data.campaign;
  const [name, setName] = useState(c.name);
  const [starts, setStarts] = useState(c.starts_on ?? '');
  const [ends, setEnds] = useState(c.ends_on ?? '');
  const [status, setStatus] = useState<string>(c.status);
  const [budget, setBudget] = useState(c.budget_planned == null ? '' : String(c.budget_planned));
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  const planned = numberOrNull(budget);
  const reason = !name.trim() ? t('اكتب اسم الحملة.', 'Enter the campaign name.') : starts && ends && starts > ends ? t('تاريخ البداية بعد النهاية.', 'The start date is after the end date.')
    : budget && (planned == null || planned < 0) ? t('اكتب مبلغاً صحيحاً.', 'Enter a valid amount.') : undefined;
  async function save() {
    if (reason) return;
    setBusy(true);
    try {
      await api.save({ id: c.id, name: name.trim(), starts_on: starts || null, ends_on: ends || null, status, budget_planned: planned });
      await onSaved();
      onClose();
    } catch (e) {
      console.error('[campaigns] edit', e);
      setFailure((f) => ({ message: errorText(e, ar, ['لم تُحفظ التعديلات. ما كتبته ما زال هنا.', 'The changes were not saved. What you entered is still here.']), attempt: (f?.attempt ?? 0) + 1 }));
    } finally { setBusy(false); }
  }
  return (
    <Overlay open onClose={onClose} title={t('تعديل الحملة', 'Edit the campaign')} closeBlocked={busy}
      primary={{ label: t('احفظ التعديلات', 'Save the changes'), busy, disabledReason: reason, onClick: save }} secondary={{ label: t('إلغاء', 'Cancel'), onClick: onClose }}>
      <div className="cmp-form">
        {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onClose={() => setFailure(null)} />}
        <TextField label={t('اسم الحملة', 'Campaign name')} required maxLength={160} value={name} onChange={setName} />
        <FormRow keepTogether>
          <DatePicker label={t('تبدأ في', 'Starts on')} value={starts} optional allowPast onChange={setStarts} />
          <DatePicker label={t('تنتهي في', 'Ends on')} value={ends} optional allowPast onChange={setEnds} />
        </FormRow>
        <SelectField label={t('الحالة في التطبيق', 'Status in the app')} value={status} onChange={setStatus}
          options={(Object.keys(STATUS_WORDS) as (keyof typeof STATUS_WORDS)[]).map((k) => ({ value: k, label: say(ar, STATUS_WORDS[k]) }))} />
        <p className="cmp-quiet">{t('تغيير الحالة هنا لا يشغّل الإعلانات ولا يوقفها لدى المنصة.', 'Changing the status here does not turn ads on or off at the platform.')}</p>
        <DecimalMoneyField label={t('الميزانية المخططة', 'Planned budget')} optional value={budget} onChange={setBudget} />
      </div>
    </Overlay>
  );
}

/**
 * /m/market/opportunities: «الفرص». What the market agent found in the competitors' files (or a person added), each
 * with a ready proposal: a content request for the writer, a draft campaign, or a plan change. A person approves it,
 * after changing the proposal if they want, or dismisses it (undoable). The agent never publishes, spends or changes
 * a price: approving makes a draft for the usual approvals.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { KeyFigures } from '@/components/ui/standard/KeyFigure';
import { ListControls } from '@/components/ui/standard/ListControls';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { Overlay } from '@/components/ui/standard/Overlay';
import { Button } from '@/components/ui/standard/Button';
import { FormRow, Switch, TextField } from '@/components/ui/standard/Field';
import { SelectField } from '@/components/ui/standard/SelectField';
import { StatusChip } from '@/components/ui/standard/Chips';
import { EmptyState, FailedState, LoadingShapes, NoAccessState } from '@/components/ui/standard/States';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { useUndoableAction } from '@/components/ui/standard/useUndoableAction';
import { searchMatches } from '@/components/ui/standard/search';
import { clientName, useMarketingClient } from '@/lib/marketingClients';
import {
  ACTIONS, OPPORTUNITY_KINDS, approvalNeeds, day, isolateRuns, marketApi, opportunityHeadline, refusal, say,
  type MarketSettings, type Opportunity, type OpportunityAction, type OpportunityList, type OpportunityStatus, type Proposal,
} from '@/lib/marketWatch';
import { MarketingPageHead } from '../MarketingPageHead';
import { ClientChoice, isNoAccess, useMarketHref, useNewRowClient, useText, LabelledChoice } from './shared';
import './market.css';

// The boxes are the three states; what each opportunity would make is a chip (P13.S2: at most four figures).
type Box = 'open' | 'done' | 'dismissed';
const OBJECTIVES: [string, string, string][] = [
  ['leads', 'عملاء مهتمون', 'Leads'], ['awareness', 'انتشار', 'Awareness'], ['traffic', 'زيارات', 'Traffic'], ['sales', 'مبيعات', 'Sales'], ['other', 'أخرى', 'Other'],
];

export function OpportunitiesPage() {
  const { ar, t, language } = useText();
  const href = useMarketHref();
  const location = useLocation();
  const navigate = useNavigate();
  const { clientId, clients, ready } = useMarketingClient();
  const { run: runUndoable } = useUndoableAction();
  const [box, setBox] = useState<Box>('open');
  const [data, setData] = useState<OpportunityList | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const [search, setSearch] = useState('');
  const [makes, setMakes] = useState<string[]>([]);
  // The workspace's project picker (?project=) narrows the cards to that project.
  const ourProject = new URLSearchParams(location.search).get('project') ?? '';
  const [approving, setApproving] = useState<Opportunity | null>(null);
  const [adding, setAdding] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [notice, setNotice] = useState('');
  const [actionError, setActionErrorText] = useState('');
  const [attempt, setAttempt] = useState(0);
  const setActionError = (text: string) => { setActionErrorText(text); if (text) setAttempt((n) => n + 1); };
  const scrolled = useRef(false);

  const status: OpportunityStatus = box;
  const load = useCallback(async (look: boolean) => {
    setFailed(null);
    try {
      // Reading asks the agent to look, at most hourly per client (the database keeps the hour).
      if (look) await marketApi.scan(clientId, false).catch(() => undefined);
      setData(await marketApi.opportunities(clientId, status));
    } catch (e) { setFailed(e); }
  }, [clientId, status]);
  useEffect(() => { if (ready) { setData(null); void load(status === 'open'); } }, [ready, load, status]);

  // A link from a competitor's file opens on its opportunity.
  useEffect(() => {
    if (!data || scrolled.current || !location.hash) return;
    const el = document.getElementById(`opportunity-${location.hash.slice(1)}`);
    if (el) { scrolled.current = true; el.scrollIntoView({ block: 'center' }); el.focus({ preventScroll: true }); }
  }, [data, location.hash]);

  const rows = useMemo(() => (data?.opportunities ?? []).filter((o) => {
    if (makes.length && !makes.includes(o.action)) return false;
    if (ourProject && o.project_id !== ourProject) return false;
    if (search.trim() && !searchMatches(search, opportunityHeadline(o, language, { isolate: false }), o.competitor_name ?? undefined, o.project_name ?? undefined, o.why ?? undefined)) return false;
    return true;
  }), [data, makes, ourProject, search, language]);

  const can = data?.can;
  const settings = data?.settings ?? null;
  const oneClient = clientId ?? (clients.length === 1 ? clients[0]!.id : null);
  const showClient = !clientId && clients.length > 1;

  async function scanNow() {
    setScanning(true); setActionError(''); setNotice('');
    try {
      const r = await marketApi.scan(clientId, true);
      await load(false);
      setNotice(r.found > 0 ? t(`فرص جديدة: ${r.found}.`, `The agent found ${r.found} new opportunities.`) : t('لم يجد الوكيل فرصًا جديدة.', 'The agent found nothing new.'));
    } catch (e) { setActionError(refusal(e, ar, ['تعذّر الفحص. حاول مرة أخرى.', 'The check could not run. Try again.'])); }
    finally { setScanning(false); }
  }
  async function dismiss(o: Opportunity, next: boolean) {
    setActionError('');
    try {
      await runUndoable({
        action: async () => { await marketApi.dismissOpportunity(o.id, next); await load(false); },
        undo: async () => { await marketApi.dismissOpportunity(o.id, !next); await load(false); },
        message: next ? t('استُبعدت الفرصة', 'Opportunity dismissed') : t('أُعيد فتح الفرصة', 'Opportunity reopened'),
      });
    } catch (e) { setActionError(refusal(e, ar, ['تعذّر الحفظ. حاول مرة أخرى.', 'It could not be saved. Try again.'])); }
  }

  const addReason = !can ? t('جارٍ التحميل…', 'Loading…') : !can.opportunities_add ? t('يحتاج صلاحية «إضافة فرصة».', 'Needs the Add an opportunity permission.') : undefined;
  const settingsReason = !can?.settings ? t('يحتاج صلاحية «ضبط ما يبحث عنه وكيل السوق».', 'Needs the Set the market agent permission.')
    : !oneClient ? t('اختر عميلًا أولًا من أعلى الصفحة.', 'Choose a client at the top of the page first.') : undefined;
  const head = (
    <MarketingPageHead title={t('الفرص', 'Opportunities')}
      help={<>
        <p>{t('وكيل السوق الذكي يقرأ ملفات المنافسين بعد كل رصد وعند فتح هذه الصفحة، ويقترح فرصة جاهزة: طلب محتوى للكاتب، أو مسودة حملة، أو تعديلًا في الخطة.',
          'The market agent reads the competitors’ files after each record and when this page opens, and suggests a ready opportunity: a content request for the writer, a draft campaign or a plan change.')}</p>
        <p>{t('لا يُنفَّذ شيء قبل أن يعتمده أحد. الحملة تُنشأ مسودة بلا ميزانية، وطلب المحتوى يبدأ في الكاتب لتكمله وترسله، ولا يغيّر الوكيل أي سعر.',
          'Nothing happens until someone approves it. A campaign is made as a draft with no budget, a content request starts in the writer for you to finish and send, and the agent never changes a price.')}</p>
      </>}
      primary={{ label: t('إضافة فرصة', 'Add opportunity'), onClick: () => setAdding(true), disabledReason: addReason }}
      menu={[
        { key: 'scan', label: scanning ? t('جارٍ الفحص…', 'Checking…') : t('افحص الآن', 'Check now'), onClick: () => void scanNow(),
          disabledReason: !can?.opportunities_add ? t('يحتاج صلاحية «إضافة فرصة».', 'Needs the Add an opportunity permission.') : scanning ? t('جارٍ الفحص…', 'Checking…') : undefined },
        { key: 'settings', label: t('إعدادات وكيل السوق الذكي', 'Agent settings'), onClick: () => setSettingsOpen(true), disabledReason: settingsReason },
        { key: 'competitors', label: t('المنافسون', 'Competitors'), onClick: () => navigate(href('/m/market')) },
      ]}
      note={settings?.scanned_at ? t(`آخر فحص ${day(settings.scanned_at, language)}`, `Last checked ${day(settings.scanned_at, language)}`) : undefined} />
  );

  if (failed) {
    return <div className="mw-page mk-page">{head}{isNoAccess(failed)
      ? <NoAccessState message={t('لا تملك صلاحية عرض فرص هذا العميل.', 'You may not see this client’s opportunities.')} />
      : <FailedState message={t('تعذّر تحميل الفرص.', 'The opportunities could not be loaded.')} onRetry={() => void load(false)} />}</div>;
  }
  if (!data) return <div className="mw-page mk-page">{head}<LoadingShapes variant="cards" label={t('جارٍ تحميل الفرص…', 'Loading opportunities…')} /></div>;

  const c = data.counts;
  const narrowed = Boolean(search.trim()) || makes.length > 0 || Boolean(ourProject);
  // Nothing in this box on the project chosen in the workspace bar: say so by name, with the way back.
  const projectName = data.our_project_options.find((p) => p.id === ourProject)?.name ?? t('هذا المشروع', 'this project');
  const projectEmpty = Boolean(ourProject) && !search.trim() && makes.length === 0 && rows.length === 0;
  const allProjects = () => {
    const next = new URLSearchParams(location.search); next.delete('project');
    navigate({ pathname: location.pathname, search: next.toString() ? `?${next}` : '' }, { replace: true });
  };
  const boxName = status === 'done' ? t('معتمدة', 'approved') : status === 'dismissed' ? t('مستبعدة', 'dismissed') : t('مفتوحة', 'open');
  const anyAtAll = c.open + c.done + c.dismissed > 0;
  const emptyText = status === 'done' ? t('لم تُعتمد فرصة بعد.', 'No opportunity has been approved yet.')
    : status === 'dismissed' ? t('لا فرص مستبعدة.', 'No dismissed opportunities.')
      : t('لا فرص مفتوحة. سجّل أسعار المنافسين وإعلاناتهم وعروضهم، وسيقترح الوكيل ما يستحق العمل.', 'No open opportunities. Record competitors’ prices, ads and offers, and the agent will suggest what is worth acting on.');

  return (
    <div className="mw-page mk-page">
      {head}
      {settings && !settings.agent_on && (
        <p className="mk-note" role="note">{t('الوكيل متوقف لهذا العميل: لا يقترح فرصًا جديدة حتى يُشغَّل من «إعدادات وكيل السوق الذكي».', 'The agent is off for this client: it suggests nothing new until it is turned on in Agent settings.')}</p>
      )}
      {notice && <p className="mk-note" role="status">{notice}</p>}
      {actionError && <FailureBanner message={actionError} attempt={attempt} onClose={() => setActionError('')} />}
      {anyAtAll && (
        <KeyFigures label={t('ملخص الفرص', 'Opportunity figures')} selected={box}
          onSelect={(key) => setBox((current) => (current === key && key !== 'open' ? 'open' : key as Box))}
          items={[
            { key: 'open', label: t('مفتوحة', 'Open'), value: c.open },
            { key: 'done', label: t('معتمدة', 'Approved'), value: c.done },
            { key: 'dismissed', label: t('مستبعدة', 'Dismissed'), value: c.dismissed },
          ]} />
      )}
      <ListControls search={search} onSearchChange={setSearch} searchPlaceholder={t('ابحث في الفرص', 'Search opportunities')}
        quickFilters={(['content', 'campaign', 'plan'] as OpportunityAction[]).map((k) => ({ key: k, label: say(ACTIONS[k], ar) }))}
        activeFilters={makes} onActiveFiltersChange={setMakes} resultCount={rows.length} totalShownElsewhere={!narrowed || projectEmpty}
        // The figures count every project, so with one chosen the list shows its own count.
        outsideFiltersOn={ourProject && !projectEmpty ? 1 : 0} outsideFigureIsCount={false}
        onClearFilters={() => { setSearch(''); setMakes([]); if (ourProject) allProjects(); }} />
      {rows.length === 0
        ? (projectEmpty
          ? <EmptyState message={t(`لا فرص ${boxName} على «${projectName}». لرؤية الجميع اختر «كل المشاريع» من قائمة المشروع أعلى الصفحة.`,
              `No ${boxName} opportunities on “${projectName}”. To see them all, choose All projects in the project list at the top of the page.`)} />
          : narrowed ? null : <EmptyState message={emptyText} />)
        : <ul className="mk-cards" aria-label={t('الفرص', 'Opportunities')}>{rows.map((o) => {
            const needs = approvalNeeds(o, data.can, ar);
            return (
              <li key={o.id} id={`opportunity-${o.id}`} tabIndex={-1} className={`mk-card${o.status !== 'open' ? ' mk-card--quiet' : ''}`}>
                <div className="mk-card__top">
                  <h2 className="mk-card__title">{opportunityHeadline(o, language)}</h2>
                  <StatusChip tone="sand">{say(ACTIONS[o.action], ar)}</StatusChip>
                </div>
                <div className="mk-chips">
                  <span className="mk-sub">{say(OPPORTUNITY_KINDS[o.kind], ar)}</span>
                  <span className="mk-sub">· {day(o.created_at, language)}</span>
                  {o.competitor_id && <Link className="standard-link mk-sub mk-out" to={href(`/m/market/competitors/${o.competitor_id}`)}><bdi>{o.competitor_name}</bdi></Link>}
                  {o.project_name && <span className="mk-sub">· <bdi>{o.project_name}</bdi></span>}
                  {showClient && <span className="mk-sub">· {clientName(clients.find((x) => x.id === o.client_id), ar)}</span>}
                </div>
                {o.kind === 'manual' && o.why && <p className="mk-card__body">{o.why}</p>}
                <ProposalView o={o} />
                {o.status === 'done' && <ResultLine o={o} />}
                {o.status === 'dismissed' && (
                  <p className="mk-sub">{t('استبعدها', 'Dismissed by')} {ar ? o.decided_by_name_ar || o.decided_by_name_en : o.decided_by_name_en || o.decided_by_name_ar}
                    {o.decided_at ? ` · ${day(o.decided_at, language)}` : ''}{o.decision_note ? ` · ${o.decision_note}` : ''}</p>
                )}
                <div className="mk-card__actions">
                  {o.status === 'open' && (
                    <>
                      <Button tone="secondary" onClick={() => setApproving(o)}
                        disabledReason={!data.can.opportunities_decide ? t('الاعتماد يحتاج صلاحية «اعتماد الفرصة».', 'Approving needs the Approve an opportunity permission.') : needs}>
                        {t('راجع واعتمد', 'Review and approve')}
                      </Button>
                      <Button tone="quiet" onClick={() => void dismiss(o, true)}
                        disabledReason={!data.can.opportunities_add && !data.can.opportunities_decide ? t('يحتاج صلاحية «إضافة فرصة».', 'Needs the Add an opportunity permission.') : undefined}>
                        {t('استبعدها', 'Dismiss')}
                      </Button>
                    </>
                  )}
                  {o.status === 'dismissed' && (
                    <Button tone="quiet" onClick={() => void dismiss(o, false)}
                      disabledReason={!data.can.opportunities_add && !data.can.opportunities_decide ? t('يحتاج صلاحية «إضافة فرصة».', 'Needs the Add an opportunity permission.') : undefined}>
                      {t('أعد فتحها', 'Reopen')}
                    </Button>
                  )}
                </div>
              </li>
            );
          })}</ul>}
      {approving && (
        <ApproveDialog o={approving} data={data} onClose={() => setApproving(null)}
          onDone={(done) => { setApproving(null); void load(false); setNotice(resultNotice(done, ar)); }} />
      )}
      {adding && <AddDialog data={data} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); setBox('open'); void load(false); }} />}
      {settingsOpen && oneClient && (
        <SettingsDialog clientId={oneClient} settings={settings} onClose={() => setSettingsOpen(false)}
          onSaved={() => { setSettingsOpen(false); void load(true); }} />
      )}
    </div>
  );
}

function resultNotice(o: Opportunity, ar: boolean) {
  if (o.result_subject === 'writing_card') return ar ? 'اعتُمدت الفرصة وأُنشئ طلب محتوى في الكاتب.' : 'Approved: a content request was made in the writer.';
  if (o.result_subject === 'campaign') return ar ? 'اعتُمدت الفرصة وأُنشئت مسودة حملة بلا ميزانية.' : 'Approved: a draft campaign with no budget was made.';
  return ar ? 'اعتُمدت الفرصة وأُضيف التعديل المقترح إلى سجل الخطة.' : 'Approved: the change was added to the plan’s history as a suggestion.';
}

function ProposalView({ o }: { o: Opportunity }) {
  const { t } = useText();
  const p = o.proposal ?? {};
  const lines: [string, string | undefined][] = o.action === 'content'
    ? [[t('عمّ يدور المحتوى', 'What it is about'), p.focus], [t('ملاحظة للكاتب', 'Note for the writer'), p.writer_note]]
    : o.action === 'campaign'
      ? [[t('اسم الحملة', 'Campaign name'), p.name], [t('الجمهور', 'Audience'), p.audience], [t('ملاحظة', 'Note'), p.note]]
      : [[t('التعديل المقترح', 'Suggested change'), p.change]];
  const shown = lines.filter(([, v]) => v);
  if (shown.length === 0) return null;
  return (
    <div className="mk-proposal">
      {shown.map(([label, value]) => <div key={label}><span className="mk-proposal__label">{label}</span><p>{isolateRuns(value ?? '')}</p></div>)}
    </div>
  );
}

function ResultLine({ o }: { o: Opportunity }) {
  const { ar, t, language } = useText();
  const href = useMarketHref();
  const who = ar ? o.decided_by_name_ar || o.decided_by_name_en : o.decided_by_name_en || o.decided_by_name_ar;
  const when = o.decided_at ? day(o.decided_at, language) : '';
  const link = o.result_subject === 'writing_card' && o.result_id ? <Link className="standard-link mk-out" to={href(`/m/studio/cards/${o.result_id}`)}>{t('افتح طلب المحتوى', 'Open the content request')}</Link>
    : o.result_subject === 'campaign' && o.result_id ? <Link className="standard-link mk-out" to={href(`/m/campaigns/${o.result_id}`)}>{t('افتح مسودة الحملة', 'Open the draft campaign')}</Link>
      : o.result_subject === 'plan' && o.result_id ? <Link className="standard-link mk-out" to={href(`/m/plans/${o.result_id}`)}>{t('افتح الخطة', 'Open the plan')}</Link> : null;
  return <p className="mk-sub">{t('اعتمدها', 'Approved by')} {who}{when ? ` · ${when}` : ''}{o.decision_note ? ` · ${o.decision_note}` : ''} {link}</p>;
}

function ApproveDialog({ o, data, onClose, onDone }: { o: Opportunity; data: OpportunityList; onClose: () => void; onDone: (o: Opportunity) => void }) {
  const { ar, t } = useText();
  const p = o.proposal ?? {};
  const [proposal, setProposal] = useState<Proposal>({ ...p, purpose: p.purpose ?? 'organic', objective: p.objective ?? 'leads', ...(p.change ? { change: isolateRuns(p.change) } : {}) });
  const [projectId, setProjectId] = useState(o.project_id ?? '');
  const [planId, setPlanId] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k: keyof Proposal) => (v: string) => setProposal({ ...proposal, [k]: v });
  const projects = data.our_project_options.filter((x) => x.client_id === o.client_id);
  const plans = (data.plan_options ?? []).filter((x) => x.client_id === o.client_id);

  async function approve() {
    if (o.action === 'content' && !projectId) { setError(t('اختر المشروع الذي يُكتب له المحتوى.', 'Choose the project the content is for.')); return; }
    if (o.action === 'plan' && !planId) { setError(t('اختر الخطة التي يُقترح عليها التعديل.', 'Choose the plan the change is for.')); return; }
    setBusy(true); setError('');
    try {
      onDone(await marketApi.approveOpportunity(o.id, { proposal, project_id: projectId || null, plan_id: planId || null, note }));
    } catch (e) {
      setError(refusal(e, ar, ['تعذّر الاعتماد. حاول مرة أخرى.', 'It could not be approved. Try again.']));
    } finally { setBusy(false); }
  }

  const title = o.action === 'content' ? t('اعتماد طلب محتوى', 'Approve a content request')
    : o.action === 'campaign' ? t('اعتماد مسودة حملة', 'Approve a draft campaign') : t('اعتماد تعديل في الخطة', 'Approve a plan change');
  return (
    <Overlay open onClose={onClose} title={title}
      primary={{ label: t('اعتمد', 'Approve'), onClick: approve, busy }} secondary={{ label: t('إلغاء', 'Cancel'), onClick: onClose }}>
      <p className="mk-card__body"><strong>{opportunityHeadline(o, ar ? 'ar' : 'en')}</strong></p>
      {o.action !== 'plan' && (
        projects.length > 0
          ? <SearchPicker label={o.action === 'content' ? t('المشروع', 'Project') : t('المشروع (اختياري)', 'Project (optional)')} value={projectId}
              onChange={(v) => setProjectId(v)} required={o.action === 'content'} placeholder={t('اختر المشروع', 'Choose the project')} recentKey="market-our-project"
              options={[...(o.action === 'content' ? [] : [{ value: '', label: t('بلا مشروع', 'No project') }]), ...projects.map((x) => ({ value: x.id, label: x.name }))]} />
          : <p className="mk-note">{t('لا مشاريع لهذا العميل بعد.', 'This client has no projects yet.')}</p>
      )}
      {o.action === 'content' && (
        <>
          <LabelledChoice label={t('منشور أم إعلان؟', 'A post or an ad?')} value={proposal.purpose ?? 'organic'} onChange={set('purpose')}
            options={[{ value: 'organic', label: t('منشور', 'Post') }, { value: 'paid', label: t('إعلان', 'Ad') }]} />
          <TextField label={t('عمّ يدور المحتوى', 'What it is about')} value={proposal.focus ?? ''} onChange={set('focus')} textarea rows={3} maxLength={600} />
          <TextField label={t('ملاحظة للكاتب', 'Note for the writer')} value={proposal.writer_note ?? ''} onChange={set('writer_note')} textarea rows={3} maxLength={600} optional />
          <TextField label={t('المطلوب من القارئ', 'Call to action')} value={proposal.cta ?? ''} onChange={set('cta')} maxLength={30} optional placeholder={t('مثل: احجز زيارتك', 'Such as Book a visit')} />
          <p className="mk-note">{t('يُنشأ الطلب في الكاتب عند خطوة الموجز، فتكمله وترسله للكتابة بنفسك.', 'The request is made in the writer at its brief, for you to finish and send to writing.')}</p>
        </>
      )}
      {o.action === 'campaign' && (
        <>
          <TextField label={t('اسم الحملة', 'Campaign name')} value={proposal.name ?? ''} onChange={set('name')} maxLength={120} />
          <SelectField label={t('الهدف', 'Objective')} value={proposal.objective ?? 'leads'} onChange={set('objective')}
            options={OBJECTIVES.map(([value, a, e]) => ({ value, label: ar ? a : e }))} />
          <TextField label={t('الجمهور', 'Audience')} value={proposal.audience ?? ''} onChange={set('audience')} textarea rows={2} maxLength={400} optional />
          <TextField label={t('العرض', 'Offer')} value={proposal.offer ?? ''} onChange={set('offer')} maxLength={400} optional />
          <TextField label={t('ملاحظة', 'Note')} value={proposal.note ?? ''} onChange={set('note')} textarea rows={3} maxLength={2000} optional />
          <p className="mk-note">{t('تُنشأ الحملة مسودة في «التخطيط» بلا ميزانية ولا إطلاق. الميزانية والإطلاق يُعتمدان كالمعتاد.', 'The campaign is made as a draft in planning, with no budget and nothing launched. Budget and launch are approved as usual.')}</p>
        </>
      )}
      {o.action === 'plan' && (
        <>
          {plans.length > 0
            ? <SearchPicker label={t('الخطة', 'Plan')} value={planId} onChange={(v) => setPlanId(v)} required noRecent
                placeholder={t('اختر الخطة', 'Choose the plan')} options={plans.map((x) => ({ value: x.id, label: x.name }))} />
            : <p className="mk-note" role="note">{t('ليس لهذا العميل خطة قائمة. أنشئ خطة في «الخطط» ثم اعتمد التعديل عليها.', 'This client has no current plan. Make one in Plans first, then approve the change on it.')}</p>}
          <TextField label={t('التعديل المطلوب', 'The change')} value={proposal.change ?? ''} onChange={set('change')} textarea rows={4} maxLength={2000} />
          <p className="mk-note">{t('يُضاف التعديل إلى سجل الخطة مقترحًا لمن يعدّها، ولا تتغير الخطة إلا بقراره، ولا أسعارنا إلا بقرار الإدارة.', 'The change is added to the plan’s history as a suggestion for whoever prepares it; the plan changes only by their decision, and our prices only by management’s.')}</p>
        </>
      )}
      <TextField label={t('ملاحظة على القرار', 'Note on the decision')} value={note} onChange={setNote} maxLength={1000} optional />
      {error && <p className="mk-error" role="alert">{error}</p>}
    </Overlay>
  );
}

function AddDialog({ data, onClose, onSaved }: { data: OpportunityList; onClose: () => void; onSaved: () => void }) {
  const { ar, t } = useText();
  const client = useNewRowClient();
  const [title, setTitle] = useState('');
  const [why, setWhy] = useState('');
  const [action, setAction] = useState<OpportunityAction>('content');
  const [competitorId, setCompetitorId] = useState('');
  const [projectId, setProjectId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const competitors = data.competitor_options.filter((c) => c.client_id === client.value);
  const projects = data.our_project_options.filter((x) => x.client_id === client.value);

  async function save() {
    if (!title.trim()) { setError(t('اكتب ما الفرصة.', 'Say what the opportunity is.')); return; }
    setBusy(true); setError('');
    try {
      await marketApi.addOpportunity({ client_id: client.value || null, title, why, action, competitor_id: competitorId || null, project_id: projectId || null });
      onSaved();
    } catch (e) {
      setError(refusal(e, ar, ['تعذّر حفظ الفرصة. حاول مرة أخرى.', 'The opportunity could not be saved. Try again.']));
    } finally { setBusy(false); }
  }

  return (
    <Overlay open onClose={onClose} title={t('إضافة فرصة', 'Add opportunity')}
      primary={{ label: t('حفظ', 'Save'), onClick: save, busy }} secondary={{ label: t('إلغاء', 'Cancel'), onClick: onClose }}>
      <ClientChoice state={client} />
      <TextField label={t('الفرصة', 'The opportunity')} value={title} onChange={setTitle} maxLength={160} placeholder={t('مثل: معرض المنافس الأسبوع القادم', 'Such as the competitor’s exhibition next week')} />
      <TextField label={t('لماذا هي فرصة', 'Why it is one')} value={why} onChange={setWhy} textarea rows={3} maxLength={2000} optional />
      <LabelledChoice label={t('تتحول إلى', 'It becomes')} value={action} onChange={(v) => setAction(v as OpportunityAction)}
        options={(['content', 'campaign', 'plan'] as OpportunityAction[]).map((a) => ({ value: a, label: say(ACTIONS[a], ar) }))} />
      <FormRow>
        <SelectField label={t('المنافس', 'Competitor')} value={competitorId} onChange={setCompetitorId}
          options={[{ value: '', label: t('بلا منافس بعينه', 'No particular competitor') }, ...competitors.map((c) => ({ value: c.id, label: c.name }))]} />
        <SelectField label={t('مشروعنا', 'Our project')} value={projectId} onChange={setProjectId}
          options={[{ value: '', label: t('بلا مشروع', 'No project') }, ...projects.map((x) => ({ value: x.id, label: x.name }))]} />
      </FormRow>
      {error && <p className="mk-error" role="alert">{error}</p>}
    </Overlay>
  );
}

function SettingsDialog({ clientId, settings, onClose, onSaved }: { clientId: string; settings: MarketSettings | null; onClose: () => void; onSaved: () => void }) {
  const { ar, t } = useText();
  const [on, setOn] = useState(settings?.agent_on ?? true);
  const [gap, setGap] = useState(String(settings?.price_gap_pct ?? 10));
  const [change, setChange] = useState(String(settings?.price_change_pct ?? 5));
  const [quiet, setQuiet] = useState(String(settings?.quiet_days ?? 30));
  const [recent, setRecent] = useState(String(settings?.recent_days ?? 30));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function save() {
    setBusy(true); setError('');
    try {
      await marketApi.saveSettings(clientId, { agent_on: on, price_gap_pct: Number(gap), price_change_pct: Number(change), quiet_days: Number(quiet), recent_days: Number(recent) });
      onSaved();
    } catch (e) {
      setError(refusal(e, ar, ['تعذّر حفظ الإعدادات. حاول مرة أخرى.', 'The settings could not be saved. Try again.']));
    } finally { setBusy(false); }
  }
  const pct = (v: string) => (/^\d+(\.\d+)?$/.test(v) && Number(v) >= 1 && Number(v) <= 90 ? undefined : t('من 1 إلى 90', '1 to 90'));
  const days = (v: string) => (/^\d+$/.test(v) && Number(v) >= 7 && Number(v) <= 180 ? undefined : t('من 7 إلى 180', '7 to 180'));
  return (
    <Overlay open onClose={onClose} title={t('إعدادات وكيل السوق الذكي', 'Market agent settings')}
      primary={{ label: t('حفظ', 'Save'), onClick: save, busy }} secondary={{ label: t('إلغاء', 'Cancel'), onClick: onClose }}>
      <Switch label={t('الوكيل يقترح فرصًا', 'The agent suggests opportunities')} checked={on} onChange={setOn}
        description={t('يقرأ ملفات المنافسين بعد كل رصد، ولا يفعل أكثر من الاقتراح.', 'It reads the competitors’ files after each record and only ever suggests.')} />
      <FormRow>
        <TextField label={t('فرق السعر عن مشروعنا (%)', 'Price gap from our project (%)')} value={gap} onChange={setGap} inputMode="decimal" dir="ltr" validate={pct} />
        <TextField label={t('تغيّر سعر المنافس (%)', 'Competitor price change (%)')} value={change} onChange={setChange} inputMode="decimal" dir="ltr" validate={pct} />
      </FormRow>
      <FormRow>
        <TextField label={t('توقف الإعلانات (أيام)', 'Ads gone quiet (days)')} value={quiet} onChange={setQuiet} inputMode="numeric" dir="ltr" validate={days} />
        <TextField label={t('العروض والإطلاقات الحديثة (أيام)', 'Recent offers and launches (days)')} value={recent} onChange={setRecent} inputMode="numeric" dir="ltr" validate={days} />
      </FormRow>
      {error && <p className="mk-error" role="alert">{error}</p>}
    </Overlay>
  );
}

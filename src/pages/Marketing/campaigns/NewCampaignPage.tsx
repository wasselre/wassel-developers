/**
 * /m/campaigns/new: one task screen for a new campaign (P3.7, P7.6). Three kinds, each by its own permission: the
 * agent prepares it from a project, a goal and a budget (a proposal that spends nothing until approved); an ad
 * campaign the person sets up; a field campaign (billboard, exhibition…) that gets its counted links and QR codes next.
 */
import { MarketingPageHead } from '../MarketingPageHead';
import { useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Bot } from 'lucide-react';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { DecimalMoneyField } from '@/components/ui/standard/DecimalMoneyField';
import { ChoiceCards, FormRow, TextField } from '@/components/ui/standard/Field';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { MultiSelectField, SelectField } from '@/components/ui/standard/SelectField';
import { NoAccessState } from '@/components/ui/standard/States';
import { TaskPage } from '@/components/ui/standard/TaskPage';
import { useHas } from '@/lib/access/useAccess';
import { campaignsApi, OFFLINE_MEDIA, PLATFORMS, type CampaignsApi, type GoalKind, type OfflineMedium, type Platform } from '@/lib/marketingCampaigns/api';
import { useMarketingClient } from '@/lib/marketingClients';
import { useStudio } from '../StudioWorkspace';
import { GOALS, GOAL_WORDS, MEDIUM_WORDS, errorText, numberOrNull, platformWord, say } from './words';
import './campaigns.css';

type Kind = 'agent' | 'paid' | 'offline';
const OBJECTIVES: Record<string, [string, string]> = { leads: ['عملاء محتملون', 'Leads'], traffic: ['زيارات للموقع', 'Traffic'], sales: ['مبيعات', 'Sales'], awareness: ['حضور وثقة', 'Awareness'] };

interface Typed {
  name: string; project: string; goal: GoalKind; goalCount: string; goalText: string; budget: string; starts: string; ends: string;
  platforms: Platform[]; objective: string; note: string; medium: OfflineMedium | '';
}

export function NewCampaignPage({ api = campaignsApi }: { api?: CampaignsApi }) {
  const s = useStudio();
  const { ar, text: t } = s;
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { clientId } = useMarketingClient();
  const allowed: Record<Kind, boolean> = {
    agent: useHas('marketing', 'campaigns.agent_request'), paid: useHas('marketing', 'campaigns.manage'), offline: useHas('marketing', 'campaigns.offline'),
  };
  const asked = params.get('type') as Kind | null;
  const kinds = (['agent', 'paid', 'offline'] as Kind[]).filter((k) => allowed[k]);
  const kind: Kind | undefined = asked && allowed[asked] ? asked : kinds[0];
  const [typed, setTyped] = useState<Typed>({ name: '', project: s.project ?? '', goal: 'sell_units', goalCount: '', goalText: '', budget: '', starts: '', ends: '',
    platforms: [], objective: 'leads', note: '', medium: '' });
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  const set = <K extends keyof Typed>(key: K, value: Typed[K]) => setTyped((old) => ({ ...old, [key]: value }));
  const listState = useLocation().state as { list?: unknown } | null;
  const listSearch = typeof listState?.list === 'string' && listState.list.startsWith('?') ? listState.list : '';
  const back = () => navigate(s.href(`/m/campaigns${listSearch}`));

  if (!kind) {
    return <div className="mw-page cmp-page"><MarketingPageHead title={t('حملة جديدة', 'New campaign')} /><NoAccessState message={t('لا يسمح دورك بإنشاء حملة. يمنحه مدير التسويق من إعدادات الأدوار.', 'Your role does not allow creating a campaign. A marketing manager can grant it in Roles settings.')} /></div>;
  }

  const budget = numberOrNull(typed.budget);
  const datesWrong = typed.starts && typed.ends && typed.starts > typed.ends;
  const missing = kind === 'agent'
    ? !typed.project ? t('اختر المشروع.', 'Choose the project.') : budget == null || budget <= 0 ? t('اكتب الميزانية.', 'Enter the budget.') : !typed.starts || !typed.ends ? t('اختر تاريخي البداية والنهاية.', 'Choose the start and end dates.') : undefined
    : !typed.name.trim() ? t('اكتب اسم الحملة.', 'Enter the campaign name.')
      : kind === 'offline' && !typed.medium ? t('اختر الوسيلة.', 'Choose the medium.') : undefined;
  const reason = missing ?? (datesWrong ? t('تاريخ البداية بعد النهاية.', 'The start date is after the end date.') : undefined)
    ?? (typed.budget && (budget == null || budget < 0) ? t('اكتب مبلغاً صحيحاً.', 'Enter a valid amount.') : undefined);

  async function submit() {
    if (reason || busy) return;
    setBusy(true);
    try {
      if (kind === 'agent') {
        const out = await api.propose({ project_id: typed.project, goal_kind: typed.goal, goal_count: numberOrNull(typed.goalCount) ?? undefined, goal_text: typed.goalText.trim() || undefined,
          budget, starts_on: typed.starts, ends_on: typed.ends, mkt_client_id: clientId ?? undefined });
        await s.reload().catch(() => undefined);
        navigate(s.href(`/m/campaigns/${out.campaign_id}?tab=proposal`));
        return;
      }
      const out = await api.save({ kind, name: typed.name.trim(), project_id: typed.project || null, starts_on: typed.starts || null, ends_on: typed.ends || null,
        budget_planned: budget, mkt_client_id: clientId ?? undefined,
        ...(kind === 'paid' ? { platforms: typed.platforms, objective: typed.objective, note: typed.note.trim() || null } : { offline_medium: typed.medium }) });
      await s.reload().catch(() => undefined);
      navigate(s.href(`/m/campaigns/${out.id}${kind === 'offline' ? '?tab=links' : ''}`));
    } catch (e) {
      console.error('[campaigns] create', e);
      setFailure((f) => ({ message: errorText(e, ar, ['لم تُحفظ الحملة. ما كتبته ما زال هنا، فأعد المحاولة.', 'The campaign was not saved. What you entered is still here; try again.']), attempt: (f?.attempt ?? 0) + 1 }));
    } finally { setBusy(false); }
  }

  const projectPicker = (required: boolean) => (
    <SearchPicker label={t('المشروع', 'Project')} required={required} noRecent value={typed.project} disabled={busy}
      placeholder={required ? t('اختر المشروع', 'Choose the project') : t('اختياري', 'Optional')}
      options={s.data.projects.map((p) => ({ value: p.id, label: p.project_name }))} onChange={(id) => set('project', id)} />
  );
  const dates = (
    <>
      <DatePicker label={t('تبدأ في', 'Starts on')} value={typed.starts} optional={kind !== 'agent'} onChange={(v) => set('starts', v)} />
      <DatePicker label={t('تنتهي في', 'Ends on')} value={typed.ends} optional={kind !== 'agent'} min={typed.starts || undefined} onChange={(v) => set('ends', v)} />
    </>
  );
  const label = kind === 'agent' ? t('جهّز المقترح', 'Prepare the proposal') : t('أنشئ الحملة', 'Create the campaign');
  return (
    <TaskPage title={t('حملة جديدة', 'New campaign')} onClose={back} layout="form" closeBlocked={busy}
      help={{ topic: t('حملة جديدة', 'New campaign'), content: <p>{t('حين يجهزها الوكيل تحدد ثلاثة أشياء فقط: المشروع والهدف والميزانية. يقرأ الوكيل المخزون ونتائج حملاتكم السابقة ثم يقترح المنصات والجمهور والرسائل وتوزيع الميزانية، ولا يُصرف شيء قبل اعتماد المقترح.', 'When the agent prepares it you decide three things only: the project, the goal and the budget. The agent reads the inventory and your past results, then proposes platforms, audiences, messages and the budget split. Nothing is spent before the proposal is approved.')}</p> }}
      primary={{ label, busy, disabledReason: reason, onClick: submit }}
      secondaryButton={{ label: t('إلغاء', 'Cancel'), onClick: back }}>
      <div className="cmp-form">
        {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onClose={() => setFailure(null)} onRetry={submit} />}
        {kinds.length > 1 && (
          <ChoiceCards label={t('نوع الحملة', 'Kind of campaign')} value={kind}
            onChange={(next) => { const p = new URLSearchParams(params); p.set('type', next); setParams(p, { replace: true, state: listState }); }}
            options={kinds.map((k) => ({ value: k, label: k === 'agent' ? t('يجهزها الوكيل', 'The agent prepares it') : k === 'paid' ? t('حملة إعلانية', 'Ad campaign') : t('حملة ميدانية', 'Field campaign'),
              description: k === 'agent' ? t('من هدف البيع إلى مقترح كامل تعتمده.', 'From a sales goal to a full proposal you approve.') : k === 'paid' ? t('تختار المنصات والميزانية بنفسك.', 'You choose the platforms and budget.') : t('لوحة أو معرض أو بروشور برابط ورمز يُحسبان.', 'A billboard, exhibition or brochure with counted links and codes.') }))} />
        )}
        {kind === 'agent' && (
          <>
            <section className="cmp-section" aria-labelledby="cmp-new-goal">
              <h2 id="cmp-new-goal">{t('المشروع والهدف', 'Project and goal')}</h2>
              <FormRow>{projectPicker(true)}</FormRow>
              <SelectField label={t('الهدف', 'Goal')} value={typed.goal} onChange={(v) => set('goal', v as GoalKind)} options={GOALS.map((g) => ({ value: g, label: say(ar, GOAL_WORDS[g]) }))} />
              <FormRow>
                <TextField label={t('العدد المطلوب', 'How many')} type="number" inputMode="numeric" optional value={typed.goalCount} onChange={(v) => set('goalCount', v)}
                  hint={typed.goal === 'sell_units' ? t('عدد الوحدات التي تريد بيعها.', 'Units you want to sell.') : typed.goal === 'visits' ? t('عدد الزيارات المطلوبة.', 'Visits you want.') : undefined} />
                <TextField label={t('تفاصيل الهدف', 'Goal details')} optional value={typed.goalText} onChange={(v) => set('goalText', v)} placeholder={t('مثال: شقق ثلاث غرف قبل نهاية فبراير', 'For example: three-bedroom flats before the end of February')} />
              </FormRow>
            </section>
            <section className="cmp-section" aria-labelledby="cmp-new-budget">
              <h2 id="cmp-new-budget">{t('الميزانية والمدة', 'Budget and dates')}</h2>
              <FormRow>
                <DecimalMoneyField label={t('الميزانية', 'Budget')} required value={typed.budget} onChange={(v) => set('budget', v)} />
                {dates}
              </FormRow>
            </section>
            {busy && (
              <section className="cmp-section cmp-steps" aria-live="polite" aria-labelledby="cmp-new-steps">
                <h2 id="cmp-new-steps"><Bot aria-hidden="true" size={20} /> {t('الوكيل يجهّز المقترح', 'The agent is preparing the proposal')}</h2>
                <ol>
                  <li>{t('يقرأ المخزون المتاح في المشروع وأسعاره', 'Reads the project’s available inventory and prices')}</li>
                  <li>{t('يراجع نتائج حملاتكم السابقة حتى البيع', 'Reviews your past campaign results through to sales')}</li>
                  <li>{t('يختار الجمهور والمنصات المتصلة', 'Chooses the audiences and connected platforms')}</li>
                  <li>{t('يوزّع الميزانية بين المنصات ويحتفظ باحتياطي للتجربة', 'Splits the budget across platforms and keeps a test reserve')}</li>
                </ol>
              </section>
            )}
          </>
        )}
        {kind !== 'agent' && (
          <section className="cmp-section" aria-labelledby="cmp-new-details">
            <h2 id="cmp-new-details">{t('تفاصيل الحملة', 'Campaign details')}</h2>
            <FormRow>
              <TextField label={t('اسم الحملة', 'Campaign name')} required value={typed.name} maxLength={160} onChange={(v) => set('name', v)} placeholder={t('مثال: لوحات طريق الملك فهد', 'For example: King Fahd Road billboards')} />
              {kind === 'offline' && <SelectField label={t('الوسيلة', 'Medium')} value={typed.medium} onChange={(v) => set('medium', v as OfflineMedium)}
                options={OFFLINE_MEDIA.map((m) => ({ value: m, label: say(ar, MEDIUM_WORDS[m]) }))} />}
              {projectPicker(false)}
            </FormRow>
            {kind === 'paid' && <MultiSelectField label={t('المنصات', 'Platforms')} value={typed.platforms} onChange={(v) => set('platforms', v as Platform[])}
              options={PLATFORMS.map((p) => ({ value: p, label: platformWord(ar, p) }))} />}
            {kind === 'paid' && <SelectField label={t('هدف الإعلان', 'Ad objective')} value={typed.objective} onChange={(v) => set('objective', v)}
              options={Object.entries(OBJECTIVES).map(([value, words]) => ({ value, label: say(ar, words) }))} />}
            <FormRow>
              <DecimalMoneyField label={t('الميزانية المخططة', 'Planned budget')} optional value={typed.budget} onChange={(v) => set('budget', v)} />
              {dates}
            </FormRow>
            {kind === 'paid' && <TextField label={t('ملاحظة', 'Note')} textarea rows={3} optional value={typed.note} onChange={(v) => set('note', v)} />}
          </section>
        )}
      </div>
    </TaskPage>
  );
}

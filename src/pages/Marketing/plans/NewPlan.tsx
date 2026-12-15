/**
 * A new plan in one step (owner UI rule: pop-up add, one-step create): its kind, name or month, dates, projects, budget
 * and goal. The same form asks the agent for a draft instead: it fills stages, shares, pace and themes, each with its
 * reason, and nothing is sent or approved until a person does it.
 */
import { useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/standard/Button';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { FormRow, MoneyField, TextField } from '@/components/ui/standard/Field';
import { MonthPicker } from '@/components/ui/standard/MonthPicker';
import { Overlay } from '@/components/ui/standard/Overlay';
import { MultiSelectField, SelectField } from '@/components/ui/standard/SelectField';
import { clientName, useMarketingClient } from '@/lib/marketingClients';
import {
  KIND, KIND_HELP, addMonths, monthEnd, monthStart, planName, plansApi, plansRefusal, todayRiyadh,
  type PlanCan, type PlanInput, type PlanKind, type PlanSummary,
} from '@/lib/marketingPlans';
import { useStudio } from '../StudioWorkspace';

const KINDS: PlanKind[] = ['annual', 'launch', 'seasonal', 'monthly'];

export function NewPlan({ onClose, onMade, can, plans, kind: givenKind }: {
  onClose: () => void; onMade: (id: string) => void; can: PlanCan; plans: PlanSummary[]; kind?: PlanKind;
}) {
  const s = useStudio();
  const { ar, text } = s;
  const { clientId, clients, shown: manyClients } = useMarketingClient();
  const today = todayRiyadh();
  const next = addMonths(monthStart(today), 1);
  const [kind, setKind] = useState<PlanKind>(givenKind ?? 'launch');
  const [name, setName] = useState('');
  const [month, setMonth] = useState(next.slice(0, 7));
  const [startsOn, setStartsOn] = useState(next);
  const [endsOn, setEndsOn] = useState(monthEnd(addMonths(next, 2)));
  const [project, setProject] = useState(s.project || '');
  const [projects, setProjects] = useState<string[]>(s.project ? [s.project] : []);
  const [parent, setParent] = useState('');
  const [budget, setBudget] = useState<number | null>(null);
  const [goal, setGoal] = useState('');
  const [client, setClient] = useState(clientId ?? clients.find((c) => c.is_default)?.id ?? '');
  const [busy, setBusy] = useState<'make' | 'agent' | null>(null);
  const [error, setError] = useState('');
  const [tried, setTried] = useState(false);

  const chooseKind = (k: PlanKind) => {
    setKind(k);
    // Each kind starts from the period it usually covers; the person changes it.
    if (k === 'annual') { const y = next.slice(0, 4); setStartsOn(`${y}-01-01`); setEndsOn(`${y}-12-31`); }
    else if (k === 'seasonal') { setStartsOn(next); setEndsOn(monthEnd(next)); }
    else if (k === 'launch') { setStartsOn(next); setEndsOn(monthEnd(addMonths(next, 5))); }
  };
  const annuals = useMemo(() => plans.filter((p) => p.kind === 'annual' && !p.archived_at && (!client || p.mkt_client_id === client)), [plans, client]);
  // With more than one client, only the chosen client's projects are offered (the server refuses a mix anyway).
  // Until the answer for this client arrives (or when it fails) nothing is narrowed or dropped: "not known yet" is not
  // "none", so the project the dialog opened with stays chosen.
  const [owned, setOwned] = useState<{ client: string; ids: string[] | null } | null>(null);
  const [lookup, setLookup] = useState(0);
  const allIds = useMemo(() => s.data.projects.map((p) => p.id), [s.data.projects]);
  useEffect(() => {
    if (!manyClients || !client) return undefined;
    let live = true;
    plansApi.clientProjects(client, allIds)
      .then((ids) => { if (live) setOwned({ client, ids }); })
      .catch((e: unknown) => { console.error('[marketing] client projects', e); if (live) setOwned({ client, ids: null }); });
    return () => { live = false; };
  }, [manyClients, client, allIds, lookup]);
  const answer = manyClients && client && owned?.client === client ? owned : null;
  const ownIds = answer?.ids ?? null;
  const lookupFailed = Boolean(answer && answer.ids === null);
  useEffect(() => {
    if (!ownIds) return;
    if (project && !ownIds.includes(project)) setProject('');
    if (projects.some((id) => !ownIds.includes(id))) setProjects((was) => was.filter((id) => ownIds.includes(id)));
  }, [ownIds, project, projects]);
  const projectOptions = s.data.projects.filter((p) => !ownIds || ownIds.includes(p.id)).map((p) => ({ value: p.id, label: p.project_name }));

  const input = (): PlanInput => ({
    kind,
    name: kind === 'monthly' ? null : name.trim() || null,
    ...(kind === 'monthly' ? { month: `${month}-01` } : { starts_on: startsOn, ends_on: endsOn }),
    project_id: kind === 'launch' ? project || null : null,
    project_ids: kind === 'seasonal' || kind === 'annual' ? projects : [],
    parent_id: kind !== 'annual' && parent ? parent : null,
    ...(can.budget ? { budget } : {}),
    goal: goal.trim() ? { text: goal.trim() } : {},
    client_id: client || null,
  });
  const missing = kind !== 'monthly' && !name.trim() ? text('اكتب اسم الخطة.', 'Enter the plan’s name.')
    : kind === 'launch' && !project ? text('اختر المشروع الذي تطلقه الخطة.', 'Choose the project the plan launches.')
      : kind !== 'monthly' && endsOn < startsOn ? text('تاريخ النهاية قبل البداية.', 'The end date is before the start.') : '';

  // A missing name shows under its own field (F rules); the other gaps keep the line under the form.
  const nameMissing = kind !== 'monthly' && !name.trim();
  async function go(how: 'make' | 'agent') {
    setTried(true);
    if (missing) { if (!nameMissing) setError(missing); return; }
    setBusy(how); setError('');
    try {
      const made = how === 'agent' ? await plansApi.suggest(input()) : await plansApi.save(input());
      onMade(made.id);
    } catch (e) {
      setError(plansRefusal(e, ar, how === 'agent' ? ['تعذّر على الوكيل تجهيز المسودة. لم يُحفظ شيء.', 'The agent could not draft the plan. Nothing was saved.']
        : ['تعذّر حفظ الخطة. ما كتبته ما زال هنا.', 'The plan could not be saved. What you entered is still here.']));
    } finally { setBusy(null); }
  }

  return (
    <Overlay open onClose={() => { if (!busy) onClose(); }} title={text('خطة جديدة', 'New plan')}
      primary={{ label: text('إنشاء الخطة', 'Create plan'), onClick: () => go('make'), busy: busy === 'make', disabledReason: busy === 'agent' ? text('الوكيل يجهّز المسودة…', 'The agent is drafting…') : undefined }}
      secondary={can.suggest ? { label: text('اطلب مسودة من الوكيل', 'Ask the agent for a draft'), onClick: () => go('agent'), busy: busy === 'agent',
        disabledReason: busy === 'make' ? text('جارٍ الحفظ…', 'Saving…') : undefined } : undefined}>
      <div className="mp-form">
        <ChoiceButtons label={text('نوع الخطة', 'Kind of plan')} value={kind} onChange={(v) => chooseKind(v as PlanKind)}
          options={KINDS.map((k) => ({ value: k, label: text(...KIND[k]) }))} />
        <p className="mp-form__hint">{text(...KIND_HELP[kind])}</p>
        {manyClients && !clientId && (
          <SelectField label={text('العميل', 'Client')} value={client} onChange={setClient}
            options={clients.filter((c) => c.status === 'active').map((c) => ({ value: c.id, label: clientName(c, ar) }))} />
        )}
        {kind === 'monthly' ? (
          <MonthPicker label={text('الشهر *', 'Month *')} value={month} onChange={setMonth} />
        ) : (
          <>
            <TextField label={text('اسم الخطة *', 'Plan name *')} value={name} onChange={(v) => { setName(v); setError(''); }} autoFocus
              error={tried && nameMissing ? text('اكتب اسم الخطة.', 'Enter the plan’s name.') : undefined}
              placeholder={kind === 'seasonal' ? text('مثال: رمضان والعيد', 'For example: Ramadan and Eid') : kind === 'launch' ? text('مثال: إطلاق المرحلة الثانية', 'For example: Phase two launch') : text('مثال: خطة 2027', 'For example: 2027 plan')} />
            <FormRow keepTogether>
              <DatePicker label={text('من *', 'From *')} value={startsOn} onChange={setStartsOn} allowPast />
              <DatePicker label={text('إلى *', 'To *')} value={endsOn} onChange={setEndsOn} allowPast min={startsOn} />
            </FormRow>
          </>
        )}
        {kind === 'launch' && <SelectField label={text('المشروع *', 'Project *')} value={project} onChange={setProject} options={projectOptions} />}
        {(kind === 'seasonal' || kind === 'annual') && projectOptions.length > 0 && (
          <MultiSelectField label={text('المشاريع المشمولة', 'Projects included')} value={projects} onChange={setProjects} options={projectOptions} />
        )}
        {lookupFailed && (kind === 'launch' || kind === 'seasonal' || kind === 'annual') && (
          <p className="mp-note" role="status">{text('تعذّر حصر المشاريع في مشاريع هذا العميل، فالقائمة تعرض كل المشاريع. لا يُحفظ مشروع لعميل آخر.',
            'The list could not be narrowed to this client’s projects, so it shows them all. A project of another client will not save.')}{' '}
            <Button tone="quiet" onClick={() => { setOwned(null); setLookup((n) => n + 1); }}>{text('إعادة المحاولة', 'Try again')}</Button></p>
        )}
        <FormRow>
          {kind !== 'annual' && annuals.length > 0 && (
            <SelectField label={text('تأخذ ميزانيتها من', 'Takes its budget from')} value={parent} onChange={setParent}
              options={[{ value: '', label: text('لا خطة سنوية', 'No annual plan') }, ...annuals.map((p) => ({ value: p.id, label: planName(p, ar) }))]} />
          )}
          {can.budget && <MoneyField label={text('الميزانية', 'Budget')} value={budget} onChange={setBudget} optional />}
        </FormRow>
        <TextField label={text('الهدف', 'Goal')} value={goal} onChange={setGoal} textarea rows={2} optional
          placeholder={text('مثال: 40 حجزًا من المرحلة الثانية قبل نهاية مارس', 'For example: 40 reservations from phase two before the end of March')} />
        {!can.budget && <p className="mp-form__hint">{text('الميزانية يضعها من يملك صلاحية «ميزانيات خطط التسويق».', 'The budget is set by someone with the Marketing plan budgets permission.')}</p>}
        {error && <p className="mp-form__error" role="alert">{error}</p>}
      </div>
    </Overlay>
  );
}

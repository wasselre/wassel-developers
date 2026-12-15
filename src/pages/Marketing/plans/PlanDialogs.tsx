/**
 * The short tasks of a plan's page, each one pop-up (P3.5, P3.7): its details, a stage, a project's share, a line of
 * work, the month's pace and themes, sending it for approval, moving it, and comparing a version with today.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { FormRow, MoneyField, TextField } from '@/components/ui/standard/Field';
import { Overlay } from '@/components/ui/standard/Overlay';
import { LoadingShapes } from '@/components/ui/standard/States';
import { MultiSelectField, SelectField } from '@/components/ui/standard/SelectField';
import {
  ITEM_KIND, ITEM_STATUS, amount, daysBetween, planName, platformWord, plansApi, plansRefusal, rangeText, refusalCode,
  type ItemKind, type ItemStatus, type PlanFile, type PlanItem, type PlanShare, type PlanStage, type PlanSummary, type PlanTheme, type PlanVersion,
} from '@/lib/marketingPlans';
import { useStudio } from '../StudioWorkspace';

type Pair = [string, string];

/** Runs a save and keeps the pop-up open with the reason when it is refused (W4). */
function useSave(onDone: () => void | Promise<void>, fallback: Pair) {
  const { ar } = useStudio();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [code, setCode] = useState<string | null>(null);
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true); setError(''); setCode(null);
    try { await work(); await onDone(); } catch (e) { setCode(refusalCode(e)); setError(plansRefusal(e, ar, fallback)); } finally { setBusy(false); }
  };
  return { busy, error, code, run, setError };
}
const Err = ({ text }: { text: string }) => (text ? <p className="mp-form__error" role="alert">{text}</p> : null);
const FAIL: Pair = ['لم يُحفظ. ما كتبته ما زال هنا؛ حاول مرة أخرى.', 'Not saved. What you entered is still here; try again.'];

/** The plan's own fields: name, dates, projects, the annual plan it takes from, budget and goal. */
export function DetailsDialog({ plan, annuals, onClose, onSaved }: { plan: PlanFile; annuals: PlanSummary[]; onClose: () => void; onSaved: () => Promise<void> }) {
  const s = useStudio();
  const { ar, text } = s;
  const [name, setName] = useState(plan.name ?? '');
  const [startsOn, setStartsOn] = useState(plan.starts_on);
  const [endsOn, setEndsOn] = useState(plan.ends_on);
  const [project, setProject] = useState(plan.project_id ?? '');
  const [projects, setProjects] = useState<string[]>(plan.project_ids ?? []);
  const [parent, setParent] = useState(plan.parent_id ?? '');
  const [budget, setBudget] = useState<number | null>(plan.budget == null ? null : Number(plan.budget));
  const [goal, setGoal] = useState(plan.goal?.text ?? '');
  const [idea, setIdea] = useState(plan.idea ?? '');
  const [reason, setReason] = useState('');
  const save = useSave(async () => { await onSaved(); onClose(); }, FAIL);
  const options = s.data.projects.map((p) => ({ value: p.id, label: p.project_name }));
  const approved = plan.status === 'approved' || plan.status === 'pending';
  return (
    <Overlay open onClose={() => { if (!save.busy) onClose(); }} title={text('تعديل الخطة', 'Edit plan')}
      primary={{ label: text('حفظ التعديلات', 'Save changes'), busy: save.busy, onClick: () => save.run(() => plansApi.save({
        id: plan.id, ...(plan.kind !== 'monthly' ? { name: name.trim(), starts_on: startsOn, ends_on: endsOn } : {}),
        ...(plan.kind === 'launch' ? { project_id: project || null } : {}),
        ...(plan.kind === 'seasonal' || plan.kind === 'annual' ? { project_ids: projects } : {}),
        ...(plan.kind !== 'annual' ? { parent_id: parent || null } : {}),
        ...(plan.can.budget ? { budget } : {}),
        goal: { ...plan.goal, text: goal.trim() || undefined },
        ...(plan.kind === 'seasonal' || plan.kind === 'launch' ? { idea: idea.trim() || null } : {}),
        reason: reason.trim() || null,
      })) }}
      secondary={{ label: text('إلغاء', 'Cancel'), onClick: onClose }}>
      <div className="mp-form">
        {approved && <p className="mp-form__notice">{text('الخطة مرسلة أو معتمدة: أي تعديل يبدأ نسخة جديدة مسودةً، وتبقى النسخة المعتمدة في السجل.',
          'The plan is sent or approved: any change opens its next version as a draft, and the approved version stays on record.')}</p>}
        {plan.kind !== 'monthly' && <TextField label={text('اسم الخطة *', 'Plan name *')} value={name} onChange={setName} />}
        {plan.kind !== 'monthly' && <FormRow keepTogether>
          <DatePicker label={text('من *', 'From *')} value={startsOn} onChange={setStartsOn} allowPast />
          <DatePicker label={text('إلى *', 'To *')} value={endsOn} onChange={setEndsOn} allowPast min={startsOn} />
        </FormRow>}
        {plan.kind === 'launch' && <SelectField label={text('المشروع *', 'Project *')} value={project} onChange={setProject} options={options} />}
        {(plan.kind === 'seasonal' || plan.kind === 'annual') && options.length > 0 && <MultiSelectField label={text('المشاريع المشمولة', 'Projects included')} value={projects} onChange={setProjects} options={options} />}
        <FormRow>
          {plan.kind !== 'annual' && annuals.length > 0 && <SelectField label={text('تأخذ ميزانيتها من', 'Takes its budget from')} value={parent} onChange={setParent}
            options={[{ value: '', label: text('لا خطة سنوية', 'No annual plan') }, ...annuals.map((p) => ({ value: p.id, label: planName(p, ar) }))]} />}
          {plan.can.budget && <MoneyField label={text('الميزانية', 'Budget')} value={budget} onChange={setBudget} optional />}
        </FormRow>
        {(plan.kind === 'seasonal' || plan.kind === 'launch') && <TextField label={plan.kind === 'seasonal' ? text('فكرة الموسم', 'The season’s idea') : text('فكرة الإطلاق', 'The launch idea')} value={idea} onChange={setIdea} textarea rows={2} optional />}
        <TextField label={text('الهدف', 'Goal')} value={goal} onChange={setGoal} textarea rows={2} optional />
        <TextField label={text('سبب التعديل', 'Why it changed')} value={reason} onChange={setReason} optional hint={text('يظهر في سجل النسخ.', 'It shows in the versions list.')} />
        <Err text={save.error} />
      </div>
    </Overlay>
  );
}

export function StageDialog({ plan, stage, onClose, onSaved }: { plan: PlanFile; stage: PlanStage | null; onClose: () => void; onSaved: () => Promise<void> }) {
  const { text } = useStudio();
  const [name, setName] = useState(stage?.name ?? '');
  const [startsOn, setStartsOn] = useState(stage?.starts_on ?? plan.starts_on);
  const [endsOn, setEndsOn] = useState(stage?.ends_on ?? plan.ends_on);
  const [purpose, setPurpose] = useState(stage?.purpose ?? '');
  const [budget, setBudget] = useState<number | null>(stage?.budget == null ? null : Number(stage.budget));
  const save = useSave(async () => { await onSaved(); onClose(); }, FAIL);
  const title = plan.kind === 'annual' ? (stage ? text('تعديل الربع', 'Edit quarter') : text('إضافة ربع', 'Add a quarter')) : stage ? text('تعديل المرحلة', 'Edit stage') : text('إضافة مرحلة', 'Add a stage');
  return (
    <Overlay open onClose={() => { if (!save.busy) onClose(); }} title={title}
      primary={{ label: plan.kind === 'annual' ? (stage ? text('حفظ الربع', 'Save quarter') : text('إضافة الربع', 'Add quarter')) : stage ? text('حفظ المرحلة', 'Save stage') : text('إضافة المرحلة', 'Add stage'), busy: save.busy,
        onClick: () => { if (!name.trim()) { save.setError(text('اكتب اسم المرحلة.', 'Enter the stage’s name.')); return; }
          return save.run(() => plansApi.saveStage({ id: stage?.id, plan_id: plan.id, ord: stage?.ord ?? plan.stages.length + 1, name: name.trim(), starts_on: startsOn, ends_on: endsOn,
            purpose: purpose.trim() || null, ...(plan.can.budget ? { budget } : {}) })); } }}
      secondary={{ label: text('إلغاء', 'Cancel'), onClick: onClose }}>
      <div className="mp-form">
        <TextField label={text('الاسم *', 'Name *')} value={name} onChange={setName} autoFocus />
        <FormRow keepTogether>
          <DatePicker label={text('من *', 'From *')} value={startsOn} onChange={setStartsOn} allowPast />
          <DatePicker label={text('إلى *', 'To *')} value={endsOn} onChange={setEndsOn} allowPast min={startsOn} />
        </FormRow>
        <TextField label={text('الغرض', 'Purpose')} value={purpose} onChange={setPurpose} optional />
        {plan.can.budget && <MoneyField label={text('ميزانية المرحلة', 'Stage budget')} value={budget} onChange={setBudget} optional />}
        <Err text={save.error} />
      </div>
    </Overlay>
  );
}

export function ShareDialog({ plan, share, onClose, onSaved }: { plan: PlanFile; share: PlanShare | null; onClose: () => void; onSaved: () => Promise<void> }) {
  const s = useStudio();
  const { text } = s;
  const [project, setProject] = useState(share ? share.project_id ?? 'company' : '');
  const [role, setRole] = useState(share?.role ?? '');
  const [budget, setBudget] = useState<number | null>(share?.budget == null ? null : Number(share.budget));
  const save = useSave(async () => { await onSaved(); onClose(); }, FAIL);
  const taken = new Set(plan.shares.map((x) => x.project_id ?? 'company'));
  const options = [
    { value: 'company', label: text('الشركة', 'The company itself'), disabled: !share && taken.has('company') },
    ...s.data.projects.map((p) => ({ value: p.id, label: p.project_name, disabled: !share && taken.has(p.id) })),
  ];
  return (
    <Overlay open onClose={() => { if (!save.busy) onClose(); }} title={share ? text('تعديل الحصة', 'Edit share') : text('إضافة حصة مشروع', 'Add a project’s share')}
      primary={{ label: text('حفظ الحصة', 'Save share'), busy: save.busy, onClick: () => {
        if (!project) { save.setError(text('اختر المشروع أو الشركة.', 'Choose the project or the company.')); return; }
        return save.run(() => plansApi.saveShare({ plan_id: plan.id, project_id: project === 'company' ? null : project, role: role.trim() || null, ...(plan.can.budget ? { budget } : {}) }));
      } }}
      secondary={{ label: text('إلغاء', 'Cancel'), onClick: onClose }}>
      <div className="mp-form">
        {share ? <p className="mp-form__fixed">{share.project_name ?? text('الشركة', 'The company itself')}</p>
          : <SelectField label={text('المشروع *', 'Project *')} value={project} onChange={setProject} options={options} />}
        <TextField label={text('دوره في الخطة', 'Its part in the plan')} value={role} onChange={setRole} optional
          placeholder={text('مثال: عرض الموسم على الوحدات الجاهزة', 'For example: the season’s offer on ready units')} />
        {plan.can.budget && <MoneyField label={text('المبلغ المخصص', 'Its budget')} value={budget} onChange={setBudget} optional />}
        <Err text={save.error} />
      </div>
    </Overlay>
  );
}

const ITEM_KINDS: ItemKind[] = ['post', 'event', 'shoot', 'series', 'other', 'campaign'];
const ITEM_STATUSES: ItemStatus[] = ['idea', 'planned', 'doing', 'done', 'cancelled'];

/** A line of work: what, when, which stage, its cost, and the post or campaign it is (which then gives dates and budget). */
export function ItemDialog({ plan, item, onClose, onSaved, day }: { plan: PlanFile; item: PlanItem | null; onClose: () => void; onSaved: () => Promise<void>; day?: string }) {
  const s = useStudio();
  const { text } = s;
  const [kind, setKind] = useState<ItemKind>(item?.kind ?? 'post');
  const [title, setTitle] = useState(item?.title ?? '');
  const [startsOn, setStartsOn] = useState(item?.starts_on ?? day ?? '');
  const [endsOn, setEndsOn] = useState(item?.ends_on ?? day ?? '');
  const [stage, setStage] = useState(item?.stage_id ?? '');
  const [status, setStatus] = useState<ItemStatus>(item?.status ?? 'planned');
  const [budget, setBudget] = useState<number | null>(item?.budget == null || item.campaign_id ? null : Number(item.budget));
  const [link, setLink] = useState(item?.campaign_id ? `g:${item.campaign_id}` : item?.content_id ? `c:${item.content_id}` : '');
  const [note, setNote] = useState(item?.note ?? '');
  const [askMove, setAskMove] = useState(false);
  const save = useSave(async () => { await onSaved(); onClose(); }, FAIL);
  useEffect(() => { if (save.code === 'plan_already') setAskMove(true); }, [save.code]);
  const clientOf = (row: unknown) => (row as { mkt_client_id?: string | null }).mkt_client_id;
  const links = useMemo(() => [
    { value: '', label: text('لا، عمل جديد', 'No, new work') },
    ...s.data.campaigns.filter((c) => !clientOf(c) || clientOf(c) === plan.mkt_client_id)
      .map((c) => ({ value: `g:${c.id}`, label: c.name, group: text('الحملات', 'Campaigns') })),
    ...s.data.content.filter((c) => !clientOf(c) || clientOf(c) === plan.mkt_client_id)
      .map((c) => ({ value: `c:${c.id}`, label: c.title, group: text('المنشورات', 'Posts') })),
  ], [s.data.campaigns, s.data.content, plan.mkt_client_id, text]);
  const campaignLinked = link.startsWith('g:');
  const submit = (move: boolean) => {
    if (!title.trim() && !link) { save.setError(text('اكتب ما هو العمل أو اربطه بمنشور أو حملة.', 'Say what the work is or link it to a post or a campaign.')); return; }
    const chosen = links.find((l) => l.value === link);
    return save.run(() => plansApi.saveItem({
      id: item?.id, plan_id: plan.id, kind: campaignLinked ? 'campaign' : link.startsWith('c:') ? 'post' : kind,
      title: title.trim() || chosen?.label || '', starts_on: startsOn || null, ends_on: endsOn || startsOn || null,
      stage_id: stage || null, status, note: note.trim() || null,
      content_id: link.startsWith('c:') ? link.slice(2) : null, campaign_id: campaignLinked ? link.slice(2) : null,
      ...(plan.can.budget && !campaignLinked ? { budget } : {}), move,
    }));
  };
  return (
    <Overlay open onClose={() => { if (!save.busy) onClose(); }} title={item ? text('تعديل العمل', 'Edit work') : text('إضافة عمل', 'Add work')}
      primary={askMove
        ? { label: text('انقله إلى هذه الخطة', 'Move it into this plan'), busy: save.busy, onClick: () => submit(true) }
        : { label: item ? text('حفظ العمل', 'Save work') : text('إضافة العمل', 'Add work'), busy: save.busy, onClick: () => submit(false) }}
      secondary={{ label: text('إلغاء', 'Cancel'), onClick: onClose }}>
      <div className="mp-form">
        <SelectField label={text('هل هو منشور أو حملة موجودة؟', 'Is it an existing post or campaign?')} value={link} onChange={(v) => { setLink(v); setAskMove(false); }} options={links} />
        {!link && <ChoiceButtons label={text('نوع العمل', 'Kind of work')} value={kind} onChange={(v) => setKind(v as ItemKind)}
          options={ITEM_KINDS.filter((k) => k !== 'campaign').map((k) => ({ value: k, label: text(...ITEM_KIND[k]) }))} />}
        <TextField label={link ? text('الاسم في الخطة', 'Name in the plan') : text('اسم العمل *', 'Work *')} value={title} onChange={setTitle} optional={Boolean(link)}
          placeholder={link ? undefined : text('مثال: جولة مصورة في الوحدة النموذجية', 'For example: a filmed tour of the show unit')} />
        {!link && <FormRow keepTogether>
          <DatePicker label={text('من', 'From')} value={startsOn} onChange={setStartsOn} allowPast optional clearable />
          <DatePicker label={text('إلى', 'To')} value={endsOn} onChange={setEndsOn} allowPast optional clearable min={startsOn || undefined} />
        </FormRow>}
        {link && <p className="mp-form__hint">{campaignLinked ? text('تأتي تواريخه وميزانيته من الحملة نفسها، فتُحسب مرة واحدة.', 'Its dates and budget come from the campaign itself, so they count once.')
          : text('يأتي موعده من المنشور نفسه.', 'Its date comes from the post itself.')}</p>}
        <FormRow>
          {plan.stages.length > 0 && <SelectField label={plan.kind === 'annual' ? text('الربع', 'Quarter') : text('المرحلة', 'Stage')} value={stage} onChange={setStage}
            options={[{ value: '', label: text('بلا مرحلة', 'No stage') }, ...plan.stages.map((x) => ({ value: x.id, label: x.name }))]} />}
          <SelectField label={text('الحالة', 'Status')} value={status} onChange={(v) => setStatus(v as ItemStatus)} options={ITEM_STATUSES.map((k) => ({ value: k, label: text(ITEM_STATUS[k][0], ITEM_STATUS[k][1]) }))} />
          {plan.can.budget && !campaignLinked && <MoneyField label={text('التكلفة', 'Cost')} value={budget} onChange={setBudget} optional />}
        </FormRow>
        <TextField label={text('ملاحظة', 'Note')} value={note} onChange={setNote} optional />
        {askMove && <p className="mp-form__notice">{text('هذا العمل في خطة أخرى. نقله إلى هنا يُخرجه منها، فتبقى ميزانيته محسوبة مرة واحدة.',
          'This work is in another plan. Moving it here takes it out of that one, so its budget still counts once.')}</p>}
        {!askMove && <Err text={save.error} />}
      </div>
    </Overlay>
  );
}

/** The month's pace (posts a week per platform) and its steady themes. */
export function PaceDialog({ plan, onClose, onSaved }: { plan: PlanFile; onClose: () => void; onSaved: () => Promise<void> }) {
  const { ar, text } = useStudio();
  const platforms = ['instagram', 'tiktok', 'snapchat', 'x', 'facebook', 'linkedin', 'youtube'];
  const [pace, setPace] = useState<Record<string, string>>(() => Object.fromEntries(platforms.map((p) => [p, plan.cadence?.[p] != null ? String(plan.cadence[p]) : ''])));
  const [themes, setThemes] = useState<PlanTheme[]>(() => (plan.themes?.length ? plan.themes : [{ theme: '' }]).map((t) => ({ ...t })));
  const save = useSave(async () => { await onSaved(); onClose(); }, FAIL);
  const setTheme = (i: number, change: Partial<PlanTheme>) => setThemes((all) => all.map((t, j) => (j === i ? { ...t, ...change } : t)));
  return (
    <Overlay open onClose={() => { if (!save.busy) onClose(); }} title={text('الوتيرة والمحاور', 'Pace and themes')} size="wide"
      primary={{ label: text('حفظ', 'Save'), busy: save.busy, onClick: () => save.run(() => plansApi.save({
        id: plan.id,
        cadence: Object.fromEntries(Object.entries(pace).filter(([, v]) => v.trim() !== '' && Number(v) > 0).map(([k, v]) => [k, Math.round(Number(v))])),
        themes: themes.filter((t) => t.theme.trim()).map((t) => ({ theme: t.theme.trim(), how_often: t.how_often?.trim() || undefined, about: t.about?.trim() || undefined })),
      })) }}
      secondary={{ label: text('إلغاء', 'Cancel'), onClick: onClose }}>
      <div className="mp-form">
        <h3 className="mp-form__group">{text('منشورات في الأسبوع', 'Posts a week')}</h3>
        <div className="mp-form__grid">
          {platforms.map((p) => <TextField key={p} label={platformWord(p, ar)} value={pace[p] ?? ''} onChange={(v) => setPace((all) => ({ ...all, [p]: v.replace(/[^0-9]/g, '') }))} inputMode="numeric" optional />)}
        </div>
        <h3 className="mp-form__group">{text('المحاور الثابتة', 'Steady themes')}</h3>
        {themes.map((t, i) => (
          <FormRow key={i}>
            <TextField label={text(`المحور ${i + 1}`, `Theme ${i + 1}`)} value={t.theme} onChange={(v) => setTheme(i, { theme: v })} />
            <TextField label={text('كم مرة', 'How often')} value={t.how_often ?? ''} onChange={(v) => setTheme(i, { how_often: v })} optional />
            <TextField label={text('موضوعه', 'About')} value={t.about ?? ''} onChange={(v) => setTheme(i, { about: v })} optional />
          </FormRow>
        ))}
        {themes.length < 8 && <button type="button" className="standard-button standard-button--quiet" onClick={() => setThemes((all) => [...all, { theme: '' }])}>{text('إضافة محور', 'Add a theme')}</button>}
        <Err text={save.error} />
      </div>
    </Overlay>
  );
}

export function SendDialog({ plan, onClose, onSent }: { plan: PlanFile; onClose: () => void; onSent: () => Promise<void> }) {
  const { ar, text } = useStudio();
  const [note, setNote] = useState('');
  const save = useSave(async () => { await onSent(); onClose(); }, ['لم تُرسل الخطة. حاول مرة أخرى.', 'The plan was not sent. Try again.']);
  return (
    <Overlay open onClose={() => { if (!save.busy) onClose(); }} title={text('إرسال الخطة للاعتماد', 'Send the plan for approval')}
      primary={{ label: text('أرسل للاعتماد', 'Send for approval'), busy: save.busy, onClick: () => save.run(() => plansApi.send(plan.id, note.trim() || null)) }}
      secondary={{ label: text('إلغاء', 'Cancel'), onClick: onClose }}>
      <div className="mp-form">
        <p className="mp-form__fixed">{planName(plan, ar)} · {text(`النسخة ${plan.version}`, `Version ${plan.version}`)} · {rangeText(plan.starts_on, plan.ends_on, ar)}{plan.budget != null && <> · <bdi>{amount(plan.budget, ar)}</bdi></>}</p>
        <p className="mp-form__hint">{text('تظهر الخطة في قائمة الاعتمادات في الرئيسية لمن يعتمدها، وتتبع مسار اعتماد العميل إن كان له مسار. وتغيير تواريخها أو ميزانيتها أو مراحلها بعد الإرسال يسحب الطلب.',
          'The plan shows in the approvals list on Home for whoever approves it, along the client’s approval path when it has one. Changing its dates, budget or stages after sending withdraws the request.')}</p>
        <TextField label={text('ملاحظة للمعتمِد', 'A note for the approver')} value={note} onChange={setNote} textarea rows={3} optional />
        <Err text={save.error} />
      </div>
    </Overlay>
  );
}

export function MoveDialog({ plan, onClose, onSaved }: { plan: PlanFile; onClose: () => void; onSaved: () => Promise<void> }) {
  const { text } = useStudio();
  const [startsOn, setStartsOn] = useState(plan.starts_on);
  const [reason, setReason] = useState('');
  const save = useSave(async () => { await onSaved(); onClose(); }, FAIL);
  const shift = daysBetween(plan.starts_on, startsOn);
  const endsOn = new Date(Date.parse(`${plan.ends_on}T00:00:00Z`) + shift * 86_400_000).toISOString().slice(0, 10);
  return (
    <Overlay open onClose={() => { if (!save.busy) onClose(); }} title={text('نقل الخطة', 'Move the plan')}
      primary={{ label: text('انقل الخطة', 'Move plan'), busy: save.busy, onClick: () => save.run(() => plansApi.move(plan.id, startsOn, reason.trim() || null)),
        disabledReason: shift === 0 ? text('اختر تاريخ بداية جديدًا.', 'Choose a new start date.') : undefined }}
      secondary={{ label: text('إلغاء', 'Cancel'), onClick: onClose }}>
      <div className="mp-form">
        <DatePicker label={text('تبدأ في *', 'Starts on *')} value={startsOn} onChange={setStartsOn} allowPast />
        <p className="mp-form__hint">{text(`تصبح ${rangeText(startsOn, endsOn, true)}، وتنتقل مراحلها وأعمالها معها. المنشورات والحملات المرتبطة تبقى على مواعيدها.`,
          `It becomes ${rangeText(startsOn, endsOn, false)}, and its stages and lines move with it. Linked posts and campaigns keep their own dates.`)}</p>
        <TextField label={text('السبب', 'Why')} value={reason} onChange={setReason} optional />
        <Err text={save.error} />
      </div>
    </Overlay>
  );
}

/** A version beside the plan as it is now: what changed in dates, money, stages, shares and lines. */
export function CompareDialog({ plan, changeId, onClose }: { plan: PlanFile; changeId: string; onClose: () => void }) {
  const { ar, text, projectName } = useStudio();
  const [old, setOld] = useState<PlanVersion | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    plansApi.version(changeId).then((v) => { if (live) setOld(v); })
      .catch((e) => { if (live) setError(plansRefusal(e, ar, ['تعذّر تحميل النسخة.', 'The version could not be loaded.'])); });
    return () => { live = false; };
  }, [changeId, ar]);
  const rows: [string, ReactNode, ReactNode][] = !old ? [] : [
    [text('الفترة', 'Period'), rangeText(old.snapshot.starts_on, old.snapshot.ends_on, ar), rangeText(plan.starts_on, plan.ends_on, ar)],
    [text('الميزانية', 'Budget'), <bdi key="a">{amount(old.snapshot.budget, ar) || '—'}</bdi>, <bdi key="b">{amount(plan.budget, ar) || '—'}</bdi>],
    [text('الملتزم به', 'Committed'), <bdi key="a">{amount(old.snapshot.committed, ar)}</bdi>, <bdi key="b">{amount(plan.committed, ar)}</bdi>],
    [text('المراحل', 'Stages'), (old.snapshot.stages ?? []).map((x) => x.name).join('، ') || '—', plan.stages.map((x) => x.name).join('، ') || '—'],
    [text('حصص المشاريع', 'Project shares'), shareLine(old.snapshot.shares ?? [], ar, projectName), shareLine(plan.shares, ar, projectName)],
    [text('الأعمال', 'Lines of work'), String((old.snapshot.items ?? []).length), String(plan.items.length)],
    [text('الهدف', 'Goal'), old.snapshot.goal?.text ?? '—', plan.goal?.text ?? '—'],
  ];
  return (
    <Overlay open onClose={onClose} title={old ? text(`النسخة ${old.version} مقارنةً بالحالية`, `Version ${old.version} and the plan now`) : text('مقارنة النسخ', 'Compare versions')} size="wide"
      secondary={{ label: text('إغلاق', 'Close'), onClick: onClose }}>
      {error ? <p className="mp-form__error" role="alert">{error}</p> : !old ? <LoadingShapes variant="list" rows={4} /> : (
        <table className="mp-table mp-compare">
          <thead><tr><th scope="col"><span className="standard-visually-hidden">{text('البند', 'Item')}</span></th><th scope="col">{text(`النسخة ${old.version}`, `Version ${old.version}`)}</th><th scope="col">{text('الآن', 'Now')}</th></tr></thead>
          <tbody>{rows.map(([label, a, b]) => {
            const same = typeof a === 'string' && typeof b === 'string' ? a === b : false;
            return <tr key={label} data-changed={!same || undefined}><th scope="row">{label}</th><td>{a}</td><td>{b}</td></tr>;
          })}</tbody>
        </table>
      )}
    </Overlay>
  );
}
function shareLine(shares: { project_id: string | null; budget: number | null }[], ar: boolean, projectName: (id: string | null) => string) {
  if (!shares.length) return '—';
  return shares.map((x) => `${x.project_id ? projectName(x.project_id) : ar ? 'الشركة' : 'The company itself'}${x.budget != null ? ` ${amount(x.budget, ar)}` : ''}`).join('، ');
}

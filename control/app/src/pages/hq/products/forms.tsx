// The pop-ups of the products area. Each opens in place, keeps what was typed until it is saved, and closes on success.
import { useEffect, useState, type ReactNode } from 'react';
import { Overlay } from '@/components/ui/standard/Overlay';
import { TextField, Tick, FormRow } from '@/components/ui/standard/Field';
import { MultiSelectField, SelectField } from '@/components/ui/standard/SelectField';
import { SearchPicker, type SearchOption } from '@/components/ui/standard/SearchPicker';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { FileAdder } from '@/components/ui/standard/FileAdder';
import { Button } from '@/components/ui/standard/Button';
import {
  addFile, pr, subjectArgs, DOC_TYPES, type Doc, type Found, type GoalDetail, type Health, type Label, type Line, type Need, type PlanType, type Product, type StoredFile, type TalkKind, type PlanLabel,
} from '../../../data/products';
import { FormError, useArea, useBusy, useKept, useWords } from './parts';
import { toShown, toStored } from './markdown';
import { EMPTY, Writer, type Written } from './Writer';
import { docWords, fullName, healthWords, needWords, planName, refusalText, stepWords, talkWords, type T } from './words';

export type Subject = { productId?: string | null; goalId?: string | null; label?: string };

/** A pop-up form: one main button, the refusal shown inside, and nothing lost when it is closed by mistake. */
export function FormWindow({ title, save, saveLabel, onClose, children, blocked, wide, danger }: {
  title: string; save: () => Promise<unknown>; saveLabel?: string; onClose: () => void; children: ReactNode; blocked?: string; wide?: boolean; danger?: boolean;
}) {
  const { t, language } = useWords();
  const [error, setError] = useState<string | null>(null);
  const { busy, run } = useBusy((failure) => setError(refusalText(failure, t, language)));
  return (
    <Overlay open onClose={onClose} title={title} size={wide ? 'wide' : 'default'} phonePresentation="full-screen" closeBlocked={busy !== null}
      primary={{ label: saveLabel ?? t('حفظ', 'Save'), busy: busy !== null, disabledReason: blocked, tone: danger ? 'danger' : 'main', onClick: async () => { setError(null); if (await run('save', save)) onClose(); } }}
      secondary={{ label: t('إلغاء', 'Cancel'), onClick: onClose }}>
      <div className="flex flex-col gap-4">
        <FormError text={error} />
        {children}
      </div>
    </Overlay>
  );
}

/** One search over products and goals: where something belongs, or what a goal waits on. */
export function PlacePicker({ label, value, onChange, goalsOnly, productsOnly, except, required }: {
  label: string; value: Subject; onChange: (next: Subject) => void; goalsOnly?: boolean; productsOnly?: boolean; except?: string; required?: boolean;
}) {
  const { source } = useArea();
  const { t, language } = useWords();
  const [found, setFound] = useState<SearchOption[]>([]);
  const chosen = value.goalId ? `goal:${value.goalId}` : value.productId ? `product:${value.productId}` : '';
  const search = async (q: string) => {
    const next = await pr<Found>(source, 'find', { q });
    setFound([
      ...(goalsOnly ? [] : next.products.map((p) => ({ value: `product:${p.id}`, label: fullName(p, language), description: p.parentId ? t('منتج فرعي', 'Subproduct') : t('منتج', 'Product') }))),
      ...(productsOnly ? [] : next.goals.map((g) => ({ value: `goal:${g.id}`, label: g.title, description: [t(...stepWords[g.step]), fullName(g.product, language)].filter(Boolean).join(' · ') }))),
    ].filter((option) => !except || !option.value.endsWith(except)));
  };
  const options = chosen && value.label && !found.some((o) => o.value === chosen) ? [{ value: chosen, label: value.label }, ...found] : found;
  return (
    <SearchPicker label={label} value={chosen} options={options} noRecent required={required} onSearch={search} valueLabel={value.label}
      placeholder={goalsOnly ? t('اختر هدفاً', 'Choose a goal') : productsOnly ? t('اختر منتجاً', 'Choose a product') : t('اختر منتجاً أو هدفاً', 'Choose a product or a goal')}
      onChange={(next, option) => { const [kind, id] = next.split(':'); onChange(kind === 'goal' ? { goalId: id, label: option.label } : { productId: id, label: option.label }); }} />
  );
}

/** Which plan the discussion is about: the plans of its goal, its subproduct and its product. */
export function PlanPicker({ place, value, onChange, onPlans }: { place: Subject; value: string; onChange: (id: string) => void; onPlans: (plans: PlanLabel[] | null) => void }) {
  const { source } = useArea();
  const { t, language } = useWords();
  const [plans, setPlans] = useState<PlanLabel[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [again, setAgain] = useState(0);
  useEffect(() => {
    let left = false;
    const show = (next: PlanLabel[] | null) => { setPlans(next); onPlans(next); };
    show(null); setFailed(false);
    if (place.goalId || place.productId) pr<PlanLabel[]>(source, 'plans', subjectArgs(place)).then((next) => { if (!left) show(next); }, () => { if (!left) setFailed(true); });
    return () => { left = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read once per place
  }, [source, place.goalId, place.productId, again]);
  if (!place.goalId && !place.productId) return null;
  if (failed) return <div className="flex flex-wrap items-center gap-2"><FormError text={t('لم تُحمّل الخطط.', 'The plans did not load.')} /><Button tone="secondary" onClick={() => setAgain(again + 1)}>{t('إعادة المحاولة', 'Try again')}</Button></div>;
  if (!plans) return <p role="status" className="m-0 text-base text-brand-earth">{t('جارٍ تحميل الخطط…', 'Loading the plans…')}</p>;
  if (plans.length === 0) return <p className="m-0 text-base text-brand-earth">{t('لا توجد خطة هنا بعد. يمكن ربط النقاش بها حين تُكتب.', 'No plan here yet. The discussion can be linked to one once it is written.')}</p>;
  return <SelectField label={`${t('الخطة', 'Plan')} *`} value={value} onChange={onChange}
    options={[...(plans.length > 6 && !value ? [{ value: '', label: t('اختر الخطة', 'Choose the plan') }] : []), ...plans.map((plan) => ({ value: plan.id, label: planName(plan, t, language) })), { value: NO_PLAN, label: t('لا يخص خطة', 'Not about a plan') }]} />;
}
export const NO_PLAN = 'none';
/** What stops a save until the plan is chosen, or known not to exist. */
export const planMissing = (plans: PlanLabel[] | null, value: string, t: T) => (plans === null ? t('انتظر تحميل الخطط', 'Wait for the plans to load')
  : plans.length > 0 && value !== NO_PLAN && !plans.some((plan) => plan.id === value) ? t('اختر الخطة', 'Choose the plan') : undefined);
export const planArg = (plans: PlanLabel[] | null, value: string) => (plans?.some((plan) => plan.id === value) ? { planId: value } : { planId: null, noPlan: !!plans?.length && value === NO_PLAN });

export function usePeopleOptions(none?: string) {
  const { people } = useArea();
  return [...(none ? [{ value: '', label: none }] : []), ...people.map((p) => ({ value: p.id, label: p.name }))];
}

const stored = (w: Written) => toStored(w.text, w.tokens).trim();
export const written = (text: string): Written => toShown(text);

// Goals --------------------------------------------------------------------------------------------------------------

export function GoalForm({ goal, place, from, onClose, onSaved }: {
  goal?: GoalDetail; place?: Subject; from?: { title?: string; want?: string; discussionId?: string; supportTicketId?: string }; onClose: () => void; onSaved: (goal: GoalDetail) => void;
}) {
  const { source } = useArea();
  const { t, language } = useWords();
  const people = usePeopleOptions(t('يُحدد لاحقاً', 'Decide later'));
  const [form, setForm, clear] = useKept(goal ? `goal:${goal.id}:${goal.version}` : `goal:new:${from?.discussionId ?? from?.supportTicketId ?? place?.productId ?? ''}`, {
    title: goal?.title ?? from?.title ?? '', want: written(goal?.want ?? from?.want ?? ''), place: goal ? { productId: goal.product?.id, label: fullName(goal.product, language) } as Subject : place ?? {},
    ownerId: goal?.owner?.id ?? '', helpers: goal?.helpers.map((p) => p.id) ?? [], targetOn: goal?.targetOn ?? '', versionOne: goal?.versionOne ?? true, doneWhen: '',
  });
  const set = (next: Partial<typeof form>) => setForm((now) => ({ ...now, ...next }));
  const want = stored(form.want);
  const live = goal?.step === 'live';
  const blocked = form.title.trim().length < 2 ? t('اكتب اسم الهدف', 'Write the goal’s name') : want.length < 10 ? t('اكتب ماذا نريد في جملة على الأقل', 'Write what we want, one sentence at least') : undefined;
  return (
    <FormWindow title={goal ? t('تعديل الهدف', 'Edit the goal') : t('هدف جديد', 'New goal')} saveLabel={goal ? undefined : t('إنشاء الهدف', 'Create the goal')} blocked={blocked} onClose={onClose} wide
      save={async () => {
        const args = {
          title: form.title, productId: form.place.productId ?? null, versionOne: form.versionOne,
          ...(live ? {} : { want, ownerId: form.ownerId || null, helpers: form.helpers.filter((id) => id !== form.ownerId), targetOn: form.targetOn || null }),
          ...(goal ? { id: goal.id, version: goal.version } : { doneWhen: form.doneWhen.split('\n').map((line) => line.trim()).filter(Boolean), discussionId: from?.discussionId, supportTicketId: from?.supportTicketId }),
        };
        const saved = await pr<GoalDetail>(source, 'goal.save', args);
        clear(); onSaved(saved);
      }}>
      <FormRow>
        <TextField label={t('اسم الهدف', 'Goal name')} value={form.title} maxLength={200} required autoFocus onChange={(title) => set({ title })} />
        <PlacePicker label={t('المنتج', 'Product')} productsOnly value={form.place} onChange={(next) => set({ place: next })} />
      </FormRow>
      {!live && <Writer label={t('ماذا نريد؟', 'What do we want?')} value={form.want} rows={4} required onChange={(next) => set({ want: next })} />}
      {!live && (
        <FormRow>
          <SelectField label={t('المسؤول', 'Responsible')} value={form.ownerId} options={people} onChange={(ownerId) => set({ ownerId })} />
          <MultiSelectField label={t('من يساعد', 'Helpers')} value={form.helpers} options={people.filter((p) => p.value && p.value !== form.ownerId)} onChange={(helpers) => set({ helpers })} />
          <DatePicker label={t('تاريخ الإنجاز', 'Target date')} value={form.targetOn} optional clearable onChange={(targetOn) => set({ targetOn })} />
        </FormRow>
      )}
      {!goal && <TextField label={t('متى يُعد منجزاً؟ (كل بند في سطر)', 'Done when (one line each)')} textarea rows={4} optional value={form.doneWhen} onChange={(doneWhen) => set({ doneWhen })}
        hint={t('ما سيُجرَّب قبل أن يصل الهدف للعملاء. يمكن كتابته لاحقاً في مرحلة التخطيط.', 'What will be tried before the goal reaches clients. You can write it later, during planning.')} />}
      <Tick label={t('ضمن الإصدار الأول', 'Part of Version 1')} checked={form.versionOne} onChange={(versionOne) => set({ versionOne })} />
    </FormWindow>
  );
}

export function StepForm({ goal, step, onClose, onSaved }: { goal: GoalDetail; step: 'wanted' | 'planning' | 'building'; onClose: () => void; onSaved: (goal: GoalDetail) => void }) {
  const { source } = useArea();
  const { t } = useWords();
  const [note, setNote] = useState('');
  return (
    <FormWindow title={`${t('إرجاع الهدف إلى', 'Move the goal back to')} «${t(...stepWords[step])}»`} saveLabel={t('إرجاع', 'Move back')} blocked={note.trim().length < 3 ? t('اكتب السبب', 'Write the reason') : undefined} onClose={onClose}
      save={async () => onSaved(await pr<GoalDetail>(source, 'goal.step', { id: goal.id, step, note }))}>
      <TextField label={t('السبب', 'Reason')} textarea rows={3} required autoFocus value={note} onChange={setNote} />
    </FormWindow>
  );
}

export function HealthForm({ goal, onClose, onSaved }: { goal: GoalDetail; onClose: () => void; onSaved: (goal: GoalDetail) => void }) {
  const { source } = useArea();
  const { t, language } = useWords();
  const choices: Health[] = goal.canLead ? ['on_track', 'at_risk', 'stuck', 'paused', 'dropped'] : ['on_track', 'at_risk', 'stuck'];
  const [health, setHealth] = useState<Health>(choices.includes(goal.health) ? goal.health : 'on_track');
  const [note, setNote] = useState('');
  const why = health === 'stuck' || health === 'paused' || health === 'dropped';
  const blocked = health === goal.health ? t('اختر حالة أخرى', 'Choose another state') : why && note.trim().length < 3 ? t('اكتب السبب', 'Write the reason') : undefined;
  return (
    <FormWindow title={t('حالة الهدف', 'The goal’s state')} blocked={blocked} onClose={onClose} save={async () => onSaved(await pr<GoalDetail>(source, 'goal.health', { id: goal.id, health, note }))}>
      <ChoiceButtons label={t('الحالة', 'State')} value={health} options={choices.map((value) => ({ value, label: t(...healthWords[value]) }))} onChange={(value) => setHealth(value as Health)} />
      {(health === 'paused' || health === 'dropped') && goal.holding.length > 0 && (
        <div className="rounded-xl bg-brand-cream p-3 text-base leading-7 text-brand-shade">
          <p className="m-0 font-bold">{t('هذا يعطّل:', 'This holds up:')}</p>
          <ul className="m-0 list-disc ps-5">{goal.holding.map((w) => <li key={w.id}><bdi>{w.title ?? fullName(w.product, language)}</bdi></li>)}</ul>
          <p className="m-0 text-brand-earth">{t('سيصل المسؤولين عنها تنبيه.', 'The people responsible for them will be told.')}</p>
        </div>
      )}
      <TextField label={why ? t('السبب', 'Reason') : t('ملاحظة', 'Note')} textarea rows={3} required={why} optional={!why} value={note} onChange={setNote} />
    </FormWindow>
  );
}

export function LineForm({ goal, line, onClose, onSaved }: { goal: GoalDetail; line?: Line; onClose: () => void; onSaved: (goal: GoalDetail) => void }) {
  const { source, people } = useArea();
  const { t } = useWords();
  const [title, setTitle] = useState(line?.title ?? '');
  const [need, setNeed] = useState<Need>(line?.need ?? 'business');
  const [checkerId, setChecker] = useState(line?.named ?? '');
  const builders = new Set([goal.owner?.id, ...goal.helpers.map((p) => p.id)]);
  const usual = need === 'business' ? t('مدير المنتج', 'The product manager') : need === 'technical' ? t('المسؤول التقني', 'The technical lead') : t('المالك', 'The owner');
  return (
    <FormWindow title={line ? t('تعديل البند', 'Edit the line') : t('بند جديد: متى يُعد منجزاً؟', 'New line: done when')} blocked={title.trim().length < 2 ? t('اكتب البند', 'Write the line') : undefined} onClose={onClose}
      save={async () => onSaved(await pr<GoalDetail>(source, 'line.save', { ...(line ? { id: line.id } : { goalId: goal.id }), title, need, checkerId: checkerId || null }))}>
      <TextField label={t('ماذا يجب أن يعمل؟', 'What must work?')} textarea rows={2} required autoFocus maxLength={300} value={title} onChange={setTitle}
        hint={t('شيء يستطيع شخص أن يجربه ويقول: يعمل أو لا يعمل.', 'Something a person can try and answer: it works, or it doesn’t.')} />
      <ChoiceButtons label={t('ما الذي يُفحص؟', 'What is checked?')} value={need} options={(['business', 'technical', 'owner'] as Need[]).map((value) => ({ value, label: t(...needWords[value]) }))} onChange={(value) => setNeed(value as Need)} />
      <SelectField label={t('من يفحصه؟', 'Who checks it?')} value={checkerId} onChange={setChecker}
        options={[{ value: '', label: `${usual} (${t('المعتاد', 'usual')})` }, ...people.filter((p) => p.checks).map((p) => ({ value: p.id, label: builders.has(p.id) ? `${p.name} (${t('يبني الهدف', 'builds the goal')})` : p.name, disabled: builders.has(p.id) }))]} />
      {line?.result && title.trim() !== line.title && <p className="m-0 text-base leading-7 text-brand-earth">{t('إذا تغيّر النص احتاج البند فحصاً جديداً.', 'New words need a new check.')}</p>}
    </FormWindow>
  );
}

export function ReadyForm({ goal, onClose, onSaved }: { goal: GoalDetail; onClose: () => void; onSaved: (goal: GoalDetail) => void }) {
  const { source } = useArea();
  const { t } = useWords();
  const [form, setForm, clear] = useKept(`ready:${goal.id}`, { testUrl: goal.testUrl, how: written(goal.testHow) });
  const open = goal.lines.filter((line) => line.result !== 'works');
  const undone = goal.taskList.filter((task) => !task.done).length;
  return (
    <FormWindow title={t('إرسال للفحص', 'Send for checking')} saveLabel={t('إرسال للفحص', 'Send for checking')} onClose={onClose}
      blocked={!/^https:\/\/\S+$/.test(form.testUrl.trim()) ? t('اكتب رابط التجربة كاملاً', 'Write the full test link') : stored(form.how).length < 3 ? t('اكتب كيف يُجرَّب', 'Write how to try it') : undefined}
      save={async () => { const saved = await pr<GoalDetail>(source, 'goal.ready', { id: goal.id, testUrl: form.testUrl.trim(), how: stored(form.how) }); clear(); onSaved(saved); }}>
      <TextField label={t('رابط التجربة في بيئة الاختبار', 'Link on TEST')} type="url" dir="ltr" required value={form.testUrl} onChange={(testUrl) => setForm((now) => ({ ...now, testUrl }))} />
      <Writer label={t('كيف يُجرَّب؟', 'How to try it')} required value={form.how} onChange={(how) => setForm((now) => ({ ...now, how }))} />
      <div className="text-base leading-7">
        <p className="m-0 font-bold">{t('يصل التنبيه إلى:', 'These people will be asked:')}</p>
        <ul className="m-0 list-disc ps-5">{open.map((line) => <li key={line.id}><bdi>{line.checker?.name ?? t('لا أحد: اختر من يفحصه', 'Nobody: choose who checks it')}</bdi>: <bdi>{line.title}</bdi></li>)}</ul>
        {undone > 0 && <p className="m-0 text-brand-earth">{t(`خطوات لم تُنجز بعد في قائمة العمل: ${undone}`, `${undone} still open on the checklist.`)}</p>}
      </div>
    </FormWindow>
  );
}

export function ResultForm({ line, onClose, onSaved }: { line: Line; onClose: () => void; onSaved: () => void }) {
  const { source } = useArea();
  const { t } = useWords();
  const [note, setNote] = useState<Written>(EMPTY);
  const [files, setFiles] = useState<StoredFile[]>([]);
  return (
    <FormWindow title={t('ما الذي لم يعمل؟', 'What did not work?')} saveLabel={t('إرجاع لمن بناه', 'Return to the builder')} blocked={stored(note).length < 3 ? t('اكتب ما الذي لم يعمل', 'Write what did not work') : undefined} onClose={onClose}
      save={async () => { await pr(source, 'line.result', { id: line.id, result: 'fails', note: stored(note), files: files.map((f) => f.id) }); onSaved(); }}>
      <p className="m-0 text-base leading-7 text-brand-earth"><bdi>{line.title}</bdi></p>
      <Writer label={t('ماذا حدث؟', 'What happened?')} value={note} onChange={setNote} required autoFocus />
      <Attach files={files} onChange={setFiles} use="check" />
    </FormWindow>
  );
}

/** Files waiting to go with a message, a check or a document. */
export function Attach({ files, onChange, use, one, accept }: { files: StoredFile[]; onChange: (files: StoredFile[]) => void; use: 'message' | 'check' | 'document'; one?: boolean; accept?: string }) {
  const { source } = useArea();
  const { t, language } = useWords();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const add = async (picked: File[]) => {
    setBusy(true); setError(null);
    let held = one ? [] : files;
    try { for (const file of picked.slice(0, one ? 1 : 10)) { held = [...held, await addFile(source, file, use)]; onChange(held); } } catch (failure) { setError(refusalText(failure, t, language)); } finally { setBusy(false); }
  };
  return (
    <div className="flex flex-col gap-2">
      <FileAdder label={t('ملفات', 'Files')} accept={accept ?? 'image/*,application/pdf,.md,.txt,.csv,.docx,.xlsx,.pptx,.zip'} multiple={!one} onAdd={(picked) => { void add(picked); }} disabledReason={busy ? t('جارٍ الرفع…', 'Uploading…') : undefined} />
      <FormError text={error} />
      {files.map((file) => (
        <div key={file.id} className="flex items-center justify-between gap-2 rounded-xl bg-brand-cream px-3 py-1 text-base">
          <bdi className="min-w-0 break-all">{file.name}</bdi>
          <Button tone="quiet" onClick={() => onChange(files.filter((f) => f.id !== file.id))}>{t('إزالة', 'Remove')}</Button>
        </div>
      ))}
    </div>
  );
}

export function WaitForm({ subject, onClose, onSaved }: { subject: Subject; onClose: () => void; onSaved: () => void }) {
  const { source } = useArea();
  const { t } = useWords();
  const people = usePeopleOptions(t('لا أحد بعد', 'Nobody yet'));
  const [kind, setKind] = useState<'inside' | 'outside'>('inside');
  const [on, setOn] = useState<Subject>({});
  const [outside, setOutside] = useState('');
  const [contactId, setContact] = useState('');
  const [why, setWhy] = useState('');
  const blocked = kind === 'inside' ? (!on.goalId && !on.productId ? t('اختر ما ننتظره', 'Choose what we wait for') : undefined) : outside.trim().length < 2 ? t('اكتب من ننتظر', 'Write who we wait for') : undefined;
  return (
    <FormWindow title={t('ماذا ننتظر؟', 'What are we waiting for?')} blocked={blocked} onClose={onClose}
      save={async () => {
        await pr(source, 'wait.add', { ...subjectArgs(subject), why, ...(kind === 'inside' ? (on.goalId ? { onGoalId: on.goalId } : { onProductId: on.productId }) : { outside, contactId: contactId || null }) });
        onSaved();
      }}>
      <ChoiceButtons label={t('ما ننتظره', 'What we wait for')} value={kind} onChange={(value) => setKind(value as typeof kind)} options={[{ value: 'inside', label: t('هدف أو منتج عندنا', 'One of our goals or products') }, { value: 'outside', label: t('جهة خارجية', 'Someone outside') }]} />
      {kind === 'inside'
        ? <PlacePicker label={t('الهدف أو المنتج', 'Goal or product')} value={on} onChange={setOn} except={subject.goalId ?? subject.productId ?? undefined} required />
        : <FormRow><TextField label={t('الجهة', 'Who')} value={outside} onChange={setOutside} required maxLength={200} /><SelectField label={t('من يتابع معها', 'Who talks to them')} value={contactId} options={people} onChange={setContact} /></FormRow>}
      <TextField label={t('ماذا نحتاج منه؟', 'What do we need from it?')} textarea rows={2} optional value={why} onChange={setWhy} />
    </FormWindow>
  );
}

// "Now", products, decisions, discussions ------------------------------------------------------------------------------

export function NowForm({ subject, body, mine, onClose, onSaved }: { subject: Subject; body: string; mine: boolean; onClose: () => void; onSaved: () => void }) {
  const { source } = useArea();
  const { t } = useWords();
  const [form, setForm, clear] = useKept(`now:${subject.goalId ?? subject.productId}`, { place: subject, now: written(body) });
  const text = stored(form.now);
  const lines = text.split('\n').length;
  return (
    <FormWindow title={t('تحديث «الآن»', 'Update “Now”')} onClose={onClose} blocked={text.length < 3 ? t('اكتب أين وصلنا', 'Write where things stand') : lines > 8 ? t('ثمانية أسطر على الأكثر', 'Eight lines at most') : undefined}
      save={async () => { await pr(source, 'now.save', { ...subjectArgs(subject), body: text }); clear(); onSaved(); }}>
      <Writer label={t('أين وصلنا الآن؟', 'Where do things stand?')} rows={6} value={form.now} autoFocus onChange={(now) => setForm((held) => ({ ...held, now }))}
        hint={t('نحو خمسة أسطر تحل محل النص السابق: ما الذي يعمل، وما الذي نعمل عليه، وما الذي يعطّلنا.', 'About five lines that replace the old text: what works, what we are on, what stops us.')} />
      {!mine && <p className="m-0 text-base leading-7 text-brand-earth">{t('يُحفظ مسودة حتى يعتمده المسؤول.', 'Saved as a draft until the responsible person approves it.')}</p>}
    </FormWindow>
  );
}

export function ProductForm({ product, parent, onClose, onSaved }: { product?: Product; parent?: Label | null; onClose: () => void; onSaved: (product: Product) => void }) {
  const { source, me } = useArea();
  const { t, language } = useWords();
  const people = usePeopleOptions(product?.parentId || parent ? t('كما في المنتج الذي يتبعه', 'As in the product above') : t('يُحدد لاحقاً', 'Decide later'));
  const contacts = usePeopleOptions(t('لا أحد بعد', 'Nobody yet'));
  const manages = me.keys.includes('hq.products.manage');
  const [form, setForm] = useState({
    nameAr: product?.nameAr ?? '', nameEn: product?.nameEn ?? '', managerId: product?.ownManager ?? '', leadId: product?.ownLead ?? '', want: written(product?.want ?? ''), clientCan: written(product?.clientCan ?? ''),
    outside: product?.outside ?? '', contactId: product?.contact?.id ?? '',
  });
  const set = (next: Partial<typeof form>) => setForm((now) => ({ ...now, ...next }));
  return (
    <FormWindow wide title={product ? t('تعديل المنتج', 'Edit the product') : parent ? `${t('منتج فرعي جديد من', 'New subproduct of')} ${fullName(parent, language)}` : t('منتج جديد', 'New product')} onClose={onClose}
      blocked={form.nameAr.trim().length < 2 || form.nameEn.trim().length < 2 ? t('اكتب الاسم بالعربية والإنجليزية', 'Write the name in Arabic and English') : undefined}
      save={async () => onSaved(await pr<Product>(source, 'product.save', {
        ...(product ? { id: product.id, version: product.version } : { parentId: parent?.id ?? null }),
        ...(manages ? { nameAr: form.nameAr, nameEn: form.nameEn, managerId: form.managerId || null, leadId: form.leadId || null } : {}),
        want: stored(form.want), clientCan: stored(form.clientCan), outside: form.outside, contactId: form.contactId || null,
      }))}>
      {manages && (
        <FormRow>
          <TextField label={t('الاسم بالعربية', 'Arabic name')} dir="rtl" required maxLength={80} value={form.nameAr} onChange={(nameAr) => set({ nameAr })} />
          <TextField label={t('الاسم بالإنجليزية', 'English name')} dir="ltr" required maxLength={80} value={form.nameEn} onChange={(nameEn) => set({ nameEn })} />
        </FormRow>
      )}
      {manages && (
        <FormRow>
          <SelectField label={t('مدير المنتج', 'Product manager')} value={form.managerId} options={people} onChange={(managerId) => set({ managerId })} />
          <SelectField label={t('المسؤول التقني', 'Technical lead')} value={form.leadId} options={people} onChange={(leadId) => set({ leadId })} />
        </FormRow>
      )}
      <Writer label={t('ماذا نريد؟', 'What do we want?')} optional value={form.want} onChange={(want) => set({ want })} />
      <Writer label={t('ماذا نقول للعميل اليوم؟', 'What can we tell a client today?')} optional value={form.clientCan} onChange={(clientCan) => set({ clientCan })} />
      <FormRow>
        <TextField label={t('الجهة الخارجية', 'Outside party')} optional maxLength={200} value={form.outside} onChange={(outside) => set({ outside })} />
        <SelectField label={t('من يتابع معها', 'Who talks to them')} value={form.contactId} options={contacts} onChange={(contactId) => set({ contactId })} />
      </FormRow>
    </FormWindow>
  );
}

export function DecisionForm({ subject, discussionId, canLead, onClose, onSaved, pickPlace, start = '' }: { subject: Subject; discussionId?: string; canLead?: boolean; pickPlace?: boolean; onClose: () => void; onSaved: () => void; start?: string }) {
  const { source } = useArea();
  const { t } = useWords();
  const [form, setForm, clear] = useKept(`decision:${discussionId ?? subject.goalId ?? subject.productId ?? 'new'}`, { place: subject, body: written(start) });
  const pick = !discussionId && (pickPlace || (!subject.goalId && !subject.productId));
  const place = pick ? form.place : subject;
  const missing = !discussionId && !place.goalId && !place.productId;
  return (
    <FormWindow title={t('حفظ قرار', 'Save a decision')} saveLabel={canLead === false ? t('إرساله اقتراحاً', 'Send as a suggestion') : t('حفظ القرار', 'Save the decision')} onClose={onClose}
      blocked={missing ? t('اختر المنتج أو الهدف', 'Choose the product or goal') : stored(form.body).length < 3 ? t('اكتب القرار', 'Write the decision') : undefined}
      save={async () => { await pr(source, 'decision.save', { ...(discussionId ? { discussionId } : subjectArgs(place)), body: stored(form.body) }); clear(); onSaved(); }}>
      {pick && <PlacePicker label={t('المنتج أو المنتج الفرعي أو الهدف', 'Product, subproduct or goal')} required value={form.place} onChange={(next) => setForm((now) => ({ ...now, place: next }))} />}
      <Writer label={t('ماذا قررنا؟', 'What did we decide?')} required autoFocus value={form.body} onChange={(body) => setForm((now) => ({ ...now, body }))} />
      {canLead === false && <p className="m-0 text-base leading-7 text-brand-earth">{t('يصير قراراً بعد أن يعتمده مدير المنتج.', 'It becomes a decision once the product manager accepts it.')}</p>}
    </FormWindow>
  );
}

/** People who are asked to answer: the discussion says it waits for them until they do. */
export function AskField({ value, onChange }: { value: string[]; onChange: (ids: string[]) => void }) {
  const { me } = useArea();
  const { t } = useWords();
  const people = usePeopleOptions();
  return <MultiSelectField label={t('أنتظر رد', 'Needs an answer from')} value={value} options={people.filter((p) => p.value !== me.id)} onChange={onChange} />;
}

/** An idea or a problem is rarely about a plan, so that is chosen for it; a discussion is asked. */
const unsaid = (kind: TalkKind) => (kind === 'discussion' ? '' : NO_PLAN);

export function StartForm({ kind: first = 'discussion', subject, planId, onClose, onSaved }: { kind?: TalkKind; subject: Subject; planId?: string; onClose: () => void; onSaved: (id: string) => void }) {
  const { source } = useArea();
  const { t } = useWords();
  const [form, setForm, clear] = useKept(`start:${first}:${subject.goalId ?? subject.productId ?? ''}${planId ? `:${planId}` : ''}`, { kind: first, title: '', body: EMPTY, place: subject, plan: planId ?? unsaid(first), needsReply: [] as string[], key: crypto.randomUUID() });
  const [files, setFiles] = useState<StoredFile[]>([]);
  const [plans, setPlans] = useState<PlanLabel[] | null>(null);
  const set = (next: Partial<typeof form>) => setForm((now) => ({ ...now, ...next }));
  return (
    <FormWindow wide title={form.kind === 'idea' ? t('فكرة جديدة', 'New idea') : form.kind === 'problem' ? t('الإبلاغ عن مشكلة', 'Report a problem') : t('نقاش جديد', 'New discussion')} saveLabel={t('إرسال', 'Send')} onClose={onClose}
      blocked={form.title.trim().length < 2 ? t('اكتب العنوان', 'Write the title') : !form.place.goalId && !form.place.productId ? t('اختر المنتج أو الهدف', 'Choose the product or goal') : planMissing(plans, form.plan, t) ?? (stored(form.body).length < 1 ? t('اكتب الرسالة', 'Write the message') : undefined)}
      save={async () => {
        const { id } = await pr<{ id: string }>(source, 'discussion.start', { ...subjectArgs(form.place), ...planArg(plans, form.plan), kind: form.kind, title: form.title, body: stored(form.body), needsReply: form.needsReply, files: files.map((f) => f.id), clientKey: form.key });
        clear(); onSaved(id);
      }}>
      <ChoiceButtons label={t('النوع', 'Kind')} value={form.kind} options={(['discussion', 'idea', 'problem'] as TalkKind[]).map((value) => ({ value, label: t(...talkWords[value]) }))} onChange={(kind) => set({ kind: kind as TalkKind, ...(form.plan === unsaid(form.kind) ? { plan: unsaid(kind as TalkKind) } : {}) })} />
      <FormRow>
        <TextField label={t('العنوان', 'Title')} required maxLength={200} autoFocus value={form.title} onChange={(title) => set({ title })} />
        <PlacePicker label={t('المنتج أو المنتج الفرعي أو الهدف', 'Product, subproduct or goal')} required value={form.place} onChange={(place) => set({ place, plan: unsaid(form.kind) })} />
      </FormRow>
      <PlanPicker place={form.place} value={form.plan} onChange={(plan) => set({ plan })} onPlans={setPlans} />
      <Writer label={t('الرسالة', 'Message')} rows={6} required value={form.body} onChange={(body) => set({ body })} />
      <AskField value={form.needsReply} onChange={(needsReply) => set({ needsReply })} />
      <Attach files={files} onChange={setFiles} use="message" />
    </FormWindow>
  );
}

// Plans and documents --------------------------------------------------------------------------------------------------

export function DocForm({ doc, body, baseId, kind = doc?.kind ?? 'document', planType = doc?.type === 'business' ? 'business' : 'technical', subject, pickPlace, commentId, note, onClose, onSaved }: {
  doc?: Doc; body?: string; baseId?: string | null; kind?: 'plan' | 'document'; planType?: PlanType; subject: Subject; pickPlace?: boolean; commentId?: string; note?: string; onClose: () => void; onSaved: (doc: Doc) => void;
}) {
  const { source } = useArea();
  const { t } = useWords();
  const [form, setForm, clear] = useKept(`doc:${doc?.id ?? 'new'}:${kind === 'plan' ? planType : kind}:${subject.goalId ?? subject.productId ?? ''}:${baseId ?? ''}:${commentId ?? ''}`, {
    title: doc?.title ?? '', type: doc && doc.type !== 'business' && doc.type !== 'technical' ? doc.type : 'spec', place: subject, brief: doc?.current?.brief ?? '', change: note ?? '', body: written(body ?? ''),
  });
  const [files, setFiles] = useState<StoredFile[]>([]);
  const [readError, setReadError] = useState<string | null>(null);
  const set = (next: Partial<typeof form>) => setForm((now) => ({ ...now, ...next }));
  const text = stored(form.body);
  const first = !doc?.current;
  const plan = kind === 'plan';
  const business = planType === 'business';
  const place = pickPlace ? form.place : subject;
  const readText = async (picked: File[]) => {
    const file = picked[0]; if (!file) return;
    setReadError(null);
    if (file.size > 2_000_000) { setReadError(t('الملف النصي أكبر من المسموح.', 'The text file is too large.')); return; }
    set({ body: written((await file.text()).replace(/\r\n/g, '\n')), title: form.title || file.name.replace(/\.(md|markdown|txt)$/i, '') });
  };
  const blocked = !plan && form.title.trim().length < 2 ? t('اكتب اسم المستند', 'Write the document’s name')
    : !place.goalId && !place.productId ? t('اختر المنتج أو الهدف', 'Choose the product or goal')
      : !text && files.length === 0 ? t('اكتب النص أو ارفع ملفاً', 'Write the text or upload a file')
        : !first && form.change.trim().length < 3 ? t('اكتب ما الذي تغيّر ولماذا', 'Write what changed and why') : undefined;
  return (
    <FormWindow wide onClose={onClose} blocked={blocked}
      title={plan ? (first ? (business ? t('كتابة خطة العمل', 'Write the business plan') : t('كتابة الخطة التقنية', 'Write the technical plan')) : (business ? t('اقتراح تعديل على خطة العمل', 'Propose a change to the business plan') : t('اقتراح تعديل على الخطة التقنية', 'Propose a change to the technical plan'))) : doc ? t('نسخة جديدة من المستند', 'New version of the document') : t('مستند جديد', 'New document')}
      saveLabel={plan ? t('إرسال للموافقة', 'Send to be agreed') : undefined}
      save={async () => {
        const saved = await pr<Doc>(source, 'doc.save', {
          ...(doc ? { id: doc.id, baseId: baseId ?? doc.current?.id ?? null } : { ...subjectArgs(place), kind, ...(plan ? { type: planType } : {}) }), ...(plan ? {} : { title: form.title, type: form.type }),
          body: text, brief: form.brief, change: form.change, commentId, fileId: files[0]?.id,
        });
        clear(); onSaved(saved);
      }}>
      {!plan && (
        <FormRow>
          <TextField label={t('اسم المستند', 'Document name')} required maxLength={200} value={form.title} onChange={(title) => set({ title })} />
          <SelectField label={t('النوع', 'Type')} value={form.type} options={DOC_TYPES.map((value) => ({ value, label: t(...docWords[value]) }))} onChange={(type) => set({ type: type as typeof form.type })} />
        </FormRow>
      )}
      {pickPlace && <PlacePicker label={t('المنتج أو المنتج الفرعي أو الهدف', 'Product, subproduct or goal')} required value={form.place} onChange={(next) => set({ place: next })} />}
      {plan && <TextField label={t('الخلاصة في ثلاثة أسطر', 'Summary in three lines')} textarea rows={3} optional maxLength={600} value={form.brief} onChange={(brief) => set({ brief })} hint={t('هذا ما يظهر أولاً في كل مكان.', 'This is what shows first everywhere.')} />}
      {!first && <TextField label={t('ما الذي تغيّر ولماذا؟', 'What changed and why?')} textarea rows={2} required maxLength={2000} value={form.change} onChange={(change) => set({ change })} />}
      <Writer label={plan ? t('نص الخطة', 'The plan') : t('النص', 'Text')} rows={14} value={form.body} onChange={(next) => set({ body: next })}
        hint={`${!plan ? '' : business
          ? t('من يستخدمه، وكيف نتصور أن يخدمهم، وما الأهم، وأمثلة، وما لا نريده. ', 'Who uses it, how we imagine it working for them, what matters most, examples, and what we don’t want. ')
          : t('الطريقة، والخطوات وترتيبها، والمخاطر، وما نحتاجه، وكيف نختبره. ', 'The approach, the steps and their order, the risks, what it needs, and how we test it. ')}${t('اكتب العناوين بـ # والقوائم بـ - ، أو ارفع ملف MD جاهزاً.', 'Use # for headings and - for lists, or upload a ready MD file.')}`} />
      <FormError text={readError} />
      <FormRow>
        <div><p className="m-0 mb-1 text-base font-bold">{t('من ملف MD', 'From an MD file')}</p><FileAdder label={t('ملف MD', 'MD file')} accept=".md,.markdown,.txt,text/markdown,text/plain" multiple={false} onAdd={(picked) => { void readText(picked); }} /></div>
        {!plan && <div><p className="m-0 mb-1 text-base font-bold">{t('ملف مرفق (PDF أو صورة أو غيرهما)', 'Attached file (PDF, picture or other)')}</p><Attach files={files} onChange={setFiles} use="document" one /></div>}
      </FormRow>
    </FormWindow>
  );
}

/** Keeps a pop-up mounted only while it is open, so each opening starts from what is stored now. */
export function useWindow<K>() {
  const [open, setOpen] = useState<K | null>(null);
  useEffect(() => () => setOpen(null), []);
  return { open, show: setOpen, close: () => setOpen(null) };
}

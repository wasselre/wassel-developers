// One goal: its step, what we want, where it stands, its plan, what must work before it is done, and the builder's list.
import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { ActionsMenu } from '@/components/ui/standard/ActionsMenu';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { ButtonLink } from '@/components/ui/standard/ButtonLink';
import { StatusChip } from '@/components/ui/standard/Chips';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { EmptyLine } from '@/components/ui/standard/EmptyLine';
import { TextField, Tick } from '@/components/ui/standard/Field';
import { PageTop } from '@/components/ui/standard/PageTop';
import { RecordLayout } from '@/components/ui/standard/RecordLayout';
import { StepBar } from '@/components/ui/standard/StageBar';
import { formatDate } from '@/components/ui/standard/dates';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { useUndoableAction } from '@/components/ui/standard/useUndoableAction';
import type { OverlayAction } from '@/components/ui/standard/Overlay';
import { plansOf, pr, MANAGE, PLAN, STEPS, type GoalDetail, type History, type Line } from '../../../data/products';
import type { HqRoute } from '../routes';
import { routeHref } from '../routes';
import { Card, Fold, LiveLinks, PageState, Pairs, useArea, useBusy, useFail, useMay, useOne, useWords, whenWords } from './parts';
import { GoalForm, HealthForm, LineForm, ReadyForm, ResultForm, StepForm, type Subject } from './forms';
import { FileOpen, PlanCards } from './PlanView';
import { NowCard, SharedTabs } from './Shared';
import { Rich } from './Rich';
import { buildBlock, eventText, fullName, healthWords, lateWords, needWords, personName, stepWords, viaWords } from './words';

type Open = { kind: 'edit' | 'health' | 'ready' | 'delete' | 'live' | 'line' } | { kind: 'editLine' | 'fails' | 'removeLine'; line: Line } | { kind: 'back'; step: 'wanted' | 'planning' | 'building' };

export default function GoalPage({ route }: { route: Extract<HqRoute, { name: 'goal' }> }) {
  const { source, navigate, reloadTurn } = useArea();
  const { t, language } = useWords();
  const may = useMay();
  const phone = useNarrowScreen();
  const [state, reload, replace, refresh] = useOne<GoalDetail>('goal', { id: route.id });
  const [open, setOpen] = useState<Open | null>(null);
  const { report, banner, clear } = useFail();
  const { busy, run } = useBusy(report);
  if (state.kind !== 'ready') return <><PageTop title={t('الهدف', 'Goal')} phone={phone} /><PageState state={state} onRetry={reload} back={() => navigate({ name: 'products' })} /></>;
  const goal = state.data;
  const saved = (next: GoalDetail) => { replace(next); reloadTurn(); };
  const subject: Subject = { goalId: goal.id, label: goal.title };
  const up: HqRoute = goal.product ? { name: 'product', id: goal.product.id } : { name: 'products' };
  const close = () => setOpen(null);
  const works = goal.canLead || goal.builds;
  const finished = goal.step === 'live' || goal.health === 'dropped';
  const notMine = t('للمسؤول عن الهدف أو مدير المنتج', 'For the goal’s responsible person or the product manager');
  const go = (step: 'planning' | 'building') => run('step', async () => { clear(); saved(await pr<GoalDetail>(source, 'goal.step', { id: goal.id, step })); });
  const allWork = goal.lines.length > 0 && goal.lines.every((line) => line.result === 'works');
  // Failed, or added after the work was sent: someone still has to be asked to check it.
  const returned = goal.lines.some((line) => line.result === 'fails' || (!line.result && !line.sentAt));
  const next: OverlayAction | undefined = finished ? undefined
    : goal.step === 'wanted' ? { label: t('بدء التخطيط', 'Start planning'), onClick: () => { void go('planning'); }, busy: busy === 'step', disabledReason: works ? undefined : notMine }
      : goal.step === 'planning' ? { label: t('بدء البناء', 'Start building'), onClick: () => { void go('building'); }, busy: busy === 'step', disabledReason: works ? buildBlock(goal, t) || undefined : notMine }
        : goal.step === 'building' || returned ? { label: t('إرسال للفحص', 'Send for checking'), onClick: () => setOpen({ kind: 'ready' }), disabledReason: !works ? notMine : goal.health === 'paused' ? t('الهدف مؤجَّل', 'The goal is postponed') : undefined }
          : { label: t('تسجيل الإطلاق', 'Mark it live'), onClick: () => setOpen({ kind: 'live' }), disabledReason: !goal.canLead ? t('لمدير المنتج أو المسؤول التقني', 'For the product manager or the technical lead') : allWork ? undefined : t('ينتظر الفحص', 'Waiting for the check') };
  const at = STEPS.indexOf(goal.step);
  const back = (['wanted', 'planning', 'building'] as const).filter((step) => STEPS.indexOf(step) < at);

  const main = (
    <>
      <NowCard now={goal.now} subject={subject} mine={goal.answersNow} waits={goal.waits} onChanged={() => { refresh(); reloadTurn(); }} />
      <PlanCards plans={plansOf(goal)} subject={subject} canPlan={(may(PLAN) || goal.builds) && !finished} onChanged={() => { refresh(); reloadTurn(); }} />
      <LinesCard goal={goal} spot={route.line} onOpen={setOpen} onChanged={() => { refresh(); reloadTurn(); }} report={report} />
      <section className="rounded-2xl border border-brand-earth/15 bg-white px-4 pb-2 pt-1">
        <SharedTabs subject={subject} counts={goal.counts} canLead={goal.canLead} onChanged={refresh} tab={route.tab ?? 'discussions'} onTab={(tab) => navigate({ name: 'goal', id: goal.id, tab })} />
      </section>
    </>
  );
  // On a phone the purpose comes first; beside the work on a computer.
  const want = <Card title={t('ماذا نريد', 'What we want')} actions={goal.canLead || goal.mine ? <Button tone="secondary" onClick={() => setOpen({ kind: 'edit' })}>{t('تعديل', 'Edit')}</Button> : undefined}><Fold><Rich text={goal.want} /></Fold></Card>;
  const side = (
    <>
      {!phone && want}
      <Card title={t('التفاصيل', 'Details')}>
        <Pairs items={[
          { label: t('المسؤول', 'Responsible'), value: personName(goal.owner, t) }, { label: t('من يساعد', 'Helpers'), value: goal.helpers.map((p) => p.name).join(t('، ', ', ')) || t('لا أحد', 'Nobody') },
          { label: t('مدير المنتج', 'Product manager'), value: personName(goal.manager, t) }, { label: t('المسؤول التقني', 'Technical lead'), value: personName(goal.lead, t) },
          { label: t('تاريخ الإنجاز', 'Target date'), value: goal.targetOn ? formatDate(goal.targetOn, new Date(), language) : t('غير محدد', 'Not set') }, { label: t('الإصدار', 'Version'), value: goal.versionOne ? t('الأول', 'Version 1') : t('لاحق', 'Later') },
          ...(goal.supportTicket ? [{ label: t('تذكرة العميل', 'Client’s ticket'), wide: true, value: <Button tone="quiet" onClick={() => navigate({ name: 'ticket', id: goal.supportTicket!.id })}><bdi>{`#${goal.supportTicket.number} ${goal.supportTicket.title}`}</bdi></Button> }] : []),
        ]} />
        {goal.links.length > 0 && <ul className="m-0 mt-3 flex list-none flex-col gap-1 p-0">{goal.links.map((link) => (
          <li key={link.id}>{link.kind === 'process' && link.processId ? <Button tone="quiet" onClick={() => navigate({ name: 'devProcess', id: link.processId! })}>{t('العملية على الخريطة', 'Process on the map')}: <bdi>{link.title}</bdi></Button> : link.url ? <ButtonLink tone="quiet" outside href={link.url}><bdi>{link.title || link.url}</bdi></ButtonLink> : <span className="text-base text-brand-earth">{t('من ملاحظة على الخريطة', 'From a note on the map')}: <bdi>{link.title}</bdi></span>}</li>
        ))}</ul>}
      </Card>
      <TasksCard goal={goal} canEdit={works && !finished} onChanged={refresh} report={report} />
      <HistoryCard id={goal.id} stamp={goal.version} />
    </>
  );
  return (
    <LiveLinks texts={[goal.want, goal.now?.body ?? '', goal.testHow, ...goal.lines.map((l) => l.note)]}>
      <div className="mx-auto flex w-full max-w-[1500px] flex-col gap-4">
        <PageTop title={goal.title} kind={t('هدف', 'Goal')} phone={phone} breadcrumb={[{ label: goal.product ? fullName(goal.product, language) : t('المنتجات', 'Products'), href: routeHref(up), onClick: () => navigate(up) }]}
          tags={[...(goal.health === 'dropped' || goal.health === 'paused' ? [{ key: 'health', label: t(...healthWords[goal.health]), tone: 'quiet' as const }] : goal.health === 'stuck' || goal.health === 'at_risk' ? [{ key: 'health', label: t(...healthWords[goal.health]), tone: 'danger' as const }] : []), ...(goal.late ? [{ key: 'late', label: lateWords(goal.daysLeft, language), tone: 'danger' as const }] : [])]}
          primary={next}
          menu={[
            { key: 'health', label: t('تغيير الحالة أو التأجيل', 'Change state or postpone'), onClick: () => setOpen({ kind: 'health' }), disabledReason: goal.step === 'live' ? t('أُطلق الهدف', 'The goal is live') : works ? undefined : notMine },
            { key: 'edit', label: t('تعديل الهدف', 'Edit the goal'), onClick: () => setOpen({ kind: 'edit' }), disabledReason: goal.canLead || goal.mine ? undefined : notMine },
            ...back.map((step) => ({ key: `back-${step}`, label: `${t('إرجاعه إلى', 'Move back to')} «${t(...stepWords[step])}»`, onClick: () => setOpen({ kind: 'back', step }), disabledReason: goal.health === 'dropped' ? t('الهدف أُلغي', 'The goal was dropped') : (goal.step === 'live' ? goal.canLead : works) ? undefined : notMine })),
            ...(may(MANAGE) ? [{ key: 'delete', label: t('حذف الهدف', 'Delete the goal'), onClick: () => setOpen({ kind: 'delete' }) }] : []),
          ]} />
        {banner}
        <div className="rounded-2xl border border-brand-earth/15 bg-white px-4 py-3"><StepBar label={t('مرحلة الهدف', 'The goal’s step')} steps={STEPS.map((step) => t(...stepWords[step]))} current={at} /></div>
        <RecordLayout above={phone ? want : undefined} main={main} side={side} />
        {open?.kind === 'edit' && <GoalForm goal={goal} onClose={close} onSaved={saved} />}
        {open?.kind === 'health' && <HealthForm goal={goal} onClose={close} onSaved={saved} />}
        {open?.kind === 'ready' && <ReadyForm goal={goal} onClose={close} onSaved={saved} />}
        {open?.kind === 'line' && <LineForm goal={goal} onClose={close} onSaved={saved} />}
        {open?.kind === 'editLine' && <LineForm goal={goal} line={open.line} onClose={close} onSaved={saved} />}
        {open?.kind === 'fails' && <ResultForm line={open.line} onClose={close} onSaved={() => { refresh(); reloadTurn(); }} />}
        {open?.kind === 'back' && <StepForm goal={goal} step={open.step} onClose={close} onSaved={saved} />}
        <ConfirmAction open={open?.kind === 'live'} onClose={close} title={t('هل أُطلق الهدف للعملاء؟', 'Is this live for clients?')} consequence={t('سجّله بعد الإطلاق فقط. يصل من كان ينتظره تنبيه.', 'Mark it only after the release. Whoever waited on it is told.')} actionLabel={t('نعم، أُطلق', 'Yes, it is live')}
          onConfirm={async () => { saved(await pr<GoalDetail>(source, 'goal.step', { id: goal.id, step: 'live' })); close(); }} />
        <ConfirmAction open={open?.kind === 'removeLine'} onClose={close} title={t('حذف هذا البند؟', 'Remove this line?')} consequence={t('لن يُفحص بعد الآن. يبقى ذكره في سجل الهدف.', 'It will no longer be checked. The goal’s history keeps it.')} actionLabel={t('حذف', 'Remove')}
          onConfirm={async () => { if (open?.kind === 'removeLine') saved(await pr<GoalDetail>(source, 'line.delete', { id: open.line.id })); close(); }} />
        <ConfirmAction open={open?.kind === 'delete'} onClose={close} title={t('حذف الهدف نهائياً؟', 'Delete the goal for good?')} consequence={t('تُحذف خططه ونقاشاته وقراراته ومستنداته، ولا يمكن استرجاعها. إن كنت تريد إيقافه فقط فاختر «أُلغي» من حالته.', 'Its plans, discussions, decisions and documents are deleted and cannot be brought back. To stop it only, set its state to Dropped.')} actionLabel={t('حذف نهائي', 'Delete for good')} typeToConfirm={goal.title}
          onConfirm={async () => { await pr(source, 'goal.delete', { id: goal.id }); reloadTurn(); navigate(up); }} />
      </div>
    </LiveLinks>
  );
}

/** What must work before the goal is done, who tries each line, and what they found. */
function LinesCard({ goal, spot, onOpen, onChanged, report }: { goal: GoalDetail; spot?: string; onOpen: (open: Open) => void; onChanged: () => void; report: (error: unknown) => void }) {
  const { source, me } = useArea();
  const { t, language } = useWords();
  const may = useMay();
  const { busy, run } = useBusy(report);
  const box = useRef<HTMLUListElement>(null);
  useEffect(() => { if (spot) box.current?.querySelector(`[data-line="${spot}"]`)?.scrollIntoView({ block: 'center' }); }, [spot]);
  const finished = goal.step === 'live' || goal.health === 'dropped';
  const early = goal.step === 'wanted' || goal.step === 'planning';
  const edits = !finished && (early ? may(PLAN) || goal.builds : goal.canLead);
  const reason = finished ? t('الهدف انتهى', 'The goal is finished') : early ? t('تحتاج صلاحية التخطيط', 'You need permission to plan') : t('بعد بدء البناء يغيّرها مدير المنتج أو المسؤول التقني', 'Once building starts, only the leads change these');
  return (
    <Card title={t('متى يُعد منجزاً؟', 'Done when')} help={t('ما يجب أن يعمل قبل أن يصل الهدف للعملاء. يُكتب في مرحلة التخطيط، ولكل بند شخص يجربه، ولا يفحص أحد ما بناه بنفسه.', 'What must work before the goal reaches clients. Written during planning; someone tries each line, and nobody checks what they built.')}
      actions={<Button tone="secondary" onClick={() => onOpen({ kind: 'line' })} disabledReason={edits ? undefined : reason}>{t('إضافة بند', 'Add a line')}</Button>}>
      {goal.step === 'on_test' && goal.testUrl && (
        <div className="mb-3 rounded-xl bg-brand-cream p-3"><div className="mb-1"><ButtonLink outside href={goal.testUrl}>{t('فتحه في بيئة الاختبار', 'Open it on TEST')}</ButtonLink></div><Fold surface="var(--color-brand-cream)"><Rich text={goal.testHow} /></Fold></div>
      )}
      {goal.lines.length === 0 ? <EmptyLine message={t('لا توجد بنود بعد، ولا يبدأ البناء قبل كتابتها', 'No lines yet; building cannot start without them')} /> : (
        <ul ref={box} className="pr-rows m-0 list-none p-0">{goal.lines.map((line) => {
          const waits = goal.step === 'on_test' && line.sentAt && !line.result;
          const mine = waits && line.checker?.id === me.id;
          return (
            <li key={line.id} data-line={line.id} className={`py-3 ${line.id === spot ? 'pr-spot' : ''}`}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <p className="m-0 text-base font-bold leading-7" dir="auto">{line.title}</p>
                  <p className="m-0 text-sm leading-6 text-brand-earth">{line.result ? `${line.by?.name ?? ''} ${line.independent ? t('(مراجعة مستقلة من Claude)', '(independent Claude review)') : viaWords(line.via, t)} · ${line.at ? whenWords(line.at, language) : ''}` : `${t('يفحصه', 'Checked by')} ${line.checker?.name ?? t('لا أحد بعد', 'nobody yet')} · ${t(...needWords[line.need])}`}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {line.result ? <StatusChip tone={line.result === 'works' ? 'success' : 'danger'}>{line.result === 'works' ? t('يعمل', 'Works') : t('لا يعمل', 'Doesn’t work')}</StatusChip> : waits ? <StatusChip tone="sand">{t('ينتظر الفحص', 'Waiting for the check')}</StatusChip> : null}
                  {edits && <ActionsMenu compact label={`${t('إجراءات', 'Actions')}: ${line.title}`} items={[{ key: 'edit', label: t('تعديل', 'Edit'), onClick: () => onOpen({ kind: 'editLine', line }) }, { key: 'remove', label: t('حذف', 'Remove'), onClick: () => onOpen({ kind: 'removeLine', line }) }]} />}
                </div>
              </div>
              {line.note && <Fold lines={5}><Rich text={line.note} /></Fold>}
              {line.files.length > 0 && <div className="mt-2 flex flex-wrap gap-2">{line.files.map((file) => <FileOpen key={file.id} file={file} />)}</div>}
              {(mine || (goal.step === 'on_test' && line.result && line.by?.id === me.id)) && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {line.result !== 'works' && <Button tone="secondary" busy={busy === line.id} onClick={() => { void run(line.id, async () => { await pr(source, 'line.result', { id: line.id, result: 'works' }); onChanged(); }); }}>{t('يعمل', 'Works')}</Button>}
                  {line.result !== 'fails' && <Button tone="secondary" onClick={() => onOpen({ kind: 'fails', line })}>{t('لا يعمل', 'Doesn’t work')}</Button>}
                </div>
              )}
            </li>
          );
        })}</ul>
      )}
    </Card>
  );
}

/** The builder's own pieces of work: a plain list to tick, nobody else's business. */
function TasksCard({ goal, canEdit, onChanged, report }: { goal: GoalDetail; canEdit: boolean; onChanged: () => void; report: (error: unknown) => void }) {
  const { source } = useArea();
  const { t } = useWords();
  const { busy, run } = useBusy(report);
  const { run: undoable } = useUndoableAction();
  const [title, setTitle] = useState('');
  const add = () => { if (title.trim().length > 1) void run('add', async () => { await pr(source, 'task.save', { goalId: goal.id, title }); setTitle(''); onChanged(); }); };
  return (
    <Card title={`${t('قائمة العمل', 'Checklist')}${goal.taskList.length ? ` (${goal.tasks.done}/${goal.tasks.total})` : ''}`} help={t('أجزاء العمل كما يقسمها من يبني الهدف.', 'The pieces of work, as whoever builds the goal splits them.')}>
      {goal.taskList.length === 0 && <EmptyLine message={t('لا توجد خطوات بعد', 'No steps yet')} />}
      <ul className="m-0 flex list-none flex-col p-0">{goal.taskList.map((task) => (
        <li key={task.id} className="flex items-center gap-2">
          <div className="min-w-0 flex-1"><Tick label={task.title} checked={task.done} disabled={!canEdit} onChange={(done) => { void run(task.id, async () => { await pr(source, 'task.save', { id: task.id, done }); onChanged(); }); }} /></div>
          {canEdit && <IconButton label={`${t('حذف', 'Remove')}: ${task.title}`} icon={<X aria-hidden="true" size={18} />} onClick={() => {
            undoable({ action: async () => { await pr(source, 'task.delete', { id: task.id }); onChanged(); }, undo: async () => { const again = await pr<{ id: string }>(source, 'task.save', { goalId: goal.id, title: task.title }); if (task.done) await pr(source, 'task.save', { id: again.id, done: true }); onChanged(); }, message: t('حُذفت الخطوة', 'Step removed') }).catch(report);
          }} />}
        </li>
      ))}</ul>
      {canEdit && <form className="mt-2 flex items-end gap-2" onSubmit={(event) => { event.preventDefault(); add(); }}><div className="min-w-0 flex-1"><TextField label={t('خطوة جديدة', 'New step')} value={title} maxLength={300} onChange={setTitle} /></div><Button type="submit" tone="secondary" busy={busy === 'add'}>{t('إضافة', 'Add')}</Button></form>}
    </Card>
  );
}

function HistoryCard({ id, stamp }: { id: string; stamp: number }) {
  const { t } = useWords();
  const [open, setOpen] = useState(false);
  return (
    <Card title={t('السجل', 'History')} actions={<Button tone="quiet" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? t('إخفاء', 'Hide') : t('عرض', 'Show')}</Button>}>
      {open ? <HistoryRows key={stamp} id={id} /> : <p className="m-0 text-base leading-7 text-brand-earth">{t('كل ما تغيّر في الهدف ومن غيّره.', 'Everything that changed in the goal, and who changed it.')}</p>}

    </Card>
  );
}
function HistoryRows({ id }: { id: string }) {
  const { t, language } = useWords();
  const [state, reload] = useOne<History>('history', { goalId: id });
  if (state.kind !== 'ready') return <PageState state={state} onRetry={reload} variant="list" />;
  return <ul className="pr-rows m-0 list-none p-0 text-base leading-7">{state.data.log.map((row) => (
    <li key={`${row.kind}${row.id}`} className="py-2"><span dir="auto">{row.kind === 'event' ? eventText(row.text, t) : row.text}</span>{row.blocked && <span className="block" dir="auto">{t('ما يعطّلنا', 'Blocked by')}: {row.blocked}</span>}{row.next && <span className="block" dir="auto">{t('التالي', 'Next')}: {row.next}</span>}
      <span className="block text-sm text-brand-earth">{row.by?.name ?? ''} {viaWords(row.via, t)} · {whenWords(row.at, language)}</span></li>
  ))}</ul>;
}

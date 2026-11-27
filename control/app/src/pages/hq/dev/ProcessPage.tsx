// One process: its steps drawn as boxes and arrows, each step's roles, rules and real exceptions, the app screens it
// uses (with their pictures), its sources, and the tickets on it. Select steps to open a ticket for them.
import { ArrowRight, Link2, Plus, Ticket, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  deleteEdge, deleteProcess, deleteStep, linkSource, linkStepScreens, loadProcess, loadProcesses, loadScreens, loadSources,
  placeItems, saveEdge, saveProcess, saveSource, saveStep, unlinkSource, SOURCE_KINDS, type DevProcessDetail, type DevScreen, type DevSourceRow,
  type DevStep, type ProcessStatus, type SourceKind,
} from '../../../data/dev';
import type { HqSource } from '../../../data/hq';
import { useHqText } from '../../../hqI18n';
import { formatNumber } from '../../../i18n';
import { HqLink, type Navigate } from '../routes';
import { Busy, Choices, Empty, Loaded, Notice, PageTitle, dangerButton, dangerStyle, mainButton, outlineButton, quietButton, useLoad } from '../ui';
import Canvas, { type CanvasItem } from './Canvas';
import {
  ConfirmAction, ConfirmedChip, Field, PickOne, ScreenPicture, Section, StatusChip, inputClass, kindWords, screenLabel, statusMeaning,
  statusWords, ticketWords, toLines, useFileLinks, useRefusal, useT,
} from './devUi';

type Extras = { screens: DevScreen[]; sources: DevSourceRow[]; siblings: { id: string; title: string; parentId: string | null }[] };

export default function ProcessPage({ source, id, navigate }: { source: HqSource; id: string; navigate: Navigate }) {
  const T = useT();
  const [state, reload, , refresh] = useLoad(async () => {
    const process = await loadProcess(source, id);
    const [screens, sources, siblings] = await Promise.all([
      loadScreens(source, {}),
      loadSources(source, {}),
      loadProcesses(source, process.workspace),
    ]);
    // Every screen can serve a step: this workspace's first, then the shared ones, then the others.
    const rank = (ws: string) => (ws === process.workspace ? 0 : ws === 'general' ? 1 : 2);
    screens.sort((a, b) => rank(a.workspace) - rank(b.workspace) || a.workspace.localeCompare(b.workspace) || a.key.localeCompare(b.key));
    return { process, extras: { screens, sources, siblings } };
  }, [source, id]);
  return (
    <Loaded state={state} onRetry={reload} missing={<Empty title={T('الإجراء غير موجود', 'Process not found')} hint={T('ربما حُذف.', 'It may have been deleted.')} />}>
      {({ process, extras }) => <Process source={source} process={process} extras={extras} navigate={navigate} reload={refresh} />}
    </Loaded>
  );
}

function Process({ source, process, extras, navigate, reload }: { source: HqSource; process: DevProcessDetail; extras: Extras; navigate: Navigate; reload: () => void }) {
  const T = useT();
  const { language } = useHqText();
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [edge, setEdge] = useState<string | null>(null);
  const single = selected.size === 1 ? process.stepList.find((step) => selected.has(step.id)) ?? null : null;
  const pictures = useFileLinks(source, process.stepList.flatMap((step) => step.screens.map((screen) => screen.picture?.path)));
  return (
    <div className="space-y-5">
      <HqLink to={{ name: 'dev', ws: process.workspace }} navigate={navigate} className={`${quietButton} -ms-4`}>
        <ArrowRight aria-hidden="true" size={18} className="ltr:rotate-180" />{T('لوحة الإجراءات', 'Process board')}
      </HqLink>
      <PageTitle
        title={process.title}
        hint={process.parentTitle ? T(`فرع من: ${process.parentTitle}`, `Subprocess of: ${process.parentTitle}`) : undefined}
        actions={<><StatusChip status={process.status} /><ConfirmedChip confirmed={process.confirmed} /></>}
      />

      <Section
        title={T('الخطوات', 'Steps')}
        actions={<HqLink className={outlineButton} navigate={navigate} to={{ name: 'devTicket', id: 'new', ws: process.workspace, targets: `process:${process.id}` }}><Ticket aria-hidden="true" size={18} />{T('تذكرة للإجراء كله', 'Ticket for the whole process')}</HqLink>}
      >
        <div className="space-y-3">
          <StepSelectionBar process={process} selected={selected} navigate={navigate} onClear={() => setSelected(new Set())} />
          <div className={`grid gap-4 ${single || edge ? 'xl:grid-cols-[minmax(0,1fr)_440px]' : ''}`}>
            {process.stepList.length === 0
              ? <Empty title={T('لا توجد خطوات بعد', 'No steps yet')} hint={T('أضف الخطوة الأولى أدناه.', 'Add the first step below.')} />
              : <StepCanvas source={source} process={process} pictures={pictures} selected={selected} onSelect={setSelected} onEdge={setEdge} navigate={navigate} reload={reload} focusId={single?.id ?? (edge ? process.edges.find((e) => e.id === edge)?.from : null) ?? null} />}
            {(single || edge) && (
              <div className="space-y-4 xl:max-h-[calc(100vh_-_120px)] xl:overflow-y-auto">
                {edge && <EdgePanel source={source} process={process} edgeId={edge} onDone={() => { setEdge(null); reload(); }} onClose={() => setEdge(null)} />}
                {single && <StepPanel key={single.id} source={source} process={process} step={single} extras={extras} pictures={pictures} navigate={navigate} reload={reload} onDeleted={() => { setSelected(new Set()); reload(); }} />}
              </div>
            )}
          </div>
          <NewStep source={source} process={process} onSaved={reload} />
          <StepList process={process} selected={selected} onSelect={setSelected} />
        </div>
      </Section>

      <ProcessForm source={source} process={process} extras={extras} onSaved={reload} />
      <Linked source={source} process={process} extras={extras} navigate={navigate} reload={reload} />

      {process.children.length > 0 && (
        <Section title={T('الإجراءات الفرعية', 'Subprocesses')}>
          <ul className="space-y-2">
            {process.children.map((child) => (
              <li key={child.id} className="flex flex-wrap items-center gap-2">
                <HqLink to={{ name: 'devProcess', id: child.id }} navigate={navigate} className="min-h-11 py-2 font-bold underline-offset-4 hover:underline">{child.title}</HqLink>
                <StatusChip status={child.status} /><ConfirmedChip confirmed={child.confirmed} />
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section title={T('التذاكر', 'Tickets')}>
        {process.ticketList.length === 0 ? <p className="text-base text-brand-earth">{T('لا توجد تذاكر على هذا الإجراء أو خطواته.', 'No tickets on this process or its steps.')}</p> : (
          <ul className="space-y-2">
            {process.ticketList.map((ticket) => (
              <li key={ticket.id} className="flex flex-wrap items-center gap-2">
                <HqLink to={{ name: 'devTicket', id: ticket.id }} navigate={navigate} className="min-h-11 py-2 font-bold underline-offset-4 hover:underline">#{formatNumber(ticket.number, language)} {ticket.title}</HqLink>
                <span className="text-sm text-brand-earth">{T(...ticketWords[ticket.status])}</span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <DeleteProcess source={source} process={process} navigate={navigate} />
    </div>
  );
}

function ProcessForm({ source, process, extras, onSaved }: { source: HqSource; process: DevProcessDetail; extras: Extras; onSaved: () => void }) {
  const T = useT();
  const refusal = useRefusal();
  const [title, setTitle] = useState(process.title);
  const [description, setDescription] = useState(process.description);
  const [status, setStatus] = useState<ProcessStatus | 'unrated'>(process.status ?? 'unrated');
  const [statusNote, setStatusNote] = useState(process.statusNote);
  const [confirmed, setConfirmed] = useState(process.confirmed ? 'yes' : 'no');
  const [confirmedSource, setConfirmedSource] = useState(process.confirmedSource ?? '');
  const [confirmedNote, setConfirmedNote] = useState(process.confirmedNote);
  const [parentId, setParentId] = useState(process.parentId ?? '');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  const people = extras.sources.filter((s) => s.kind === 'person' || s.kind === 'interview');
  // A process cannot move under itself or one of its own subprocesses.
  const below = new Set<string>([process.id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const p of extras.siblings) if (p.parentId && below.has(p.parentId) && !below.has(p.id)) { below.add(p.id); grew = true; }
  }
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      await saveProcess(source, {
        id: process.id, version: process.version, title, description, status: status === 'unrated' ? null : status, statusNote,
        parentId: parentId || null, confirmed: confirmed === 'yes', confirmedSource: confirmed === 'yes' ? confirmedSource || null : null,
        confirmedNote: confirmed === 'yes' ? confirmedNote : '',
      });
      setMessage({ tone: 'success', text: T('حُفظ الإجراء.', 'Process saved.') });
      onSaved();
    } catch (e) {
      setMessage({ tone: 'danger', text: refusal(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} noValidate>
      <Section title={T('عن الإجراء', 'About the process')}>
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-4">
            <Field label={T('الاسم', 'Name')} htmlFor="process-title"><input id="process-title" className={inputClass} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} /></Field>
            <Field label={T('الوصف', 'Description')} htmlFor="process-description"><textarea id="process-description" rows={4} className={inputClass} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
            <PickOne id="process-parent" label={T('فرع من', 'Subprocess of')} value={parentId} onChange={setParentId} emptyLabel={T('إجراء رئيسي', 'A main process')}
              options={extras.siblings.filter((p) => !below.has(p.id)).map((p) => ({ value: p.id, label: p.title }))} />
          </div>
          <div className="space-y-4">
            <Choices label={T('الحالة', 'Status')} value={status} onChange={setStatus}
              options={(['unrated', 'not_usable', 'works', 'proven'] as const).map((value) => ({ value, label: T(...statusWords[value]) }))} />
            {status !== 'unrated' && <p className="text-sm leading-6 text-brand-earth">{T(...statusMeaning[status])}</p>}
            <p className="text-sm leading-6 text-brand-earth">{T('«يعمل» و«مُثبت» تحتاجان خطوات، و«مُثبت» يحتاج تأكيد مشغّل حقيقي.', '“Works” and “Proven” need steps; “Proven” also needs a real operator’s confirmation.')}</p>
            <Field label={T('سبب الحالة', 'Why this status')} htmlFor="process-status-note"><input id="process-status-note" className={inputClass} value={statusNote} onChange={(e) => setStatusNote(e.target.value)} maxLength={2000} /></Field>
            <Choices label={T('هل أكّده مشغّل حقيقي؟', 'Confirmed by a real operator?')} value={confirmed} onChange={setConfirmed}
              options={[{ value: 'no', label: T('لا', 'No') }, { value: 'yes', label: T('نعم', 'Yes') }]} />
            {confirmed === 'yes' && (
              <>
                <PickOne id="process-confirmed-source" label={T('من أكّده (شخص أو مقابلة)', 'Who confirmed it (a person or interview)')} value={confirmedSource} onChange={setConfirmedSource}
                  emptyLabel={T('لا أحد من المصادر', 'None of the sources')} options={people.map((p) => ({ value: p.id, label: p.title, hint: T(...kindWords[p.kind]) }))} />
                <Field label={T('ملاحظة التأكيد', 'Confirmation note')} hint={T('مطلوبة إن لم تختر مصدراً.', 'Needed when no source is chosen.')} htmlFor="process-confirmed-note">
                  <input id="process-confirmed-note" className={inputClass} value={confirmedNote} onChange={(e) => setConfirmedNote(e.target.value)} maxLength={2000} />
                </Field>
              </>
            )}
          </div>
        </div>
        {message && <div className="mt-4"><Notice tone={message.tone}>{message.text}</Notice></div>}
        <button type="submit" className={`${outlineButton} mt-4`} aria-disabled={busy || undefined}><Busy busy={busy}>{null}</Busy>{T('حفظ الإجراء', 'Save the process')}</button>
      </Section>
    </form>
  );
}

function StepSelectionBar({ process, selected, navigate, onClear }: { process: DevProcessDetail; selected: ReadonlySet<string>; navigate: Navigate; onClear: () => void }) {
  const T = useT();
  const { language } = useHqText();
  const count = process.stepList.filter((step) => selected.has(step.id)).length;
  return (
    <div role="status" className="flex flex-wrap items-center gap-3 rounded-xl border border-brand-earth/20 bg-white px-4 py-3">
      <p className="text-base">
        {count
          ? T(`محدد: ${formatNumber(count, language)} خطوة`, `${formatNumber(count, language)} steps selected`)
          : T('انقر خطوة لتعديلها، أو حدد عدة خطوات (⌘ أو Ctrl مع النقر، أو «تحديد منطقة بالسحب») لفتح تذكرة لها. لرسم سهم اسحب من دائرة أحد الصناديق إلى صندوق آخر.', 'Click a step to edit it, or select several (⌘ or Ctrl-click, or “Select an area by dragging”) to open a ticket. To draw an arrow, drag from a box’s dot to another box.')}
      </p>
      {count > 0 && (
        <>
          <HqLink className={count > 1 ? mainButton : outlineButton} navigate={navigate} to={{ name: 'devTicket', id: 'new', ws: process.workspace, targets: [...selected].map((id) => `step:${id}`).join(',') }}>
            <Ticket aria-hidden="true" size={18} />{T('فتح تذكرة للمحدد', 'Open a ticket for the selection')}
          </HqLink>
          <button type="button" className={outlineButton} onClick={onClear}>{T('إلغاء التحديد', 'Clear selection')}</button>
        </>
      )}
    </div>
  );
}

function StepCanvas({ source, process, pictures, selected, onSelect, onEdge, reload, focusId }: {
  source: HqSource; process: DevProcessDetail; pictures: Record<string, string>; selected: ReadonlySet<string>;
  onSelect: (ids: ReadonlySet<string>) => void; onEdge: (id: string) => void; navigate: Navigate; reload: () => void; focusId: string | null;
}) {
  const T = useT();
  const { language } = useHqText();
  const refusal = useRefusal();
  const [error, setError] = useState<string | null>(null);
  const items = useMemo<CanvasItem[]>(() => process.stepList.map((step) => ({
    id: step.id, x: step.x, y: step.y,
    data: {
      title: step.title,
      tone: step.openTickets > 0 ? 'danger' : 'plain',
      body: (
        <>
          {step.roles.length > 0 && <span className="w-full">{step.roles.join('، ')}</span>}
          <span>{T(`${formatNumber(step.exceptions.length, language)} استثناءات`, `${formatNumber(step.exceptions.length, language)} exceptions`)}</span>
          {step.openTickets > 0 && <span className="font-bold text-[#8E2F22]">{T(`${formatNumber(step.openTickets, language)} تذاكر مفتوحة`, `${formatNumber(step.openTickets, language)} open tickets`)}</span>}
        </>
      ),
      pictures: step.screens.length > 0 ? step.screens.slice(0, 3).map((screen) => <ScreenPicture key={screen.key} screen={screen} link={screen.picture ? pictures[screen.picture.path] : undefined} />) : undefined,
    },
  })), [process.stepList, pictures, language]); // eslint-disable-line react-hooks/exhaustive-deps
  const run = (work: Promise<unknown>) => { setError(null); void work.then(reload, (e) => { setError(refusal(e)); reload(); }); };
  return (
    <div className="space-y-2">
      {error && <Notice tone="danger">{error}</Notice>}
      <Canvas
        label={T(`خطوات ${process.title}`, `Steps of ${process.title}`)}
        items={items}
        edges={process.edges}
        selected={selected}
        canConnect
        onSelect={(ids) => onSelect(new Set(ids))}
        onMoved={(moved) => { setError(null); void placeItems(source, moved.map((m) => ({ kind: 'step' as const, ...m }))).catch((e) => setError(refusal(e))); }}
        onConnect={(from, to) => run(saveEdge(source, from, to))}
        onEdgeClick={onEdge}
        focusId={focusId}
      />
    </div>
  );
}

function EdgePanel({ source, process, edgeId, onDone, onClose }: { source: HqSource; process: DevProcessDetail; edgeId: string; onDone: () => void; onClose: () => void }) {
  const T = useT();
  const refusal = useRefusal();
  const found = process.edges.find((e) => e.id === edgeId);
  const [label, setLabel] = useState(found?.label ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!found) return null;
  const from = process.stepList.find((s) => s.id === found.from)?.title;
  const to = process.stepList.find((s) => s.id === found.to)?.title;
  const act = async (work: () => Promise<unknown>) => {
    setBusy(true); setError(null);
    try { await work(); onDone(); } catch (e) { setError(refusal(e)); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-3 rounded-xl border border-brand-earth/20 bg-white p-4">
      <div className="flex items-start justify-between gap-2">
        <p className="text-base font-bold">{T(`سهم: ${from} ← ${to}`, `Arrow: ${from} → ${to}`)}</p>
        <button type="button" className={quietButton} onClick={onClose} aria-label={T('إغلاق', 'Close')}><X aria-hidden="true" size={18} /></button>
      </div>
      <Field label={T('وصف السهم (مثلاً شرط)', 'Arrow label (for example a condition)')} htmlFor="edge-label"><input id="edge-label" className={inputClass} value={label} onChange={(e) => setLabel(e.target.value)} maxLength={200} /></Field>
      {error && <Notice tone="danger">{error}</Notice>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={outlineButton} disabled={busy} onClick={() => act(() => saveEdge(source, found.from, found.to, label))}>{T('حفظ الوصف', 'Save the label')}</button>
        <ConfirmAction busy={busy} label={<><Trash2 aria-hidden="true" size={18} />{T('حذف السهم', 'Remove the arrow')}</>}
          warning={T('يُحذف السهم بين الخطوتين. لا يمكن التراجع، ويمكن رسمه من جديد.', 'The arrow between the two steps goes. This cannot be undone; you can draw it again.')}
          confirmLabel={T('نعم، احذف السهم', 'Yes, remove the arrow')} onConfirm={() => act(() => deleteEdge(source, found.id))} />
      </div>
    </div>
  );
}

function StepPanel({ source, process, step, extras, pictures, navigate, reload, onDeleted }: {
  source: HqSource; process: DevProcessDetail; step: DevStep; extras: Extras; pictures: Record<string, string>; navigate: Navigate; reload: () => void; onDeleted: () => void;
}) {
  const T = useT();
  const { language } = useHqText();
  const refusal = useRefusal();
  const [title, setTitle] = useState(step.title);
  const [description, setDescription] = useState(step.description);
  const [roles, setRoles] = useState(step.roles.join('\n'));
  const [rules, setRules] = useState(step.rules);
  const [exceptions, setExceptions] = useState(step.exceptions.join('\n'));
  const [addScreen, setAddScreen] = useState('');
  const [addSource, setAddSource] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [message, setMessage] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  useEffect(() => { setMessage(null); }, [step.id]);
  const heading = useRef<HTMLHeadingElement>(null);
  // Beside the board on a wide screen; below it on a narrower one, so bring it into view there.
  useEffect(() => {
    if (typeof window !== 'undefined' && window.innerWidth < 1280 && heading.current) {
      heading.current.scrollIntoView({ block: 'start', behavior: 'smooth' });
      heading.current.focus({ preventScroll: true });
    }
  }, [step.id]);
  const linkedSources = extras.sources.filter((s) => s.links.some((l) => l.kind === 'step' && l.id === step.id));
  const act = async (work: () => Promise<unknown>, done: string) => {
    if (busy) return;
    setBusy(true); setMessage(null);
    try { await work(); setMessage({ tone: 'success', text: done }); reload(); } catch (e) { setMessage({ tone: 'danger', text: refusal(e) }); } finally { setBusy(false); }
  };
  const available = extras.screens.filter((screen) => !step.screens.some((s) => s.key === screen.key));
  return (
    <div className="space-y-4 rounded-2xl border-2 border-brand-copper bg-white p-4" aria-label={T(`الخطوة: ${step.title}`, `Step: ${step.title}`)} role="region">
      <h3 ref={heading} tabIndex={-1} className="text-lg font-bold outline-none">{T('الخطوة المحددة', 'Selected step')}</h3>
      <form className="grid gap-4" noValidate onSubmit={(event) => {
        event.preventDefault();
        void act(() => saveStep(source, { id: step.id, version: step.version, title, description, roles: toLines(roles), rules, exceptions: toLines(exceptions) }), T('حُفظت الخطوة.', 'Step saved.'));
      }}>
        <div className="space-y-4">
          <Field label={T('الاسم', 'Name')} htmlFor="step-title"><input id="step-title" className={inputClass} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} /></Field>
          <Field label={T('ما يحدث في هذه الخطوة', 'What happens in this step')} htmlFor="step-description"><textarea id="step-description" rows={3} className={inputClass} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
          <Field label={T('الأدوار (دور في كل سطر)', 'Roles (one per line)')} htmlFor="step-roles"><textarea id="step-roles" rows={3} className={inputClass} value={roles} onChange={(e) => setRoles(e.target.value)} /></Field>
        </div>
        <div className="space-y-4">
          <Field label={T('القواعد', 'Rules')} htmlFor="step-rules"><textarea id="step-rules" rows={3} className={inputClass} value={rules} onChange={(e) => setRules(e.target.value)} /></Field>
          <Field label={T('الاستثناءات الحقيقية (استثناء في كل سطر)', 'Real exceptions (one per line)')} hint={T('تصبح حالات الاختبار عند تحسين الإجراء.', 'They become the test cases when the process is improved.')} htmlFor="step-exceptions">
            <textarea id="step-exceptions" rows={4} className={inputClass} value={exceptions} onChange={(e) => setExceptions(e.target.value)} />
          </Field>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="submit" className={mainButton} aria-disabled={busy || undefined}><Busy busy={busy}>{null}</Busy>{T('حفظ الخطوة', 'Save the step')}</button>
          <HqLink className={outlineButton} navigate={navigate} to={{ name: 'devTicket', id: 'new', ws: process.workspace, targets: `step:${step.id}` }}><Ticket aria-hidden="true" size={18} />{T('تذكرة لهذه الخطوة', 'Ticket for this step')}</HqLink>
        </div>
      </form>
      {message && <Notice tone={message.tone}>{message.text}</Notice>}

      <div>
        <h4 className="mb-2 text-base font-bold">{T('الشاشات التي تخدم هذه الخطوة', 'Screens this step uses')}</h4>
        {step.screens.length === 0 && <p className="mb-2 text-base text-brand-earth">{T('لم تُربط شاشة بعد.', 'No screen linked yet.')}</p>}
        <ul className="grid gap-3 sm:grid-cols-2">
          {step.screens.map((screen) => (
            <li key={screen.key} className="space-y-2 rounded-xl border border-brand-earth/15 p-2">
              <ScreenPicture screen={screen} link={screen.picture ? pictures[screen.picture.path] : undefined} size="large" />
              <div className="flex items-center justify-between gap-2">
                <span className="text-base font-bold">{screenLabel(screen, language)}</span>
                <button type="button" className={quietButton} disabled={busy} onClick={() => act(() => linkStepScreens(source, step.id, [], [screen.key]), T('أُزيلت الشاشة من الخطوة.', 'Screen unlinked.'))} aria-label={T(`إزالة ${screenLabel(screen, language)}`, `Unlink ${screenLabel(screen, language)}`)}><X aria-hidden="true" size={18} /></button>
              </div>
            </li>
          ))}
        </ul>
        {available.length > 0 && (
          <div className="mt-3 space-y-2">
            <PickOne id="step-add-screen" label={T('ربط شاشة', 'Link a screen')} value={addScreen} onChange={setAddScreen}
              options={available.map((screen) => ({ value: screen.key, label: screenLabel(screen, language), hint: [screen.workspace === process.workspace ? null : screen.workspace, screen.kind === 'view' ? T('نافذة داخل صفحة', 'A view inside a page') : screen.route && `\u2066${screen.route}\u2069`].filter(Boolean).join(' · ') || undefined }))} />
            <button type="button" className={outlineButton} disabled={busy || !addScreen} onClick={() => act(() => linkStepScreens(source, step.id, [addScreen], []), T('رُبطت الشاشة.', 'Screen linked.')).then(() => setAddScreen(''))}><Link2 aria-hidden="true" size={18} />{T('ربط', 'Link')}</button>
          </div>
        )}
      </div>

      <div>
        <h4 className="mb-2 text-base font-bold">{T('مصادر هذه الخطوة', 'Sources of this step')}</h4>
        <ul className="mb-2 space-y-1">
          {linkedSources.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-2">
              <HqLink to={{ name: 'devSource', id: s.id }} navigate={navigate} className="min-h-11 py-2 font-bold underline-offset-4 hover:underline">{s.title}</HqLink>
              <span className="text-sm text-brand-earth">{T(...kindWords[s.kind])}</span>
              <button type="button" className={quietButton} disabled={busy} onClick={() => act(() => unlinkSource(source, s.id, 'step', step.id), T('أُزيل الربط.', 'Link removed.'))} aria-label={T(`إزالة ربط ${s.title}`, `Unlink ${s.title}`)}><X aria-hidden="true" size={18} /></button>
              <LinkNote note={s.links.find((l) => l.kind === 'step' && l.id === step.id)?.note} />
            </li>
          ))}
        </ul>
        <PickOne id="step-add-source" label={T('ربط مصدر', 'Link a source')} value={addSource} onChange={setAddSource}
          options={extras.sources.filter((s) => !linkedSources.includes(s)).map((s) => ({ value: s.id, label: s.title, hint: T(...kindWords[s.kind]) }))} />
        <button type="button" className={`${outlineButton} mt-2`} disabled={busy || !addSource} onClick={() => act(() => linkSource(source, addSource, 'step', step.id), T('رُبط المصدر.', 'Source linked.')).then(() => setAddSource(''))}><Link2 aria-hidden="true" size={18} />{T('ربط', 'Link')}</button>
        <NewLinkedSource source={source} link={{ kind: 'step', id: step.id }} onSaved={reload} />
      </div>

      {!confirmDelete
        ? <button type="button" className={quietButton} onClick={() => setConfirmDelete(true)}><Trash2 aria-hidden="true" size={18} />{T('حذف الخطوة', 'Delete the step')}</button>
        : (
          <div className="space-y-2 rounded-xl p-3" style={dangerStyle} role="alert">
            <p>{T('تُحذف الخطوة وأسهمها وروابطها، وتُزال من التذاكر. لا يمكن التراجع.', 'The step, its arrows and links go, and it leaves its tickets. This cannot be undone.')}</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={`${dangerButton} border border-[#8E2F22]`} disabled={busy} onClick={async () => { setBusy(true); try { await deleteStep(source, step.id); onDeleted(); } catch (e) { setMessage({ tone: 'danger', text: refusal(e) }); setBusy(false); } }}>{T('نعم، احذف الخطوة', 'Yes, delete the step')}</button>
              <button type="button" className={outlineButton} onClick={() => setConfirmDelete(false)}>{T('إبقاء الخطوة', 'Keep the step')}</button>
            </div>
          </div>
        )}
    </div>
  );
}

function NewStep({ source, process, onSaved }: { source: HqSource; process: DevProcessDetail; onSaved: () => void }) {
  const T = useT();
  const refusal = useRefusal();
  const last = process.stepList[process.stepList.length - 1];
  const [title, setTitle] = useState('');
  const [after, setAfter] = useState(last?.id ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setAfter(last?.id ?? ''); }, [last?.id]);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true); setError(null);
    try {
      const before = process.stepList.find((s) => s.id === after);
      await saveStep(source, { processId: process.id, title, ...(after ? { after } : {}), ...(before && before.x !== null && before.y !== null ? { x: before.x + 320, y: before.y } : {}) });
      setTitle('');
      onSaved();
    } catch (e) {
      setError(refusal(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="space-y-3 rounded-xl border border-brand-earth/15 p-4" noValidate>
      <Field label={T('خطوة جديدة', 'New step')} htmlFor="new-step-title"><input id="new-step-title" className={inputClass} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} /></Field>
      {process.stepList.length > 0 && (
        <PickOne id="new-step-after" label={T('تأتي بعد', 'Comes after')} value={after} onChange={setAfter} emptyLabel={T('لا شيء (بداية جديدة)', 'Nothing (a new start)')}
          options={process.stepList.map((s) => ({ value: s.id, label: s.title }))} />
      )}
      {error && <Notice tone="danger">{error}</Notice>}
      <button type="submit" className={outlineButton} disabled={busy}><Busy busy={busy}><Plus aria-hidden="true" size={18} /></Busy>{T('إضافة الخطوة', 'Add the step')}</button>
    </form>
  );
}

function StepList({ process, selected, onSelect }: { process: DevProcessDetail; selected: ReadonlySet<string>; onSelect: (ids: ReadonlySet<string>) => void }) {
  const T = useT();
  const { language } = useHqText();
  if (!process.stepList.length) return null;
  return (
    <div>
      <h3 className="mb-2 text-base font-bold">{T('قائمة الخطوات', 'Step list')}</h3>
      <ol className="divide-y divide-brand-earth/10">
        {process.stepList.map((step, index) => (
          <li key={step.id} className="flex flex-wrap items-center gap-3 py-2">
            <input id={`step-pick-${step.id}`} type="checkbox" className="h-6 w-6 accent-[#6B4226]" checked={selected.has(step.id)} onChange={(event) => {
              const next = new Set(selected);
              if (event.target.checked) next.add(step.id); else next.delete(step.id);
              onSelect(next);
            }} />
            <label htmlFor={`step-pick-${step.id}`} className="min-h-11 flex-1 py-2 text-base">
              <span className="font-bold">{formatNumber(index + 1, language)}. {step.title}</span>
              {step.roles.length > 0 && <span className="ms-2 text-sm text-brand-earth">{step.roles.join('، ')}</span>}
            </label>
            <span className="text-sm text-brand-earth">{T(`${formatNumber(step.screens.length, language)} شاشات · ${formatNumber(step.exceptions.length, language)} استثناءات`, `${formatNumber(step.screens.length, language)} screens · ${formatNumber(step.exceptions.length, language)} exceptions`)}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Linked({ source, process, extras, navigate, reload }: { source: HqSource; process: DevProcessDetail; extras: Extras; navigate: Navigate; reload: () => void }) {
  const T = useT();
  const refusal = useRefusal();
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const direct = new Set(extras.sources.filter((s) => s.links.some((l) => l.kind === 'process' && l.id === process.id)).map((s) => s.id));
  const act = async (work: () => Promise<unknown>) => {
    setBusy(true); setError(null);
    try { await work(); setPick(''); reload(); } catch (e) { setError(refusal(e)); } finally { setBusy(false); }
  };
  return (
    <Section title={T('المصادر', 'Sources')}>
      {process.sourceList.length === 0 && <p className="mb-2 text-base text-brand-earth">{T('لا مصادر بعد. الإجراء الذي لا مصدر له ولا تأكيد لا يُعتمد عليه.', 'No sources yet. A process with neither sources nor a confirmation is not trusted.')}</p>}
      <ul className="mb-3 space-y-1">
        {process.sourceList.map((s) => (
          <li key={s.id} className="flex flex-wrap items-center gap-2">
            <HqLink to={{ name: 'devSource', id: s.id }} navigate={navigate} className="min-h-11 py-2 font-bold underline-offset-4 hover:underline">{s.title}</HqLink>
            <span className="text-sm text-brand-earth">{T(...kindWords[s.kind])}{!direct.has(s.id) ? T(' · عبر خطوة', ' · through a step') : ''}</span>
            {direct.has(s.id) && <button type="button" className={quietButton} disabled={busy} onClick={() => act(() => unlinkSource(source, s.id, 'process', process.id))} aria-label={T(`إزالة ربط ${s.title}`, `Unlink ${s.title}`)}><X aria-hidden="true" size={18} /></button>}
            <LinkNote note={s.links.find((l) => l.kind === 'process' && l.id === process.id)?.note} />
          </li>
        ))}
      </ul>
      <PickOne id="process-add-source" label={T('ربط مصدر بالإجراء', 'Link a source to the process')} value={pick} onChange={setPick}
        options={extras.sources.filter((s) => !direct.has(s.id)).map((s) => ({ value: s.id, label: s.title, hint: T(...kindWords[s.kind]) }))} />
      {error && <div className="mt-2"><Notice tone="danger">{error}</Notice></div>}
      <button type="button" className={`${outlineButton} mt-2`} disabled={busy || !pick} onClick={() => act(() => linkSource(source, pick, 'process', process.id))}><Link2 aria-hidden="true" size={18} />{T('ربط', 'Link')}</button>
      <NewLinkedSource source={source} link={{ kind: 'process', id: process.id }} onSaved={reload} />
    </Section>
  );
}

function DeleteProcess({ source, process, navigate }: { source: HqSource; process: DevProcessDetail; navigate: Navigate }) {
  const T = useT();
  const refusal = useRefusal();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!asking) return <button type="button" className={quietButton} onClick={() => setAsking(true)}><Trash2 aria-hidden="true" size={18} />{T('حذف الإجراء', 'Delete the process')}</button>;
  return (
    <div className="space-y-2 rounded-xl p-4" style={dangerStyle} role="alert">
      <p>{T('يُحذف الإجراء وفروعه وخطواته. تبقى التذاكر دون هذا الربط. لا يمكن التراجع.', 'The process, its subprocesses and steps go. Tickets stay, without this link. This cannot be undone.')}</p>
      {error && <p>{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={`${dangerButton} border border-[#8E2F22]`} disabled={busy} onClick={async () => {
          setBusy(true);
          try { await deleteProcess(source, process.id); navigate({ name: 'dev', ws: process.workspace }); } catch (e) { setError(refusal(e)); setBusy(false); }
        }}>{T('نعم، احذف الإجراء', 'Yes, delete the process')}</button>
        <button type="button" className={outlineButton} onClick={() => setAsking(false)}>{T('إبقاء الإجراء', 'Keep the process')}</button>
      </div>
    </div>
  );
}

/** Why a source is linked here, when whoever linked it (often Claude) wrote it down. */
function LinkNote({ note }: { note?: string }) {
  if (!note) return null;
  return <p className="w-full whitespace-pre-wrap ps-1 text-sm leading-6 text-brand-earth" dir="auto">{note}</p>;
}

/** A new source made where it is needed, already linked to this process or step. */
function NewLinkedSource({ source, link, onSaved }: { source: HqSource; link: { kind: 'process' | 'step'; id: string }; onSaved: () => void }) {
  const T = useT();
  const refusal = useRefusal();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<SourceKind>('person');
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!open) return <button type="button" className={`${quietButton} mt-2`} onClick={() => setOpen(true)}><Plus aria-hidden="true" size={18} />{T('مصدر جديد هنا', 'A new source here')}</button>;
  const fieldId = `new-source-${link.kind}-${link.id}`;
  return (
    <form className="mt-3 space-y-3 rounded-xl border border-brand-earth/15 p-3" noValidate onSubmit={async (event) => {
      event.preventDefault();
      setBusy(true); setError(null);
      try {
        await saveSource(source, { kind, title, links: [link] });
        setTitle(''); setOpen(false); onSaved();
      } catch (e) { setError(refusal(e)); } finally { setBusy(false); }
    }}>
      <Choices label={T('نوع المصدر', 'Kind of source')} value={kind} onChange={setKind} options={SOURCE_KINDS.filter((k) => k !== 'link').map((value) => ({ value, label: T(...kindWords[value]) }))} />
      <Field label={T('العنوان', 'Title')} hint={T('التفاصيل والملفات والموافقة في صفحة المصدر بعد الإضافة.', 'Details, files and consent go on the source’s page afterwards.')} htmlFor={fieldId}>
        <input id={fieldId} className={inputClass} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} />
      </Field>
      {error && <Notice tone="danger">{error}</Notice>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={outlineButton} disabled={busy}><Busy busy={busy}>{null}</Busy>{T('إضافة وربط', 'Add and link')}</button>
        <button type="button" className={outlineButton} onClick={() => setOpen(false)}>{T('إلغاء', 'Cancel')}</button>
      </div>
    </form>
  );
}

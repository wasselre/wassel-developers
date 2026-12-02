// One flow of the Wassel map, read top to bottom like the trial pages: what it covers, where it starts and ends and what
// it hands off, its records and their states, its stations, the coverage of the business steps, and its open questions.
// Everything is edited in place, one editor at a time; Claude writes the same things through the connection.
import { Clock, Route } from 'lucide-react';
import { useEffect, useState } from 'react';
import { loadBoard, loadWorkspaces } from '../../../data/dev';
import {
  FLOW_STAGES, deleteFlow, deleteQuestion, deleteRecord, loadFlow, loadFlows, saveFlow, saveQuestion, saveRecord, setFlowStage,
  type FlowDetail, type FlowPoint, type FlowQuestion, type FlowRecord, type FlowStage,
} from '../../../data/flows';
import type { HqSource } from '../../../data/hq';
import { useHqText } from '../../../hqI18n';
import { formatNumber } from '../../../i18n';
import { HqLink, type Navigate } from '../routes';
import { Busy, Chip, Choices, Empty, Loaded, Notice, PageTitle, TextField, card, mainButton, outlineButton, quietButton, useLoad } from '../ui';
import { ConfirmAction, PickOne, formatDate, useT } from '../dev/devUi';
import { FlowPageContext, useFlowPage, type FlowPageState, type StepOption } from './flowContext';
import {
  EditorProvider, ExecutorChip, FlowStageChip, RowsEditor, ToggleChips, executorHint, executorWords, flowStageMeaning, flowStageWords, useDraft,
  useEditor, useFlowRefusal,
} from './flowsUi';
import StationCard, { Row, StationForm, stepLabel } from './StationCard';

export default function FlowPage({ source, id, station, navigate }: { source: HqSource; id: string; station?: string; navigate: Navigate }) {
  const T = useT();
  const [state, reload, , refresh] = useLoad(() => Promise.all([loadFlow(source, id), loadWorkspaces(source)]).then(([flow, spaces]) => ({ flow, spaces })), [source, id]);
  return (
    <Loaded state={state} onRetry={reload} missing={(
      <Empty heading="h1" title={T('لم يعد هذا التدفق موجوداً', 'This flow no longer exists')} hint={T('ربما حُذف. التدفقات الأخرى في خريطة وصل.', 'It may have been deleted. The other flows are on the Wassel map.')}
        action={<HqLink to={{ name: 'dev' }} navigate={navigate} className={mainButton}>{T('افتح مساحة التطوير', 'Open the development space')}</HqLink>} />
    )}>
      {({ flow, spaces }) => {
        const space = spaces.find((w) => w.key === flow.workspace);
        return (
          <EditorProvider>
            <FlowView source={source} flow={flow} workspaceName={space ? T(space.nameAr, space.nameEn) : flow.workspace} refresh={refresh} navigate={navigate} focusStation={station} />
          </EditorProvider>
        );
      }}
    </Loaded>
  );
}

function FlowView({ source, flow, workspaceName, refresh, navigate, focusStation }: {
  source: HqSource; flow: FlowDetail; workspaceName: string; refresh: () => void; navigate: Navigate; focusStation?: string;
}) {
  const T = useT();
  const { language } = useHqText();
  const [board] = useLoad(() => loadBoard(source, flow.workspace), [source, flow.workspace]);
  const [others] = useLoad(() => loadFlows(source, flow.workspace), [source, flow.workspace]);
  const steps: StepOption[] | null = board.kind === 'ready' ? board.data.steps.filter((s) => s.kind !== 'note').map((s) => {
    const p = board.data.processes.find((x) => x.id === s.processId);
    return { value: s.id, label: s.title, hint: p?.title ?? '', processId: s.processId };
  }) : null;
  const ctx: FlowPageState = {
    source, flow, refresh, navigate, steps,
    processes: board.kind === 'ready' ? board.data.processes.map((p) => ({ id: p.id, title: p.title })) : null,
    otherFlows: others.kind === 'ready' ? others.data.flows.filter((f) => f.id !== flow.id).map((f) => ({ id: f.id, title: f.title })) : null,
  };
  const n = (v: number) => formatNumber(v, language);
  const addStation = useEditor('station-new');
  const editFlow = useEditor('flow');
  useEffect(() => {
    if (!focusStation) return;
    const node = document.getElementById(`station-${focusStation}`);
    node?.scrollIntoView?.({ block: 'start' });
    node?.focus?.({ preventScroll: true });
  }, [focusStation]);
  const goTo = (stationId: string) => {
    const node = document.getElementById(`station-${stationId}`);
    node?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    node?.focus?.({ preventScroll: true });
  };
  const unconfirmed = flow.coverage.filter((p) => !p.confirmed);
  const counts = (e: 'user' | 'system' | 'external') => flow.strip.filter((s) => s.executor === e).length;
  return (
    <FlowPageContext.Provider value={ctx}>
      <div className="space-y-6">
        <HqLink to={{ name: 'dev', ws: flow.workspace, tab: 'map' }} navigate={navigate} className="inline-flex min-h-11 items-center gap-1 text-sm font-bold text-brand-earth underline-offset-4 hover:underline sm:min-h-10">
          <span aria-hidden="true">→</span>{T(`خريطة وصل · ${workspaceName}`, `Wassel map · ${workspaceName}`)}
        </HqLink>
        <PageTitle title={flow.title} actions={!editFlow.isOpen ? <button type="button" className={outlineButton} onClick={editFlow.open}>{T('عدّل التدفق', 'Edit the flow')}</button> : undefined} />
        {editFlow.isOpen ? <FlowForm onDone={editFlow.close} /> : (
          <div className="space-y-3">
            {flow.summary && <p className="max-w-3xl whitespace-pre-line text-base leading-8">{flow.summary}</p>}
            <div className="flex flex-wrap items-center gap-2">
              <StageControl />
              {unconfirmed.length > 0 && <Chip tone="danger">{T(`لم يؤكدها مشغّل حقيقي بعد: ${unconfirmed.map((p) => p.title).join('، ')}`, `Not confirmed by an operator yet: ${unconfirmed.map((p) => p.title).join(', ')}`)}</Chip>}
            </div>
            <p className="text-base">
              <span className="font-bold text-brand-earth">{T('يغطي: ', 'Covers: ')}</span>
              {flow.processes.length === 0 ? T('لا عمليات بعد. عدّل التدفق لتختارها.', 'No processes yet. Edit the flow to choose them.') : flow.processes.map((p, i) => (
                <span key={p.id}>{i > 0 && '، '}<HqLink to={{ name: 'devProcess', id: p.id }} navigate={navigate} className="font-bold underline-offset-4 hover:underline">{p.title}</HqLink></span>
              ))}
            </p>
            {flow.touches.length > 0 && <p className="text-sm text-brand-earth">{T('وتلمس محطاته أيضاً: ', 'Its stations also touch: ')}{flow.touches.map((p) => p.title).join('، ')}</p>}
          </div>
        )}

        <dl className="grid grid-cols-2 gap-2 lg:grid-cols-4">
          {[
            [T('محطات', 'Stations'), n(flow.strip.length), T(`${n(counts('user'))} مستخدم · ${n(counts('system'))} نظام · ${n(counts('external'))} خارجي`, `${n(counts('user'))} user · ${n(counts('system'))} system · ${n(counts('external'))} external`)],
            [T('خطوات مغطّاة', 'Steps covered'), `${n(flow.coverageCounts.covered)} / ${n(flow.coverageCounts.total)}`, T('من العمليات التي يغطيها', 'of the processes it covers')],
            [T('حقول', 'Fields'), n(flow.fieldCounts.total), T(`${n(flow.fieldCounts.required)} مطلوب · ${n(flow.fieldCounts.conditional)} بشرط · ${n(flow.fieldCounts.optional)} اختياري`, `${n(flow.fieldCounts.required)} required · ${n(flow.fieldCounts.conditional)} conditional · ${n(flow.fieldCounts.optional)} optional`)],
            [T('أسئلة مفتوحة', 'Open questions'), n(flow.questionCounts.open), T(`من ${n(flow.questionCounts.total)}`, `of ${n(flow.questionCounts.total)}`)],
          ].map(([label, value, hint]) => (
            <div key={label} className={`${card} px-3 py-2`}>
              <dt className="text-sm text-brand-earth">{label}</dt>
              <dd className="text-xl font-bold leading-8 tabular-nums"><bdi>{value}</bdi></dd>
              <dd className="text-sm text-brand-earth">{hint}</dd>
            </div>
          ))}
        </dl>

        <section className={`${card} space-y-4 p-4 sm:p-5`} aria-labelledby="flow-course">
          <h2 id="flow-course" className="text-xl font-bold leading-8">{T('مجرى التدفق', 'The flow')}</h2>
          <Points label={T('يبدأ من', 'Starts')} points={flow.starts} />
          <Points label={T('ينتهي بـ', 'Ends')} points={flow.ends} />
          <Points label={T('يسلّم إلى', 'Hands off to')} points={flow.handoffs} />
          {flow.handedFrom.length > 0 && (
            <Row label={T('يُسلَّم إليه من', 'Handed from')}>
              <ul>{flow.handedFrom.map((h, i) => <li key={i}><HqLink to={{ name: 'devFlow', id: h.flowId }} navigate={navigate} className="font-bold underline-offset-4 hover:underline">{h.flowTitle}</HqLink>{h.text && `: ${h.text}`}</li>)}</ul>
            </Row>
          )}
          {flow.strip.length > 0 && (
            <ol className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-2" aria-label={T('المحطات بالترتيب', 'Stations in order')}>
              {flow.strip.map((s) => (
                <li key={s.id}>
                  <button type="button" onClick={() => goTo(s.id)} className="flex h-full min-h-11 w-full flex-col items-start gap-1 rounded-xl border border-brand-earth/20 bg-white p-2.5 text-start focus-visible:outline-2 focus-visible:outline-brand-earth hover:bg-brand-cream">
                    <span className="text-sm font-bold text-brand-earth"><bdi>{n(s.number)}</bdi></span>
                    <span className="font-bold leading-6">{s.title}</span>
                    <ExecutorChip executor={s.executor} />
                  </button>
                </li>
              ))}
            </ol>
          )}
          <ul className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-brand-earth" aria-label={T('أنواع المنفّذ', 'Who carries a station out')}>
            {(['user', 'system', 'external'] as const).map((e) => <li key={e}><span className="font-bold">{T(...executorWords[e])}</span>: {T(...executorHint[e])}</li>)}
          </ul>
          {flow.roles.length > 0 && <Row label={T('الأدوار', 'Roles')}>{flow.roles.join('، ')}</Row>}
          <Records />
          <Settings />
        </section>

        <section className="space-y-3" aria-labelledby="flow-stations">
          <h2 id="flow-stations" className="text-xl font-bold leading-8">{T('المحطات', 'Stations')}</h2>
          <p className="max-w-3xl text-base leading-7 text-brand-earth">{T('المحطة جزء من العمل ينفّذه مستخدم النظام في مكان واحد من وصل، أو ينفّذه النظام وحده، أو طرف خارجي. الحقل معلومة واحدة تُدخل داخل المحطة، ولكل حقل سبب من الخريطة أو يُعلَّم «اقتراح بلا مصدر».', 'A station is a piece of work a system user does in one place in Wassel, or the system does on its own, or an external party does. A field is one piece of information entered in a station; each has a reason from the map or is marked a proposal.')}</p>
          {flow.stations.length === 0 && !addStation.isOpen && (
            <Empty title={T('لا محطات بعد', 'No stations yet')} hint={T('أضف المحطة الأولى، أو اطلب من Claude أن يكتب التدفق من خريطة الأعمال.', 'Add the first station, or ask Claude to draft the flow from the business map.')}
              icon={<Route aria-hidden="true" className="mx-auto text-brand-copper" size={24} />} />
          )}
          {flow.stations.map((s, i) => <StationCard key={s.id} station={s} index={i} count={flow.stations.length} />)}
          {addStation.isOpen
            ? <div className={`${card} p-4`}><StationForm onDone={addStation.close} /></div>
            : <button type="button" className={editFlow.anyOpen ? outlineButton : mainButton} onClick={addStation.open}>{T('أضف محطة', 'Add a station')}</button>}
        </section>

        <Coverage />
        <Questions />

        <section className={`${card} space-y-2 p-4 sm:p-5`} aria-labelledby="flow-delete">
          <h2 id="flow-delete" className="text-lg font-bold">{T('حذف التدفق', 'Delete the flow')}</h2>
          <p className="text-sm text-brand-earth">{T(`أنشأه ${flow.createdByEmail ?? '—'} · آخر تغيير ${formatDate(flow.updatedAt, language)}`, `Created by ${flow.createdByEmail ?? '—'} · last changed ${formatDate(flow.updatedAt, language)}`)}</p>
          <DeleteFlow />
        </section>
      </div>
    </FlowPageContext.Provider>
  );
}

/** The flow's stage: the work stages after the map (owner decision 2026-12-02). */
function StageControl() {
  const T = useT();
  const { source, flow, refresh } = useFlowPage();
  const refusal = useFlowRefusal();
  const editor = useEditor('stage');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!editor.isOpen) return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <FlowStageChip stage={flow.stage} />
      <button type="button" className={quietButton} onClick={editor.open}>{T('غيّر المرحلة', 'Change the stage')}</button>
    </span>
  );
  const set = async (stage: FlowStage) => {
    setBusy(true); setError(null);
    try { await setFlowStage(source, flow.id, stage, flow.version); editor.close(); refresh(); } catch (e) { setError(refusal(e)); } finally { setBusy(false); }
  };
  return (
    <div className={`${card} w-full space-y-2 p-3`}>
      {error && <Notice tone="danger">{error}</Notice>}
      <Choices label={T('مرحلة التدفق', 'The flow’s stage')} value={flow.stage} disabled={busy} onChange={(stage) => void set(stage)} options={FLOW_STAGES.map((s) => ({ value: s, label: T(...flowStageWords[s]) }))} />
      <p className="text-sm text-brand-earth">{T(...flowStageMeaning[flow.stage])}</p>
      <button type="button" className={quietButton} onClick={() => editor.close()}>{T('إغلاق', 'Close')}</button>
    </div>
  );
}

function Points({ label, points }: { label: string; points: FlowPoint[] }) {
  const T = useT();
  const { navigate } = useFlowPage();
  if (points.length === 0) return <Row label={label}><span className="text-brand-earth">{T('لم يُكتب بعد.', 'Not written yet.')}</span></Row>;
  const gone = T('(خطوة حُذفت من الخريطة)', '(step removed from the map)');
  return (
    <Row label={label}>
      <ul className="space-y-1">
        {points.map((p, i) => (
          <li key={i}>
            {p.text}
            {p.flowId && p.flowTitle && <> · <HqLink to={{ name: 'devFlow', id: p.flowId }} navigate={navigate} className="font-bold underline-offset-4 hover:underline">{p.flowTitle}</HqLink></>}
            {p.stepId && <span className="block text-sm text-brand-earth">{T('في الخريطة: ', 'On the map: ')}{stepLabel(p, gone)}</span>}
          </li>
        ))}
      </ul>
    </Row>
  );
}

type PointDraft = { text: string; stepId: string; flowId: string };
type FlowDraft = { title: string; summary: string; processIds: string[]; starts: PointDraft[]; ends: PointDraft[]; handoffs: PointDraft[]; settings: { name: string; detail: string }[] };

function FlowForm({ onDone }: { onDone: () => void }) {
  const T = useT();
  const { source, flow, steps, processes, otherFlows, refresh } = useFlowPage();
  const refusal = useFlowRefusal();
  const toDraft = (p: FlowPoint): PointDraft => ({ text: p.text, stepId: p.stepId ?? '', flowId: p.flowId ?? '' });
  const [d, setD] = useDraft<FlowDraft>('flow', () => ({
    title: flow.title, summary: flow.summary, processIds: flow.processes.map((p) => p.id),
    starts: flow.starts.map(toDraft), ends: flow.ends.map(toDraft), handoffs: flow.handoffs.map(toDraft), settings: flow.settings.map((s) => ({ ...s })),
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const points = (rows: PointDraft[], withFlow: boolean) => rows.map((r) => ({ text: r.text.trim(), ...(r.stepId ? { stepId: r.stepId } : {}), ...(withFlow && r.flowId ? { flowId: r.flowId } : {}) }));
  const save = async () => {
    if (d.title.trim().length < 2) { setError(T('اكتب اسم التدفق (حرفان على الأقل).', 'Write the flow’s name (at least 2 characters).')); return; }
    if ([...d.starts, ...d.ends, ...d.handoffs].some((r) => !r.text.trim())) { setError(T('اكتب نص كل سطر في البدايات والنهايات وما يسلّمه، أو احذفه.', 'Write each start, end and handoff, or remove the line.')); return; }
    if (d.settings.some((s) => !s.name.trim())) { setError(T('اكتب اسم كل إعداد، أو احذف السطر.', 'Write each setting’s name, or remove the line.')); return; }
    setBusy(true); setError(null);
    try {
      await saveFlow(source, {
        id: flow.id, version: flow.version, title: d.title.trim(), summary: d.summary.trim(), processIds: d.processIds,
        starts: points(d.starts, true), ends: points(d.ends, false), handoffs: points(d.handoffs, true),
        settings: d.settings.map((s) => ({ name: s.name.trim(), detail: s.detail.trim() })),
      });
      onDone(); refresh();
    } catch (e) { setError(refusal(e)); setBusy(false); }
  };
  const flowOptions = (otherFlows ?? []).map((f) => ({ value: f.id, label: f.title }));
  const pointRow = (prefix: string, withFlow: boolean) => (row: PointDraft, set: (row: PointDraft) => void, i: number) => (
    <>
      <TextField id={`${prefix}-${i}`} label={T('ماذا', 'What')} value={row.text} onChange={(text) => set({ ...row, text })} />
      {withFlow && flowOptions.length > 0 && <PickOne id={`${prefix}-${i}-flow`} label={T('التدفق (اختياري)', 'The flow (optional)')} value={row.flowId} options={flowOptions} emptyLabel={T('بلا تدفق', 'No flow')} onChange={(flowId) => set({ ...row, flowId })} />}
      {steps && <PickOne id={`${prefix}-${i}-step`} label={T('الخطوة في الخريطة (اختياري)', 'The step on the map (optional)')} value={row.stepId} options={steps} emptyLabel={T('بلا خطوة', 'No step')} onChange={(stepId) => set({ ...row, stepId })} />}
    </>
  );
  return (
    <form className={`${card} space-y-4 border-2 border-brand-copper/60 p-4 sm:p-5`} onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <h2 className="text-lg font-bold">{T('تعديل التدفق', 'Edit the flow')}</h2>
      {error && <Notice tone="danger">{error}</Notice>}
      <TextField id="flow-title" label={T('اسم التدفق', 'Flow name')} value={d.title} onChange={(title) => setD({ ...d, title })} />
      <TextField id="flow-summary" label={T('ما يفعله التدفق', 'What the flow does')} value={d.summary} onChange={(summary) => setD({ ...d, summary })} multiline />
      {processes
        ? <ToggleChips label={T('العمليات التي يغطيها', 'Processes it covers')} options={processes.map((p) => ({ value: p.id, label: p.title }))} value={d.processIds} onChange={(processIds) => setD({ ...d, processIds })} />
        : <p className="text-sm text-brand-earth">{T('تُحمَّل عمليات الخريطة…', 'Loading the map’s processes…')}</p>}
      <RowsEditor label={T('يبدأ من (قد تكون أكثر من بداية)', 'Starts (there can be several)')} rows={d.starts} onChange={(starts) => setD({ ...d, starts })} blank={() => ({ text: '', stepId: '', flowId: '' })} addLabel={T('أضف بداية', 'Add a start')} render={pointRow('start', true)} />
      <RowsEditor label={T('ينتهي بـ', 'Ends')} rows={d.ends} onChange={(ends) => setD({ ...d, ends })} blank={() => ({ text: '', stepId: '', flowId: '' })} addLabel={T('أضف نهاية', 'Add an end')} render={pointRow('end', false)} />
      <RowsEditor label={T('يسلّم إلى', 'Hands off to')} rows={d.handoffs} onChange={(handoffs) => setD({ ...d, handoffs })} blank={() => ({ text: '', stepId: '', flowId: '' })} addLabel={T('أضف ما يسلّمه', 'Add a handoff')} render={pointRow('handoff', true)} />
      <RowsEditor label={T('الإعدادات التي يحتاجها من الشركة', 'Company settings it needs')} rows={d.settings} onChange={(settings) => setD({ ...d, settings })} blank={() => ({ name: '', detail: '' })} addLabel={T('أضف إعداداً', 'Add a setting')}
        render={(row, set, i) => (
          <div className="grid gap-2 sm:grid-cols-2">
            <TextField id={`setting-${i}`} label={T('الإعداد', 'Setting')} hint={T('مثال: قائمة الخدمات', 'For example: the list of services')} value={row.name} onChange={(name) => set({ ...row, name })} />
            <TextField id={`setting-${i}-detail`} label={T('تفصيل (اختياري)', 'Detail (optional)')} value={row.detail} onChange={(detail) => set({ ...row, detail })} />
          </div>
        )} />
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={mainButton} disabled={busy}><Busy busy={busy}>{null}</Busy>{T('احفظ التدفق', 'Save the flow')}</button>
        <button type="button" className={quietButton} onClick={() => onDone()}>{T('إلغاء', 'Cancel')}</button>
      </div>
    </form>
  );
}

/** Records the flow creates or changes, with their states on their lines; time-moved states say their rule. */
function Records() {
  const T = useT();
  const { flow } = useFlowPage();
  const add = useEditor('record-new');
  return (
    <div className="space-y-3">
      <h3 className="text-lg font-bold">{T('السجلات وحالاتها', 'Records and their states')}</h3>
      {flow.records.length === 0 && !add.isOpen && <p className="text-base text-brand-earth">{T('لا سجلات بعد: ما الذي ينشئه التدفق أو يغيّره؟', 'No records yet: what does the flow create or change?')}</p>}
      {flow.records.map((r) => <RecordView key={r.id} record={r} />)}
      {add.isOpen ? <RecordForm onDone={add.close} /> : <button type="button" className={outlineButton} onClick={add.open}>{T('أضف سجلاً', 'Add a record')}</button>}
    </div>
  );
}

function RecordView({ record }: { record: FlowRecord }) {
  const T = useT();
  const { navigate } = useFlowPage();
  const edit = useEditor(`record:${record.id}`);
  if (edit.isOpen) return <RecordForm record={record} onDone={edit.close} />;
  const lines = [...new Set(record.states.map((s) => s.line))];
  return (
    <div className="space-y-2 rounded-xl border border-brand-earth/20 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-base"><span className="text-brand-earth">{record.action === 'creates' ? T('ينشئ: ', 'Creates: ') : T('يغيّر: ', 'Changes: ')}</span><span className="font-bold">{record.name}</span>
          {record.itemName && <span className="text-brand-earth">{T(` · عناصره: ${record.itemName}، ولكلٍّ منها حالاتها`, ` · its items: ${record.itemName}, each with its own states`)}</span>}</p>
        <button type="button" className={quietButton} onClick={edit.open} aria-label={T(`عدّل السجل «${record.name}»`, `Edit the record “${record.name}”`)}>{T('تعديل', 'Edit')}</button>
      </div>
      {record.note && <p className="text-sm text-brand-earth">{record.note}</p>}
      {lines.map((line) => (
        <div key={line} className="space-y-1">
          {line && <p className="text-sm font-bold text-brand-earth">{line}</p>}
          <ol className="flex flex-wrap items-center gap-1.5">
            {record.states.filter((s) => s.line === line).map((s, i) => (
              <li key={s.id} className="flex items-center gap-1.5">
                {i > 0 && <span aria-hidden="true" className="text-brand-earth">←</span>}
                <span className={`inline-flex min-h-8 items-center gap-1 rounded-lg border px-2.5 text-sm ${s.open ? 'border-dashed border-[#8E2F22] text-[#8E2F22]' : 'border-brand-earth/25'} bg-white`}>
                  {s.by === 'time' && <Clock aria-hidden="true" size={14} />}
                  <span className="font-bold">{s.name}</span>
                  {s.scope === 'record' && record.itemName && <span className="text-brand-earth">{T('(السجل كله)', '(whole record)')}</span>}
                  {s.by === 'time' && s.timeRule && <span className="text-brand-earth">: {s.timeRule}</span>}
                  {s.open && <span>{T(' · سؤال مفتوح', ' · open question')}</span>}
                </span>
              </li>
            ))}
          </ol>
        </div>
      ))}
      {record.states.some((s) => s.by === 'time') && <p className="text-sm text-brand-earth">{T('الحالة بعلامة الساعة يغيّرها الوقت لا شخص.', 'A state with the clock is moved by time, not by a person.')}</p>}
      {record.readBy.length > 0 && (
        <p className="text-sm text-brand-earth">{T('تقرأه: ', 'Read by: ')}{record.readBy.map((x, i) => (
          <span key={x.stationId}>{i > 0 && '، '}<HqLink to={{ name: 'devFlow', id: x.flowId, station: x.stationId }} navigate={navigate} className="font-bold underline-offset-4 hover:underline">{`${x.flowTitle} · ${x.number}. ${x.station}`}</HqLink></span>
        ))}</p>
      )}
    </div>
  );
}

type StateDraft = { id?: string; name: string; scope: 'record' | 'item'; by: 'station' | 'time'; timeRule: string; open: boolean; line: string };

function RecordForm({ record, onDone }: { record?: FlowRecord; onDone: () => void }) {
  const T = useT();
  const { source, flow, refresh } = useFlowPage();
  const refusal = useFlowRefusal();
  const [d, setD] = useDraft(record ? `record:${record.id}` : 'record-new', () => ({
    name: record?.name ?? '', action: record?.action ?? 'creates', itemName: record?.itemName ?? '', note: record?.note ?? '',
    states: (record?.states ?? []).map((s): StateDraft => ({ id: s.id, name: s.name, scope: s.scope, by: s.by, timeRule: s.timeRule, open: s.open, line: s.line })),
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const id = record?.id ?? 'new-record';
  const save = async () => {
    if (!d.name.trim()) { setError(T('اكتب اسم السجل.', 'Write the record’s name.')); return; }
    if (d.states.some((s) => !s.name.trim())) { setError(T('اكتب اسم كل حالة، أو احذف السطر.', 'Write each state’s name, or remove the line.')); return; }
    if (!d.itemName.trim() && d.states.some((s) => s.scope === 'item')) { setError(T('سمِّ العنصر (مثل: الدفعة) قبل حالات العنصر.', 'Name the item (e.g. Payment) before adding item states.')); return; }
    setBusy(true); setError(null);
    try {
      await saveRecord(source, {
        ...(record ? { id: record.id, version: record.version } : { flowId: flow.id }),
        name: d.name.trim(), action: d.action, itemName: d.itemName.trim(), note: d.note.trim(),
        states: d.states.map((s) => ({ ...(s.id ? { id: s.id } : {}), name: s.name.trim(), scope: d.itemName.trim() ? s.scope : 'record', by: s.by,
          timeRule: s.by === 'time' ? s.timeRule.trim() : '', open: s.open, line: s.line.trim() })),
      });
      onDone(); refresh();
    } catch (e) { setError(refusal(e)); setBusy(false); }
  };
  return (
    <form className="space-y-4 rounded-xl border-2 border-brand-copper/60 bg-brand-cream/40 p-4" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <h4 className="text-base font-bold">{record ? T(`تعديل السجل «${record.name}»`, `Edit the record “${record.name}”`) : T('سجل جديد', 'New record')}</h4>
      {error && <Notice tone="danger">{error}</Notice>}
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField id={`${id}-name`} label={T('اسم السجل', 'Record name')} hint={T('مثال: طلب إدارة، جدول الدفعات', 'For example: management request, payment schedule')} value={d.name} onChange={(name) => setD({ ...d, name })} />
        <TextField id={`${id}-item`} label={T('عناصره ذات الحالات (اختياري)', 'Its items with their own states (optional)')} hint={T('مثال: الدفعة', 'For example: Payment')} value={d.itemName} onChange={(itemName) => setD({ ...d, itemName })} />
      </div>
      <Choices label={T('التدفق', 'The flow')} value={d.action} onChange={(action) => setD({ ...d, action })} options={[{ value: 'creates', label: T('ينشئه', 'Creates it') }, { value: 'changes', label: T('يغيّره', 'Changes it') }]} />
      <RowsEditor label={T('الحالات بالترتيب', 'States in order')} rows={d.states} onChange={(states) => setD({ ...d, states })}
        blank={(): StateDraft => ({ name: '', scope: d.itemName.trim() ? 'item' : 'record', by: 'station', timeRule: '', open: false, line: '' })} addLabel={T('أضف حالة', 'Add a state')}
        render={(row, set, i) => (
          <>
            <div className="grid gap-2 sm:grid-cols-2">
              <TextField id={`${id}-state-${i}`} label={T('الحالة', 'State')} value={row.name} onChange={(name) => set({ ...row, name })} />
              <TextField id={`${id}-state-${i}-line`} label={T('السطر (اختياري)', 'Line (optional)')} hint={T('مثال: التأخر، للحالات التي تُعرض في سطر وحدها', 'For example: Late, for states shown on a line of their own')} value={row.line} onChange={(line) => set({ ...row, line })} />
            </div>
            {d.itemName.trim() && <Choices label={T('حالة من؟', 'Whose state?')} value={row.scope} onChange={(scope) => set({ ...row, scope })} options={[{ value: 'record', label: T('السجل كله', 'The whole record') }, { value: 'item', label: T(`كل ${d.itemName.trim()}`, `Each ${d.itemName.trim()}`) }]} />}
            <Choices label={T('من يغيّرها', 'What moves it')} value={row.by} onChange={(by) => set({ ...row, by })} options={[{ value: 'station', label: T('محطة', 'A station') }, { value: 'time', label: T('الوقت', 'Time') }]} />
            {row.by === 'time' && <TextField id={`${id}-state-${i}-rule`} label={T('متى', 'When')} hint={T('مثال: قبل الاستحقاق بأسبوعين إلى شهر', 'For example: two weeks to a month before it is due')} value={row.timeRule} onChange={(timeRule) => set({ ...row, timeRule })} />}
            <label className="flex min-h-11 items-center gap-2 text-base"><input type="checkbox" checked={row.open} onChange={(event) => set({ ...row, open: event.target.checked })} className="h-5 w-5" />{T('حالة لا تحسمها الخريطة (سؤال مفتوح)', 'A state the map does not settle (an open question)')}</label>
          </>
        )} />
      <TextField id={`${id}-note`} label={T('ملاحظة (اختياري)', 'Note (optional)')} value={d.note} onChange={(note) => setD({ ...d, note })} />
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" className={mainButton} disabled={busy}><Busy busy={busy}>{null}</Busy>{record ? T('احفظ السجل', 'Save the record') : T('أضف السجل', 'Add the record')}</button>
        <button type="button" className={quietButton} onClick={() => onDone()}>{T('إلغاء', 'Cancel')}</button>
        {record && !confirmDelete && <button type="button" className={quietButton} onClick={() => setConfirmDelete(true)}>{T('احذف السجل', 'Delete the record')}</button>}
      </div>
      {record && confirmDelete && (
        <div role="alert" className="space-y-2 rounded-xl p-3" style={{ backgroundColor: '#F6DED8', color: '#8E2F22' }}>
          <p>{T(`يُحذف السجل «${record.name}» وحالاته، وتُزال من «بعدها» في المحطات. لا يمكن التراجع.`, `The record “${record.name}” and its states go, and leave the stations’ “then”. This cannot be undone.`)}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={`${quietButton} border border-[#8E2F22] bg-white`} disabled={busy} onClick={async () => {
              setBusy(true);
              try { await deleteRecord(source, record.id); onDone(); refresh(); } catch (e) { setError(refusal(e)); setBusy(false); }
            }}>{T('احذفه نهائياً', 'Delete it for good')}</button>
            <button type="button" className={quietButton} onClick={() => setConfirmDelete(false)}>{T('إلغاء', 'Cancel')}</button>
          </div>
        </div>
      )}
    </form>
  );
}

function Settings() {
  const T = useT();
  const { flow } = useFlowPage();
  return (
    <Row label={T('يحتاج من إعدادات الشركة', 'Needs from company settings')}>
      {flow.settings.length === 0 ? <span className="text-brand-earth">{T('لا شيء مكتوب بعد.', 'Nothing written yet.')}</span>
        : <ul className="space-y-1">{flow.settings.map((s, i) => <li key={i}><span className="font-bold">{s.name}</span>{s.detail && `: ${s.detail}`}</li>)}</ul>}
    </Row>
  );
}

/** For the processes the flow covers: each business step and the stations covering it; a step with none is a gap. */
function Coverage() {
  const T = useT();
  const { language } = useHqText();
  const { flow, navigate } = useFlowPage();
  const n = (v: number) => formatNumber(v, language);
  const kind = (k: string) => (k === 'start' ? T('بداية أو نهاية', 'Start or end') : k === 'decide' ? T('قرار', 'Decision') : T('خطوة', 'Step'));
  return (
    <section className={`${card} space-y-4 p-4 sm:p-5`} aria-labelledby="flow-coverage">
      <h2 id="flow-coverage" className="text-xl font-bold leading-8">{T('التغطية', 'Coverage')}</h2>
      <p className="text-base text-brand-earth">{T('كل خطوة من العمليات التي يغطيها التدفق، وأي محطة تغطيها. الخطوة بلا محطة لم يجد لها التدفق مكاناً بعد.', 'Each step of the processes the flow covers, and which station covers it. A step with no station has no place in the flow yet.')}</p>
      {flow.coverage.length === 0 && <p className="text-base">{T('لا يغطي التدفق عملية بعد. عدّل التدفق لتختار العمليات.', 'The flow covers no process yet. Edit the flow to choose its processes.')}</p>}
      {flow.coverage.map((p) => (
        <div key={p.processId} className="space-y-2">
          <h3 className="text-lg font-bold">
            <HqLink to={{ name: 'devProcess', id: p.processId }} navigate={navigate} className="underline-offset-4 hover:underline">{p.title}</HqLink>
            <span className="ms-2 text-base font-medium text-brand-earth">{T(`${n(p.covered)} من ${n(p.total)} مغطّاة`, `${n(p.covered)} of ${n(p.total)} covered`)}</span>
          </h3>
          {p.steps.length === 0 ? <p className="text-brand-earth">{T('لا خطوات في هذه العملية بعد.', 'This process has no steps yet.')}</p> : (
            <ul className="divide-y divide-brand-earth/10 rounded-xl border border-brand-earth/20">
              {p.steps.map((s) => (
                <li key={s.id} className="grid gap-1 px-3 py-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] sm:gap-4">
                  <span><span className="text-sm text-brand-earth">{kind(s.kind)} · </span>{s.title}</span>
                  {s.stations.length === 0
                    ? <span className="inline-flex w-fit items-center rounded-full border border-dashed border-[#8E2F22] px-3 text-sm font-bold text-[#8E2F22]">{T('لا محطة تغطيها', 'No station covers it')}</span>
                    : <span className="text-base">{s.stations.map((x) => `${n(x.number)}. ${x.title}${x.coverage === 'partial' ? T(` (جزئياً: ${x.part})`, ` (in part: ${x.part})`) : ''}`).join('، ')}</span>}
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
    </section>
  );
}

function Questions() {
  const T = useT();
  const { flow } = useFlowPage();
  const add = useEditor('question-new');
  return (
    <section className={`${card} space-y-3 p-4 sm:p-5`} aria-labelledby="flow-questions">
      <h2 id="flow-questions" className="text-xl font-bold leading-8">{T('أسئلة مفتوحة', 'Open questions')}</h2>
      <p className="text-base text-brand-earth">{T('ما كشفه التدفق ولا تجيب عنه الخريطة. لا يُخمَّن لها جواب.', 'What the flow brought up that the map does not answer. Never answered by a guess.')}</p>
      {flow.questions.length === 0 && !add.isOpen && <p className="text-base">{T('لا أسئلة بعد.', 'No questions yet.')}</p>}
      <ol className="space-y-2">{flow.questions.map((q) => <QuestionView key={q.id} question={q} />)}</ol>
      {add.isOpen ? <QuestionForm onDone={add.close} /> : <button type="button" className={outlineButton} onClick={add.open}>{T('أضف سؤالاً', 'Add a question')}</button>}
    </section>
  );
}

function QuestionView({ question }: { question: FlowQuestion }) {
  const T = useT();
  const { language } = useHqText();
  const edit = useEditor(`question:${question.id}`);
  const n = (v: number) => formatNumber(v, language);
  if (edit.isOpen) return <li><QuestionForm question={question} onDone={edit.close} /></li>;
  return (
    <li className="space-y-1 rounded-xl border border-brand-earth/20 p-3">
      <p className="text-base"><span className="me-2 font-bold text-brand-earth">{T(`سؤال ${n(question.number)}`, `Question ${n(question.number)}`)}</span>{question.text}</p>
      <div className="flex flex-wrap items-center gap-2 text-sm text-brand-earth">
        {question.stations.length > 0 && <span>{T('المحطات: ', 'Stations: ')}{question.stations.map(n).join('، ')}</span>}
        {question.outsideMap && <Chip>{T('من خارج الخريطة', 'From outside the map')}</Chip>}
        {question.askOf && <Chip>{question.askOf === 'product' ? T('لصاحب المنتج', 'For the product owner') : T('لمشغّل في الميدان', 'For an operator in the field')}</Chip>}
        {question.raisedStage !== 'drafting' && <span>{T('طُرح أثناء: ', 'Raised while ')}{T(...flowStageWords[question.raisedStage])}</span>}
      </div>
      {question.answer
        ? <p className="rounded-lg bg-brand-cream px-3 py-2 text-base"><span className="font-bold">{T('الجواب: ', 'Answer: ')}</span>{question.answer} <span className="text-sm text-brand-earth">{[question.answeredByEmail, question.answeredAt ? formatDate(question.answeredAt, language) : null].filter(Boolean).join(' · ')}</span></p>
        : <p className="text-sm font-bold text-brand-earth">{T('لم يُجب بعد.', 'Not answered yet.')}</p>}
      <button type="button" className={quietButton} onClick={edit.open}>{question.answer ? T('عدّل', 'Edit') : T('اكتب الجواب أو عدّل', 'Answer or edit')}</button>
    </li>
  );
}

function QuestionForm({ question, onDone }: { question?: FlowQuestion; onDone: () => void }) {
  const T = useT();
  const { source, flow, refresh } = useFlowPage();
  const refusal = useFlowRefusal();
  const [d, setD] = useDraft(question ? `question:${question.id}` : 'question-new', () => ({
    text: question?.text ?? '', stationIds: question?.stationIds ?? [], outsideMap: question?.outsideMap ?? false, answer: question?.answer ?? '',
    askOf: (question?.askOf ?? 'none') as 'product' | 'operator' | 'none',
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = question?.id ?? 'new-question';
  const save = async () => {
    if (d.text.trim().length < 2) { setError(T('اكتب السؤال.', 'Write the question.')); return; }
    setBusy(true); setError(null);
    try {
      await saveQuestion(source, { ...(question ? { id: question.id, version: question.version } : { flowId: flow.id }), text: d.text.trim(),
        stationIds: d.stationIds.filter((s) => flow.stations.some((x) => x.id === s)), outsideMap: d.outsideMap, askOf: d.askOf === 'none' ? null : d.askOf,
        ...(question ? { answer: d.answer.trim() } : {}) });
      onDone(); refresh();
    } catch (e) { setError(refusal(e)); setBusy(false); }
  };
  return (
    <form className="space-y-3 rounded-xl border-2 border-brand-copper/60 bg-brand-cream/40 p-4" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      {error && <Notice tone="danger">{error}</Notice>}
      <TextField id={`${id}-text`} label={T('السؤال', 'The question')} value={d.text} onChange={(text) => setD({ ...d, text })} multiline />
      {flow.stations.length > 0 && <ToggleChips label={T('المحطات التي يخصها (اختياري)', 'Stations it concerns (optional)')} options={flow.stations.map((s) => ({ value: s.id, label: `${s.number}. ${s.title}` }))} value={d.stationIds} onChange={(stationIds) => setD({ ...d, stationIds })} />}
      <label className="flex min-h-11 items-center gap-2 text-base"><input type="checkbox" checked={d.outsideMap} onChange={(event) => setD({ ...d, outsideMap: event.target.checked })} className="h-5 w-5" />{T('من خارج الخريطة', 'From outside the map')}</label>
      <Choices label={T('لمن السؤال', 'Who it is for')} value={d.askOf} onChange={(askOf) => setD({ ...d, askOf })}
        options={[{ value: 'product', label: T('صاحب المنتج', 'The product owner') }, { value: 'operator', label: T('مشغّل في الميدان', 'An operator in the field') }, { value: 'none', label: T('غير محدد', 'Not said') }]} />
      {question && <TextField id={`${id}-answer`} label={T('الجواب (حين يجيب صاحب المنتج أو المشغّل)', 'The answer (when the product owner or an operator gives it)')} value={d.answer} onChange={(answer) => setD({ ...d, answer })} multiline />}
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" className={mainButton} disabled={busy}><Busy busy={busy}>{null}</Busy>{question ? T('احفظ السؤال', 'Save the question') : T('أضف السؤال', 'Add the question')}</button>
        <button type="button" className={quietButton} onClick={() => onDone()}>{T('إلغاء', 'Cancel')}</button>
        {question && <ConfirmAction label={T('احذف السؤال', 'Delete the question')} busy={busy} warning={T(`يُحذف السؤال ${question.number}، ولا يُعاد استعمال رقمه. لا يمكن التراجع.`, `Question ${question.number} is deleted and its number is not reused. This cannot be undone.`)}
          confirmLabel={T('احذفه نهائياً', 'Delete it for good')} onConfirm={async () => { setBusy(true); try { await deleteQuestion(source, question.id); onDone(); refresh(); } catch (e) { setError(refusal(e)); setBusy(false); } }} />}
      </div>
    </form>
  );
}

/** Deleting a flow asks for its name first (design rule P3.3): its stations, fields, questions and files go with it. */
function DeleteFlow() {
  const T = useT();
  const { source, flow, navigate } = useFlowPage();
  const refusal = useFlowRefusal();
  const [asking, setAsking] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!asking) return <button type="button" className={quietButton} onClick={() => setAsking(true)}>{T('احذف التدفق', 'Delete the flow')}</button>;
  const matches = typed.trim() === flow.title.trim();
  return (
    <div role="alert" className="space-y-3 rounded-xl p-3" style={{ backgroundColor: '#F6DED8', color: '#8E2F22' }}>
      <p>{T(`يُحذف التدفق «${flow.title}» بمحطاته (${flow.stations.length}) وحقولها وسجلاته وأسئلته وملفاته، ولا يمكن التراجع. تبقى العمليات والتذاكر.`, `The flow “${flow.title}” goes with its ${flow.stations.length} stations, their fields, its records, questions and files; this cannot be undone. Processes and tickets stay.`)}</p>
      <TextField id="delete-flow-name" label={T('اكتب اسم التدفق للتأكيد', 'Type the flow’s name to confirm')} value={typed} onChange={setTyped} />
      {error && <Notice tone="danger">{error}</Notice>}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={!matches || busy} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-[#8E2F22] px-5 py-2 text-base font-bold text-white disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-10"
          onClick={async () => {
            setBusy(true); setError(null);
            try { await deleteFlow(source, flow.id); navigate({ name: 'dev', ws: flow.workspace, tab: 'map' }); } catch (e) { setError(refusal(e)); setBusy(false); }
          }}><Busy busy={busy}>{null}</Busy>{T('احذف التدفق نهائياً', 'Delete the flow for good')}</button>
        <button type="button" className={`${quietButton} bg-white`} onClick={() => { setAsking(false); setTyped(''); }}>{T('إلغاء', 'Cancel')}</button>
      </div>
      {!matches && <p className="text-sm">{T('يعمل الزر حين يطابق الاسم المكتوب اسم التدفق.', 'The button works once the typed name matches the flow’s name.')}</p>}
    </div>
  );
}

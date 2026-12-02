// The Wassel map tab («خريطة وصل», owner decision 2026-12-02): a workspace's flows in order, each with its stage, the
// processes it covers, its stations as a strip and its numbers; then the processes no flow covers yet, and a new flow.
import { Route } from 'lucide-react';
import { useState } from 'react';
import { loadBoardList, type DevWorkspace } from '../../../data/dev';
import { loadFlows, saveFlow, type FlowRow } from '../../../data/flows';
import type { HqSource } from '../../../data/hq';
import { useHqText } from '../../../hqI18n';
import { formatNumber } from '../../../i18n';
import { HqLink, type Navigate } from '../routes';
import { Busy, Empty, Loaded, TextField, card, mainButton, quietButton, useLoad } from '../ui';
import { useT } from '../dev/devUi';
import { COUNT, ExecutorIcon, FlowStageChip, FormError, ToggleChips, countOf, executorWords, markWords, useFlowRefusal } from './flowsUi';
import { stageWords } from '../dev/devUi';

export default function FlowMap({ source, workspace, navigate }: { source: HqSource; workspace: DevWorkspace; navigate: Navigate }) {
  const T = useT();
  const { language } = useHqText();
  const [state, reload] = useLoad(() => loadFlows(source, workspace.key), [source, workspace.key]);
  const [adding, setAdding] = useState(false);
  const n = (v: number) => formatNumber(v, language);
  return (
    <Loaded state={state} onRetry={reload}>{(list) => (
      <div className="space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <p className="max-w-3xl text-base leading-7 text-brand-earth">
            {T('التدفق: كيف يجري العمل داخل وصل، محطة بعد محطة، مكتوباً من خريطة الأعمال وحدها. قد يغطي التدفق أكثر من عملية.',
              'A flow is how the work runs inside Wassel, station by station, written from the business map only. One flow can cover several processes.')}
          </p>
          {!adding && list.flows.length > 0 && <button type="button" className={mainButton} onClick={() => setAdding(true)}>{T('تدفق جديد', 'New flow')}</button>}
        </div>
        {adding && <NewFlow source={source} workspace={workspace} navigate={navigate} onCancel={() => setAdding(false)} />}
        {list.flows.length === 0 && !adding && (
          <Empty title={T('لا تدفقات بعد', 'No flows yet')}
            hint={T('يكتب Claude التدفق من خريطة الأعمال بأدوات الاتصال، أو أنشئه هنا ثم أضف محطاته.', 'Claude drafts a flow from the business map through the connection, or start one here and add its stations.')}
            icon={<Route aria-hidden="true" className="mx-auto text-brand-copper" size={24} />}
            action={<button type="button" className={mainButton} onClick={() => setAdding(true)}>{T('تدفق جديد', 'New flow')}</button>} />
        )}
        {list.flows.length > 0 && (
          <ol className="grid gap-3 lg:grid-cols-2" aria-label={T('التدفقات', 'Flows')}>
            {list.flows.map((flow) => <li key={flow.id}><FlowCard flow={flow} navigate={navigate} /></li>)}
          </ol>
        )}
        <section className={`${card} p-4 sm:p-5`} aria-labelledby="uncovered-title">
          <h2 id="uncovered-title" className="text-lg font-bold leading-7">
            {T(`عمليات لم يغطّها تدفق بعد (${n(list.uncovered.length)})`, `Processes no flow covers yet (${n(list.uncovered.length)})`)}
          </h2>
          {list.uncovered.length === 0
            ? <p className="mt-2 text-base text-brand-earth">{workspace.processes === 0 ? T('لا عمليات في خريطة الأعمال بعد.', 'No processes on the business map yet.') : T('كل عمليات هذه المساحة يغطيها تدفق.', 'Every process of this workspace is covered by a flow.')}</p>
            : (
              <ul className="mt-3 flex flex-wrap gap-2">
                {list.uncovered.map((p) => (
                  <li key={p.id}>
                    <HqLink to={{ name: 'devProcess', id: p.id }} navigate={navigate} className="inline-flex min-h-11 items-center rounded-xl border border-dashed border-brand-earth/40 bg-white px-3 text-base font-bold text-brand-earth underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-earth sm:min-h-10">{p.title}</HqLink>
                  </li>
                ))}
              </ul>
            )}
        </section>
      </div>
    )}</Loaded>
  );
}

function FlowCard({ flow, navigate }: { flow: FlowRow; navigate: Navigate }) {
  const T = useT();
  const { language } = useHqText();
  const n = (v: number) => formatNumber(v, language);
  const facts = [
    countOf(flow.strip.length, language, ...COUNT.stations),
    flow.coverageCounts.total
      ? T(`الخطوات المغطّاة: ${n(flow.coverageCounts.covered)} من ${n(flow.coverageCounts.total)}${flow.coverageCounts.covered > flow.coverageCounts.full ? ` (${n(flow.coverageCounts.covered - flow.coverageCounts.full)} جزئياً)` : ''}`,
        `${n(flow.coverageCounts.covered)} of ${countOf(flow.coverageCounts.total, 'en', ...COUNT.steps)} covered${flow.coverageCounts.covered > flow.coverageCounts.full ? ` (${flow.coverageCounts.covered - flow.coverageCounts.full} in part)` : ''}`)
      : T('لا يغطي عملية بعد', 'Covers no process yet'),
    countOf(flow.fieldCounts.total, language, ...COUNT.fields),
    flow.questionCounts.open ? countOf(flow.questionCounts.open, language, ...COUNT.openQuestions) : T('لا أسئلة مفتوحة', 'No open questions'),
    ...(flow.tickets.open ? [countOf(flow.tickets.open, language, ...COUNT.openTickets)] : []),
    ...(flow.stage !== 'drafting' && flow.markCounts.stations.total > 0 ? [flow.markCounts.stations.marked === 0
      ? T('لم تُقارن أي محطة بعد', 'No station compared yet')
      : T(`قورن ${n(flow.markCounts.stations.marked)} من ${countOf(flow.markCounts.stations.total, 'ar', ...COUNT.stations)}`, `${flow.markCounts.stations.marked} of ${countOf(flow.markCounts.stations.total, 'en', ...COUNT.stations)} compared`)] : []),
  ];
  const handoffs = flow.handoffs.filter((h) => h.flowTitle || h.text);
  return (
    <article className={`${card} flex h-full flex-col gap-3 p-4`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="text-lg font-bold leading-7">
          <HqLink to={{ name: 'devFlow', id: flow.id }} navigate={navigate} className="underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-earth"><bdi>{flow.title}</bdi></HqLink>
        </h3>
        <FlowStageChip stage={flow.stage} />
      </div>
      {flow.processes.length > 0 && (
        <p className="text-base text-brand-earth">{T('يغطي: ', 'Covers: ')}<span className="font-bold text-brand-shade">{flow.processes.map((p, i) => <span key={p.id}>{i > 0 && T('، ', ', ')}<bdi>{p.title}</bdi></span>)}</span></p>
      )}
      {flow.strip.length > 0 && (
        <ol className="flex flex-wrap gap-1.5" aria-label={T('المحطات', 'Stations')}>
          {flow.strip.map((s) => (
            <li key={s.id} className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-brand-earth/20 bg-brand-cream px-2 text-sm font-bold text-brand-earth">
              <bdi>{n(s.number)}.</bdi><ExecutorIcon executor={s.executor} /><bdi>{s.title}</bdi>
              <span className="sr-only">{` · ${T(...executorWords[s.executor])}`}</span>
              {s.appMark && <span className="font-medium">{` · ${T(...markWords[s.appMark])}`}</span>}
            </li>
          ))}
        </ol>
      )}
      <p className="text-sm leading-6 text-brand-earth">{facts.join(' · ')}</p>
      {handoffs.length > 0 && (
        <p className="text-sm leading-6 text-brand-earth">{T('يسلّم إلى: ', 'Hands off to: ')}{handoffs.map((h, i) => <span key={i}>{i > 0 && T('، ', ', ')}<bdi>{h.flowTitle ?? h.text}</bdi></span>)}</p>
      )}
    </article>
  );
}

function NewFlow({ source, workspace, navigate, onCancel }: { source: HqSource; workspace: DevWorkspace; navigate: Navigate; onCancel: () => void }) {
  const T = useT();
  const refusal = useFlowRefusal();
  const [processes] = useLoad(() => loadBoardList(source, workspace.key), [source, workspace.key]);
  const [title, setTitle] = useState('');
  const [chosen, setChosen] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const create = async () => {
    if (title.trim().length < 2) { setError(T('اكتب اسم التدفق (حرفان على الأقل).', 'Write the flow’s name (at least 2 characters).')); return; }
    setBusy(true); setError(null);
    try {
      const flow = await saveFlow(source, { workspace: workspace.key, title: title.trim(), processIds: chosen });
      navigate({ name: 'devFlow', id: flow.id });
    } catch (e) { setError(refusal(e)); setBusy(false); }
  };
  return (
    <form className={`${card} space-y-4 p-4 sm:p-5`} onSubmit={(event) => { event.preventDefault(); void create(); }}>
      <h2 className="text-lg font-bold leading-7">{T('تدفق جديد', 'New flow')}</h2>
      <TextField id="new-flow-title" label={T('اسم التدفق', 'Flow name')} hint={T('مثال: من طلب المالك إلى بدء الإدارة', 'For example: from the owner’s request to the start of management')} value={title} onChange={(v) => { setTitle(v); if (error && v.trim().length >= 2) setError(null); }} />
      {processes.kind === 'ready' && processes.data.length > 0 && (
        <ToggleChips label={T('العمليات التي يغطيها', 'Processes it covers')} hint={T('اختر عملية أو أكثر. يمكن تغييرها لاحقاً.', 'Choose one or more. You can change them later.')}
          options={processes.data.map((p) => ({ value: p.id, label: p.title, hint: T(...stageWords[p.stage]) }))} value={chosen} onChange={setChosen} />
      )}
      {processes.kind === 'ready' && processes.data.some((p) => chosen.includes(p.id) && p.stage === 'mapping') && (
        <p className="text-sm text-brand-earth">{T('بعض العمليات المختارة ما زالت تُرسم. التدفق يُكتب من خريطة جاهزة، فقد يتغيّر حين تكتمل.', 'Some chosen processes are still being mapped. A flow is drafted from a ready map, so it may change when they are done.')}</p>
      )}
      <FormError message={error} />
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={mainButton} disabled={busy}><Busy busy={busy}>{null}</Busy>{T('أنشئ التدفق', 'Create the flow')}</button>
        <button type="button" className={quietButton} onClick={onCancel}>{T('إلغاء', 'Cancel')}</button>
      </div>
      <p className="text-sm text-brand-earth">{T('بعد الإنشاء تفتح صفحة التدفق لتضيف المحطات.', 'The flow’s page opens next, to add its stations.')}</p>
    </form>
  );
}

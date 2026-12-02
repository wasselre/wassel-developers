// Every workspace at a glance (owner decision 2026-11-28): how many processes each has, where their maps stand, how many
// no flow covers yet, its flows by stage (owner decision 2026-12-02) and how usable the processes are (status). A
// workspace's name opens its list of processes.
import { PROCESS_STAGES, loadOverview, type ProcessStage, type WorkspaceProgress } from '../../../data/dev';
import type { HqSource } from '../../../data/hq';
import { useHqText } from '../../../hqI18n';
import { formatNumber } from '../../../i18n';
import { HqLink, type Navigate } from '../routes';
import { Loaded, useLoad } from '../ui';
import { stageWords, statusWords, useT } from './devUi';
import { COUNT, countOf, flowStageWords } from '../flows/flowsUi';
import { FLOW_STAGES } from '../../../data/flows';
import { WORDS, counted } from './Whiteboard';

export default function Overview({ source, navigate }: { source: HqSource; navigate: Navigate }) {
  const T = useT();
  const { language } = useHqText();
  const [state, reload] = useLoad(() => loadOverview(source), [source]);
  const n = (v: number) => formatNumber(v, language);
  const name = (w: WorkspaceProgress) => (language === 'ar' ? w.nameAr : w.nameEn);
  return (
    <Loaded state={state} onRetry={reload}>{(spaces) => {
      const total = (stage: ProcessStage) => spaces.reduce((sum, w) => sum + (w.stages[stage] ?? 0), 0);
      const all = spaces.reduce((sum, w) => sum + w.processes, 0);
      const statusKeys = ['unrated', 'not_usable', 'works', 'proven'] as const;
      const flowLine = (w: WorkspaceProgress) => (w.flows ? FLOW_STAGES.filter((st) => w.flowStages?.[st]).map((st, i) => (
        <span key={st} className="whitespace-nowrap">{i ? ' · ' : ''}{T(...flowStageWords[st])} <span className="tabular-nums">{n(w.flowStages[st])}</span></span>
      )) : '—');
      return (
        <div className="space-y-4">
          <p className="text-base leading-7 text-brand-earth">
            {T('الخريطة: أين وصلت خريطة كل عملية. التدفقات: مراحل العمل في خريطة وصل. الحالة: مدى صلاحية العملية في وصل.', 'Map: where each process’s map stands. Flows: the work stages on the Wassel map. Status: how well Wassel runs the process.')}
          </p>
          <div className="hidden overflow-x-auto rounded-2xl border border-brand-earth/20 bg-white lg:block">
            <table className="w-full text-[15px]">
              <thead>
                <tr className="border-b border-brand-sand text-sm text-brand-earth">
                  <th className="px-4 py-3 text-start">{T('مساحة العمل', 'Workspace')}</th>
                  <th className="px-3 py-3 text-start">{T('العمليات', 'Processes')}</th>
                  {PROCESS_STAGES.map((stage) => <th key={stage} className="px-3 py-3 text-start">{T(...stageWords[stage])}</th>)}
                  <th className="px-3 py-3 text-start">{T('بلا تدفق', 'No flow yet')}</th>
                  <th className="border-s border-brand-sand px-3 py-3 text-start">{T('التدفقات', 'Flows')}</th>
                  <th className="border-s border-brand-sand px-3 py-3 text-start">{T('الحالة', 'Status')}</th>
                </tr>
              </thead>
              <tbody>
                {spaces.map((w) => (
                  <tr key={w.key} className="border-b border-brand-sand/60">
                    <td className="px-4 py-1.5"><HqLink to={{ name: 'dev', ws: w.key, tab: 'list' }} navigate={navigate} className="inline-flex min-h-10 items-center font-bold text-brand-shade underline-offset-4 hover:underline">{name(w)}</HqLink></td>
                    <td className="px-3 py-3 font-bold tabular-nums">{n(w.processes)}</td>
                    {PROCESS_STAGES.map((stage) => <td key={stage} className={`px-3 py-3 tabular-nums ${w.stages[stage] ? 'font-bold text-brand-shade' : 'text-brand-earth/60'}`}>{n(w.stages[stage] ?? 0)}</td>)}
                    <td className={`px-3 py-3 tabular-nums ${w.uncovered ? 'font-bold text-brand-shade' : 'text-brand-earth/60'}`}>{n(w.uncovered ?? 0)}</td>
                    <td className="border-s border-brand-sand px-3 py-3 text-sm text-brand-earth">{w.flows ? <><span className="font-bold text-brand-shade">{countOf(w.flows, language, ...COUNT.flows)}</span>{': '}{flowLine(w)}</> : '—'}</td>
                    <td className="border-s border-brand-sand px-3 py-3 text-sm text-brand-earth">
                      {statusKeys.some((k) => w.status[k]) ? statusKeys.filter((k) => w.status[k]).map((k, i) => <span key={k} className="whitespace-nowrap">{i ? ' · ' : ''}{T(...statusWords[k])} <span className="tabular-nums">{n(w.status[k])}</span></span>) : '—'}
                    </td>
                  </tr>
                ))}
                <tr className="bg-brand-cream/60 font-bold">
                  <td className="px-4 py-3">{T('المجموع', 'Total')}</td>
                  <td className="px-3 py-3 tabular-nums">{n(all)}</td>
                  {PROCESS_STAGES.map((stage) => <td key={stage} className="px-3 py-3 tabular-nums">{n(total(stage))}</td>)}
                  <td className="px-3 py-3 tabular-nums">{n(spaces.reduce((sum, w) => sum + (w.uncovered ?? 0), 0))}</td>
                  <td className="border-s border-brand-sand px-3 py-3 tabular-nums">{n(spaces.reduce((sum, w) => sum + (w.flows ?? 0), 0))}</td>
                  <td className="border-s border-brand-sand px-3 py-3" />
                </tr>
              </tbody>
            </table>
          </div>
          {/* Smaller screens: one card per workspace, only the stages it has processes in. */}
          <ul className="space-y-2 lg:hidden">
            {spaces.map((w) => (
              <li key={w.key} className="space-y-2 rounded-2xl border border-brand-earth/20 bg-white p-4">
                <div className="flex items-center justify-between gap-2">
                  <HqLink to={{ name: 'dev', ws: w.key, tab: 'list' }} navigate={navigate} className="flex min-h-11 min-w-11 items-center text-base font-bold text-brand-shade underline-offset-4 hover:underline">{name(w)}</HqLink>
                  <span className="text-sm font-bold text-brand-earth">{w.processes ? counted(w.processes, language, ...WORDS.processes) : T('لا عمليات', 'No processes')}</span>
                </div>
                {w.processes > 0 && (
                  <ul className="flex flex-wrap gap-1.5 text-sm">
                    {PROCESS_STAGES.filter((stage) => w.stages[stage]).map((stage) => (
                      <li key={stage} className="rounded-full border border-brand-sand bg-brand-cream px-2.5 py-0.5 font-bold text-brand-earth">{T(...stageWords[stage])} {n(w.stages[stage])}</li>
                    ))}
                  </ul>
                )}
                {(w.flows ?? 0) > 0 && <p className="text-sm text-brand-earth">{T('التدفقات: ', 'Flows: ')}{flowLine(w)}</p>}
                {w.processes > 0 && (
                  <p className="text-sm text-brand-earth">
                    {statusKeys.some((k) => w.status[k]) ? statusKeys.filter((k) => w.status[k]).map((k, i) => <span key={k} className="whitespace-nowrap">{i ? ' · ' : ''}{T(...statusWords[k])} <span className="tabular-nums">{n(w.status[k])}</span></span>) : '—'}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </div>
      );
    }}</Loaded>
  );
}

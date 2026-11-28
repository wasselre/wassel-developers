// A workspace's processes as a list (owner decision 2026-11-28): where the work on each stands (its stage), how usable
// it is (its status), whether a real operator confirmed it, and how far the map and the app have got. The same
// processes as the board; a row opens the board on that process.
import { useState } from 'react';
import { PROCESS_STAGES, loadBoardList, type BoardListRow, type DevWorkspace, type ProcessStage } from '../../../data/dev';
import type { HqSource } from '../../../data/hq';
import { useHqText } from '../../../hqI18n';
import { formatNumber } from '../../../i18n';
import { HqLink, type Navigate } from '../routes';
import { Empty, Loaded, useLoad } from '../ui';
import { StatusChip, formatDate, stageWords, useT } from './devUi';

export default function ProcessList({ source, workspace, navigate }: { source: HqSource; workspace: DevWorkspace; navigate: Navigate }) {
  const T = useT();
  const { language } = useHqText();
  const [state, reload] = useLoad(() => loadBoardList(source, workspace.key), [source, workspace.key]);
  const [only, setOnly] = useState<ProcessStage | 'all'>('all');
  const n = (v: number) => formatNumber(v, language);
  return (
    <Loaded state={state} onRetry={reload}>{(rows) => {
      if (rows.length === 0) return <Empty title={T('لا إجراءات بعد', 'No processes yet')} hint={T('ارسم أول إجراء على اللوحة.', 'Draw the first process on the board.')} />;
      const count = (stage: ProcessStage) => rows.filter((r) => r.stage === stage).length;
      const order = (r: BoardListRow) => PROCESS_STAGES.indexOf(r.stage);
      const shown = rows.filter((r) => only === 'all' || r.stage === only).sort((a, b) => order(a) - order(b) || a.title.localeCompare(b.title));
      return (
        <div className="space-y-4">
          {/* How many processes at each step; choose one to see only those. */}
          <div role="group" aria-label={T('المراحل', 'Stages')} className="flex flex-wrap gap-2">
            <StageChip label={T('الكل', 'All')} count={n(rows.length)} on={only === 'all'} onClick={() => setOnly('all')} />
            {PROCESS_STAGES.map((stage) => <StageChip key={stage} label={T(...stageWords[stage])} count={n(count(stage))} on={only === stage} onClick={() => setOnly(stage)} />)}
          </div>
          <div className="hidden overflow-x-auto rounded-2xl border border-brand-earth/20 bg-white md:block">
            <table className="w-full text-start text-[15px]">
              <thead>
                <tr className="border-b border-brand-sand text-sm text-brand-earth">
                  <th className="px-4 py-3 text-start">{T('الإجراء', 'Process')}</th>
                  <th className="px-3 py-3 text-start">{T('المرحلة', 'Stage')}</th>
                  <th className="px-3 py-3 text-start">{T('الحالة', 'Status')}</th>
                  <th className="px-3 py-3 text-start">{T('مؤكَّد', 'Confirmed')}</th>
                  <th className="px-3 py-3 text-start">{T('خطوات لها شاشات', 'Steps with screens')}</th>
                  <th className="px-3 py-3 text-start">{T('مصادر', 'Sources')}</th>
                  <th className="px-3 py-3 text-start">{T('تذاكر مفتوحة', 'Open tickets')}</th>
                  <th className="px-3 py-3 text-start">{T('آخر تغيير', 'Last change')}</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.id} className="border-b border-brand-sand/60 last:border-0">
                    <td className="px-4 py-3"><HqLink to={{ name: 'devProcess', id: r.id }} navigate={navigate} className="font-bold text-brand-shade underline-offset-4 hover:underline">{r.title}</HqLink></td>
                    <td className="px-3 py-3"><StageBadge stage={r.stage} /></td>
                    <td className="px-3 py-3"><StatusChip status={r.status} /></td>
                    <td className="px-3 py-3">{r.confirmed ? T('نعم', 'Yes') : T('لا', 'No')}</td>
                    <td className="px-3 py-3 tabular-nums">{r.steps ? `${n(r.stepsWithScreens)} / ${n(r.steps)}` : T('لا خطوات', 'No steps')}</td>
                    <td className="px-3 py-3 tabular-nums">{n(r.sources)}</td>
                    <td className="px-3 py-3 tabular-nums">{n(r.openTickets)}</td>
                    <td className="px-3 py-3 text-sm text-brand-earth">{formatDate(r.updatedAt, language)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {/* On a phone: one card per process. */}
          <ul className="space-y-2 md:hidden">
            {shown.map((r) => (
              <li key={r.id} className="space-y-2 rounded-2xl border border-brand-earth/20 bg-white p-4">
                <HqLink to={{ name: 'devProcess', id: r.id }} navigate={navigate} className="block text-base font-bold text-brand-shade underline-offset-4 hover:underline">{r.title}</HqLink>
                <div className="flex flex-wrap items-center gap-2"><StageBadge stage={r.stage} /><StatusChip status={r.status} />{r.confirmed && <span className="text-sm font-bold text-brand-earth">{T('مؤكَّد', 'Confirmed')}</span>}</div>
                <p className="text-sm text-brand-earth">
                  {r.steps ? T(`${n(r.stepsWithScreens)} من ${n(r.steps)} خطوات لها شاشات`, `${n(r.stepsWithScreens)} of ${n(r.steps)} steps have screens`) : T('لا خطوات بعد', 'No steps yet')}
                  {' · '}{T(`${n(r.sources)} مصادر · ${n(r.openTickets)} تذاكر مفتوحة`, `${n(r.sources)} sources · ${n(r.openTickets)} open tickets`)}
                </p>
              </li>
            ))}
          </ul>
        </div>
      );
    }}</Loaded>
  );
}

function StageChip({ label, count, on, onClick }: { label: string; count: string; on: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick}
      className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-brand-earth/25 bg-white px-3 text-sm font-bold text-brand-earth aria-pressed:border-2 aria-pressed:border-brand-copper aria-pressed:bg-brand-sand/40 focus-visible:outline-2 focus-visible:outline-brand-earth sm:min-h-10">
      {label}<span className="tabular-nums text-brand-shade">{count}</span>
    </button>
  );
}

export function StageBadge({ stage }: { stage: ProcessStage }) {
  const T = useT();
  const i = PROCESS_STAGES.indexOf(stage);
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-brand-earth px-2.5 py-0.5 text-sm font-bold text-brand-cream">
      <span aria-hidden="true" className="tabular-nums">{i + 1}</span>{T(...stageWords[stage])}
    </span>
  );
}

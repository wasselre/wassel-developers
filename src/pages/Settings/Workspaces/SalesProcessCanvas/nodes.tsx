/**
 * The boxes of the sales process canvases. Every box is drawn at the exact
 * size graph.ts laid it out with (rows of 30px, lines of 18px), so nothing
 * overlaps. Task boxes carry one output handle per outcome row (n8n Switch
 * style); every box has one input handle.
 */
import { memo, type ReactNode } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import {
  CalendarClock, CircleArrowRight, ClipboardCheck, Flag, Hourglass, MessageCircle, Phone, Repeat, Settings2, TriangleAlert, Zap,
} from 'lucide-react';
import {
  IN_HANDLE, LINE_HEIGHT, MORE_HANDLE, OUT_HANDLE, ROW_HEIGHT, TASK_HEADER,
  type EndNodeData, type GotoNodeData, type LinesNodeData, type OutcomeRow, type ProcessNode, type ProcessNodeData, type SequenceNodeData,
  type ServiceNodeData, type TaskNodeData,
} from '@/lib/salesProcess/graph';

export interface FlowNodeData extends Record<string, unknown> {
  node: ProcessNode;
  isAr: boolean;
  readOnly: boolean;
  problems: number;
  problemRows: string[];
  selected: boolean;
  dimmed: boolean;
  hit: boolean;
  hasOut: boolean;
  /** Something else is hovered or selected: this box is not connected to it. */
  faint: boolean;
  /** The hovered outcome row of this box. */
  hoverRow: string | null;
  onRow?: (row: OutcomeRow) => void;
  onMore?: () => void;
  onRowHover?: (handle: string | null) => void;
}
type P = NodeProps & { data: FlowNodeData };

const T = (isAr: boolean, en: string, ar: string) => (isAr ? ar : en);
const sidePos = (isAr: boolean) => ({ input: isAr ? Position.Right : Position.Left, output: isAr ? Position.Left : Position.Right });
const cls = (d: FlowNodeData, extra = '') => `spc-node ${extra} ${d.selected ? 'is-selected' : ''} ${d.dimmed ? 'is-dimmed' : ''} ${d.faint && !d.dimmed ? 'is-faint' : ''} ${d.hit ? 'is-hit' : ''} ${d.problems ? 'has-problem' : ''}`;

function ProblemBadge({ n, isAr }: { n: number; isAr: boolean }) {
  if (!n) return null;
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-(--standard-danger) text-white text-[13px] font-bold px-2 py-0.5 shrink-0" title={T(isAr, `${n} problem(s)`, `${n} مشكلة`)}>
      <TriangleAlert size={12} />{n}
    </span>
  );
}

function Shell({ d, accent, icon, title, sub, lines, children, extra = '' }: {
  d: FlowNodeData; accent: string; icon: ReactNode; title: string; sub?: string; lines?: string[]; children?: ReactNode; extra?: string;
}) {
  const { input, output } = sidePos(d.isAr);
  return (
    <div className={cls(d, extra)} style={{ borderTop: `5px solid ${accent}` }} title={[title, sub, ...(lines ?? [])].filter(Boolean).join('\n')}>
      {d.node.kind !== 'trigger' && <Handle type="target" position={input} id={IN_HANDLE} isConnectable={false} />}
      <div className="px-3 pt-2">
        <div className="flex items-center gap-2 font-bold text-[14px] leading-[18px]">
          <span style={{ color: accent }} className="shrink-0">{icon}</span>
          <span className="truncate">{title}</span>
          <ProblemBadge n={d.problems} isAr={d.isAr} />
        </div>
        {sub && <div className="spc-line text-(--standard-earth)">{sub}</div>}
        {(lines ?? []).map((l, i) => <div key={i} className="spc-line text-(--standard-earth)" style={{ height: LINE_HEIGHT }}>{l}</div>)}
        {children}
      </div>
      {d.hasOut && <Handle type="source" position={output} id={OUT_HANDLE} isConnectable={false} />}
    </div>
  );
}

const channelIcon = (c: string) => (c === 'whatsapp' ? <MessageCircle size={15} /> : c === 'call' ? <Phone size={15} /> : <ClipboardCheck size={15} />);

export const TaskNode = memo(function TaskNode({ data: d }: P) {
  const t = d.node.data as TaskNodeData;
  const { input, output } = sidePos(d.isAr);
  const rows = t.rows.filter((r) => t.expanded || !r.secondary);
  const hasSecondary = t.rows.some((r) => r.secondary);
  return (
    <div className={cls(d, 'spc-task')} style={{ borderTop: '5px solid var(--standard-copper)' }}>
      <Handle type="target" position={input} id={IN_HANDLE} isConnectable={false} style={{ top: TASK_HEADER / 2 }} />
      <div className="px-3 pt-1.5 overflow-hidden" style={{ height: TASK_HEADER - 5 }} title={t.objective}>
        <div className="flex items-center gap-2 font-bold text-[14px] leading-[18px]">
          <span className="text-(--standard-earth) shrink-0">{channelIcon(t.channel)}</span>
          <span className="truncate">{t.label}</span>
          {t.inactive && <span className="text-[13px] font-bold rounded-full bg-charcoal/10 px-2 shrink-0">{T(d.isAr, 'off', 'متوقف')}</span>}
          {t.keepDue && <span className="text-[13px] font-bold rounded-full bg-(--standard-cream) text-(--standard-shade) px-2 shrink-0" title={T(d.isAr, 'The due time is a promise and never moves', 'الموعد وعد للعميل ولا يُنقل')}>{T(d.isAr, 'promise', 'وعد')}</span>}
          <ProblemBadge n={d.problems} isAr={d.isAr} />
        </div>
        <div className="spc-line text-(--standard-earth)">{T(d.isAr, 'Who: ', 'من: ')}{t.roles || T(d.isAr, 'no responsible role', 'بلا دور مسؤول')}</div>
        <div className="spc-line text-(--standard-earth)">{t.objective}</div>
      </div>
      {t.lines.map((l, i) => <div key={i} className="spc-line px-3 text-(--standard-earth)" style={{ height: LINE_HEIGHT }}>{l}</div>)}
      {rows.map((r) => (
        <div key={r.handleId} className={`spc-row ${r.system ? 'is-system' : ''} ${r.deadEnd ? 'is-dead' : ''} ${r.loop ? 'is-loop' : ''} ${d.hoverRow === r.handleId ? 'is-hover' : ''} ${d.problemRows.includes(r.handleId) ? 'has-problem' : ''}`}
          style={{ height: ROW_HEIGHT }} title={r.summary} role="button" tabIndex={0} data-row={r.handleId}
          onMouseEnter={() => d.onRowHover?.(r.handleId)} onMouseLeave={() => d.onRowHover?.(null)}
          onClick={(e) => { e.stopPropagation(); d.onRow?.(r); }} onKeyDown={(e) => { if (e.key === 'Enter') { e.stopPropagation(); d.onRow?.(r); } }}>
          <span className="spc-row-label">{r.label}{r.system ? T(d.isAr, ' (engine)', ' (النظام)') : ''}</span>
          <span className="spc-row-target">{r.loop ? <span className="spc-loop">{r.target}</span> : r.target}</span>
          <Handle type="source" position={output} id={r.handleId} isConnectable={!d.readOnly && !r.terminal} />
        </div>
      ))}
      {hasSecondary && (
        <div className="spc-row is-more" style={{ height: ROW_HEIGHT }} role="button" tabIndex={0}
          onClick={(e) => { e.stopPropagation(); d.onMore?.(); }} onKeyDown={(e) => { if (e.key === 'Enter') { e.stopPropagation(); d.onMore?.(); } }}>
          <span>{t.expanded ? T(d.isAr, 'Fewer outcomes', 'نتائج أقل') : T(d.isAr, `More outcomes (${t.hiddenCount})`, `نتائج أخرى (${t.hiddenCount})`)}</span>
          {!t.expanded && <Handle type="source" position={output} id={MORE_HANDLE} isConnectable={false} />}
        </div>
      )}
    </div>
  );
});

export const TriggerNode = memo(function TriggerNode({ data: d }: P) {
  const x = d.node.data as LinesNodeData;
  return <Shell d={d} accent="var(--standard-shade)" icon={<Zap size={15} />} title={x.label} sub={x.sub} lines={x.lines} extra="bg-(--standard-cream)" />;
});
export const EventNode = memo(function EventNode({ data: d }: P) {
  const x = d.node.data as LinesNodeData;
  return <Shell d={d} accent="var(--standard-quiet)" icon={<CalendarClock size={15} />} title={x.label} sub={x.sub} lines={x.lines} />;
});
export const SequenceNode = memo(function SequenceNode({ data: d }: P) {
  const x = d.node.data as SequenceNodeData;
  return <Shell d={d} accent="var(--standard-earth)" icon={<Repeat size={15} />} title={x.label} sub={`${x.days} · ${x.mode}`} lines={x.lines} />;
});
export const WaitNode = memo(function WaitNode({ data: d }: P) {
  const x = d.node.data as LinesNodeData;
  return <Shell d={d} accent="var(--standard-quiet)" icon={<Hourglass size={15} />} title={x.label} sub={x.sub} lines={x.lines} />;
});
export const MissingNode = memo(function MissingNode({ data: d }: P) {
  const x = d.node.data as LinesNodeData;
  return <Shell d={d} accent="var(--standard-danger)" icon={<TriangleAlert size={15} />} title={x.label} sub={x.sub} extra="bg-(--standard-danger-surface)" />;
});
const TONES: Record<EndNodeData['tone'], { accent: string; bg: string }> = {
  won: { accent: 'var(--standard-success)', bg: 'bg-(--standard-success-surface)' }, loss: { accent: 'var(--standard-earth)', bg: 'bg-(--standard-danger-surface)' }, unqualified: { accent: 'var(--standard-quiet)', bg: 'bg-(--standard-cream)' },
  unresponsive: { accent: 'var(--standard-copper)', bg: 'bg-(--standard-cream)' }, suspended: { accent: 'var(--standard-earth)', bg: 'bg-(--standard-cream)' }, neutral: { accent: 'var(--standard-quiet)', bg: 'bg-white' },
};
export const EndNode = memo(function EndNode({ data: d }: P) {
  const x = d.node.data as EndNodeData;
  const t = TONES[x.tone];
  return <Shell d={d} accent={t.accent} icon={<Flag size={15} />} title={x.label} sub={x.sub} extra={t.bg} />;
});
export const GotoNode = memo(function GotoNode({ data: d }: P) {
  const x = d.node.data as GotoNodeData;
  return <Shell d={d} accent="var(--standard-copper)" icon={<CircleArrowRight size={15} />} title={`${T(d.isAr, 'Go to', 'إلى')}: ${x.label}`} sub={x.sub}
    lines={[T(d.isAr, 'Click to open that process', 'انقر لفتح تلك العملية')]} extra="bg-(--standard-cream)" />;
});
export const ServiceNode = memo(function ServiceNode({ data: d }: P) {
  const x = d.node.data as ServiceNodeData;
  return (
    <Shell d={d} accent="var(--standard-shade)" icon={<Settings2 size={15} />} title={x.label}>
      {x.lines.map((l, i) => (
        <div key={i} className="spc-line" style={{ height: LINE_HEIGHT }} title={`${l.label}: ${l.value}`}>
          <span className="text-(--standard-earth)">{l.label}: </span><strong className="font-bold">{l.value}</strong>
        </div>
      ))}
      {x.note && <div className="spc-line text-(--standard-earth)" style={{ height: LINE_HEIGHT }}>{x.note}</div>}
    </Shell>
  );
});
export const ProcessBox = memo(function ProcessBox({ data: d }: P) {
  const x = d.node.data as ProcessNodeData;
  const { input, output } = sidePos(d.isAr);
  const accent = x.kind === 'journey' ? 'var(--standard-copper)' : 'var(--standard-shade)';
  return (
    <div className={cls(d)} style={{ borderTop: `5px solid ${accent}` }} title={x.trigger}>
      <Handle type="target" position={input} id={IN_HANDLE} isConnectable={false} />
      <div className="px-3 py-2.5 h-full flex flex-col">
        <div className="flex items-center gap-2 font-bold text-[13px]">
          <span className="w-6 h-6 rounded-full text-white text-[13px] flex items-center justify-center shrink-0" style={{ background: accent }}>{x.order}</span>
          <span className="truncate">{x.label}</span>
          <ProblemBadge n={d.problems} isAr={d.isAr} />
        </div>
        <div className="text-[13px] text-(--standard-earth) leading-4 line-clamp-2" style={{ minHeight: 32 }}><Zap size={11} className="inline me-1" />{x.trigger}</div>
        <div className="text-[13px] font-bold text-(--standard-earth)">{x.tasks} {T(d.isAr, x.tasks === 1 ? 'task' : 'tasks', 'مهام')}</div>
        {x.lines.map((l, i) => <div key={i} className="spc-line text-(--standard-earth)">{l}</div>)}
      </div>
      <Handle type="source" position={output} id={OUT_HANDLE} isConnectable={false} />
      <Handle type="source" position={Position.Bottom} id="bottom-out" isConnectable={false} style={{ left: '35%' }} />
      <Handle type="target" position={Position.Top} id="top-in" isConnectable={false} style={{ left: '35%' }} />
      <Handle type="target" position={Position.Bottom} id="bottom-in" isConnectable={false} style={{ left: '65%' }} />
      <Handle type="source" position={Position.Top} id="top-out" isConnectable={false} style={{ left: '65%' }} />
    </div>
  );
});

export const nodeTypes = {
  task: TaskNode, trigger: TriggerNode, event: EventNode, sequence: SequenceNode, wait: WaitNode, missing: MissingNode, end: EndNode, goto: GotoNode,
  service: ServiceNode, process: ProcessBox,
};

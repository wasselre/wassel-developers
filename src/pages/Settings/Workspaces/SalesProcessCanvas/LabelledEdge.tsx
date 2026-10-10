/**
 * A line of a process canvas with its plain-words pill ("+2 days at 10:00",
 * "if reason = Family discussion · …", "after 2× · …"). Solid = the next
 * step, dashed = after the cap / waiting / switched off, dotted = an
 * exception. A line back into the same task is drawn as a small loop.
 */
import { memo } from 'react';
import { BaseEdge, EdgeLabelRenderer, getBezierPath, Position, type EdgeProps } from '@xyflow/react';
import type { ProcessEdge } from '@/lib/salesProcess/graph';

export interface FlowEdgeData extends Record<string, unknown> {
  edge: ProcessEdge;
  isAr: boolean;
  problem: boolean;
  selected: boolean;
  dimmed: boolean;
  onPick: (e: ProcessEdge) => void;
}

const DASH = { solid: undefined, dashed: '7 5', dotted: '2 5' } as const;
const COLOR = { solid: '#B8734F', dashed: '#8A8F96', dotted: '#7C3AED' } as const;

function LabelledEdge({ id, source, target, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, markerEnd, data }: EdgeProps & { data: FlowEdgeData }) {
  const e = data.edge;
  const dir = sourcePosition === Position.Left ? -1 : 1;
  let path: string; let lx: number; let ly: number; let anchor: 'start' | 'center' = 'center';
  if (source === target) {
    // A loop next to the outcome row, back into the same task.
    path = `M ${sourceX} ${sourceY} C ${sourceX + dir * 58} ${sourceY - 6}, ${sourceX + dir * 58} ${sourceY + 26}, ${sourceX + dir * 8} ${sourceY + 18}`;
    lx = sourceX + dir * 62; ly = sourceY + 6; anchor = 'start';
  } else {
    [path, lx, ly] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, curvature: 0.3 });
    if (e.labelAt === 'source') { lx = sourceX + dir * 14; ly = sourceY; anchor = 'start'; }
  }
  const color = data.problem ? '#DC2626' : COLOR[e.style];
  const transform = anchor === 'start'
    ? `translate(${dir === 1 ? '0' : '-100%'}, -50%) translate(${lx}px, ${ly}px)`
    : `translate(-50%, -50%) translate(${lx}px, ${ly}px)`;
  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} interactionWidth={18}
        style={{ stroke: color, strokeDasharray: DASH[e.style], opacity: data.dimmed ? 0.18 : e.faded ? 0.45 : 1, strokeWidth: data.selected ? 2.8 : 1.8 }} />
      {/* Lines of collapsed outcomes share the "More outcomes" handle: their
          pills would sit on top of each other, so only hovering tells them. */}
      {e.sourceHandle !== 'more' && <EdgeLabelRenderer>
        <div className={`spc-edge-label nodrag nopan is-${e.style} ${e.faded ? 'is-faded' : ''} ${data.problem ? 'is-problem' : ''} ${data.selected ? 'is-selected' : ''}`}
          style={{ transform, opacity: data.dimmed ? 0.25 : undefined, zIndex: data.selected ? 10 : 1 }}
          title={e.sentence} role="button" tabIndex={0} data-edge={e.id}
          onClick={(ev) => { ev.stopPropagation(); data.onPick(e); }} onKeyDown={(ev) => { if (ev.key === 'Enter') data.onPick(e); }}>
          {e.label}{e.badge && <span className="spc-edge-badge">{e.badge}</span>}
        </div>
      </EdgeLabelRenderer>}
    </>
  );
}

export const edgeTypes = { labelled: memo(LabelledEdge) };

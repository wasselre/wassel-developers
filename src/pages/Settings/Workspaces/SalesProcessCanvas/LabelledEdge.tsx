/**
 * A line of a process canvas with its plain-words pill ("if reason = Family
 * discussion · …", "after 2× · …"). Solid = the next step, dashed = after the
 * cap / waiting / switched off, dotted = an exception. Lines of outcome rows
 * are "quiet": the row already says where it leads, so their pill appears on
 * hover or selection only. Other pills are always shown at zoom ≥ 0.6, moved
 * up or down by the placement pass in Flow.tsx so they never overlap.
 */
import { memo } from 'react';
import { BaseEdge, EdgeLabelRenderer, getBezierPath, Position, useStore, type EdgeProps } from '@xyflow/react';
import type { ProcessEdge } from '@/lib/salesProcess/graph';

export interface FlowEdgeData extends Record<string, unknown> {
  edge: ProcessEdge;
  isAr: boolean;
  problem: boolean;
  selected: boolean;
  /** Part of the hovered / selected box or row. */
  lit: boolean;
  dimmed: boolean;
  /** The pill is shown without hovering (placed without overlaps). */
  permanent: boolean;
  /** Vertical shift of the pill (flow units) from the placement pass. */
  dy: number;
  onPick: (e: ProcessEdge) => void;
}

const DASH = { solid: undefined, dashed: '7 5', dotted: '2 5' } as const;
const COLOR = { solid: 'var(--standard-copper)', dashed: 'var(--standard-quiet)', dotted: 'var(--standard-earth)' } as const;
export const LABEL_MIN_ZOOM = 0.6;

function LabelledEdge({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, markerEnd, data }: EdgeProps & { data: FlowEdgeData }) {
  const e = data.edge;
  const readable = useStore((s) => s.transform[2] >= LABEL_MIN_ZOOM);
  const dir = sourcePosition === Position.Left ? -1 : 1;
  const [path, mx, my] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, curvature: 0.3 });
  const anchor: 'start' | 'center' = e.labelAt === 'source' ? 'start' : 'center';
  const lx = anchor === 'start' ? sourceX + dir * 14 : mx;
  const ly = anchor === 'start' ? sourceY : my;
  const color = data.problem ? 'var(--standard-danger)' : COLOR[e.style];
  const show = data.lit || data.selected || (data.permanent && readable && !data.dimmed);
  const transform = anchor === 'start'
    ? `translate(${dir === 1 ? '0' : '-100%'}, -50%) translate(${lx}px, ${ly + data.dy}px)`
    : `translate(-50%, -50%) translate(${lx}px, ${ly + data.dy}px)`;
  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} interactionWidth={18}
        style={{ stroke: color, strokeDasharray: DASH[e.style], opacity: data.dimmed ? 0.12 : e.faded ? 0.45 : 1, strokeWidth: data.lit || data.selected ? 2.8 : 1.8 }} />
      <EdgeLabelRenderer>
        <div className={`spc-edge-label nodrag nopan is-${e.style} ${e.faded ? 'is-faded' : ''} ${data.problem ? 'is-problem' : ''} ${data.selected || data.lit ? 'is-selected' : ''}`}
          style={{ transform, visibility: show ? 'visible' : 'hidden', pointerEvents: show ? 'all' : 'none', zIndex: data.lit || data.selected ? 10 : 1 }}
          title={e.sentence} role="button" tabIndex={show ? 0 : -1} data-edge={e.id} data-permanent={!e.quiet} data-dy={data.dy}
          onClick={(ev) => { ev.stopPropagation(); data.onPick(e); }} onKeyDown={(ev) => { if (ev.key === 'Enter') data.onPick(e); }}>
          {e.label}{e.badge && <span className="spc-edge-badge">{e.badge}</span>}
        </div>
      </EdgeLabelRenderer>
    </>
  );
}

export const edgeTypes = { labelled: memo(LabelledEdge) };

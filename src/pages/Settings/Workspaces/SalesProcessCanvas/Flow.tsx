/**
 * React Flow surface of one process canvas (or the overview map). Positions
 * come from graph.ts; boxes the person dragged keep their place per process
 * in localStorage (try/catch — the canvas works without it) until
 * "Re-arrange". Dragging from an outcome handle onto a box re-routes that
 * outcome (the parent validates and explains refusals).
 */
import { useCallback, useEffect, useMemo, useRef } from 'react';
import {
  Background, Controls, MarkerType, MiniMap, ReactFlow, ReactFlowProvider, useNodesState, useReactFlow, useStoreApi, useUpdateNodeInternals,
  type Edge, type Node, type OnConnectEnd,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import type { OutcomeRow, ProcessEdge, ProcessGraph, ProcessNode } from '@/lib/salesProcess/graph';
import { nodeTypes, type FlowNodeData } from './nodes';
import { edgeTypes, type FlowEdgeData } from './LabelledEdge';

export interface FlowProps {
  graph: ProcessGraph;
  storageKey: string;
  isAr: boolean;
  readOnly: boolean;
  /** Problem counts per node and the outcome rows / lines with problems. */
  problems: Map<string, number>;
  problemRows: Map<string, string[]>;
  problemEdges: Set<string>;
  selectedNode: string | null;
  selectedEdge: string | null;
  search: string;
  /** Changes when "Re-arrange" is pressed. */
  arrangeToken: number;
  /** Changes when the parent asks to zoom to the search hits. */
  focusToken: number;
  onNode: (n: ProcessNode) => void;
  onEdge: (e: ProcessEdge) => void;
  onRow: (n: ProcessNode, row: OutcomeRow) => void;
  onMore: (n: ProcessNode) => void;
  onDrop: (sourceNode: string, sourceHandle: string, targetNode: string) => void;
}

type Positions = Record<string, { x: number; y: number }>;
function readPositions(key: string): Positions {
  try { const raw = window.localStorage.getItem(key); return raw ? JSON.parse(raw) as Positions : {}; } catch { return {}; }
}
function writePositions(key: string, p: Positions) {
  try { window.localStorage.setItem(key, JSON.stringify(p)); } catch { /* private mode: positions are not kept */ }
}
export function clearPositions(key: string) {
  try { window.localStorage.removeItem(key); } catch { /* ignore */ }
}

const matches = (n: ProcessNode, q: string) => {
  if (!q) return false;
  const d = n.data as unknown as Record<string, unknown>;
  const text = [d.label, d.sub, d.trigger, ...(Array.isArray(d.lines) ? d.lines.map((l) => (typeof l === 'string' ? l : `${(l as { label: string }).label} ${(l as { value: string }).value}`)) : []),
    ...(Array.isArray(d.rows) ? (d.rows as OutcomeRow[]).map((r) => `${r.label} ${r.target}`) : [])].join(' ').toLowerCase();
  return text.includes(q.toLowerCase());
};

export default function Flow(props: FlowProps) {
  return <ReactFlowProvider><FlowInner {...props} /></ReactFlowProvider>;
}

function FlowInner(p: FlowProps) {
  const rf = useReactFlow();
  const storeApi = useStoreApi();
  const updateNodeInternals = useUpdateNodeInternals();
  const saved = useRef<Positions>(readPositions(p.storageKey));
  useEffect(() => { saved.current = readPositions(p.storageKey); }, [p.storageKey, p.arrangeToken]);
  const q = p.search.trim();
  const hits = useMemo(() => new Set(p.graph.nodes.filter((n) => matches(n, q)).map((n) => n.id)), [p.graph, q]);
  const hasOut = useMemo(() => new Set(p.graph.edges.map((e) => e.source)), [p.graph]);

  const build = useCallback((): Node[] => p.graph.nodes.map((n) => ({
    id: n.id,
    type: n.kind,
    position: saved.current[n.id] ?? n.position,
    style: { width: n.width, height: n.height },
    width: n.width,
    height: n.height,
    draggable: true,
    connectable: !p.readOnly && n.kind === 'task',
    data: {
      node: n, isAr: p.isAr, readOnly: p.readOnly, problems: p.problems.get(n.id) ?? 0, problemRows: p.problemRows.get(n.id) ?? [],
      selected: p.selectedNode === n.id, dimmed: !!q && !hits.has(n.id), hit: !!q && hits.has(n.id), hasOut: hasOut.has(n.id),
      onRow: (row: OutcomeRow) => p.onRow(n, row), onMore: () => p.onMore(n),
    } satisfies FlowNodeData,
  })), [p, q, hits, hasOut]);

  const [nodes, setNodes, onNodesChange] = useNodesState<Node>(build());
  useEffect(() => {
    setNodes((prev) => {
      const old = new Map(prev.map((n) => [n.id, n]));
      return build().map((n) => {
        const o = old.get(n.id);
        return o && saved.current[n.id] ? { ...n, position: o.position } : n;
      });
    });
  }, [build, setNodes]);
  useEffect(() => {
    // "Re-arrange": the computed layout again, then fit it on screen.
    if (!p.arrangeToken) return;
    setNodes(build());
    window.setTimeout(() => rf.fitView({ padding: 0.12, duration: 300 }), 50);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.arrangeToken]);
  // Fit the whole process once the surface has its final size (and when it
  // changes, e.g. a phone rotating), until the person pans or zooms.
  const touched = useRef(false);
  useEffect(() => {
    const el = storeApi.getState().domNode;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let t = 0;
    const ro = new ResizeObserver(() => {
      window.clearTimeout(t);
      t = window.setTimeout(() => { if (!touched.current) void rf.fitView({ padding: 0.12, maxZoom: 1 }); }, 120);
    });
    ro.observe(el);
    return () => { ro.disconnect(); window.clearTimeout(t); };
  }, [rf, storeApi]);
  useEffect(() => {
    if (!p.focusToken || !hits.size) return;
    rf.fitView({ nodes: [...hits].map((id) => ({ id })), padding: 0.4, duration: 300, maxZoom: 1.1 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.focusToken]);

  const edges: Edge[] = useMemo(() => p.graph.edges.map((e) => ({
    id: e.id, source: e.source, target: e.target, sourceHandle: e.sourceHandle, targetHandle: e.targetHandle ?? 'in', type: 'labelled',
    markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16, color: p.problemEdges.has(e.id) ? '#DC2626' : e.style === 'dotted' ? '#7C3AED' : e.style === 'dashed' ? '#8A8F96' : '#B8734F' },
    data: { edge: e, isAr: p.isAr, problem: p.problemEdges.has(e.id), selected: p.selectedEdge === e.id, dimmed: !!q && !(hits.has(e.source) || hits.has(e.target)), onPick: p.onEdge } satisfies FlowEdgeData,
    zIndex: p.selectedEdge === e.id ? 5 : 0,
  })), [p.graph, p.isAr, p.problemEdges, p.selectedEdge, p.onEdge, q, hits]);

  // Some environments (headless browsers) do not measure handles on mount;
  // backfill missing handle bounds from the DOM (as the Workflow canvas does).
  useEffect(() => {
    const patch = () => {
      const state = storeApi.getState();
      const container = state.domNode;
      if (!container) return;
      const zoom = state.transform?.[2] ?? 1;
      const lookup = new Map(state.nodeLookup);
      let changed = false;
      for (const n of lookup.values()) {
        if (n.internals?.handleBounds) continue;
        const el = container.querySelector(`.react-flow__node[data-id="${CSS.escape(n.id)}"]`) as HTMLElement | null;
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        if (!rect.width) continue;
        const bounds = (type: 'source' | 'target') => Array.from(el.querySelectorAll(`.react-flow__handle.${type}`)).map((h) => {
          const r = (h as HTMLElement).getBoundingClientRect();
          return { id: h.getAttribute('data-handleid'), type, nodeId: n.id, position: h.getAttribute('data-handlepos') as never,
            x: (r.left - rect.left) / zoom, y: (r.top - rect.top) / zoom, width: (h as HTMLElement).offsetWidth, height: (h as HTMLElement).offsetHeight };
        });
        lookup.set(n.id, { ...n, measured: { width: el.offsetWidth, height: el.offsetHeight }, internals: { ...n.internals, handleBounds: { source: bounds('source'), target: bounds('target') } } as typeof n.internals });
        changed = true;
      }
      if (changed) {
        storeApi.setState({ nodeLookup: lookup, nodes: state.nodes.map((un) => ({ ...un, measured: lookup.get(un.id)?.measured ?? un.measured })), nodesInitialized: true });
        updateNodeInternals([...lookup.keys()]);
      }
    };
    const t = window.setInterval(patch, 150);
    patch();
    return () => window.clearInterval(t);
  }, [storeApi, updateNodeInternals]);

  const onConnectEnd: OnConnectEnd = useCallback((event, state) => {
    if (p.readOnly) return;
    const from = state.fromNode?.id;
    const handle = state.fromHandle?.id;
    if (!from || !handle) return;
    let target = state.toNode?.id ?? null;
    if (!target) {
      const point = 'changedTouches' in event ? event.changedTouches[0] : event;
      const el = point ? document.elementsFromPoint(point.clientX, point.clientY).map((x) => x.closest('.react-flow__node')).find(Boolean) : null;
      target = el?.getAttribute('data-id') ?? null;
    }
    if (!target || target === from) return;
    p.onDrop(from, handle, target);
  }, [p]);

  return (
    <ReactFlow
      nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
      onNodesChange={onNodesChange}
      onNodeDragStop={(_e, n) => { saved.current = { ...saved.current, [n.id]: n.position }; writePositions(p.storageKey, saved.current); }}
      onNodeClick={(_e, n) => p.onNode((n.data as FlowNodeData).node)}
      onEdgeClick={(_e, e) => p.onEdge((e.data as FlowEdgeData).edge)}
      onConnectEnd={onConnectEnd}
      onMoveStart={(e) => { if (e) touched.current = true; }}
      nodesConnectable={!p.readOnly}
      connectionRadius={36}
      fitView fitViewOptions={{ padding: 0.12, maxZoom: 1 }}
      minZoom={0.15} maxZoom={1.6}
      proOptions={{ hideAttribution: true }}
      deleteKeyCode={null}
      elevateEdgesOnSelect
    >
      <Background gap={20} size={1} color="rgba(74,78,84,0.12)" />
      <Controls showInteractive={false} position={p.isAr ? 'bottom-right' : 'bottom-left'} />
      <MiniMap pannable zoomable position={p.isAr ? 'bottom-left' : 'bottom-right'} className="hidden sm:block" nodeStrokeWidth={2}
        nodeColor={(n) => ({ trigger: '#C7D2FE', task: '#F3D9C6', event: '#BAE6FD', sequence: '#DDD6FE', end: '#D1D5DB', goto: '#F5E6CC', service: '#99F6E4', wait: '#E5E7EB', process: '#F3D9C6' } as Record<string, string>)[n.type ?? ''] ?? '#E5E7EB'} />
    </ReactFlow>
  );
}

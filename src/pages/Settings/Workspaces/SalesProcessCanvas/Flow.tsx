/**
 * React Flow surface of one process canvas (or the overview map). Positions
 * come from graph.ts; boxes the person dragged keep their place per process
 * in localStorage (try/catch — the canvas works without it) until
 * "Re-arrange". Dragging from an outcome handle onto a box re-routes that
 * outcome (the parent validates and explains refusals).
 *
 * Readability: a canvas opens readable (never below 0.7 on desktop, 0.55 on
 * phones) with its trigger and first steps in view, top-aligned on the side
 * the process starts from, instead of shrinking the whole graph; "Fit all"
 * shows everything. Hovering a box or an outcome row highlights its lines and
 * dims the rest. Line pills that are always shown are placed so they never
 * overlap each other or a box (shifted up/down, else shown only on hover);
 * below zoom 0.6 they appear only on hover or selection.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Background, Controls, MarkerType, MiniMap, ReactFlow, ReactFlowProvider, useNodesState, useReactFlow, useStoreApi, useUpdateNodeInternals,
  type Edge, type Node, type OnConnectEnd, type Viewport,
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
  /** Changes when "Fit all" is pressed. */
  fitToken: number;
  /** Show the minimap (off by default: it covers boxes on smaller screens). */
  showMap?: boolean;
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

export const MIN_OPEN_ZOOM = { desktop: 0.7, phone: 0.55 } as const;
/** The first view of a canvas: the whole graph when it fits at a readable
 *  zoom, else a readable zoom with the trigger at the top of the side the
 *  process starts from (left in English, right in Arabic). */
export function initialViewport(nodes: Array<{ kind?: string; type?: string; position: { x: number; y: number }; width?: number; height?: number }>,
  size: { w: number; h: number }, isAr: boolean): Viewport {
  const phone = size.w < 640;
  const minOpen = phone ? MIN_OPEN_ZOOM.phone : MIN_OPEN_ZOOM.desktop;
  const pad = phone ? 12 : 24;
  if (!nodes.length) return { x: 0, y: 0, zoom: 1 };
  const minX = Math.min(...nodes.map((n) => n.position.x)); const minY = Math.min(...nodes.map((n) => n.position.y));
  const maxX = Math.max(...nodes.map((n) => n.position.x + (n.width ?? 0))); const maxY = Math.max(...nodes.map((n) => n.position.y + (n.height ?? 0)));
  const bw = Math.max(1, maxX - minX); const bh = Math.max(1, maxY - minY);
  const fit = Math.min((size.w - 2 * pad) / bw, (size.h - 2 * pad) / bh);
  if (fit >= minOpen) {
    const zoom = Math.min(1, fit);
    return { x: (size.w - bw * zoom) / 2 - minX * zoom, y: Math.max(pad, (size.h - bh * zoom) / 2) - minY * zoom, zoom };
  }
  const zoom = phone ? 0.6 : 0.85;
  const trigger = nodes.find((n) => (n.kind ?? n.type) === 'trigger') ?? nodes[0]!;
  const x = isAr ? size.w - pad - (trigger.position.x + (trigger.width ?? 0)) * zoom : pad - trigger.position.x * zoom;
  return { x, y: pad - minY * zoom, zoom };
}

export default function Flow(props: FlowProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const read = () => { if (el.clientWidth && el.clientHeight) setSize((s) => (s && s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight })); };
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={wrap} style={{ position: 'absolute', inset: 0 }}>
      {size && <ReactFlowProvider><FlowInner {...props} size={size} /></ReactFlowProvider>}
    </div>
  );
}

function FlowInner(p: FlowProps & { size: { w: number; h: number } }) {
  const rf = useReactFlow();
  const storeApi = useStoreApi();
  const updateNodeInternals = useUpdateNodeInternals();
  const saved = useRef<Positions>(readPositions(p.storageKey));
  useEffect(() => { saved.current = readPositions(p.storageKey); }, [p.storageKey, p.arrangeToken]);
  const q = p.search.trim();
  const hits = useMemo(() => new Set(p.graph.nodes.filter((n) => matches(n, q)).map((n) => n.id)), [p.graph, q]);
  const hasOut = useMemo(() => new Set(p.graph.edges.map((e) => e.source)), [p.graph]);
  const [hover, setHover] = useState<{ node: string; handle?: string } | null>(null);
  const [layoutTick, setLayoutTick] = useState(0);

  // What is in focus (hover first, then the selection): its lines are
  // highlighted, everything else is dimmed.
  const focus = useMemo(() => {
    const f = hover ?? (p.selectedNode ? { node: p.selectedNode } : null);
    if (!f && !p.selectedEdge) return null;
    const edges = new Set<string>(); const nodes = new Set<string>();
    for (const e of p.graph.edges) {
      const fromRow = (r: ProcessEdge['ref']) => r.kind === 'outcome' && f?.handle && `${r.system ? 's' : 'o'}:${r.value}` === f.handle;
      const on = e.id === p.selectedEdge || (f && (f.handle
        ? e.source === f.node && (e.sourceHandle === f.handle || (e.refs ?? [e.ref]).some(fromRow))
        : e.source === f.node || e.target === f.node));
      if (on) { edges.add(e.id); nodes.add(e.source); nodes.add(e.target); }
    }
    if (f) nodes.add(f.node);
    return { edges, nodes };
  }, [hover, p.selectedNode, p.selectedEdge, p.graph]);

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
      faint: !!focus && !focus.nodes.has(n.id), hoverRow: hover?.node === n.id ? hover.handle ?? null : null,
      onRow: (row: OutcomeRow) => p.onRow(n, row), onMore: () => p.onMore(n),
      onRowHover: (handle: string | null) => setHover(handle ? { node: n.id, handle } : { node: n.id }),
    } satisfies FlowNodeData,
  })), [p, q, hits, hasOut, focus, hover]);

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

  // The first view (computed from the known box sizes, so it does not wait for
  // the browser to measure anything), again after "Re-arrange" and when the
  // surface is resized before the person has panned or zoomed.
  const touched = useRef(false);
  const openView = useCallback(() => initialViewport(build(), p.size, p.isAr), [build, p.size, p.isAr]);
  const [defaultViewport] = useState<Viewport>(() => openView());
  useEffect(() => {
    if (!p.arrangeToken) return;
    setNodes(build());
    touched.current = false;
    void rf.setViewport(initialViewport(p.graph.nodes.map((n) => ({ ...n, type: n.kind })), p.size, p.isAr), { duration: 250 });
    setLayoutTick((t) => t + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.arrangeToken]);
  const firstSize = useRef(p.size);
  useEffect(() => {
    if (firstSize.current === p.size || touched.current) return;
    void rf.setViewport(openView());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.size]);
  useEffect(() => {
    if (!p.fitToken) return;
    touched.current = true;
    void rf.fitView({ padding: 0.06, duration: 300, minZoom: 0.1, maxZoom: 1 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.fitToken]);
  useEffect(() => {
    if (!p.focusToken || !hits.size) return;
    touched.current = true;
    void rf.fitView({ nodes: [...hits].map((id) => ({ id })), padding: 0.4, duration: 300, maxZoom: 1.1 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.focusToken]);

  // Placement of the pills that are always shown: none may overlap another
  // pill or a box. Overlaps do not depend on the zoom (pills scale with the
  // canvas), so this runs when the layout changes, not on every pan or zoom.
  const [offsets, setOffsets] = useState<Record<string, number | null>>({});
  useEffect(() => {
    const run = () => {
      const st = storeApi.getState();
      const dom = st.domNode;
      if (!dom) return;
      const zoom = st.transform[2] || 1;
      const boxes = [...dom.querySelectorAll('.react-flow__node')].map((n) => n.getBoundingClientRect());
      const pills = [...dom.querySelectorAll<HTMLElement>('.spc-edge-label[data-permanent="true"]')]
        .map((el) => ({ id: el.dataset.edge!, dy: Number(el.dataset.dy || 0), r: el.getBoundingClientRect() }))
        .filter((x) => x.r.width > 0)
        .map((x) => ({ id: x.id, top: x.r.top - x.dy * zoom, left: x.r.left, w: x.r.width, h: x.r.height }))
        .sort((a, b) => a.top - b.top || a.left - b.left);
      const hit = (a: { left: number; top: number; w: number; h: number }, b: DOMRect | { left: number; top: number; right: number; bottom: number }) =>
        a.left < b.right - 1 && b.left < a.left + a.w - 1 && a.top < b.bottom - 1 && b.top < a.top + a.h - 1;
      const placed: Array<{ left: number; top: number; right: number; bottom: number }> = [];
      const next: Record<string, number | null> = {};
      for (const pl of pills) {
        const step = pl.h + 4;
        let found: number | null = null;
        for (const k of [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6]) {
          const cand = { left: pl.left, top: pl.top + k * step, w: pl.w, h: pl.h };
          if (boxes.some((b) => hit(cand, b)) || placed.some((b) => hit(cand, b))) continue;
          found = (k * step) / zoom;
          placed.push({ left: cand.left, top: cand.top, right: cand.left + cand.w, bottom: cand.top + cand.h });
          break;
        }
        next[pl.id] = found;
      }
      setOffsets((cur) => (JSON.stringify(cur) === JSON.stringify(next) ? cur : next));
    };
    const timers = [250, 700, 1500].map((ms) => window.setTimeout(run, ms));
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [p.graph, layoutTick, storeApi]);

  const edges: Edge[] = useMemo(() => p.graph.edges.map((e) => {
    const lit = !!focus?.edges.has(e.id);
    return {
      id: e.id, source: e.source, target: e.target, sourceHandle: e.sourceHandle, targetHandle: e.targetHandle ?? 'in', type: 'labelled',
      markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16, color: p.problemEdges.has(e.id) ? 'var(--standard-danger)' : e.style === 'dotted' ? 'var(--standard-earth)' : e.style === 'dashed' ? 'var(--standard-quiet)' : 'var(--standard-copper)' },
      data: {
        edge: e, isAr: p.isAr, problem: p.problemEdges.has(e.id), selected: p.selectedEdge === e.id, lit,
        dimmed: (!!q && !(hits.has(e.source) || hits.has(e.target))) || (!!focus && !lit),
        permanent: !e.quiet && offsets[e.id] !== null, dy: offsets[e.id] ?? 0, onPick: p.onEdge,
      } satisfies FlowEdgeData,
      zIndex: lit || p.selectedEdge === e.id ? 5 : 0,
    };
  }), [p.graph, p.isAr, p.problemEdges, p.selectedEdge, p.onEdge, q, hits, focus, offsets]);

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
      onNodeDragStop={(_e, n) => { saved.current = { ...saved.current, [n.id]: n.position }; writePositions(p.storageKey, saved.current); setLayoutTick((t) => t + 1); }}
      onNodeClick={(_e, n) => p.onNode((n.data as FlowNodeData).node)}
      onEdgeClick={(_e, e) => p.onEdge((e.data as FlowEdgeData).edge)}
      onNodeMouseEnter={(_e, n) => setHover((h) => (h?.node === n.id ? h : { node: n.id }))}
      onNodeMouseLeave={() => setHover(null)}
      onConnectEnd={onConnectEnd}
      onMoveStart={(e) => { if (e) touched.current = true; }}
      nodesConnectable={!p.readOnly}
      connectionRadius={36}
      defaultViewport={defaultViewport}
      minZoom={0.1} maxZoom={1.6}
      proOptions={{ hideAttribution: true }}
      deleteKeyCode={null}
      elevateEdgesOnSelect
    >
      <Background gap={20} size={1} color="color-mix(in srgb, var(--standard-shade) 12%, transparent)" />
      <Controls showInteractive={false} showFitView={false} position={p.isAr ? 'bottom-right' : 'bottom-left'} />
      {p.showMap && <MiniMap pannable zoomable position={p.isAr ? 'bottom-left' : 'bottom-right'} className="hidden sm:block" style={{ width: 160, height: 100 }} nodeStrokeWidth={2}
        nodeColor={(n) => ({ trigger: 'color-mix(in srgb, var(--standard-shade) 30%, var(--standard-white))', task: 'var(--standard-sand)', event: 'color-mix(in srgb, var(--standard-quiet) 30%, var(--standard-white))', sequence: 'color-mix(in srgb, var(--standard-earth) 30%, var(--standard-white))', end: 'var(--standard-sand)', goto: 'var(--standard-sand)', service: 'color-mix(in srgb, var(--standard-shade) 20%, var(--standard-white))', wait: 'var(--standard-sand)', process: 'var(--standard-sand)' } as Record<string, string>)[n.type ?? ''] ?? 'var(--standard-sand)'} />}
    </ReactFlow>
  );
}

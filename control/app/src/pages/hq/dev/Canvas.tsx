// The board's canvas: the app's existing @xyflow/react canvas with boxes and arrows. Select one box by clicking,
// several with Ctrl/⌘-click, or a group by drawing a box around them (Shift-drag, or the "select an area" switch).
// Dragging a box keeps its place; drawing from a box's handle to another draws an arrow.
import {
  Background, ConnectionMode, Controls, Handle, MarkerType, Position, ReactFlow, ReactFlowProvider, SelectionMode, useNodesInitialized, useNodesState, useReactFlow,
  type Connection, type Edge, type Node, type NodeProps, type OnSelectionChangeParams,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { BoxSelect, Hand } from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useHqText } from '../../../hqI18n';
import { useT } from './devUi';

export type BoxData = {
  title: string;
  /** Small lines under the title: status chips, roles, counts. */
  body?: ReactNode;
  /** Pictures of the screens the step uses. */
  pictures?: ReactNode;
  tone?: 'plain' | 'danger' | 'success';
  child?: boolean;
  rtl?: boolean;
} & Record<string, unknown>;

export type BoxNode = Node<BoxData, 'box'>;

const Box = memo(function Box({ data, selected }: NodeProps<BoxNode>) {
  const rtl = Boolean(data.rtl);
  const border = selected ? 'border-2 border-brand-copper ring-2 ring-brand-copper/30' : data.tone === 'danger' ? 'border border-[#8E2F22]/50' : data.tone === 'success' ? 'border border-[#2F5634]/50' : 'border border-brand-earth/25';
  return (
    <div dir="auto" className={`w-[260px] rounded-xl bg-white p-3 text-start shadow-sm ${border} ${data.child ? 'bg-brand-sand/30' : ''}`}>
      <Handle type="target" position={rtl ? Position.Right : Position.Left} className="!h-3 !w-3 !border-2 !border-white !bg-brand-shade" />
      <p className="text-base font-bold leading-6 text-brand-shade">{data.title}</p>
      {data.body && <div className="mt-2 flex flex-wrap gap-1 text-sm text-brand-earth">{data.body}</div>}
      {data.pictures && <div className="mt-2 flex gap-1 overflow-hidden">{data.pictures}</div>}
      <Handle type="source" position={rtl ? Position.Left : Position.Right} className="!h-3 !w-3 !border-2 !border-white !bg-brand-copper" />
    </div>
  );
});

const nodeTypes = { box: Box };

export type CanvasItem = { id: string; x: number | null; y: number | null; data: BoxData };

/** Where a box without a stored place goes: rows of four, in order. */
export function defaultPlace(index: number) {
  return { x: (index % 4) * 320, y: Math.floor(index / 4) * 220 };
}

function CanvasInner({ items, edges, selected, onSelect, onOpen, onMoved, onConnect, onEdgeClick, canConnect, label, focusId }: {
  items: CanvasItem[];
  edges: { id: string; from: string; to: string; label?: string; dashed?: boolean }[];
  selected: ReadonlySet<string>;
  onSelect: (ids: string[]) => void;
  onOpen?: (id: string) => void;
  onMoved?: (moved: { id: string; x: number; y: number }[]) => void;
  onConnect?: (from: string, to: string) => void;
  onEdgeClick?: (id: string) => void;
  canConnect: boolean;
  label: string;
  /** A box to bring into view (the step whose panel just opened beside the board). */
  focusId?: string | null;
}) {
  const T = useT();
  const { language } = useHqText();
  // In Arabic the flow runs from right to left: stored places are mirrored on the way in and out.
  const flip = language === 'ar' ? -1 : 1;
  const [areaMode, setAreaMode] = useState(false);
  const touched = useRef(0);
  // Arrows follow the drag: from the box the drag started on to the box it ended on, whichever dot was used.
  const startedOn = useRef<'source' | 'target' | null>(null);
  const initial = useMemo<BoxNode[]>(() => items.map((item, index) => {
    const place = item.x !== null && item.y !== null ? { x: item.x, y: item.y } : defaultPlace(index);
    // A starting size, so a box is drawn (and the board can fit) even before the browser has measured it.
    return { id: item.id, type: 'box', data: { ...item.data, rtl: flip < 0 }, selected: selected.has(item.id), position: { x: place.x * flip, y: place.y }, initialWidth: 260, initialHeight: 96 };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [items, flip]);
  const [nodes, setNodes, onNodesChange] = useNodesState<BoxNode>(initial);
  // Open readable: fit once the boxes are measured, never below 0.6 (a large map is then scrolled, not shrunk).
  const measured = useNodesInitialized();
  const { fitView } = useReactFlow();
  const [fitted, setFitted] = useState(false);
  useEffect(() => {
    if (!measured || fitted) return;
    setFitted(true);
    requestAnimationFrame(() => { void fitView({ padding: 0.15, maxZoom: 1, minZoom: 0.6 }); });
  }, [measured, fitted, fitView]);
  // When a side panel opens or closes the board changes width: bring the chosen box (or everything) back into view.
  useEffect(() => {
    if (!fitted) return;
    const timer = setTimeout(() => {
      void fitView(focusId ? { nodes: [{ id: focusId }], padding: 0.6, maxZoom: 1, minZoom: 0.6, duration: 200 } : { padding: 0.15, maxZoom: 1, minZoom: 0.6, duration: 200 });
    }, 60);
    return () => clearTimeout(timer);
  }, [focusId]); // eslint-disable-line react-hooks/exhaustive-deps
  // New data keeps each box's measured size: replacing a node without it leaves the box hidden until it resizes.
  const firstItems = useRef(initial);
  useEffect(() => {
    if (firstItems.current === initial) return;
    setNodes((current) => {
      const before = new Map(current.map((node) => [node.id, node]));
      return initial.map((node) => ({ ...node, selected: selected.has(node.id), ...(before.get(node.id)?.measured ? { measured: before.get(node.id)!.measured } : {}) }));
    });
  }, [initial]); // eslint-disable-line react-hooks/exhaustive-deps
  // Fit again once web fonts arrive: they change every box's height after the first measurement.
  useEffect(() => {
    let live = true;
    void document.fonts?.ready.then(() => { if (live) requestAnimationFrame(() => { void fitView({ padding: 0.15, maxZoom: 1, minZoom: 0.6 }); }); });
    return () => { live = false; };
  }, [fitView]);
  useEffect(() => { setNodes((current) => current.map((node) => (node.selected === selected.has(node.id) ? node : { ...node, selected: selected.has(node.id) }))); }, [selected, setNodes]);

  const titles = useMemo(() => new Map(items.map((item) => [item.id, item.data.title])), [items]);
  const flowEdges = useMemo<Edge[]>(() => edges.map((edge) => ({
    id: edge.id, source: edge.from, target: edge.to, label: edge.label || undefined,
    ariaLabel: T(`سهم من «${titles.get(edge.from) ?? ''}» إلى «${titles.get(edge.to) ?? ''}»${edge.label ? `: ${edge.label}` : ''}`, `Arrow from “${titles.get(edge.from) ?? ''}” to “${titles.get(edge.to) ?? ''}”${edge.label ? `: ${edge.label}` : ''}`),
    markerEnd: { type: MarkerType.ArrowClosed, color: '#B8734F' },
    style: { stroke: '#B8734F', strokeWidth: 1.8, strokeDasharray: edge.dashed ? '6 5' : undefined },
    labelStyle: { fontSize: 13, fill: '#6B4226' }, interactionWidth: 18,
  })), [edges, titles]); // eslint-disable-line react-hooks/exhaustive-deps

  const selectionChange = useCallback(({ nodes: picked }: OnSelectionChangeParams) => {
    // Only a selection the person made on the canvas goes up; ones the list pushed in are echoes.
    if (Date.now() - touched.current > 1500) return;
    const ids = picked.map((node) => node.id).sort();
    const current = [...selected].sort();
    if (ids.join('|') !== current.join('|')) onSelect(ids);
  }, [onSelect, selected]);

  return (
    <div
      className="relative h-[clamp(420px,calc(100vh_-_320px),760px)] w-full overflow-hidden rounded-2xl border border-brand-earth/20 bg-brand-cream"
      dir="ltr"
      onPointerDownCapture={() => { touched.current = Date.now(); }}
      onPointerUpCapture={() => { touched.current = Date.now(); }}
      onKeyDownCapture={() => { touched.current = Date.now(); }}
    >
      <ReactFlow
        aria-label={label}
        nodes={nodes}
        edges={flowEdges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onSelectionChange={selectionChange}
        onNodeDoubleClick={(_, node) => onOpen?.(node.id)}
        onNodeDragStop={(_, __, moved) => onMoved?.(moved.map((node) => ({ id: node.id, x: Math.round(node.position.x * flip), y: Math.round(node.position.y) })))}
        onConnectStart={(_, params) => { startedOn.current = params.handleType ?? null; }}
        onConnect={(connection: Connection) => {
          if (!connection.source || !connection.target || connection.source === connection.target) return;
          if (startedOn.current === 'target') onConnect?.(connection.target, connection.source);
          else onConnect?.(connection.source, connection.target);
          startedOn.current = null;
        }}
        onEdgeClick={(_, edge) => onEdgeClick?.(edge.id)}
        nodesConnectable={canConnect}
        connectionMode={ConnectionMode.Loose}
        nodesDraggable={Boolean(onMoved)}
        selectionOnDrag={areaMode}
        panOnDrag={areaMode ? [1, 2] : true}
        selectionMode={SelectionMode.Partial}
        multiSelectionKeyCode={['Meta', 'Control']}
        selectionKeyCode="Shift"
        deleteKeyCode={null}
        minZoom={0.3}
        maxZoom={1.6}
        proOptions={{ hideAttribution: true }}
      >
        <Background gap={20} size={1} color="#E8D9C0" />
        <Controls showInteractive={false} position="bottom-left" className="[&_button]:!h-11 [&_button]:!w-11" />
      </ReactFlow>
      <div className="absolute end-3 top-3 z-10 flex gap-2" dir="auto">
        <button
          type="button"
          aria-pressed={areaMode}
          onClick={() => setAreaMode((value) => !value)}
          className={`inline-flex min-h-11 items-center gap-2 rounded-xl border px-3 text-sm font-bold focus-visible:outline-2 focus-visible:outline-brand-earth ${areaMode ? 'border-2 border-brand-copper bg-brand-sand text-brand-earth' : 'border-brand-earth/30 bg-white text-brand-earth'}`}
        >
          {areaMode ? <BoxSelect aria-hidden="true" size={18} /> : <Hand aria-hidden="true" size={18} />}
          {areaMode ? T('العودة لتحريك اللوحة', 'Back to moving the board') : T('تحديد منطقة بالسحب', 'Select an area by dragging')}
        </button>
      </div>
    </div>
  );
}

export default function Canvas(props: Parameters<typeof CanvasInner>[0]) {
  return <ReactFlowProvider><CanvasInner {...props} /></ReactFlowProvider>;
}

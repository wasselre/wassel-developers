// The flow drawn as a map, read left to right (right to left in Arabic): what starts it, then each
// step as a card. A step with choices lists each button, menu row or rule inside the card, and each
// one has its own line to the step it leads to, so "what happens on this button" reads at a glance.
// Dragging a card keeps its place in the flow; clicking one opens it in the step editor.
import { memo, useEffect, useMemo, useRef } from 'react';
import {
  Background, Handle, MarkerType, Panel, Position, ReactFlow, ReactFlowProvider, useNodesInitialized, useNodesState, useReactFlow, useStore,
  type Edge, type Node, type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { Flag, Maximize, Zap, ZoomIn, ZoomOut } from 'lucide-react';
import { IconButton } from '@/components/ui/standard/Button';
import { layout, linksOf, type Slot } from '@/lib/whatsappFlows/edit';
import type { FlowGraph, FlowNode, FlowTrigger, NodeId } from '@/lib/whatsappFlows/types';
import { NodeIcon } from './flowIcons';
import { nodeLabel, nodeSummary, slotLabel, triggerSummary } from './labels';
import './flows.css';

/** The "what starts it" card: drawn on the map only, never saved in the flow. */
export const TRIGGER_NODE = '__flow_trigger';

const COLUMN = 340;
const GAP = 32;

interface StepData extends Record<string, unknown> {
  node: FlowNode;
  ar: boolean;
  start: boolean;
  selected: boolean;
  problem: boolean;
  onOpen: (id: NodeId | null) => void;
}

interface TriggerData extends Record<string, unknown> {
  triggers: FlowTrigger[];
  ar: boolean;
  selected: boolean;
  problem: boolean;
  onOpen: (id: NodeId | null) => void;
}

/** Steps whose words are a message the customer reads: drawn as a chat bubble. */
const SPOKEN = new Set<FlowNode['type']>(['text', 'buttons', 'list', 'question', 'media', 'template']);

/** A link that is not one of the step's own choices: drawn quieter. */
const quietSlot = (slot: Slot) => slot === 'otherwise' || slot === 'timeout';

function singleNext(node: FlowNode): boolean {
  const links = linksOf(node);
  return links.length === 1 && links[0]?.slot === 'next';
}

/** About how tall a card is drawn, so cards in one column do not overlap before anyone drags them. */
function cardHeight(node: FlowNode, ar: boolean): number {
  const links = linksOf(node);
  const words = nodeSummary(node, ar);
  const bubble = words ? Math.min(3, Math.ceil(words.length / 32)) * 21 + 34 : 24;
  const rows = singleNext(node) ? 0 : links.length * 37;
  return 46 + 24 + bubble + rows;
}

/**
 * Where each card goes: a saved place wins; otherwise the shared layout's column, with the cards of
 * one column stacked by their drawn height.
 */
export function placeCards(graph: FlowGraph, ar: boolean): Record<NodeId, { x: number; y: number }> {
  const placed = layout(graph);
  const saved = graph.positions ?? {};
  const columns = new Map<number, Array<{ node: FlowNode; row: number }>>();
  const out: Record<NodeId, { x: number; y: number }> = {};
  for (const node of graph.nodes) {
    const keep = saved[node.id];
    if (keep) { out[node.id] = keep; continue; }
    const at = placed[node.id] ?? { x: 0, y: 0 };
    const column = Math.round(at.x / 300);
    const list = columns.get(column) ?? [];
    list.push({ node, row: Math.round(at.y / 170) });
    columns.set(column, list);
  }
  for (const [column, list] of columns) {
    let y = 0;
    for (const { node } of list.sort((a, b) => a.row - b.row)) {
      out[node.id] = { x: column * COLUMN, y };
      y += cardHeight(node, ar) + GAP;
    }
  }
  return out;
}

const Step = memo(function Step({ data }: NodeProps<Node<StepData>>) {
  const { node, ar, start, selected, problem, onOpen } = data;
  const t = (en: string, arText: string) => (ar ? arText : en);
  const links = linksOf(node);
  const single = singleNext(node);
  const words = nodeSummary(node, ar);
  const out = ar ? Position.Left : Position.Right;
  const choiceSlot = (slot: Slot) => slot.startsWith('choice:') || slot.startsWith('rule:');
  return (
    <div className={`flow-step${selected ? ' is-selected' : ''}${problem ? ' has-problem' : ''}`} dir={ar ? 'rtl' : 'ltr'}>
      <Handle type="target" position={ar ? Position.Right : Position.Left} className="flow-handle flow-handle--target" />
      <button type="button" className="flow-step__open nodrag" onClick={() => onOpen(node.id)}
        aria-label={`${t('Edit the step', 'تعديل الخطوة')}: ${nodeLabel(node.type, ar)}${words ? ` · ${words.slice(0, 60)}` : ''}`}>
        <span className="flow-step__icon"><NodeIcon type={node.type} size={18} /></span>
        <span className="flow-step__kind">{nodeLabel(node.type, ar)}</span>
        {start && <span className="flow-step__badge"><Flag size={14} aria-hidden="true" />{t('Starts here', 'البداية')}</span>}
      </button>
      <div className="flow-step__body">
        {problem && <span className="flow-step__fix">{t('Needs a fix', 'يحتاج إصلاحاً')}</span>}
        {words
          ? SPOKEN.has(node.type) ? <p className="flow-step__bubble" dir="auto">{words}</p> : <p className="flow-step__detail" dir="auto">{words}</p>
          : <p className="flow-step__empty">{node.type === 'end' ? t('The flow ends here.', 'ينتهي المسار هنا.') : t('Not written yet', 'لم تُكتب بعد')}</p>}
      </div>
      {!single && links.length > 0 && (
        <ul className="flow-step__slots">
          {links.map((link) => (
            <li key={link.slot} className={`flow-step__slot${quietSlot(link.slot) ? ' is-quiet' : choiceSlot(link.slot) ? ' is-choice' : ''}`}>
              <span dir="auto">{slotLabel(node, link.slot, ar)}</span>
              <Handle type="source" id={link.slot} position={out} className="flow-handle" />
            </li>
          ))}
        </ul>
      )}
      {single && <Handle type="source" id="next" position={out} className="flow-handle" />}
    </div>
  );
});

const Trigger = memo(function Trigger({ data }: NodeProps<Node<TriggerData>>) {
  const { triggers, ar, selected, problem, onOpen } = data;
  const t = (en: string, arText: string) => (ar ? arText : en);
  return (
    <div className={`flow-trigger${selected ? ' is-selected' : ''}${problem ? ' has-problem' : ''}`} dir={ar ? 'rtl' : 'ltr'}>
      <button type="button" className="flow-step__open nodrag" onClick={() => onOpen(null)} aria-label={t('Edit what starts the flow', 'تعديل ما يبدأ المسار')}>
        <span className="flow-step__icon"><Zap size={18} aria-hidden="true" /></span>
        <span className="flow-step__kind">{t('Starts when', 'يبدأ عند')}</span>
      </button>
      <div className="flow-step__body">
        {triggers.length > 0
          ? <ul className="flow-trigger__list">{triggers.map((trigger, index) => <li key={index} dir="auto">{triggerSummary(trigger, ar)}</li>)}</ul>
          : <span className="flow-step__fix">{t('Choose what starts it', 'اختر ما يبدأه')}</span>}
      </div>
      <Handle type="source" id="start" position={ar ? Position.Left : Position.Right} className="flow-handle" />
    </div>
  );
});

const nodeTypes = { step: Step, trigger: Trigger };

interface Props {
  graph: FlowGraph;
  triggers: FlowTrigger[];
  ar: boolean;
  selected: NodeId | null;
  problems: ReadonlySet<NodeId>;
  triggerProblem: boolean;
  onSelect: (id: NodeId | null) => void;
  onMove: (id: NodeId, position: { x: number; y: number }) => void;
}

function Zoom({ ar }: { ar: boolean }) {
  const flow = useReactFlow();
  const t = (en: string, arText: string) => (ar ? arText : en);
  return (
    <Panel position={ar ? 'bottom-right' : 'bottom-left'}>
      <div className="flow-zoom">
        <IconButton label={t('Zoom in', 'تكبير')} icon={<ZoomIn />} onClick={() => void flow.zoomIn()} />
        <IconButton label={t('Zoom out', 'تصغير')} icon={<ZoomOut />} onClick={() => void flow.zoomOut()} />
        <IconButton label={t('Show the whole flow', 'عرض المسار كاملاً')} icon={<Maximize />} onClick={() => void flow.fitView({ padding: 0.15, maxZoom: 1 })} />
      </div>
    </Panel>
  );
}

/**
 * Opens on the beginning of the flow at full size, as a chat builder does: the "starts when" card at the
 * start edge (right in Arabic, left in English) with the first steps beside it; drag the map or use
 * «Show the whole flow» to see the rest.
 */
function OpeningView({ ar }: { ar: boolean }) {
  const flow = useReactFlow();
  const ready = useNodesInitialized();
  const width = useStore((state) => state.width);
  const done = useRef(false);
  useEffect(() => {
    if (!ready || !width || done.current) return;
    const trigger = flow.getNode(TRIGGER_NODE);
    if (!trigger) return;
    done.current = true;
    const zoom = 1;
    const margin = width < 600 ? 16 : 32;
    const cardWidth = trigger.measured?.width ?? 268;
    const x = ar ? width - margin - (trigger.position.x + cardWidth) * zoom : margin - trigger.position.x * zoom;
    void flow.setViewport({ x, y: 40 - trigger.position.y * zoom, zoom });
  }, [ready, width, ar, flow]);
  return null;
}

/** A step chosen from the side list or a "fix this" link is brought into view when it is off the map's visible part. */
function FollowSelection({ selected }: { selected: NodeId | null }) {
  const flow = useReactFlow();
  const width = useStore((state) => state.width);
  const height = useStore((state) => state.height);
  const last = useRef<NodeId | null>(null);
  useEffect(() => {
    if (selected === last.current) return;
    last.current = selected;
    if (!selected || !width || !height) return;
    const node = flow.getNode(selected);
    if (!node) return;
    const { x, y, zoom } = flow.getViewport();
    const cardWidth = node.measured?.width ?? 268;
    const cardHeight = node.measured?.height ?? 160;
    const left = node.position.x * zoom + x;
    const top = node.position.y * zoom + y;
    const visible = left >= 0 && top >= 0 && left + cardWidth * zoom <= width && top + Math.min(cardHeight * zoom, height) <= height;
    if (!visible) void flow.setCenter(node.position.x + cardWidth / 2, node.position.y + Math.min(cardHeight, height / zoom) / 2, { zoom });
  }, [selected, width, height, flow]);
  return null;
}

function Canvas({ graph, triggers, ar, selected, problems, triggerProblem, onSelect, onMove }: Props) {
  const computed = useMemo<Node[]>(() => {
    const placed = placeCards(graph, ar);
    const flip = (point: { x: number; y: number }) => (ar ? { x: -point.x, y: point.y } : point);
    const start = graph.start ? placed[graph.start] : undefined;
    const trigger: Node<TriggerData> = {
      id: TRIGGER_NODE,
      type: 'trigger',
      draggable: false,
      position: flip({ x: (start?.x ?? 0) - COLUMN, y: start?.y ?? 0 }),
      data: { triggers, ar, selected: selected === null, problem: triggerProblem, onOpen: onSelect },
    };
    return [trigger, ...graph.nodes.map((node): Node<StepData> => ({
      id: node.id,
      type: 'step',
      position: flip(placed[node.id] ?? { x: 0, y: 0 }),
      data: { node, ar, start: graph.start === node.id, selected: selected === node.id, problem: problems.has(node.id), onOpen: onSelect },
    }))];
  }, [graph, triggers, ar, selected, problems, triggerProblem, onSelect]);
  // The canvas moves cards while they are dragged; the flow keeps where they land.
  const [nodes, setNodes, onNodesChange] = useNodesState(computed);
  useEffect(() => setNodes(computed), [computed, setNodes]);
  const edges = useMemo<Edge[]>(() => {
    const marker = { type: MarkerType.ArrowClosed, color: 'var(--standard-earth)', width: 18, height: 18 };
    const known = new Set(graph.nodes.map((node) => node.id));
    const lines: Edge[] = graph.nodes.flatMap((node) => {
      const single = singleNext(node);
      return linksOf(node)
        .filter((link) => link.target !== null && known.has(link.target))
        .map((link) => ({
          id: `${node.id}:${link.slot}`,
          source: node.id,
          sourceHandle: single ? 'next' : link.slot,
          target: link.target as string,
          markerEnd: marker,
          style: { strokeDasharray: quietSlot(link.slot) ? '6 4' : undefined },
        }));
    });
    if (graph.start && known.has(graph.start)) {
      lines.unshift({ id: `${TRIGGER_NODE}:start`, source: TRIGGER_NODE, sourceHandle: 'start', target: graph.start, markerEnd: marker });
    }
    return lines;
  }, [graph]);

  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      onNodesChange={onNodesChange}
      minZoom={0.25}
      maxZoom={1.5}
      nodesConnectable={false}
      nodesFocusable={false}
      edgesFocusable={false}
      elementsSelectable={false}
      onNodeClick={(_event, node) => onSelect(node.id === TRIGGER_NODE ? null : node.id)}
      onPaneClick={() => onSelect(null)}
      onNodeDragStop={(_event, node) => { if (node.id !== TRIGGER_NODE) onMove(node.id, ar ? { x: -node.position.x, y: node.position.y } : node.position); }}
      proOptions={{ hideAttribution: true }}
    >
      <Background gap={20} size={1.5} />
      <Zoom ar={ar} />
      <OpeningView ar={ar} />
      <FollowSelection selected={selected} />
    </ReactFlow>
  );
}

export default function FlowCanvas(props: Props) {
  const t = (en: string, arText: string) => (props.ar ? arText : en);
  return (
    <div className="flow-canvas" role="region" aria-label={t('Map of the flow', 'خريطة المسار')}>
      <ReactFlowProvider><Canvas {...props} /></ReactFlowProvider>
    </div>
  );
}

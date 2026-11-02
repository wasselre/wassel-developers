// The flow drawn as a map: each step a card, each answer a labelled line to the next step.
// Dragging a card keeps its place in the flow; clicking one opens it in the step editor.
import { memo, useEffect, useMemo } from 'react';
import { Background, Controls, Handle, MarkerType, Position, ReactFlow, ReactFlowProvider, useNodesState, type Edge, type Node, type NodeProps } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { layout, linksOf } from '@/lib/whatsappFlows/edit';
import type { FlowGraph, FlowNode, NodeId } from '@/lib/whatsappFlows/types';
import { nodeLabel, nodeSummary, slotLabel } from './labels';

interface StepData extends Record<string, unknown> {
  node: FlowNode;
  ar: boolean;
  start: boolean;
  selected: boolean;
  problem: boolean;
}

const COLORS: Partial<Record<FlowNode['type'], string>> = {
  text: '#2f5d8a', buttons: '#7a3f8a', list: '#7a3f8a', question: '#7a3f8a', media: '#2f5d8a', condition: '#b8734f',
  tag: '#2f6f4f', wait: '#6b6b6b', template: '#2f5d8a', set: '#6b6b6b', handoff: '#a33b3b', end: '#6b6b6b',
};

const Step = memo(function Step({ data }: NodeProps<Node<StepData>>) {
  const { node, ar, start, selected, problem } = data;
  const color = COLORS[node.type] ?? '#6b6b6b';
  return (
    <div className={`w-56 rounded-2xl border-2 bg-white p-3 text-xs shadow-sm ${selected ? 'ring-2 ring-copper' : ''}`} style={{ borderColor: problem ? '#dc2626' : color }} dir={ar ? 'rtl' : 'ltr'}>
      <Handle type="target" position={ar ? Position.Right : Position.Left} />
      <div className="flex items-center gap-1.5 font-bold" style={{ color }}>
        {start && <span aria-hidden>▶</span>}
        {nodeLabel(node.type, ar)}
      </div>
      <p className="mt-1 line-clamp-3 text-charcoal/75" dir="auto">{nodeSummary(node, ar) || '…'}</p>
      {linksOf(node).length > 0 && <Handle type="source" position={ar ? Position.Left : Position.Right} />}
    </div>
  );
});

const nodeTypes = { step: Step };

interface Props {
  graph: FlowGraph;
  ar: boolean;
  selected: NodeId | null;
  problems: ReadonlySet<NodeId>;
  onSelect: (id: NodeId | null) => void;
  onMove: (id: NodeId, position: { x: number; y: number }) => void;
}

function Canvas({ graph, ar, selected, problems, onSelect, onMove }: Props) {
  const computed = useMemo<Array<Node<StepData>>>(() => {
    const placed = layout(graph);
    return graph.nodes.map((node) => ({
      id: node.id,
      type: 'step',
      position: ar ? { x: -(placed[node.id]?.x ?? 0), y: placed[node.id]?.y ?? 0 } : (placed[node.id] ?? { x: 0, y: 0 }),
      data: { node, ar, start: graph.start === node.id, selected: selected === node.id, problem: problems.has(node.id) },
    }));
  }, [graph, ar, selected, problems]);
  // The canvas moves cards while they are dragged; the flow keeps where they land.
  const [nodes, setNodes, onNodesChange] = useNodesState(computed);
  useEffect(() => setNodes(computed), [computed, setNodes]);
  const edges = useMemo<Edge[]>(() => graph.nodes.flatMap((node) => linksOf(node)
    .filter((link) => link.target !== null)
    .map((link) => ({
      id: `${node.id}:${link.slot}`,
      source: node.id,
      target: link.target as string,
      label: slotLabel(node, link.slot, ar),
      markerEnd: { type: MarkerType.ArrowClosed },
      style: { strokeWidth: 1.5 },
      labelStyle: { fontSize: 11 },
    }))), [graph, ar]);

  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      onNodesChange={onNodesChange}
      fitView
      minZoom={0.3}
      nodesConnectable={false}
      onNodeClick={(_e, n) => onSelect(n.id)}
      onPaneClick={() => onSelect(null)}
      onNodeDragStop={(_e, n) => onMove(n.id, ar ? { x: -n.position.x, y: n.position.y } : n.position)}
      proOptions={{ hideAttribution: true }}
    >
      <Background />
      <Controls showInteractive={false} />
    </ReactFlow>
  );
}

export default function FlowCanvas(props: Props) {
  return (
    <div className="h-[560px] w-full rounded-2xl border border-sand/60 bg-cream/30">
      <ReactFlowProvider><Canvas {...props} /></ReactFlowProvider>
    </div>
  );
}

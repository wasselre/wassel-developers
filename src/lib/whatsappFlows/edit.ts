// Editing a flow in the builder: new steps, the links between them, and where they are drawn.
// Pure, so the builder's every change is a new graph and the tests can walk them.

import { nodeExits } from './validate.js';
import type { FlowGraph, FlowNode, FlowNodeType, NodeId } from './types.js';

/** The steps the builder offers. Assigning a conversation waits for its own step. */
export const BUILDER_TYPES: FlowNodeType[] = ['text', 'buttons', 'list', 'question', 'media', 'condition', 'tag', 'wait', 'template', 'set', 'handoff', 'end'];

export function emptyGraph(): FlowGraph {
  return { version: 1, start: null, nodes: [], positions: {} };
}

export function nextNodeId(graph: FlowGraph, type: FlowNodeType): NodeId {
  const taken = new Set(graph.nodes.map((n) => n.id));
  let n = graph.nodes.length + 1;
  while (taken.has(`${type}_${n}`)) n += 1;
  return `${type}_${n}`;
}

export function newNode(type: FlowNodeType, id: NodeId): FlowNode {
  switch (type) {
    case 'text': return { id, type, text: '', next: null };
    case 'media': return { id, type, kind: 'image', link: '', caption: '', next: null };
    case 'buttons': return { id, type, text: '', buttons: [{ id: `${id}_1`, title: '', next: null }], otherwise: null };
    case 'list': return { id, type, text: '', button: '', rows: [{ id: `${id}_1`, title: '', next: null }], otherwise: null };
    case 'question': return { id, type, text: '', saveAs: 'answer', expect: 'text', next: null };
    case 'condition': return { id, type, rules: [{ when: { subject: 'tag', tag: '', op: 'has' }, next: null }], otherwise: null };
    case 'tag': return { id, type, add: [], remove: [], next: null };
    case 'assign': return { id, type, userId: '', next: null };
    case 'handoff': return { id, type, note: '' };
    case 'wait': return { id, type, minutes: 60, next: null };
    case 'template': return { id, type, name: '', language: 'ar', params: [], next: null };
    case 'set': return { id, type, name: 'value', value: '', next: null };
    case 'end': return { id, type };
  }
}

/**
 * A link out of a step: `next`, a reply button or list row (`choice:<id>`), a condition rule
 * (`rule:<index>`), the fallback for anything else typed (`otherwise`), or `timeout`.
 */
export type Slot = 'next' | `choice:${string}` | `rule:${number}` | 'otherwise' | 'timeout';

export interface Link {
  slot: Slot;
  target: NodeId | null;
}

export function linksOf(node: FlowNode): Link[] {
  switch (node.type) {
    case 'buttons':
    case 'list': {
      const choices = node.type === 'buttons' ? node.buttons : node.rows;
      return [
        ...choices.map((c) => ({ slot: `choice:${c.id}` as Slot, target: c.next })),
        { slot: 'otherwise', target: node.otherwise },
        ...(node.timeout ? [{ slot: 'timeout' as Slot, target: node.timeout.next }] : []),
      ];
    }
    case 'question':
      return [{ slot: 'next', target: node.next }, ...(node.timeout ? [{ slot: 'timeout' as Slot, target: node.timeout.next }] : [])];
    case 'condition':
      return [...node.rules.map((r, i) => ({ slot: `rule:${i}` as Slot, target: r.next })), { slot: 'otherwise', target: node.otherwise }];
    case 'handoff':
    case 'end':
      return [];
    default:
      return [{ slot: 'next', target: node.next }];
  }
}

/** Points one link of a step at another step, or at nothing (the flow ends there). */
export function setLink(node: FlowNode, slot: Slot, target: NodeId | null): FlowNode {
  if (slot === 'timeout') {
    if ((node.type === 'buttons' || node.type === 'list' || node.type === 'question') && node.timeout) return { ...node, timeout: { ...node.timeout, next: target } };
    return node;
  }
  if (slot === 'otherwise') {
    if (node.type === 'buttons' || node.type === 'list' || node.type === 'condition') return { ...node, otherwise: target };
    return node;
  }
  if (slot.startsWith('choice:')) {
    const id = slot.slice('choice:'.length);
    if (node.type === 'buttons') return { ...node, buttons: node.buttons.map((b) => (b.id === id ? { ...b, next: target } : b)) };
    if (node.type === 'list') return { ...node, rows: node.rows.map((r) => (r.id === id ? { ...r, next: target } : r)) };
    return node;
  }
  if (slot.startsWith('rule:')) {
    const index = Number(slot.slice('rule:'.length));
    if (node.type === 'condition') return { ...node, rules: node.rules.map((r, i) => (i === index ? { ...r, next: target } : r)) };
    return node;
  }
  return 'next' in node ? ({ ...node, next: target } as FlowNode) : node;
}

export function replaceNode(graph: FlowGraph, node: FlowNode): FlowGraph {
  return { ...graph, nodes: graph.nodes.map((n) => (n.id === node.id ? node : n)) };
}

/** Adds a step; with `after`, the given link of that step leads to it. The first step starts the flow. */
export function addNode(graph: FlowGraph, type: FlowNodeType, after?: { id: NodeId; slot: Slot }): { graph: FlowGraph; id: NodeId } {
  const id = nextNodeId(graph, type);
  const node = newNode(type, id);
  let nodes = [...graph.nodes, node];
  if (after) nodes = nodes.map((n) => (n.id === after.id ? setLink(n, after.slot, id) : n));
  const from = after ? graph.positions?.[after.id] : undefined;
  const positions = { ...(graph.positions ?? {}), [id]: from ? { x: from.x + 300, y: from.y } : { x: 0, y: graph.nodes.length * 150 } };
  return { graph: { ...graph, nodes, positions, start: graph.start ?? id }, id };
}

/** Removes a step; every link to it now ends the flow there. */
export function removeNode(graph: FlowGraph, id: NodeId): FlowGraph {
  const nodes = graph.nodes.filter((n) => n.id !== id).map((n) => {
    let next = n;
    for (const link of linksOf(n)) if (link.target === id) next = setLink(next, link.slot, null);
    return next;
  });
  const positions = { ...(graph.positions ?? {}) };
  delete positions[id];
  return { ...graph, nodes, positions, start: graph.start === id ? null : graph.start };
}

/**
 * Lays out steps left to right by their distance from the start, branches stacked; steps
 * nothing reaches go in a last column. Saved positions win.
 */
export function layout(graph: FlowGraph): Record<NodeId, { x: number; y: number }> {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const depth = new Map<NodeId, number>();
  const queue: NodeId[] = [];
  if (graph.start && byId.has(graph.start)) { depth.set(graph.start, 0); queue.push(graph.start); }
  while (queue.length > 0) {
    const id = queue.shift() as NodeId;
    const node = byId.get(id);
    if (!node) continue;
    for (const next of nodeExits(node)) {
      if (next !== null && byId.has(next) && !depth.has(next)) { depth.set(next, (depth.get(id) ?? 0) + 1); queue.push(next); }
    }
  }
  const last = Math.max(-1, ...depth.values()) + 1;
  const rows = new Map<number, number>();
  const out: Record<NodeId, { x: number; y: number }> = {};
  for (const node of graph.nodes) {
    const column = depth.get(node.id) ?? last;
    const row = rows.get(column) ?? 0;
    rows.set(column, row + 1);
    out[node.id] = graph.positions?.[node.id] ?? { x: column * 300, y: row * 170 };
  }
  return out;
}

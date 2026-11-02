import { describe, expect, it } from 'vitest';
import { addNode, emptyGraph, layout, linksOf, removeNode, setLink } from './edit';
import { checkFlow } from './validate';

describe('editing a flow', () => {
  it('starts with the first step and links each new step after the chosen one', () => {
    let { graph, id: first } = addNode(emptyGraph(), 'text');
    expect(graph.start).toBe(first);
    const menu = addNode(graph, 'buttons', { id: first, slot: 'next' });
    graph = menu.graph;
    expect(linksOf(graph.nodes[0]!)).toEqual([{ slot: 'next', target: menu.id }]);
    const reply = addNode(graph, 'text', { id: menu.id, slot: `choice:${menu.id}_1` });
    graph = reply.graph;
    const buttons = graph.nodes.find((n) => n.id === menu.id)!;
    expect(linksOf(buttons)[0]).toEqual({ slot: `choice:${menu.id}_1`, target: reply.id });
    expect(graph.positions?.[reply.id]?.x).toBeGreaterThan(graph.positions?.[menu.id]?.x ?? 0);
  });

  it('ends the flow where a removed step was, and clears the start', () => {
    const a = addNode(emptyGraph(), 'text');
    const b = addNode(a.graph, 'text', { id: a.id, slot: 'next' });
    let graph = removeNode(b.graph, b.id);
    expect(linksOf(graph.nodes[0]!)).toEqual([{ slot: 'next', target: null }]);
    graph = removeNode(graph, a.id);
    expect(graph.start).toBeNull();
    expect(graph.nodes).toEqual([]);
  });

  it('sets a condition rule and the fallback', () => {
    const c = addNode(emptyGraph(), 'condition');
    const node = setLink(setLink(c.graph.nodes[0]!, 'rule:0', 'x'), 'otherwise', 'y');
    expect(linksOf(node)).toEqual([{ slot: 'rule:0', target: 'x' }, { slot: 'otherwise', target: 'y' }]);
  });

  it('lays steps out by distance from the start, keeping saved places', () => {
    const a = addNode(emptyGraph(), 'text');
    const b = addNode(a.graph, 'text', { id: a.id, slot: 'next' });
    const graph = { ...b.graph, positions: {} };
    const placed = layout(graph);
    expect(placed[a.id]).toEqual({ x: 0, y: 0 });
    expect(placed[b.id]).toEqual({ x: 300, y: 0 });
    expect(layout({ ...graph, positions: { [a.id]: { x: 5, y: 6 } } })[a.id]).toEqual({ x: 5, y: 6 });
  });

  it('builds a flow the checks accept once its texts are filled', () => {
    const a = addNode(emptyGraph(), 'text');
    const graph = { ...a.graph, nodes: [{ ...a.graph.nodes[0]!, text: 'Hello' } as never] };
    expect(checkFlow(graph).errors).toEqual([]);
  });
});

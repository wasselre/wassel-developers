// The workspace whiteboard (owner decision 2026-11-28): one board per workspace. Each process is a frame holding its
// steps; zoomed out the frames read as the process map, zoomed in they open to their steps. Boxes and arrows only:
// clicking a box shows a few small buttons (note, rules, source, screen, ticket), each opening a small panel.
import {
  BaseEdge, ConnectionMode, EdgeLabelRenderer, Handle, MarkerType, NodeResizer, NodeToolbar, Position, ReactFlow, ReactFlowProvider,
  getBezierPath, useNodesState, useReactFlow, useStore,
  type Connection, type Edge, type EdgeProps, type FinalConnectionState, type InternalNode, type Node, type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  Diamond, FileText, Hand, Link2, ListOrdered, Maximize2, Minimize2, Minus, MonitorSmartphone, MousePointer2, NotebookPen, Pencil, Plus,
  RectangleHorizontal, ScanSearch, Scaling, SquareStack, StickyNote, Ticket, Trash2, Waypoints, X,
} from 'lucide-react';
import { createContext, memo, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  addBoardProcess, addBoardStep, deleteBoardLink, deleteEdge, deleteProcess, deleteStep, linkSource, linkStepScreens, loadBoard, loadScreens,
  loadSources, placeOnBoard, saveBoardEdge, saveBoardLink, saveBoardText, saveProcess, saveTicket, unlinkSource,
  type BoardArrow, type BoardPlace, type BoardProcess, type BoardStep, type BoxKind, type DevBoard, type DevScreen, type DevSourceRow,
  type DevWorkspace, type ProcessStatus,
} from '../../../data/dev';
import type { HqSource } from '../../../data/hq';
import { useHqText } from '../../../hqI18n';
import { formatNumber } from '../../../i18n';
import type { Navigate } from '../routes';
import { Loaded, useLoad } from '../ui';
import { kindWords, screenLabel, statusWords, ticketWords, useRefusal, useT } from './devUi';

/** Zoomed out past this, processes show as boxes and their steps are hidden. */
const MAP_BELOW = 0.5;
const STEP_W = 180;
const STEP_H = 70;
const HEAD = 56;
const FRAME_DEFAULT = { w: 900, h: 400 };

type Ui = { kind: 'process' | 'step'; id: string };
type Panel = 'note' | 'rules' | 'sources' | 'screens' | 'ticket' | 'status' | 'delete' | null;

type Ctx = {
  board: DevBoard;
  map: boolean;
  editing: Ui | null;
  setEditing: (ui: Ui | null) => void;
  panel: { ui: Ui; panel: Panel } | null;
  setPanel: (panel: { ui: Ui; panel: Panel } | null) => void;
  rename: (ui: Ui, title: string) => void;
  remove: (ui: Ui) => void;
  focusProcess: (id: string) => void;
  addStepIn: (processId: string, kind: BoxKind) => void;
  apply: (change: (board: DevBoard) => DevBoard) => void;
  fail: (error: unknown) => void;
  toast: (text: string) => void;
  source: HqSource;
  workspace: DevWorkspace;
  navigate: Navigate;
  sources: DevSourceRow[] | null;
  screens: DevScreen[] | null;
  needSources: () => void;
  needScreens: () => void;
  onlyOneSelected: boolean;
  resized: (id: string, r: { x: number; y: number; width: number; height: number }) => void;
  plus: (ui: Ui, side: Position) => void;
};
const BoardCtx = createContext<Ctx | null>(null);
const useBoard = () => useContext(BoardCtx)!;

export default function Whiteboard({ source, workspace, navigate, focus, onChanged }: {
  source: HqSource; workspace: DevWorkspace; navigate: Navigate; focus?: string; onChanged: () => void;
}) {
  const [state, reload] = useLoad(() => loadBoard(source, workspace.key), [source, workspace.key]);
  return (
    <Loaded state={state} onRetry={reload}>{(board) => (
      <ReactFlowProvider>
        <BoardView key={workspace.key} initial={board} source={source} workspace={workspace} navigate={navigate} focus={focus} onChanged={onChanged} reload={reload} />
      </ReactFlowProvider>
    )}</Loaded>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Layout helpers

type Frame = { id: string; x: number; y: number; w: number; h: number };

/** Every process gets a frame: stored, or placed below the others when it has none yet (made by the connector). */
function framesOf(board: DevBoard): Map<string, Frame> {
  const out = new Map<string, Frame>();
  let bottom = 0;
  for (const p of board.processes) if (p.x !== null && p.y !== null) bottom = Math.max(bottom, p.y + (p.h ?? FRAME_DEFAULT.h));
  let col = 0;
  for (const p of board.processes) {
    if (p.x !== null && p.y !== null) out.set(p.id, { id: p.id, x: p.x, y: p.y, w: p.w ?? FRAME_DEFAULT.w, h: p.h ?? FRAME_DEFAULT.h });
    else { out.set(p.id, { id: p.id, x: col % 2 === 0 ? 1060 : 0, y: bottom + 160 + Math.floor(col / 2) * 560, w: FRAME_DEFAULT.w, h: FRAME_DEFAULT.h }); col += 1; }
  }
  return out;
}
/** A step's place in its frame: stored, or in a row from the right when it has none. */
function stepPlace(step: BoardStep, index: number, frame: Frame) {
  // Never over the frame's title bar.
  if (step.x !== null && step.y !== null) return { x: Math.max(0, step.x), y: Math.max(HEAD + 4, step.y) };
  return { x: Math.max(20, frame.w - 220 - (index % 4) * 220), y: HEAD + 30 + Math.floor(index / 4) * 130 };
}
const inside = (f: Frame, x: number, y: number) => x > f.x && x < f.x + f.w && y > f.y && y < f.y + f.h;

// ---------------------------------------------------------------------------------------------------------------

function BoardView({ initial, source, workspace, navigate, focus, onChanged, reload }: {
  initial: DevBoard; source: HqSource; workspace: DevWorkspace; navigate: Navigate; focus?: string; onChanged: () => void; reload: () => void;
}) {
  const T = useT();
  const { language } = useHqText();
  const refusal = useRefusal();
  const flow = useReactFlow();
  const [board, setBoard] = useState(initial);
  const apply = useCallback((change: (b: DevBoard) => DevBoard) => setBoard((b) => change(b)), []);
  // Only crossing the line re-renders the board; the boxes read the exact zoom themselves.
  const map = useStore((s) => s.transform[2] < MAP_BELOW);
  const [editing, setEditing] = useState<Ui | null>(null);
  const [panel, setPanel] = useState<{ ui: Ui; panel: Panel } | null>(null);
  const [message, setMessage] = useState<{ text: string; tone: 'info' | 'danger' } | null>(null);
  const [full, setFull] = useState(false);
  const [listOpen, setListOpen] = useState(() => typeof window === 'undefined' || window.innerWidth >= 900);
  const [hand, setHand] = useState(false);
  const [chosenArrow, setChosenArrow] = useState<string | null>(null);
  const [sources, setSources] = useState<DevSourceRow[] | null>(null);
  const [screens, setScreens] = useState<DevScreen[] | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const toast = useCallback((text: string) => { setMessage({ text, tone: 'info' }); }, []);
  // Full screen is the browser's own (Escape leaves it); where it is refused, the board takes the whole window height.
  useEffect(() => {
    const sync = () => { setFull(document.fullscreenElement === wrap.current); setTimeout(() => void flow.fitView({ padding: 0.08, duration: 200 }), 80); };
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, [flow]);
  const toggleFull = () => {
    const el = wrap.current;
    if (document.fullscreenElement) { void document.exitFullscreen(); return; }
    if (el?.requestFullscreen) { el.requestFullscreen().catch(() => { setFull((v) => !v); el.scrollIntoView({ block: 'start' }); }); return; }
    setFull((v) => !v); el?.scrollIntoView({ block: 'start' });
  };
  const fail = useCallback((error: unknown) => { setMessage({ text: refusal(error), tone: 'danger' }); }, [refusal]);
  useEffect(() => { if (!message) return; const t = setTimeout(() => setMessage(null), message.tone === 'danger' ? 6000 : 2600); return () => clearTimeout(t); }, [message]);

  const frames = useMemo(() => framesOf(board), [board]);

  // ---- Nodes: frames first (xyflow needs a parent before its children), then steps inside them.
  const build = useCallback((prev: Node[]): Node[] => {
    const before = new Map(prev.map((n) => [n.id, n]));
    const out: Node[] = [];
    for (const p of board.processes) {
      const f = frames.get(p.id)!;
      const id = `p:${p.id}`;
      const old = before.get(id);
      out.push({
        id, type: 'process', position: { x: f.x, y: f.y }, width: f.w, height: f.h, data: { id: p.id }, zIndex: 0,
        selected: old?.selected ?? false, dragHandle: map ? undefined : '.wb-frame-head', className: 'wb-frame-node',
        ariaLabel: language === 'ar' ? `الإجراء: ${p.title}` : `Process: ${p.title}`, ...(old?.measured ? { measured: old.measured } : {}),
      });
    }
    const counts = new Map<string, number>();
    for (const s of board.steps) {
      const f = frames.get(s.processId);
      if (!f) continue;
      const index = counts.get(s.processId) ?? 0; counts.set(s.processId, index + 1);
      const id = `s:${s.id}`;
      const old = before.get(id);
      out.push({
        id, type: 'step', parentId: `p:${s.processId}`, position: stepPlace(s, index, f), data: { id: s.id }, zIndex: 2, hidden: map,
        selected: old?.selected ?? false, ariaLabel: s.title, ...(old?.measured ? { measured: old.measured } : {}),
        initialWidth: s.kind === 'note' ? 200 : s.kind === 'decide' ? 160 : STEP_W, initialHeight: s.kind === 'decide' ? 110 : STEP_H,
      });
    }
    return out;
  }, [board, frames, map, language]);
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]);
  useEffect(() => { setNodes((prev) => build(prev)); }, [build, setNodes]);

  // ---- Edges: zoomed in, step arrows and process arrows; zoomed out, process arrows plus every step arrow that crosses.
  const edges = useMemo<Edge[]>(() => {
    const stepProcess = new Map(board.steps.map((s) => [s.id, s.processId]));
    // Each box's centre on the board, so an arrow leaves and enters by the sides that face each other.
    const centre = new Map<string, { x: number; y: number }>();
    for (const f of frames.values()) centre.set(`p:${f.id}`, { x: f.x + f.w / 2, y: f.y + f.h / 2 });
    const counts = new Map<string, number>();
    for (const st of board.steps) {
      const f = frames.get(st.processId); if (!f) continue;
      const i = counts.get(st.processId) ?? 0; counts.set(st.processId, i + 1);
      const at = stepPlace(st, i, f);
      centre.set(`s:${st.id}`, { x: f.x + at.x + (st.kind === 'note' ? 100 : st.kind === 'decide' ? 80 : STEP_W / 2), y: f.y + at.y + (st.kind === 'decide' ? 55 : STEP_H / 2) });
    }
    const sides = (source: string, target: string): [string, string] => {
      const a = centre.get(source), b = centre.get(target);
      if (!a || !b) return ['r', 'l'];
      const dx = b.x - a.x, dy = b.y - a.y;
      if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? ['r', 'l'] : ['l', 'r'];
      return dy >= 0 ? ['b', 't'] : ['t', 'b'];
    };
    const out: Edge[] = [];
    const arrow = (id: string, source: string, target: string, a: Partial<BoardArrow>, kind: 'edge' | 'link' | 'derived', cross: boolean): Edge => ({
      id, source, target, sourceHandle: `a${sides(source, target)[0]}`, targetHandle: `a${sides(source, target)[1]}`,
      type: 'arrow', selectable: kind !== 'derived', selected: id === chosenArrow, zIndex: kind === 'edge' ? 3 : 1,
      data: { kind, arrowId: a.id, label: a.label ?? '', dashed: Boolean(a.dashed), cross },
      markerEnd: { type: MarkerType.ArrowClosed, color: cross || kind !== 'edge' ? '#B8734F' : '#8A7A6C', width: 18, height: 18 },
    });
    if (!map) {
      for (const e of board.edges) {
        if (!stepProcess.has(e.from) || !stepProcess.has(e.to)) continue;
        out.push(arrow(`e:${e.id}`, `s:${e.from}`, `s:${e.to}`, e, 'edge', stepProcess.get(e.from) !== stepProcess.get(e.to)));
      }
      for (const l of board.links) out.push(arrow(`l:${l.id}`, `p:${l.from}`, `p:${l.to}`, { ...l, dashed: true }, 'link', true));
      return out;
    }
    const seen = new Set<string>();
    for (const l of board.links) { seen.add(`${l.from}>${l.to}`); out.push(arrow(`l:${l.id}`, `p:${l.from}`, `p:${l.to}`, l, 'link', true)); }
    for (const e of board.edges) {
      const a = stepProcess.get(e.from), b = stepProcess.get(e.to);
      if (!a || !b || a === b || seen.has(`${a}>${b}`)) continue;
      seen.add(`${a}>${b}`);
      out.push(arrow(`d:${a}>${b}`, `p:${a}`, `p:${b}`, { label: e.label, dashed: e.dashed }, 'derived', true));
    }
    return out;
  }, [board, map, frames, chosenArrow]);

  // ---- Fit: the whole map at first, or the process asked for.
  const fitted = useRef(false);
  useEffect(() => {
    if (fitted.current || nodes.length === 0) return;
    fitted.current = true;
    requestAnimationFrame(() => {
      if (focus && frames.has(focus)) void flow.fitView({ nodes: [{ id: `p:${focus}` }], padding: 0.08, maxZoom: 1.1, minZoom: MAP_BELOW + 0.05 });
      else void flow.fitView({ padding: 0.08, maxZoom: 1 });
    });
  }, [nodes.length, focus, frames, flow]);

  const focusProcess = useCallback((id: string) => {
    setPanel(null);
    setNodes((ns) => ns.map((n) => ({ ...n, selected: n.id === `p:${id}` })));
    void flow.fitView({ nodes: [{ id: `p:${id}` }], padding: 0.08, maxZoom: 1.1, minZoom: MAP_BELOW + 0.05, duration: 400 });
    if (typeof window !== 'undefined' && window.innerWidth < 900) setListOpen(false);
  }, [flow, setNodes]);

  // ---- Writes
  const lists = { sources, screens };
  const needSources = useCallback(() => { if (!sources) loadSources(source, {}).then(setSources, fail); }, [sources, source, fail]);
  const needScreens = useCallback(() => { if (!screens) loadScreens(source, { workspace: workspace.key }).then(setScreens, fail); }, [screens, source, workspace.key, fail]);

  const rename = useCallback((ui: Ui, title: string) => {
    setEditing(null);
    const text = title.trim();
    const current = ui.kind === 'process' ? board.processes.find((p) => p.id === ui.id) : board.steps.find((s) => s.id === ui.id);
    if (!current) return;
    const isNote = ui.kind === 'step' && (current as BoardStep).kind === 'note';
    if (isNote ? text === (current as BoardStep).note : text === current.title) return;
    if (!isNote && text.length < 2) { toast(T('الاسم حرفان على الأقل.', 'A name needs at least two letters.')); return; }
    const values = isNote ? { note: text } : { title: text };
    saveBoardText(source, ui.kind, ui.id, values).then((saved) => {
      apply((b) => ui.kind === 'process'
        ? { ...b, processes: b.processes.map((p) => (p.id === ui.id ? { ...p, ...(saved as BoardProcess), x: p.x, y: p.y, w: p.w, h: p.h } : p)) }
        : { ...b, steps: b.steps.map((s) => (s.id === ui.id ? { ...s, ...(saved as BoardStep), x: s.x, y: s.y } : s)) });
      if (ui.kind === 'process') onChanged();
    }, fail);
  }, [board, source, apply, fail, toast, onChanged, T]);

  const remove = useCallback((ui: Ui) => {
    setPanel(null);
    if (ui.kind === 'process') {
      deleteProcess(source, ui.id).then(() => {
        apply((b) => ({ ...b, processes: b.processes.filter((p) => p.id !== ui.id), steps: b.steps.filter((s) => s.processId !== ui.id),
          links: b.links.filter((l) => l.from !== ui.id && l.to !== ui.id) }));
        toast(T('حُذف الإجراء.', 'Process deleted.')); onChanged();
      }, fail);
      return;
    }
    deleteStep(source, ui.id).then(() => {
      apply((b) => ({ ...b, steps: b.steps.filter((s) => s.id !== ui.id), edges: b.edges.filter((e) => e.from !== ui.id && e.to !== ui.id) }));
      toast(T('حُذف الصندوق.', 'Box deleted.'));
    }, fail);
  }, [source, apply, fail, toast, onChanged, T]);

  /** Grows a frame so its steps fit, after a box lands near or past its edge. */
  const fitFrame = useCallback((processId: string, b: DevBoard) => {
    const f = framesOf(b).get(processId); if (!f) return;
    let w = f.w, h = f.h;
    for (const s of b.steps) if (s.processId === processId && s.x !== null && s.y !== null) { w = Math.max(w, s.x + STEP_W + 40); h = Math.max(h, s.y + STEP_H + 50); }
    if (w === f.w && h === f.h) return;
    apply((bb) => ({ ...bb, processes: bb.processes.map((p) => (p.id === processId ? { ...p, x: f.x, y: f.y, w, h } : p)) }));
    placeOnBoard(source, [{ kind: 'process', id: processId, x: f.x, y: f.y, w, h }]).catch(fail);
  }, [apply, source, fail]);

  const newStep = useCallback(async (processId: string, kind: BoxKind, x: number, y: number, after?: string) => {
    const title = kind === 'decide' ? T('سؤال؟', 'Question?') : kind === 'start' ? T('بداية', 'Start') : kind === 'note' ? T('ملاحظة', 'Note') : T('خطوة جديدة', 'New step');
    try {
      const step = await addBoardStep(source, { processId, kind, title, x: Math.round(Math.max(16, x)), y: Math.round(Math.max(HEAD, y)), ...(after ? { after } : {}) });
      let next: DevBoard | null = null;
      apply((b) => {
        next = { ...b, steps: [...b.steps, step], edges: after ? [...b.edges, { id: `new-${step.id}`, from: after, to: step.id, label: '', dashed: false }] : b.edges };
        return next;
      });
      if (next) fitFrame(processId, next);
      setNodes((ns) => ns.map((n) => ({ ...n, selected: n.id === `s:${step.id}` })));
      setEditing({ kind: 'step', id: step.id });
      // The arrow's real id comes with the next load; keep the board honest about it.
      if (after) loadBoard(source, workspace.key).then((fresh) => apply((b) => ({ ...b, edges: fresh.edges })), () => undefined);
    } catch (error) { fail(error); }
  }, [source, workspace.key, apply, fail, fitFrame, setNodes, T]);

  const newProcess = useCallback(async (x: number, y: number, after?: string) => {
    try {
      const p = await addBoardProcess(source, { workspace: workspace.key, title: T('إجراء جديد', 'New process'), x: Math.round(x), y: Math.round(y), ...FRAME_DEFAULT, ...(after ? { after } : {}) });
      apply((b) => ({ ...b, processes: [...b.processes, p], links: after ? [...b.links, { id: `new-${p.id}`, from: after, to: p.id, label: '', dashed: false }] : b.links }));
      setNodes((ns) => ns.map((n) => ({ ...n, selected: false })));
      setEditing({ kind: 'process', id: p.id });
      onChanged();
      if (after) loadBoard(source, workspace.key).then((fresh) => apply((b) => ({ ...b, links: fresh.links })), () => undefined);
    } catch (error) { fail(error); }
  }, [source, workspace.key, apply, fail, setNodes, onChanged, T]);

  /** A new box in a process: beside its last box on the top row, inside the frame. */
  const addStepIn = useCallback((processId: string, kind: BoxKind) => {
    const f = frames.get(processId); if (!f) return;
    const mine = board.steps.filter((s) => s.processId === processId && s.x !== null);
    const row = mine.filter((s) => (s.y ?? 0) < HEAD + 90);
    const x = row.length ? Math.min(...row.map((s) => s.x!)) - 220 : f.w - 220;
    const fits = x >= 16;
    void newStep(processId, kind, fits ? x : f.w - 220, fits ? HEAD + 30 : Math.max(...mine.map((s) => (s.y ?? 0))) + 130);
    if (map) focusProcess(processId);
  }, [frames, board.steps, newStep, map, focusProcess]);

  // ---- Arrows
  const connectFrom = useRef<{ x: number; y: number } | null>(null);
  const onConnect = useCallback((c: Connection) => {
    if (!c.source || !c.target || c.source === c.target) return;
    const [ka, a] = c.source.split(':') as [string, string];
    const [kb, b] = c.target.split(':') as [string, string];
    if (ka === 's' && kb === 's') {
      saveBoardEdge(source, { from: a, to: b }).then((saved) => {
        apply((bd) => ({ ...bd, edges: [...bd.edges.filter((e) => !(e.from === a && e.to === b)), saved] }));
        const from = board.steps.find((s) => s.id === a);
        setNodes((ns) => ns.map((n) => ({ ...n, selected: false })));
        if (from?.kind === 'decide') toast(T('انقر السهم لتكتب عليه «نعم» أو «لا».', 'Click the arrow to write “Yes” or “No” on it.'));
      }, fail);
    } else if (ka === 'p' && kb === 'p') {
      saveBoardLink(source, { from: a, to: b }).then((saved) => apply((bd) => ({ ...bd, links: [...bd.links.filter((l) => !(l.from === a && l.to === b)), saved] })), fail);
    }
  }, [source, apply, fail, board.steps, setNodes, toast, T]);

  const onConnectEnd = useCallback((event: MouseEvent | TouchEvent, state: FinalConnectionState) => {
    if (state.isValid || !state.fromNode) return;
    const point = 'changedTouches' in event ? event.changedTouches[0]! : event;
    const start = connectFrom.current;
    // A click on "+" is handled by the "+" itself.
    if (!start || Math.hypot(point.clientX - start.x, point.clientY - start.y) < 6) return;
    // Dropped anywhere on another box (not only on its edge): an arrow to it.
    const over = (document.elementFromPoint(point.clientX, point.clientY) as HTMLElement | null)?.closest<HTMLElement>('.react-flow__node');
    const target = over?.dataset.id;
    const from = state.fromNode.id;
    if (target && target !== from && target[0] === from[0] && !(from[0] === 's' && over?.classList.contains('react-flow__node-process'))) {
      onConnectRef.current({ source: from, target, sourceHandle: null, targetHandle: null });
      return;
    }
    if (target && from[0] === 'p') return;
    dropFrom(state.fromNode as InternalNode, state.fromHandle?.position ?? Position.Right, point);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const onConnectRef = useRef(onConnect);
  onConnectRef.current = onConnect;

  /** From a box's "+": clicked (no point) puts the new box beside it; dragged puts it where it was dropped. */
  const dropFrom = (from: InternalNode, side: Position, point: { clientX: number; clientY: number } | null) => {
    const clicked = point === null;
    const [kind, id] = from.id.split(':') as [string, string];
    const abs = from.internals.positionAbsolute;
    const w = from.measured.width ?? STEP_W, h = from.measured.height ?? STEP_H;
    if (kind === 'p') {
      if (!map) return;
      const gap = 200;
      const at = side === Position.Right ? { x: abs.x + w + gap, y: abs.y } : side === Position.Left ? { x: abs.x - FRAME_DEFAULT.w - gap, y: abs.y }
        : side === Position.Top ? { x: abs.x, y: abs.y - FRAME_DEFAULT.h - gap } : { x: abs.x, y: abs.y + h + gap };
      const drop = clicked ? at : flow.screenToFlowPosition({ x: point!.clientX, y: point!.clientY });
      void newProcess(drop.x - (clicked ? 0 : FRAME_DEFAULT.w / 2), drop.y - (clicked ? 0 : FRAME_DEFAULT.h / 2), id);
      return;
    }
    // A step: a click on "+" puts the new box beside it; a drag puts it where it was dropped, in the frame it lands in.
    let target: { x: number; y: number };
    if (clicked) {
      const gap = 80;
      target = side === Position.Right ? { x: abs.x + w + gap, y: abs.y } : side === Position.Left ? { x: abs.x - STEP_W - gap, y: abs.y }
        : side === Position.Top ? { x: abs.x, y: abs.y - STEP_H - gap } : { x: abs.x, y: abs.y + h + gap };
    } else {
      const p = flow.screenToFlowPosition({ x: point!.clientX, y: point!.clientY });
      target = { x: p.x - STEP_W / 2, y: p.y - STEP_H / 2 };
    }
    const own = board.steps.find((s) => s.id === id)!.processId;
    const landed = [...frames.values()].find((f) => inside(f, target.x + STEP_W / 2, target.y + STEP_H / 2));
    const processId = clicked || !landed ? own : landed.id;
    const f = frames.get(processId)!;
    void newStep(processId, 'step', target.x - f.x, target.y - f.y, id);
  };
  const plus = (ui: Ui, side: Position) => {
    const node = flow.getInternalNode(`${ui.kind === 'process' ? 'p' : 's'}:${ui.id}`);
    if (node) dropFrom(node, side, null);
  };

  // ---- Moving and resizing
  const onNodeDragStop = useCallback((_: unknown, __: Node, moved: Node[]) => {
    const items: BoardPlace[] = [];
    let next = board;
    for (const n of moved) {
      const [kind, id] = n.id.split(':') as [string, string];
      if (kind === 'p') {
        items.push({ kind: 'process', id, x: Math.round(n.position.x), y: Math.round(n.position.y) });
        next = { ...next, processes: next.processes.map((p) => (p.id === id ? { ...p, x: Math.round(n.position.x), y: Math.round(n.position.y), w: frames.get(id)!.w, h: frames.get(id)!.h } : p)) };
        continue;
      }
      const internal = flow.getInternalNode(n.id); if (!internal) continue;
      const abs = internal.internals.positionAbsolute;
      const cx = abs.x + (internal.measured.width ?? STEP_W) / 2, cy = abs.y + (internal.measured.height ?? STEP_H) / 2;
      const step = next.steps.find((s) => s.id === id)!;
      const landed = [...frames.values()].find((f) => inside(f, cx, cy));
      const processId = landed?.id ?? step.processId;
      const f = frames.get(processId)!;
      const x = Math.round(Math.max(8, abs.x - f.x)), y = Math.round(Math.max(HEAD - 10, abs.y - f.y));
      items.push({ kind: 'step', id, x, y, ...(processId !== step.processId ? { processId } : {}) });
      next = { ...next, steps: next.steps.map((s) => (s.id === id ? { ...s, processId, x, y } : s)) };
      if (processId !== step.processId) toast(T(`نُقل الصندوق إلى «${board.processes.find((p) => p.id === processId)?.title ?? ''}».`, `Moved into “${board.processes.find((p) => p.id === processId)?.title ?? ''}”.`));
    }
    if (!items.length) return;
    setBoard(next);
    placeOnBoard(source, items).then(() => { for (const i of items) if (i.kind === 'step') fitFrame(i.processId ?? next.steps.find((s) => s.id === i.id)!.processId, next); }, (error) => { fail(error); reload(); });
  }, [board, frames, flow, source, fail, reload, fitFrame, toast, T]);

  const resized = useCallback((id: string, r: { x: number; y: number; width: number; height: number }) => {
    const x = Math.round(r.x), y = Math.round(r.y), w = Math.round(r.width), h = Math.round(r.height);
    apply((b) => ({ ...b, processes: b.processes.map((p) => (p.id === id ? { ...p, x, y, w, h } : p)) }));
    placeOnBoard(source, [{ kind: 'process', id, x, y, w, h }]).catch(fail);
  }, [apply, source, fail]);

  // ---- Adding from the dock and by double-click
  const centre = () => {
    const r = wrap.current?.getBoundingClientRect();
    return flow.screenToFlowPosition({ x: (r?.left ?? 0) + (r?.width ?? 800) / 2, y: (r?.top ?? 0) + (r?.height ?? 600) / 2 });
  };
  const selectedProcess = (): string | null => {
    const sel = nodes.filter((n) => n.selected);
    for (const n of sel) {
      const [k, id] = n.id.split(':') as [string, string];
      if (k === 'p') return id;
      if (k === 's') return board.steps.find((s) => s.id === id)?.processId ?? null;
    }
    const c = centre();
    return [...frames.values()].find((f) => inside(f, c.x, c.y))?.id ?? null;
  };
  const dockAdd = (kind: BoxKind | 'process') => {
    if (kind === 'process') { const c = centre(); void newProcess(c.x - FRAME_DEFAULT.w / 2, c.y - FRAME_DEFAULT.h / 2); return; }
    const pid = selectedProcess();
    if (!pid) { toast(T('اختر إجراءً أولاً (انقر إطاره)، ثم أضف الخطوة فيه.', 'Pick a process first (click its frame), then add the step to it.')); return; }
    const f = frames.get(pid)!;
    if (map) { addStepIn(pid, kind); return; }
    const c = centre();
    if (inside(f, c.x, c.y)) void newStep(pid, kind, c.x - f.x - STEP_W / 2, c.y - f.y - STEP_H / 2);
    else addStepIn(pid, kind);
  };
  const onDoubleClick = (event: React.MouseEvent) => {
    if (!(event.target as HTMLElement).classList.contains('react-flow__pane')) return;
    const p = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY });
    const f = [...frames.values()].find((fr) => inside(fr, p.x, p.y));
    if (f && !map) void newStep(f.id, 'step', p.x - f.x - STEP_W / 2, p.y - f.y - STEP_H / 2);
    else if (!f) void newProcess(p.x - FRAME_DEFAULT.w / 2, p.y - FRAME_DEFAULT.h / 2);
  };

  // ---- Keys: Delete removes a box or an arrow (a process asks first); Escape closes what is open.
  const onKeyDown = (event: React.KeyboardEvent) => {
    if ((event.target as HTMLElement).closest('input, textarea, [role="dialog"]')) return;
    if (event.key === 'Escape') { setPanel(null); setEditing(null); return; }
    if (event.key !== 'Delete' && event.key !== 'Backspace') return;
    const sel = nodes.filter((n) => n.selected);
    if (!sel.length && chosenArrow && (chosenArrow.startsWith('e:') || chosenArrow.startsWith('l:'))) {
      event.preventDefault();
      const id = chosenArrow.slice(2);
      const isEdge = chosenArrow.startsWith('e:');
      (isEdge ? deleteEdge(source, id) : deleteBoardLink(source, id)).then(() => {
        apply((b) => (isEdge ? { ...b, edges: b.edges.filter((e) => e.id !== id) } : { ...b, links: b.links.filter((l) => l.id !== id) }));
        setChosenArrow(null); toast(T('حُذف السهم.', 'Arrow deleted.'));
      }, fail);
      return;
    }
    if (sel.length === 1) {
      const [k, id] = sel[0]!.id.split(':') as [string, string];
      event.preventDefault();
      if (k === 'p') setPanel({ ui: { kind: 'process', id }, panel: 'delete' }); else remove({ kind: 'step', id });
    }
  };

  const onlyOneSelected = nodes.filter((n) => n.selected).length === 1;
  const ctx: Ctx = {
    board, map, editing, setEditing, panel, setPanel, rename, remove, focusProcess, addStepIn, apply, fail, toast, source, workspace, navigate,
    ...lists, needSources, needScreens, onlyOneSelected, resized, plus,
  };
  const ordered = [...board.processes].sort((a, b) => (frames.get(a.id)!.y - frames.get(b.id)!.y) || (frames.get(b.id)!.x - frames.get(a.id)!.x));
  const stepCount = (pid: string) => board.steps.filter((s) => s.processId === pid && s.kind !== 'note').length;
  const n = (v: number) => formatNumber(v, language);

  return (
    <BoardCtx.Provider value={ctx}>
      <style>{BOARD_CSS}</style>
      <div
        ref={wrap}
        onKeyDown={onKeyDown}
        className={`relative w-full overflow-hidden bg-brand-cream ${full ? 'h-screen' : 'h-[calc(100vh_-_190px)] min-h-[520px] rounded-2xl border border-brand-earth/20'}`}
      >
        <div className="absolute inset-0" dir="ltr" onDoubleClick={onDoubleClick}>
          <ReactFlow
            aria-label={T(`لوحة ${workspace.nameAr}`, `${workspace.nameEn} board`)}
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            onNodesChange={onNodesChange}
            onNodeDragStop={onNodeDragStop}
            onNodeDoubleClick={(_, node) => {
              const [k, id] = node.id.split(':') as [string, string];
              if (k === 'p' && map) focusProcess(id);
              else if (k === 's') setEditing({ kind: 'step', id });
            }}
            onConnectStart={(event) => { const p = 'touches' in event ? event.touches[0]! : (event as MouseEvent); connectFrom.current = { x: p.clientX, y: p.clientY }; }}
            onConnect={onConnect}
            onConnectEnd={onConnectEnd}
            connectOnClick={false}
            onPaneClick={() => { setPanel(null); setEditing(null); setChosenArrow(null); }}
            onEdgeClick={(_, edge) => { setPanel(null); setNodes((ns) => ns.map((n) => (n.selected ? { ...n, selected: false } : n))); setChosenArrow(edge.selectable === false ? null : edge.id); }}
            onNodeClick={() => setChosenArrow(null)}
            connectionMode={ConnectionMode.Loose}
            connectionRadius={36}
            panOnDrag={hand ? true : [1, 2]}
            selectionOnDrag={!hand}
            panOnScroll
            zoomOnDoubleClick={false}
            deleteKeyCode={null}
            minZoom={0.08}
            maxZoom={2}
            elevateNodesOnSelect={false}
            proOptions={{ hideAttribution: true }}
          >
            <BackgroundDots />
          </ReactFlow>
        </div>

        {/* Where you are, and the list of processes. */}
        <div className="pointer-events-none absolute inset-x-3 top-3 z-10 flex flex-wrap items-start justify-between gap-2">
          <span className="pointer-events-auto rounded-full border border-brand-earth/20 bg-white px-3 py-1 text-sm font-bold text-brand-earth">
            {map ? T('خريطة الإجراءات: كبّر لترى الخطوات', 'Process map: zoom in to see the steps') : T('الخطوات: صغّر لترى الإجراءات كلها', 'Steps: zoom out to see every process')}
          </span>
          <div className="pointer-events-auto flex gap-2">
            <button type="button" className={chip} aria-pressed={listOpen} aria-controls="wb-list" onClick={() => setListOpen((v) => !v)}><ListOrdered aria-hidden="true" size={16} />{T('الإجراءات', 'Processes')}</button>
            <button type="button" className={chip} aria-pressed={full} onClick={toggleFull}>
              {full ? <Minimize2 aria-hidden="true" size={16} /> : <Maximize2 aria-hidden="true" size={16} />}{full ? T('تصغير اللوحة', 'Exit full screen') : T('ملء الشاشة', 'Full screen')}
            </button>
          </div>
        </div>
        {listOpen && (
          <nav id="wb-list" aria-label={T('الإجراءات', 'Processes')} className="absolute end-3 top-14 z-10 max-h-[calc(100%_-_160px)] w-[min(250px,calc(100%_-_24px))] overflow-auto rounded-2xl border border-brand-earth/20 bg-white p-2 shadow-md">
            <ol className="space-y-1">
              <li><button type="button" className={listItem} onClick={() => void flow.fitView({ padding: 0.08, duration: 400 })}><span className="text-brand-earth">{T('كل الإجراءات', 'Every process')}</span><small>{n(board.processes.length)}</small></button></li>
              {ordered.map((p) => (
                <li key={p.id}><button type="button" className={listItem} onClick={() => focusProcess(p.id)}><span>{p.title}</span><small>{T(`${n(stepCount(p.id))} خطوات`, `${n(stepCount(p.id))} steps`)}</small></button></li>
              ))}
            </ol>
            {board.processes.length === 0 && <p className="p-2 text-sm leading-6 text-brand-earth">{T('لا إجراءات بعد. «إجراء» في الأسفل يضيف أول إجراء.', 'No processes yet. “Process” at the bottom adds the first one.')}</p>}
          </nav>
        )}

        {board.processes.length === 0 && (
          <div className="pointer-events-none absolute inset-0 z-[5] grid place-items-center p-6">
            <div className="max-w-md rounded-2xl border border-brand-earth/20 bg-white p-5 text-center leading-7">
              <p className="text-lg font-bold">{T('اللوحة فارغة', 'The board is empty')}</p>
              <p className="text-brand-earth">{T('أضف أول إجراء من «إجراء» في الأسفل، أو انقر مرتين في أي مكان. يمكن لـ Claude أن يرسمها عبر الاتصال.', 'Add the first process with “Process” at the bottom, or double-click anywhere. Claude can draw it through the connection.')}</p>
            </div>
          </div>
        )}

        {/* The tool dock. */}
        <div role="toolbar" aria-label={T('أدوات اللوحة', 'Board tools')} className="absolute bottom-3 left-1/2 z-10 flex max-w-[calc(100%_-_24px)] -translate-x-1/2 gap-0.5 overflow-x-auto rounded-2xl border border-brand-earth/20 bg-white p-1 shadow-md">
          <DockButton icon={<MousePointer2 size={18} />} label={T('تحديد', 'Select')} pressed={!hand} onClick={() => setHand(false)} />
          <DockButton icon={<Hand size={18} />} label={T('تحريك', 'Move')} pressed={hand} onClick={() => setHand(true)} />
          <span className="mx-1 w-px shrink-0 bg-brand-sand" />
          <DockButton icon={<SquareStack size={18} />} label={T('إجراء', 'Process')} onClick={() => dockAdd('process')} />
          <DockButton icon={<RectangleHorizontal size={18} />} label={T('خطوة', 'Step')} onClick={() => dockAdd('step')} />
          <DockButton icon={<Diamond size={18} />} label={T('قرار', 'Decision')} onClick={() => dockAdd('decide')} />
          <DockButton icon={<Waypoints size={18} />} label={T('بداية/نهاية', 'Start/end')} onClick={() => dockAdd('start')} />
          <DockButton icon={<StickyNote size={18} />} label={T('ملاحظة', 'Note')} onClick={() => dockAdd('note')} />
          <span className="mx-1 w-px shrink-0 bg-brand-sand" />
          <DockButton icon={<Minus size={18} />} label={T('تصغير', 'Zoom out')} onClick={() => void flow.zoomOut({ duration: 200 })} />
          <ZoomLabel />
          <DockButton icon={<Plus size={18} />} label={T('تكبير', 'Zoom in')} onClick={() => void flow.zoomIn({ duration: 200 })} />
          <DockButton icon={<ScanSearch size={18} />} label={T('الخريطة', 'Map')} onClick={() => void flow.fitView({ padding: 0.08, duration: 400 })} />
        </div>

        <p role="status" className={`pointer-events-none absolute left-1/2 top-14 z-20 -translate-x-1/2 rounded-xl px-4 py-2 text-sm font-bold shadow ${message ? '' : 'sr-only'} ${message?.tone === 'danger' ? 'bg-[#8E2F22] text-white' : 'bg-brand-shade text-brand-cream'}`}>
          {message?.text}
        </p>
      </div>
    </BoardCtx.Provider>
  );
}

const chip = 'inline-flex min-h-10 items-center gap-2 rounded-xl border border-brand-earth/25 bg-white px-3 text-sm font-bold text-brand-earth aria-pressed:border-brand-copper aria-pressed:bg-brand-sand/40 focus-visible:outline-2 focus-visible:outline-brand-earth';
const listItem = 'flex w-full min-h-10 items-center justify-between gap-2 rounded-xl px-3 py-1.5 text-start text-sm font-bold text-brand-shade hover:bg-brand-cream focus-visible:outline-2 focus-visible:outline-brand-earth [&_small]:whitespace-nowrap [&_small]:font-medium [&_small]:text-brand-earth';

function DockButton({ icon, label, onClick, pressed }: { icon: ReactNode; label: string; onClick: () => void; pressed?: boolean }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={pressed}
      className="flex min-h-12 min-w-[54px] shrink-0 flex-col items-center justify-center gap-0.5 rounded-xl px-2 text-xs font-bold text-brand-earth hover:bg-brand-cream aria-pressed:bg-brand-cream aria-pressed:ring-1 aria-pressed:ring-brand-copper focus-visible:outline-2 focus-visible:outline-brand-earth">
      <span aria-hidden="true">{icon}</span><span className="whitespace-nowrap">{label}</span>
    </button>
  );
}

function ZoomLabel() {
  const { language } = useHqText();
  const zoom = useStore((s) => s.transform[2]);
  return <span className="self-center px-1 text-xs tabular-nums text-brand-earth">{formatNumber(Math.round(zoom * 100), language)}٪</span>;
}

function BackgroundDots() {
  const [x, y, k] = useStore((s) => s.transform);
  const size = 22 * k;
  return <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-0" style={{ backgroundImage: 'radial-gradient(#E8D9C0 1.2px, transparent 1.2px)', backgroundSize: `${size}px ${size}px`, backgroundPosition: `${x}px ${y}px` }} />;
}

// ---------------------------------------------------------------------------------------------------------------
// Boxes

/** The four "+" around a box: click for a connected box on that side, drag to another box for an arrow. */
function Pluses({ ui, live = true }: { ui: Ui; live?: boolean }) {
  const T = useT();
  const b = useBoard();
  const sides: [Position, string, string, string][] = [[Position.Top, 't', 'فوق', 'above'], [Position.Right, 'r', 'يمين', 'right'], [Position.Bottom, 'b', 'تحت', 'below'], [Position.Left, 'l', 'يسار', 'left']];
  return (
    <>
      {sides.map(([position, id]) => <Handle key={`a${id}`} id={`a${id}`} type="source" position={position} isConnectable={false} className="wb-anchor" />)}
      {live && sides.map(([position, id, ar, en]) => (
        <Handle key={id} id={id} type="source" position={position} className="wb-plus"
          title={T(`انقر: صندوق متصل ${ar}. اسحب: سهم إلى صندوق آخر`, `Click: a connected box ${en}. Drag: an arrow to another box`)}
          onClick={(event) => { event.stopPropagation(); b.plus(ui, position); }} />
      ))}
    </>
  );
}

const ProcessNode = memo(function ProcessNode({ data, selected, width, height }: NodeProps) {
  const T = useT();
  const { language } = useHqText();
  const b = useBoard();
  const zoom = useStore((st) => (b.map ? st.transform[2] : 1));
  const p = b.board.processes.find((x) => x.id === data.id);
  if (!p) return null;
  const steps = b.board.steps.filter((s) => s.processId === p.id && s.kind !== 'note').length;
  // Zoomed out, the words grow to stay readable, but never past what the frame can hold.
  const inv = b.map ? Math.min(1 / Math.max(zoom, 0.05), (Number(height) || 400) / 130, (Number(width) || 900) / 240) : 1;
  const editingMe = b.editing?.kind === 'process' && b.editing.id === p.id;
  const n = (v: number) => formatNumber(v, language);
  const status = p.status ? T(...statusWords[p.status]) : null;
  return (
    <>
      <NodeResizer isVisible={selected && !b.map} minWidth={320} minHeight={200} lineClassName="!border-brand-copper" handleClassName="!h-3 !w-3 !rounded !border-2 !border-brand-copper !bg-white"
        onResizeEnd={(_, r) => b.resized(p.id, r)} />
      <div className="relative" style={{ ['--inv' as string]: String(inv), width, height }}>
      <Pluses ui={{ kind: 'process', id: p.id }} live={b.map} />
      <Toolbar ui={{ kind: 'process', id: p.id }} selected={selected} title={p.title} />
      <div dir={language === 'ar' ? 'rtl' : 'ltr'}
        className={`h-full w-full ${b.map ? 'flex flex-col items-center justify-center gap-[calc(6px*var(--inv))] rounded-[calc(14px*var(--inv))] border-[calc(2px*var(--inv))] bg-white text-center' : 'rounded-2xl border-[1.5px] bg-[rgba(232,217,192,.32)]'} ${selected ? 'border-brand-copper' : b.map ? 'border-[#8A7A6C]' : 'border-[#E8D9C0]'}`}
        style={{ width, height }}>
        <div className={`wb-frame-head flex cursor-move flex-wrap items-center gap-x-3 gap-y-1 ${b.map ? 'flex-col justify-center' : 'h-14 px-4'}`}>
          {editingMe
            ? <EditTitle value={p.title} onDone={(text) => b.rename({ kind: 'process', id: p.id }, text)} label={T('اسم الإجراء', 'Process name')} />
            : <span className="font-bold text-brand-earth" style={{ fontSize: b.map ? `calc(18px * ${inv})` : 17 }}>{p.title}</span>}
          <span className="font-bold text-[#8A7A6C]" style={{ fontSize: b.map ? `calc(12.5px * ${inv})` : 12.5 }}>
            {steps ? T(`${n(steps)} خطوات`, `${n(steps)} steps`) : T('لا خطوات بعد', 'No steps yet')}
            {status ? ` · ${status}` : ''}{p.confirmed ? T(' · مؤكَّد', ' · confirmed') : ''}
          </span>
          <Badges note={p.note} rules={p.rules} sources={p.sourceIds.length} tickets={p.tickets.filter((t) => t.status !== 'done').length} scale={b.map ? inv : 1} />
        </div>
      </div>
      </div>
    </>
  );
});

const StepNode = memo(function StepNode({ data, selected }: NodeProps) {
  const T = useT();
  const { language } = useHqText();
  const b = useBoard();
  const s = b.board.steps.find((x) => x.id === data.id);
  if (!s) return null;
  const editingMe = b.editing?.kind === 'step' && b.editing.id === s.id;
  const ring = selected ? 'outline outline-[2.5px] outline-offset-[3px] outline-brand-copper' : '';
  const body = editingMe
    ? <EditTitle value={s.kind === 'note' ? s.note || '' : s.title} multiline={s.kind === 'note'} onDone={(text) => b.rename({ kind: 'step', id: s.id }, text)} label={T('اسم الصندوق', 'Box name')} />
    : <span className="[overflow-wrap:anywhere]">{s.kind === 'note' ? s.note || s.title : s.title}</span>;
  const badges = <Badges note={s.kind === 'note' ? '' : s.note} rules={s.rules} sources={s.sourceIds.length} screens={s.screenKeys.length} tickets={s.tickets.filter((t) => t.status !== 'done').length} />;
  return (
    <div dir={language === 'ar' ? 'rtl' : 'ltr'} className="relative">
      {s.kind !== 'note' && <Pluses ui={{ kind: 'step', id: s.id }} />}
      <Toolbar ui={{ kind: 'step', id: s.id }} selected={selected} title={s.title} />
      {s.kind === 'decide' ? (
        <div className={`relative grid h-[110px] w-[160px] place-items-center px-6 text-center text-[13.5px] font-bold leading-5 text-brand-shade ${selected ? 'wb-decide-sel' : ''}`}>
          <span aria-hidden="true" className="wb-diamond absolute inset-0" />
          <div className="relative flex flex-col items-center gap-1">{body}{badges}</div>
        </div>
      ) : s.kind === 'note' ? (
        <div className={`w-[200px] whitespace-pre-wrap rounded border border-dashed border-[#B8734F] bg-[#F8F5E9] p-2.5 text-start text-[12.5px] leading-5 text-brand-shade ${ring}`}>{body}{badges}</div>
      ) : (
        <div className={`flex min-h-[70px] w-[180px] flex-col items-center justify-center gap-1 border-[1.5px] px-2.5 py-2 text-center text-[13.5px] font-bold leading-5 text-brand-shade ${s.kind === 'start' ? 'rounded-full border-[#2F5634] bg-[#E2ECDF]' : 'rounded-[10px] border-[#8A7A6C] bg-white'} ${ring}`}>{body}{badges}</div>
      )}
    </div>
  );
});

function Badges({ note, rules, sources, screens = 0, tickets, scale = 1 }: { note: string; rules: string; sources: number; screens?: number; tickets: number; scale?: number }) {
  const T = useT();
  const { language } = useHqText();
  const n = (v: number) => formatNumber(v, language);
  const parts = [note ? T('ملاحظة', 'Note') : '', rules ? T('قواعد', 'Rules') : '', sources ? T(`مصادر ${n(sources)}`, `Sources ${n(sources)}`) : '',
    screens ? T(`شاشات ${n(screens)}`, `Screens ${n(screens)}`) : '', tickets ? T(`تذاكر ${n(tickets)}`, `Tickets ${n(tickets)}`) : ''].filter(Boolean);
  if (!parts.length) return null;
  return (
    <span className="flex flex-wrap justify-center gap-1 font-bold text-brand-earth" style={{ fontSize: 11 * scale }}>
      {parts.map((p) => <span key={p} className="rounded-full border border-brand-sand bg-brand-cream" style={{ padding: `0 ${6 * scale}px` }}>{p}</span>)}
    </span>
  );
}

function EditTitle({ value, onDone, multiline, label }: { value: string; onDone: (text: string) => void; multiline?: boolean; label: string }) {
  const [text, setText] = useState(value);
  const done = useRef(false);
  const finish = (keep: boolean) => { if (done.current) return; done.current = true; onDone(keep ? text : value); };
  const common = {
    'aria-label': label, value: text, autoFocus: true,
    className: 'nodrag nopan w-full rounded-md border border-brand-copper bg-white px-1.5 py-1 text-center text-[inherit] font-[inherit] text-brand-shade',
    onFocus: (e: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => e.currentTarget.select(),
    onBlur: () => finish(true),
    onKeyDown: (e: React.KeyboardEvent) => { e.stopPropagation(); if (e.key === 'Enter' && !(multiline && e.shiftKey)) { e.preventDefault(); finish(true); } if (e.key === 'Escape') finish(false); },
  };
  return multiline
    ? <textarea rows={4} {...common} onChange={(e) => setText(e.target.value)} />
    : <input {...common} onChange={(e) => setText(e.target.value)} />;
}

// ---------------------------------------------------------------------------------------------------------------
// The small buttons beside a selected box, and the panel each opens.

function Toolbar({ ui, selected, title }: { ui: Ui; selected: boolean; title: string }) {
  const T = useT();
  const { language } = useHqText();
  const b = useBoard();
  const dragging = useStore((s) => s.paneDragging);
  if (!selected || !b.onlyOneSelected || dragging || (b.editing && b.editing.id === ui.id)) return null;
  const isProcess = ui.kind === 'process';
  const item = isProcess ? b.board.processes.find((p) => p.id === ui.id) : b.board.steps.find((s) => s.id === ui.id);
  if (!item) return null;
  const step = isProcess ? null : (item as BoardStep);
  const open = b.panel && b.panel.ui.id === ui.id ? b.panel.panel : null;
  const toggle = (panel: Panel) => b.setPanel(open === panel ? null : { ui, panel });
  const n = (v: number) => formatNumber(v, language);
  const buttons: [Panel | 'rename' | 'steps' | 'add', ReactNode, string, (() => void)?][] = [];
  if (isProcess && b.map) buttons.push(['steps', <ScanSearch key="i" size={16} />, T('افتح الخطوات', 'Open the steps'), () => b.focusProcess(ui.id)]);
  if (isProcess && !b.map) buttons.push(['add', <Plus key="i" size={16} />, T('خطوة هنا', 'Step here'), () => b.addStepIn(ui.id, 'step')]);
  buttons.push(['rename', <Pencil key="i" size={16} />, T('الاسم', 'Name'), () => { b.setPanel(null); b.setEditing(ui); }]);
  if (step?.kind !== 'note') {
    buttons.push(['note', <NotebookPen key="i" size={16} />, item.note ? T('ملاحظة •', 'Note •') : T('ملاحظة', 'Note')]);
    buttons.push(['rules', <FileText key="i" size={16} />, item.rules ? T('قواعد •', 'Rules •') : T('قواعد', 'Rules')]);
    buttons.push(['sources', <Link2 key="i" size={16} />, item.sourceIds.length ? T(`مصدر ${n(item.sourceIds.length)}`, `Source ${n(item.sourceIds.length)}`) : T('مصدر', 'Source')]);
    if (step) buttons.push(['screens', <MonitorSmartphone key="i" size={16} />, step.screenKeys.length ? T(`شاشة ${n(step.screenKeys.length)}`, `Screen ${n(step.screenKeys.length)}`) : T('شاشة', 'Screen')]);
    buttons.push(['ticket', <Ticket key="i" size={16} />, item.tickets.length ? T(`تذكرة ${n(item.tickets.length)}`, `Ticket ${n(item.tickets.length)}`) : T('تذكرة', 'Ticket')]);
    if (isProcess) buttons.push(['status', <Scaling key="i" size={16} />, T('الحالة', 'Status')]);
  }
  buttons.push(['delete', <Trash2 key="i" size={16} />, T('حذف', 'Delete'), step ? () => b.remove(ui) : undefined]);
  return (
    <NodeToolbar isVisible position={Position.Top} offset={isProcess && !b.map ? 8 : 40} className="nodrag nopan">
      <div dir={language === 'ar' ? 'rtl' : 'ltr'} className="relative flex flex-col items-center">
        <div role="toolbar" aria-label={T(`أدوات «${title}»`, `Tools for “${title}”`)} className="flex max-w-[min(640px,92vw)] flex-wrap justify-center gap-0.5 rounded-xl bg-brand-shade p-1 shadow-lg">
          {buttons.map(([key, icon, label, run]) => (
            <button key={key} type="button" aria-expanded={run ? undefined : open === key}
              onClick={(e) => { e.stopPropagation(); if (run) run(); else toggle(key as Panel); }}
              className={`flex min-h-9 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 text-[13px] font-bold hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-white ${key === 'delete' ? 'text-[#F6DED8]' : 'text-brand-cream'} ${open === key ? 'bg-white/15' : ''}`}>
              <span aria-hidden="true">{icon}</span>{label}
            </button>
          ))}
        </div>
        {open && <div className="absolute top-full z-20 mt-2"><PanelBody ui={ui} panel={open} /></div>}
      </div>
    </NodeToolbar>
  );
}

const panelBox = 'w-[min(340px,90vw)] space-y-3 rounded-2xl border border-brand-earth/20 bg-white p-4 text-start text-sm leading-6 text-brand-shade shadow-xl';
const panelMain = 'inline-flex min-h-10 items-center justify-center rounded-xl bg-brand-earth px-4 text-sm font-bold text-brand-cream disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-brand-earth';
const panelQuiet = 'inline-flex min-h-10 items-center justify-center rounded-xl border border-brand-earth/25 bg-white px-4 text-sm font-bold text-brand-earth focus-visible:outline-2 focus-visible:outline-brand-earth';
const panelInput = 'nodrag nopan block w-full rounded-xl border border-brand-earth/30 bg-white px-3 py-2 text-sm text-brand-shade focus:outline-2 focus:outline-brand-earth';

function PanelBody({ ui, panel }: { ui: Ui; panel: Panel }) {
  const T = useT();
  const b = useBoard();
  const item = ui.kind === 'process' ? b.board.processes.find((p) => p.id === ui.id) : b.board.steps.find((s) => s.id === ui.id);
  if (!item) return null;
  const close = () => b.setPanel(null);
  const heading = (text: string) => <h3 className="flex items-center justify-between gap-2 text-base font-bold">{text}<button type="button" onClick={close} aria-label={T('إغلاق', 'Close')} className="rounded-lg p-1 text-brand-earth hover:bg-brand-cream"><X aria-hidden="true" size={16} /></button></h3>;
  return (
    <div role="dialog" aria-label={item.title} className={`${panelBox} nodrag nopan nowheel`} onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === 'Escape') close(); e.stopPropagation(); }}>
      {panel === 'note' && <TextPanel ui={ui} field="note" heading={heading(T(`ملاحظة: ${item.title}`, `Note: ${item.title}`))} hint={T('ما قاله الناس، ما لاحظته، أي شيء يستحق التذكّر.', 'What people said, what you noticed, anything worth remembering.')} value={item.note} />}
      {panel === 'rules' && <TextPanel ui={ui} field="rules" heading={heading(T(`القواعد: ${item.title}`, `Rules: ${item.title}`))} hint={T('الشروط والاستثناءات: متى يحدث هذا، ومن يقرّر، وما الحدود.', 'Conditions and exceptions: when this happens, who decides, what the limits are.')} value={item.rules} />}
      {panel === 'sources' && <SourcesPanel ui={ui} heading={heading(T(`المصادر: ${item.title}`, `Sources: ${item.title}`))} />}
      {panel === 'screens' && ui.kind === 'step' && <ScreensPanel id={ui.id} heading={heading(T(`الشاشات: ${item.title}`, `Screens: ${item.title}`))} />}
      {panel === 'ticket' && <TicketPanel ui={ui} heading={heading(T(`تذكرة تطوير: ${item.title}`, `Development ticket: ${item.title}`))} />}
      {panel === 'status' && ui.kind === 'process' && <StatusPanel id={ui.id} heading={heading(T(`حالة «${item.title}»`, `Status of “${item.title}”`))} />}
      {panel === 'delete' && (
        <>
          {heading(T(`حذف «${item.title}»؟`, `Delete “${item.title}”?`))}
          <p>{T('تُحذف معه خطواته وأسهمها. التذاكر تبقى.', 'Its steps and their arrows go with it. Tickets stay.')}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={`${panelMain} !bg-[#8E2F22] !text-white`} onClick={() => b.remove(ui)}>{T('نعم، احذف الإجراء', 'Yes, delete the process')}</button>
            <button type="button" className={panelQuiet} onClick={close} autoFocus>{T('إلغاء', 'Cancel')}</button>
          </div>
        </>
      )}
    </div>
  );
}

function TextPanel({ ui, field, heading, hint, value }: { ui: Ui; field: 'note' | 'rules'; heading: ReactNode; hint: string; value: string }) {
  const T = useT();
  const b = useBoard();
  const [text, setText] = useState(value);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const saved = await saveBoardText(b.source, ui.kind, ui.id, { [field]: text });
      b.apply((bd) => ui.kind === 'process'
        ? { ...bd, processes: bd.processes.map((p) => (p.id === ui.id ? { ...p, note: (saved as BoardProcess).note, rules: saved.rules } : p)) }
        : { ...bd, steps: bd.steps.map((s) => (s.id === ui.id ? { ...s, note: (saved as BoardStep).note, rules: saved.rules } : s)) });
      b.setPanel(null); b.toast(T('حُفظت.', 'Saved.'));
    } catch (error) { b.fail(error); } finally { setBusy(false); }
  };
  return (
    <>
      {heading}
      <p className="text-brand-earth">{hint}</p>
      <textarea className={`${panelInput} min-h-28`} value={text} onChange={(e) => setText(e.target.value)} autoFocus aria-label={field === 'note' ? T('الملاحظة', 'Note') : T('القواعد', 'Rules')} />
      <button type="button" className={panelMain} disabled={busy} onClick={() => void save()}>{T('حفظ', 'Save')}</button>
    </>
  );
}

function SourcesPanel({ ui, heading }: { ui: Ui; heading: ReactNode }) {
  const T = useT();
  const b = useBoard();
  useEffect(() => { b.needSources(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const item = ui.kind === 'process' ? b.board.processes.find((p) => p.id === ui.id)! : b.board.steps.find((s) => s.id === ui.id)!;
  const toggle = async (id: string, on: boolean) => {
    setBusy(id);
    try {
      await (on ? linkSource : unlinkSource)(b.source, id, ui.kind, ui.id);
      const next = on ? [...item.sourceIds, id] : item.sourceIds.filter((x) => x !== id);
      b.apply((bd) => ui.kind === 'process' ? { ...bd, processes: bd.processes.map((p) => (p.id === ui.id ? { ...p, sourceIds: next } : p)) } : { ...bd, steps: bd.steps.map((s) => (s.id === ui.id ? { ...s, sourceIds: next } : s)) });
    } catch (error) { b.fail(error); } finally { setBusy(null); }
  };
  const list = (b.sources ?? []).filter((s) => !q || s.title.toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      {heading}
      <p className="text-brand-earth">{T('من أين عرفنا هذا؟ اختر مصدراً أو أكثر.', 'Where did we learn this? Pick one or more sources.')}</p>
      <input className={panelInput} placeholder={T('ابحث في المصادر', 'Search the sources')} aria-label={T('ابحث في المصادر', 'Search the sources')} value={q} onChange={(e) => setQ(e.target.value)} />
      {b.sources === null ? <p>{T('جارٍ التحميل…', 'Loading…')}</p> : (
        <ul className="max-h-56 space-y-0.5 overflow-auto">
          {list.map((s) => (
            <li key={s.id}>
              <label className="flex min-h-10 cursor-pointer items-center gap-2 rounded-lg px-2 hover:bg-brand-cream">
                <input type="checkbox" className="h-4 w-4 accent-[#6B4226]" checked={item.sourceIds.includes(s.id)} disabled={busy === s.id} onChange={(e) => void toggle(s.id, e.target.checked)} />
                <span className="flex-1">{s.title}</span><small className="text-brand-earth">{T(...kindWords[s.kind])}</small>
              </label>
            </li>
          ))}
          {list.length === 0 && <li className="px-2 text-brand-earth">{T('لا مصادر بهذا الاسم.', 'No source by that name.')}</li>}
        </ul>
      )}
      <button type="button" className={panelQuiet} onClick={() => b.navigate({ name: 'dev', ws: b.workspace.key, tab: 'sources' })}>{T('إضافة مصدر جديد', 'Add a new source')}</button>
    </>
  );
}

function ScreensPanel({ id, heading }: { id: string; heading: ReactNode }) {
  const T = useT();
  const { language } = useHqText();
  const b = useBoard();
  useEffect(() => { b.needScreens(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const step = b.board.steps.find((s) => s.id === id)!;
  const toggle = async (key: string, on: boolean) => {
    setBusy(key);
    try {
      const now = await linkStepScreens(b.source, id, on ? [key] : [], on ? [] : [key]);
      b.apply((bd) => ({ ...bd, steps: bd.steps.map((s) => (s.id === id ? { ...s, screenKeys: now.map((x) => x.key) } : s)) }));
    } catch (error) { b.fail(error); } finally { setBusy(null); }
  };
  const words = q.trim().toLowerCase();
  const list = (b.screens ?? []).filter((s) => step.screenKeys.includes(s.key) || !words || `${s.labelAr} ${s.labelEn} ${s.route ?? ''} ${s.key}`.toLowerCase().includes(words)).slice(0, 60);
  return (
    <>
      {heading}
      <p className="text-brand-earth">{T('أي شاشة في التطبيق تخدم هذه الخطوة؟', 'Which app screen serves this step?')}</p>
      <input className={panelInput} placeholder={T('ابحث عن شاشة', 'Search for a screen')} aria-label={T('ابحث عن شاشة', 'Search for a screen')} value={q} onChange={(e) => setQ(e.target.value)} />
      {b.screens === null ? <p>{T('جارٍ التحميل…', 'Loading…')}</p> : (
        <ul className="max-h-56 space-y-0.5 overflow-auto">
          {list.map((s) => (
            <li key={s.key}>
              <label className="flex min-h-10 cursor-pointer items-center gap-2 rounded-lg px-2 hover:bg-brand-cream">
                <input type="checkbox" className="h-4 w-4 accent-[#6B4226]" checked={step.screenKeys.includes(s.key)} disabled={busy === s.key} onChange={(e) => void toggle(s.key, e.target.checked)} />
                <span className="flex-1">{screenLabel(s, language)}</span>{s.route && <small className="text-brand-earth" dir="ltr">{s.route}</small>}
              </label>
            </li>
          ))}
          {list.length === 0 && <li className="px-2 text-brand-earth">{T('لا شاشة بهذا الاسم.', 'No screen by that name.')}</li>}
        </ul>
      )}
    </>
  );
}

function TicketPanel({ ui, heading }: { ui: Ui; heading: ReactNode }) {
  const T = useT();
  const { language } = useHqText();
  const b = useBoard();
  const item = ui.kind === 'process' ? b.board.processes.find((p) => p.id === ui.id)! : b.board.steps.find((s) => s.id === ui.id)!;
  const [title, setTitle] = useState('');
  const [detail, setDetail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const create = async () => {
    if (title.trim().length < 3) { setError(T('اكتب سطراً عن المشكلة (3 أحرف على الأقل).', 'Write a line about the problem (at least 3 letters).')); return; }
    setBusy(true); setError('');
    try {
      const t = await saveTicket(b.source, { workspace: b.workspace.key, title: title.trim(), problem: detail.trim() || title.trim(), targets: [{ kind: ui.kind, id: ui.id }] });
      const row = { id: t.id, number: t.number, title: t.title, status: t.status };
      b.apply((bd) => ui.kind === 'process' ? { ...bd, processes: bd.processes.map((p) => (p.id === ui.id ? { ...p, tickets: [...p.tickets, row] } : p)) } : { ...bd, steps: bd.steps.map((s) => (s.id === ui.id ? { ...s, tickets: [...s.tickets, row] } : s)) });
      setTitle(''); setDetail('');
      b.toast(T(`فُتحت التذكرة #${formatNumber(t.number, language)}.`, `Ticket #${t.number} opened.`));
    } catch (e) { b.fail(e); } finally { setBusy(false); }
  };
  return (
    <>
      {heading}
      {item.tickets.length > 0 && (
        <ul className="space-y-1">
          {item.tickets.map((t) => (
            <li key={t.id}>
              <button type="button" className="w-full rounded-lg px-2 py-1 text-start font-bold underline-offset-4 hover:bg-brand-cream hover:underline" onClick={() => b.navigate({ name: 'devTicket', id: t.id })}>
                #{formatNumber(t.number, language)} {t.title} <small className="font-medium text-brand-earth">· {T(...ticketWords[t.status])}</small>
              </button>
            </li>
          ))}
        </ul>
      )}
      <input className={panelInput} placeholder={T('ما المشكلة أو المطلوب؟ (سطر واحد يكفي)', 'What is the problem or the need? (one line is enough)')} aria-label={T('عنوان التذكرة', 'Ticket title')} value={title} onChange={(e) => setTitle(e.target.value)} autoFocus
        onKeyDown={(e) => { if (e.key === 'Enter') void create(); }} />
      <textarea className={`${panelInput} min-h-16`} placeholder={T('تفاصيل (اختياري)', 'Details (optional)')} aria-label={T('تفاصيل التذكرة', 'Ticket details')} value={detail} onChange={(e) => setDetail(e.target.value)} />
      {error && <p role="alert" className="font-bold text-[#8E2F22]">{error}</p>}
      <button type="button" className={panelMain} disabled={busy} onClick={() => void create()}>{T('افتح التذكرة', 'Open the ticket')}</button>
    </>
  );
}

function StatusPanel({ id, heading }: { id: string; heading: ReactNode }) {
  const T = useT();
  const b = useBoard();
  const p = b.board.processes.find((x) => x.id === id)!;
  const [status, setStatus] = useState<ProcessStatus | 'unrated'>(p.status ?? 'unrated');
  const [confirmed, setConfirmed] = useState(p.confirmed);
  const [who, setWho] = useState(p.confirmedNote);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const saved = await saveProcess(b.source, { id, status: status === 'unrated' ? null : status, confirmed, ...(confirmed ? { confirmedNote: who } : {}) });
      b.apply((bd) => ({ ...bd, processes: bd.processes.map((x) => (x.id === id ? { ...x, status: saved.status, confirmed: saved.confirmed, confirmedNote: saved.confirmedNote, version: saved.version } : x)) }));
      b.setPanel(null); b.toast(T('حُفظت الحالة.', 'Status saved.'));
    } catch (error) { b.fail(error); } finally { setBusy(false); }
  };
  return (
    <>
      {heading}
      <fieldset className="space-y-1">
        <legend className="sr-only">{T('الحالة', 'Status')}</legend>
        {(['unrated', 'not_usable', 'works', 'proven'] as const).map((value) => (
          <label key={value} className="flex min-h-9 cursor-pointer items-center gap-2 rounded-lg px-2 hover:bg-brand-cream">
            <input type="radio" name={`status-${id}`} className="accent-[#6B4226]" checked={status === value} onChange={() => setStatus(value)} />{T(...statusWords[value])}
          </label>
        ))}
      </fieldset>
      <label className="flex items-center gap-2 font-bold"><input type="checkbox" className="h-4 w-4 accent-[#6B4226]" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />{T('أكّده مشغّل حقيقي', 'Confirmed by a real operator')}</label>
      {confirmed && <input className={panelInput} placeholder={T('من أكّده؟', 'Who confirmed it?')} aria-label={T('من أكّده؟', 'Who confirmed it?')} value={who} onChange={(e) => setWho(e.target.value)} />}
      <button type="button" className={panelMain} disabled={busy} onClick={() => void save()}>{T('حفظ', 'Save')}</button>
    </>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Arrows: a word on the arrow, dashed or not; clicking one shows its buttons.

function ArrowEdge({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, markerEnd, data, selected }: EdgeProps) {
  const T = useT();
  const { language } = useHqText();
  const b = useBoard();
  const [path, lx, ly] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition });
  const d = data as { kind: 'edge' | 'link' | 'derived'; arrowId?: string; label: string; dashed: boolean; cross: boolean };
  const zoom = useStore((st) => st.transform[2]);
  const inv = b.map ? 1 / Math.max(zoom, 0.05) : 1;
  const [word, setWord] = useState(d.label);
  useEffect(() => setWord(d.label), [d.label]);
  const color = selected ? '#B8734F' : d.cross || d.kind !== 'edge' ? '#B8734F' : '#8A7A6C';
  const save = (values: { label?: string; dashed?: boolean }) => {
    if (!d.arrowId) return;
    const arrow = (d.kind === 'edge' ? b.board.edges : b.board.links).find((a) => a.id === d.arrowId);
    if (!arrow) return;
    (d.kind === 'edge' ? saveBoardEdge : saveBoardLink)(b.source, { from: arrow.from, to: arrow.to, ...values }).then((saved) => {
      b.apply((bd) => d.kind === 'edge' ? { ...bd, edges: bd.edges.map((e) => (e.id === arrow.id ? { ...saved } : e)) } : { ...bd, links: bd.links.map((l) => (l.id === arrow.id ? { ...saved } : l)) });
    }, b.fail);
  };
  const drop = () => {
    if (!d.arrowId) return;
    (d.kind === 'edge' ? deleteEdge(b.source, d.arrowId) : deleteBoardLink(b.source, d.arrowId)).then(() => {
      b.apply((bd) => d.kind === 'edge' ? { ...bd, edges: bd.edges.filter((e) => e.id !== d.arrowId) } : { ...bd, links: bd.links.filter((l) => l.id !== d.arrowId) });
      b.toast(T('حُذف السهم.', 'Arrow deleted.'));
    }, b.fail);
  };
  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} interactionWidth={18}
        style={{ stroke: color, strokeWidth: (selected ? 2.6 : d.kind === 'edge' && !d.cross ? 1.6 : 2) * inv, strokeDasharray: d.dashed ? `${6 * inv} ${5 * inv}` : undefined }} />
      <EdgeLabelRenderer>
        {d.label && (
          <span className="nodrag nopan pointer-events-auto absolute rounded-lg border border-brand-sand bg-brand-cream px-2 font-bold text-brand-earth"
            style={{ transform: `translate(-50%, -50%) translate(${lx}px, ${ly}px)`, fontSize: 12 * inv }}>{d.label}</span>
        )}
        {selected && d.kind !== 'derived' && (
          <div dir={language === 'ar' ? 'rtl' : 'ltr'} className="nodrag nopan pointer-events-auto absolute z-30 w-[min(300px,80vw)] space-y-2 rounded-2xl border border-brand-earth/20 bg-white p-3 text-sm shadow-xl"
            style={{ transform: `translate(-50%, 18px) translate(${lx}px, ${ly}px) scale(${1 / Math.max(zoom, 0.3)})`, transformOrigin: 'top center' }}
            onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
            <p className="font-bold">{T('كلمة على السهم', 'A word on the arrow')}</p>
            <div className="flex flex-wrap gap-1">
              {[T('نعم', 'Yes'), T('لا', 'No'), T('وافق', 'Approved'), T('رفض', 'Refused'), T('طارئ', 'Urgent')].map((w) => (
                <button key={w} type="button" onClick={() => save({ label: w })} className="min-h-8 rounded-full border border-brand-sand px-3 font-bold text-brand-earth hover:bg-brand-cream">{w}</button>
              ))}
            </div>
            <input className={panelInput} value={word} onChange={(e) => setWord(e.target.value)} placeholder={T('أو اكتب كلمة', 'Or type a word')} aria-label={T('الكلمة على السهم', 'The word on the arrow')}
              onKeyDown={(e) => { if (e.key === 'Enter') save({ label: word.trim() }); }} onBlur={() => { if (word.trim() !== d.label) save({ label: word.trim() }); }} />
            <div className="flex flex-wrap gap-2">
              <button type="button" className={panelQuiet} onClick={() => save({ dashed: !d.dashed })}>{d.dashed ? T('خط متصل', 'Solid line') : T('خط متقطع', 'Dashed line')}</button>
              <button type="button" className={`${panelQuiet} !text-[#8E2F22]`} onClick={drop}><Trash2 aria-hidden="true" size={16} />{T('حذف السهم', 'Delete the arrow')}</button>
            </div>
          </div>
        )}
      </EdgeLabelRenderer>
    </>
  );
}

const nodeTypes = { process: ProcessNode, step: StepNode };
const edgeTypes = { arrow: ArrowEdge };

const BOARD_CSS = `
.wb-frame-node { background: transparent !important; border: 0 !important; padding: 0 !important; }
.react-flow__node-step, .react-flow__node-process { cursor: default; }
.react-flow__node-step { cursor: move; }
.wb-diamond { background: #B8734F; clip-path: polygon(50% 0, 100% 50%, 50% 100%, 0 50%); }
.wb-diamond::after { content: ''; position: absolute; inset: 1.5px; background: #E8D9C0; clip-path: polygon(50% 0, 100% 50%, 50% 100%, 0 50%); }
.wb-decide-sel .wb-diamond { background: #6B4226; }
.wb-plus.react-flow__handle { width: 22px; height: 22px; border-radius: 9999px; background: #6B4226; border: 2px solid #fff; opacity: 0; box-shadow: 0 1px 4px rgba(48,40,32,.3); cursor: crosshair; }
.wb-plus.react-flow__handle::after { content: '+'; position: absolute; inset: 0; display: grid; place-items: center; color: #F8F5E9; font-weight: 800; font-size: 15px; line-height: 1; pointer-events: none; }
.wb-plus.react-flow__handle-top { top: -32px; } .wb-plus.react-flow__handle-bottom { bottom: -32px; }
.wb-plus.react-flow__handle-left { left: -32px; } .wb-plus.react-flow__handle-right { right: -32px; }
.react-flow__node:hover .wb-plus { opacity: .5; }
.react-flow__node.selected .wb-plus, .wb-plus:hover, .wb-plus:focus-visible { opacity: 1; }
.wb-plus:hover { background: #B8734F; }
.wb-anchor.react-flow__handle { opacity: 0; pointer-events: none; width: 1px; height: 1px; min-width: 0; min-height: 0; border: 0; }
.react-flow__node-process .wb-plus.react-flow__handle { width: calc(22px * var(--inv, 1)); height: calc(22px * var(--inv, 1)); }
.react-flow__edgelabel-renderer { z-index: 1000; }
.react-flow__connection-path { stroke: #B8734F; stroke-width: 2; stroke-dasharray: 5 4; }
.react-flow__node.selected { box-shadow: none; }
.react-flow__nodesselection-rect, .react-flow__selection { background: rgba(184,115,79,.08); border: 1px dashed #B8734F; }
@media (prefers-reduced-motion: reduce) { .react-flow__viewport { transition: none !important; } }
`;


// The workspace whiteboard (owner decision 2026-11-28): one board per workspace. Each process is a frame holding its
// steps; zoomed out the frames read as the process map, zoomed in they open to their steps. Boxes and arrows only:
// clicking a box shows a few small buttons (note, rules, source, screen, ticket), each opening a small panel.
import {
  BaseEdge, ConnectionMode, EdgeLabelRenderer, Handle, MarkerType, NodeResizer, NodeToolbar, Position, ReactFlow, ReactFlowProvider,
  getBezierPath, useNodesState, useReactFlow, useStore,
  type Connection, type Edge, type EdgeProps, type FinalConnectionState, type InternalNode, type Node, type NodeProps, type Viewport,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  ArrowLeftRight, Diamond, FileText, Hand, Link2, ListOrdered, Maximize2, Minimize2, Minus, MonitorSmartphone, MoreHorizontal, MousePointer2,
  NotebookPen, Pencil, Plus, RectangleHorizontal, ScanSearch, Scaling, Shapes, SquareStack, StickyNote, Ticket, Trash2, Waypoints, X, Flag, Network,
} from 'lucide-react';
import { createPortal } from 'react-dom';
import { createContext, memo, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  addBoardProcess, addBoardStep, deleteBoardLink, deleteEdge, deleteProcess, deleteStep, linkSource, linkStepScreens, loadBoard, loadScreens,
  loadSources, placeOnBoard, saveBoardEdge, saveBoardLink, saveBoardText, saveProcess, saveSource, saveTicket, setProcessStage, unlinkSource,
  PROCESS_STAGES, type ProcessStage, type SourceKind,
  type BoardArrow, type BoardPlace, type BoardProcess, type BoardStep, type BoxKind, type DevBoard, type DevScreen, type DevSourceRow,
  type DevWorkspace, type ProcessStatus,
} from '../../../data/dev';
import type { HqSource } from '../../../data/hq';
import { useHqText } from '../../../hqI18n';
import { formatNumber } from '../../../i18n';
import type { Navigate } from '../routes';
import { Loaded, useLoad } from '../ui';
import { kindWords, screenLabel, stageWords, statusWords, ticketWords, useRefusal, useT } from './devUi';

/** Zoomed out past this, processes show as boxes and their steps are hidden. */
const MAP_BELOW = 0.5;
const STEP_W = 180;
const STEP_H = 70;
const HEAD = 56;
const FRAME_DEFAULT = { w: 900, h: 400 };

type Ui = { kind: 'process' | 'step'; id: string };
type Panel = 'note' | 'rules' | 'sources' | 'screens' | 'ticket' | 'status' | 'stage' | 'delete' | 'link' | 'kind' | null;

/** Counted words: «مصدر واحد», «مصدران», «3 مصادر»; "1 source", "3 sources". */
/** Room above a process brought into view, for the board's controls and the frame's buttons docked there. */
const FOCUS_PAD = { top: '150px', bottom: '40px', x: '32px' } as const;


/** The HQ frame's fixed bars on a phone (the top bar and the bottom menu), so the board fits between them. */
function frameBars(): { top: number; bottom: number } {
  if (typeof document === 'undefined') return { top: 0, bottom: 0 };
  const top = document.querySelector('.standard-phone-top')?.getBoundingClientRect().height ?? 0;
  const bottom = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--standard-frame-bottom')) || 0;
  return { top, bottom };
}

export function counted(n: number, language: 'ar' | 'en', ar: [string, string, string], en: [string, string]) {
  const num = formatNumber(n, language);
  if (language === 'en') return `${num} ${n === 1 ? en[0] : en[1]}`;
  if (n === 1) return `${ar[0]} واحد`.replace(/ة واحد$/, 'ة واحدة');
  if (n === 2) return ar[1];
  return n <= 10 ? `${num} ${ar[2]}` : `${num} ${ar[0]}`;
}
export const WORDS = {
  steps: [['خطوة', 'خطوتان', 'خطوات'], ['step', 'steps']],
  sources: [['مصدر', 'مصدران', 'مصادر'], ['source', 'sources']],
  screens: [['شاشة', 'شاشتان', 'شاشات'], ['screen', 'screens']],
  tickets: [['تذكرة', 'تذكرتان', 'تذاكر'], ['ticket', 'tickets']],
  openTickets: [['تذكرة مفتوحة', 'تذكرتان مفتوحتان', 'تذاكر مفتوحة'], ['open ticket', 'open tickets']],
  processes: [['عملية', 'عمليتان', 'عمليات'], ['process', 'processes']],
} as const satisfies Record<string, [[string, string, string], [string, string]]>;

type Ctx = {
  board: DevBoard;
  map: boolean;
  editing: Ui | null;
  setEditing: (ui: Ui | null) => void;
  panel: { ui: Ui; panel: Panel } | null;
  setPanel: (panel: { ui: Ui; panel: Panel } | null) => void;
  rename: (ui: Ui, title: string) => boolean;
  removeArrow: (kind: 'edge' | 'link', id: string) => void;
  closeArrow: () => void;
  goTo: (nodeId: string) => void;
  hoverArrow: string | null;
  narrow: boolean;
  dock: HTMLElement | null;
  changed: () => void;
  addSource: (row: DevSourceRow) => void;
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
  tidy: (processId: string) => void;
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
  const rfId = useStore((s) => s.rfId);
  const [editing, setEditing] = useState<Ui | null>(null);
  const [panel, setPanel] = useState<{ ui: Ui; panel: Panel } | null>(null);
  const [message, setMessage] = useState<{ text: string; tone: 'info' | 'danger' } | null>(null);
  const [full, setFull] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  // The board is nearly a screen tall: below the short header at first, the whole view after a small scroll.
  const [height, setHeight] = useState(640);
  useEffect(() => {
    const size = () => { const bars = frameBars(); setHeight(Math.max(480, window.innerHeight - bars.top - bars.bottom - 16)); };
    size();
    window.addEventListener('resize', size);
    return () => window.removeEventListener('resize', size);
  }, []);
  const [hand, setHand] = useState(false);
  const [chosenArrow, setChosenArrow] = useState<string | null>(null);
  // After a click on an arrow took the board to its far box: where it went, the way back, and that arrow's buttons.
  const [hoverArrow, setHoverArrow] = useState<string | null>(null);
  const [jumped, setJumped] = useState<{ name: string; inside: string; back: Viewport; arrow: string | null } | null>(null);
  const [more, setMore] = useState(false);
  const [dockEl, setDockEl] = useState<HTMLElement | null>(null);
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && window.innerWidth < 640);
  useEffect(() => { const on = () => setNarrow(window.innerWidth < 640); window.addEventListener('resize', on); return () => window.removeEventListener('resize', on); }, []);
  // Opening the Processes tab brings the board into view: it is the page.
  // Scrolled once the page above has finished laying out (fonts, the folded numbers), so the whole board and its dock
  // are on screen.
  useEffect(() => {
    const go = () => { const el = wrap.current; if (el) window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - frameBars().top - 8 }); };
    const timers = [window.setTimeout(go, 50), window.setTimeout(go, 400)];
    void document.fonts?.ready.then(go);
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, []);
  const [sources, setSources] = useState<DevSourceRow[] | null>(null);
  const [screens, setScreens] = useState<DevScreen[] | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const toast = useCallback((text: string) => { setMessage({ text, tone: 'info' }); }, []);
  // Full screen is the browser's own (Escape leaves it); where it is refused, the board takes the whole window height.
  useEffect(() => {
    const sync = () => { setFull(document.fullscreenElement === wrap.current); };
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
        id, type: 'process', position: { x: f.x, y: f.y }, width: f.w, height: f.h, data: { id: p.id }, zIndex: map ? 3 : 0,
        selected: old?.selected ?? false, dragHandle: map ? undefined : '.wb-frame-head', className: 'wb-frame-node',
        ariaLabel: language === 'ar' ? `العملية: ${p.title}` : `Process: ${p.title}`, ...(old?.measured ? { measured: old.measured } : {}),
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
        id, type: 'step', parentId: `p:${s.processId}`, position: stepPlace(s, index, f), data: { id: s.id }, zIndex: 4, hidden: map,
        selected: old?.selected ?? false, ariaLabel: s.title, ...(s.kind !== 'note' && s.note.trim() ? { domAttributes: { 'aria-describedby': `wb-note-${s.id} react-flow__node-desc-${rfId}` } } : {}), ...(old?.measured ? { measured: old.measured } : {}),
        initialWidth: s.kind === 'note' ? 200 : s.kind === 'decide' ? 160 : STEP_W, initialHeight: s.kind === 'decide' ? 110 : STEP_H,
      });
    }
    return out;
  }, [board, frames, map, language, rfId]);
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
    const names = new Map<string, string>([...board.steps.map((st) => [`s:${st.id}`, st.title] as const), ...board.processes.map((p) => [`p:${p.id}`, p.title] as const)]);
    const arrow = (id: string, source: string, target: string, a: Partial<BoardArrow>, kind: 'edge' | 'link' | 'derived', cross: boolean): Edge => ({
      id, source, target,
      ariaLabel: (language === 'ar' ? `سهم من «${names.get(source) ?? ''}» إلى «${names.get(target) ?? ''}»` : `Arrow from “${names.get(source) ?? ''}” to “${names.get(target) ?? ''}”`) + (a.label ? ` (${a.label})` : ''), sourceHandle: `a${sides(source, target)[0]}`, targetHandle: `a${sides(source, target)[1]}`,
      type: 'arrow', selectable: kind !== 'derived', selected: id === chosenArrow, zIndex: kind === 'edge' ? 2 : 1,
      data: { kind, arrowId: a.id, label: a.label ?? '', dashed: Boolean(a.dashed), cross, fromName: names.get(source) ?? '', toName: names.get(target) ?? '' },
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
  }, [board, map, frames, chosenArrow, language]);

  // ---- Fit: the whole map at first, or the process asked for (again whenever another process is asked for).
  const fitted = useRef<string | null>(null);
  useEffect(() => {
    if (nodes.length === 0) return;
    const want = focus && frames.has(focus) ? focus : '';
    if (fitted.current !== null && (fitted.current === want || !want)) return;
    fitted.current = want;
    requestAnimationFrame(() => {
      if (want && window.innerWidth < 640) { focusProcess(want); wrap.current?.scrollIntoView({ block: 'start' }); }
      else if (want) {
        setNodes((ns) => ns.map((n) => ({ ...n, selected: n.id === `p:${want}` })));
        const fit = () => void flow.fitView({ nodes: [{ id: `p:${want}` }], padding: FOCUS_PAD, maxZoom: 1.1, minZoom: MAP_BELOW + 0.05 });
        fit();
        // On a fresh load the board is still settling its size; fit once more when it has.
        setTimeout(fit, 250);
        wrap.current?.scrollIntoView({ block: 'start' });
      }
      else showMap(false);
    });
  }, [nodes.length, focus, frames, flow]); // eslint-disable-line react-hooks/exhaustive-deps

  /** The process map: everything in view, zoomed out past the line where frames become boxes. */
  const showMap = useCallback((animate = true) => {
    // On a phone the whole map would be too small to read: it opens no smaller than 22%, and you pan to the rest.
    const phone = typeof window !== 'undefined' && window.innerWidth < 640;
    void flow.fitView({ padding: 0.08, maxZoom: MAP_BELOW - 0.03, ...(phone ? { minZoom: 0.22 } : {}), ...(animate ? { duration: 400 } : {}) });
  }, [flow]);

  /** Moves the board to a box (or a process) and chooses it, so you see where you landed. */
  const goTo = (nodeId: string) => {
    const n = flow.getInternalNode(nodeId);
    if (!n) return;
    setChosenArrow(null);
    setNodes((ns) => ns.map((x) => (x.id === nodeId ? (x.selected ? x : { ...x, selected: true }) : x.selected ? { ...x, selected: false } : x)));
    if (nodeId.startsWith('p:')) void flow.fitView({ nodes: [{ id: nodeId }], padding: FOCUS_PAD, maxZoom: 1.1, minZoom: MAP_BELOW + 0.05, duration: 500 });
    else void flow.setCenter(n.internals.positionAbsolute.x + (n.measured.width ?? 0) / 2, n.internals.positionAbsolute.y + (n.measured.height ?? 0) / 2, { zoom: Math.min(1.1, Math.max(flow.getZoom(), 0.9)), duration: 500 });
  };
  /** Clicking an arrow whose other end is off the screen takes you to that box (owner request 2026-11-29): the end
   *  farther from where you clicked. A bar then offers the way back and the arrow's own buttons. With both ends in
   *  view, the click shows the arrow's buttons as before. Returns whether it moved. */
  const followArrow = (event: { clientX: number; clientY: number; target: EventTarget | null }, edge: Edge) => {
    const box = (event.target as Element | null)?.closest('.react-flow')?.getBoundingClientRect();
    const a = flow.getInternalNode(edge.source), z = flow.getInternalNode(edge.target);
    if (!box || !a || !z) return false;
    const at = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY });
    // Distance from the click to each box's nearest edge (not its centre), so a very wide box doesn't count as far.
    const gap = (n: NonNullable<typeof a>) => {
      const x0 = n.internals.positionAbsolute.x, y0 = n.internals.positionAbsolute.y, x1 = x0 + (n.measured.width ?? 0), y1 = y0 + (n.measured.height ?? 0);
      return Math.hypot(Math.max(x0 - at.x, 0, at.x - x1), Math.max(y0 - at.y, 0, at.y - y1));
    };
    const far = gap(a) > gap(z) ? a : z;
    const tl = flow.flowToScreenPosition(far.internals.positionAbsolute);
    const br = flow.flowToScreenPosition({ x: far.internals.positionAbsolute.x + (far.measured.width ?? 0), y: far.internals.positionAbsolute.y + (far.measured.height ?? 0) });
    // On the process map both ends are usually in view, so a click there always goes to the far process.
    if (!map && tl.x >= box.left && tl.y >= box.top && br.x <= box.right && br.y <= box.bottom) return false;
    const d = edge.data as { fromName?: string; toName?: string } | undefined;
    const step = far.id.startsWith('s:') ? board.steps.find((x) => `s:${x.id}` === far.id) : undefined;
    const inside = step ? board.processes.find((x) => x.id === step.processId)?.title ?? '' : '';
    setJumped({ name: (far.id === edge.source ? d?.fromName : d?.toName) ?? '', inside, back: flow.getViewport(), arrow: edge.selectable === false ? null : edge.id });
    goTo(far.id);
    return true;
  };
  /** From the bar after a jump: the arrow's buttons, with the board moved to where they show (the arrow's middle). */
  const arrowOptions = (edgeId: string) => {
    const edge = flow.getEdge(edgeId);
    const a = edge && flow.getInternalNode(edge.source), z = edge && flow.getInternalNode(edge.target);
    setJumped((j) => (j ? { ...j, arrow: null } : j));
    if (!a || !z) return;
    setNodes((ns) => ns.map((n) => (n.selected ? { ...n, selected: false } : n)));
    setChosenArrow(edgeId);
    const mid = (n: NonNullable<typeof a>, k: 'x' | 'y') => n.internals.positionAbsolute[k] + ((k === 'x' ? n.measured.width : n.measured.height) ?? 0) / 2;
    void flow.setCenter((mid(a, 'x') + mid(z, 'x')) / 2, (mid(a, 'y') + mid(z, 'y')) / 2 + 120 / flow.getZoom(), { zoom: flow.getZoom(), duration: 500 });
  };
  const focusProcess = useCallback((id: string) => {
    setPanel(null); setListOpen(false); setJumped(null);
    const phone = typeof window !== 'undefined' && window.innerWidth < 640;
    // On a phone the chosen frame's buttons would cover the board's own; the frame is shown, not chosen.
    setNodes((ns) => ns.map((n) => ({ ...n, selected: !phone && n.id === `p:${id}` })));
    // On a phone a whole frame is too small to read: start at its first box, full size.
    if (phone) {
      const f = frames.get(id);
      const steps = board.steps.filter((st) => st.processId === id && st.x !== null && st.kind !== 'note');
      if (f && steps.length) {
        // The first box: a start box, else one no arrow of this process leads to, else the first in reading order.
        const inside = new Set(steps.map((st) => st.id));
        const entered = new Set(board.edges.filter((e) => inside.has(e.from) && inside.has(e.to)).map((e) => e.to));
        const order = (a: BoardStep, b2: BoardStep) => (a.y! - b2.y!) || (language === 'ar' ? b2.x! - a.x! : a.x! - b2.x!);
        const first = steps.filter((st) => st.kind === 'start' && !entered.has(st.id)).sort(order)[0]
          ?? steps.filter((st) => !entered.has(st.id)).sort(order)[0] ?? steps.sort(order)[0]!;
        void flow.setCenter(f.x + first.x! + STEP_W / 2, f.y + first.y! + STEP_H / 2, { zoom: 1, duration: 400 });
        return;
      }
    }
    void flow.fitView({ nodes: [{ id: `p:${id}` }], padding: FOCUS_PAD, maxZoom: 1.1, minZoom: MAP_BELOW + 0.05, duration: 400 });
  }, [flow, setNodes, frames, board.steps, board.edges, language]);

  // ---- Writes
  const lists = { sources, screens };
  const needSources = useCallback(() => { if (!sources) loadSources(source, {}).then(setSources, fail); }, [sources, source, fail]);
  const needScreens = useCallback(() => { if (!screens) loadScreens(source, { workspace: workspace.key }).then(setScreens, fail); }, [screens, source, workspace.key, fail]);

  const rename = useCallback((ui: Ui, title: string): boolean => {
    const text = title.trim();
    const current = ui.kind === 'process' ? board.processes.find((p) => p.id === ui.id) : board.steps.find((s) => s.id === ui.id);
    if (!current) { setEditing(null); return true; }
    const isNote = ui.kind === 'step' && (current as BoardStep).kind === 'note';
    // A name too short keeps the box open with what was typed, and says why.
    if (!isNote && text.length < 2) { toast(T('الاسم حرفان على الأقل.', 'A name needs at least two letters.')); return false; }
    setEditing(null);
    if (isNote ? text === (current as BoardStep).note : text === current.title) return true;
    const values = { ...(isNote ? { note: text } : { title: text }), version: current.version };
    saveBoardText(source, ui.kind, ui.id, values).then((saved) => {
      apply((b) => ui.kind === 'process'
        ? { ...b, processes: b.processes.map((p) => (p.id === ui.id ? { ...p, ...(saved as BoardProcess), x: p.x, y: p.y, w: p.w, h: p.h } : p)) }
        : { ...b, steps: b.steps.map((s) => (s.id === ui.id ? { ...s, ...(saved as BoardStep), x: s.x, y: s.y } : s)) });
      if (ui.kind === 'process') onChanged();
    }, (error) => { fail(error); reload(); });
    return true;
  }, [board, source, apply, fail, toast, onChanged, reload, T]);

  // ---- Deleting a box or an arrow waits five seconds with Undo; a process asks first instead.
  const [pending, setPending] = useState<{ text: string; undo: () => void; commit: () => void; timer: number } | null>(null);
  const pendingRef = useRef(pending); pendingRef.current = pending;
  const flush = useCallback(() => { const p = pendingRef.current; if (p) { window.clearTimeout(p.timer); p.commit(); setPending(null); } }, []);
  useEffect(() => () => { const p = pendingRef.current; if (p) { window.clearTimeout(p.timer); p.commit(); } }, []);
  // A reload or a closed tab inside the undo window: save the waiting change now, and ask the browser to hold the
  // page a moment (its "leave this page?" question) so the save can finish (BW-D1).
  useEffect(() => {
    const leaving = (event: BeforeUnloadEvent) => {
      if (!pendingRef.current) return;
      flush();
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', leaving);
    return () => window.removeEventListener('beforeunload', leaving);
  }, [flush]);
  const undoable = useCallback((text: string, change: (b: DevBoard) => DevBoard, commit: () => Promise<unknown>) => {
    flush();
    let before: DevBoard | null = null;
    setBoard((b) => { before = b; return change(b); });
    const run = () => { commit().then(onChanged, (error) => { fail(error); if (before) setBoard(before); }); };
    const timer = window.setTimeout(() => { setPending(null); run(); }, 5000);
    setPending({ text, timer, commit: run, undo: () => { window.clearTimeout(timer); if (before) setBoard(before); setPending(null); } });
  }, [flush, onChanged, fail]);

  const remove = useCallback((ui: Ui) => {
    setPanel(null);
    if (ui.kind === 'process') {
      deleteProcess(source, ui.id).then(() => {
        apply((b) => ({ ...b, processes: b.processes.filter((p) => p.id !== ui.id), steps: b.steps.filter((s) => s.processId !== ui.id),
          links: b.links.filter((l) => l.from !== ui.id && l.to !== ui.id) }));
        toast(T('حُذفت العملية.', 'Process deleted.')); onChanged();
      }, fail);
      return;
    }
    undoable(T('حُذف الصندوق.', 'Box deleted.'),
      (b) => ({ ...b, steps: b.steps.filter((s) => s.id !== ui.id), edges: b.edges.filter((e) => e.from !== ui.id && e.to !== ui.id) }),
      () => deleteStep(source, ui.id));
  }, [source, apply, fail, toast, onChanged, undoable, T]);
  const removeArrow = useCallback((kind: 'edge' | 'link', id: string) => {
    setChosenArrow(null);
    undoable(T('حُذف السهم.', 'Arrow deleted.'),
      (b) => (kind === 'edge' ? { ...b, edges: b.edges.filter((e) => e.id !== id) } : { ...b, links: b.links.filter((l) => l.id !== id) }),
      () => (kind === 'edge' ? deleteEdge(source, id) : deleteBoardLink(source, id)));
  }, [source, undoable, T]);

  /** Grows a frame so its steps fit, after a box lands near or past its edge. */
  const fitFrame = useCallback((processId: string, b: DevBoard) => {
    const f = framesOf(b).get(processId); if (!f) return;
    let w = f.w, h = f.h;
    for (const s of b.steps) if (s.processId === processId && s.x !== null && s.y !== null) { w = Math.max(w, s.x + STEP_W + 40); h = Math.max(h, s.y + STEP_H + 50); }
    if (w === f.w && h === f.h) return;
    apply((bb) => ({ ...bb, processes: bb.processes.map((p) => (p.id === processId ? { ...p, x: f.x, y: f.y, w, h } : p)) }));
    placeOnBoard(source, [{ kind: 'process', id: processId, x: f.x, y: f.y, w, h }]).catch(fail);
  }, [apply, source, fail]);

  /** Tidy a process: its boxes laid out as a tree along the arrows. A box's next boxes stand in the next column (to
   *  the left in Arabic, to the right in English), each branch on its own row, a box level with the middle of its
   *  branches. Boxes with no arrow in start a tree of their own; notes stay where they are. Undoable for 5 seconds. */
  const tidy = useCallback((processId: string) => {
    const f = frames.get(processId); if (!f) return;
    const mine = board.steps.filter((s) => s.processId === processId && s.kind !== 'note');
    if (mine.length === 0) return;
    const ids = new Set(mine.map((s) => s.id));
    const at = new Map(mine.map((s, i) => [s.id, stepPlace(s, i, f)]));
    const rtl = language === 'ar';
    // Reading order: top to bottom, then from the side the language starts on.
    const order = (a: string, b: string) => (at.get(a)!.y - at.get(b)!.y) || (rtl ? at.get(b)!.x - at.get(a)!.x : at.get(a)!.x - at.get(b)!.x);
    const next = new Map<string, string[]>(mine.map((s) => [s.id, []]));
    const hasIn = new Set<string>();
    for (const e of board.edges) if (ids.has(e.from) && ids.has(e.to) && e.from !== e.to) { next.get(e.from)!.push(e.to); hasIn.add(e.to); }
    for (const list of next.values()) list.sort(order);
    // Each box's size, so a decision or a long title still gets its own room.
    let w = STEP_W, h = STEP_H;
    for (const s of mine) { const m = flow.getInternalNode(`s:${s.id}`)?.measured; w = Math.max(w, m?.width ?? 0); h = Math.max(h, m?.height ?? 0); }
    const colGap = w + 70, rowGap = h + 40;
    const depth = new Map<string, number>(), row = new Map<string, number>();
    let rows = 0;
    const place = (id: string, d: number): number => {
      depth.set(id, d);
      const kidRows: number[] = [];
      for (const k of next.get(id)!) if (!depth.has(k)) kidRows.push(place(k, d + 1));
      const r = kidRows.length ? (kidRows[0]! + kidRows[kidRows.length - 1]!) / 2 : rows++;
      row.set(id, r);
      return r;
    };
    const roots = mine.map((s) => s.id).filter((id) => !hasIn.has(id)).sort(order);
    for (const id of roots) if (!depth.has(id)) place(id, 0);
    // A loop with no way in: start it at its first box in reading order.
    for (const id of [...ids].sort(order)) if (!depth.has(id)) place(id, 0);
    const cols = Math.max(...depth.values()) + 1;
    const width = Math.max(f.w, 80 + (cols - 1) * colGap + w);
    const height = Math.max(HEAD + 40 + (rows - 1) * rowGap + h + 50, f.h);
    const items: BoardPlace[] = [{ kind: 'process', id: processId, x: f.x, y: f.y, w: width, h: height }];
    const spot = new Map<string, { x: number; y: number }>();
    for (const id of ids) {
      const d = depth.get(id)!;
      const x = Math.round(rtl ? width - 40 - w - d * colGap : 40 + d * colGap) + Math.round((w - STEP_W) / 2);
      const y = Math.round(HEAD + 40 + row.get(id)! * rowGap);
      spot.set(id, { x, y });
      items.push({ kind: 'step', id, x, y });
    }
    undoable(T('رُتّبت العملية.', 'Process tidied.'),
      (bd) => ({ ...bd,
        processes: bd.processes.map((p) => (p.id === processId ? { ...p, x: f.x, y: f.y, w: width, h: height } : p)),
        steps: bd.steps.map((st) => (spot.has(st.id) ? { ...st, ...spot.get(st.id)! } : st)) }),
      () => placeOnBoard(source, items));
    // The tidied process, whole, in view (it may have grown past the screen's edge).
    window.setTimeout(() => void flow.fitView({ nodes: [{ id: `p:${processId}` }], padding: FOCUS_PAD, maxZoom: 1.1, minZoom: MAP_BELOW + 0.05, duration: 300 }), 60);
  }, [frames, board, language, flow, undoable, source, T]);

  /** The word a new arrow from a decision starts with: its first answer is Yes, its second No. */
  const answerFor = useCallback((from: string) => {
    const step = board.steps.find((s) => s.id === from);
    if (step?.kind !== 'decide') return '';
    const out = board.edges.filter((e) => e.from === from).length;
    return out === 0 ? T('نعم', 'Yes') : out === 1 ? T('لا', 'No') : '';
  }, [board, T]);

  const newStep = useCallback(async (processId: string, kind: BoxKind, x: number, y: number, after?: string, dir?: { x: number; y: number }) => {
    const label = after ? answerFor(after) : '';
    const title = kind === 'decide' ? T('سؤال؟', 'Question?') : kind === 'start' ? T('بداية', 'Start') : kind === 'note' ? T('ملاحظة', 'Note') : T('خطوة جديدة', 'New step');
    // Never on top of another box: step on (in the direction it was added) until the place is free.
    const f = frames.get(processId);
    const mine = board.steps.filter((s) => s.processId === processId).map((s, i) => (f ? stepPlace(s, i, f) : { x: s.x ?? 0, y: s.y ?? 0 }));
    const busy = (px: number, py: number) => mine.some((m) => px < m.x + STEP_W + 24 && px + STEP_W + 24 > m.x && py < m.y + STEP_H + 24 && py + STEP_H + 24 > m.y);
    const step0 = dir ?? { x: language === 'ar' ? -220 : 220, y: 0 };
    // The nearest free place: further along the direction first, then a row (or column) to either side of it.
    let px = x, py = y;
    if (busy(px, py)) {
      const along = (k: number) => ({ x: x + (step0.x || 0) * k, y: y + (step0.y || 0) * k });
      const side = step0.x ? { x: 0, y: 130 } : { x: 220, y: 0 };
      const tries: { x: number; y: number }[] = [];
      for (let k = 0; k <= 6; k += 1) { const a = along(k); tries.push(a, { x: a.x + side.x, y: a.y + side.y }, { x: a.x - side.x, y: a.y - side.y }); }
      const spot = tries.find((t) => !busy(t.x, t.y));
      if (spot) { px = spot.x; py = spot.y; }
    }
    // Past the frame's top or left edge: the frame grows that way and its boxes move with it, so nothing overlaps.
    const growX = Math.max(0, 16 - px), growY = Math.max(0, HEAD + 8 - py);
    if (f && (growX || growY)) {
      const items: BoardPlace[] = [{ kind: 'process', id: processId, x: f.x - growX, y: f.y - growY, w: f.w + growX, h: f.h + growY }];
      for (const s of board.steps) if (s.processId === processId && s.x !== null && s.y !== null) items.push({ kind: 'step', id: s.id, x: s.x + growX, y: s.y + growY });
      setBoard((b) => ({ ...b,
        processes: b.processes.map((p) => (p.id === processId ? { ...p, x: f.x - growX, y: f.y - growY, w: f.w + growX, h: f.h + growY } : p)),
        steps: b.steps.map((s) => (s.processId === processId && s.x !== null && s.y !== null ? { ...s, x: s.x + growX, y: s.y + growY } : s)) }));
      try { await placeOnBoard(source, items); } catch (error) { fail(error); return; }
      px += growX; py += growY;
    }
    try {
      const step = await addBoardStep(source, { processId, kind, title, x: Math.round(px), y: Math.round(py), ...(after ? { after, label } : {}) });
      const edge = after ? [{ id: `new-${step.id}`, from: after, to: step.id, label, dashed: false }] : [];
      apply((b) => ({ ...b, steps: [...b.steps, step], edges: [...b.edges, ...edge] }));
      // The frame grows right or down to hold it (left and up were handled above).
      fitFrame(processId, { ...board, processes: board.processes.map((p) => (f && p.id === processId ? { ...p, x: f.x - growX, y: f.y - growY, w: f.w + growX, h: f.h + growY } : p)),
        steps: [...board.steps.map((st) => (st.processId === processId && st.x !== null && st.y !== null ? { ...st, x: st.x + growX, y: st.y + growY } : st)), step] });
      setNodes((ns) => ns.map((n) => ({ ...n, selected: n.id === `s:${step.id}` })));
      setEditing({ kind: 'step', id: step.id });
      // The arrow's real id comes with the next load; keep the board honest about it.
      if (after) loadBoard(source, workspace.key).then((fresh) => apply((b) => ({ ...b, edges: fresh.edges })), () => undefined);
      onChanged();
    } catch (error) { fail(error); }
  }, [source, workspace.key, apply, fail, fitFrame, setNodes, onChanged, answerFor, frames, board.steps, language, T]);

  const newProcess = useCallback(async (x0: number, y0: number, after?: string) => {
    // Never on top of another frame: the nearest free place, keeping 120 clear around it.
    const taken = [...frames.values()];
    const clash = (x: number, y: number) => taken.some((f) => x < f.x + f.w + 120 && x + FRAME_DEFAULT.w + 120 > f.x && y < f.y + f.h + 120 && y + FRAME_DEFAULT.h + 120 > f.y);
    let x = x0, y = y0;
    if (clash(x, y)) {
      const tries: { x: number; y: number }[] = [];
      for (let ring = 1; ring <= 8; ring += 1) for (const [dx, dy] of [[0, 1], [1, 0], [-1, 0], [0, -1], [1, 1], [-1, 1]] as const) tries.push({ x: x0 + dx * ring * (FRAME_DEFAULT.w + 160), y: y0 + dy * ring * (FRAME_DEFAULT.h + 160) });
      const spot = tries.find((t) => !clash(t.x, t.y));
      if (spot) { x = spot.x; y = spot.y; }
    }
    try {
      const p = await addBoardProcess(source, { workspace: workspace.key, title: T('عملية جديدة', 'New process'), x: Math.round(x), y: Math.round(y), ...FRAME_DEFAULT, ...(after ? { after } : {}) });
      apply((b) => ({ ...b, processes: [...b.processes, p], links: after ? [...b.links, { id: `new-${p.id}`, from: after, to: p.id, label: '', dashed: false }] : b.links }));
      setNodes((ns) => ns.map((n) => ({ ...n, selected: false })));
      setEditing({ kind: 'process', id: p.id });
      onChanged();
      if (after) loadBoard(source, workspace.key).then((fresh) => apply((b) => ({ ...b, links: fresh.links })), () => undefined);
    } catch (error) { fail(error); }
  }, [source, workspace.key, apply, fail, setNodes, onChanged, frames, T]);

  /** A new box in a process: beside its last box on the top row, inside the frame. */
  const addStepIn = useCallback((processId: string, kind: BoxKind) => {
    const f = frames.get(processId); if (!f) return;
    const mine = board.steps.filter((s) => s.processId === processId && s.x !== null);
    const row = mine.filter((s) => (s.y ?? 0) < HEAD + 90);
    // In Arabic the row grows to the left from the right edge; in English to the right from the left edge.
    const rtl = language === 'ar';
    const first = rtl ? f.w - 220 : 40;
    const x = row.length ? (rtl ? Math.min(...row.map((s) => s.x!)) - 220 : Math.max(...row.map((s) => s.x!)) + 220) : first;
    const fits = x >= 16 && x + STEP_W <= f.w - 16;
    void newStep(processId, kind, fits ? x : first, fits ? HEAD + 30 : Math.max(...mine.map((s) => (s.y ?? 0))) + 130);
    if (map) focusProcess(processId);
  }, [frames, board.steps, newStep, map, focusProcess, language]);

  // ---- Arrows
  const connectFrom = useRef<{ x: number; y: number } | null>(null);
  const onConnect = useCallback((c: Connection) => {
    if (!c.source || !c.target || c.source === c.target) return;
    const [ka, a] = c.source.split(':') as [string, string];
    const [kb, b] = c.target.split(':') as [string, string];
    if (ka === 's' && kb === 's') {
      const label = answerFor(a);
      saveBoardEdge(source, { from: a, to: b, ...(label ? { label } : {}) }).then((saved) => {
        apply((bd) => ({ ...bd, edges: [...bd.edges.filter((e) => !(e.from === a && e.to === b)), saved] }));
        setNodes((ns) => ns.map((n) => ({ ...n, selected: false })));
      }, fail);
    } else if (ka === 'p' && kb === 'p') {
      saveBoardLink(source, { from: a, to: b }).then((saved) => apply((bd) => ({ ...bd, links: [...bd.links.filter((l) => !(l.from === a && l.to === b)), saved] })), fail);
    }
  }, [source, apply, fail, setNodes, answerFor]);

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
    if (target && (target === from || from[0] === 'p')) return;
    // Through a ref: this callback is made once, and must see the board as it is now (a box added since included).
    dropFromRef.current(state.fromNode as InternalNode, state.fromHandle?.position ?? Position.Right, point);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const dropFromRef = useRef<(from: InternalNode, side: Position, point: { clientX: number; clientY: number } | null) => void>(() => undefined);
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
    const dir = side === Position.Right ? { x: 220, y: 0 } : side === Position.Left ? { x: -220, y: 0 } : side === Position.Top ? { x: 0, y: -130 } : { x: 0, y: 130 };
    void newStep(processId, 'step', target.x - f.x, target.y - f.y, id, clicked ? dir : undefined);
  };
  dropFromRef.current = dropFrom;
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
    placeOnBoard(source, items).then(() => {
      for (const i of items) if (i.kind === 'step') fitFrame(i.processId ?? next.steps.find((s) => s.id === i.id)!.processId, next);
      // A box that changed process has a new version (and its old process may have been unrated): read them back,
      // so the next rename is not refused as someone else's change.
      if (items.some((i) => i.kind === 'step' && i.processId)) {
        loadBoard(source, workspace.key).then((fresh) => setBoard((b) => ({ ...b,
          steps: b.steps.map((st) => { const f = fresh.steps.find((x) => x.id === st.id); return f ? { ...st, version: f.version, processId: f.processId } : st; }),
          processes: b.processes.map((p) => { const f = fresh.processes.find((x) => x.id === p.id); return f ? { ...p, version: f.version, status: f.status } : p; }) })), () => undefined);
        onChanged();
      }
    }, (error) => { fail(error); reload(); });
  }, [board, frames, flow, source, workspace.key, fail, reload, fitFrame, onChanged, toast, T]);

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
    // With one box chosen, the new one follows it, beside it in reading order (a note sits beside it unjoined).
    const chosen = nodes.filter((n) => n.selected);
    const from = chosen.length === 1 && chosen[0]!.id.startsWith('s:') ? board.steps.find((s) => `s:${s.id}` === chosen[0]!.id) : undefined;
    if (from && from.kind !== 'note' && !map) {
      const f = frames.get(from.processId)!;
      const at = stepPlace(from, 0, f);
      const x = language === 'ar' ? at.x - 260 : at.x + 260;
      void newStep(from.processId, kind, x, at.y + (kind === 'note' ? 100 : 0), kind === 'note' ? undefined : from.id);
      return;
    }
    const pid = selectedProcess();
    if (!pid) { toast(T('اختر عملية أولاً (انقر إطارها)، ثم أضف الخطوة فيها.', 'Pick a process first (click its frame), then add the step to it.')); return; }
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
    if ((event.target as HTMLElement).closest('input, textarea') || ((event.target as HTMLElement).closest('[role="dialog"]') && event.key !== 'Escape')) return;
    if (event.key === 'Escape') {
      setPanel(null); setEditing(null);
      const chosen = nodes.find((n) => n.selected);
      if (chosen) window.setTimeout(() => document.querySelector<HTMLElement>(`.react-flow__node[data-id="${chosen.id}"]`)?.focus({ preventScroll: true }), 0);
      return;
    }
    // Enter on a box moves into its small buttons.
    if (event.key === 'Enter' && (event.target as HTMLElement).classList.contains('react-flow__node')) {
      window.setTimeout(() => document.querySelector<HTMLButtonElement>('[data-wb-toolbar] button')?.focus(), 60);
      return;
    }
    if (event.key !== 'Delete' && event.key !== 'Backspace') return;
    const sel = nodes.filter((n) => n.selected);
    if (!sel.length && chosenArrow && (chosenArrow.startsWith('e:') || chosenArrow.startsWith('l:'))) {
      event.preventDefault();
      removeArrow(chosenArrow.startsWith('e:') ? 'edge' : 'link', chosenArrow.slice(2));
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
    removeArrow, closeArrow: () => setChosenArrow(null), goTo, hoverArrow, narrow, dock: dockEl,
    board, map, editing, setEditing, panel, setPanel, rename, remove, focusProcess, addStepIn, apply, fail, toast, source, workspace, navigate,
    ...lists, needSources, needScreens, onlyOneSelected, resized, plus, tidy, changed: onChanged,
    addSource: (row: DevSourceRow) => setSources((list) => [row, ...(list ?? [])]),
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
        className={`relative w-full overflow-hidden bg-brand-cream ${full ? 'h-screen' : 'rounded-2xl border border-brand-earth/20'}`}
        style={full ? undefined : { height }}
      >
        <div className="absolute inset-0" dir="ltr" onDoubleClick={onDoubleClick}
          onScrollCapture={(e) => { const el = e.target as HTMLElement; if (el.classList?.contains('react-flow') && (el.scrollLeft || el.scrollTop)) { el.scrollLeft = 0; el.scrollTop = 0; } }}>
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
            onPaneClick={() => { setPanel(null); setEditing(null); setChosenArrow(null); setJumped(null); }}
            onEdgeClick={(event, edge) => {
              setPanel(null);
              setJumped(null);
              if (followArrow(event, edge)) return;
              setNodes((ns) => ns.map((n) => (n.selected ? { ...n, selected: false } : n))); setChosenArrow(edge.selectable === false ? null : edge.id);
            }}
            onNodeClick={() => { setChosenArrow(null); setJumped(null); }}
            onEdgeMouseEnter={(_, edge) => setHoverArrow(edge.id)}
            onEdgeMouseLeave={() => setHoverArrow(null)}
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
            {map ? T('خريطة العمليات: كبّر لترى الخطوات', 'Process map: zoom in to see the steps') : T('الخطوات: صغّر لترى العمليات كلها', 'Steps: zoom out to see every process')}
          </span>
          <div className="pointer-events-auto flex gap-2">
            <button type="button" className={chip} aria-pressed={listOpen} aria-controls="wb-list" onClick={() => { setPanel(null); setListOpen((v) => !v); }}><ListOrdered aria-hidden="true" size={16} />{T('العمليات', 'Processes')}</button>
            <button type="button" className={chip} aria-pressed={full} onClick={toggleFull}>
              {full ? <Minimize2 aria-hidden="true" size={16} /> : <Maximize2 aria-hidden="true" size={16} />}{full ? T('تصغير اللوحة', 'Exit full screen') : T('ملء الشاشة', 'Full screen')}
            </button>
          </div>
        </div>
        {listOpen && (
          <nav id="wb-list" aria-label={T('العمليات', 'Processes')} className="absolute end-3 top-14 z-10 max-h-[calc(100%_-_160px)] w-[min(250px,calc(100%_-_24px))] overflow-auto rounded-2xl border border-brand-earth/20 bg-white p-2 shadow-md">
            <ol className="space-y-1">
              <li><button type="button" className={listItem} onClick={() => { setListOpen(false); showMap(); }}><span className="text-brand-earth">{T('كل العمليات', 'Every process')}</span><small>{n(board.processes.length)}</small></button></li>
              {ordered.map((p) => (
                <li key={p.id}><button type="button" className={listItem} onClick={() => focusProcess(p.id)}><span>{p.title}</span><small>{counted(stepCount(p.id), language, ...WORDS.steps)}</small></button></li>
              ))}
            </ol>
            {board.processes.length === 0 && <p className="p-2 text-sm leading-6 text-brand-earth">{T('لا عمليات بعد. «عملية» في الأسفل تضيف أول عملية.', 'No processes yet. “Process” at the bottom adds the first one.')}</p>}
          </nav>
        )}

        {board.processes.length === 0 && (
          <div className="pointer-events-none absolute inset-0 z-[5] grid place-items-center p-6">
            <div className="pointer-events-auto max-w-md space-y-3 rounded-2xl border border-brand-earth/20 bg-white p-5 text-center leading-7">
              <p className="text-lg font-bold">{T('اللوحة فارغة', 'The board is empty')}</p>
              <p className="text-brand-earth">{T('ابدأ بأول عملية كما تجري في الواقع، ثم أضف خطواتها داخلها. يمكن لـ Claude أن يرسمها عبر الاتصال.', 'Start with the first process as it really runs, then add its steps inside it. Claude can draw it through the connection.')}</p>
              <button type="button" onClick={() => dockAdd('process')} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-brand-earth px-5 text-base font-bold text-brand-cream focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-earth"><Plus aria-hidden="true" size={18} />{T('إضافة أول عملية', 'Add the first process')}</button>
            </div>
          </div>
        )}

        {/* The tool dock. On a phone the four most used stay; "More" shows the rest above them. */}
        <div role="toolbar" aria-label={T('أدوات اللوحة', 'Board tools')} className="absolute inset-x-0 bottom-3 z-10 mx-auto flex w-fit max-w-[calc(100%_-_16px)] flex-wrap-reverse justify-center gap-0.5 rounded-2xl border border-brand-earth/20 bg-white p-1 shadow-md">
          <span className={`${more ? 'flex' : 'hidden'} w-full flex-wrap justify-center gap-0.5 border-b border-brand-sand pb-1 sm:hidden`}>
            <DockButton icon={<MousePointer2 size={18} />} label={T('تحديد', 'Select')} pressed={!hand} onClick={() => setHand(false)} />
            <DockButton icon={<Hand size={18} />} label={T('تحريك', 'Move')} pressed={hand} onClick={() => setHand(true)} />
            <DockButton icon={<Waypoints size={18} />} label={T('بداية/نهاية', 'Start/end')} onClick={() => dockAdd('start')} />
            <DockButton icon={<StickyNote size={18} />} label={T('ملاحظة', 'Note')} onClick={() => dockAdd('note')} />
            <DockButton icon={<Minus size={18} />} label={T('تصغير', 'Zoom out')} onClick={() => void flow.zoomOut({ duration: 200 })} />
            <DockButton icon={<Plus size={18} />} label={T('تكبير', 'Zoom in')} onClick={() => void flow.zoomIn({ duration: 200 })} />
          </span>
          <span className="hidden sm:contents">
            <DockButton icon={<MousePointer2 size={18} />} label={T('تحديد', 'Select')} pressed={!hand} onClick={() => setHand(false)} />
            <DockButton icon={<Hand size={18} />} label={T('تحريك', 'Move')} pressed={hand} onClick={() => setHand(true)} />
            <span className="mx-1 w-px shrink-0 bg-brand-sand" />
          </span>
          <DockButton icon={<SquareStack size={18} />} label={T('عملية', 'Process')} onClick={() => dockAdd('process')} />
          <DockButton icon={<RectangleHorizontal size={18} />} label={T('خطوة', 'Step')} onClick={() => dockAdd('step')} />
          <DockButton icon={<Diamond size={18} />} label={T('قرار', 'Decision')} onClick={() => dockAdd('decide')} />
          <span className="hidden sm:contents">
            <DockButton icon={<Waypoints size={18} />} label={T('بداية/نهاية', 'Start/end')} onClick={() => dockAdd('start')} />
            <DockButton icon={<StickyNote size={18} />} label={T('ملاحظة', 'Note')} onClick={() => dockAdd('note')} />
            <span className="mx-1 w-px shrink-0 bg-brand-sand" />
            <DockButton icon={<Minus size={18} />} label={T('تصغير', 'Zoom out')} onClick={() => void flow.zoomOut({ duration: 200 })} />
            <ZoomLabel />
            <DockButton icon={<Plus size={18} />} label={T('تكبير', 'Zoom in')} onClick={() => void flow.zoomIn({ duration: 200 })} />
          </span>
          <DockButton icon={<ScanSearch size={18} />} label={T('الخريطة', 'Map')} onClick={() => showMap()} />
          <span className="sm:hidden"><DockButton icon={<MoreHorizontal size={18} />} label={T('المزيد', 'More')} pressed={more} onClick={() => setMore((v) => !v)} /></span>
        </div>

        {/* Where a box's small buttons go when they cannot sit above it: on a phone, and for a process frame. */}
        <div ref={setDockEl} className="pointer-events-none absolute inset-x-2 top-28 z-20 sm:top-16 flex justify-center [&>*]:pointer-events-auto" />

        {/* The open panel: beside the board on a computer, a sheet at the bottom on a phone. */}
        {panel && (
          <div className="absolute inset-x-2 bottom-2 z-30 max-h-[75%] overflow-auto sm:inset-x-auto sm:bottom-auto sm:end-3 sm:top-32 sm:max-h-[calc(100%_-_210px)] sm:w-[360px]">
            <PanelBody ui={panel.ui} panel={panel.panel} />
          </div>
        )}

        {/* After a click on an arrow moved the board: where it went, the way back, and that arrow's own buttons. */}
        {jumped && (
          <div role="status" className={`absolute left-1/2 ${pending ? 'bottom-40' : 'bottom-24'} z-30 flex w-max max-w-[calc(100%_-_24px)] -translate-x-1/2 flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-brand-shade px-4 py-1.5 text-brand-cream shadow-lg`}>
            <span className="text-sm font-bold">{jumped.inside ? T(`انتقلت إلى «${jumped.name}» في «${jumped.inside}»`, `Moved to “${jumped.name}” in “${jumped.inside}”`) : T(`انتقلت إلى «${jumped.name}»`, `Moved to “${jumped.name}”`)}</span>
            <span className="flex items-center gap-1">
              <button type="button" onClick={() => { void flow.setViewport(jumped.back, { duration: 500 }); setNodes((ns) => ns.map((n) => (n.selected ? { ...n, selected: false } : n))); setChosenArrow(null); setJumped(null); }}
                className="min-h-10 rounded-lg px-3 text-sm font-bold underline underline-offset-4 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-white">{T('رجوع', 'Back')}</button>
              {jumped.arrow && <button type="button" onClick={() => arrowOptions(jumped.arrow!)}
                className="min-h-10 rounded-lg px-3 text-sm font-bold underline underline-offset-4 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-white">{T('خيارات السهم', 'Arrow options')}</button>}
              <button type="button" onClick={() => setJumped(null)} aria-label={T('إغلاق', 'Close')} className="grid h-10 w-10 place-items-center rounded-lg hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-white"><X aria-hidden="true" size={16} /></button>
            </span>
          </div>
        )}

        {/* Undo for a deleted box or arrow. */}
        {pending && (
          <div role="status" className="absolute bottom-24 left-1/2 z-30 w-[min(420px,calc(100%_-_24px))] -translate-x-1/2 overflow-hidden rounded-xl bg-brand-shade text-brand-cream shadow-lg">
            <div className="flex items-center justify-between gap-3 px-4 py-2">
              <span className="text-sm font-bold">{pending.text}</span>
              <button type="button" onClick={pending.undo} className="min-h-10 rounded-lg px-3 text-sm font-bold text-brand-cream underline underline-offset-4 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-white">{T('تراجع', 'Undo')}</button>
            </div>
            <div className="wb-undo-line h-1 bg-brand-copper" />
          </div>
        )}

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
      className="flex min-h-12 min-w-[54px] shrink-0 flex-col items-center justify-center gap-0.5 rounded-xl px-2 text-[13px] font-bold text-brand-earth hover:bg-brand-cream aria-pressed:bg-brand-cream aria-pressed:ring-1 aria-pressed:ring-brand-copper focus-visible:outline-2 focus-visible:outline-brand-earth">
      <span aria-hidden="true">{icon}</span><span className="whitespace-nowrap">{label}</span>
    </button>
  );
}

function ZoomLabel() {
  const { language } = useHqText();
  const zoom = useStore((s) => s.transform[2]);
  return <span className="self-center px-1 text-[13px] tabular-nums text-brand-earth">{formatNumber(Math.round(zoom * 100), language)}%</span>;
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
        <Handle key={id} id={id} type="source" position={position} className="wb-plus" role="button" tabIndex={0}
          aria-label={T(`صندوق متصل ${ar}`, `A connected box ${en}`)}
          title={T(`انقر: صندوق متصل ${ar}. اسحب: سهم إلى صندوق آخر`, `Click: a connected box ${en}. Drag: an arrow to another box`)}
          onClick={(event) => { event.stopPropagation(); b.plus(ui, position); }}
          onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); b.plus(ui, position); } }} />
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
  const inv = b.map ? Math.min(1 / Math.max(zoom, 0.05), (Number(height) || 400) / 95, (Number(width) || 900) / 170) : 1;
  const editingMe = b.editing?.kind === 'process' && b.editing.id === p.id;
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
            ? <EditTitle value={p.title} onDone={(text) => b.rename({ kind: 'process', id: p.id }, text)} label={T('اسم العملية', 'Process name')} />
            : <span className="font-bold text-brand-earth" style={{ fontSize: b.map ? `calc(18px * ${inv})` : 17 }}>{p.title}</span>}
          <span className="font-bold text-brand-earth" style={{ fontSize: b.map ? `calc(13px * ${inv})` : 13 }}>
            {steps ? counted(steps, language, ...WORDS.steps) : T('لا خطوات بعد', 'No steps yet')}
            {status ? ` · ${status}` : ''}{p.confirmed ? T(' · مؤكَّدة', ' · confirmed') : ''}
          </span>
          <span className="rounded-full border border-brand-earth/30 bg-brand-sand font-bold text-brand-earth" style={{ fontSize: b.map ? `calc(14px * ${inv})` : 14, padding: b.map ? `0 calc(9px * ${inv})` : '0 9px' }}><span className="sr-only">{T('المرحلة: ', 'Stage: ')}</span>{T(...stageWords[p.stage ?? 'mapping'])}</span>
          <Badges note={p.note} rules={p.rules} sources={p.sourceIds.length} tickets={p.tickets.filter((t) => t.status !== 'done').length} scale={b.map ? inv : 1} />
        </div>
        {!b.map && steps === 0 && (
          <p className="pointer-events-none absolute inset-x-6 top-1/2 -translate-y-1/2 text-center text-sm font-bold leading-6 text-brand-earth">
            {T('لا خطوات بعد. اختر الإطار ثم «خطوة هنا»، أو انقر مرتين داخله.', 'No steps yet. Choose the frame and “Step here”, or double-click inside it.')}
          </p>
        )}
      </div>
      </div>
    </>
  );
});

const StepNode = memo(function StepNode({ data, selected, dragging }: NodeProps) {
  const T = useT();
  const { language } = useHqText();
  const b = useBoard();
  // A box's note shows beside it while the mouse is on the box, or the box has keyboard focus (owner request
  // 2026-11-29). Drawn at screen size beside the box, on the side with room, and out of the way while working.
  const [peek, setPeek] = useState<{ position: Position; align: 'start' | 'center' | 'end' } | null>(null);
  // Escape keeps the note closed until the mouse leaves the box (the board puts focus back on the box after Escape).
  const shut = useRef(false);
  const wait = useRef<number | undefined>(undefined);
  const me = useRef<HTMLDivElement>(null);
  const connecting = useStore((st) => st.connection.inProgress || st.paneDragging);
  const show = (el: HTMLElement, delay: number) => {
    window.clearTimeout(wait.current);
    if (shut.current) return;
    wait.current = window.setTimeout(() => {
      const box = el.getBoundingClientRect();
      const flow = el.closest('.react-flow')?.getBoundingClientRect();
      if (!flow) return;
      let left = flow.left, right = flow.right;
      const list = document.getElementById('wb-list')?.getBoundingClientRect();
      if (list && list.width) { if (list.left > box.right) right = Math.min(right, list.left); else if (list.right < box.left) left = Math.max(left, list.right); }
      const roomRight = right - box.right, roomLeft = box.left - left;
      if (Math.max(roomRight, roomLeft) < 308) { setPeek({ position: flow.bottom - box.bottom >= box.top - flow.top ? Position.Bottom : Position.Top, align: 'center' }); return; }
      setPeek({ position: roomRight >= 320 || roomRight >= roomLeft ? Position.Right : Position.Left, align: flow.bottom - box.top >= 320 ? 'start' : 'end' });
    }, delay);
  };
  const hide = () => { window.clearTimeout(wait.current); setPeek(null); };
  useEffect(() => {
    if (!peek) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { shut.current = true; hide(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [peek]);
  useEffect(() => {
    const node = me.current?.closest<HTMLElement>('.react-flow__node');
    if (!node) return;
    const onFocus = () => { if (node.matches(':focus-visible')) show(node, 0); };
    // The board briefly moves focus off and back onto the box after Escape; only a real departure lifts the hold.
    const onBlur = () => { hide(); window.setTimeout(() => { if (document.activeElement !== node) shut.current = false; }, 0); };
    node.addEventListener('focus', onFocus); node.addEventListener('blur', onBlur);
    return () => { node.removeEventListener('focus', onFocus); node.removeEventListener('blur', onBlur); window.clearTimeout(wait.current); };
  }, []);
  const s = b.board.steps.find((x) => x.id === data.id);
  if (!s) return null;
  const editingMe = b.editing?.kind === 'step' && b.editing.id === s.id;
  const note = s.kind !== 'note' ? s.note.trim() : '';
  const panelMine = b.panel?.ui.kind === 'step' && b.panel.ui.id === s.id;
  const ring = selected ? 'outline outline-[2.5px] outline-offset-[3px] outline-brand-copper' : '';
  const body = editingMe
    ? <EditTitle value={s.kind === 'note' ? s.note || '' : s.title} multiline={s.kind === 'note'} onDone={(text) => b.rename({ kind: 'step', id: s.id }, text)} label={T('اسم الصندوق', 'Box name')} />
    : <span className="[overflow-wrap:anywhere]">{s.kind === 'note' ? s.note || s.title : s.title}</span>;
  const badges = <Badges note={s.kind === 'note' ? '' : s.note} rules={s.rules} sources={s.sourceIds.length} screens={s.screenKeys.length} tickets={s.tickets.filter((t) => t.status !== 'done').length} />;
  return (
    <div ref={me} dir={language === 'ar' ? 'rtl' : 'ltr'} className="relative"
      onPointerEnter={note ? (event) => { if (event.pointerType !== 'touch') show(event.currentTarget, 250); } : undefined} onPointerLeave={note ? () => { shut.current = false; hide(); } : undefined}>
      {s.kind !== 'note' && <Pluses ui={{ kind: 'step', id: s.id }} />}
      <Toolbar ui={{ kind: 'step', id: s.id }} selected={selected} title={s.title} />
      {note && <span id={`wb-note-${s.id}`} className="sr-only">{T(`ملاحظة: ${note}`, `Note: ${note}`)}</span>}
      {note && (
        <NodeToolbar isVisible={!!peek && !dragging && !connecting && !editingMe && !panelMine} position={peek?.position ?? Position.Right} align={peek?.align ?? 'start'} offset={48}
          className="wb-note-pop" style={{ zIndex: 1001 }} aria-hidden="true">
          <span dir={language === 'ar' ? 'rtl' : 'ltr'} className="block">
            <span className="mb-1 block text-[13px] font-bold text-brand-earth">{T('ملاحظة', 'Note')}</span>
            <span className="wb-note-text">{note}</span>
          </span>
        </NodeToolbar>
      )}
      {s.kind === 'decide' ? (
        <div className={`relative grid w-[170px] place-items-center px-7 text-center text-[13.5px] font-bold leading-5 text-brand-shade ${selected ? 'wb-decide-sel' : ''}`}
          style={{ height: 110 + (s.title.length > 22 ? 24 : 0) + ((s.rules || s.note || s.sourceIds.length || s.screenKeys.length || s.tickets.length) ? 36 : 0) }}>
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
  const parts = [note ? T('ملاحظة', 'Note') : '', rules ? T('قواعد', 'Rules') : '', sources ? counted(sources, language, ...WORDS.sources) : '',
    screens ? counted(screens, language, ...WORDS.screens) : '', tickets ? counted(tickets, language, ...WORDS.tickets) : ''].filter(Boolean);
  if (!parts.length) return null;
  return (
    <span className="flex flex-wrap justify-center gap-1 font-bold text-brand-earth" style={{ fontSize: 12 * scale }}>
      {parts.map((p) => <span key={p} className="rounded-full border border-brand-sand bg-brand-cream" style={{ padding: `0 ${6 * scale}px` }}>{p}</span>)}
    </span>
  );
}

function EditTitle({ value, onDone, multiline, label }: { value: string; onDone: (text: string) => boolean; multiline?: boolean; label: string }) {
  const [text, setText] = useState(value);
  const done = useRef(false);
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  // A refused name keeps the box open with what was typed.
  const finish = (keep: boolean) => {
    if (done.current) return;
    done.current = true;
    if (!onDone(keep ? text : value)) { done.current = false; window.setTimeout(() => ref.current?.focus({ preventScroll: true }), 0); }
  };
  // Focus without letting the browser scroll the board's container (which would shift the whole drawing).
  useEffect(() => { const el = ref.current; if (el) { el.focus({ preventScroll: true }); el.select(); } }, []);
  const common = {
    'aria-label': label, value: text, ref,
    className: 'nodrag nopan w-full rounded-md border border-brand-copper bg-white px-1.5 py-1 text-center text-[inherit] font-[inherit] text-brand-shade',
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
  // Where the box is on screen: near the board's left or right edge, or under its top controls, its buttons would be
  // cut off or covered above it.
  const nearEdge = useStore((s) => {
    const n = s.nodeLookup.get(`${ui.kind === 'process' ? 'p' : 's'}:${ui.id}`);
    if (!n) return false;
    const [tx, ty, k] = s.transform;
    const centre = (n.internals.positionAbsolute.x + (n.measured.width ?? STEP_W) / 2) * k + tx;
    const top = n.internals.positionAbsolute.y * k + ty;
    return centre - 330 < 0 || centre + 330 > s.width || top < 190;
  });
  if (!selected || !b.onlyOneSelected || dragging || (b.editing && b.editing.id === ui.id)) return null;
  const isProcess = ui.kind === 'process';
  const item = isProcess ? b.board.processes.find((p) => p.id === ui.id) : b.board.steps.find((s) => s.id === ui.id);
  if (!item) return null;
  const step = isProcess ? null : (item as BoardStep);
  const open = b.panel && b.panel.ui.id === ui.id ? b.panel.panel : null;
  const toggle = (panel: Panel) => b.setPanel(open === panel ? null : { ui, panel });
  const buttons: [Panel | 'rename' | 'steps' | 'add' | 'tidy', ReactNode, string, (() => void)?][] = [];
  if (isProcess && b.map) buttons.push(['steps', <ScanSearch key="i" size={16} />, T('افتح الخطوات', 'Open the steps'), () => b.focusProcess(ui.id)]);
  if (isProcess && !b.map) buttons.push(['add', <Plus key="i" size={16} />, T('خطوة هنا', 'Step here'), () => b.addStepIn(ui.id, 'step')]);
  if (!b.map) buttons.push(['tidy', <Network key="i" size={16} />, T('رتّب', 'Tidy up'), () => { b.setPanel(null); b.tidy(isProcess ? ui.id : (item as BoardStep).processId); }]);
  buttons.push(['rename', <Pencil key="i" size={16} />, T('الاسم', 'Name'), () => { b.setPanel(null); b.setEditing(ui); }]);
  if (step?.kind !== 'note') {
    buttons.push(['note', <NotebookPen key="i" size={16} />, item.note ? T('ملاحظة •', 'Note •') : T('ملاحظة', 'Note')]);
    buttons.push(['rules', <FileText key="i" size={16} />, item.rules ? T('قواعد •', 'Rules •') : T('قواعد', 'Rules')]);
    buttons.push(['sources', <Link2 key="i" size={16} />, item.sourceIds.length ? counted(item.sourceIds.length, language, ...WORDS.sources) : T('مصدر', 'Source')]);
    if (step) buttons.push(['screens', <MonitorSmartphone key="i" size={16} />, step.screenKeys.length ? counted(step.screenKeys.length, language, ...WORDS.screens) : T('شاشة', 'Screen')]);
    buttons.push(['ticket', <Ticket key="i" size={16} />, item.tickets.length ? counted(item.tickets.length, language, ...WORDS.tickets) : T('تذكرة', 'Ticket')]);
    buttons.push(['link', <ArrowLeftRight key="i" size={16} />, T('تؤدي إلى…', 'Leads to…')]);
    if (step) buttons.push(['kind', <Shapes key="i" size={16} />, T('النوع', 'Kind')]);
    if (isProcess) buttons.push(['stage', <Flag key="i" size={16} />, T('المرحلة', 'Stage')]);
    if (isProcess) buttons.push(['status', <Scaling key="i" size={16} />, T('الحالة', 'Status')]);
  }
  buttons.push(['delete', <Trash2 key="i" size={16} />, T('حذف', 'Delete'), step ? () => b.remove(ui) : undefined]);
  const docked = b.narrow || nearEdge || isProcess;
  const bar = (
      <div dir={language === 'ar' ? 'rtl' : 'ltr'} className="relative flex flex-col items-center">
        <div role="toolbar" data-wb-toolbar aria-label={T(`أدوات «${title}»`, `Tools for “${title}”`)} className="flex max-w-[min(640px,calc(100vw_-_24px))] flex-wrap justify-center gap-0.5 rounded-xl bg-brand-shade p-1 shadow-lg">
          {buttons.map(([key, icon, label, run]) => (
            <button key={key} type="button" data-key={key} aria-expanded={run ? undefined : open === key}
              onClick={(e) => { e.stopPropagation(); if (run) run(); else toggle(key as Panel); }}
              className={`flex min-h-11 items-center gap-1.5 sm:min-h-10 whitespace-nowrap rounded-lg px-2.5 text-[13px] font-bold hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-white ${key === 'delete' ? 'text-[#F6DED8]' : 'text-brand-cream'} ${open === key ? 'bg-white/15' : ''}`}>
              <span aria-hidden="true">{icon}</span>{label}
            </button>
          ))}
        </div>
      </div>
  );
  // On a phone, for a frame, and for a box near the board's edges, the buttons sit at the top of the board, under its controls.
  if (docked) return b.dock ? createPortal(bar, b.dock) : null;
  return <NodeToolbar isVisible position={Position.Top} offset={40} className="nodrag nopan">{bar}</NodeToolbar>;
}

const panelBox = 'w-full space-y-3 rounded-2xl border border-brand-earth/20 bg-white p-4 text-start text-sm leading-6 text-brand-shade shadow-xl';
const panelMain = 'inline-flex min-h-10 items-center justify-center rounded-xl bg-brand-earth px-4 text-sm font-bold text-brand-cream disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-brand-earth';
const panelQuiet = 'inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl border border-brand-earth/25 bg-white px-4 text-sm font-bold text-brand-earth focus-visible:outline-2 focus-visible:outline-brand-earth';
const panelInput = 'nodrag nopan block w-full rounded-xl border border-brand-earth/30 bg-white px-3 py-2 text-sm text-brand-shade focus:outline-2 focus:outline-brand-earth';

function PanelBody({ ui, panel }: { ui: Ui; panel: Panel }) {
  const T = useT();
  const b = useBoard();
  const item = ui.kind === 'process' ? b.board.processes.find((p) => p.id === ui.id) : b.board.steps.find((s) => s.id === ui.id);
  if (!item) return null;
  const close = () => b.setPanel(null);
  const heading = (text: string) => <h3 className="flex items-center justify-between gap-2 text-base font-bold">{text}<button type="button" onClick={close} aria-label={T('إغلاق', 'Close')} className="grid h-10 w-10 shrink-0 place-items-center rounded-lg text-brand-earth hover:bg-brand-cream focus-visible:outline-2 focus-visible:outline-brand-earth"><X aria-hidden="true" size={18} /></button></h3>;
  return (
    <div role="dialog" aria-label={item.title} className={`${panelBox} nodrag nopan nowheel`} onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => {
      if (e.key === 'Escape') { close(); window.setTimeout(() => document.querySelector<HTMLElement>(`.react-flow__node[data-id="${ui.kind === 'process' ? 'p' : 's'}:${ui.id}"]`)?.focus({ preventScroll: true }), 0); }
      e.stopPropagation();
    }}>
      {panel === 'note' && <TextPanel ui={ui} field="note" heading={heading(T(`ملاحظة: ${item.title}`, `Note: ${item.title}`))} hint={T('ما قاله الناس، ما لاحظته، أي شيء يستحق التذكّر.', 'What people said, what you noticed, anything worth remembering.')} value={item.note} />}
      {panel === 'rules' && <TextPanel ui={ui} field="rules" heading={heading(T(`القواعد: ${item.title}`, `Rules: ${item.title}`))} hint={T('الشروط والاستثناءات: متى يحدث هذا، ومن يقرّر، وما الحدود.', 'Conditions and exceptions: when this happens, who decides, what the limits are.')} value={item.rules} />}
      {panel === 'sources' && <SourcesPanel ui={ui} heading={heading(T(`المصادر: ${item.title}`, `Sources: ${item.title}`))} />}
      {panel === 'screens' && ui.kind === 'step' && <ScreensPanel id={ui.id} heading={heading(T(`الشاشات: ${item.title}`, `Screens: ${item.title}`))} />}
      {panel === 'ticket' && <TicketPanel ui={ui} heading={heading(T(`تذكرة تطوير: ${item.title}`, `Development ticket: ${item.title}`))} />}
      {panel === 'stage' && ui.kind === 'process' && <StagePanel id={ui.id} heading={heading(T(`مرحلة «${item.title}»`, `Stage of “${item.title}”`))} />}
      {panel === 'status' && ui.kind === 'process' && <StatusPanel id={ui.id} heading={heading(T(`حالة «${item.title}»`, `Status of “${item.title}”`))} />}
      {panel === 'link' && <LinkPanel ui={ui} heading={heading(T(`«${item.title}» تؤدي إلى…`, `“${item.title}” leads to…`))} />}
      {panel === 'kind' && ui.kind === 'step' && <KindPanel id={ui.id} heading={heading(T(`نوع «${item.title}»`, `Kind of “${item.title}”`))} />}
      {panel === 'delete' && (
        <>
          {heading(T(`حذف «${item.title}»؟`, `Delete “${item.title}”?`))}
          <p>{T('تُحذف معها خطواتها وأسهمها. العمليات الأخرى والتذاكر تبقى.', 'Its steps and their arrows go with it. Other processes and tickets stay.')}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={`${panelMain} !bg-[#8E2F22] !text-white`} onClick={() => b.remove(ui)}>{T('نعم، احذف العملية', 'Yes, delete the process')}</button>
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
      const current = ui.kind === 'process' ? b.board.processes.find((p) => p.id === ui.id) : b.board.steps.find((s) => s.id === ui.id);
      const saved = await saveBoardText(b.source, ui.kind, ui.id, { [field]: text, ...(current ? { version: current.version } : {}) });
      b.apply((bd) => ui.kind === 'process'
        ? { ...bd, processes: bd.processes.map((p) => (p.id === ui.id ? { ...p, note: (saved as BoardProcess).note, rules: saved.rules, version: saved.version } : p)) }
        : { ...bd, steps: bd.steps.map((s) => (s.id === ui.id ? { ...s, note: (saved as BoardStep).note, rules: saved.rules, title: saved.title, version: saved.version } : s)) });
      b.setPanel(null); b.toast(T('حُفظت.', 'Saved.'));
    } catch (error) { b.fail(error); } finally { setBusy(false); }
  };
  return (
    <>
      {heading}
      <label className="block space-y-1"><span className="text-brand-earth">{hint}</span>
        <textarea className={`${panelInput} min-h-28`} value={text} onChange={(e) => setText(e.target.value)} autoFocus /></label>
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
      <label className="block space-y-1"><span className="font-bold">{T('ابحث في المصادر', 'Search the sources')}</span>
        <input className={panelInput} value={q} onChange={(e) => setQ(e.target.value)} /></label>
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
      <NewSource ui={ui} />
    </>
  );
}

/** A source made here, already linked to the box: its name and kind now, the rest later on the Sources tab. */
function NewSource({ ui }: { ui: Ui }) {
  const T = useT();
  const b = useBoard();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState<SourceKind>('interview');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!open) return <button type="button" className={panelQuiet} onClick={() => setOpen(true)}><Plus aria-hidden="true" size={16} />{T('مصدر جديد مربوط بهذا الصندوق', 'A new source linked to this box')}</button>;
  const create = async () => {
    if (title.trim().length < 2) { setError(T('اكتب اسم المصدر (حرفان على الأقل).', 'Write the source’s name (at least two letters).')); return; }
    setBusy(true); setError('');
    try {
      const made = await saveSource(b.source, { kind, title: title.trim(), links: [{ kind: ui.kind, id: ui.id }] });
      b.addSource(made);
      b.apply((bd) => ui.kind === 'process'
        ? { ...bd, processes: bd.processes.map((p) => (p.id === ui.id ? { ...p, sourceIds: [...p.sourceIds, made.id] } : p)) }
        : { ...bd, steps: bd.steps.map((s) => (s.id === ui.id ? { ...s, sourceIds: [...s.sourceIds, made.id] } : s)) });
      setTitle(''); setOpen(false); b.toast(T('أُضيف المصدر ورُبط.', 'Source added and linked.')); b.changed();
    } catch (e) { b.fail(e); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-2 rounded-xl border border-brand-sand p-3">
      <label className="block space-y-1"><span className="font-bold">{T('اسم المصدر', 'Source name')}</span>
        <input className={panelInput} value={title} onChange={(e) => setTitle(e.target.value)} autoFocus /></label>
      <fieldset className="flex flex-wrap gap-1"><legend className="mb-1 font-bold">{T('نوعه', 'Its kind')}</legend>
        {(['interview', 'person', 'report', 'competitor'] as const).map((k) => (
          <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}
            className="min-h-10 rounded-full border border-brand-sand px-3 font-bold text-brand-earth aria-pressed:border-brand-copper aria-pressed:bg-brand-sand/50">{T(...kindWords[k])}</button>
        ))}
      </fieldset>
      {error && <p role="alert" className="font-bold text-[#8E2F22]">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={panelMain} disabled={busy} onClick={() => void create()}>{T('إضافة وربط', 'Add and link')}</button>
        <button type="button" className={panelQuiet} onClick={() => setOpen(false)}>{T('إلغاء', 'Cancel')}</button>
      </div>
    </div>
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
      <label className="block space-y-1"><span className="font-bold">{T('ابحث عن شاشة', 'Search for a screen')}</span>
        <input className={panelInput} value={q} onChange={(e) => setQ(e.target.value)} /></label>
      {b.screens === null ? <p>{T('جارٍ التحميل…', 'Loading…')}</p> : (
        <ul className="max-h-56 space-y-0.5 overflow-auto">
          {list.map((s) => (
            <li key={s.key}>
              <label className="flex min-h-10 cursor-pointer items-center gap-2 rounded-lg px-2 hover:bg-brand-cream">
                <input type="checkbox" className="h-4 w-4 accent-[#6B4226]" checked={step.screenKeys.includes(s.key)} disabled={busy === s.key} onChange={(e) => void toggle(s.key, e.target.checked)} />
                <span className="flex-1">{screenLabel(s, language)}</span>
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
      b.toast(T(`فُتحت التذكرة #${formatNumber(t.number, language)}.`, `Ticket #${t.number} opened.`)); b.changed();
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
      <label className="block space-y-1"><span className="font-bold">{T('ما المشكلة أو المطلوب؟ سطر واحد يكفي.', 'What is the problem or the need? One line is enough.')}</span>
      <input className={panelInput} value={title} onChange={(e) => setTitle(e.target.value)} autoFocus
        onKeyDown={(e) => { if (e.key === 'Enter') void create(); }} /></label>
      <label className="block space-y-1"><span className="font-bold">{T('تفاصيل (اختياري)', 'Details (optional)')}</span>
        <textarea className={`${panelInput} min-h-16`} value={detail} onChange={(e) => setDetail(e.target.value)} /></label>
      {error && <p role="alert" className="font-bold text-[#8E2F22]">{error}</p>}
      <button type="button" className={panelMain} disabled={busy} onClick={() => void create()}>{T('افتح التذكرة', 'Open the ticket')}</button>
    </>
  );
}

function StatusPanel({ id, heading }: { id: string; heading: ReactNode }) {
  const T = useT();
  const b = useBoard();
  useEffect(() => { b.needSources(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const p = b.board.processes.find((x) => x.id === id)!;
  const [status, setStatus] = useState<ProcessStatus | 'unrated'>(p.status ?? 'unrated');
  const [confirmed, setConfirmed] = useState(p.confirmed);
  const [who, setWho] = useState(p.confirmedNote);
  // Who confirmed it: a person or interview source (those linked here first), or a note.
  const people = (b.sources ?? []).filter((s) => s.kind === 'person' || s.kind === 'interview')
    .sort((x, y) => Number(p.sourceIds.includes(y.id)) - Number(p.sourceIds.includes(x.id)));
  // Starts on who confirmed it before, else on a person or interview already linked to the process.
  const [by, setBy] = useState<string>(p.confirmedSource ?? '');
  useEffect(() => { if (!by && people.length && p.sourceIds.some((sid) => people.some((x) => x.id === sid))) setBy(people[0]!.id); }, [people.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const saved = await saveProcess(b.source, { id, status: status === 'unrated' ? null : status, confirmed,
        ...(confirmed ? { confirmedSource: by || null, confirmedNote: who } : {}) });
      b.apply((bd) => ({ ...bd, processes: bd.processes.map((x) => (x.id === id ? { ...x, status: saved.status, confirmed: saved.confirmed, confirmedNote: saved.confirmedNote, confirmedSource: saved.confirmedSource, version: saved.version } : x)) }));
      b.setPanel(null); b.toast(T('حُفظت الحالة.', 'Status saved.')); b.changed();
    } catch (error) { b.fail(error); } finally { setBusy(false); }
  };
  return (
    <>
      {heading}
      <fieldset className="space-y-1">
        <legend className="mb-1 font-bold">{T('الحالة', 'Status')}</legend>
        {(['unrated', 'not_usable', 'works', 'proven'] as const).map((value) => (
          <label key={value} className="flex min-h-10 cursor-pointer items-center gap-2 rounded-lg px-2 hover:bg-brand-cream">
            <input type="radio" name={`status-${id}`} className="accent-[#6B4226]" checked={status === value} onChange={() => setStatus(value)} />{T(...statusWords[value])}
          </label>
        ))}
      </fieldset>
      <label className="flex min-h-10 items-center gap-2 font-bold"><input type="checkbox" className="h-4 w-4 accent-[#6B4226]" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />{T('أكّده مشغّل حقيقي', 'Confirmed by a real operator')}</label>
      {confirmed && (
        <>
          <fieldset className="space-y-1">
            <legend className="mb-1 font-bold">{T('من أكّده؟', 'Who confirmed it?')}</legend>
            {people.slice(0, 8).map((x) => (
              <label key={x.id} className="flex min-h-10 cursor-pointer items-center gap-2 rounded-lg px-2 hover:bg-brand-cream">
                <input type="radio" name={`by-${id}`} className="accent-[#6B4226]" checked={by === x.id} onChange={() => setBy(x.id)} /><span className="flex-1">{x.title}</span><small className="text-brand-earth">{T(...kindWords[x.kind])}</small>
              </label>
            ))}
            <label className="flex min-h-10 cursor-pointer items-center gap-2 rounded-lg px-2 hover:bg-brand-cream">
              <input type="radio" name={`by-${id}`} className="accent-[#6B4226]" checked={by === ''} onChange={() => setBy('')} />{T('غير ذلك: أكتب من أكّده', 'Someone else: I write who')}
            </label>
          </fieldset>
          <label className="block space-y-1"><span className="font-bold">{by ? T('ملاحظة (اختياري)', 'Note (optional)') : T('من أكّده وكيف', 'Who confirmed it, and how')}</span>
            <input className={panelInput} value={who} onChange={(e) => setWho(e.target.value)} /></label>
        </>
      )}
      <button type="button" className={panelMain} disabled={busy} onClick={() => void save()}>{T('حفظ', 'Save')}</button>
    </>
  );
}

/** Which step of the method the work on a process has reached; separate from how usable it is (its status). */
function StagePanel({ id, heading }: { id: string; heading: ReactNode }) {
  const T = useT();
  const b = useBoard();
  const p = b.board.processes.find((x) => x.id === id)!;
  const [busy, setBusy] = useState(false);
  const set = async (stage: ProcessStage) => {
    setBusy(true);
    try {
      const saved = await setProcessStage(b.source, id, stage, p.version);
      b.apply((bd) => ({ ...bd, processes: bd.processes.map((x) => (x.id === id ? { ...x, stage: saved.stage, stageAt: saved.stageAt, version: saved.version } : x)) }));
      b.setPanel(null); b.changed();
      requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-wb-toolbar] [data-key="stage"]')?.focus({ preventScroll: true }));
    } catch (error) { b.fail(error); } finally { setBusy(false); }
  };
  return (
    <>
      {heading}
      <p className="text-brand-earth">{T('أين وصل العمل على هذه العملية. الحالة (تعمل، مُثبتة…) شيء آخر: تقول مدى صلاحيتها في وصل.', 'Where the work on this process has got to. The status (Works, Proven…) is separate: it says how well Wassel runs it.')}</p>
      <ol className="space-y-1">
        {PROCESS_STAGES.map((stage, i) => (
          <li key={stage}>
            <button type="button" aria-pressed={p.stage === stage} disabled={busy} onClick={() => void set(stage)}
              className="flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-start font-bold text-brand-shade hover:bg-brand-cream aria-pressed:bg-brand-sand/60 sm:min-h-10 focus-visible:outline-2 focus-visible:outline-brand-earth">
              <span className="grid h-6 w-6 place-items-center rounded-full border border-brand-earth/40 text-xs">{i + 1}</span>{T(...stageWords[stage])}
            </button>
          </li>
        ))}
      </ol>
      {p.stage === 'ready' && p.status !== 'works' && p.status !== 'proven' && (
        <p role="note" className="rounded-lg bg-[#F6DED8] px-3 py-2 text-[#8E2F22]">{T('«جاهزة» عادةً يعني أن الحالة «تعمل» أو «مُثبتة»، وحالة هذه العملية ليست كذلك بعد.', '“Ready” usually means the status is Works or Proven; this process is not there yet.')}</p>
      )}
    </>
  );
}

/** Arrows out of a box, to any box of the same kind in the workspace: tick to draw one, untick to remove it. */
function LinkPanel({ ui, heading }: { ui: Ui; heading: ReactNode }) {
  const T = useT();
  const b = useBoard();
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const words = q.trim().toLowerCase();
  const titleOf = (pid: string) => b.board.processes.find((p) => p.id === pid)?.title ?? '';
  const options = ui.kind === 'process'
    ? b.board.processes.filter((p) => p.id !== ui.id).map((p) => ({ id: p.id, title: p.title, group: '' }))
    : b.board.steps.filter((s) => s.id !== ui.id && s.kind !== 'note').map((s) => ({ id: s.id, title: s.title, group: titleOf(s.processId) }));
  const list = options.filter((o) => !words || `${o.title} ${o.group}`.toLowerCase().includes(words)).slice(0, 80);
  const arrows = ui.kind === 'process' ? b.board.links : b.board.edges;
  const toggle = async (to: string, on: boolean) => {
    setBusy(to);
    try {
      if (on) {
        const saved = await (ui.kind === 'process' ? saveBoardLink : saveBoardEdge)(b.source, { from: ui.id, to });
        b.apply((bd) => ui.kind === 'process' ? { ...bd, links: [...bd.links, saved] } : { ...bd, edges: [...bd.edges, saved] });
      } else {
        const a = arrows.find((x) => x.from === ui.id && x.to === to);
        if (a) b.removeArrow(ui.kind === 'process' ? 'link' : 'edge', a.id);
      }
    } catch (error) { b.fail(error); } finally { setBusy(null); }
  };
  return (
    <>
      {heading}
      <p className="text-brand-earth">{ui.kind === 'process' ? T('اختر العمليات التي تقود إليها. يمكن أن تقود إلى أكثر من عملية.', 'Choose the processes it leads to. It can lead to more than one.') : T('اختر الخطوات التي تليها، في هذه العملية أو غيرها.', 'Choose the steps that follow it, in this process or another.')}</p>
      <label className="block space-y-1"><span className="font-bold">{T('ابحث', 'Search')}</span>
        <input className={panelInput} value={q} onChange={(e) => setQ(e.target.value)} autoFocus /></label>
      <ul className="max-h-64 space-y-0.5 overflow-auto">
        {list.map((o) => (
          <li key={o.id}>
            <label className="flex min-h-10 cursor-pointer items-center gap-2 rounded-lg px-2 hover:bg-brand-cream">
              <input type="checkbox" className="h-4 w-4 accent-[#6B4226]" disabled={busy === o.id} checked={arrows.some((x) => x.from === ui.id && x.to === o.id)} onChange={(e) => void toggle(o.id, e.target.checked)} />
              <span className="flex-1">{o.title}</span>{o.group && <small className="text-brand-earth">{o.group}</small>}
            </label>
          </li>
        ))}
        {list.length === 0 && <li className="px-2 text-brand-earth">{T('لا شيء بهذا الاسم.', 'Nothing by that name.')}</li>}
      </ul>
    </>
  );
}

/** A step's kind: step, decision, start/end or note, kept with everything on it. */
function KindPanel({ id, heading }: { id: string; heading: ReactNode }) {
  const T = useT();
  const b = useBoard();
  const s = b.board.steps.find((x) => x.id === id)!;
  const kinds: [BoxKind, string, string][] = [['step', 'خطوة', 'Step'], ['decide', 'قرار (سؤال تتفرّع منه الأسهم)', 'Decision (a question its arrows answer)'], ['start', 'بداية أو نهاية', 'Start or end'], ['note', 'ملاحظة', 'Note']];
  const set = async (kind: BoxKind) => {
    try {
      const saved = await saveBoardText(b.source, 'step', id, { boxKind: kind, version: s.version });
      b.apply((bd) => ({ ...bd, steps: bd.steps.map((x) => (x.id === id ? { ...x, kind: saved.kind, version: saved.version } : x)) }));
      b.setPanel(null);
    } catch (error) { b.fail(error); }
  };
  return (
    <>
      {heading}
      <div className="space-y-1">
        {kinds.map(([kind, ar, en]) => (
          <button key={kind} type="button" aria-pressed={s.kind === kind} onClick={() => void set(kind)}
            className="flex min-h-10 w-full items-center rounded-lg px-3 text-start font-bold text-brand-shade hover:bg-brand-cream aria-pressed:bg-brand-sand/50">{T(ar, en)}</button>
        ))}
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Arrows: a word on the arrow, dashed or not; clicking one shows its buttons.

function ArrowEdge({ id, source, target, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, markerEnd, data, selected }: EdgeProps) {
  const T = useT();
  const { language } = useHqText();
  const b = useBoard();
  const [path, lx, ly] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition });
  const d = data as { kind: 'edge' | 'link' | 'derived'; arrowId?: string; label: string; dashed: boolean; cross: boolean; fromName: string; toName: string };
  // On the process map an arrow's word shows only while you point at it, so words don't cover process names.
  const hover = b.hoverArrow === id;
  const zoom = useStore((st) => st.transform[2]);
  const inv = b.map ? 1 / Math.max(zoom, 0.05) : 1;
  const [word, setWord] = useState(d.label);
  useEffect(() => setWord(d.label), [d.label]);
  const color = hover ? '#6B4226' : selected ? '#B8734F' : d.cross || d.kind !== 'edge' ? '#B8734F' : '#8A7A6C';
  const save = (values: { label?: string; dashed?: boolean }) => {
    if (!d.arrowId) return;
    const arrow = (d.kind === 'edge' ? b.board.edges : b.board.links).find((a) => a.id === d.arrowId);
    if (!arrow) return;
    (d.kind === 'edge' ? saveBoardEdge : saveBoardLink)(b.source, { from: arrow.from, to: arrow.to, ...values }).then((saved) => {
      b.apply((bd) => d.kind === 'edge' ? { ...bd, edges: bd.edges.map((e) => (e.id === arrow.id ? { ...saved } : e)) } : { ...bd, links: bd.links.map((l) => (l.id === arrow.id ? { ...saved } : l)) });
    }, b.fail);
  };
  const drop = () => { if (d.arrowId && d.kind !== 'derived') b.removeArrow(d.kind, d.arrowId); };
  // The other way round: the reversed arrow is saved and shown first, then the old one goes. If the other way already
  // has an arrow, only the old one goes, so that arrow keeps its own word and line.
  const reverse = () => {
    if (!d.arrowId || d.kind === 'derived') return;
    const kind = d.kind;
    const list: { id: string; from: string; to: string; label?: string | null; dashed?: boolean }[] = kind === 'edge' ? b.board.edges : b.board.links;
    const arrow = list.find((a) => a.id === d.arrowId);
    if (!arrow) return;
    if (list.some((a) => a.from === arrow.to && a.to === arrow.from)) { b.removeArrow(kind, arrow.id); return; }
    const without = (id: string) => (bd: DevBoard) => (kind === 'edge' ? { ...bd, edges: bd.edges.filter((e) => e.id !== id) } : { ...bd, links: bd.links.filter((l) => l.id !== id) });
    (kind === 'edge' ? saveBoardEdge : saveBoardLink)(b.source, { from: arrow.to, to: arrow.from, label: arrow.label ?? '', dashed: Boolean(arrow.dashed) })
      .then((saved) => {
        b.closeArrow();
        b.apply((bd) => (kind === 'edge' ? { ...bd, edges: [...bd.edges, saved] } : { ...bd, links: [...bd.links, saved] }));
        return (kind === 'edge' ? deleteEdge(b.source, arrow.id) : deleteBoardLink(b.source, arrow.id)).then(() => b.apply(without(arrow.id)));
      })
      .catch(b.fail);
  };
  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} interactionWidth={0}
        style={{ stroke: color, strokeWidth: (hover ? 3.4 : selected ? 2.6 : d.kind === 'edge' && !d.cross ? 1.6 : 2) * inv, strokeDasharray: d.dashed ? `${6 * inv} ${5 * inv}` : undefined }} />
      <path d={path} fill="none" stroke="transparent" strokeWidth={18 * inv} className="react-flow__edge-interaction">
        <title>{T(`من «${d.fromName}» إلى «${d.toName}»${d.label ? ` (${d.label})` : ''}. ${b.map ? 'انقر للذهاب إلى الطرف الآخر.' : 'انقر لخيارات السهم، أو للانتقال إلى طرفه البعيد إن كان خارج الشاشة.'}`, `From “${d.fromName}” to “${d.toName}”${d.label ? ` (${d.label})` : ''}. ${b.map ? 'Click to go to the other end.' : 'Click for the arrow’s options, or to go to its far end when that is off the screen.'}`)}</title>
      </path>
      <EdgeLabelRenderer>
        {d.label && (!b.map || hover || selected) && (
          <span className={`nodrag nopan ${b.map ? 'pointer-events-none' : 'pointer-events-auto'} absolute rounded-lg border border-brand-sand bg-brand-cream px-2 font-bold text-brand-earth`}
            style={{ transform: `translate(-50%, -50%) translate(${lx}px, ${ly}px)`, fontSize: 12 * inv }}>{d.label}</span>
        )}
        {selected && d.kind !== 'derived' && (
          <div role="dialog" aria-label={T('السهم', 'The arrow')} dir={language === 'ar' ? 'rtl' : 'ltr'} className="nodrag nopan pointer-events-auto absolute z-30 w-[min(300px,80vw)] space-y-2 rounded-2xl border border-brand-earth/20 bg-white p-3 text-sm shadow-xl"
            style={{ transform: `translate(-50%, 18px) translate(${lx}px, ${ly}px) scale(${1 / Math.max(zoom, 0.01)})`, transformOrigin: 'top center' }}
            onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
            <p className="flex items-center justify-between gap-2 font-bold">{T('كلمة على السهم', 'A word on the arrow')}
              <button type="button" onClick={() => b.closeArrow()} aria-label={T('إغلاق', 'Close')} className="grid h-10 w-10 place-items-center rounded-lg text-brand-earth hover:bg-brand-cream"><X aria-hidden="true" size={18} /></button></p>
            <div className="flex flex-wrap gap-1">
              {[T('نعم', 'Yes'), T('لا', 'No'), T('وافق', 'Approved'), T('رفض', 'Refused'), T('طارئ', 'Urgent')].map((w) => (
                <button key={w} type="button" onClick={() => save({ label: w })} className="min-h-10 rounded-full border border-brand-sand px-3 font-bold text-brand-earth hover:bg-brand-cream">{w}</button>
              ))}
            </div>
            <label className="block space-y-1"><span className="font-bold">{T('أو اكتب كلمة', 'Or type a word')}</span>
            <input className={panelInput} value={word} onChange={(e) => setWord(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') save({ label: word.trim() }); }} onBlur={() => { if (word.trim() !== d.label) save({ label: word.trim() }); }} /></label>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={panelQuiet} onClick={() => b.goTo(source)}>{T(`اذهب إلى «${d.fromName}»`, `Go to “${d.fromName}”`)}</button>
              <button type="button" className={panelQuiet} onClick={() => b.goTo(target)}>{T(`اذهب إلى «${d.toName}»`, `Go to “${d.toName}”`)}</button>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={panelQuiet} onClick={() => save({ dashed: !d.dashed })}>{d.dashed ? T('خط متصل', 'Solid line') : T('خط متقطع', 'Dashed line')}</button>
              <button type="button" className={panelQuiet} onClick={reverse}><ArrowLeftRight aria-hidden="true" size={16} />{T('اعكس الاتجاه', 'Reverse it')}</button>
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
.react-flow__nodes:has(.react-flow__node-step:hover) .react-flow__node-step:not(:hover) .wb-plus { opacity: 0 !important; pointer-events: none; }
.react-flow__node-step:hover { z-index: 999 !important; }
.react-flow__node.selected .wb-plus, .wb-plus:hover, .wb-plus:focus-visible { opacity: 1; }
.wb-plus:hover { background: #B8734F; }
/* A box's note, shown beside it at screen size while the mouse is on the box; never blocks the pointer. */
.wb-note-pop { width: 260px; padding: 10px 12px; border-radius: 10px; border: 1px solid #B8734F; background: #F8F5E9; color: #302820;
  font-size: 13.5px; line-height: 1.6; text-align: start; white-space: pre-wrap; overflow-wrap: anywhere; pointer-events: none;
  box-shadow: 0 6px 18px rgba(48,40,32,.18); animation: wb-note-in .12s ease-out; }
@keyframes wb-note-in { from { opacity: 0; } to { opacity: 1; } }
.wb-note-text { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 12; overflow: hidden; }
.wb-anchor.react-flow__handle { opacity: 0; pointer-events: none; width: 1px; height: 1px; min-width: 0; min-height: 0; border: 0; }
.react-flow__node-process .wb-plus.react-flow__handle { width: calc(22px * var(--inv, 1)); height: calc(22px * var(--inv, 1)); }
/* On the map a process's "+" sits right against its card and takes clicks only while the card is pointed at or chosen,
   so an invisible "+" never catches a click meant for an arrow passing by. */
.react-flow__node-process .wb-plus.react-flow__handle-top { top: calc(-11px * var(--inv, 1)); } .react-flow__node-process .wb-plus.react-flow__handle-bottom { bottom: calc(-11px * var(--inv, 1)); }
.react-flow__node-process .wb-plus.react-flow__handle-left { left: calc(-11px * var(--inv, 1)); } .react-flow__node-process .wb-plus.react-flow__handle-right { right: calc(-11px * var(--inv, 1)); }
.react-flow__node-process:not(:hover):not(.selected) .wb-plus:not(:focus-visible) { pointer-events: none; }
.react-flow__edgelabel-renderer { z-index: 1000; }
.react-flow__node.selectable:focus-visible, .react-flow__node:focus-visible { outline: 3px solid #B8734F !important; outline-offset: 4px; border-radius: 12px; }
.wb-plus:focus-visible { opacity: 1 !important; outline: 3px solid #B8734F; outline-offset: 2px; }
@keyframes wb-undo { from { width: 100%; } to { width: 0%; } }
.wb-undo-line { animation: wb-undo 5s linear forwards; }
.react-flow__connection-path { stroke: #B8734F; stroke-width: 2; stroke-dasharray: 5 4; }
.react-flow__node.selected { box-shadow: none; }
.react-flow__nodesselection-rect, .react-flow__selection { background: rgba(184,115,79,.08); border: 1px dashed #B8734F; }
@media (prefers-reduced-motion: reduce) { .react-flow__viewport { transition: none !important; } }
`;

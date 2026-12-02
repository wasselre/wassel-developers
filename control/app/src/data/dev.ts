// The development space's data calls. Every read and write is one operation of public.hq_dev, which checks the
// operator, hq.dev.use and the second factor; the app only hides what it would refuse.
import { call, HqRefusal, type HqSource } from './hq';

export const DEV_KEY = 'hq.dev.use';
export const DEV_BUCKET = 'hq-dev';

export type ProcessStatus = 'not_usable' | 'works' | 'proven';
export type SourceKind = 'competitor' | 'person' | 'interview' | 'report' | 'file' | 'link';
export type TicketStatus = 'open' | 'building' | 'checking' | 'done' | 'dropped';
export type TargetKind = 'process' | 'step';
export type FileRole = 'attachment' | 'screenshot' | 'recording' | 'mockup' | 'video' | 'voice' | 'picture';

export const SOURCE_KINDS: SourceKind[] = ['competitor', 'person', 'interview', 'report', 'file', 'link'];
export const PROCESS_STATUSES: ProcessStatus[] = ['not_usable', 'works', 'proven'];
export const TICKET_STATUSES: TicketStatus[] = ['open', 'building', 'checking', 'done', 'dropped'];

export type DevWorkspace = {
  key: string; nameEn: string; nameAr: string; processes: number; confirmed: number;
  status: { unrated: number; not_usable: number; works: number; proven: number };
  sources: number; screens: number; unlinkedScreens: number; openTickets: number;
};

export type DevFile = {
  id: string; ownerKind: 'source' | 'ticket' | 'screen' | 'station'; ownerId: string; role: FileRole; path: string; name: string;
  mime: string; size: number; createdAt: string; createdBy: string; createdByEmail: string | null;
};

export type DevScreen = {
  key: string; pageKey: string; kind: 'page' | 'tab' | 'view'; workspace: string; route: string | null;
  labelEn: string; labelAr: string; viewKind: 'popup' | 'drawer' | 'dialog' | 'other' | null; fromCatalogue: boolean;
  retired: boolean; pictureAt: string | null; pictureOrigin: 'capture' | 'upload' | null; pictureRelease: string | null;
  picture: DevFile | null; steps: number; decision: 'keep' | 'remove' | null; decisionNote: string; openTickets: number;
  stepList?: { id: string; title: string; processId: string; processTitle: string }[];
};

export type DevProcess = {
  id: string; workspace: string; parentId: string | null; title: string; description: string; status: ProcessStatus | null;
  statusNote: string; confirmed: boolean; confirmedNote: string; confirmedSource: string | null; confirmedSourceTitle: string | null;
  confirmedBy: string | null; confirmedAt: string | null; sort: number; x: number | null; y: number | null; updatedAt: string;
  version: number; steps: number; sources: number; openTickets: number; screens: number;
};

export type DevStep = {
  id: string; title: string; description: string; roles: string[]; rules: string; exceptions: string[]; sort: number;
  x: number | null; y: number | null; version: number; screens: DevScreen[]; sources: number; openTickets: number;
};

export type DevEdge = { id: string; from: string; to: string; label: string };

export type DevLink = { kind: 'workspace' | 'process' | 'step'; id: string; note: string; label: string | null; labelAr: string | null; processId: string | null; workspace: string | null };

export type DevConsent = { status: 'given' | 'refused' | 'not_asked' | null; how: 'verbal' | 'written' | 'recorded' | null; on: string | null; note: string };

export type DevSourceRow = {
  id: string; kind: SourceKind; title: string; url: string | null; details: Record<string, unknown>; consent: DevConsent | null;
  transcriptStatus: 'none' | 'pending' | 'done' | 'failed'; transcriptAt: string | null; transcriptError: string | null;
  createdBy: string; createdByEmail: string | null; createdAt: string; updatedAt: string; version: number; links: DevLink[];
  summaryStart?: string; files: number | DevFile[];
};

export type DevSource = DevSourceRow & { summary: string; transcript: string; transcriptFile: string | null; files: DevFile[] };

export type DevTicketTarget = { kind: TargetKind | 'screen'; id: string; title: string | null; processId: string | null; processTitle?: string | null };
export type DevTicketScreen = { key: string; labelEn: string; labelAr: string; workspace: string };
export type DevStepDetail = { id: string; title: string; processId: string; processTitle: string; description: string; roles: string[]; rules: string; exceptions: string[]; screens: DevScreen[] };

export type DevTicketRow = {
  id: string; number: number; workspace: string; title: string; status: TicketStatus; assignee: string | null;
  assigneeEmail: string | null; rank: number; createdBy: string; createdByEmail: string | null; createdAt: string;
  updatedAt: string; closedAt: string | null; version: number; hasMockup: boolean; comments: number;
  targets: DevTicketTarget[]; screens: DevTicketScreen[]; problemStart?: string;
  /** Stations of the Wassel map it was opened from or linked to. */
  stations?: { id: string; number: number; title: string; flowId: string; flowTitle: string }[];
};

export type DevTicket = DevTicketRow & {
  problem: string; checkText: string; mockup: DevFile | null; files: DevFile[]; stepDetails: DevStepDetail[]; screenDetails: DevScreen[];
  commentList: { id: number; at: string; author: string; via: 'app' | 'connector'; authorEmail: string | null; body: string }[];
};

export type DevProcessDetail = DevProcess & {
  children: DevProcess[]; parentTitle: string | null; stepList: DevStep[]; edges: DevEdge[];
  sourceList: DevSourceRow[]; ticketList: DevTicketRow[];
};

export type DevToken = { id: string; label: string; hint: string; createdAt: string; expiresAt: string; lastUsedAt: string | null; revokedAt: string | null };

/** One development-space operation. */
export const dev = <T>(source: HqSource, op: string, args: Record<string, unknown> = {}) =>
  call<T>(source, 'hq_dev', { p_op: op, p_args: args });

export const loadWorkspaces = (s: HqSource) => dev<DevWorkspace[]>(s, 'workspaces.list');
export const loadOperators = (s: HqSource) => dev<{ id: string; email: string }[]>(s, 'operators.list');
export const loadProcesses = (s: HqSource, workspace: string) => dev<DevProcess[]>(s, 'processes.list', { workspace });
export const loadProcess = (s: HqSource, id: string) => dev<DevProcessDetail>(s, 'process.get', { id });
export const saveProcess = (s: HqSource, values: Record<string, unknown>) => dev<DevProcess>(s, 'process.save', values);
export const deleteProcess = (s: HqSource, id: string) => dev<unknown>(s, 'process.delete', { id });
export const saveStep = (s: HqSource, values: Record<string, unknown>) => dev<DevStep>(s, 'step.save', values);
export const deleteStep = (s: HqSource, id: string) => dev<unknown>(s, 'step.delete', { id });
export const placeItems = (s: HqSource, items: { kind: 'step' | 'process'; id: string; x: number; y: number }[]) => dev<unknown>(s, 'steps.place', { items });
export const saveEdge = (s: HqSource, from: string, to: string, label = '') => dev<DevEdge>(s, 'edge.save', { from, to, label });
export const deleteEdge = (s: HqSource, id: string) => dev<unknown>(s, 'edge.delete', { id });
// The workspace whiteboard: processes are frames (board coordinates), steps sit inside their frame (x, y from its corner).
export type BoxKind = 'step' | 'decide' | 'start' | 'note';
export type BoardTicket = { id: string; number: number; title: string; status: TicketStatus };
export type BoardProcess = {
  id: string; title: string; note: string; rules: string; status: ProcessStatus | null; confirmed: boolean; confirmedNote: string; confirmedSource: string | null;
  x: number | null; y: number | null; w: number | null; h: number | null; version: number; sourceIds: string[]; tickets: BoardTicket[];
  stage: ProcessStage; stageAt: string | null;
};
export type BoardStep = {
  id: string; processId: string; kind: BoxKind; title: string; note: string; rules: string; x: number | null; y: number | null;
  version: number; sourceIds: string[]; screenKeys: string[]; tickets: BoardTicket[];
};
export type BoardArrow = { id: string; from: string; to: string; label: string; dashed: boolean };
/** Where a process's business map stands (owner decision 2026-12-02); the work after the map is its flows' stage. */
export type ProcessStage = 'mapping' | 'mapped';
export const PROCESS_STAGES: ProcessStage[] = ['mapping', 'mapped'];
export type FlowStageName = 'drafting' | 'comparing' | 'refining' | 'building' | 'testing' | 'ready';
export type BoardListRow = {
  id: string; title: string; stage: ProcessStage; stageAt: string | null; status: ProcessStatus | null; confirmed: boolean; updatedAt: string; version: number;
  steps: number; stepsWithScreens: number; sources: number; openTickets: number;
  /** The flows of the Wassel map that cover it. */
  flows: { id: string; title: string; stage: FlowStageName }[];
};
export type WorkspaceProgress = {
  key: string; nameEn: string; nameAr: string; processes: number; confirmed: number;
  stages: Record<ProcessStage, number>; status: { unrated: number; not_usable: number; works: number; proven: number };
  flows: number; flowStages: Record<FlowStageName, number>; uncovered: number;
};
export const setProcessStage = (s: HqSource, id: string, stage: ProcessStage, version?: number) => dev<BoardProcess>(s, 'board.stage', { id, stage, ...(version !== undefined ? { version } : {}) });
export const loadBoardList = (s: HqSource, workspace: string) => dev<BoardListRow[]>(s, 'board.list', { workspace });
export const loadOverview = (s: HqSource) => dev<WorkspaceProgress[]>(s, 'board.overview', {});
export type DevBoard = { workspace: string; processes: BoardProcess[]; steps: BoardStep[]; edges: BoardArrow[]; links: BoardArrow[] };
export type BoardPlace = { kind: 'process'; id: string; x: number; y: number; w?: number; h?: number } | { kind: 'step'; id: string; x: number; y: number; processId?: string };
export const loadBoard = (s: HqSource, workspace: string) => dev<DevBoard>(s, 'board.get', { workspace });
export const placeOnBoard = (s: HqSource, items: BoardPlace[]) => dev<{ placed: number }>(s, 'board.place', { items });
export const addBoardProcess = (s: HqSource, values: { workspace: string; title: string; x: number; y: number; w?: number; h?: number; after?: string }) => dev<BoardProcess>(s, 'board.process_add', values);
export const addBoardStep = (s: HqSource, values: { processId: string; kind: BoxKind; title: string; x: number; y: number; after?: string; note?: string }) => dev<BoardStep>(s, 'board.step_add', values);
export const saveBoardText = <T extends 'process' | 'step'>(s: HqSource, kind: T, id: string, values: { title?: string; note?: string; rules?: string; boxKind?: BoxKind; version?: number }) =>
  dev<T extends 'process' ? BoardProcess : BoardStep>(s, 'board.text', { kind, id, ...values });
export const saveBoardEdge = (s: HqSource, values: { from: string; to: string; label?: string; dashed?: boolean }) => dev<BoardArrow>(s, 'board.edge_save', values);
export const saveBoardLink = (s: HqSource, values: { from: string; to: string; label?: string; dashed?: boolean }) => dev<BoardArrow>(s, 'board.link_save', values);
export const deleteBoardLink = (s: HqSource, id: string) => dev<unknown>(s, 'board.link_delete', { id });
export const linkStepScreens = (s: HqSource, stepId: string, add: string[], remove: string[]) => dev<DevScreen[]>(s, 'step.screens', { stepId, add, remove });

export const loadSources = (s: HqSource, filter: { kind?: SourceKind; workspace?: string; search?: string }) => dev<DevSourceRow[]>(s, 'sources.list', filter);
export const loadSource = (s: HqSource, id: string) => dev<DevSource>(s, 'source.get', { id });
export const saveSource = (s: HqSource, values: Record<string, unknown>) => dev<DevSource>(s, 'source.save', values);
export const linkSource = (s: HqSource, sourceId: string, kind: DevLink['kind'], id: string) => dev<unknown>(s, 'source.link', { sourceId, kind, id });
export const unlinkSource = (s: HqSource, sourceId: string, kind: DevLink['kind'], id: string) => dev<unknown>(s, 'source.unlink', { sourceId, kind, id });
export const saveTranscript = (s: HqSource, sourceId: string, text: string) => dev<DevSource>(s, 'transcript.save', { sourceId, text });

export const loadScreens = (s: HqSource, filter: { workspace?: string; unlinkedOnly?: boolean; includeRetired?: boolean }) => dev<DevScreen[]>(s, 'screens.list', filter);
export const saveView = (s: HqSource, values: { pageKey: string; name: string; labelEn: string; labelAr: string; viewKind: string }) => dev<DevScreen>(s, 'screen.view_save', values);
export const setScreenRoute = (s: HqSource, key: string, route: string) => dev<DevScreen>(s, 'screen.route', { key, route });

export const loadTickets = (s: HqSource, filter: { workspace?: string; status?: string; assignee?: string; whose?: 'to_check' }) => dev<DevTicketRow[]>(s, 'tickets.list', filter);
export const decideScreen = (s: HqSource, key: string, decision: 'keep' | 'remove' | null, note: string) => dev<DevScreen>(s, 'screen.decide', { key, decision, note });
export type DevWeek = {
  since: string;
  ticketsDone: { id: string; number: number; title: string; closedAt: string; checkText: string }[];
  ticketCounts: { open: number; building: number; checking: number };
  processChanges: { id: string; at: string; title: string; status: ProcessStatus | null; confirmed: boolean; new: boolean }[];
  newSources: { id: string; title: string; kind: SourceKind; createdAt: string }[];
  /** Flows of the Wassel map started or moved to another stage in the week. */
  flowChanges?: { id: string; title: string; stage: FlowStageName; new: boolean; at: string }[];
};
export const loadWeek = (s: HqSource, workspace: string) => dev<DevWeek>(s, 'workspace.week', { workspace });
export const loadTicket = (s: HqSource, id: string) => dev<DevTicket>(s, 'ticket.get', { id });
export const saveTicket = (s: HqSource, values: Record<string, unknown>) => dev<DevTicket>(s, 'ticket.save', values);
export const commentTicket = (s: HqSource, ticketId: string, body: string) => dev<DevTicket>(s, 'ticket.comment', { ticketId, body });
export const reorderTickets = (s: HqSource, workspace: string, ids: string[]) => dev<DevTicketRow[]>(s, 'tickets.reorder', { workspace, ids });

export const loadTokens = (s: HqSource) => call<DevToken[]>(s, 'hq_dev_tokens_list');
export const createToken = (s: HqSource, label: string, days: number) => call<{ id: string; label: string; token: string; expiresAt: string }>(s, 'hq_dev_token_create', { p_label: label, p_days: days });
export const revokeToken = (s: HqSource, id: string) => call<void>(s, 'hq_dev_token_revoke', { p_id: id });

/** A stored file name: the same rule as the hq-dev function (letters, digits, dot, dash, underscore). */
export function storedName(name: string): string {
  const raw = name.normalize('NFKD');
  const dot = raw.lastIndexOf('.');
  const ext = dot > 0 ? raw.slice(dot + 1).replace(/[^A-Za-z0-9]+/g, '').slice(0, 10).toLowerCase() : '';
  const base = (dot > 0 ? raw.slice(0, dot) : raw).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 100) || 'file';
  return ext ? `${base}.${ext}` : base;
}

export const MAX_FILE_BYTES = 50 * 1024 * 1024;

/** The media type a file is stored with: the browser's, or one from the extension when it gives none. */
export function fileMime(file: File): string {
  if (file.type) return file.type.toLowerCase();
  const ext = file.name.split('.').pop()?.toLowerCase();
  const byExt: Record<string, string> = { html: 'text/html', htm: 'text/html', md: 'text/markdown', m4a: 'audio/mp4', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', webm: 'video/webm', mp4: 'video/mp4', mov: 'video/quicktime', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', pdf: 'application/pdf' };
  return byExt[ext ?? ''] ?? 'application/octet-stream';
}

type Storage = {
  upload: (path: string, file: Blob, options?: { contentType?: string; upsert?: boolean }) => PromiseLike<{ data: unknown; error: unknown }>;
  remove: (paths: string[]) => PromiseLike<{ data: unknown; error: unknown }>;
  download: (path: string) => PromiseLike<{ data: Blob | null; error: unknown }>;
  createSignedUrls: (paths: string[], seconds: number) => PromiseLike<{ data: { path: string | null; signedUrl: string }[] | null; error: unknown }>;
};

function bucket(source: HqSource): Storage {
  const storage = source.storage?.from(DEV_BUCKET) as unknown as Storage | undefined;
  if (!storage || typeof storage.upload !== 'function') throw new HqRefusal('failed');
  return storage;
}

/**
 * One development-space operation through the hq-dev function, as the signed-in operator (the database checks the
 * operator, the key and the second factor). Used for deletions and picture replacement: the function then removes
 * the stored objects the database let go, which the browser may not remove itself.
 */
export async function devServer<T>(source: HqSource, op: string, args: Record<string, unknown>): Promise<T> {
  if (!source.functions) throw new HqRefusal('failed');
  const { data, error } = await source.functions.invoke('hq-dev/api', { body: { op, args } });
  if (error) throw new HqRefusal(await functionRefusal(error));
  return data?.result as T;
}

async function functionRefusal(error: { context?: { json?: () => Promise<unknown> } }): Promise<string> {
  const body = (await error.context?.json?.().catch(() => null)) as { error?: unknown } | null;
  return typeof body?.error === 'string' && /^[a-z_]+$/.test(body.error) ? body.error : 'failed';
}

/** Reserves a path, stores the file there and records it on its owner. A refused record discards the stored copy. */
export async function uploadFile(source: HqSource, file: File, owner: { kind: DevFile['ownerKind']; id: string; role: FileRole }): Promise<DevFile> {
  if (file.size <= 0 || file.size > MAX_FILE_BYTES) throw new HqRefusal('file_too_large');
  const mime = fileMime(file);
  const { path } = await dev<{ path: string }>(source, 'files.reserve', { name: storedName(file.name) });
  const stored = await bucket(source).upload(path, file, { contentType: mime, upsert: false });
  if (stored.error) throw new HqRefusal('upload_failed');
  try {
    return await dev<DevFile>(source, 'files.register', { ownerKind: owner.kind, ownerId: owner.id, role: owner.role, path, name: file.name.slice(0, 200), mime, size: file.size });
  } catch (error) {
    await bucket(source).remove([path]);
    throw error;
  }
}

/** Deletes a file and its stored copy. */
export async function deleteFile(source: HqSource, id: string): Promise<void> {
  await devServer(source, 'file.delete', { id });
}

/** Replaces a screen's picture; the earlier picture's stored copy goes. */
export async function setScreenPicture(source: HqSource, screenKey: string, file: File): Promise<DevScreen> {
  const stored = await uploadFile(source, file, { kind: 'screen', id: screenKey, role: 'picture' });
  return devServer<DevScreen>(source, 'screen.picture', { key: screenKey, fileId: stored.id });
}

/** Deletes a source, ticket or view with its files and their stored copies. */
export async function deleteOwned(source: HqSource, op: 'source.delete' | 'ticket.delete' | 'screen.view_delete', args: Record<string, unknown>): Promise<void> {
  await devServer(source, op, args);
}

/** Short-lived links to stored files, by path (one call for a whole board of thumbnails). */
export async function fileLinks(source: HqSource, paths: string[]): Promise<Record<string, string>> {
  const unique = [...new Set(paths.filter(Boolean))];
  if (!unique.length) return {};
  const { data, error } = await bucket(source).createSignedUrls(unique, 3600);
  if (error || !data) return {};
  return Object.fromEntries(data.filter((item) => item.path && item.signedUrl).map((item) => [item.path!, item.signedUrl]));
}

export async function fileText(source: HqSource, path: string): Promise<string> {
  const { data, error } = await bucket(source).download(path);
  if (error || !data) throw new HqRefusal('file_not_stored');
  return data.text();
}

/** Asks the hq-dev function to transcribe a recording, or (check) to collect a finished transcript. */
export async function transcribe(source: HqSource, sourceId: string, fileId?: string): Promise<{ status: string }> {
  if (!source.functions) throw new HqRefusal('transcription_not_set_up');
  const { data, error } = await source.functions.invoke('hq-dev/transcribe', { body: fileId ? { sourceId, fileId } : { sourceId, check: true } });
  if (error) throw new HqRefusal(await functionRefusal(error));
  return data?.result ?? { status: 'pending' };
}

/** The connector's addresses on this control project, for the Claude connection page. */
export function connectorUrls(): { mcp: string; api: string } | null {
  const base = (import.meta.env.VITE_CONTROL_SUPABASE_URL as string | undefined)?.trim();
  if (!base) return null;
  return { mcp: `${base.replace(/\/$/, '')}/functions/v1/hq-dev/mcp`, api: `${base.replace(/\/$/, '')}/functions/v1/hq-dev/api` };
}

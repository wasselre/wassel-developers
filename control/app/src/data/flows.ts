// The Wassel map («خريطة وصل»): flows drafted from the business map, made of stations (docs/hq/dev-space.md). Every
// read and write is one operation of public.hq_dev_flows, which checks the operator, hq.dev.use and the second factor;
// deletions and screen-idea files go through the hq-dev function, which also removes the stored objects let go.
import { dev, fileMime, MAX_FILE_BYTES, storedName, type BoardTicket, type DevFile } from './dev';
import { call, HqRefusal, type HqSource } from './hq';

export type FlowStage = 'drafting' | 'comparing' | 'refining' | 'building' | 'testing' | 'ready';
export const FLOW_STAGES: FlowStage[] = ['drafting', 'comparing', 'refining', 'building', 'testing', 'ready'];
export type Executor = 'user' | 'system' | 'external';
export const EXECUTORS: Executor[] = ['user', 'system', 'external'];
export type Place = 'phone' | 'desk' | 'both';
export type Need = 'required' | 'conditional' | 'optional';
export const NEEDS: Need[] = ['required', 'conditional', 'optional'];
export type Origin = 'typed' | 'picked' | 'wassel' | 'camera' | 'file';
export const ORIGINS: Origin[] = ['typed', 'picked', 'wassel', 'camera', 'file'];
export type AppMark = 'exists' | 'differs' | 'missing';
export const APP_MARKS: AppMark[] = ['exists', 'differs', 'missing'];

export type StepRef = {
  stepId: string | null; stepTitle: string | null; stepKind: string | null; processId: string | null; processTitle: string | null; workspace: string | null;
};
/** removedStep: the title of a step since deleted from the map, kept until the line gets another step. */
export type FlowPoint = Partial<StepRef> & { text: string; flowId: string | null; flowTitle: string | null; flowStage: FlowStage | null; removedStep: string | null };
export type FlowSetting = { name: string; detail: string };
export type FlowState = {
  id: string; name: string; scope: 'record' | 'item'; by: 'station' | 'time'; timeRule: string; open: boolean; line: string; note: string; sort: number;
};
export type FlowRecord = {
  id: string; flowId: string; name: string; action: 'creates' | 'changes'; itemName: string; note: string; sort: number;
  updatedAt: string; version: number; states: FlowState[];
  readBy: { stationId: string; station: string; number: number; flowId: string; flowTitle: string }[];
};
export type FlowField = {
  id: string; stationId: string; sort: number; name: string; section: string; need: Need; condition: string; origin: Origin;
  originNote: string; reason: string; reasonStepId: string | null; reasonStepTitle?: string | null; reasonProcessId?: string | null;
  reasonProcessTitle?: string | null; reasonStepRemoved: string | null; proposal: boolean; appMark: AppMark | null; appNote: string; updatedAt: string; version: number;
};
export type StationCover = StepRef & { coverage: 'full' | 'partial'; part: string; removed: boolean };
export type StationRead = { recordId: string | null; record: string; detail: string; flowId: string | null; flowTitle: string | null };
export type StationCheck = Partial<StepRef> & { text: string; source: 'map' | 'proposal'; appMark: AppMark | null; appNote: string; removedStep: string | null };
export type Station = {
  id: string; flowId: string; number: number; title: string; executor: Executor; role: string; place: Place | null;
  runsWhen: string; whatHappens: string; covers: StationCover[]; reads: StationRead[]; checks: StationCheck[]; fields: FlowField[];
  screenIdea: string; screenFile: DevFile | null;
  thenStates: { id: string; name: string; scope: 'record' | 'item'; recordId: string; record: string; itemName: string }[];
  thenNote: string; notify: string; appMark: AppMark | null; appNote: string; appExtras: string; questions: number[]; tickets: BoardTicket[];
  updatedAt: string; version: number;
};
export type FlowQuestion = {
  id: string; number: number; text: string; stationIds: string[]; stations: number[]; outsideMap: boolean; answer: string;
  askOf: 'product' | 'operator' | null; raisedStage: FlowStage; stepIds: string[]; steps: StepRef[];
  answeredAt: string | null; answeredByEmail: string | null; updatedAt: string; version: number;
};
export type CoverageProcess = {
  processId: string; title: string; workspace: string; stage: string; confirmed: boolean; total: number; covered: number; full: number; leftOut: number;
  steps: { id: string; title: string; kind: string; points?: ('start' | 'end' | 'handoff')[]; questions: number[]; stations: { id: string; number: number; title: string; coverage: 'full' | 'partial'; part: string }[] }[];
};
export type FlowProcessRef = { id: string; title: string; workspace: string };
export type FlowRow = {
  id: string; workspace: string; title: string; stage: FlowStage; stageAt: string | null; sort: number; createdAt: string; updatedAt: string;
  version: number; processes: FlowProcessRef[]; touches: FlowProcessRef[];
  strip: { id: string; number: number; title: string; executor: Executor; appMark: AppMark | null }[]; roles: string[];
  fieldCounts: { total: number; required: number; conditional: number; optional: number; proposals: number; marked: number };
  questionCounts: { total: number; open: number };
  /** covered: by any station; full: by a station in full; leftOut: not covered, but a question cites it. */
  coverageCounts: { total: number; covered: number; full: number; leftOut: number };
  markCounts: Record<'stations' | 'fields' | 'checks', { total: number; marked: number; missing: number; differs: number }>;
  recordList: { id: string; name: string; itemName: string }[];
  handoffs: FlowPoint[]; tickets: { open: number; total: number }; summaryStart?: string;
};
export type FlowDetail = FlowRow & {
  summary: string; starts: FlowPoint[]; ends: FlowPoint[]; settings: FlowSetting[];
  handedFrom: { flowId: string; flowTitle: string; text: string }[]; records: FlowRecord[]; stations: Station[];
  questions: FlowQuestion[]; coverage: CoverageProcess[]; createdByEmail: string | null;
};
export type FlowList = { flows: FlowRow[]; uncovered: { id: string; title: string; stage: string }[] };

/** One Wassel map operation. */
export const flowsOp = <T>(source: HqSource, op: string, args: Record<string, unknown> = {}) =>
  call<T>(source, 'hq_dev_flows', { p_op: op, p_args: args });

/** One Wassel map operation through the hq-dev function, which then removes the stored objects the database let go. */
export async function flowsServer<T>(source: HqSource, op: string, args: Record<string, unknown>): Promise<T> {
  if (!source.functions) throw new HqRefusal('failed');
  const { data, error } = await source.functions.invoke('hq-dev/api', { body: { area: 'flows', op, args } });
  if (error) {
    const body = (await (error as { context?: { json?: () => Promise<unknown> } }).context?.json?.().catch(() => null)) as { error?: unknown } | null;
    throw new HqRefusal(typeof body?.error === 'string' && /^[a-z_A-Z]+$/.test(body.error) ? body.error : 'failed');
  }
  return data?.result as T;
}

export const loadFlows = (s: HqSource, workspace: string) => flowsOp<FlowList>(s, 'flows.list', { workspace });
export const loadFlow = (s: HqSource, id: string) => flowsOp<FlowDetail>(s, 'flow.get', { id });
export const saveFlow = (s: HqSource, values: Record<string, unknown>) => flowsOp<FlowDetail>(s, 'flow.save', values);
export const setFlowStage = (s: HqSource, id: string, stage: FlowStage, version?: number) =>
  flowsOp<FlowRow>(s, 'flow.stage', { id, stage, ...(version !== undefined ? { version } : {}) });
export const deleteFlow = (s: HqSource, id: string) => flowsServer<{ deleted: string }>(s, 'flow.delete', { id });
export const saveRecord = (s: HqSource, values: Record<string, unknown>) => flowsOp<FlowRecord>(s, 'record.save', values);
export const deleteRecord = (s: HqSource, id: string) => flowsOp<{ deleted: string }>(s, 'record.delete', { id });
export const saveStation = (s: HqSource, values: Record<string, unknown>) => flowsOp<Station>(s, 'station.save', values);
export const deleteStation = (s: HqSource, id: string) => flowsServer<{ deleted: string }>(s, 'station.delete', { id });
export const orderStations = (s: HqSource, flowId: string, ids: string[]) =>
  flowsOp<{ id: string; number: number; title: string }[]>(s, 'stations.order', { flowId, ids });
export const saveField = (s: HqSource, values: Record<string, unknown>) => flowsOp<FlowField>(s, 'field.save', values);
export const deleteField = (s: HqSource, id: string) => flowsOp<{ deleted: string }>(s, 'field.delete', { id });
export const saveQuestion = (s: HqSource, values: Record<string, unknown>) => flowsOp<FlowQuestion>(s, 'question.save', values);
export const deleteQuestion = (s: HqSource, id: string) => flowsOp<{ deleted: string }>(s, 'question.delete', { id });
export const setMark = (s: HqSource, kind: 'station' | 'field' | 'check', id: string, mark: AppMark | null, note: string, version?: number, index?: number) =>
  flowsOp<Station | FlowField>(s, 'mark.set', { kind, id, mark, note, ...(version !== undefined ? { version } : {}), ...(index !== undefined ? { index } : {}) });
export const openStationTicket = (s: HqSource, stationId: string, title: string, problem?: string) =>
  flowsOp<{ id: string; number: number; title: string; status: BoardTicket['status'] }>(s, 'station.ticket', { stationId, title, ...(problem ? { problem } : {}) });

/** Stores a station's screen idea (a picture or an HTML mockup); the station's earlier one goes. */
export async function uploadStationFile(source: HqSource, stationId: string, file: File, role: 'picture' | 'mockup'): Promise<DevFile> {
  if (file.size <= 0 || file.size > MAX_FILE_BYTES) throw new HqRefusal('file_too_large');
  const mime = role === 'mockup' ? 'text/html' : fileMime(file);
  const { path } = await dev<{ path: string }>(source, 'files.reserve', { name: storedName(file.name) });
  const bucket = source.storage?.from('hq-dev') as unknown as {
    upload: (path: string, file: Blob, options?: { contentType?: string; upsert?: boolean }) => PromiseLike<{ error: unknown }>;
    remove: (paths: string[]) => PromiseLike<unknown>;
  } | undefined;
  if (!bucket || typeof bucket.upload !== 'function') throw new HqRefusal('failed');
  const stored = await bucket.upload(path, file, { contentType: mime, upsert: false });
  if (stored.error) throw new HqRefusal('upload_failed');
  try {
    return await flowsServer<DevFile>(source, 'station.file', { stationId, role, path, name: file.name.slice(0, 200), mime, size: file.size });
  } catch (error) {
    await bucket.remove([path]);
    throw error;
  }
}

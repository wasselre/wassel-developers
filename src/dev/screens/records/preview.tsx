import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { UndoProvider } from '@/components/ui/standard/UndoProvider';
import { installAccessPreviewRpc } from '@/lib/access/client';
import { useAccessStore } from '@/lib/access/useAccess';
import { setPreviewService } from '@/lib/services';
import RecordFormPage from '@/pages/Records/RecordFormPage';
import RecordListPage from '@/pages/Records/RecordListPage';
import ListingMessageModal from '@/pages/Records/components/ListingMessageModal';
import { installRecordFilesPreview } from '@/pages/Records/components/RecordFilesPanel';
import { installServerDeletePreview } from '@/pages/Records/salesRouted';
import { seedListingJobForPreview } from '@/lib/listingMessage/jobRunner';
import { useAppStore } from '@/stores/appStore';
import type { AppRecord, ModelView } from '@/types';
import {
  buildRecordsFixture,
  sampleFiles,
  sampleMarketing,
  sampleRecordId,
  SAMPLE_DOCUMENT_TYPES,
  SAMPLE_MODEL,
  SAMPLE_MODEL_ID,
  type RecordsFixtureAccess,
  type RecordsFixtureStatus,
} from './fixture';
import '@/index.css';
import i18n from '@/lib/i18n';
import '@/components/ui/standard/tokens.css';
import '@/dev/designStandardScreensPreview.css';
import './preview.css';

if (!import.meta.env.DEV) throw new Error('The records preview is development-only.');

/*
 * The real generic Records screens on sample data («عقارات تجريبية», a record type the fixture makes up with one field
 * of each kind), for review without signing in.
 *   (path) /model/sample_listings            the list (RecordListPage); /model/sample_listings/<id> a record; /new
 *   ?start=record|new|message|message-new|message-ready
 *                                            open a record, the new-record form, or the listing message pop-up
 *                                            (an existing message, a new one, or one whose photos are cleaned)
 *   ?status=loading|empty|failed             the list's other states (S1–S3; the route guard owns no-access)
 *   ?scope=late|failed|none                  workspace access still loading (window.recordsPreview.accessReady()
 *                                            brings it), its read failing until window.recordsPreview.accessUp(),
 *                                            or (none) a person who may view and create only the records they
 *                                            created, and created none of these (DB-BW-1, D2-UI-2); for late and
 *                                            failed the older account profile opens nothing
 *   ?access=view                             may view but not change (no save, no delete, no import or export)
 *   ?viewscope=own                           sees only their own sample records (the server's scope, DG-RV-1)
 *   ?nodelete=1                              may view and change, but not delete (DHI-BW-3: «حذف» is held)
 *   ?list=followups                          the sample follow-ups list; its first follow-up was assigned by sales
 *                                            routing (DG-RV-2); ?start=routed opens that follow-up's page
 *   ?list=appointments                       sample appointments, titled by their date-time, each linked to a
 *                                            sample client (DHI-UI-1)
 *   ?list=units                              sample units with only a unit number (DHI-UI-2)
 *   ?list=clients                            sample clients (DHI-BW-4): the first has a follow-up in the browser
 *                                            (its «حذف» is held, naming it), the second one only the server holds
 *                                            (found when «حذف» is pressed), the rest nothing links to;
 *                                            the sixth has a follow-up titled only by its own name and a phone call
 *                                            titled only by a phone number (BW4-UI-6: neither names the link);
 *                                            ?start=linked|serverlinked|unlinked|selfnamed opens that client's page;
 *                                            ?links=down makes the server's linked-record lookup fail;
 *                                            ?edit=none: may delete clients but not change them (no retire);
 *   ?list=projectunits                       the first sample project's page on its Units tab (BW4-BW-2): its first
 *                                            unit has a follow-up's post-visit unit pointing at it in the browser,
 *                                            (open with &tab=units)
 *                                            the second one only on the server, the rest nothing
 *   ?delete=refused|linked|offline           what the server answers a delete: nothing deleted (row rules), a
 *                                            linked record refusing it (23503), or no answer; by default it
 *                                            confirms (DG-BW-3, DG-RV-3, DG-RV-4). The answer takes a moment, so the
 *                                            busy question shows; window.recordsPreview.deletes lists the asks
 *   ?save=refuse|queue                       what every save answers (refused, or kept on this device)
 *   ?lang=en                                 English
 * Nothing here reaches Supabase or any network: every request outside this page's own files is refused, except
 * /api/marketing, which this page answers itself with sample rows (the request never leaves the page).
 * Saves are kept in window.recordsPreview.saves for the rendered check.
 */
const BASE = '/design-standard-records-preview.html';
const params = new URLSearchParams(window.location.search);
const statuses: RecordsFixtureStatus[] = ['loading', 'empty', 'failed'];
const status: RecordsFixtureStatus = statuses.find((value) => value === params.get('status')) ?? 'ready';
const access: RecordsFixtureAccess = params.get('access') === 'view' ? 'view' : 'edit';
const saveParam = params.get('save') === 'queue' ? 'queued' : params.get('save');
const saveMode = (['refuse', 'queued'] as const).find((value) => value === saveParam) ?? 'saved';
const start = params.get('start') ?? '';
const language = params.get('lang') === 'en' ? 'en' : 'ar';
const scope = (['late', 'failed', 'none'] as const).find((value) => value === params.get('scope')) ?? null;
let accessDown = scope === 'failed';

const blocked = () => Promise.reject(new Error('The records preview makes no network requests.'));
const originalFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, window.location.origin);
  // The listing message's photo step is answered here, in the page (the request never leaves it).
  if (url.origin === window.location.origin && url.pathname === '/api/templates/clean-listing-images') {
    return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  // The marketing tab's reads are answered here, in the page, with sample rows.
  if (url.origin === window.location.origin && url.pathname === '/api/marketing') {
    const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as { action?: string };
    return new Response(JSON.stringify(sampleMarketing(body.action ?? '')), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  // Only this dev server's own module files load; the app's API and every other origin are refused.
  if (url.origin !== window.location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/rest/')) return blocked();
  return originalFetch(input, init);
};
window.WebSocket = class {
  constructor() {
    throw new Error('The records preview opens no sockets.');
  }
} as unknown as typeof WebSocket;

void i18n.changeLanguage(language);
const fixture = buildRecordsFixture({ status, access });
// ?scope=none: the account profile decides (the loaded access belongs to someone else), and it opens the sample
// record type for viewing and creating, scoped to «records I created» — none of the samples.
// The sample follow-ups: opened for viewing, changing and deleting; the first one carries sales routing's marks.
const followupsModel = fixture.models.find((m) => m.name === 'followups');
const routedFollowup = followupsModel ? fixture.records[followupsModel.id]?.[0] : undefined;
if (params.get('list') === 'followups' && followupsModel) {
  fixture.access.model_grants.push({ model: 'followups', kind: 'sales', view: 'samples.view', edit: 'samples.edit', delete: 'samples.delete', hidden: false, guarded: {} });
  if (routedFollowup) routedFollowup.data = { ...routedFollowup.data, routing_reason: 'owner', allocation_day: '2026-11-14' };
}
// ?list=appointments: sample appointments, whose title field is the appointment's date-time; each is linked to a
// sample client, and two share a client (DHI-UI-1: rows and cards are named by the client, never the date).
const appointmentsModel = fixture.models.find((m) => m.name === 'appointments');
const clientsModel = fixture.models.find((m) => m.name === 'clients');
if (params.get('list') === 'appointments' && appointmentsModel && clientsModel) {
  fixture.access.model_grants.push({ model: 'appointments', kind: 'sales', view: 'samples.view', edit: 'samples.edit', delete: 'samples.delete', hidden: false, guarded: {} });
  const clients = fixture.records[clientsModel.id] ?? [];
  const stamp = new Date(Date.now() - 2 * 86_400_000).toISOString();
  fixture.records[appointmentsModel.id] = [0, 1, 2, 3].map((n) => ({
    id: `77777777-0000-4000-8000-${String(3000 + n).padStart(12, '0')}`,
    model_id: appointmentsModel.id,
    version: 1,
    created_at: stamp,
    updated_at: stamp,
    data: {
      appointment_date: `2026-11-${String(8 + n).padStart(2, '0')}T18:00:00+03:00`,
      client_id: clients[n === 3 ? 0 : n]?.id ?? null,
    },
  }) as AppRecord);
}
// ?list=units: sample units with no unit name, only their number, as on TEST (DHI-UI-2: each row reads as its number,
// never «السجل»). ?list=followups adds two follow-ups of one client and type on one day, an hour apart (DHI-UI-2:
// the time tells them apart).
const unitsModel = fixture.models.find((m) => m.name === 'units');
// ?list=projectunits (BW4-BW-2): three units of the first sample project, on its Units tab; units may be deleted.
const projectsModel = fixture.models.find((m) => m.name === 'all_projects');
const projectUnits: AppRecord[] = [];
if (params.get('list') === 'projectunits' && unitsModel && projectsModel) {
  const permissions = fixture.access.workspaces[0]!.permissions;
  permissions['projects.edit'] = 'all';
  permissions['projects.delete'] = 'all';
  const project = fixture.records[projectsModel.id]?.[0]?.id ?? null;
  const stamp = new Date(Date.now() - 8 * 86_400_000).toISOString();
  fixture.records[unitsModel.id] = [0, 1, 2].map((n) => ({
    id: `77777777-0000-4000-8000-${String(3400 + n).padStart(12, '0')}`,
    model_id: unitsModel.id,
    version: 1,
    created_at: stamp,
    updated_at: stamp,
    data: { unit_number: String(201 + n), unit_name: `وحدة تجريبية ${201 + n}`, project_id: project },
  }) as AppRecord);
  projectUnits.push(...fixture.records[unitsModel.id]!);
}
if (params.get('list') === 'units' && unitsModel) {
  const stamp = new Date(Date.now() - 8 * 86_400_000).toISOString();
  fixture.records[unitsModel.id] = [0, 1, 2].map((n) => ({
    id: `77777777-0000-4000-8000-${String(3100 + n).padStart(12, '0')}`,
    model_id: unitsModel.id,
    version: 1,
    created_at: stamp,
    updated_at: stamp,
    data: { unit_number: String(105 + n), unit_name: '' },
  }) as AppRecord);
}
if (params.get('list') === 'followups' && followupsModel && clientsModel) {
  const client = fixture.records[clientsModel.id]?.[1]?.id ?? null;
  const callType = followupsModel.schema.sections.flatMap((s) => s.fields).find((f) => f.name === 'followup_type')?.options?.[0]?.value;
  const stamp = new Date(Date.now() - 86_400_000).toISOString();
  for (const [n, hour] of [[0, 13], [1, 14]] as const) {
    (fixture.records[followupsModel.id] ??= []).splice(1 + n, 0, {
      id: `77777777-0000-4000-8000-${String(3200 + n).padStart(12, '0')}`,
      model_id: followupsModel.id,
      version: 1,
      created_at: stamp,
      updated_at: stamp,
      data: { client_id: client, followup_type: callType ? [callType] : [], scheduled_datetime: `2026-11-20T${hour}:00:00+03:00` },
    } as AppRecord);
  }
}
// ?list=clients (DHI-BW-4): only the first client keeps a record linked to it in the browser (one follow-up); every
// other record that pointed at a client is dropped, and the second client's follow-up is held «on the server» only.
// Six sample clients, so every one is on the list's first page.
if (params.get('list') === 'clients' && clientsModel) fixture.records[clientsModel.id] = (fixture.records[clientsModel.id] ?? []).slice(0, 6);
const clientRows = clientsModel ? fixture.records[clientsModel.id] ?? [] : [];
const serverOnlyLinks: AppRecord[] = [];
if (params.get('list') === 'clients' && clientsModel && followupsModel) {
  const permissions = fixture.access.workspaces[0]!.permissions;
  permissions['clients.view'] = 'all';
  permissions['clients.edit'] = 'all';
  permissions['clients.delete'] = 'all';
  for (const other of fixture.models) {
    const links = other.schema.sections.flatMap((section) => section.fields).filter((f) => f.type === 'lookup' && f.lookup_model_id === clientsModel.id);
    if (links.length) fixture.records[other.id] = (fixture.records[other.id] ?? []).filter((r) => !links.some((f) => r.data?.[f.name]));
  }
  const stamp = new Date(Date.now() - 86_400_000).toISOString();
  const followup = (n: number, clientId: string) => ({
    id: `77777777-0000-4000-8000-${String(3300 + n).padStart(12, '0')}`,
    model_id: followupsModel.id,
    version: 1,
    created_at: stamp,
    updated_at: stamp,
    data: { client_id: clientId, followup_type: ['whatsapp_follow_up'], followup_status: 'open', scheduled_datetime: '2026-11-20T10:00:00+03:00' },
  }) as AppRecord;
  if (clientRows[0]) (fixture.records[followupsModel.id] ??= []).push(followup(0, clientRows[0].id));
  if (clientRows[1]) serverOnlyLinks.push(followup(1, clientRows[1].id));
  // BW4-UI-6: the sixth client, as on TEST: its follow-up is titled only by the client's own name (the client_name the
  // workflow copies onto it) and its phone call only by a phone number, so neither may name the link.
  const selfNamed = clientRows[5];
  const callsModel = fixture.models.find((m) => m.name === 'phone_calls');
  if (selfNamed) {
    const own = followup(2, selfNamed.id);
    (fixture.records[followupsModel.id] ??= []).push({ ...own, data: { ...own.data, client_name: selfNamed.data?.client_name } });
    if (callsModel) {
      (fixture.records[callsModel.id] ??= []).push({
        id: '77777777-0000-4000-8000-000000003600', model_id: callsModel.id, version: 1, created_at: stamp, updated_at: stamp,
        data: { client_link: selfNamed.id, customer_phone: '+12025550111' },
      } as AppRecord);
    }
  }
  // ?edit=none: may delete the clients but not change them, so retire is not theirs to do (BW4-UI-1).
  if (params.get('edit') === 'none') delete permissions['clients.edit'];
}
if (params.get('list') === 'projectunits' && followupsModel) {
  // Every record that pointed at a unit is dropped; the first unit gets a follow-up's post-visit unit in the browser,
  // the second one only on the server.
  for (const other of fixture.models) {
    const links = other.schema.sections.flatMap((section) => section.fields).filter((f) => f.type === 'lookup' && f.lookup_model_id === unitsModel?.id);
    if (links.length) fixture.records[other.id] = (fixture.records[other.id] ?? []).filter((r) => !links.some((f) => r.data?.[f.name]));
  }
  const stamp = new Date(Date.now() - 86_400_000).toISOString();
  const visit = (n: number, unitId: string) => ({
    id: `77777777-0000-4000-8000-${String(3500 + n).padStart(12, '0')}`,
    model_id: followupsModel.id, version: 1, created_at: stamp, updated_at: stamp,
    data: { client_id: clientRows[0]?.id ?? null, post_visit_unit: unitId, followup_status: 'completed' },
  }) as AppRecord;
  if (projectUnits[0]) (fixture.records[followupsModel.id] ??= []).push(visit(0, projectUnits[0].id));
  if (projectUnits[1]) serverOnlyLinks.push(visit(1, projectUnits[1].id));
}
const clientStart = { linked: clientRows[0], serverlinked: clientRows[1], unlinked: clientRows[2], selfnamed: clientRows[5] }[start as 'linked' | 'serverlinked' | 'unlinked' | 'selfnamed'];

// The server's delete is answered here, after a moment (0.6 s), so the busy question shows.
const deleteAsks: Array<{ call: string; modelId: string; recordId: string }> = [];
// DHIF-RV-1: the page answers the same two calls the app makes, record_delete then the read-back, so the real path
// runs: confirmed (the row is gone), refused (no error, the row stays), linked (23503), no answer (a failed request),
// or, without the delete grant (?nodelete=1), 42501.
const serverGone = new Set<string>();
const linkReads = { now: 0, most: 0 };
installServerDeletePreview({
  recordDelete: async ({ p_model_id: modelId, p_id: recordId }) => {
    deleteAsks.push({ call: 'record_delete', modelId, recordId });
    await new Promise((resolve) => { setTimeout(resolve, 600); });
    const mode = params.get('delete');
    if (params.get('nodelete') === '1') return { error: { code: '42501', message: 'Permission required to delete this record' } };
    if (mode === 'linked') return { error: { code: '23503', message: 'violates foreign key constraint' } };
    if (mode === 'offline') return { error: { code: '', message: 'TypeError: Failed to fetch' } };
    if (mode !== 'refused') serverGone.add(recordId);
    return { error: null };
  },
  readBack: async (recordId) => ({ data: serverGone.has(recordId) ? null : { id: recordId }, error: null }),
  // DHI-BW-4: the server's linked-record lookup, answered from the page's records and the server-only links after a
  // moment (0.4 s), so the busy «حذف» shows; ?links=down fails it.
  // One ask per linking record type, as the app makes it (BW4-RV-1); window.recordsPreview.linkReadsAtOnce is the
  // most that were in flight together.
  findLinked: async ({ modelId, fields, recordId }) => {
    deleteAsks.push({ call: 'find_linked', modelId, recordId });
    linkReads.now += 1;
    linkReads.most = Math.max(linkReads.most, linkReads.now);
    try {
      await new Promise((resolve) => { setTimeout(resolve, 400); });
      if (params.get('links') === 'down') return { data: null, count: null, error: { code: '', message: 'TypeError: Failed to fetch' } };
      const rows = [...(useAppStore.getState().records[modelId] ?? []), ...serverOnlyLinks.filter((r) => r.model_id === modelId)];
      const hits = rows.filter((r) => r.id !== recordId && !serverGone.has(r.id) && fields.some(({ name, multi }) => (multi
        ? Array.isArray(r.data?.[name]) && (r.data[name] as unknown[]).includes(recordId)
        : r.data?.[name] === recordId)));
      return { data: hits[0] ?? null, count: hits.length, error: null };
    } finally {
      linkReads.now -= 1;
    }
  },
  // BW4-RV-4: a bulk delete asks once per linking type for a chunk of the selection.
  findLinkedMany: async ({ modelId, fields, recordIds, limit }) => {
    deleteAsks.push({ call: 'find_linked_many', modelId, recordId: recordIds.join(',') });
    linkReads.now += 1;
    linkReads.most = Math.max(linkReads.most, linkReads.now);
    try {
      await new Promise((resolve) => { setTimeout(resolve, 400); });
      if (params.get('links') === 'down') return { data: null, count: null, error: { code: '', message: 'TypeError: Failed to fetch' } };
      const ids = new Set(recordIds);
      const rows = [...(useAppStore.getState().records[modelId] ?? []), ...serverOnlyLinks.filter((r) => r.model_id === modelId)];
      const hits = rows.filter((r) => !serverGone.has(r.id) && fields.some(({ name }) => {
        const value = r.data?.[name];
        return (Array.isArray(value) ? value : [value]).some((v) => typeof v === 'string' && ids.has(v) && v !== r.id);
      }));
      return { data: hits.slice(0, limit), count: hits.length, error: null };
    } finally {
      linkReads.now -= 1;
    }
  },
});
if (params.get('viewscope') === 'own') fixture.access.workspaces[0]!.permissions['samples.view'] = 'own';
// ?nodelete=1: may view and change the samples but not delete them (DHI-BW-3).
if (params.get('nodelete') === '1') delete fixture.access.workspaces[0]!.permissions['samples.delete'];
if (scope === 'none') fixture.access.user_id = '77777777-0000-4000-8000-00000000ffff';
const ownOnly = [{
  model_id: SAMPLE_MODEL_ID,
  permissions: ['view', 'create'],
  view_scope: { mode: 'filtered', conditions: [{ id: 'own', field: { kind: 'created_by' }, operator: 'equals', source: { kind: 'current_user' } }] },
}];
installAccessPreviewRpc(async (name) => {
  if (name === 'app_access_me') {
    if (accessDown) throw new Error('The sample access read is down.');
    return fixture.access;
  }
  if (name === 'app_modules_me') return [];
  throw new Error(`The records preview has no ${name}.`);
});
useAccessStore.setState(scope === 'late' ? { me: null, status: 'loading', error: '' }
  : scope === 'failed' ? { me: null, status: 'error', error: 'The sample access read is down.' }
    : { me: fixture.access, status: 'ready', error: '' });
setPreviewService('/api/marketing', true);
installRecordFilesPreview({
  list: async (_modelId, recordId) => (recordId === sampleRecordId(1) ? sampleFiles() : []),
  types: async () => SAMPLE_DOCUMENT_TYPES,
});

const saves: unknown[] = [];
const refused = { status: 'conflict', kind: 'hard_stop', message: 'Permission required' } as const;
(window as unknown as { recordsPreview: unknown }).recordsPreview = {
  saves,
  record: (recordId: string) => useAppStore.getState().records[SAMPLE_MODEL_ID]?.find((r) => r.id === recordId),
  deletes: deleteAsks,
  // DHI-BW-4: the sample clients' ids (?list=clients), and one client's stored row (to see a retire).
  clients: clientRows.map((r) => r.id),
  units: projectUnits.map((r) => r.id),
  linkReadsAtOnce: () => linkReads.most,
  linkReadsNow: () => linkReads.now,
  client: (recordId: string) => (clientsModel ? useAppStore.getState().records[clientsModel.id]?.find((r) => r.id === recordId) : undefined),
  anyRecord: (recordId: string) => Object.values(useAppStore.getState().records).flat().find((r) => r.id === recordId),
  accessReady: () => useAccessStore.setState({ me: fixture.access, status: 'ready', error: '' }),
  accessUp: () => { accessDown = false; },
};
useAppStore.setState({
  initialized: fixture.initialized,
  bootPendingModelIds: [],
  models: fixture.models,
  records: fixture.records,
  users: fixture.users,
  // Before workspace access loads, permissions come from the older account profile; here it opens no record type.
  profiles: scope ? fixture.profiles.map((profile) => ({ ...profile, is_admin: false, model_permissions: scope === 'none' ? ownOnly : [] })) : fixture.profiles,
  views: fixture.views,
  currentUserId: fixture.currentUserId,
  previewProfileId: null,
  language,
  // Saves, deletes and views change the sample data in memory only (never the network).
  saveRecord: async (record: AppRecord) => {
    await new Promise((resolve) => setTimeout(resolve, 120));
    saves.push(structuredClone(record));
    if (saveMode === 'refuse') return refused;
    useAppStore.setState((state) => {
      const list = state.records[record.model_id] ?? [];
      const exists = list.some((r) => r.id === record.id);
      const next = exists
        ? list.map((r) => (r.id === record.id ? { ...r, ...record, version: (r.version ?? 1) + 1 } : r))
        : [...list, { ...record, version: 1 }];
      return { records: { ...state.records, [record.model_id]: next } };
    });
    return saveMode === 'queued' ? { status: 'queued', reason: 'offline' } : { status: 'saved' };
  },
  deleteRecord: (modelId: string, recordId: string) => {
    useAppStore.setState((state) => ({ records: { ...state.records, [modelId]: (state.records[modelId] ?? []).filter((r) => r.id !== recordId) } }));
  },
  saveView: (view: ModelView) => {
    useAppStore.setState((state) => ({ views: [...state.views.filter((v) => v.id !== view.id), view] }));
  },
  deleteView: (viewId: string) => {
    useAppStore.setState((state) => ({ views: state.views.filter((v) => v.id !== viewId) }));
  },
  setDefaultView: (modelId: string, userId: string, viewId: string | null) => {
    useAppStore.setState((state) => ({
      views: state.views.map((v) => (v.model_id === modelId && v.user_id === userId ? { ...v, is_default: v.id === viewId } : v)),
    }));
  },
  saveModel: () => undefined,
  loadSummaryRecords: async () => undefined,
  loadChatsFromHaberchat: async () => undefined,
  refreshRecordById: async () => undefined,
} as never);

/** A sample photo drawn in the page (a data URL), so no image request leaves the preview. */
const SAMPLE_PHOTO = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120"><rect width="120" height="120" fill="#E8D9C0"/><circle cx="60" cy="60" r="28" fill="#B8734F"/></svg>')}`;
if (start === 'message-ready') {
  seedListingJobForPreview({
    listingId: sampleRecordId(1),
    label: 'رسالة الإعلان إعلان تجريبي',
    recordId: '77777777-0000-4000-8000-000000000952',
    startError: null,
    bodyAr: 'نص عربي تجريبي للرسالة.',
    bodyEn: 'Sample English message text.',
    textLoading: false,
    textError: null,
    cleaning: [0, 1].map((n) => ({ id: `77777777-0000-4000-8000-00000000096${n}`, image_index: n, source_url: SAMPLE_PHOTO, output_url: SAMPLE_PHOTO, status: 'completed' as const })),
  });
}

/** The listing message pop-up as a market listing's record opens it: an existing message, or a new one. */
function MessageHost() {
  const lang = useStandardLanguage();
  const [open, setOpen] = React.useState(true);
  const existing = start === 'message' ? {
    id: '77777777-0000-4000-8000-000000000951', model_id: '77777777-0000-4000-8000-000000000950', version: 1,
    created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    data: {
      name: 'رسالة تجريبية', body_ar: 'نص عربي تجريبي للرسالة.', body_en: 'Sample English message text.', videos: [],
      images: [0, 1].map((n) => ({ asset_id: null, public_url: `${SAMPLE_PHOTO}#${n}`, source_url: null, image_index: n })),
    },
  } as AppRecord : null;
  return (
    <section className="design-screens__destination" aria-labelledby="message-host-title">
      <h1 id="message-host-title">{lang === 'ar' ? 'إعلان تجريبي' : 'Sample listing'}</h1>
      <p>{lang === 'ar' ? 'صفحة بديلة تفتح «رسالة الإعلان» كما يفتحها السجل.' : 'A stand-in page that opens «Listing message» as the record does.'}</p>
      {open && (
        <ListingMessageModal
          listingId={sampleRecordId(1)}
          listingTitle="إعلان تجريبي"
          chatTemplatesModelId="77777777-0000-4000-8000-000000000950"
          existing={existing}
          onClose={() => setOpen(false)}
        />
      )}
    </section>
  );
}

function Toasts() {
  const toasts = useAppStore((state) => state.toasts);
  return (
    <div role="status" aria-live="polite" className="records-preview__toasts">
      {toasts.map((toast) => <p key={toast.id} data-toast={toast.type}>{toast.message}</p>)}
    </div>
  );
}

const listParam = params.get('list');
const list = listParam === 'followups' || listParam === 'appointments' || listParam === 'units' || listParam === 'clients' ? `/model/${listParam}`
  : listParam === 'projectunits' && projectsModel ? `/model/all_projects` : `/model/${SAMPLE_MODEL}`;
const startPath = start === 'routed' && routedFollowup ? `${list}/${routedFollowup.id}`
  : clientStart && listParam === 'clients' ? `${list}/${clientStart.id}`
    : listParam === 'projectunits' && projectsModel && fixture.records[projectsModel.id]?.[0] ? `${list}/${fixture.records[projectsModel.id]![0]!.id}`
  : start === 'record' ? `${list}/${sampleRecordId(1)}` : start === 'new' ? `${list}/new` : list;

function Preview() {
  const lang = useStandardLanguage();
  const narrow = useNarrowScreen();
  React.useEffect(() => {
    document.documentElement.dir = standardDirection(lang);
    document.documentElement.lang = lang;
  }, [lang]);
  return (
    <BrowserRouter basename={BASE}>
      <UndoProvider>
        <div className={`design-screens design-screens--${narrow ? 'phone' : 'computer'}`} dir={standardDirection(lang)} lang={lang} data-status={status}>
          <p className="design-screens__note">
            {lang === 'ar' ? 'معاينة محلية · بيانات تجريبية · لا اتصال بالشبكة' : 'Local preview · sample data · no network'}
          </p>
          <main className="design-screens__main">
            {start.startsWith('message') ? <MessageHost /> : (
              <Routes>
                <Route path="/model/:modelName" element={<RecordListPage />} />
                <Route path="/model/:modelName/new" element={<RecordFormPage />} />
                <Route path="/model/:modelName/:recordId" element={<RecordFormPage />} />
                <Route path="*" element={<Navigate to={`${startPath}${window.location.search}`} replace />} />
              </Routes>
            )}
            <Toasts />
          </main>
        </div>
      </UndoProvider>
    </BrowserRouter>
  );
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><Preview /></React.StrictMode>);

import React from 'react';
import { setDistrictShapeSource } from '@/lib/geo/districtShapes';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import { Button } from '@/components/ui/standard/Button';
import { backIcon } from '@/components/ui/standard/icons';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { UndoProvider } from '@/components/ui/standard/UndoProvider';
import ToastContainer from '@/components/ui/Toast';
import { installAccessPreviewRpc } from '@/lib/access/client';
import { useAccessStore } from '@/lib/access/useAccess';
import { installSalesPreviewRpc } from '@/lib/appSales/client';
import { installCallTapPreviewRpc } from '@/lib/levelZero/callTap';
import { installNextActionPreviewRpc } from '@/lib/levelZero/nextAction';
import { DEFAULT_SALES_PROCESS } from '@/lib/salesProcess/config';
import { FinderRequestError } from '@/lib/matching/projectFinder';
import { BookingZoneOverridesContext } from '@/pages/Followups/components/BookingProjectPreferences';
import FollowUpWorkspacePage from '@/pages/Followups/FollowUpWorkspacePage';
import { installFollowupPreviewApis } from '@/pages/Followups/lib/previewApis';
import SuggestedProjectsPage from '@/pages/Followups/SuggestedProjectsPage';
import { useTrackPageTrail } from '@/lib/navigation/returnOrigin';
import { useAppStore } from '@/stores/appStore';
import { PreviewMenuFrame } from '@/dev/PreviewMenuFrame';
import { mergeRecordBatch } from '@/lib/realtime/mergeHandlers';
import { installUnitReadPreview } from '@/lib/projects/soldCheck';
import { installSendLinePreview } from '@/dev/sendLinePreview';
import { sampleUnitNames } from '@/dev/unitNamesSample';
import type { AppRecord } from '@/types';
import {
  buildFollowupsFixture,
  CALL_MISSED,
  finderResponse,
  FOLLOWUPS_REP_ID,
  SAMPLE_SUMMARY,
  sampleDistricts,
  sendContext,
  TASK_BOOKING,
  TASK_DONE,
  TASK_INCOMING,
  TASK_MISSING,
  TASK_RECOVERY,
  TASK_RETURNED,
  TASK_WHATSAPP,
  type FollowupsStatus,
} from './fixture';
import '@/index.css';
import '@/lib/i18n';
import '@/components/ui/standard/tokens.css';
import './preview.css';

if (!import.meta.env.DEV) throw new Error('The follow-ups preview is development-only.');

/*
 * The real follow-up workspace (FollowUpWorkspacePage) and the follow-up project finder (SuggestedProjectsPage) on
 * sample data, for review without signing in.
 *   ?task=booking|whatsapp|incoming|recovery|done   a late booking call, a WhatsApp sequence step, a missed call from
 *                                                   a new number, a no-show recovery call, a completed call, a returned client's call
 *   ?screen=finder                                  the follow-up's project finder (for the booking call)
 *   ?finder=empty|needs|failed|timeout              the finder's other answers
 *   ?projects=many                                  eight more projects with places, names overlapping on the map
 *   ?status=loading|empty|failed|no-access          the five states (S1–S4)
 *   ?access=view                                    may view the task but not edit it
 *   ?save=fail                                      every save is refused, to show the failure messages
 *   ?waiting=ok|none|readfail                       «بانتظار رد العميل» moves this task / changes nothing / moves it but
 *                                                   cannot be read back (it is refused otherwise)
 *   ?lines=one|two|unknown|off|official, ?send=fail our sample WhatsApp lines, for what the finder sends (sendLinePreview.ts)
 *   ?lang=en                                        English
 * Nothing here reaches Supabase or any network: every request outside this page's own files is refused,
 * except the streets of the projects map (Esri's public map, *.arcgis.com).
 */
const BASE = '/design-standard-followups-preview.html';
const params = new URLSearchParams(window.location.search);
const statuses: FollowupsStatus[] = ['loading', 'empty', 'failed', 'no-access'];
const status: FollowupsStatus = statuses.find((value) => value === params.get('status')) ?? 'ready';
const language = params.get('lang') === 'en' ? 'en' : 'ar';
const tasks: Record<string, string> = { booking: TASK_BOOKING, whatsapp: TASK_WHATSAPP, incoming: TASK_INCOMING, recovery: TASK_RECOVERY, done: TASK_DONE, returned: TASK_RETURNED };
const saveFails = params.get('save') === 'fail';
const finderKind = params.get('finder');
const refused = { status: 'conflict', kind: 'hard_stop', message: 'The preview refused this save.' } as const;
const startTask = status === 'empty' ? TASK_MISSING : tasks[params.get('task') ?? ''] ?? TASK_BOOKING;
const startPath = params.get('screen') === 'finder' ? `/model/followups/${startTask}/projects` : `/model/followups/${startTask}`;

const blocked = () => Promise.reject(new Error('The follow-ups preview makes no network requests.'));
const originalFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, window.location.origin);
  // Only this dev server's own module files load; the app's API and every other origin are refused.
  // The projects map reads its streets from Esri's public map, and from nowhere else; no app data goes there.
  if (url.hostname.endsWith('.arcgis.com')) return originalFetch(input, init);
  if (url.origin !== window.location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/rest/')) return blocked();
  return originalFetch(input, init);
};
window.WebSocket = class {
  constructor() {
    throw new Error('The follow-ups preview opens no sockets.');
  }
} as unknown as typeof WebSocket;

setDistrictShapeSource(async () => sampleDistricts());
const fixture = buildFollowupsFixture({ status, access: params.get('access') === 'view' ? 'view' : 'edit', many: ['many', 'wide'].includes(params.get('projects') ?? ''), wide: params.get('projects') === 'wide' });
sampleUnitNames(fixture);
installAccessPreviewRpc(async (name) => {
  if (name === 'app_access_me') return fixture.access;
  if (name === 'app_modules_me') return [];
  throw new Error(`The follow-ups preview has no ${name}.`);
});
useAccessStore.setState({ me: fixture.access, status: 'ready', error: '' });

/** What the page asked for, so the rendered check can see an action without a server. */
const asked: { saves: Array<Record<string, unknown>>; sends: unknown[]; finder: number; taps: number; waiting: number } = { saves: [], sends: [], finder: 0, taps: 0, waiting: 0 };

installSalesPreviewRpc(async (name, args) => {
  if (name === 'app_task_calls') {
    return args.p_task === TASK_INCOMING
      ? [{ id: CALL_MISSED, direction: 'inbound', status: 'missed', at: new Date(Date.now() - 3_600_000).toISOString(), duration_seconds: null, agent_name: null, summary: null, transcript: null, recording_status: null, recording_file_id: null }]
      : [];
  }
  if (name === 'app_sales_mark_waiting') {
    asked.waiting += 1;
    // As app_sales_mark_waiting answers: ?waiting=ok moves this task and returns its id (readfail: the read-back then
    // fails); ?waiting=none returns null (this wait was already recorded); otherwise the database refuses it.
    const mode = params.get('waiting');
    if (mode === 'none') return null;
    if (mode === 'ok' || mode === 'readfail') {
      const taskId = String(args.p_task);
      useAppStore.setState((state) => {
        const m = state.models.find((x) => x.name === 'followups');
        if (!m) return {};
        return { records: { ...state.records, [m.id]: (state.records[m.id] ?? []).map((r) => (r.id === taskId
          ? { ...r, version: (r.version ?? 1) + 1, data: { ...r.data, whatsapp_state: 'message_sent_waiting_response', sent_at: new Date().toISOString() } }
          : r)) } };
      });
      return taskId;
    }
    throw new Error('permission denied for function app_sales_mark_waiting');
  }
  throw new Error(`The follow-ups preview has no ${name}.`);
});
installCallTapPreviewRpc(async () => { asked.taps += 1; return { logged: true, call_started_at: new Date().toISOString(), taps: asked.taps }; });
installNextActionPreviewRpc(async (name) => {
  if (name === 'app_sales_catalog') {
    return { catalog: DEFAULT_SALES_PROCESS, config: {}, timezone: 'Asia/Riyadh', can_manage: false, current_version: null, task_types: [], roles: [] };
  }
  if (name === 'app_sales_next_action_preview') {
    return {
      kind: 'followup', type: 'appointment_booking_call', type_label_ar: 'مكالمة حجز موعد', type_label_en: 'Appointment booking call',
      due_at: new Date(Date.now() + 26 * 3_600_000).toISOString(), explicit: false, assignee: 'owner', person_user_id: FOLLOWUPS_REP_ID,
      person_name_ar: 'مستشار تجريبي', person_name_en: 'Sample rep', covering_for: null, capped: false, attempt: 2, max_attempts: null,
      stage: null, status: null, terminal: false, waiting: null, rule: 'preview', note_ar: null, note_en: null, timezone: 'Asia/Riyadh',
    };
  }
  throw new Error(`The follow-ups preview has no ${name}.`);
});
installFollowupPreviewApis({
  readRecord: async (recordId) => {
    if (params.get('waiting') === 'readfail') throw new Error('The preview cannot read the task back.');
    const state = useAppStore.getState();
    const m = state.models.find((x) => x.name === 'followups');
    return m ? state.records[m.id]?.find((r) => r.id === recordId) ?? null : null;
  },
  summary: {
    load: async () => ({ summary: SAMPLE_SUMMARY[language], covered_until: new Date(Date.now() - 2 * 3_600_000).toISOString(), generated_at: null, mode: 'full', stale: false, pending: false, last_error: null, waiting_for: null, ask_admins: [] }),
    refresh: async () => undefined,
  },
  send: {
    context: async (clientId: string) => sendContext(clientId, Date.now(), ['many', 'wide'].includes(params.get('projects') ?? '')),
    contextForTask: async () => sendContext(null, Date.now(), ['many', 'wide'].includes(params.get('projects') ?? '')),
    messages: async () => [],
    saveMessage: async () => [],
    send: async (input: unknown) => { asked.sends.push(input); return { send: { id: 'preview-send', status: 'sent' } }; },
  } as never,
  finder: async (_args, signal) => {
    asked.finder += 1;
    if (signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
    if (finderKind === 'failed') throw new Error('The preview finder is not available.');
    if (finderKind === 'timeout') throw new FinderRequestError('timeout', 504);
    return finderResponse(finderKind === 'empty' ? 'empty' : finderKind === 'needs' ? 'needs' : 'ready');
  },
});

useAppStore.setState({
  initialized: fixture.initialized,
  models: fixture.models,
  records: fixture.records,
  users: fixture.users,
  profiles: fixture.profiles,
  currentUserId: fixture.currentUserId,
  previewProfileId: null,
  language,
  // Saves change the sample data in memory only (never the network).
  saveRecord: async (record: AppRecord) => {
    asked.saves.push(structuredClone(record.data));
    if (saveFails) return refused;
    useAppStore.setState((state) => {
      const list = state.records[record.model_id] ?? [];
      const existing = list.find((r) => r.id === record.id);
      const saved = { ...record, version: (existing?.version ?? 0) + 1 };
      return { records: { ...state.records, [record.model_id]: existing ? list.map((r) => (r.id === record.id ? saved : r)) : [...list, saved] } };
    });
    return { status: 'saved' };
  },
  openChatComposer: () => undefined,
} as never);
installSendLinePreview(params, '00000000-0000-4000-8000-000000000201');

const unitNamed = (unitNumber: string): AppRecord => {
  const unit = Object.values(useAppStore.getState().records).flat().find((r) => r.data.unit_code === unitNumber || r.data.unit_number === unitNumber);
  if (!unit) throw new Error(`no unit ${unitNumber} in the preview`);
  return unit;
};
const soldRow = (unit: AppRecord): AppRecord => ({ ...unit, updated_at: new Date(Date.now() + 60_000).toISOString(), data: { ...unit.data, unit_status: 'sold' } });
// The units as the database has them, for the read before a save: a sale can be there with no news of it here.
const soldInDatabase = new Set<string>();
let unitReads = 0, unitReadFails = false;
installUnitReadPreview(async (ids) => {
  unitReads += 1;
  if (unitReadFails) throw new Error('The preview cannot read the units.');
  return Object.values(useAppStore.getState().records).flat().filter((r) => ids.includes(r.id)).map((r) => (soldInDatabase.has(r.id) ? soldRow(r) : r));
});

(window as typeof window & { followupsPreview?: unknown }).followupsPreview = {
  asked,
  record: (modelName: string, recordId: string) => {
    const state = useAppStore.getState();
    const m = state.models.find((x) => x.name === modelName);
    return m ? state.records[m.id]?.find((r) => r.id === recordId) : undefined;
  },
  records: (modelName: string) => {
    const state = useAppStore.getState();
    const m = state.models.find((x) => x.name === modelName);
    return m ? state.records[m.id] ?? [] : [];
  },
  /** Someone else sells the unit: the changed row arrives the way the live feed brings it. */
  sell: (unitNumber: string) => mergeRecordBatch([{ event: 'UPDATE', row: soldRow(unitNamed(unitNumber)) }], useAppStore.setState as Parameters<typeof mergeRecordBatch>[1])[0],
  /** Sold, but the news never reaches this window. */
  sellUnheard: (unitNumber: string) => { soldInDatabase.add(unitNamed(unitNumber).id); },
  failUnitReads: () => { unitReadFails = true; },
  unitReads: () => unitReads,
};

/** Stands in for the pages the follow-up opens (the work queue, a client, an appointment); back returns. */
function Destination() {
  const navigate = useNavigate();
  const location = useLocation();
  const lang = useStandardLanguage();
  const isAr = lang === 'ar';
  const Back = backIcon(standardDirection(lang));
  return (
    <section className="fu-preview__destination" aria-labelledby="destination-title" data-destination={`${location.pathname}${location.search}`}>
      <h1 id="destination-title">{isAr ? 'صفحة بديلة' : 'Stand-in page'}</h1>
      <p>{isAr ? 'هذه الصفحة بديلة في المعاينة فقط.' : 'This page stands in for the real one in the preview.'}</p>
      <Button icon={<Back />} onClick={() => navigate(-1)}>{isAr ? 'رجوع' : 'Back'}</Button>
    </section>
  );
}

/** The workspace is keyed by record, as App.tsx mounts it. */
function Workspace() {
  const { recordId } = useParams();
  const location = useLocation();
  if (new URLSearchParams(location.search).get('generic') === '1') return <Destination />;
  return <FollowUpWorkspacePage key={recordId ?? 'new'} />;
}

/** The router root records the page trail in the app; the preview does the same, so «رجوع» finds the work queue. */
function TrailTracker() {
  useTrackPageTrail();
  return null;
}

function Preview() {
  const lang = useStandardLanguage();
  const narrow = useNarrowScreen();
  React.useEffect(() => {
    document.documentElement.dir = standardDirection(lang);
    document.documentElement.lang = lang;
  }, [lang]);
  return (
    <BrowserRouter basename={BASE}>
      <TrailTracker />
      <div className={`fu-preview fu-preview--${narrow ? 'phone' : 'computer'}`} dir={standardDirection(lang)} lang={lang} data-status={status}>
        <p className="fu-preview__note">
          {lang === 'ar' ? 'معاينة محلية · بيانات تجريبية · لا اتصال بالشبكة' : 'Local preview · sample data · no network'}
        </p>
        <PreviewMenuFrame className="fu-preview__main">
          <BookingZoneOverridesContext.Provider value={[]}>
            <Routes>
              <Route path="/model/followups/:recordId/projects" element={<SuggestedProjectsPage />} />
              <Route path="/model/followups/:recordId" element={<Workspace />} />
              <Route path="/" element={<Navigate to={`/sales-workspace/tasks${window.location.search}`} replace />} />
              <Route path="/sales-workspace/tasks" element={<Opener />} />
              <Route path="*" element={<Destination />} />
            </Routes>
          </BookingZoneOverridesContext.Provider>
        </PreviewMenuFrame>
      </div>
      <ToastContainer />
    </BrowserRouter>
  );
}

/** The work queue the task opens from: it pushes the task, so «رجوع» and the system back return here (C1). */
let opened = false;
function Opener() {
  const navigate = useNavigate();
  const location = useLocation();
  React.useEffect(() => {
    if (opened) return;
    opened = true;
    navigate(`${startPath}${location.search}`);
  }, [navigate, location.search]);
  return <Destination />;
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><UndoProvider><Preview /></UndoProvider></React.StrictMode>);

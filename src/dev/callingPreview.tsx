import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { PhoneCall } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useAccessStore } from '@/lib/access/useAccess';
import type { GrantScope, MyAccess } from '@/lib/access/types';
import { isSupabaseConfigured } from '@/lib/supabase';
import { setPreviewService } from '@/lib/services';
import RequireConfigAccess from '@/components/guards/RequireConfigAccess';
import CallingRoute from '@/pages/Settings/Calling/CallingRoute';
import CallingHealthBanner from '@/components/CallingHealthBanner';
import { CallingApiError, setPreviewBackend, type CallingPreviewBackend } from '@/pages/Settings/Calling/api';
import type { AppUser, CallingAgent, CallingConnection, CallingHealthRow, CallingSettings } from '@/pages/Settings/Calling/types';
import { createHatifWebhookHandler } from '../../supabase/functions/hatif-call/handler';
import type { Profile, User } from '@/types';
import '@/index.css';
import i18n from '@/lib/i18n';

if (!import.meta.env.DEV || isSupabaseConfigured()) throw new Error('Synthetic preview requires development mode and no database.');

const id = (value: number | string) => `00000000-0000-4000-8000-${String(value).padStart(12, '0')}`;
const now = () => new Date().toISOString();
const ago = (milliseconds: number) => new Date(Date.now() - milliseconds).toISOString();
const CONNECTION = id('a0');
const CHANNEL_ONE = id('b1');
const CHANNEL_TWO = id('b2');
const AGENT_ONE = id('e1');
const SIGNING_KEY = 'synthetic-channel-signing-key';
const PATH = '/api/telephony/connection';
const clone = <T,>(value: T): T => structuredClone(value);

const users: AppUser[] = [
  { id: id(1), name_ar: 'موظف تجريبي', name_en: 'Test Agent', email: 'agent@example.invalid', is_active: true },
  { id: id(2), name_ar: 'مستشار تجريبي', name_en: 'Sample Advisor', email: 'advisor@example.invalid', is_active: true },
  { id: id(3), name_ar: 'موظف سابق', name_en: 'Former Agent', email: 'former@example.invalid', is_active: false },
  { id: id(4), name_ar: 'مشرف الاتصال', name_en: 'Calling Reviewer', email: 'reviewer@example.invalid', is_active: true },
];

function agents(): CallingAgent[] {
  return [
    { id: id(501), provider_user_id: AGENT_ONE, provider_name: 'Test Agent', provider_email: users[0]!.email, user_id: users[0]!.id, mapped_by: 'name_confirmed', active: true },
    { id: id(502), provider_user_id: id('e2'), provider_name: 'Sample Advisor', provider_email: null, user_id: null, mapped_by: null, active: true },
    { id: id(503), provider_user_id: id('e3'), provider_name: 'Former Agent', provider_email: users[2]!.email, user_id: users[2]!.id, mapped_by: 'email', active: false },
  ];
}

function channels(confirmed: boolean, signed: boolean) {
  return [
    { id: id(301), provider_channel_id: CHANNEL_ONE, number: '+966500000000', name: 'Main phone · نموذج', webhook_confirmed_at: confirmed ? ago(15 * 60_000) : null, signing_key_saved: signed },
    { id: id(302), provider_channel_id: CHANNEL_TWO, number: '+966500000002', name: 'Second phone · نموذج', webhook_confirmed_at: null, signing_key_saved: signed },
  ];
}

function baseConnection(provider: 'hatif' | 'maqsam' = 'hatif'): CallingConnection {
  return {
    id: CONNECTION, provider, status: 'draft', display_name: 'Synthetic connection', api_origin: provider === 'maqsam' ? 'https://api.sample-account.maqsam.com' : null,
    account_label: 'Synthetic account', client_id_last4: '0042', credentials_saved: true, webhook_saved: false,
    webhook_path: `/hatif-call/${CONNECTION}`, last_event_at: null, last_error: null, provider_auth_failures: 0,
    last_provider_status: null, test_started_at: null, call_processing_failures: 0, created_at: ago(3 * 60 * 60_000), updated_at: ago(3 * 60_000), last_call: null,
    channels: [], agents: [], name_proposals: [],
  };
}

function liveHatif(): CallingConnection {
  return {
    ...baseConnection(), status: 'live', webhook_saved: true, last_event_at: ago(15 * 60_000),
    last_call: { id: id('c0'), received_at: ago(15 * 60_000), status: 'completed', direction: 'outbound', duration_seconds: 102 },
    channels: [channels(true, true)[0]!, channels(false, false)[1]!], agents: agents(),
    name_proposals: [{ provider_user_id: id('e2'), user_id: users[1]!.id, user_name: users[1]!.name_en, email: users[1]!.email, user_active: true }],
  };
}

const STATE_DEFINITIONS = [
  ['none', 'No connection', 'لا يوجد ربط'], ['credentials', '1–2 · Provider / keys', '1–2 · المزود والمفاتيح'],
  ['check', '3 · Check', '3 · الفحص'], ['wrong-key', 'Wrong key', 'مفتاح خاطئ'], ['no-channels', 'No channels', 'لا قنوات'],
  ['webhook', '4 · Webhook', '4 · Webhook'], ['waiting', '5 · Waiting', '5 · الانتظار'], ['timeout', 'Test timed out', 'انتهت مهلة الاختبار'],
  ['staff', '6 · Staff (auto test)', '6 · الموظفون (اختبار تلقائي)'], ['live', '7 · Live Hatif', '7 · هاتف متصل'],
  ['maqsam-waiting', 'Maqsam waiting / import', 'مقسم بانتظار الاستيراد'], ['maqsam', 'Live Maqsam', 'مقسم متصل'], ['paused', 'Paused', 'متوقف'], ['failed', 'Failed', 'فشل'], ['unhealthy', 'Health warning', 'تنبيه الصحة'], ['retry-health', 'Call retry warning', 'تنبيه معالجة المكالمات'],
  ['retry-parked', 'Parked call retries', 'توقف إعادة معالجة المكالمات'], ['duration', '15-minute call', 'مكالمة 15 دقيقة'],
] as const;
type PreviewState = typeof STATE_DEFINITIONS[number][0];
type PreviewRole = 'owner' | 'manager' | 'viewer' | 'mapper';

function scenario(name: PreviewState): CallingConnection | null {
  if (name === 'none') return null;
  if (name === 'live' || name === 'retry-parked') return liveHatif();
  if (name === 'duration') return { ...liveHatif(), last_call: { ...liveHatif().last_call!, duration_seconds: 900 } };
  if (name === 'paused') return { ...liveHatif(), status: 'paused' };
  if (name === 'failed') return { ...liveHatif(), status: 'failed', last_error: 'provider_unavailable', last_provider_status: 503 };
  if (name === 'unhealthy') return { ...liveHatif(), last_event_at: ago(3 * 24 * 60 * 60_000), last_call: { ...liveHatif().last_call!, received_at: ago(3 * 24 * 60 * 60_000) } };
  if (name === 'retry-health') return { ...liveHatif(), call_processing_failures: 1 };
  if (name === 'maqsam-waiting') return { ...baseConnection('maqsam'), status: 'waiting_for_test_call', test_started_at: now(), updated_at: now(), channels: [{ id: id(303), provider_channel_id: 'default', number: null, name: 'Maqsam · نموذج', webhook_confirmed_at: null, signing_key_saved: false }], agents: agents() };
  if (name === 'maqsam') return { ...baseConnection('maqsam'), status: 'live', last_event_at: ago(20 * 60_000), last_call: { id: id('c2'), received_at: ago(20 * 60_000), status: 'completed', direction: 'inbound', duration_seconds: 75 }, channels: [{ id: id(303), provider_channel_id: 'default', number: null, name: 'Maqsam · نموذج', webhook_confirmed_at: null, signing_key_saved: false }], agents: agents() };
  const connection = baseConnection();
  if (name === 'credentials') return { ...connection, credentials_saved: false, client_id_last4: null };
  if (name === 'wrong-key' || name === 'no-channels') return { ...connection, status: 'failed', last_error: name === 'wrong-key' ? 'wrong_credentials' : 'no_channels', provider_auth_failures: name === 'wrong-key' ? 3 : 0, last_provider_status: name === 'wrong-key' ? 401 : 200 };
  if (name === 'webhook') return { ...connection, status: 'waiting_for_test_call', channels: channels(false, false) };
  if (name === 'waiting' || name === 'staff') return { ...connection, status: 'waiting_for_test_call', test_started_at: now(), webhook_saved: true, channels: channels(false, true), agents: agents(), name_proposals: liveHatif().name_proposals, updated_at: now() };
  if (name === 'timeout') return { ...connection, status: 'waiting_for_test_call', test_started_at: ago(11 * 60_000), webhook_saved: true, channels: channels(false, true), updated_at: ago(11 * 60_000) };
  return connection;
}

function previewBackend(initial: PreviewState) {
  let state = initial;
  let connection = scenario(initial);
  let webhookSecret = 'synthetic-url-secret-with-enough-entropy';
  let settings: CallingSettings = { contact_sync: false, own_transcription: false, silent_hours_alert: 8, recording_retention_days: null, version: 0 };
  const signingKeys: Record<string, string> = { [CHANNEL_ONE]: SIGNING_KEY, [CHANNEL_TWO]: 'synthetic-second-channel-key' };

  function required(payload: Record<string, unknown>): CallingConnection {
    if (!connection || (payload.connection_id !== undefined && payload.connection_id !== connection.id)) throw new CallingApiError('request_failed', 'Synthetic connection not found.', 404);
    return connection;
  }
  function rows(): CallingConnection[] { return connection ? [clone(connection)] : []; }
  function checkFailure(code: 'wrong_credentials' | 'no_channels'): never {
    if (connection) connection = { ...connection, status: 'failed', last_error: code };
    throw new CallingApiError(code, `Synthetic ${code}.`, code === 'wrong_credentials' ? 400 : 422);
  }
  const backend: CallingPreviewBackend = {
    async request<T>(action: string, payload: Record<string, unknown>): Promise<T> {
      if (action === 'status') { if (payload.connection_id !== undefined) required(payload); return rows() as T; }
      if (action === 'agents_status') return rows().map(({ id: connectionId, agents: staff, name_proposals: proposals }) => ({ id: connectionId, agents: staff, name_proposals: proposals })) as T;
      if (action === 'create_draft') {
        state = 'credentials';
        connection = { ...baseConnection(payload.provider === 'maqsam' ? 'maqsam' : 'hatif'), credentials_saved: false, client_id_last4: null };
        return { connection_id: CONNECTION, status: 'draft' } as T;
      }
      const current = required(payload);
      if (action === 'save_credentials') {
        const clientId = typeof payload.client_id === 'string' ? payload.client_id.trim() : '';
        if (!clientId || typeof payload.client_secret !== 'string' || !payload.client_secret) throw new CallingApiError('request_failed', 'Synthetic credentials are incomplete.', 400);
        connection = { ...current, status: 'draft', credentials_saved: true, client_id_last4: clientId.slice(-4), last_error: null, provider_auth_failures: 0, updated_at: now() };
        state = 'check';
      } else if (action === 'check') {
        if (state === 'wrong-key') return checkFailure('wrong_credentials');
        if (state === 'no-channels') return checkFailure('no_channels');
        if (state === 'failed') throw new CallingApiError('provider_unavailable', 'Synthetic provider unavailable.', 502);
        connection = { ...current, status: 'waiting_for_test_call', test_started_at: now(), channels: current.provider === 'hatif' ? channels(false, false) : [{ id: id(303), provider_channel_id: 'default', number: null, name: 'Maqsam · نموذج', webhook_confirmed_at: null, signing_key_saved: false }], agents: agents(), name_proposals: liveHatif().name_proposals, last_error: null, last_provider_status: 200, updated_at: now() };
        state = current.provider === 'hatif' ? 'webhook' : 'maqsam-waiting';
      } else if (action === 'list_channels') {
        if (current.provider === 'hatif' && current.channels.length === 0) connection = { ...current, channels: channels(false, false) };
      } else if (action === 'list_agents') {
        connection = { ...current, agents: current.agents.length ? current.agents : agents(), name_proposals: liveHatif().name_proposals };
      } else if (action === 'save_channel_signing_key') {
        const channelId = String(payload.provider_channel_id ?? '');
        const key = typeof payload.signing_key === 'string' ? payload.signing_key : '';
        if (key.length < 16 || !current.channels.some(channel => channel.provider_channel_id === channelId)) throw new CallingApiError('request_failed', 'Synthetic channel key is invalid.', 400);
        signingKeys[channelId] = key;
        connection = { ...current, webhook_saved: true, channels: current.channels.map(channel => channel.provider_channel_id === channelId ? { ...channel, signing_key_saved: true } : channel) };
      } else if (action === 'map_agent') {
        const userId = String(payload.user_id ?? '');
        const providerUserId = String(payload.provider_user_id ?? '');
        if (!users.some(user => user.id === userId) || !current.agents.some(agent => agent.provider_user_id === providerUserId)) throw new CallingApiError('request_failed', 'Synthetic staff link is invalid.', 400);
        connection = { ...current, agents: current.agents.map(agent => agent.provider_user_id === providerUserId ? { ...agent, user_id: userId, mapped_by: payload.mapped_by === 'name_confirmed' ? 'name_confirmed' : 'manual' } : agent), name_proposals: current.name_proposals.filter(proposal => proposal.provider_user_id !== providerUserId) };
        if (action === 'map_agent') return rows().map(({ id: connectionId, agents: staff, name_proposals: proposals }) => ({ id: connectionId, agents: staff, name_proposals: proposals })) as T;
      } else if (action === 'pause') {
        connection = { ...current, status: 'paused', updated_at: now() };
      } else if (action === 'resume') {
        connection = { ...current, status: 'waiting_for_test_call', test_started_at: now(), last_error: null, updated_at: now() };
        state = current.provider === 'hatif' ? 'waiting' : 'maqsam-waiting';
      } else if (action === 'rotate_webhook_secret') {
        webhookSecret = `synthetic-${crypto.randomUUID()}`;
        connection = { ...current, updated_at: now() };
      } else if (action === 'archive') {
        connection = null; state = 'none'; return [] as T;
      } else {
        throw new CallingApiError('request_failed', `Unknown synthetic action: ${action}`, 400);
      }
      return rows() as T;
    },
    async readSettings() { return clone(settings); },
    async saveSettings(next, retention) {
      if (next.version !== settings.version) throw new CallingApiError('request_failed', 'Synthetic settings version changed.', 409);
      settings = { ...next, recording_retention_days: retention, version: settings.version + 1 };
      return clone(settings);
    },
    async readUsers() { return clone(users); },
    async readHealth(): Promise<CallingHealthRow[]> {
      if (!connection) return [];
      const unhealthy = state === 'unhealthy';
      const parked = state === 'retry-parked';
      const failed = connection.status === 'failed' || connection.call_processing_failures > 0 || parked;
      return [{ connection_id: connection.id, provider: connection.provider, status: connection.status, health_status: unhealthy ? 'stale' : failed ? 'error' : connection.status === 'live' ? 'ok' : 'off', silent: unhealthy, needs_credentials: connection.provider_auth_failures >= 3, last_error: connection.last_error, provider_auth_failures: connection.provider_auth_failures, silent_hours_alert: settings.silent_hours_alert, call_processing_failures: parked ? 1 : connection.call_processing_failures, call_processing_parked: parked ? 1 : 0 }];
    },
    webhookUrl(connectionId) { return `${window.location.origin}/functions/v1/hatif-call/${connectionId}`; },
  };
  return {
    backend,
    reset(next: PreviewState) { state = next; connection = scenario(next); },
    getConnection() { return connection; },
    getWebhookSecret() { return webhookSecret; },
    getSigningKey(channelId: string) { return signingKeys[channelId] ?? null; },
    importMaqsam() {
      const current = required({ connection_id: CONNECTION });
      if (current.provider !== 'maqsam' || current.status !== 'waiting_for_test_call') throw new Error('Choose Maqsam waiting-for-import first.');
      const receivedAt = now();
      current.status = 'live'; current.last_event_at = receivedAt; current.last_error = null;
      current.last_call = { id: id('c3'), received_at: receivedAt, status: 'completed', direction: 'inbound', duration_seconds: 75 };
      current.agents = agents(); state = 'maqsam';
    },
    ingest(connectionId: string, channelId: string, call: Record<string, unknown>) {
      const current = required({ connection_id: connectionId });
      const channel = current.channels.find(item => item.provider_channel_id === channelId);
      if (!channel) throw new Error('Synthetic channel not found.');
      const receivedAt = now();
      channel.webhook_confirmed_at = receivedAt;
      current.status = 'live'; current.last_event_at = receivedAt; current.last_error = null; current.provider_auth_failures = 0;
      current.last_call = { id: String(call.provider_call_id), received_at: receivedAt, status: String(call.status), direction: String(call.direction), duration_seconds: typeof call.duration_seconds === 'number' ? call.duration_seconds : null };
      if (current.agents.length === 0) current.agents = agents();
      state = 'live';
      return String(call.provider_call_id);
    },
  };
}

const params = new URLSearchParams(window.location.search);
const initialState = STATE_DEFINITIONS.some(([name]) => name === params.get('state')) ? params.get('state') as PreviewState : 'live';
const store = previewBackend(initialState);
setPreviewBackend(store.backend);
setPreviewService(PATH, params.get('switches') !== 'off');

const handler = createHatifWebhookHandler({
  enabled: true, projectUrl: 'https://fake1.supabase.co', projectRef: 'fake1',
  loadAuth: async connectionId => {
    const connection = store.getConnection();
    if (!connection || connection.id !== connectionId) return null;
    return { provider: 'hatif', status: connection.status, webhook_secret: store.getWebhookSecret(), channels: connection.channels.map(channel => ({ channel_id: channel.provider_channel_id, signing_key: store.getSigningKey(channel.provider_channel_id) })) };
  },
  ingest: async (connectionId, channelId, call) => store.ingest(connectionId, channelId, call),
});

async function signature(raw: string, key: string): Promise<string> {
  const cryptoKey = await crypto.subtle.importKey('raw', new TextEncoder().encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return Array.from(new Uint8Array(await crypto.subtle.sign('HMAC', cryptoKey, new TextEncoder().encode(raw))), byte => byte.toString(16).padStart(2, '0')).join('');
}

async function deliverTestCall(): Promise<void> {
  const connection = store.getConnection();
  if (!connection || connection.provider !== 'hatif' || connection.status !== 'waiting_for_test_call') throw new Error('Choose the waiting-for-test state first.');
  const created = Date.now() - 110_000;
  const payload = {
    callId: id('c1'), workspaceId: id('a1'), channelId: CHANNEL_ONE,
    creationTime: new Date(created).toISOString(), status: 1, type: 2,
    callerNumber: '+966500000000', calleeNumber: '+966500000001', contactId: id('d1'), contactNumber: '+966500000001',
    pickupTime: new Date(created + 8_360).toISOString(), hangupTime: new Date(created + 110_360).toISOString(), callLength: '00:01:42',
    userId: AGENT_ONE, userName: 'Test Agent', aiAgentId: null,
    recordingUrl: 'https://recordings.example.invalid/fake-call.mp3',
    transcription: { text: 'ألو. معك وكيل تجريبي من شركة تجريبية.', words: [
      { text: 'ألو', start: 0.5, end: 0.8, type: 'word', speaker: 'speaker_1', role: 'Customer' },
      { text: '.', start: 0.8, end: 0.9, type: 'punctuation', speaker: 'speaker_1', role: 'Customer' },
      { text: 'معك', start: 1.0, end: 1.3, type: 'word', speaker: 'speaker_0', role: 'Agent' },
      { text: 'وكيل', start: 1.3, end: 1.6, type: 'word', speaker: 'speaker_0', role: 'Agent' },
    ] },
    summary: '### الغرض\n∙ متابعة طلب تجريبي\n### النتيجة\n∙ طلب العميل موعدًا', sentiment: 2,
    evaluationCriteriaResult: [{ id: 'criterion-1', dataType: 'Boolean', description: 'Agent introduced the company', value: 'true', rationale: 'Fake rationale' }],
  };
  const raw = JSON.stringify(payload);
  const signingKey = store.getSigningKey(CHANNEL_ONE) ?? SIGNING_KEY;
  const response = await handler(new Request(`https://fake1.supabase.co/functions/v1/hatif-call/${CONNECTION}/${store.getWebhookSecret()}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Voxa-Signature': await signature(raw, signingKey) }, body: raw,
  }));
  const answer = await response.json() as { received?: boolean; id?: string };
  if (!response.ok || !answer.received || !answer.id) throw new Error('The synthetic Hatif delivery was not ingested.');
}

const originalFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, window.location.origin);
  if (url.origin !== window.location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/functions/')) throw new Error('Synthetic Calling preview blocks provider, API and database requests.');
  return originalFetch(input, init);
};

function previewRole(): PreviewRole {
  const role = params.get('role');
  return role === 'manager' || role === 'viewer' || role === 'mapper' ? role : 'owner';
}

function configure(role: PreviewRole, language: 'ar' | 'en') {
  const allowed = role !== 'viewer';
  const profiles = users.map((_user, index) => ({ id: id(100 + index), label_ar: 'معاينة', label_en: 'Preview', is_admin: false, is_system: false, model_permissions: [], page_access: { settings_calling: allowed }, created_at: ago(60_000), updated_at: ago(60_000) } as Profile));
  const fullUsers = users.map((user, index) => ({ ...user, profile_id: id(100 + index), role_assignments: [], created_at: ago(60_000), updated_at: ago(60_000) } as User));
  const permissions: Record<string, GrantScope> = role === 'owner' ? { 'calls.connection_manage': 'all', 'calls.agents_map': 'all', 'calls.contact_sync_manage': 'all', 'calls.transcription_manage': 'all' } : role === 'manager' ? { 'calls.connection_manage': 'all', 'calls.contact_sync_manage': 'all', 'calls.transcription_manage': 'all' } : role === 'mapper' ? { 'calls.agents_map': 'all' } : {};
  const me: MyAccess = { user_id: allowed ? users[0]!.id : users[3]!.id, is_owner: false, kinds: [], model_grants: [], workspaces: [{ id: id(20), kind: 'technical', name_en: 'Technical', name_ar: 'التقنية', member: true, can_configure: false, permissions }] };
  useAccessStore.setState({ me, status: 'ready', error: '' });
  useAppStore.setState({ initialized: true, configFromDevice: false, currentUserId: me.user_id, language, users: fullUsers, profiles });
  void i18n.changeLanguage(language);
}

function PreviewShell() {
  const initialRole: PreviewRole = previewRole();
  const [state, setState] = useState<PreviewState>(initialState);
  const [role, setRole] = useState<PreviewRole>(initialRole);
  const [language, setLanguage] = useState<'ar' | 'en'>(params.get('lang') === 'en' ? 'en' : 'ar');
  const [switches, setSwitches] = useState(params.get('switches') !== 'off');
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const navigate = useNavigate();
  const ar = language === 'ar';

  useEffect(() => { configure(role, language); document.documentElement.dir = ar ? 'rtl' : 'ltr'; document.documentElement.lang = language; }, [role, language, ar]);
  useEffect(() => {
    if (state !== 'staff') return undefined;
    const timer = window.setTimeout(() => { void deliverTestCall().catch(caught => setError(caught instanceof Error ? caught.message : String(caught))); }, 350);
    return () => window.clearTimeout(timer);
  }, [state, revision]);

  const share = (key: string, value: string) => { const url = new URL(window.location.href); url.searchParams.set(key, value); window.history.replaceState(null, '', url); };
  const chooseState = (next: PreviewState) => { store.reset(next); setState(next); setRevision(value => value + 1); setNotice(''); setError(''); share('state', next); };
  const chooseRole = (next: PreviewRole) => { setRole(next); share('role', next); };
  const chooseLanguage = (next: 'ar' | 'en') => { setLanguage(next); share('lang', next); };
  const toggleSwitches = () => { const next = !switches; setSwitches(next); setPreviewService(PATH, next); share('switches', next ? 'on' : 'off'); };
  const simulate = async () => {
    setBusy(true); setError(''); setNotice('');
    try {
      if (store.getConnection()?.provider === 'maqsam') {
        store.importMaqsam();
        setNotice(ar ? 'استورد التطبيق مكالمة تجريبية جديدة من الذاكرة. سيتحول القسم إلى الأخضر عند القراءة التالية.' : 'A new sample call was imported from memory. The wizard will turn green on its next read.');
      } else {
        await deliverTestCall();
        setNotice(ar ? 'قُبلت الحمولة التجريبية عبر معالج Hatif الفعلي. سيتحول القسم إلى الأخضر عند القراءة التالية.' : 'The synthetic payload was accepted by the real Hatif handler. The wizard will turn green on its next read.');
      }
    }
    catch (caught) { setError(caught instanceof Error ? caught.message : String(caught)); }
    finally { setBusy(false); }
  };
  const chip = 'min-h-9 shrink-0 rounded-full border border-chocolate/30 px-3 py-1.5 text-xs font-semibold disabled:opacity-50';
  const activeChip = 'bg-white text-chocolate';
  const waiting = store.getConnection()?.status === 'waiting_for_test_call';
  return <div dir={ar ? 'rtl' : 'ltr'} className="min-h-screen bg-cream text-chocolate">
    <header className="bg-charcoal px-4 py-4 text-white md:px-6">
      <div className="mx-auto max-w-7xl space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <PhoneCall size={20} aria-hidden="true" />
          <strong className="text-sm">{ar ? 'معاينة محلية · بيانات تجريبية · لا اتصال خارجي' : 'LOCAL PREVIEW · SAMPLE DATA · NO PROVIDER OR DATABASE TRAFFIC'}</strong>
          <span className="ms-auto flex flex-wrap gap-2">
            <button type="button" className={chip} onClick={() => chooseLanguage(ar ? 'en' : 'ar')}>العربية / English</button>
            <button type="button" className={chip} onClick={toggleSwitches}>{ar ? 'الخدمة:' : 'Switches:'} {switches ? (ar ? 'مفعّلة' : 'on') : (ar ? 'متوقفة' : 'off')}</button>
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2" aria-label={ar ? 'الدور' : 'Preview role'}>
          <span className="text-xs">{ar ? 'الدور' : 'Role'}</span>
          {(['owner', 'manager', 'viewer', 'mapper'] as const).map(value => <button type="button" key={value} aria-pressed={role === value} className={`${chip} ${role === value ? activeChip : ''}`} onClick={() => chooseRole(value)}>{value === 'owner' ? (ar ? 'كل صلاحيات الاتصال' : 'All Calling permissions') : value === 'manager' ? (ar ? 'إدارة الربط فقط' : 'Connection only') : value === 'viewer' ? (ar ? 'مشاهد · مرفوض' : 'Viewer · refused') : (ar ? 'ربط الموظفين فقط' : 'Mapper only')}</button>)}
          {switches && (role === 'owner' || role === 'manager') && <button type="button" className={chip} onClick={() => navigate('/settings/calling')}>{ar ? 'إعدادات الاتصال' : 'Calling settings'}</button>}
        </div>
        <div className="flex gap-2 overflow-x-auto pb-1" aria-label={ar ? 'حالة المعاينة' : 'Preview state'}>
          {STATE_DEFINITIONS.map(([value, en, arabic]) => <button type="button" key={value} aria-pressed={state === value} className={`${chip} ${state === value ? activeChip : ''}`} onClick={() => chooseState(value)}>{ar ? arabic : en}</button>)}
        </div>
      </div>
    </header>
    <CallingHealthBanner key={revision} />
    <main className="mx-auto max-w-7xl px-4 py-5 md:px-6">
      <div className="mb-5 rounded-2xl border border-sand/30 bg-cream p-4">
        <p className="text-sm leading-relaxed">{ar ? 'هذه الشاشة الفعلية مع ذاكرة محلية فقط. يوقّع زر هاتف الحمولة الكاملة ويمررها عبر المعالج الفعلي؛ ويحاكي زر مقسم استيراد مكالمة جديدة، بلا شبكة.' : 'This is the real page backed only by memory. Hatif signs and delivers the full payload through its real handler; Maqsam simulates importing a new call, without network traffic. Preview polling is accelerated.'}</p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button type="button" disabled={busy || !switches || (role !== 'owner' && role !== 'manager') || !waiting} onClick={() => void simulate()} className="min-h-11 rounded-xl bg-copper px-4 text-sm font-bold text-white disabled:opacity-50">{busy ? (ar ? 'جارٍ تسليم الحمولة…' : 'Delivering payload…') : store.getConnection()?.provider === 'maqsam' ? (ar ? 'محاكاة استيراد مكالمة جديدة' : 'Simulate a new call import') : (ar ? 'محاكاة أول مكالمة تجريبية' : 'Simulate the first test call')}</button>
          <span className="text-xs">{ar ? 'المعرف والسر ومفاتيح القنوات: أي قيم تجريبية صالحة شكلياً.' : 'Use any syntactically valid sample ID, secret and channel keys.'}</span>
        </div>
        {notice && <p className="mt-3 text-sm" style={{ color: '#2F5634' }} role="status">{notice}</p>}
        {error && <p className="mt-3 text-sm" style={{ color: '#8E2F22' }} role="alert">{error}</p>}
      </div>
      <Routes key={revision}>
        <Route path="/settings/calling" element={<RequireConfigAccess pageId="settings_calling"><CallingRoute pollIntervalMs={250} /></RequireConfigAccess>} />
        <Route path="*" element={<section className="rounded-2xl border border-sand/30 bg-white p-6"><h1 className="text-xl font-bold">{!switches ? (ar ? 'الخدمة متوقفة' : 'Calling service is off') : (ar ? 'الوصول مرفوض' : 'Access refused')}</h1><p className="mt-2 text-sm">{!switches ? (ar ? 'أُخفيت صفحة الاتصال ومدخل التنقل لأن الخدمة متوقفة.' : 'The Calling page and preview navigation entry are hidden because the service is off.') : (ar ? 'لا يحمل هذا الدور calls.connection_manage. أعاد مسار الصفحة الفعلي توجيهه إلى هنا.' : 'This role does not have calls.connection_manage. The real page guard redirected here.')}</p></section>} />
      </Routes>
    </main>
  </div>;
}

configure(previewRole(), params.get('lang') === 'en' ? 'en' : 'ar');
createRoot(document.getElementById('root')!).render(<React.StrictMode><MemoryRouter initialEntries={['/settings/calling']}><PreviewShell /></MemoryRouter></React.StrictMode>);

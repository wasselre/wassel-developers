import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { Phone } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useHas } from '@/lib/access/useAccess';
import { usePolled } from '@/lib/whatsappLine/usePolled';
import { serviceOn } from '@/lib/services';
import { agentsRequest, connectionRequest, readAppUsers, readCallingHealth } from './api';
import CallingSettingsPanel from './CallingSettingsPanel';
import ConnectionOverview from './ConnectionOverview';
import ConnectionWizard from './ConnectionWizard';
import StaffMapping from './StaffMapping';
import HatifOnboarding from './HatifOnboarding';
import { ONBOARDING_PATH } from './onboardingApi';
import { callingHealthText } from './health';
import { initialWizard, wizardReducer } from './wizard';
import type { AppUser, CallingAgent, CallingAgentsView, CallingConnection, CallingHealthRow } from './types';

export default function CallingPage({ pollIntervalMs }: { pollIntervalMs?: number } = {}) {
  const isAr = useAppStore(state => state.language) === 'ar';
  const canManage = useHas('technical', 'calls.connection_manage');
  const canMap = useHas('technical', 'calls.agents_map');
  const canContactSync = useHas('technical', 'calls.contact_sync_manage');
  const canTranscribe = useHas('technical', 'calls.transcription_manage');
  const canOnboard = [useHas('technical', 'calls.connection_manage.hatif_register'), useHas('technical', 'calls.connection_manage.hatif_plan'),
    useHas('technical', 'calls.connection_manage.hatif_number'), useHas('technical', 'calls.connection_manage.hatif_contract')].some(Boolean);
  const onboardingOn = serviceOn(ONBOARDING_PATH) && canManage && canOnboard;
  const [onboardingActive, setOnboardingActive] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  // Once per page: the onboarding saved the key into a new Hatif connection, so read it for the wizard's webhook step.
  const webhookReached = useRef(false);
  const reloadConnection = useCallback(() => {
    if (webhookReached.current) return;
    webhookReached.current = true;
    setReloadKey(key => key + 1);
  }, []);
  const [wizard, dispatch] = useReducer(wizardReducer, initialWizard);
  const [agentsView, setAgentsView] = useState<CallingAgentsView | null>(null);
  const [users, setUsers] = useState<AppUser[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [health] = usePolled<CallingHealthRow[]>(readCallingHealth, [], canManage, 'calling-page-health');

  useEffect(() => {
    let live = true;
    if (reloadKey === 0) setLoaded(false);
    setError('');
    void (async () => {
      if (canManage) {
        const rows: CallingConnection[] = await connectionRequest('status');
        if (live) dispatch({ type: 'HYDRATE', connection: rows[0] ?? null });
      } else {
        const rows: CallingAgentsView[] = await agentsRequest('agents_status');
        if (live) setAgentsView(rows[0] ?? null);
      }
      if (live) setLoaded(true);
    })().catch(() => { if (live) { setError(isAr ? 'تعذر قراءة ربط الهاتف. أعد تحميل الصفحة.' : 'The phone connection could not be read. Reload the page.'); setLoaded(true); } });
    return () => { live = false; };
  }, [canManage, isAr, reloadKey]);
  useEffect(() => {
    if (!canMap) { setUsers([]); return; }
    let live = true;
    void readAppUsers().then(rows => { if (live) setUsers(rows); }).catch(() => undefined);
    return () => { live = false; };
  }, [canMap]);

  const action = async (name: 'pause' | 'resume' | 'archive') => {
    if (!wizard.connection) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const next = (await connectionRequest(name, { connection_id: wizard.connection.id }))[0] ?? null;
      if (name === 'archive' || !next) dispatch({ type: 'RESET' });
      else dispatch({ type: 'HYDRATE', connection: next });
    } catch { setError(isAr ? 'لم تكتمل العملية. حاول مرة أخرى.' : 'The action did not complete. Try again.'); }
    finally { setBusy(false); }
  };
  const refresh = async () => {
    if (!wizard.connection) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const channels = await connectionRequest('list_channels', { connection_id: wizard.connection.id });
      const staff = await connectionRequest('list_agents', { connection_id: wizard.connection.id });
      const next = staff[0] ?? channels[0];
      if (next) dispatch({ type: 'CONNECTION', connection: next });
      setNotice(isAr ? 'حُدّثت القنوات والموظفون من المزود.' : 'Channels and staff were refreshed from the provider.');
    } catch { setError(isAr ? 'تعذر تحديث القنوات والموظفين. راجع الربط وحاول مرة أخرى.' : 'Channels and staff could not be refreshed. Review the connection and try again.'); }
    finally { setBusy(false); }
  };
  const mapAgent = async (agent: CallingAgent, userId: string, method: 'manual' | 'name_confirmed'): Promise<boolean> => {
    const connectionId = canManage ? wizard.connection?.id : agentsView?.id;
    if (!connectionId) return false;
    setError('');
    try {
      const next = (await agentsRequest('map_agent', { connection_id: connectionId, provider_user_id: agent.provider_user_id, user_id: userId, mapped_by: method }))[0];
      if (!next) return false;
      if (canManage && wizard.connection) dispatch({ type: 'CONNECTION', connection: { ...wizard.connection, agents: next.agents, name_proposals: next.name_proposals } });
      else setAgentsView(next);
      return true;
    } catch { setError(isAr ? 'لم يُحفظ ربط الموظف. راجع الصلاحية وحاول مرة أخرى.' : 'The staff link was not saved. Check permission and retry.'); return false; }
  };

  const connection = wizard.connection;
  const healthProblem = connection ? health.find(row => row.connection_id === connection.id || row.connection_id === `calling:${connection.id}`) : undefined;
  const unhealthy = healthProblem?.health_status === 'error' || healthProblem?.health_status === 'stale';
  const overview = connection && <ConnectionOverview connection={connection} isAr={isAr} busy={busy} onAction={action} onRefresh={refresh} onConnection={next => dispatch({ type: 'CONNECTION', connection: next })} />;
  const setupWizard = connection?.status !== 'paused' && !(wizard.step === 'live' && unhealthy) && <ConnectionWizard state={wizard} dispatch={dispatch} isAr={isAr} pollIntervalMs={pollIntervalMs} />;

  return (
    <div className="max-w-4xl space-y-6" dir={isAr ? 'rtl' : 'ltr'}>
      <div className="flex items-start gap-4">
        <div className="w-12 h-12 rounded-2xl bg-cream flex items-center justify-center shrink-0"><Phone size={24} aria-hidden="true" className="text-gold" /></div>
        <div>
          <h1 className="text-2xl md:text-[28px] font-bold text-chocolate">{isAr ? 'الاتصال' : 'Calling'}</h1>
          <p className="text-sm text-chocolate mt-1">{canManage ? (isAr ? 'اربط هاتف أو مقسم لتصل المكالمات والتسجيلات إلى سجلات العملاء.' : 'Connect Hatif or Maqsam to bring calls and recordings into client records.') : (isAr ? 'اربط موظفي الهاتف بمستخدمي التطبيق.' : 'Link provider staff to app users.')}</p>
        </div>
      </div>
      {canManage && <aside className="rounded-2xl border border-sand/30 bg-cream p-4">
        <h2 className="text-base font-bold text-charcoal">{isAr ? 'التطبيق لا يرن' : 'The app does not ring'}</h2>
        <p className="text-sm text-chocolate mt-1 leading-relaxed">{isAr ? 'يتم الرد على المكالمات في تطبيق الهاتف الخاص بالمزود كالمعتاد. تعرض مزامنة جهات الاتصال أسماء العملاء هناك، بينما يحفظ وصّل المكالمات والتسجيلات في سجلاته.' : 'Calls are answered in the provider’s own phone app as usual. Contact sync shows client names there, while Wassel saves the calls and recordings in its records.'}</p>
      </aside>}
      {!loaded && <p className="text-sm text-chocolate">{isAr ? 'جارٍ قراءة الربط…' : 'Reading the connection…'}</p>}
      {loaded && !canManage && (agentsView ? <StaffMapping connection={agentsView} users={users} canMap={canMap} isAr={isAr} onMap={mapAgent} /> : !error && <p className="text-sm text-chocolate">{isAr ? 'لا يوجد موظفو هاتف للربط بعد.' : 'There are no provider staff to link yet.'}</p>)}
      {loaded && canManage && <>
        {unhealthy && healthProblem && <div role="alert" className="rounded-2xl border p-5" style={{ borderColor: '#8E2F22', backgroundColor: '#F6DED8', color: '#8E2F22' }}>
          <h2 className="text-base font-bold">{isAr ? 'الربط يحتاج إلى مراجعة' : 'The connection needs attention'}</h2>
          <p className="text-sm mt-2">{callingHealthText(healthProblem, isAr)}</p>
        </div>}
        {onboardingOn && <HatifOnboarding isAr={isAr} onReachedWebhook={reloadConnection} onActive={setOnboardingActive} pollMs={pollIntervalMs} />}
        {!(onboardingOn && onboardingActive) && <>
          {connection && !['live', 'paused'].includes(connection.status) && setupWizard}
          {overview}
          {(!connection || ['live', 'paused'].includes(connection.status)) && setupWizard}
        </>}
        {connection?.status === 'paused' && <section className="rounded-2xl border border-sand/30 bg-white p-5"><p className="text-base text-chocolate">{isAr ? 'استأنف الربط من الأعلى عندما تكون جاهزاً. سيطلب التطبيق مكالمة تجريبية جديدة.' : 'Resume from above when ready. The app will ask for a new test call.'}</p></section>}
        {connection && <StaffMapping connection={connection} users={users} canMap={canMap} isAr={isAr} onMap={mapAgent} />}
        <CallingSettingsPanel isAr={isAr} canContactSync={canContactSync} canTranscribe={canTranscribe} provider={connection?.provider ?? null} />
      </>}
      {notice && <p role="status" className="rounded-xl p-4 text-sm" style={{ color: '#2F5634', backgroundColor: '#E2ECDF' }}>{notice}</p>}
      {error && <p role="alert" className="rounded-xl p-4 text-sm" style={{ color: '#8E2F22', backgroundColor: '#F6DED8' }}>{error}</p>}
    </div>
  );
}

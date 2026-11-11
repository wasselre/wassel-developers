import { useEffect, useReducer, useState } from 'react';
import { Phone } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useHas } from '@/lib/access/useAccess';
import { connectionRequest, readAppUsers } from './api';
import CallingSettingsPanel from './CallingSettingsPanel';
import ConnectionOverview from './ConnectionOverview';
import ConnectionWizard from './ConnectionWizard';
import StaffMapping from './StaffMapping';
import { initialWizard, wizardReducer } from './wizard';
import type { AppUser, CallingAgent } from './types';

export default function CallingPage({ pollIntervalMs }: { pollIntervalMs?: number } = {}) {
  const isAr = useAppStore(state => state.language) === 'ar';
  const canMap = useHas('technical', 'calls.agents_map');
  const canContactSync = useHas('technical', 'calls.contact_sync_manage');
  const canTranscribe = useHas('technical', 'calls.transcription_manage');
  const [wizard, dispatch] = useReducer(wizardReducer, initialWizard);
  const [users, setUsers] = useState<AppUser[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Add the editions useModule('calling') visibility gate when that helper lands; it is absent on this branch.

  useEffect(() => {
    let live = true;
    void connectionRequest('status').then(rows => { if (live) { dispatch({ type: 'HYDRATE', connection: rows[0] ?? null }); setLoaded(true); } })
      .catch(() => { if (live) { setError(isAr ? 'تعذر قراءة ربط الهاتف. أعد تحميل الصفحة.' : 'The phone connection could not be read. Reload the page.'); setLoaded(true); } });
    return () => { live = false; };
  }, []);
  useEffect(() => {
    if (!canMap) { setUsers([]); return; }
    let live = true;
    void readAppUsers().then(rows => { if (live) setUsers(rows); }).catch(() => undefined);
    return () => { live = false; };
  }, [canMap]);

  const action = async (name: 'pause' | 'resume' | 'archive' | 'rotate_webhook_secret') => {
    if (!wizard.connection) return;
    setBusy(true); setError('');
    try {
      const next = (await connectionRequest(name, { connection_id: wizard.connection.id }))[0] ?? null;
      if (name === 'archive' || !next) dispatch({ type: 'RESET' });
      else dispatch({ type: 'HYDRATE', connection: next });
    } catch { setError(isAr ? 'لم تكتمل العملية. حاول مرة أخرى.' : 'The action did not complete. Try again.'); }
    finally { setBusy(false); }
  };
  const mapAgent = async (agent: CallingAgent, userId: string, method: 'manual' | 'name_confirmed') => {
    if (!wizard.connection) return;
    setError('');
    try {
      const next = (await connectionRequest('map_agent', { connection_id: wizard.connection.id, provider_user_id: agent.provider_user_id, user_id: userId, mapped_by: method }))[0];
      if (next) dispatch({ type: 'CONNECTION', connection: next });
    } catch { setError(isAr ? 'لم يُحفظ ربط الموظف. راجع الصلاحية وحاول مرة أخرى.' : 'The staff link was not saved. Check permission and retry.'); }
  };

  return (
    <div className="max-w-4xl space-y-6" dir={isAr ? 'rtl' : 'ltr'}>
      <div className="flex items-start gap-4">
        <div className="w-12 h-12 rounded-2xl bg-cream flex items-center justify-center shrink-0"><Phone size={24} aria-hidden="true" className="text-gold" /></div>
        <div>
          <h1 className="text-2xl md:text-[28px] font-bold text-chocolate">{isAr ? 'الاتصال' : 'Calling'}</h1>
          <p className="text-sm text-chocolate mt-1">{isAr ? 'اربط هاتف أو مقسم لتصل المكالمات والتسجيلات إلى سجلات العملاء.' : 'Connect Hatif or Maqsam to bring calls and recordings into client records.'}</p>
        </div>
      </div>
      <aside className="rounded-2xl border border-sand/30 bg-cream p-4">
        <h2 className="text-base font-bold text-charcoal">{isAr ? 'التطبيق لا يرن' : 'The app does not ring'}</h2>
        <p className="text-sm text-chocolate mt-1 leading-relaxed">{isAr ? 'يتم الرد على المكالمات في تطبيق الهاتف الخاص بالمزود كالمعتاد. تعرض مزامنة جهات الاتصال أسماء العملاء هناك، بينما يحفظ وصّل المكالمات والتسجيلات في سجلاته.' : 'Calls are answered in the provider’s own phone app as usual. Contact sync shows client names there, while Wassel saves the calls and recordings in its records.'}</p>
      </aside>
      {!loaded && <p className="text-sm text-chocolate">{isAr ? 'جارٍ قراءة الربط…' : 'Reading the connection…'}</p>}
      {loaded && <>
        {wizard.connection && <ConnectionOverview connection={wizard.connection} isAr={isAr} busy={busy} onAction={action} />}
        {wizard.connection?.status !== 'paused' && <ConnectionWizard state={wizard} dispatch={dispatch} isAr={isAr} pollIntervalMs={pollIntervalMs} />}
        {wizard.connection?.status === 'paused' && <section className="rounded-2xl border border-sand/30 bg-white p-5"><p className="text-base text-chocolate">{isAr ? 'استأنف الربط من الأعلى عندما تكون جاهزاً. سيطلب التطبيق مكالمة تجريبية جديدة.' : 'Resume from above when ready. The app will ask for a new test call.'}</p></section>}
        {wizard.connection && <StaffMapping connection={wizard.connection} users={users} canMap={canMap} isAr={isAr} onMap={mapAgent} />}
        <CallingSettingsPanel isAr={isAr} canContactSync={canContactSync} canTranscribe={canTranscribe} />
      </>}
      {error && <p role="alert" className="rounded-xl p-4 text-sm" style={{ color: '#8E2F22', backgroundColor: '#F6DED8' }}>{error}</p>}
    </div>
  );
}

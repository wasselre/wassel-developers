import { rowsById } from '@/lib/records/largeCollections';
import { useClientListClock } from '@/pages/Clients/lib/useClientListClock';
import { useCollectionPagination } from '@/lib/records/useCollectionPagination';
import CollectionPager from '@/components/ui/CollectionPager';
import { loadSalesPolicy } from '@/lib/alkhoyoolSales/client';
import { Fragment, lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowUpRight, Phone, MessageCircle, CalendarDays, Inbox, Plus, History } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useCanAccessPage } from '@/hooks/usePermission';
import { buildFollowupTasks, buildWaitingTasks, byCallSlot, byPriority, isWaitingForCustomer, priorityTier, tasksForRep, type FollowupTask } from './lib/myWork';
import FollowupTaskCard from './components/FollowupTaskCard';
import AllFollowupsList from './components/AllFollowupsList';
import { matchesNameOrPhone } from './lib/salesClientFilters';
import { ALL_KINDS, callKind, kindTabs, whatsappKind } from './lib/taskKinds';
import CallsSection from './components/CallsSection';
import ObligationsPanel from './components/ObligationCard';
import QualityCorrections from './components/QualityCorrections';
import DutyLine from './components/DutyLine';
import { useClientWhatsApp } from '@/pages/Clients/lib/useClientWhatsApp';
import './workQueueTabs.css';
const TaskChatModal = lazy(() => import('./components/TaskChatModal'));

type Lane = 'calls' | 'whatsapp' | 'appointments' | 'all';
const idOf = (v: unknown): string => String(Array.isArray(v) ? v[0] ?? '' : v ?? '');
/** `simple`: a field rep's My Work — their own tasks only, no team switch; New client is in Tools. */
export default function AlkhoyoolMyWork({ simple = false }: { simple?: boolean } = {}) {
    const { models, records, users, currentUserId, language, initialized } = useAppStore();
    const isAr = language === 'ar';
    const navigate = useNavigate();
    const canOverview = useCanAccessPage('sw_overview');
    const { openWhatsApp, whatsAppModals } = useClientWhatsApp();
    const [taskPopup, setTaskPopup] = useState<string | null>(null);
    const [lane, setLaneState] = useState<Lane>('calls');
    // The kind tab inside the calls / WhatsApp lane (owner, 2026-10-18); a new lane starts on «All».
    const [kind, setKind] = useState<string>(ALL_KINDS);
    const setLane = (l: Lane) => { setLaneState(l); setKind(ALL_KINDS); };
    const [team, setTeam] = useState(false);
    const [search, setSearch] = useState('');
    const [hotLeadMinutes, setHotLeadMinutes] = useState(5);
    const [policyError, setPolicyError] = useState(false);
    useEffect(() => {
      let cancelled = false;
      void loadSalesPolicy(currentUserId ?? '').then(policy => {
        if (!cancelled) { setHotLeadMinutes(policy.hot_lead_minutes); setPolicyError(false); }
      }).catch(error => {
        console.error('[sales policy] could not load the configured response target', error);
        if (!cancelled) setPolicyError(true);
      });
      return () => { cancelled = true; };
    }, [currentUserId]);
    const now = useClientListClock();
    const rows = (name: string) => { const m = models.find(m => m.name === name); return m ? records[m.id] ?? [] : []; };
    const followups = rows('followups');
    const clients = rowsById(rows('clients'));
    const scope = (list: FollowupTask[]) => team && canOverview ? list : tasksForRep(list, currentUserId);
    const tasks = useMemo(() => scope(buildFollowupTasks(followups, clients, now)).filter(t => !isWaitingForCustomer(t)).sort(byPriority(now)), [followups, clients, now, team, canOverview, currentUserId]);
    const waiting = useMemo(() => scope(buildWaitingTasks(followups, clients, now)), [followups, clients, now, team, canOverview, currentUserId]);
    const rawTasks = rowsById(followups);
    // A WhatsApp task opens its follow-up popup (owner, 2026-10-18): the context first, then the
    // conversation on the number to answer on (TaskChatModal).
    const openTaskChat = (t: FollowupTask) => setTaskPopup(t.followupId);
    // The Calls section (top): calls to register, missed calls, clients who called about a task.
    const callWork = [...tasks, ...waiting].filter(t => t.callSlot).sort(byCallSlot);
    const buckets: Record<Exclude<Lane, 'appointments' | 'all'>, FollowupTask[]> = {
        calls: tasks.filter(t => t.channel === 'call' && !t.callSlot),
        // Replies and due messages keep their priority; waiting messages stay
        // visible in the same tab, including those scheduled for a future day.
        whatsapp: [...tasks, ...waiting].filter(t => t.channel === 'whatsapp' && !t.callSlot),
    };
    const appointments = rows('appointments').filter(r => (team && canOverview || idOf(r.data.sales_rep) === currentUserId || clients.get(idOf(r.data.client_id))?.data.client_owner === currentUserId)
        && !['completed', 'cancelled'].includes(String(r.data.appointment_status))).sort((a, b) => String(a.data.appointment_date).localeCompare(String(b.data.appointment_date)));
    const lanes = [
        { id: 'calls', en: 'Call tasks', ar: 'مهام الاتصال', icon: Phone, count: buckets.calls.length },
        { id: 'whatsapp', en: 'WhatsApp messages', ar: 'رسائل واتساب', icon: MessageCircle, count: buckets.whatsapp.length },
        { id: 'appointments', en: 'Appointments', ar: 'المواعيد', icon: CalendarDays, count: appointments.length },
        // Every follow-up, past, current and upcoming, searchable and filterable (owner, 2026-10-13).
        { id: 'all', en: 'All follow-ups', ar: 'كل المتابعات', icon: History, count: followups.length },
    ] as const;
    // Same rule as the Clients page: 05…, 9665…, +9665… and Arabic digits all find the client.
    const matchesSearch = (name: unknown, phone: unknown = '') => matchesNameOrPhone(name == null ? null : String(name), phone == null ? null : String(phone), search);
    const kindOf = lane === 'whatsapp' ? whatsappKind : callKind;
    const laneTasks = lane === 'appointments' || lane === 'all' ? [] : buckets[lane].filter(t => matchesSearch(t.clientName, t.phone));
    const kinds = kindTabs(laneTasks, kindOf);
    // A kind that emptied (its last task done, or the search hides it) falls back to «All».
    const activeKind = kinds.some(k => k.key === kind) ? kind : ALL_KINDS;
    const visible = activeKind === ALL_KINDS ? laneTasks : laneTasks.filter(t => kindOf(t).key === activeKind);
    const visibleAppointments = appointments.filter(r => {
        const client = clients.get(idOf(r.data.client_id));
        return matchesSearch(r.data.client_name ?? client?.data.client_name, client?.data.phone_number);
    });
    const workPage = useCollectionPagination(visible, JSON.stringify([lane, activeKind, team, search, currentUserId, isAr]));
    const appointmentPage = useCollectionPagination(visibleAppointments, JSON.stringify([lane, team, search, currentUserId, isAr]));
    if (!initialized)
        return <p role="status">{isAr ? 'جارٍ تحميل العمل…' : 'Loading your work…'}</p>;
    if (!models.some(m => m.name === 'followups'))
        return <p className="alk-notice">{isAr ? 'بيانات المتابعات غير متاحة لهذا الحساب.' : 'Follow-up data is unavailable for this account.'}</p>;
    return <div className="alk-work">
      {policyError && <p role="alert" className="alk-notice">{isAr ? 'تعذر تحميل هدف سرعة الاستجابة. الأوقات المعروضة مؤقتة حتى استعادة الإعدادات.' : 'The response target could not be loaded. Displayed timings are provisional until settings recover.'}</p>}
    {/* The duty roster: which duties I hold right now. */}
    <DutyLine isAr={isAr}/>
    <div className="alk-toolbar"><input aria-label={isAr ? 'بحث في العمل' : 'Search work'} placeholder={isAr ? 'ابحث باسم العميل أو رقمه' : 'Find a client or phone number'} value={search} onChange={e => setSearch(e.target.value)}/>{canOverview && !simple && <label><input type="checkbox" checked={team} onChange={e => setTeam(e.target.checked)}/>{isAr ? 'الفريق' : 'Team work'}</label>}{!simple && <button className="alk-button" onClick={() => navigate('/model/clients/new')}><Plus size={16}/>{isAr ? 'عميل جديد' : 'New client'}</button>}</div>
    {/* Incoming and missed calls come first (owner, 2026-10-13). */}
    <CallsSection tasks={callWork.filter(t => matchesSearch(t.clientName, t.phone))} rawTasks={rawTasks} now={now} isAr={isAr} hotLeadMinutes={hotLeadMinutes} returnTo="/sales-workspace/work-queue" navigate={navigate} onWhatsApp={(id, phone) => id && openWhatsApp(id, phone)}/>
    {/* Level Zero: customer messages waiting for a reply. */}
    <ObligationsPanel isAr={isAr} all={team && canOverview} search={search} navigate={navigate} onWhatsApp={openWhatsApp}/>
    {/* Level Zero phase 5: corrections from the employee's own quality reviews. */}
    <QualityCorrections isAr={isAr}/>
    <nav className="alk-work-tabs" aria-label={isAr ? 'أقسام العمل' : 'Work categories'}>{lanes.map(l => <button type="button" key={l.id} aria-current={lane === l.id ? 'page' : undefined} className={lane === l.id ? 'active' : ''} onClick={() => setLane(l.id)}><l.icon size={17}/><span>{isAr ? l.ar : l.en}</span><b>{l.count}</b></button>)}</nav>
    <section aria-label={isAr ? lanes.find(l => l.id === lane)!.ar : lanes.find(l => l.id === lane)!.en}>
    {(lane === 'calls' || lane === 'whatsapp') && kinds.length > 2 && <div className="alk-af-when" role="group" aria-label={isAr ? 'نوع المهمة' : 'Task type'}>{kinds.map(k => <button type="button" key={k.key} aria-pressed={activeKind === k.key} className={activeKind === k.key ? 'active' : ''} onClick={() => setKind(k.key)}>{isAr ? k.ar : k.en}<b>{k.count}</b></button>)}</div>}
    {lane !== 'all' && <CollectionPager pagination={lane === 'appointments' ? appointmentPage : workPage} isAr={isAr} />}
    {lane === 'all' ? <AllFollowupsList followups={followups} clients={clients} users={users} now={now} search={search} isAr={isAr} navigate={navigate}/>
    : lane === 'appointments' ? <div className="alk-record-list">{visibleAppointments.length ? appointmentPage.items.map(r => <button key={r.id} onClick={() => navigate(`/model/appointments/${r.id}`)}><CalendarDays size={18}/><span><strong>{String(r.data.client_name ?? clients.get(idOf(r.data.client_id))?.data.client_name ?? '')}</strong><small>{new Date(String(r.data.appointment_date)).toLocaleString(isAr ? 'ar-SA' : 'en-GB', { timeZone: 'Asia/Riyadh' })}</small></span><span className="alk-chip">{String(r.data.appointment_status ?? 'scheduled')}</span><ArrowUpRight size={18}/></button>) : <Empty isAr={isAr}/>}</div>
            : <ul className="alk-task-list">{visible.length ? workPage.items.map(t => <Fragment key={t.followupId}>
      {rawTasks.get(t.followupId)?.data.initial_contact_satisfied === true && <li className="alk-notice">{isAr ? 'تم الرد على المكالمة الواردة — سجّل النتيجة، لا يلزم اتصال أول آخر.' : 'Inbound call answered — record its outcome. Another initial call is unnecessary.'}</li>}
      <FollowupTaskCard onOpenChat={openTaskChat} callback={!!rawTasks.get(t.followupId)?.data.missed_call_id} contactSatisfied={rawTasks.get(t.followupId)?.data.initial_contact_satisfied === true} hotLeadMinutes={hotLeadMinutes} task={t} tier={priorityTier(t, now)} isAr={isAr} returnTo="/sales-workspace/work-queue" navigate={navigate} onWhatsApp={(id, phone) => id && openWhatsApp(id, phone)}/>
    </Fragment>) : <li><Empty isAr={isAr}/></li>}</ul>}
    </section>
    {whatsAppModals}
    {taskPopup && <Suspense fallback={null}><TaskChatModal taskId={taskPopup} onClose={() => setTaskPopup(null)}/></Suspense>}
  </div>;
}
function Empty({ isAr }: {
    isAr: boolean;
}) { return <div className="alk-empty"><Inbox size={30}/><h3>{isAr ? 'لا يوجد عمل في هذه القائمة' : 'Nothing in this lane'}</h3><p>{isAr ? 'تظهر هنا الأعمال المتاحة لك عند وصولها.' : 'Work available to you will appear here as it arrives.'}</p></div>; }

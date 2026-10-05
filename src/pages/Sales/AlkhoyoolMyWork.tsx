import { loadSalesSettings } from '@/lib/alkhoyoolSales/client';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowUpRight, PhoneIncoming, MessageCircle, CalendarDays, Clock3, Inbox, Plus } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useCanAccessPage } from '@/hooks/usePermission';
import { buildFollowupTasks, buildWaitingTasks, byPriority, isCustomerTurn, isWaitingForCustomer, priorityTier, tasksForRep, type FollowupTask } from './lib/myWork';
import { riyadhDay } from '@/lib/alkhoyoolSales/routing';
import FollowupTaskCard from './components/FollowupTaskCard';
import { useClientWhatsApp } from '@/pages/Clients/lib/useClientWhatsApp';
type Lane = 'all' | 'new' | 'replies' | 'callbacks' | 'overdue' | 'waiting' | 'appointments';
const idOf = (v: unknown): string => String(Array.isArray(v) ? v[0] ?? '' : v ?? '');
export default function AlkhoyoolMyWork() {
    const { models, records, currentUserId, language, initialized } = useAppStore();
    const isAr = language === 'ar';
    const navigate = useNavigate();
    const canOverview = useCanAccessPage('sw_overview');
    const { openWhatsApp, whatsAppModals } = useClientWhatsApp();
    const [lane, setLane] = useState<Lane>('all');
    const [team, setTeam] = useState(false);
    const [search, setSearch] = useState('');
    const [hotLeadMinutes, setHotLeadMinutes] = useState(5);
    useEffect(() => { void loadSalesSettings().then(s => setHotLeadMinutes(s.policy.hot_lead_minutes)).catch(() => { }); }, []);
    const now = Date.now();
    const rows = (name: string) => { const m = models.find(m => m.name === name); return m ? records[m.id] ?? [] : []; };
    const followups = rows('followups');
    const clients = new Map(rows('clients').map(r => [r.id, r]));
    const scope = (list: FollowupTask[]) => team && canOverview ? list : tasksForRep(list, currentUserId);
    const tasks = scope(buildFollowupTasks(followups, clients, now)).filter(t => !isWaitingForCustomer(t)).sort(byPriority(now));
    const waiting = scope(buildWaitingTasks(followups, clients, now));
    const rawTasks = new Map(followups.map(r => [r.id, r]));
    const buckets: Record<Exclude<Lane, 'appointments'>, FollowupTask[]> = {
        all: tasks,
        new: tasks.filter(t => t.firstCall && t.typeKey === 'appointment_booking_call' && !rawTasks.get(t.followupId)?.data.missed_call_id),
        replies: tasks.filter(isCustomerTurn),
        callbacks: tasks.filter(t => !!rawTasks.get(t.followupId)?.data.missed_call_id),
        overdue: tasks.filter(t => t.bucket === 'late'),
        waiting,
    };
    const appointments = rows('appointments').filter(r => (team && canOverview || idOf(r.data.sales_rep) === currentUserId || clients.get(idOf(r.data.client_id))?.data.client_owner === currentUserId)
        && !['completed', 'cancelled'].includes(String(r.data.appointment_status))).sort((a, b) => String(a.data.appointment_date).localeCompare(String(b.data.appointment_date)));
    const lanes = [
        { id: 'all', en: 'Due work', ar: 'العمل المستحق', icon: Inbox, count: tasks.length },
        { id: 'new', en: 'First contact', ar: 'التواصل الأول', icon: ArrowUpRight, count: buckets.new.length },
        { id: 'replies', en: 'Customer replies', ar: 'ردود العملاء', icon: MessageCircle, count: buckets.replies.length },
        { id: 'callbacks', en: 'Missed calls', ar: 'المكالمات الفائتة', icon: PhoneIncoming, count: buckets.callbacks.length },
        { id: 'overdue', en: 'Overdue', ar: 'المتأخر', icon: Clock3, count: buckets.overdue.length },
        { id: 'waiting', en: 'Waiting for customer', ar: 'بانتظار العميل', icon: MessageCircle, count: waiting.length },
        { id: 'appointments', en: 'Appointments & no-shows', ar: 'المواعيد وعدم الحضور', icon: CalendarDays, count: appointments.length },
    ] as const;
    const visible = useMemo(() => lane === 'appointments' ? [] : buckets[lane].filter(t => `${t.clientName} ${t.phone}`.toLowerCase().includes(search.toLowerCase())), [lane, search, tasks, waiting]);
    if (!initialized)
        return <p role="status">{isAr ? 'جارٍ تحميل العمل…' : 'Loading your work…'}</p>;
    if (!models.some(m => m.name === 'followups'))
        return <p className="alk-notice">{isAr ? 'بيانات المتابعات غير متاحة لهذا الحساب.' : 'Follow-up data is unavailable for this account.'}</p>;
    return <div className="alk-work">
    <div className="alk-work-heading"><div><p className="alk-eyebrow">{isAr ? 'خطوتك التالية' : 'YOUR NEXT MOVE'}</p><h2>{isAr ? 'كل تواصل، خطوة للأمام.' : 'Every conversation moves us forward.'}</h2><p>{isAr ? 'ابدأ بالعميل، وسجّل النتيجة. يتولى النظام الخطوة التالية.' : 'Start with the client. Record the outcome. The next action follows.'}</p></div><span className="alk-day">{riyadhDay(now)} · {isAr ? 'الرياض' : 'Riyadh'}</span></div>
    <div className="alk-toolbar"><input aria-label={isAr ? 'بحث في العمل' : 'Search work'} placeholder={isAr ? 'ابحث باسم العميل أو رقمه' : 'Find a client or phone number'} value={search} onChange={e => setSearch(e.target.value)}/>{canOverview && <label><input type="checkbox" checked={team} onChange={e => setTeam(e.target.checked)}/>{isAr ? 'الفريق' : 'Team work'}</label>}<button className="alk-button" onClick={() => navigate('/model/clients/new')}><Plus size={16}/>{isAr ? 'عميل جديد' : 'New client'}</button></div>
    <div className="alk-lanes" aria-label="Work categories">{lanes.map(l => <button key={l.id} className={lane === l.id ? 'active' : ''} onClick={() => setLane(l.id)}><l.icon size={17}/><span>{isAr ? l.ar : l.en}</span><b>{l.count}</b></button>)}</div>
    {lane === 'appointments' ? <div className="alk-record-list">{appointments.length ? appointments.map(r => <button key={r.id} onClick={() => navigate(`/model/appointments/${r.id}`)}><CalendarDays size={18}/><span><strong>{String(r.data.client_name ?? clients.get(idOf(r.data.client_id))?.data.client_name ?? '')}</strong><small>{new Date(String(r.data.appointment_date)).toLocaleString(isAr ? 'ar-SA' : 'en-GB', { timeZone: 'Asia/Riyadh' })}</small></span><span className="alk-chip">{String(r.data.appointment_status ?? 'scheduled')}</span><ArrowUpRight size={18}/></button>) : <Empty isAr={isAr}/>}</div>
            : <div className="alk-task-list">{visible.length ? visible.map(t => <div key={t.followupId}>
      {rawTasks.get(t.followupId)?.data.initial_contact_satisfied === true && <p className="alk-notice">{isAr ? 'تم الرد على المكالمة الواردة — سجّل النتيجة، لا يلزم اتصال أول آخر.' : 'Inbound call answered — record its outcome. Another initial call is unnecessary.'}</p>}
      <FollowupTaskCard callback={!!rawTasks.get(t.followupId)?.data.missed_call_id} contactSatisfied={rawTasks.get(t.followupId)?.data.initial_contact_satisfied === true} hotLeadMinutes={hotLeadMinutes} task={t} tier={priorityTier(t, now)} isAr={isAr} returnTo="/sales-workspace/work-queue" navigate={navigate} onWhatsApp={(id, phone) => id && openWhatsApp(id, phone)}/>
    </div>) : <Empty isAr={isAr}/>}</div>}
    {whatsAppModals}
  </div>;
}
function Empty({ isAr }: {
    isAr: boolean;
}) { return <div className="alk-empty"><Inbox size={30}/><h3>{isAr ? 'لا يوجد عمل في هذه القائمة' : 'Nothing in this lane'}</h3><p>{isAr ? 'تظهر هنا الأعمال المتاحة لك عند وصولها.' : 'Work available to you will appear here as it arrives.'}</p></div>; }

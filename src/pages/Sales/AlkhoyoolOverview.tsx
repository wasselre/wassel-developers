import { rowsById } from '@/lib/records/largeCollections';
import { useCollectionPagination } from '@/lib/records/useCollectionPagination';
import CollectionPager from '@/components/ui/CollectionPager';
import { lazy,Suspense,useEffect,useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowUpRight, BarChart3 } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { loadSalesSettings, salesRpc, type SalesSettings } from '@/lib/alkhoyoolSales/client';
import { riyadhDay } from '@/lib/alkhoyoolSales/routing';
import { followupDayBucket } from './lib/myWork';
import type { AppRecord } from '@/types';
import Modal from '@/components/ui/Modal';
import { HEALTH_LABELS, incompleteSince, loadResponseBoard, unhealthy, type ResponseBoard } from '@/lib/levelZero/responses';
import './levelZero.css';
import { openManyChatPopup } from '@/lib/manychatPopup';
const ProjectAgentSettings=lazy(()=>import('@/pages/Settings/WhatsAppAiPage'));
const LevelZeroBoard=lazy(()=>import('./LevelZeroBoard'));
interface DrillItem { key: string; title: string; sub: string; to?: string; manychatContactId?: string | null; clientId?: string | null }
interface Card { ar: string; en: string; records: AppRecord[]; formula: string; items?: DrillItem[]; count?: number }
const idOf = (v: unknown) => String(Array.isArray(v) ? v[0] ?? '' : v ?? '');
export default function AlkhoyoolOverview() {
    const { models, records, users, language, initialized, currentUserId } = useAppStore();
    const isAr = language === 'ar';
    const navigate = useNavigate();
    // Level Zero board (phase 5) next to the team pulse; ?view=level-zero opens it.
    const [params, setParams] = useSearchParams();
    const view = params.get('view') === 'level-zero' ? 'level-zero' : 'pulse';
    const [settings, setSettings] = useState<SalesSettings | null>(null);
    const [error, setError] = useState('');
    const [agentOpen,setAgentOpen]=useState(false);
    const [retrying, setRetrying] = useState(false);
    const [drill, setDrill] = useState<{
        title: string;
        rows: AppRecord[];
        items?: DrillItem[];
    } | null>(null);
    // Level Zero response engine: open obligations, late replies, callbacks and connection health.
    const [board, setBoard] = useState<ResponseBoard | null>(null);
    useEffect(() => {
        let cancelled = false;
        setSettings(null); setError('');
        void loadSalesSettings(currentUserId ?? '').then(value => {
            if (!cancelled) setSettings(value);
        }).catch(e => { if (!cancelled) setError(e.message); });
        return () => { cancelled = true; };
    }, [currentUserId]);
    useEffect(() => { void loadResponseBoard(true).then(setBoard).catch(() => setBoard(null)); }, []);
    const rows = (n: string) => { const m = models.find(m => m.name === n); return m ? records[m.id] ?? [] : []; };
    const clients = rows('clients');
    const followups = rows('followups');
    const open = followups.filter(r => !['completed', 'cancelled', 'skipped'].includes(String(r.data.followup_status ?? 'open')));
    // A quality review is about the employee, not the client: never the client's next action.
    const clientWork = open.filter(r => idOf(r.data.followup_type) !== 'quality_review');
    const actionable = open.filter(r => r.data.whatsapp_state !== 'message_sent_waiting_response');
    const today = settings?.working_day ?? riyadhDay();
    const appts = rows('appointments').filter(r => !['completed', 'cancelled'].includes(String(r.data.appointment_status)));
    const unansweredChats = rows('chats').filter(r => r.data.last_message_flow === 'in' && r.data.kind !== 'group' && !!idOf(r.data.client_link) && !['resolved', 'archived'].includes(String(r.data.status)));
    const coveredClients = new Set([...clientWork.map(t => idOf(t.data.client_id)), ...appts.filter(a => String(a.data.appointment_date).slice(0, 10) >= today).map(a => idOf(a.data.client_id))]);
    const followupsById = rowsById(followups);
    const noAction = clients.filter(c => !['مغلق ناجح', 'خاسر', 'غير مؤهل', 'يريد إيجار'].includes(String(c.data.client_stage)) && c.data.is_retired !== true && !coveredClients.has(c.id));
    const allocations = settings?.allocations.filter(a => a.working_day === today && (settings.policy.cancelled_tasks_count || followupsById.get(a.task_id)?.data.followup_status !== 'cancelled')) ?? [];
    const drillPage = useCollectionPagination(drill?.rows ?? [], JSON.stringify([drill?.title, isAr]));
    const overflowIds = new Set(allocations.filter(a => ['overflow', 'everyone_full'].includes(a.reason)).map(a => a.task_id));
    const allocatedTasks = new Map<string | null, Set<string>>();
    const allocationCounts = new Map<string | null, number>();
    for (const allocation of allocations) {
        let ids = allocatedTasks.get(allocation.agent_id);
        if (!ids) allocatedTasks.set(allocation.agent_id, ids = new Set());
        ids.add(allocation.task_id);
        allocationCounts.set(allocation.agent_id, (allocationCounts.get(allocation.agent_id) ?? 0) + 1);
    }
    if (settings && !settings.is_manager)
        return <p>{isAr ? 'يلزم حساب مدير المبيعات.' : 'Sales manager access required.'}</p>;
    const tz = board?.timezone ?? 'Asia/Riyadh';
    const when = (iso: string | null | undefined) => iso ? new Date(iso).toLocaleString(isAr ? 'ar-SA' : 'en-GB', { timeZone: tz, dateStyle: 'short', timeStyle: 'short' }) : '';
    const callbackIds = new Set(board?.missed_callbacks.map(c => c.task_id) ?? []);
    const banner = board ? incompleteSince(board.health, tz, isAr) : null;
    const levelZero: Card[] = [
        { ar: 'رسائل بلا رد (مفتوحة)', en: 'Unanswered messages (open)', records: [], formula: 'Open and late reply obligations: the oldest unanswered message on each customer thread sets the deadline.',
          items: board?.obligations.map(o => ({ key: o.id, title: o.client_name || o.customer_phone, sub: `${o.status === 'late_open' ? (isAr ? 'متأخرة · ' : 'Late · ') : ''}${isAr ? 'المهلة ' : 'Due '}${when(o.due_at)}`, manychatContactId: o.manychat_contact_id, clientId: o.client_id, to: o.client_id ? `/model/clients/${o.client_id}` : undefined })) ?? [] },
        { ar: 'ردود متأخرة اليوم', en: 'Late responses today', records: [], formula: 'Obligations whose deadline passed today without a reply in time, answered or not.',
          items: board?.late_today.map(o => ({ key: o.id, title: o.client_name || o.customer_phone, sub: `${isAr ? 'المهلة ' : 'Due '}${when(o.due_at)} · ${o.responded_at ? (isAr ? 'رُد ' : 'Answered ') + when(o.responded_at) : (isAr ? 'لم يُرد بعد' : 'Not answered yet')}`, to: o.client_id ? `/model/clients/${o.client_id}` : undefined })) ?? [] },
        { ar: 'مكالمات فائتة بانتظار المعاودة', en: 'Missed calls awaiting callback', records: followups.filter(t => callbackIds.has(t.id)), formula: 'Captured missed inbound calls whose callback task is still open.' },
        { ar: 'حالة الربط', en: 'Channel health', records: [], formula: 'Enabled connections that stopped updating or report an error. Opens every monitored connection.',
          count: board ? unhealthy(board.health).length : undefined,
          items: board?.health.map(h => ({ key: h.channel_key, title: isAr ? h.label_ar : h.label_en, sub: `${HEALTH_LABELS[h.status][isAr ? 1 : 0]}${h.last_ok_at ? ` · ${isAr ? 'آخر تحديث ' : 'last good update '}${when(h.last_ok_at)}` : ''}${h.error ? ` · ${h.error}` : ''}` })) ?? [] },
    ];
    const cards: Card[] = [
        { ar: 'عملاء جدد بلا تواصل', en: 'Unworked new leads', records: actionable.filter(t => idOf(t.data.followup_type) === 'appointment_booking_call' && !t.data.previous_followup_id && !t.data.missed_call_id && t.data.initial_contact_satisfied !== true), formula: 'Open initial calls, excluding answered inbound and callbacks.' },
        { ar: 'مكالمات فائتة تنتظر الرد', en: 'Missed calls to return', records: actionable.filter(t => !!t.data.missed_call_id), formula: 'Open tasks linked to missed inbound calls.' },
        { ar: 'ردود واتساب بلا إجابة', en: 'Customer replies waiting', records: actionable.filter(t => t.data.whatsapp_state === 'replied' || !!t.data.client_messaged_at), formula: 'Open customer-turn tasks, independent of due date.' },
        { ar: 'محادثات واتساب بلا رد', en: 'Unanswered WhatsApp conversations', records: unansweredChats, formula: 'Linked, active non-group chats whose latest message is inbound. Includes first-contact conversations.' },
        { ar: 'متابعات متأخرة', en: 'Overdue follow-ups', records: actionable.filter(t => !!t.data.scheduled_datetime && followupDayBucket(String(t.data.scheduled_datetime), Date.now(), t.id) === 'late'), formula: 'Open actionable follow-ups whose shift (the assignee working window covering the due time) has ended.' },
        { ar: 'عملاء بلا إجراء تالٍ', en: 'Clients without next action', records: noAction, formula: 'Active, non-retired clients with no open task or upcoming appointment.' },
        { ar: 'تغطية وتجاوز الطاقة', en: 'Overflow allocations', records: followups.filter(t => overflowIds.has(t.id)), formula: 'Today’s allocations outside preferred routing or over threshold. Includes completed work.' },
        { ar: 'مهام بلا تعيين', en: 'Assignment exceptions', records: open.filter(t => !idOf(t.data.sales_rep)), formula: 'Open tasks with no allocated agent.' },
        { ar: 'مواعيد نشطة', en: 'Active appointments', records: appts, formula: 'Scheduled, confirmed, rescheduled and unresolved no-show appointments.' },
        ...levelZero,
    ];
    const availableFor = (en: string) => { if (levelZero.some(c => c.en === en)) return !!board; const required = en === 'Unanswered WhatsApp conversations' ? ['chats'] : en === 'Active appointments' ? ['appointments'] : en === 'Clients without next action' ? ['clients', 'followups', 'appointments'] : ['followups']; return required.every(n => models.some(m => m.name === n)) && (en !== 'Overflow allocations' || !!settings); };
    const tabs = <nav className="lz-ranges mb-4" aria-label={isAr ? 'عرض النظرة' : 'Overview view'}>{([['pulse', 'Team pulse', 'رؤية الفريق'], ['level-zero', 'Level Zero board', 'لوحة المستوى صفر']] as const).map(([k, en, ar]) => <button key={k} type="button" aria-pressed={view === k} onClick={() => setParams(k === 'pulse' ? {} : { view: k }, { replace: true })}>{isAr ? ar : en}</button>)}</nav>;
    if (view === 'level-zero')
        return <div>{tabs}<Suspense fallback={<p>{isAr ? 'جارٍ التحميل…' : 'Loading…'}</p>}><LevelZeroBoard isAr={isAr} timeZone={board?.timezone ?? tz}/></Suspense></div>;
    return <div>{tabs}<div className="alk-work-heading"><div><p className="alk-eyebrow">{isAr ? 'رؤية الفريق' : 'TEAM PULSE'}</p><h2>{isAr ? 'العمل واضح. الخطوة التالية معروفة.' : 'Clear work. Visible progress.'}</h2><p>{isAr ? 'افتح أي رقم لمراجعة السجلات خلفه.' : 'Open any figure to inspect the records behind it.'}</p></div><span className="alk-day">{today} · Riyadh</span></div>
 {banner && <p className="alk-notice" role="alert">{banner}</p>}
 {error && <p className="alk-notice">{isAr ? 'إعدادات التوزيع غير متاحة؛ بيانات التخصيص لا يمكن قياسها حالياً. ' : 'Routing settings unavailable; allocation measures cannot currently be verified. '}{error}</p>}
 {!initialized ? <p>Loading…</p> : <div className="alk-metrics">{cards.map(c => <button key={c.en} className="alk-metric" onClick={() => setDrill({ title: isAr ? c.ar : c.en, rows: c.records, items: c.items })}><strong>{availableFor(c.en) ? c.count ?? c.items?.length ?? c.records.length : '—'}</strong><span>{isAr ? c.ar : c.en} <ArrowUpRight size={13} className="inline"/></span><small>{c.formula}</small></button>)}</div>}
 <section className="alk-panel"><button className="alk-secondary" disabled={retrying || !settings} onClick={async () => { setRetrying(true); try {
        await salesRpc('alk_sales_retry_unassigned');
        setSettings(await loadSalesSettings(currentUserId ?? ''));
    }
    catch (e) {
        setError(String(e));
    }
    finally {
        setRetrying(false);
    } }}>{isAr ? 'إعادة توزيع المهام غير المعيّنة' : 'Retry unassigned work'}</button><h3>{isAr ? 'التخصيص اليومي' : 'Daily allocations'}</h3><p>{isAr ? 'تشمل المهام المكتملة. تغيير موعد المهمة لا ينقل احتسابها إلى يوم آخر.' : 'Includes completed tasks. Rescheduling keeps the original allocation day. Legacy dates without allocation metadata are estimates.'}</p>{!settings ? <p className="alk-muted">{isAr ? 'بيانات غير متاحة' : 'Unavailable'}</p> : !settings.workload_agents.length ? <p className="alk-muted">{isAr ? 'أضف الأعضاء وأدوارهم من إعدادات المبيعات ← الأعضاء.' : 'Add people and their roles in Sales Settings → Members.'}</p> : settings.workload_agents.map(a => { const count = allocationCounts.get(a.user_id) ?? 0; return <button key={a.user_id} className="alk-load-row w-full" onClick={() => setDrill({ title: users.find(u => u.id === a.user_id)?.name_en ?? a.user_id, rows: followups.filter(t => allocatedTasks.get(a.user_id)?.has(t.id)) })}><strong>{users.find(u => u.id === a.user_id)?.[isAr ? 'name_ar' : 'name_en'] ?? a.user_id}</strong><span className="alk-load-bar"><i style={{ width: Math.min(100, a.capacity_per_day && a.capacity_per_day > 0 ? count / a.capacity_per_day * 100 : 0) + '%' }}/></span><span>{count} / {a.capacity_per_day ?? (isAr ? 'غير محددة' : 'Not set')}</span><span className="alk-chip">{a.available ? (isAr ? 'متاح' : 'Available') : (isAr ? 'غير متاح' : 'Unavailable')}</span></button>; })}</section>
 <section className="alk-panel"><h3 className="flex items-center gap-2"><BarChart3 size={18}/>{isAr ? 'تقدم المبيعات' : 'Pipeline progress'}</h3><div className="alk-project-checks">{[...new Set(clients.map(c => String(c.data.client_stage ?? 'جديد')))].map(stage => <button className="alk-secondary" key={stage} onClick={() => setDrill({ title: stage, rows: clients.filter(c => c.data.client_stage === stage) })}>{stage} · {clients.filter(c => c.data.client_stage === stage).length}</button>)}{!clients.length && <p className="alk-muted">{isAr ? 'لم تصل بيانات عملاء بعد.' : 'No client records yet.'}</p>}</div></section>
 <p className="alk-muted">{isAr ? 'الأرقام من السجلات المسموح لهذا الحساب قراءتها. نشاط المكالمات والرسائل الآني يتطلب إعداد التكاملات؛ لا يُفترض وصوله.' : 'Figures reflect records this account can read. Live call and messaging activity requires configured integrations; delivery is not assumed.'}</p>
 {settings?.is_manager && <section className="alk-panel"><button className="alk-secondary" aria-expanded={agentOpen} onClick={()=>setAgentOpen(v=>!v)}>{isAr?'إعداد ومراجعة مساعد واتساب المشاريع':'Configure & review the WhatsApp project assistant'}</button>{agentOpen&&<div className="mt-5"><Suspense fallback={<p>{isAr?'جارٍ التحميل…':'Loading…'}</p>}><ProjectAgentSettings/></Suspense></div>}</section>}
 {drill && <Modal open onClose={() => setDrill(null)} title={drill.title} maxWidth="max-w-3xl">{drill.items ? <div className="alk-record-list">{drill.items.length ? drill.items.map(i => <button key={i.key} disabled={!i.to && !i.manychatContactId} onClick={() => { if (i.manychatContactId) { setDrill(null); openManyChatPopup(i.manychatContactId, i.title, i.clientId); } else if (i.to) navigate(i.to); }}><span><strong>{i.title}</strong><small>{i.sub}</small></span>{(i.to || i.manychatContactId) && <ArrowUpRight size={16}/>}</button>) : <p>{isAr ? 'لا توجد عناصر لهذا الرقم.' : 'Nothing behind this figure.'}</p>}</div> : <><CollectionPager pagination={drillPage} isAr={isAr} /><div className="alk-record-list">{drill.rows.length ? drillPage.items.map(r => <button key={r.id} onClick={() => navigate(`/model/${models.find(m => m.id === r.model_id)?.name}/${r.id}`)}><span><strong>{String(r.data.client_name ?? r.data.client_id ?? r.id)}</strong><small>{String(r.data.scheduled_datetime ?? r.data.appointment_date ?? r.data.client_stage ?? '')}</small></span><ArrowUpRight size={16}/></button>) : <p>{isAr ? 'لا توجد سجلات لهذا الرقم.' : 'No records behind this figure.'}</p>}</div></>}</Modal>}
 </div>;
}

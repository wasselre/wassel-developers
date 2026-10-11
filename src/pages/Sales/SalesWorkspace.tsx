import { lazy, Suspense, useEffect, useMemo, type ReactNode } from 'react';
import { useParams, useNavigate, Navigate } from 'react-router-dom';
import { BarChart3, LayoutDashboard, UserCheck, ListChecks, Settings2, MessageCircle, Megaphone } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useCanAccessPage, usePermission } from '@/hooks/usePermission';
import { useAccessStore } from '@/lib/access/useAccess';
import MyClientsPage from './MyClientsPage';
import AlkhoyoolMyWork from './AlkhoyoolMyWork';
import AlkhoyoolOverview from './AlkhoyoolOverview';
import SalesSettingsPage from './SalesSettingsPage';
import SalesToolsMenu from './components/SalesToolsMenu';
import MaqsamWorkspacePanel from '@/components/MaqsamWorkspacePanel';
import SalesReportingDashboard from './SalesReportingDashboard';
import { ChatsBasePathContext, SALES_CHATS_BASE } from '@/pages/Chats/chatsBasePath';
import './sales.css';
const ChatsSplitPage = lazy(() => import('@/pages/Chats/ChatsSplitPage'));
const BroadcastsPage = lazy(() => import('@/pages/Broadcasts/BroadcastsPage'));
const sections = [
    { key: 'dashboard', icon: LayoutDashboard, ar: 'لوحة المؤشرات', en: 'Dashboard' },
    { key: 'work-queue', icon: ListChecks, ar: 'عملي', en: 'My Work' },
    { key: 'clients', icon: UserCheck, ar: 'العملاء', en: 'Clients' },
    { key: 'whatsapp', icon: MessageCircle, ar: 'واتساب', en: 'WhatsApp' },
    { key: 'overview', icon: BarChart3, ar: 'نظرة المبيعات', en: 'Sales Overview' },
    { key: 'broadcasts', icon: Megaphone, ar: 'البث', en: 'Broadcasts' },
    { key: 'settings', icon: Settings2, ar: 'إعدادات المبيعات', en: 'Sales Settings' },
];
/** Keep Sales typography outside the inbox, whose dimensions follow Wassel. */
export function SalesWhatsAppFrame({ children, isAr, visible = sections }: { children: ReactNode; isAr: boolean; visible?: typeof sections }) {
    const navigate = useNavigate();
    return <div className="md:h-[calc(var(--app-height)-5.75rem)] flex flex-col min-h-0" dir={isAr ? 'rtl' : 'ltr'}>
        <div className="h-9 shrink-0 flex border-b border-sand/30">
        <nav aria-label="Sales navigation" className="flex-1 min-w-0 flex items-stretch gap-1 overflow-x-auto">
            {visible.map(s => <button key={s.key} onClick={() => navigate(`/sales-workspace/${s.key}`)} className={`px-3 inline-flex items-center gap-2 whitespace-nowrap text-sm font-semibold border-b-2 ${s.key === 'whatsapp' ? 'border-copper text-copper' : 'border-transparent text-charcoal/60'}`}><s.icon size={17}/>{isAr ? s.ar : s.en}</button>)}
        </nav>
        <div className="ms-auto shrink-0 flex items-center [&>div>button]:h-9 [&>div>button]:py-1"><SalesToolsMenu /></div>
        </div>
        {children}
    </div>;
}
export default function SalesWorkspace() {
    const params = useParams();
    const navigate = useNavigate();
    const isAr = useAppStore(s => s.language) === 'ar';
    const canWork = useCanAccessPage('sw_work_queue');
    const canDashboard = useCanAccessPage('sw_dashboard');
    const canClients = useCanAccessPage('sw_clients');
    const canOverview = useCanAccessPage('sw_overview');
    const canWhatsAppPage = useCanAccessPage('sw_whatsapp');
    const chatsModelId = useAppStore(s => s.models.find(model => model.name === 'chats')?.id ?? '');
    const canViewChats = usePermission(chatsModelId, 'view');
    const canWhatsApp = !!chatsModelId && canWhatsAppPage && canViewChats;
    // Settings = the Sales workspace's settings, for whoever may configure it (not only system administrators).
    const me = useAccessStore(s => s.me);
    const accessStatus = useAccessStore(s => s.status);
    const loadAccess = useAccessStore(s => s.load);
    useEffect(() => { void loadAccess(); }, [loadAccess]);
    const canSettings = !!me?.workspaces.some(w => w.kind === 'sales' && w.can_configure);
    // A direct link to Settings waits for the permissions instead of bouncing to another section.
    const settingsPending = !me && (accessStatus === 'idle' || accessStatus === 'loading') && params.section === 'settings';
    const access: Record<string, boolean> = { dashboard: canDashboard, 'work-queue': canWork, clients: canClients, whatsapp: canWhatsApp, overview: canOverview, broadcasts: canSettings, settings: canSettings || settingsPending };
    const visible = useMemo(() => sections.filter(s => s.key === 'settings' || s.key === 'broadcasts' ? canSettings : access[s.key]), [canDashboard, canWork, canClients, canWhatsApp, canOverview, canSettings]);
    // /sales-workspace/whatsapp/:recordId is an open conversation in the WhatsApp section.
    const requested = params.section ?? (params.recordId ? 'whatsapp' : undefined);
    const active = requested && access[requested] ? requested : visible[0]?.key;
    if (active && requested !== active)
        return <Navigate to={`/sales-workspace/${active}`} replace/>;
    if (active === 'whatsapp') return <SalesWhatsAppFrame isAr={isAr} visible={visible}><ChatsBasePathContext.Provider value={SALES_CHATS_BASE}><Suspense fallback={null}><ChatsSplitPage embedded /></Suspense></ChatsBasePathContext.Provider></SalesWhatsAppFrame>;
    return <div className="alk-sales" dir={isAr ? 'rtl' : 'ltr'}><div className="alk-sales-head shrink-0"><div className="alk-sales-brand"><img src="/assets/alkhoyool-mark.png" alt="Alkhoyool Alarabia"/><div><p className="alk-eyebrow">{isAr ? 'الخيول العربية' : 'ALKHOYOOL ALARABIA'}</p><h1>{isAr ? 'المبيعات' : 'Sales'}</h1></div></div><SalesToolsMenu /></div>
 <nav className="alk-sales-nav shrink-0" aria-label="Sales navigation">{visible.map(s => <button key={s.key} className={active === s.key ? 'active' : ''} onClick={() => navigate(`/sales-workspace/${s.key}`)}><s.icon size={17}/>{isAr ? s.ar : s.en}</button>)}</nav>
 {active && active !== 'dashboard' && active !== 'whatsapp' && <MaqsamWorkspacePanel/>}
 {active === 'dashboard' && <SalesReportingDashboard />}{active === 'work-queue' && <AlkhoyoolMyWork />}{active === 'clients' && <MyClientsPage />}{active === 'overview' && <AlkhoyoolOverview />}{active === 'settings' && <SalesSettingsPage />}{active === 'broadcasts' && <Suspense fallback={null}><BroadcastsPage /></Suspense>}
 {!active && <p>{isAr ? 'لا توجد أقسام متاحة لهذا الحساب.' : 'No sales sections available for this account.'}</p>}
 </div>;
}

import { lazy, Suspense, useMemo } from 'react';
import { useParams, useNavigate, Navigate } from 'react-router-dom';
import { BarChart3, LayoutDashboard, UserCheck, ListChecks, Settings2, MessageCircle } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useCanAccessPage, usePermission } from '@/hooks/usePermission';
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
const sections = [
    { key: 'dashboard', icon: LayoutDashboard, ar: 'لوحة المؤشرات', en: 'Dashboard' },
    { key: 'work-queue', icon: ListChecks, ar: 'عملي', en: 'My Work' },
    { key: 'clients', icon: UserCheck, ar: 'العملاء', en: 'Clients' },
    { key: 'whatsapp', icon: MessageCircle, ar: 'واتساب', en: 'WhatsApp' },
    { key: 'overview', icon: BarChart3, ar: 'نظرة المبيعات', en: 'Sales Overview' },
    { key: 'settings', icon: Settings2, ar: 'إعدادات المبيعات', en: 'Sales Settings' },
];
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
    const access: Record<string, boolean> = { dashboard: canDashboard, 'work-queue': canWork, clients: canClients, whatsapp: canWhatsApp, overview: canOverview, settings: canOverview };
    const visible = useMemo(() => sections.filter(s => access[s.key]), [canDashboard, canWork, canClients, canWhatsApp, canOverview]);
    // /sales-workspace/whatsapp/:recordId is an open conversation in the WhatsApp section.
    const requested = params.section ?? (params.recordId ? 'whatsapp' : undefined);
    const active = requested && access[requested] ? requested : visible[0]?.key;
    if (active && requested !== active)
        return <Navigate to={`/sales-workspace/${active}`} replace/>;
    return <div className={`alk-sales ${active === 'whatsapp' ? 'md:flex md:flex-col md:h-[calc(var(--app-height)-7rem)]' : ''}`} dir={isAr ? 'rtl' : 'ltr'}><div className="alk-sales-head shrink-0"><div className="alk-sales-brand"><img src="/assets/alkhoyool-mark.png" alt="Alkhoyool Alarabia"/><div><p className="alk-eyebrow">{isAr ? 'الخيول العربية' : 'ALKHOYOOL ALARABIA'}</p><h1>{isAr ? 'المبيعات' : 'Sales'}</h1></div></div><SalesToolsMenu /></div>
 <nav className="alk-sales-nav shrink-0" aria-label="Sales navigation">{visible.map(s => <button key={s.key} className={active === s.key ? 'active' : ''} onClick={() => navigate(`/sales-workspace/${s.key}`)}><s.icon size={17}/>{isAr ? s.ar : s.en}</button>)}</nav>
 {active && active !== 'dashboard' && active !== 'whatsapp' && <MaqsamWorkspacePanel/>}
 {/* The same inbox as /model/chats, kept inside the workspace: its links stay under /sales-workspace/whatsapp. */}
 {active === 'whatsapp' && <ChatsBasePathContext.Provider value={SALES_CHATS_BASE}><Suspense fallback={null}><ChatsSplitPage embedded /></Suspense></ChatsBasePathContext.Provider>}
 {active === 'dashboard' && <SalesReportingDashboard />}{active === 'work-queue' && <AlkhoyoolMyWork />}{active === 'clients' && <MyClientsPage />}{active === 'overview' && <AlkhoyoolOverview />}{active === 'settings' && <SalesSettingsPage />}
 {!active && <p>{isAr ? 'لا توجد أقسام متاحة لهذا الحساب.' : 'No sales sections available for this account.'}</p>}
 </div>;
}

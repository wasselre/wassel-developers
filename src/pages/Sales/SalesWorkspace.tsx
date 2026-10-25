import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { useParams, useNavigate, useLocation, Navigate } from 'react-router-dom';
import { BarChart3, UserCheck, ListChecks, Settings2, MessageCircle, Megaphone, Handshake } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useCanAccessPage, usePermission } from '@/hooks/usePermission';
import { useAccessStore } from '@/lib/access/useAccess';
import MyClientsPage from './MyClientsPage';
import AlkhoyoolMyWork from './AlkhoyoolMyWork';
import AlkhoyoolOverview from './AlkhoyoolOverview';
import SalesSettingsPage from './SalesSettingsPage';
import SalesSectionBar, { type SalesSection } from './components/SalesSectionBar';
import { useSalesView } from '@/lib/access/fieldRep';
import MaqsamWorkspacePanel from '@/components/MaqsamWorkspacePanel';
import { ChatsBasePathContext, SALES_CHATS_BASE } from '@/pages/Chats/chatsBasePath';
import './sales.css';
const ChatsSplitPage = lazy(() => import('@/pages/Chats/ChatsSplitPage'));
const BroadcastsPage = lazy(() => import('@/pages/Broadcasts/BroadcastsPage'));
const DealsPage = lazy(() => import('./Deals/DealsPage'));
const sections: readonly SalesSection[] = [
    { key: 'work-queue', icon: ListChecks, ar: 'عملي', en: 'My Work' },
    { key: 'clients', icon: UserCheck, ar: 'العملاء', en: 'Clients' },
    // Reservations to keys handover (owner, 2026-10-25; docs/sales/deals.md).
    { key: 'deals', icon: Handshake, ar: 'الصفقات', en: 'Deals' },
    { key: 'whatsapp', icon: MessageCircle, ar: 'واتساب', en: 'WhatsApp' },
    { key: 'overview', icon: BarChart3, ar: 'نظرة المبيعات', en: 'Sales Overview' },
    { key: 'broadcasts', icon: Megaphone, ar: 'البث', en: 'Broadcasts' },
    { key: 'settings', icon: Settings2, ar: 'إعدادات المبيعات', en: 'Sales Settings' },
];
/** The simple view's only sections (owner, 2026-10-19; docs/sales/field-rep-view.md). */
const FIELD_SECTIONS = ['work-queue', 'whatsapp'];
/** Keep Sales typography outside the inbox, whose dimensions follow Wassel. */
export function SalesWhatsAppFrame({ children, isAr, visible = sections, field = false }: { children: ReactNode; isAr: boolean; visible?: readonly SalesSection[]; field?: boolean }) {
    const navigate = useNavigate();
    const frameRef = useRef<HTMLDivElement>(null);
    const { pathname } = useLocation();
    // Where the section starts on the page (under the header and its notch inset),
    // so the inbox fills exactly the rest of the screen (salesNav.css).
    useLayoutEffect(() => {
        const el = frameRef.current;
        if (!el) return;
        const place = () => el.style.setProperty('--alk-wa-top', `${Math.round(el.getBoundingClientRect().top + window.scrollY)}px`);
        place();
        window.addEventListener('resize', place);
        window.visualViewport?.addEventListener('resize', place);
        return () => { window.removeEventListener('resize', place); window.visualViewport?.removeEventListener('resize', place); };
    }, [pathname]); // an open conversation hides the header on a phone; back at the list it returns
    return <div ref={frameRef} className="alk-sales-whatsapp flex flex-col min-h-0" dir={isAr ? 'rtl' : 'ltr'}>
        <SalesSectionBar sections={visible} active="whatsapp" isAr={isAr} field={field} onPick={key => navigate(`/sales-workspace/${key}`)}/>
        {children}
    </div>;
}
export default function SalesWorkspace() {
    const params = useParams();
    const navigate = useNavigate();
    const isAr = useAppStore(s => s.language) === 'ar';
    const canWork = useCanAccessPage('sw_work_queue');
    const canClients = useCanAccessPage('sw_clients');
    const canDeals = useCanAccessPage('sw_deals');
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
    // The simple view: a field rep, or Sales staff on a phone, unless this device chose otherwise.
    const { simple: fieldRep } = useSalesView();
    const access: Record<string, boolean> = { 'work-queue': canWork, clients: canClients, deals: canDeals, whatsapp: canWhatsApp, overview: canOverview, broadcasts: canSettings, settings: canSettings || settingsPending };
    // The simple view shows My Work and WhatsApp only; access to the rest is unchanged.
    if (fieldRep) for (const key of Object.keys(access)) if (!FIELD_SECTIONS.includes(key)) access[key] = false;
    const visible = useMemo(() => sections.filter(s => s.key === 'settings' || s.key === 'broadcasts' ? canSettings && !fieldRep : access[s.key]), [canWork, canClients, canDeals, canWhatsApp, canOverview, canSettings, fieldRep]);
    // /sales-workspace/whatsapp/:recordId is an open conversation in the WhatsApp section.
    const requested = params.section ?? (params.recordId ? 'whatsapp' : undefined);
    // The dashboards moved to the home page (owner, 2026-10-20); old links open it.
    if (requested === 'dashboard') return <Navigate to="/" replace/>;
    const active = requested && access[requested] ? requested : visible[0]?.key;
    if (active && requested !== active)
        return <Navigate to={`/sales-workspace/${active}`} replace/>;
    if (active === 'whatsapp') return <SalesWhatsAppFrame isAr={isAr} visible={visible} field={fieldRep}><ChatsBasePathContext.Provider value={SALES_CHATS_BASE}><Suspense fallback={null}><ChatsSplitPage embedded /></Suspense></ChatsBasePathContext.Provider></SalesWhatsAppFrame>;
    return <div className="alk-sales alk-sales-workspace" dir={isAr ? 'rtl' : 'ltr'}><div className="alk-sales-head shrink-0"><div className="alk-sales-brand"><img src="/assets/alkhoyool-mark.png" alt="Alkhoyool Alarabia"/><div><p className="alk-eyebrow">{isAr ? 'الخيول العربية' : 'ALKHOYOOL ALARABIA'}</p><h1>{isAr ? 'المبيعات' : 'Sales'}</h1></div></div></div>
 <SalesSectionBar className="shrink-0" sections={visible} active={active} isAr={isAr} field={fieldRep} onPick={key => navigate(`/sales-workspace/${key}`)}/>
 {active && active !== 'whatsapp' && <MaqsamWorkspacePanel/>}
 {active === 'work-queue' && <AlkhoyoolMyWork simple={fieldRep} />}{active === 'clients' && <MyClientsPage />}{active === 'deals' && <Suspense fallback={null}><DealsPage /></Suspense>}{active === 'overview' && <AlkhoyoolOverview />}{active === 'settings' && <SalesSettingsPage />}{active === 'broadcasts' && <Suspense fallback={null}><BroadcastsPage /></Suspense>}
 {!active && <p>{isAr ? 'لا توجد أقسام متاحة لهذا الحساب.' : 'No sales sections available for this account.'}</p>}
 </div>;
}

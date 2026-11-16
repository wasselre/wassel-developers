import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { useParams, useLocation, Navigate } from 'react-router-dom';
import { BarChart3, UserCheck, ListChecks, Settings2, MessageCircle, Users, Percent, Wallet, FolderOpen } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useCanAccessPage, usePermission } from '@/hooks/usePermission';
import { useCan } from '@/lib/access/useAccess';
import { useAccessStore, useHas } from '@/lib/access/useAccess';
import MyClientsPage from './MyClientsPage';
import AppMyWork from './AppMyWork';
import SalesSettingsPage from './SalesSettingsPage';
import { SalesFrame, type SalesSection } from './components/SalesSectionBar';
import { Button } from '@/components/ui/standard/Button';
import { PageTop } from '@/components/ui/standard/PageTop';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { useSalesView } from '@/lib/access/fieldRep';
import MaqsamWorkspacePanel from '@/components/MaqsamWorkspacePanel';
import WhatsAppLineBanner from '@/components/chat/WhatsAppLineBanner';
import { ChatsBasePathContext, SALES_CHATS_BASE } from '@/pages/Chats/chatsBasePath';
import './sales.css';
const ChatsSplitPage = lazy(() => import('@/pages/Chats/ChatsSplitPage'));
const ManagerBoard = lazy(() => import('./board/ManagerBoard'));
const BrokersPage = lazy(() => import('./Brokers/BrokersPage'));
const CommissionsPage = lazy(() => import('./Brokers/CommissionsPage'));
const CollectionsPage = lazy(() => import('./Collections/CollectionsPage'));
const SalesKit = lazy(() => import('./SalesKit'));
export const sections: readonly SalesSection[] = [
    { key: 'work-queue', page: 'sw_work_queue', icon: ListChecks, ar: 'عملي', en: 'My Work' },
    { key: 'clients', page: 'sw_clients', icon: UserCheck, ar: 'العملاء', en: 'Clients' },
    // The sales kit: what may go to clients, by project (docs/library.md).
    { key: 'kit', page: 'sales_kit', icon: FolderOpen, ar: 'حقيبة المبيعات', en: 'Sales kit' },
    // Brokers, commissions and collections (owner, 2026-11-01; docs/sales/brokers-and-collections.md).
    { key: 'brokers', page: 'sw_brokers', icon: Users, ar: 'الوسطاء', en: 'Brokers' },
    { key: 'commissions', page: 'sw_commissions', icon: Percent, ar: 'العمولات', en: 'Commissions' },
    { key: 'collections', page: 'sw_collections', icon: Wallet, ar: 'التحصيل', en: 'Collections' },
    { key: 'whatsapp', page: 'sw_whatsapp', icon: MessageCircle, ar: 'واتساب', en: 'WhatsApp' },
    // The manager board: what needs attention, measures, deals and alarms (docs/sales/manager-board.md).
    { key: 'overview', page: 'sw_board_attention', icon: BarChart3, ar: 'لوحة المدير', en: 'Manager board' },
    { key: 'settings', page: 'sw_settings', icon: Settings2, ar: 'إعدادات المبيعات', en: 'Sales Settings' },
];
/** The simple view's sections (owner, 2026-10-19 and 2026-11-10; docs/sales/field-rep-view.md). */
const FIELD_SECTIONS = ['work-queue', 'kit', 'whatsapp'];
/** Keep Sales typography outside the inbox, whose dimensions follow Wassel. */
export function SalesWhatsAppFrame({ children, isAr, visible = sections }: { children: ReactNode; isAr: boolean; visible?: readonly SalesSection[]; field?: boolean }) {
    const frameRef = useRef<HTMLDivElement>(null);
    const { pathname } = useLocation();
    // Where the section starts on the page (under the header and its notch inset) and how tall the section bar is,
    // so the inbox fills exactly the rest of the screen (salesNav.css). The bar wraps or changes height with the
    // width and the language, so it is measured, not assumed.
    useLayoutEffect(() => {
        const el = frameRef.current;
        if (!el) return;
        const place = () => {
            el.style.setProperty('--app-wa-top', `${Math.round(el.getBoundingClientRect().top + window.scrollY)}px`);
            const bar = el.querySelector<HTMLElement>('.shell-tabs');
            if (bar) {
                const gap = parseFloat(getComputedStyle(bar).marginBottom) || 0;
                el.style.setProperty('--app-wa-bar', `${Math.round(bar.getBoundingClientRect().height + gap)}px`);
            }
        };
        place();
        // Anything above the section may change height after the first paint (a notice or banner in the top bar,
        // the fonts arriving), which moves the section down: measure again then, or the page scrolls by that much.
        // The body is watched for that; the section's own new height never moves its top, so this settles at once.
        const bar = el.querySelector<HTMLElement>('.shell-tabs');
        const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
        if (bar) observer?.observe(bar);
        observer?.observe(document.body);
        const header = document.querySelector<HTMLElement>('header.shell-bar');
        if (header) observer?.observe(header);
        let live = true;
        void document.fonts?.ready.then(() => { if (live) place(); });
        window.addEventListener('resize', place);
        window.visualViewport?.addEventListener('resize', place);
        return () => { live = false; observer?.disconnect(); window.removeEventListener('resize', place); window.visualViewport?.removeEventListener('resize', place); };
    }, [pathname]); // an open conversation hides the header on a phone; back at the list it returns
    return <div ref={frameRef} className="app-sales-whatsapp flex flex-col min-h-0" dir={isAr ? 'rtl' : 'ltr'}>
        <SalesFrame sections={visible} active="whatsapp" isAr={isAr} title="hidden">{children}</SalesFrame>
    </div>;
}
/** Sections that draw their own standard page title (PageTop); the bar draws the others' (B2.4). */
// Brokers, commissions and collections draw their own PageTop, so the frame does not repeat it (S1 audit B4); the kit
// and settings keep the frame's title and leave out their own.
const OWN_TITLE = new Set(['work-queue', 'clients', 'overview', 'brokers', 'commissions', 'collections']);
/**
 * The section the simple view leaves out although the person may open it in the full view, or null (UI-SI-11).
 */
export function hiddenBySimpleViewKey(requested: string | undefined, simple: boolean, access: Record<string, boolean>, fullAccess: Record<string, boolean>): string | null {
    return simple && requested && !access[requested] && fullAccess[requested] ? requested : null;
}
/**
 * UI-SI-11: the simple view on this device leaves this section out, but the person may open it. Say so and offer the
 * full view instead of sending them elsewhere without a word (F5).
 */
export function SimpleViewNotice({ isAr, section, onFull }: { isAr: boolean; section: SalesSection; onFull: () => void }) {
    const name = isAr ? section.ar : section.en;
    return <div className="shell-view-notice" role="status">
        <p>{isAr
            ? `«${name}» في العرض الكامل. العرض المبسّط على هذا الجهاز يعرض عملي وحقيبة المبيعات وواتساب فقط.`
            : `“${name}” is in the full view. The simple view on this device shows only My Work, Sales kit and WhatsApp.`}</p>
        <div><Button onClick={onFull}>{isAr ? 'التبديل إلى العرض الكامل' : 'Switch to the full view'}</Button></div>
    </div>;
}
export default function SalesWorkspace() {
    const params = useParams();
    const { search } = useLocation();
    const narrow = useNarrowScreen();
    const isAr = useAppStore(s => s.language) === 'ar';
    const canWork = useCanAccessPage('sw_work_queue');
    const canClients = useCanAccessPage('sw_clients');
    const canKit = useCanAccessPage('sales_kit');
    // The board opens for anyone who holds one of its zones.
    const canDeals = useCanAccessPage('sw_deals');
    const canBrokerDirectory = useCanAccessPage('sw_brokers');
    const canBrokerRegistrations = useCanAccessPage('sw_broker_registrations');
    const canBrokerRules = useHas('sales', 'brokers.settings');
    const canBrokers = canBrokerDirectory || canBrokerRegistrations || canBrokerRules;
    const canCommissions = useCanAccessPage('sw_commissions');
    const canCollectionList = useCanAccessPage('sw_collections');
    const canCollectionRules = useHas('sales', 'collections.settings');
    const canCollections = canCollectionList || canCollectionRules;
    const canAttention = useCanAccessPage('sw_board_attention');
    const canPerformance = useCanAccessPage('sw_board_performance');
    const canAlarms = useCanAccessPage('sw_board_alarms');
    const canOverview = canDeals || canAttention || canPerformance || canAlarms;
    // BW-S7-12: someone who sees only their own numbers on the board is not a manager: the tab says «أدائي», or
    // «الصفقات» when deals are all it holds. The permissions are unchanged; only the tab's name follows them.
    const boardScopes = [useCan('sales', 'board.attention.view'), useCan('sales', 'board.performance.view'), useCan('sales', 'board.alarms.view')];
    const managesBoard = boardScopes.some((scope) => scope === 'team' || scope === 'all');
    const ownBoard = boardScopes.some((scope) => scope === 'own');
    const overviewName = managesBoard ? null : ownBoard ? { ar: 'أدائي', en: 'My performance' } : canDeals ? { ar: 'الصفقات', en: 'Deals' } : null;
    const canWhatsAppPage = useCanAccessPage('sw_whatsapp');
    const chatsModelId = useAppStore(s => s.models.find(model => model.name === 'chats')?.id ?? '');
    const canViewChats = usePermission(chatsModelId, 'view');
    const canWhatsApp = !!chatsModelId && canWhatsAppPage && canViewChats;
    // Settings = the Sales workspace's settings, for roles holding workspace.settings.view.
    const canWorkspaceSettings = useCanAccessPage('sw_settings');
    // Someone who holds only the assistant's permission opens that one section.
    const canAssistant = useCanAccessPage('sw_assistant');
    const canSettings = canWorkspaceSettings || canAssistant;
    const me = useAccessStore(s => s.me);
    const accessStatus = useAccessStore(s => s.status);
    const loadAccess = useAccessStore(s => s.load);
    useEffect(() => { void loadAccess(); }, [loadAccess]);
    // A direct link to Settings waits for the permissions instead of bouncing to another section.
    const settingsPending = !me && (accessStatus === 'idle' || accessStatus === 'loading') && params.section === 'settings';
    // The simple view: a field rep, or Sales staff on a phone, unless this device chose otherwise.
    const salesView = useSalesView();
    const fieldRep = salesView.simple;
    const access: Record<string, boolean> = { 'work-queue': canWork, clients: canClients, kit: canKit, brokers: canBrokers, commissions: canCommissions, collections: canCollections, whatsapp: canWhatsApp, overview: canOverview, settings: canSettings || settingsPending };
    // What the person may open in the full view, before the simple view hides anything.
    const fullAccess: Record<string, boolean> = { ...access, settings: canSettings };
    // The simple view shows My Work, Sales kit and WhatsApp; access is unchanged.
    if (fieldRep) for (const key of Object.keys(access)) if (!FIELD_SECTIONS.includes(key)) access[key] = false;
    const visible = useMemo(() => sections.filter(s => s.key === 'settings' ? canSettings && !fieldRep : access[s.key])
        .map(s => (s.key === 'overview' && overviewName ? { ...s, ...overviewName } : s)), [canWork, canClients, canKit, canDeals, canBrokers, canCommissions, canCollections, canWhatsApp, canOverview, canSettings, fieldRep, overviewName?.ar]);
    // /sales-workspace/whatsapp/:recordId is an open conversation in the WhatsApp section.
    const requested = params.section ?? (params.recordId ? 'whatsapp' : undefined);
    // The dashboards moved to the home page (owner, 2026-10-20); old links open it.
    if (requested === 'dashboard') return <Navigate to="/" replace/>;
    // Flows and broadcasts moved to Settings → WhatsApp (Sales V1 S0.3); old links open them there.
    if (requested === 'flows' || requested === 'broadcasts') return <Navigate to={`/settings/whatsapp?tab=${requested}`} replace/>;
    // The deals board is now the board's deals view; links to a deal keep working.
    if (requested === 'deals') {
        const deal = new URLSearchParams(search).get('deal');
        return <Navigate to={`/sales-workspace/overview?view=deals${deal ? `&deal=${encodeURIComponent(deal)}` : ''}`} replace/>;
    }
    // A section the simple view leaves out but the person may open: a notice with the switch, not a redirect.
    const hiddenKey = hiddenBySimpleViewKey(requested, fieldRep, access, fullAccess);
    const hiddenBySimpleView = hiddenKey ? sections.find(s => s.key === hiddenKey) : undefined;
    if (hiddenBySimpleView) return <div className="app-sales app-sales-workspace" dir={isAr ? 'rtl' : 'ltr'}>
 <SalesFrame sections={visible} active={undefined} isAr={isAr}>
  <PageTop title={isAr ? hiddenBySimpleView.ar : hiddenBySimpleView.en} phone={narrow}/>
  <SimpleViewNotice isAr={isAr} section={hiddenBySimpleView} onFull={() => salesView.setMode('full')}/>
 </SalesFrame>
 </div>;
    const active = requested && access[requested] ? requested : visible[0]?.key;
    if (active && requested !== active)
        return <Navigate to={`/sales-workspace/${active}`} replace/>;
    if (active === 'whatsapp') return <SalesWhatsAppFrame isAr={isAr} visible={visible} field={fieldRep}><ChatsBasePathContext.Provider value={SALES_CHATS_BASE}><Suspense fallback={null}><ChatsSplitPage embedded /></Suspense></ChatsBasePathContext.Provider></SalesWhatsAppFrame>;
    return <div className="app-sales app-sales-workspace" dir={isAr ? 'rtl' : 'ltr'}>
 <SalesFrame sections={visible} active={active} isAr={isAr} title={active && OWN_TITLE.has(active) ? 'own' : 'shown'}>
 <WhatsAppLineBanner className="rounded-xl my-3"/>
 {active && active !== 'whatsapp' && <MaqsamWorkspacePanel/>}
 {active === 'work-queue' && <AppMyWork simple={fieldRep} />}{active === 'clients' && <MyClientsPage />}{active === 'kit' && <Suspense fallback={null}><SalesKit /></Suspense>}{active === 'brokers' && <Suspense fallback={null}><BrokersPage /></Suspense>}{active === 'commissions' && <Suspense fallback={null}><CommissionsPage /></Suspense>}{active === 'collections' && <Suspense fallback={null}><CollectionsPage /></Suspense>}{active === 'overview' && <Suspense fallback={null}><ManagerBoard /></Suspense>}{active === 'settings' && <SalesSettingsPage />}
 {!active && <p>{isAr ? 'لا توجد أقسام متاحة لهذا الحساب.' : 'No sales sections available for this account.'}</p>}
 </SalesFrame>
 </div>;
}

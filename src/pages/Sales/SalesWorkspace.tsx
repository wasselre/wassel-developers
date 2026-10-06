import { useMemo } from 'react';
import { useParams, useNavigate, Navigate } from 'react-router-dom';
import { BarChart3, UserCheck, ListChecks, Settings2 } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useCanAccessPage } from '@/hooks/usePermission';
import MyClientsPage from './MyClientsPage';
import AlkhoyoolMyWork from './AlkhoyoolMyWork';
import AlkhoyoolOverview from './AlkhoyoolOverview';
import SalesSettingsPage from './SalesSettingsPage';
import SalesToolsMenu from './components/SalesToolsMenu';
import MaqsamWorkspacePanel from '@/components/MaqsamWorkspacePanel';
import './sales.css';
const sections = [
    { key: 'work-queue', icon: ListChecks, ar: 'عملي', en: 'My Work' },
    { key: 'clients', icon: UserCheck, ar: 'العملاء', en: 'Clients' },
    { key: 'overview', icon: BarChart3, ar: 'نظرة المبيعات', en: 'Sales Overview' },
    { key: 'settings', icon: Settings2, ar: 'إعدادات المبيعات', en: 'Sales Settings' },
];
export default function SalesWorkspace() {
    const params = useParams();
    const navigate = useNavigate();
    const isAr = useAppStore(s => s.language) === 'ar';
    const canWork = useCanAccessPage('sw_work_queue');
    const canClients = useCanAccessPage('sw_clients');
    const canOverview = useCanAccessPage('sw_overview');
    const access: Record<string, boolean> = { 'work-queue': canWork, clients: canClients, overview: canOverview, settings: canOverview };
    const visible = useMemo(() => sections.filter(s => access[s.key]), [canWork, canClients, canOverview]);
    const requested = params.section;
    const active = requested && access[requested] ? requested : visible[0]?.key;
    if (active && requested !== active)
        return <Navigate to={`/sales-workspace/${active}`} replace/>;
    return <div className="alk-sales" dir={isAr ? 'rtl' : 'ltr'}><div className="alk-sales-head"><div className="alk-sales-brand"><img src="/assets/alkhoyool-mark.png" alt="Alkhoyool Alarabia"/><div><p className="alk-eyebrow">{isAr ? 'الخيول العربية' : 'ALKHOYOOL ALARABIA'}</p><h1>{isAr ? 'المبيعات' : 'Sales'}</h1></div></div><SalesToolsMenu /></div>
 <nav className="alk-sales-nav" aria-label="Sales navigation">{visible.map(s => <button key={s.key} className={active === s.key ? 'active' : ''} onClick={() => navigate(`/sales-workspace/${s.key}`)}><s.icon size={17}/>{isAr ? s.ar : s.en}</button>)}</nav>
 {active && <MaqsamWorkspacePanel/>}
 {active === 'work-queue' && <AlkhoyoolMyWork />}{active === 'clients' && <MyClientsPage />}{active === 'overview' && <AlkhoyoolOverview />}{active === 'settings' && <SalesSettingsPage />}
 {!active && <p>{isAr ? 'لا توجد أقسام متاحة لهذا الحساب.' : 'No sales sections available for this account.'}</p>}
 </div>;
}

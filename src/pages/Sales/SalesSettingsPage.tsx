import WorkspacesSettings from '@/pages/Settings/Workspaces/WorkspacesSettings';
import { useAppStore } from '@/stores/appStore';
/**
 * Sales → Settings is the Sales workspace's own settings — the same screen as
 * Settings → Team → Workspaces → Sales — for Sales managers who are not system
 * administrators. The legacy page (team list, daily limits, project interest,
 * timings) moved there on 2026-10-11 (migration 20261011090000).
 */
export default function SalesSettingsPage() {
    const isAr = useAppStore(s => s.language) === 'ar';
    return <div className="app-settings"><div className="app-work-heading"><div><p className="app-eyebrow">{isAr ? 'مساحة المبيعات' : 'SALES WORKSPACE'}</p><h2>{isAr ? 'إعدادات المبيعات' : 'Sales settings'}</h2><p>{isAr ? 'الأعضاء والأدوار والفرق ومخططات العمليات والطاقة والتغطية — نفس إعدادات الإعدادات ← الفريق ← مساحات العمل ← المبيعات.' : 'Members, roles, teams, process canvases, capacity and coverage — the same settings as Settings → Team → Workspaces → Sales.'}</p></div></div>
  <WorkspacesSettings only="sales" />
  </div>;
}

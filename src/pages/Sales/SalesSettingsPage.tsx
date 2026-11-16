import { lazy, Suspense } from 'react';
import WorkspacesSettings from '@/pages/Settings/Workspaces/WorkspacesSettings';
import { useAppStore } from '@/stores/appStore';
import { useAccessStore } from '@/lib/access/useAccess';
import { useFrameDrawsTitle } from '@/components/layout/WorkspaceFrame';
const AssistantSettings = lazy(() => import('@/pages/Settings/WhatsAppAiPage'));
/**
 * Sales → Settings is the Sales workspace's own settings — the same screen as
 * Settings → Team → Workspaces → Sales — for Sales managers who are not system
 * administrators. The legacy page (team list, daily limits, project interest,
 * timings) moved there on 2026-10-11 (migration 20261011090000).
 */
export default function SalesSettingsPage() {
    const isAr = useAppStore(s => s.language) === 'ar';
    // The workspace frame already draws «إعدادات المبيعات» (S1 audit B4).
    const frameDrawsTitle = useFrameDrawsTitle();
    // Someone who holds only the assistant's permission opens that section and nothing else.
    const configures = useAccessStore(s => !s.me || s.me.is_owner || s.me.workspaces.some(w => w.kind === 'sales' && w.can_configure));
    if (!configures) return <div className="app-settings"><Suspense fallback={null}><AssistantSettings /></Suspense></div>;
    return <div className="app-settings"><div className="app-work-heading"><div>{!frameDrawsTitle && <><p className="app-eyebrow">{isAr ? 'مساحة المبيعات' : 'SALES WORKSPACE'}</p><h2>{isAr ? 'إعدادات المبيعات' : 'Sales settings'}</h2></>}<p>{isAr ? 'الأعضاء والأدوار والفرق ومخططات العمليات والطاقة والتغطية — نفس إعدادات الإعدادات ← الفريق ← مساحات العمل ← المبيعات.' : 'Members, roles, teams, process canvases, capacity and coverage — the same settings as Settings → Team → Workspaces → Sales.'}</p></div></div>
  <WorkspacesSettings only="sales" />
  </div>;
}

import { Link } from 'react-router-dom';
import WorkspacesSettings from '@/pages/Settings/Workspaces/WorkspacesSettings';
import { useAppStore } from '@/stores/appStore';
import { useAccessStore } from '@/lib/access/useAccess';
import { useFrameDrawsTitle } from '@/components/layout/WorkspaceFrame';
import '@/pages/Settings/settings.css';
/**
 * Sales → Settings is the Sales workspace's own settings — the same screen as
 * Settings → Team & access → Workspaces → Sales — for Sales managers who are not system
 * administrators. The legacy page (team list, daily limits, project interest,
 * timings) moved there on 2026-10-11 (migration 20261011090000).
 */
export default function SalesSettingsPage() {
    const isAr = useAppStore(s => s.language) === 'ar';
    // The workspace frame already draws «إعدادات المبيعات» (S1 audit B4).
    const frameDrawsTitle = useFrameDrawsTitle();
    // Someone who holds only the assistant's permission is pointed to its one home, the WhatsApp workspace (owner, 15 Dec 2026).
    const configures = useAccessStore(s => !s.me || s.me.is_owner || s.me.workspaces.some(w => w.kind === 'sales' && w.can_configure));
    if (!configures) return <div className="app-settings"><section className="settings-std__empty">
      <h2 className="settings-std__section-title">{isAr ? 'مساعد واتساب' : 'WhatsApp assistant'}</h2>
      <p className="settings-std__desc" style={{ margin: '4px 0 12px' }}>{isAr ? 'إعدادات المساعد في مكان واحد: مساحة واتساب ← الردود الآلية والمساعد.' : 'The assistant\'s settings are in one place: WhatsApp workspace → Auto-replies and assistant.'}</p>
      <Link className="settings-std__link" to="/whatsapp-workspace/automations?view=assistant">{isAr ? 'فتح إعدادات المساعد' : 'Open the assistant settings'}</Link>
    </section></div>;
    return <div className="app-settings"><div className="app-work-heading"><div>{!frameDrawsTitle && <><p className="app-eyebrow">{isAr ? 'مساحة المبيعات' : 'SALES WORKSPACE'}</p><h2>{isAr ? 'إعدادات المبيعات' : 'Sales settings'}</h2></>}<p>{isAr ? 'الأعضاء والأدوار والمهام والدوام والبيع، في خمس مجموعات — نفس إعدادات الإعدادات ← الفريق والصلاحيات ← مساحات العمل ← المبيعات.' : 'Members, roles, tasks and hours, and selling, in five groups — the same settings as Settings → Team & access → Workspaces → Sales.'}</p></div></div>
  <WorkspacesSettings only="sales" />
  </div>;
}

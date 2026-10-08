/**
 * Archived: the legacy Marketing surfaces/capabilities editor was retired when
 * Marketing moved onto workspaces (docs/workspaces-access.md). Roles,
 * permissions and visibility are now edited in Team & Access → Workspaces.
 * The previous implementation is in Git history.
 */
import { Link } from 'react-router-dom';

export default function SettingsAccess({ isAr }: { canManage?: boolean; isAr: boolean; embedded?: boolean }) {
  return (
    <div className="card" style={{ padding: 18 }}>
      <p style={{ marginBottom: 8 }}>
        {isAr
          ? 'أدوار التسويق وصلاحياتها انتقلت إلى مساحة عمل التسويق.'
          : 'Marketing roles and permissions moved to the Marketing workspace.'}
      </p>
      <Link to="/settings/team?tab=workspaces">{isAr ? 'فتح مساحات العمل' : 'Open Workspaces'}</Link>
    </div>
  );
}

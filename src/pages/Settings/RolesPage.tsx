/**
 * Archived: Sales "jobs" (the legacy `roles` table, domain = sales) were
 * retired when Sales moved onto workspaces (docs/workspaces-access.md). Old
 * links land on Team & Access → Workspaces. The previous editor is in Git
 * history.
 */
import { Navigate } from 'react-router-dom';

export default function RolesPage() {
  return <Navigate to="/settings/team?tab=workspaces" replace />;
}

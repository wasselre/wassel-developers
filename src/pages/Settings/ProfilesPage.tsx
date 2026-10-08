/**
 * Archived: access levels (`profiles`) now only distinguish System
 * administrator from Team member; pages, record types and WhatsApp visibility
 * follow workspace roles (docs/workspaces-access.md). Old links land on Team &
 * Access → Workspaces. The previous editor is in Git history.
 */
import { Navigate } from 'react-router-dom';

export default function ProfilesPage() {
  return <Navigate to="/settings/team?tab=workspaces" replace />;
}

/**
 * «الفريق والصلاحيات» — Team & Access (architecture cleanup D28/D29, 2026-09-29).
 *
 * ONE page for everything about who is on the team and what they can do, built
 * around the person. Each tab is the existing screen, unchanged underneath, so
 * every engine keeps its own table and rules:
 *   people    — accounts and account type (System administrator / Team
 *               member) per person (UsersPage)
 *   workspaces — the workspace access model (docs/workspaces-access.md): per
 *               workspace members, roles with Own/Team/All visibility, teams,
 *               task types, workflows and capacity. It replaced the Sales
 *               jobs, Marketing roles and Access levels tabs.
 */
import { Users, UsersRound, LayoutGrid } from 'lucide-react';
import { useAccessStore, useHas } from '@/lib/access/useAccess';
import SettingsTabsShell from './components/SettingsTabsShell';
import UsersPage from './UsersPage';
import WorkspacesSettings from './Workspaces/WorkspacesSettings';

export default function TeamAccessPage() {
  // People needs users.manage or users.invite; a workspace's tabs, its workspace.settings.view.
  const canManagePeople = useHas('technical', 'users.manage');
  const canInvite = useHas('technical', 'users.invite');
  const canWorkspaces = useAccessStore((s) => s.me?.workspaces.some((w) => w.can_configure) ?? false);
  return (
    <SettingsTabsShell
      titleAr="الفريق والصلاحيات"
      titleEn="Team & Access"
      descAr="كل ما يخص أعضاء الفريق: حساباتهم، ومساحات العمل التي ينتمون إليها، وأدوارهم وصلاحياتهم."
      descEn="Everything about the team: accounts, the workspaces they belong to, and their roles and permissions."
      icon={UsersRound}
      color="#4F46E5"
      tabs={[
        { id: 'workspaces', page: 'settings_team', allowed: canWorkspaces, ar: 'مساحات العمل', en: 'Workspaces', icon: LayoutGrid, render: () => <WorkspacesSettings /> },
        { id: 'people', page: 'settings_team', allowed: canManagePeople || canInvite, ar: 'الأشخاص', en: 'People', icon: Users, render: () => <UsersPage /> },
      ]}
    />
  );
}

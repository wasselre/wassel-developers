/**
 * «الفريق والصلاحيات» — Team & Access (architecture cleanup D28/D29, 2026-09-29).
 *
 * ONE page for everything about who is on the team and what they can do, built
 * around the person. Each tab is the existing screen, unchanged underneath, so
 * every engine keeps its own table and rules:
 *   people    — accounts, access level and WhatsApp visibility per person
 *               (UsersPage)
 *   access    — access levels = `profiles` (pages + records the Sales app shows),
 *               with WhatsApp chat visibility as a section (it only ever edited
 *               the chats entry of a profile)
 *   workspaces — the workspace access model (docs/workspaces-access.md): per
 *               workspace members, roles with Own/Team/All visibility, teams,
 *               task types, workflows and capacity. It replaced the separate
 *               Sales jobs and Marketing roles tabs.
 */
import { Users, Shield, UsersRound, LayoutGrid } from 'lucide-react';
import SettingsTabsShell from './components/SettingsTabsShell';
import UsersPage from './UsersPage';
import ProfilesPage from './ProfilesPage';
import WhatsAppPermissionsPage from './WhatsAppPermissionsPage';
import WorkspacesSettings from './Workspaces/WorkspacesSettings';

export default function TeamAccessPage() {
  return (
    <SettingsTabsShell
      titleAr="الفريق والصلاحيات"
      titleEn="Team & Access"
      descAr="كل ما يخص أعضاء الفريق: حساباتهم، ومساحات العمل التي ينتمون إليها، وأدوارهم وصلاحياتهم."
      descEn="Everything about the team: accounts, the workspaces they belong to, and their roles and permissions."
      icon={UsersRound}
      color="#4F46E5"
      tabs={[
        { id: 'workspaces', ar: 'مساحات العمل', en: 'Workspaces', icon: LayoutGrid, render: () => <WorkspacesSettings /> },
        { id: 'people', ar: 'الأشخاص', en: 'People', icon: Users, render: () => <UsersPage /> },
        {
          id: 'access', ar: 'مستويات الوصول', en: 'Access levels', icon: Shield,
          render: () => (
            <>
              <ProfilesPage />
              <WhatsAppPermissionsPage />
            </>
          ),
        },
      ]}
    />
  );
}

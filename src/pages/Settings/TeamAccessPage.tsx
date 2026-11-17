/**
 * «الفريق والصلاحيات» — Team & access (architecture cleanup D28/D29, 2026-09-29; one page per workspace 17 Nov 2026).
 *
 * Two tabs: the workspaces this person may configure (a list) and the people (UsersPage). A workspace opens as its
 * own page, `?workspace=<kind>&group=<group>`, with one tab row of its groups; a reload or a shared link opens the
 * same workspace and group. Every engine keeps its own table and rules (docs/workspaces-access.md).
 */
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Users, UsersRound, LayoutGrid } from 'lucide-react';
import { useAccessStore, useHas } from '@/lib/access/useAccess';
import { useAppStore } from '@/stores/appStore';
import { PageTop } from '@/components/ui/standard/PageTop';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import SettingsTabsShell from './components/SettingsTabsShell';
import UsersPage from './UsersPage';
import WorkspacesSettings from './Workspaces/WorkspacesSettings';
import { nameOf } from './Workspaces/ui';
import './settings.css';

const TITLE = { ar: 'الفريق والصلاحيات', en: 'Team & access' };

export default function TeamAccessPage() {
  // People needs users.manage or users.invite; a workspace's tabs, its workspace.settings.view.
  const canManagePeople = useHas('technical', 'users.manage');
  const canInvite = useHas('technical', 'users.invite');
  const canWorkspaces = useAccessStore((s) => s.me?.workspaces.some((w) => w.can_configure) ?? false);
  const [params] = useSearchParams();
  if (params.get('workspace') && canWorkspaces) return <WorkspacePage />;
  return (
    <SettingsTabsShell
      titleAr={TITLE.ar}
      titleEn={TITLE.en}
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

/** One workspace's settings as its own page: breadcrumb back to the list, its name as the title, one tab row. */
function WorkspacePage() {
  const isAr = useAppStore((s) => s.language === 'ar');
  const narrow = useNarrowScreen();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const key = params.get('workspace');
  const workspace = useAccessStore((s) => s.me?.workspaces.find((w) => w.can_configure && (w.kind === key || w.id === key)));
  const team = isAr ? TITLE.ar : TITLE.en;
  const listHref = '/settings/team?tab=workspaces';
  const name = workspace ? nameOf(isAr, workspace) : (isAr ? 'مساحة العمل' : 'Workspace');
  const Back = isAr ? ArrowRight : ArrowLeft;
  return (
    <div className={`settings-std${narrow ? ' settings-std--phone' : ''}`} style={{ maxWidth: '72rem' }}>
      {narrow && (
        <Link to={listHref} className="settings-std__more" style={{ alignSelf: 'flex-start', textDecoration: 'none' }}>
          <Back aria-hidden="true" /><span>{isAr ? 'مساحات العمل' : 'Workspaces'}</span>
        </Link>
      )}
      <PageTop title={name} phone={narrow} onNavigate={(href) => navigate(href)}
        subtitle={isAr ? 'أعضاء هذه المساحة وأدوارها وطريقة عملها.' : "This workspace's members, roles and way of working."}
        breadcrumb={[{ label: isAr ? 'الإعدادات' : 'Settings', href: '/settings' }, { label: team, href: listHref }, { label: name }]} />
      {workspace
        ? <WorkspacesSettings only={workspace.kind} />
        : <p className="settings-std__empty">{isAr ? 'هذه المساحة غير موجودة أو لا تملك صلاحية ضبطها.' : 'This workspace does not exist or you cannot configure it.'}</p>}
    </div>
  );
}

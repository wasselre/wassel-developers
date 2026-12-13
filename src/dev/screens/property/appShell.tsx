/**
 * The app's own frame around a property preview (?frame=shell): the real side menu, top bar and Property management
 * section bar, so a page gets exactly the room it has in the app. At 820 px the open side menu takes 280 px.
 * ?menu=closed folds the side menu to its icons. Development only.
 */
import { useState, type ReactNode } from 'react';
import Header from '@/components/layout/Header';
import Sidebar from '@/components/layout/Sidebar';
import { APP_FRAME_CLASS, APP_MAIN_CLASS } from '@/components/layout/appFrame';
import { WorkspaceFrame } from '@/components/layout/WorkspaceFrame';
import { appLocalStorage } from '@/lib/isolation/storage';
import { TaskPageBoundary } from '@/components/ui/standard/TaskPageHost';
import { PmRoom } from '@/pages/PropertyManagement/pmRoom';
import { PM_SECTIONS } from '@/pages/PropertyManagement/sections';
import '@/pages/Sales/sales.css';
import '@/pages/Sales/salesNav.css';

const closed = new URLSearchParams(window.location.search).get('menu') === 'closed';
// The same saved choice the menu's own fold button writes.
appLocalStorage.setItem('sidebar_collapsed', String(closed));

/** The section a preview screen belongs to in the app's bar. */
const SECTION: Record<string, string> = { agreements: 'leasing', lease: 'leasing', inspection: 'leasing', ejar: 'leasing', imports: 'settings', papers: 'settings' };

export function AppShellFrame({ screen, language, children }: { screen: string; language: 'ar' | 'en'; children: ReactNode }) {
  const [menu, setMenu] = useState(false), isAr = language === 'ar';
  const bar = <div className="app-sales app-sales-workspace" dir={isAr ? 'rtl' : 'ltr'}>
    <WorkspaceFrame label={isAr ? 'أقسام إدارة الأملاك' : 'Property management sections'} title="own" active={SECTION[screen] ?? screen}
      tabs={PM_SECTIONS.map((s) => ({ key: s.key, label: isAr ? s.ar : s.en, href: `/property-management/${s.key}`, icon: s.icon }))}>
      <div>{children}</div>
    </WorkspaceFrame>
  </div>;
  return <div className={APP_FRAME_CLASS}>
    <Sidebar mobileOpen={menu} onMobileClose={() => setMenu(false)} />
    <div className="main-content"><Header onMenuClick={() => setMenu(true)} /><main className={APP_MAIN_CLASS}>{screen === 'portal' ? children : <PmRoom><TaskPageBoundary>{bar}</TaskPageBoundary></PmRoom>}</main></div>
  </div>;
}

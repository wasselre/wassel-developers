import type { ReactNode } from 'react';
import Sidebar from '@/components/layout/Sidebar';
import { APP_FRAME_CLASS, APP_MAIN_CLASS } from '@/components/layout/appFrame';
import { appLocalStorage } from '@/lib/isolation/storage';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';

import '@/pages/Sales/sales.css';

const menu = new URLSearchParams(window.location.search).get('menu');
// The menu reads its state when it first draws, as after a reload.
if (menu) appLocalStorage.setItem('sidebar_collapsed', String(menu === 'closed'));

/**
 * ?menu=open|closed: a preview's page beside the app's real side menu, with the app's own widths, so a tablet is
 * checked as people see it. Without it, the preview's own <main className>. `workspace` adds the Sales workspace's wrapper.
 */
export function PreviewMenuFrame({ className, workspace = false, children }: { className: string; workspace?: boolean; children: ReactNode }) {
  const direction = standardDirection(useStandardLanguage());
  if (menu !== 'open' && menu !== 'closed') return <main className={className}>{children}</main>;
  return (
    <div className={APP_FRAME_CLASS} data-preview-menu={menu}>
      <Sidebar mobileOpen={false} onMobileClose={() => undefined} />
      <div className="main-content">
        <main className={APP_MAIN_CLASS}>
          {workspace ? <div className="app-sales app-sales-workspace" dir={direction}>{children}</div> : children}
        </main>
      </div>
    </div>
  );
}

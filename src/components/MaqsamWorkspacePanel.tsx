import { ExternalLink, Phone, RefreshCw, AudioLines } from 'lucide-react';
import { useInRouterContext, useMatch } from 'react-router-dom';
import { useAppStore } from '@/stores/appStore';
import { maqsamEnabled } from '@/lib/maqsam/client';
import { maqsamPortalUrl } from '@/lib/maqsam/external';
import MaqsamReceiver from './MaqsamReceiver';
import './maqsam.css';

export default function MaqsamWorkspacePanel() {
  const inRouter = useInRouterContext();
  return inRouter ? <RoutedWorkspacePanel/> : <WorkspacePanel/>;
}

function RoutedWorkspacePanel() {
  const isWorkQueue = useMatch('/sales-workspace/work-queue');
  const isClients = useMatch('/sales-workspace/clients');
  // The work queue and client list use their row-level call actions without a workspace banner.
  return isWorkQueue || isClients ? null : <WorkspacePanel/>;
}

function WorkspacePanel() {
  const isAr = useAppStore(s => s.language === 'ar');
  const enabled = maqsamEnabled();
  if (!enabled) return null;
  return <section className="app-panel maqsam-workspace" aria-label={isAr ? 'مقسم' : 'Maqsam'}>
    <div className="maqsam-workspace-copy"><h2><Phone size={18}/>{isAr ? 'مقسم' : 'Maqsam'}<span className="app-chip">{enabled ? (isAr ? 'الربط مفعّل' : 'Integration enabled') : (isAr ? 'الربط غير مفعّل' : 'Not activated')}</span></h2>
      <p>{enabled ? (isAr ? 'افتح هاتف الاستقبال للعمل على مكالماتك أثناء التنقل في التطبيق.' : 'Open the receiving phone to handle calls while moving through the app.') : (isAr ? 'المكالمات مستمرة عبر مقسم كالمعتاد. الاتصال والاستقبال والتسجيلات والمزامنة داخل التطبيق غير مفعّلة حالياً.' : 'Calls continue through Maqsam as usual. Calling, ringing, recordings and sync inside the app are currently disabled.')}</p>
    </div>
    <div className="maqsam-workspace-actions"><a className="maqsam-secondary" href={maqsamPortalUrl} target="_blank" rel="noopener noreferrer"><ExternalLink size={16}/>{isAr ? 'فتح مقسم' : 'Open Maqsam'}</a><MaqsamReceiver/>
      {!enabled && <><button type="button" className="maqsam-secondary" disabled><AudioLines size={16}/>{isAr ? 'التسجيلات' : 'Recordings'}</button><button type="button" className="maqsam-secondary" disabled><RefreshCw size={16}/>{isAr ? 'المزامنة' : 'Sync'}</button></>}
    </div>
  </section>;
}

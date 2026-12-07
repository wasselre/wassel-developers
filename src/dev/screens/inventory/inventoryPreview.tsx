import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { Button } from '@/components/ui/standard/Button';
import { backIcon } from '@/components/ui/standard/icons';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { installAccessPreviewRpc } from '@/lib/access/client';
import { useAccessStore } from '@/lib/access/useAccess';
import { installInventoryPreviewRpc } from '@/lib/inventory/client';
import InventoryHome from '@/pages/ProjectsInventory/InventoryHome';
import { useAppStore } from '@/stores/appStore';
import { buildInventoryFixture, type InventoryFixtureStatus, type InventoryRole } from './inventoryFixture';
import '@/index.css';
import '@/lib/i18n';
import '@/components/ui/standard/tokens.css';
import './inventoryPreview.css';

if (!import.meta.env.DEV) throw new Error('Projects & Inventory design preview is development-only.');

/*
 * The real Projects & Inventory page (InventoryHome) on sample data, for review without signing in.
 *   ?role=manager|viewer                     the manager adds and edits projects and units and sets the discount; the
 *                                            viewer only looks
 *   ?status=loading|empty|failed|no-access   the five states (S1–S4), set up through the stores the screen reads
 *   ?lang=en                                 English
 *   ?pm=1                                    adds a private owner's building added from Property management: its own
 *                                            project, its units «مُدارة، ليست للبيع» / "Managed, not for sale"
 *   ?fail=backend|save|refused               the commercial inventory backend down (records read-only), a refused
 *                                            discount save, or the server refusing this role the inventory's figures
 *                                            (42501, RV-SI-2: view-only, never "cannot be reached")
 *   ?section=projects                        opens a section (overview, projects, units, partners, material); the page
 *                                            then runs on the app's own addresses under this file (/projects-inventory/…)
 * Nothing here reaches Supabase or any network: every request outside this page's own files is refused, and every
 * backend call the screen makes is answered by the sample data below.
 */
const BASE = '/design-standard-inventory-preview.html';
const params = new URLSearchParams(window.location.search);
const role: InventoryRole = params.get('role') === 'viewer' ? 'viewer' : 'manager';
const statuses: InventoryFixtureStatus[] = ['loading', 'empty', 'failed', 'no-access'];
const status: InventoryFixtureStatus = statuses.find((value) => value === params.get('status')) ?? 'ready';
const language = params.get('lang') === 'en' ? 'en' : 'ar';
const fail = params.get('fail');
// The dev server serves this file only at its own address, so a section is asked for with ?section= and moved into the
// router's address here, before the first render.
const section = params.get('section');
if (section && !window.location.pathname.startsWith(`${BASE}/`)) {
  params.delete('section');
  const query = params.toString();
  window.history.replaceState(null, '', `${BASE}/projects-inventory/${encodeURIComponent(section)}${query ? `?${query}` : ''}`);
}

const blocked = () => Promise.reject(new Error('The design preview makes no network requests.'));
const originalFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, window.location.origin);
  // Only this dev server's own module files load; the app's API and every other origin are refused.
  if (url.origin !== window.location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/rest/')) return blocked();
  return originalFetch(input, init);
};
window.WebSocket = class {
  constructor() {
    throw new Error('The design preview opens no sockets.');
  }
} as unknown as typeof WebSocket;

const fixture = buildInventoryFixture({ role, status, pmBuilding: params.get('pm') === '1' });
installAccessPreviewRpc(async (name) => {
  if (name === 'app_access_me') return fixture.access;
  if (name === 'app_modules_me') return [];
  throw new Error(`The design preview has no ${name}.`);
});
let discountLimit = fixture.discountLimit;
// The server's permission refusal, as PostgREST reports it (insufficient_privilege).
const refusal = () => Object.assign(new Error('Approved administrator access required'), { code: '42501' });
// What the screen asked the sample backend, for the rendered check (RV-SI-2: a viewer never runs the hold expiry).
const calls: string[] = [];
(window as unknown as { __inventoryCalls: string[] }).__inventoryCalls = calls;
installInventoryPreviewRpc(async (name, args) => {
  calls.push(name === 'app_inventory_action' ? `${name}:${String(args.p_action)}` : name);
  // The backend is down for the failed state and for ?fail=backend (the page then shows the records read-only).
  if (status === 'failed' || fail === 'backend') throw new Error('function app_inventory_snapshot_lean() does not exist');
  // As on the server: only an inventory editor (or a reservations manager) may run the hold expiry.
  if (name === 'app_inventory_action' && args.p_action === 'refresh') {
    if (role === 'viewer') throw refusal();
    return null;
  }
  if (name === 'app_inventory_snapshot_lean' && fail === 'refused') throw refusal();
  if (name === 'app_inventory_action' && args.p_action === 'settings') {
    if (fail === 'save') throw new Error('The sample backend refused the threshold.');
    discountLimit = Number((args.p_payload as { discount_limit?: number }).discount_limit);
    return null;
  }
  if (name === 'app_inventory_snapshot_lean') {
    return { records: fixture.snapshotRecords(), events: [], documents: [], discount_limit: discountLimit, server_time: new Date().toISOString() };
  }
  throw new Error(`The design preview has no ${name}.`);
});
useAccessStore.setState({ me: fixture.access, status: 'ready', error: '' });
useAppStore.setState({
  initialized: fixture.initialized,
  models: fixture.models,
  records: fixture.records,
  users: fixture.users,
  profiles: fixture.profiles,
  currentUserId: fixture.currentUserId,
  previewProfileId: null,
  language,
  saveRecord: async () => ({ status: 'conflict', kind: 'hard_stop', message: 'The design preview saves nothing.' }),
} as never);

/** Stands in for pages outside the inventory workspace; back returns to where the person was (F5). */
function Destination() {
  const navigate = useNavigate();
  const { '*': rest = '' } = useParams();
  const lang = useStandardLanguage();
  const isAr = lang === 'ar';
  const Back = backIcon(standardDirection(lang));
  return (
    <section className="design-inventory__destination" aria-labelledby="destination-title" data-path={rest}>
      <h1 id="destination-title">{isAr ? 'صفحة أخرى' : 'Another page'}</h1>
      <p>{isAr ? 'هذه الصفحة بديلة في المعاينة فقط.' : 'This page stands in for the real one in the preview.'}</p>
      <Button icon={<Back />} onClick={() => navigate(-1)}>{isAr ? 'رجوع' : 'Back'}</Button>
    </section>
  );
}

function Preview() {
  const lang = useStandardLanguage();
  const narrow = useNarrowScreen();
  React.useEffect(() => {
    document.documentElement.dir = standardDirection(lang);
    document.documentElement.lang = lang;
  }, [lang]);
  return (
    <BrowserRouter basename={BASE}>
      <div className={`design-inventory design-inventory--${narrow ? 'phone' : 'computer'}`} dir={standardDirection(lang)} lang={lang} data-role={role} data-status={status}>
        <p className="design-inventory__note">
          {lang === 'ar'
            ? `معاينة محلية · بيانات تجريبية · ${role === 'manager' ? 'مدير المخزون' : 'مشاهد'} · لا اتصال بالشبكة`
            : `Local preview · sample data · ${role === 'manager' ? 'inventory manager' : 'viewer'} · no network`}
        </p>
        <main className="design-inventory__main">
          <Routes>
            <Route path="/projects-inventory" element={<InventoryHome />} />
            <Route path="/projects-inventory/:section" element={<InventoryHome />} />
            <Route path="/" element={<InventoryHome />} />
            <Route path="*" element={<Destination />} />
          </Routes>
        </main>
      </div>
    </BrowserRouter>
  );
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><Preview /></React.StrictMode>);

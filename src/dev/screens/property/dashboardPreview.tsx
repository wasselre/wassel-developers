/**
 * Local QA for Property management → «لوحة المؤشرات» (docs/pm-dashboard.md; scripts/product/rendered/pm-dashboard.mjs), on
 * synthetic data with no network. Open /pm-dashboard-preview.html with:
 *   ?lang=en                         English
 *   ?status=loading|failed|empty     the other states (failed: every read fails until window.pmDashboardRecover() is called)
 *   ?only=portfolio,leasing,...      the sections the database returns (the others come back null, as without their keys)
 *   ?only=none                       no section at all: the no-access line
 *   ?rent=off                        rent and owner money still off
 *   ?owners=off                      no pm.parties.view: no owner filter
 *   ?frame=wide                      the page without the app's side menu (default: the app's 972 px content at 1366)
 * The real DashboardPage renders; only its one read is answered here. Calls are kept in window.pmDashboardCalls.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { installAccessPreviewRpc } from '@/lib/access/client';
import type { GrantScope, MyAccess } from '@/lib/access/types';
import { useAccessStore } from '@/lib/access/useAccess';
import { useAppStore } from '@/stores/appStore';
import { AppShellFrame } from './appShell';
import DashboardPage from '@/pages/PropertyManagement/dashboard/DashboardPage';
import { DashboardApiContext, type Dashboard, type DashboardApi, type DashboardQuery } from '@/pages/PropertyManagement/dashboard/dashboardApi';
import '@/index.css';
import '@/lib/i18n';
import '@/components/ui/standard/tokens.css';
import './preview.css';

if (!import.meta.env.DEV) throw new Error('The dashboard preview is development-only.');

const BASE = '/pm-dashboard-preview.html';
const params = new URLSearchParams(window.location.search);
const language = params.get('lang') === 'en' ? 'en' : 'ar';
const status = params.get('status') ?? 'ready';
const only = params.get('only')?.split(',').filter(Boolean) ?? null;
const rentOn = params.get('rent') !== 'off';
const appFrame = params.get('frame') !== 'wide';

const blocked = () => Promise.reject(new Error('The dashboard preview makes no network requests.'));
const originalFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, window.location.origin);
  if (url.origin !== window.location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/rest/')) return blocked();
  return originalFetch(input, init);
};

const TODAY = '2026-12-08';
const BUILDINGS = [
  { id: 'b1', name_ar: 'برج النخيل', name_en: 'Palm Tower', units: 24, occupied: 19, vacant: 4, unknown: 1 },
  { id: 'b2', name_ar: 'مجمع الياسمين السكني', name_en: 'Jasmine Residences', units: 36, occupied: 30, vacant: 5, unknown: 1 },
  { id: 'b3', name_ar: 'عمارة الروضة', name_en: 'Rawdah Building', units: 12, occupied: 8, vacant: 3, unknown: 1 },
  { id: 'b4', name_ar: 'مركز العليا التجاري', name_en: 'Olaya Business Centre', units: 18, occupied: 15, vacant: 2, unknown: 1 },
];
const OWNERS = [{ id: 'o1', name: 'الجوهرة عبدالرحمن الشهري' }, { id: 'o2', name: 'مازن عبدالعزيز السبيعي' }, { id: 'o3', name: 'ريان منصور الخالدي' }];

const B = (id: string) => { const b = BUILDINGS.find((x) => x.id === id)!; return { id: b.id, name_ar: b.name_ar, name_en: b.name_en }; };

function monthsBack(n: number) {
  const out: string[] = [];
  for (let i = n - 1; i >= 0; i -= 1) {
    const date = new Date(Date.UTC(2026, 11 - i, 1));
    out.push(date.toISOString().slice(0, 10));
  }
  return out;
}

function fixture({ months, building, owner }: DashboardQuery): Dashboard {
  const share = building ? (BUILDINGS.find((b) => b.id === building)?.units ?? 0) / 90 : owner ? 0.35 : 1;
  const scale = (value: number) => Math.round(value * share);
  const shown = building ? BUILDINGS.filter((b) => b.id === building) : BUILDINGS;
  const list = months === 3 ? monthsBack(3) : months === 6 ? monthsBack(6) : monthsBack(12);
  const empty = status === 'empty';
  const zero = (value: number) => (empty ? 0 : value);
  const wants = (key: string) => !only || only.includes(key);
  const portfolio = {
    buildings: zero(shown.length), units: zero(shown.reduce((s, b) => s + b.units, 0)),
    occupancy: { occupied: zero(shown.reduce((s, b) => s + b.occupied, 0)), vacant: zero(shown.reduce((s, b) => s + b.vacant, 0)), unknown: zero(shown.reduce((s, b) => s + b.unknown, 0)) },
    readiness: { ready: zero(scale(62)), inspection_required: zero(scale(9)), repair: zero(scale(6)), cleaning: zero(scale(4)), blocked: zero(scale(2)) },
    marketing: { published: zero(scale(11)), approved: zero(scale(3)), paused: zero(scale(1)), not_authorised: zero(scale(70)), withdrawn: 0 },
    by_building: empty ? [] : [...shown].sort((a, b) => b.vacant - a.vacant),
  };
  const leasing = {
    active: zero(scale(72)), expiring: { past: zero(scale(2)), d30: zero(scale(4)), d60: zero(scale(9)), d90: zero(scale(15)) }, renewals: zero(scale(18)),
    new_by_month: list.map((month, i) => ({ month, count: zero(scale([3, 5, 2, 6, 4, 7, 3, 5, 8, 4, 6, 5][i % 12]!)) })),
    average_annual_rent: empty ? null : 64500, rent_counted: zero(scale(72)),
  };
  const due = (i: number) => scale(560000 + ((i * 37) % 9) * 9000);
  const collections = rentOn ? {
    rent_enabled: true as const, due_month: zero(scale(603664.58)), collected_month: zero(scale(1000)), late_total: zero(scale(608472.92)), late_leases: zero(scale(18)),
    by_month: list.map((month, i) => ({ month, due: zero(due(i)), collected: zero(i === list.length - 1 ? scale(1000) : Math.round(due(i) * (0.72 + ((i * 13) % 20) / 100))) })),
    late_by_age: [
      { band: '0_30' as const, amount: zero(scale(97006.25)), leases: zero(scale(6)) }, { band: '31_60' as const, amount: zero(scale(55000)), leases: zero(scale(3)) },
      { band: '61_90' as const, amount: zero(scale(50000)), leases: zero(scale(2)) }, { band: '90_plus' as const, amount: zero(scale(406466.67)), leases: zero(scale(7)) }],
    top_late: empty ? [] : [
      { lease_id: 'l1', number: 'L-1001', overdue: 186050, since: '2026-01-28', unit: { id: 'u1', label: 'مكتب 501', building: B('b4') }, tenant: { id: 't1', name: 'الجوهرة عبدالرحمن الشهري' } },
      { lease_id: 'l2', number: 'L-1002', overdue: 55000, since: '2026-05-27', unit: { id: 'u2', label: 'شقة 402', building: B('b2') }, tenant: { id: 't2', name: 'ريان منصور الخالدي' } },
      { lease_id: 'l3', number: 'L-1003', overdue: 50000, since: '2026-09-15', unit: { id: 'u3', label: 'شقة 501', building: B('b1') }, tenant: { id: 't3', name: 'أسماء منصور الرشيد' } },
      { lease_id: 'l4', number: 'L-1004', overdue: 47006.25, since: '2026-12-02', unit: { id: 'u4', label: 'مكتب 102', building: B('b4') }, tenant: { id: 't4', name: 'مازن عبدالعزيز السبيعي' } },
      { lease_id: 'l5', number: 'L-1005', overdue: 46500, since: '2026-03-19', unit: { id: 'u5', label: 'شقة 501', building: B('b2') }, tenant: { id: 't5', name: 'الجوهرة عبدالرحمن الشهري' } }].slice(0, Math.max(1, scale(5))),
  } : { rent_enabled: false as const };
  const ownerMoney = rentOn ? {
    rent_enabled: true as const, scope: (building || owner ? 'owners' : 'all') as 'owners' | 'all', owners: building ? 2 : owner ? 1 : OWNERS.length, due_to_owners: zero(scale(2669587.72)),
    paid_by_month: list.map((month, i) => ({ month, amount: zero(scale(i % 4 === 1 ? 0 : 180000 + ((i * 29) % 7) * 21000)), count: zero(scale(3)) })),
    statements_issued: zero(scale(months * 3)), awaiting_approval: { count: zero(scale(3)), amount: zero(scale(84500)) }, awaiting_transfer: { count: zero(scale(2)), amount: zero(scale(41250)) },
  } : { rent_enabled: false as const };
  const maintenance = {
    open: zero(scale(23)), by_status: { new: zero(scale(6)), triaged: zero(scale(3)), quoting: zero(scale(4)), awaiting_approval: zero(scale(2)), approved: zero(scale(1)), scheduled: zero(scale(4)), in_progress: zero(scale(3)) },
    by_urgency: { emergency: zero(scale(2)), high: zero(scale(5)), normal: zero(scale(13)), low: zero(scale(3)) }, closed: zero(scale(41)), average_days_to_close: empty ? null : 6.4,
    spend: rentOn && wants('owner_money') ? { // the database sends spend only with Finance's key, which owner money also needs
      total: zero(scale(212400)),
      by_month: list.map((month, i) => ({ month, buildings: empty ? [] : shown.map((b, j) => ({ building: b.id, amount: scale(((i + j * 3) % 5) * 4200 + 1800) })) })),
      buildings: empty ? [] : shown.map((b, j) => ({ id: b.id, name_ar: b.name_ar, name_en: b.name_en, amount: 60000 - j * 9000 })),
    } : null,
  };
  const agreements = { active: zero(scale(14)), expiring: { past: zero(scale(1)), d30: zero(scale(1)), d60: zero(scale(2)), d90: zero(scale(4)) }, open_ended: zero(scale(3)),
    papers: { agreements_unsigned: zero(scale(2)), leases_without_ejar: zero(scale(3)), leases_without_paper: zero(scale(9)) } };
  return {
    as_of: `${TODAY}T09:26:00+03:00`, today: TODAY, months, from: list[0]!, rent_enabled: rentOn, filters: { building, owner },
    options: { buildings: BUILDINGS.map(({ id, name_ar, name_en }) => ({ id, name_ar, name_en })), owners: params.get('owners') === 'off' ? null : OWNERS },
    portfolio: wants('portfolio') ? portfolio : null, leasing: wants('leasing') ? leasing : null, collections: wants('collections') ? collections : null,
    owner_money: wants('owner_money') ? ownerMoney : null, maintenance: wants('maintenance') ? maintenance : null, agreements: wants('agreements') ? agreements : null,
  };
}

const calls: DashboardQuery[] = [];
// React's development double effect reads twice on open, so a failed read recovers only when the check says so.
let recovered = false;
Object.assign(window, { pmDashboardCalls: calls, pmDashboardRecover: () => { recovered = true; } });
const api: DashboardApi = {
  read: async (query) => {
    calls.push(query);
    await new Promise((resolve) => setTimeout(resolve, 40));
    if (status === 'loading') return new Promise<never>(() => undefined);
    if (status === 'failed' && !recovered) throw new Error('read failed');
    return fixture(query);
  },
};

const ME = { id: 'qa-user', name: 'مدير الأملاك', name_en: 'Property manager' };
const KEYS = ['pm.dashboard.view', 'pm.today.view', 'pm.properties.view', 'pm.leasing.view', 'pm.rent.view', 'pm.finance.view', 'pm.maintenance.view', 'pm.agreements.view', 'pm.papers.view', 'pm.parties.view'];
const access = {
  user_id: ME.id, is_owner: false, kinds: [], model_grants: [],
  workspaces: [{ id: 'sample-pm', kind: 'property', name_en: 'Property management', name_ar: 'إدارة الأملاك', member: true, can_configure: false,
    permissions: Object.fromEntries(KEYS.map((key) => [key, 'all' as GrantScope])) }],
} as MyAccess;
installAccessPreviewRpc(async (name) => {
  if (name === 'app_access_me') return access;
  if (name === 'app_modules_me') return [];
  throw new Error(`The dashboard preview has no ${name}.`);
});
useAccessStore.setState({ me: access, status: 'ready', error: '' });
useAppStore.setState({ language, initialized: true, currentUserId: ME.id, authUid: ME.id,
  users: [{ id: ME.id, name_ar: ME.name, name_en: ME.name_en, profile_id: 'sample', is_active: true }],
  profiles: [{ id: 'sample', name: 'Sample', is_admin: false, permissions: {} }] } as never);

function Preview() {
  const lang = useStandardLanguage();
  const narrow = useNarrowScreen();
  React.useEffect(() => { document.documentElement.dir = standardDirection(lang); document.documentElement.lang = lang; }, [lang]);
  const screen = <DashboardApiContext.Provider value={api}>
    <Routes><Route path="*" element={<DashboardPage />} /></Routes>
  </DashboardApiContext.Provider>;
  // ?frame=shell: inside the app's real side menu, top bar and section bar.
  if (params.get('frame') === 'shell') return <BrowserRouter basename={BASE}><AppShellFrame screen="dashboard" language={lang}>{screen}</AppShellFrame></BrowserRouter>;
  return <BrowserRouter basename={BASE}>
    <div className={`property-preview property-preview--${narrow ? 'phone' : 'computer'}${appFrame ? ' property-preview--app' : ''}`} dir={standardDirection(lang)} lang={lang}>
      <p className="property-preview__note">{lang === 'ar' ? 'معاينة محلية · بيانات تجريبية · لا اتصال بالشبكة' : 'Local preview · sample data · no network'}</p>
      <main className="property-preview__main">
        {screen}
      </main>
    </div>
  </BrowserRouter>;
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><Preview /></React.StrictMode>);

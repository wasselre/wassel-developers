/**
 * DEV-only: the real Content pages (packages, outdated materials, styles, and the library's versions panel) on typed
 * synthetic data, for the rendered check scripts/product/rendered/mktcontent.mjs. No network: the content API and the
 * AI cost estimate are replaced in place; nothing is saved anywhere but this page's memory.
 *   ?lang=ar|en
 *   ?role=maker|viewer|none   maker holds every Content key; viewer only the view keys; none holds none
 *   ?status=loading|empty|failed
 *   ?fail=<method>            that one write fails once (createPackage, prepareUpdate, decideFlag, setDefaultStyle, addVersion)
 */
import { useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { useAccessStore } from '@/lib/access/useAccess';
import { aiUsageApi } from '@/lib/aiUsage/client';
import { useMarketingClientsStore, type MarketingClient } from '@/lib/marketingClients';
import { WriterError } from '@/lib/studioWriter/client';
import { contentApi, type MaterialFlag, type PackageRow, type StylesOverview } from '@/lib/marketingContent/api';
import type { WorkspaceData } from '@/lib/marketingOS/app';
import { Studio } from '@/pages/Marketing/StudioWorkspace';
import { PackagesPage } from '@/pages/Marketing/content/PackagesPage';
import { OutdatedPage } from '@/pages/Marketing/content/OutdatedPage';
import { StylesPage } from '@/pages/Marketing/content/StylesPage';
import { MaterialVersions } from '@/pages/Marketing/content/MaterialVersions';
import { UndoProvider } from '@/components/ui/standard/UndoProvider';
import { APP_FRAME_CLASS, APP_MAIN_CLASS } from '@/components/layout/appFrame';
import { useAppStore } from '@/stores/appStore';
import '@/index.css';
import '@/brand.css';
import '@/components/ui/standard/tokens.css';
import i18n from '@/lib/i18n';

if (!import.meta.env.DEV) throw new Error('The Content preview is development-only.');
const params = new URLSearchParams(location.search);
const lang = params.get('lang') === 'en' ? 'en' : 'ar';
const role = params.get('role') ?? 'maker';
const status = params.get('status');
const failOnce = new Set((params.get('fail') ?? '').split(',').filter(Boolean));
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const COMPANY = uuid(1), AGENCY = uuid(2), P1 = uuid(11), P2 = uuid(12);
const now = Date.now(), ago = (h: number) => new Date(now - h * 3_600_000).toISOString();
export const calls: Array<{ method: string; args: unknown[] }> = [];
(window as unknown as { __calls: typeof calls }).__calls = calls;

const keys = role === 'none' ? [] : role === 'viewer'
  ? ['content.packages_view', 'content.outdated_view', 'content.styles_view', 'assets.usage_view']
  : ['content.packages_view', 'content.package_make', 'content.outdated_view', 'content.outdated_update', 'content.recheck', 'content.styles_view', 'content.styles_default', 'assets.usage_view', 'assets.edit_image'];
useAccessStore.setState({
  me: { user_id: uuid(90), is_owner: false, kinds: [], model_grants: [],
    workspaces: [{ id: uuid(30), kind: 'marketing', name_en: 'Marketing', name_ar: 'التسويق', member: true, can_configure: false, permissions: Object.fromEntries(keys.map((k) => [k, 'all'])) }] },
  status: 'ready', error: '',
} as never);
useAppStore.setState({ language: lang, currentUserId: uuid(90), authUid: uuid(90) } as never);
void i18n.changeLanguage(lang);
document.documentElement.lang = lang; document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';

const client = (id: string, ar: string, en: string, isDefault: boolean): MarketingClient => ({
  id, is_default: isDefault, name_ar: ar, name_en: en, status: 'active', sales_source: 'entered', note: null, created_at: ago(900),
  writing_profile_id: null, design_profile_id: null, brochure_profile_id: null, identities: [],
});
useMarketingClientsStore.setState({ status: 'ready', error: null, load: async () => undefined, me: {
  default_client_id: COMPANY, has_agency_clients: true, agency_clients_open: true, scope: 'all',
  can: { manage: true, staff: true, publishing: true, approvals: true, client_answer: false },
  clients: [client(COMPANY, 'الشركة نفسها', 'The company', true), client(AGENCY, 'دار الواحة للتطوير', 'Dar Al Waha Development', false)],
} } as never);

const pkg = (n: number, over: Partial<PackageRow>): PackageRow => ({
  id: uuid(100 + n), client_id: COMPANY, project_id: P1, project_name: 'مشروع النخيل', campaign_id: null, title: `حزمة ${n}`, idea: null,
  goals: ['introduce'], cta: null, purpose: 'paid', parts: ['text', 'design'], formats: [], brochure_orientation: 'portrait', brochure_language: 'ar',
  writing_profile_id: null, design_profile_id: null, brochure_profile_id: null, replaces: null, attention: null, content_id: null,
  created_by: uuid(90), created_at: ago(30 + n), updated_at: ago(n), card: null, design: null, brochure: null, flags: 0, ...over,
});
let packages: PackageRow[] = status === 'empty' ? [] : [
  pkg(1, { title: 'إطلاق المرحلة الثانية', idea: 'بيوت للعائلات قرب المدارس، بأسعار تبدأ من 850 ألفًا.',
    card: { id: uuid(201), step: 'words', attention: null, content_id: uuid(301), archived: false },
    design: { id: uuid(211), step: 'drawing', attention: null, content_id: null, drawn: 1, archived: false }, content_id: uuid(301) }),
  pkg(2, { title: 'عرض نهاية السنة', parts: ['text', 'design', 'brochure'],
    card: { id: uuid(202), step: 'approved', attention: null, content_id: uuid(302), archived: false },
    design: { id: uuid(212), step: 'brief', attention: 'budget', content_id: null, drawn: 0, archived: false },
    brochure: null, attention: [{ part: 'brochure', code: 'off', ar: 'صانع البروشورات متوقف في هذه الشركة.', en: 'The brochure designer is off for this company.' }] }),
  pkg(3, { title: 'تحديث: أسعار فلل الصف الأول', client_id: AGENCY, project_id: P2, project_name: 'أبراج الواحة', parts: ['text'],
    replaces: { kind: 'post', id: uuid(303), note: 'تغيّر سعر النوع (أ) من 1,200,000 إلى 1,150,000' },
    card: { id: uuid(203), step: 'approved', attention: null, content_id: uuid(303), archived: false } }),
];
const flag = (n: number, over: Partial<MaterialFlag>): MaterialFlag => ({
  id: uuid(400 + n), client_id: COMPANY, project_id: P1, project_name: 'مشروع النخيل', material_kind: 'post', material_id: uuid(500 + n),
  title: null, reason: 'price_changed', unit_type: 'فيلا (أ)', changes: [{ at: ago(n), before: { total_price: 1_200_000 }, after: { total_price: 1_150_000 } }],
  change_count: 1, first_at: ago(n + 2), last_at: ago(n), state: 'open', update_package_id: null, note: null, decided_by: null, decided_at: null, ...over,
});
let flags: MaterialFlag[] = status === 'empty' ? [] : [
  flag(1, { title: 'منشور: فلل بثلاث غرف' }),
  flag(2, { material_kind: 'brochure', title: 'بروشور المرحلة الأولى', reason: 'type_sold_out', changes: [{ at: ago(26) }], last_at: ago(26) }),
  flag(3, { material_kind: 'design', title: 'تصميم واجهة النوع (أ)', change_count: 3, client_id: AGENCY, project_id: P2, project_name: 'أبراج الواحة' }),
  flag(4, { material_kind: 'campaign', title: 'حملة الربيع', state: 'preparing', update_package_id: uuid(103) }),
  flag(5, { material_kind: 'words', title: 'كلمات إعلان الشقق', state: 'still_true', note: 'الإعلان لا يذكر السعر', decided_at: ago(50) }),
  flag(6, { material_kind: 'words', title: 'كلمات إعلان الفلل' }),
];
const styles: StylesOverview = {
  clients: [{ id: COMPANY, is_default: true, writing: uuid(601), design: null, brochure: null }, { id: AGENCY, is_default: false, writing: null, design: null, brochure: null }],
  writing: [
    { id: uuid(601), client_id: COMPANY, name_ar: 'هادئ وواضح', name_en: 'Calm and clear', status: 'approved', updated_at: ago(80) },
    { id: uuid(602), client_id: COMPANY, name_ar: 'حماسي قصير', name_en: 'Short and lively', status: 'approved', updated_at: ago(70) },
    { id: uuid(603), client_id: AGENCY, name_ar: 'رسمي', name_en: 'Formal', status: 'draft', updated_at: ago(5) },
  ],
  design: [{ id: uuid(611), client_id: COMPANY, name_ar: 'صور نهارية بخط عريض', name_en: 'Daylight, bold type', status: 'approved', updated_at: ago(60) }],
  brochure: [],
};

const pause = (ms = 120) => new Promise((r) => setTimeout(r, ms));
async function step<T>(method: string, args: unknown[], work: () => T): Promise<T> {
  calls.push({ method, args: structuredClone(args) });
  if (status === 'loading') await new Promise(() => undefined);
  await pause();
  if (status === 'failed' && !method.match(/^(createPackage|prepareUpdate|decideFlag|setDefaultStyle|addVersion|advancePackage|archivePackage)$/)) throw new Error('SIMULATED private network refusal');
  if (failOnce.delete(method)) throw new Error('SIMULATED private network refusal');
  return structuredClone(work());
}
const byClient = <R extends { client_id: string; project_id?: string }>(rows: R[], c: string | null, p: string | null) => rows.filter((r) => (!c || r.client_id === c) && (!p || r.project_id === p));
Object.assign(contentApi, {
  packages: (c: string | null, p: string | null) => step('packages', [c, p], () => byClient(packages, c, p)),
  flags: (c: string | null, p: string | null, openOnly = true) => step('flags', [c, p, openOnly], () => {
    const rows = byClient(flags, c, p).filter((f) => !openOnly || ['open', 'preparing', 'ready'].includes(f.state));
    return { open: rows.filter((f) => f.state === 'open').length, flags: rows };
  }),
  styles: (c: string | null) => step('styles', [c], () => (c ? { ...styles, clients: styles.clients.filter((x) => x.id === c) } : styles)),
  setDefaultStyle: (c: string, kind: 'writing' | 'design' | 'brochure', id: string | null) => step('setDefaultStyle', [c, kind, id], () => {
    const row = styles.clients.find((x) => x.id === c); if (row) row[kind] = id; return null;
  }),
  createPackage: (input: Parameters<typeof contentApi.createPackage>[0]) => step('createPackage', [input], () => {
    const made = pkg(packages.length + 10, { title: input.title, idea: input.idea ?? null, parts: input.parts, goals: input.goals, project_id: input.project_id,
      card: input.parts.includes('text') ? { id: uuid(299), step: 'writing', attention: null, content_id: null, archived: false } : null });
    packages = [made, ...packages]; return { id: made.id };
  }),
  advancePackage: (id: string, picked?: Record<string, string>) => step('advancePackage', [id, picked], () => {
    packages = packages.map((p) => (p.id === id ? { ...p, ...picked } : p)); return { id };
  }),
  archivePackage: (id: string) => step('archivePackage', [id], () => { packages = packages.filter((p) => p.id !== id); return null; }),
  prepareUpdate: (id: string, goals?: string[]) => step('prepareUpdate', [id, goals], () => {
    // A design has no saved goal of its own: the person is asked for the goal of the new words.
    if (flags.find((f) => f.id === id)?.material_kind === 'design' && !goals?.length) {
      throw new WriterError('no_goal', 'لا هدف محفوظًا لهذه المادة؛ اختر هدف الكلمات الجديدة.', 'no_goal');
    }
    const made = pkg(packages.length + 20, { title: 'تحديث على الأسعار الحالية', replaces: { kind: 'post', id: uuid(900), flag_id: id } });
    packages = [made, ...packages];
    flags = flags.map((f) => (f.id === id ? { ...f, state: 'preparing', update_package_id: made.id } : f)); return { package_id: made.id };
  }),
  decideFlag: (id: string, decision: 'still_true' | 'dismissed', note?: string) => step('decideFlag', [id, decision, note], () => {
    flags = flags.map((f) => (f.id === id ? { ...f, state: decision, note: note ?? null, decided_at: new Date().toISOString() } : f)); return null;
  }),
  assetOfFile: (fileId: string) => step('assetOfFile', [fileId], () => ({ id: uuid(700), kind: 'photo', project_id: P1, parent_id: null, edit: null, client_id: COMPANY, archived: false, children: 1 })),
  usage: (assetId: string) => step('usage', [assetId], () => ({
    asset_id: assetId, root_id: uuid(700),
    versions: [{ id: uuid(700), parent_id: null, file_id: uuid(800), edit: null, created_at: ago(200) },
      { id: uuid(701), parent_id: uuid(700), file_id: uuid(801), edit: { light: 12, contrast: 0, warmth: 0, saturation: 0, angle: -2 }, created_at: ago(3) }],
    used_in: [{ kind: 'post', id: uuid(301), asset_id: uuid(700), title: 'فلل بثلاث غرف', current: true },
      { kind: 'approval', id: uuid(302), asset_id: uuid(701), title: 'عرض نهاية السنة', current: false }],
  })),
  addVersion: (sourceId: string, fileId: string, edit: unknown) => step('addVersion', [sourceId, fileId, edit], () => ({ id: uuid(702) })),
  subscribe: () => () => undefined,
});
Object.assign(aiUsageApi, {
  estimate: async (feature: string, units: number) => ({ feature, label_ar: 'الكتابة والتصميم', label_en: 'Writing and design', units, basis: 'history', calls_seen: 40, per_unit_sar: 0.04, estimate_sar: 0.04 * units, fits: true, paused: false, remaining_sar: 120 }),
});

function Frame({ children }: { children: React.ReactNode }) {
  const [project, setProject] = useState(params.get('project') ?? '');
  const ar = lang === 'ar';
  const value = useMemo(() => ({
    instagram: {} as never, currency: 'SAR', ar, userId: uuid(90), project, setProject, busy: false,
    data: { projects: [{ id: P1, project_name: 'مشروع النخيل' }, { id: P2, project_name: 'أبراج الواحة' }] } as unknown as WorkspaceData,
    reload: async () => undefined, act: async () => ({}) as never,
    text: (a: string, e: string) => (ar ? a : e),
    projectName: (id: string | null) => (id === P1 ? 'مشروع النخيل' : id === P2 ? 'أبراج الواحة' : ''),
    personName: () => '', href: (p: string) => p,
  }), [ar, project]);
  return (
    <UndoProvider>
      <div className={APP_FRAME_CLASS}><main className={APP_MAIN_CLASS}><Studio.Provider value={value}>{children}</Studio.Provider></main></div>
    </UndoProvider>
  );
}

function LibraryPanel() {
  return (
    <div className="mw-page mct-page">
      <h1>{lang === 'ar' ? 'صورة الواجهة' : 'Front picture'}</h1>
      <MaterialVersions fileId={uuid(800)} title="front.jpg" />
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <BrowserRouter>
    <Frame>
      <Routes>
        <Route path="/m/packages" element={<PackagesPage />} />
        <Route path="/m/outdated" element={<OutdatedPage />} />
        <Route path="/m/styles" element={<StylesPage />} />
        <Route path="/m/library-panel" element={<LibraryPanel />} />
        <Route path="*" element={<PackagesPage />} />
      </Routes>
    </Frame>
  </BrowserRouter>,
);

import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { useAccessStore } from '@/lib/access/useAccess';
import type { MyAccess } from '@/lib/access/types';
import type { WorkspaceData } from '@/lib/marketingOS/app';
import {
  DesignerApiProvider, type DesignerApi, type DesignerSetup, type DesignExample, type DesignProfileRow, type DesignProfileVersion, type DesignRow, type DesignRun, type DesignType, type DrawnPicture,
} from '@/lib/studioDesigner/client';
import { cleanDesignSettings, type FormatKey } from '@/lib/studioDesigner/core';
import { WriterApiProvider, type WriterApi, type WritingCard } from '@/lib/studioWriter/client';
import { useAppStore } from '@/stores/appStore';
import '../index.css';
import StudioWorkspace, { type StudioShellApi } from '../pages/Marketing/StudioWorkspace';
import { MarketingStudioSettings } from '../pages/Marketing/StudioPages';
import { DesignerHome } from '../pages/Marketing/studio/designer/DesignerHome';
import { DesignPage } from '../pages/Marketing/studio/designer/DesignPage';
import { DesignProfilePage, DesignProfilesPage } from '../pages/Marketing/studio/designer/DesignProfilesPage';
import { DesignLearnPage } from '../pages/Marketing/studio/designer/DesignLearnPage';

// A DEV-only exercise of the real designer pages. Synthetic data and drawn placeholders; no requests.
if (!import.meta.env.DEV) throw Error('This fixture is development-only.');

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const now = '2026-11-03T09:00:00Z';
const PROJECT = uuid(1);

const grant = (keys: string[]): MyAccess => ({
  user_id: uuid(3), is_owner: false,
  workspaces: [{ kind: 'marketing', member: true, permissions: Object.fromEntries(keys.map((k) => [k, 'all'])) }, { kind: 'technical', member: true, permissions: {} }],
} as unknown as MyAccess);
const ROLES: Record<string, MyAccess> = {
  owner: { user_id: uuid(3), is_owner: true, workspaces: [] } as unknown as MyAccess,
  maker: grant(['content.view', 'studio.view', 'studio.make', 'designer.view', 'designer.make']),
  viewer: grant(['content.view', 'studio.view', 'designer.view']),
};

/** A drawn placeholder: sky, a building and the size written on it. */
const picture = (label: string, w: number, h: number, hue = 200) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="hsl(${hue},45%,62%)"/><stop offset="1" stop-color="hsl(${hue},30%,88%)"/></linearGradient></defs>`
  + `<rect width="${w}" height="${h}" fill="url(#g)"/><rect x="${w * 0.15}" y="${h * 0.45}" width="${w * 0.7}" height="${h * 0.55}" fill="#b49a78"/>`
  + `<rect x="0" y="0" width="${w}" height="${h * 0.3}" fill="#0b3d2e" opacity=".55"/><text x="${w / 2}" y="${h * 0.16}" font-size="${w / 12}" fill="#f2eee3" text-anchor="middle" font-family="sans-serif">${label}</text></svg>`)}`;

const data: WorkspaceData = {
  content: [{ id: uuid(10), ref: 'C-101', title: 'منشور إطلاق المشروع', content_type_id: uuid(11), project_id: PROJECT, campaign_id: null, purpose: 'organic', workflow_version_id: uuid(12), row_id: null, due_at: now, target_publish_at: now, organic_platforms: ['instagram'], placements: [], format: 'image', data: {}, updated_at: now, created_at: now }],
  campaigns: [], tasks: [], publications: [], execution: [], presets: [],
  people: [{ id: uuid(3), name_ar: 'مسؤول التسويق', name_en: 'Marketing lead', email: 'lead@example.com' }],
  projects: [{ id: PROJECT, project_name: 'مشروع النخيل' }],
  types: [], versions: [], assets: [], links: [], comments: [], accounts: [], standalone: [], paid: [], attributions: [], paidAds: [],
} as unknown as WorkspaceData;
const shell: StudioShellApi = {
  instagram: async () => ({ ready: false, connected: false, activated: false, handle: '' }),
  marketing: async () => data,
  action: (async () => ({})) as StudioShellApi['action'],
  currency: async () => 'SAR',
};

const drawn = (path: string, format: FormatKey, verdict: DrawnPicture['verdict'], extra: Partial<DrawnPicture> = {}): DrawnPicture => ({
  format, path, width: 1080, height: format === '9x16' ? 1920 : 1350, picture_file_id: uuid(70), verdict, repairs: [], issues: [], ...extra,
});
const setup: DesignerSetup = { enabled: true, reader_model: 'claude-sonnet-5-5', builder_model: 'claude-opus-5-5', picture_edits_enabled: false, brand_named: true, logo_set: false, colors: 3, examples: 6, approved_words: 1, approved_profiles: 1 };
const examples: DesignExample[] = Array.from({ length: 6 }, (_, i) => ({ id: uuid(100 + i), file_id: uuid(200 + i), source: 'upload', platform: 'instagram', published_on: null, note: '', created_at: now }));
let run: DesignRun | null = { id: uuid(300), status: 'types_ready', stage: 'done', progress: { examples: 6, read: 6, failed: 0, types: 3 }, cost_usd: 0.42, error: null, created_at: now, finished_at: now };
const types: DesignType[] = [
  { id: uuid(310), run_id: uuid(300), key: 'sky_words', name_ar: 'كلام في السماء فوق المبنى', name_en: 'Words in the sky above the building', definition_ar: 'صورة المبنى كاملة والكلام في السماء فوقه.', definition_en: 'The whole building with the words in the sky above it.', how_to_tell: '', typical_layout: '', use_tag: 'drawable', example_ids: [uuid(100), uuid(101), uuid(102)], examples: 3, selected: true, merged_into: null, sort: 0 },
  { id: uuid(311), run_id: uuid(300), key: 'interior', name_ar: 'لقطة داخلية بشريط سفلي', name_en: 'Interior with a bottom band', definition_ar: 'صورة داخلية وكلام على شريط داكن أسفلها.', definition_en: 'An interior picture with words on a dark band below.', how_to_tell: '', typical_layout: '', use_tag: 'drawable', example_ids: [uuid(103), uuid(104)], examples: 2, selected: false, merged_into: null, sort: 1 },
  { id: uuid(312), run_id: uuid(300), key: 'greeting', name_ar: 'تهنئة مناسبة', name_en: 'Occasion greeting', definition_ar: 'تهنئة بلا مشروع.', definition_en: 'A greeting with no project.', how_to_tell: '', typical_layout: '', use_tag: 'other', example_ids: [uuid(105)], examples: 1, selected: false, merged_into: null, sort: 2 },
];
const profiles: DesignProfileRow[] = [
  { id: uuid(400), profile_no: 1, type_id: uuid(310), name_ar: 'كلام في السماء', name_en: 'Words in the sky', status: 'approved', error: null, current_version: 2, approved_version: 1, sample_project_id: PROJECT, updated_at: now },
  { id: uuid(401), profile_no: 2, type_id: uuid(311), name_ar: 'داخلي بشريط', name_en: 'Interior band', status: 'draft', error: null, current_version: 1, approved_version: null, sample_project_id: PROJECT, updated_at: now },
  { id: uuid(402), profile_no: 3, type_id: uuid(312), name_ar: 'تهنئة مناسبة', name_en: 'Occasion greeting', status: 'failed', error: "This type cannot be drawn from a project's pictures: it is a greeting with no building.", current_version: 0, approved_version: null, sample_project_id: PROJECT, updated_at: now },
];
const version = (profile: DesignProfileRow, v: number, settings: unknown, status: DesignProfileVersion['samples_status']): DesignProfileVersion => ({
  profile_id: profile.id, version: v, settings: cleanDesignSettings(settings), source: v === 1 ? 'ai' : 'human', built_from: {}, samples_status: status, samples_error: null, created_at: now,
  directions: { mood: { ar: 'هادئ وفاخر.', en: 'Calm and premium.' }, composition: { ar: 'الكلام في السماء والمبنى في النصف السفلي.', en: 'Words in the sky, the building in the lower half.' } },
  summary_ar: 'المبنى كاملًا تحت سماء مفتوحة، والكلام في السماء فوقه.', summary_en: 'The whole building under open sky, the words in the sky above it.',
  samples: status !== 'done' ? [] : [
    { ...drawn(`samples/${profile.id}/v${v}/1-4x5.jpg`, '4x5', 'pass'), headline: 'سكنك القادم' },
    { ...drawn(`samples/${profile.id}/v${v}/1-9x16.jpg`, '9x16', 'warn', { issues: [{ code: 'sky_not_added', severity: 'warning', message_ar: 'تعذّر إبعاد الكلام عن المبنى بإضافة سماء — يحتاج قرارك.', message_en: 'More sky could not move the words off the building: picture edits are off.' }] }), headline: 'سكنك القادم' },
    { ...drawn(`samples/${profile.id}/v${v}/2-4x5.jpg`, '4x5', 'pass', { repairs: ['band scrim-sub behind sub'] }), headline: 'سكنك القادم' },
    { ...drawn(`samples/${profile.id}/v${v}/3-4x5.jpg`, '4x5', 'fail', { issues: [{ code: 'text_on_building', severity: 'error', message_ar: 'الكلام على المبنى.', message_en: 'The words sit on the building.' }] }), headline: 'سكنك القادم' },
  ],
});
const versions: DesignProfileVersion[] = [
  version(profiles[0]!, 2, { headline: { mode: 'project_name' }, details: { style: 'row' } }, 'done'),
  version(profiles[0]!, 1, {}, 'done'),
  version(profiles[1]!, 1, { words: { anchor: 'bottom' }, picture: { subjects: ['interior'] } }, 'done'),
];
const designs: DesignRow[] = [
  { id: uuid(500), card_id: uuid(600), project_id: PROJECT, profile_id: uuid(400), profile_version: 1, purpose: 'organic', formats: ['4x5', '9x16'], step: 'review',
    words: { headline: 'سكنك القادم بين الخضرة والهدوء', sub: 'شقق عائلية بتشطيب كامل', benefits: [], caption: 'اكتشف مشروع النخيل في حي الياسمين.' },
    renders: [drawn(`designs/${uuid(500)}/a-4x5.jpg`, '4x5', 'pass'), drawn(`designs/${uuid(500)}/a-9x16.jpg`, '9x16', 'warn', { issues: [{ code: 'logo_not_set', severity: 'warning', message_ar: 'لم يُرفع شعار الشركة في صفحة الهوية، فمكانه فارغ.', message_en: 'The company has no logo in Brand yet, so its place is empty.' }] })],
    attention: null, ai_cost_usd: 0.06, content_id: null, approved_at: null, created_at: now, updated_at: now },
];

const listeners = new Set<() => void>();
const changed = () => listeners.forEach((f) => f());
const later = (f: () => void) => window.setTimeout(() => { f(); changed(); }, 1500);
const designer: DesignerApi = {
  setup: async () => structuredClone(setup),
  examples: async () => structuredClone(examples),
  latestRun: async () => structuredClone(run),
  types: async () => structuredClone(types.filter((t) => !t.merged_into)),
  profiles: async () => structuredClone(profiles),
  profile: async (id) => { const profile = profiles.find((p) => p.id === id); return profile ? structuredClone({ profile, versions: versions.filter((v) => v.profile_id === id).sort((a, b) => b.version - a.version) }) : null; },
  currentVersions: async (rows) => structuredClone(versions.filter((v) => rows.some((p) => p.id === v.profile_id && p.current_version === v.version))),
  designs: async () => structuredClone(designs),
  design: async (id) => structuredClone(designs.find((d) => d.id === id) ?? null),
  jobs: async () => [],
  urls: async (paths, files = []) => Object.fromEntries([
    ...paths.map((p) => [p, picture(p.includes('9x16') ? '9:16' : '4:5', 1080, p.includes('9x16') ? 1920 : 1350, p.includes('3-') ? 20 : 200)]),
    ...files.map((f, i) => [`file:${f}`, picture(`#${i + 1}`, 1080, 1350, 30 + i * 40)]),
  ]),
  subscribe: (_t, f) => { listeners.add(f); return () => listeners.delete(f); },
  act: (async (action: string, p: Record<string, unknown> = {}) => {
    const out = ((): unknown => {
      const d = p.design_id ? designs.find((x) => x.id === p.design_id) : null;
      if (action === 'design_create') {
        const id = uuid(500 + designs.length);
        designs.unshift({ ...structuredClone(designs[designs.length - 1]!), id, step: 'brief', renders: [], words: null, formats: p.formats as FormatKey[], ai_cost_usd: null });
        return { id };
      }
      if (action === 'design_draw') { Object.assign(d!, { step: 'drawing' }); later(() => Object.assign(d!, { step: 'review', renders: d!.formats.map((f) => drawn(`designs/${d!.id}/b-${f}.jpg`, f, 'pass')), words: designs[designs.length - 1]!.words })); }
      else if (action === 'design_approve') Object.assign(d!, { step: 'approved' });
      else if (action === 'design_reopen') Object.assign(d!, { step: 'review' });
      else if (action === 'design_send') Object.assign(d!, { content_id: p.content_id });
      else if (action === 'design_type_update') Object.assign(types.find((t) => t.id === p.id)!, { selected: p.selected });
      else if (action === 'design_run_start') { run = { ...run!, status: 'reading', stage: 'read', progress: { examples: 6, read: 2 } }; later(() => { run = { ...run!, status: 'types_ready', stage: 'done' }; }); }
      else if (action === 'design_profile_approve') Object.assign(profiles.find((x) => x.id === p.profile_id)!, { status: 'approved', approved_version: p.version });
      else if (action === 'design_profile_save') {
        const prof = profiles.find((x) => x.id === p.profile_id)!;
        prof.current_version += 1;
        versions.unshift({ ...version(prof, prof.current_version, p.settings, 'running') });
        later(() => { const v = versions.find((x) => x.profile_id === prof.id && x.version === prof.current_version)!; Object.assign(v, version(prof, v.version, p.settings, 'done')); });
      } else if (action === 'designer_switch') Object.assign(setup, p.is_enabled === undefined ? {} : { enabled: p.is_enabled }, p.picture_edits_enabled === undefined ? {} : { picture_edits_enabled: p.picture_edits_enabled });
      return {};
    })();
    changed();
    return out;
  }) as DesignerApi['act'],
};
const card: WritingCard = {
  id: uuid(600), project_id: PROJECT, purpose: 'organic', step: 'approved', brief: { goals: [], focus: null, cta: null, writer_note: null, writing_profile_id: null },
  draft: { headline: 'سكنك القادم بين الخضرة والهدوء', sub: 'شقق عائلية بتشطيب كامل', benefits: [], caption: '', pieces: {}, claims: [], example_ids: [], issues: [], gap: '', gap_ar: '', written_at: now },
  attention: null, ai_cost_usd: 0.02, content_id: null, approved_at: now, created_at: now, updated_at: now,
} as unknown as WritingCard;
const writer = { cards: async () => [structuredClone(card)], subscribe: () => () => undefined } as unknown as WriterApi;

function Preview() {
  const language = useAppStore((s) => s.language);
  const [role, setRole] = useState('owner');
  useEffect(() => { useAccessStore.setState({ me: ROLES[role]!, status: 'ready' }); }, [role]);
  useEffect(() => { document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr'; document.documentElement.lang = language; }, [language]);
  return (
    <>
      <div data-testid="preview-bar" style={{ display: 'flex', gap: 8, padding: 8, background: '#f3f3f3', flexWrap: 'wrap' }}>
        <button onClick={() => useAppStore.setState({ language: 'ar' })}>العربية</button>
        <button onClick={() => useAppStore.setState({ language: 'en' })}>English</button>
        <select aria-label="Role" value={role} onChange={(e) => setRole(e.target.value)}>{Object.keys(ROLES).map((r) => <option key={r}>{r}</option>)}</select>
      </div>
      <WriterApiProvider value={writer}>
        <DesignerApiProvider value={designer}>
          <HashRouter>
            <Routes>
              <Route element={<StudioWorkspace api={shell} />}>
                <Route path="/m/studio/designer" element={<DesignerHome />} />
                <Route path="/m/studio/designer/designs/:designId" element={<DesignPage />} />
                <Route path="/m/studio/designer/profiles" element={<DesignProfilesPage />} />
                <Route path="/m/studio/designer/profiles/:profileId" element={<DesignProfilePage />} />
                <Route path="/m/studio/designer/learn" element={<DesignLearnPage />} />
                <Route path="/m/settings" element={<MarketingStudioSettings />} />
              </Route>
              <Route path="*" element={<Navigate to="/m/studio/designer" replace />} />
            </Routes>
          </HashRouter>
        </DesignerApiProvider>
      </WriterApiProvider>
    </>
  );
}

useAppStore.setState({ language: 'ar', currentUserId: uuid(3) });
useAccessStore.setState({ me: ROLES.owner!, status: 'ready' });
createRoot(document.getElementById('root')!).render(<Preview />);

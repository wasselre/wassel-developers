/**
 * Local preview of the company website (docs/website.md): the real Website workspace
 * (builder included) on an in-memory stand-in for app_site_admin, and the real public
 * site renderer (api/_lib/site) on the made-up developer in siteFixture.ts. DEV only,
 * no backend; nothing is saved or sent. Placeholder photos are files in src/dev/media.
 *
 * website-preview.html?view=site&path=/ar/projects/sample-52&width=390 opens a site page;
 * ?tab=design opens a workspace tab; ?project=<id> opens that project's page in the builder;
 * &role=editor|viewer shows what those roles can do; &lang=en starts in English.
 * Local failure states (synthetic, nothing reaches a backend): &delay=<ms> slows every call;
 * &fail=get,pageSave fails the first call of each listed method once (a retry then works),
 * &fail=get! keeps failing, &fail=get:denied answers permission_required, &fail=pageSave:conflict answers version_mismatch.
 * Settings, booking, owner-request, page and link saves are stateful for the page's lifetime; window.__websiteCalls counts calls (local evidence only). A method the stand-in
 * does not implement refuses with preview_unmocked instead of reaching the real client.
 */
import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { useAppStore } from '@/stores/appStore';
import { useAccessStore } from '@/lib/access/useAccess';
import type { MyAccess } from '@/lib/access/types';
import { cleanBlocks, type Block } from '@/lib/site/blocks';
import type { Analytics, MediaItem, PageRow, ProjectPage, Release, SiteLink, WebsiteApi, WebsiteState, OwnerRequest } from '@/lib/website/client';
import { websiteApi } from '@/lib/website/client';
import WebsitePage from '@/pages/Settings/WebsitePage';
import { handleSite, type SiteEnv } from '../../api/_lib/site/render';
import type { PageDetail, SiteData } from '../../api/_lib/site/types';
import { FIXTURE_IMAGES, FIXTURE_PROJECT, FIXTURE_PROJECTS, FIXTURE_UNIT_CARDS, fixtureHome, fixtureSite } from './siteFixture';
import '@/index.css';
import '@/lib/i18n';

if (!import.meta.env.DEV) throw new Error('Synthetic preview is development-only');

// Vite rewrites new URL('./media/', import.meta.url) and drops the slash, so spell the folder out.
const MEDIA = `${location.origin}/src/dev/media/`;
const start = new URLSearchParams(location.search);
let role: 'owner' | 'editor' | 'viewer' = (start.get('role') as 'editor' | 'viewer') || 'owner';
const startLang: 'ar' | 'en' = start.get('lang') === 'en' ? 'en' : 'ar';
const now = () => new Date().toISOString();

type Row = PageRow & { blocks: Block[]; seo: Record<string, string> };
function rowOf(p: Partial<PageDetail> & { id: string; kind: PageRow['kind']; slug: string }): Row {
  return { id: p.id, kind: p.kind, slug: p.slug, title_ar: p.title?.ar ?? '', title_en: p.title?.en ?? '', enabled: true, sort: 100, version: 1, updated_at: now(), settings: p.settings ?? {}, blocks: p.blocks ?? [], seo: {} };
}

// ---------------------------------------------------------------- the stand-in's state
const base = fixtureSite();
let settingsVersion = 1;
// Stateful stand-in for the settings, booking and owner-request saves, so a saved change is what a reopen shows (W6/W5).
let ownerRequestRows: OwnerRequest[] = [{ id: 'r1', created_at: now(), updated_at: now(), category: 'maintenance', message: 'تسريب بسيط في المطبخ', status: 'open', client_id: 'c1', client_name: 'مالك تجريبي', client_phone: '966557770000', project_name: 'مشروع النموذج 52', unit_code: 'U-1004' }];
let settingsPatch: Record<string, unknown> = {};
let bookingPatch: Record<string, unknown> = {};
let draft = { data: base.draft as unknown as Record<string, unknown>, version: 1, updated_at: now() };
let published = true;
let releases: Release[] = [{ id: 1, publish_at: now(), created_at: now(), note: 'First', changes: [], cancelled_at: null, restored_from: null, by: 'Preview' }];
const home = fixtureHome();
let pages: Row[] = [
  rowOf(home),
  rowOf({ id: '00000000-0000-4000-8000-000000000a02', kind: 'custom', slug: 'investors', title: { ar: 'المستثمرون', en: 'Investors' }, blocks: home.blocks.slice(1, 4) }),
  rowOf({ id: '00000000-0000-4000-8000-000000000b01', kind: 'post', slug: 'launch', title: { ar: 'إطلاق مشروع جديد', en: 'A new launch' }, blocks: home.blocks.slice(1, 2), settings: { date: '2026-10-20', cover: FIXTURE_IMAGES[1] } }),
];
let projects: WebsiteState['projects'] = FIXTURE_PROJECTS.map((p, i) => ({
  project_id: p.id, project_name: p.name.ar, units: p.counts.total, available: p.counts.available, has_location: true,
  site: i === 2 ? null : {
    project_id: p.id, slug: p.slug, enabled: true, sort: 100, name_ar: p.name.ar, name_en: p.name.en, summary_ar: p.summary?.ar ?? '', summary_en: p.summary?.en ?? '',
    seo_title_ar: '', seo_title_en: '', seo_description_ar: '', seo_description_en: '', cover_image: p.cover ?? null, gallery: FIXTURE_IMAGES.slice(0, 4), price_display: 'default',
    blocks: i === 0 ? FIXTURE_PROJECT.blocks ?? null : null, version: 1,
  },
}));
let media: MediaItem[] = FIXTURE_IMAGES.map((path, i) => ({ path, kind: 'image', name: `photo-${i + 1}.png`, alt_ar: '', alt_en: '', bytes: 18000, width: 960, height: 640, created_at: now() }));
let links: SiteLink[] = [{ code: 'board-north', label: 'Site board, north gate', target: { type: 'project', id: FIXTURE_PROJECTS[0]!.id }, utm: { utm_source: 'board', utm_medium: 'qr' }, active: true, hits: 42, last_hit_at: now(), created_at: now() }];

const CAN = (): WebsiteState['can'] => ({
  content: role !== 'viewer', design: role === 'owner', news: role !== 'viewer', campaigns: role === 'owner', publish: role === 'owner', settings: role === 'owner',
  booking: role === 'owner', leads: role === 'viewer' ? 'none' : 'all', leads_manage: role === 'owner', analytics: role !== 'viewer', owners: role === 'owner',
  owner_requests: role === 'owner' ? 'all' : 'none', upload: role !== 'viewer',
});

function siteData(): SiteData {
  return {
    ...base, draft: draft.data as unknown as SiteData['draft'], published,
    projects: FIXTURE_PROJECTS.filter((p) => projects.find((x) => x.project_id === p.id)?.site?.enabled).map((p) => {
      const row = projects.find((x) => x.project_id === p.id)!.site!;
      return { ...p, slug: row.slug, name: { ar: row.name_ar || p.name.ar, en: row.name_en || p.name.en }, cover: row.cover_image ?? p.cover };
    }),
    pages: pages.filter((p) => p.kind !== 'post').map((p) => ({ id: p.id, kind: p.kind, slug: p.slug, title: { ar: p.title_ar, en: p.title_en }, settings: p.settings })),
    posts: pages.filter((p) => p.kind === 'post').map((p) => ({ id: p.id, kind: p.kind, slug: p.slug, title: { ar: p.title_ar, en: p.title_en }, settings: p.settings })),
  };
}
function detailOf(p: { id?: string; kind: PageRow['kind']; slug: string; blocks?: unknown; title_ar?: string; title_en?: string; settings?: PageRow['settings'] }): PageDetail {
  const blocks = cleanBlocks(p.blocks);
  return { id: p.id ?? 'draft', kind: p.kind, slug: p.slug, title: { ar: p.title_ar ?? '', en: p.title_en ?? '' }, settings: p.settings ?? {}, blocks,
    units: Object.fromEntries(blocks.filter((b) => b.type === 'units').map((b) => [b.id, FIXTURE_UNIT_CARDS])) };
}

const analytics = (days: number): Analytics => ({
  days, since: now(), totals: { views: 3820, visits: 1240, whatsapp: 96, calls: 41, downloads: 28, shares: 17, favorites: 63, tours: 22 },
  requests: { total: 87, visit: 23, reservation: 6, brochure: 14, clients: 79 }, funnel: { appointments: 31, reservations: 6 },
  daily: Array.from({ length: days }, (_, i) => ({ date: new Date(Date.now() - (days - 1 - i) * 86400000).toISOString().slice(0, 10), views: 90 + ((i * 37) % 70), visits: 30 + ((i * 17) % 30), requests: (i * 7) % 6 })),
  sources: [{ source: 'meta', visits: 520, requests: 41 }, { source: 'google', visits: 310, requests: 22 }, { source: 'direct', visits: 240, requests: 12 }, { source: 'snapchat', visits: 120, requests: 8 }, { source: 'board', visits: 50, requests: 4 }],
  campaigns: [{ campaign: 'launch-2026', visits: 410, requests: 37 }, { campaign: 'winter-offer', visits: 160, requests: 11 }],
  pages: [{ path: '/ar', views: 1500 }, { path: '/ar/projects/sample-52', views: 980 }, { path: '/en/projects/sample-52', views: 210 }],
  projects: [{ project_id: FIXTURE_PROJECTS[0]!.id, name: 'مشروع النموذج 52', views: 1190, requests: 61 }], units: [{ unit_id: 'u1', code: 'U-1001', views: 140 }],
  devices: { phone: 920, desktop: 280, tablet: 40 }, countries: [{ country: 'SA', visits: 1100 }, { country: 'AE', visits: 60 }], languages: { ar: 3300, en: 520 },
});

async function state(): Promise<WebsiteState> {
  return {
    settings: {
      published, published_at: now(), domains: base.domains, primary_domain: base.primary_domain, tags: base.tags, analytics: true, reservations: 'request',
      booking: { enabled: true, slot_minutes: 60, capacity: 2, notice_hours: 3, horizon_days: 14, closed: [], place: { ar: 'مكتب المبيعات', en: 'Sales office' },
        days: { 0: [['10:00', '20:00']], 1: [['10:00', '20:00']], 2: [['10:00', '20:00']], 3: [['10:00', '20:00']], 4: [['10:00', '20:00']], 5: [], 6: [['16:00', '23:57']] }, ...bookingPatch },
      owners: { enabled: true, payments: true, documents: true, progress: true, requests: true }, version: settingsVersion, updated_at: now(), ...settingsPatch,
    },
    draft, company: { ...base.company, logo_path: null },
    pages: pages.map((p) => ({ ...p, blocks: p.blocks.length })), projects,
    live: { id: releases[0]!.id, publish_at: releases[0]!.publish_at, note: releases[0]!.note, by: 'Preview' }, scheduled: [],
    changes: [{ item: 'page', id: pages[0]!.id, kind: 'home', title: { ar: 'الرئيسية', en: 'Home' }, change: 'changed' }], redirects: 3, review: 1, can: CAN(),
  };
}

const fakeApi: WebsiteApi = {
  ...websiteApi,
  get: state,
  pageGet: async (key) => ({ page: pages.find((p) => ('id' in key ? p.id === key.id : p.kind === key.kind)) ?? null }),
  pageSave: async (page, version) => {
    const i = pages.findIndex((p) => p.id === page.id);
    if (i >= 0 && version !== pages[i]!.version) throw new Error('version_mismatch');
    const before = i >= 0 ? pages[i]! : rowOf({ id: crypto.randomUUID(), kind: page.kind!, slug: page.slug ?? '' });
    const row: Row = { ...before, ...page, blocks: page.blocks ?? before.blocks, seo: page.seo ?? before.seo, version: before.version + (i >= 0 ? 1 : 0), updated_at: now() };
    pages = i >= 0 ? pages.map((p, j) => (j === i ? row : p)) : [...pages, row];
    return { page: row };
  },
  pageDelete: async (id) => { pages = pages.filter((p) => p.id !== id); return { deleted: id }; },
  siteSave: async (data) => { draft = { data, version: draft.version + 1, updated_at: now() }; return { draft }; },
  projectGet: async (id) => ({ site: projects.find((p) => p.project_id === id)?.site ?? null }),
  projectSave: async (id, _version, site) => {
    projects = projects.map((p) => (p.project_id === id ? { ...p, site: { ...(p.site ?? {}), ...site, project_id: id, version: (p.site?.version ?? 0) + 1 } as ProjectPage } : p));
    return { site: projects.find((p) => p.project_id === id)!.site! };
  },
  publish: async (note) => {
    const r: Release = { id: releases[0]!.id + 1, publish_at: now(), created_at: now(), note, changes: [], cancelled_at: null, restored_from: null, by: 'Preview' };
    releases = [r, ...releases];
    return { release: r };
  },
  rollback: async (id) => fakeApi.publish(`Rolled back to release ${id}`),
  cancelRelease: async (id) => ({ release: releases.find((r) => r.id === id)! }),
  restore: async (item) => ({ restored: item }),
  setOnline: async (_version, on) => { published = on; settingsVersion++; return { published, version: settingsVersion }; },
  releases: async () => ({ releases, live: releases[0]!.id }),
  settingsSave: async (version, patch) => {
    if (version !== settingsVersion) throw new Error('version_mismatch');
    settingsPatch = { ...settingsPatch, ...patch }; settingsVersion++;
    return { settings: (await state()).settings };
  },
  bookingSave: async (version, patch) => {
    if (version !== settingsVersion) throw new Error('version_mismatch');
    const { booking, ...rest } = patch as { booking?: Record<string, unknown> };
    bookingPatch = { ...bookingPatch, ...(booking ?? {}) }; settingsPatch = { ...settingsPatch, ...rest }; settingsVersion++;
    return { settings: (await state()).settings };
  },
  ownersSave: async () => ({ settings: (await state()).settings }),
  previewData: async (o = {}) => {
    const row = o.projectId ? projects.find((p) => p.project_id === o.projectId) : undefined;
    return {
      site: siteData(),
      page: o.page ? detailOf(o.page as Parameters<typeof detailOf>[0]) : null,
      project: row ? { ...FIXTURE_PROJECT, id: row.project_id, slug: row.site?.slug ?? 'draft', name: { ar: row.site?.name_ar || row.project_name, en: row.site?.name_en || row.project_name } } : null,
    };
  },
  analytics: async (days) => analytics(days),
  mediaList: async (kind) => ({ media: media.filter((m) => !kind || m.kind === kind) }),
  mediaUpdate: async (path, patch) => { media = media.map((m) => (m.path === path ? { ...m, ...patch } : m)); return { media: media.find((m) => m.path === path)! }; },
  mediaDelete: async (item) => { media = media.filter((m) => m.path !== item.path); },
  uploadImage: async (file) => ({ path: FIXTURE_IMAGES[media.length % FIXTURE_IMAGES.length]!, kind: 'image', name: file.name, alt_ar: '', alt_en: '', bytes: file.size, width: 960, height: 640, created_at: now() }),
  uploadFile: async (file) => ({ path: 'site/doc/00000000-0000-4000-8000-000000000099.pdf', kind: 'doc', name: file.name, alt_ar: '', alt_en: '', bytes: file.size, width: null, height: null, created_at: now() }),
  mediaUrl: (path) => (path ? `${MEDIA}${path}` : null),
  mediaBase: () => MEDIA,
  storageBase: () => MEDIA,
  redirects: async () => ({ redirects: [{ from_path: '/listings/865393', to_path: '/ar/projects/sample-52', hits: 12, last_hit_at: now(), created_at: now() }] }),
  saveRedirects: async (upsert) => ({ saved: upsert.length, total: upsert.length + 1 }),
  links: async () => ({ links }),
  linkSave: async (link) => { const l: SiteLink = { ...link, hits: 0, last_hit_at: null, created_at: now() }; links = [l, ...links.filter((x) => x.code !== l.code)]; return { link: l }; },
  linkDelete: async (code) => { links = links.filter((l) => l.code !== code); return { deleted: code }; },
  leads: async () => ({ leads: [
    { id: 'l1', created_at: now(), kind: 'visit', name: 'عميل تجريبي', phone: '966551234567', lang: 'ar', status: 'in_sales', visit_at: new Date(Date.now() + 86400000).toISOString(), project_name: 'مشروع النموذج 52', source: 'meta', campaign: 'launch-2026', fields: { budget: '900000', financing: 'finance' } },
    { id: 'l2', created_at: now(), kind: 'reservation', name: 'Test Buyer', phone: '966559999999', lang: 'en', status: 'needs_review', error: 'Multiple clients match this phone; manager review required', project_name: 'مشروع النموذج 52', unit_code: 'U-1001', source: 'google' },
  ] }),
  retryLead: async () => ({ status: 'in_sales' }),
  markSpam: async (_id, spam) => ({ status: spam ? 'spam' : 'in_sales' }),
  ownerRequests: async () => ({ requests: ownerRequestRows }),
  ownerRequestUpdate: async (id, patch) => {
    ownerRequestRows = ownerRequestRows.map((r) => (r.id === id ? { ...r, ...(patch.status ? { status: patch.status } : {}), updated_at: now() } : r));
    return { request: ownerRequestRows.find((r) => r.id === id)! };
  },
  ownerPreview: async () => ({ owner: null, owners: 12, signed_in: 3 }),
  previewLink: async (lang, path) => `${location.pathname}?view=site&path=${encodeURIComponent(path ?? `/${lang}`)}`,
};

// ---------------------------------------------------------------- the public site on the same data
const env: SiteEnv = {
  rpc: async (action, p = {}) => {
    switch (action) {
      case 'site': return siteData();
      case 'page': {
        const found = pages.find((x) => (p.kind === 'own' ? (x.kind === 'custom' || x.kind === 'landing') && x.slug === p.slug : p.kind === 'post' ? x.kind === 'post' && x.slug === p.slug : x.kind === p.kind));
        return { page: found ? detailOf(found) : null };
      }
      case 'project': {
        const row = projects.find((x) => x.site?.slug === p.slug && x.site?.enabled);
        const card = FIXTURE_PROJECTS.find((c) => c.id === row?.project_id);
        if (!row || !card) return { project: null };
        // The other made-up projects borrow the sample's details; a sold-out one has sold homes only.
        const all = FIXTURE_PROJECT.units ?? [];
        const units = card.counts.available ? all : all.map((u) => ({ ...u, state: 'sold' as const, price: undefined }));
        return { project: { ...FIXTURE_PROJECT, ...card, slug: row.site!.slug, units, blocks: row.site!.blocks ?? undefined } };
      }
      case 'slots': return { ok: true, days: Array.from({ length: 6 }, (_, i) => { const d = new Date(Date.now() + (i + 1) * 86400000).toISOString().slice(0, 10); return { date: d, slots: ['10:00', '11:00', '16:00', '17:00'].map((time) => ({ at: `${d}T${String(Number(time.slice(0, 2)) - 3).padStart(2, '0')}:00:00Z`, date: d, time, left: 2 })) }; }) };
      case 'redirect': return { to: null };
      case 'link': return { link: links.find((l) => l.code === p.code) ?? null };
      case 'sitemap': return { projects: [], pages: [] };
      case 'lead': return { ok: true, id: 'l9', status: 'in_sales', document: p.document };
      case 'event': return { ok: true };
      case 'owner_home': return { ok: false, error: 'signed_out' };
      default: return { ok: true };
    }
  },
  storageBase: MEDIA, mediaBase: MEDIA, appOrigin: 'https://app.invalid', secret: 'preview', now: () => Date.now(), requirePreviewPermission: async () => {},
  signFile: async () => '#', sendCode: async () => 'sent',
};

// The site's script calls fetch and sendBeacon as it starts, before the frame's load event,
// so the page takes both from here before any of its own scripts run.
const siteFetch = (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  return handleSite(new Request(new URL(url, `https://${base.primary_domain}`).href, { ...init, headers: { ...(init?.headers as Record<string, string>), origin: `https://${base.primary_domain}` } }), env);
};
(window as unknown as { __siteFetch: typeof siteFetch }).__siteFetch = siteFetch;
const SHIM = '<script>window.fetch=function(i,o){return parent.__siteFetch(i,o)};navigator.sendBeacon=function(u,b){parent.__siteFetch(u,{method:"POST",body:b});return true}</script>';

function SiteFrame({ path, width }: { path: string; width: number }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [html, setHtml] = useState('');
  const [at, setAt] = useState(path);
  useEffect(() => setAt(path), [path]);
  useEffect(() => {
    let live = true;
    void (async () => {
      const [pth, q = ''] = at.split('?');
      const res = await handleSite(new Request(`https://${base.primary_domain}/api/site?${new URLSearchParams({ ...Object.fromEntries(new URLSearchParams(q)), __site: pth! })}`), env);
      const body = res.status >= 300 && res.status < 400 ? `<p style="font:16px sans-serif;padding:24px">${res.status} → ${res.headers.get('location')}</p>` : await res.text();
      if (live) setHtml(body.replace(/<head[^>]*>/i, (head) => head + SHIM));
    })();
    return () => { live = false; };
  }, [at]);
  const wire = () => {
    const doc = ref.current?.contentDocument;
    if (!doc) return;
    doc.addEventListener('click', (e) => {
      const a = (e.target as HTMLElement).closest('a');
      const href = a?.getAttribute('href') ?? '';
      if (href.startsWith('/')) { e.preventDefault(); setAt(href); }
    });
  };
  return <iframe ref={ref} title="site" srcDoc={html} onLoad={wire} style={{ width, height: '82vh', border: '1px solid #ddd', borderRadius: 12, background: '#fff' }} />;
}

const SITE_PAGES = ['/ar', '/en', '/ar/projects', '/ar/projects/sample-52', '/en/projects/sample-52', '/ar/projects/sample-52/u-1001', '/en/projects/sample-52/u-1001',
  '/ar/investors', '/ar/news', '/ar/news/launch', '/ar/contact', '/ar/about', '/ar/privacy', '/ar/book', '/ar/favorites', '/ar/owners', '/go/board-north'];

// Every method passes here: unmocked ones refuse, listed ones fail or wait (see the header).
const faults = new Map((start.get('fail') ?? '').split(',').filter(Boolean).map((item) => {
  const [name, mode] = item.split(':');
  return [name!.replace(/!$/, ''), { always: name!.endsWith('!'), denied: mode === 'denied', conflict: mode === 'conflict', used: false }] as [string, { always: boolean; denied: boolean; conflict: boolean; used: boolean }];
}));
const delayMs = Math.min(Math.max(Number(start.get('delay')) || 0, 0), 10000);
const previewApi = Object.fromEntries(Object.entries(fakeApi).map(([name, fn]) => {
  if (typeof fn !== 'function') return [name, fn];
  if ((websiteApi as unknown as Record<string, unknown>)[name] === fn) {
    return [name, async () => { throw new Error(`preview_unmocked: ${name}`); }];
  }
  // Synchronous helpers (mediaUrl…) stay synchronous; only calls that answer with a promise get the delay and faults.
  return [name, (...args: unknown[]) => {
    // Local evidence only: how many times each stand-in method was called (window.__websiteCalls).
    const calls = ((window as unknown as { __websiteCalls?: Record<string, number> }).__websiteCalls ??= {});
    calls[name] = (calls[name] ?? 0) + 1;
    const fault = faults.get(name) ?? faults.get('all');
    const failing = !!fault && (fault.always || !fault.used);
    if (!failing) {
      const result = (fn as (...a: unknown[]) => unknown)(...args);
      if (!(result instanceof Promise)) return result;
      return delayMs ? new Promise((resolve) => setTimeout(resolve, delayMs)).then(() => result) : result;
    }
    fault!.used = true;
    const refusal = new Error(fault!.denied ? 'permission_required' : fault!.conflict ? 'version_mismatch' : `preview_failure: ${name}`);
    return new Promise((_, reject) => setTimeout(() => reject(refusal), delayMs));
  }];
})) as unknown as WebsiteApi;

function Preview() {
  const [lang, setLangState] = useState<'ar' | 'en'>(startLang);
  const [view, setView] = useState<'workspace' | 'site'>(start.get('view') === 'site' ? 'site' : 'workspace');
  const [sitePath, setSitePath] = useState(start.get('path') ?? '/ar');
  const [width, setWidth] = useState(Number(start.get('width')) || 1280);
  const [key, setKey] = useState(0);
  const setLang = (l: 'ar' | 'en') => { useAppStore.setState({ language: l }); setLangState(l); };
  const bar = 'inline-flex gap-1 me-3 mb-2';
  const btn = (on: boolean) => `px-2.5 py-1 rounded-lg text-sm border ${on ? 'bg-chocolate text-white border-chocolate' : 'bg-white border-sand'}`;
  return <div dir={lang === 'ar' ? 'rtl' : 'ltr'} style={{ padding: 16 }}>
    <div className="mb-3">
      <span className={bar}>{(['workspace', 'site'] as const).map((v) => <button key={v} type="button" className={btn(view === v)} onClick={() => setView(v)}>{v}</button>)}</span>
      <span className={bar}><button type="button" className={btn(false)} onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')}>{lang === 'ar' ? 'English' : 'العربية'}</button></span>
      {view === 'workspace' && <span className={bar}>{(['owner', 'editor', 'viewer'] as const).map((r) => <button key={r} type="button" className={btn(role === r)} onClick={() => { role = r; setKey((k) => k + 1); }}>{r}</button>)}</span>}
      {view === 'site' && <>
        <span className={bar}><select className="border border-sand rounded-lg px-2 py-1 text-sm" value={sitePath} onChange={(e) => setSitePath(e.target.value)} dir="ltr">{SITE_PAGES.map((p) => <option key={p}>{p}</option>)}</select></span>
        <span className={bar}>{[390, 820, 1280].map((w) => <button key={w} type="button" className={btn(width === w)} onClick={() => setWidth(w)}>{w}px</button>)}</span>
      </>}
    </div>
    {view === 'workspace' ? <div data-preview="website"><WebsitePage key={key} api={previewApi} /></div> : <SiteFrame path={sitePath} width={width} />}
  </div>;
}

useAccessStore.setState({ status: 'ready', load: async () => {}, me: { user_id: 'u1', is_owner: true, workspaces: [], kinds: [], model_grants: [] } as unknown as MyAccess });
useAppStore.setState({ language: startLang });
const entry = new URLSearchParams([...start].filter(([k]) => k === 'tab' || k === 'project'));
createRoot(document.getElementById('root')!).render(<MemoryRouter initialEntries={[`/settings/website${entry.toString() ? `?${entry}` : ''}`]}><Preview /></MemoryRouter>);

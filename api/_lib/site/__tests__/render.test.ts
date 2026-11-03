import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BLOCK_TYPES, cleanBlocks, TEMPLATES } from '../../../../src/lib/site/blocks';
import {
  FIXTURE_PROJECT, FIXTURE_PROJECTS, fixtureBlocks, fixtureHome, fixtureSite,
} from '../../../../src/dev/siteFixture';
import { contextDraft, type PageContext } from '../layout';
import { richText } from '../markdown';
import { blockPage, projectPage, unitPage } from '../pages';
import { signPreview } from '../preview';
import { forgetSiteMemory, handleSite, siteRequest, type SiteEnv } from '../render';
import { parseRoute, pathFor } from '../routes';
import { SITE_SCRIPT } from '../script';
import { renderBlocks } from '../sections';
import { themeCss } from '../theme';
import type { PageDetail, ProjectDetail, SiteData } from '../types';

const SECRET = 'test-secret';
const NOW = Date.parse('2026-11-02T10:00:00Z');
const HOST = 'example-developer.test';

function ctxFor(site: SiteData, lang: 'ar' | 'en' = 'ar', o: Partial<PageContext> = {}): PageContext {
  return {
    lang, site, draft: contextDraft(site), base: '', origin: `https://${HOST}`, preview: false, editor: false,
    storageBase: 'https://fake0.supabase.co/storage/v1/object/public/company-public/', mediaBase: 'https://fake0.supabase.co/storage/v1/object/public/company-site/',
    route: { kind: 'home', lang }, query: new URLSearchParams(), now: new Date(NOW), ld: [], h1: false, ...o,
  };
}

function env(o: { site?: SiteData; pages?: Record<string, PageDetail | null>; project?: ProjectDetail | null; redirects?: Record<string, string>; owner?: unknown; send?: 'sent' | 'off' } = {}) {
  const calls: Array<{ action: string; p: Record<string, unknown> }> = [];
  const sent: Array<{ phone: string; code: string }> = [];
  const value: SiteEnv = {
    rpc: vi.fn(async (action: string, p: Record<string, unknown> = {}) => {
      calls.push({ action, p });
      switch (action) {
        case 'site': return o.site ?? fixtureSite();
        case 'page': {
          const key = (p.kind === 'own' || p.kind === 'post' ? `${p.kind}:${p.slug}` : String(p.kind));
          return { page: o.pages && key in o.pages ? o.pages[key] : key === 'home' ? fixtureHome() : null };
        }
        case 'project': return { project: p.slug === 'sample-52' ? (o.project === undefined ? FIXTURE_PROJECT : o.project) : null };
        case 'redirect': return { to: o.redirects?.[p.path as string] ?? null };
        case 'link': return { link: p.code === 'board-1' ? { target: { type: 'project', id: FIXTURE_PROJECTS[0]!.id }, utm: { utm_source: 'board', utm_medium: 'qr' } } : null };
        case 'sitemap': return { projects: [{ slug: 'sample-52', units: [{ ref: 'u-1001' }] }], pages: [{ kind: 'home', slug: 'home' }, { kind: 'custom', slug: 'investors' }, { kind: 'post', slug: 'launch' }, { kind: 'landing', slug: 'offer' }] };
        case 'slots': return { ok: true, days: [{ date: '2026-11-03', slots: [{ at: '2026-11-03T07:00:00Z', date: '2026-11-03', time: '10:00', left: 2 }] }] };
        case 'lead': return { ok: true, id: 'l1', status: 'in_sales' };
        case 'event': return { ok: true };
        case 'owner_code_issue': return { ok: true, send: true, phone: '966557770000' };
        case 'owner_code_verify': return { ok: true };
        case 'owner_home': return o.owner ?? { ok: false, error: 'signed_out' };
        case 'owner_file': return { ok: true, bucket: 'wassel-files', path: 'u/file.pdf' };
        case 'owner_end': return { ok: true };
        case 'owner_request': return { ok: true, id: 'r1' };
        default: throw new Error(`unexpected ${action}`);
      }
    }),
    storageBase: 'https://fake0.supabase.co/storage/v1/object/public/company-public/',
    mediaBase: 'https://fake0.supabase.co/storage/v1/object/public/company-site/',
    appOrigin: 'https://app.example.test',
    secret: SECRET,
    now: () => NOW,
    requirePreviewPermission: async () => {},
    signFile: async (bucket, path) => `https://fake0.supabase.co/sign/${bucket}/${path}?token=x`,
    sendCode: async (phone, code) => { sent.push({ phone, code }); return o.send ?? 'sent'; },
  };
  return { env: value, calls, sent };
}

const page = (host: string, path: string, query = '', init: RequestInit = {}) =>
  new Request(`https://${host}/api/site?${new URLSearchParams({ ...Object.fromEntries(new URLSearchParams(query)), __site: path })}`, init);
const post = (body: unknown, host = HOST, headers: Record<string, string> = {}) =>
  new Request(`https://${host}/api/site`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: `https://${host}`, ...headers }, body: JSON.stringify(body) });

beforeEach(() => forgetSiteMemory());

describe('blocks', () => {
  it('every block renders in both languages and prints the company, never Wassel', () => {
    const site = fixtureSite();
    for (const lang of ['ar', 'en'] as const) {
      const ctx = ctxFor(site, lang, { page: fixtureHome(), project: FIXTURE_PROJECT });
      const blocks = [...fixtureBlocks(), ...cleanBlocks(FIXTURE_PROJECT.blocks, 'project')];
      const html = renderBlocks(ctx, blocks);
      for (const type of BLOCK_TYPES.filter((t) => t !== 'spacer')) expect(html, `${type} (${lang})`).toContain(`b-${type.replace(/_/g, '-')}`);
      // The brand word alone; "وصلنا" (we received) is not it.
      expect(html).not.toMatch(/wassel/i);
      expect(html).not.toMatch(/(^|[^؀-ۿ])وصل([^؀-ۿ]|$)/);
    }
  });

  it('escapes what the company typed, and keeps only safe links in rich text', () => {
    const evil = '<script>alert(1)</script>"><img src=x onerror=alert(1)>';
    const ctx = ctxFor(fixtureSite());
    const html = renderBlocks(ctx, cleanBlocks([{ id: 'evil000001', type: 'text', props: { title: { ar: evil, en: evil }, body: { ar: `${evil}\n\n[ok](https://good.test) [bad](javascript:alert(1)) **bold**`, en: '' } } }]));
    expect(html).not.toContain('<script>alert');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('href="https://good.test"');
    expect(html).not.toContain('javascript:');
    expect(html).toContain('<strong>bold</strong>');
  });

  it('drops what is not a block, and project blocks outside a project', () => {
    expect(cleanBlocks([{ id: 'x', type: 'hero' }, { id: 'okblock01', type: 'nope' }, { id: 'okblock02', type: 'p_units' }, { id: 'okblock03', type: 'text', props: { title: 'not bilingual', bogus: 1 } }])).toEqual([
      { id: 'okblock03', type: 'text', props: { title: { ar: '', en: '' }, body: { ar: '', en: '' }, align: 'start' } },
    ]);
  });

  it('English pages never show Arabic in place of a missing translation', () => {
    const ctx = ctxFor(fixtureSite(), 'en');
    const html = renderBlocks(ctx, cleanBlocks([{ id: 'arabic0001', type: 'text', props: { title: { ar: 'عنوان عربي', en: '' }, body: { ar: 'نص عربي فقط', en: '' } } }]));
    expect(html).not.toContain('نص عربي');
  });

  it('rich text: headings, bullets, numbered lists and paragraphs', () => {
    const html = richText('## Title\n- one\n- two\n\n1. first\n2. second\n\nA line\nnext line', { resolve: () => null });
    expect(html).toBe('<h3>Title</h3><ul><li>one</li><li>two</li></ul><ol><li>first</li><li>second</li></ol><p>A line<br>next line</p>');
  });

  it('each template sets its own look and the company colour', () => {
    for (const template of TEMPLATES) {
      const out = themeCss({ ...contextDraft(fixtureSite()).theme, template, primary: '' }, '#1d4ed8');
      expect(out.css).toContain('--brand:#1d4ed8');
      expect(out.classes).toContain(`t-${template}`);
    }
  });

  it('the page script is valid JavaScript', () => {
    expect(() => new Function(SITE_SCRIPT)).not.toThrow();
  });

  it('the calculators read numbers typed in either digit set', () => {
    const line = SITE_SCRIPT.slice(SITE_SCRIPT.indexOf('function num(')).split('\n')[0]!;
    expect(/[^\x20-\x7e]/.test(line)).toBe(false);
    const num = new Function(`${line}; return num;`)() as (s: string) => number;
    expect([num('١٢٣٤'), num('۱۲۳'), num('3٫5'), num('1,000,000'), num('١٬٠٠٠'), num(''), num('abc')]).toEqual([1234, 123, 3.5, 1000000, 1000, 0, 0]);
  });
});

describe('pages', () => {
  it('a project page shows live units, the floor grid, the plan, payments and the request form', () => {
    const html = projectPage(ctxFor(fixtureSite(), 'ar', { route: { kind: 'project', lang: 'ar', slug: 'sample-52' } }), FIXTURE_PROJECT);
    expect(html).toContain('<h1 class="ptitle">مشروع النموذج 52</h1>');
    expect(html).toContain('data-pane="stack"');
    expect(html).toContain('class="hs s-available"');
    expect(html).toContain('data-pct="30"');
    expect(html).toContain('id="lead"');
    expect(html).toContain('"@type":"BreadcrumbList"');
  });

  it('a unit page: facts, its model\'s plan, calculators, saving and the reservation request', () => {
    const unit = FIXTURE_PROJECT.units![0]!;
    const html = unitPage(ctxFor(fixtureSite(), 'en', { route: { kind: 'unit', lang: 'en', slug: 'sample-52', ref: unit.ref } }), FIXTURE_PROJECT, unit);
    expect(html).toContain('Model A plan');
    expect(html).toContain('data-calc="mortgage"');
    expect(html).toContain('data-fav=');
    expect(html).toContain('id="f-reserve"');
    expect(html).toContain('"@type":"Apartment"');
  });

  it('a landing page with its menu hidden shows the logo only and stays out of search', () => {
    const landing: PageDetail = { id: '00000000-0000-4000-8000-000000000a03', kind: 'landing', slug: 'offer', title: { ar: 'عرض', en: 'Offer' }, settings: { hide_nav: true }, blocks: fixtureBlocks(['hero', 'form']) };
    const html = blockPage(ctxFor(fixtureSite(), 'ar', { route: { kind: 'custom', lang: 'ar', slug: 'offer' } }), landing, 'landing');
    expect(html).toContain('hdr-bare');
    expect(html).toContain('noindex');
    expect(html).toContain('name="page_id"');
  });

  it('a fixed page with no blocks shows its starter layout; privacy says what is collected', () => {
    const ctx = ctxFor(fixtureSite(), 'en', { route: { kind: 'page', lang: 'en', page: 'privacy' } });
    expect(blockPage(ctx, null, 'privacy')).toContain('What we collect');
    expect(blockPage(ctxFor(fixtureSite(), 'ar', { route: { kind: 'page', lang: 'ar', page: 'contact' } }), null, 'contact')).toContain('b-contact');
  });

  it('the consent notice holds the tags back until the visitor agrees', () => {
    const site = fixtureSite();
    (site.draft as unknown as { consent: unknown }).consent = { enabled: true, text: { ar: '', en: '' } };
    const html = blockPage(ctxFor(site), fixtureHome(), 'home');
    expect(html).toContain('data-consent');
    expect(html).toContain('localStorage.getItem("site_consent")==="yes"');
    expect(html).not.toContain('googletagmanager.com/ns.html');
  });

  it('inside the builder blocks can be chosen and hidden ones still show', () => {
    const home = fixtureHome();
    home.blocks[0] = { ...home.blocks[0]!, hidden: true };
    const html = blockPage(ctxFor(fixtureSite(), 'ar', { editor: true, preview: true }), home, 'home');
    expect(html).toContain('is-editor');
    expect(html).toContain(`data-block="${home.blocks[0]!.id}"`);
    expect(html).toContain('is-hidden');
  });
});

describe('addresses', () => {
  it('reads every kind of address and writes it back', () => {
    const cases: Array<[string, ReturnType<typeof parseRoute>]> = [
      ['/ar', { kind: 'home', lang: 'ar' }], ['/en/projects/sample-52/u-1001', { kind: 'unit', lang: 'en', slug: 'sample-52', ref: 'u-1001' }],
      ['/ar/news/launch', { kind: 'post', lang: 'ar', slug: 'launch' }], ['/ar/investors', { kind: 'custom', lang: 'ar', slug: 'investors' }],
      ['/ar/owners/requests', { kind: 'owners', lang: 'ar', section: 'requests' }], ['/go/board-1', { kind: 'link', code: 'board-1' }],
      ['/ar/book', { kind: 'book', lang: 'ar' }], ['/.well-known/site-check.gif', { kind: 'check' }],
    ];
    for (const [path, route] of cases) expect(parseRoute(path)).toEqual(route);
    expect(parseRoute('/ar/projects/x/y/z').kind).toBe('other');
    expect(pathFor('en', { kind: 'owners', section: 'documents' }, '/site')).toBe('/site/en/owners/documents');
  });
});

describe('the site on its domain', () => {
  it('answers only for its own domains, and sends the second domain to the first', async () => {
    const { env: e } = env();
    expect((await handleSite(page('unknown.example', '/ar'), e)).status).toBe(404);
    const moved = await handleSite(page(`www.${HOST}`, '/ar/projects', 'utm_source=meta'), e);
    expect(moved.status).toBe(301);
    expect(moved.headers.get('location')).toBe(`https://${HOST}/ar/projects?utm_source=meta`);
  });

  it('shows a holding page until a release is published and the site is online', async () => {
    for (const s of [fixtureSite({ published: false }), fixtureSite({ release: null })]) {
      const res = await handleSite(page(HOST, '/ar'), env({ site: s }).env);
      expect(res.status).toBe(503);
      expect(res.headers.get('retry-after')).toBe('3600');
    }
  });

  it('renders the home page, a custom page, news and a project, cached at the edge', async () => {
    const { env: e } = env({ pages: { 'own:investors': { id: 'p1', kind: 'custom', slug: 'investors', title: { ar: 'المستثمرون', en: 'Investors' }, blocks: fixtureBlocks(['text']) } } });
    const home = await handleSite(page(HOST, '/ar'), e);
    expect(home.status).toBe(200);
    expect(home.headers.get('vercel-cdn-cache-control')).toContain('s-maxage=30');
    const body = await home.text();
    expect(body).toContain('<html lang="ar" dir="rtl">');
    expect(body).toContain('GTM-ABC1234');
    expect((await handleSite(page(HOST, '/en/investors'), e)).status).toBe(200);
    expect((await handleSite(page(HOST, '/ar/news'), e)).status).toBe(200);
    expect(await (await handleSite(page(HOST, '/ar/projects/sample-52'), e)).text()).toContain('مشروع النموذج 52');
    expect((await handleSite(page(HOST, '/ar/no-such-page'), e)).status).toBe(404);
  });

  it('reads the page from the visitor\'s own address when a rewrite drops the parameters', async () => {
    const { env: e } = env();
    expect(await (await handleSite(new Request(`https://${HOST}/ar/projects/sample-52?utm_source=meta`), e)).text()).toContain('مشروع النموذج 52');
    expect((await handleSite(new Request(`https://${HOST}/ar/no-such-page`), e)).status).toBe(404);
    expect((await handleSite(new Request(`https://${HOST}/site/ar?__base=/site`), e)).status).toBe(404);
    expect(siteRequest(new URL(`https://${HOST}/en/investors?x=1`), HOST, null)).toMatchObject({ rawPath: '/en/investors', preview: false });
    expect(siteRequest(new URL('https://app.example.test/site'), 'app.example.test', 'https://app.example.test')).toMatchObject({ rawPath: '/', preview: true });
    expect(siteRequest(new URL('https://app.example.test/site/en/projects'), 'app.example.test', 'https://app.example.test').rawPath).toBe('/en/projects');
  });

  it('a short link opens its page with the campaign tags and counts the opening', async () => {
    const { env: e, calls } = env();
    const res = await handleSite(page(HOST, '/go/board-1'), e);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/ar/projects/sample-52?utm_source=board&utm_medium=qr');
    expect(calls.some((c) => c.action === 'link')).toBe(true);
    expect((await handleSite(page(HOST, '/go/unknown'), e)).status).toBe(404);
  });

  it('the domain check answers with a tiny image, on the company\'s domains only', async () => {
    const { env: e } = env();
    const res = await handleSite(page(HOST, '/.well-known/site-check.gif'), e);
    expect(res.headers.get('content-type')).toBe('image/gif');
    expect((await handleSite(page('other.example', '/.well-known/site-check.gif'), e)).status).toBe(404);
  });

  it('a renamed project keeps its unit addresses', async () => {
    const { env: e } = env({ redirects: { '/ar/projects/old-name': '/ar/projects/sample-52' } });
    const res = await handleSite(page(HOST, '/ar/projects/old-name/u-1001'), e);
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe('/ar/projects/sample-52/u-1001');
  });

  it('the sitemap lists pages and articles in both languages, not landing pages', async () => {
    const xml = await (await handleSite(page(HOST, '/sitemap.xml'), env().env)).text();
    expect(xml).toContain(`https://${HOST}/ar/investors`);
    expect(xml).toContain(`https://${HOST}/en/news/launch`);
    expect(xml).toContain('hreflang="en"');
    expect(xml).not.toContain('/offer');
  });

  it('lists open visit times for the site\'s forms', async () => {
    const res = await handleSite(new Request(`https://${HOST}/api/site?action=slots`), env().env);
    expect((await res.json() as { days: unknown[] }).days).toHaveLength(1);
  });
});

describe('requests and counts', () => {
  it('a request goes to the database with the answers, never from another site', async () => {
    const { env: e, calls } = env();
    const res = await handleSite(post({ action: 'lead', kind: 'visit', visit_at: '2026-11-03T07:00:00Z', name: 'Test', phone: '0551234567', consent_contact: true, f_budget: '900000', lang: 'en', page_path: '/en/book' }), e);
    expect(res.status).toBe(200);
    const lead = calls.find((c) => c.action === 'lead')!.p;
    expect(lead.visit_at).toBe('2026-11-03T07:00:00Z');
    expect(lead.fields).toEqual({ budget: '900000' });
    expect((await handleSite(post({ action: 'lead' }, HOST, { Origin: 'https://evil.example' }), e)).status).toBe(403);
    expect((await handleSite(post({ action: 'lead', name: 'x' }, 'app.example.test', { Origin: 'https://app.example.test' }), e)).status).toBe(403);
  });

  it('counts visits without the address, and leaves robots out', async () => {
    const { env: e, calls } = env();
    await handleSite(post({ action: 'event', kind: 'view', entry: true, path: '/ar', page: 'home', source: 'meta' }, HOST, { 'user-agent': 'Mozilla/5.0 (iPhone)', 'x-real-ip': '10.0.0.1', 'x-vercel-ip-country': 'sa' }), e);
    const ev = calls.find((c) => c.action === 'event')!.p;
    expect(ev.visitor).toMatch(/^[0-9a-f]{16}$/);
    expect(ev.device).toBe('phone');
    expect(ev.country).toBe('SA');
    expect(JSON.stringify(ev)).not.toContain('10.0.0.1');
    await handleSite(post({ action: 'event', kind: 'view' }, HOST, { 'user-agent': 'Googlebot/2.1' }), e);
    expect(calls.filter((c) => c.action === 'event')).toHaveLength(1);
  });
});

describe('the owners\' area', () => {
  it('sends a code, signs in with a cookie, and shows the home', async () => {
    const { env: e, sent, calls } = env({ owner: { ok: true, owner: { name: 'مالك', homes: [], documents: [], updates: [], requests: [], parts: { payments: true, documents: true, progress: true, requests: true }, welcome: { ar: '', en: '' } } } });
    const start = await handleSite(post({ action: 'owner_start', phone: '0557770000', lang: 'ar' }), e);
    expect(start.status).toBe(200);
    expect(sent[0]!.phone).toBe('966557770000');
    expect(sent[0]!.code).toMatch(/^\d{6}$/);
    const issued = calls.find((c) => c.action === 'owner_code_issue')!.p;
    expect(issued.code_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(issued)).not.toContain(sent[0]!.code);
    const verify = await handleSite(post({ action: 'owner_verify', phone: '0557770000', code: sent[0]!.code, lang: 'ar' }), e);
    const cookie = verify.headers.get('set-cookie')!;
    expect(cookie).toMatch(/^site_owner=[0-9a-f]{64}; Path=\/; HttpOnly; Secure; SameSite=Lax/);
    const home = await handleSite(page(HOST, '/ar/owners', '', { headers: { cookie: cookie.split(';')[0]! } }), e);
    expect(home.headers.get('cache-control')).toBe('private, no-store');
    expect(await home.text()).toContain('أهلًا مالك');
  });

  it('says so when no code channel is set up; opens documents through a short signed link', async () => {
    expect(((await (await handleSite(post({ action: 'owner_start', phone: '0557770000' }), env({ send: 'off' }).env)).json()) as { error: string }).error).toBe('send_off');
    const res = await handleSite(page(HOST, '/ar/owners/documents', 'file=00000000-0000-4000-8000-000000000001', { headers: { cookie: `site_owner=${'a'.repeat(64)}` } }), env().env);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toContain('/sign/wassel-files/u/file.pdf');
  });
});

describe('staff preview', () => {
  it('needs a signed link, then reads the drafts', async () => {
    const { env: e, calls } = env();
    const gate = await handleSite(new Request('https://app.example.test/api/site?__site=/ar&__base=/site'), e);
    expect(gate.status).toBe(401);
    const token = await signPreview(SECRET, NOW);
    const open = await handleSite(new Request(`https://app.example.test/api/site?__site=/ar&__base=/site&preview=${token}`), e);
    expect(open.status).toBe(302);
    const cookie = open.headers.get('set-cookie')!.split(';')[0]!;
    const res = await handleSite(new Request('https://app.example.test/api/site?__site=/ar&__base=/site', { headers: { cookie } }), e);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('noindex');
    expect(calls.some((c) => c.action === 'site' && c.p.preview === true)).toBe(true);
  });

  it('asks staff to sign in under the app\'s /site address too', async () => {
    const { env: e } = env();
    expect((await handleSite(new Request('https://app.example.test/site/ar'), e)).status).toBe(401);
    expect((await handleSite(new Request('https://app.example.test/api/site'), e)).status).toBe(404);
  });
});

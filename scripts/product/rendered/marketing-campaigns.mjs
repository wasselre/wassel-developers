#!/usr/bin/env node
/**
 * Rendered check of the Marketing «الحملات» screens (CampaignsPage, NewCampaignPage, CampaignPage and its tabs) and the
 * budget section, on the fake in-memory api of design-standard-marketing-campaigns-preview.html
 * (src/dev/screens/marketing-campaigns/preview.tsx). Starts its own Vite on a free 127.0.0.1 port; every /api and
 * off-origin request is refused. At 390 × 844 and 1366 × 900, Arabic (RTL) and English, for every page and state:
 *   - the page never scrolls sideways and no heading is clipped out of its box (A4);
 *   - one page title, one h1 (B2.4); every button and link 44 px tall on a phone, 40 px on a computer (B3.2);
 *   - no native select/date control, every text box named, at most one main button, Tajawal, Latin digits (B6.1);
 *   - no raw error text; unknown spend is never «0» or «0.00»;
 *   - «يحتاج قرارك» and the Approve/Refuse decisions appear only when the can flags allow;
 *   - the links tab draws each QR code; Tab reaches the main button and the tabs;
 *   - one decision pattern: Refuse (quiet) before Approve (secondary), never a main button; an Approve that waits for the
 *     client's spend approval is greyed with its reason in view; «أعد المحاولة» and «اسحب الطلب» only for those who may;
 *   - «حملة جديدة» opens the form in one step (no chooser); the name search narrows the list; a plan is named, never an id.
 * On a phone the main button sits in the bottom bar, outside main, so it is looked for in the whole page.
 * MARKETING_CAMPAIGNS_WIDTHS=phone|computer and MARKETING_CAMPAIGNS_LANGS=ar|en run one part. Exits 1 listing every failure.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { freePort } from '../check-design-rendered.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const PREVIEW = '/design-standard-marketing-campaigns-preview.html';
const shots = process.env.MARKETING_CAMPAIGNS_EVIDENCE_DIR;
const only = (variable, named) => {
  const value = process.env[variable];
  if (!value) return Object.values(named);
  if (!(value in named)) throw new Error(`${variable} takes ${Object.keys(named).join(' or ')}, not ${value}`);
  return [named[value]];
};

/** Every page and state: [name, in-app path, state, what else to check]. */
const SCENARIOS = [
  ['list', '/m/campaigns', '', { unknownSpend: true, decisions: true, primary: true, tabs: true, order: true, tryAgain: true, approveWait: true, oneStep: true }],
  ['list-viewer', '/m/campaigns', 'viewer', { unknownSpend: true, decisions: false, tabs: true, tryAgain: false }],
  ['list-search', '/m/campaigns', '', { search: [['Search by campaign name', 'ابحث باسم الحملة'], ['TikTok', 'تيك توك'], ['King Fahd Road billboards', 'لوحات طريق الملك فهد']] }],
  ['list-empty', '/m/campaigns', 'empty', { primary: true }],
  ['list-loading', '/m/campaigns', 'loading', {}],
  ['list-failed', '/m/campaigns', 'failed', { retry: '.cmp-figures' }],
  ['list-noaccess', '/m/campaigns', 'noaccess', {}],
  ['new-agent', '/m/campaigns/new?type=agent', '', { primary: true }],
  ['new-paid', '/m/campaigns/new?type=paid', '', { primary: true }],
  ['new-paid-typed', '/m/campaigns/new?type=paid', '', { primary: true, enabled: true, type: ['Campaign name', 'اسم الحملة', 'TEST'] }],
  ['new-offline', '/m/campaigns/new?type=offline', '', { primary: true }],
  ['new-noaccess', '/m/campaigns/new?type=paid', 'noaccess', {}],
  ['meta-performance', '/m/campaigns/c-meta?tab=performance', '', { tabs: true }],
  ['meta-ads', '/m/campaigns/c-meta?tab=ads', '', { tabs: true }],
  ['meta-agent', '/m/campaigns/c-meta?tab=agent', '', { tabs: true, decisions: true, order: true, tryAgain: true, withdraw: true }],
  ['meta-agent-viewer', '/m/campaigns/c-meta?tab=agent', 'viewer', { tabs: true, decisions: false, tryAgain: false, withdraw: false }],
  ['tiktok-agent', '/m/campaigns/c-tiktok?tab=agent', '', { tabs: true, approveWait: true, order: true }],
  ['tiktok-performance', '/m/campaigns/c-tiktok?tab=performance', '', { tabs: true, unknownSpend: true }],
  ['board-links', '/m/campaigns/c-board?tab=links', '', { tabs: true, qr: 2 }],
  ['board-costs', '/m/campaigns/c-board?tab=costs', '', { tabs: true }],
  // «اعتمد المقترح» follows the one decision pattern (secondary, after «ضعه جانباً»), so these check it in place of a main button.
  ['proposal-history', '/m/campaigns/c-agent?tab=proposal', '', { tabs: true, proposalApprove: 'enabled', order: true }],
  ['proposal-no-history', '/m/campaigns/c-agent-new?tab=proposal', '', { tabs: true, proposalApprove: 'waiting', noExpected: true, approveWait: true }],
  ['proposal-viewer', '/m/campaigns/c-agent?tab=proposal', 'viewer', { tabs: true, approveDisabled: true }],
  ['campaign-loading', '/m/campaigns/c-meta', 'loading', {}],
  ['campaign-failed', '/m/campaigns/c-meta', 'failed', { retry: '[role=tab]' }],
  ['campaign-noaccess', '/m/campaigns/c-meta', 'noaccess', {}],
  ['budget', '/m/budget', '', { unknownSpend: true, decisions: true, order: true, approveWait: true, plans: true }],
  ['budget-viewer', '/m/budget', 'viewer', { unknownSpend: true, decisions: false }],
  ['budget-loading', '/m/budget', 'loading', {}],
  ['budget-failed', '/m/budget', 'failed', { retry: '.budget-section .spend-figures' }],
];

function browserExecutable() {
  return [process.env.DESIGN_BROWSER_EXE, chromium.executablePath(), '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/chromium']
    .find((path) => path && existsSync(path)) ?? null;
}

async function startServer() {
  const port = await freePort(), origin = `http://127.0.0.1:${port}`, ref = 'fakeabcdefghijklmno1';
  const child = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
    cwd: root, stdio: 'ignore',
    env: { ...process.env, FORCE_COLOR: '0', APP_PROJECT_REF: ref, VITE_APP_PROJECT_REF: ref, SUPABASE_URL: `https://${ref}.supabase.co`, VITE_SUPABASE_URL: `https://${ref}.supabase.co`,
      VITE_SUPABASE_ANON_KEY: 'synthetic-marketing-campaigns-key', APP_ORIGIN: origin, APP_ENVIRONMENT: 'development' },
  });
  for (let n = 0; n < 240; n++) {
    if (child.exitCode !== null) throw new Error(`Vite stopped with code ${child.exitCode}`);
    try { const r = await fetch(origin + PREVIEW); if (r.ok && (await r.text()).includes('marketing-campaigns/preview.tsx')) return { child, origin }; } catch { /* not yet */ }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  child.kill('SIGTERM');
  throw new Error('Vite did not serve the campaigns preview within 60 seconds');
}

/** The measured facts of the page as it stands. */
const measure = () => {
  const visible = (node) => { const r = node.getBoundingClientRect(); return r.width > 1 && r.height > 1 && !node.closest('[inert],[aria-hidden=true],.sr-only,.standard-visually-hidden,[hidden]'); };
  const main = document.querySelector('main');
  const dialogs = [...document.querySelectorAll('[role=dialog]')].filter(visible);
  const scope = dialogs.at(-1) ?? main;
  const text = main.innerText;
  const clipped = [...main.querySelectorAll('h1,h2,h3')].filter(visible).filter((h) => {
    const r = h.getBoundingClientRect();
    return h.scrollWidth > h.clientWidth + 1 || r.left < -1 || r.right > innerWidth + 1;
  }).map((h) => h.textContent.trim().slice(0, 40));
  return {
    overflow: document.documentElement.scrollWidth - innerWidth,
    h1: main.querySelectorAll('h1').length,
    clipped,
    tiny: [...scope.querySelectorAll('button,a[href]')].filter(visible).filter((n) => n.getBoundingClientRect().height < (innerWidth < 768 ? 43.5 : 39.5))
      .map((n) => `${(n.textContent.trim() || n.getAttribute('aria-label') || n.className).slice(0, 30)} ${Math.round(n.getBoundingClientRect().height)}px`),
    native: scope.querySelectorAll('select,input[type=date],input[type=time],input[type=datetime-local]').length,
    unnamed: [...scope.querySelectorAll('input:not([type=hidden]),textarea')].filter(visible).filter((n) => !n.labels?.length && !n.getAttribute('aria-label') && !n.getAttribute('aria-labelledby')).length,
    primary: [...scope.querySelectorAll('.standard-button--main,.app-btn.primary')].filter(visible).length,
    fonts: [...scope.querySelectorAll('h1,h2,h3,label,p,input,button')].filter(visible).filter((n) => !getComputedStyle(n).fontFamily.includes('Tajawal')).map((n) => n.tagName),
    raw: /SIMULATED|access_denied|campaign_not_found|42501|\[object Object\]|undefined|NaN/.test(text),
    eastern: /[٠-٩]/.test(text),
    text,
  };
};

async function main() {
  const executablePath = browserExecutable();
  if (!executablePath) throw new Error('No headless browser found (set DESIGN_BROWSER_EXE).');
  const { child, origin } = await startServer();
  const failures = [];
  let passes = 0, browser;
  const check = (ok, label) => { if (ok) passes += 1; else failures.push(label); };
  try {
    browser = await chromium.launch({ executablePath, headless: true });
    for (const width of only('MARKETING_CAMPAIGNS_WIDTHS', { phone: 390, computer: 1366 })) for (const lang of only('MARKETING_CAMPAIGNS_LANGS', { ar: 'ar', en: 'en' })) {
      const page = await browser.newPage({ viewport: { width, height: width < 768 ? 844 : 900 } });
      const errors = [], external = [];
      page.on('pageerror', (error) => errors.push(error.message));
      // Source modules under api/ (shared code the screens import) load as scripts; any other /api call is refused.
      await page.route('**/*', (route) => { const url = new URL(route.request().url()), source = route.request().resourceType() === 'script' && /\.(ts|tsx|js|mjs)$/.test(url.pathname);
        if (url.origin !== origin || (url.pathname.startsWith('/api/') && !source)) { external.push(url.href); return route.abort(); } return route.continue(); });
      const t = (en, ar) => (lang === 'ar' ? ar : en);
      for (const [name, at, state, want] of SCENARIOS) {
        const label = `${name}/${width}/${lang}`;
        try {
          const query = new URLSearchParams({ at, lang, ...(state ? { state } : {}) });
          await page.goto(`${origin}${PREVIEW}?${query}`, { waitUntil: 'networkidle' });
          await page.evaluate(() => document.fonts.ready);
          await page.waitForTimeout(state === 'loading' ? 600 : 300);
          check(await page.evaluate(() => [...document.fonts].some((f) => /Tajawal/.test(f.family) && f.status === 'loaded')), `${label}: the Tajawal font did not load`);
          if (want.type) { await page.getByRole('textbox', { name: t(want.type[0], want.type[1]) }).first().fill(want.type[2]); await page.waitForTimeout(150); }
          if (want.retry) {
            const before = await page.evaluate(measure);
            check(before.h1 === 1, `${label} (failure shown): ${before.h1} h1, want 1 (B2.4)`);
            check(!before.raw, `${label} (failure shown): raw error text on the page`);
            await page.getByRole('button', { name: /إعادة المحاولة|أعد المحاولة|Try again|Retry/ }).first().click();
            check(await page.locator(want.retry).first().waitFor({ state: 'visible', timeout: 5000 }).then(() => true, () => false), `${label}: retry did not bring the content back`);
            await page.waitForTimeout(200);
          }
          const m = await page.evaluate(measure);
          check(m.overflow <= 1, `${label}: the page scrolls sideways by ${m.overflow}px (A4)`);
          check(m.h1 === 1, `${label}: ${m.h1} h1 elements, want exactly 1 (B2.4)`);
          check(!m.clipped.length, `${label}: heading clipped: ${m.clipped.join(' | ')} (A4)`);
          check(!m.tiny.length, `${label}: controls under ${width < 768 ? 44 : 40}px: ${m.tiny.join(' | ')} (B3.2)`);
          check(!m.native, `${label}: ${m.native} native select/date control(s)`);
          check(!m.unnamed, `${label}: ${m.unnamed} unnamed text box(es)`);
          check(m.primary <= 1, `${label}: ${m.primary} main buttons, want at most 1 (P1)`);
          check(!m.fonts.length, `${label}: not in Tajawal: ${[...new Set(m.fonts)].join(',')}`);
          check(!m.raw, `${label}: raw error or code text on the page`);
          check(!m.eastern, `${label}: Arabic-Indic digits on the page (B6.1)`);
          if (want.unknownSpend) {
            // Every place a spend is said: the spend cells (.cmp-spend), the budget's partial figures and spend key figures.
            const spends = await page.evaluate(() => [
              ...[...document.querySelectorAll('main .cmp-spend, main .budget-partial')].map((n) => n.textContent.trim()),
              ...[...document.querySelectorAll('main .standard-key-figure')].filter((k) => /Spend|Spent|الإنفاق|المصروف/.test(k.querySelector('.standard-key-figure__label')?.textContent ?? ''))
                .map((k) => k.querySelector('.standard-key-figure__value')?.textContent.trim() ?? ''),
              ...[...document.querySelectorAll('main td, main [role=cell]')].filter((c) => /غير معروف|Not known|Unknown/.test(c.closest('tr,[role=row],li')?.textContent ?? '') && /TikTok|تيك توك/.test(c.closest('tr,[role=row],li')?.textContent ?? ''))
                .filter((c) => /^(SAR\s*)?0(\.00)?(\s*(ر\.س\.?|SAR))?$/.test(c.textContent.replace(/[\u200e\u200f\u00a0]/g, ' ').trim()) && /Spend|الإنفاق|المصروف|في الفترة|In the period/.test(c.getAttribute('data-label') ?? '')).map((c) => c.textContent.trim()),
            ]);
            const zeros = spends.filter((x) => /(^|[^\d.,])0(\.00)?(?![\d.,])/.test(x.replace(/[\u200e\u200f\u00a0]/g, ' ')) && !/[1-9]/.test(x));
            check(spends.length > 0, `${label}: no spend figure found to check`);
            check(!zeros.length, `${label}: unknown spend shown as a zero: ${zeros.join(' | ')}`);
            check(/غير معروف|Not known|Unknown|part unknown/.test(m.text), `${label}: unknown spend is not said to be unknown`);
          }
          if (want.decisions !== undefined) {
            const decide = await page.locator('main').getByRole('button', { name: new RegExp(`^(${t('Approve|Refuse', 'اعتمد|ارفض')})$`) }).count();
            const heading = await page.locator('main').getByRole('heading', { name: t('Needs your decision', 'يحتاج قرارك'), exact: true }).count();
            if (want.decisions) {
              check(decide >= 2, `${label}: Approve/Refuse decisions missing for a person who may decide (${decide})`);
              if (!name.startsWith('meta-agent')) check(heading === 1, `${label}: «${t('Needs your decision', 'يحتاج قرارك')}» missing for a person who may decide`);
            } else {
              check(decide === 0, `${label}: ${decide} Approve/Refuse button(s) shown to a person whose can flags are all false`);
              if (!name.startsWith('meta-agent')) check(heading === 0, `${label}: «${t('Needs your decision', 'يحتاج قرارك')}» shown to a person whose can flags are all false (nothing there is theirs to decide)`);
            }
          }
          if (want.approveDisabled) {
            const approve = page.locator('main').getByRole('button', { name: t('Approve the proposal', 'اعتمد المقترح'), exact: true });
            const n = await approve.count();
            const off = n ? await approve.first().evaluate((b) => b.disabled || b.getAttribute('aria-disabled') === 'true') : true;
            check(off, `${label}: «${t('Approve the proposal', 'اعتمد المقترح')}» is usable without the approval permission`);
            check(!(await page.locator('main').getByRole('button', { name: new RegExp(t('^(Edit the proposal|Set it aside)$', '^(عدّل المقترح|ضعه جانباً)$')) }).count()), `${label}: edit/set-aside offered without the request permission`);
          }
          if (want.order) {
            // One decision pattern (m8): in every row holding both, Refuse comes first and is quiet; Approve is secondary.
            const pairs = await page.evaluate(({ refuse, approve }) => [...document.querySelectorAll('main .cmp-card__actions, main .budget-request__actions, main .cmp-section-head__actions')].map((box) => {
              const all = [...box.querySelectorAll('button')].map((b) => ({ name: (b.querySelector('.standard-button__content')?.textContent ?? b.textContent).trim(), cls: b.className }));
              const r = all.findIndex((b) => new RegExp(refuse).test(b.name)), a = all.findIndex((b) => new RegExp(approve).test(b.name));
              return { r, a, quiet: r < 0 || /standard-button--quiet/.test(all[r].cls), secondary: a < 0 || /standard-button--secondary/.test(all[a].cls) };
            }).filter((x) => x.r >= 0 && x.a >= 0), { refuse: `^(${t('Refuse|Set it aside', 'ارفض|ضعه جانباً')})$`, approve: `^(${t('Approve|Approve the proposal', 'اعتمد|اعتمد المقترح')})$` });
            check(pairs.length > 0, `${label}: no row with both Refuse and Approve to check the decision pattern`);
            check(pairs.every((x) => x.r < x.a), `${label}: Approve comes before Refuse (one pattern: Refuse first)`);
            check(pairs.every((x) => x.quiet && x.secondary), `${label}: Refuse is not quiet or Approve is not secondary`);
            const mainDecision = await page.locator('main .standard-button--main').filter({ hasText: new RegExp(`^(${t('Approve|Approve the proposal|Refuse', 'اعتمد|اعتمد المقترح|ارفض')})$`) }).count();
            check(mainDecision === 0, `${label}: an Approve/Refuse decision is a main button`);
          }
          if (want.approveWait) {
            // An Approve waiting for the client's spend approval is greyed, with its reason in view (W7, P1.5).
            const said = await page.evaluate(({ approve }) => [...document.querySelectorAll('main button')].filter((b) => new RegExp(approve).test((b.querySelector('.standard-button__content')?.textContent ?? b.textContent).trim()))
              .filter((b) => b.disabled || b.getAttribute('aria-disabled') === 'true').map((b) => (b.getAttribute('aria-describedby') ?? '').split(' ').map((id) => document.getElementById(id)).filter(Boolean)
                .filter((n) => n.getBoundingClientRect().height > 1).map((n) => n.textContent.trim()).join(' ')), { approve: `^(${t('Approve|Approve the proposal', 'اعتمد|اعتمد المقترح')})$` });
            check(said.length > 0, `${label}: no greyed Approve while the client's spend approval is open`);
            check(said.every((x) => new RegExp(t('client’s spend approval', 'موافقة العميل على الصرف')).test(x)), `${label}: a greyed Approve does not show that it waits for the client's spend approval: ${said.join(' | ')}`);
          }
          if (want.tryAgain !== undefined) {
            const n = await page.locator('main').getByRole('button', { name: t('Try again', 'أعد المحاولة'), exact: true }).count();
            if (want.tryAgain) check(n >= 1, `${label}: «${t('Try again', 'أعد المحاولة')}» missing for a waiting change`);
            else check(n === 0, `${label}: «${t('Try again', 'أعد المحاولة')}» shown to a person who may not decide changes`);
          }
          if (want.withdraw !== undefined) {
            const n = await page.locator('main').getByRole('button', { name: t('Withdraw the request', 'اسحب الطلب'), exact: true }).count();
            if (want.withdraw) check(n === 1, `${label}: «${t('Withdraw the request', 'اسحب الطلب')}» missing for a pending request that may be withdrawn (${n})`);
            else check(n === 0, `${label}: «${t('Withdraw the request', 'اسحب الطلب')}» shown to a person who may not withdraw`);
          }
          if (want.proposalApprove) {
            const approve = page.locator('main').getByRole('button', { name: t('Approve the proposal', 'اعتمد المقترح'), exact: true });
            check(await approve.count() === 1, `${label}: «${t('Approve the proposal', 'اعتمد المقترح')}» missing`);
            const facts = await approve.first().evaluate((b) => ({ secondary: b.classList.contains('standard-button--secondary'), off: b.disabled || b.getAttribute('aria-disabled') === 'true' }));
            check(facts.secondary, `${label}: «${t('Approve the proposal', 'اعتمد المقترح')}» is not a secondary button (one decision pattern)`);
            if (want.proposalApprove === 'enabled') {
              check(!facts.off, `${label}: «${t('Approve the proposal', 'اعتمد المقترح')}» is greyed although the client's path is done`);
              await page.evaluate(() => { document.activeElement?.blur?.(); window.scrollTo(0, 0); });
              let reached = false;
              for (let i = 0; i < 80 && !reached; i++) {
                await page.keyboard.press('Tab');
                reached = await page.evaluate((name) => (document.activeElement?.querySelector?.('.standard-button__content')?.textContent ?? '').trim() === name, t('Approve the proposal', 'اعتمد المقترح'));
              }
              check(reached, `${label}: Tab does not reach «${t('Approve the proposal', 'اعتمد المقترح')}»`);
            } else check(facts.off, `${label}: «${t('Approve the proposal', 'اعتمد المقترح')}» is usable while the client's spend approval is open`);
          }
          if (want.plans) {
            await page.locator('main').getByRole('radio', { name: t('Plan', 'الخطة'), exact: true }).click();
            await page.waitForTimeout(150);
            const shown = await page.evaluate(() => document.querySelector('main').innerText);
            check(shown.includes(t('Sidr Oasis launch plan', 'خطة إطلاق واحة سدر')), `${label}: the plan view does not show the plan's name`);
            check(shown.includes(t('Unnamed plan', 'خطة بلا اسم')), `${label}: a plan without a name is not called «${t('Unnamed plan', 'خطة بلا اسم')}»`);
            check(!/5b1f0c2e|[0-9a-f]{8}-[0-9a-f]{4}/i.test(shown), `${label}: a plan's id is on the screen (W5)`);
          }
          if (want.search) {
            const [box, keep, gone] = want.search;
            await page.getByRole('searchbox', { name: t(box[0], box[1]) }).first().fill(t(keep[0], keep[1]));
            await page.waitForTimeout(200);
            const shown = await page.evaluate(() => document.querySelector('main').innerText);
            check(shown.includes(t(keep[0], keep[1])), `${label}: the searched campaign is not in the list`);
            check(!shown.includes(t(gone[0], gone[1])), `${label}: the name search did not narrow the list`);
          }
          if (want.noExpected) {
            check(/لا توجد نتائج حملات سابقة|no past campaign|No past/i.test(m.text) || /—/.test(m.text), `${label}: a proposal without history does not say why no expected numbers are shown`);
          }
          if (want.qr) {
            const qr = await page.locator('main img.cmp-link__qr').evaluateAll((imgs) => imgs.map((i) => ({ svg: i.src.startsWith('data:image/svg+xml'), drawn: i.complete && i.naturalWidth > 0, alt: Boolean(i.alt) })));
            check(qr.length === want.qr, `${label}: ${qr.length} QR codes, want ${want.qr}`);
            check(qr.length > 0 && qr.every((q) => q.svg && q.drawn && q.alt), `${label}: a QR code is not drawn as a named SVG image`);
          }
          if (want.primary || want.tabs) {
            await page.evaluate(() => { document.activeElement?.blur?.(); window.scrollTo(0, 0); });
            const hit = { primary: false, tab: false };
            const hasPrimary = await page.evaluate(() => [...document.querySelectorAll('.standard-button--main')].some((b) => b.getBoundingClientRect().height > 1 && !b.closest('[hidden],[inert],[role=dialog]')));
            for (let i = 0; i < 80 && !((hit.primary || !want.primary) && (hit.tab || !want.tabs)); i++) {
              await page.keyboard.press('Tab');
              const f = await page.evaluate(() => { const a = document.activeElement; return { primary: Boolean(a?.closest('.standard-button--main')), tab: a?.getAttribute('role') === 'tab' }; });
              hit.primary ||= f.primary; hit.tab ||= f.tab;
            }
            if (want.primary) {
              // A main button disabled with its reason written under it (W7, P1.5) is not in the Tab order; its reason must show.
              const disabled = await page.evaluate(() => { const b = [...document.querySelectorAll('.standard-button--main')].find((x) => x.getBoundingClientRect().height > 1 && !x.closest('[hidden],[inert],[role=dialog]'));
                if (!b || !(b.disabled || b.getAttribute('aria-disabled') === 'true')) return null;
                const why = (b.getAttribute('aria-describedby') ?? '').split(' ').map((id) => document.getElementById(id)).filter(Boolean);
                return why.some((n) => n.textContent.trim() && n.getBoundingClientRect().height > 1); });
              if (want.enabled) check(disabled === null, `${label}: the main button is still disabled after the required fields are filled`);
              if (disabled === null) check(hasPrimary && hit.primary, `${label}: ${hasPrimary ? 'Tab does not reach the main button' : 'no main button shown'}`);
              else check(disabled, `${label}: the disabled main button has no visible reason (W7)`);
            }
            if (want.tabs) check(hit.tab, `${label}: Tab does not reach the tabs`);
          }
          if (shots) { mkdirSync(shots, { recursive: true }); await page.screenshot({ path: join(shots, `${width}-${lang}-${name}.png`), fullPage: true, animations: 'disabled' }); }
          if (want.oneStep) {
            // One step to create (owner rules 6 and 13): «حملة جديدة» opens the form, its kinds chosen there, with no chooser pop-up.
            await page.locator('.standard-button--main').filter({ hasText: t('New campaign', 'حملة جديدة') }).first().click();
            await page.waitForTimeout(300);
            const after = await page.evaluate(() => ({ dialogs: [...document.querySelectorAll('[role=dialog]')].filter((d) => d.getBoundingClientRect().height > 1).length, text: document.querySelector('main')?.innerText ?? '' }));
            check(after.dialogs === 0, `${label}: «${t('New campaign', 'حملة جديدة')}» opened a pop-up instead of the form`);
            check(after.text.includes(t('Kind of campaign', 'نوع الحملة')), `${label}: «${t('New campaign', 'حملة جديدة')}» did not open the form with its kinds`);
          }
        } catch (error) {
          failures.push(`${label}: ${error instanceof Error ? error.message.split('\n')[0] : error}`);
        }
      }
      check(!errors.length, `${width}/${lang}: page errors: ${[...new Set(errors)].join(' | ').slice(0, 400)}`);
      check(!external.length, `${width}/${lang}: requests left the page: ${[...new Set(external)].slice(0, 5).join(', ')}`);
      await page.close();
    }
  } finally {
    await browser?.close();
    child.kill('SIGTERM');
  }
  console.log(`marketing-campaigns: ${passes} checks passed, ${failures.length} failed`);
  if (failures.length) {
    for (const f of failures) console.error(`  ✗ ${f}`);
    process.exit(1);
  }
}

main().catch((error) => { console.error(error); process.exit(1); });

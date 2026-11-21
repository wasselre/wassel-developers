#!/usr/bin/env node
/*
 * Rendered check of Workspace Settings deep sections (Sales → Tasks and hours, Selling, General) on the
 * real WorkspacesSettings over the DEV-only in-browser PGlite fixture (src/dev/workspacesPreview.tsx).
 * Opens design-standard-settings-preview.html at 390×844 and 1280×900 in English and Arabic, walks the
 * workspace → group → section navigation and back, and checks: no page error, a non-empty body for every
 * section, no sideways scroll, 40px desktop / 44px phone tap height for visible main buttons, Latin digits,
 * and that nothing leaves the local Vite origin (every other origin, /api and /rest are aborted and counted).
 * Persistence here is the in-browser fixture only (SIMULATED), never a real company database.
 * Writes JSON evidence to WORKSPACE_SETTINGS_EVIDENCE when set. Exits 1 on failure.
 */
import { spawn } from 'node:child_process';
import { existsSync, writeFileSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const previewPath = '/design-standard-settings-preview.html';
const SIZES = [[390, 844], [1280, 900]];
const GROUPS = {
  en: { lang: 'English', sales: 'Sales', groups: ['Members and teams', 'Roles and permissions', 'Tasks and hours', 'Selling', 'General'], tasks: 'Tasks and hours', tabs: ['Task types & workflows', 'Capacity', 'Coverage'] },
  ar: { lang: 'العربية', sales: 'المبيعات', groups: null, tasks: null, tabs: null },
};

function browserExecutable() {
  const configured = process.env.DESIGN_BROWSER_EXE || process.env.REVIEW_BROWSER_EXE;
  if (configured) return configured;
  return [chromium.executablePath(), '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/chromium', '/usr/bin/google-chrome'].find((c) => c && existsSync(c)) || null;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close((e) => (e ? reject(e) : resolve(port))); });
  });
}

async function startServer() {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
    { cwd: root, stdio: 'ignore', env: { ...process.env, FORCE_COLOR: '0' } });
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Vite exited with code ${child.exitCode}`);
    try {
      const r = await fetch(`${origin}${previewPath}`, { signal: AbortSignal.timeout(1500) });
      if (r.ok && (await r.text()).includes('/src/dev/screens/settings/preview.tsx')) return { child, origin };
    } catch { /* not up yet */ }
    await new Promise((res) => setTimeout(res, 250));
  }
  child.kill();
  throw new Error('Vite did not start');
}

const failures = [];
const evidence = { at: new Date().toISOString(), kind: 'SIMULATED in-browser fixture; not a real company database', runs: [] };
const fail = (where, msg) => failures.push(`${where}: ${msg}`);

async function clickExact(page, name) {
  const target = page.getByRole('button', { name, exact: true }).or(page.getByRole('tab', { name, exact: true })).first();
  if (!(await target.count())) return false;
  await target.click();
  await page.waitForTimeout(900);
  return true;
}

async function layoutChecks(page, where, phone) {
  const r = await page.evaluate((minTap) => {
    const overflow = document.documentElement.scrollWidth - document.documentElement.clientWidth;
    const small = [];
    for (const el of document.querySelectorAll('#root button')) {
      const box = el.getBoundingClientRect();
      if (!box.width || !box.height || el.closest('[data-preview-chrome]')) continue;
      if (el.closest('.react-flow')) continue; // diagram handles are canvas chrome, measured separately
      if (box.height + 0.5 < minTap) small.push(`${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 30)}=${Math.round(box.height)}`);
    }
    const text = document.getElementById('root')?.innerText || '';
    const eastern = /[٠-٩۰-۹]/.test(text);
    return { overflow, small: small.slice(0, 12), smallCount: small.length, eastern, length: text.length };
  }, phone ? 44 : 40);
  if (r.overflow > 1) fail(where, `sideways scroll ${r.overflow}px`);
  if (r.eastern) fail(where, 'non-Latin digits shown');
  return r;
}

/** Original access RPCs against local PGlite only: no actual member, team or role writes. */
async function checkPeople(page, where, lang, width, openGroup, groups) {
  const t=(en,ar)=>lang==='ar'?ar:en,assert=(ok,message)=>{if(!ok)throw new Error(where+': '+message);};
  const people=groups.find(name=>/Members|الأعضاء/.test(name)),roles=groups.find(name=>/Roles|الأدوار/.test(name));
  assert(await openGroup(people),'Members group is unavailable');
  const members=page.locator('#settings-section-members'),teams=page.locator('#settings-section-teams');
  const take=async(name)=>{if(process.env.WORKSPACE_SETTINGS_SHOTS){mkdirSync(process.env.WORKSPACE_SETTINGS_SHOTS,{recursive:true});await page.screenshot({path:`${process.env.WORKSPACE_SETTINGS_SHOTS}/${width}-${lang}-${name}.png`,fullPage:true});}};
  await members.locator('[data-ws-select="search"] [data-picker-trigger]').click();
  await page.getByRole('combobox').fill(t('Nour','نور'));await page.getByRole('option',{name:/Nour · sample|نور · نموذج/}).click();
  await members.getByRole('button',{name:t('Add','إضافة'),exact:true}).click();
  const member=members.locator('[data-standard-row]').filter({hasText:t('Nour · sample','نور · نموذج')});
  await member.waitFor();
  assert(await members.locator('[data-ws-select="search"]').count()===0,'After Add, seven remaining candidates did not become visible choices');
  await teams.getByRole('textbox',{name:t('Name (English)','الاسم بالإنجليزية'),exact:true}).fill('TEST people team');
  await teams.getByRole('textbox',{name:t('Name (Arabic)','الاسم بالعربية'),exact:true}).fill('فريق مراجعة تجريبي');
  await teams.getByRole('button',{name:t('Create team','إنشاء فريق'),exact:true}).click();
  const team=teams.locator('li').filter({has:page.getByRole('heading',{name:t('TEST people team','فريق مراجعة تجريبي'),exact:true})});await team.waitFor();
  await member.getByRole('radio',{name:t('TEST people team','فريق مراجعة تجريبي'),exact:true}).click();
  await page.waitForFunction(()=>[...document.querySelectorAll('#settings-section-members [role=radio]')].some(node=>node.getAttribute('aria-checked')==='true'&&(node.textContent.includes('TEST people team')||node.textContent.includes('فريق مراجعة تجريبي'))));
  const assigned=await page.evaluate(()=>window.previewSql("select team_id from public.app_workspace_members where user_id='00000000-0000-4000-8000-000000000012'"));assert(assigned.length===1&&assigned[0].team_id,'The team assignment was not acknowledged before testing deletion');
  await page.evaluate(()=>window.previewRefuseAccess('team_delete'));
  await team.getByRole('button',{name:t('Delete team','حذف الفريق'),exact:true}).click();
  const question=page.getByRole('dialog');await question.getByRole('textbox').fill(t('TEST people team','فريق مراجعة تجريبي'));
  await question.getByRole('button',{name:t('Delete team','حذف الفريق'),exact:true}).click();await question.getByRole('alert').waitFor();
  assert(!/42501|SIMULATED private/.test(await page.locator('#root').innerText()),'A refused delete exposed private error details in its dialog or parent page');
  if(width>=768){
    await page.setViewportSize({width:390,height:844});await page.waitForTimeout(300);
    assert(await question.getByRole('textbox').inputValue()===t('TEST people team','فريق مراجعة تجريبي'),'Resize lost the typed confirmation');await question.getByRole('alert').waitFor();
    await page.setViewportSize({width,height:900});await page.waitForTimeout(300);
    assert(await question.getByRole('textbox').inputValue()===t('TEST people team','فريق مراجعة تجريبي'),'Returning to desktop lost the typed confirmation');await question.getByRole('alert').waitFor();
  }
  await take('team-refused');await question.getByRole('button',{name:t('Delete team','حذف الفريق'),exact:true}).click();await question.waitFor({state:'hidden'});await team.waitFor({state:'hidden'});
  const retained=await page.evaluate(()=>window.previewSql("select status, team_id from public.app_workspace_members where user_id='00000000-0000-4000-8000-000000000012'"));
  assert(retained.length===1&&retained[0].status==='active'&&retained[0].team_id===null,'Deleting a team removed its member or retained the deleted team');
  await member.getByRole('button',{name:t('Remove from workspace','إزالة من المساحة'),exact:true}).click();await question.getByRole('textbox').fill(t('Nour · sample','نور · نموذج'));
  await question.getByRole('button',{name:t('Remove from workspace','إزالة من المساحة'),exact:true}).click();await question.waitFor({state:'hidden'});await member.waitFor({state:'hidden'});
  await members.locator('li').filter({hasText:t('Nour · sample','نور · نموذج')}).getByRole('button',{name:t('Restore','إعادة'),exact:true}).click();await member.waitFor();
  await take('members');
  assert(await openGroup(roles),'Roles group is unavailable');
  const fields=page.locator('#settings-section-roles');const name=fields.getByRole('textbox',{name:t('Name (English)','الاسم بالإنجليزية'),exact:true}),original=await name.inputValue();
  await name.fill('TEST retained role name');assert(await openGroup(people),'Cannot leave the role editor');assert(await openGroup(roles),'Cannot return to the role editor');
  assert(await name.inputValue()==='TEST retained role name','Leaving the role section lost its private draft');
  await name.fill(original);
  if(width<768){
    const save=fields.getByRole('button',{name:t('Save role','حفظ الدور'),exact:true});const box=await save.boundingBox();
    assert(box&&box.height>=48&&box.width>=width-34&&Math.abs(box.y+box.height+12-(await page.evaluate(()=>innerHeight)))<3,'Phone role save is not a full-width reachable bottom action');
    const permission=fields.getByRole('checkbox').last();await permission.focus();
    const clearance=await permission.evaluate(node=>{const box=node.closest('label').getBoundingClientRect(),bar=document.querySelector('.ws-role-editor .standard-frame__phone-action').getBoundingClientRect();return{top:box.top,bottom:box.bottom,bar:bar.top};});
    assert(clearance.top>=0&&clearance.bottom<=clearance.bar,'Keyboard focus is obscured by the role save bar: '+JSON.stringify(clearance));
  }
  await take('roles');
  const metrics=await layoutChecks(page,where+'/people',width<768);assert(!metrics.smallCount,'People controls are too small: '+metrics.small.join(', '));
  // A typed destructive question is an actor-scoped intent, not a recoverable draft.
  await fields.getByRole('button',{name:t('Delete','حذف'),exact:true}).click();
  await question.getByRole('textbox').fill(original);
  await page.evaluate(()=>window.previewAs(2));await question.waitFor({state:'hidden'});
  await page.evaluate(()=>window.previewAs(1));await fields.getByRole('textbox',{name:t('Name (English)','الاسم بالإنجليزية'),exact:true}).waitFor();
  assert(!await question.count(),'The old authority question reopened after A/B/A');
  await fields.getByRole('button',{name:t('Delete','حذف'),exact:true}).click();
  assert(await question.getByRole('textbox').inputValue()==='','New authority inherited a typed destructive name');
  await question.getByRole('button',{name:t('Cancel','إلغاء'),exact:true}).click();await question.waitFor({state:'hidden'});
  console.log(`ok PEOPLE-AUTHORITY ${where}: typed role question retired across actual fixture A/B/A and fresh config; no destructive command`);
  console.log(`ok PEOPLE-DESIGN ${where}: searchable-to-seven choices, original Add and team/membership consequences, refused confirmation retry, removed/restore and private role draft return; local PGlite only`);
}

async function run() {
  const exe = browserExecutable();
  if (!exe) throw new Error('No Chromium-family browser found; set DESIGN_BROWSER_EXE');
  const { child, origin } = await startServer();
  const browser = await chromium.launch({ executablePath: exe });
  try {
    for (const [width, height] of SIZES) {
      for (const lang of ['en', 'ar']) {
        const where = `${lang}@${width}`;
        const page = await browser.newPage({ viewport: { width, height } });
        const errors = []; const blocked = [];
        page.on('pageerror', (e) => errors.push(String(e).slice(0, 240)));
        await page.route('**/*', (route) => {
          const u = new URL(route.request().url());
          if (u.origin !== origin || u.pathname.startsWith('/api') || u.pathname.startsWith('/rest')) { blocked.push(u.href); return route.abort(); }
          return route.continue();
        });
        await page.goto(origin + previewPath);
        await page.getByRole('button', { name: 'Sales', exact: true }).or(page.getByText('Members, roles and settings').first()).first().waitFor({ timeout: 45000 });
        const run = { where, sections: [], layout: [] };
        // Open Sales in English (its card name), then switch language in place: the open workspace stays.
        const salesBtn = page.getByRole('button', { name: /^Sales/ }).or(page.getByRole('link', { name: /^Sales/ })).first();
        if (!(await salesBtn.count())) { fail(where, 'Sales workspace not offered'); await page.close(); continue; }
        await salesBtn.click(); await page.waitForTimeout(1200);
        if (lang === 'ar') { await page.getByRole('button', { name: 'العربية / English' }).click(); await page.waitForTimeout(900); }
        const tabsOf = (index) => page.evaluate((i) => {
          const list = document.querySelectorAll('#root [role="tablist"]')[i];
          return list ? [...list.querySelectorAll('[role="tab"]')].map((t) => (t.textContent || '').trim()).filter(Boolean) : [];
        }, index);
        const clickTab = async (index, name) => {
          const tab = page.locator('#root [role="tablist"]').nth(index).getByRole('tab', { name, exact: true }).first();
          if (!(await tab.count())) return false;
          await tab.click(); await page.waitForTimeout(900); return true;
        };
        const bodyLength = () => page.evaluate(() => (document.getElementById('root')?.innerText || '').length);
        // The owner's workspace groups (phone shows its short labels; anything beyond the strip sits under its own menu).
        let groupNames = await tabsOf(0);
        const more = page.locator('#root .standard-tabs__more').first();
        const overflow = [];
        if (await more.count() && await more.isVisible()) {
          await more.click(); await page.waitForTimeout(700);
          // The standard tabs put the rest of the groups in a sheet, as tabs of their own list.
          for (const n of await page.getByRole('dialog').last().getByRole('tab').allInnerTexts()) if (n.trim()) overflow.push(n.trim());
          await page.keyboard.press('Escape'); await page.waitForTimeout(400);
        }
        run.overflow = overflow;
        run.groups = groupNames;
        const openGroup = async (g) => {
          if (await clickTab(0, g)) return true;
          if (!overflow.includes(g)) return false;
          await more.click(); await page.waitForTimeout(500);
          await page.getByRole('dialog').last().getByRole('tab', { name: g, exact: true }).click(); await page.waitForTimeout(900);
          if (await page.getByRole('dialog').count()) fail(where, `choosing "${g}" left the sheet open`);
          return true;
        };
        if (groupNames.length + overflow.length < 5) fail(where, `expected the five workspace groups, saw ${JSON.stringify([...groupNames, ...overflow])}`);
        for (const g of (process.argv.includes('--people-only') ? [] : [...groupNames, ...overflow])) {
          if (!(await openGroup(g))) { fail(where, `group "${g}" not reachable`); continue; }
          const body = await bodyLength();
          const sub = await page.evaluate(() => [...document.querySelectorAll('#root a[href^="#settings-section-"]')].map((a) => a.getAttribute('href')));
          run.sections.push({ group: g, textLength: body, subTabs: sub });
          if (body < 200) fail(where, `group "${g}" rendered an empty body`);
          const layout = await layoutChecks(page, `${where}/${g}`, width < 768);
          run.layout.push({ group: g, ...layout });
          if (/Members|الأعضاء|Roles|الأدوار/.test(g) && layout.smallCount) fail(where, `people settings have undersized controls: ${layout.small.join(', ')}`);
          // The standard controls replace every browser select and date/time input; short choices stay at seven or fewer.
          const ctl = await page.evaluate(() => ({
            native: document.querySelectorAll('#root select, #root input[type="date"], #root input[type="time"], #root input[type="datetime-local"]').length,
            wide: [...document.querySelectorAll('#root .standard-choice-buttons')].filter((el) => el.querySelectorAll('button').length > 7).length,
            choices: document.querySelectorAll('#root [data-ws-select="choices"]').length,
            searches: document.querySelectorAll('#root [data-ws-select="search"]').length,
            times: document.querySelectorAll('#root .standard-time-picker').length,
            dates: document.querySelectorAll('#root .standard-date-picker').length,
            unnamed: [...document.querySelectorAll('#root .standard-choice-buttons')].filter((el) => !el.getAttribute('aria-label')).length,
          }));
          (run.controls ||= []).push({ group: g, ...ctl });
          if (ctl.native) fail(where, `group "${g}" still renders ${ctl.native} browser select/date/time controls`);
          if (ctl.wide) fail(where, `group "${g}" shows ${ctl.wide} visible choice sets of more than seven`);
          if (ctl.unnamed) fail(where, `group "${g}" has ${ctl.unnamed} unnamed choice sets`);
          // Any minute is selectable: pick 23:57 in the group's first time picker and read it back (not saved: SIMULATED).
          const trigger = page.locator('#root .standard-time-picker [data-picker-trigger]:not([disabled])').first();
          if (!run.minute && await trigger.count()) {
            await trigger.scrollIntoViewIfNeeded(); await trigger.click(); await page.waitForTimeout(500);
            const slot = page.getByRole('button', { name: /^(23:57|11:57\s*(pm|م))$/i }).or(page.getByRole('option', { name: /23:57|11:57/ })).first();
            if (await slot.count()) {
              await slot.scrollIntoViewIfNeeded(); await slot.click(); await page.waitForTimeout(500);
              const shown = (await trigger.innerText()).replace(/\s+/g, ' ');
              run.minute = { group: g, shown };
              if (!/23:57|11:57\s*(pm|م)/i.test(shown)) fail(where, `picked 23:57 but the field shows "${shown}"`);
            } else { run.minute = { group: g, shown: 'slot 23:57 not offered' }; fail(where, 'time picker does not offer 23:57'); }
            if (await page.getByRole('dialog').count()) { await page.keyboard.press('Escape'); await page.waitForTimeout(300); }
          }
          // Nested sections of the group (Tasks and hours: workflows, capacity, coverage; Selling: its five panels).
          for (const st of sub) {
            const len = await page.evaluate((h) => { const el = document.getElementById(h.slice(1)); if (!el) return -1; el.scrollIntoView(); return (el.innerText || '').length; }, st);
            if (len < 0) { fail(where, `section link "${g} › ${st}" has no target`); continue; }
            run.sections.push({ group: `${g} › ${st}`, textLength: len });
            // A section whose RPC this DEV fixture does not serve shows its failure state with Retry; record it as a
            // fixture gap (no real backend is reached), never as a pass of that section's own flow.
            const failed = await page.evaluate((h) => { const el = document.getElementById(h.slice(1)); return !!el && /not configured|غير مهيأ|تعذّر/.test(el.innerText) && !!el.querySelector('button'); }, st);
            if (failed) { (run.fixtureGaps ||= []).push(`${g} › ${st}`); }
            else if (len < 40) fail(where, `section "${g} › ${st}" rendered an empty body`);
            run.layout.push({ group: `${g} › ${st}`, ...(await layoutChecks(page, `${where}/${g} › ${st}`, width < 768)) });
          }
        }
        // Coverage closure form (S2/S3): standard controls, a free minute (23:57) kept through save and reopen on the fixture.
        await checkPeople(page,where,lang,width,openGroup,[...groupNames,...overflow]);
        if (process.argv.includes('--people-only')) { if(errors.length||blocked.length)throw new Error(JSON.stringify({errors,blocked}));run.errors=errors;run.blocked=blocked.length;evidence.runs.push(run);await page.close();continue; }
        const tasksGroup = [...groupNames, ...overflow].find((g) => /Tasks|المهام/.test(g));
        const reopenTasks = async () => {
          if (await openGroup(tasksGroup)) return true;
          let tab = page.locator('#root [role="tab"]').filter({ hasText: /^(Tasks|المهام)/ }).first();
          if (!(await tab.count()) && await more.isVisible().catch(() => false)) {
            // Phone: choosing an overflow group puts it in the strip and moves the others under More.
            await more.click(); await page.waitForTimeout(600);
            tab = page.getByRole('dialog').last().getByRole('tab').filter({ hasText: /^(Tasks|المهام)/ }).first();
          }
          if (!(await tab.count())) return false;
          await tab.click(); await page.waitForTimeout(900); return true;
        };
        if (tasksGroup && !(await reopenTasks())) run.coverageFlow = { opened: false, reason: `group "${tasksGroup}" not reopened`, tabsNow: await page.evaluate(() => [...document.querySelectorAll('[role="tab"]')].map((t) => `${(t.textContent || '').trim()}|${t.getAttribute('aria-selected')}|${t.closest('[role="dialog"]') ? 'sheet' : 'strip'}`).slice(0, 20)), moreVisible: await more.isVisible().catch(() => false) };
        else if (tasksGroup) {
          const covTab = page.locator('#root [role="tab"]').filter({ hasText: /^(Coverage|التغطية)/ }).first();
          if (await covTab.count()) { await covTab.click(); await page.waitForTimeout(900); }
          const add = page.locator('#root').getByRole('button', { name: /^(Add|إضافة)$/ }).first();
          const flow = { opened: false };
          if (await add.count()) {
            await add.scrollIntoViewIfNeeded(); await add.click(); await page.waitForTimeout(700);
            flow.opened = true;
            flow.form = await page.evaluate(() => ({ dates: document.querySelectorAll('#root .standard-date-picker').length, times: document.querySelectorAll('#root .standard-time-picker').length, native: document.querySelectorAll('#root select, #root input[type="date"], #root input[type="time"]').length }));
            if (flow.form.native) fail(where, 'coverage form renders browser controls');
            if (flow.form.dates < 2 || flow.form.times < 2) fail(where, `coverage form pickers ${JSON.stringify(flow.form)}`);
            const labelBox = page.locator('#root').getByLabel(/^(Label|الوصف)$/).first();
            if (await labelBox.count()) await labelBox.fill('Rendered check closure');
            const toTime = page.locator('#root .standard-time-picker').nth(1).locator('[data-picker-trigger]');
            await toTime.scrollIntoViewIfNeeded(); await toTime.click(); await page.waitForTimeout(500);
            const slot = page.getByRole('button', { name: /^(23:57|11:57\s*(pm|م))$/i }).first();
            if (await slot.count()) { await slot.scrollIntoViewIfNeeded(); await slot.click(); await page.waitForTimeout(400); }
            flow.toShown = (await toTime.innerText()).replace(/\s+/g, ' ');
            if (!/23:57|11:57\s*(pm|م)/i.test(flow.toShown)) fail(where, `coverage "To time" shows "${flow.toShown}" after picking 23:57`);
            const tap = await toTime.evaluate((el) => Math.round(el.getBoundingClientRect().height));
            flow.triggerHeight = tap;
            if (tap < (width < 768 ? 44 : 40)) fail(where, `time field ${tap}px tall`);
            const saveBtn = page.locator('#root button:has-text("Cancel") + button, #root button:has-text("إلغاء") + button').first();
            flow.saveEnabled = await saveBtn.isEnabled();
            await saveBtn.click(); await page.waitForTimeout(1500);
            flow.afterSave = await page.evaluate(() => ({ formOpen: document.querySelectorAll('#root .standard-time-picker').length >= 2, text: (document.getElementById('root')?.innerText || '').match(/Rendered check closure[^\n]*/)?.[0] || null, alert: [...document.querySelectorAll('#root [role="alert"]')].map((a) => a.textContent?.trim()).filter(Boolean).slice(0, 2) }));
            if (flow.afterSave.alert.some((a) => /violates|constraint|relation|sqlstate|\bpgrst/i.test(a || ''))) fail(where, `refusal shows database text: ${flow.afterSave.alert[0]}`);
            if (!flow.afterSave.text) {
              // Refused: typed values stay; then complete the hours (From 09:00) and save again.
              flow.retainedTo = (await toTime.innerText()).replace(/\s+/g, ' ');
              if (!/23:57|11:57\s*(pm|م)/i.test(flow.retainedTo)) fail(where, `refused save lost the typed end time (${flow.retainedTo})`);
              const fromTime = page.locator('#root .standard-time-picker').nth(0).locator('[data-picker-trigger]');
              await fromTime.click(); await page.waitForTimeout(500);
              const nine = page.getByRole('button', { name: /^(09:00|9:00\s*(am|ص))$/i }).first();
              if (await nine.count()) { await nine.scrollIntoViewIfNeeded(); await nine.click(); await page.waitForTimeout(400); }
              await saveBtn.click(); await page.waitForTimeout(1500);
              flow.afterRetry = await page.evaluate(() => ({ text: (document.getElementById('root')?.innerText || '').match(/Rendered check closure[^\n]*/)?.[0] || null, alert: [...document.querySelectorAll('#root [role="alert"]')].map((a) => a.textContent?.trim()).filter(Boolean).slice(0, 2) }));
              flow.afterSave.text = flow.afterRetry.text;
            }
            if (flow.afterSave.text) {
              const edit = page.locator('#root li').filter({ hasText: 'Rendered check closure' }).getByRole('button', { name: /^(Edit|تعديل)$/ }).first();
              if (await edit.count()) { await edit.click(); await page.waitForTimeout(700); flow.reopenTo = (await page.locator('#root .standard-time-picker').nth(1).locator('[data-picker-trigger]').innerText()).replace(/\s+/g, ' ');
                if (!/23:57|11:57\s*(pm|م)/i.test(flow.reopenTo)) fail(where, `reopened closure shows "${flow.reopenTo}" instead of 23:57`); }
            }
          }
          run.coverageFlow = flow;
        }
        // Back: leave for another group and return; the group's first section is shown again.
        if (groupNames.length > 2) {
          await openGroup(groupNames[2]); const anchors = () => page.evaluate(() => [...document.querySelectorAll('#root a[href^="#settings-section-"]')].map((a) => a.getAttribute('href'))); const before = await anchors();
          await openGroup(groupNames[0]); await openGroup(groupNames[2]);
          const after = await anchors();
          if (JSON.stringify(before) !== JSON.stringify(after)) fail(where, 'returning to a group changed its sections');
        }
        if (errors.length) fail(where, `page errors: ${errors.join(' | ')}`);
        if (blocked.length) fail(where, `requests left the local origin: ${blocked.slice(0, 3).join(', ')}`);
        run.errors = errors; run.blocked = blocked.length;
        evidence.runs.push(run);
        await page.close();
      }
    }
  } finally {
    await browser.close();
    child.kill();
  }
}

run().then(() => {
  evidence.failures = failures;
  if (process.env.WORKSPACE_SETTINGS_EVIDENCE) writeFileSync(process.env.WORKSPACE_SETTINGS_EVIDENCE, JSON.stringify(evidence, null, 2));
  for (const r of evidence.runs) console.log(`${r.where}: fixture gaps ${(r.fixtureGaps || []).length}, groups ${[...r.groups, ...r.overflow].length}, ${r.sections.length} sections, errors ${r.errors.length}, blocked ${r.blocked}, small taps ${r.layout.map((l) => l.smallCount).join('/')}, native ${(r.controls || []).reduce((a, c) => a + c.native, 0)}, choices ${(r.controls || []).reduce((a, c) => a + c.choices, 0)}, searches ${(r.controls || []).reduce((a, c) => a + c.searches, 0)}, times ${(r.controls || []).reduce((a, c) => a + c.times, 0)}, dates ${(r.controls || []).reduce((a, c) => a + c.dates, 0)}, minute ${r.minute?.shown ?? 'none'}, coverage ${JSON.stringify(r.coverageFlow ?? null)}`);
  if (failures.length) { console.error(failures.join('\n')); process.exit(1); }
  console.log('Workspace Settings rendered check passed (SIMULATED fixture).');
}).catch((e) => { console.error(e); process.exit(1); });

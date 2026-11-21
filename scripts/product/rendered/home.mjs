#!/usr/bin/env node
// Actual HomeView, isolated sample data. No financial writes or rate changes.
import {spawn} from 'node:child_process';
import {existsSync,mkdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
import {freePort,openSteadyPage,settle} from '../check-design-rendered.mjs';
const root=fileURLToPath(new URL('../../..',import.meta.url));
const isPhone=width=>width<768;
const executablePath=process.env.DESIGN_BROWSER_EXE||process.env.REVIEW_BROWSER_EXE||[chromium.executablePath(),'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge','/usr/bin/chromium'].find(p=>p&&existsSync(p));
const assert=(ok,message)=>{if(!ok)throw new Error(message);};
async function start(){
 const port=await freePort(),origin=`http://127.0.0.1:${port}`;
 const child=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port',String(port),'--strictPort'],{cwd:root,stdio:'ignore'});
 try{const deadline=Date.now()+30000;while(Date.now()<deadline){assert(child.exitCode===null,'Vite exited');try{const r=await fetch(origin+'/design-standard-home-preview.html',{signal:AbortSignal.timeout(1000)});if(r.ok&&(await r.text()).includes('/src/dev/screens/home/preview.tsx'))return{child,origin};}catch{}await new Promise(r=>setTimeout(r,200));}throw new Error('Vite preview unavailable');}catch(e){child.kill('SIGTERM');throw e;}
}
async function checkBasics(page, label, width, expectedMain) {
  await settle(page, label);
  const mainCount = await page.locator('button[data-tone="main"]:visible').count();
  if (mainCount !== expectedMain) throw new Error(`${label}: one-main-button found ${mainCount}, expected ${expectedMain}`);
  const phone = isPhone(width);
  const controls = await page.locator('button, a[href], label.standard-file-input, input[type=range]').evaluateAll((elements) => elements.flatMap((element) => {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    if (style.display === 'none' || style.visibility === 'hidden' || rect.width === 0 || rect.height === 0) return [];
    if (element.closest('.design-legal__note')) return [];
    return [{ label: element.getAttribute('aria-label') || element.textContent?.trim().slice(0, 40) || element.tagName, width: rect.width, height: rect.height }];
  }));
  const small = controls.filter((c) => c.width < (phone ? 44 : 0) || c.height < (phone ? 44 : 40));
  if (small.length) throw new Error(`${label}: tap-size ${small.slice(0, 6).map((c) => `${c.label} ${Math.round(c.width)}x${Math.round(c.height)}`).join(', ')}`);
  const overflow = await page.evaluate(() => ({ page: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), viewport: window.innerWidth }));
  if (overflow.page > overflow.viewport) throw new Error(`${label}: no-sideways-scroll ${overflow.page} > ${overflow.viewport}`);
  const contrast = await page.evaluate(() => {
    const parse = (value) => {
      const n = value.match(/[\d.]+/g)?.map(Number) || [];
      return { r: n[0] || 0, g: n[1] || 0, b: n[2] || 0, a: n.length > 3 ? n[3] : 1 };
    };
    const over = (f, b) => ({ r: f.r * f.a + b.r * (1 - f.a), g: f.g * f.a + b.g * (1 - f.a), b: f.b * f.a + b.b * (1 - f.a), a: 1 });
    const lum = ({ r, g, b }) => {
      const c = (v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
      return 0.2126 * c(r) + 0.7152 * c(g) + 0.0722 * c(b);
    };
    const visible = (element) => {
      for (let e = element; e; e = e.parentElement) {
        const s = getComputedStyle(e);
        if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) return false;
      }
      return true;
    };
    const backgroundFor = (element) => {
      const layers = [];
      for (let e = element; e; e = e.parentElement) layers.push(parse(getComputedStyle(e).backgroundColor));
      let background = { r: 255, g: 255, b: 255, a: 1 };
      for (const layer of layers.reverse()) if (layer.a > 0) background = over(layer, background);
      return background;
    };
    const failures = [];
    let checked = 0;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.nodeValue?.trim();
      const element = node.parentElement;
      if (!text || !element || !visible(element) || element.closest('script, style, noscript')) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const rect = range.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const style = getComputedStyle(element);
      let opacity = 1;
      for (let e = element; e; e = e.parentElement) opacity *= Number(getComputedStyle(e).opacity);
      const background = backgroundFor(element);
      const fg = parse(style.color);
      fg.a *= opacity;
      const a = lum(over(fg, background));
      const b = lum(background);
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      const size = parseFloat(style.fontSize);
      const weight = Number(style.fontWeight) || 400;
      const required = size >= 24 || (size >= 18.66 && weight >= 700) ? 3 : 4.5;
      checked += 1;
      if (size < 13) failures.push({ text: text.slice(0, 40), size });
      if (ratio + 0.001 < required) failures.push({ text: text.slice(0, 40), ratio: ratio.toFixed(2), required });
    }
    return { checked, failures };
  });
  if (contrast.failures.length) throw new Error(`${label}: contrast or size ${JSON.stringify(contrast.failures.slice(0, 5))}`);
  const cut = await page.locator('.standard-button, .standard-status-chip, .legal-next__title, .legal-row-title, .standard-list-controls__view')
    .evaluateAll((elements) => elements.filter((element) => {
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && element.scrollWidth > element.clientWidth + 1;
    }).map((element) => element.textContent.trim().slice(0, 40)));
  if (cut.length) throw new Error(`${label}: cut-off text ${[...new Set(cut)].slice(0, 5).join(' | ')}`);
  if (await page.locator('select, input[type="date"], input[type="datetime-local"], input[type="time"]').count()) {
    throw new Error(`${label}: a browser dropdown or date box is on the screen`);
  }
  if (/[٠-٩۰-۹]/.test(await page.locator('body').textContent())) throw new Error(`${label}: Arabic-Indic digits on screen`);
  return `one-main-button (${expectedMain}), tap-size (${controls.length}), no-sideways-scroll (${overflow.page}/${overflow.viewport}), contrast (${contrast.checked})`;
}





async function run(page,origin,width,lang){
 const ar=lang==='ar',t=(en,arabic)=>ar?arabic:en,label=`home-${width}-${lang}`;
 const open=async(query='')=>{
  await page.setViewportSize({width,height:isPhone(width)?844:900});
  await page.goto(`${origin}/design-standard-home-preview.html?lang=${lang}&${query}`,{waitUntil:'networkidle'});await page.locator('.home-view').waitFor();await page.evaluate(()=>document.fonts.ready);
 };
 const group=name=>page.locator(`[data-home-list=${name}]`);
 const row=(name,id)=>group(name).locator(`[data-standard-row="${id}"]`);
 const current=()=>page.getByText('PRIVATE-A hot 01',{exact:true});
 const refresh=()=>page.getByRole('button',{name:t('Refresh','تحديث'),exact:true});
 const ready=async()=>{await current().waitFor();await page.getByText('PRIVATE-A project 01',{exact:true}).waitFor();};
 const expand=async(name,needle)=>{
  const panel=group(name);let count=0;
  while(!await panel.getByText(needle,{exact:true}).isVisible()&&count++<6){const more=panel.getByRole('button',{name:t('Show more','عرض المزيد'),exact:true});if(await more.count())await more.click({timeout:2000}).catch(async error=>{if(!await panel.getByText(needle,{exact:true}).isVisible())throw error;});else await panel.locator('.standard-data-list__sentinel').scrollIntoViewIfNeeded();await settle(page,label);}
  await panel.getByText(needle,{exact:true}).waitFor();
 };
 const destination=async(name,id,expected)=>{
  const target=row(name,id).locator('a,button').first();await target.scrollIntoViewIfNeeded();await target.click();
  await page.locator(`[data-home-destination="${expected}"]`).waitFor();await page.getByRole('button',{name:t('Back','رجوع'),exact:true}).click();await ready();
  await target.waitFor();await page.waitForFunction(({group,id})=>{const root=document.querySelector(`[data-home-list="${group}"] [data-standard-row="${id}"]`);return root?.contains(document.activeElement);},{group:name,id},{timeout:3000});
 };
 await open();await ready();assert(await page.locator('h1').count()===1,label+': one title');
 console.log('ok HOME-DESIGN-1 '+label+': '+await checkBasics(page,label,width,1));
 const date=await page.locator('.standard-page-top__subtitle').innerText();assert(!/[٠-٩۰-۹]/.test(date),label+': Arabic digits/date');
 for(const name of ['overdue','waiting','missed_calls','no_task']){
  await page.locator(`[data-home-attention=${name}]`).click();
  assert(new URL(page.url()).searchParams.get('home_attention')===name,label+': attention view not kept in URL');
  await expand('attention',`PRIVATE-A ${name} 62`);
  assert(await group('attention').locator('[data-standard-row]').count()===62,label+': incomplete returned attention rows');
  if(name==='overdue'){assert((await group('attention').innerText()).includes('86'),label+': original server count omitted');await destination('attention','task-61-61','/model/followups/task-61');}
  else if(name==='waiting')await destination('attention','client-61-61','/model/clients/client-61');
 }
 for(const [name,needle,id,path] of [['hot','PRIVATE-A hot 62','client-61-61','/model/clients/client-61'],['visits','PRIVATE-A visit 62','visit-61','/model/appointments/visit-61'],['projects','PRIVATE-A project 62','project-61','/model/all_projects/project-61']]){
  await expand(name,needle);await destination(name,id,path);
 }
 await expand('team',t('Unassigned','غير مسندة'));
 assert(await group('team').locator('[data-standard-row]').count()===62,label+': team truncated');
 const first=row('team','person-0');for(const number of ['46','6','84','14','9','12'])assert((await first.innerText()).includes(number),label+': phone team fact '+number+' omitted');
 const project=row('projects','project-0');for(const number of ['426','12','8','0','17'])assert((await project.innerText()).includes(number),label+': phone project fact '+number+' omitted');
 await page.getByRole('radio',{name:t('Last 7 days','آخر 7 أيام'),exact:true}).click();await page.locator('[data-home-metric=new_clients] strong').getByText('106',{exact:true}).waitFor();
 assert(new URL(page.url()).searchParams.get('home_range')==='week',label+': period not kept');
 assert((await page.locator('[data-home-metric=new_clients]').innerText()).includes('+783%'),label+': original change metric altered');
 await page.reload({waitUntil:'networkidle'});await ready();await page.locator('[data-home-metric=new_clients] strong').getByText('106',{exact:true}).waitFor();
 assert(await page.locator('[data-home-attention=no_task]').getAttribute('aria-expanded')==='true',label+': F5 lost view');
 await checkBasics(page,label+' expanded phone facts',width,1);
 // Explicit current read failure, successful retry and permission loss retire private report data.
 await page.evaluate(()=>window.homeFail(true));await refresh().click();await page.getByRole('alert').waitFor();assert(await current().isVisible(),label+': network error destroyed current-context facts');
 await page.evaluate(()=>window.homeFail(false));await page.getByRole('button',{name:t('Try again','إعادة المحاولة'),exact:true}).click();await page.getByRole('alert').waitFor({state:'hidden'});
 await page.evaluate(()=>window.homeDeny(true));await refresh().click();await page.locator('.standard-state--no-access').waitFor();assert(await page.getByText(/PRIVATE-A/).count()===0,label+': denied report remained visible');
 await checkBasics(page,label+' denied',width,1);
 await open('state=failed');await page.getByRole('alert').waitFor();assert(await page.getByText(/PRIVATE-A/).count()===0,label+': failed initial load fabricated report');
 await page.evaluate(()=>window.homeFail(false));await page.getByRole('button',{name:t('Try again','إعادة المحاولة'),exact:true}).click();await ready();
 await open('state=empty');await page.getByText(t('None right now.','لا أحد الآن.'),{exact:true}).waitFor();assert(await page.getByText(/PRIVATE-/).count()===0,label+': empty dataset');await checkBasics(page,label+' empty',width,1);
 await open('state=loading');await page.locator('.standard-loading').first().waitFor();assert(await page.getByText(/PRIVATE-/).count()===0,label+': loading showed sample stale data');await page.evaluate(()=>window.homeRelease());await ready();
 await open('bare=1');await ready();assert(await page.locator('h1').count()===0,label+': nested slot repeated h1');await checkBasics(page,label+' actual bare slot',width,0);
 console.log('ok HOME-FEEDS-1 '+label+': all returned62 rows, exact read counts/metrics/facts, original destinations, Back/F5, loading/empty/failure/denial and bare slot');
 // Hold an old actor's pure read while changing auth, including A -> B -> A before React can paint B.
 await open();await ready();await page.evaluate(()=>{window.homeHoldNext();});await refresh().click();
 await page.evaluate(()=>window.homeSetActor('B'));await page.getByText('PRIVATE-B hot 01',{exact:true}).waitFor();assert(await page.getByText(/PRIVATE-A/).count()===0,label+': old actor data after B');
 await page.evaluate(()=>window.homeRelease());await settle(page,label+' stale old response');assert(await page.getByText(/PRIVATE-A/).count()===0,label+': held A overwrote B');
 await page.evaluate(()=>window.homeSetActor('A'));await ready();
 await page.evaluate(()=>{window.homeHoldNext();});await refresh().click();const before=await page.evaluate(()=>window.homeCalls.length);
 await page.evaluate(()=>{window.homeSetActor('B');window.homeSetActor('A');});await page.waitForFunction(n=>window.homeCalls.length>n,before);await ready();
 await page.evaluate(()=>window.homeRelease());assert(await page.getByText(/PRIVATE-B/).count()===0,label+': A-B-A stale response');
 // Late period answers cannot undo a newer view.
 await page.evaluate(()=>window.homeHoldNext());await page.getByRole('radio',{name:t('Last 7 days','آخر 7 أيام'),exact:true}).click();
 await page.getByRole('radio',{name:t('Today','اليوم'),exact:true}).click();await page.locator('[data-home-metric=new_clients] strong').getByText('9',{exact:true}).waitFor();
 await page.evaluate(()=>window.homeRelease());await settle(page,label+' late week');assert(await page.locator('[data-home-metric=new_clients] strong').innerText()==='9',label+': stale week replaced current today');
 assert(await page.evaluate(()=>Object.keys(localStorage).filter(key=>/home.*(report|client|person)|report.*home/i.test(key)).length)===0,label+': private report saved to device');
 console.log('ok HOME-READ-LIFETIME-1 '+label+': actor/late response/A-B-A and out-of-order period cannot restore stale private data');
 if(process.env.DESIGN_GALLERY_DIR){mkdirSync(process.env.DESIGN_GALLERY_DIR,{recursive:true});await page.screenshot({path:process.env.DESIGN_GALLERY_DIR+`/home-${width}-${lang}.png`});await group('team').screenshot({path:process.env.DESIGN_GALLERY_DIR+`/home-team-${width}-${lang}.png`});}
}
let child,browser;
try{
 assert(executablePath,'Browser required for Home rendered checks');const server=await start();child=server.child;browser=await chromium.launch({executablePath,headless:true});
 const {page}=await openSteadyPage(browser),outside=[],errors=[];page.on('pageerror',error=>errors.push(error.message));
 await page.route('**/*',route=>{const u=route.request().url();if(!u.startsWith(server.origin+'/')&&!u.startsWith('data:')||new URL(u).pathname.match(/^\/(api|rest)\//)){outside.push(u);return route.abort();}return route.continue();});
 for(const width of [390,1366])for(const lang of ['ar','en'])await run(page,server.origin,width,lang);
 assert(!outside.length,'External requests: '+outside.join(', '));assert(!errors.length,'Page errors: '+errors.join(', '));console.log('Home rendered checks passed: four layouts, original pure feeds, navigation, states and read lifetimes; no external requests.');
}finally{if(browser)await browser.close();if(child)child.kill('SIGTERM');}

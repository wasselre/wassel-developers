#!/usr/bin/env node
// Actual Home dashboard cards, isolated sample data. No financial writes or rate changes.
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
 try{const deadline=Date.now()+30000;while(Date.now()<deadline){assert(child.exitCode===null,'Vite exited');try{const r=await fetch(origin+'/design-standard-dashboards-preview.html',{signal:AbortSignal.timeout(1000)});if(r.ok&&(await r.text()).includes('/src/dev/screens/dashboards/preview.tsx'))return{child,origin};}catch{}await new Promise(r=>setTimeout(r,200));}throw new Error('Vite preview unavailable');}catch(e){child.kill('SIGTERM');throw e;}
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
  if (overflow.page > overflow.viewport) { const offenders = await page.locator('body *').evaluateAll(es=>es.filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&(r.right>innerWidth+1||r.left < -1);}).map(e=>({tag:e.tagName,cls:e.className,text:e.textContent.trim().slice(0,50),width:e.getBoundingClientRect().width})).slice(0,18)); throw new Error(`${label}: no-sideways-scroll ${overflow.page} > ${overflow.viewport} ${JSON.stringify(offenders)}`); }
  const contrast = await page.evaluate(() => {
    const colorCanvas = document.createElement('canvas'); colorCanvas.width = 1; colorCanvas.height = 1;
    const colorContext = colorCanvas.getContext('2d', { willReadFrequently: true });
    const parse = (value) => {
      // Chromium may serialize Tailwind alpha backgrounds in OKLab. Let the browser convert them to sRGB.
      colorContext.clearRect(0, 0, 1, 1); colorContext.fillStyle = value; colorContext.fillRect(0, 0, 1, 1);
      const [r, g, b, alpha] = colorContext.getImageData(0, 0, 1, 1).data;
      return { r, g, b, a: alpha / 255 };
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
      if (ratio + 0.001 < required) failures.push({ text: text.slice(0, 40), ratio: ratio.toFixed(2), required, color: style.color, background, opacity, cls: element.className });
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






const variants = (process.argv.includes('--smoke') || process.argv.includes('--one')) ? [{lang:'en',width:390}] : ['ar','en'].flatMap(lang=>[390,1366].map(width=>({lang,width})));
async function readyReports(page) {
 await page.waitForFunction(()=>window.dashboardControl.pendingReads===0&&!Array.from(document.querySelectorAll('p')).some(element=>element.getBoundingClientRect().height>0&&/^(Counting…|Loading…|جارٍ الحساب…|جارٍ التحميل…)$/.test(element.textContent.trim())));
 await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
}
async function selectDashboardGroup(page, name) {
 const tabs = page.locator('.dashboard-standard > .standard-tabs');
 const choice = {name, ...(typeof name === 'string' ? {exact:true} : {})};
 const visible = tabs.getByRole('tab',choice);
 if (!await visible.count()) {
  await tabs.getByRole('button',{name:/^(More:|المزيد:)/}).click();
  const sheet = page.getByRole('dialog');await sheet.waitFor();
  await sheet.getByRole('tab',choice).click();await sheet.waitFor({state:'hidden'});
 } else await visible.click();
 await visible.waitFor();assert(await visible.getAttribute('aria-selected')==='true','The requested dashboard group must be visibly selected after normal navigation');
}

async function checkGroups(page, lang, width, label) {
 const groups = lang === 'ar' ? ['الأهم', 'لوحاتي', 'المبيعات', 'التسويق', 'خدمة العملاء'] : ['Key numbers', 'My dashboards', 'Sales', 'Marketing', 'Customer service'];
 const writesBefore = await page.evaluate(() => window.dashboardCalls.filter(call => call.name.startsWith('attempt.')).length);
 const bounds = async () => {
  const control = page.locator('.dashboard-standard > .standard-tabs > .standard-tabs__control');
  const fit = await control.evaluate(element => {
   const list=element.querySelector('[role=tablist]'), listBox=list.getBoundingClientRect(), more=element.querySelector('.standard-tabs__more'), moreBox=more?.getBoundingClientRect();
   const overlaps = [...list.querySelectorAll('[role=tab]')].flatMap(tab => {
    const box=tab.getBoundingClientRect(), range=document.createRange();range.selectNodeContents(tab);const text=range.getBoundingClientRect();
    return box.left<listBox.left-1||box.right>listBox.right+1||text.left<listBox.left-1||text.right>listBox.right+1||moreBox&&box.left<moreBox.right-1&&box.right>moreBox.left+1 ? [tab.textContent.trim()] : [];
   });
   return {width:list.clientWidth,scroll:list.scrollWidth,overlaps};
  });
  assert(fit.scroll<=fit.width+1&&!fit.overlaps.length,label+' group labels remain inside their own track and clear of More: '+JSON.stringify(fit));
  const geometry = await control.locator('button:visible').evaluateAll(elements => elements.map(e => {
   const r=e.getBoundingClientRect(); return {label:e.textContent.trim(), left:r.left, right:r.right, width:r.width, height:r.height, cut:e.scrollWidth>e.clientWidth+1};
  }));
  assert(geometry.every(e => e.left>=-1 && e.right<=width+1 && !e.cut && e.height>=(width<768?44:40)), label+' fully visible group controls: '+JSON.stringify(geometry));
  const tabs = control.getByRole('tab');
  assert(await tabs.count() <= (width<768?3:5), label+' phone has at most three segments');
  if(width<768) assert(await control.getByRole('button',{name:/^(More:|المزيد:)/}).count()===1, label+' remaining groups have More');
  else assert(await tabs.count()===5, label+' desktop exposes all five groups');
 };
 for(const name of [...groups,groups[1]]) {
  let tab=page.getByRole('tab',{name:new RegExp('^'+name+'(?:\\s|$)')});
  if(!await tab.isVisible()) {
   await page.getByRole('button',{name:/^(More:|المزيد:)/}).click();
   const sheet=page.getByRole('dialog');await sheet.waitFor();
   tab=sheet.getByRole('tab',{name:new RegExp('^'+name+'(?:\\s|$)')});
  }
  await tab.click();await readyReports(page);
  assert(!await page.getByRole('dialog').count(),label+' selecting a group closes More');
  assert(await page.getByRole('tab',{name:new RegExp('^'+name+'(?:\\s|$)')}).getAttribute('aria-selected')==='true',label+' selected group remains visible');
  await bounds();
 }
 assert(await page.evaluate(() => window.dashboardCalls.filter(call => call.name.startsWith('attempt.')).length)===writesBefore,label+' group navigation performs no command');
 console.log('ok '+label+' all five groups reachable without clipping, shared phone More, desktop tabs and no write');
}

async function checkStates(page, origin, lang, width, label) {
 const t=(en,ar)=>lang==='ar'?ar:en, button=(en,ar)=>page.getByRole('button',{name:t(en,ar),exact:true});
 const attemptCount=()=>page.evaluate(()=>window.dashboardCalls.filter(call=>call.name.startsWith('attempt.')).length);
   for(const status of ['failed','empty','loading','denied']){
    await page.goto(origin+`/design-standard-dashboards-preview.html?lang=${lang}&status=${status}`,{waitUntil:'networkidle'});
    if(status==='failed'){
      await button('Try again','إعادة المحاولة').waitFor();const before=await attemptCount();await page.evaluate(()=>window.dashboardControl.failReads=false);await button('Try again','إعادة المحاولة').click();
      await page.waitForFunction(()=>!document.querySelector('.standard-failure-banner'));await readyReports(page);assert(!await button('New dashboard','لوحة جديدة').isDisabled(),'Retry must finish its actual read');assert(await attemptCount()===before,'Failed-state retry is read-only');
    }else if(status==='denied')await page.getByText(t('You do not have access here','لا تملك صلاحية هنا'),{exact:true}).waitFor();
    else if(status==='empty'){
      await selectDashboardGroup(page,new RegExp(t('My dashboards','لوحاتي')));await page.getByText(t('Your dashboards are empty','لوحاتك فارغة'),{exact:true}).waitFor();
    }else assert(await button('New dashboard','لوحة جديدة').isDisabled(),'Creation disabled until initial reads finish');
    console.log('ok '+label+' '+status+': '+await checkBasics(page,label+' '+status,width,1));
   }

}
async function checkRoutedReturn(page, origin, lang, width) {
 const t=(en,ar)=>lang==='ar'?ar:en, label=`dashboards ${lang}/${width} routed return`;
 const button=(en,ar)=>page.getByRole('button',{name:t(en,ar),exact:true});
 await selectDashboardGroup(page,new RegExp('^'+t('My dashboards','لوحاتي')));await readyReports(page);
 const dashboard=page.getByRole('region',{name:'لوحتي',exact:true}),card=dashboard.locator('.dashboard-card-grid > [data-standard-row]').first();
 await card.locator('button.dashboard-trend-button').first().click();await card.getByText('عميل 1',{exact:true}).waitFor();
 await card.getByRole('button',{name:t('Next','التالي'),exact:true}).click();await card.getByText('عميل 11',{exact:true}).waitFor();
 await card.getByText('عميل 11',{exact:true}).click();await page.waitForFunction(()=>document.querySelectorAll('[data-task-page] [data-standard-row]').length===8);
 const before=await page.evaluate(()=>({writes:window.dashboardCalls.filter(call=>call.name.startsWith('attempt.')).length,drills:window.dashboardCalls.filter(call=>call.name==='dashboards.drill').length,timelines:window.dashboardCalls.filter(call=>call.name==='dashboards.timeline').length}));
 await button('Open client','فتح العميل').evaluate(el=>el.addEventListener('click',()=>window.savedTimelineScroll=window.scrollY,{capture:true,once:true}));
 await button('Open client','فتح العميل').click();await page.locator('[data-dashboard-record]').waitFor();
 const savedScroll=await page.evaluate(()=>{window.dashboardControl.freshNames=true;window.dashboardControl.cardGate=new Promise(resolve=>window.releaseCardRead=resolve);return window.savedTimelineScroll;});
 await page.getByRole('button',{name:'Back to dashboards',exact:true}).click();await button('New dashboard','لوحة جديدة').waitFor();
 await page.getByText(t('Counting…','جارٍ الحساب…'),{exact:true}).first().waitFor();
 assert(!await page.locator('[data-task-page]').count(),'A remembered client must wait for the fresh authorized card/drill');
 await page.evaluate(()=>{window.dashboardControl.cardGate=null;window.releaseCardRead();});
 await page.getByRole('heading',{level:1}).filter({hasText:'Fresh عميل 11'}).waitFor();
 await page.waitForFunction(()=>document.querySelectorAll('[data-task-page] [data-standard-row]').length===8);
 await page.waitForFunction(({name,top})=>document.activeElement?.textContent===name&&Math.abs(window.scrollY-top)<=2,{name:t('Open client','فتح العميل'),top:savedScroll});
 const after=await page.evaluate(()=>({writes:window.dashboardCalls.filter(call=>call.name.startsWith('attempt.')).length,drills:window.dashboardCalls.filter(call=>call.name==='dashboards.drill').length,timelines:window.dashboardCalls.filter(call=>call.name==='dashboards.timeline').length}));
 assert(after.writes===before.writes&&after.drills>before.drills&&after.timelines>before.timelines,'Returning uses fresh pure drill/timeline reads, never writes or old DTOs');
 await page.locator('[data-task-back]').click();await page.locator('[data-task-page]').waitFor({state:'detached'});
 await card.getByText('Fresh عميل 11',{exact:true}).waitFor();assert(!await card.getByText('Fresh عميل 1',{exact:true}).count(),'Drill page2 retained');
 await page.waitForFunction(()=>document.activeElement?.closest('[data-standard-row]')?.getAttribute('data-standard-row')==='c10');
 console.log('ok '+label+' fresh card/drill/timeline, page2, exact opener/scroll, no write');
 await card.getByText('Fresh عميل 11',{exact:true}).click();await button('Open client','فتح العميل').click();await page.locator('[data-dashboard-record]').waitFor();
 await page.evaluate(()=>{window.dashboardActor('synthetic-other-actor');window.dashboardActor(window.dashboardInitialActor);});
 await page.getByRole('button',{name:'Back to dashboards',exact:true}).click();await button('New dashboard','لوحة جديدة').waitFor();await readyReports(page);
 assert(!await page.locator('[data-task-page]').count(),'A/B/A while away must retire remembered timeline');
 assert(!await card.getByText('Fresh عميل 11',{exact:true}).count(),'A/B/A must retire remembered drill selection');
 console.log('ok '+label+' away-route A/B/A retires private return state');
 await card.locator('button.dashboard-trend-button').first().click();await card.getByText('Fresh عميل 1',{exact:true}).waitFor();
 await card.getByRole('button',{name:t('Next','التالي'),exact:true}).click();await card.getByText('Fresh عميل 11',{exact:true}).click();await button('Open client','فتح العميل').click();await page.locator('[data-dashboard-record]').waitFor();
 await page.evaluate(()=>window.dashboardControl.omitClient='c10');
 await page.getByRole('button',{name:'Back to dashboards',exact:true}).click();await button('New dashboard','لوحة جديدة').waitFor();await readyReports(page);
 assert(!await page.locator('[data-task-page]').count(),'A client absent from the current authorized drill cannot reopen its old timeline');
 await card.getByText('Fresh عميل 12',{exact:true}).waitFor();assert(!await card.getByText('Fresh عميل 11',{exact:true}).count(),'Fresh drill removal wins over remembered id');
 console.log('ok '+label+' missing-current-client retires old timeline without a write');
 await card.getByText('Fresh عميل 12',{exact:true}).click();await button('Open client','فتح العميل').click();await page.locator('[data-dashboard-record]').waitFor();
 await page.evaluate(()=>window.dashboardControl.nextRead='denied');
 await page.getByRole('button',{name:'Back to dashboards',exact:true}).click();await page.getByText(t('You do not have access here','لا تملك صلاحية هنا'),{exact:true}).waitFor();
 assert(!await page.locator('[data-task-page]').count(),'A confirmed refusal never restores private timeline');
 console.log('ok '+label+' confirmed read refusal retires private return state');
 await page.goto(origin+`/design-standard-dashboards-preview.html?lang=${lang}`,{waitUntil:'networkidle'});await readyReports(page);
 await selectDashboardGroup(page,t('Key numbers','الأهم'));await readyReports(page);
 const sales=page.getByRole('region',{name:t('Sales key numbers','أهم أرقام المبيعات'),exact:true});
 const interested=sales.locator('b').filter({hasText:new RegExp('^'+t('Interested clients','العملاء المهتمون'))}).locator('..');
 await interested.getByRole('radio',{name:/مشروع تجريبي الأول/}).click();await readyReports(page);
 await interested.getByRole('radio',{name:t('Last 7 days','آخر 7 أيام'),exact:true}).click();await readyReports(page);
 await interested.getByRole('button',{name:t('Next','التالي'),exact:true}).click();await interested.locator('[data-row-key="i10"]').waitFor();
 const interestBefore=await page.evaluate(()=>window.dashboardCalls.filter(call=>call.name==='dashboards.interested').length);
 await interested.locator('[data-row-key="i10"]').click();await page.locator('[data-dashboard-record]').waitFor();
 await page.getByRole('button',{name:'Back to dashboards',exact:true}).click();await interested.locator('[data-row-key="i10"]').waitFor();await readyReports(page);
 assert(await interested.getByRole('radio',{name:/مشروع تجريبي الأول/}).getAttribute('aria-checked')==='true','Selected project retained');
 assert(await interested.getByRole('radio',{name:t('Last 7 days','آخر 7 أيام'),exact:true}).getAttribute('aria-checked')==='true','Activity filter retained');
 await page.waitForFunction(()=>document.activeElement?.getAttribute('data-row-key')==='i10');
 assert(await page.evaluate(()=>window.dashboardCalls.filter(call=>call.name==='dashboards.interested').length)>interestBefore,'Interested return reads current original page/filter payload');
 console.log('ok '+label+' interested project/activity/page2 and exact row opener retained through actual route');
 await page.goto(origin+`/design-standard-dashboards-preview.html?lang=${lang}`,{waitUntil:'networkidle'});await readyReports(page);
}
let child,browser;
try {
 assert(executablePath,'Browser required');const server=await start();child=server.child;browser=await chromium.launch({executablePath,headless:true});
 for(const {lang,width} of variants){
  const {page}=await openSteadyPage(browser);page.setDefaultTimeout(15000);await page.setViewportSize({width,height:width<768?844:900});
  const runtimeErrors=[];page.on('pageerror',error=>runtimeErrors.push(error.message));
  const outside=[];await page.route('**/*',route=>{const u=new URL(route.request().url());if(u.origin!==server.origin&&!['data:','blob:'].includes(u.protocol)||/^\/(api|rest)\//.test(u.pathname)){outside.push(u.origin+u.pathname);return route.abort();}return route.continue();});
  await page.goto(server.origin+`/design-standard-dashboards-preview.html?lang=${lang}`,{waitUntil:'networkidle'});await page.evaluate(()=>document.fonts.ready);
  const t=(en,ar)=>lang==='ar'?ar:en, label=`dashboards ${lang}/${width}`;
  const shot=async name=>{if(process.env.DESIGN_GALLERY_DIR){mkdirSync(process.env.DESIGN_GALLERY_DIR,{recursive:true});await page.screenshot({path:`${process.env.DESIGN_GALLERY_DIR}/dashboards-${lang}-${width}-${name}.png`,fullPage:true});}};
  const button=(en,ar)=>page.getByRole('button',{name:t(en,ar),exact:true});
  if(process.argv.includes('--states-only')) { await checkStates(page,server.origin,lang,width,label);assert(!outside.length,'Unexpected network');assert(!runtimeErrors.length,'Unhandled runtime errors: '+runtimeErrors.join(' | '));await page.close();continue;}
  const create=button('New dashboard','لوحة جديدة');await create.waitFor();await page.waitForFunction(()=>!document.querySelector('button[aria-expanded="false"]:disabled')||window.dashboardCalls.some(call=>call.name==='dashboards.options'));

  await checkGroups(page,lang,width,label);
  if(process.argv.includes('--groups-only')){await shot('groups');assert(!outside.length,'Unexpected network');assert(!runtimeErrors.length,'Unhandled runtime errors: '+runtimeErrors.join(' | '));await page.close();continue;}
  await checkRoutedReturn(page,server.origin,lang,width);
  if(process.argv.includes('--navigation-only')){assert(!outside.length,'Unexpected network');assert(!runtimeErrors.length,'Unhandled runtime errors: '+runtimeErrors.join(' | '));await page.close();continue;}
  await readyReports(page);console.log('ok '+label+' root: '+await checkBasics(page,label+' root',width,1));
  await create.click();await page.getByRole('radiogroup').waitFor();console.log('ok '+label+' choose type: '+await checkBasics(page,label+' type',width,0));
  await page.getByRole('radio').first().click();const task=page.locator('[data-task-page]');await task.getByRole('textbox',{name:t('Name','الاسم'),exact:true}).fill('Synthetic saved dashboard');
  console.log('ok '+label+' settings: '+await checkBasics(page,label+' settings',width,1));
  await button('Next: choose blocks','التالي: اختيار البطاقات').click();await page.getByRole('checkbox').first().waitFor();console.log('ok '+label+' blocks: '+await checkBasics(page,label+' blocks',width,1));
  await button('Next: review and edit the cards','التالي: مراجعة البطاقات وتعديلها').click();await page.waitForFunction(()=>document.querySelectorAll('[data-standard-row]').length>0);
  await readyReports(page);console.log('ok '+label+' review: '+await checkBasics(page,label+' review',width,1));await shot('review');
  const title=await task.getByRole('heading',{level:1}).textContent();assert(title.includes(t('New dashboard','لوحة جديدة')),'Creation heading');
  const edits=button('Edit','تعديل');await edits.first().click();await page.getByRole('heading',{name:t('Edit card','تعديل البطاقة'),exact:true}).waitFor();
  await page.getByRole('textbox',{name:t('Name','الاسم'),exact:true}).fill('Synthetic edited block');
  console.log('ok '+label+' block editor: '+await checkBasics(page,label+' block editor',width,1));
  await button('Apply','تطبيق').click();await page.getByRole('heading',{name:t('New dashboard','لوحة جديدة'),exact:true}).waitFor();assert(!await page.getByText(t('Saved','تم الحفظ'),{exact:true}).count(),'Local edit must not claim Saved');
  const before=await page.evaluate(()=>window.dashboardCalls.filter(call=>call.name==='attempt.save').length);
  const save=page.getByRole('button',{name:/^(Create \(|إنشاء اللوحة \()/});await save.click();await page.getByRole('button',{name:t('Saved','تم الحفظ'),exact:true}).waitFor();
  assert(await page.evaluate(()=>window.dashboardCalls.filter(call=>call.name==='attempt.save').length)===before+1,'One creation write');
  await page.locator('[data-task-page]').waitFor({state:'detached'});await page.getByRole('textbox',{name:t('Dashboard name','اسم اللوحة'),exact:true}).first().waitFor();
  await readyReports(page);console.log('ok '+label+' created: '+await checkBasics(page,label+' created',width,1));await shot('created');


  if(width===1366){
   await page.evaluate(()=>document.querySelector('main').style.width='640px');await readyReports(page);
   console.log('ok '+label+' narrow embedded reports: '+await checkBasics(page,label+' reference 640',width,1));
   const escaped=await page.locator('main .dashboard-metric-grid .standard-button').evaluateAll(elements=>elements.filter(element=>{const box=element.getBoundingClientRect(),outer=document.querySelector('main').getBoundingClientRect();return box.width>0&&(box.left<outer.left-1||box.right>outer.right+1);}).map(element=>element.textContent.trim().slice(0,60)));
   assert(!escaped.length,'Embedded report tiles escaped their actual640px surface: '+escaped.join(' | '));await shot('reference-640');
   await page.evaluate(()=>document.querySelector('main').style.width='');
  }

  if(!process.argv.includes('--smoke')){
   const attemptCount=()=>page.evaluate(()=>window.dashboardCalls.filter(call=>call.name.startsWith('attempt.')).length);
   const saveCount=()=>page.evaluate(()=>window.dashboardCalls.filter(call=>call.name==='attempt.save').length);
   const own=()=>page.getByRole('region',{name:'Synthetic saved dashboard',exact:true});

   const funnelId=await page.evaluate(()=>window.dashboardCalls.filter(call=>call.name==='attempt.save')[0].args[0].cards.find(card=>card.block==='sales_funnel').id);
   const funnel=()=>own().locator(`[data-standard-row="${funnelId}"]`);
   await funnel().locator('button.dashboard-bar-button').first().click();await funnel().getByText('عميل 1',{exact:true}).waitFor();
   await funnel().getByText('عميل 1',{exact:true}).click();await page.getByRole('heading',{level:1}).filter({hasText:t('Timeline','السجل')}).waitFor();
   await page.waitForFunction(()=>document.querySelectorAll('[data-task-page] [data-standard-row]').length===8);console.log('ok '+label+' timeline: '+await checkBasics(page,label+' timeline',width,0));await shot('timeline');
   assert(await page.locator('[data-task-page] [data-standard-row]').count()===8,'All original timeline replies remain visible');
   await page.locator('[data-task-back]').click();await page.locator('[data-task-page]').waitFor({state:'detached'});
   for(let pageIndex=1;pageIndex<=4;pageIndex++){
    const first=(pageIndex-1)*10+1,last=Math.min(pageIndex*10,37);
    for(let index=first;index<=last;index++)await funnel().getByText(`عميل ${index}`,{exact:true}).waitFor();
    console.log('ok '+label+' drill page '+pageIndex+': '+await checkBasics(page,label+' drill '+pageIndex,width,1));
    if(pageIndex<4)await funnel().getByRole('button',{name:t('Next','التالي'),exact:true}).click();
   }
   assert(await funnel().getByText('عميل 1',{exact:true}).count()===0,'Prior page rows retire before the last page');
   const sharedId='00000000-0000-4000-8000-0000000000d2', shared=()=>page.getByRole('region',{name:'متابعة أحمد',exact:true});
   await page.locator(`[data-dashboard-choice="${sharedId}"]`).getByRole('button',{name:t('Add to my dashboards','أضف إلى لوحاتي'),exact:true}).click();await shared().waitFor();
   const sharedBefore=await attemptCount();await shared().getByRole('radio',{name:t('7 days','7 أيام'),exact:true}).click();
   assert(await attemptCount()===sharedBefore,'Shared filter change is local and never saves another person’s dashboard');
   await shared().getByRole('button',{name:t('Make my own copy','انسخها لأعدّلها'),exact:true}).click();
   await page.getByRole('region',{name:`متابعة أحمد (${t('copy','نسخة')})`,exact:true}).waitFor();
   const copied=await page.evaluate(()=>window.dashboardCalls.filter(call=>call.name==='attempt.save').slice(-1)[0].args[0]);
   assert(copied.id!==sharedId&&copied.shared===false&&copied.settings.period==='7d'&&copied.cards.every(card=>card.kind==='block'),'Original copy route creates a distinct private dashboard with local filters');
   console.log('ok '+label+' shared local filters/no write and original own-copy payload');

   await own().getByRole('button',{name:t('Custom card','بطاقة مخصصة'),exact:true}).evaluate(el=>window.dashboardOpener=el);
   await own().getByRole('button',{name:t('Custom card','بطاقة مخصصة'),exact:true}).click();
   await page.getByRole('textbox',{name:t('Card title','عنوان البطاقة'),exact:true}).fill('Synthetic custom card');
   await page.getByRole('radio',{name:t('New arrivals','العملاء الجدد'),exact:true}).click();
   await page.getByRole('radio',{name:t('First call','أول اتصال'),exact:true}).click();
   await page.getByRole('radio',{name:t('Ads','الإعلانات'),exact:true}).click();
   await page.getByText('Synthetic campaign 1',{exact:true}).waitFor();
   await page.getByRole('button',{name:'Synthetic campaign 1',exact:true}).click();
   const adsPicker=page.locator('.standard-search-picker').filter({hasText:t('Ads','الإعلانات')});
   await adsPicker.locator('button').first().click();await page.getByRole('combobox').fill('12');
   await page.getByRole('option',{name:'Synthetic linked ad 12 (12)',exact:true}).click();
   await page.getByRole('radio',{name:t('Clients','العملاء'),exact:true}).click();
   console.log('ok '+label+' custom ad card editor: '+await checkBasics(page,label+' custom card',width,1));await shot('custom-card');
   const customBefore=await saveCount();await button('Save card','حفظ البطاقة').click();await page.getByRole('button',{name:t('Saved','تم الحفظ'),exact:true}).waitFor();
   await page.locator('[data-task-page]').waitFor({state:'detached'});await page.waitForFunction(()=>document.activeElement===window.dashboardOpener);
   assert(await saveCount()===customBefore+1,'Custom card is saved once');
   const custom=await page.evaluate(()=>window.dashboardCalls.filter(call=>call.name==='attempt.save').slice(-1)[0].args[0].cards.find(card=>card.title==='Synthetic custom card'));
   assert(custom.group.kind==='ads'&&custom.group.channel==='call'&&custom.group.campaign_ids[0]==='c1'&&custom.group.ad_tag_ids[0]==='synthetic-ad-11','Original card group fields preserved');
   assert(custom.period.preset==='7d'&&custom.measure==='clients'&&custom.breakdown==='none'&&custom.view==='number','Original measure defaults preserved');
   console.log('ok '+label+' custom card payload, one ACK and exact focus return');
   // Sharing and permanent deletion both require a specific consequence review. Cancel never writes.
   const beforeRisk=await attemptCount();await own().getByRole('button',{name:t('Share with the team','مشاركة مع الفريق'),exact:true}).click();
   await page.getByRole('dialog').waitFor();console.log('ok '+label+' share review: '+await checkBasics(page,label+' share',width,1));
   await page.getByRole('dialog').getByRole('button',{name:t('Cancel','إلغاء'),exact:true}).click();assert(await attemptCount()===beforeRisk,'Share Cancel does not write');
   await own().getByRole('button',{name:t('Delete dashboard','حذف اللوحة'),exact:true}).click();await page.getByRole('dialog').waitFor();
   await page.getByRole('dialog').getByRole('button',{name:t('Cancel','إلغاء'),exact:true}).click();assert(await attemptCount()===beforeRisk,'Delete Cancel does not write');
   // A missing reply after the SDK changed data is never shown as Saved and never replayed.
   const block=await page.evaluate(()=>window.dashboardCalls.filter(call=>call.name==='attempt.save').slice(-1)[0].args[0].cards.find(card=>card.title==='Synthetic edited block').id);
   await own().locator(`[data-standard-row="${block}"]`).getByRole('button',{name:t('Edit','تعديل'),exact:true}).click();
   await page.getByRole('textbox',{name:t('Name','الاسم'),exact:true}).fill('Synthetic unconfirmed block');
   await page.evaluate(()=>window.dashboardControl.nextWrite='after');const unknownBefore=await saveCount();await button('Apply','تطبيق').click();
   await button('Check result','تحقّق من النتيجة').waitFor();assert(!await page.getByRole('button',{name:t('Saved','تم الحفظ'),exact:true}).count(),'No Saved without ACK');
   assert(await saveCount()===unknownBefore+1,'One unknown SDK attempt');
   console.log('ok '+label+' unconfirmed editor: '+await checkBasics(page,label+' unknown',width,1));
   await button('Check result','تحقّق من النتيجة').click();await button('Use current data','استخدام البيانات الحالية').waitFor();
   await button('Check result','تحقّق من النتيجة').click();assert(await saveCount()===unknownBefore+1,'Repeated result checks are reads');
   await page.locator('[data-task-back]').click();await page.locator('[data-task-page]').waitFor({state:'detached'});
   assert(await button('Check result','تحقّق من النتيجة').count()===1,'One reachable outcome after editor closes');
   await button('Use current data','استخدام البيانات الحالية').click();await own().getByRole('heading',{name:'Synthetic unconfirmed block',exact:true}).waitFor();
   assert(await saveCount()===unknownBefore+1,'Adoption does not replay a write');
   console.log('ok '+label+' missing response: pure repeated check, retained outcome after Close, explicit adoption');
   // The other original creation types retain the four-step local model without business writes.
   for(const index of [1,2,3]){
    await button('New dashboard','لوحة جديدة').click();
    for(let turn=0;turn<4&&!await page.getByRole('radiogroup',{name:t('Dashboard type','نوع اللوحة'),exact:true}).count();turn++)await page.locator('.standard-task-page__body').getByRole('button',{name:t('Back','رجوع'),exact:true}).click();
    await page.getByRole('radiogroup',{name:t('Dashboard type','نوع اللوحة'),exact:true}).getByRole('radio').nth(index).click();
    await button('Next: choose blocks','التالي: اختيار البطاقات').click();
    if(index===3)await page.getByRole('checkbox').first().click();
    await button('Next: review and edit the cards','التالي: مراجعة البطاقات وتعديلها').click();
    await readyReports(page);console.log('ok '+label+' creation type '+index+': '+await checkBasics(page,label+' type '+index,width,1));
    await page.locator('[data-task-back]').click();await page.locator('[data-task-page]').waitFor({state:'detached'});
   }
   assert(await saveCount()===unknownBefore+1,'Local type previews do not save');

   // Creation without a reply before application remains absent, never Saved and never replayed.
   await button('New dashboard','لوحة جديدة').click();
   await page.locator('.standard-task-page__body').getByRole('button',{name:t('Back','رجوع'),exact:true}).click();
   await page.locator('.standard-task-page__body').getByRole('button',{name:t('Back','رجوع'),exact:true}).click();
   await page.getByRole('textbox',{name:t('Name','الاسم'),exact:true}).fill('Synthetic absent creation');
   await button('Next: choose blocks','التالي: اختيار البطاقات').click();await button('Next: review and edit the cards','التالي: مراجعة البطاقات وتعديلها').click();
   await page.evaluate(()=>window.dashboardControl.nextWrite='before');const absentBefore=await saveCount();await page.getByRole('button',{name:/^(Create \(|إنشاء اللوحة \()/}).click();
   await button('Check result','تحقّق من النتيجة').waitFor();assert(await saveCount()===absentBefore+1,'Only one absent creation attempt');
   assert(!await page.getByRole('button',{name:t('Saved','تم الحفظ'),exact:true}).count(),'Absent creation is not Saved');
   await button('Check result','تحقّق من النتيجة').click();await button('Use current data','استخدام البيانات الحالية').waitFor();
   const absentId=await page.evaluate(()=>window.dashboardCalls.filter(call=>call.name==='attempt.save').slice(-1)[0].args[0].id);
   assert(await page.evaluate(()=>window.dashboardCalls.filter(call=>call.name==='dashboards.save').every(call=>call.args[0].name!=='Synthetic absent creation')),'Before-missing fixture applied nothing');
   await button('Use current data','استخدام البيانات الحالية').click();await page.locator('[data-task-page]').waitFor({state:'detached'});
   assert(await saveCount()===absentBefore+1,'Absent creation read/adoption never replays');
   await button('New dashboard','لوحة جديدة').click();await page.getByRole('radiogroup',{name:t('Dashboard type','نوع اللوحة'),exact:true}).getByRole('radio').first().click();
   await page.getByRole('textbox',{name:t('Name','الاسم'),exact:true}).fill('Synthetic refused retry');
   await button('Next: choose blocks','التالي: اختيار البطاقات').click();await button('Next: review and edit the cards','التالي: مراجعة البطاقات وتعديلها').click();
   await page.evaluate(()=>window.dashboardControl.nextWrite='refused');await page.getByRole('button',{name:/^(Create \(|إنشاء اللوحة \()/}).click();await button('Check result','تحقّق من النتيجة').waitFor();
   const refusedId=await page.evaluate(()=>window.dashboardCalls.filter(call=>call.name==='attempt.save').slice(-1)[0].args[0].id);assert(refusedId!==absentId,'A new explicit creation gets its own identity');
   await page.getByRole('button',{name:/^(Create \(|إنشاء اللوحة \()/}).click();await page.getByRole('button',{name:t('Saved','تم الحفظ'),exact:true}).waitFor();await page.locator('[data-task-page]').waitFor({state:'detached'});
   const retryId=await page.evaluate(()=>window.dashboardCalls.filter(call=>call.name==='attempt.save').slice(-1)[0].args[0].id);assert(retryId===refusedId,'Known refusal explicit retry retains creation identity');
   console.log('ok '+label+' before-missing creation absent/unconfirmed/no replay; known refusal explicit retry same stable UUID');
   // Pin and order are separate original SDK intents, with no optimistic replacement after missing replies.
   const retried=()=>page.getByRole('region',{name:'Synthetic refused retry',exact:true});
   await page.evaluate(()=>window.dashboardControl.nextWrite='after');const pinBefore=await attemptCount();
   await retried().getByRole('button',{name:t('Remove from my dashboards','إزالة من لوحاتي'),exact:true}).click();await button('Check result','تحقّق من النتيجة').waitFor();
   assert(await retried().count()===1,'A missing pin reply does not optimistically remove the dashboard');
   await button('Check result','تحقّق من النتيجة').click();await button('Use current data','استخدام البيانات الحالية').click();await retried().waitFor({state:'detached'});
   assert(await attemptCount()===pinBefore+1,'Pin recovery only reads');
   await page.locator(`[data-dashboard-choice="${retryId}"]`).getByRole('button',{name:t('Add to my dashboards','أضف إلى لوحاتي'),exact:true}).click();
   await retried().waitFor();await page.evaluate(()=>window.dashboardControl.nextWrite='before');const orderBefore=await attemptCount();
   await retried().getByRole('button',{name:t('Move up','إلى الأعلى'),exact:true}).click();await button('Check result','تحقّق من النتيجة').waitFor();
   await button('Check result','تحقّق من النتيجة').click();await button('Use current data','استخدام البيانات الحالية').click();await retried().waitFor();assert(await attemptCount()===orderBefore+1,'Order recovery only reads');
   console.log('ok '+label+' pin/order missing replies: no optimistic replacement and no replay');
   // Share ACK is distinct from a later delete whose reply is missing.
   await retried().getByRole('button',{name:t('Share with the team','مشاركة مع الفريق'),exact:true}).click();const shareBefore=await saveCount();
   await page.getByRole('dialog').getByRole('button',{name:t('Share dashboard','مشاركة اللوحة'),exact:true}).click();await page.getByRole('dialog').waitFor({state:'detached'});
   assert(await saveCount()===shareBefore+1,'Share is one original save after explicit review');
   await retried().getByRole('button',{name:t('Delete dashboard','حذف اللوحة'),exact:true}).click();await page.evaluate(()=>window.dashboardControl.nextWrite='after');const deleteBefore=await attemptCount();
   await page.getByRole('dialog').getByRole('button',{name:t('Delete dashboard','حذف اللوحة'),exact:true}).click();await page.getByRole('dialog').getByRole('alert').waitFor();
   await page.getByRole('dialog').getByRole('button',{name:t('Cancel','إلغاء'),exact:true}).click();await button('Check result','تحقّق من النتيجة').click();await button('Use current data','استخدام البيانات الحالية').click();
   await retried().waitFor({state:'detached'});assert(await attemptCount()===deleteBefore+1,'Deleted current record adoption never repeats delete');
   console.log('ok '+label+' sharing consequence/ACK and deletion missing-after reply readback');

   // The same scope loses private drafts immediately on A -> B -> A, even with a late held reply.
   await own().getByRole('button',{name:t('Custom card','بطاقة مخصصة'),exact:true}).click();
   await page.getByRole('textbox',{name:t('Card title','عنوان البطاقة'),exact:true}).fill('PRIVATE OLD ACTOR DRAFT');
   await page.evaluate(()=>{window.dashboardControl.holdWrite=true;window.dashboardControl.nextWrite='before';});
   await button('Save card','حفظ البطاقة').click();await page.waitForFunction(()=>window.dashboardCalls.some(call=>call.name==='attempt.save'&&call.args[0].cards.some(card=>card.title==='PRIVATE OLD ACTOR DRAFT')));
   await page.evaluate(()=>window.dashboardActor('synthetic-actor-b'));await page.locator('[data-task-page]').waitFor({state:'detached'});
   assert(!(await page.locator('body').textContent()).includes('PRIVATE OLD ACTOR DRAFT'),'B cannot see A draft');
   await page.evaluate(()=>{window.dashboardActor('00000000-0000-4000-8000-000000000001');window.dashboardControl.release();});
   await page.waitForTimeout(200);assert(!(await page.locator('body').textContent()).includes('PRIVATE OLD ACTOR DRAFT'),'Late old lifetime cannot return private draft');
   assert(!await page.getByRole('button',{name:t('Saved','تم الحفظ'),exact:true}).count(),'Late old reply never Saved');
   console.log('ok '+label+' A/B/A held old reply: private inputs retired, no late Saved');

   await checkStates(page,server.origin,lang,width,label);
  }

  assert(!outside.length,'Unexpected network: '+outside.join(', '));assert(!runtimeErrors.length,'Unhandled runtime error: '+runtimeErrors.join(' | '));
  if(process.env.DESIGN_GALLERY_DIR){mkdirSync(process.env.DESIGN_GALLERY_DIR,{recursive:true});await page.screenshot({path:`${process.env.DESIGN_GALLERY_DIR}/dashboards-${lang}-${width}.png`,fullPage:true});}
  await page.close();
 }
 console.log('Dashboards rendered checks passed.');
} finally {if(browser)await browser.close();if(child)child.kill('SIGTERM');}

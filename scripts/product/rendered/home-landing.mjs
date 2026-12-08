#!/usr/bin/env node
// Where the app opens and what the side menu lists (coordinator, 2026-12-08), on the real Sidebar, Header and HomePage
// with synthetic people shaped like TEST's reviewer accounts (src/dev/screens/landing/preview.tsx). No network.
import {spawn} from 'node:child_process';
import {existsSync,mkdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
import {freePort,openSteadyPage,settle} from '../check-design-rendered.mjs';
const root=fileURLToPath(new URL('../../..',import.meta.url));
const executablePath=process.env.DESIGN_BROWSER_EXE||process.env.REVIEW_BROWSER_EXE||[chromium.executablePath(),'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge','/usr/bin/chromium'].find(p=>p&&existsSync(p));
const assert=(ok,message)=>{if(!ok)throw new Error(message);};
const PREVIEW='/design-standard-landing-preview.html';
async function start(){
 const port=await freePort(),origin=`http://127.0.0.1:${port}`;
 const child=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port',String(port),'--strictPort'],{cwd:root,stdio:'ignore'});
 try{const deadline=Date.now()+30000;while(Date.now()<deadline){assert(child.exitCode===null,'Vite exited');try{const r=await fetch(origin+PREVIEW,{signal:AbortSignal.timeout(1000)});if(r.ok&&(await r.text()).includes('/src/dev/screens/landing/preview.tsx'))return{child,origin};}catch{}await new Promise(r=>setTimeout(r,200));}throw new Error('Vite preview unavailable');}catch(e){child.kill('SIGTERM');throw e;}
}
// Where each person lands, on a phone (390) and a computer (1366).
const LANDS={
 officer:{390:'/property-management',1366:'/property-management'},   // one workspace of their own, no dashboards
 bare:{390:'/property-management',1366:'/property-management'},
 nosales:{390:'/',1366:'/'},  // own Sales role, no Sales key: neither the simple view nor the landing opens Sales
 service:{390:'/sales-workspace/work-queue',1366:'/'},               // as today: two workspaces of their own
 agent:{390:'/sales-workspace/work-queue',1366:'/sales-workspace/work-queue'}, // a field rep, as today
 manager:{390:'/sales-workspace/work-queue',1366:'/'},               // opens the dashboards: as today
 reader:{390:'/',1366:'/'},                                          // no role of their own: the home page
};
// The menu's workspace rows on a computer (hrefs), in order.
const MENU={
 officer:['/','/sales-workspace','/m','/projects-inventory','/property-management','/legal'],
 bare:['/','/m','/property-management'],    // no Sales key: no Sales row; Marketing stays open to members (rule 2)
 nosales:['/','/m'],
 service:['/','/sales-workspace','/brokers-workspace','/m','/projects-inventory','/legal'],
 reader:['/','/sales-workspace','/m','/projects-inventory','/legal'],
};
async function run(page,origin,who,width,lang){
 const label=`${who} ${width} ${lang}`;
 await page.setViewportSize({width,height:width<768?844:900});
 await page.goto(`${origin}${PREVIEW}?who=${who}&lang=${lang}`,{waitUntil:'networkidle'});
 await page.locator('[data-landed]').first().waitFor();
 await settle(page,label);
 const landed=await page.locator('[data-landed]').first().getAttribute('data-landed');
 assert(landed===LANDS[who][width],`${label}: landed on ${landed}, expected ${LANDS[who][width]}`);
 if(width>=768&&MENU[who]){
  const rows=await page.locator('aside nav a[href]').evaluateAll(as=>as.map(a=>a.getAttribute('href')));
  assert(JSON.stringify(rows)===JSON.stringify(MENU[who]),`${label}: menu ${rows.join(' ')} expected ${MENU[who].join(' ')}`);
 }
 if(landed==='/'&&who!=='manager'){
  // The home page's quick actions follow the record types' own create keys; one main button at most.
  const t=(en,ar)=>lang==='ar'?ar:en;
  const client=await page.getByRole('button',{name:t('New client','عميل جديد'),exact:true}).count();
  const followup=await page.getByRole('button',{name:t('New follow-up','متابعة جديدة'),exact:true}).count();
  const expect={service:[1,1],reader:[0,1],nosales:[0,0]}[who];
  assert(client===expect[0]&&followup===expect[1],`${label}: quick actions client=${client} follow-up=${followup}, expected ${expect}`);
  // With no quick action, no main button and no empty actions row.
  const main=client+followup>0?1:0;
  assert(await page.locator('button[data-tone="main"]:visible').count()===main,`${label}: ${main} main button`);
  if(!main)assert(await page.locator('.home-greeting__actions').count()===0,`${label}: empty quick actions row`);
 }
 const overflow=await page.evaluate(()=>Math.max(document.documentElement.scrollWidth,document.body.scrollWidth)-window.innerWidth);
 assert(overflow<=0,`${label}: sideways scroll ${overflow}px`);
 if(process.env.DESIGN_GALLERY_DIR){mkdirSync(process.env.DESIGN_GALLERY_DIR,{recursive:true});await page.screenshot({path:`${process.env.DESIGN_GALLERY_DIR}/landing-${who}-${width}-${lang}.png`});}
 console.log(`ok HOME-LANDING ${label}: ${landed}`);
}
let child,browser;
try{
 assert(executablePath,'Browser required for landing rendered checks');const server=await start();child=server.child;browser=await chromium.launch({executablePath,headless:true});
 const {page}=await openSteadyPage(browser),outside=[],errors=[];page.on('pageerror',error=>errors.push(error.message));
 await page.route('**/*',route=>{const u=route.request().url();if(!u.startsWith(server.origin+'/')&&!u.startsWith('data:')||new URL(u).pathname.match(/^\/(api|rest)\//)){outside.push(u);return route.abort();}return route.continue();});
 for(const who of Object.keys(LANDS))for(const width of [390,1366])for(const lang of ['ar','en'])await run(page,server.origin,who,width,lang);
 assert(!outside.length,'External requests: '+outside.join(', '));assert(!errors.length,'Page errors: '+errors.join(', '));
 console.log('Landing rendered checks passed: seven people, 390 and 1366, Arabic and English; no external requests.');
}finally{if(browser)await browser.close();if(child)child.kill('SIGTERM');}

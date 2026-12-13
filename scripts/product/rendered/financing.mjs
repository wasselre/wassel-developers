#!/usr/bin/env node
// Actual FinancingPage, isolated sample data. No financial writes or rate changes.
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
 try{const deadline=Date.now()+30000;while(Date.now()<deadline){assert(child.exitCode===null,'Vite exited');try{const r=await fetch(origin+'/design-standard-financing-preview.html',{signal:AbortSignal.timeout(1000)});if(r.ok&&(await r.text()).includes('/src/dev/screens/financing/preview.tsx'))return{child,origin};}catch{}await new Promise(r=>setTimeout(r,200));}throw new Error('Vite preview unavailable');}catch(e){child.kill('SIGTERM');throw e;}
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
 const ar=lang==='ar', t=(en,arabic)=>ar?arabic:en, label=`financing-${width}-${lang}`;
 const open=async(query='')=>{
  await page.setViewportSize({width,height:isPhone(width)?844:900});
  await page.goto(`${origin}/design-standard-financing-preview.html?lang=${lang}&${query}`,{waitUntil:'networkidle'});
  await page.getByRole('heading',{name:t('Financing calculator','حاسبة التمويل'),exact:true}).waitFor();
  await page.evaluate(()=>document.fonts.ready);
 };
 const price=()=>page.getByRole('textbox',{name:t('Total price','السعر الإجمالي'),exact:true});
 const down=()=>page.getByRole('textbox',{name:t('Down payment','الدفعة الأولى'),exact:true});
 const term=()=>page.getByRole('textbox',{name:t('Repayment period','فترة السداد'),exact:true});
 const money=n=>new Intl.NumberFormat('en-US',{maximumFractionDigits:0}).format(Math.round(n));
 const fieldAmount=async(field,n)=>{const id=await field.getAttribute('id');await page.waitForFunction(({id,n})=>{const field=document.getElementById(id);return field&&Number(field.value.replaceAll(',',''))===n;},{id,n},{timeout:5000}).catch(e=>{throw new Error(label+': field amount '+n+' never settled: '+e.message);});};
 const change=async(field,value)=>{await field.fill(value);await field.press('Tab');await settle(page,label);};
 const model=async(p,d,y,rate)=>{
  const loan=Math.max(0,p-d),total=loan+loan*rate*y;
  for(const [key,value] of Object.entries({monthly:money(total/(12*y)),loan:money(loan),total:money(total),rate:(rate*100).toFixed(2)+'%'})){
   const actual=await page.locator(`[data-financing-output=${key}]`).innerText();
   // The exact text of the shared form: the unit left of the number in both languages, with the signs the font needs (B6.2).
   const expected=key==='rate'?value:ar?`\u2067\u2066${value}\u2069\u00a0ر.س\u061c\u2069`:`SAR\u00a0${value}`;
   assert(actual===expected,`${label}: ${key} ${actual} differs from original flat calculation ${value}`);
  }
 };
 const banks=()=>page.evaluate(()=>window.financingBankRows);
 const bankPicker=()=>page.locator('.standard-search-picker [data-picker-trigger]');
 const chooseBank=async(bank)=>{await bankPicker().click();await page.getByRole('option',{name:ar?bank.name_ar:bank.name_en,exact:true}).click();};
 const copy=()=>page.getByRole('button',{name:t('Copy summary','نسخ الملخص'),exact:true});
 await open();
 assert(await page.locator('h1').count()===1,label+': one page title');
 assert(await page.locator('.financing-page').getAttribute('dir')===(ar?'rtl':'ltr'),label+': direction');
 let rows=await banks();await model(750000,75000,15,rows[0].rates[15]);
 console.log('ok FINANCING-DESIGN-1 '+label+': '+await checkBasics(page,label,width,1));
 // The complete original ten-bank list is searchable; no recent bank or calculation values are persisted.
 await bankPicker().click();assert(await page.getByRole('option').count()===10,label+': truncated original bank list');
 await checkBasics(page,label+' bank picker',width,1);
 const search=page.getByRole('combobox',{name:t('Search Bank','ابحث في البنك'),exact:true});
 await search.fill(ar?'الراجحي':'Rajhi');assert(await page.getByRole('option').count()===1,label+': bank search');
 await page.getByRole('option').first().click();
 for(const bank of rows){await chooseBank(bank);await model(750000,75000,15,bank.rates[15]);}
 // Price/eligibility changes reset down payment to the original minimum, not a new product rule.
 await change(down(),'245000.75');await model(750000,245000.75,15,rows[9].rates[15]);
 await change(price(),ar?'١٢٣٤٥٦٧.٨٩':'1234567.89');await fieldAmount(price(),1234567.89);
 await fieldAmount(down(),1234567.89*10/100);await model(1234567.89,1234567.89*10/100,15,rows[9].rates[15]);
 // Original UI uses price*pct/100; compare that exact operation order for model fields.
 await page.getByRole('radio',{name:t('No','لا'),exact:true}).click();
 await fieldAmount(down(),1234567.89*30/100);await model(1234567.89,1234567.89*30/100,15,rows[9].rates[15]);
 await page.getByRole('radio',{name:t('Non-Saudi','غير سعودي'),exact:true}).click();
 assert(await page.getByRole('radiogroup',{name:t('Is this your first home?','هل هذا أول عقار تتملكه؟'),exact:true}).count()===0,label+': hidden first-home question');
 await change(price(),'0');await fieldAmount(price(),100000);await fieldAmount(down(),30000);
 await change(down(),'999999999999');await fieldAmount(down(),80000);
 await change(term(),'5');await model(100000,80000,5,rows[9].rates[5]);
 await change(term(),'25');await model(100000,80000,25,rows[9].rates[25]);
 await change(term(),'100');await fieldAmount(term(),25);
 await change(term(),'7.6');await fieldAmount(term(),8);
 await change(price(),'999999999999');await fieldAmount(price(),20000000);await fieldAmount(down(),6000000);
 await change(price(),'not a number');await fieldAmount(price(),100000);
 await page.getByRole('radio',{name:t('Saudi','سعودي'),exact:true}).click();
 await page.getByRole('radio',{name:t('Yes','نعم'),exact:true}).click();await fieldAmount(down(),10000);
 // Slider movement is still immediate, with the original steps. Keyboard support belongs to the real native control.
 const slider=page.getByRole('slider',{name:t('Adjust Repayment period','تعديل فترة السداد'),exact:true});
 await slider.focus();await slider.press('End');await fieldAmount(term(),25);await slider.press('Home');await fieldAmount(term(),5);
 await page.getByRole('slider',{name:t('Adjust Total price','تعديل السعر الإجمالي'),exact:true}).fill('150000');await fieldAmount(price(),150000);await fieldAmount(down(),15000);
 await model(150000,15000,5,rows[9].rates[5]);
 await checkBasics(page,label+' changed',width,1);
 await copy().click();await page.getByRole('button',{name:t('Copied','تم النسخ'),exact:true}).waitFor();
 const copied=await page.evaluate(()=>window.financingCopied);
 assert(copied.length===1&&copied[0].includes(ar?'شركة المعاينة':'Preview Company'),label+': company copy header');
 assert(copied[0].includes('135,000')&&copied[0].includes('3.60%')&&copied[0].includes('159,300'),label+': copied original values');
 assert(await page.locator('[data-result=saved]').count()===0,label+': clipboard falsely called saved');
 await copy().waitFor({timeout:5000});
 assert(await page.evaluate(()=>Object.keys(localStorage).filter(k=>/bank|financ/i.test(k)).length)===0,label+': private calculation persisted');
 console.log('ok FINANCING-MODEL-1 '+label+': all ten banks, cents, original eligibility/reset/bounds, native slider, exact flat outputs and copy');
 // Existing bank reader swaps only after its read settles; zero rows keep original bootstrap values.
 for(const mode of ['live','removed','empty','held']){
  await open('banks='+mode);rows=await banks();
  if(mode==='held'){await model(750000,75000,15,rows[0].rates[15]);await page.evaluate(()=>window.financingReleaseBanks());}
  if(mode==='removed'){await model(750000,75000,15,.047);}
  await bankPicker().click();const count=await page.getByRole('option').count();
  assert(count===(mode==='live'?11:mode==='removed'?1:10),label+': loaded bank options '+mode+' '+count);
  if(mode==='live'){const extra=rows[rows.length-1];await page.getByRole('option',{name:ar?extra.name_ar:extra.name_en,exact:true}).click();await model(750000,75000,15,.047);}else await page.keyboard.press('Escape');
 }
 await open('clipboard=fail');await copy().click();await page.getByRole('alert').waitFor();
 assert(await page.evaluate(()=>window.financingCopied.length)===0,label+': failed clipboard claimed copy');
 await checkBasics(page,label+' copy failure',width,1);await page.evaluate(()=>window.financingAllowClipboard());await copy().click();await page.getByRole('button',{name:t('Copied','تم النسخ'),exact:true}).waitFor();
 await open('clipboard=held');await copy().click();assert(await page.locator('button[aria-busy=true]').count()===1,label+': no pending clipboard');
 await page.locator('button[aria-busy=true]').dispatchEvent('click');
 assert(await page.evaluate(()=>window.financingCopied.length)===0,label+': early clipboard result');
 await page.evaluate(()=>window.financingReleaseCopy());await page.getByRole('button',{name:t('Copied','تم النسخ'),exact:true}).waitFor();
 assert(await page.evaluate(()=>window.financingCopied.length)===1,label+': repeated pending copy');
 console.log('ok FINANCING-READ-COPY-1 '+label+': current/removed/empty/held reads; refused/pending/retry clipboard, no actual clipboard writes');
 for(const [query,expected] of [['price=900000',900000],['price=99',750000],['price=20000001',20000000],['price=Infinity',750000]]){await open(query);await fieldAmount(price(),expected);}
 if(process.env.DESIGN_GALLERY_DIR){mkdirSync(process.env.DESIGN_GALLERY_DIR,{recursive:true});await page.screenshot({path:process.env.DESIGN_GALLERY_DIR+`/financing-${width}-${lang}.png`,fullPage:true});}
}
let child,browser;
try{
 assert(executablePath,'Browser required for Financing rendered checks');
 const server=await start();child=server.child;
 browser=await chromium.launch({executablePath,headless:true});
 const {page}=await openSteadyPage(browser),outside=[],errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',route=>{const url=route.request().url();if(!url.startsWith(server.origin+'/')&&!url.startsWith('data:')&&!url.startsWith('blob:')||new URL(url).pathname.match(/^\/(api|rest)\//)){outside.push(url);return route.abort();}return route.continue();});
 for(const width of [390,1366])for(const lang of ['ar','en'])await run(page,server.origin,width,lang);
 assert(!outside.length,'Unexpected network: '+outside.join(', '));assert(!errors.length,'Page errors: '+errors.join(', '));
 console.log('Financing rendered checks passed: ar/en phone/desktop, all original bank/rate calculations, inputs and copy; no external requests.');
}finally{if(browser)await browser.close();if(child)child.kill('SIGTERM');}

#!/usr/bin/env node
// Actual Procurement settings/depth, isolated sample data. No financial writes or rate changes.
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
 try{const deadline=Date.now()+30000;while(Date.now()<deadline){assert(child.exitCode===null,'Vite exited');try{const r=await fetch(origin+'/design-standard-procurement-preview.html',{signal:AbortSignal.timeout(1000)});if(r.ok&&(await r.text()).includes('/src/dev/screens/procurement/preview.tsx'))return{child,origin};}catch{}await new Promise(r=>setTimeout(r,200));}throw new Error('Vite preview unavailable');}catch(e){child.kill('SIGTERM');throw e;}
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
 const ar=lang==='ar',t=(en,arabic)=>ar?arabic:en,label=`procurement-settings-${width}-${lang}`;
 const open=async(extra='')=>{await page.setViewportSize({width,height:isPhone(width)?844:900});await page.goto(`${origin}/design-standard-procurement-preview.html?frame=settings&lang=${lang}&${extra}`,{waitUntil:'networkidle'});await page.evaluate(()=>document.fonts.ready);};
 const field=(en,arabic)=>page.getByRole('textbox',{name:t(en,arabic),exact:true});
 const prefix=()=>field('Order prefix','بادئة أوامر الشراء'),limit=()=>field('Exemption limit, total with VAT (SAR)','حد الإعفاء شامل الضريبة (ريال)'),vat=()=>field('Usual VAT %','الضريبة المعتادة %');
 const calls=()=>page.evaluate(()=>window.__procPreview.calls.filter(c=>c.name==='saveSettings'));
 const count=async(n)=>page.waitForFunction(n=>window.__procPreview.calls.filter(c=>c.name==='saveSettings').length===n,n);
 const state=()=>page.evaluate(()=>window.__procPreview.settings.snapshot());
 const config=async(method,value)=>page.evaluate(({method,value})=>window.__procPreview.settings[method](value),{method,value});
 const review=()=>page.getByRole('button',{name:t('Review rule changes','مراجعة تغيير القواعد'),exact:true});
 const dialog=()=>page.getByRole('dialog');
 const apply=()=>dialog().getByRole('button',{name:t('Apply rule changes','تطبيق تغيير القواعد'),exact:true});
 const cancel=()=>dialog().getByRole('button',{name:t('Cancel','إلغاء'),exact:true});
 const switchButton=on=>page.getByRole('button',{name:on?t('Switch Procurement on','تشغيل المشتريات'):t('Switch Procurement off','إيقاف المشتريات'),exact:true});
 const saved=()=>page.locator('.proc-std-row > [role="status"]').filter({hasText:t('Saved','تم الحفظ')});
 const change=async(f,value)=>{await f.fill(value);await f.press('Tab');};
 const check=()=>page.getByRole('button',{name:t('Check result','تحقّق من النتيجة'),exact:true});
 const adopt=()=>page.getByRole('button',{name:t('Use current values','استخدام القيم الحالية'),exact:true});
 await open();await prefix().waitFor();
 assert(await page.getByRole('button',{name:t('Save the settings','حفظ الإعدادات'),exact:true}).count()===0,label+': global save remains');
 console.log('ok PROC-SETTINGS-DESIGN-1 '+label+': '+await checkBasics(page,label,width,0));
 await change(prefix(),'NEW');await count(1);await saved().waitFor();
 assert(JSON.stringify(Object.keys((await calls())[0].payload))==='["order_prefix"]',label+': ordinary prefix carried sensitive settings');
 assert((await state()).order_prefix==='NEW',label+': prefix not saved');
 await change(limit(),'0.29');await change(vat(),ar?'١٧.٢٥':'17.25');
 await page.getByRole('checkbox',{name:t('An award on a single quote needs a reason','الترسية على عرض وحيد تحتاج سبباً'),exact:true}).uncheck();
 assert((await calls()).length===1,label+': financial rules autosaved');
 await review().click();await dialog().waitFor();assert((await dialog().innerText()).includes('0.29'),label+': consequence omitted amount');
 await cancel().click();assert((await calls()).length===1,label+': Cancel wrote rules');assert(await limit().inputValue()==='0.29',label+': Cancel lost draft');
 await review().click();await apply().click();await dialog().waitFor({state:'hidden'});await count(2);await saved().waitFor();
 let snapshot=await state();assert(snapshot.legal_exemption_limit==='0.29'&&snapshot.default_vat_rate==='17.25'&&!snapshot.single_source_reason_required,label+': changed sensitive rule values');
 assert(Object.keys((await calls())[1].payload).sort().join(',')==='default_vat_rate,legal_exemption_limit,single_source_reason_required',label+': financial patch scope');
 await change(limit(),'');await review().click();await apply().click();await dialog().waitFor({state:'hidden'});await count(3);assert((await state()).legal_exemption_limit===null,label+': empty limit was treated as zero/no-op');
 await field('Why it is switched off','سبب الإيقاف').fill('SYNTHETIC switch off reason');
 await switchButton(false).click();await dialog().waitFor();assert((await calls()).length===3,label+': opening switch confirmation wrote');await cancel().click();
 await switchButton(false).click();await dialog().getByRole('button',{name:t('Switch Procurement off','إيقاف المشتريات'),exact:true}).click();await dialog().waitFor({state:'hidden'});await count(4);
 snapshot=await state();assert(snapshot.enabled===false&&snapshot.switch.reason==='SYNTHETIC switch off reason',label+': switch original reason omitted');
 await switchButton(true).click();await dialog().getByRole('button',{name:t('Switch Procurement on','تشغيل المشتريات'),exact:true}).click();await dialog().waitFor({state:'hidden'});await count(5);
 assert(Object.keys((await calls())[4].payload).join(',')==='enabled'&&(await state()).enabled,label+': switch on carried stale unrelated fields');
 await change(prefix(),'BAD1');assert((await calls()).length===5,label+': invalid prefix wrote');await change(prefix(),'GOOD');await count(6);await saved().waitFor();
 await checkBasics(page,label+' rules and switches',width,0);
 console.log('ok PROC-SETTINGS-ACTIONS-1 '+label+': per-prefix autosave, exact original policy values/empty limit, explicit financial/switch consequences, Cancel and history; no global stale snapshot');
 for(const mode of ['lost-after','lost-before']){
  await open('settings_fail='+mode);await prefix().waitFor();await change(prefix(),'LOST');await count(1);
  await page.getByRole('heading',{name:t('The change result is unconfirmed','نتيجة التغيير غير مؤكدة'),exact:true}).waitFor();
  assert(await saved().count()===0,label+': missing response called Saved');
  await check().click();await adopt().waitFor();assert((await calls()).length===1,label+': pure result check replayed write');
  await check().click();assert((await calls()).length===1,label+': repeated check replayed write');
  await change(prefix(),'NEXT');assert((await calls()).length===1,label+': unresolved intent allowed another write');
  await adopt().click();await page.getByRole('heading',{name:t('The change result is unconfirmed','نتيجة التغيير غير مؤكدة'),exact:true}).waitFor({state:'hidden'});
  assert(await prefix().inputValue()===(mode==='lost-after'?'LOST':'PO'),label+': explicit current-value adoption wrong');
  assert(await saved().count()===0,label+': adopting readback manufactured Saved');
  await config('mode','');await change(prefix(),'NEXT');await count(2);await saved().waitFor();
 }
 await open('settings_fail=lost-after');await limit().waitFor();await change(limit(),'1234.25');await review().click();await apply().click();await dialog().getByRole('alert').waitFor();
 await cancel().click();await check().click();await adopt().waitFor();assert((await calls()).length===1,label+': unknown financial change replayed');await adopt().click();assert(await saved().count()===0,label+': missing financial response falsely confirmed');
 console.log('ok PROC-SETTINGS-UNKNOWN-1 '+label+': ordinary/financial missing replies remain unconfirmed; repeated checks and adoption are pure reads; fresh separate intent only after review');
 if(process.argv.includes('--settings-core-only'))return;
 // A new server value between review and confirmation must be shown before a fresh explicit confirmation.
 await open();await limit().waitFor();await change(limit(),'60000');await review().click();await config('peer',{legal_exemption_limit:'70000.00'});await apply().click();await dialog().getByRole('alert').waitFor();
 assert((await calls()).length===0,label+': stale financial review wrote');assert((await dialog().innerText()).includes('70,000'),label+': current limit not surfaced');await apply().click();await dialog().waitFor({state:'hidden'});await count(1);
 await open();await prefix().waitFor();await config('afterAckReadFailure');await change(prefix(),'ACK');await count(1);await saved().waitFor();assert(await prefix().inputValue()==='ACK',label+': ACK hidden behind followup-read failure');
 await page.getByRole('button',{name:t('Refresh','تحديث'),exact:true}).click();await page.getByRole('alert').waitFor();assert(await prefix().inputValue()==='ACK',label+': pure read failure replaced confirmed fields');
 await open('settings_fail=refused');await prefix().waitFor();await change(prefix(),'KNOWN');await count(1);await page.getByRole('alert').waitFor();
 await page.getByRole('button',{name:t('Reload settings','إعادة قراءة الإعدادات'),exact:true}).click();assert((await calls()).length===1,label+': known refusal Retry replayed');
 await open();await prefix().waitFor();await config('denyRead',true);await page.getByRole('button',{name:t('Refresh','تحديث'),exact:true}).click();await page.locator('.standard-state--no-access').waitFor();assert(await prefix().count()===0,label+': denied read kept private editor');
 await open();await prefix().waitFor();await config('denyWrite',true);await change(prefix(),'DENY');await page.locator('.standard-state--no-access').waitFor();assert((await calls()).length===1,label+': write denial retried itself');
 await open();await prefix().waitFor();await prefix().fill('DRAFT');await page.evaluate(()=>window.procSettingsSetActor('SYNTHETIC-new-actor'));await prefix().waitFor();assert(await prefix().inputValue()==='PO',label+': old actor private draft persisted');
 for(const status of ['loading','failed']){
  await open('status='+status);
  if(status==='loading'){await page.locator('.standard-loading').first().waitFor();await config('releaseRead');}
  else{await page.getByRole('alert').waitFor();await config('failRead',false);await page.getByRole('button',{name:t('Try again','إعادة المحاولة'),exact:true}).click();}
  await prefix().waitFor();assert((await calls()).length===0,label+': initial-state recovery wrote');
 }

 const away=async()=>{await page.evaluate(()=>window.procPreviewNavigate('/procurement/requests'));await page.getByRole('heading',{name:t('Purchase requests','طلبات الشراء'),exact:true}).waitFor();};
 const back=async()=>{await page.evaluate(()=>window.procPreviewNavigate('/procurement/settings'));await prefix().waitFor();};
 await open('settings_fail=lost-after');await prefix().waitFor();await change(prefix(),'LOST');await count(1);await check().waitFor();await away();await back();await check().waitFor();assert((await calls()).length===1,label+': remount replayed unresolved change');await check().click();await adopt().click();assert(await saved().count()===0,label+': remount falsely confirmed missing result');
 await open('settings_fail=held');await prefix().waitFor();await change(prefix(),'WAIT');await count(1);await away();await config('releaseWrite');await back();await saved().waitFor();assert(await prefix().inputValue()==='WAIT',label+': unmounted acknowledged intent lost response');assert((await calls()).length===1,label+': unmounted intent replayed');
 await open('settings_fail=held');await prefix().waitFor();await change(prefix(),'WAIT');await count(1);
 await page.evaluate(()=>{window.__procPreview.settings.peer({order_prefix:'PEER'});window.procSettingsSetActor('SYNTHETIC-B');});await page.waitForFunction(()=>document.querySelectorAll('input').length&&[...document.querySelectorAll('input')].some(e=>e.value==='PEER'));
 await config('releaseWrite');await settle(page,label+' late old actor');assert(await prefix().inputValue()==='PEER',label+': late old ACK replaced new actor current data');
 await prefix().fill('DRAFT');await page.evaluate(()=>{window.procSettingsSetActor('SYNTHETIC-C');window.procSettingsSetActor('SYNTHETIC-B');});await page.waitForFunction(()=>[...document.querySelectorAll('input')].some(e=>e.value==='PEER'));assert(await prefix().inputValue()==='PEER',label+': A-B-A restored private draft');
 await open('settings_fail=lost-before');await prefix().waitFor();await change(prefix(),'GHOST');await count(1);await check().waitFor();await config('denyRead',true);await check().click();await page.locator('.standard-state--no-access').waitFor();await away();await config('denyRead',false);await back();assert(await prefix().inputValue()==='PO'&&await check().count()===0,label+': denied private input/unknown intent resurrected after remount');
 console.log('ok PROC-SETTINGS-LIFETIME-1 '+label+': unknown and ACK intents survive leaving without replay; late old ACK/A-B-A are fenced; confirmed denial retires private values');
 console.log('ok PROC-SETTINGS-CURRENT-1 '+label+': fresh reviewed source, ACK/read separation, refusals, known read/write denial, actor draft purge and initial loading/failure');
 if(process.env.DESIGN_GALLERY_DIR){mkdirSync(process.env.DESIGN_GALLERY_DIR,{recursive:true});await page.screenshot({path:process.env.DESIGN_GALLERY_DIR+`/procurement-settings-${width}-${lang}.png`,fullPage:true});}
}

async function runMoney(page,origin,width,lang){
 const ar=lang==='ar',t=(en,arabic)=>ar?arabic:en,label=`procurement-money-${width}-${lang}`;
 const open=async(frame)=>{await page.setViewportSize({width,height:isPhone(width)?844:900});await page.goto(`${origin}/design-standard-procurement-preview.html?frame=${frame}&lang=${lang}`,{waitUntil:'networkidle'});await page.evaluate(()=>document.fonts.ready);};
 const called=async(name)=>page.evaluate(name=>window.__procPreview.calls.filter(c=>c.name===name),name);
 await open('packages');await page.locator('[data-standard-row=k1] button').first().click();
 await page.getByRole('button',{name:t('Supplier quote','عرض مورد'),exact:true}).click();
 await page.locator('.standard-search-picker [data-picker-trigger]').click();await page.getByRole('option').first().click();
 const price=page.getByRole('textbox',{name:t('Unit price','سعر الوحدة'),exact:true});assert(await price.count()===2,label+': original quote lines');
 await price.nth(0).fill(ar?'١٢٣٤.٥٦٧٨':'1234.5678');await price.nth(0).press('Tab');await price.nth(1).fill('0');await price.nth(1).press('Tab');
 assert(await price.nth(0).inputValue()==='1,234.5678',label+': original four-decimal price truncated');
 assert((await page.locator('.standard-field__support').allInnerTexts()).some(text=>text.includes('1,234.5678')||text.includes('1234.5678')),label+': exact precision explanation missing');
 await checkBasics(page,label+' quote',width,1);
 await page.getByRole('button',{name:t('Save the quote','حفظ العرض'),exact:true}).click();await page.waitForFunction(()=>window.__procPreview.calls.some(c=>c.name==='package quote_save'));
 const quote=(await called('package quote_save'))[0].payload;assert(quote.lines[0].unit_price==='1234.5678'&&quote.lines[1].unit_price==='0',label+': quote payload changed');
 assert(quote.package_id==='k1'&&quote.vat_rate==='15'&&quote.vat_basis==='exclusive'&&typeof quote.request_key==='string',label+': original quote fields lost');
 await page.locator('#proc-package-comparison').waitFor();
 if(isPhone(width)){await page.locator('section').filter({has:page.locator('#proc-package-comparison')}).getByRole('button',{name:t('More','المزيد'),exact:true}).first().click();await page.getByRole('dialog').getByRole('button',{name:t('Adjust','تعديل المقارنة'),exact:true}).click();}
 else await page.locator('section').filter({has:page.locator('#proc-package-comparison')}).getByRole('button',{name:t('Adjust','تعديل المقارنة'),exact:true}).first().click();
 const dialog=page.getByRole('dialog');await dialog.getByRole('textbox',{name:t('Amount before VAT (negative to deduct)','المبلغ قبل الضريبة (سالب للخصم)'),exact:true}).fill(ar?'-١٢.٢٥':'-12.25');
 await dialog.getByRole('textbox',{name:t('Reason','السبب'),exact:true}).fill('SYNTHETIC negative comparison adjustment');await checkBasics(page,label+' adjustment',width,1);
 await dialog.getByRole('button',{name:t('Add the adjustment','إضافة التعديل'),exact:true}).click();await page.waitForFunction(()=>window.__procPreview.calls.some(c=>c.name==='package adjust'));
 await dialog.waitFor({state:'hidden'});
 const adjustment=(await called('package adjust'))[0].payload;assert(adjustment.amount==='-12.25'&&adjustment.reason==='SYNTHETIC negative comparison adjustment',label+': negative adjustment changed');
 await open('orders');await page.locator('[data-standard-row=o1] button').first().click();await page.getByRole('button',{name:t('Propose a priced change','اقتراح تغيير مسعّر'),exact:true}).click();
 const original=page.getByRole('textbox',{name:t('New unit price before VAT','سعر الوحدة الجديد قبل الضريبة'),exact:true});await original.first().fill(ar?'١٠٠.١٢٣٤':'100.1234');await original.first().press('Tab');
 await page.getByRole('button',{name:t('New line','بند جديد'),exact:true}).click();
 const added=page.getByRole('textbox',{name:t('Unit price before VAT','سعر الوحدة قبل الضريبة'),exact:true});await added.fill(ar?'٢٥.٧٥':'25.75');
 await page.getByRole('textbox',{name:t('Description','الوصف'),exact:true}).fill('SYNTHETIC extra work');await page.getByRole('textbox',{name:t('Qty','الكمية'),exact:true}).fill('3.5');await page.getByRole('textbox',{name:t('Unit','الوحدة'),exact:true}).fill('SYNTHETIC unit');
 await page.getByRole('textbox',{name:t('Why the order changes','سبب التغيير'),exact:true}).fill('SYNTHETIC original priced change');
 assert(await original.first().inputValue()==='100.1234',label+': original variation unit price truncated');await checkBasics(page,label+' priced change',width,1);
 await page.getByRole('button',{name:t('Send for approval','إرسال للاعتماد'),exact:true}).click();await page.waitForFunction(()=>window.__procPreview.calls.some(c=>c.name==='order variation_propose'));
 const variation=(await called('order variation_propose'))[0].payload;
 assert(variation.order_id==='o1'&&variation.version===3&&variation.changes[0].unit_price==='100.1234',label+': original order version/price payload changed');
 const extra=variation.changes.find(row=>row.new)?.new;assert(extra?.unit_price==='25.75'&&extra?.qty==='3.5'&&extra?.description==='SYNTHETIC extra work',label+': new variation line changed');
 await page.locator('button[data-result=saved]').waitFor();
 console.log('ok PROC-MONEY-FIELDS-1 '+label+': actual quote, negative adjustment and existing/new variation money controls preserve original raw numeric precision and SDK payloads');
}
async function runOtherPages(page,origin,width,lang){
 const ar=lang==='ar',label=`procurement-sections-${width}-${lang}`;
 for(const frame of ['today','packages','approvals','suppliers'])for(const status of ['ready','empty','failed','loading']){
  await page.setViewportSize({width,height:isPhone(width)?844:900});await page.goto(`${origin}/design-standard-procurement-preview.html?frame=${frame}&lang=${lang}&status=${status}`,{waitUntil:'networkidle'});await page.evaluate(()=>document.fonts.ready);
  if(status==='loading')await page.locator('.standard-loading').first().waitFor();
  else if(status==='failed')await page.getByRole('alert').first().waitFor();
  else if(status==='empty')await page.locator('.standard-state--empty').first().waitFor();
  else if(frame==='today')await page.locator('.proc-std-tile').first().waitFor();
  else if(frame==='packages'||frame==='suppliers')await page.locator('.standard-data-list,.standard-state--empty').first().waitFor();
  else await page.getByRole('heading',{name:ar?'الاعتمادات':'Approvals',exact:true}).waitFor();
  const mains=await page.locator('button[data-tone=main]:visible').count();assert(mains<=1,label+': multiple main actions in '+frame+'/'+status);
  await checkBasics(page,label+' '+frame+'/'+status,width,mains);
  assert(await page.evaluate(()=>window.__procPreview.calls.filter(c=>/^(save|request |package |order )/.test(c.name)).length)===0,label+': section read changed business data');
 }
 console.log('ok PROC-REMAINING-SECTIONS-1 '+label+': actual Today/packages/approvals/suppliers ready/empty/failed/loading, shared controls and no synthetic business writes');
}
let child,browser;
try{
 assert(executablePath,'Browser required for Procurement depth checks');const server=await start();child=server.child;browser=await chromium.launch({executablePath,headless:true});const {page}=await openSteadyPage(browser),outside=[],errors=[];
 page.on('pageerror',error=>errors.push(error.message));await page.route('**/*',route=>{const u=route.request().url();if(!u.startsWith(server.origin+'/')&&!u.startsWith('data:')||new URL(u).pathname.match(/^\/(api|rest)\//)){outside.push(u);return route.abort();}return route.continue();});
 for(const width of [390,1366])for(const lang of ['ar','en']){if(!process.argv.includes('--money-only'))await run(page,server.origin,width,lang);if(!process.argv.includes('--settings-core-only')&&!process.argv.includes('--settings-only'))await runMoney(page,server.origin,width,lang);if(!process.argv.includes('--settings-core-only')&&!process.argv.includes('--settings-only')&&!process.argv.includes('--money-only'))await runOtherPages(page,server.origin,width,lang);}
 assert(!outside.length,'External requests: '+outside.join(', '));assert(!errors.length,'Page errors: '+errors.join(', '));console.log('Procurement depth checks passed for the selected scopes in all four layouts, with no external requests.');
}finally{if(browser)await browser.close();if(child)child.kill('SIGTERM');}

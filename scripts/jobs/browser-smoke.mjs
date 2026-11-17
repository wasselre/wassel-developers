import {chromium}from'/Users/rayyanabanumay/Coding/Projects/Wassel/wassel-developers/node_modules/playwright-core/index.mjs';
import{writeFileSync}from'node:fs';
const out='/Users/rayyanabanumay/Coding/Projects/Wassel/wassel-developers/.git/review-jobs/wassel-jobs/evidence';
const browser=await chromium.launch({headless:true});const context=await browser.newContext();const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));const results=[];
try{
for(const lang of ['ar','en'])for(const width of [390,1024,1440]){
 await page.setViewportSize({width,height:1000});const prefix=lang==='en'?'/en':'';await page.goto('http://localhost:5252'+prefix+'/jobs/real-estate-tech-sales');await page.locator('h1').waitFor();
 const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth);if(overflow)throw new Error(`public ${lang} ${width} overflow`);
 if(await page.locator('form').count()!==1)throw new Error('Missing application');
 if(await page.locator('input[type=file]').count()!==2)throw new Error('Missing upload fields');
 await page.screenshot({path:`${out}/public-${lang}-${width}.png`,fullPage:true});results.push({surface:'public synthetic',lang,width,overflow});
}
await page.goto('http://localhost:5252/en/jobs/real-estate-tech-sales');await page.getByLabel('Full name').fill('Synthetic Applicant');await page.locator('#app-email').fill('candidate@example.invalid');await page.getByLabel('Phone number').fill('+966500000001');
await page.getByLabel('Your sales and business development experience').fill('Synthetic five years of sales experience.');await page.getByLabel(/Your relationships/).fill('Synthetic developer relationships.');await page.getByLabel(/Your experience using digital/).fill('Synthetic software demonstrations.');await page.getByLabel('CV',{exact:false}).setInputFiles({name:'cv.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.7\nSynthetic fixture')});await page.locator('input[name=consent]').check();await page.getByRole('button',{name:'Submit application'}).click();await page.getByText('Application received. Reference: 901',{exact:false}).waitFor();results.push({surface:'public synthetic',application:'receipt shown after mock gateway success'});
for(const width of [390,1024,1440]){
 await page.setViewportSize({width,height:1000});await page.goto('http://localhost:5251/#/jobs');await page.getByRole('heading',{name:'الوظائف',exact:true}).waitFor();await page.getByRole('link',{name:'تعديل',exact:true}).first().click();await page.getByText('تفاصيل الوظيفة',{exact:true}).waitFor();
 const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth);if(overflow)throw new Error(`HQ ${width} overflow`);await page.screenshot({path:`${out}/hq-ar-${width}.png`,fullPage:true});results.push({surface:'HQ synthetic',width,overflow});
}
await page.getByRole('button',{name:'English',exact:true}).click();await page.getByText('Job details',{exact:true}).waitFor();await page.screenshot({path:`${out}/hq-en-1440.png`,fullPage:true});if(errors.length)throw new Error(errors.join('\n'));writeFileSync(`${out}/browser-local.json`,JSON.stringify({label:'Isolated synthetic preview; does not prove production persistence',results,errors},null,2));console.log(JSON.stringify({screens:results.length,errors}));
}finally{await context.close();await browser.close();}

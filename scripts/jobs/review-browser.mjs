// Dedicated recruiting reviewers. No owner login; no customer database; no stored tokens/passwords.
// Environment FLEET_CONTROL_REF and HQ_REVIEW_ORIGIN must explicitly bind this control target.
import {execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {createHmac} from 'node:crypto';
import {createClient} from '@supabase/supabase-js';
import {hostedOrigin} from '../fleet/lib/supabase.mjs';
import {chromium} from '/Users/rayyanabanumay/Coding/Projects/Wassel/wassel-developers/node_modules/playwright-core/index.mjs';
const [role,inputFile,outputFile,shotDir]=process.argv.slice(2);
const roles=['ui','workflow','release'];if(!roles.includes(role))throw Error('Use a dedicated Jobs reviewer role');
const ref=process.env.FLEET_CONTROL_REF,origin=process.env.HQ_REVIEW_ORIGIN;
// The checked-in deployment identity is in docs, separate from client-company defaults.
const binding=JSON.parse(readFileSync(new URL('./review-binding.json',import.meta.url),'utf8'));
if(!ref||ref!==binding.ref||origin!==binding.origin)throw Error('Explicit control-review binding required');
// Control's hosted project is deleted: this reviewer read its keys and signed in there, so it refuses here (hostedOrigin)
// until it is bound to the Dammam stack.
const hosted=hostedOrigin(ref);
const clean=value=>String(value).replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,'[reviewer email]');
const keys=JSON.parse(execFileSync('supabase',['projects','api-keys','--remote='+ref,'--output','json'],{encoding:'utf8',stdio:['ignore','pipe','pipe']}));
const secret=keys.find(k=>k.name==='service_role')?.api_key;const anon=keys.find(k=>k.name==='anon')?.api_key;
if(!secret||!anon)throw Error('Control review credentials unavailable');
const admin=createClient(hosted,secret,{auth:{persistSession:false,autoRefreshToken:false}});
const email=`wassel-jobs-${role}@example.invalid`;
async function user(){const result=await admin.auth.admin.listUsers({page:1,perPage:1000});if(result.error)throw Error('Cannot read reviewer roster');let u=result.data.users.find(u=>u.email===email);if(!u){const created=await admin.auth.admin.createUser({email,email_confirm:true,user_metadata:{purpose:'wassel-jobs-review'}});if(created.error)throw Error('Cannot create dedicated reviewer');u=created.data.user;}return u;}
const u=await user();if(inputFile==='--ensure'){console.log(JSON.stringify({role,id:u.id,email}));process.exit(0);}
const requests=JSON.parse(readFileSync(inputFile,'utf8'));if(!Array.isArray(requests)||requests.length>30)throw Error('Bounded action list required');mkdirSync(shotDir,{recursive:true});
let client,token,factor,browser;const observations=[];
function totp(secret){const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';let bits='';for(const c of secret.replace(/=+$/,''))bits+=alphabet.indexOf(c).toString(2).padStart(5,'0');const key=Buffer.from(bits.match(/.{8}/g).map(b=>parseInt(b,2)));const counter=Buffer.alloc(8);counter.writeBigUInt64BE(BigInt(Math.floor(Date.now()/30000)));const bytes=createHmac('sha1',key).update(counter).digest();const offset=bytes[19]&15;return String((bytes.readUInt32BE(offset)&0x7fffffff)%1000000).padStart(6,'0');}
try{
const live=process.argv.includes('--live');let session;
if(live){
 const old=await admin.auth.admin.mfa.listFactors({userId:u.id});if(old.error)throw Error('Cannot read reviewer factors');for(const f of old.data.factors)await admin.auth.admin.mfa.deleteFactor({userId:u.id,id:f.id});
 const generated=await admin.auth.admin.generateLink({type:'magiclink',email});if(generated.error)throw Error('Cannot mint reviewer session');client=createClient(hosted,anon,{auth:{persistSession:false,autoRefreshToken:false}});
 const verified=await client.auth.verifyOtp({token_hash:generated.data.properties.hashed_token,type:'magiclink'});if(verified.error)throw Error('Cannot verify reviewer session');token=verified.data.session.access_token;
 const enrolled=await client.auth.mfa.enroll({factorType:'totp',friendlyName:'Jobs reviewer temporary'});if(enrolled.error)throw Error('Cannot enroll reviewer second factor');factor=enrolled.data.id;
 const challenged=await client.auth.mfa.challenge({factorId:factor});if(challenged.error)throw Error('Cannot challenge reviewer second factor');
 const confirmed=await client.auth.mfa.verify({factorId:factor,challengeId:challenged.data.id,code:totp(enrolled.data.totp.secret)});if(confirmed.error)throw Error('Cannot verify reviewer second factor');session=(await client.auth.getSession()).data.session;token=session.access_token;
 const me=await client.rpc('hq_me');if(me.error||!me.data?.operator||me.data.aal!=='aal2')throw Error('Dedicated operator readiness failed');observations.push({auth:'dedicated reviewer, active operator, AAL2',permissions:me.data.keys});
}
browser=await chromium.launch({headless:true});const context=await browser.newContext({viewport:{width:1440,height:1000},locale:'en-US',timezoneId:'Asia/Riyadh'});if(session)await context.addInitScript(({origin,key,session})=>{if(location.origin===origin)localStorage.setItem(key,JSON.stringify(session));},{origin,key:`sb-${ref}-auth-token`,session});
const page=await context.newPage();page.on('pageerror',e=>observations.push({pageerror:clean(e.message)}));
for(let i=0;i<requests.length;i++){const a=requests[i];if(a.action==='navigate'){const url=new URL(a.url);if(![origin,'https://wassel.re','https://www.wassel.re','http://localhost:5251','http://localhost:5252'].includes(url.origin))throw Error('Out-of-scope navigation');await page.goto(url.href);}
else if(a.action==='viewport')await page.setViewportSize({width:a.width,height:a.height||1000});
else if(a.action==='click')await page.locator(a.selector).click();else if(a.action==='fill')await page.locator(a.selector).fill(a.value);else if(a.action==='check')await page.locator(a.selector).check();else if(a.action==='press')await page.locator(a.selector).press(a.key);else if(a.action==='upload')await page.locator(a.selector).setInputFiles(a.files);else if(a.action==='wait')await page.locator(a.selector).waitFor({state:'visible',timeout:15000});
else if(a.action==='evaluate'){const value=await page.evaluate(a.script);observations.push({step:i,value:clean(typeof value==='string'?value:JSON.stringify(value)).slice(0,20000)});}
else if(a.action==='text')observations.push({step:i,text:clean(await page.locator(a.selector||'body').innerText()).slice(0,30000)});
else if(a.action==='screenshot'){await page.evaluate(()=>{const walk=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);let n;while(n=walk.nextNode())n.textContent=n.textContent.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,'[reviewer email]');});const path=shotDir+'/'+i+'.png';await page.screenshot({path,fullPage:true});observations.push({step:i,screenshot:path});}
else throw Error('Unsupported browser action');}
observations.push({finalUrl:page.url()});writeFileSync(outputFile,JSON.stringify(observations,null,2));console.log(JSON.stringify({role,outputFile,steps:requests.length}));
}finally{if(browser)await browser.close();if(token)await admin.auth.admin.signOut(token,'global');if(factor)await admin.auth.admin.mfa.deleteFactor({userId:u.id,id:factor});}

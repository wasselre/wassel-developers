import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
const isolation=JSON.parse(readFileSync(new URL('../../config/isolation.json',import.meta.url),'utf8'));
export function phoneOf(raw) {const digits=String(raw).trim().replace(/^\+/,'');if(!/^[1-9][0-9]{7,14}$/.test(digits)) throw new Error('Phone must include country code');return '+'+digits;}
export function validateCloudPhone(c) {
 const phone=c.cloudPhone;
 if(!phone || phone.provider!=='duoplus' || phone.androidVersion!=='15' || phone.appPackage!=='com.whatsapp.w4b' || phone.appName!=='WhatsApp Business') throw new Error('Actual WhatsApp Business app requires a dedicated DuoPlus Android phone');
 if(phone.status==='not_provisioned') {
  if(phone.deviceId!==null || phone.purchase) throw new Error('Unpurchased phone cannot have live device details');
 } else if(['purchased_unconfigured','configured_unregistered','primary_registered'].includes(phone.status)) {
  if(!/^[A-Za-z0-9]{5}$/.test(phone.deviceId ?? '') || !/^[a-f0-9]{32}$/.test(phone.purchase?.orderId ?? '') || phone.purchase?.amountUsd!==2 || phone.purchase?.durationDays!==30 || phone.purchase?.autoRenew!==false) throw new Error('Reviewed dedicated device purchase evidence required');
 } else throw new Error('Phone setup and registration remain unverified');
 if(['configured_unregistered','primary_registered'].includes(phone.status)) {
  if(!/^[A-Za-z0-9]{5}$/.test(phone.proxyId ?? '') || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(phone.proxyPlanId ?? '') || phone.proxyCountry!=='SA' || !/^\d{4}-\d{2}-\d{2}$/.test(phone.proxyConnectionVerifiedOn ?? '')) throw new Error('Dedicated Saudi proxy configuration evidence required');
 } else if(phone.proxyId!==null) throw new Error('Unconfigured phone cannot have a verified proxy');
 if(phone.status==='primary_registered') {
  if(phone.registeredPhone!==c.expectedPhone || !/^\d{4}-\d{2}-\d{2}$/.test(phone.registrationVerifiedOn ?? '') || !String(phone.businessProfileName ?? '').trim()) throw new Error('Exact primary phone and profile verification evidence required');
 } else if(phone.registeredPhone!==null) throw new Error('Phone registration remains unverified');
 if(c.application!=='alkhoyool-os' || c.supabaseProjectRef!==isolation.supabaseProjectRef || c.vercelProjectId!==isolation.vercelProjectId) throw new Error('Independent Alkhoyool resource binding required');
 if(c.expectedPhone!==phoneOf(c.expectedPhone)) throw new Error('Canonical phone required');
 if(c.sessionName!=='alkhoyool_sales' || c.purpose!=='sales' || c.provider!=='waha' || c.engine!=='GOWS' || c.hosting!=='google_compute_engine') throw new Error('Unexpected dedicated Sales gateway');
 if(c.appOrigin!=='https://alkhoyool-os-wassel1.vercel.app') throw new Error('Unexpected application origin');
 for(const flag of ['provisioningEnabled','pairingEnabled','inboundEnabled','sendingEnabled','aiRepliesEnabled']) if(c[flag]!==false) throw new Error('This preparation does not authorize activation');
 if(c.gcpProjectId!==null && (!/^alkhoyool-[a-z0-9-]{1,20}$/.test(c.gcpProjectId))) throw new Error('An explicitly identified independent Alkhoyool cloud project is required');
 if(c.zone!==null && !/^[a-z]+-[a-z]+[0-9]-[a-z]$/.test(c.zone)) throw new Error('Invalid cloud zone');
 if(c.gatewayOrigin!==null) {let u;try {u=new URL(c.gatewayOrigin);}catch {throw new Error('Invalid gateway origin');}if(u.protocol!=='https:' || u.username || u.password || u.port || u.pathname!=='/' || u.search || u.hash || /wassel|localhost|fly\.dev/i.test(u.hostname) || /^[\d.]+$/.test(u.hostname)) throw new Error('Independent HTTPS gateway hostname required');}
 for(const [field,image] of [['wahaImage','devlikeapro/waha'],['httpsProxyImage','caddy']]) if(c[field]!==null && !new RegExp('^'+image+'@sha256:[a-f0-9]{64}$').test(c[field])) throw new Error('Reviewed immutable image digest required');
 return c;
}
export function buildCloudPhonePlan(raw) {
 const c=validateCloudPhone(raw);const pending=['gcpProjectId','zone','gatewayOrigin','wahaImage','httpsProxyImage'].filter(k=>!c[k]);
 return {application:c.application,expectedPhone:c.expectedPhone,cloudPhone:{...c.cloudPhone,primaryAccountPhone:c.expectedPhone,registration:'Verification code received on the existing Saudi number; do not purchase a replacement cloud number'},gatewayHost:{project:c.gcpProjectId,zone:c.zone,vm:'alkhoyool-whatsapp',machineType:'e2-medium',data:'dedicated encrypted persistent disk; snapshot and restore verification before live use'},gateway:{session:c.sessionName,engine:c.engine,origin:c.gatewayOrigin,webhookUrl:c.appOrigin+'/api/webhook/waha',events:['message.any','message.ack','session.status']},registryDraft:{session_name:c.sessionName,expected_phone:c.expectedPhone,purpose:'sales',label_ar:'مبيعات الخيول العربية',label_en:'Alkhoyool Sales',version:0},pairing:{phoneNumber:c.expectedPhone.slice(1),requiresAccountHolder:true,method:'linked_device_qr_or_pairing_code'},status:'prepared_inactive',missingConfiguration:pending,livePrerequisites:['Dedicated DuoPlus Android phone and proxy','WhatsApp Business installation and account-holder verification','Alkhoyool gateway cloud project and billing selection','Cloud sign-in','Reviewed connection capability and integration of original WhatsApp session','Explicit release/activation and identity check','Account-holder WhatsApp linking'],runtimeActivated:false};
}
export function sessionPayload(raw,webhookSecret) {
 const c=validateCloudPhone(raw);if(typeof webhookSecret!=='string'||Buffer.byteLength(webhookSecret)<32||/[\r\n]/.test(webhookSecret)) throw new Error('Fresh independent webhook secret required');
 return {name:c.sessionName,start:false,config:{webhooks:[{url:c.appOrigin+'/api/webhook/waha',events:['message.any','message.ack','session.status'],hmac:{key:webhookSecret},retries:{policy:'exponential',delaySeconds:2,attempts:6}}]}};
}
export function verifyCloudPhoneIdentity(raw,state) {
 const c=validateCloudPhone(raw);
 if(state?.name!==c.sessionName || state?.status!=='WORKING' || typeof state?.me?.id!=='string') return {verified:false,reason:'session_not_ready'};
 const id=state.me.id;const m=id.match(/^([1-9][0-9]{7,14})@(?:c\.us|s\.whatsapp\.net)$/);
 return m && phoneOf(m[1])===c.expectedPhone ? {verified:true,phone:c.expectedPhone} : {verified:false,reason:'paired_phone_mismatch'};
}
if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {const c=JSON.parse(readFileSync(new URL('../../config/whatsapp-cloud-phone.json',import.meta.url),'utf8'));console.log(JSON.stringify(buildCloudPhonePlan(c),null,2));}

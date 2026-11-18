#!/usr/bin/env node
// One company's monitor setup. Dry-run by default; never prints, exports or asks the owner for its generated secret.
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { companiesFrom } from '../fleet/lib/aiBilling.mjs';
import { runSql } from '../fleet/lib/supabase.mjs';
import { vercel } from '../fleet/lib/hosting.mjs';
export class MonitorSetupError extends Error {}
const quote=value=>`'${String(value).replaceAll("'","''")}'`;
export function parseMonitorArgs(args){
  const action=args[0]??'status';if(!['configure','enable','disable','status'].includes(action))throw new MonitorSetupError('Use configure, enable, disable or status.');
  const at=args.indexOf('--slug'),slug=at>=0?args[at+1]:undefined;
  if(!slug||!/^[a-z0-9-]+$/.test(slug))throw new MonitorSetupError('--slug must name exactly one registered company.');
  const accepted=new Set([action,'--slug',slug,'--apply','--stage-enabled','--rotate']);
  if(args.some(value=>!accepted.has(value)))throw new MonitorSetupError('Unknown monitor option.');
  if(action!=='configure'&&(args.includes('--stage-enabled')||args.includes('--rotate')))throw new MonitorSetupError('--stage-enabled and --rotate are configure options.');
  return{action,slug,apply:args.includes('--apply'),stageEnabled:args.includes('--stage-enabled'),rotate:args.includes('--rotate')};
}
function validCompany(company,slug){
  if(company?.slug!==slug||!company.ref||!/^[a-z0-9]+$/.test(company.ref)||!company.hosting)throw new MonitorSetupError('Company project binding is incomplete.');
  const url=new URL(company.origin);
  if(url.protocol!=='https:'||url.origin!==company.origin||url.username||url.password||url.port)throw new MonitorSetupError('Company origin binding is invalid.');
}
function vaultWrite(values){
  return `BEGIN;\n${Object.entries(values).map(([name,value])=>`DELETE FROM vault.secrets WHERE name=${quote(name)}; SELECT vault.create_secret(${quote(value)},${quote(name)},'Ads monitor setup');`).join('\n')}\nCOMMIT;`;
}
export async function runMonitorSetup(args,{companies,sql=runSql,hosting=vercel,fetcher=fetch,random=()=>randomBytes(32).toString('base64url'),manifest=JSON.parse(readFileSync(new URL('../../config/ads-billing.json',import.meta.url),'utf8')),log=console.log}={}){
  const options=parseMonitorArgs(args),rows=companies??companiesFrom(['--slug',options.slug]);
  if(rows.length!==1)throw new MonitorSetupError('Select exactly one company.');const company=rows[0];validCompany(company,options.slug);
  if((options.action==='enable'||options.stageEnabled)&&manifest.monitorEnabled!==true)throw new MonitorSetupError('The reviewed monitor capability is still off. Nothing was enabled.');
  if(!options.apply){log(`DRY RUN ${options.action} for ${company.slug}: verify app/database bindings; manage ADS_MONITOR_SECRET, APP_ADS_MONITOR_ENABLED and the matching Vault settings. No secret or external request created.`);return{applied:false,action:options.action};}
  // Verify both independent identities before even reading the company's Vault.
  const project=await hosting(`/v9/projects/${encodeURIComponent(company.hosting)}`);
  if(project.name!==company.hosting&&project.id!==company.hosting)throw new MonitorSetupError('Hosting project identity does not match the selected company.');
  const settings=await hosting(`/v10/projects/${encodeURIComponent(project.id)}/env`);
  const production=(settings.envs??[]).filter(row=>row.target?.includes('production'));
  if(production.find(row=>row.key==='APP_PROJECT_REF')?.value!==company.ref||production.find(row=>row.key==='APP_ORIGIN')?.value!==company.origin)throw new MonitorSetupError('Hosting and database bindings do not agree. Nothing changed.');
  const read=await sql(company.ref,"SELECT name,decrypted_secret AS value FROM vault.decrypted_secrets WHERE name IN ('ads_monitor_secret','ads_monitor_enabled','app_origin')");
  const current=Object.fromEntries(read.map(row=>[row.name,row.value]));
  if(options.action==='status'){
    const result={applied:false,configured:typeof current.ads_monitor_secret==='string'&&current.ads_monitor_secret.length>=32,scheduled:current.ads_monitor_enabled==='true',originMatches:current.app_origin===company.origin};
    log(JSON.stringify(result));return result;
  }
  if(options.action==='disable'){
    await sql(company.ref,vaultWrite({ads_monitor_enabled:'false'}));
    await hosting(`/v10/projects/${encodeURIComponent(project.id)}/env?upsert=true`,{method:'POST',body:[{key:'APP_ADS_MONITOR_ENABLED',value:'false',type:'plain',target:['production']}]});
    log('Scheduled ad monitoring is disabled. Redeploy to disable authenticated manual ticks too.');return{applied:true,scheduled:false};
  }
  if(options.action==='enable'){
    if(!current.ads_monitor_secret||current.ads_monitor_secret.length<32||current.app_origin!==company.origin)throw new MonitorSetupError('Configure the monitor before enabling it.');
    // A real authenticated tick proves the deployed route, module, binding and secret before cron is enabled.
    let response;try{response=await fetcher(`${company.origin}/api/cron/ads`,{method:'POST',headers:{Authorization:`Bearer ${current.ads_monitor_secret}`,'Content-Type':'application/json'},body:'{}',redirect:'manual',signal:AbortSignal.timeout(55000)});}catch{throw new MonitorSetupError('The deployed monitor check was not confirmed. Scheduling remains off.');}
    if(!response.ok)throw new MonitorSetupError('The deployed monitor is not ready. Deploy the reviewed capability and staged environment before enabling scheduling.');
    const result=await response.json().catch(()=>null);
    if(!Number.isSafeInteger(result?.checked)||!Number.isSafeInteger(result?.failed))throw new MonitorSetupError('The deployed monitor did not return a valid check. Scheduling remains off.');
    await sql(company.ref,vaultWrite({ads_monitor_enabled:'true'}));
    log(`Scheduled monitoring enabled; the first tick checked ${result.checked} accounts with ${result.failed} failures. Failed accounts cannot activate new paid campaigns.`);
    return{applied:true,scheduled:true,checked:result.checked,failed:result.failed};
  }
  if(current.ads_monitor_enabled==='true')throw new MonitorSetupError('Disable scheduled monitoring before configuring or rotating its credential.');
  const secret=!options.rotate&&typeof current.ads_monitor_secret==='string'&&current.ads_monitor_secret.length>=32?current.ads_monitor_secret:random();
  if(secret.length<32)throw new MonitorSetupError('Generated credential did not meet the minimum length.');
  const environment=[{key:'ADS_MONITOR_SECRET',value:secret,type:'encrypted',target:['production']},{key:'APP_ADS_MONITOR_ENABLED',value:options.stageEnabled?'true':'false',type:'plain',target:['production']}];
  await hosting(`/v10/projects/${encodeURIComponent(project.id)}/env?upsert=true`,{method:'POST',body:environment});
  try{await sql(company.ref,vaultWrite({ads_monitor_enabled:'false',ads_monitor_secret:secret,app_origin:company.origin}));}
  catch{
    // A failed write may have committed remotely. Keep both possible Vault states dormant.
    try{await sql(company.ref,vaultWrite({ads_monitor_enabled:'false'}));}catch{/* Explicitly report uncertainty below. */}
    try{await hosting(`/v10/projects/${encodeURIComponent(project.id)}/env?upsert=true`,{method:'POST',body:[{key:'APP_ADS_MONITOR_ENABLED',value:'false',type:'plain',target:['production']}]});}catch{/* No deployment is performed by this command. */}
    throw new MonitorSetupError('Monitor configuration was not confirmed. Scheduling was kept off where possible; re-run configure before enabling. Provider detail redacted.');
  }
  log(`Monitor credentials configured for ${company.slug}. Scheduling remains off. ${options.stageEnabled?'Deploy the staged environment, then run enable --apply.':'The staged runtime switch is also off.'}`);
  return{applied:true,scheduled:false,stagedEnabled:options.stageEnabled};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){runMonitorSetup(process.argv.slice(2)).catch(error=>{console.error(error instanceof MonitorSetupError?error.message:'Ad monitor setup failed. Check the selected company bindings, capability and provider access; no credential is printed.');process.exitCode=1;});}

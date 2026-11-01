// Live read/denial checks for the explicitly inactive deployment. No post or upload.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { execFileSync } from 'node:child_process';
import { deploymentBinding } from '../validate-project-env.mjs';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
const options=process.argv.slice(2);
assert.equal(options.length,6,'Supply --vercel-cli, --deployment and --sha');
const args=Object.fromEntries(Array.from({length:3},(_,i)=>[options[i*2],options[i*2+1]]));
const deployment=deploymentBinding();
assert.equal(args['--deployment'],deployment.appOrigin);
assert.match(args['--sha']??'',/^[a-f0-9]{40}$/);
const binding=JSON.parse(readFileSync(resolve(root,'config/bundle-social.json'),'utf8'));
assert.equal(binding.automaticPublishingEnabled,false);
const pub=parseEnv(readFileSync(resolve(root,'.env.local'),'utf8'));
assert.equal(pub.VITE_SUPABASE_URL,`https://${deployment.supabaseProjectRef}.supabase.co`);
const admin=parseEnv(readFileSync(resolve(root,'../../wassel-developers/.env.foundation'),'utf8'));
assert.ok(admin.APP_ADMIN_EMAIL,'The administrator account is required');
const privateEnv=parseEnv(readFileSync(resolve(root,'.env.instagram-release.local'),'utf8'));
assert.equal(privateEnv.APP_INSTAGRAM_ENABLED,'false');
const curl=(path,authorization,method='GET',payload)=>{
  const config=authorization?`header = ${JSON.stringify('Authorization: Bearer '+authorization)}\n`:'';
  let raw;
  try {raw=execFileSync(process.execPath,[args['--vercel-cli'],'curl',path,'--deployment',args['--deployment'],'--scope','wassel1','--',
    '--silent','--show-error','--max-time','45','--request',method,'--write-out','\n%{http_code}',
    ...(authorization?['--config','-']:[]),...(payload?['--header','Content-Type: application/json','--data',JSON.stringify(payload)]:[])],
    {cwd:root,encoding:'utf8',input:config,stdio:['pipe','pipe','pipe'],timeout:60000});}
  catch {throw Error('Authenticated deployment request failed; captured output withheld');}
  const split=raw.lastIndexOf('\n');
  return {status:Number(raw.slice(split+1).trim()),body:JSON.parse(raw.slice(0,split))};
};
const anonymous=curl('/api/instagram');assert.equal(anonymous.status,401);
assert.equal(curl('/api/cron/instagram','wrong-secret').status,401);
assert.equal(curl('/api/marketing-os').status,503);
assert.equal(curl('/api/maqsam/settings').status,503);
const version=curl('/api/version');assert.equal(version.status,200);assert.equal(version.body.sha,args['--sha'].slice(0,12));
const auth=await fetch(pub.VITE_SUPABASE_URL+'/auth/v1/token?grant_type=password',{method:'POST',
  headers:{apikey:pub.VITE_SUPABASE_ANON_KEY,'Content-Type':'application/json'},
  body:JSON.stringify({email:admin.APP_ADMIN_EMAIL,password:admin.APP_ADMIN_PASSWORD}),redirect:'error'});
assert.ok(auth.ok,'Independent administrator sign-in failed');
const session=await auth.json();
try {
  const status=curl('/api/instagram',session.access_token);
  assert.equal(status.status,200);assert.deepEqual({ready:status.body.ready,connected:status.body.connected},{ready:false,connected:false});
  assert.equal(status.body.handle,process.env.BUNDLE_SOCIAL_INSTAGRAM_HANDLE);
  for(const action of ['schedule','cancel','recheck']) {
    const blocked=curl('/api/instagram',session.access_token,'POST',{action,platform:'instagram'});
    assert.equal(blocked.status,503);assert.equal(blocked.body.ready,false);
  }
  if(privateEnv.CRON_SECRET) assert.equal(curl('/api/cron/instagram',privateEnv.CRON_SECRET).status,503);
  console.log('PASS exact production SHA; administrator sees Instagram inactive; schedule/cancel/recheck cannot execute; cron, anonymous and inherited API boundaries verified. No provider post created.');
} finally {
  await fetch(pub.VITE_SUPABASE_URL+'/auth/v1/logout?scope=local',{method:'POST',headers:{apikey:pub.VITE_SUPABASE_ANON_KEY,Authorization:`Bearer ${session.access_token}`},redirect:'error'});
}

// Disposable identities only. No email, production-user password change or outreach.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { getIndependentServiceClient } from '../_lib/serviceClient.mjs';
import { deploymentBinding } from '../validate-project-env.mjs';
const config = JSON.parse(readFileSync('config/team-invitations.json','utf8'));
const binding = deploymentBinding();
assert.ok(binding.appOrigin,'Set APP_ORIGIN to this company\'s address.');
const url = `https://${binding.supabaseProjectRef}.supabase.co`;
const pat = readFileSync('C:/Users/rayan/.codex/private/supabase-access-token.txt','utf8').trim();
const keyResponse = await fetch(`https://api.supabase.com/v1/projects/${binding.supabaseProjectRef}/api-keys`,{headers:{Authorization:`Bearer ${pat}`},redirect:'error'});
assert.ok(keyResponse.ok,'Independent API keys unavailable');
const keys = await keyResponse.json();
const publicKey = keys.find(key => key.name === 'anon')?.api_key;
const serviceRoleKey = keys.find(key => key.name === 'service_role')?.api_key;
assert.ok(publicKey && serviceRoleKey,'Independent keys missing');
const options = { auth: { persistSession:false, autoRefreshToken:false }, global:{fetch:(input,init)=>fetch(input,{...init,redirect:'error'})} };
const service = getIndependentServiceClient(url,serviceRoleKey,'scripts:team-invitations-qa');
// Public clients use caller permissions; service access stays in its factory.
const client = createClient(url,publicKey,options);
const member = createClient(url,publicKey,options);
const env = parseEnv(readFileSync('C:/Users/rayan/Claude/wassel-developers/.env.foundation','utf8'));
assert.ok(env.APP_ADMIN_EMAIL,'The administrator account is required');
const login = await client.auth.signInWithPassword({email:env.APP_ADMIN_EMAIL,password:env.APP_ADMIN_PASSWORD});
assert.ok(!login.error,'Independent administrator login failed');
const adminToken=login.data.session.access_token;
const id=randomUUID(), email=`invitation-qa-${id}@example.invalid`;
let authId, memberToken;
const request = async(token,payload={email})=> {
  const response=await fetch(url+'/functions/v1/invite-user',{method:'POST',redirect:'error',
    headers:{apikey:publicKey,Origin:binding.appOrigin,'Content-Type':'application/json',...(token?{Authorization:`Bearer ${token}`}:{})},
    body:JSON.stringify({delivery:'copy_link',...payload})});
  return {status:response.status,body:await response.json(),headers:response.headers};
};
try {
  const publicVersion = await fetch(binding.appOrigin + '/api/version', {redirect:'error'});
  assert.ok(publicVersion.ok && publicVersion.headers.get('content-type')?.includes('application/json'), 'Invitees must reach public production without Vercel authentication');
  for (const origin of config.allowedOrigins) {
    const preflight = await fetch(url + '/functions/v1/invite-user', {method:'OPTIONS',headers:{Origin:origin},redirect:'error'});
    assert.equal(preflight.status,204); assert.equal(preflight.headers.get('access-control-allow-origin'),origin);
  }
  assert.equal((await request(null)).status,401,'Anonymous invite must fail');
  assert.equal((await request(adminToken,{email:'not-provisioned@example.invalid'})).status,409,'Unprovisioned invite must fail');
  const insert=await service.from('users').insert({id,email,name_ar:'اختبار دعوة مؤقت',name_en:'Disposable invitation QA',profile_id:'b303acd7-eaea-47f2-a9b7-404d3dc79ea8',role_assignments:[],is_active:true});
  assert.ok(!insert.error,'Disposable roster insert failed');
  const invited=await request(adminToken); assert.equal(invited.status,200,'Administrator link creation failed');
  assert.equal(invited.body.delivery,'copy_link'); assert.equal(invited.headers.get('cache-control'),'no-store');
  authId=invited.body.auth_uid;
  const link=new URL(invited.body.invitation_url); assert.equal(link.origin,url); assert.equal(link.searchParams.get('redirect_to'),binding.appOrigin+config.redirectPath);
  const bound=await service.from('users').select('auth_uid').eq('id',id).single(); assert.equal(bound.data.auth_uid,authId);
  const verified=await member.auth.verifyOtp({token_hash:link.searchParams.get('token'),type:link.searchParams.get('type')});
  assert.ok(!verified.error && verified.data.session,'Invitation acceptance failed'); memberToken=verified.data.session.access_token;
  const identity=await member.from('users').select('id'); assert.ok(!identity.error); assert.deepEqual(identity.data,[{id}]);
  const profile=await member.from('profiles').select('id'); assert.ok(!profile.error); assert.deepEqual(profile.data,[{id:'b303acd7-eaea-47f2-a9b7-404d3dc79ea8'}]);
  for(const table of ['models','roles','model_groups']) {const r=await member.from(table).select('id'); assert.ok(!r.error && r.data.length>0,`Member ${table} bootstrap failed`);}
  const records=await member.from('records').select('id'); assert.ok(!records.error,`Record query failed: ${records.error?.code}: ${records.error?.message}`); assert.equal(records.data.length,0,'Invitation must not grant business data');
  assert.equal((await request(memberToken)).status,403,'Member invite must fail');
  const escalation=await member.from('users').update({profile_id:'ed8349bc-e083-46cb-9bcb-34727fb7fb78'}).eq('id',id).select('id'); assert.ok(escalation.error || escalation.data.length===0,'Member profile escalation succeeded');
  const recovery=await request(adminToken); assert.equal(recovery.status,200,'Existing-account link regeneration failed'); assert.equal(new URL(recovery.body.invitation_url).searchParams.get('type'),'recovery');
  await service.from('users').update({auth_uid:null}).eq('id',id);
  const repaired=await request(adminToken); assert.equal(repaired.status,200,'Existing unbound login invitation failed'); assert.equal(repaired.body.auth_uid,authId);
  const replay=await member.auth.verifyOtp({token_hash:link.searchParams.get('token'),type:'invite'}); assert.ok(replay.error,'Invitation link replay succeeded');
  await service.from('users').update({is_active:false}).eq('id',id);
  assert.equal((await request(adminToken)).status,409,'Inactive target invite must fail');
  const inactive=await member.from('models').select('id'); assert.ok(!inactive.error); assert.equal(inactive.data.length,0,'Inactive member retains bootstrap access');
  console.log('PASS live administrator/anonymous/member gates; invite generated without email; Auth UID bound; single-use acceptance; own identity/profile/config; no business access or escalation; recovery regeneration; inactive revocation.');
} finally {
  await member.auth.signOut({scope:'global'});
  // If link generation failed before returning, recover only this fixture identity.
  if(!authId) { const roster=await service.from('users').select('auth_uid').eq('id',id).maybeSingle(); authId=roster.data?.auth_uid; }
  if(authId) {const removed=await service.auth.admin.deleteUser(authId); assert.ok(!removed.error,'Fixture Auth cleanup failed');}
  const removed=await service.from('users').delete().eq('id',id); assert.ok(!removed.error,'Fixture roster cleanup failed');
  const left=await service.from('users').select('id').eq('id',id); assert.equal(left.data.length,0);
  await client.auth.signOut({scope:'local'});
  console.log('PASS fixture Auth, sessions and roster cleaned up; administrator password unchanged.');
}

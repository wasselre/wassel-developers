// A disposable authenticated upload, real AI, database matching and record link.
// Requires our release lock. Uses only the independent Alkhoyool project.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const root=execFileSync('git',['rev-parse','--show-toplevel'],{encoding:'utf8'}).trim();
const branch=execFileSync('git',['branch','--show-current'],{encoding:'utf8'}).trim();
const owner=JSON.parse(readFileSync(resolve(root,'../../alkhoyool-sessions/.release.lock/owner.json')));
assert.equal(owner.branch,branch);assert.equal(resolve(owner.worktree).toLowerCase(),resolve(root).toLowerCase());
const require=createRequire(resolve(root,'worker/package.json'));
const {createClient}=require('@supabase/supabase-js');
const sharp=require('sharp');
const config=JSON.parse(readFileSync(resolve(root,'config/isolation.json')));
assert.equal(config.supabaseProjectRef,'bcarvwvdwybriatohjoz');
const env=parseEnv(readFileSync(resolve(root,'.env.file-ai.local'),'utf8'));
const publicEnv=parseEnv(readFileSync(resolve(root,'.env.local'),'utf8'));
const base=`https://${config.supabaseProjectRef}.supabase.co`;
assert.equal(env.SUPABASE_URL,base);assert.equal(publicEnv.VITE_SUPABASE_URL,base);
const claims=JSON.parse(Buffer.from(env.SUPABASE_SERVICE_ROLE_KEY.split('.')[1],'base64url'));
assert.equal(claims.ref,config.supabaseProjectRef);assert.equal(claims.role,'service_role');
const serviceHeaders={apikey:env.SUPABASE_SERVICE_ROLE_KEY,Authorization:`Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`};
const request=async(path,init={},headers=serviceHeaders)=>{
 const response=await fetch(base+path,{...init,headers:{...headers,'content-type':'application/json',...init.headers},signal:AbortSignal.timeout(30000),redirect:'error'});
 if(!response.ok) throw Error(`Alkhoyool ${path.split('?')[0]} returned ${response.status}`);
 const content=await response.text();return content?JSON.parse(content):null;
};
const credentialFile=readFileSync('C:/Users/rayan/Claude/alkhoyool-schema-review/Administrator access.txt','utf8');
const email=credentialFile.match(/^Email: (.+)$/m)?.[1].trim();
const password=credentialFile.match(/^Temporary password: (.+)$/m)?.[1].trim();
assert.ok(email && password,'Independent administrator credentials missing');
const authHeaders={apikey:publicEnv.VITE_SUPABASE_ANON_KEY};
let authToken,appUser,fileIds=[],recordIds=[],paths=[];
const projectLabel=`Alkhoyool QA Project ${Date.now().toString().slice(-7)}`;
const fixtureMarker=crypto.randomUUID();
const checked=(r,label)=>{if(r.error) throw Error(`${label}: ${r.error.code??r.error.status??'error'}`);return r.data;};
try {
 const auth=await request('/auth/v1/token?grant_type=password',{method:'POST',body:JSON.stringify({email,password})},authHeaders);
 authToken=auth.access_token;
 const headers={apikey:publicEnv.VITE_SUPABASE_ANON_KEY,Authorization:`Bearer ${authToken}`};
 const user=await request('/rest/v1/users?select=id&email=eq.'+encodeURIComponent(email),{},headers);
 assert.equal(user.length,1);appUser=user[0].id;
 const models=await request('/rest/v1/models?select=id&name=eq.all_projects',{},headers);
 assert.equal(models.length,1);const model=models[0].id;
 const sb=createClient(base,publicEnv.VITE_SUPABASE_ANON_KEY,{auth:{persistSession:false},global:{headers:{Authorization:`Bearer ${authToken}`}}});
 const insertRecord=async(label)=>{
   const id=crypto.randomUUID();
   await request('/rest/v1/records',{method:'POST',body:JSON.stringify({id,model_id:model,data:{project_name:label,_file_ai_fixture:fixtureMarker}})});
   recordIds.push(id);return id;
 };
 const project=await insertRecord(projectLabel);
 const upload=async()=>{
  const id=crypto.randomUUID(),path=`${auth.user.id}/${id}.png`;
  const image=await sharp(Buffer.from(`<svg width="1100" height="700" xmlns="http://www.w3.org/2000/svg"><rect width="1100" height="700" fill="white"/><text x="40" y="80" font-family="Arial" font-size="42" fill="black">Project Name: ${projectLabel}</text><text x="40" y="145" font-family="Arial" font-size="30">Residential Development - Synthetic Verification</text><rect x="150" y="250" width="700" height="350" fill="#e4d9c6"/><rect x="230" y="320" width="120" height="120" fill="#7a9ca9"/><rect x="630" y="320" width="120" height="120" fill="#7a9ca9"/><rect x="445" y="400" width="120" height="200" fill="#80664f"/></svg>`)).png().toBuffer();
  checked(await sb.storage.from('wassel-files').upload(path,image,{contentType:'image/png',upsert:false}),'private upload');paths.push(path);
  const row=checked(await sb.from('files').insert({id,uploaded_by_user_id:appUser,original_name:`file-ai-synthetic-${id}.png`,mime_type:'image/png',size_bytes:image.length,storage_bucket:'wassel-files',storage_path:path,kind:'image',width_px:1100,height_px:700}).select('id').single(),'authenticated files insert');
  assert.equal(row.id,id);fileIds.push(id);
  return id;
 };
 const waitFor=async(id)=>{
  const deadline=Date.now()+180000;
  while(Date.now()<deadline){
   const jobs=await request('/rest/v1/file_enrichment_jobs?select=id,status&file_id=eq.'+id);
   assert.equal(jobs.length,1,'upload must enqueue exactly one job');
   if(jobs[0].status==='failed') throw Error('Uploaded fixture enrichment failed');
   if(jobs[0].status==='completed') return;
   await sleep(3000);
  }
  throw Error('Uploaded fixture enrichment did not finish within three minutes');
 };
 const one=await upload();await waitFor(one);
 const links=await request('/rest/v1/document_links?select=record_id&file_id=eq.'+one,{},headers);
 assert.equal(links.length,1,'single matching project must be linked automatically');assert.equal(links[0].record_id,project);
 const metadata=await request('/rest/v1/files?select=ai_description,primary_category,asset_nature&id=eq.'+one,{},headers);
 assert.ok(metadata[0].ai_description);assert.ok(metadata[0].primary_category);assert.ok(metadata[0].asset_nature);
 const peek=checked(await sb.rpc('file_enrichment_peek',{p_file_ids:[one]}),'authenticated enrichment peek');assert.equal(peek[0].status,'completed');
 console.log('PASS: authenticated private upload -> automatic queue -> real Haiku analysis -> expected project record linked, without manual enqueue/linking.');
 await insertRecord(projectLabel);
 const ambiguous=await upload();await waitFor(ambiguous);
 assert.equal((await request('/rest/v1/document_links?select=record_id&file_id=eq.'+ambiguous,{},headers)).length,0,'duplicate project names remain unlinked');
 const staged=await request('/rest/v1/files?select=ai_suggestions&id=eq.'+ambiguous,{},headers);
 assert.equal(staged[0].ai_suggestions.links.filter(x=>x.model_name==='all_projects').length,2);
 console.log('PASS: real ambiguous project match stays unlinked with two staged suggestions.');
 writeFileSync(resolve(root,'.env.file-ai-verification.json'),JSON.stringify({verifiedAt:new Date().toISOString(),project:config.supabaseProjectRef,authenticatedUpload:true,automaticQueue:true,realHaikuAnalysis:true,automaticExpectedProjectLink:true,ambiguousMatchStaged:true},null,2));
} catch(e) {console.error(`Live verification failed: ${e.message}`);process.exitCode=1;}
finally {
 let cleanupFailed=false;
 for(const id of fileIds) try {await request('/rest/v1/files?id=eq.'+id,{method:'DELETE'});}catch{cleanupFailed=true;}
 for(const path of paths) try {await request('/storage/v1/object/wassel-files',{method:'DELETE',body:JSON.stringify({prefixes:[path]})});}catch{cleanupFailed=true;}
 for(const id of recordIds) try {await request('/rest/v1/records?id=eq.'+id,{method:'DELETE'});}catch{cleanupFailed=true;}
 if(authToken) try {await request('/auth/v1/logout?scope=local',{method:'POST'}, {apikey:publicEnv.VITE_SUPABASE_ANON_KEY,Authorization:`Bearer ${authToken}`});}catch{cleanupFailed=true;}
 for(const id of fileIds) if((await request('/rest/v1/files?select=id&id=eq.'+id)).length) cleanupFailed=true;
 for(const id of recordIds) if((await request('/rest/v1/records?select=id&id=eq.'+id)).length) cleanupFailed=true;
 if(cleanupFailed){console.error('Fixture cleanup needs attention');process.exitCode=1;}
 else console.log('PASS: disposable fixture rows removed; storage deletion confirmed by API; verification session signed out.');
}

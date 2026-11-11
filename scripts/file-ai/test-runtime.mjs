import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateFileAiEnvironment, fileAiFetch } from '../../worker/src/fileAi/capability.ts';
import { withPrivateAudio } from '../../worker/src/fileAi/privateAudio.ts';
import { deploymentBinding } from '../validate-project-env.mjs';

const profile=JSON.parse(readFileSync(new URL('../../config/file-ai.json',import.meta.url)));
const isolation = deploymentBinding({ APP_PROJECT_REF: 'faketestproject00000' });
const claims={ref:isolation.supabaseProjectRef,role:'service_role'};
const env={APP_PROJECT_REF:claims.ref,SUPABASE_URL:`https://${claims.ref}.supabase.co`,SUPABASE_SERVICE_ROLE_KEY:`test.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.test`,APP_ANTHROPIC_API_KEY:'test',FAL_KEY:'test'};
assert.equal(validateFileAiEnvironment(env,profile,isolation).SUPABASE_URL,env.SUPABASE_URL);
assert.equal(validateFileAiEnvironment({...env,APP_ANTHROPIC_API_KEY:'',ANTHROPIC_API_KEY:'legacy'},profile,isolation).SUPABASE_URL,env.SUPABASE_URL);
for(const change of [{SUPABASE_URL:'https://different.supabase.co'},{SUPABASE_URL:env.SUPABASE_URL+'/'},{FAL_BASE_URL:'https://different.example'},{APP_ANTHROPIC_API_KEY:''}])
  assert.throws(()=>validateFileAiEnvironment({...env,...change},profile,isolation));
assert.throws(()=>validateFileAiEnvironment(env,{...profile,activation:{...profile.activation,enabled:false}},isolation));
const guarded=fileAiFetch(async (_input,init)=>{assert.equal(init.redirect,'error');return new Response('ok');},env.SUPABASE_URL);
await guarded('https://queue.fal.run/fal-ai/wizper');
assert.throws(()=>guarded('https://different.supabase.co/rest/v1/files'));
assert.throws(()=>guarded('https://user:secret@api.anthropic.com/v1/messages'));
let removed=0,paths=[];
const bucket={upload:async(path)=>{paths.push(path);return{error:null};},createSignedUrl:async()=>({data:{signedUrl:'https://private.example/signed'},error:null}),remove:async(p)=>{assert.deepEqual(p,[paths.at(-1)]);removed++;return{error:null};}};
const sb={storage:{from:(name)=>{assert.equal(name,'marketing-assets');return bucket;}}};
assert.equal(await withPrivateAudio(sb,Buffer.from('synthetic'),async url=>{assert.equal(url,'https://private.example/signed');return'ok';}),'ok');
await assert.rejects(withPrivateAudio(sb,Buffer.from('synthetic'),async()=>{throw Error('provider failure');}),/provider failure/);
assert.equal(removed,2);assert.equal(new Set(paths).size,2);assert.ok(paths.every(p=>p.startsWith('file-ai/tmp/')));
console.log('PASS file-AI boundaries and private audio cleanup on success and failure.');

// Independent Fly worker only. Provider/database values go through stdin.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { execFileSync, spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { deploymentBinding } from '../validate-project-env.mjs';

const root=execFileSync('git',['rev-parse','--show-toplevel'],{encoding:'utf8'}).trim();
const branch=execFileSync('git',['branch','--show-current'],{encoding:'utf8'}).trim();
const sha=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
const owner=JSON.parse(readFileSync(resolve(root,'../../app-sessions/.release.lock/owner.json'),'utf8'));
assert.equal(owner.branch,branch);assert.equal(resolve(owner.worktree).toLowerCase(),resolve(root).toLowerCase());
assert.equal(execFileSync('git',['status','--porcelain'],{encoding:'utf8'}).trim(),'','Commit reviewed changes before deploying');
const config = deploymentBinding();
assert.equal(config.application,'wassel-developers');
const flyConfig=resolve(root,'infra/file-ai/fly.toml');
assert.match(readFileSync(flyConfig,'utf8'),/^app = 'app-file-ai'$/m);
const local=resolve(root,'.env.file-ai.local');
execFileSync('git',['check-ignore','--quiet',local]);
const env=parseEnv(readFileSync(local,'utf8'));
assert.equal(env.APP_PROJECT_REF,config.supabaseProjectRef);
assert.equal(env.SUPABASE_URL,`https://${config.supabaseProjectRef}.supabase.co`);
const claims=JSON.parse(Buffer.from(env.SUPABASE_SERVICE_ROLE_KEY.split('.')[1],'base64url'));
assert.equal(claims.ref,config.supabaseProjectRef);assert.equal(claims.role,'service_role');
const values={...env,ANTHROPIC_API_KEY:env.APP_ANTHROPIC_API_KEY||env.ANTHROPIC_API_KEY};
const names=['APP_PROJECT_REF','SUPABASE_URL','SUPABASE_SERVICE_ROLE_KEY','ANTHROPIC_API_KEY','FAL_KEY'];
for(const name of names) assert.ok(values[name]);
const safe=s=>names.reduce((text,n)=>text.replaceAll(values[n],'[redacted]'),String(s));
const run=(args,input)=>{
 const result=spawnSync('fly',args,{cwd:root,encoding:'utf8',input,maxBuffer:10*1024*1024});
 if(result.stdout) process.stdout.write(safe(result.stdout));
 if(result.stderr) process.stderr.write(safe(result.stderr));
 if(result.status!==0) throw Error(`Fly command failed (${result.status ?? 'unavailable'}); release lock retained`);
};
if(process.argv.includes('--create')) run(['apps','create','app-file-ai','--org','personal','--yes','--json']);
else {
 run(['secrets','import','--app','app-file-ai','--config',flyConfig,'--stage'],names.map(n=>`${n}=${values[n]}`).join('\n')+'\n');
 run(['deploy',root,'--app','app-file-ai','--config',flyConfig,
  '--dockerfile',resolve(root,'infra/file-ai/Dockerfile'),'--ignorefile',resolve(root,'infra/file-ai/.dockerignore'),
  '--remote-only','--ha=false','--strategy','rolling','--build-arg',`RELEASE_SHA=${sha}`,'--wait-timeout','10m']);
}

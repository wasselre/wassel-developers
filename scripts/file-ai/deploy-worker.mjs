// Independent Fly worker only. Provider/database values go through stdin.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { execFileSync, spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

const root=execFileSync('git',['rev-parse','--show-toplevel'],{encoding:'utf8'}).trim();
const branch=execFileSync('git',['branch','--show-current'],{encoding:'utf8'}).trim();
const sha=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
const owner=JSON.parse(readFileSync(resolve(root,'../../alkhoyool-sessions/.release.lock/owner.json'),'utf8'));
assert.equal(owner.branch,branch);assert.equal(resolve(owner.worktree).toLowerCase(),resolve(root).toLowerCase());
assert.equal(execFileSync('git',['status','--porcelain'],{encoding:'utf8'}).trim(),'','Commit reviewed changes before deploying');
const config=JSON.parse(readFileSync(resolve(root,'config/isolation.json'),'utf8'));
assert.equal(config.application,'alkhoyool-os');assert.equal(config.supabaseProjectRef,'bcarvwvdwybriatohjoz');
const flyConfig=resolve(root,'infra/file-ai/fly.toml');
assert.match(readFileSync(flyConfig,'utf8'),/^app = 'alkhoyool-file-ai'$/m);
const local=resolve(root,'.env.file-ai.local');
execFileSync('git',['check-ignore','--quiet',local]);
const env=parseEnv(readFileSync(local,'utf8'));
assert.equal(env.SUPABASE_URL,`https://${config.supabaseProjectRef}.supabase.co`);
const claims=JSON.parse(Buffer.from(env.SUPABASE_SERVICE_ROLE_KEY.split('.')[1],'base64url'));
assert.equal(claims.ref,config.supabaseProjectRef);assert.equal(claims.role,'service_role');
const names=['SUPABASE_URL','SUPABASE_SERVICE_ROLE_KEY','ANTHROPIC_API_KEY','FAL_KEY'];
for(const name of names) assert.ok(env[name]);
const safe=s=>names.reduce((text,n)=>text.replaceAll(env[n],'[redacted]'),String(s));
const run=(args,input)=>{
 const result=spawnSync('fly',args,{cwd:root,encoding:'utf8',input,maxBuffer:10*1024*1024});
 if(result.stdout) process.stdout.write(safe(result.stdout));
 if(result.stderr) process.stderr.write(safe(result.stderr));
 if(result.status!==0) throw Error(`Fly command failed (${result.status ?? 'unavailable'}); release lock retained`);
};
if(process.argv.includes('--create')) run(['apps','create','alkhoyool-file-ai','--org','personal','--yes','--json']);
else {
 run(['secrets','import','--app','alkhoyool-file-ai','--config',flyConfig,'--stage'],names.map(n=>`${n}=${env[n]}`).join('\n')+'\n');
 run(['deploy',root,'--app','alkhoyool-file-ai','--config',flyConfig,
  '--dockerfile',resolve(root,'infra/file-ai/Dockerfile'),'--ignorefile',resolve(root,'infra/file-ai/.dockerignore'),
  '--remote-only','--ha=false','--strategy','rolling','--build-arg',`RELEASE_SHA=${sha}`,'--wait-timeout','10m']);
}

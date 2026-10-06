// Independent inactive release checks/provisioning. Never creates a provider post.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { homedir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { parseEnv } from 'node:util';
const [mode,...options]=process.argv.slice(2);
assert.ok(['--dry-run','--verify','--provision'].includes(mode),'Choose --dry-run, --verify or --provision');
assert.equal(options.length%2,0);
const args=Object.fromEntries(Array.from({length:options.length/2},(_,i)=>[options[i*2],options[i*2+1]]));
const git=(...args)=>execFileSync('git',args,{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
const root=realpathSync(git('rev-parse','--show-toplevel'));
const common=realpathSync(resolve(root,git('rev-parse','--git-common-dir')));
const owner=JSON.parse(readFileSync(resolve(dirname(dirname(common)),'alkhoyool-sessions/.release.lock/owner.json'),'utf8'));
assert.equal(realpathSync(owner.worktree).toLowerCase(),root.toLowerCase(),'Another worktree owns release');
assert.equal(owner.branch,git('branch','--show-current'),'Another branch owns release');
const isolation=JSON.parse(readFileSync(resolve(root,'config/isolation.json'),'utf8'));
const binding=JSON.parse(readFileSync(resolve(root,'config/bundle-social.json'),'utf8'));
assert.equal(isolation.application,'alkhoyool-os');
assert.equal(isolation.supabaseProjectRef,'bcarvwvdwybriatohjoz');
assert.equal(isolation.vercelProjectId,'prj_3JCxT3zGMQ1nKh955sobce5A2HAx');
assert.equal(isolation.externalActionsEnabled,false);assert.equal(isolation.workersEnabled,false);
assert.equal(binding.automaticPublishingEnabled,false,'This helper ships only inactive Instagram');
assert.deepEqual(JSON.parse(readFileSync(resolve(root,'vercel.json'),'utf8')).crons,[]);
const token=readFileSync(args['--token-file']??resolve(homedir(),'.codex/private/supabase-access-token.txt'),'utf8').trim();
async function management(path,body) {
  const response=await fetch(`https://api.supabase.com/v1/projects/${isolation.supabaseProjectRef}/${path}`,{
    method:body?'POST':'GET',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},
    body:body?JSON.stringify(body):undefined,redirect:'error',signal:AbortSignal.timeout(60000)});
  if (!response.ok) {
    // SQL diagnostics contain only our synthetic fixture; never print API keys or bodies.
    if(path==='database/query') {
      const error=await response.json().catch(()=>({}));
      console.error('SQL diagnostic:',String(error.message??'Query failed').slice(0,1800));
    }
    throw Error(`Independent management request failed (${response.status})`);
  }
  return response.json();
}
const migration=readdirSync(resolve(root,'supabase/migrations')).filter(n=>/^\d{14}_alkhoyool_instagram_publishing\.sql$/.test(n));
assert.equal(migration.length,1,'Expected one reviewed Instagram migration');
const sql=readFileSync(resolve(root,'supabase/migrations',migration[0]),'utf8');
const query=(query,read_only=false)=>management('database/query',{query,read_only});
if(mode==='--provision') {
  assert.ok(args['--vercel-cli'],'Supply the installed Vercel CLI entrypoint');
  const team='team_3UCVfsGz7gmIizM7AsVfczzW';
  const api=(path,body)=>{
    try {return JSON.parse(execFileSync(process.execPath,[args['--vercel-cli'],'api',path,
      ...(body?['--method','POST','--input','-']:[]),'--raw','--non-interactive'],{
      cwd:root,encoding:'utf8',input:body?JSON.stringify(body):undefined,
      stdio:['pipe','pipe','pipe'],timeout:60000}));}
    catch {throw Error('Bound Vercel request failed; captured output withheld');}
  };
  const project=api(`/v9/projects/${isolation.vercelProjectId}?teamId=${team}`);
  assert.equal(project.id,isolation.vercelProjectId);
  const metadata=api(`/v10/projects/${project.id}/env?teamId=${team}`).envs;
  const production=metadata.filter(e=>e.target?.includes('production')&&!e.gitBranch&&!e.customEnvironmentIds?.length);
  for(const name of ['BUNDLE_SOCIAL_API_KEY','BUNDLE_SOCIAL_TEAM_ID','SUPABASE_URL','SUPABASE_ANON_KEY']) {
    assert.equal(production.filter(e=>e.key===name).length,1,`Expected existing ${name}`);
  }
  const keys=await management('api-keys');
  const service=keys.find(k=>k.name==='service_role')?.api_key;
  assert.equal(typeof service,'string','Independent service key unavailable');
  const claims=JSON.parse(Buffer.from(service.split('.')[1],'base64url').toString());
  assert.equal(claims.ref,isolation.supabaseProjectRef);assert.equal(claims.role,'service_role');
  const settings=[{key:'ALKHOYOOL_INSTAGRAM_ENABLED',value:'false',type:'encrypted',target:['production']}];
  if(!production.some(e=>e.key==='SUPABASE_SERVICE_ROLE_KEY')) settings.push({key:'SUPABASE_SERVICE_ROLE_KEY',value:service,type:'sensitive',target:['production']});
  const privatePath=resolve(root,'.env.instagram-release.local');
  const previous=existsSync(privatePath)?parseEnv(readFileSync(privatePath,'utf8')):{};
  if(!production.some(e=>e.key==='CRON_SECRET')) settings.push({key:'CRON_SECRET',value:previous.CRON_SECRET?.length>=32?previous.CRON_SECRET:randomBytes(32).toString('hex'),type:'sensitive',target:['production']});
  git('check-ignore','--quiet',privatePath);
  const retained={...previous,...Object.fromEntries(settings.map(e=>[e.key,e.value]))};
  writeFileSync(privatePath,Object.entries(retained).map(([key,value])=>`${key}=${JSON.stringify(value)}`).join('\n')+'\n',{mode:0o600});
  // The CLI's request transport serializes JSON objects correctly; avoid array bodies.
  for(const setting of settings) {
    const result=api(`/v10/projects/${project.id}/env?teamId=${team}&upsert=true`,setting);
    assert.ok(!result.error && !(result.errors?.length) && !(result.failed?.length),'Vercel rejected a server setting');
  }
  const updated=api(`/v10/projects/${project.id}/env?teamId=${team}`).envs
    .filter(e=>e.target?.includes('production')&&!e.gitBranch&&!e.customEnvironmentIds?.length);
  for(const name of ['ALKHOYOOL_INSTAGRAM_ENABLED','SUPABASE_SERVICE_ROLE_KEY','CRON_SECRET']) {
    assert.equal(updated.filter(e=>e.key===name).length,1,`Production setting ${name} not verified`);
  }
  const flag=updated.find(e=>e.key==='ALKHOYOOL_INSTAGRAM_ENABLED');
  assert.match(flag.id,/^[A-Za-z0-9_-]+$/);
  assert.equal(api(`/v1/projects/${project.id}/env/${flag.id}?teamId=${team}`).value,'false','Production posting flag must be false');
  console.log('Staged independent production-only server settings with Instagram flag false. No scheduled cron or provider call.');
} else {
  const history=await query("SELECT version,name,statements FROM supabase_migrations.schema_migrations ORDER BY version",true);
  const applied=history.find(m=>m.name==='alkhoyool_instagram_publishing');
  assert.equal(Boolean(applied),mode==='--verify',mode==='--verify'?'Instagram migration absent':'Instagram already applied; do not repeat');
  if(applied) {
    assert.equal(applied.version,migration[0].slice(0,14),'Reconcile the actual migration filename first');
    assert.equal(applied.statements.join('\n').trim(),sql.trim(),'Applied migration SQL differs from reviewed source');
  }
  const stripTransaction=s=>s.replace(/^BEGIN;\s*/m,'').replace(/^ROLLBACK;\s*/m,'');
  const smoke=stripTransaction(readFileSync(resolve(root,'scripts/verify-instagram.sql'),'utf8'));
  // Include existing file-AI and marketing regression fixtures in the same rollback.
  const fileAi=stripTransaction(readFileSync(resolve(root,'scripts/verify-file-ai.sql'),'utf8'));
  const marketing=stripTransaction(readFileSync(resolve(root,'scripts/verify-marketing-workspace.sql'),'utf8'));
  const reset="RESET ROLE; SET CONSTRAINTS ALL DEFERRED; SELECT set_config('request.jwt.claim.sub','',true),set_config('request.jwt.sub','',true),set_config('request.jwt.claims','{}',true);";
  await query(`BEGIN; SET LOCAL statement_timeout='45s'; ${mode==='--dry-run'?sql:''}\n${smoke}\n${reset}\n${fileAi}\n${reset}\n${marketing}\nROLLBACK; SELECT 'Instagram, file-AI and marketing rollback checks passed' AS verification;`);
  const state=await query("SELECT to_regclass('public.alkhoyool_instagram_jobs') IS NOT NULL AS installed, (SELECT tgenabled FROM pg_trigger WHERE tgrelid='public.files'::regclass AND tgname='files_enqueue_enrichment') AS upload_trigger, (SELECT is_enabled FROM public.file_enrichment_settings WHERE id) AS file_ai_enabled",true);
  assert.equal(state[0].installed,mode==='--verify');
  assert.equal(state[0].upload_trigger,'O');assert.equal(state[0].file_ai_enabled,true);
  console.log(`PASS ${mode}: real foundation/role/guard/queue/file-AI/marketing checks, all fixtures rolled back; existing file AI remains enabled.`);
}

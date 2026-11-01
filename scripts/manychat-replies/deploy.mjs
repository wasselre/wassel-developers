import { mkdtempSync, mkdirSync, copyFileSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';

// Stage only reviewed sender code. Monorepo env files and archives never enter
// the Docker upload, including on Windows flyctl versions ignoring ignorefile.
const root=fileURLToPath(new URL('../../',import.meta.url));
const args=process.argv.slice(2);
if(args.some(arg=>arg!=='--build-only'))throw Error('Only --build-only is supported.');
const config=JSON.parse(readFileSync(join(root,'config/manychat-replies.json'),'utf8'));
if(config.application!=='wassel-developers'||config.supabaseProjectRef!=='bcarvwvdwybriatohjoz'||config.accountId!=='1569714'||config.senderEnabled!==true)throw Error('Independent sender binding mismatch.');
if(execFileSync('git',['status','--porcelain'],{cwd:root,encoding:'utf8'}).trim())throw Error('Commit the reviewed sender before cloud deployment.');
const stage=mkdtempSync(join(tmpdir(),'app-manychat-build-'));
const files=['package.json','package-lock.json','config/isolation.json','config/manychat-replies.json','scripts/_lib/serviceClient.mjs',
  ...readdirSync(join(root,'scripts/manychat-replies')).filter(name=>name.endsWith('.mjs')||name==='Dockerfile').map(name=>'scripts/manychat-replies/'+name)];
for(const path of files){const destination=join(stage,path);mkdirSync(dirname(destination),{recursive:true});copyFileSync(join(root,path),destination);}
copyFileSync(join(root,'infra/manychat-replies/fly.toml'),join(stage,'fly.toml'));
copyFileSync(join(root,'infra/manychat-replies/.dockerignore'),join(stage,'.dockerignore'));
const sha=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();
writeFileSync(join(stage,'release.json'),JSON.stringify({application:'wassel-developers',sha}));
console.log(JSON.stringify({application:'wassel-developers',cloudApp:'app-manychat-replies',sha,stagedFiles:files.length}));
const result=spawnSync('fly',['deploy',stage,'--config',join(stage,'fly.toml'),'--remote-only','--ha=false','--yes',...(args.length?['--build-only','--push']:[])],{cwd:root,stdio:'inherit'});
if(result.error)throw Error('Fly executable unavailable.');
process.exitCode=result.status??1;

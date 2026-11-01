// Install only reviewed Meta settings in the bound production project, under our release lock.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { loadEnv } from 'vite';
import { resolve } from 'node:path';
import { deploymentBinding } from '../validate-project-env.mjs';
const root=process.cwd();
const isolation = deploymentBinding();
const meta=JSON.parse(readFileSync('config/meta-ads.json','utf8'));
const linked=JSON.parse(readFileSync('.vercel/project.json','utf8'));
assert.equal(linked.projectId,isolation.vercelProjectId);
assert.equal(linked.orgId,'team_3UCVfsGz7gmIizM7AsVfczzW');
const branch=execFileSync('git',['branch','--show-current'],{encoding:'utf8'}).trim();
const lock=JSON.parse(readFileSync('C:/Users/rayan/Claude/app-sessions/.release.lock/owner.json','utf8'));
assert.equal(lock.branch,branch);
assert.equal(resolve(lock.worktree).toLowerCase(),resolve(root).toLowerCase());
const env=loadEnv('production',root,'');
assert.equal(env.META_GRAPH_VERSION,meta.graphVersion);
assert.equal(env.VITE_SUPABASE_URL,`https://${isolation.supabaseProjectRef}.supabase.co`);
assert.equal(env.APP_META_DRAFTS_ENABLED,'true');
const keys=['META_APP_ID','META_APP_SECRET','META_SYSTEM_USER_TOKEN','META_AD_ACCOUNT_ID','META_PAGE_ID','META_INSTAGRAM_ID','META_GRAPH_VERSION','APP_META_DRAFTS_ENABLED'];
for(const key of keys) {
  assert.ok(env[key]?.trim(),`Missing ${key}`);
  try {
    // Vercel preserves stdin verbatim; a line terminator becomes part of the value.
    execFileSync(process.execPath,['C:/Users/rayan/AppData/Roaming/npm/node_modules/vercel/dist/vc.js','env','add',key,'production','--yes','--force',...(['META_APP_SECRET','META_SYSTEM_USER_TOKEN'].includes(key)?['--sensitive']:[])],{input:env[key].trim(),encoding:'utf8',stdio:['pipe','pipe','pipe'],timeout:30000});
    console.log(`Installed production setting ${key}; value withheld.`);
  } catch { console.error(`Failed to install ${key}; no secret output printed.`);process.exit(1); }
}

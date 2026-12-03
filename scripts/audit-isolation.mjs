import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { loadEnv } from 'vite';
import { instagramConfigSource, moduleBindingsSource, runtimeBindingsSource } from './generate-runtime-bindings.mjs';
import { isFakeProjectRef, validateProjectEnv } from './validate-project-env.mjs';
import { controlDeployFindings, readControlBinding } from './fleet/lib/controlBinding.mjs';

// Rules, not one company's values. Every company is a deployment of this one
// repository, so this fails when a deployment could reach another company's project:
// its environment names two projects, the repository names any real one, or a
// database client or guard stops being what enforces the boundary.

// ---- This deployment's own environment.
const env = { ...loadEnv('production', process.cwd(), ''), ...process.env };
const { ref } = validateProjectEnv(env);
const otherRef = ref === 'fakeothercompany0000' ? 'fakeanothercompany00' : 'fakeothercompany0000';
for (const name of ['SUPABASE_URL', 'VITE_SUPABASE_URL']) {
  let refused = false;
  try { validateProjectEnv({ ...env, [name]: `https://${otherRef}.supabase.co` }); } catch { refused = true; }
  if (!refused) throw new Error(`The environment rule no longer refuses another company's project in ${name}.`);
}
// On its own stack (APP_DATA_ORIGIN) the same rule holds: only that stack, never a hosted project, its own included.
// The address no longer names the company there, so its public key does (a `ref` claim).
const fakeKey = (ref) => `e30.${Buffer.from(JSON.stringify({ ref, role: 'anon' })).toString('base64url')}.fake`;
const ownStack = { ...env, APP_ENVIRONMENT: 'development', VERCEL_ENV: undefined, APP_PROJECT_REF: 'faketestproject00000', VITE_APP_PROJECT_REF: 'faketestproject00000',
  APP_DATA_ORIGIN: 'https://own-data.example', VITE_APP_DATA_ORIGIN: 'https://own-data.example', SUPABASE_URL: 'https://own-data.example', VITE_SUPABASE_URL: 'https://own-data.example', VITE_SUPABASE_READ_URL: '',
  VITE_SUPABASE_ANON_KEY: fakeKey('faketestproject00000') };
validateProjectEnv(ownStack);
const otherStack = 'https://other-data.example';
for (const change of [{ SUPABASE_URL: 'https://other-data.example' }, { VITE_SUPABASE_URL: 'https://faketestproject00000.supabase.co' },
  { VITE_APP_DATA_ORIGIN: 'https://other-data.example' }, { APP_DATA_ORIGIN: `https://${otherRef}.supabase.co`, VITE_APP_DATA_ORIGIN: `https://${otherRef}.supabase.co`, SUPABASE_URL: `https://${otherRef}.supabase.co`, VITE_SUPABASE_URL: `https://${otherRef}.supabase.co` },
  // Every address naming another company's stack, with that company's key: refused by the key's ref claim.
  { APP_DATA_ORIGIN: otherStack, VITE_APP_DATA_ORIGIN: otherStack, SUPABASE_URL: otherStack, VITE_SUPABASE_URL: otherStack, VITE_SUPABASE_ANON_KEY: fakeKey(otherRef) },
  { VITE_SUPABASE_ANON_KEY: 'not-a-key' }, { APP_ENVIRONMENT: 'production', VITE_SUPABASE_ANON_KEY: '' }]) {
  let refused = false;
  try { validateProjectEnv({ ...ownStack, ...change }); } catch { refused = true; }
  if (!refused) throw new Error(`The environment rule no longer refuses ${JSON.stringify(change)} on a company's own stack.`);
}
if (existsSync('.vercel/project.json')) {
  const linked = JSON.parse(readFileSync('.vercel/project.json', 'utf8'));
  if (!env.APP_VERCEL_PROJECT_ID || linked.projectId !== env.APP_VERCEL_PROJECT_ID) throw new Error('Vercel is linked to a different project (APP_VERCEL_PROJECT_ID).');
}

// ---- Nothing committed names a company.
const ignored = new Set(['node_modules', '.git', 'dist', '.vercel', '.claude', '.fleet']);
const files = [];
function walk(dir) {
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    if (ignored.has(item.name)) continue;
    const file = join(dir, item.name);
    if (item.isDirectory()) walk(file); else files.push(file);
  }
}
walk('.');
const posix = file => file.replaceAll('\\', '/');
const pendingRemoval = () => false;
// Project history may be quoted in docs; everything that runs or deploys is held to the rule.
const mayNameCompany = file => posix(file).startsWith('docs/') || pendingRemoval(file);
// The system this repository was forked from: never reachable from any company.
const sourceSystem = [new RegExp('zhqqsx' + 'wealdwqzrbpwyv'), new RegExp('(?<![a-z0-9}-]\\.)app\\.' + 'wassel\\.re'), new RegExp('wassel-' + 'deck-worker|wassel-' + 'claude-runner|wassel-' + 'wa-agent')];
const supabaseHost = /\b([a-z0-9]{20})(?:-all)?\.supabase\.co\b/g;
const vercelProject = /\bprj_[A-Za-z0-9]{20,}\b/;
for (const file of files) {
  if (/(^|[\\/])(?:secrets|\.vercel|\.env)([\\/]|$)/.test(file)) throw new Error(`Disallowed source artifact: ${file}`);
  if (/\.(png|jpg|jpeg|otf|ttf|woff2?|tsbuildinfo)$/.test(file)) continue;
  const text = readFileSync(file, 'utf8');
  if (sourceSystem.some(pattern => pattern.test(text))) throw new Error(`Source connection found: ${file}`);
  if (mayNameCompany(file)) continue;
  for (const [, found] of text.matchAll(supabaseHost)) {
    if (!isFakeProjectRef(found)) throw new Error(`A real Supabase project is committed in ${file}. It belongs in the deployment's environment.`);
  }
  if (vercelProject.test(text)) throw new Error(`A Vercel project id is committed in ${file}. It belongs in the deployment's environment.`);
}

// ---- config/ holds product defaults: capability switches, provider origins and limits.
const companyKeys = new Set(['supabaseProjectRef', 'productionSupabaseRef', 'vercelProjectId', 'productionUrl', 'appOrigin', 'allowedOrigins', 'site_url', 'uri_allow_list',
  'gatewayOrigin', 'proxyOrigin', 'approvedSessions', 'expectedPhone', 'registeredPhone', 'gcpProjectId', 'deviceId', 'purchase',
  'email', 'profileId', 'administratorProfileId', 'companyName', 'accountName', 'account', 'accounts', 'appId', 'adAccountId', 'pageId', 'instagramId', 'instagramHandle', 'organizationId', 'teamId', 'teamName']);
const companyValue = /^\+[1-9][0-9]{7,14}$|^[^\s@]+@[^\s@]+\.[^\s@]+$|\.vercel\.app|\.sslip\.io/;
function assertDefaults(file, value, path = '') {
  if (typeof value === 'string' && companyValue.test(value)) throw new Error(`Company value in ${file} at ${path}. It belongs in the deployment's environment or database.`);
  if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      if (!Array.isArray(value) && companyKeys.has(key)) throw new Error(`Company field ${key} in ${file}. It belongs in the deployment's environment or database.`);
      assertDefaults(file, item, `${path}/${key}`);
    }
  }
}
for (const name of readdirSync('config')) {
  if (!name.endsWith('.json') || pendingRemoval(name)) continue;
  assertDefaults(`config/${name}`, JSON.parse(readFileSync(`config/${name}`, 'utf8')));
}

// ---- Every Supabase client is bound to this deployment's project.
const clientRuntime = file => /^(api|src|worker\/src)\//.test(posix(file)) && /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file) && !pendingRemoval(file);
for (const file of files.filter(clientRuntime)) {
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line.includes('createClient(') || /^\s*(\*|\/\/)/.test(line)) continue;
    if (!/createClient\(\s*(assertProjectUrl\(|projectOrigin\b)/.test(line)) throw new Error(`Unguarded database client in ${file}: use assertProjectUrl.`);
  }
}

// ---- Control's functions deploy with --workdir control, which cannot upload a file outside it: its copy
// of the address rule must stay the company functions' copy, and no Control function may import past control/.
if (readFileSync('control/supabase/functions/_shared/projectOrigin.ts', 'utf8') !== readFileSync('supabase/functions/_shared/projectOrigin.ts', 'utf8')) {
  throw new Error('control/supabase/functions/_shared/projectOrigin.ts must equal supabase/functions/_shared/projectOrigin.ts.');
}
for (const file of files.filter(file => /^control\/supabase\/functions\//.test(posix(file)) && /\.(ts|mjs|js)$/.test(file))) {
  for (const [, spec] of readFileSync(file, 'utf8').matchAll(/(?:from|import)\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g)) {
    // A file in control/a/b/c/ is three folders below control/, so a fourth '..' leaves it.
    const below = posix(file).split('/').length - 2;
    const up = spec.split('/').filter(part => part === '..').length;
    if (up > below) throw new Error(`${file} imports ${spec}, outside control/: --workdir control cannot deploy it.`);
  }
}

// ---- The guards compare the deployment's identity, and stay in the request path.
const guards = {
  'src/lib/isolation/deployment.ts': ['process.env?.APP_PROJECT_REF', 'import.meta.env?.VITE_APP_PROJECT_REF', 'process.env?.APP_ORIGIN', 'process.env?.APP_DATA_ORIGIN', "endsWith('.supabase.co')"],
  'src/lib/isolation/policy.ts': ['deploymentProjectRef()', 'deploymentDataOrigin()', 'url.origin !== data', 'url.hostname !== `${ref}.supabase.co`', 'CACHE_NAMESPACE = `wassel-developers:${PROJECT_REF'],
  'src/lib/isolation/network.ts': ['assertProjectUrl(url.origin)', "redirect: 'manual'"],
  'src/lib/supabase.ts': ['assertProjectUrl(supabaseUrl)'],
  'middleware.ts': ['apiPathEnabled(path)', 'deploymentBound()'],
  'api/_lib/isolation.ts': ["import './networkIsolation.js';", 'apiPathEnabled(pathname)', 'deploymentBound()'],
  'api/_lib/networkIsolation.ts': ['guardedFetch(', 'lineApproved'],
  'api/_lib/serviceClient.ts': ['assertServiceAccessAllowed()', 'assertProjectUrl(url)'],
  'worker/src/lib/isolationPolicy.ts': ['process.env.APP_PROJECT_REF', '`https://${ref}.supabase.co`', 'env.APP_DATA_ORIGIN', "endsWith('.supabase.co')"],
  'supabase/functions/_shared/projectOrigin.ts': ['`https://${ref}.supabase.co`', "endsWith('.supabase.co')"],
  'worker/src/fileAi/capability.ts': ['env.APP_PROJECT_REF', 'claims.ref !== ref'],
  'worker/src/studioWriter/capability.ts': ['env.APP_PROJECT_REF', 'claims.ref !== ref'],
  'scripts/_lib/serviceClient.mjs': ['deploymentBinding()'],
  'supabase/functions/invite-user/handler.ts': ['deps.projectUrl !== projectOriginFor(deps.config.supabaseProjectRef, deps.config.dataOrigin)'],
  'supabase/functions/delete-user/handler.ts': ['deps.projectUrl !== projectOriginFor(deps.config.supabaseProjectRef, deps.config.dataOrigin)'],
  'supabase/functions/maqsam-auto-import/handler.ts': ['deps.projectUrl!==projectOriginFor(deps.projectRef,deps.dataOrigin)'],
  'supabase/functions/maqsam-incoming-alerts/handler.ts': ['d.projectUrl!==projectOriginFor(d.projectRef,d.dataOrigin)'],
  'supabase/functions/hatif-call/handler.ts': ['deps.projectUrl !== projectOriginFor(deps.projectRef, deps.dataOrigin)'],
  'supabase/functions/hatif-contact-sync/handler.ts': ['deps.projectUrl !== projectOriginFor(deps.projectRef, deps.dataOrigin)'],
};
for (const [file, required] of Object.entries(guards)) {
  const source = readFileSync(file, 'utf8');
  for (const text of required) if (!source.includes(text)) throw new Error(`Isolation guard missing from ${file}: ${text}`);
}

// ---- Capabilities stay as reviewed.
const instagram = JSON.parse(readFileSync('config/instagram-capability.json', 'utf8'));
const metaAds = JSON.parse(readFileSync('config/meta-ads.json', 'utf8'));
if (metaAds.writesEnabled !== false) throw new Error('Meta advertising activation requires a separate review; paused campaign creation has its own scope.');
const billingSource = readFileSync('src/lib/isolation/billing.ts', 'utf8');
const billingBody = /export const billingCapability = \{([\s\S]*?)\} as const;/.exec(billingSource)?.[1] ?? '';
if (!billingBody) throw new Error('Wallet billing capability could not be checked.');
for (const [, name, value] of billingBody.matchAll(/(\w+)\s*:\s*(true|false)\b/g)) {
  if (value === 'true') throw new Error(`Wallet billing switch ${name} requires a separate reviewed capability change.`);
}
if (readFileSync('config/runtimeBindings.ts', 'utf8').replaceAll('\r\n', '\n') !== runtimeBindingsSource()) throw new Error('Runtime bindings must match reviewed manifests');
if (readFileSync('config/moduleBindings.ts', 'utf8').replaceAll('\r\n', '\n') !== moduleBindingsSource()) throw new Error('Module bindings must match config/modules.json and config/editions.json: run node scripts/generate-runtime-bindings.mjs');
const inventory = [...JSON.parse(readFileSync('config/api-isolation-inventory.json', 'utf8')).wrappedEntryPoints, ...instagram.wrappedEntryPoints, ...metaAds.wrappedEntryPoints];
const actual = files.filter(file => posix(file).startsWith('api/') && !posix(file).includes('/_lib/') && file.endsWith('.ts'));
for (const file of actual) {
  const source = readFileSync(file, 'utf8');
  if (/^export default /m.test(source) && !source.includes('export default isolatedHandler(')) throw new Error(`Unguarded API: ${file}`);
}
if (inventory.length !== actual.length) throw new Error('API isolation inventory is stale');
const teamInvitations = JSON.parse(readFileSync('config/team-invitations.json', 'utf8'));
if (teamInvitations.redirectPath !== '/auth/reset-password' || teamInvitations.delivery !== 'email') throw new Error('Invalid invitation capability binding');
for (const [name, entry, label] of [['invite-user', 'createInvitationHandler', 'invitations'], ['delete-user', 'createDeleteUserHandler', 'user deletion']]) {
  const source = readFileSync(`supabase/functions/${name}/index.ts`, 'utf8');
  if (!source.includes(`Deno.serve(${entry}(`) || !source.includes("import config from '../../../config/team-invitations.json'") || !source.includes('...deploymentBinding()')) throw new Error(`Unguarded ${label}`);
}
for (const name of ['inbox', 'project-details-ai-v2']) {
  const source = readFileSync(`supabase/functions/${name}/index.ts`, 'utf8');
  if (!source.includes('Deno.serve(setupOnlyHandler(')) throw new Error(`Unguarded Edge Function: ${name}`);
}
const binding = JSON.parse(readFileSync('config/bundle-social.json', 'utf8'));
if (readFileSync('src/lib/isolation/instagramConfig.ts', 'utf8').replaceAll('\r\n', '\n') !== instagramConfigSource()) {
  throw new Error('Instagram native configuration must exactly match the reviewed JSON manifests');
}
const reviewedCrons = binding.automaticPublishingEnabled ? [instagram.activationCron] : [];
if (JSON.stringify(instagram.crons) !== JSON.stringify(reviewedCrons)
  || JSON.stringify(JSON.parse(readFileSync('vercel.json', 'utf8')).crons) !== JSON.stringify(reviewedCrons)) {
  throw new Error('Instagram cron must match explicit activation; inactive releases schedule no cron');
}
// While Control runs on its own stack, nothing in control/ or docs/ may tell people to deploy its functions to the
// hosted project: they go through stack-functions.mjs --control and the stack's own install step.
const controlDeploys = controlDeployFindings(readControlBinding());
if (controlDeploys.length) {
  throw new Error(`Control has moved (scripts/jobs/control-binding.json): these lines still deploy its functions to the hosted project; use scripts/fleet/stack-functions.mjs --control and the stack's install step instead:\n  ${controlDeploys.join('\n  ')}`);
}
console.log(`Source isolation audit passed: ${files.length} files, ${actual.length} guarded API entries, ${reviewedCrons.length} reviewed crons, project ${ref}.`);

/**
 * Real provider adapters for an owner-run wave release. Every write requires
 * FLEET_ALLOW_PROVIDER_WRITES=1; callers and tests inject fetch, API and command functions.
 * Built to the published spec, not observed live.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { api } from './supabase.mjs';
import { readCompanySecretsAsync, writeCompanySecretsAsync } from './secrets.mjs';
import { fetchStorageServiceKey } from './outsideBackup.mjs';
import { runSql } from './supabase.mjs';
import { functionDeployRefusal } from './controlBinding.mjs';
import {
  DEFAULT_WORKER_TEMPLATE, WORKER_DOCKERFILE, WORKER_IGNOREFILE, assertBuildIgnore, assertFlyTomlShape, assertWorkerTemplate, pinBuildPaths, checkWorkerHealth, clearWorkerVaultSql, enableFileTaggingSql,
  expectedLanes, featuresInPlanSql, lanesSwitchedOn, missingLaneKeys, newWorkerSecret, parseFeaturesInPlan, planDeploy, planDestroy, renderFlyToml,
  runPlan, workerAppName, workerSecrets, workerUrl, workerVaultSql, workerWakeStatusSql,
} from './workers.mjs';

export const SUPABASE_REMOTE_FLAG = '--remote';
const DEFAULT_COMMAND_TIMEOUT_MS = 15 * 60_000;
const MAX_COMMAND_OUTPUT = 1 << 26;

function allowWrites(env) {
  if (env.FLEET_ALLOW_PROVIDER_WRITES !== '1') {
    throw new Error('provider writes are off; set FLEET_ALLOW_PROVIDER_WRITES=1 only for an owner-run release.');
  }
}

/** Runs without a shell, always closes stdin, bounds output and terminates a stuck child. */
export function command(file, args, { input, env = process.env, cwd, timeoutMs = DEFAULT_COMMAND_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { env, cwd, shell: false, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let settled = false;
    let timedOut = false;
    let tooLarge = false;
    let timer;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve({ stdout, stderr });
    };
    const failure = () => new Error(`${file} ${args[0] ?? ''} failed: ${String(stderr || 'command failed').slice(-1500)}`);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
      if (stdout.length + stderr.length > MAX_COMMAND_OUTPUT) { tooLarge = true; child.kill('SIGTERM'); }
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
      if (stdout.length + stderr.length > MAX_COMMAND_OUTPUT) { tooLarge = true; child.kill('SIGTERM'); }
    });
    child.once('error', (error) => finish(new Error(`${file} ${args[0] ?? ''} failed: ${error.message}`)));
    child.once('close', (code) => {
      if (timedOut) finish(new Error(`${file} ${args[0] ?? ''} timed out after ${timeoutMs} ms.`));
      else if (tooLarge) finish(new Error(`${file} ${args[0] ?? ''} produced too much output.`));
      else if (code === 0) finish();
      else finish(failure());
    });
    timer = setTimeout(() => { timedOut = true; child.kill('SIGTERM'); }, timeoutMs);
    child.stdin.on('error', (error) => {
      if (error.code !== 'EPIPE') finish(new Error(`${file} ${args[0] ?? ''} stdin failed: ${error.message}`));
    });
    child.stdin.end(input);
  });
}

async function responseJson(response, action) {
  const text = await response.text();
  let body = text;
  try { body = JSON.parse(text); } catch { /* Some provider errors are plain text. */ }
  if (!response.ok) throw new Error(`${action} answered ${response.status}: ${typeof body === 'string' ? body.slice(0, 500) : body?.error?.message ?? 'provider error'}`);
  return body;
}

function scopeQuery(env) {
  const scope = env.FLEET_VERCEL_TEAM ?? env.FLEET_VERCEL_SCOPE;
  return scope ? `?teamId=${encodeURIComponent(scope)}` : '';
}

/** Recent ready production deployments, newest first, through the documented list endpoint. */
export async function productionDeployments(company, { fetchImpl = fetch, env = process.env, limit = 2 } = {}) {
  allowWrites(env);
  if (!env.VERCEL_TOKEN) throw new Error('VERCEL_TOKEN is not set.');
  const separator = scopeQuery(env) ? '&' : '?';
  const url = `https://api.vercel.com/v7/deployments${scopeQuery(env)}${separator}projectId=${encodeURIComponent(company.hosting)}&target=production&state=READY&limit=${limit}`;
  const response = await fetchImpl(url, { headers: { Authorization: `Bearer ${env.VERCEL_TOKEN}` } });
  const body = await responseJson(response, 'list Vercel deployments');
  return body?.deployments ?? [];
}

/**
 * Creates an exact-SHA production deployment from main through Vercel's REST API. The current
 * production id is reported and saved by the callback before the create request begins.
 */
export async function deployCode(company, sha, {
  fetchImpl = fetch, env = process.env, onPreviousDeployment,
} = {}) {
  allowWrites(env);
  if (!/^[0-9a-f]{40}$/i.test(sha ?? '')) throw new Error('deployCode needs a full commit SHA.');
  const current = await productionDeployments(company, { fetchImpl, env, limit: 1 });
  const previousDeploymentId = current[0]?.uid ?? null;
  await onPreviousDeployment?.(previousDeploymentId);
  const response = await fetchImpl(`https://api.vercel.com/v13/deployments${scopeQuery(env)}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.VERCEL_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: company.hosting,
      project: company.hosting,
      target: 'production',
      gitSource: {
        type: 'github',
        org: env.FLEET_GITHUB_OWNER ?? 'wasselre',
        repo: env.FLEET_GITHUB_REPO ?? 'wassel-developers',
        ref: 'main',
        sha,
      },
    }),
  });
  const body = await responseJson(response, `deploy ${company.slug}`);
  if (!body?.id) throw new Error(`Vercel returned no deployment id for ${company.slug}.`);
  return { id: body.id, url: body.url ?? null, previousDeploymentId };
}

/**
 * Deploys each named Edge Function without a shell; CLI v3 uses the documented remote flag. Refused for a company
 * that has moved to its own stack (lib/controlBinding.mjs): its functions are bundled and loaded on the stack.
 */
export async function deployFunctions(company, names, { exec = command, env = process.env, control } = {}) {
  allowWrites(env);
  const refusal = functionDeployRefusal(company.ref, control ? { env, control } : { env });
  if (refusal) throw new Error(refusal);
  for (const name of names) await exec('supabase', ['functions', 'deploy', name, `${SUPABASE_REMOTE_FLAG}=${company.ref}`], { env });
  return names;
}

/** Returns function name to updated_at and optional ezbr_sha256; version is never a change check. */
export async function functionVersions(company, { apiImpl = api, env = process.env } = {}) {
  allowWrites(env);
  const body = await apiImpl(`/projects/${company.ref}/functions`);
  if (!Array.isArray(body)) throw new Error(`Function response for ${company.slug} is not the documented array.`);
  return Object.fromEntries(body.map((fn) => {
    const name = fn.slug ?? fn.name;
    if (!name) throw new Error(`Function response for ${company.slug} has no slug or name.`);
    return [name, {
      name: fn.name ?? name,
      slug: name,
      updatedAt: fn.updated_at ?? null,
      hash: fn.ezbr_sha256 ?? null,
    }];
  }));
}

export const REPOSITORY_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const WORKER_CHECK_TIMEOUT_MS = 60_000;
const defaultCompanySql = (target, sql) => runSql(target.ref, sql);
const defaultServiceKey = (target) => fetchStorageServiceKey(target, { apiImpl: api });

/**
 * Reads the company's plan and the lanes' own configs: which lanes the worker should start, which it
 * should refuse as not in the plan, and whether file tagging is switched on.
 */
export async function workerLanesForCompany(company, { runCompanySql = defaultCompanySql, readConfig } = {}) {
  let inPlan;
  try { inPlan = parseFeaturesInPlan(await runCompanySql(company, featuresInPlanSql())); }
  catch { throw new Error(`Could not read ${company.slug}'s plan for the AI worker; provider detail redacted.`); }
  return expectedLanes({ switchedOn: lanesSwitchedOn(readConfig), inPlan });
}

/**
 * The company's own worker secret: the stored one, or a new one when none is stored or --rotate-secret
 * asks for it. Never taken from the operator's environment, so no two companies share one (BW6-2). The
 * fleet store is written first: a value stored there but not yet live is used for both sides next time.
 */
export async function chooseWorkerSecret(company, {
  readSecrets = readCompanySecretsAsync, writeSecrets = writeCompanySecretsAsync, rotate = false, random,
} = {}) {
  const stored = await readSecrets(company.slug);
  const previous = stored.AI_WORKER_SECRET ?? stored.AI_WORKER_WAKE_SECRET ?? null;
  const secret = rotate || !previous ? newWorkerSecret(random) : previous;
  if (secret !== stored.AI_WORKER_SECRET) await writeSecrets(company.slug, { AI_WORKER_SECRET: secret });
  return { secret, previous, changed: secret !== previous };
}

async function timedFetch(fetchImpl, url, init, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try { return await fetchImpl(url, { ...init, signal: controller.signal }); }
  finally { clearTimeout(timer); }
}

const reasonOf = (error) => (error?.name === 'AbortError' ? 'timed out' : 'no answer');

/**
 * After a deploy: an authenticated POST /wake must answer 202, then GET /health must list exactly the
 * expected lanes, refuse only lanes outside the plan, and report this release. No secret in any message.
 */
export async function checkWorkerAfterDeploy(company, {
  secret, expected, sha, fetchImpl = fetch, timeoutMs = WORKER_CHECK_TIMEOUT_MS,
}) {
  const base = workerUrl(company.slug);
  let wake;
  try { wake = await timedFetch(fetchImpl, `${base}/wake`, { method: 'POST', headers: { authorization: `Bearer ${secret}` } }, timeoutMs); }
  catch (error) { throw new Error(`${company.slug}'s AI worker did not answer the wake (${reasonOf(error)}).`); }
  if (wake.status !== 202) throw new Error(`${company.slug}'s AI worker answered the wake with ${wake.status}, not 202.`);
  let health;
  try {
    const response = await timedFetch(fetchImpl, `${base}/health`, { method: 'GET' }, timeoutMs);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    health = await response.json();
  } catch (error) {
    const detail = /^HTTP \d+$/.test(error?.message ?? '') ? error.message : reasonOf(error);
    throw new Error(`${company.slug}'s AI worker /health failed (${detail}).`);
  }
  const problems = checkWorkerHealth(health, { ...expected, sha });
  if (problems.length) throw new Error(`${company.slug}'s AI worker /health does not match its plan: ${problems.join('; ')}.`);
  return health;
}

/**
 * Deploys one company's combined AI worker to the contract in infra/ai-worker/README.md: only when a
 * switched-on lane is in its plan and its provider keys are present; app secret and vault pair written
 * together, the app's staged secret put back if the vault write fails; one machine; then the wake and
 * health checks, and file tagging switched on only after they pass. `image` is optional: without one,
 * infra/ai-worker/Dockerfile is built from a clean checkout at `sha`.
 */
/** The checkout a worker is built from: its HEAD and its local changes (paths only). */
export function readCheckout(root = REPOSITORY_ROOT) {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  return {
    head: git('rev-parse', 'HEAD').trim(),
    changes: git('status', '--porcelain').split('\n').filter(Boolean).map((line) => line.slice(3)),
  };
}

/** True when the company's Fly app exists (`fly apps list -q`, names only). */
export async function workerExists(company, { exec = command, env = process.env } = {}) {
  const result = await exec('fly', ['apps', 'list', '-q', ...(company.flyOrg ? ['--org', company.flyOrg] : [])], { env });
  return String(result?.stdout ?? '').split(/\s+/).includes(workerAppName(company.slug));
}

export async function deployWorker(company, image, {
  exec = command, env = process.env, readSecrets = readCompanySecretsAsync, writeSecrets = writeCompanySecretsAsync,
  runCompanySql = defaultCompanySql, templatePath = DEFAULT_WORKER_TEMPLATE, templateExists, readConfig,
  fetchServiceKey = defaultServiceKey, fetchImpl = fetch, sha, rotateSecret = false, random,
  root = REPOSITORY_ROOT, log = () => {}, checkTimeoutMs, checkout = readCheckout, readIgnore,
} = {}) {
  allowWrites(env);
  assertWorkerTemplate(templatePath, templateExists);
  // A built image carries no sha this command can vouch for, so RELEASE_SHA is set only when building.
  if (!image) {
    if (!sha) throw new Error('Building the worker needs the release sha.');
    const { head, changes } = checkout(root);
    if (head !== sha) throw new Error(`The checkout is at ${head.slice(0, 12)}, not ${sha.slice(0, 12)}; the worker is built from the checkout.`);
    if (changes.length) {
      throw new Error(`Commit or remove local changes first, the worker is built from this checkout: ${changes.slice(0, 5).join(', ')}${changes.length > 5 ? ', ...' : ''}.`);
    }
    assertBuildIgnore(join(root, WORKER_IGNOREFILE), readIgnore);
  }
  const releaseSha = image ? null : sha;
  const expected = await workerLanesForCompany(company, { runCompanySql, readConfig });
  if (!expected.start.length) {
    return { skipped: 'no switched-on AI lane is in this company\'s plan: no worker (if one exists, remove it with --destroy)', lanes: [] };
  }
  const missingKeys = missingLaneKeys(expected.start, env);
  if (missingKeys.length) throw new Error(`Provider keys missing for the lanes ${expected.start.join(', ')}: ${missingKeys.join('; ')}. Nothing was changed.`);
  const slug = company.slug;
  const name = workerAppName(slug);
  // Rendered (and shape-checked) before anything is written anywhere.
  const rendered = renderFlyToml(readFileSync(templatePath, 'utf8'), { slug, region: company.flyRegion ?? 'bom' });
  const configText = image ? assertFlyTomlShape(rendered)
    : pinBuildPaths(rendered, { dockerfile: join(root, WORKER_DOCKERFILE), ignorefile: join(root, WORKER_IGNOREFILE) });
  const { secret, previous, changed } = await chooseWorkerSecret(company, { readSecrets, writeSecrets, rotate: rotateSecret, random });
  // The service key can be read again from the Management API, so it is fetched here and never stored.
  const serviceRoleKey = await fetchServiceKey(company);
  const plan = planDeploy({
    company, lanesOn: expected.start, image, sha: releaseSha, dockerfile: join(root, WORKER_DOCKERFILE),
  });
  const [createStep, secretsStep, deployStep] = plan;
  secretsStep.detail.secrets = workerSecrets({ slug, ref: company.ref, origin: company.origin, workerSecret: secret, serviceRoleKey, env }, company);
  const run = (steps) => runPlan(steps, {
    exec: async (file, args, options = {}) => {
      try {
        return await exec(file, args, { ...options, env, cwd: root });
      } catch (error) {
        if (args[0] === 'apps' && args[1] === 'create' && /already exists|already taken/i.test(error?.message ?? '')) return null;
        throw error;
      }
    },
    dryRun: false,
    log,
  });
  // After a failed vault write, before any deploy: puts the staged app secret, the vault pair and the
  // fleet store back as they were. Once a deploy has been tried it may have made the new secret live, so
  // from then on the new secret is kept on all three sides instead.
  const undo = async () => {
    if (!changed) return [];
    const left = [];
    try {
      await run([previous
        ? { kind: 'set_secrets', detail: { name, secrets: { AI_WORKER_SECRET: previous } } }
        : { kind: 'unset_secret', detail: { name, secret: 'AI_WORKER_SECRET' } }]);
    } catch { left.push('the app secret'); }
    try { await runCompanySql(company, previous ? workerVaultSql({ slug, secret: previous }) : clearWorkerVaultSql()); }
    catch { left.push('the vault pair'); }
    if (previous) {
      try { await writeSecrets(slug, { AI_WORKER_SECRET: previous }); } catch { left.push('the fleet secret store'); }
    }
    return left;
  };
  const undoNote = (left) => {
    if (!changed) return 'The worker secret was not changed.';
    if (left.length) return `Could not put back ${left.join(', ')}; deploy again to make them agree.`;
    return previous
      ? 'The worker secret was put back as it was.'
      : 'The staged app secret and the vault pair were removed; the new secret stays in the fleet store and the next deploy uses it.';
  };

  // The rendered config sits beside the template, so its relative build paths keep their meaning.
  const config = join(root, 'infra', 'ai-worker', `.fleet-${slug}-${randomBytes(4).toString('hex')}.toml`);
  try {
    writeFileSync(config, configText);
    deployStep.detail.config = config;
    await run([createStep, secretsStep]); // --stage: nothing goes live before the deploy
    try { await runCompanySql(company, workerVaultSql({ slug, secret })); }
    catch {
      throw new Error(`Could not store the worker secret in ${slug}'s vault. ${undoNote(await undo())} Provider detail redacted.`);
    }
    try { await run([deployStep]); }
    catch (error) {
      throw new Error(`${slug}'s AI worker deploy failed: ${error?.message ?? 'provider error'}. The app, its vault and the fleet store `
        + 'keep the same worker secret; run --deploy again, which reuses it.');
    }
  } finally {
    rmSync(config, { force: true });
  }
  await checkWorkerAfterDeploy(company, { secret, expected, sha: releaseSha, fetchImpl, ...(checkTimeoutMs ? { timeoutMs: checkTimeoutMs } : {}) });
  // Only a worker whose file AI lane answered /health may receive file jobs.
  if (expected.fileTagging) {
    try { await runCompanySql(company, enableFileTaggingSql()); }
    catch { throw new Error(`${slug}'s AI worker is deployed and healthy but file tagging could not be switched on; provider detail redacted.`); }
  }
  return { image: image ?? null, sha: releaseSha, lanes: expected.start, secret: changed ? (previous ? 'rotated' : 'created') : 'kept' };
}

/**
 * Removes one company's AI worker: the vault pair first so the database stops posting, then the Fly app,
 * then public.ai_worker_wake_status() must report configured: false.
 */
export async function destroyWorker(company, {
  exec = command, env = process.env, runCompanySql = defaultCompanySql, log = () => {},
} = {}) {
  allowWrites(env);
  try { await runCompanySql(company, clearWorkerVaultSql()); }
  catch { throw new Error(`Could not clear ${company.slug}'s worker vault pair; the Fly app was not touched. Provider detail redacted.`); }
  await runPlan(planDestroy({ company }), {
    exec: async (file, args, options = {}) => {
      try {
        return await exec(file, args, { ...options, env });
      } catch (error) {
        // An app that is already gone is the state this command wants.
        if (/not found|could not find|does not exist/i.test(error?.message ?? '')) return null;
        throw error;
      }
    },
    dryRun: false,
    log,
  });
  let status;
  try {
    const result = await runCompanySql(company, workerWakeStatusSql());
    status = (Array.isArray(result) ? result[0] : result)?.status;
    if (typeof status === 'string') status = JSON.parse(status);
  } catch { throw new Error(`${company.slug}'s worker is destroyed but its wake status could not be read; provider detail redacted.`); }
  if (status?.configured !== false) throw new Error(`${company.slug}'s wake status still reports configured after the vault pair was cleared.`);
  return { destroyed: workerAppName(company.slug), configured: false };
}

/**
 * Reads one deployment's state (docs/fleet/providers/vercel.md (c)): `readyState` and, once READY,
 * `readySubstate` (STAGED: never served production traffic; ROLLING; PROMOTED). Read-only, so it
 * needs no write switch. A READY deployment that stays STAGED is what a project shows after a
 * rollback, when production domains stop moving to new deployments until one is promoted.
 */
export async function deploymentState(company, deploymentId, { fetchImpl = fetch, env = process.env } = {}) {
  if (!deploymentId) throw new Error('A deployment id is required.');
  if (!env.VERCEL_TOKEN) throw new Error('VERCEL_TOKEN is not set.');
  const response = await fetchImpl(
    `https://api.vercel.com/v13/deployments/${encodeURIComponent(deploymentId)}${scopeQuery(env)}`,
    { method: 'GET', headers: { Authorization: `Bearer ${env.VERCEL_TOKEN}` } },
  );
  const body = await responseJson(response, `read deployment of ${company.slug}`);
  return { readyState: body?.readyState ?? null, readySubstate: body?.readySubstate ?? null };
}

/** Re-enables production alias assignment after a rollback through the documented promote endpoint. */
export async function promoteCode(company, deploymentId, { fetchImpl = fetch, env = process.env } = {}) {
  allowWrites(env);
  if (!deploymentId) throw new Error('A deployment id is required.');
  if (!env.VERCEL_TOKEN) throw new Error('VERCEL_TOKEN is not set.');
  const projectId = company.hosting;
  if (!projectId) throw new Error(`Company ${company.slug} has no Vercel project id or name.`);
  const response = await fetchImpl(
    `https://api.vercel.com/v10/projects/${encodeURIComponent(projectId)}/promote/${encodeURIComponent(deploymentId)}${scopeQuery(env)}`,
    { method: 'POST', headers: { Authorization: `Bearer ${env.VERCEL_TOKEN}` } },
  );
  await responseJson(response, `promote ${company.slug}`);
  return { deploymentId };
}

/** Uses Vercel's documented rollback endpoint; promote is not a rollback substitute. */
export async function rollbackCode(company, deploymentId, { fetchImpl = fetch, env = process.env } = {}) {
  allowWrites(env);
  if (!deploymentId) throw new Error('A deployment id is required.');
  if (!env.VERCEL_TOKEN) throw new Error('VERCEL_TOKEN is not set.');
  const projectId = company.hosting;
  if (!projectId) throw new Error(`Company ${company.slug} has no Vercel project id or name.`);
  const response = await fetchImpl(
    `https://api.vercel.com/v1/projects/${encodeURIComponent(projectId)}/rollback/${encodeURIComponent(deploymentId)}${scopeQuery(env)}`,
    { method: 'POST', headers: { Authorization: `Bearer ${env.VERCEL_TOKEN}` } },
  );
  await responseJson(response, `roll back ${company.slug}`);
  return { deploymentId };
}

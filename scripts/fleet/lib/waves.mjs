/**
 * Deploys a release in company waves. Every provider action is injected, each company is saved
 * before the next one starts, and a failure leaves every later company untouched.
 * Function verification follows the published Management API spec, not observed live behavior.
 */
import { readFileSync } from 'node:fs';
import { testCompanySelection } from './registry.mjs';
import { planDeploy } from './workers.mjs';

const EDGE_FUNCTIONS = JSON.parse(readFileSync(new URL('../../../config/edge-functions.json', import.meta.url), 'utf8'));
const message = (error) => error instanceof Error ? error.message : String(error);
const companiesOf = (companies) => Array.isArray(companies) ? companies : Object.values(companies ?? {});

/** Test companies verify main in wave 0; early companies follow, then rest companies in tens. */
export function planWaves(companies, { testSlug, testSlugs } = {}) {
  const all = companiesOf(companies);
  const { tests, others } = testCompanySelection({ companies: all }, { testSlug, testSlugs });
  const early = others.filter((company) => company.ring === 'early');
  const rest = others.filter((company) => company.ring !== 'early');
  const waves = [tests];
  if (early.length) waves.push(early);
  for (let index = 0; index < rest.length; index += 10) waves.push(rest.slice(index, index + 10));
  return waves;
}

/** Always-on functions plus only the functions whose company capability is on. */
export async function functionNames(company, capabilityOn = async () => false, config = EDGE_FUNCTIONS) {
  const names = [...config.always];
  for (const [name, capability] of Object.entries(config.byCapability ?? {})) {
    if (await capabilityOn(company, capability)) names.push(name);
  }
  return names;
}

export const MAIN_MOVED_MESSAGE = 'main moved since this release started; record a decision to close it, then Start again';

/** The same version poll used by branch releases and by each wave's code deployment. */
export async function waitForVersion(deps, company, sha, { isNewer = () => false } = {}) {
  const wait = deps.wait ?? { timeoutMs: 0, intervalMs: 0, sleep: async () => {} };
  const deadline = Date.now() + wait.timeoutMs;
  let version = null;
  for (;;) {
    try { version = await deps.served(company); } catch (error) { version = { error: message(error) }; }
    if (version?.sha && sha.startsWith(version.sha)) break;
    if (version?.sha && isNewer(version)) return { version, serving: false, newer: true };
    if (Date.now() >= deadline) break;
    await wait.sleep(wait.intervalMs);
  }
  return { version, serving: Boolean(version?.sha && sha.startsWith(version.sha)) };
}

function deployedAfterReleaseStart(version, record) {
  const deployedAt = Date.parse(version?.deployedAt ?? '');
  const startedAt = Date.parse(record.startedAt ?? '');
  return Number.isFinite(deployedAt) && Number.isFinite(startedAt) && deployedAt > startedAt;
}

function deploymentIdOf(deployment) {
  if (typeof deployment === 'string') return deployment;
  return deployment?.id ?? deployment?.uid ?? null;
}

function functionTime(value) {
  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numeric)) return null;
  // The spec leaves the epoch unit unstated; accept its integer seconds or milliseconds forms.
  return Math.abs(numeric) < 1_000_000_000_000 ? numeric * 1000 : numeric;
}

/** A successful CLI deploy and a later updated_at prove this release build reached the function. */
function checkFunctions(reference, referenceNames, actual, names, startedAt) {
  const start = Date.parse(startedAt);
  const shared = new Set(referenceNames ?? []);
  const checks = {};
  const failures = [];
  for (const name of names) {
    const deployed = actual?.[name];
    const updatedAt = functionTime(deployed?.updatedAt);
    const updatedAfterDeploy = updatedAt !== null && Number.isFinite(start) && updatedAt > start;
    const comparesWithTest = shared.has(name) && Boolean(reference?.[name]);
    const referenceHash = comparesWithTest ? reference?.[name]?.hash ?? null : null;
    const companyHash = deployed?.hash ?? null;
    const hasBothHashes = comparesWithTest && Boolean(referenceHash) && Boolean(companyHash);
    const hashStatus = hasBothHashes
      ? referenceHash === companyHash ? 'matched' : 'different'
      : 'hash not reported';
    checks[name] = {
      deployed: Boolean(deployed),
      updatedAt: deployed?.updatedAt ?? null,
      updatedAfterDeploy,
      comparedWith: comparesWithTest ? 'test company' : 'release build',
      companyHash: companyHash ?? 'hash not reported',
      referenceHash: comparesWithTest ? referenceHash ?? 'hash not reported' : 'not deployed by test company',
      hashStatus,
    };
    if (!deployed) failures.push(`${name} is missing after its deploy command succeeded`);
    else if (!updatedAfterDeploy) failures.push(`${name} updated_at is not later than this wave's function-deploy start`);
    if (hashStatus === 'different') failures.push(`${name} ezbr_sha256 differs from the test company`);
  }
  return { checks, failures };
}

async function failed(deps, record, company, wave, step, error) {
  const reason = message(error);
  const at = deps.now().toISOString();
  const entry = record.companies[company.slug];
  entry.result = 'failed';
  entry.waves = { ...entry.waves, wave, step, reason, result: 'failed' };
  record.stage = 'stopped';
  record.stopped = {
    at, stage: 'waves', company: company.slug, wave, step,
    reason: error?.code === 'MAIN_MOVED' ? reason : `${company.slug} failed ${step} in wave ${wave}; later waves untouched`,
  };
  record.events.push({ at, what: `stopped: ${record.stopped.reason}` });
  await deps.records.save(record);
  deps.log(`Stopped: ${record.stopped.reason}: ${reason}`);
  return record;
}

function lastCompanyEventIsRollback(record, slug) {
  const event = [...(record.events ?? [])].reverse().find((candidate) => {
    if (candidate.company) return candidate.company === slug;
    return candidate.what?.startsWith(`${slug} `)
      || candidate.what?.startsWith(`rolled back ${slug} `)
      || candidate.what?.startsWith(`stopped: ${slug} `);
  });
  return event?.kind === 'rollback' || Boolean(event?.what?.startsWith(`rolled back ${slug} code to `));
}

const TERMINAL_STATES = new Set(['READY', 'ERROR', 'CANCELED']);

/** Waits for the new deployment to finish building; null when no state reader is wired. */
async function readyDeploymentState(deps, company, deploymentId) {
  if (!deps.deploymentState) return null;
  const deadline = Date.now() + deps.wait.timeoutMs;
  for (;;) {
    const state = await deps.deploymentState(company, deploymentId);
    if (TERMINAL_STATES.has(state?.readyState)) {
      if (state.readyState !== 'READY') throw new Error(`deployment ${deploymentId} ended ${state.readyState}`);
      return state;
    }
    if (Date.now() >= deadline) throw new Error(`deployment ${deploymentId} is still ${state?.readyState ?? 'unknown'}`);
    await deps.wait.sleep(deps.wait.intervalMs);
  }
}

async function deploySelectedFunctions(deps, record, company, entry) {
  entry.waves.step = 'functions';
  const names = await functionNames(company, deps.capabilityOn, deps.edgeFunctions);
  entry.waves.functions = names;
  const startedAt = deps.now().toISOString();
  entry.waves.functionDeploy = { startedAt, sha: record.sha, succeeded: [] };
  await deps.deployFunctions(company, names);
  entry.waves.functionDeploy.succeeded = [...names];
  const versions = await deps.functionVersions(company);
  entry.waves.functionVersions = versions;
  return { names, versions, startedAt };
}

/**
 * Wave 0 redeploys the test functions to establish this release's reference. Later waves run
 * functions, worker, code, optional post-rollback promote, version and smoke in that order.
 * A company's completed waves entry is the resume checkpoint; a failed company is retried.
 */
export async function runWaves(deps, record) {
  const companies = companiesOf(deps.registry?.companies);
  const waves = planWaves(companies, { testSlug: deps.testSlug, testSlugs: deps.testSlugs });
  record.stage = 'waves';
  delete record.stopped;
  await deps.records.save(record);
  const referenceSlug = waves[0][0].slug;

  for (let number = 0; number < waves.length; number += 1) {
    for (const company of waves[number]) {
      const entry = record.companies[company.slug];
      if (!entry) return failed(deps, record, company, number, 'record', new Error('company has no release record'));
      if (entry.waves?.result === 'ok') {
        deps.log(`${company.slug}: wave ${number} already ok`);
        continue;
      }
      entry.waves = { ...entry.waves, wave: number, result: 'running', step: number === 0 ? 'verify' : 'functions', reason: null };

      if (number === 0) {
        try {
          const checked = await waitForVersion(deps, company, record.sha, {
            // The test company follows main, so a served commit that main reached after the release
            // commit means main moved. /api/version leaves deployedAt empty, so ask git as well.
            isNewer: (version) => deployedAfterReleaseStart(version, record)
              || Boolean(deps.servedIsNewer?.(version.sha, record.sha)),
          });
          entry.waves.served = { at: deps.now().toISOString(), ...checked.version, serving: checked.serving };
          if (checked.newer) throw Object.assign(new Error(MAIN_MOVED_MESSAGE), { code: 'MAIN_MOVED' });
          if (!checked.serving) throw new Error(`still serves ${checked.version?.sha ?? 'nothing readable'}, not ${record.sha.slice(0, 12)}`);
          const deployed = await deploySelectedFunctions(deps, record, company, entry);
          const compared = checkFunctions(null, [], deployed.versions, deployed.names, deployed.startedAt);
          entry.waves.functionChecks = compared.checks;
          entry.waves.functionVersionsMatch = compared.failures.length === 0;
          if (compared.failures.length) throw new Error(compared.failures.join('; '));
          entry.waves.step = 'smoke';
          entry.waves.smoke = await deps.smoke(company);
        } catch (error) {
          return failed(deps, record, company, number, entry.waves.step, error);
        }
      } else {
        try {
          const deployed = await deploySelectedFunctions(deps, record, company, entry);
          const referenceEntry = record.companies[referenceSlug]?.waves;
          const compared = checkFunctions(referenceEntry?.functionVersions, referenceEntry?.functions, deployed.versions, deployed.names, deployed.startedAt);
          entry.waves.functionChecks = compared.checks;
          entry.waves.functionVersionsMatch = compared.failures.length === 0;
          if (compared.failures.length) throw new Error(compared.failures.join('; '));
        } catch (error) {
          return failed(deps, record, company, number, 'functions', error);
        }

        try {
          entry.waves.step = 'worker';
          const lanesOn = await (deps.workerLanes ?? (() => company.workerLanes ?? company.lanesOn ?? []))(company);
          const plan = planDeploy({ company, lanesOn, image: deps.workerImage ?? record.workerImage });
          if (plan[0].kind === 'skip') {
            entry.waves.worker = { status: 'skipped', reason: plan[0].detail };
          } else {
            const image = plan.find((step) => step.kind === 'deploy_image').detail.image;
            // deployWorker reads the company's plan itself and skips a company with no lane in it.
            const deployed = await deps.deployWorker(company, image, { sha: record.sha });
            entry.waves.worker = deployed?.skipped
              ? { status: 'skipped', reason: deployed.skipped }
              : { status: 'ok', image: deployed?.image ?? (typeof deployed === 'string' ? deployed : image) ?? null, lanes: deployed?.lanes };
          }
        } catch (error) {
          return failed(deps, record, company, number, 'worker', error);
        }

        try {
          entry.waves.step = 'code';
          const deployment = await deps.deployCode(company, record.sha, {
            onPreviousDeployment: async (previousDeploymentId) => {
              entry.waves.previousDeploymentId = previousDeploymentId;
              await deps.records.save(record);
            },
          });
          const id = deploymentIdOf(deployment);
          if (!id) throw new Error('code deployment returned no deployment id');
          entry.waves.deploymentId = id;
          if (deployment && typeof deployment === 'object' && 'previousDeploymentId' in deployment) {
            entry.waves.previousDeploymentId = deployment.previousDeploymentId;
          }
          await deps.records.save(record);
          const state = await readyDeploymentState(deps, company, id);
          if (state) entry.waves.deploymentState = state;
          // After a rollback Vercel keeps production on the rolled-back deployment, and a new READY
          // deployment stays STAGED (vercel.md (c), (d)). That state outlives any release record, so
          // the deployment itself is the signal; a rollback event in this record is kept as a fallback.
          if (state?.readySubstate === 'STAGED' || lastCompanyEventIsRollback(record, company.slug)) {
            entry.waves.step = 'promote';
            await deps.promoteCode(company, id);
            const at = deps.now().toISOString();
            entry.waves.promotion = { at, deploymentId: id, result: 'ok' };
            record.events.push({ at, company: company.slug, kind: 'promote', what: `${company.slug} promoted deployment ${id} after rollback` });
            await deps.records.save(record);
          }
          entry.waves.step = 'version';
          const checked = await waitForVersion(deps, company, record.sha);
          entry.waves.served = { at: deps.now().toISOString(), ...checked.version, serving: checked.serving };
          if (!checked.serving) throw new Error(`still serves ${checked.version?.sha ?? 'nothing readable'}, not ${record.sha.slice(0, 12)}`);
        } catch (error) {
          return failed(deps, record, company, number, entry.waves.step, error);
        }

        try {
          entry.waves.step = 'smoke';
          entry.waves.smoke = await deps.smoke(company);
          if (entry.waves.smoke?.ok === false) throw new Error(entry.waves.smoke.reason ?? 'smoke check failed');
        } catch (error) {
          return failed(deps, record, company, number, 'smoke', error);
        }
      }

      entry.result = 'ok';
      entry.waves.result = 'ok';
      entry.waves.step = 'done';
      entry.waves.finishedAt = deps.now().toISOString();
      record.events.push({ at: entry.waves.finishedAt, what: `${company.slug} passed wave ${number}` });
      await deps.records.save(record);
      deps.log(`${company.slug}: wave ${number} ok`);
    }
  }
  return record;
}

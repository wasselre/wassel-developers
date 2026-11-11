/**
 * Deploys a release in company waves. Every provider action is injected, each company is saved
 * before the next one starts, and a failure leaves every later company untouched.
 */
import { readFileSync } from 'node:fs';
import { planDeploy } from './workers.mjs';

const EDGE_FUNCTIONS = JSON.parse(readFileSync(new URL('../../../config/edge-functions.json', import.meta.url), 'utf8'));
const message = (error) => error instanceof Error ? error.message : String(error);
const companiesOf = (companies) => Array.isArray(companies) ? companies : Object.values(companies ?? {});

/** Test companies verify main in wave 0; early companies follow, then rest companies in tens. */
export function planWaves(companies, { testSlug, testSlugs } = {}) {
  const all = companiesOf(companies);
  const ringTests = all.filter((company) => (company.ring ?? (company.slug === 'test' ? 'test' : 'rest')) === 'test');
  const names = testSlugs ?? (ringTests.length ? ringTests.map((company) => company.slug) : testSlug ? [testSlug] : []);
  const tests = names.map((slug) => {
    const company = all.find((entry) => entry.slug === slug);
    if (!company) throw new Error(`the test company ${slug} is not in the registry`);
    return company;
  }).sort((a, b) => (a.slug === testSlug || a.slug === 'test' ? -1 : b.slug === testSlug || b.slug === 'test' ? 1 : 0));
  if (!tests.length) throw new Error('the test company is not in the registry');
  const testNames = new Set(tests.map((company) => company.slug));
  const others = all.filter((company) => !testNames.has(company.slug));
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

/** The same version poll used by branch releases and by each wave's code deployment. */
export async function waitForVersion(deps, company, sha) {
  const wait = deps.wait ?? { timeoutMs: 0, intervalMs: 0, sleep: async () => {} };
  const deadline = Date.now() + wait.timeoutMs;
  let version = null;
  for (;;) {
    try { version = await deps.served(company); } catch (error) { version = { error: message(error) }; }
    if (version?.sha && sha.startsWith(version.sha)) break;
    if (Date.now() >= deadline) break;
    await wait.sleep(wait.intervalMs);
  }
  return { version, serving: Boolean(version?.sha && sha.startsWith(version.sha)) };
}

function deploymentIdOf(deployment) {
  if (typeof deployment === 'string') return deployment;
  return deployment?.id ?? deployment?.deploymentId ?? deployment?.uid ?? null;
}

function missingOrChanged(reference, actual, names) {
  return names.filter((name) => reference?.[name] === undefined || actual?.[name] === undefined || reference[name] !== actual[name]);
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
    reason: `${company.slug} failed ${step} in wave ${wave}; later waves untouched`,
  };
  record.events.push({ at, what: `stopped: ${record.stopped.reason}` });
  await deps.records.save(record);
  deps.log(`Stopped: ${record.stopped.reason}: ${reason}`);
  return record;
}

/**
 * Runs wave 0 as verification only, then functions, worker, code, version and smoke in order.
 * A company's completed waves entry is the resume checkpoint; a failed company is retried.
 */
export async function runWaves(deps, record) {
  const companies = companiesOf(deps.registry?.companies);
  const waves = planWaves(companies, { testSlug: deps.testSlug, testSlugs: deps.testSlugs });
  record.stage = 'waves';
  delete record.stopped;
  await deps.records.save(record);
  const referenceSlug = waves[0].find((company) => company.slug === 'test')?.slug ?? waves[0][0].slug;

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
          const checked = await waitForVersion(deps, company, record.sha);
          entry.waves.served = { at: deps.now().toISOString(), ...checked.version, serving: checked.serving };
          if (!checked.serving) throw new Error(`still serves ${checked.version?.sha ?? 'nothing readable'}, not ${record.sha.slice(0, 12)}`);
          entry.waves.step = 'smoke';
          entry.waves.smoke = await deps.smoke(company);
          entry.waves.functionVersions = await deps.functionVersions(company);
        } catch (error) {
          return failed(deps, record, company, number, entry.waves.step, error);
        }
      } else {
        let names = [];
        try {
          entry.waves.step = 'functions';
          names = await functionNames(company, deps.capabilityOn, deps.edgeFunctions);
          entry.waves.functions = names;
          await deps.deployFunctions(company, names);
          const versions = await deps.functionVersions(company);
          entry.waves.functionVersions = versions;
          const unread = names.filter((name) => versions?.[name] === undefined);
          if (unread.length) throw new Error(`function versions missing: ${unread.join(', ')}`);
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
            const deployed = await deps.deployWorker(company, image);
            entry.waves.worker = { status: 'ok', image: deployed?.image ?? deployed ?? image };
          }
        } catch (error) {
          return failed(deps, record, company, number, 'worker', error);
        }

        try {
          entry.waves.step = 'code';
          const deployment = await deps.deployCode(company, record.sha);
          const id = deploymentIdOf(deployment);
          if (!id) throw new Error('code deployment returned no deployment id');
          entry.waves.deploymentId = id;
          if (deployment?.previousDeploymentId) entry.waves.previousDeploymentId = deployment.previousDeploymentId;
          await deps.records.save(record);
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
          const reference = record.companies[referenceSlug]?.waves?.functionVersions;
          const different = missingOrChanged(reference, entry.waves.functionVersions, names);
          entry.waves.functionVersionsMatch = different.length === 0;
          if (different.length) throw new Error(`function versions differ from ${referenceSlug}: ${different.join(', ')}`);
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

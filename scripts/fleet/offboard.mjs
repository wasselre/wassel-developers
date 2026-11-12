#!/usr/bin/env node
/**
 * Runs one company's resumable offboarding with dry-run defaults, durable control records,
 * owner-confirmed money settlement and explicit approval for each new removal batch.
 */
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  controlRunner,
  literal,
  readRegistry,
  REGISTRY_FILE,
  setCompanyStatus,
} from './lib/registry.mjs';
import { runOffboarding } from './lib/offboard.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const HELP = `Usage: node scripts/fleet/offboard.mjs --slug <slug> [options]

The default is dry-run: no provider call, registry write or offboarding-record write.
An applied run uses fleet_offboardings in the control project and resumes from its record.

Options:
  --end-date YYYY-MM-DD   Subscription end date; required with --apply
  --wallet-settled-by-owner <ref>
                         Owner's refund/invoice settlement reference
  --confirm-received     Confirm that the system owner received the export
  --approve <sha256>     Approve exactly the printed initial or new-item removal list
  --apply                Write records and perform injected operations; also needs
                         FLEET_ALLOW_PROVIDER_WRITES=1
  --status               Print the registry entry and saved offboarding record; read-only
  --allow-test           Required for the test company and every test-ring company
  --registry <json>      Read a particular file registry (useful for a dry-run)
  --help                 Show this help

Export-link delivery is off unless FLEET_OFFBOARD_SEND_EXPORT_LINK=1 and an adapter exists.
The owner runs the printed refund command; this command never moves money itself.
`;

function cliError(message) {
  const error = new Error(message);
  error.offboardSafe = true;
  return error;
}

function optionValue(args, index, flag) {
  const value = args[index + 1];
  if (!value || value.startsWith('--')) throw cliError(`${flag} needs a value.`);
  return value;
}

export function parseOffboardArguments(args) {
  const options = {
    slug: null,
    endDate: undefined,
    walletSettledByOwner: undefined,
    confirmReceived: false,
    approve: undefined,
    apply: false,
    status: false,
    allowTest: false,
    registry: undefined,
    help: false,
  };
  for (let index = 0; index < args.length; index += 1) {
    const flag = args[index];
    if (flag === '--help') options.help = true;
    else if (flag === '--apply') options.apply = true;
    else if (flag === '--status') options.status = true;
    else if (flag === '--allow-test') options.allowTest = true;
    else if (flag === '--confirm-received') options.confirmReceived = true;
    else if (flag === '--slug') { options.slug = optionValue(args, index, flag); index += 1; }
    else if (flag === '--end-date') { options.endDate = optionValue(args, index, flag); index += 1; }
    else if (flag === '--wallet-settled-by-owner') { options.walletSettledByOwner = optionValue(args, index, flag); index += 1; }
    else if (flag === '--approve') { options.approve = optionValue(args, index, flag); index += 1; }
    else if (flag === '--registry') { options.registry = optionValue(args, index, flag); index += 1; }
    else throw cliError('Unknown option. Use --help to list the accepted options.');
  }
  if (!options.help && !options.slug) throw cliError('Pass --slug <slug>.');
  if (options.apply && !options.endDate) throw cliError('--end-date is required with --apply.');
  if (options.status && (options.apply || options.confirmReceived || options.approve || options.endDate || options.walletSettledByOwner)) {
    throw cliError('--status is read-only and cannot be combined with an offboarding action.');
  }
  return options;
}

function recordFromRow(row) {
  const value = row?.record ?? row;
  if (!value) return null;
  return {
    slug: value.slug,
    startedAt: value.started_at ?? value.startedAt,
    endDate: value.end_date ?? value.endDate ?? null,
    step: value.step ?? null,
    steps: value.steps ?? {},
    approvedListHash: value.approved_list_hash ?? value.approvedListHash ?? null,
    approvedBy: value.approved_by ?? value.approvedBy ?? null,
    finishedAt: value.finished_at ?? value.finishedAt ?? null,
  };
}

function sqlValue(value, type = '') {
  return value === null || value === undefined ? 'NULL' : `${literal(String(value))}${type}`;
}

/** Maps the JavaScript record to the existing control table without a schema change. */
export function controlOffboardingRecords(run) {
  if (typeof run !== 'function') throw cliError('A control SQL runner is required for offboarding records.');
  return {
    async load(company) {
      const [row] = await run(`SELECT row_to_json(o) AS record FROM public.fleet_offboardings o WHERE o.slug = ${literal(company.slug)}`);
      return recordFromRow(row);
    },
    async save(record) {
      await run(`INSERT INTO public.fleet_offboardings
  (slug, started_at, end_date, step, steps, approved_list_hash, approved_by, finished_at)
VALUES (
  ${sqlValue(record.slug)}, ${sqlValue(record.startedAt, '::timestamptz')},
  ${sqlValue(record.endDate, '::date')}, ${sqlValue(record.step)},
  ${sqlValue(JSON.stringify(record.steps ?? {}), '::jsonb')},
  ${sqlValue(record.approvedListHash)}, ${sqlValue(record.approvedBy)},
  ${sqlValue(record.finishedAt, '::timestamptz')}
)
ON CONFLICT (slug) DO UPDATE SET
  started_at = excluded.started_at, end_date = excluded.end_date, step = excluded.step,
  steps = excluded.steps, approved_list_hash = excluded.approved_list_hash,
  approved_by = excluded.approved_by, finished_at = excluded.finished_at`);
      return record.slug;
    },
  };
}

function companyFrom(registry, slug) {
  const values = Array.isArray(registry) ? registry : Object.values(registry?.companies ?? registry ?? {});
  const company = values.find((entry) => entry?.slug === slug);
  if (!company) throw cliError(`No company ${slug} in the fleet registry.`);
  return company;
}

function runNodeScript(script, args, { exec, env }) {
  return new Promise((resolve, reject) => {
    const done = (error, stdout = '') => {
      if (error) reject(cliError(`${script} failed; provider detail redacted.`));
      else resolve(String(stdout));
    };
    try {
      exec('node', [`scripts/fleet/${script}`, ...args], {
        cwd: ROOT, env, shell: false, encoding: 'utf8', maxBuffer: 1024 * 1024,
      }, done);
    } catch {
      done(new Error('command could not start'));
    }
  });
}

function closingFromStatement(text) {
  const match = /closing SAR\s+(-?\d+(?:\.\d+)?)/i.exec(text);
  return match ? Number(match[1]) : null;
}

function available(script, fileExists) {
  return fileExists(fileURLToPath(new URL(`./${script}`, import.meta.url)));
}

function adAccountCollector(deps, env) {
  const exec = deps.execFile ?? execFile;
  const fileExists = deps.fileExists ?? existsSync;
  return async (company) => {
    if (!available('ads-accounts.mjs', fileExists)) throw cliError('ad account removal is not available yet.');
    return {
      items: [{
        kind: 'ad_account_set',
        id: `company:${company.slug}`,
        name: 'every ad account registered to this company',
      }],
      remove: async () => {
        await runNodeScript('ads-accounts.mjs', ['remove', '--company', company.slug], { exec, env });
      },
    };
  };
}

export async function main(args = process.argv.slice(2), deps = {}) {
  const options = parseOffboardArguments(args);
  const log = deps.log ?? console.log;
  if (options.help) {
    log(HELP);
    return 0;
  }
  const env = deps.env ?? process.env;
  if (options.apply && env.FLEET_ALLOW_PROVIDER_WRITES !== '1') {
    throw cliError('provider writes are off tonight; --apply requires FLEET_ALLOW_PROVIDER_WRITES=1.');
  }

  const file = options.registry ?? REGISTRY_FILE;
  const source = options.registry ? 'file'
    : (options.apply || options.status ? (env.FLEET_REGISTRY === 'control' ? 'control' : 'file') : 'file');
  let runControl = deps.runControl;
  const control = () => {
    runControl ??= controlRunner({ env, file });
    return runControl;
  };
  const registry = deps.registry ?? await readRegistry({
    source,
    file,
    run: source === 'control' ? control() : undefined,
    allowFileFallback: !options.apply,
    log,
  });
  const company = companyFrom(registry, options.slug);
  const records = deps.records ?? (source === 'control' ? controlOffboardingRecords(control()) : null);
  if (options.apply && !records && typeof deps.saveRecord !== 'function') {
    throw cliError('Applied offboarding requires FLEET_REGISTRY=control so every step is saved in fleet_offboardings.');
  }

  if (options.status) {
    let record = null;
    try { record = deps.record ?? await deps.loadRecord?.(company) ?? await records?.load?.(company); } catch {
      throw cliError('The offboarding record could not be read; provider detail redacted.');
    }
    log(JSON.stringify({ company, offboarding: record }, null, 2));
    return 0;
  }

  const fileExists = deps.fileExists ?? existsSync;
  const closeMonth = deps.closeMonth ?? (available('billing-close.mjs', fileExists)
    ? async (target, { month }) => {
      const stdout = await runNodeScript('billing-close.mjs', ['--month', month, '--slug', target.slug, '--apply'], {
        exec: deps.execFile ?? execFile, env,
      });
      return { month, closingSar: closingFromStatement(stdout) };
    }
    : undefined);
  const collectors = { ...deps.collectors };
  if (!collectors.adAccounts && !deps.parts?.adAccounts) collectors.adAccounts = adAccountCollector(deps, env);

  await runOffboarding({
    company,
    apply: options.apply,
    env,
    endDate: options.endDate,
    walletSettledByOwner: options.walletSettledByOwner,
    confirmReceived: options.confirmReceived,
    approve: options.approve,
    allowTest: options.allowTest,
    approvedBy: deps.approvedBy ?? env.GITHUB_ACTOR ?? 'owner',
    record: deps.record,
    loadRecord: deps.loadRecord ?? records?.load,
    saveRecord: deps.saveRecord ?? records?.save,
    setCompanyStatus: deps.setCompanyStatus ?? ((slug, status) => setCompanyStatus(slug, status, {
      source,
      file,
      run: source === 'control' ? control() : undefined,
    })),
    closeMonth,
    makeExport: deps.makeExport,
    sendExportLink: deps.sendExportLink,
    sendExportLinkEnabled: deps.sendExportLinkEnabled ?? env.FLEET_OFFBOARD_SEND_EXPORT_LINK === '1',
    runNightly: deps.runNightly,
    nightlyDependencies: deps.nightlyDependencies,
    setReadOnly: deps.setReadOnly,
    collectors,
    parts: deps.parts,
    workerExec: deps.workerExec,
    runWorkerPlan: deps.runWorkerPlan,
    now: deps.now,
    log,
  });
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then((code) => { process.exitCode = code; }).catch((error) => {
    console.error(error?.offboardSafe ? error.message : 'Stopped: offboarding failed; provider detail redacted.');
    process.exitCode = 1;
  });
}

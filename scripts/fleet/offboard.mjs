#!/usr/bin/env node
/**
 * Runs or inspects one company's resumable offboarding. The default is a no-call dry-run;
 * applied steps need the provider-write switch and removals also need the printed owner hash.
 */
import { pathToFileURL } from 'node:url';
import {
  controlRunner,
  literal,
  readRegistry,
  REGISTRY_FILE,
  setCompanyStatus,
} from './lib/registry.mjs';
import { runOffboarding } from './lib/offboard.mjs';

const HELP = `Usage: node scripts/fleet/offboard.mjs --slug <slug> [options]

The default is dry-run: no provider call, registry write or offboarding-record write.
An applied run uses fleet_offboardings in the control project and resumes from its record.

Options:
  --end-date YYYY-MM-DD   Subscription end date (default: the record's date or today)
  --confirm-received     Confirm that the system owner received the export
  --approve <sha256>     Approve exactly the printed removal list
  --apply                Write records and perform injected operations; also needs
                         FLEET_ALLOW_PROVIDER_WRITES=1
  --status               Print the registry entry and saved offboarding record; read-only
  --allow-test           Required for the test company and every test-ring company
  --registry <json>      Read a particular file registry (useful for a dry-run)
  --help                 Show this help

Export-link delivery is off unless FLEET_OFFBOARD_SEND_EXPORT_LINK=1 and an adapter exists.
No provider remover is configured by this command tonight.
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
    else if (flag === '--approve') { options.approve = optionValue(args, index, flag); index += 1; }
    else if (flag === '--registry') { options.registry = optionValue(args, index, flag); index += 1; }
    else throw cliError('Unknown option. Use --help to list the accepted options.');
  }
  if (!options.help && !options.slug) throw cliError('Pass --slug <slug>.');
  if (options.status && (options.apply || options.confirmReceived || options.approve || options.endDate)) {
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

  await runOffboarding({
    company,
    apply: options.apply,
    env,
    endDate: options.endDate,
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
    closeWallet: deps.closeWallet,
    makeExport: deps.makeExport,
    sendExportLink: deps.sendExportLink,
    sendExportLinkEnabled: deps.sendExportLinkEnabled ?? env.FLEET_OFFBOARD_SEND_EXPORT_LINK === '1',
    setReadOnly: deps.setReadOnly,
    collectors: deps.collectors,
    parts: deps.parts,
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

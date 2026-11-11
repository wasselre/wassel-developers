#!/usr/bin/env node
/**
 * Show or change one company's module entitlements. Writes use the service-role-only
 * app_private.entitlement_set function; set and apply-edition require a reason.
 *
 *   node scripts/fleet/entitlements.mjs show --slug test
 *   node scripts/fleet/entitlements.mjs set --slug test --module hr --off --reason "Pilot ended"
 *   node scripts/fleet/entitlements.mjs diff --slug test --edition developers
 *   node scripts/fleet/entitlements.mjs apply-edition --slug test --edition developers --reason "Edition review"
 *
 * A non-test slug also needs --allow-company <same-slug>. Onboarding may instead pass
 * --new-company, which implies --replace-grandfathered and applies edition defaults too.
 */
import { pathToFileURL } from 'node:url';
import { companiesFrom, REGISTRY } from './lib/aiBilling.mjs';
import { readOnly } from './lib/apply.mjs';
import { runSql as managementRunSql } from './lib/supabase.mjs';
import {
  applyEditionDefaults,
  computeEditionChanges,
  editionDetail,
  entitlementSetSql,
  formatEditionDiff,
  formatEntitlementTable,
  parseEntitlementArgs,
  planEditionApply,
  readEntitlementRows,
} from './lib/entitlements.mjs';

export async function main(args, {
  runForCompany = (company) => (sql) => managementRunSql(company.ref, sql),
  companies = companiesFrom,
  log = console.log,
} = {}) {
  const options = parseEntitlementArgs(args);
  const [company] = companies(args, REGISTRY, { projectRef: false });
  const runSql = runForCompany(company);

  if (options.command === 'show') {
    const rows = await readEntitlementRows(readOnly(runSql));
    log(formatEntitlementTable(rows));
    return;
  }

  if (options.command === 'diff') {
    const rows = await readEntitlementRows(readOnly(runSql));
    const changes = computeEditionChanges({
      rows,
      edition: options.edition,
      replaceGrandfathered: options.replaceGrandfathered,
    });
    log(changes.length ? formatEditionDiff(changes) : `${options.edition} edition already applied; no entitlement changes.`);
    return;
  }

  if (options.command === 'set') {
    const sql = entitlementSetSql(options, options.reason);
    if (options.dryRun) {
      log(`DRY RUN ${company.slug}: planned call`);
      log(sql);
      return;
    }
    await runSql(sql);
    log(`${company.slug}: ${options.module} ${options.entitled ? 'entitled' : 'not entitled'} (source ${options.source}).`);
    return;
  }

  const plan = await planEditionApply({
    runSql,
    edition: options.edition,
    reason: options.reason,
    dryRun: options.dryRun,
    replaceGrandfathered: options.replaceGrandfathered,
  });
  if (options.dryRun) {
    log(`DRY RUN ${company.slug}: ${plan.changes.length} planned calls`);
    if (plan.sql) log(plan.sql);
  } else if (plan.sql) {
    await runSql(plan.sql);
  }
  log(editionDetail(plan));

  if (options.newCompany) {
    const defaults = await applyEditionDefaults({ runSql, edition: options.edition, dryRun: options.dryRun });
    if (options.dryRun && defaults.statements.length) log(defaults.statements.join('\n'));
    log(defaults.detail);
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
